import dns from 'node:dns/promises';
import net from 'node:net';
import zlib from 'node:zlib';
import { Agent, request } from 'undici';
import { isBlockedIp } from './ip-guard';

/**
 * The single SSRF-safe fetcher (requirement 6). Used for /api/save, redirect
 * following, canonical discovery, image archiving, YouTube metadata, and every
 * other server-side remote fetch.
 *
 * - HTTP(S) only; URLs with credentials rejected.
 * - Every A/AAAA answer is resolved and validated; any blocked answer rejects
 *   the whole fetch (mixed public/private DNS answers are treated as hostile).
 * - DNS rebinding is mitigated by connecting to a validated address via a
 *   pinned lookup while TLS keeps verifying the original hostname.
 * - ≤ 5 redirects, each hop fully re-validated.
 * - Separate connect timeout and a 15 s total deadline.
 * - Compressed and decompressed byte caps enforced during streaming.
 * - Content-Type verified against the caller's expectation.
 */

export class SafeFetchError extends Error {
  constructor(
    message: string,
    public readonly reason:
      | 'blocked_url'
      | 'blocked_ip'
      | 'dns_failed'
      | 'too_many_redirects'
      | 'timeout'
      | 'too_large'
      | 'bad_mime'
      | 'http_error'
      | 'network'
  ) {
    super(message);
    this.name = 'SafeFetchError';
  }
}

const MAX_REDIRECTS = 5;
const TOTAL_TIMEOUT_MS = 15_000;
const CONNECT_TIMEOUT_MS = 5_000;

export interface SafeFetchOptions {
  /** Cap on bytes read off the wire (possibly compressed). */
  maxCompressedBytes?: number;
  /** Cap on bytes after decompression. */
  maxDecompressedBytes?: number;
  /** Verify the response Content-Type matches one of these prefixes (e.g. "text/html", "image/"). */
  expectedMime?: string[];
  headers?: Record<string, string>;
  method?: 'GET' | 'HEAD' | 'POST';
  /** Request body for POST. */
  body?: string;
  /** Total deadline override in ms (defaults to 15 s; capped at 60 s). */
  totalTimeoutMs?: number;
}

export interface SafeFetchResult {
  status: number;
  headers: Record<string, string>;
  body: Buffer;
  /** URL after redirects. */
  finalUrl: string;
  contentType: string;
}

interface ValidatedTarget {
  url: URL;
  addresses: string[];
}

/**
 * Test-only hook: lets integration tests whitelist a loopback fixture server.
 * Honored ONLY when running under Vitest (process.env.VITEST); production
 * behavior is unconditional. See DECISIONS.md D-007.
 */
export const ssrfTestHooks: { allowAddress: ((ip: string) => boolean) | null } = { allowAddress: null };

function addressBlocked(ip: string): boolean {
  if (process.env.VITEST && ssrfTestHooks.allowAddress?.(ip)) return false;
  return isBlockedIp(ip);
}

/**
 * Fake-IP DNS detection. Proxy clients in "fake-IP" mode (Clash, Surge, …)
 * answer every DNS query from the reserved benchmark range 198.18.0.0/15 and
 * transparently route connections to those addresses through the proxy
 * tunnel. Real public DNS never returns this range, so an answer consisting
 * ENTIRELY of such addresses identifies that setup; blocking it would break
 * every remote fetch on those machines. This exemption applies only to DNS
 * answers — literal 198.18.x.x URLs are still rejected — and never to a
 * mixed answer, which stays fully validated.
 */
export function isFakeIpDnsAnswer(addresses: string[]): boolean {
  return addresses.length > 0 && addresses.every((a) => /^198\.(18|19)\.\d{1,3}\.\d{1,3}$/.test(a));
}

/**
 * The exemption above is a developer-machine ergonomic, not a default: on a
 * normal deployment it would let anyone who controls a DNS name point the
 * fetcher into a reserved range. It is therefore opt-in via
 * ALLOW_FAKE_IP_DNS=true (and implicitly on under Vitest, where the fixture
 * servers rely on the surrounding guard rather than on this path).
 */
function fakeIpDnsAllowed(): boolean {
  return process.env.ALLOW_FAKE_IP_DNS === 'true' || Boolean(process.env.VITEST);
}

/**
 * Validate a URL's scheme/credentials and resolve + validate every DNS answer.
 * Exported for canonical-URL validation (rel=canonical must pass the same rules).
 */
export async function validateRemoteUrl(rawUrl: string): Promise<ValidatedTarget> {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new SafeFetchError('Invalid URL', 'blocked_url');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new SafeFetchError('Only http(s) is allowed', 'blocked_url');
  }
  if (url.username !== '' || url.password !== '') {
    throw new SafeFetchError('URLs with credentials are not allowed', 'blocked_url');
  }

  const host = url.hostname.replace(/^\[|\]$/g, '');
  let addresses: string[];
  if (net.isIP(host)) {
    addresses = [host];
  } else {
    try {
      const results = await dns.lookup(host, { all: true, verbatim: true });
      addresses = results.map((r) => r.address);
    } catch {
      throw new SafeFetchError(`DNS resolution failed for ${host}`, 'dns_failed');
    }
    if (addresses.length === 0) throw new SafeFetchError(`No DNS answers for ${host}`, 'dns_failed');
  }
  if (!(net.isIP(host) === 0 && fakeIpDnsAllowed() && isFakeIpDnsAnswer(addresses))) {
    for (const addr of addresses) {
      if (addressBlocked(addr)) {
        throw new SafeFetchError('Destination address is not allowed', 'blocked_ip');
      }
    }
  }
  return { url, addresses };
}

/** Build an undici Agent that only ever connects to the pre-validated addresses. */
function pinnedAgent(target: ValidatedTarget): Agent {
  const allowed = new Set(target.addresses);
  const first = target.addresses[0];
  return new Agent({
    connect: {
      timeout: CONNECT_TIMEOUT_MS,
      // Pin DNS: hand net/tls the validated address. TLS servername remains
      // the URL hostname, so certificate verification is unaffected.
      // Node's autoSelectFamily (default since Node 20) calls lookup with
      // {all: true} and requires an ARRAY answer; the scalar form is only
      // valid without it — support both signatures.
      lookup(_hostname, opts, cb) {
        if (!first) {
          cb(new Error('no validated address'), '', 4);
          return;
        }
        const addr = allowed.has(first) ? first : null;
        if (!addr) {
          cb(new Error('address not validated'), '', 4);
          return;
        }
        const family = net.isIP(addr) === 6 ? 6 : 4;
        if ((opts as { all?: boolean } | undefined)?.all) {
          (cb as unknown as (err: Error | null, addresses: Array<{ address: string; family: number }>) => void)(null, [
            { address: addr, family },
          ]);
        } else {
          cb(null, addr, family);
        }
      },
    },
  });
}

function decompressCapped(body: Buffer, encoding: string, cap: number): Buffer {
  const opts = { maxOutputLength: cap };
  try {
    switch (encoding) {
      case 'gzip':
      case 'x-gzip':
        return zlib.gunzipSync(body, opts);
      case 'deflate':
        return zlib.inflateSync(body, opts);
      case 'br':
        return zlib.brotliDecompressSync(body, opts);
      case '':
      case 'identity':
        return body;
      default:
        throw new SafeFetchError(`Unsupported content-encoding ${encoding}`, 'bad_mime');
    }
  } catch (err) {
    if (err instanceof SafeFetchError) throw err;
    const e = err as NodeJS.ErrnoException;
    if (e.code === 'ERR_BUFFER_TOO_LARGE' || /maxOutputLength|output length/i.test(e.message ?? '')) {
      throw new SafeFetchError('Decompressed response exceeds limit', 'too_large');
    }
    throw new SafeFetchError('Failed to decode response body', 'network');
  }
}

export async function safeFetch(rawUrl: string, options: SafeFetchOptions = {}): Promise<SafeFetchResult> {
  const {
    maxCompressedBytes = 10 * 1024 * 1024,
    maxDecompressedBytes = 25 * 1024 * 1024,
    expectedMime,
    headers = {},
    method = 'GET',
    body,
    totalTimeoutMs,
  } = options;

  const deadline = Date.now() + Math.min(totalTimeoutMs ?? TOTAL_TIMEOUT_MS, 60_000);
  let currentUrl = rawUrl;

  // Header names are normalized once so the cross-origin credential strip
  // below cannot be defeated by casing (`Authorization` vs `authorization`).
  let hopHeaders: Record<string, string> = {
    'user-agent': 'Mozilla/5.0 (compatible; Dogear/1.0; +https://github.com/dogear)',
    accept: '*/*',
    'accept-encoding': 'gzip, deflate, br',
    ...Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v])),
  };

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const target = await validateRemoteUrl(currentUrl);
    const remaining = deadline - Date.now();
    if (remaining <= 0) throw new SafeFetchError('Fetch deadline exceeded', 'timeout');

    const agent = pinnedAgent(target);
    let res: Awaited<ReturnType<typeof request>>;
    try {
      res = await request(target.url, {
        method,
        body,
        dispatcher: agent,
        signal: AbortSignal.timeout(remaining),
        headersTimeout: Math.min(remaining, 10_000),
        bodyTimeout: remaining,
        headers: hopHeaders,
      });
    } catch (err) {
      await agent.close().catch(() => undefined);
      const e = err as Error & { name?: string };
      if (e.name === 'TimeoutError' || e.name === 'AbortError' || /timeout/i.test(e.message)) {
        throw new SafeFetchError('Fetch timed out', 'timeout');
      }
      throw new SafeFetchError(`Network error: ${e.message}`, 'network');
    }

    try {
      const status = res.statusCode;
      const resHeaders: Record<string, string> = {};
      for (const [k, v] of Object.entries(res.headers)) {
        resHeaders[k.toLowerCase()] = Array.isArray(v) ? (v[0] ?? '') : (v ?? '');
      }

      if (status >= 300 && status < 400 && resHeaders['location']) {
        await res.body.dump();
        if (hop === MAX_REDIRECTS) {
          throw new SafeFetchError('Too many redirects', 'too_many_redirects');
        }
        const nextUrl = new URL(resHeaders['location'], currentUrl);
        if (nextUrl.origin !== target.url.origin) {
          // Drop credentials when the origin changes, exactly as browsers do.
          // Without this, a redirect from the translation provider — or a
          // misconfigured OPENROUTER_BASE_URL — would hand the user's API key
          // to whatever host the Location header names.
          const { authorization: _a, cookie: _c, ...rest } = hopHeaders;
          hopHeaders = rest;
        }
        currentUrl = nextUrl.toString();
        continue;
      }

      if (status < 200 || status >= 300) {
        await res.body.dump();
        throw new SafeFetchError(`Upstream returned HTTP ${status}`, 'http_error');
      }

      const contentType = (resHeaders['content-type'] ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
      if (expectedMime && !expectedMime.some((m) => (m.endsWith('/') ? contentType.startsWith(m) : contentType === m))) {
        await res.body.dump();
        throw new SafeFetchError(`Unexpected content type ${contentType || '(none)'}`, 'bad_mime');
      }

      // Stream with compressed-byte cap.
      const chunks: Buffer[] = [];
      let total = 0;
      for await (const chunk of res.body) {
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        total += buf.length;
        if (total > maxCompressedBytes) {
          res.body.destroy();
          throw new SafeFetchError('Response exceeds size limit', 'too_large');
        }
        if (Date.now() > deadline) {
          res.body.destroy();
          throw new SafeFetchError('Fetch deadline exceeded', 'timeout');
        }
        chunks.push(buf);
      }
      const rawBody = Buffer.concat(chunks);
      const encoding = (resHeaders['content-encoding'] ?? '').trim().toLowerCase();
      const body = decompressCapped(rawBody, encoding, maxDecompressedBytes);

      return { status, headers: resHeaders, body, finalUrl: currentUrl, contentType };
    } finally {
      await agent.close().catch(() => undefined);
    }
  }
  throw new SafeFetchError('Too many redirects', 'too_many_redirects');
}
