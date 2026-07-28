import type { CapturedTweet, ThreadCapture } from '@dogear/shared';
import { extractTweet, type ExtractResult } from '../lib/extract-tweet';
import { DOGEAR_AMBER, dogearPaw } from '../lib/paw';
import { closestTweetArticle, queryLongformArticle, queryTweetArticles } from '../lib/selectors';

/**
 * X content script: bookmarks import, right-click tweet save, and a per-tweet
 * paw save button on every tweet's action bar.
 *
 * Bookmarks import (requirement 5): content script on x.com / twitter.com;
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

/** Last upload/preflight error, surfaced on the panel so failures are diagnosable. */
let lastError: string | null = null;

/** Returns per-capture success aligned with `captures`. Bounded retry. */
async function uploadBatch(captures: ThreadCapture[], signal: AbortSignal): Promise<boolean[]> {
  for (let attempt = 0; attempt < MAX_BATCH_RETRIES; attempt++) {
    if (signal.aborted) return captures.map(() => false);
    if (attempt > 0) await new Promise((r) => setTimeout(r, 1500 * 2 ** attempt));
    const res = (await chrome.runtime.sendMessage({ type: 'dogear-bookmark-batch', captures })) as
      | { ok: boolean; results?: Array<{ ok: boolean; error?: string }>; retryable?: boolean; error?: string }
      | null;
    if (res?.ok && res.results && res.results.length === captures.length) {
      const firstItemError = res.results.find((r) => !r.ok)?.error;
      if (firstItemError) lastError = firstItemError;
      return res.results.map((r) => r.ok);
    }
    lastError = res?.error ?? 'No response from the extension background worker';
    console.warn('Dogear bookmarks: batch upload failed:', lastError);
    if (res && !res.retryable) break; // permanent (auth/validation): do not spin
  }
  // A failed batch is NEVER marked imported.
  return captures.map(() => false);
}

/** Verify server + token before scrolling; failures abort with a clear reason. */
async function preflight(): Promise<string | null> {
  try {
    const res = (await chrome.runtime.sendMessage({ type: 'dogear-preflight' })) as
      | { ok: boolean; error?: string }
      | null;
    if (!res) return 'The extension background worker did not respond — reload the extension.';
    return res.ok ? null : (res.error ?? 'Server check failed');
  } catch (err) {
    return `The extension background worker failed: ${err instanceof Error ? err.message : 'unknown error'}`;
  }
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
    lastError = null;
    panel.update(await loadProgress(), 'Checking server connection…');
    const preflightError = await preflight();
    if (preflightError) {
      panel.done(`Cannot import: ${preflightError}`);
      return;
    }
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
          ? `Import finished with failures — failed items were NOT marked imported; run again to retry.${lastError ? ` Last error: ${lastError}` : ''}`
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
  btn.setAttribute('aria-label', 'Import bookmarks to Dogear');
  btn.style.cssText =
    `position:fixed;bottom:24px;right:20px;z-index:2147483647;background:${DOGEAR_AMBER};color:#fff;border:none;` +
    'border-radius:999px;padding:11px 18px;font:600 13px system-ui;cursor:pointer;box-shadow:0 4px 14px rgba(0,0,0,.35);' +
    'display:inline-flex;align-items:center;gap:8px';
  // Inherits the pill's white text colour.
  btn.append(dogearPaw({ size: 17 }), document.createTextNode('Import to Dogear'));
  btn.addEventListener('click', () => void runImport());
  document.body.appendChild(btn);
}

// ---------------------------------------------------------------------------
// Save ANY tweet: right-click a tweet anywhere on X → "Save Tweet to Dogear".
// The background context-menu click cannot see the DOM, so the content script
// remembers the last right-clicked element and extracts the enclosing tweet.
// ---------------------------------------------------------------------------

let lastContextTarget: Element | null = null;
document.addEventListener(
  'contextmenu',
  (e) => {
    lastContextTarget = e.target instanceof Element ? e.target : null;
  },
  true
);

function toast(text: string, ok: boolean): void {
  const el = document.createElement('div');
  el.setAttribute('role', 'status');
  el.textContent = text;
  el.style.cssText =
    'position:fixed;bottom:24px;left:50%;transform:translateX(-50%);z-index:2147483647;' +
    `background:${ok ? '#166534' : '#b91c1c'};color:#fff;padding:10px 18px;border-radius:999px;` +
    'font:600 13px system-ui;box-shadow:0 4px 14px rgba(0,0,0,.35)';
  document.body.appendChild(el);
  setTimeout(() => el.remove(), 3500);
}

const TRUNCATION_WARNING =
  'Tweet text was truncated by X ("Show more") — open the tweet detail page and save it there for full text.';

/**
 * Send one extracted tweet to the background queue. Resolves true when the
 * server acknowledged or the capture is durably queued; false on failure.
 * All user feedback happens via the toast.
 */
async function saveExtractedTweet(result: Extract<ExtractResult, { ok: true }>): Promise<boolean> {
  const { tweet, truncated } = result;
  try {
    const res = (await chrome.runtime.sendMessage({
      type: 'dogear-thread-extracted',
      result: {
        ok: true,
        rootTweetId: tweet.tweetId,
        tweets: [tweet],
        url: tweet.permalink,
        captureWarnings: truncated ? [TRUNCATION_WARNING] : [],
      },
    })) as { ok?: boolean; saved?: boolean; status?: string; error?: string | null } | undefined;
    if (res?.saved) {
      toast(
        truncated
          ? `Dogear: saved tweet by @${tweet.authorHandle} ✓ (truncated — open the tweet page for full text)`
          : `Dogear: saved tweet by @${tweet.authorHandle} ✓`,
        true
      );
      return true;
    }
    if (res?.status === 'auth-error') {
      toast(`Dogear: not saved — ${res.error ?? 'authentication failed'}. Open extension Options.`, false);
      return false;
    }
    if (res?.status === 'permanent-error') {
      toast(`Dogear: not saved — ${res.error ?? 'rejected by server'}. See Options → queue.`, false);
      return false;
    }
    if (res?.ok) {
      toast('Dogear: tweet queued — will retry until the server confirms', true);
      return true;
    }
    toast('Dogear: capture failed — check the extension badge/options', false);
    return false;
  } catch (err) {
    toast(`Dogear: capture failed — ${err instanceof Error ? err.message : 'extension background unavailable'}`, false);
    return false;
  }
}

/**
 * On an X Article read page the "tweet" is only the shell around the long-form
 * reader — saving it as a tweet loses the body. Hand the page to the scrolling
 * article capturer instead. Returns true when that hand-off happened.
 */
function captureArticleInstead(article: Element): boolean {
  if (!queryLongformArticle(article)) return false;
  void chrome.runtime
    .sendMessage({ type: 'dogear-capture-x-article' })
    .then((res: { ok?: boolean; error?: string | null } | undefined) => {
      if (!res?.ok) toast(`Dogear: could not start article capture — ${res?.error ?? 'extension background unavailable'}`, false);
    })
    .catch((err) => toast(`Dogear: could not start article capture — ${err instanceof Error ? err.message : 'background unavailable'}`, false));
  return true;
}

chrome.runtime.onMessage.addListener((message: { type?: string }, _sender, sendResponse) => {
  if (message.type !== 'dogear-save-tweet-here') return;
  const article = lastContextTarget ? closestTweetArticle(lastContextTarget) : null;
  if (!article) {
    toast('Dogear: right-click directly on a tweet to save it', false);
    sendResponse({ ok: false });
    return;
  }
  if (captureArticleInstead(article)) {
    sendResponse({ ok: true });
    return;
  }
  const result = extractTweet(article);
  if (!result.ok) {
    toast(`Dogear: could not read this tweet (${result.error.field}) — X markup may have changed`, false);
    sendResponse({ ok: false });
    return;
  }
  void saveExtractedTweet(result);
  sendResponse({ ok: true });
});

// ---------------------------------------------------------------------------
// Per-tweet save button: the Dogear paw appended to every tweet's action bar
// (like/repost row). Injected idempotently — X virtualizes the timeline and
// recreates articles constantly, so a WeakSet tracks handled elements.
// ---------------------------------------------------------------------------

const TWEET_BTN_CLASS = 'dogear-tweet-save-btn';
const buttonedArticles = new WeakSet<Element>();

function mountTweetSaveButtons(): void {
  for (const article of queryTweetArticles(document)) {
    if (buttonedArticles.has(article)) continue;
    // The action bar is the [role="group"] row inside the tweet (quoted
    // tweets never have one, so they are naturally skipped).
    const actionBar = article.querySelector('[role="group"]');
    if (!actionBar) continue; // not rendered yet — retry on a later mutation
    if (actionBar.querySelector(`.${TWEET_BTN_CLASS}`)) {
      buttonedArticles.add(article);
      continue;
    }
    const btn = document.createElement('button');
    btn.className = TWEET_BTN_CLASS;
    btn.type = 'button';
    btn.title = 'Save to Dogear';
    btn.setAttribute('aria-label', 'Save tweet to Dogear');
    // color:inherit is what makes the paw legible on every X theme — it picks
    // up the same grey the action bar gives its own icons.
    btn.style.cssText =
      'background:none;border:none;cursor:pointer;padding:2px 8px;margin-left:4px;' +
      'display:inline-flex;align-items:center;align-self:center;color:inherit;' +
      'opacity:.55;transition:opacity .15s,color .15s';
    btn.replaceChildren(dogearPaw());

    btn.addEventListener('mouseenter', () => {
      if (btn.dataset['saved'] === '1') return;
      btn.style.opacity = '1';
      btn.style.color = DOGEAR_AMBER;
    });
    btn.addEventListener('mouseleave', () => {
      if (btn.dataset['saved'] === '1') return;
      btn.style.opacity = '.55';
      btn.style.color = 'inherit';
    });
    btn.addEventListener('click', (e) => {
      // The whole tweet card is a navigation target — keep the click local.
      e.preventDefault();
      e.stopPropagation();
      if (btn.dataset['busy'] === '1') return;
      if (captureArticleInstead(article)) return;
      const result = extractTweet(article);
      if (!result.ok) {
        toast(`Dogear: could not read this tweet (${result.error.field}) — X markup may have changed`, false);
        return;
      }
      // In flight the paw stays put and dims — swapping in an ellipsis made
      // the whole action row jump, since the glyph is a different width.
      btn.dataset['busy'] = '1';
      btn.style.opacity = '.28';
      btn.title = 'Saving to Dogear…';
      void saveExtractedTweet(result).then((saved) => {
        btn.dataset['busy'] = '0';
        btn.dataset['saved'] = saved ? '1' : '0';
        btn.style.opacity = saved ? '1' : '.55';
        // Saved reads as a filled amber paw, the way X fills a liked heart.
        btn.style.color = saved ? DOGEAR_AMBER : 'inherit';
        btn.title = saved ? 'Saved to Dogear' : 'Save to Dogear';
        btn.setAttribute('aria-label', saved ? 'Saved to Dogear' : 'Save tweet to Dogear');
      });
    });
    actionBar.appendChild(btn);
    buttonedArticles.add(article);
  }
}

// X is a SPA: watch for client-side navigation and timeline virtualization
// without duplicating controls. Coalesce mutation bursts into one pass per
// animation frame.
mountButton();
mountTweetSaveButtons();
let mountScheduled = false;
const observer = new MutationObserver(() => {
  if (mountScheduled) return;
  mountScheduled = true;
  requestAnimationFrame(() => {
    mountScheduled = false;
    mountButton();
    mountTweetSaveButtons();
  });
});
observer.observe(document.documentElement, { childList: true, subtree: true });
