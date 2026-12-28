import { createPoolInfo, type WorkerPoolInfo } from "./pool.ts";

export { createPoolInfo, type WorkerPoolInfo, type WorkerRuntime } from "./pool.ts";

export function getNodePoolInfo(): WorkerPoolInfo {
  return createPoolInfo("node");
}
