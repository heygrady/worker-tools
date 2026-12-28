import { createPoolInfo } from "@heygrady/worker-pool";
import { describe, expect, it } from "vite-plus/test";
import { createRpcInfo } from "../src/index.ts";

describe("worker-rpc", () => {
  it("wraps default worker pool info", () => {
    expect(createRpcInfo()).toEqual({ pool: createPoolInfo("default") });
  });

  it("wraps an explicit worker pool info", () => {
    const pool = createPoolInfo("node");
    expect(createRpcInfo(pool)).toEqual({ pool });
  });
});
