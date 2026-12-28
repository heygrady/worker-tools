import { describe, expect, it } from "vite-plus/test";

import {
  deserializeError,
  errorFromEvent,
  serializeError,
  WorkerCallAbortedError,
  WorkerCallTimeoutError,
  WorkerClosedError,
  WorkerFailedError,
  WorkerPoolError,
  WorkerPostMessageError,
  WorkerProtocolError,
  WorkerStartupTimeoutError,
} from "../src/errors.ts";

describe("errors", () => {
  it("constructs structured WorkerPoolError subclasses with codes", () => {
    expect(new WorkerStartupTimeoutError(500).code).toBe("WORKER_STARTUP_TIMEOUT");
    expect(new WorkerCallTimeoutError(250).code).toBe("WORKER_CALL_TIMEOUT");
    expect(new WorkerCallAbortedError("stop").code).toBe("WORKER_CALL_ABORTED");
    expect(new WorkerClosedError().code).toBe("WORKER_CLOSED");
    expect(new WorkerFailedError("boom").code).toBe("WORKER_FAILED");
    expect(new WorkerPostMessageError(new TypeError("bad")).code).toBe("WORKER_POST_MESSAGE");
    expect(new WorkerProtocolError("bad msg").code).toBe("WORKER_PROTOCOL_ERROR");
    expect(new WorkerProtocolError("x")).toBeInstanceOf(WorkerPoolError);
  });

  it("round-trips name, message, stack, code, cause, and custom fields", () => {
    const root = new Error("root failure");
    const err = new WorkerFailedError("outer failure", root) as WorkerFailedError & {
      detail: string;
    };
    err.detail = "extra-info";

    const serialized = serializeError(err);
    expect(serialized.name).toBe("WorkerFailedError");
    expect(serialized.message).toBe("outer failure");
    expect(serialized.code).toBe("WORKER_FAILED");
    expect(serialized.detail).toBe("extra-info");
    expect(serialized.stack).toBeDefined();

    const restored = deserializeError(serialized) as Error & { code?: string; detail?: string };
    expect(restored.name).toBe("WorkerFailedError");
    expect(restored.message).toBe("outer failure");
    expect(restored.code).toBe("WORKER_FAILED");
    expect(restored.detail).toBe("extra-info");
    expect(restored.cause).toBeInstanceOf(Error);
    expect((restored.cause as Error).message).toBe("root failure");
  });

  it("handles non-Error values in serializeError and deserializeError", () => {
    expect(serializeError("oops")).toEqual({ name: "Error", message: "oops" });
    const restored = deserializeError("raw string");
    expect(restored.message).toBe("raw string");
  });

  it("extracts errors from browser-like error events", () => {
    const inner = new Error("crash");
    expect(errorFromEvent(inner)).toBe(inner);
    expect(errorFromEvent("boom")?.message).toBe("boom");
    expect(errorFromEvent({ error: inner })).toBe(inner);
    expect(
      errorFromEvent({ message: "SyntaxError", filename: "w.js", lineno: 3, colno: 4 })?.message,
    ).toBe("SyntaxError (w.js:3:4)");
    expect(errorFromEvent({})).toBeUndefined();
  });
});
