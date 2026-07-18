# Dogear — Architecture & Execution Plan

## System overview

One production Docker image runs the Hono server (Node 20+), which serves:
- `/api/*` — JSON API (Zod-validated, typed error envelope)
- `/assets/items/:itemId/:file` — authenticated archived assets
- `/*` — built React SPA with fallback (unknown `/api/*` → 404 JSON, never HTML)

Storage: SQLite (better-sqlite3, WAL) + `/data/assets/<itemId>/` files.
Clients: web PWA (same origin), Chrome MV3 extension (bearer token), curl/
Shortcuts (bearer token via `/api/save`).

## Monorepo

```
packages/shared    Zod schemas + inferred types for every payload & enum
apps/server        Hono + Drizzle + better-sqlite3 (FTS5) + pino
apps/web           Vite + React + Tailwind + TanStack Router/Query + PWA
apps/extension     MV3, esbuild bundling, @mozilla/readability
```

All payload types flow from `packages/shared`; no hand-written duplicates.

## Data model (all rows user-owned; uniqueness per user)

- `users` (email unique, argon2id hash)
- `sessions` (hashed id, expiry), `api_tokens` (hashed, name, one-time reveal)
- `items` (type article|thread, canonicalUrl, title, byline, site, excerpt,
  leadImage, favorite, archived, createdAt, savedAt, readingProgress fields,
  wordCount; unique (userId, canonicalUrl) / (userId, rootTweetId))
- `blocks` (itemId, order, type, html, text, contentHash)
- `tweets` (itemId, tweetId, author fields, text, entities JSON, media JSON,
  metrics, relationships; unique (userId, tweetId))
- `tags`, `item_tags`
- `assets` (itemId, filename, mime, bytes)
- `annotations` (itemId, kind highlight|note, color, anchor JSON, note text,
  orphaned flag)
- `settings` (per-user JSON: reader prefs, translation config w/ encrypted-at-
  rest-not-returned provider key)
- `translations` (userId, itemId, blockHash, lang, model, text)
- `idempotency_keys` (userId, key, itemId, createdAt)
- `imports` / `exports` bookkeeping
- FTS5 `items_fts` external-content table + triggers

## Key modules (server)

- `lib/canonical-url.ts` — normalization (pure, heavily tested)
- `lib/safe-fetch.ts` — the single SSRF-safe fetcher (undici + custom lookup
  pinning validated IPs; redirect re-validation; byte caps; timeouts)
- `lib/extract.ts` — linkedom + Readability → sanitized blocks
- `lib/sanitize.ts` — positive-allowlist HTML sanitizer
- `lib/archive-images.ts` — bounded image archiving, atomic writes
- `lib/anchors.ts` — TextQuoteSelector resolve (exact → fuzzy w/ confidence)
- `routes/*` — auth, tokens, items, captures, save, search, annotations,
  translate, assets, import, export, health

## Execution order

Tiers 1–9 as in TODO.md; commit per tier; exercise each tier's primary journey
against a running server before marking COMPLETE.

## Testing

Vitest everywhere. Server integration tests hit a real Hono app instance with
a temp SQLite file. Extension pure functions tested in happy-dom. Fixtures for
tweet HTML + thread JSON + Omnivore/Pocket archives. `pnpm test` is CI-safe
(no network, no paid services).
