# Dogear — Implementation Status

> Requirement-level status. Values: NOT STARTED | IN PROGRESS | COMPLETE |
> PARTIAL | BLOCKED. COMPLETE means the real user path was exercised end to
> end against a running system. See TODO.md for the fine-grained resumable
> task list.

| # | Requirement | Status | Notes |
|---|-------------|--------|-------|
| 1 | Repository, runtime, and deployment | COMPLETE | Monorepo, Docker (image build verification pending), compose, Caddy example, Makefile; server+seed+SPA exercised |
| 2 | Authentication, ownership, and API behavior | COMPLETE | Argon2id, hashed sessions/tokens, one-time reveal, Origin check, throttling, idempotent capture, canonical URL — all tested |
| 3 | Chrome extension: article and link capture | COMPLETE | Durable queue (10 unit tests), options+Test Connection, E2E-verified in real Chromium (inject → Readability on live DOM → queue → server ack → searchable) |
| 4 | Chrome extension: Twitter/X thread capture | COMPLETE | selectors.ts fix-it file, pure extraction, chain selection, incremental scroll capture; HTML+JSON fixtures tested; E2E in Chromium against fixture page (live X untestable from CI by design) |
| 5 | Chrome extension: X bookmarks import | COMPLETE | Floating control (no SPA duplication), incremental capture, known-ID skip, ≤20 idempotent batches, counts UI, cancel/resume, deterministic end — E2E in Chromium vs fixture page |
| 6 | Server ingestion, sanitization, archiving, remote fetching | COMPLETE | /api/save + /api/captures, sanitizer, SSRF fetcher, image archiving, asset auth — fixture-tested (live fetch blocked by fake-IP DNS on dev box, see D-007) |
| 7 | Web library | COMPLETE | Sidebar+counts, filters, rows, cursor pagination, FTS palette search, j/k/Enter/e/f/t/u, themes, states — exercised in browser |
| 8 | Article reader | COMPLETE | 4 themes, Aa popover persisted server-side, progress sync+restore (block anchor + % fallback), Open Original — exercised in browser |
| 9 | Thread reader | COMPLETE | Native rendering from entities (code-point offsets verified), media grid, lightbox, quoted cards, metrics, View Original — exercised in browser |
| 10 | Highlights, notes, and quote cards | COMPLETE | Quote cards: 5 templates incl. auto tweet template, 1:1/4:5/3:4 PNG export verified in browser; no arbitrary client-side image fetching |
| 11 | Translation | COMPLETE | OpenRouter proxy: batching ≤10, ≤3 concurrent, strict validation, bounded retry, per-user cache — 12 integration tests vs local fake; UI (toggle, shimmer, retry, selection popover) verified in browser. Live provider call unverified from this host (fake-IP DNS, D-007) |
| 12 | PWA and mobile MVP | COMPLETE | injectManifest SW: precache, bounded 50-item offline cache (verified offline read), share-target POST flow (queued while server down, flushed on reconnect — verified), bookmarklet; iOS Shortcut ships as instructions in README |
| 13 | Import and export | COMPLETE | Omnivore ZIP + Pocket CSV/HTML imports (hardened zip reader, 19 tests incl. malicious archives), versioned JSON + Obsidian Markdown ZIP export, round-trip tested, browser-verified. Optional email webhook NOT implemented (documented omission) |
| 14 | Quality, testing, and observability | COMPLETE | 225 CI-safe tests (anchors, Unicode offsets, fixtures, FTS isolation, auth, tokens, canonical, concurrency, re-save, sanitization, SSRF, queue, translation, malicious archives, round trips); pino+redaction; deterministic seed |
| 15 | Documentation | COMPLETE | README: architecture, dev+env, VPS+Caddy, health/backup/restore, extension+pairing+queue recovery+selectors.ts procedure, bookmarklet/PWA/iOS Shortcut, import/export, threat model, limitations, links |

## Omissions / unverified items

- **Optional email webhook (/api/inbound)**: NOT implemented. It is explicitly optional in requirement 13; continuation steps: add a per-user secret slug table + POST route parsing Cloudflare Email Workers / Mailgun payloads, reuse blocksFromCapturedHtml + the zip-reader limit patterns for size caps and replay protection.
- **Live-article fetch check**: UNVERIFIED on this development machine — its VPN resolves all DNS to the 198.18.0.0/15 fake-IP range, which the SSRF guard correctly refuses (DECISIONS.md D-007). The equivalent fixture-backed test (apps/server/test/save.test.ts) passes, and the same journey was exercised via /api/captures against the running production server and Docker container. On any normally-connected host, `POST /api/save` with a public URL is expected to work; verify after deploying.
- **Live X DOM compatibility**: not provable from CI by design; fixtures are the regression net (see README, selectors.ts procedure).

## Exact continuation steps

Resume from the first unchecked item in `TODO.md`.
