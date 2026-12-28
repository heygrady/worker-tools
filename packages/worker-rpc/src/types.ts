import type { WorkerTransferable } from "@heygrady/worker-pool";

import type { TransferEnvelope } from "./transfer.ts";

export const RUN_BATCH = "__RUN_BATCH__";
export const CLOSE_CHANNEL = "__CLOSE_CHANNEL__";

export interface RpcMessageMeta {
  callId?: string;
  isResponse?: boolean;
  channel?: string;
  [key: string]: unknown;
}

export interface RpcMessage<TPayload = unknown> {
  type: string;
  payload: TPayload;
  error?: boolean;
  meta?: RpcMessageMeta;
}

export interface RpcCallOptions {
  /** Transferable objects to move (zero-copy) instead of cloning. */
  transfer?: WorkerTransferable[];
  /** Timeout in milliseconds. No limit when omitted. */
  timeout?: number;
  /** Cancel the call when this signal aborts. */
  signal?: AbortSignal;
}

export interface RpcBatchOptions {
  /** Number of chunks to split payloads into. Defaults to pool size. */
  chunkCount?: number;
  /** Timeout per chunk call in milliseconds. */
  timeout?: number;
  /** Abort signal forwarded to each chunk call. */
  signal?: AbortSignal;
}

export interface RpcMapTransferItem<T> {
  payload: T;
  transfer: WorkerTransferable[];
}

export type RpcMapItem<T> = T | TransferEnvelope<T> | RpcMapTransferItem<T>;

export interface RpcHandlerContext {
  /** Channel name for the current message, if multiplexed. */
  readonly channel: string | undefined;
  /** Fire-and-forget message back to the main thread on the same channel. */
  send(type: string, payload: unknown, transfer?: WorkerTransferable[]): void;
  /** Request/response call back to the main thread on the same channel. */
  call<TResponse = unknown>(
    type: string,
    payload: unknown,
    options?: RpcCallOptions,
  ): Promise<TResponse>;
}

export type RpcHandlerResult<TResponse> =
  | TResponse
  | TransferEnvelope<TResponse>
  | Promise<TResponse | TransferEnvelope<TResponse>>;

export type RpcHandler<TRequest = unknown, TResponse = unknown> = (
  payload: TRequest,
  context: RpcHandlerContext,
) => RpcHandlerResult<TResponse>;

/**
 * Base constraint for typed RPC handler maps without using `any`.
 * Any function `(payload: T, context: RpcHandlerContext) => R` is assignable because
 * function parameters are contravariant.
 */
export interface RpcApiBase {
  [type: string]: (payload: never, context: RpcHandlerContext) => unknown;
}

export type RpcRequest<TApi extends RpcApiBase, K extends keyof TApi> = RpcApiBase extends TApi
  ? unknown
  : Parameters<TApi[K]> extends []
    ? undefined
    : Parameters<TApi[K]>[0];

type UnwrapTransfer<T> = T extends TransferEnvelope<infer U> ? U : T;

export type RpcResponse<TApi extends RpcApiBase, K extends keyof TApi> = UnwrapTransfer<
  Awaited<ReturnType<TApi[K]>>
>;

export type RpcServerHandlers<TApi extends RpcApiBase> = {
  [K in keyof TApi]: (
    payload: RpcRequest<TApi, K>,
    context: RpcHandlerContext,
  ) => RpcHandlerResult<RpcResponse<TApi, K>>;
};

export interface RunBatchPayload {
  type: string;
  payloads: unknown[];
}

export function isRpcMessage(value: unknown): value is RpcMessage {
  return (
    value !== null &&
    typeof value === "object" &&
    "type" in value &&
    typeof (value as { type: unknown }).type === "string" &&
    "payload" in value
  );
}

export function toChannel(message: RpcMessage, channel: string): RpcMessage {
  return {
    ...message,
    meta: { ...message.meta, channel },
  };
}

export function withoutChannel(message: RpcMessage): RpcMessage {
  const { channel: _ignored, ...restMeta } = message.meta ?? {};
  return {
    ...message,
    meta: restMeta,
  };
}
