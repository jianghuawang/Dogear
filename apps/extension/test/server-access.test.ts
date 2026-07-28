import { afterEach, describe, expect, it, vi } from 'vitest';
import { hasServerAccess, requestServerAccess, serverOriginPattern } from '../src/lib/server-access';

describe('serverOriginPattern', () => {
  it('returns only the exact http(s) origin', () => {
    expect(serverOriginPattern('https://dogear.example:8443/path?ignored=yes')).toBe('https://dogear.example:8443/*');
    expect(serverOriginPattern('http://localhost:3000')).toBe('http://localhost:3000/*');
  });

  it('rejects invalid, credentialed, and non-http URLs', () => {
    expect(serverOriginPattern('not a url')).toBeNull();
    expect(serverOriginPattern('ftp://dogear.example')).toBeNull();
    expect(serverOriginPattern('https://user:pass@dogear.example')).toBeNull();
  });
});

describe('server access checks', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('checks permission for exactly the configured origin', async () => {
    const contains = vi.fn().mockResolvedValue(true);
    vi.stubGlobal('chrome', { permissions: { contains } });

    await expect(hasServerAccess('https://dogear.example/base')).resolves.toBe(true);
    expect(contains).toHaveBeenCalledWith({ origins: ['https://dogear.example/*'] });
  });

  it('requests permission for exactly the configured origin', async () => {
    const request = vi.fn().mockResolvedValue(false);
    vi.stubGlobal('chrome', { permissions: { request } });

    await expect(requestServerAccess('http://localhost:3000')).resolves.toBe(false);
    expect(request).toHaveBeenCalledWith({ origins: ['http://localhost:3000/*'] });
  });
});
