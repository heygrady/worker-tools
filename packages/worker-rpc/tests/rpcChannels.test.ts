import { WorkerPool } from "@heygrady/worker-pool/node";
import { describe, expect, it } from "vite-plus/test";

import { createRpcClient, serveWorker, WorkerRpcServer } from "../src/index.ts";
import { createChannelWorker } from "./channelWorker.ts";

describe("WorkerRpc channel isolation & cleanup", () => {
  it("isolates multiple multiplexed clients sharing a single WorkerPool", async () => {
    const pool = new WorkerPool({
      size: 1,
      createWorker: () =>
        createChannelWorker((context) => {
          const server = new WorkerRpcServer({ context });
          server.channel("alpha").register("who", () => "from-alpha");
          server.channel("beta").register("who", () => "from-beta");
          server.ready();
          return server;
        }),
    });

    type SharedApi = { who: () => string };
    const alpha = createRpcClient<SharedApi>(pool, { channel: "alpha" });
    const beta = createRpcClient<SharedApi>(pool, { channel: "beta" });

    expect(await alpha.call("who", undefined)).toBe("from-alpha");
    expect(await beta.call("who", undefined)).toBe("from-beta");

    alpha.leave();
    expect(await beta.call("who", undefined)).toBe("from-beta");

    await pool.terminate();
  });

  it("cleans up worker child channels on leave() even without startWith()", async () => {
    let alphaServer: WorkerRpcServer | undefined;
    const pool = new WorkerPool({
      size: 1,
      createWorker: () =>
        createChannelWorker((context) => {
          const server = new WorkerRpcServer({ context });
          alphaServer = server.channel("alpha");
          alphaServer.register("ping", () => "pong-alpha");
          server.channel("beta").register("ping", () => "pong-beta");
          server.ready();
          return server;
        }),
    });

    type Api = { ping: () => string };
    const alpha = createRpcClient<Api>(pool, { channel: "alpha" });
    const beta = createRpcClient<Api>(pool, { channel: "beta" });

    expect(await alpha.call("ping", undefined)).toBe("pong-alpha");
    alpha.leave();

    // Give CLOSE_CHANNEL message a tick to arrive on the worker.
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(() => alphaServer?.send("test", null)).toThrow(/closed/i);

    // Beta still works cleanly on the shared pool.
    expect(await beta.call("ping", undefined)).toBe("pong-beta");
    await pool.terminate();
  });

  it("isolates worker→main calls with colliding callId '0' across channels and root", async () => {
    let alphaChild: WorkerRpcServer | undefined;
    let betaChild: WorkerRpcServer | undefined;

    const pool = new WorkerPool({
      size: 1,
      createWorker: () =>
        createChannelWorker((context) => {
          const server = new WorkerRpcServer({ context });
          alphaChild = server.channel("alpha");
          betaChild = server.channel("beta");
          server.register("triggerRootCall", async (_payload, ctx) => {
            return await ctx.call<string>("whoAmI", null);
          });
          server.ready();
          return server;
        }),
    });

    const alpha = createRpcClient(pool, { channel: "alpha" });
    const beta = createRpcClient(pool, { channel: "beta" });
    const rootClient = createRpcClient(pool, { channel: "root" });

    // Delay alpha's response longer than beta's so responses arrive out of order.
    alpha.on("whoAmI", async () => {
      await new Promise((resolve) => setTimeout(resolve, 25));
      return "main-for-alpha";
    });
    beta.on("whoAmI", async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      return "main-for-beta";
    });
    rootClient.on("whoAmI", async () => {
      await new Promise((resolve) => setTimeout(resolve, 15));
      return "main-for-root";
    });

    await pool.ready();
    if (alphaChild === undefined || betaChild === undefined) {
      throw new Error("Expected child channels to be initialized");
    }

    // All three servers start their own CallManager at callId "0" simultaneously!
    const [alphaRes, betaRes, rootRes] = await Promise.all([
      alphaChild.call<string>("whoAmI", null),
      betaChild.call<string>("whoAmI", null),
      rootClient.call("triggerRootCall", null),
    ]);

    expect(alphaRes).toBe("main-for-alpha");
    expect(betaRes).toBe("main-for-beta");
    expect(rootRes).toBe("main-for-root");

    await pool.terminate();
  });

  it("ignores late responses for a closed channel instead of stealing root callId '0'", async () => {
    let alphaChild: WorkerRpcServer | undefined;
    let rootServer: WorkerRpcServer | undefined;

    const pool = new WorkerPool({
      size: 1,
      createWorker: () =>
        createChannelWorker((context) => {
          const server = new WorkerRpcServer({ context });
          rootServer = server;
          alphaChild = server.channel("alpha");
          server.register("triggerRootAsk", async (_payload, ctx) => {
            return await ctx.call<string>("ask", null);
          });
          server.ready();
          return server;
        }),
    });

    const alpha = createRpcClient(pool, { channel: "alpha" });
    const rootClient = createRpcClient(pool, { channel: "root" });

    let resolveAlphaOnMain: ((value: string) => void) | undefined;
    alpha.on(
      "ask",
      () =>
        new Promise<string>((resolve) => {
          resolveAlphaOnMain = resolve;
        }),
    );
    let resolveRootOnMain: ((value: string) => void) | undefined;
    rootClient.on(
      "ask",
      () =>
        new Promise<string>((resolve) => {
          resolveRootOnMain = resolve;
        }),
    );

    await pool.ready();
    if (alphaChild === undefined || rootServer === undefined) {
      throw new Error("Expected servers to be initialized");
    }

    // Both alphaChild and rootServer issue callId "0".
    const alphaCall = alphaChild.call<string>("ask", null);
    const rootCall = rootClient.call("triggerRootAsk", null);

    // Wait for both requests to reach main thread.
    await new Promise((resolve) => setTimeout(resolve, 20));

    // Close alpha channel BEFORE main replies to alpha.
    alphaChild.close();
    await expect(alphaCall).rejects.toThrow(/closed/i);

    // Now main sends the late reply for alpha (callId "0", channel "alpha") FIRST.
    resolveAlphaOnMain?.("stale-alpha-reply");
    await new Promise((resolve) => setTimeout(resolve, 20));

    // Root's callId "0" must still be pending and resolve with root's own reply!
    expect(rootServer.pendingCallCount).toBe(1);
    resolveRootOnMain?.("fresh-root-reply");
    expect(await rootCall).toBe("fresh-root-reply");

    await pool.terminate();
  });

  it("supports worker→main callbacks via context.call() and exposes context.channel for dynamic channel setup", async () => {
    type SessionApi = {
      startSession: (label: string) => null;
      askMain: (value: number) => Promise<string>;
    };

    const pool = new WorkerPool({
      size: 1,
      createWorker: () =>
        createChannelWorker((context) => {
          const server = new WorkerRpcServer({ context });
          server.register("startSession", (label: string, ctx) => {
            if (ctx.channel !== undefined) {
              const session = server.channel(ctx.channel);
              session.register("askMain", async (value: number, childCtx) => {
                const factor = await childCtx.call<number>("getFactor", { value });
                return `${label}:${String(value * factor)}`;
              });
            }
            return null;
          });
          server.ready();
          return server;
        }),
    });

    const sessionA = createRpcClient<SessionApi>(pool).startWith("startSession", "A");
    const sessionB = createRpcClient<SessionApi>(pool).startWith("startSession", "B");

    sessionA.on("getFactor", () => 3);
    sessionB.on("getFactor", () => 10);

    expect(await sessionA.call("askMain", 4)).toBe("A:12");
    expect(await sessionB.call("askMain", 4)).toBe("B:40");

    sessionA.leave();
    expect(await sessionB.call("askMain", 5)).toBe("B:50");

    await pool.terminate();
  });

  it("supports root handler context.call() when no child channel is registered", async () => {
    type Api = {
      askMain: (value: number) => Promise<number>;
    };

    const pool = new WorkerPool({
      size: 1,
      createWorker: () =>
        createChannelWorker((context) =>
          serveWorker<Api>(
            {
              askMain: async (value, ctx) => {
                const factor = await ctx.call<number>("getFactor", { value });
                return value * factor;
              },
            },
            { context },
          ),
        ),
    });

    const rpc = createRpcClient<Api>(pool);
    rpc.on("getFactor", () => 7);

    expect(await rpc.call("askMain", 6)).toBe(42);
    await rpc.terminate();
  });
});
