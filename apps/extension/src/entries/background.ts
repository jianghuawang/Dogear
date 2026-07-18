import type { ArticleCapture, SaveRequest, ThreadCapture } from '@dogear/shared';
import { flashSaved, pumpQueue, queue, registerQueueAlarm, updateBadge } from '../lib/chrome-queue';
import { loadSettings } from '../lib/settings';

/**
 * Dogear service worker: context menus, keyboard command, toolbar action,
 * and the durable capture queue. Success is only ever shown after the server
 * acknowledges idempotent persistence.
 */

registerQueueAlarm();

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create({ id: 'save-page', title: 'Save Page to Dogear', contexts: ['page'] });
  chrome.contextMenus.create({ id: 'save-link', title: 'Save Link to Dogear', contexts: ['link'] });
  chrome.contextMenus.create({ id: 'save-selection', title: 'Save Selection to Dogear', contexts: ['selection'] });
  // Save an individual tweet from anywhere on X (timeline, search, profile).
  chrome.contextMenus.create({
    id: 'save-tweet',
    title: 'Save Tweet to Dogear',
    contexts: ['all'],
    documentUrlPatterns: ['https://x.com/*', 'https://twitter.com/*'],
  });
  void queue.list().then(updateBadge);
  void pumpQueue();
});

chrome.runtime.onStartup.addListener(() => {
  // Retry persisted queue after browser restart.
  void queue.list().then(updateBadge);
  void pumpQueue();
});

/** Tweet-detail pages on x.com/twitter.com get thread capture; everything else gets article capture. */
function isTweetDetailUrl(url: string | undefined): boolean {
  if (!url) return false;
  try {
    const u = new URL(url);
    return (
      ['x.com', 'twitter.com', 'www.x.com', 'www.twitter.com'].includes(u.hostname) &&
      /\/status(?:es)?\/\d+/.test(u.pathname)
    );
  } catch {
    return false;
  }
}

async function capturePage(tabId: number, url?: string): Promise<void> {
  const script = isTweetDetailUrl(url) ? 'capture-thread.js' : 'capture-article.js';
  try {
    await chrome.scripting.executeScript({ target: { tabId }, files: [script] });
  } catch (err) {
    console.error('Dogear: could not inject capture script', err);
    await chrome.action.setBadgeText({ text: '✗' });
    await chrome.action.setBadgeBackgroundColor({ color: '#b91c1c' });
  }
}

async function enqueueAndPump(op: Parameters<typeof queue.enqueue>[0]): Promise<void> {
  // Durably stored BEFORE the first network attempt.
  await queue.enqueue(op);
  await updateBadge(await queue.list());
  await pumpQueue();
  const remaining = await queue.list();
  if (!remaining.some((o) => o.id === op.id)) {
    await flashSaved(); // acknowledged by server
  }
}

async function saveLink(url: string): Promise<void> {
  const payload: SaveRequest = { url, idempotencyKey: crypto.randomUUID() };
  await enqueueAndPump({ id: crypto.randomUUID(), kind: 'save', payload, createdAt: Date.now(), label: url });
}

interface ExtractedMessage {
  type: 'dogear-article-extracted';
  result: {
    ok: boolean;
    error?: string;
    url?: string;
    canonicalURL?: string | null;
    title?: string;
    byline?: string | null;
    siteName?: string | null;
    publishedTime?: string | null;
    contentHTML?: string;
    textContent?: string;
    excerpt?: string | null;
    leadImageURL?: string | null;
    selectionText?: string | null;
  };
}

interface ThreadMessage {
  type: 'dogear-thread-extracted';
  result:
    | { ok: false; error: string }
    | {
        ok: true;
        rootTweetId: string;
        tweets: ThreadCapture['tweets'];
        url: string;
        captureWarnings: string[];
      };
}

interface OptionsMessage {
  type: 'dogear-queue-list' | 'dogear-queue-retry' | 'dogear-queue-remove' | 'dogear-queue-pump';
  id?: string;
}

interface BookmarksMessage {
  type: 'dogear-known-tweets' | 'dogear-bookmark-batch' | 'dogear-preflight';
  captures?: ThreadCapture[];
}

/** Pre-flight for imports: verify server reachability and token validity with clear errors. */
async function preflightCheck(): Promise<{ ok: boolean; error?: string }> {
  const settings = await loadSettings();
  if (!settings.serverUrl || !settings.token) {
    return { ok: false, error: 'Extension is not configured — open Options and set server URL + token.' };
  }
  try {
    const health = await fetch(`${settings.serverUrl}/api/health`);
    if (!health.ok) return { ok: false, error: `Server responded HTTP ${health.status} at ${settings.serverUrl}/api/health.` };
  } catch {
    return { ok: false, error: `Cannot reach ${settings.serverUrl} — is the Dogear server running? (Options → Test Connection)` };
  }
  const me = await fetch(`${settings.serverUrl}/api/auth/me`, {
    headers: { Authorization: `Bearer ${settings.token}` },
  }).catch(() => null);
  if (!me || me.status === 401 || me.status === 403) {
    return { ok: false, error: 'API token was rejected — create a fresh token in Dogear → Settings and re-pair.' };
  }
  if (!me.ok) return { ok: false, error: `Unexpected server response (HTTP ${me.status}).` };
  return { ok: true };
}

/** Fetch all known tweet ids for this user from the paginated endpoint. */
async function fetchAllKnownTweetIds(): Promise<string[] | null> {
  const settings = await loadSettings();
  if (!settings.serverUrl || !settings.token) return null;
  const ids: string[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < 100; page++) {
    const params = new URLSearchParams({ limit: '500' });
    if (cursor) params.set('cursor', cursor);
    const res = await fetch(`${settings.serverUrl}/api/tweets/known?${params}`, {
      headers: { Authorization: `Bearer ${settings.token}` },
    });
    if (!res.ok) return null;
    const body = (await res.json()) as { tweetIds: string[]; nextCursor: string | null };
    ids.push(...body.tweetIds);
    cursor = body.nextCursor;
    if (!cursor) break;
  }
  return ids;
}

async function uploadBookmarkBatch(
  captures: ThreadCapture[]
): Promise<{ ok: boolean; results?: Array<{ ok: boolean }>; retryable?: boolean; error?: string }> {
  const settings = await loadSettings();
  if (!settings.serverUrl || !settings.token) {
    return { ok: false, retryable: false, error: 'Extension not configured' };
  }
  let res: Response;
  try {
    res = await fetch(`${settings.serverUrl}/api/captures/batch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${settings.token}` },
      body: JSON.stringify({ captures }),
    });
  } catch (err) {
    return { ok: false, retryable: true, error: err instanceof Error ? err.message : 'network error' };
  }
  if (!res.ok) {
    const retryable = res.status === 429 || res.status >= 500;
    let detail = '';
    try {
      const errBody = (await res.json()) as { error?: { message?: string } };
      detail = errBody.error?.message ?? '';
    } catch {
      detail = '';
    }
    const hint =
      res.status === 404
        ? ' (the server looks older than this extension — rebuild/redeploy Dogear)'
        : res.status === 401 || res.status === 403
          ? ' (token rejected — re-pair in Options)'
          : '';
    return { ok: false, retryable, error: `HTTP ${res.status}${detail ? `: ${detail}` : ''}${hint}` };
  }
  const body = (await res.json()) as { results: Array<{ ok: boolean; error?: string }> };
  return { ok: true, results: body.results };
}

chrome.runtime.onMessage.addListener(
  (message: ExtractedMessage | ThreadMessage | OptionsMessage | BookmarksMessage, _sender, sendResponse: (r: unknown) => void) => {
    if (message.type === 'dogear-preflight') {
      void preflightCheck().then(sendResponse);
      return true;
    }
    if (message.type === 'dogear-known-tweets') {
      void fetchAllKnownTweetIds().then(sendResponse);
      return true;
    }
    if (message.type === 'dogear-bookmark-batch') {
      const captures = (message as BookmarksMessage).captures ?? [];
      void uploadBookmarkBatch(captures).then(sendResponse);
      return true;
    }
    if (message.type === 'dogear-thread-extracted') {
      void (async () => {
        const r = message.result;
        if (!r.ok) {
          console.warn('Dogear: thread capture failed:', r.error);
          await chrome.action.setBadgeText({ text: '✗' });
          await chrome.action.setBadgeBackgroundColor({ color: '#b91c1c' });
          await chrome.action.setTitle({ title: `Dogear: thread capture failed — ${r.error}` });
          sendResponse({ ok: false });
          return;
        }
        const payload: ThreadCapture = {
          type: 'thread',
          idempotencyKey: crypto.randomUUID(),
          rootTweetId: r.rootTweetId,
          tweets: r.tweets,
          url: r.url,
          captureWarnings: r.captureWarnings,
        };
        const opId = crypto.randomUUID();
        await enqueueAndPump({
          id: opId,
          kind: 'capture',
          payload,
          createdAt: Date.now(),
          label: `Thread ${r.rootTweetId} (${r.tweets.length} tweets)`,
        });
        // saved=true only after the server acknowledged (op left the queue).
        const remaining = await queue.list();
        const op = remaining.find((o) => o.id === opId);
        sendResponse({
          ok: true,
          saved: !op,
          status: op?.status ?? 'saved',
          error: op?.lastError ?? null,
        });
      })();
      return true;
    }

    if (message.type === 'dogear-article-extracted') {
      void (async () => {
        const r = message.result;
        if (!r.ok || !r.url || !r.title || !r.contentHTML) {
          console.warn('Dogear: extraction failed:', r.error);
          await chrome.action.setBadgeText({ text: '✗' });
          await chrome.action.setBadgeBackgroundColor({ color: '#b91c1c' });
          await chrome.action.setTitle({ title: `Dogear: capture failed — ${r.error ?? 'no content'}` });
          sendResponse({ ok: false, error: r.error ?? 'no content' });
          return;
        }
        const canonicalValid = r.canonicalURL && /^https?:\/\//i.test(r.canonicalURL) ? r.canonicalURL : null;
        const payload: ArticleCapture = {
          type: 'article',
          idempotencyKey: crypto.randomUUID(),
          url: r.url,
          canonicalURL: canonicalValid,
          title: r.title,
          byline: r.byline ?? null,
          siteName: r.siteName ?? null,
          publishedTime: r.publishedTime ?? null,
          contentHTML: r.contentHTML,
          textContent: r.textContent ?? '',
          excerpt: r.excerpt ?? null,
          leadImageURL: r.leadImageURL && /^https?:\/\//i.test(r.leadImageURL) ? r.leadImageURL : null,
          selectionText: r.selectionText ?? null,
        };
        const opId = crypto.randomUUID();
        await enqueueAndPump({
          id: opId,
          kind: 'capture',
          payload,
          createdAt: Date.now(),
          label: r.title,
        });
        const remaining = await queue.list();
        const op = remaining.find((o) => o.id === opId);
        sendResponse({ ok: true, saved: !op, status: op?.status ?? 'saved', error: op?.lastError ?? null });
      })();
      return true;
    }

    // Options-page queue management.
    void (async () => {
      switch (message.type) {
        case 'dogear-queue-list':
          sendResponse(await queue.list());
          break;
        case 'dogear-queue-retry':
          if (message.id) await queue.retryNow(message.id);
          await pumpQueue();
          sendResponse(await queue.list());
          break;
        case 'dogear-queue-remove':
          if (message.id) await queue.remove(message.id);
          sendResponse(await queue.list());
          break;
        case 'dogear-queue-pump':
          await pumpQueue();
          sendResponse(await queue.list());
          break;
        default:
          sendResponse(null);
      }
    })();
    return true; // async sendResponse
  }
);

chrome.action.onClicked.addListener((tab) => {
  if (tab.id !== undefined) void capturePage(tab.id, tab.url);
});

chrome.commands.onCommand.addListener((command, tab) => {
  if (command === 'save-page' && tab?.id !== undefined) void capturePage(tab.id, tab?.url);
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  switch (info.menuItemId) {
    case 'save-page':
    case 'save-selection':
      // Selection capture stores the current article plus the plain selection text.
      if (tab?.id !== undefined) void capturePage(tab.id, tab.url);
      break;
    case 'save-link':
      // No live DOM for an unopened link — server-side /api/save fallback.
      if (info.linkUrl) void saveLink(info.linkUrl);
      break;
    case 'save-tweet':
      // The content script remembers the right-clicked element and extracts
      // the enclosing tweet; it reports queued/saved via an in-page toast.
      if (tab?.id !== undefined) {
        void chrome.tabs.sendMessage(tab.id, { type: 'dogear-save-tweet-here' }).catch(() => {
          void chrome.action.setBadgeText({ text: '✗' });
          void chrome.action.setTitle({ title: 'Dogear: reload the X tab to enable tweet saving' });
        });
      }
      break;
  }
});
