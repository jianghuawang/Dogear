import type { z } from 'zod';
import { ApiError } from '@dogear/shared';

export class ApiClientError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string
  ) {
    super(message);
    this.name = 'ApiClientError';
  }
}

export async function api<T extends z.ZodTypeAny>(
  path: string,
  schema: T,
  init: RequestInit = {}
): Promise<z.infer<T>> {
  let res: Response;
  try {
    res = await fetch(path, {
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', ...(init.headers ?? {}) },
      ...init,
    });
  } catch {
    throw new ApiClientError(0, 'network', 'Network error — are you offline?');
  }

  if (!res.ok) {
    let code = 'internal';
    let message = `Request failed (${res.status})`;
    try {
      const body = ApiError.parse(await res.json());
      code = body.error.code;
      message = body.error.message;
    } catch {
      // non-JSON error body; keep defaults
    }
    throw new ApiClientError(res.status, code, message);
  }

  const data: unknown = await res.json();
  return schema.parse(data);
}

export function post(body: unknown): RequestInit {
  return { method: 'POST', body: JSON.stringify(body) };
}

export function put(body: unknown): RequestInit {
  return { method: 'PUT', body: JSON.stringify(body) };
}

export function patch(body: unknown): RequestInit {
  return { method: 'PATCH', body: JSON.stringify(body) };
}
