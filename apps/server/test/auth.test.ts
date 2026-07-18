import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestApp, createToken, json, register, type TestContext } from './helpers';

let ctx: TestContext;
beforeEach(() => {
  ctx = createTestApp();
});
afterEach(() => ctx.cleanup());

describe('bootstrap & signup configuration', () => {
  it('reports needsOwner on a fresh database and flips after first registration', async () => {
    const before = await json(await ctx.app.request('/api/bootstrap'));
    expect(before.needsOwner).toBe(true);

    await register(ctx.app, 'owner@example.com');
    const after = await json(await ctx.app.request('/api/bootstrap'));
    expect(after.needsOwner).toBe(false);
  });

  it('disables registration after the first user unless ALLOW_SIGNUPS=true', async () => {
    await register(ctx.app, 'owner@example.com');
    const res = await ctx.app.request('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'second@example.com', password: 'password-123456' }),
    });
    expect(res.status).toBe(403);
  });

  it('allows signups when configured', async () => {
    ctx.config.allowSignups = true;
    await register(ctx.app, 'owner@example.com');
    const res = await ctx.app.request('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'second@example.com', password: 'password-123456' }),
    });
    expect(res.status).toBe(201);
  });
});

describe('sessions', () => {
  it('login works and /auth/me returns the user', async () => {
    await register(ctx.app, 'owner@example.com', 'hunter2hunter2');
    const res = await ctx.app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'owner@example.com', password: 'hunter2hunter2' }),
    });
    expect(res.status).toBe(200);
    const cookie = (res.headers.get('set-cookie') ?? '').split(';')[0]!;
    const me = await json(await ctx.app.request('/api/auth/me', { headers: { Cookie: cookie } }));
    expect(me.email).toBe('owner@example.com');
  });

  it('returns constant-shape failures for wrong email and wrong password', async () => {
    await register(ctx.app, 'owner@example.com', 'hunter2hunter2');
    const wrongEmail = await ctx.app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'nobody@example.com', password: 'hunter2hunter2' }),
    });
    const wrongPassword = await ctx.app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'owner@example.com', password: 'wrong-password-1' }),
    });
    expect(wrongEmail.status).toBe(401);
    expect(wrongPassword.status).toBe(401);
    expect(await wrongEmail.text()).toBe(await wrongPassword.text());
  });

  it('logout destroys the session', async () => {
    const cookie = await register(ctx.app, 'owner@example.com');
    const out = await ctx.app.request('/api/auth/logout', { method: 'POST', headers: { Cookie: cookie } });
    expect(out.status).toBe(200);
    const me = await ctx.app.request('/api/auth/me', { headers: { Cookie: cookie } });
    expect(me.status).toBe(401);
  });

  it('sessions are stored hashed, not raw', async () => {
    const cookie = await register(ctx.app, 'owner@example.com');
    const raw = cookie.split('=')[1]!;
    const rows = ctx.db.$client.prepare('SELECT id_hash FROM sessions').all() as Array<{ id_hash: string }>;
    expect(rows.length).toBe(1);
    expect(rows[0]!.id_hash).not.toBe(raw);
    expect(rows[0]!.id_hash).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('Origin checking on cookie-authenticated mutations', () => {
  it('rejects cross-origin cookie mutations', async () => {
    const cookie = await register(ctx.app, 'owner@example.com');
    const res = await ctx.app.request('/api/tokens', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie, Origin: 'https://evil.example' },
      body: JSON.stringify({ name: 'x' }),
    });
    expect(res.status).toBe(403);
  });

  it('exempts token-authenticated requests from Origin checks', async () => {
    const cookie = await register(ctx.app, 'owner@example.com');
    const token = await createToken(ctx.app, cookie);
    const res = await ctx.app.request('/api/captures', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        Origin: 'chrome-extension://abcdefg',
      },
      body: JSON.stringify({
        type: 'article',
        idempotencyKey: '00000000-0000-4000-8000-000000000001',
        url: 'https://example.com/x',
        title: 'X',
        contentHTML: '<p>content here</p>',
        textContent: 'content here',
      }),
    });
    expect(res.status).toBe(201);
  });
});

describe('API tokens', () => {
  it('shows the token exactly once and lists only metadata', async () => {
    const cookie = await register(ctx.app, 'owner@example.com');
    const createRes = await json(
      await ctx.app.request('/api/tokens', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({ name: 'laptop' }),
      })
    );
    expect(createRes.token).toMatch(/^dg_/);

    const list = await json(await ctx.app.request('/api/tokens', { headers: { Cookie: cookie } }));
    const tokens = list.tokens as Array<Record<string, unknown>>;
    expect(tokens.length).toBe(1);
    expect(tokens[0]!.name).toBe('laptop');
    expect(JSON.stringify(list)).not.toContain(createRes.token as string);
  });

  it('stores tokens hashed at rest', async () => {
    const cookie = await register(ctx.app, 'owner@example.com');
    const token = await createToken(ctx.app, cookie);
    const rows = ctx.db.$client.prepare('SELECT token_hash FROM api_tokens').all() as Array<{ token_hash: string }>;
    expect(rows[0]!.token_hash).not.toContain(token);
  });

  it('revoked tokens stop working', async () => {
    const cookie = await register(ctx.app, 'owner@example.com');
    const token = await createToken(ctx.app, cookie);
    const list = await json(await ctx.app.request('/api/tokens', { headers: { Cookie: cookie } }));
    const id = (list.tokens as Array<{ id: number }>)[0]!.id;

    const ok = await ctx.app.request('/api/items', { headers: { Authorization: `Bearer ${token}` } });
    expect(ok.status).toBe(200);

    await ctx.app.request(`/api/tokens/${id}`, { method: 'DELETE', headers: { Cookie: cookie } });
    const denied = await ctx.app.request('/api/items', { headers: { Authorization: `Bearer ${token}` } });
    expect(denied.status).toBe(401);
  });

  it('tokens cannot manage tokens or accounts', async () => {
    const cookie = await register(ctx.app, 'owner@example.com');
    const token = await createToken(ctx.app, cookie);
    const res = await ctx.app.request('/api/tokens', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ name: 'sneaky' }),
    });
    expect(res.status).toBe(403);
  });
});

describe('API fallback', () => {
  it('unknown API routes return JSON errors, never the SPA', async () => {
    // Unauthenticated: JSON 401 (auth runs first) — still never HTML.
    const anon = await ctx.app.request('/api/definitely-not-a-route');
    expect(anon.status).toBe(401);
    expect(anon.headers.get('content-type')).toContain('application/json');

    // Authenticated: JSON 404.
    const cookie = await register(ctx.app, 'owner@example.com');
    const res = await ctx.app.request('/api/definitely-not-a-route', { headers: { Cookie: cookie } });
    expect(res.status).toBe(404);
    expect(res.headers.get('content-type')).toContain('application/json');
  });
});
