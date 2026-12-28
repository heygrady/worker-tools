export interface SerializedError {
  name: string;
  message: string;
  stack?: string;
  code?: string;
  cause?: unknown;
  [key: string]: unknown;
}

export class WorkerPoolError extends Error {
  public readonly code: string;

  constructor(message: string, code: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "WorkerPoolError";
    this.code = code;
  }
}

export class WorkerStartupTimeoutError extends WorkerPoolError {
  constructor(timeoutMs: number, details?: string) {
    const suffix = details !== undefined && details.length > 0 ? ` ${details}` : "";
    super(
      `Worker pool did not report ready within ${String(timeoutMs)}ms.${suffix}`,
      "WORKER_STARTUP_TIMEOUT",
    );
    this.name = "WorkerStartupTimeoutError";
  }
}

export class WorkerCallTimeoutError extends WorkerPoolError {
  constructor(timeoutMs: number) {
    super(`Worker call timed out after ${String(timeoutMs)}ms`, "WORKER_CALL_TIMEOUT");
    this.name = "WorkerCallTimeoutError";
  }
}

export class WorkerCallAbortedError extends WorkerPoolError {
  constructor(reason?: unknown) {
    super("Worker call was aborted", "WORKER_CALL_ABORTED", {
      cause: reason,
    });
    this.name = "WorkerCallAbortedError";
  }
}

export class WorkerClosedError extends WorkerPoolError {
  constructor(message = "Worker pool is closed") {
    super(message, "WORKER_CLOSED");
    this.name = "WorkerClosedError";
  }
}

export class WorkerFailedError extends WorkerPoolError {
  constructor(message: string, cause?: unknown) {
    super(message, "WORKER_FAILED", { cause });
    this.name = "WorkerFailedError";
  }
}

export class WorkerPostMessageError extends WorkerPoolError {
  constructor(cause: unknown) {
    super("Unable to post message to worker", "WORKER_POST_MESSAGE", { cause });
    this.name = "WorkerPostMessageError";
  }
}

export class WorkerProtocolError extends WorkerPoolError {
  constructor(message: string) {
    super(message, "WORKER_PROTOCOL_ERROR");
    this.name = "WorkerProtocolError";
  }
}

const STANDARD_ERROR_KEYS = new Set(["name", "message", "stack", "cause", "code"]);

export function serializeError(error: unknown): SerializedError {
  if (!(error instanceof Error)) {
    return { name: "Error", message: String(error) };
  }

  const serialized: SerializedError = {
    name: error.name,
    message: error.message,
  };
  if (error.stack !== undefined) {
    serialized.stack = error.stack;
  }
  const record = error as unknown as Record<string, unknown>;
  if (typeof record.code === "string") {
    serialized.code = record.code;
  }
  if (error.cause !== undefined) {
    serialized.cause = serializeError(error.cause);
  }
  for (const key of Object.getOwnPropertyNames(error)) {
    if (!STANDARD_ERROR_KEYS.has(key)) {
      serialized[key] = record[key];
    }
  }
  return serialized;
}

export function deserializeError(serialized: unknown): Error {
  if (serialized === null || typeof serialized !== "object" || !("message" in serialized)) {
    return new Error(String(serialized));
  }

  const { name, message, stack, code, cause, ...rest } = serialized as SerializedError;
  const error = new Error(
    typeof message === "string" ? message : String(message),
    cause !== undefined ? { cause: deserializeError(cause) } : undefined,
  );
  error.name = typeof name === "string" && name.length > 0 ? name : "Error";
  if (typeof stack === "string") {
    error.stack = stack;
  }
  const target = error as unknown as Record<string, unknown>;
  if (typeof code === "string") {
    target.code = code;
  }
  Object.assign(target, rest);
  return error;
}

export function errorFromEvent(event: unknown): Error | undefined {
  if (event instanceof Error) {
    return event;
  }
  if (typeof event === "string") {
    return new Error(event);
  }
  if (event === null || typeof event !== "object") {
    return undefined;
  }
  const { error, message, filename, lineno, colno } = event as Partial<
    Record<"error" | "message" | "filename" | "lineno" | "colno", unknown>
  >;
  if (error instanceof Error) {
    return error;
  }
  if (typeof message !== "string" || message.length === 0) {
    return typeof error === "string" ? new Error(error) : undefined;
  }
  if (typeof filename === "string" && filename.length > 0) {
    return new Error(`${message} (${filename}:${String(lineno)}:${String(colno)})`);
  }
  return new Error(message);
}
