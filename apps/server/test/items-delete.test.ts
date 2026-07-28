import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { articlePayload, createTestApp, createToken, json, register, type TestContext } from './helpers';

let ctx: TestContext;
let token: string;

beforeEach(async () => {
  ctx = createTestApp();
  const cookie = await register(ctx.app, 'owner@example.com');
  token = await createToken(ctx.app, cookie);
});

afterEach(() => ctx.cleanup());

function auth(authToken = token): { Authorization: string } {
  return { Authorization: `Bearer ${authToken}` };
}

async function capture(n: number): Promise<number> {
  const res = await ctx.app.request('/api/captures', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...auth() },
    body: JSON.stringify(articlePayload(n)),
  });
  expect(res.status).toBe(201);
  return ((await json(res)) as { itemId: number }).itemId;
}

function tableCount(table: string, itemId: number): number {
  const allowed = new Set(['items', 'blocks', 'item_tags', 'assets', 'annotations', 'translations', 'idempotency_keys']);
  if (!allowed.has(table)) throw new Error(`Unexpected table: ${table}`);
  return (ctx.db.$client.prepare(`SELECT count(*) AS count FROM ${table} WHERE ${table === 'items' ? 'id' : 'item_id'} = ?`).get(itemId) as { count: number }).count;
}

describe('DELETE /api/items/:id', () => {
  it('deletes an owned item everywhere, cascades related rows, and removes its asset directory', async () => {
    const itemId = await capture(401);

    const patch = await ctx.app.request(`/api/items/${itemId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', ...auth() },
      body: JSON.stringify({ favorite: true, tags: ['delete-me'] }),
    });
    expect(patch.status).toBe(200);

    const detail = await json(await ctx.app.request(`/api/items/${itemId}`, { headers: auth() }));
    const block = (detail.blocks as Array<{ id: number; contentHash: string }>)[0]!;
    const itemRow = ctx.db.$client.prepare('SELECT user_id AS userId FROM items WHERE id = ?').get(itemId) as { userId: number };

    const annotation = await ctx.app.request('/api/annotations', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...auth() },
      body: JSON.stringify({
        itemId,
        kind: 'note',
        color: 'yellow',
        anchor: { kind: 'textQuote', exact: 'quantum flux', prefix: 'article 401 about ', suffix: '.' },
        note: 'delete cascade note',
      }),
    });
    expect(annotation.status).toBe(201);

    ctx.db.$client
      .prepare(
        `INSERT INTO translations (user_id, item_id, block_hash, target_language, model, text, created_at)
         VALUES (?, ?, ?, 'fr', 'test-model', 'traduction', ?)`
      )
      .run(itemRow.userId, itemId, block.contentHash, new Date().toISOString());
    ctx.db.$client
      .prepare(
        `INSERT INTO assets (user_id, item_id, filename, mime, bytes, created_at)
         VALUES (?, ?, 'saved.png', 'image/png', 4, ?)`
      )
      .run(itemRow.userId, itemId, new Date().toISOString());

    const assetDir = path.join(ctx.config.assetsDir, String(itemId));
    fs.mkdirSync(assetDir, { recursive: true });
    fs.writeFileSync(path.join(assetDir, 'saved.png'), 'data');

    for (const table of ['items', 'blocks', 'item_tags', 'assets', 'annotations', 'translations', 'idempotency_keys']) {
      expect(tableCount(table, itemId), table).toBeGreaterThan(0);
    }
    expect((ctx.db.$client.prepare('SELECT count(*) AS count FROM items_fts WHERE rowid = ?').get(itemId) as { count: number }).count).toBe(1);

    const deleted = await ctx.app.request(`/api/items/${itemId}`, { method: 'DELETE', headers: auth() });
    expect(deleted.status).toBe(200);
    expect(await json(deleted)).toEqual({ ok: true });

    expect((await ctx.app.request(`/api/items/${itemId}`, { headers: auth() })).status).toBe(404);

    const list = await json(await ctx.app.request('/api/items', { headers: auth() }));
    expect((list.items as Array<{ id: number }>).some((item) => item.id === itemId)).toBe(false);

    const counts = await json(await ctx.app.request('/api/counts', { headers: auth() }));
    expect(counts.inbox).toBe(0);
    expect(counts.favorites).toBe(0);
    expect(counts.tags).toEqual([{ name: 'delete-me', count: 0 }]);

    const search = await json(await ctx.app.request('/api/search?q=zebra401', { headers: auth() }));
    expect(search.results).toEqual([]);

    for (const table of ['items', 'blocks', 'item_tags', 'assets', 'annotations', 'translations', 'idempotency_keys']) {
      expect(tableCount(table, itemId), table).toBe(0);
    }
    expect((ctx.db.$client.prepare('SELECT count(*) AS count FROM items_fts WHERE rowid = ?').get(itemId) as { count: number }).count).toBe(0);
    expect(fs.existsSync(assetDir)).toBe(false);

    const repeated = await ctx.app.request(`/api/items/${itemId}`, { method: 'DELETE', headers: auth() });
    expect(repeated.status).toBe(404);
  });

  it('returns 404 to another user without deleting the item or its assets', async () => {
    const itemId = await capture(402);
    const assetDir = path.join(ctx.config.assetsDir, String(itemId));
    fs.mkdirSync(assetDir, { recursive: true });
    fs.writeFileSync(path.join(assetDir, 'keep.txt'), 'keep');

    ctx.config.allowSignups = true;
    const otherCookie = await register(ctx.app, 'other@example.com');
    const otherToken = await createToken(ctx.app, otherCookie);

    const denied = await ctx.app.request(`/api/items/${itemId}`, { method: 'DELETE', headers: auth(otherToken) });
    expect(denied.status).toBe(404);
    expect(tableCount('items', itemId)).toBe(1);
    expect(fs.existsSync(path.join(assetDir, 'keep.txt'))).toBe(true);
    expect((await ctx.app.request(`/api/items/${itemId}`, { headers: auth() })).status).toBe(200);
  });
});
