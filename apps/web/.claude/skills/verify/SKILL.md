---
name: verify
summary: Runtime verification for Dogear web and API changes
---

# Verify Dogear web/API changes

1. Build the web bundle with `rtk pnpm -C <repo> --filter @dogear/web build`.
2. Start an isolated full app with a fresh data directory:
   `DATA_DIR=/tmp/dogear-verify PORT=38117 ALLOW_SIGNUPS=true WEB_DIST_DIR=<repo>/apps/web/dist LOG_LEVEL=info rtk pnpm -C <repo> --filter @dogear/server dev`
3. Open `http://127.0.0.1:38117` in Chrome DevTools MCP and create the owner account.
4. Seed narrowly-scoped records through the running `/api/captures` endpoint using the browser user's session or a separate cookie jar.
5. Drive changed UI controls through Chrome snapshots/clicks and capture the resulting page state. Include one adjacent error/cancel/repeat probe.
6. Stop the background server and remove the temporary data directory when finished.

Extension runtime verification still requires loading `apps/extension/dist` as an unpacked extension in a Chrome profile; if the connected browser cannot access `chrome://extensions`, report that surface as blocked rather than claiming it passed.