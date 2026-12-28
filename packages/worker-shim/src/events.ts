export class CompatMessageEvent<T = unknown> {
  public readonly data: T;
  public readonly type = "message";

  constructor(data: T) {
    this.data = data;
  }
}

export class CompatErrorEvent {
  public readonly message: string;
  public readonly filename: string;
  public readonly lineno: number;
  public readonly colno: number;
  public readonly error: Error;
  public readonly type = "error";

  constructor(error: Error) {
    this.error = error;
    this.message = error.message;
    this.filename = "";
    this.lineno = 0;
    this.colno = 0;
  }
}

export interface WorkerMessageEventLike<T = unknown> {
  readonly data: T;
  readonly type: string;
}

export interface WorkerErrorEventLike {
  readonly message: string;
  readonly filename?: string;
  readonly lineno?: number;
  readonly colno?: number;
  readonly error?: unknown;
  readonly type: string;
}

export type WorkerMessageEvent<T = unknown> = WorkerMessageEventLike<T>;
export type WorkerErrorEvent = WorkerErrorEventLike;
