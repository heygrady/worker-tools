import { createPoolInfo, type WorkerPoolInfo } from "@heygrady/worker-pool";

export interface WorkerRpcInfo {
  readonly pool: WorkerPoolInfo;
}

export function createRpcInfo(pool: WorkerPoolInfo = createPoolInfo()): WorkerRpcInfo {
  return { pool };
}
