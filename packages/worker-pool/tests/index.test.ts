import { describe, expect, it } from "vite-plus/test";
import { getBrowserPoolInfo } from "../src/browser.ts";
import { createPoolInfo } from "../src/index.ts";
import { getNodePoolInfo } from "../src/node.ts";

describe("worker-pool entrypoints", () => {
  it("exposes default runtime info", () => {
    expect(createPoolInfo()).toEqual({ runtime: "default" });
  });

  it("exposes browser runtime info", () => {
    expect(getBrowserPoolInfo()).toEqual({ runtime: "browser" });
  });

  it("exposes node runtime info", () => {
    expect(getNodePoolInfo()).toEqual({ runtime: "node" });
  });
});
