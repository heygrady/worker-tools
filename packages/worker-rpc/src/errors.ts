import { WorkerPoolError } from "@heygrady/worker-pool";

export class WorkerCallTimeoutError extends WorkerPoolError {
  constructor(timeoutMs: number) {
    super(`Worker call timed out after ${String(timeoutMs)}ms`, "WORKER_CALL_TIMEOUT");
    this.name = "WorkerCallTimeoutError";
  }
}

export class WorkerProtocolError extends WorkerPoolError {
  constructor(message: string) {
    super(message, "WORKER_PROTOCOL_ERROR");
    this.name = "WorkerProtocolError";
  }
}
