import { deserializeError, WorkerCallAbortedError, WorkerClosedError } from "@heygrady/worker-pool";

import { WorkerCallTimeoutError } from "./errors.ts";
import type { RpcCallOptions, RpcMessage } from "./types.ts";

interface PendingCall {
  owner: object | undefined;
  channel: string | undefined;
  resolve: (value: unknown) => void;
  reject: (reason: unknown) => void;
  timeoutId: ReturnType<typeof setTimeout> | undefined;
  signal: AbortSignal | undefined;
  abortHandler: (() => void) | undefined;
}

export interface ManagedCall<T> {
  callId: string;
  messageWithId: RpcMessage;
  promise: Promise<T>;
}

function assertPositiveTimeout(value: number | undefined, name: string): void {
  if (value !== undefined && (!Number.isFinite(value) || value <= 0)) {
    throw new RangeError(`${name} must be a positive finite number`);
  }
}

export class CallManager {
  public readonly defaultTimeout: number | undefined;
  private callCounter = 0;
  private readonly pendingCalls = new Map<string, PendingCall>();
  private closedError: Error | undefined;

  constructor(defaultTimeout?: number) {
    assertPositiveTimeout(defaultTimeout, "defaultTimeout");
    this.defaultTimeout = defaultTimeout;
  }

  public get pendingCount(): number {
    return this.pendingCalls.size;
  }

  public hasCall(callId: string): boolean {
    return this.pendingCalls.has(callId);
  }

  public createCall<T>(
    message: RpcMessage,
    options?: Pick<RpcCallOptions, "timeout" | "signal">,
    owner?: object,
  ): ManagedCall<T> {
    const callId = (this.callCounter++).toString(36);
    const messageWithId: RpcMessage = {
      ...message,
      meta: { ...message.meta, callId },
    };

    const closedError = this.closedError;
    if (closedError !== undefined) {
      return {
        callId,
        messageWithId,
        promise: Promise.reject(closedError),
      };
    }

    const timeout = options?.timeout ?? this.defaultTimeout;
    assertPositiveTimeout(timeout, "timeout");

    const signal = options?.signal;
    if (signal?.aborted === true) {
      return {
        callId,
        messageWithId,
        promise: Promise.reject(new WorkerCallAbortedError(signal.reason)),
      };
    }

    let resolvePromise: (value: T | PromiseLike<T>) => void = () => undefined;
    let rejectPromise: (reason?: unknown) => void = () => undefined;
    const promise = new Promise<T>((resolve, reject) => {
      resolvePromise = resolve;
      rejectPromise = reject;
    });

    const timeoutId =
      timeout === undefined
        ? undefined
        : setTimeout(() => {
            this.rejectCall(callId, new WorkerCallTimeoutError(timeout));
          }, timeout);

    const abortHandler =
      signal === undefined
        ? undefined
        : () => {
            this.rejectCall(callId, new WorkerCallAbortedError(signal.reason));
          };

    if (signal !== undefined && abortHandler !== undefined) {
      signal.addEventListener("abort", abortHandler, { once: true });
    }

    this.pendingCalls.set(callId, {
      owner,
      channel: message.meta?.channel,
      resolve: resolvePromise as (value: unknown) => void,
      reject: rejectPromise,
      timeoutId,
      signal,
      abortHandler,
    });

    return { callId, messageWithId, promise };
  }

  public resolveCall(callId: string, payload: unknown): boolean {
    const call = this.takeCall(callId);
    if (call === undefined) {
      return false;
    }
    call.resolve(payload);
    return true;
  }

  public rejectCall(callId: string, error: unknown): boolean {
    const call = this.takeCall(callId);
    if (call === undefined) {
      return false;
    }
    call.reject(error instanceof Error ? error : deserializeError(error));
    return true;
  }

  public rejectOwner(owner: object, error: unknown): number {
    let rejected = 0;
    for (const [callId, call] of this.pendingCalls.entries()) {
      if (call.owner === owner && this.rejectCall(callId, error)) {
        rejected += 1;
      }
    }
    return rejected;
  }

  public rejectAll(error: unknown): number {
    let rejected = 0;
    for (const callId of this.pendingCalls.keys()) {
      if (this.rejectCall(callId, error)) {
        rejected += 1;
      }
    }
    return rejected;
  }

  public close(error: Error = new WorkerClosedError()): void {
    if (this.closedError !== undefined) {
      return;
    }
    this.closedError = error;
    this.rejectAll(error);
  }

  public handleResponse(message: RpcMessage): boolean {
    const meta = message.meta;
    const callId = meta?.callId;
    if (meta?.isResponse !== true || callId === undefined || callId.length === 0) {
      return false;
    }
    const pending = this.pendingCalls.get(callId);
    if (pending === undefined || pending.channel !== meta.channel) {
      return false;
    }
    if (message.error === true) {
      this.rejectCall(callId, message.payload);
    } else {
      this.resolveCall(callId, message.payload);
    }
    return true;
  }

  private takeCall(callId: string): PendingCall | undefined {
    const call = this.pendingCalls.get(callId);
    if (call === undefined) {
      return undefined;
    }
    this.pendingCalls.delete(callId);
    if (call.timeoutId !== undefined) {
      clearTimeout(call.timeoutId);
    }
    if (call.signal !== undefined && call.abortHandler !== undefined) {
      call.signal.removeEventListener("abort", call.abortHandler);
    }
    return call;
  }
}
