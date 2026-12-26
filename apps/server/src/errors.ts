import type { ApiErrorBody } from '@toram/core';
import type { ZodType } from 'zod';
import { zodErrorList } from '@toram/core';

/** Error dengan status HTTP & kode yang bisa dibaca klien. */
export class HttpError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly code: string,
    message: string,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = 'HttpError';
  }

  toBody(): ApiErrorBody {
    return errorBody(this.code, this.message, this.details);
  }
}

export function errorBody(code: string, message: string, details?: unknown): ApiErrorBody {
  return { error: details === undefined ? { code, message } : { code, message, details } };
}

/** Validasi body dengan zod; lempar HttpError 400 bila gagal. */
export function parseWith<T>(schema: ZodType<T>, input: unknown, code = 'VALIDATION_ERROR'): T {
  const result = schema.safeParse(input ?? {});
  if (result.success) return result.data;
  throw new HttpError(400, code, result.error.issues[0]?.message ?? 'Data tidak valid.', {
    issues: zodErrorList(result.error),
  });
}
