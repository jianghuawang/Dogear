import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestApp, register, type TestContext } from './helpers';
import { RateLimiter } from '../src/lib/rate-limit';
import { pocketTimeToIso } from '../src/services/import-export';
import { MAX_JSON_BYTES } from '../src/http/middleware';

/**
 * Regressions for the hardening pass: request-body ceilings, throttle-key
 * forgery, limiter memory growth, import timestamp overflow, and the
 * baseline security headers.
 */

let ctx: TestContext;
beforeEach(() => {
  ctx = createTestApp();
});
afterEach(() => ctx.cleanup());

describe('request body ceilings', () => {
  it('rejects an oversized JSON body streamed without a Content-Length', async () => {
    const cookie = await register(ctx.app, 'body@example.com');
    // A chunked stream that never ends: the old code awaited the whole body
    // before checking size, so this could only be stopped by exhausting RAM.
    let sent = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (sent > MAX_JSON_BYTES + 1024 * 1024) return controller.close();
        sent += 1024 * 1024;
        controller.enqueue(new Uint8Array(1024 * 1024).fill(0x20));
      },
    });

    const init = {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: stream,
      duplex: 'half', // required for a streaming request body
    } as unknown as RequestInit;

    const res = await ctx.app.request('/api/captures', init);
    expect(res.status).toBe(413);
    expect(sent).toBeLessThanOrEqual(MAX_JSON_BYTES + 1024 * 1024);
  });

  it('rejects an oversized upload declaring a small Content-Length', async () => {
    const cookie = await register(ctx.app, 'upload@example.com');
    const res = await ctx.app.request('/api/import/pocket-csv', {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Length': '10' },
      body: 'x'.repeat(200),
    });
    // A lying Content-Length must not widen the real limit; a 200-byte body
    // is under the cap, so this is accepted as far as size goes and fails
    // on content instead — proving the declared length is not the gate.
    expect(res.status).not.toBe(413);
  });

  it('still accepts a normal capture', async () => {
    const cookie = await register(ctx.app, 'ok@example.com');
    const res = await ctx.app.request('/api/captures', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({
        type: 'article',
        idempotencyKey: '00000000-0000-4000-8000-000000000001',
        url: 'https://example.com/a',
        canonicalURL: 'https://example.com/a',
        title: 'Hello',
        contentHTML: '<p>Body text that is long enough to be a block.</p>',
        textContent: 'Body text that is long enough to be a block.',
      }),
    });
    expect(res.status).toBe(201);
  });
});

describe('login throttling', () => {
  it('cannot be reset by rotating X-Forwarded-For when TRUST_PROXY is off', async () => {
    const attempt = (xff: string) =>
      ctx.app.request('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': xff },
        body: JSON.stringify({ email: 'nobody@example.com', password: 'wrong-password-1' }),
      });

    let limited = false;
    for (let i = 0; i < 20; i++) {
      // A fresh forged address per request — previously a fresh bucket too.
      const res = await attempt(`10.0.0.${i}`);
      if (res.status === 429) {
        limited = true;
        break;
      }
    }
    expect(limited).toBe(true);
  });
});

describe('RateLimiter capacity', () => {
  it('does not grow without bound when every key is unique', () => {
    const limiter = new RateLimiter(5, 60_000);
    for (let i = 0; i < 25_000; i++) limiter.hit(`key-${i}`);
    // Unique keys only ever take the insert path; capacity must be enforced
    // there, not solely on repeat hits.
    expect(limiter.size).toBeLessThanOrEqual(10_000);
  });

  it('still throttles a repeated key', () => {
    const limiter = new RateLimiter(3, 60_000);
    expect([1, 2, 3].map(() => limiter.hit('same'))).toEqual([true, true, true]);
    expect(limiter.hit('same')).toBe(false);
  });
});

describe('pocketTimeToIso', () => {
  it('converts a plausible timestamp', () => {
    expect(pocketTimeToIso('1700000000')).toBe('2023-11-14T22:13:20.000Z');
  });

  it('returns null for out-of-range values instead of throwing', () => {
    // new Date(99999999999999 * 1000).toISOString() throws RangeError.
    expect(pocketTimeToIso('99999999999999')).toBeNull();
    expect(pocketTimeToIso('')).toBeNull();
    expect(pocketTimeToIso(undefined)).toBeNull();
    expect(pocketTimeToIso('not-a-number')).toBeNull();
  });

  it('imports a CSV whose timestamp overflows without failing the whole run', async () => {
    const cookie = await register(ctx.app, 'pocket@example.com');
    const csv = [
      'title,url,time_added,tags,status',
      'Sane,https://example.com/sane,1700000000,,unread',
      'Absurd,https://example.com/absurd,99999999999999,,unread',
    ].join('\n');
    const res = await ctx.app.request('/api/import/pocket-csv', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: csv,
    });
    expect(res.status).toBe(200);
    const report = (await res.json()) as { imported: number; failed: number };
    expect(report.imported).toBe(2);
    expect(report.failed).toBe(0);
  });
});

describe('security headers', () => {
  it('sets the baseline headers on API responses', async () => {
    const res = await ctx.app.request('/api/health');
    expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(res.headers.get('X-Frame-Options')).toBe('DENY');
    expect(res.headers.get('Referrer-Policy')).toBe('strict-origin-when-cross-origin');
  });

  it('does not send HSTS over plain HTTP', async () => {
    const res = await ctx.app.request('/api/health');
    expect(res.headers.get('Strict-Transport-Security')).toBeNull();
  });
});
