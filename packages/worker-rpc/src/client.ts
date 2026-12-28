import {
  serializeError,
  type TerminateOptions,
  WorkerCallAbortedError,
  WorkerCallTimeoutError,
  WorkerClosedError,
  WorkerFailedError,
  type WorkerLike,
  type WorkerPool,
  WorkerPostMessageError,
  WorkerProtocolError,
  type WorkerTransferable,
} from "@heygrady/worker-pool";

import { CallManager } from "./callManager.ts";
import { unwrapMapItem, unwrapTransfer } from "./transfer.ts";
import {
  CLOSE_CHANNEL,
  isRpcMessage,
  type RpcApiBase,
  type RpcBatchOptions,
  type RpcCallOptions,
  type RpcHandler,
  type RpcHandlerContext,
  type RpcMapItem,
  type RpcMessage,
  type RpcRequest,
  type RpcResponse,
  RUN_BATCH,
  type RunBatchPayload,
  toChannel,
} from "./types.ts";

export interface WorkerRpcOptions {
  /** Explicit channel name for multiplexing. Auto-generated when omitted. */
  channel?: string;
  /** Default timeout in milliseconds for every call. No limit when omitted. */
  callTimeoutMs?: number;
  /** Hook for errors thrown by async incoming message handlers. */
  onUnhandledError?: (error: unknown) => void;
}

let nextChannelId = 0;

function createChunks<T>(items: ReadonlyArray<T>, chunkCount: number): T[][] {
  const count = Math.max(1, Math.min(chunkCount, items.length));
  const chunks: T[][] = [];
  const chunkSize = Math.ceil(items.length / count);
  for (let start = 0; start < items.length; start += chunkSize) {
    chunks.push(items.slice(start, start + chunkSize));
  }
  return chunks;
}

function postErrorReply(worker: WorkerLike, meta: RpcMessage["meta"], error: unknown): void {
  const serialized = serializeError(error);
  const send = (payload: unknown) => {
    worker.postMessage({
      type: "RESPONSE_ERROR",
      payload,
      error: true,
      meta: { ...meta, isResponse: true },
    });
  };
  try {
    send(serialized);
  } catch {
    const { name, message, stack } = serialized;
    send({ name, message, ...(stack !== undefined ? { stack } : {}) });
  }
}

/**
 * Typed RPC client over a `WorkerPool`. Multiple clients can safely share one pool using
 * automatic channel multiplexing.
 */
export class WorkerRpc<TApi extends RpcApiBase = RpcApiBase> {
  public readonly channel: string;

  private readonly pool: WorkerPool;
  private readonly callManager: CallManager;
  private readonly incomingHandlers = new Map<string, Set<RpcHandler<unknown, unknown>>>();
  private readonly stopListening: Array<() => void>;
  private readonly activeCalls = new Map<Promise<unknown>, (error: Error) => void>();
  private readonly startedWorkers = new Map<WorkerLike, Promise<unknown>>();
  private readonly onUnhandledError: (error: unknown) => void;
  private initMessage: { type: string; payload: unknown } | undefined;
  private closed = false;

  constructor(pool: WorkerPool, options?: WorkerRpcOptions) {
    this.pool = pool;
    this.channel = options?.channel ?? `rpc-${String(nextChannelId++)}`;
    this.callManager = new CallManager(options?.callTimeoutMs);
    this.onUnhandledError = options?.onUnhandledError ?? (() => undefined);

    this.stopListening = [
      this.pool.addMessageListener((message, worker) => {
        void this.onMessage(message, worker).catch(this.onUnhandledError);
      }),
      this.pool.addFailureListener((_worker, error) => {
        this.callManager.rejectAll(error);
      }),
    ];
  }

  public get size(): number {
    return this.pool.size;
  }

  public get pendingCallCount(): number {
    return this.callManager.pendingCount;
  }

  /**
   * Lazily send an initialization call to each worker before that worker handles its first call
   * from this client.
   */
  public startWith<K extends keyof TApi & string>(type: K, payload: RpcRequest<TApi, K>): this {
    this.initMessage = { type, payload };
    return this;
  }

  public async send<K extends keyof TApi & string>(
    type: K,
    payload: RpcRequest<TApi, K>,
    options?: Pick<RpcCallOptions, "transfer" | "signal">,
  ): Promise<void> {
    this.throwIfClosed();
    const worker = await this.pool.acquire({ signal: options?.signal, owner: this });
    try {
      this.postMessage(worker, toChannel({ type, payload }, this.channel), options?.transfer);
    } catch (cause) {
      const error = new WorkerPostMessageError(cause);
      this.pool.quarantine(worker, error);
      throw error;
    } finally {
      if (this.pool.getWorkerState(worker) === "busy") {
        this.pool.release(worker);
      }
    }
  }

  public async call<K extends keyof TApi & string>(
    type: K,
    payload: RpcRequest<TApi, K>,
    options?: RpcCallOptions,
  ): Promise<RpcResponse<TApi, K>> {
    this.throwIfClosed();
    const work = this.callFreeWorker(type, payload, options);
    return await new Promise<RpcResponse<TApi, K>>((resolve, reject) => {
      this.activeCalls.set(work, reject);
      void work
        .then((value) => resolve(value as RpcResponse<TApi, K>), reject)
        .finally(() => {
          this.activeCalls.delete(work);
        });
    });
  }

  /**
   * Concurrent fan-out bounded by pool size. Accepts plain payloads, `withTransfer(...)`
   * envelopes, or explicit `{ payload, transfer }` objects.
   */
  public async map<K extends keyof TApi & string>(
    type: K,
    items: ReadonlyArray<RpcMapItem<RpcRequest<TApi, K>>>,
    options?: Pick<RpcCallOptions, "timeout" | "signal">,
  ): Promise<Array<RpcResponse<TApi, K>>> {
    this.throwIfClosed();
    return await Promise.all(
      items.map(async (item) => {
        const { payload, transfer } = unwrapMapItem(item);
        return await this.call(type, payload as RpcRequest<TApi, K>, {
          timeout: options?.timeout,
          signal: options?.signal,
          transfer,
        });
      }),
    );
  }

  /**
   * Deadlock-free chunked fan-out. Each chunk is dispatched via normal `call()` / `acquire()` /
   * `release()` so concurrent `batch()` calls sharing a pool can never deadlock.
   */
  public async batch<K extends keyof TApi & string>(
    type: K,
    payloads: ReadonlyArray<RpcRequest<TApi, K>>,
    options?: RpcBatchOptions,
  ): Promise<Array<RpcResponse<TApi, K>>> {
    this.throwIfClosed();
    if (payloads.length === 0) {
      return [];
    }

    const chunkCount = options?.chunkCount ?? this.pool.size;
    const chunks = createChunks(payloads, chunkCount);
    const results = await Promise.all(
      chunks.map(async (chunk) => {
        const batchPayload: RunBatchPayload = { type, payloads: chunk };
        return await this.callRaw<Array<RpcResponse<TApi, K>>>(RUN_BATCH, batchPayload, {
          timeout: options?.timeout,
          signal: options?.signal,
        });
      }),
    );
    return results.flat();
  }

  /**
   * Execute a call on every worker in the pool. Requires all workers to be idle to avoid
   * deadlocks between concurrent broadcasts.
   */
  public async broadcast<K extends keyof TApi & string>(
    type: K,
    payload: RpcRequest<TApi, K>,
    options?: RpcCallOptions,
  ): Promise<Array<RpcResponse<TApi, K>>> {
    await this.pool.ready();
    this.throwIfClosed();
    const workers = this.pool.getWorkers();
    const busyWorker = workers.find((worker) => this.pool.getWorkerState(worker) !== "idle");
    if (busyWorker !== undefined) {
      throw new WorkerFailedError("Broadcast requires every worker to be idle");
    }
    return await Promise.all(
      workers.map(async (worker) => {
        return (await this.callOnWorker(worker, type, payload, options)) as RpcResponse<TApi, K>;
      }),
    );
  }

  /**
   * Register a main-thread handler for worker→main `call()` or `send()` messages on this channel.
   * Returns an unsubscribe function.
   */
  public on<TRequest = unknown, TResponse = unknown>(
    type: string,
    handler: RpcHandler<TRequest, TResponse>,
  ): () => void {
    const handlers = this.incomingHandlers.get(type) ?? new Set<RpcHandler<unknown, unknown>>();
    const typed = handler as unknown as RpcHandler<unknown, unknown>;
    handlers.add(typed);
    this.incomingHandlers.set(type, handlers);
    return () => {
      handlers.delete(typed);
      if (handlers.size === 0) {
        this.incomingHandlers.delete(type);
      }
    };
  }

  /**
   * Close this client immediately without terminating the shared pool.
   */
  public close(error: Error = new WorkerClosedError("RPC client is closed")): void {
    this.closed = true;
    this.callManager.close(error);
    for (const stop of this.stopListening.splice(0)) {
      stop();
    }
    this.incomingHandlers.clear();
  }

  /**
   * Stop using the shared pool, fail active calls immediately, and notify initialized workers to
   * clean up this client's channel state. Leaves the pool alive for other clients.
   */
  public leave(error: Error = new WorkerClosedError("RPC client left the pool")): void {
    if (this.closed) {
      return;
    }
    this.closed = true;
    this.incomingHandlers.clear();
    for (const reject of this.activeCalls.values()) {
      reject(error);
    }
    for (const worker of this.startedWorkers.keys()) {
      if (this.pool.getWorkerState(worker) !== "closed") {
        try {
          this.postMessage(worker, toChannel({ type: CLOSE_CHANNEL, payload: null }, this.channel));
        } catch {
          // Worker may already be terminating.
        }
      }
    }
    void Promise.allSettled(this.activeCalls.keys()).then(() => {
      this.close(error);
    });
  }

  public async terminate(options?: TerminateOptions): Promise<void> {
    if (options?.mode !== "drain") {
      this.close();
    }
    await this.pool.terminate(options);
    this.close();
  }

  private async callRaw<TResult>(
    type: string,
    payload: unknown,
    options?: RpcCallOptions,
  ): Promise<TResult> {
    this.throwIfClosed();
    const work = this.callFreeWorker(type, payload, options);
    return await new Promise<TResult>((resolve, reject) => {
      this.activeCalls.set(work, reject);
      void work
        .then((value) => resolve(value as TResult), reject)
        .finally(() => {
          this.activeCalls.delete(work);
        });
    });
  }

  private async callFreeWorker(
    type: string,
    payload: unknown,
    options?: RpcCallOptions,
  ): Promise<unknown> {
    const worker = await this.pool.acquire({ signal: options?.signal, owner: this });
    try {
      const init = this.initMessage;
      if (init !== undefined) {
        let initPromise = this.startedWorkers.get(worker);
        if (initPromise === undefined) {
          initPromise = this.callOnWorker(worker, init.type, init.payload);
          this.startedWorkers.set(worker, initPromise);
        }
        await initPromise;
      }
      return await this.callOnWorker(worker, type, payload, options);
    } finally {
      if (this.pool.getWorkerState(worker) === "busy") {
        this.pool.release(worker);
      }
    }
  }

  private async callOnWorker(
    worker: WorkerLike,
    type: string,
    payload: unknown,
    options?: RpcCallOptions,
  ): Promise<unknown> {
    await this.pool.ready();
    this.throwIfClosed();
    if (options?.signal?.aborted === true) {
      throw new WorkerCallAbortedError(options.signal.reason);
    }
    const state = this.pool.getWorkerState(worker);
    const ownsLease = state === "idle";
    if (ownsLease) {
      this.pool.reserve(worker);
    } else if (state !== "busy") {
      throw new WorkerFailedError(`Cannot call worker in ${state ?? "unowned"} state`);
    }

    try {
      const { messageWithId, promise, callId } = this.callManager.createCall<unknown>(
        { type, payload },
        options,
        worker,
      );
      if (!this.callManager.hasCall(callId)) {
        return await promise;
      }

      try {
        this.postMessage(worker, toChannel(messageWithId, this.channel), options?.transfer);
      } catch (cause) {
        const error = new WorkerPostMessageError(cause);
        this.callManager.rejectCall(callId, error);
        this.pool.quarantine(worker, error);
      }

      try {
        return await promise;
      } catch (error) {
        if (
          error instanceof WorkerCallTimeoutError ||
          error instanceof WorkerCallAbortedError ||
          error instanceof WorkerPostMessageError
        ) {
          this.pool.quarantine(worker, error);
        }
        throw error;
      }
    } finally {
      if (ownsLease && this.pool.getWorkerState(worker) === "busy") {
        this.pool.release(worker);
      }
    }
  }

  private async onMessage(incoming: unknown, worker: WorkerLike): Promise<void> {
    if (!isRpcMessage(incoming)) {
      return;
    }
    const incomingChannel = incoming.meta?.channel;
    if (incomingChannel !== undefined && incomingChannel !== this.channel) {
      return;
    }
    if (this.callManager.handleResponse(incoming)) {
      return;
    }

    const handlers = this.incomingHandlers.get(incoming.type);
    const callId = incoming.meta?.callId;
    const context = this.createHandlerContext(worker);

    if (callId !== undefined) {
      if (handlers === undefined || handlers.size !== 1) {
        const count = handlers?.size ?? 0;
        postErrorReply(
          worker,
          incoming.meta,
          new WorkerProtocolError(
            count === 0
              ? `No main-thread handler registered for "${incoming.type}"`
              : `Expected exactly one main-thread handler for "${incoming.type}", found ${String(count)}`,
          ),
        );
        return;
      }
      const handler = handlers.values().next().value;
      if (handler === undefined) {
        return;
      }
      try {
        const result = await handler(incoming.payload, context);
        const { payload, transfer } = unwrapTransfer(result);
        worker.postMessage(
          {
            type: "RESPONSE",
            payload,
            meta: { ...incoming.meta, isResponse: true },
          },
          transfer,
        );
      } catch (error) {
        postErrorReply(worker, incoming.meta, error);
      }
      return;
    }

    if (handlers !== undefined) {
      await Promise.all(
        [...handlers].map(async (handler) => {
          await handler(incoming.payload, context);
        }),
      );
    }
  }

  private createHandlerContext(worker: WorkerLike): RpcHandlerContext {
    return {
      send: (type, payload, transfer) => {
        this.postMessage(worker, toChannel({ type, payload }, this.channel), transfer);
      },
      call: async <TResponse = unknown>(
        type: string,
        payload: unknown,
        options?: RpcCallOptions,
      ): Promise<TResponse> => {
        return await this.callRaw<TResponse>(type, payload, options);
      },
    };
  }

  private postMessage(
    worker: WorkerLike,
    message: RpcMessage,
    transfer?: WorkerTransferable[],
  ): void {
    worker.postMessage(message, transfer);
  }

  private throwIfClosed(): void {
    if (this.closed) {
      throw new WorkerClosedError("RPC client is closed");
    }
  }
}

export function createRpcClient<TApi extends RpcApiBase = RpcApiBase>(
  pool: WorkerPool,
  options?: WorkerRpcOptions,
): WorkerRpc<TApi> {
  return new WorkerRpc<TApi>(pool, options);
}
