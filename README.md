<p align="center">
  <img src="brand/paw.svg" width="84" height="84" alt="">
</p>

<h1 align="center">Dogear</h1>

<p align="center">
  A self-hostable read-it-later system with first-class X/Twitter thread support.<br>
  One Docker image, one SQLite file, your data forever.
</p>

---

Omnivore shut down and took its libraries with it; Pocket followed. Dogear is
the version you run yourself — every article sanitized and archived with its
images, every X thread captured as structured text rather than a screenshot,
all of it in a single SQLite file you can copy to a USB stick. When you stop
running it, nothing disappears.

- **Save anything** — Chrome extension (page / link / selection / any single
  tweet), bookmarklet, PWA share sheet, or `POST /api/save` from anywhere.
- **X threads, done right** — full same-author threads captured as structured
  data, read in a calm native reader, with bulk import of your bookmarks.
- **Keep it** — articles are sanitized and archived with local images, so they
  stay readable long after the source dies.
- **Work with it** — highlights and notes with anchors that survive re-saves,
  full-text search, translation via OpenRouter, quote-card PNG export,
  Omnivore/Pocket import, JSON + Obsidian Markdown export.

See [DECISIONS.md](./DECISIONS.md) for the design decisions behind all of this,
and [IMPLEMENTATION_STATUS.md](./IMPLEMENTATION_STATUS.md) for requirement-level
status including known omissions.

---

## Architecture

```
┌────────────────────────── one Docker image ──────────────────────────┐
│  Hono server (Node 20)                                               │
│   ├── /api/*        JSON API (Zod-validated, typed error envelope)   │
│   ├── /api/assets/* authenticated archived images                    │
│   └── /*            built React SPA (unknown /api/* is never HTML)   │
│  SQLite (better-sqlite3, WAL) + /data/assets/<itemId>/ files         │
└──────────────────────────────────────────────────────────────────────┘
        ▲                  ▲                    ▲
   Web PWA (same       Chrome MV3          curl / iOS Shortcut /
   origin, cookie      extension           automations
   session)            (bearer token)      (bearer token)
```

**Monorepo** (pnpm workspaces):

| Package | Contents |
|---|---|
| `apps/server` | Hono + Drizzle ORM + better-sqlite3 (FTS5), pino logging |
| `apps/web` | Vite + React + Tailwind + TanStack Router/Query, PWA (Workbox) |
| `apps/extension` | Manifest V3, esbuild, @mozilla/readability |
| `packages/shared` | Zod schemas + inferred types for every payload, and the anchor-resolution algorithm |

**Data model**: every row (items, blocks, tweets, tags, assets, annotations,
settings, sessions, tokens, translations, idempotency keys, imports) belongs
to a user; uniqueness (canonical URL, root tweet id) is per user. Articles are
stored as ordered semantic blocks with persistent IDs and content hashes —
reading progress, translations, and re-save preservation key off them. Search
is SQLite FTS5 over title/author/source/content/notes with user-isolated
queries.

## Local development

```bash
pnpm install
pnpm dev            # server on :3000 (tsx watch) + web on :5173 (vite proxy)
make typecheck lint test build
pnpm --filter @dogear/server seed   # demo user + sample data
```

Requirements: Node 20+, pnpm 10. The first visit to the web app creates the
owner account (registration is closed afterwards unless `ALLOW_SIGNUPS=true`).

### Environment variables

| Variable | Default | Meaning |
|---|---|---|
| `DATA_DIR` | `./data` | SQLite database + archived assets |
| `PORT` | `3000` | HTTP port |
| `NODE_ENV` | — | `production` for optimized runtime behavior |
| `ALLOW_SIGNUPS` | `false` | allow registration after the first user |
| `PUBLIC_ORIGIN` | — | public URL for Origin checking; an `https://` value also marks the deployment as TLS (Secure cookies + HSTS) |
| `TRUST_PROXY` | `false` | read the client address/scheme from `X-Forwarded-For` / `X-Forwarded-Proto`. Enable **only** behind a reverse proxy — otherwise those headers are client-supplied and defeat login throttling |
| `LOG_LEVEL` | `info` | pino level |
| `WEB_DIST_DIR` | — | path to built SPA (set automatically in Docker) |
| `OPENROUTER_BASE_URL` | openrouter.ai | OpenRouter-compatible proxy base |
| `ALLOW_FAKE_IP_DNS` | `false` | dev-only escape hatch for VPNs that resolve every host into 198.18.0.0/15; never enable in a deployment |

Session cookies are marked `Secure` when the deployment is actually served
over TLS (`PUBLIC_ORIGIN=https://…`, or `X-Forwarded-Proto: https` with
`TRUST_PROXY=true`) rather than whenever `NODE_ENV=production` — a `Secure`
cookie sent over plain HTTP is discarded by the browser, which would break
login with no visible cause on a container published without a proxy.

## Deployment (VPS with Compose + Caddy)

```bash
git clone <your fork> dogear && cd dogear
docker compose up -d --build       # first boot creates /data, runs migrations
curl localhost:3000/api/health     # {"status":"ok",...}
```

Then put Caddy in front for TLS — copy `Caddyfile.example`, set your domain,
and set `PUBLIC_ORIGIN=https://dogear.example.com` plus `TRUST_PROXY=true` in
`docker-compose.yml`.
`DOGEAR_PORT=8080 docker compose up -d` changes the host port.

The image is multi-stage `node:20-slim` (native modules built in the builder),
runs as a non-root user, and mounts `/data` as a volume. On boot the server
creates data directories, enables WAL/foreign keys/busy timeout, and applies
the checked-in Drizzle migrations before accepting traffic — a fresh volume
needs no manual steps.

### Health, upgrades, backup, restore

- **Health**: `GET /api/health`; the compose file ships a container healthcheck.
- **Upgrade**: `git pull && docker compose up -d --build`. Migrations run on boot.
- **Backup** (SQLite-consistent, safe while running):
  ```bash
  docker compose exec dogear node -e "
    const db=require('better-sqlite3')('/data/dogear.db');
    db.backup('/data/backup-'+Date.now()+'.db').then(()=>db.close())"
  docker cp commonplace-dogear-1:/data/backup-<ts>.db ./
  # plus the archived assets:
  docker compose cp dogear:/data/assets ./assets-backup
  ```
- **Restore**: stop the container, replace `/data/dogear.db` (and `/data/assets`)
  in the volume, start again.

## Chrome extension

**Build & load**

```bash
pnpm --filter @dogear/extension build
# chrome://extensions → Developer mode → Load unpacked → apps/extension/dist
```

**Pairing**

1. In Dogear → Settings → API tokens, create a token (shown once).
2. Extension Options → enter server URL + token → **Test Connection**.
   Chrome will prompt to grant access to exactly your server's origin — the
   extension ships with no blanket host access (`*://*/*` is optional-only;
   fixed access covers only `x.com`/`twitter.com` for thread capture).

**Using it**: toolbar button or `Cmd/Ctrl+Shift+S` saves the page (on an X
tweet page it captures the whole thread); right-click menus save page, link
(server-side fetch), or selection.

On x.com, every tweet gets a Dogear paw in its action bar, beside reply /
repost / like — one click saves that tweet from the timeline, search, or a
profile without opening it. The paw is drawn as SVG rather than the 🐾 emoji
precisely so it can take X's own icon colour: it matches the action bar on the
white, dim and lights-out themes alike, and fills amber once a tweet is saved.
The same action is also on the right-click menu as **Save Tweet to Dogear**. On
`x.com/i/bookmarks` a floating **Import to Dogear** button bulk-imports your
bookmarks with progress counts, cancel, and resume.

**Queue recovery**: every capture is stored durably before upload and retried
with capped exponential backoff across browser restarts. Badge states:
`✓` saved (server-acknowledged), `N` queued, `!` auth error, `✗` failed.
Auth/validation failures are parked — inspect, retry, or delete them in
Options → Capture queue. Success is never shown before the server acknowledges.

**Verifying against live X**: the test suite ships static fixtures
(`apps/extension/test/fixtures/`) that pin the extraction logic, but **they do
not prove compatibility with the live X DOM** — X changes markup regularly.
To verify: open a tweet detail page, click the Dogear toolbar button, and
check the captured thread in your library. If capture breaks, fix
`apps/extension/src/lib/selectors.ts` (see below).

### `selectors.ts` maintenance

All X DOM selectors live in **one file**:
`apps/extension/src/lib/selectors.ts`. When X changes markup:

1. Inspect the failing element on a tweet page.
2. Add the new selector at the *front* of the relevant fallback chain
   (keep old ones as fallbacks).
3. `pnpm vitest run apps/extension` must stay green (regression net), then
   verify once against live X.

Extraction logic (`extract-tweet.ts`) is pure `(element) => Tweet | Error`
and never needs to change for markup-only churn.

## Saving from phones & anywhere

- **Bookmarklet**: Dogear → Settings → Save a URL → drag the bookmarklet.
- **PWA**: open your Dogear URL in Chrome/Safari → Install/Add to Home Screen.
  The 50 most recent items (with images) are readable offline; offline saves
  and Android shares queue durably and sync on reconnect.
- **Android share sheet**: install the PWA, then share any page → Dogear.
- **iOS Shortcut** (build once, ~1 minute — a ready-made file is not shipped
  because unsigned shortcuts cannot be reliably imported):
  1. Shortcuts app → **+** → rename to "Save to Dogear".
  2. Add action **Get Contents of URL**:
     - URL: `https://YOUR-DOGEAR/api/save`
     - Method: `POST`
     - Headers: `Authorization` = `Bearer dg_…your token…`,
       `Content-Type` = `application/json`
     - Request Body → JSON:
       `url` = *Shortcut Input* (magic variable), `idempotencyKey` = **UUID**
       (add a "Text" action with the UUID magic variable, or use
       Get Contents body field type Text with `{"url":"[Shortcut Input]","idempotencyKey":"[UUID]"}`)
  3. Enable **Show in Share Sheet** (accepts URLs & Safari web pages).

## Import & export

- **Omnivore**: Settings → Import & export → *Omnivore export (.zip)*.
  Articles, archived content, labels, and highlights (with notes) come along;
  highlights whose text no longer matches are kept as *orphaned* for review.
- **Pocket**: CSV or HTML export files. Titles, URLs, timestamps, tags, and
  archive state are preserved (Pocket exports carry no article content).
- Imports are idempotent — re-running skips items you already have.
- **Export**: versioned JSON (everything) or an Obsidian-friendly ZIP with
  one Markdown file per item: YAML frontmatter, content, highlights as
  blockquotes, notes.

## Translation

Settings → Translation: store your OpenRouter API key (server-side only; the
UI shows a masked placeholder afterwards), pick a model (default
`google/gemini-2.5-flash-lite`) and target language, and use **Test** to
verify. In the reader, the `文A` toggle translates the whole item beneath each
paragraph/tweet; selecting text and pressing **Translate** translates inline.
Translations are cached per (item, block content, language, model), so re-saves
only re-translate changed blocks.

## Threat model (concise)

- **Remote fetching (SSRF)**: every server-side fetch (`/api/save`, redirects,
  canonical URLs, images, translation proxy) goes through one hardened
  fetcher: HTTP(S)-only, credential-URL rejection, all DNS answers validated
  against private/link-local/metadata/CGNAT/documentation ranges, pinned
  connect address (DNS-rebinding defense) with intact TLS verification,
  ≤5 re-validated redirects, byte caps on compressed and decompressed bodies,
  connect + total timeouts, MIME verification. `Authorization`/`Cookie`
  headers are dropped when a redirect crosses origins, as browsers do, so a
  provider redirect cannot carry an API key to a third party.
- **Captured HTML/assets**: stored HTML passes a strict positive-allowlist
  sanitizer (no scripts, handlers, iframes, forms, dangerous schemes);
  images are archived only after magic-byte sniffing (SVG/HTML-as-image
  rejected) and served with `nosniff` + an inert CSP from authenticated,
  user-scoped URLs. The web app renders item HTML only inside one isolated
  renderer component, behind an app-wide CSP (`script-src 'self'`,
  `object-src 'none'`, `frame-ancestors 'none'`, `connect-src 'self'`) that
  bounds the damage if the sanitizer is ever bypassed. `img-src` must stay
  permissive for https: because imported articles keep remote image URLs
  (D-008), so a tracking pixel in imported content remains possible.
- **Request bodies** are capped while streaming (16 MB JSON, 100 MB upload),
  so a chunked request that declares no `Content-Length` cannot be buffered
  to exhaustion.
- **Extension credentials**: the API token lives in `chrome.storage.local`
  (inaccessible to page scripts), never in cookies or the DOM. Host access
  is fixed to x.com/twitter.com; everything else is optional and granted
  per-origin by the user.
- **Sessions**: opaque random IDs stored hashed; HttpOnly/SameSite=Lax
  cookies, `Secure` whenever the transport is TLS; Origin checked on
  cookie-authenticated mutations; constant-shape auth failures. API tokens
  are hashed at rest, shown once, revocable.
- **Login throttling** is keyed to the socket address, and to
  `X-Forwarded-For` only when `TRUST_PROXY=true` declares a proxy in front —
  otherwise a client could forge a fresh bucket per attempt. The limiter
  bounds its own key table, so identity-cycling cannot grow it without end.
- **Stored OpenRouter keys** are kept server-side and never returned or
  logged — but note: **anyone with filesystem access to the database can read
  them**. Encrypt your disks and backups.
- **Imported ZIPs**: hardened reader rejects traversal, absolute paths,
  symlinks, duplicates, encrypted entries, oversized/bomb archives, and
  excessive nesting, with streaming size enforcement and a processing
  deadline.
- Logs (pino) redact passwords, cookies, auth headers, tokens, provider keys,
  and captured content; request IDs correlate without leaking payloads.

## Known limitations

- **Live X compatibility is not provable in CI** — fixtures pin the logic;
  markup drift requires the `selectors.ts` procedure above.
- Highlight painting uses the CSS Custom Highlight API (Chrome 105+,
  Safari 17.2+, Firefox 140+); older browsers still list annotations in the
  sidebar but do not paint them inline.
- Imported (Omnivore/Pocket) articles keep remote image URLs rather than
  re-archiving them (see DECISIONS.md D-008); re-save an item to archive its
  images locally.
- Translation of Simplified vs. Traditional Chinese source detection is
  approximate (skip-detection only; output language is always exact).
- Single-process server by design (SQLite); scale up, not out.
- The optional email-ingestion webhook (`/api/inbound`) is **not implemented**
  in this build.
- Rate limiting is in-memory per process; a restart resets counters.

## Development commands

```bash
make dev / typecheck / lint / build / test / docker
pnpm --filter @dogear/server seed          # sample data (demo@dogear.local)
pnpm --filter @dogear/server migrate:generate  # after schema changes
./build-assets.sh                          # regenerate icons from brand/*.svg
```

`pnpm test` runs the full CI-safe suite (230+ tests) with local fakes only —
no network, no paid services, no live X.

## Contributing

Issues and pull requests are welcome. Before opening a PR:

```bash
pnpm install
pnpm typecheck && pnpm lint && pnpm test
```

All three must pass. New behaviour wants a test — the suite deliberately runs
with local fakes only, so anything requiring the network, a paid service, or
the live X DOM belongs behind a fixture. If you change X selectors, see the
`selectors.ts` maintenance procedure above.

## Licence

[MIT](./LICENSE) © Pierre Wang
