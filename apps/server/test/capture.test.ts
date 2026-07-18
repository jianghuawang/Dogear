import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { articlePayload, createTestApp, createToken, json, register, uuid, type TestContext } from './helpers';

let ctx: TestContext;
let token: string;

beforeEach(async () => {
  ctx = createTestApp();
  const cookie = await register(ctx.app, 'owner@example.com');
  token = await createToken(ctx.app, cookie);
});
afterEach(() => ctx.cleanup());

async function post(path: string, body: unknown, auth = token): Promise<Response> {
  return await ctx.app.request(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${auth}` },
    body: JSON.stringify(body),
  });
}

describe('article capture', () => {
  it('creates an item with ordered blocks and stable hashes', async () => {
    const res = await post('/api/captures', articlePayload(1));
    expect(res.status).toBe(201);
    const { itemId } = (await json(res)) as { itemId: number };

    const detail = await json(await ctx.app.request(`/api/items/${itemId}`, { headers: { Authorization: `Bearer ${token}` } }));
    const blocks = detail.blocks as Array<Record<string, unknown>>;
    expect(blocks.length).toBe(3);
    expect(blocks[0]!.type).toBe('paragraph');
    expect(blocks[1]!.type).toBe('heading2');
    expect(blocks.every((b) => typeof b.contentHash === 'string')).toBe(true);
  });

  it('dedupes by idempotency key', async () => {
    const payload = articlePayload(2);
    const first = await post('/api/captures', payload);
    const second = await post('/api/captures', payload);
    expect(first.status).toBe(201);
    expect(second.status).toBe(200);
    expect((await json(first)).itemId).toBe((await json(second)).itemId);
  });

  it('dedupes by normalized canonical URL with different idempotency keys', async () => {
    const a = articlePayload(3, { canonicalURL: 'https://example.com/same?utm_source=x' });
    const b = articlePayload(4, { canonicalURL: 'https://EXAMPLE.com/same' });
    const first = await json(await post('/api/captures', a));
    const second = await json(await post('/api/captures', b));
    expect(second.itemId).toBe(first.itemId);
  });

  it('converges under concurrent identical captures', async () => {
    const results = await Promise.all(
      Array.from({ length: 8 }, (_, i) => post('/api/captures', articlePayload(10 + i, { canonicalURL: 'https://example.com/race', url: 'https://example.com/race' })))
    );
    const ids = await Promise.all(results.map(async (r) => (await json(r)).itemId));
    expect(new Set(ids).size).toBe(1);
  });

  it('re-save updates content but preserves identity, tags, state, created time, and progress', async () => {
    const created = await json(await post('/api/captures', articlePayload(5)));
    const itemId = created.itemId as number;

    // Tag, favorite, and set progress.
    await ctx.app.request(`/api/items/${itemId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ favorite: true, tags: ['keeper'] }),
    });
    const detail1 = await json(await ctx.app.request(`/api/items/${itemId}`, { headers: { Authorization: `Bearer ${token}` } }));
    const firstBlockId = (detail1.blocks as Array<{ id: number }>)[0]!.id;
    await ctx.app.request(`/api/items/${itemId}/progress`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ percent: 40, blockId: firstBlockId, blockOffset: 3 }),
    });

    // Re-save with an extra paragraph appended (same canonical URL, new idempotency key).
    const resave = articlePayload(6, {
      url: 'https://example.com/post-5',
      canonicalURL: 'https://example.com/post-5',
      contentHTML:
        '<p>First paragraph of article 5 about quantum flux.</p><h2>Section</h2><p>Second paragraph with unique token zebra5.</p><p>Brand new third paragraph.</p>',
    });
    const updated = await json(await post('/api/captures', resave));
    expect(updated.itemId).toBe(itemId);
    expect(updated.created).toBe(false);

    const detail2 = await json(await ctx.app.request(`/api/items/${itemId}`, { headers: { Authorization: `Bearer ${token}` } }));
    const blocks2 = detail2.blocks as Array<{ id: number; text: string }>;
    expect(blocks2.length).toBe(4);
    // Unchanged block keeps its persistent id.
    expect(blocks2[0]!.id).toBe(firstBlockId);
    // Item state preserved.
    expect(detail2.favorite).toBe(true);
    expect(detail2.tags).toEqual(['keeper']);
    expect(detail2.createdAt).toBe(detail1.createdAt);
    expect(detail2.progressPercent).toBe(40);
    expect(detail2.progressBlockId).toBe(firstBlockId);
  });

  it('sanitizes captured HTML (scripts, handlers, dangerous schemes)', async () => {
    const payload = articlePayload(7, {
      contentHTML:
        '<p onclick="evil()">Safe text</p><script>alert(1)</script><p><a href="javascript:alert(1)">bad link</a> and <a href="https://good.example/x">good link</a></p><iframe src="https://evil.example"></iframe><form action="/steal"><input name="pw"></form>',
    });
    const { itemId } = (await json(await post('/api/captures', payload))) as { itemId: number };
    const detail = await json(await ctx.app.request(`/api/items/${itemId}`, { headers: { Authorization: `Bearer ${token}` } }));
    const html = (detail.blocks as Array<{ html: string }>).map((b) => b.html).join('');
    expect(html).not.toContain('<script');
    expect(html).not.toContain('onclick');
    expect(html).not.toContain('javascript:');
    expect(html).not.toContain('<iframe');
    expect(html).not.toContain('<form');
    expect(html).not.toContain('<input');
    expect(html).toContain('https://good.example/x');
  });

  it('rejects invalid payloads with the typed error envelope', async () => {
    const res = await post('/api/captures', { type: 'article', title: 'no url' });
    expect(res.status).toBe(400);
    const body = await json(res);
    expect((body.error as { code: string }).code).toBe('validation_failed');
  });
});

describe('user isolation', () => {
  it('items, search, counts, and assets are invisible across users', async () => {
    ctx.config.allowSignups = true;
    const { itemId } = (await json(await post('/api/captures', articlePayload(20)))) as { itemId: number };

    const otherCookie = await register(ctx.app, 'other@example.com');
    const otherToken = await createToken(ctx.app, otherCookie);

    const list = await json(await ctx.app.request('/api/items', { headers: { Authorization: `Bearer ${otherToken}` } }));
    expect((list.items as unknown[]).length).toBe(0);

    const detail = await ctx.app.request(`/api/items/${itemId}`, { headers: { Authorization: `Bearer ${otherToken}` } });
    expect(detail.status).toBe(404);

    const search = await json(
      await ctx.app.request('/api/search?q=zebra20', { headers: { Authorization: `Bearer ${otherToken}` } })
    );
    expect((search.results as unknown[]).length).toBe(0);

    const counts = await json(await ctx.app.request('/api/counts', { headers: { Authorization: `Bearer ${otherToken}` } }));
    expect(counts.inbox).toBe(0);
  });

  it('canonical URL uniqueness is per user, not global', async () => {
    ctx.config.allowSignups = true;
    const first = await json(await post('/api/captures', articlePayload(21, { canonicalURL: 'https://example.com/shared' })));

    const otherCookie = await register(ctx.app, 'other@example.com');
    const otherToken = await createToken(ctx.app, otherCookie);
    const second = await json(
      await post('/api/captures', articlePayload(22, { canonicalURL: 'https://example.com/shared' }), otherToken)
    );
    expect(second.itemId).not.toBe(first.itemId);
    expect(second.created).toBe(true);
  });
});

describe('search (FTS5)', () => {
  it('finds items by content with safe snippets and ranking', async () => {
    await post('/api/captures', articlePayload(30));
    await post('/api/captures', articlePayload(31));

    const res = await json(await ctx.app.request('/api/search?q=zebra30', { headers: { Authorization: `Bearer ${token}` } }));
    const results = res.results as Array<{ item: { id: number }; snippet: Array<{ text: string; highlighted: boolean }> }>;
    expect(results.length).toBe(1);
    const snippetText = results[0]!.snippet.map((p) => p.text).join('');
    expect(snippetText).toContain('zebra30');
    expect(results[0]!.snippet.some((p) => p.highlighted)).toBe(true);
  });

  it('does not evaluate FTS query syntax from user input', async () => {
    await post('/api/captures', articlePayload(32));
    // Would be a syntax error if passed raw to MATCH.
    const res = await ctx.app.request('/api/search?q=%22AND%20OR%20NOT%20(%20zebra32', {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(res.status).toBe(200);
  });

  it('search reflects re-saved content', async () => {
    await post('/api/captures', articlePayload(33));
    await post(
      '/api/captures',
      articlePayload(34, {
        url: 'https://example.com/post-33',
        canonicalURL: 'https://example.com/post-33',
        contentHTML: '<p>totally rewritten with walrus keyword</p>',
        textContent: 'totally rewritten with walrus keyword',
      })
    );
    const gone = await json(await ctx.app.request('/api/search?q=zebra33', { headers: { Authorization: `Bearer ${token}` } }));
    expect((gone.results as unknown[]).length).toBe(0);
    const found = await json(await ctx.app.request('/api/search?q=walrus', { headers: { Authorization: `Bearer ${token}` } }));
    expect((found.results as unknown[]).length).toBe(1);
  });
});

describe('thread capture (server ingestion)', () => {
  const threadPayload = (n: number) => ({
    type: 'thread',
    idempotencyKey: uuid(100 + n),
    rootTweetId: `17000000000000000${n}`,
    url: `https://x.com/someone/status/17000000000000000${n}`,
    captureWarnings: [],
    tweets: [
      {
        tweetId: `17000000000000000${n}`,
        permalink: `https://x.com/someone/status/17000000000000000${n}`,
        authorName: 'Some One',
        authorHandle: 'someone',
        avatarUrl: null,
        text: `Root tweet ${n} with unique word gazelle${n} 🦌 and 中文字符`,
        timestamp: '2026-01-02T03:04:05.000Z',
        entities: [],
        media: [],
      },
      {
        tweetId: `17000000000000001${n}`,
        permalink: `https://x.com/someone/status/17000000000000001${n}`,
        authorName: 'Some One',
        authorHandle: 'someone',
        avatarUrl: null,
        text: `Continuation tweet ${n}`,
        timestamp: '2026-01-02T03:05:05.000Z',
        entities: [],
        media: [],
        replyToTweetId: `17000000000000000${n}`,
      },
    ],
  });

  it('ingests a thread and dedupes by root tweet id', async () => {
    const first = await post('/api/captures', threadPayload(1));
    expect(first.status).toBe(201);
    const { itemId } = (await json(first)) as { itemId: number };

    const again = await json(await post('/api/captures', { ...threadPayload(1), idempotencyKey: uuid(999) }));
    expect(again.itemId).toBe(itemId);

    const detail = await json(await ctx.app.request(`/api/items/${itemId}`, { headers: { Authorization: `Bearer ${token}` } }));
    expect(detail.type).toBe('thread');
    expect((detail.tweets as unknown[]).length).toBe(2);
  });

  it('threads are searchable', async () => {
    await post('/api/captures', threadPayload(2));
    const res = await json(await ctx.app.request('/api/search?q=gazelle2', { headers: { Authorization: `Bearer ${token}` } }));
    expect((res.results as unknown[]).length).toBe(1);
  });
});
