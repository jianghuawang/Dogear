import http from 'node:http';
import zlib from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { isFakeIpDnsAnswer, safeFetch, SafeFetchError, ssrfTestHooks, validateRemoteUrl } from '../src/lib/safe-fetch';

/**
 * Fixture server on loopback. The SSRF guard blocks loopback by design, so
 * these tests whitelist 127.0.0.1 through the Vitest-only hook — the guard
 * logic itself is separately tested against real private ranges below and in
 * ip-guard.test.ts.
 */

let server: http.Server;
let base: string;

beforeAll(async () => {
  server = http.createServer((req, res) => {
    const url = new URL(req.url ?? '/', base);
    switch (url.pathname) {
      case '/ok':
        res.writeHead(200, { 'content-type': 'text/html' });
        res.end('<html><body>hello</body></html>');
        return;
      case '/gzip': {
        const body = zlib.gzipSync(Buffer.from('x'.repeat(1000)));
        res.writeHead(200, { 'content-type': 'text/plain', 'content-encoding': 'gzip' });
        res.end(body);
        return;
      }
      case '/bomb': {
        // 60 KB compressed -> ~60 MB decompressed
        const body = zlib.gzipSync(Buffer.alloc(60 * 1024 * 1024));
        res.writeHead(200, { 'content-type': 'text/plain', 'content-encoding': 'gzip' });
        res.end(body);
        return;
      }
      case '/big':
        res.writeHead(200, { 'content-type': 'text/plain', 'content-length': String(5 * 1024 * 1024) });
        res.end(Buffer.alloc(5 * 1024 * 1024));
        return;
      case '/redirect-private':
        res.writeHead(302, { location: 'http://169.254.169.254/latest/meta-data/' });
        res.end();
        return;
      case '/redirect-loop':
        res.writeHead(302, { location: '/redirect-loop' });
        res.end();
        return;
      case '/redirect-ok':
        res.writeHead(302, { location: '/ok' });
        res.end();
        return;
      case '/slow':
        // Never responds within the test window.
        setTimeout(() => res.end('late'), 60_000);
        return;
      case '/png-pretender':
        res.writeHead(200, { 'content-type': 'text/html' });
        res.end('<html>not an image</html>');
        return;
      default:
        res.writeHead(404, { 'content-type': 'text/plain' });
        res.end('nope');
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

async function reason(p: Promise<unknown>): Promise<string> {
  try {
    await p;
    return 'no-error';
  } catch (err) {
    if (err instanceof SafeFetchError) return err.reason;
    throw err;
  }
}

describe('validateRemoteUrl', () => {
  // These tests exercise the raw guard: disable the loopback whitelist.
  let savedHook: typeof ssrfTestHooks.allowAddress;
  beforeAll(() => {
    savedHook = ssrfTestHooks.allowAddress;
    ssrfTestHooks.allowAddress = null;
  });
  afterAll(() => {
    ssrfTestHooks.allowAddress = savedHook;
  });

  it('rejects non-http schemes and credentials', async () => {
    expect(await reason(validateRemoteUrl('ftp://example.com/'))).toBe('blocked_url');
    expect(await reason(validateRemoteUrl('https://u:p@example.com/'))).toBe('blocked_url');
  });

  it('rejects literal private IPv4 targets including alternative forms', async () => {
    expect(await reason(validateRemoteUrl('http://127.0.0.1/'))).toBe('blocked_ip');
    expect(await reason(validateRemoteUrl('http://10.1.2.3/'))).toBe('blocked_ip');
    expect(await reason(validateRemoteUrl('http://169.254.169.254/'))).toBe('blocked_ip');
    // WHATWG URL canonicalizes decimal/hex/octal single-number hosts to dotted quads.
    expect(await reason(validateRemoteUrl('http://2130706433/'))).toBe('blocked_ip'); // 127.0.0.1
    expect(await reason(validateRemoteUrl('http://0x7f000001/'))).toBe('blocked_ip');
    expect(await reason(validateRemoteUrl('http://017700000001/'))).toBe('blocked_ip');
  });

  it('rejects literal private IPv6 targets', async () => {
    expect(await reason(validateRemoteUrl('http://[::1]/'))).toBe('blocked_ip');
    expect(await reason(validateRemoteUrl('http://[fe80::1]/'))).toBe('blocked_ip');
    expect(await reason(validateRemoteUrl('http://[::ffff:192.168.0.1]/'))).toBe('blocked_ip');
  });

  it('still rejects literal fake-IP-range targets (exemption is DNS-answer-only)', async () => {
    expect(await reason(validateRemoteUrl('http://198.18.2.246/'))).toBe('blocked_ip');
    expect(await reason(validateRemoteUrl('http://198.19.0.1/'))).toBe('blocked_ip');
  });
});

describe('isFakeIpDnsAnswer', () => {
  it('recognizes answers entirely within 198.18.0.0/15', () => {
    expect(isFakeIpDnsAnswer(['198.18.2.246'])).toBe(true);
    expect(isFakeIpDnsAnswer(['198.18.0.1', '198.19.255.254'])).toBe(true);
  });

  it('rejects empty, mixed, and out-of-range answers', () => {
    expect(isFakeIpDnsAnswer([])).toBe(false);
    expect(isFakeIpDnsAnswer(['198.18.0.1', '93.184.216.34'])).toBe(false);
    expect(isFakeIpDnsAnswer(['198.20.0.1'])).toBe(false);
    expect(isFakeIpDnsAnswer(['198.17.0.1'])).toBe(false);
    expect(isFakeIpDnsAnswer(['10.0.0.1'])).toBe(false);
    expect(isFakeIpDnsAnswer(['::ffff:198.18.0.1'])).toBe(false); // v6 forms stay strict
  });
});

describe('safeFetch', () => {
  it('fetches a normal page', async () => {
    const res = await safeFetch(`${base}/ok`, { expectedMime: ['text/html'] });
    expect(res.status).toBe(200);
    expect(res.body.toString()).toContain('hello');
  });

  it('decompresses gzip within limits', async () => {
    const res = await safeFetch(`${base}/gzip`);
    expect(res.body.length).toBe(1000);
  });

  it('rejects decompression bombs', async () => {
    expect(await reason(safeFetch(`${base}/bomb`, { maxDecompressedBytes: 1024 * 1024 }))).toBe('too_large');
  });

  it('rejects oversized bodies', async () => {
    expect(await reason(safeFetch(`${base}/big`, { maxCompressedBytes: 1024 * 1024 }))).toBe('too_large');
  });

  it('follows same-host redirects', async () => {
    const res = await safeFetch(`${base}/redirect-ok`);
    expect(res.body.toString()).toContain('hello');
    expect(res.finalUrl).toBe(`${base}/ok`);
  });

  it('blocks redirects to private hosts', async () => {
    expect(await reason(safeFetch(`${base}/redirect-private`))).toBe('blocked_ip');
  });

  it('caps redirect chains', async () => {
    expect(await reason(safeFetch(`${base}/redirect-loop`))).toBe('too_many_redirects');
  });

  it('verifies expected MIME type', async () => {
    expect(await reason(safeFetch(`${base}/png-pretender`, { expectedMime: ['image/'] }))).toBe('bad_mime');
  });

  it('enforces the total timeout', async () => {
    expect(await reason(safeFetch(`${base}/slow`))).toBe('timeout');
  }, 25_000);
});
