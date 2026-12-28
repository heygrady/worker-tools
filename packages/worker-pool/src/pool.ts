export type WorkerRuntime = "browser" | "node" | "default";

export interface WorkerPoolInfo {
  readonly runtime: WorkerRuntime;
}

export function createPoolInfo(runtime: WorkerRuntime = "default"): WorkerPoolInfo {
  return { runtime };
}
