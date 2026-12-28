import type { WorkerTransferable } from "@heygrady/worker-pool";

export const TRANSFER_BRAND = Symbol.for("@heygrady/worker-rpc/transfer");

/**
 * Branded envelope carrying a payload alongside its transferable list.
 * Because it is branded with a Symbol, it can never collide with user objects
 * that happen to have a `{ payload }` property.
 */
export interface TransferEnvelope<T> {
  readonly [TRANSFER_BRAND]: true;
  readonly payload: T;
  readonly transfer: WorkerTransferable[];
}

export function withTransfer<T>(payload: T, transfer: WorkerTransferable[]): TransferEnvelope<T> {
  return {
    [TRANSFER_BRAND]: true,
    payload,
    transfer,
  };
}

export function isTransferEnvelope(value: unknown): value is TransferEnvelope<unknown> {
  return (
    value !== null &&
    typeof value === "object" &&
    TRANSFER_BRAND in value &&
    (value as Record<symbol, unknown>)[TRANSFER_BRAND] === true
  );
}

/**
 * Extract payload and transferables from either a branded `TransferEnvelope` or a plain value.
 */
export function unwrapTransfer(value: unknown): {
  payload: unknown;
  transfer: WorkerTransferable[];
} {
  if (isTransferEnvelope(value)) {
    return {
      payload: value.payload,
      transfer: value.transfer,
    };
  }
  return { payload: value, transfer: [] };
}

/**
 * Extract payload and transferables for `map()` items, accepting plain payloads,
 * branded `withTransfer(...)` envelopes, or explicit `{ payload, transfer }` objects
 * where `transfer` is an array and no extra keys exist.
 */
export function unwrapMapItem(item: unknown): {
  payload: unknown;
  transfer: WorkerTransferable[];
} {
  if (isTransferEnvelope(item)) {
    return {
      payload: item.payload,
      transfer: item.transfer,
    };
  }
  if (
    item !== null &&
    typeof item === "object" &&
    "payload" in item &&
    "transfer" in item &&
    Array.isArray((item as { transfer: unknown }).transfer) &&
    Object.keys(item).every((key) => key === "payload" || key === "transfer")
  ) {
    const record = item as { payload: unknown; transfer: WorkerTransferable[] };
    return { payload: record.payload, transfer: record.transfer };
  }
  return { payload: item, transfer: [] };
}
