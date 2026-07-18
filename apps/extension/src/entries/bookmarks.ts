import type { CapturedTweet, ThreadCapture } from '@dogear/shared';
import { extractTweet } from '../lib/extract-tweet';
import { queryTweetArticles } from '../lib/selectors';

/**
 * X bookmarks import (requirement 5). Content script on x.com / twitter.com;
 * injects ONE floating "Import to Dogear" control on /i/bookmarks (surviving
 * SPA navigation without duplication), captures visible tweets incrementally
 * while scrolling, skips known tweet ids from the server, uploads idempotent
 * batches of ≤20, and shows discovered/saved/skipped/failed/queued counts.
 * Cancellation via AbortController; resume via chrome.storage.local; ends
 * deterministically after MAX_IDLE_SCROLLS scrolls with no new ids.
 */

const BUTTON_ID = 'dogear-bookmarks-import';
const PANEL_ID = 'dogear-bookmarks-panel';
const STORAGE_KEY = 'dogear-bookmarks-progress';
const BATCH_SIZE = 20;
const MAX_IDLE_SCROLLS = 6;
const MAX_BATCH_RETRIES = 3;

interface Progress {
  discovered: number;
  saved: number;
  skipped: number;
  failed: number;
  queued: number;
  /** Tweet ids already handled in this or previous runs (resume support). */
  doneIds: string[];
}

function isBookmarksPage(): boolean {
  return location.pathname === '/i/bookmarks' || location.pathname.startsWith('/i/bookmarks/');
}

async function loadProgress(): Promise<Progress> {
  const data = await chrome.storage.local.get(STORAGE_KEY);
  const p = data[STORAGE_KEY] as Progress | undefined;
  return p ?? { discovered: 0, saved: 0, skipped: 0, failed: 0, queued: 0, doneIds: [] };
}

async function saveProgress(p: Progress): Promise<void> {
  await chrome.storage.local.set({ [STORAGE_KEY]: p });
}

async function fetchKnownIds(): Promise<Set<string>> {
  const ids = (await chrome.runtime.sendMessage({ type: 'dogear-known-tweets' })) as string[] | null;
  return new Set(ids ?? []);
}

/** Returns per-capture success aligned with `captures`. Bounded retry. */
async function uploadBatch(captures: ThreadCapture[], signal: AbortSignal): Promise<boolean[]> {
  for (let attempt = 0; attempt < MAX_BATCH_RETRIES; attempt++) {
    if (signal.aborted) return captures.map(() => false);
    if (attempt > 0) await new Promise((r) => setTimeout(r, 1500 * 2 ** attempt));
    const res = (await chrome.runtime.sendMessage({ type: 'dogear-bookmark-batch', captures })) as
      | { ok: boolean; results?: Array<{ ok: boolean }>; retryable?: boolean; error?: string }
      | null;
    if (res?.ok && res.results && res.results.length === captures.length) {
      return res.results.map((r) => r.ok);
    }
    if (res && !res.retryable) break; // permanent (auth/validation): do not spin
  }
  // A failed batch is NEVER marked imported.
  return captures.map(() => false);
}

function tweetToCapture(tweet: CapturedTweet): ThreadCapture {
  return {
    type: 'thread',
    idempotencyKey: crypto.randomUUID(),
    rootTweetId: tweet.tweetId,
    tweets: [tweet],
    url: tweet.permalink,
    captureWarnings: [],
  };
}

interface PanelApi {
  update(p: Progress, status: string): void;
  onCancel(fn: () => void): void;
  done(status: string): void;
  remove(): void;
}

function mountPanel(): PanelApi {
  document.getElementById(PANEL_ID)?.remove();
  const panel = document.createElement('div');
  panel.id = PANEL_ID;
  panel.setAttribute('role', 'status');
  panel.style.cssText =
    'position:fixed;bottom:84px;right:20px;z-index:2147483647;background:#1c1917;color:#fafaf9;padding:14px 16px;' +
    'border-radius:14px;font:13px system-ui;box-shadow:0 6px 20px rgba(0,0,0,.4);min-width:230px';
  const status = document.createElement('div');
  status.style.cssText = 'font-weight:600;margin-bottom:6px';
  const counts = document.createElement('div');
  counts.style.cssText = 'white-space:pre-line;opacity:.85';
  const cancel = document.createElement('button');
  cancel.textContent = 'Cancel';
  cancel.style.cssText = 'margin-top:8px;background:#57534e;border:none;color:#fff;border-radius:999px;padding:5px 12px;cursor:pointer;font:12px system-ui';
  panel.append(status, counts, cancel);
  document.body.appendChild(panel);
  let cancelFn: (() => void) | null = null;
  return {
    update(p, s) {
      status.textContent = s;
      counts.textContent = `discovered ${p.discovered} · saved ${p.saved}\nskipped ${p.skipped} · failed ${p.failed} · queued ${p.queued}`;
    },
    onCancel(fn) {
      cancelFn = fn;
      cancel.onclick = () => cancelFn?.();
    },
    done(s) {
      status.textContent = s;
      cancel.textContent = 'Close';
      cancel.onclick = () => panel.remove();
    },
    remove: () => panel.remove(),
  };
}

let running = false;

async function runImport(): Promise<void> {
  if (running) return;
  running = true;
  const controller = new AbortController();
  const panel = mountPanel();
  panel.onCancel(() => controller.abort());

  try {
    const progress = await loadProgress();
    // `done` = durably completed (saved or known-skipped); failed ids are NOT
    // in `done`, so a re-run resumes and retries them.
    const done = new Set(progress.doneIds);
    // `seen` = discovered during THIS run (includes pending/failed) so the
    // virtualized timeline never double-counts a tweet.
    const seen = new Set<string>();
    panel.update(progress, 'Fetching known tweets…');
    const known = await fetchKnownIds();

    let pendingBatch: ThreadCapture[] = [];
    let idleScrolls = 0;

    const flush = async () => {
      if (pendingBatch.length === 0) return;
      const batch = pendingBatch;
      pendingBatch = [];
      progress.queued -= batch.length;
      const results = await uploadBatch(batch, controller.signal);
      results.forEach((ok, i) => {
        if (ok) {
          progress.saved++;
          done.add(batch[i]!.rootTweetId);
        } else {
          progress.failed++;
        }
      });
      progress.doneIds = [...done];
      await saveProgress(progress);
    };

    while (!controller.signal.aborted && idleScrolls < MAX_IDLE_SCROLLS) {
      let newThisPass = 0;
      for (const article of queryTweetArticles(document)) {
        const result = extractTweet(article);
        if (!result.ok) continue;
        const id = result.tweet.tweetId;
        if (seen.has(id) || done.has(id)) continue;
        seen.add(id);
        progress.discovered++;
        newThisPass++;
        if (known.has(id)) {
          progress.skipped++;
          done.add(id);
          continue;
        }
        pendingBatch.push(tweetToCapture(result.tweet));
        progress.queued++;
        if (pendingBatch.length >= BATCH_SIZE) await flush();
      }
      progress.doneIds = [...done];
      await saveProgress(progress);
      panel.update(progress, 'Importing bookmarks…');

      idleScrolls = newThisPass > 0 ? 0 : idleScrolls + 1;
      window.scrollBy(0, Math.round(window.innerHeight * 0.85));
      await new Promise((r) => setTimeout(r, 800));
    }

    await flush();
    panel.update(progress, '');
    panel.done(
      controller.signal.aborted
        ? 'Import cancelled — progress kept; run again to resume.'
        : progress.failed > 0
          ? 'Import finished with failures — failed items were NOT marked imported; run again to retry.'
          : 'Import complete.'
    );
  } catch (err) {
    panel.done(`Import error: ${err instanceof Error ? err.message : 'unknown'}`);
  } finally {
    running = false;
  }
}

function mountButton(): void {
  if (!isBookmarksPage()) {
    document.getElementById(BUTTON_ID)?.remove();
    return;
  }
  if (document.getElementById(BUTTON_ID)) return; // never duplicated on SPA nav
  const btn = document.createElement('button');
  btn.id = BUTTON_ID;
  btn.textContent = '🐾 Import to Dogear';
  btn.setAttribute('aria-label', 'Import bookmarks to Dogear');
  btn.style.cssText =
    'position:fixed;bottom:24px;right:20px;z-index:2147483647;background:#d97706;color:#fff;border:none;' +
    'border-radius:999px;padding:11px 18px;font:600 13px system-ui;cursor:pointer;box-shadow:0 4px 14px rgba(0,0,0,.35)';
  btn.addEventListener('click', () => void runImport());
  document.body.appendChild(btn);
}

// X is a SPA: watch for client-side navigation without duplicating the control.
mountButton();
const observer = new MutationObserver(() => mountButton());
observer.observe(document.documentElement, { childList: true, subtree: true });
