/**
 * Canonical URL normalization (requirement 2).
 *
 * - allow only HTTP(S); reject credentials
 * - strip fragments and default ports
 * - lowercase + IDNA-normalize the host (URL parsing punycodes automatically)
 * - remove known tracking parameters, preserve meaningful ones
 * - normalize empty paths; deterministic parameter ordering
 */

const TRACKING_PARAM_EXACT = new Set([
  'fbclid',
  'gclid',
  'gclsrc',
  'dclid',
  'msclkid',
  'twclid',
  'igshid',
  'mc_cid',
  'mc_eid',
  '_hsenc',
  '_hsmi',
  'hsctatracking',
  'mkt_tok',
  'oly_anon_id',
  'oly_enc_id',
  'vero_id',
  'wickedid',
  'yclid',
  'ref_src',
  'ref_url',
  's_kwcid',
  'spm',
  'sr_share',
]);

const TRACKING_PARAM_PREFIXES = ['utm_', 'pk_', 'piwik_', 'matomo_', 'hsa_'];

export class UrlNormalizationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UrlNormalizationError';
  }
}

function isTrackingParam(name: string): boolean {
  const lower = name.toLowerCase();
  if (TRACKING_PARAM_EXACT.has(lower)) return true;
  return TRACKING_PARAM_PREFIXES.some((p) => lower.startsWith(p));
}

/**
 * Normalize a URL for dedupe purposes. Throws UrlNormalizationError for
 * non-HTTP(S) schemes or URLs containing credentials.
 */
export function normalizeUrl(raw: string): string {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new UrlNormalizationError('Invalid URL');
  }

  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new UrlNormalizationError('Only http(s) URLs are allowed');
  }
  if (url.username !== '' || url.password !== '') {
    throw new UrlNormalizationError('URLs with credentials are not allowed');
  }

  url.hash = '';
  // URL setter already lowercases and punycodes (IDNA) hostnames.
  url.hostname = url.hostname.toLowerCase();

  if ((url.protocol === 'http:' && url.port === '80') || (url.protocol === 'https:' && url.port === '443')) {
    url.port = '';
  }

  const kept: Array<[string, string]> = [];
  for (const [name, value] of url.searchParams.entries()) {
    if (!isTrackingParam(name)) kept.push([name, value]);
  }
  kept.sort(([a, av], [b, bv]) => (a === b ? (av < bv ? -1 : av > bv ? 1 : 0) : a < b ? -1 : 1));
  url.search = '';
  const sp = new URLSearchParams();
  for (const [name, value] of kept) sp.append(name, value);
  const qs = sp.toString();

  if (url.pathname === '') url.pathname = '/';
  // Drop trailing slash on non-root paths for stability.
  if (url.pathname !== '/' && url.pathname.endsWith('/')) {
    url.pathname = url.pathname.replace(/\/+$/, '');
  }

  return url.origin + url.pathname + (qs ? `?${qs}` : '');
}

/**
 * Choose between a page-declared rel=canonical and the fetched URL.
 * The candidate must itself be a valid, normalizable public HTTP(S) URL;
 * the caller is responsible for applying remote-URL safety (SSRF) rules
 * before trusting it (see safe-fetch.ts assertPublicHost).
 */
export function pickCanonical(fetchedUrl: string, relCanonical: string | null): string {
  const base = normalizeUrl(fetchedUrl);
  if (!relCanonical) return base;
  try {
    const resolved = new URL(relCanonical, fetchedUrl).toString();
    return normalizeUrl(resolved);
  } catch {
    return base;
  }
}
