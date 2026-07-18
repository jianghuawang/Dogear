import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Hono } from 'hono';
import { createApp } from '../src/app';
import { loadConfig, type Config } from '../src/config';
import { closeDb, openDb, type Db } from '../src/db';
import { createLogger } from '../src/lib/logger';
import { resetRateLimiters } from '../src/lib/rate-limit';
import type { AppEnv } from '../src/http/middleware';

export interface TestContext {
  app: Hono<AppEnv>;
  db: Db;
  config: Config;
  dataDir: string;
  cleanup: () => void;
}

export function createTestApp(): TestContext {
  resetRateLimiters();
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dogear-test-'));
  const config = loadConfig({
    DATA_DIR: dataDir,
    NODE_ENV: 'test',
    LOG_LEVEL: 'silent',
  } as NodeJS.ProcessEnv);
  const db = openDb({ dbPath: config.dbPath, assetsDir: config.assetsDir });
  const app = createApp(db, config, createLogger('silent'));
  return {
    app,
    db,
    config,
    dataDir,
    cleanup: () => {
      closeDb(db);
      fs.rmSync(dataDir, { recursive: true, force: true });
    },
  };
}

export async function json(res: Response): Promise<Record<string, unknown>> {
  return (await res.json()) as Record<string, unknown>;
}

/** Register a user and return their session cookie string. */
export async function register(app: Hono<AppEnv>, email: string, password = 'password-123456'): Promise<string> {
  const res = await app.request('/api/auth/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  if (res.status !== 201) throw new Error(`register failed: ${res.status} ${await res.text()}`);
  const setCookie = res.headers.get('set-cookie') ?? '';
  const match = setCookie.match(/dogear_session=([^;]+)/);
  if (!match) throw new Error('no session cookie');
  return `dogear_session=${match[1]}`;
}

export async function createToken(app: Hono<AppEnv>, cookie: string, name = 'test'): Promise<string> {
  const res = await app.request('/api/tokens', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify({ name }),
  });
  if (res.status !== 201) throw new Error(`token create failed: ${res.status}`);
  const body = await json(res);
  return body.token as string;
}

export function uuid(n: number): string {
  return `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
}

export function articlePayload(n: number, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    type: 'article',
    idempotencyKey: uuid(n),
    url: `https://example.com/post-${n}`,
    canonicalURL: `https://example.com/post-${n}`,
    title: `Test Article ${n}`,
    byline: 'Jane Author',
    siteName: 'Example Blog',
    publishedTime: '2026-01-01T00:00:00Z',
    contentHTML: `<p>First paragraph of article ${n} about quantum flux.</p><h2>Section</h2><p>Second paragraph with unique token zebra${n}.</p>`,
    textContent: `First paragraph of article ${n} about quantum flux. Section Second paragraph with unique token zebra${n}.`,
    excerpt: `First paragraph of article ${n}`,
    ...overrides,
  };
}
