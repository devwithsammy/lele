import type { ApiErrorCode } from '../../types/index';

export class TransferHttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: ApiErrorCode | 'network' | 'aborted',
    message: string,
  ) {
    super(message);
    this.name = 'TransferHttpError';
  }

  /** Whether trying the same request again could succeed. */
  get retryable(): boolean {
    if (this.code === 'aborted') return false;
    if (this.code === 'network') return true;
    if (this.code === 'hash_mismatch' || this.code === 'length_mismatch') return true;
    return this.status === 408 || this.status === 429 || this.status >= 500;
  }
}

export function isAbortError(err: unknown): boolean {
  return (
    (err instanceof TransferHttpError && err.code === 'aborted') ||
    (err instanceof Error && err.name === 'AbortError')
  );
}
