import { createPoolInfo, type WorkerPoolInfo } from "./pool.ts";

export { createPoolInfo, type WorkerPoolInfo, type WorkerRuntime } from "./pool.ts";

export function getBrowserPoolInfo(): WorkerPoolInfo {
  return createPoolInfo("browser");
}
