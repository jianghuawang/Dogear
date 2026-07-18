import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ThreadCapture } from '@dogear/shared';
import { createTestApp, createToken, json, register, type TestContext } from './helpers';

/**
 * Server ingestion of the representative captured-thread JSON fixture
 * (requirement 4). The fixture mirrors what the extension's extraction
 * produces from the static HTML fixture — a regression net, not proof of
 * live-X compatibility.
 */

const FIXTURE_PATH = path.join(__dirname, '..', '..', 'extension', 'test', 'fixtures', 'thread-capture.json');
const fixtureRaw = JSON.parse(fs.readFileSync(FIXTURE_PATH, 'utf8')) as unknown;

let ctx: TestContext;
let token: string;

beforeEach(async () => {
  ctx = createTestApp();
  const cookie = await register(ctx.app, 'owner@example.com');
  token = await createToken(ctx.app, cookie);
});
afterEach(() => ctx.cleanup());

describe('thread fixture ingestion', () => {
  it('fixture validates against the shared ThreadCapture schema', () => {
    const parsed = ThreadCapture.safeParse(fixtureRaw);
    expect(parsed.success).toBe(true);
  });

  it('ingests the fixture end to end with entities, quoted tweet, Unicode, and warnings intact', async () => {
    const res = await ctx.app.request('/api/captures', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify(fixtureRaw),
    });
    expect(res.status).toBe(201);
    const { itemId } = (await json(res)) as { itemId: number };

    const detail = await json(
      await ctx.app.request(`/api/items/${itemId}`, { headers: { Authorization: `Bearer ${token}` } })
    );
    expect(detail.type).toBe('thread');
    const tweets = detail.tweets as Array<Record<string, unknown>>;
    expect(tweets.length).toBe(3);

    // Unicode text (emoji + CJK) survives round-trip.
    const rootText = tweets[0]!.text as string;
    expect(rootText).toContain('🚀');
    expect(rootText).toContain('中文也支持');

    // Entity boundaries still valid as code-point offsets after storage.
    const entities = tweets[0]!.entities as Array<{ start: number; end: number; display: string }>;
    expect(entities.length).toBe(3);
    for (const ent of entities) {
      expect([...rootText].slice(ent.start, ent.end).join('')).toBe(ent.display);
    }

    // Quoted tweet stored as structure.
    const quoted = tweets[1]!.quotedTweet as { tweetId: string; text: string };
    expect(quoted.tweetId).toBe('1700000000000000009');
    expect(quoted.text).toBe('SQLite is underrated.');

    // Missing optional fields stay null.
    expect(tweets[2]!.likeCount).toBeNull();
    expect(tweets[2]!.avatarUrl).toBeNull();

    // Partial-capture warnings surface on the item.
    expect((detail.captureWarnings as string[]).join(' ')).toContain('could not be parsed');

    // Thread content is searchable (FTS) and dedupes by root tweet id.
    const found = await json(
      await ctx.app.request('/api/search?q=selfhosting', { headers: { Authorization: `Bearer ${token}` } })
    );
    expect((found.results as unknown[]).length).toBe(1);

    const again = await ctx.app.request('/api/captures', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ ...(fixtureRaw as Record<string, unknown>), idempotencyKey: 'f1e2d3c4-0000-4000-8000-000000000099' }),
    });
    expect((await json(again)).itemId).toBe(itemId);
  });

  it('rejects malformed required fields with a validation error, never an empty tweet', async () => {
    const bad = structuredClone(fixtureRaw) as { tweets: Array<Record<string, unknown>> };
    bad.tweets[0]!.tweetId = 'not-numeric';
    const res = await ctx.app.request('/api/captures', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify(bad),
    });
    expect(res.status).toBe(400);
    expect(((await json(res)).error as { code: string }).code).toBe('validation_failed');
  });
});
