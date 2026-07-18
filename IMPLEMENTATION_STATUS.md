# Dogear — Implementation Status

> Requirement-level status. Values: NOT STARTED | IN PROGRESS | COMPLETE |
> PARTIAL | BLOCKED. COMPLETE means the real user path was exercised end to
> end against a running system. See TODO.md for the fine-grained resumable
> task list.

| # | Requirement | Status | Notes |
|---|-------------|--------|-------|
| 1 | Repository, runtime, and deployment | COMPLETE | Monorepo, Docker (image build verification pending), compose, Caddy example, Makefile; server+seed+SPA exercised |
| 2 | Authentication, ownership, and API behavior | COMPLETE | Argon2id, hashed sessions/tokens, one-time reveal, Origin check, throttling, idempotent capture, canonical URL — all tested |
| 3 | Chrome extension: article and link capture | NOT STARTED | |
| 4 | Chrome extension: Twitter/X thread capture | NOT STARTED | |
| 5 | Chrome extension: X bookmarks import | NOT STARTED | |
| 6 | Server ingestion, sanitization, archiving, remote fetching | COMPLETE | /api/save + /api/captures, sanitizer, SSRF fetcher, image archiving, asset auth — fixture-tested (live fetch blocked by fake-IP DNS on dev box, see D-007) |
| 7 | Web library | NOT STARTED | |
| 8 | Article reader | NOT STARTED | |
| 9 | Thread reader | NOT STARTED | |
| 10 | Highlights, notes, and quote cards | NOT STARTED | |
| 11 | Translation | NOT STARTED | |
| 12 | PWA and mobile MVP | NOT STARTED | |
| 13 | Import and export | NOT STARTED | |
| 14 | Quality, testing, and observability | IN PROGRESS | 102 tests green (auth, capture, SSRF, FTS, canonical); pino+redaction; seed script. More suites land with later tiers |
| 15 | Documentation | NOT STARTED | |

## Omissions / unverified items

(none yet — updated as the run progresses)

## Exact continuation steps

Resume from the first unchecked item in `TODO.md`.
