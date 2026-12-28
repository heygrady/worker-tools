import {
  deserializeError,
  errorFromEvent,
  WorkerCallAbortedError,
  WorkerClosedError,
  WorkerFailedError,
  WorkerStartupTimeoutError,
} from "./errors.ts";
import {
  type AcquireOptions,
  awaitPromiseWithAbort,
  DEFAULT_SHUTDOWN_TIMEOUT_MS,
  DEFAULT_STARTUP_TIMEOUT_MS,
  describeReason,
  getDefaultPoolSize,
  listenToWorker,
  positiveInteger,
  positiveTimeout,
  raceWithTimeout,
  takeNextWaiter,
  type TerminateOptions,
  type Waiter,
  type WorkerFailureListener,
  type WorkerMessageListener,
  type WorkerPoolOptions,
  type WorkerRecord,
} from "./poolSupport.ts";
import { WORKER_ERROR, WORKER_READY } from "./protocol.ts";
import { isWorkerLifecycleMessage, unwrapMessageEvent, type WorkerLike } from "./types.ts";

/**
 * Managed pool of browser Web Workers or Node `worker_threads` workers with lifecycle handshakes,
 * crash quarantine, fair owner-based waiter scheduling, and drain/cancel shutdown.
 */
export class WorkerPool {
  public readonly size: number;
  public readonly waitForReady: boolean;
  public readonly startupTimeoutMs: number;
  public readonly shutdownTimeoutMs: number;

  private readonly createWorkerFn: () => WorkerLike;
  private readonly records: WorkerRecord[] = [];
  private readonly recordByWorker = new Map<WorkerLike, WorkerRecord>();
  private readonly idleWorkers: WorkerLike[] = [];
  private readonly waiters: Waiter[] = [];
  private readonly failureListeners = new Set<WorkerFailureListener>();
  private readonly messageListeners = new Set<WorkerMessageListener>();
  private readonly readyPromise: Promise<void>;

  private runtimeState: "starting" | "running" | "draining" | "closing" | "closed" = "starting";
  private failure: Error | undefined;
  private terminatePromise: Promise<void> | undefined;
  private terminateAllPromise: Promise<void> | undefined;
  private resolveDrained: (() => void) | undefined;

  constructor(options: WorkerPoolOptions) {
    this.size = positiveInteger(options.size ?? getDefaultPoolSize(), "size");
    this.waitForReady = options.waitForReady ?? true;
    this.startupTimeoutMs = positiveTimeout(
      options.startupTimeoutMs ?? DEFAULT_STARTUP_TIMEOUT_MS,
      "startupTimeoutMs",
    );
    this.shutdownTimeoutMs = positiveTimeout(
      options.shutdownTimeoutMs ?? DEFAULT_SHUTDOWN_TIMEOUT_MS,
      "shutdownTimeoutMs",
    );
    this.createWorkerFn = options.createWorker;
    this.readyPromise = this.initialize();
    this.readyPromise.catch(() => undefined);
  }

  public async ready(): Promise<void> {
    await this.readyPromise;
  }

  public acquire(options?: AcquireOptions): Promise<WorkerLike> {
    if (this.runtimeState !== "running") {
      return this.acquireAfterReady(options);
    }
    return this.acquireImmediate(options);
  }

  private async acquireAfterReady(options?: AcquireOptions): Promise<WorkerLike> {
    await awaitPromiseWithAbort(
      this.readyPromise,
      options?.signal,
      (reason) => new WorkerCallAbortedError(reason),
    );
    return await this.acquireImmediate(options);
  }

  private acquireImmediate(options?: AcquireOptions): Promise<WorkerLike> {
    try {
      this.throwIfUnavailable();
    } catch (error) {
      return Promise.reject(error instanceof Error ? error : new Error(String(error)));
    }

    const signal = options?.signal;
    if (signal?.aborted === true) {
      return Promise.reject(new WorkerCallAbortedError(signal.reason));
    }

    const worker = this.idleWorkers.pop();
    if (worker !== undefined) {
      const record = this.getRecord(worker);
      record.state = "busy";
      record.owner = options?.owner;
      return Promise.resolve(worker);
    }

    return new Promise<WorkerLike>((resolve, reject) => {
      const waiter: Waiter = {
        owner: options?.owner,
        resolve,
        reject,
        signal,
        abortHandler: undefined,
      };
      if (signal !== undefined) {
        waiter.abortHandler = () => {
          const index = this.waiters.indexOf(waiter);
          if (index >= 0) {
            this.waiters.splice(index, 1);
          }
          this.cleanupWaiter(waiter);
          reject(new WorkerCallAbortedError(signal.reason));
          this.checkDrained();
        };
        signal.addEventListener("abort", waiter.abortHandler, { once: true });
      }
      this.waiters.push(waiter);
    });
  }

  public release(worker: WorkerLike): void {
    const record = this.getRecord(worker);
    if (record.state === "closing" || record.state === "closed" || record.state === "failed") {
      return;
    }
    if (record.state !== "busy") {
      throw new WorkerFailedError(`Cannot release worker in ${record.state} state`);
    }
    if (this.failure !== undefined) {
      record.state = "failed";
      record.owner = undefined;
      this.checkDrained();
      return;
    }

    const waiter = takeNextWaiter(this.waiters, this.records);
    if (waiter !== undefined) {
      this.cleanupWaiter(waiter);
      record.state = "busy";
      record.owner = waiter.owner;
      waiter.resolve(worker);
    } else if (this.runtimeState === "running" || this.runtimeState === "draining") {
      record.state = "idle";
      record.owner = undefined;
      this.idleWorkers.push(worker);
    } else {
      record.state = "closing";
      record.owner = undefined;
    }
    this.checkDrained();
  }

  /** Reserve a specific idle worker for a targeted operation (e.g. broadcast). */
  public reserve(worker: WorkerLike): void {
    this.throwIfUnavailable();
    const record = this.getRecord(worker);
    if (record.state !== "idle") {
      throw new WorkerFailedError(`Cannot reserve worker in ${record.state} state`);
    }
    this.removeIdle(worker);
    record.state = "busy";
    record.owner = undefined;
  }

  public async run<T>(
    operation: (worker: WorkerLike) => Promise<T> | T,
    options?: AcquireOptions,
  ): Promise<T> {
    const worker = await this.acquire(options);
    try {
      return await operation(worker);
    } finally {
      if (this.getWorkerState(worker) === "busy") {
        this.release(worker);
      }
    }
  }

  public quarantine(worker: WorkerLike, cause?: unknown): void {
    const record = this.recordByWorker.get(worker);
    if (record === undefined || record.state === "closed") {
      return;
    }
    const error =
      cause instanceof WorkerFailedError
        ? cause
        : new WorkerFailedError("Worker was quarantined", cause);
    record.state = "failed";
    record.owner = undefined;
    this.removeIdle(worker);
    this.failRuntime(worker, error);
    void this.terminate({ mode: "cancel", reason: error }).catch(() => undefined);
  }

  public addMessageListener(listener: WorkerMessageListener): () => void {
    this.messageListeners.add(listener);
    return () => {
      this.messageListeners.delete(listener);
    };
  }

  public addFailureListener(listener: WorkerFailureListener): () => void {
    this.failureListeners.add(listener);
    return () => {
      this.failureListeners.delete(listener);
    };
  }

  public getWorkers(): WorkerLike[] {
    return this.records.map((record) => record.worker);
  }

  public getAvailableWorkers(): WorkerLike[] {
    return [...this.idleWorkers];
  }

  public getWorkerState(worker: WorkerLike): WorkerRecord["state"] | undefined {
    return this.recordByWorker.get(worker)?.state;
  }

  public get pendingAcquisitions(): number {
    return this.waiters.length;
  }

  public async terminate(options?: TerminateOptions): Promise<void> {
    this.terminatePromise ??= this.terminateInternal(options);
    await this.terminatePromise;
  }

  private async initialize(): Promise<void> {
    try {
      for (let index = 0; index < this.size; index += 1) {
        this.addWorker(this.createWorkerFn(), index);
      }
      if (this.waitForReady) {
        await raceWithTimeout(
          Promise.all(this.records.map((record) => record.readyPromise)).then(() => undefined),
          this.startupTimeoutMs,
          () =>
            new WorkerStartupTimeoutError(
              this.startupTimeoutMs,
              `Check that the worker posts WORKER_READY. ${this.workerOrigin()}`,
            ),
        );
      } else {
        this.runtimeState = "running";
      }
      this.throwIfUnavailable();
      this.runtimeState = "running";
    } catch (cause) {
      const error =
        cause instanceof Error
          ? cause
          : new WorkerFailedError("Worker pool failed to start", cause);
      this.failRuntime(undefined, error);
      await this.terminateAll();
      throw error;
    }
  }

  private addWorker(worker: WorkerLike, index: number): void {
    let resolveReady: () => void = () => undefined;
    let rejectReady: (error: unknown) => void = () => undefined;
    const readyPromise = new Promise<void>((resolve, reject) => {
      resolveReady = resolve;
      rejectReady = reject;
    });
    readyPromise.catch(() => undefined);

    const record: WorkerRecord = {
      worker,
      state: this.waitForReady ? "starting" : "idle",
      readyPromise,
      resolveReady,
      rejectReady,
      stopListening: [],
      owner: undefined,
    };
    this.records.push(record);
    this.recordByWorker.set(worker, record);

    if (!this.waitForReady) {
      this.idleWorkers.push(worker);
      resolveReady();
    }

    const fail = (error: Error | undefined): void => {
      const detail = error?.message ?? "no reason was given";
      const message =
        record.state === "starting"
          ? `Worker ${String(index)} could not start: ${detail}. ${this.workerOrigin()}`
          : `Worker ${String(index)} failed: ${detail}`;
      this.quarantine(worker, new WorkerFailedError(message, error));
    };

    record.stopListening.push(
      listenToWorker(worker, "message", (event) => {
        const data = unwrapMessageEvent(event);
        if (isWorkerLifecycleMessage(data)) {
          if (data.type === WORKER_READY) {
            if (record.state === "starting") {
              record.state = "idle";
              this.idleWorkers.push(worker);
              record.resolveReady();
            }
            return;
          }
          if (data.type === WORKER_ERROR) {
            fail(deserializeError(data.payload));
            return;
          }
        }
        for (const listener of this.messageListeners) {
          listener(data, worker);
        }
      }),
      listenToWorker(worker, "error", (event) => {
        fail(errorFromEvent(event));
      }),
      listenToWorker(worker, "messageerror", () => {
        fail(new Error("a message could not be deserialized"));
      }),
      listenToWorker(worker, "exit", (code) => {
        if (record.state === "closing" || record.state === "closed") {
          return;
        }
        fail(new Error(`it exited with code ${String(code)}`));
      }),
    );
  }

  private workerOrigin(): string {
    const source = String(this.createWorkerFn).replaceAll(/\s+/g, " ");
    return `Factory: ${source.length > 240 ? `${source.slice(0, 240)}…` : source}`;
  }

  private throwIfUnavailable(): void {
    if (this.failure !== undefined) {
      throw this.failure;
    }
    if (this.runtimeState !== "starting" && this.runtimeState !== "running") {
      throw new WorkerClosedError(`Worker pool does not accept work while ${this.runtimeState}`);
    }
  }

  private getRecord(worker: WorkerLike): WorkerRecord {
    const record = this.recordByWorker.get(worker);
    if (record === undefined) {
      throw new WorkerFailedError("Worker does not belong to this pool");
    }
    return record;
  }

  private failRuntime(worker: WorkerLike | undefined, error: Error): void {
    if (this.failure !== undefined) {
      return;
    }
    this.failure = error;
    for (const record of this.records) {
      if (record.state === "starting") {
        record.state = "failed";
      }
      record.rejectReady(error);
    }
    this.rejectWaiters(error);
    this.notifyFailure(worker, error);
  }

  private notifyFailure(worker: WorkerLike | undefined, error: Error): void {
    for (const listener of this.failureListeners) {
      listener(worker, error);
    }
  }

  private rejectWaiters(error: Error): void {
    for (const waiter of this.waiters.splice(0)) {
      this.cleanupWaiter(waiter);
      waiter.reject(error);
    }
    this.checkDrained();
  }

  private cleanupWaiter(waiter: Waiter): void {
    if (waiter.signal !== undefined && waiter.abortHandler !== undefined) {
      waiter.signal.removeEventListener("abort", waiter.abortHandler);
    }
  }

  private removeIdle(worker: WorkerLike): void {
    const index = this.idleWorkers.indexOf(worker);
    if (index >= 0) {
      this.idleWorkers.splice(index, 1);
    }
  }

  private async terminateInternal(options?: TerminateOptions): Promise<void> {
    const mode = options?.mode ?? "cancel";
    const timeout = positiveTimeout(options?.timeout ?? this.shutdownTimeoutMs, "timeout");
    const closeError = new WorkerClosedError(
      options?.reason === undefined
        ? `Worker pool ${mode} shutdown`
        : `Worker pool ${mode} shutdown: ${describeReason(options.reason)}`,
    );

    if (mode === "drain" && this.failure === undefined) {
      this.runtimeState = "draining";
      const drained = new Promise<void>((resolve) => {
        this.resolveDrained = resolve;
        this.checkDrained();
      });
      try {
        await raceWithTimeout(drained, timeout, () => closeError);
      } catch {
        this.rejectWaiters(closeError);
        this.notifyFailure(undefined, closeError);
      }
    } else {
      this.runtimeState = "closing";
      this.rejectWaiters(closeError);
      if (this.failure === undefined) {
        this.notifyFailure(undefined, closeError);
      }
    }

    this.runtimeState = "closing";
    for (const record of this.records) {
      if (record.state === "starting") {
        record.rejectReady(closeError);
      }
    }
    await this.terminateAll();
    this.runtimeState = "closed";
  }

  private checkDrained(): void {
    if (this.runtimeState !== "draining") {
      return;
    }
    const hasBusyWorker = this.records.some((record) => record.state === "busy");
    if (!hasBusyWorker && this.waiters.length === 0) {
      this.resolveDrained?.();
      this.resolveDrained = undefined;
    }
  }

  private async terminateAll(): Promise<void> {
    this.terminateAllPromise ??= this.terminateEveryWorker();
    await this.terminateAllPromise;
  }

  private async terminateEveryWorker(): Promise<void> {
    await Promise.allSettled(
      this.records.map(async (record) => {
        if (record.state === "closed") {
          return;
        }
        record.state = "closing";
        try {
          await record.worker.terminate();
        } finally {
          for (const stop of record.stopListening.splice(0)) {
            stop();
          }
          record.state = "closed";
        }
      }),
    );
    this.idleWorkers.length = 0;
  }
}
