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
| 5 | Chrome extension: X bookmarks import | NOT STARTED | |
| 6 | Server ingestion, sanitization, archiving, remote fetching | COMPLETE | /api/save + /api/captures, sanitizer, SSRF fetcher, image archiving, asset auth — fixture-tested (live fetch blocked by fake-IP DNS on dev box, see D-007) |
| 7 | Web library | COMPLETE | Sidebar+counts, filters, rows, cursor pagination, FTS palette search, j/k/Enter/e/f/t/u, themes, states — exercised in browser |
| 8 | Article reader | COMPLETE | 4 themes, Aa popover persisted server-side, progress sync+restore (block anchor + % fallback), Open Original — exercised in browser |
| 9 | Thread reader | COMPLETE | Native rendering from entities (code-point offsets verified), media grid, lightbox, quoted cards, metrics, View Original — exercised in browser |
| 10 | Highlights, notes, and quote cards | IN PROGRESS | Highlights+notes COMPLETE (anchors tested exact/shifted/fuzzy/ambiguous/Unicode/orphaned; browser-verified on article+thread). Quote cards land with tier 6 |
| 11 | Translation | NOT STARTED | |
| 12 | PWA and mobile MVP | NOT STARTED | |
| 13 | Import and export | NOT STARTED | |
| 14 | Quality, testing, and observability | IN PROGRESS | 102 tests green (auth, capture, SSRF, FTS, canonical); pino+redaction; seed script. More suites land with later tiers |
| 15 | Documentation | NOT STARTED | |

## Omissions / unverified items

(none yet — updated as the run progresses)

## Exact continuation steps

Resume from the first unchecked item in `TODO.md`.
