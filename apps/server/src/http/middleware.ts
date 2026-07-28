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
import { readBodyCapped } from '../lib/read-body';

/**
 * Ceiling for JSON request bodies. Sized for the largest legitimate payload —
 * an extension article capture, which caps contentHTML at 5 MB and
 * textContent at 2 MB before JSON escaping — with headroom to spare.
 */
export const MAX_JSON_BYTES = 16 * 1024 * 1024;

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
 * Baseline response headers for every route.
 *
 * CSP is deliberately NOT set here: /api/assets/* ships its own far stricter
 * inert policy, and the SPA needs a different one again. Each sets its own.
 */
export function securityHeaders(): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    await next();
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('X-Frame-Options', 'DENY');
    c.header('Referrer-Policy', 'strict-origin-when-cross-origin');
    c.header('Cross-Origin-Opener-Policy', 'same-origin');
    c.header('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), interest-cohort=()');
    // Only meaningful over TLS, and actively harmful to a plain-HTTP LAN
    // deployment, so it is tied to the transport rather than the build mode.
    if (isSecureRequest(c)) {
      c.header('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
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

/**
 * The address to attribute a request to for throttling.
 *
 * `X-Forwarded-For` is honored ONLY when the operator has declared a proxy in
 * front (TRUST_PROXY=true), and then only its rightmost entry — the one the
 * trusted hop appended itself. Everything to the left was supplied by the
 * client and can say anything. Without that declaration the header is ignored
 * entirely and the kernel-supplied socket address is used, so a client cannot
 * mint a fresh throttling identity per request.
 */
export function clientIp(c: Context<AppEnv>): string {
  if (c.get('config')?.trustProxy) {
    const forwarded = c.req.header('x-forwarded-for');
    if (forwarded) {
      const hops = forwarded.split(',').map((h) => h.trim()).filter(Boolean);
      const nearest = hops[hops.length - 1];
      if (nearest) return nearest;
    }
  }
  const env = c.env as { incoming?: { socket?: { remoteAddress?: string } } } | undefined;
  return env?.incoming?.socket?.remoteAddress ?? 'local';
}

/**
 * Whether the client actually reached us over TLS — which is what decides
 * whether a `Secure` session cookie will be honored or silently dropped.
 * Deliberately NOT derived from NODE_ENV: a production build served over
 * plain HTTP would then set a cookie no browser accepts, and login would
 * fail with no visible cause.
 */
export function isSecureRequest(c: Context<AppEnv>): boolean {
  const config = c.get('config');
  if (config.publicOrigin) return config.publicOrigin.startsWith('https://');
  if (config.trustProxy && c.req.header('x-forwarded-proto') === 'https') return true;
  try {
    return new URL(c.req.url).protocol === 'https:';
  } catch {
    return false;
  }
}

export function rateLimit(limiter: RateLimiter, keyFn?: (c: Context<AppEnv>) => string): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const key = keyFn ? keyFn(c) : `u:${c.get('user')?.id ?? clientIp(c)}`;
    if (!limiter.hit(key)) throw new AppError('rate_limited', 'Too many requests, slow down');
    return next();
  };
}

export async function parseBody<T extends z.ZodTypeAny>(
  c: Context<AppEnv>,
  schema: T,
  maxBytes = MAX_JSON_BYTES
): Promise<z.infer<T>> {
  // Read through the capped reader rather than c.req.json(): the latter
  // buffers the whole body before anything can inspect its size.
  const buf = await readBodyCapped(c.req.raw, maxBytes);
  let raw: unknown;
  try {
    raw = JSON.parse(buf.toString('utf8'));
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
