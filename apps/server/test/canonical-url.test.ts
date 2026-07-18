import { describe, expect, it } from 'vitest';
import { normalizeUrl, pickCanonical, UrlNormalizationError } from '../src/lib/canonical-url';

describe('normalizeUrl', () => {
  it('strips fragments', () => {
    expect(normalizeUrl('https://example.com/a#section')).toBe('https://example.com/a');
  });

  it('strips default ports', () => {
    expect(normalizeUrl('https://example.com:443/a')).toBe('https://example.com/a');
    expect(normalizeUrl('http://example.com:80/a')).toBe('http://example.com/a');
  });

  it('keeps non-default ports', () => {
    expect(normalizeUrl('https://example.com:8443/a')).toBe('https://example.com:8443/a');
  });

  it('lowercases and IDNA-normalizes the host', () => {
    expect(normalizeUrl('https://EXAMPLE.com/Path')).toBe('https://example.com/Path');
    expect(normalizeUrl('https://münchen.de/x')).toBe('https://xn--mnchen-3ya.de/x');
  });

  it('removes tracking params but preserves meaningful ones', () => {
    expect(normalizeUrl('https://example.com/a?utm_source=x&utm_medium=y&id=42&fbclid=abc&gclid=1')).toBe(
      'https://example.com/a?id=42'
    );
  });

  it('orders parameters deterministically', () => {
    expect(normalizeUrl('https://example.com/a?b=2&a=1')).toBe(normalizeUrl('https://example.com/a?a=1&b=2'));
  });

  it('normalizes empty path to /', () => {
    expect(normalizeUrl('https://example.com')).toBe('https://example.com/');
  });

  it('drops trailing slash on non-root paths', () => {
    expect(normalizeUrl('https://example.com/a/')).toBe(normalizeUrl('https://example.com/a'));
  });

  it('rejects non-http schemes', () => {
    expect(() => normalizeUrl('ftp://example.com/a')).toThrow(UrlNormalizationError);
    expect(() => normalizeUrl('javascript:alert(1)')).toThrow(UrlNormalizationError);
    expect(() => normalizeUrl('file:///etc/passwd')).toThrow(UrlNormalizationError);
  });

  it('rejects credentials', () => {
    expect(() => normalizeUrl('https://user:pass@example.com/a')).toThrow(UrlNormalizationError);
    expect(() => normalizeUrl('https://user@example.com/a')).toThrow(UrlNormalizationError);
  });
});

describe('pickCanonical', () => {
  it('prefers a valid rel=canonical', () => {
    expect(pickCanonical('https://example.com/a?utm_source=t', 'https://example.com/canonical')).toBe(
      'https://example.com/canonical'
    );
  });

  it('resolves relative canonical against the fetched URL', () => {
    expect(pickCanonical('https://example.com/dir/page', '/canonical')).toBe('https://example.com/canonical');
  });

  it('falls back on an invalid canonical', () => {
    // ftp scheme fails normalization; garbage absolute URL fails parsing.
    expect(pickCanonical('https://example.com/a', 'ftp://example.com/x')).toBe('https://example.com/a');
    expect(pickCanonical('https://example.com/a', 'https://:bad:')).toBe('https://example.com/a');
  });
});
