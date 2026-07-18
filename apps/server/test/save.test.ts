import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { openDb } from '../src/db';
import { createLogger } from '../src/lib/logger';
import { ssrfTestHooks } from '../src/lib/safe-fetch';
import { createTestApp, createToken, json, register, uuid, type TestContext } from './helpers';

// 1x1 red PNG
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
);

let server: http.Server;
let base: string;

beforeAll(async () => {
  server = http.createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://x');
    switch (url.pathname) {
      case '/article': {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
        res.end(`<!doctype html>
<html><head>
  <title>The Grand Fixture Article</title>
  <link rel="canonical" href="${base}/article-canonical?utm_source=feed">
  <meta property="og:site_name" content="Fixture Site">
</head><body>
  <article>
    <h1>The Grand Fixture Article</h1>
    <p>Opening paragraph long enough for Readability to keep, containing the marvellous word syzygy and quite a lot of additional prose so that the extractor definitely considers this a real article worth keeping around for posterity.</p>
    <p>Second paragraph with an image: <img src="/img/real.png" alt="real image"> and a disguised one: <img src="/img/fake.png" alt="svg pretender"”></p>
    <p>Третий абзац с юникодом, 中文, and emoji 🎉 to exercise the pipeline with more than plain ASCII text in a paragraph that is also comfortably long.</p>
    <p>A relative <a href="/other/page">link</a> that should become absolute during ingestion of this considerably verbose paragraph of filler text.</p>
  </article>
</body></html>`);
        return;
      }
      case '/redirected-article':
        res.writeHead(301, { location: '/article' });
        res.end();
        return;
      case '/img/real.png':
        res.writeHead(200, { 'content-type': 'image/png' });
        res.end(PNG);
        return;
      case '/img/fake.png':
        // SVG disguised as PNG: must be rejected by magic-byte sniffing.
        res.writeHead(200, { 'content-type': 'image/png' });
        res.end('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
        return;
      default:
        res.writeHead(404);
        res.end();
    }
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  if (typeof addr === 'object' && addr) base = `http://127.0.0.1:${addr.port}`;
  ssrfTestHooks.allowAddress = (ip) => ip === '127.0.0.1';
});

afterAll(async () => {
  ssrfTestHooks.allowAddress = null;
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

let ctx: TestContext;
let token: string;
let cookie: string;

beforeEach(async () => {
  ctx = createTestApp();
  cookie = await register(ctx.app, 'owner@example.com');
  token = await createToken(ctx.app, cookie);
});
afterEach(() => ctx.cleanup());

describe('POST /api/save (server-side fetch + extraction)', () => {
  it('saves, archives images, rejects disguised SVG, rewrites URLs, honors rel=canonical, survives restart', async () => {
    const res = await ctx.app.request('/api/save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ url: `${base}/redirected-article`, idempotencyKey: uuid(1) }),
    });
    expect(res.status).toBe(201);
    const created = await json(res);
    const itemId = created.itemId as number;
    expect(created.title).toBe('The Grand Fixture Article');

    const detail = await json(
      await ctx.app.request(`/api/items/${itemId}`, { headers: { Authorization: `Bearer ${token}` } })
    );
    // rel=canonical applied + tracking param stripped.
    expect(detail.canonicalUrl).toBe(`${base}/article-canonical`);

    const allHtml = (detail.blocks as Array<{ html: string }>).map((b) => b.html).join('\n');
    // Real image archived and rewritten to an authenticated local asset URL.
    const assetMatch = allHtml.match(/\/api\/assets\/\d+\/[a-f0-9]+\.png/);
    expect(assetMatch).toBeTruthy();
    // Disguised SVG must NOT be stored as an asset (magic bytes reject it).
    const assetDir = path.join(ctx.config.assetsDir, String(itemId));
    const files = fs.readdirSync(assetDir);
    expect(files.length).toBe(1);
    expect(fs.readFileSync(path.join(assetDir, files[0]!)).subarray(1, 4).toString()).toBe('PNG');
    // Relative link became absolute.
    expect(allHtml).toContain(`${base}/other/page`);

    // Authenticated asset delivery with hardening headers.
    const assetRes = await ctx.app.request(assetMatch![0], { headers: { Authorization: `Bearer ${token}` } });
    expect(assetRes.status).toBe(200);
    expect(assetRes.headers.get('x-content-type-options')).toBe('nosniff');
    expect(assetRes.headers.get('content-security-policy')).toContain("default-src 'none'");
    const anonAsset = await ctx.app.request(assetMatch![0]);
    expect(anonAsset.status).toBe(401);

    // Idempotent replay converges on the same item.
    const replay = await json(
      await ctx.app.request('/api/save', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ url: `${base}/redirected-article`, idempotencyKey: uuid(1) }),
      })
    );
    expect(replay.itemId).toBe(itemId);

    // Search works.
    const found = await json(
      await ctx.app.request('/api/search?q=syzygy', { headers: { Authorization: `Bearer ${token}` } })
    );
    expect((found.results as unknown[]).length).toBe(1);

    // Restart: reopen the same database with a fresh app instance.
    const db2 = openDb({ dbPath: ctx.config.dbPath, assetsDir: ctx.config.assetsDir });
    const app2 = createApp(db2, ctx.config, createLogger('silent'));
    const login = await app2.request('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'owner@example.com', password: 'password-123456' }),
    });
    expect(login.status).toBe(200);
    const detail2 = await json(
      await app2.request(`/api/items/${itemId}`, { headers: { Authorization: `Bearer ${token}` } })
    );
    expect(detail2.title).toBe('The Grand Fixture Article');
    expect((detail2.blocks as unknown[]).length).toBeGreaterThan(2);
  });

  it('blocks private URLs at the API boundary', async () => {
    ssrfTestHooks.allowAddress = null;
    try {
      const res = await ctx.app.request('/api/save', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ url: 'http://192.168.1.1/admin', idempotencyKey: uuid(2) }),
      });
      expect(res.status).toBe(400);
      expect(((await json(res)).error as { code: string }).code).toBe('fetch_blocked');
    } finally {
      ssrfTestHooks.allowAddress = (ip) => ip === '127.0.0.1';
    }
  });
});
