import {
  errorFromEvent,
  serializeError,
  WORKER_ERROR,
  WORKER_READY,
  WorkerClosedError,
  WorkerPostMessageError,
} from "@heygrady/worker-pool";
import {
  unwrapMessageEvent,
  type WorkerContextLike,
  workerContext as defaultWorkerContext,
  type WorkerTransferable,
} from "@heygrady/worker-shim";

import { CallManager } from "./callManager.ts";
import { WorkerProtocolError } from "./errors.ts";
import { postErrorReply } from "./rpcSupport.ts";
import { unwrapTransfer, withTransfer } from "./transfer.ts";
import {
  CLOSE_CHANNEL,
  isRpcMessage,
  type RpcApiBase,
  type RpcCallOptions,
  type RpcHandler,
  type RpcHandlerContext,
  type RpcMessage,
  type RpcServerHandlers,
  RUN_BATCH,
  type RunBatchPayload,
  toChannel,
  withoutChannel,
} from "./types.ts";

export interface WorkerRpcServerOptions {
  /** Custom worker context (defaults to platform `workerContext` from `@heygrady/worker-shim`). */
  context?: WorkerContextLike;
  /** Automatically post `WORKER_READY` after registering handlers in `serveWorker`. Default `true`. */
  autoReady?: boolean;
  /** Default timeout in milliseconds for worker→main calls. */
  callTimeoutMs?: number;
  /** Hook for unhandled errors in fire-and-forget handlers or posting failures. */
  onUnhandledError?: (error: unknown) => void;
}

/**
 * Worker-side RPC server that dispatches incoming messages to registered handlers, supports
 * isolated multiplexed channels, built-in `RUN_BATCH`, transferable return envelopes, and
 * worker→main callbacks.
 */
export class WorkerRpcServer {
  private readonly context: WorkerContextLike;
  private readonly options: WorkerRpcServerOptions | undefined;
  private readonly handlers = new Map<string, RpcHandler<unknown, unknown>>();
  private readonly channels = new Map<string, WorkerRpcServer>();
  private readonly closedChannels = new Set<string>();
  private readonly callManager: CallManager;
  private readonly messageListener: (event: unknown) => void;
  private readonly errorListener: (event: unknown) => void;
  private readonly onUnhandledError: (error: unknown) => void;
  private isReady = false;
  private closed = false;

  constructor(options?: WorkerRpcServerOptions) {
    this.options = options;
    this.context = options?.context ?? defaultWorkerContext;
    this.callManager = new CallManager(options?.callTimeoutMs);
    this.onUnhandledError = options?.onUnhandledError ?? (() => undefined);

    this.messageListener = (event) => {
      void this.handleMessage(event).catch(this.onUnhandledError);
    };
    this.errorListener = (event) => {
      const error = errorFromEvent(event) ?? new Error("Unknown worker error");
      try {
        this.context.postMessage({
          type: WORKER_ERROR,
          payload: serializeError(error),
          error: true,
        });
      } catch (postError) {
        this.onUnhandledError(postError);
      }
    };

    this.context.addEventListener("message", this.messageListener);
    this.context.addEventListener("error", this.errorListener);
    this.registerSystemHandlers();
  }

  public get pendingCallCount(): number {
    return this.callManager.pendingCount;
  }

  public ready(): void {
    if (this.closed || this.isReady) {
      return;
    }
    this.isReady = true;
    this.context.postMessage({ type: WORKER_READY, payload: null });
  }

  public register<TRequest = unknown, TResponse = unknown>(
    type: string,
    handler: RpcHandler<TRequest, TResponse>,
  ): this {
    this.handlers.set(type, handler as unknown as RpcHandler<unknown, unknown>);
    return this;
  }

  public unregister(type: string): boolean {
    return this.handlers.delete(type);
  }

  /**
   * Create an isolated child server bound to a specific multiplexed channel name.
   * Closed automatically when the client sends `CLOSE_CHANNEL`.
   */
  public channel(name: string): WorkerRpcServer {
    this.channels.get(name)?.close();
    this.closedChannels.delete(name);
    const childContext: WorkerContextLike = {
      postMessage: (message, transfer) => {
        if (isRpcMessage(message)) {
          this.context.postMessage(toChannel(message, name), transfer);
        } else {
          this.context.postMessage(message, transfer);
        }
      },
      addEventListener: () => undefined,
      removeEventListener: () => {
        if (this.channels.delete(name)) {
          this.closedChannels.add(name);
        }
      },
    };
    const child = new WorkerRpcServer({
      ...this.options,
      context: childContext,
    });
    this.channels.set(name, child);
    return child;
  }

  public send(type: string, payload: unknown, transfer?: WorkerTransferable[]): void {
    this.throwIfClosed();
    this.context.postMessage({ type, payload }, transfer);
  }

  public async call<TResponse = unknown>(
    type: string,
    payload: unknown,
    options?: RpcCallOptions,
  ): Promise<TResponse> {
    return await this.callWithMeta<TResponse>({ type, payload }, options);
  }

  public close(error: Error = new WorkerClosedError("Worker RPC server is closed")): void {
    if (this.closed) {
      return;
    }
    this.closed = true;
    this.callManager.close(error);
    for (const child of this.channels.values()) {
      child.close(error);
    }
    this.channels.clear();
    this.context.removeEventListener("message", this.messageListener);
    this.context.removeEventListener("error", this.errorListener);
    this.handlers.clear();
  }

  private registerSystemHandlers(): void {
    this.register<RunBatchPayload, unknown[]>(RUN_BATCH, async (batch, context) => {
      const handler = this.handlers.get(batch.type);
      if (handler === undefined) {
        throw new WorkerProtocolError(`No worker handler registered for "${batch.type}"`);
      }
      const transferSet = new Set<WorkerTransferable>();
      const payloads = await Promise.all(
        batch.payloads.map(async (item) => {
          const result = await handler(item, context);
          const unwrapped = unwrapTransfer(result);
          for (const transferable of unwrapped.transfer) {
            transferSet.add(transferable);
          }
          return unwrapped.payload;
        }),
      );
      return transferSet.size > 0 ? withTransfer(payloads, [...transferSet]) : payloads;
    });
  }

  private async handleMessage(incoming: unknown): Promise<void> {
    const raw = unwrapMessageEvent(incoming);
    if (!isRpcMessage(raw)) {
      return;
    }

    const channelName = raw.meta?.channel;
    if (channelName !== undefined) {
      const child = this.channels.get(channelName);
      if (child !== undefined) {
        if (raw.type === CLOSE_CHANNEL) {
          child.close();
        } else {
          await child.handleMessage(withoutChannel(raw));
        }
        return;
      }
      if (raw.type === CLOSE_CHANNEL) {
        return;
      }
      if (this.closedChannels.has(channelName) && raw.meta?.isResponse === true) {
        return;
      }
    }

    if (this.callManager.handleResponse(raw)) {
      return;
    }

    const handler = this.handlers.get(raw.type);
    const callId = raw.meta?.callId;
    const responseMeta = raw.meta;

    if (handler === undefined) {
      if (callId !== undefined) {
        postErrorReply(
          (msg, transfer) => this.context.postMessage(msg, transfer),
          responseMeta,
          new WorkerProtocolError(`No worker handler registered for "${raw.type}"`),
        );
      }
      return;
    }

    const handlerContext: RpcHandlerContext = {
      channel: channelName,
      send: (type, payload, transfer) => {
        const message: RpcMessage = { type, payload };
        this.context.postMessage(
          channelName !== undefined ? toChannel(message, channelName) : message,
          transfer,
        );
      },
      call: async <TResponse = unknown>(
        type: string,
        payload: unknown,
        options?: RpcCallOptions,
      ): Promise<TResponse> => {
        const outgoing: RpcMessage = { type, payload };
        return await this.callWithMeta<TResponse>(
          channelName !== undefined ? toChannel(outgoing, channelName) : outgoing,
          options,
        );
      },
    };

    try {
      const result = await handler(raw.payload, handlerContext);
      if (callId !== undefined) {
        const { payload, transfer } = unwrapTransfer(result);
        this.context.postMessage(
          {
            type: "RESPONSE",
            payload,
            meta: { ...responseMeta, isResponse: true },
          },
          transfer,
        );
      }
    } catch (error) {
      if (callId !== undefined) {
        postErrorReply(
          (msg, transfer) => this.context.postMessage(msg, transfer),
          responseMeta,
          error,
        );
      } else {
        this.onUnhandledError(error);
      }
    }
  }

  private async callWithMeta<TResponse>(
    message: RpcMessage,
    options?: RpcCallOptions,
  ): Promise<TResponse> {
    this.throwIfClosed();
    const { messageWithId, promise, callId } = this.callManager.createCall<TResponse>(
      message,
      options,
    );
    if (!this.callManager.hasCall(callId)) {
      return await promise;
    }
    try {
      this.context.postMessage(messageWithId, options?.transfer);
    } catch (cause) {
      this.callManager.rejectCall(callId, new WorkerPostMessageError(cause));
    }
    return await promise;
  }

  private throwIfClosed(): void {
    if (this.closed) {
      throw new WorkerClosedError("Worker RPC server is closed");
    }
  }
}

/**
 * Convenience helper to register a map of RPC handlers inside a worker and signal `WORKER_READY`
 * (unless `options.autoReady === false`, e.g. for async WASM initialization).
 */
export function serveWorker<TApi extends RpcApiBase>(
  handlers: RpcServerHandlers<TApi>,
  options?: WorkerRpcServerOptions,
): WorkerRpcServer {
  const server = new WorkerRpcServer(options);
  for (const [type, handler] of Object.entries(handlers)) {
    server.register(type, handler as unknown as RpcHandler<unknown, unknown>);
  }
  if (options?.autoReady !== false) {
    server.ready();
  }
  return server;
}
