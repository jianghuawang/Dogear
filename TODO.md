# Dogear — Resumable TODO / Handoff List

> **Purpose**: This file is the single source of truth for what remains. If this
> run is interrupted (credits, context, crash), any coding agent or human can
> resume from here. Keep it updated after every meaningful step. See also
> `IMPLEMENTATION_STATUS.md` (requirement-level status) and `DECISIONS.md`.

**Spec**: `IMPLEMENTATION_STATUS.md` carries the requirement-level status and
`DECISIONS.md` the reasoning behind non-obvious choices. Read both before
resuming.

**Working rules for whoever resumes**:
- Commit after each completed priority tier with a clear message.
- COMPLETE = the real user path works end to end and was exercised against a
  running server. Never expose fake success paths.
- Never weaken auth, user isolation, sanitization, durability, or SSRF
  protection to finish features.
- Strict TypeScript, no broad `any` / `@ts-ignore` / empty catches.

---

## Tier 0 — Repo bootstrap  [DONE unless noted]

- [x] git init (branch `main`)
- [x] TODO.md (this file), IMPLEMENTATION_STATUS.md, DECISIONS.md, PLAN.md
- [x] .gitignore, .env.example, Makefile, root package.json + pnpm-workspace.yaml
- [x] packages/shared scaffold (Zod schemas + inferred types, shared enums)
- [x] apps/server scaffold (Hono, better-sqlite3 + FTS5, Drizzle)
- [x] apps/web scaffold (placeholder UI; real app in tier 2) (Vite, React, TS, Tailwind, TanStack Router/Query)
- [x] apps/extension scaffold (placeholder worker; real logic in tier 3) (MV3, esbuild, @mozilla/readability)
- [x] Root scripts: `pnpm typecheck`, `pnpm lint`, `pnpm build`, `pnpm test` wired across workspaces (eslint flat config, vitest)

## Tier 1 — Foundation (req 1; data model/auth/tokens from req 2; ingestion + SSRF from req 6)  [DONE — see commit]

- [x] Drizzle schema: users, sessions, api_tokens, items, blocks, tags, item_tags,
      assets, annotations, settings, translations, idempotency_keys, imports,
      exports, tweets (thread items). Everything user-owned. Per-user uniqueness.
- [x] Checked-in Drizzle migrations; run on boot before accepting traffic.
      WAL + foreign_keys + busy_timeout on boot; /data dirs auto-created.
- [x] FTS5 virtual table + triggers (title, author, source, article text, thread
      text, notes, highlights) — user-isolated queries.
- [x] Auth: Argon2id email/password; first-visit-zero-users creates owner;
      ALLOW_SIGNUPS gate; opaque cookie sessions (hashed at rest, Secure/HttpOnly/
      SameSite=Lax in prod); Origin check on cookie mutations; login throttle;
      constant-shape auth failures.
- [x] API tokens: create (full value shown once), list metadata, revoke; hashed
      at rest; bearer auth for API except account/token management.
- [x] Canonical URL normalization module (+ tests): http(s) only, no creds,
      strip fragment/default port, lowercase+IDNA host, strip utm_*/fbclid/gclid,
      keep meaningful params, deterministic param order, empty path → /,
      rel=canonical only if public+valid via SSRF rules.
- [x] SSRF-safe fetcher (single shared module + tests): DNS resolve all A/AAAA,
      reject private/loopback/link-local/multicast/unspecified/CGNAT/doc/metadata
      ranges, pin validated IP with TLS hostname intact, ≤5 redirects re-validated,
      connect + 15s total timeouts, compressed+decompressed byte caps, MIME check.
- [x] POST /api/save {url, idempotencyKey}: server-side fetch + Readability
      (linkedom or jsdom), parse to ordered blocks (persistent IDs + content
      hashes), sanitize (positive allowlist, no scripts/forms/handlers/dangerous
      schemes; YouTube → poster+link; other iframes removed).
- [x] Image archiving: ≤20 raster images, ≤10MB/item to /data/assets/<itemId>/,
      MIME sniffing (reject SVG/HTML-as-image), per-file caps, atomic writes,
      cleanup on failure, rewrite to authenticated local URLs.
- [x] Asset serving: auth required, user-scoped, nosniff, safe
      Content-Disposition, inert CSP.
- [x] Idempotency: client key + canonical-URL dedupe (per user); concurrent
      identical captures converge; re-save updates content but preserves id,
      tags, annotations, favorite/archive, created time, progress.
- [x] Rate limiting (login, capture, fetch, import, export, translate).
- [x] pino logging w/ request IDs + redaction. Typed error envelope (shared Zod).
- [x] SIGTERM handling, clean SQLite close.
- [x] Dockerfile (multi-stage node:20-slim, native builds in builder, non-root),
      docker-compose.yml (/data volume, healthcheck), Caddyfile example.
- [x] Server serves built SPA; unknown /api/* never falls back to index.html.
- [x] Exercise: fresh DB → create owner → create token → save real article via
      curl → fetch back → restart → still there. COMMIT TIER 1.

## Tier 2 — Core reader (req 7, 8) [DONE]

- [x] Web shell: TanStack Router routes (login, first-run, library, reader,
      settings), Query client, Tailwind, dark/light/system themes.
- [x] Library: sidebar (Inbox/Archive/Favorites/Tags + user counts), All/
      Articles/Threads filter, rows (thumbnail, title, site/handle, saved time,
      read-time, progress bar), cursor pagination, stable query keys.
- [x] FTS search endpoint (user-isolated, parameterized, safe snippets) +
      Cmd/Ctrl+K palette that searches.
- [x] Shortcuts j/k/Enter/e/f/t/u; ignored while typing in inputs/modals.
- [x] Loading/empty/offline/error/retry states; a11y focus; 375/768/desktop.
- [x] Reader: sanitized HTML in isolated renderer, Paper/Sepia/Gray/Dark, Aa
      popover (font/size/line/measure persisted per user), Open Original.
- [x] Reading progress: debounced sync, block anchor + % fallback, restore.
- [x] Exercise primary journey in browser. COMMIT TIER 2.

## Tier 3 — Extension article capture (req 3) [DONE]

- [x] MV3 manifest: action, Cmd/Ctrl+Shift+S, context menus (page/link/
      selection), activeTab+scripting, fixed hosts only x.com/twitter.com,
      *://*/* in optional_host_permissions only.
- [x] Readability on cloned live DOM; POST /api/captures article payload.
- [x] Save Link → POST /api/save fallback. Selection capture.
- [x] Options page: normalized server URL, token in extension storage, Test
      Connection (requests origin permission; useful errors).
- [x] Durable queue in chrome.storage.local: stable UUID before first request,
      unlimitedStorage, no success until server ack, capped exp backoff +
      jitter across restarts, delete only after ack, permanent-failure bucket
      w/ manual retry, badge states (saved/queued/auth error/permanent error).
- [x] Queue unit tests (fake storage/clock). COMMIT TIER 3.

## Tier 4 — Threads (req 4, 9) — differentiator [DONE]

- [x] selectors.ts: ALL X selectors, fallback chains, null-safe, documented as
      the single fix-it file.
- [x] Pure extraction fns (rootElement) => Tweet | ExtractionError; never emit
      empty tweet on missing required fields.
- [x] Thread page capture: root tweet, auto-scroll w/ incremental retention
      (virtualized DOM), same-author chain only, exclude replies/promos/dupes,
      stop at 50 / cancel / N no-progress scrolls, partial-capture warning.
- [x] POST /api/captures thread payload {rootTweetId, tweets, url, captureWarnings}.
- [x] Server thread ingestion: dedupe by root tweet ID per user, store tweets
      + entities + media (archive avatars/images via same pipeline).
- [x] Fixtures: (1) static tweet HTML → happy-dom extraction tests;
      (2) captured-thread JSON → server ingestion tests. Cover missing metrics,
      quoted tweets, Unicode, expanded links, absent nodes, extraction errors.
- [x] Thread reader UI: native design, entities as safe links, image grid +
      lightbox, quoted cards, timestamps, optional metrics, View Original on X.
- [x] README note: fixtures ≠ live-X compatibility proof. COMMIT TIER 4.

## Tier 5 — Annotations (req 10, highlight/note parts) [DONE]

- [x] Selection toolbar (5 colors, Note, Quote Card, Translate, Copy);
      viewport-aware, scroll/resize update, predictable dismiss, touch.
- [x] Article anchors: TextQuoteSelector {exact, prefix, suffix} 32 code
      points; exact → deterministic fuzzy w/ confidence + ambiguity handling;
      never silently attach low-confidence.
- [x] Thread anchors: tweetId + Unicode code-point offsets.
- [x] Re-save preserves resolved annotations; orphans exposed for review.
- [x] Annotations sidebar: list, jump-to, orphan state.
- [x] Anchor tests: exact/shifted/fuzzy/ambiguous/Unicode/orphaned. COMMIT TIER 5.

## Tier 6 — Translation + quote cards (req 11 + card part of 10) [DONE]

- [x] Settings: OpenRouter key (server-side only, masked after save, never
      logged), model (default google/gemini-2.5-flash-lite), target language,
      Clear, Test (clear unavailable-model error).
- [x] Server proxy: ≤10 blocks/request, ≤3 concurrent, stable block IDs,
      strict JSON array validation (IDs/cardinality/order/strings), bounded
      backoff retry, never merge/split/reorder/omit.
- [x] Cache (user, item, blockHash, targetLanguage, model). Per-block language
      detection; skip already-target blocks.
- [x] UI: toolbar toggle, translations under blocks (muted, 3px accent),
      thread translations under tweets, shimmer/error/retry per block,
      selection Translate inline. 8 target languages.
- [x] Quote cards: templates (warm paper, ink dark, gradient, minimal white,
      auto tweet template w/ avatar+handle), html-to-image PNG 1:1/4:5/3:4,
      attribution, long text/missing avatar/emoji/CJK handling, no arbitrary
      client-side image fetches. COMMIT TIER 6.

## Tier 7 — Offline/PWA + X bookmarks import (req 12, 5) [DONE]

- [x] vite-plugin-pwa injectManifest; precache shell; bounded 50-item offline
      cache + eviction + quota handling + logout clear; never cache auth.
- [x] Offline bare-URL save queue (stable idempotency keys, retry on
      reconnect/launch). Android Web Share Target via SW; offline share
      survives restart.
- [x] Bookmarklet. iOS Shortcut: step-by-step instructions (no fake importable
      artifact unless actually validated).
- [x] Bookmarks import: floating control on x.com/i/bookmarks (no dupes on SPA
      nav), incremental scroll capture, known-IDs paginated endpoint, batches
      ≤20 idempotent, counts UI, AbortController cancel, resume, bounded retry,
      deterministic end, per-item unless full thread captured, failed batch
      never marked imported. COMMIT TIER 7.

## Tier 8 — Migration in/out (req 13, minus email webhook) [DONE]

- [x] Omnivore ZIP import (articles/highlights/labels), Pocket CSV + HTML.
      Streaming, all archive limits (size/entries/nesting/time), reject
      traversal/symlinks/dupes/encrypted/bombs. User-scoped, idempotent,
      transactional; imported/skipped/failed report; no raw content in logs.
- [x] Export: versioned JSON + Obsidian Markdown-per-item ZIP (safe filenames,
      YAML frontmatter, highlights as blockquotes, notes).
- [x] Sanitized fixtures + round-trip tests + malicious archive tests. COMMIT TIER 8.

## Tier 9 — OPTIONAL email webhook  [OMITTED — documented in IMPLEMENTATION_STATUS.md]

- [ ] POST /api/inbound (Cloudflare Email Workers + Mailgun), per-user secret
      slug, replay/size/attachment/remote-fetch/sanitization protections.

## Final gate (before claiming done)

- [x] pnpm install / typecheck / lint / build / test all green.
- [x] Fresh prod server: create owner → token → POST /api/save real article →
      retrieve → search → restart → persisted.
- [x] Docker image builds; compose up; healthcheck OK; /data survives restart.
- [x] Seed script (req 14). README complete (req 15). Update
      IMPLEMENTATION_STATUS.md — no PARTIAL/BLOCKED/IN PROGRESS/NOT STARTED
      before calling Dogear complete.
