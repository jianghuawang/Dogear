import type { Context } from 'hono';
import type { ErrorCode } from '@dogear/shared';

const STATUS_BY_CODE: Record<ErrorCode, number> = {
  bad_request: 400,
  validation_failed: 400,
  unauthorized: 401,
  forbidden: 403,
  not_found: 404,
  conflict: 409,
  rate_limited: 429,
  payload_too_large: 413,
  unsupported_media_type: 415,
  fetch_failed: 502,
  fetch_blocked: 400,
  extraction_failed: 422,
  translation_failed: 502,
  provider_error: 502,
  import_failed: 422,
  internal: 500,
};

export class AppError extends Error {
  constructor(
    public readonly code: ErrorCode,
    message: string,
    public readonly details?: unknown
  ) {
    super(message);
    this.name = 'AppError';
  }

  get status(): number {
    return STATUS_BY_CODE[this.code];
  }
}

export function errorResponse(c: Context, err: AppError): Response {
  return c.json(
    { error: { code: err.code, message: err.message, ...(err.details !== undefined ? { details: err.details } : {}) } },
    err.status as 400
  );
}
