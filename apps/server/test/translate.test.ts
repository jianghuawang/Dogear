import http from 'node:http';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { articlePayload, createTestApp, createToken, json, register, type TestContext } from './helpers';
import { __setProviderUrlForTests } from '../src/services/translate';
import { ssrfTestHooks } from '../src/lib/safe-fetch';

/**
 * Local fake of the OpenRouter chat-completions API (requirement 14: tests
 * use local fakes, never live paid services).
 */

type ProviderMode = 'ok' | 'malformed-then-ok' | 'reorder' | 'drop-one' | 'rate-limit-then-ok' | 'always-500' | 'model-404';
let mode: ProviderMode = 'ok';
let providerCalls = 0;
let maxBatchSeen = 0;
let concurrentNow = 0;
let maxConcurrent = 0;

let server: http.Server;
let base: string;

beforeAll(async () => {
  server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', async () => {
      providerCalls++;
      concurrentNow++;
      maxConcurrent = Math.max(maxConcurrent, concurrentNow);
      await new Promise((r) => setTimeout(r, 30)); // let concurrency overlap
      concurrentNow--;

      const body = JSON.parse(raw) as { messages: Array<{ role: string; content: string }>; model: string };
      const input = JSON.parse(body.messages[1]!.content) as Array<{ id: number; text: string }>;
      maxBatchSeen = Math.max(maxBatchSeen, input.length);

      const reply = (content: string, status = 200) => {
        res.writeHead(status, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ choices: [{ message: { content } }] }));
      };

      switch (mode) {
        case 'model-404':
          res.writeHead(404, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ error: { message: 'model not found' } }));
          return;
        case 'always-500':
          res.writeHead(500, { 'content-type': 'application/json' });
          res.end('{}');
          return;
        case 'rate-limit-then-ok':
          if (providerCalls === 1) {
            res.writeHead(429, { 'content-type': 'application/json' });
            res.end('{}');
            return;
          }
          break;
        case 'malformed-then-ok':
          if (providerCalls === 1) {
            reply('this is not json at all');
            return;
          }
          break;
        case 'reorder':
          reply(JSON.stringify([...input].reverse().map((x) => ({ id: x.id, text: `[XX] ${x.text}` }))));
          return;
        case 'drop-one':
          reply(JSON.stringify(input.slice(1).map((x) => ({ id: x.id, text: `[XX] ${x.text}` }))));
          return;
      }
      reply(JSON.stringify(input.map((x) => ({ id: x.id, text: `[ZH] ${x.text}` }))));
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const addr = server.address();
  if (typeof addr === 'object' && addr) base = `http://127.0.0.1:${addr.port}`;
  __setProviderUrlForTests(base);
  ssrfTestHooks.allowAddress = (ip) => ip === '127.0.0.1';
});

afterAll(async () => {
  __setProviderUrlForTests(null);
  ssrfTestHooks.allowAddress = null;
  await new Promise<void>((r) => server.close(() => r()));
});

let ctx: TestContext;
let token: string;
let cookie: string;

beforeEach(async () => {
  mode = 'ok';
  providerCalls = 0;
  maxBatchSeen = 0;
  maxConcurrent = 0;
  ctx = createTestApp();
  cookie = await register(ctx.app, 'owner@example.com');
  token = await createToken(ctx.app, cookie);
  await ctx.app.request('/api/settings/translation', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ apiKey: 'sk-or-test-key-123456', model: 'google/gemini-2.5-flash-lite', targetLanguage: 'zh-Hans' }),
  });
});
afterEach(() => ctx.cleanup());

async function post(path: string, body: unknown, auth = token): Promise<Response> {
  return await ctx.app.request(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${auth}` },
    body: JSON.stringify(body),
  });
}

async function makeArticleWithBlocks(n: number, paragraphs: number): Promise<{ itemId: number; blockIds: number[] }> {
  const html = Array.from({ length: paragraphs }, (_, i) => `<p>Paragraph number ${i} of the article about testing translation flows.</p>`).join('');
  const res = await json(await post('/api/captures', articlePayload(n, { contentHTML: html, textContent: 'text' })));
  const detail = await json(await ctx.app.request(`/api/items/${res.itemId}`, { headers: { Authorization: `Bearer ${token}` } }));
  return { itemId: res.itemId as number, blockIds: (detail.blocks as Array<{ id: number }>).map((b) => b.id) };
}

describe('translation settings', () => {
  it('never returns the raw key — masked placeholder only', async () => {
    const res = await json(await ctx.app.request('/api/settings/translation', { headers: { Authorization: `Bearer ${token}` } }));
    expect(res.apiKeyMasked).toBeTruthy();
    expect(JSON.stringify(res)).not.toContain('sk-or-test-key-123456');
  });

  it('keeps the stored key when updating other fields, and Clear removes it', async () => {
    await ctx.app.request('/api/settings/translation', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ targetLanguage: 'ja' }),
    });
    let res = await json(await ctx.app.request('/api/settings/translation', { headers: { Authorization: `Bearer ${token}` } }));
    expect(res.apiKeyMasked).toBeTruthy();
    expect(res.targetLanguage).toBe('ja');

    await post('/api/settings/translation/clear', {});
    res = await json(await ctx.app.request('/api/settings/translation', { headers: { Authorization: `Bearer ${token}` } }));
    expect(res.apiKeyMasked).toBeNull();
  });

  it('Test reports an unavailable model clearly', async () => {
    mode = 'model-404';
    const res = await json(await post('/api/settings/translation/test', {}));
    expect(res.ok).toBe(false);
    expect(String(res.message)).toMatch(/unavailable/i);
  });
});

describe('translation', () => {
  it('translates blocks, batches ≤10 per request, ≤3 concurrent, caches results', async () => {
    const { itemId, blockIds } = await makeArticleWithBlocks(1, 25);
    const res = await json(await post('/api/translate', { itemId, targetLanguage: 'zh-Hans', blockIds }));
    const blocksOut = res.blocks as Array<{ blockId: number; status: string; text: string | null }>;
    expect(blocksOut.length).toBe(25);
    expect(blocksOut.every((b) => b.status === 'ok')).toBe(true);
    expect(blocksOut[0]!.text).toContain('[ZH]');
    expect(maxBatchSeen).toBeLessThanOrEqual(10);
    expect(maxConcurrent).toBeLessThanOrEqual(3);
    expect(blocksOut.map((b) => b.blockId)).toEqual(blockIds); // never reordered

    // Cache: second request makes zero provider calls.
    const callsBefore = providerCalls;
    const res2 = await json(await post('/api/translate', { itemId, targetLanguage: 'zh-Hans', blockIds }));
    expect(providerCalls).toBe(callsBefore);
    expect((res2.blocks as Array<{ status: string }>).every((b) => b.status === 'ok')).toBe(true);
  });

  it('retries malformed responses with bounded backoff', async () => {
    mode = 'malformed-then-ok';
    const { itemId, blockIds } = await makeArticleWithBlocks(2, 2);
    const res = await json(await post('/api/translate', { itemId, targetLanguage: 'zh-Hans', blockIds }));
    expect((res.blocks as Array<{ status: string }>).every((b) => b.status === 'ok')).toBe(true);
    expect(providerCalls).toBeGreaterThanOrEqual(2);
  });

  it('retries rate-limited responses', async () => {
    mode = 'rate-limit-then-ok';
    const { itemId, blockIds } = await makeArticleWithBlocks(3, 2);
    const res = await json(await post('/api/translate', { itemId, targetLanguage: 'zh-Hans', blockIds }));
    expect((res.blocks as Array<{ status: string }>).every((b) => b.status === 'ok')).toBe(true);
  });

  it('rejects reordered and dropped provider responses instead of accepting them', async () => {
    mode = 'reorder';
    const { itemId, blockIds } = await makeArticleWithBlocks(4, 3);
    const res = await json(await post('/api/translate', { itemId, targetLanguage: 'zh-Hans', blockIds }));
    expect((res.blocks as Array<{ status: string }>).every((b) => b.status === 'error')).toBe(true);

    mode = 'drop-one';
    const res2 = await json(await post('/api/translate', { itemId, targetLanguage: 'ja', blockIds }));
    expect((res2.blocks as Array<{ status: string }>).every((b) => b.status === 'error')).toBe(true);
  });

  it('reports per-block errors when the provider is down', async () => {
    mode = 'always-500';
    const { itemId, blockIds } = await makeArticleWithBlocks(5, 2);
    const res = await json(await post('/api/translate', { itemId, targetLanguage: 'zh-Hans', blockIds }));
    const blocksOut = res.blocks as Array<{ status: string; error: string | null }>;
    expect(blocksOut.every((b) => b.status === 'error')).toBe(true);
  });

  it('skips blocks already in the target language', async () => {
    const html = '<p>这一段完全是中文内容，应该被跳过因为目标语言就是中文。</p><p>This English paragraph should be translated of course.</p>';
    const created = await json(await post('/api/captures', articlePayload(6, { contentHTML: html })));
    const detail = await json(await ctx.app.request(`/api/items/${created.itemId}`, { headers: { Authorization: `Bearer ${token}` } }));
    const ids = (detail.blocks as Array<{ id: number }>).map((b) => b.id);
    const res = await json(await post('/api/translate', { itemId: created.itemId, targetLanguage: 'zh-Hans', blockIds: ids }));
    const blocksOut = res.blocks as Array<{ status: string }>;
    expect(blocksOut[0]!.status).toBe('skipped');
    expect(blocksOut[1]!.status).toBe('ok');
  });

  it('translation cache is user-isolated', async () => {
    ctx.config.allowSignups = true;
    const { itemId, blockIds } = await makeArticleWithBlocks(7, 1);
    await post('/api/translate', { itemId, targetLanguage: 'zh-Hans', blockIds });

    const otherCookie = await register(ctx.app, 'other@example.com');
    const otherToken = await createToken(ctx.app, otherCookie);
    const res = await post('/api/translate', { itemId, targetLanguage: 'zh-Hans', blockIds }, otherToken);
    expect(res.status).toBe(404); // other user cannot even see the item
  });

  it('translates threads by tweet row id', async () => {
    const thread = {
      type: 'thread',
      idempotencyKey: '00000000-0000-4000-8000-000000000777',
      rootTweetId: '1950000000000000001',
      url: 'https://x.com/a/status/1950000000000000001',
      captureWarnings: [],
      tweets: [
        {
          tweetId: '1950000000000000001',
          permalink: 'https://x.com/a/status/1950000000000000001',
          authorName: 'A',
          authorHandle: 'a',
          avatarUrl: null,
          text: 'An English tweet that certainly needs translating.',
          timestamp: '2026-01-01T00:00:00.000Z',
          entities: [],
          media: [],
        },
      ],
    };
    const { itemId } = (await json(await post('/api/captures', thread))) as { itemId: number };
    const detail = await json(await ctx.app.request(`/api/items/${itemId}`, { headers: { Authorization: `Bearer ${token}` } }));
    const tweetRowIds = (detail.tweets as Array<{ id: number }>).map((t) => t.id);
    const res = await json(await post('/api/translate', { itemId, targetLanguage: 'zh-Hans', blockIds: tweetRowIds }));
    expect((res.blocks as Array<{ status: string; text: string }>)[0]!.text).toContain('[ZH]');
  });

  it('selection translate works inline', async () => {
    const res = await json(await post('/api/translate/selection', { text: 'Hello world', targetLanguage: 'zh-Hans' }));
    expect(res.text).toContain('[ZH]');
  });
});
