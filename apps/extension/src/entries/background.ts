import type { ArticleCapture, SaveRequest } from '@dogear/shared';
import { flashSaved, pumpQueue, queue, registerQueueAlarm, updateBadge } from '../lib/chrome-queue';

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
  void queue.list().then(updateBadge);
  void pumpQueue();
});

chrome.runtime.onStartup.addListener(() => {
  // Retry persisted queue after browser restart.
  void queue.list().then(updateBadge);
  void pumpQueue();
});

async function capturePage(tabId: number): Promise<void> {
  try {
    await chrome.scripting.executeScript({ target: { tabId }, files: ['capture-article.js'] });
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

interface OptionsMessage {
  type: 'dogear-queue-list' | 'dogear-queue-retry' | 'dogear-queue-remove' | 'dogear-queue-pump';
  id?: string;
}

chrome.runtime.onMessage.addListener(
  (message: ExtractedMessage | OptionsMessage, _sender, sendResponse: (r: unknown) => void) => {
    if (message.type === 'dogear-article-extracted') {
      void (async () => {
        const r = message.result;
        if (!r.ok || !r.url || !r.title || !r.contentHTML) {
          console.warn('Dogear: extraction failed:', r.error);
          await chrome.action.setBadgeText({ text: '✗' });
          await chrome.action.setBadgeBackgroundColor({ color: '#b91c1c' });
          await chrome.action.setTitle({ title: `Dogear: capture failed — ${r.error ?? 'no content'}` });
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
        await enqueueAndPump({
          id: crypto.randomUUID(),
          kind: 'capture',
          payload,
          createdAt: Date.now(),
          label: r.title,
        });
      })();
      sendResponse({ ok: true });
      return false;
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
  if (tab.id !== undefined) void capturePage(tab.id);
});

chrome.commands.onCommand.addListener((command, tab) => {
  if (command === 'save-page' && tab?.id !== undefined) void capturePage(tab.id);
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  switch (info.menuItemId) {
    case 'save-page':
    case 'save-selection':
      // Selection capture stores the current article plus the plain selection text.
      if (tab?.id !== undefined) void capturePage(tab.id);
      break;
    case 'save-link':
      // No live DOM for an unopened link — server-side /api/save fallback.
      if (info.linkUrl) void saveLink(info.linkUrl);
      break;
  }
});
