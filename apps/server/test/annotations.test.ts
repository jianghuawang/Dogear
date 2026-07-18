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

async function makeArticle(n: number): Promise<number> {
  const res = await post('/api/captures', articlePayload(n));
  return ((await json(res)) as { itemId: number }).itemId;
}

describe('annotations API', () => {
  it('creates, lists, updates, and deletes a highlight', async () => {
    const itemId = await makeArticle(1);
    const createRes = await post('/api/annotations', {
      itemId,
      kind: 'highlight',
      color: 'green',
      anchor: { kind: 'textQuote', exact: 'quantum flux', prefix: 'article 1 about ', suffix: '.' },
      note: 'interesting',
    });
    expect(createRes.status).toBe(201);
    const ann = (await json(createRes)) as { id: number; orphaned: boolean };
    expect(ann.orphaned).toBe(false);

    const list = await json(await ctx.app.request(`/api/items/${itemId}/annotations`, { headers: { Authorization: `Bearer ${token}` } }));
    expect((list.annotations as unknown[]).length).toBe(1);

    const patch = await ctx.app.request(`/api/annotations/${ann.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ color: 'pink', note: 'updated note' }),
    });
    expect(((await json(patch)) as { color: string }).color).toBe('pink');

    const del = await ctx.app.request(`/api/annotations/${ann.id}`, { method: 'DELETE', headers: { Authorization: `Bearer ${token}` } });
    expect(del.status).toBe(200);
  });

  it('rejects anchors that cannot be resolved unambiguously', async () => {
    const itemId = await makeArticle(2);
    const res = await post('/api/annotations', {
      itemId,
      kind: 'highlight',
      color: 'yellow',
      anchor: { kind: 'textQuote', exact: 'text that simply does not exist anywhere in this document', prefix: '', suffix: '' },
    });
    expect(res.status).toBe(409);
  });

  it('notes and highlight text are searchable via FTS', async () => {
    const itemId = await makeArticle(3);
    await post('/api/annotations', {
      itemId,
      kind: 'note',
      color: 'yellow',
      anchor: { kind: 'textQuote', exact: 'quantum flux', prefix: 'article 3 about ', suffix: '.' },
      note: 'my unique note about xylophones',
    });
    const found = await json(await ctx.app.request('/api/search?q=xylophones', { headers: { Authorization: `Bearer ${token}` } }));
    expect((found.results as unknown[]).length).toBe(1);
  });

  it('re-save preserves resolved annotations and orphans the vanished ones', async () => {
    const itemId = await makeArticle(4);
    const keep = await json(await post('/api/annotations', {
      itemId,
      kind: 'highlight',
      color: 'yellow',
      anchor: { kind: 'textQuote', exact: 'First paragraph of article 4', prefix: '', suffix: ' about' },
    }));
    const lose = await json(await post('/api/annotations', {
      itemId,
      kind: 'highlight',
      color: 'blue',
      anchor: { kind: 'textQuote', exact: 'unique token zebra4', prefix: 'with ', suffix: '.' },
    }));

    // Re-save: first paragraph kept, zebra sentence replaced entirely.
    await post('/api/captures', articlePayload(5, {
      url: 'https://example.com/post-4',
      canonicalURL: 'https://example.com/post-4',
      contentHTML: '<p>First paragraph of article 4 about quantum flux.</p><p>An entirely new second paragraph with no common phrasing whatsoever.</p>',
      textContent: 'First paragraph of article 4 about quantum flux. An entirely new second paragraph with no common phrasing whatsoever.',
    }));

    const list = await json(await ctx.app.request(`/api/items/${itemId}/annotations`, { headers: { Authorization: `Bearer ${token}` } }));
    const anns = list.annotations as Array<{ id: number; orphaned: boolean }>;
    expect(anns.length).toBe(2);
    expect(anns.find((a) => a.id === (keep as { id: number }).id)!.orphaned).toBe(false);
    expect(anns.find((a) => a.id === (lose as { id: number }).id)!.orphaned).toBe(true);
  });

  it('thread annotations use tweetOffset anchors validated against tweet text', async () => {
    const thread = {
      type: 'thread',
      idempotencyKey: uuid(300),
      rootTweetId: '1900000000000000001',
      url: 'https://x.com/a/status/1900000000000000001',
      captureWarnings: [],
      tweets: [
        {
          tweetId: '1900000000000000001',
          permalink: 'https://x.com/a/status/1900000000000000001',
          authorName: 'A',
          authorHandle: 'a',
          avatarUrl: null,
          text: 'Emoji 🚀 first, then annotated words follow here.',
          timestamp: '2026-01-01T00:00:00.000Z',
          entities: [],
          media: [],
        },
      ],
    };
    const { itemId } = (await json(await post('/api/captures', thread))) as { itemId: number };

    const text = 'Emoji 🚀 first, then annotated words follow here.';
    const cps = [...text];
    const start = cps.indexOf('a'); // start of "annotated"
    const exact = cps.slice(21, 36).join('');
    const good = await post('/api/annotations', {
      itemId,
      kind: 'highlight',
      color: 'purple',
      anchor: { kind: 'tweetOffset', tweetId: '1900000000000000001', start: 21, end: 36, exact },
    });
    expect(good.status).toBe(201);
    expect(start).toBeGreaterThan(0);

    const bad = await post('/api/annotations', {
      itemId,
      kind: 'highlight',
      color: 'purple',
      anchor: { kind: 'tweetOffset', tweetId: '1900000000000000001', start: 21, end: 36, exact: 'mismatched text!' },
    });
    expect(bad.status).toBe(409);

    const wrongKind = await post('/api/annotations', {
      itemId,
      kind: 'highlight',
      color: 'purple',
      anchor: { kind: 'textQuote', exact: 'annotated words', prefix: '', suffix: '' },
    });
    expect(wrongKind.status).toBe(400);
  });

  it('annotations are user-isolated', async () => {
    ctx.config.allowSignups = true;
    const itemId = await makeArticle(6);
    const ann = (await json(await post('/api/annotations', {
      itemId,
      kind: 'highlight',
      color: 'yellow',
      anchor: { kind: 'textQuote', exact: 'quantum flux', prefix: 'article 6 about ', suffix: '.' },
    }))) as { id: number };

    const otherCookie = await register(ctx.app, 'other@example.com');
    const otherToken = await createToken(ctx.app, otherCookie);
    const list = await ctx.app.request(`/api/items/${itemId}/annotations`, { headers: { Authorization: `Bearer ${otherToken}` } });
    expect(list.status).toBe(404);
    const del = await ctx.app.request(`/api/annotations/${ann.id}`, { method: 'DELETE', headers: { Authorization: `Bearer ${otherToken}` } });
    expect(del.status).toBe(404);
  });
});
