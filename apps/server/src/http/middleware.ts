import crypto from 'node:crypto';
import type { Context, MiddlewareHandler } from 'hono';
import { getCookie } from 'hono/cookie';
import type { z } from 'zod';
import type { Config } from '../config';
import type { Db } from '../db/index';
import { getSessionUser, getTokenUser, SESSION_COOKIE } from '../lib/auth';
import { AppError } from '../lib/errors';
import type { Logger } from '../lib/logger';
import type { RateLimiter } from '../lib/rate-limit';

export interface AuthUser {
  id: number;
  email: string;
}

export type AuthKind = 'session' | 'token';

export interface AppEnv {
  Variables: {
    db: Db;
    config: Config;
    logger: Logger;
    requestId: string;
    user: AuthUser;
    authKind: AuthKind;
  };
}

export function requestContext(db: Db, config: Config, logger: Logger): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const requestId = crypto.randomBytes(8).toString('hex');
    c.set('db', db);
    c.set('config', config);
    c.set('logger', logger.child({ requestId }));
    c.set('requestId', requestId);
    c.header('X-Request-Id', requestId);
    const start = Date.now();
    await next();
    c.get('logger').info(
      { method: c.req.method, path: c.req.path, status: c.res.status, ms: Date.now() - start },
      'request'
    );
  };
}

/**
 * Authenticate via bearer token or session cookie.
 * `allowToken: false` restricts a route to cookie sessions (account and
 * token management, per requirement 2).
 */
export function requireAuth(opts: { allowToken?: boolean } = {}): MiddlewareHandler<AppEnv> {
  const allowToken = opts.allowToken ?? true;
  return async (c, next) => {
    const db = c.get('db');
    const authz = c.req.header('Authorization');
    if (authz?.startsWith('Bearer ')) {
      if (!allowToken) throw new AppError('forbidden', 'This endpoint requires a browser session');
      const user = getTokenUser(db, authz.slice(7).trim());
      if (!user) throw new AppError('unauthorized', 'Authentication required');
      c.set('user', user);
      c.set('authKind', 'token');
      return next();
    }
    const sessionId = getCookie(c, SESSION_COOKIE);
    if (sessionId) {
      const user = getSessionUser(db, sessionId);
      if (user) {
        c.set('user', user);
        c.set('authKind', 'session');
        checkOriginForCookieMutation(c);
        return next();
      }
    }
    throw new AppError('unauthorized', 'Authentication required');
  };
}

/**
 * Origin check on cookie-authenticated mutations (CSRF defense).
 * Token-authenticated requests are exempt (handled above).
 */
function checkOriginForCookieMutation(c: Context<AppEnv>): void {
  const method = c.req.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return;
  const origin = c.req.header('Origin');
  if (!origin) return; // same-origin non-CORS requests may omit Origin
  const config = c.get('config');
  const allowed = new Set<string>();
  if (config.publicOrigin) allowed.add(config.publicOrigin);
  if (!config.isProduction) {
    allowed.add('http://localhost:5173');
    allowed.add(`http://localhost:${config.port}`);
    allowed.add(`http://127.0.0.1:${config.port}`);
  }
  const host = c.req.header('Host');
  if (host) {
    allowed.add(`http://${host}`);
    allowed.add(`https://${host}`);
  }
  if (!allowed.has(origin)) {
    throw new AppError('forbidden', 'Origin not allowed');
  }
}

export function rateLimit(limiter: RateLimiter, keyFn?: (c: Context<AppEnv>) => string): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const key = keyFn
      ? keyFn(c)
      : `u:${c.get('user')?.id ?? c.req.header('x-forwarded-for') ?? 'anon'}`;
    if (!limiter.hit(key)) throw new AppError('rate_limited', 'Too many requests, slow down');
    return next();
  };
}

export async function parseBody<T extends z.ZodTypeAny>(c: Context<AppEnv>, schema: T): Promise<z.infer<T>> {
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    throw new AppError('bad_request', 'Request body must be JSON');
  }
  const result = schema.safeParse(raw);
  if (!result.success) {
    throw new AppError('validation_failed', 'Request validation failed', result.error.flatten());
  }
  return result.data;
}

export function parseQuery<T extends z.ZodTypeAny>(c: Context<AppEnv>, schema: T): z.infer<T> {
  const result = schema.safeParse(c.req.query());
  if (!result.success) {
    throw new AppError('validation_failed', 'Query validation failed', result.error.flatten());
  }
  return result.data;
}
