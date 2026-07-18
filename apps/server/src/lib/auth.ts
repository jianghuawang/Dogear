import crypto from 'node:crypto';
import argon2 from 'argon2';
import { and, eq, gt, isNull, sql } from 'drizzle-orm';
import type { Db } from '../db/index';
import { apiTokens, sessions, users } from '../db/schema';

export const SESSION_COOKIE = 'dogear_session';
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

export function hashOpaque(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

export async function hashPassword(password: string): Promise<string> {
  return argon2.hash(password, { type: argon2.argon2id });
}

export async function verifyPassword(hash: string, password: string): Promise<boolean> {
  try {
    return await argon2.verify(hash, password);
  } catch {
    return false;
  }
}

export function nowIso(): string {
  return new Date().toISOString();
}

// ---------------------------------------------------------------------------
// Sessions (opaque random ids, hashed at rest)
// ---------------------------------------------------------------------------

export function createSession(db: Db, userId: number): { sessionId: string; expiresAt: string } {
  const sessionId = crypto.randomBytes(32).toString('base64url');
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS).toISOString();
  db.insert(sessions).values({ idHash: hashOpaque(sessionId), userId, createdAt: nowIso(), expiresAt }).run();
  return { sessionId, expiresAt };
}

export function getSessionUser(db: Db, sessionId: string): { id: number; email: string } | null {
  const row = db
    .select({ userId: sessions.userId, email: users.email, expiresAt: sessions.expiresAt })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(and(eq(sessions.idHash, hashOpaque(sessionId)), gt(sessions.expiresAt, nowIso())))
    .get();
  if (!row) return null;
  return { id: row.userId, email: row.email };
}

export function destroySession(db: Db, sessionId: string): void {
  db.delete(sessions).where(eq(sessions.idHash, hashOpaque(sessionId))).run();
}

// ---------------------------------------------------------------------------
// API tokens (random, hashed at rest, shown once)
// ---------------------------------------------------------------------------

export function createApiToken(db: Db, userId: number, name: string): { id: number; token: string; createdAt: string } {
  const token = `dg_${crypto.randomBytes(32).toString('base64url')}`;
  const createdAt = nowIso();
  const inserted = db
    .insert(apiTokens)
    .values({ userId, name, tokenHash: hashOpaque(token), prefix: token.slice(0, 10), createdAt })
    .returning({ id: apiTokens.id })
    .get();
  return { id: inserted.id, token, createdAt };
}

export function getTokenUser(db: Db, token: string): { id: number; email: string } | null {
  const row = db
    .select({ userId: apiTokens.userId, email: users.email, tokenId: apiTokens.id })
    .from(apiTokens)
    .innerJoin(users, eq(users.id, apiTokens.userId))
    .where(and(eq(apiTokens.tokenHash, hashOpaque(token)), isNull(apiTokens.revokedAt)))
    .get();
  if (!row) return null;
  db.update(apiTokens).set({ lastUsedAt: nowIso() }).where(eq(apiTokens.id, row.tokenId)).run();
  return { id: row.userId, email: row.email };
}

export function userCount(db: Db): number {
  const row = db.select({ n: sql<number>`count(*)` }).from(users).get();
  return row?.n ?? 0;
}
