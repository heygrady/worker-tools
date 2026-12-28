import { serializeError } from "@heygrady/worker-pool";
import type { WorkerLike, WorkerTransferable } from "@heygrady/worker-shim";

import { WorkerProtocolError } from "./errors.ts";
import { unwrapTransfer } from "./transfer.ts";
import type { RpcHandler, RpcHandlerContext, RpcMessage } from "./types.ts";

export interface WorkerRpcOptions {
  /** Explicit channel name for multiplexing. Auto-generated when omitted. */
  channel?: string;
  /** Default timeout in milliseconds for every call. No limit when omitted. */
  callTimeoutMs?: number;
  /** Hook for errors thrown by async incoming message handlers. */
  onUnhandledError?: (error: unknown) => void;
}

export function createChunks<T>(items: ReadonlyArray<T>, chunkCount: number): T[][] {
  const count = Math.max(1, Math.min(chunkCount, items.length));
  const chunks: T[][] = [];
  const chunkSize = Math.ceil(items.length / count);
  for (let start = 0; start < items.length; start += chunkSize) {
    chunks.push(items.slice(start, start + chunkSize));
  }
  return chunks;
}

export function postErrorReply(
  postMessage: (message: RpcMessage, transfer?: WorkerTransferable[]) => void,
  meta: RpcMessage["meta"],
  error: unknown,
): void {
  const serialized = serializeError(error);
  const send = (payload: unknown) => {
    postMessage({
      type: "RESPONSE_ERROR",
      payload,
      error: true,
      meta: { ...meta, isResponse: true },
    });
  };
  try {
    send(serialized);
  } catch {
    const { name, message, stack } = serialized;
    send({ name, message, ...(stack !== undefined ? { stack } : {}) });
  }
}

export async function dispatchClientIncoming(
  incoming: RpcMessage,
  worker: WorkerLike,
  handlers: ReadonlySet<RpcHandler<unknown, unknown>> | undefined,
  context: RpcHandlerContext,
): Promise<void> {
  const callId = incoming.meta?.callId;
  if (callId !== undefined) {
    if (handlers === undefined || handlers.size !== 1) {
      const count = handlers?.size ?? 0;
      postErrorReply(
        (msg, transfer) => worker.postMessage(msg, transfer),
        incoming.meta,
        new WorkerProtocolError(
          count === 0
            ? `No main-thread handler registered for "${incoming.type}"`
            : `Expected exactly one main-thread handler for "${incoming.type}", found ${String(count)}`,
        ),
      );
      return;
    }
    const handler = handlers.values().next().value;
    if (handler === undefined) {
      return;
    }
    try {
      const result = await handler(incoming.payload, context);
      const { payload, transfer } = unwrapTransfer(result);
      worker.postMessage(
        {
          type: "RESPONSE",
          payload,
          meta: { ...incoming.meta, isResponse: true },
        },
        transfer,
      );
    } catch (error) {
      postErrorReply((msg, transfer) => worker.postMessage(msg, transfer), incoming.meta, error);
    }
    return;
  }

  if (handlers !== undefined) {
    await Promise.all(
      [...handlers].map(async (handler) => {
        await handler(incoming.payload, context);
      }),
    );
  }
}
