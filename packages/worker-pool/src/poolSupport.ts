import type { WorkerLike } from "./types.ts";

export type WorkerState = "starting" | "idle" | "busy" | "failed" | "closing" | "closed";

export interface WorkerPoolOptions {
  /** Factory that creates one worker instance. Bundler-safe in both Vite and Node. */
  createWorker: () => WorkerLike;
  /** Number of workers to spawn. Defaults to `Math.max(1, hardwareConcurrency - 1)`. */
  size?: number;
  /** Wait for each worker to post `WORKER_READY` before marking it idle. Default `true`. */
  waitForReady?: boolean;
  /** How long workers may take to report ready. Default 30_000ms. */
  startupTimeoutMs?: number;
  /** How long `terminate({ mode: "drain" })` waits for active work. Default 30_000ms. */
  shutdownTimeoutMs?: number;
}

export interface AcquireOptions {
  signal?: AbortSignal;
  /** Fair scheduling key. When multiple owners wait, the one holding the fewest workers wins. */
  owner?: object;
}

export interface TerminateOptions {
  mode?: "drain" | "cancel";
  timeout?: number;
  reason?: unknown;
}

export type WorkerMessageListener = (message: unknown, worker: WorkerLike) => void;
export type WorkerFailureListener = (worker: WorkerLike | undefined, error: Error) => void;

export interface WorkerRecord {
  worker: WorkerLike;
  state: WorkerState;
  readyPromise: Promise<void>;
  resolveReady: () => void;
  rejectReady: (error: unknown) => void;
  stopListening: Array<() => void>;
  owner: object | undefined;
}

export interface Waiter {
  owner: object | undefined;
  resolve: (worker: WorkerLike) => void;
  reject: (error: unknown) => void;
  signal: AbortSignal | undefined;
  abortHandler: (() => void) | undefined;
}

export const DEFAULT_STARTUP_TIMEOUT_MS = 30_000;
export const DEFAULT_SHUTDOWN_TIMEOUT_MS = 30_000;

export function getDefaultPoolSize(): number {
  const nav = globalThis.navigator as { hardwareConcurrency?: number } | undefined;
  const cores =
    typeof nav?.hardwareConcurrency === "number" && nav.hardwareConcurrency > 0
      ? nav.hardwareConcurrency
      : 2;
  return Math.max(1, cores - 1);
}

export function positiveInteger(value: number, name: string): number {
  if (!Number.isInteger(value) || value <= 0) {
    throw new RangeError(`${name} must be a positive integer`);
  }
  return value;
}

export function positiveTimeout(value: number, name: string): number {
  if (!Number.isFinite(value) || value <= 0) {
    throw new RangeError(`${name} must be a positive finite number`);
  }
  return value;
}

export function describeReason(reason: unknown): string {
  return reason instanceof Error ? reason.message : String(reason);
}

export function listenToWorker(
  worker: WorkerLike,
  type: "message" | "error" | "messageerror" | "exit",
  listener: (event: unknown) => void,
): () => void {
  worker.addEventListener(type, listener);
  return () => {
    worker.removeEventListener(type, listener);
  };
}

/**
 * Fair owner-based scheduling: pick the earliest waiter whose owner holds the fewest busy
 * workers so slow work in one subsystem cannot starve others sharing the pool.
 */
export function takeNextWaiter(
  waiters: Waiter[],
  records: readonly WorkerRecord[],
): Waiter | undefined {
  const held = new Map<object | undefined, number>();
  for (const record of records) {
    if (record.state === "busy") {
      held.set(record.owner, (held.get(record.owner) ?? 0) + 1);
    }
  }
  let next: Waiter | undefined;
  let nextHeld = Number.POSITIVE_INFINITY;
  for (const waiter of waiters) {
    const waiterHeld = held.get(waiter.owner) ?? 0;
    if (waiterHeld < nextHeld) {
      next = waiter;
      nextHeld = waiterHeld;
    }
  }
  if (next !== undefined) {
    waiters.splice(waiters.indexOf(next), 1);
  }
  return next;
}

export async function raceWithTimeout<T>(
  promise: Promise<T>,
  timeout: number,
  createError: () => Error,
): Promise<T> {
  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  const timeoutPromise = new Promise<never>((_resolve, reject) => {
    timeoutId = setTimeout(() => {
      reject(createError());
    }, timeout);
  });
  try {
    return await Promise.race([promise, timeoutPromise]);
  } finally {
    if (timeoutId !== undefined) {
      clearTimeout(timeoutId);
    }
  }
}

export async function awaitPromiseWithAbort(
  promise: Promise<void>,
  signal: AbortSignal | undefined,
  createAbortError: (reason: unknown) => Error,
): Promise<void> {
  if (signal === undefined) {
    await promise;
    return;
  }
  if (signal.aborted) {
    throw createAbortError(signal.reason);
  }
  await new Promise<void>((resolve, reject) => {
    const onAbort = () => {
      reject(createAbortError(signal.reason));
    };
    signal.addEventListener("abort", onAbort, { once: true });
    void promise.then(resolve, reject).finally(() => {
      signal.removeEventListener("abort", onAbort);
    });
  });
}
