export type WorkerEventType = "message" | "error" | "messageerror" | "exit";
export type WorkerContextEventType = "message" | "error" | "messageerror";

export type WorkerScriptUrl = string | URL;

export type WorkerTransferable = object;

export interface WorkerEngineOptions {
  name?: string;
  type?: "classic" | "module";
  credentials?: "omit" | "same-origin" | "include";
  eval?: boolean;
  execArgv?: string[];
  workerData?: unknown;
}

export interface WorkerLike {
  postMessage(message: unknown, transfer?: WorkerTransferable[]): void;
  terminate(): void | Promise<void>;
  addEventListener(type: WorkerEventType, listener: (event: unknown) => void): void;
  removeEventListener(type: WorkerEventType, listener: (event: unknown) => void): void;
}

export interface WorkerContextLike {
  postMessage(message: unknown, transfer?: WorkerTransferable[]): void;
  addEventListener(type: WorkerContextEventType, listener: (event: unknown) => void): void;
  removeEventListener(type: WorkerContextEventType, listener: (event: unknown) => void): void;
  close?(): void;
}

export type WorkerFactory = (url: WorkerScriptUrl, options?: WorkerEngineOptions) => WorkerLike;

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

export function unwrapMessageEvent(event: unknown): unknown {
  if (event !== null && typeof event === "object" && "data" in event) {
    return (event as { data: unknown }).data;
  }
  return event;
}
