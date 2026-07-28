import { Hono } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { eq } from 'drizzle-orm';
import {
  BootstrapStatus,
  CreateTokenRequest,
  LoginRequest,
  RegisterRequest,
} from '@dogear/shared';
import { apiTokens, users } from '../db/schema';
import {
  createApiToken,
  createSession,
  destroySession,
  hashPassword,
  nowIso,
  SESSION_COOKIE,
  userCount,
  verifyPassword,
} from '../lib/auth';
import { AppError } from '../lib/errors';
import { limiters } from '../lib/rate-limit';
import { clientIp, isSecureRequest, parseBody, rateLimit, requireAuth, type AppEnv } from './middleware';
import { and } from 'drizzle-orm';
import type { Context } from 'hono';

export const authRoutes = new Hono<AppEnv>();

function setSessionCookie(c: Context<AppEnv>, sessionId: string): void {
  setCookie(c, SESSION_COOKIE, sessionId, {
    httpOnly: true,
    // Keyed to the actual transport, not the build mode: a Secure cookie sent
    // over plain HTTP is discarded by the browser, which would break login
    // outright for a production container published without a TLS proxy.
    secure: isSecureRequest(c),
    sameSite: 'Lax',
    path: '/',
    maxAge: 30 * 24 * 60 * 60,
  });
}

authRoutes.get('/bootstrap', (c) => {
  const db = c.get('db');
  const config = c.get('config');
  const status: BootstrapStatus = {
    needsOwner: userCount(db) === 0,
    signupsAllowed: config.allowSignups,
  };
  return c.json(status);
});

authRoutes.post('/auth/register', rateLimit(limiters.login, (c) => `reg:${clientIp(c)}`), async (c) => {
  const db = c.get('db');
  const config = c.get('config');
  const body = await parseBody(c, RegisterRequest);

  const isFirstUser = userCount(db) === 0;
  if (!isFirstUser && !config.allowSignups) {
    throw new AppError('forbidden', 'Registration is disabled');
  }

  const email = body.email.toLowerCase().trim();
  const existing = db.select({ id: users.id }).from(users).where(eq(users.email, email)).get();
  if (existing) {
    // Constant-shape failure: same envelope as validation-style errors.
    throw new AppError('conflict', 'Unable to register with these credentials');
  }

  const passwordHash = await hashPassword(body.password);
  const user = db
    .insert(users)
    .values({ email, passwordHash, createdAt: nowIso() })
    .returning({ id: users.id, email: users.email, createdAt: users.createdAt })
    .get();

  const { sessionId } = createSession(db, user.id);
  setSessionCookie(c, sessionId);
  return c.json({ id: user.id, email: user.email, createdAt: user.createdAt }, 201);
});

authRoutes.post('/auth/login', rateLimit(limiters.login, (c) => `login:${clientIp(c)}`), async (c) => {
  const db = c.get('db');
  const body = await parseBody(c, LoginRequest);
  const email = body.email.toLowerCase().trim();

  const user = db.select().from(users).where(eq(users.email, email)).get();
  // Constant-shape failure: identical error whether the email exists or not.
  const failure = new AppError('unauthorized', 'Invalid email or password');
  if (!user) {
    // Burn comparable time to a real verify to reduce timing signal.
    await hashPassword('timing-equalizer-password');
    throw failure;
  }
  const ok = await verifyPassword(user.passwordHash, body.password);
  if (!ok) throw failure;

  const { sessionId } = createSession(db, user.id);
  setSessionCookie(c, sessionId);
  return c.json({ id: user.id, email: user.email, createdAt: user.createdAt });
});

authRoutes.post('/auth/logout', requireAuth({ allowToken: false }), (c) => {
  const sessionId = getCookie(c, SESSION_COOKIE);
  if (sessionId) destroySession(c.get('db'), sessionId);
  deleteCookie(c, SESSION_COOKIE, { path: '/' });
  return c.json({ ok: true });
});

authRoutes.get('/auth/me', requireAuth(), (c) => {
  const user = c.get('user');
  return c.json({ id: user.id, email: user.email });
});

// ---------------------------------------------------------------------------
// API tokens — session-only (tokens must not manage tokens)
// ---------------------------------------------------------------------------

authRoutes.post('/tokens', requireAuth({ allowToken: false }), async (c) => {
  const db = c.get('db');
  const user = c.get('user');
  const body = await parseBody(c, CreateTokenRequest);
  const { id, token, createdAt } = createApiToken(db, user.id, body.name);
  // The full token is returned exactly once, here.
  return c.json({ id, name: body.name, token, createdAt }, 201);
});

authRoutes.get('/tokens', requireAuth({ allowToken: false }), (c) => {
  const db = c.get('db');
  const user = c.get('user');
  const rows = db
    .select({
      id: apiTokens.id,
      name: apiTokens.name,
      prefix: apiTokens.prefix,
      createdAt: apiTokens.createdAt,
      lastUsedAt: apiTokens.lastUsedAt,
      revokedAt: apiTokens.revokedAt,
    })
    .from(apiTokens)
    .where(eq(apiTokens.userId, user.id))
    .all();
  return c.json({
    tokens: rows
      .filter((r) => r.revokedAt === null)
      .map(({ revokedAt: _r, ...rest }) => rest),
  });
});

authRoutes.delete('/tokens/:id', requireAuth({ allowToken: false }), (c) => {
  const db = c.get('db');
  const user = c.get('user');
  const id = Number(c.req.param('id'));
  if (!Number.isInteger(id)) throw new AppError('bad_request', 'Invalid token id');
  const row = db
    .select({ id: apiTokens.id })
    .from(apiTokens)
    .where(and(eq(apiTokens.id, id), eq(apiTokens.userId, user.id)))
    .get();
  if (!row) throw new AppError('not_found', 'Token not found');
  db.update(apiTokens).set({ revokedAt: nowIso() }).where(eq(apiTokens.id, id)).run();
  return c.json({ ok: true });
});
