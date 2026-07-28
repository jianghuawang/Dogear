# Dogear — Decision Log

Non-obvious product and architecture decisions, newest last.

## D-001: Repo layout
A pnpm monorepo at the repo root: `apps/server`, `apps/web` and
`apps/extension` for the three deliverables, and `packages/shared` for the Zod
schemas, types and anchor-resolution algorithm that more than one of them
needs. Shared code lives there rather than being duplicated or reached for
across app boundaries.

## D-002: DOM implementation for server-side Readability
Use `linkedom` rather than `jsdom` for server-side extraction: much smaller,
no script execution surface, fast, and adequate for Readability + sanitization.
Its API differences are wrapped behind one adapter module (documented type
boundary, see req. constraint on third-party adapters).

## D-003: SQLite access pattern
`better-sqlite3` (synchronous) with Drizzle ORM. Synchronous calls are fine for
a single-user-class self-hosted app; transactions are cheap and remove a whole
class of async race bugs. WAL + busy_timeout enabled at boot.

## D-004: Session and token hashing
Session IDs and API tokens are 32-byte random values, stored as SHA-256 hashes.
Argon2id is reserved for passwords; SHA-256 is sufficient for 256-bit random
secrets (no dictionary attack surface) and keeps auth lookups O(1) per request.

## D-005: Block model
Articles parse into ordered semantic blocks (p, h1-h6, li groups, blockquote,
pre, img, figure). Each block row: persistent autoincrement ID + content hash
`sha256(normalizedType + "\n" + normalizedText)`. Re-save matches blocks by
hash (and nearest display order when the same hash appears multiple times).
Sequential index is display-order only.

## D-006: TODO.md as handoff artifact
Per user request mid-run: `TODO.md` is maintained as a resumable checklist so
another agent can continue if this run is cut short. It mirrors the tier plan
and is updated as work completes.

## D-007: SSRF test hook and fake-IP development environments
`ssrfTestHooks.allowAddress` in `safe-fetch.ts` lets Vitest integration tests
whitelist a loopback fixture server; it is honored only when `process.env.VITEST`
is set, so production behavior is unconditional. Separately, the development
machine used for this run resolves ALL hostnames to the 198.18.0.0/15 fake-IP
pool (VPN in fake-ip DNS mode). The SSRF guard correctly refuses those
addresses, which means live-article fetches cannot be exercised from this
machine; fixture-backed equivalents are used and the live check is reported as
unverified rather than passed.

## D-008: Imported content keeps remote image URLs
Omnivore/Pocket imports do NOT run the remote image-archiving pipeline. A
large import would trigger thousands of outbound fetches (slow, SSRF fan-out,
rate-limit hostile). Imported HTML is fully sanitized; `<img>` tags keep
their original https URLs and degrade to links if the source dies. Re-saving
an imported item through /api/save upgrades it to fully archived assets.

## D-009: Forged-path ZIP test fixtures
yazl (correctly) refuses to write traversal/absolute paths, so the malicious-
archive tests forge hostile paths by byte-patching a same-length placeholder
in the generated archive — the server-side zip-reader still sees a structurally
valid ZIP with an evil path, which is exactly the attack shape.
