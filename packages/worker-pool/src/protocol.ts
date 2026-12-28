export const WORKER_READY = "__WORKER_READY__";
export const WORKER_ERROR = "__WORKER_ERROR__";

export interface WorkerLifecycleMessage {
  type: string;
  payload?: unknown;
  error?: boolean;
}

export function isWorkerLifecycleMessage(value: unknown): value is WorkerLifecycleMessage {
  return (
    value !== null &&
    typeof value === "object" &&
    "type" in value &&
    typeof (value as { type: unknown }).type === "string"
  );
}
