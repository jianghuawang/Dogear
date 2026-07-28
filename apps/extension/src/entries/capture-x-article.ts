import { Readability } from '@mozilla/readability';
import { extractAuthor } from '../lib/extract-tweet';
import { queryArticleTitle, queryLongformArticle, queryUserName } from '../lib/selectors';
import { BlockAccumulator } from '../lib/x-article';

/**
 * X long-form article capture. The reader renders its body lazily while
 * scrolling, so this script auto-scrolls to the bottom, feeding the reader
 * container into a block accumulator on every pass (which also survives X
 * dropping offscreen nodes). The result is sent as a regular article capture.
 * If the reader container is never found (X markup drift), it still scrolls
 * to force lazy content in, then falls back to Readability on the full DOM.
 */

/** Fast path: bottom-jump passes until the page stops growing. */
const MAX_FAST_PASSES = 30;
const FAST_PASS_PAUSE_MS = 250;
/** Stepped fallback: only runs when images still lack a real src. */
const MAX_STEP_PASSES = 120;
const STEP_PAUSE_MS = 350;
/** Below this much accumulated HTML the reader capture is considered a miss. */
const MIN_BODY_SIZE = 400;

interface PillControls {
  update(text: string): void;
  remove(): void;
  cancelled(): boolean;
}

function mountPill(): PillControls {
  let cancelled = false;
  const pill = document.createElement('div');
  pill.setAttribute('role', 'status');
  pill.style.cssText =
    'position:fixed;bottom:20px;right:20px;z-index:2147483647;background:#1c1917;color:#fafaf9;' +
    'padding:10px 14px;border-radius:999px;font:13px system-ui;display:flex;gap:10px;align-items:center;' +
    'box-shadow:0 4px 14px rgba(0,0,0,.35)';
  const label = document.createElement('span');
  label.textContent = 'Dogear: capturing article…';
  const btn = document.createElement('button');
  btn.textContent = 'Cancel';
  btn.style.cssText = 'background:#57534e;border:none;color:#fff;border-radius:999px;padding:4px 10px;cursor:pointer;font:12px system-ui';
  btn.addEventListener('click', () => {
    cancelled = true;
  });
  pill.append(label, btn);
  document.body.appendChild(pill);
  return {
    update: (t) => {
      label.textContent = t;
    },
    remove: () => pill.remove(),
    cancelled: () => cancelled,
  };
}

function toast(text: string, ok: boolean): void {
  try {
    const el = document.createElement('div');
    el.setAttribute('role', 'status');
    el.textContent = text;
    el.style.cssText =
      'position:fixed;bottom:24px;left:50%;transform:translateX(-50%);z-index:2147483647;' +
      `background:${ok ? '#166534' : '#b91c1c'};color:#fff;padding:10px 18px;border-radius:999px;` +
      'font:600 13px system-ui;box-shadow:0 4px 14px rgba(0,0,0,.35)';
    document.body.appendChild(el);
    setTimeout(() => el.remove(), 4000);
  } catch {
    // toast is best-effort
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

interface PageMeta {
  title: string;
  byline: string | null;
  publishedTime: string | null;
  leadImageURL: string | null;
}

function extractPageMeta(): PageMeta {
  const main = document.querySelector('main') ?? document.body;
  const titleText = queryArticleTitle(main)?.textContent?.trim();
  const title = (titleText || document.title.replace(/\s*[/|–—]\s*X\s*$/i, '').trim() || 'X Article').slice(0, 1000);

  const userName = queryUserName(main);
  const author = userName ? extractAuthor(userName) : null;
  const byline = author ? `${author.name} (@${author.handle})` : null;

  const publishedTime = main.querySelector('time[datetime]')?.getAttribute('datetime') ?? null;

  const ogImage = document.querySelector<HTMLMetaElement>('meta[property="og:image"]')?.content ?? null;
  const firstImg = main.querySelector<HTMLImageElement>('img[src*="pbs.twimg.com"]')?.src ?? null;
  const leadCandidate = ogImage ?? firstImg;
  const leadImageURL = leadCandidate && /^https?:\/\//.test(leadCandidate) ? leadCandidate : null;

  return { title, byline, publishedTime, leadImageURL };
}

function textFromHtml(html: string): string {
  const div = document.createElement('div');
  div.innerHTML = html;
  return (div.textContent ?? '').replace(/\s+/g, ' ').trim();
}

/** Images that have not hydrated a real URL yet (lazy placeholders). */
function pendingImageCount(reader: Element): number {
  let pending = 0;
  for (const img of Array.from(reader.querySelectorAll('img'))) {
    const src = img.getAttribute('src') ?? '';
    if (!src || src.startsWith('data:') || src.startsWith('blob:')) pending++;
  }
  return pending;
}

async function scrollAndAccumulate(pill: PillControls, acc: BlockAccumulator): Promise<{ cancelled: boolean; readerSeen: boolean }> {
  let readerSeen = false;

  // Fast path. The X article reader renders its full body up front without
  // virtualization (verified against live X 2026-07), so capture immediately
  // and jump straight to the bottom to flush any remaining lazy content —
  // no screen-by-screen crawl.
  let stable = 0;
  for (let pass = 0; pass < MAX_FAST_PASSES && stable < 2; pass++) {
    if (pill.cancelled()) return { cancelled: true, readerSeen };
    const reader = queryLongformArticle(document);
    let added = 0;
    if (reader) {
      readerSeen = true;
      added = acc.add(reader);
      pill.update(`Dogear: capturing article… ${acc.blockCount} block(s)`);
    }
    const heightBefore = document.documentElement.scrollHeight;
    window.scrollTo(0, heightBefore);
    await sleep(FAST_PASS_PAUSE_MS);
    const grew = document.documentElement.scrollHeight > heightBefore;
    stable = added > 0 || grew ? 0 : stable + 1;
  }

  // Stepped fallback, only if some images never hydrated a real URL (viewport-
  // proximity lazy loading): walk the page once to bring each into view.
  let reader = queryLongformArticle(document);
  if (reader && pendingImageCount(reader) > 0) {
    pill.update('Dogear: loading article images…');
    window.scrollTo(0, 0);
    await sleep(STEP_PAUSE_MS);
    for (let pass = 0; pass < MAX_STEP_PASSES; pass++) {
      if (pill.cancelled()) return { cancelled: true, readerSeen };
      window.scrollBy(0, Math.round(window.innerHeight * 0.85));
      await sleep(STEP_PAUSE_MS);
      reader = queryLongformArticle(document);
      if (reader) {
        readerSeen = true;
        acc.add(reader);
      }
      const atBottom = window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 4;
      if (atBottom || (reader && pendingImageCount(reader) === 0)) break;
    }
  }

  // One final pass so blocks rendered after the last scroll are not lost.
  reader = queryLongformArticle(document);
  if (reader) {
    readerSeen = true;
    acc.add(reader);
  }
  return { cancelled: false, readerSeen };
}

async function captureXArticle(): Promise<void> {
  const pill = mountPill();
  const startY = window.scrollY;
  const acc = new BlockAccumulator();
  let cancelled = false;

  try {
    ({ cancelled } = await scrollAndAccumulate(pill, acc));
  } finally {
    pill.remove();
    window.scrollTo(0, startY);
  }

  if (cancelled) {
    toast('Dogear: capture cancelled', false);
    return;
  }

  let contentHTML: string;
  let meta = extractPageMeta();
  if (acc.size >= MIN_BODY_SIZE) {
    contentHTML = `<div>${acc.html()}</div>`;
  } else {
    // Reader container missing or nearly empty (markup drift): the page is
    // fully scrolled now, so Readability sees everything that will ever load.
    const parsed = new Readability(document.cloneNode(true) as Document, { charThreshold: 100 }).parse();
    if (!parsed?.content) {
      toast('Dogear: could not extract this X article — its layout may have changed', false);
      void chrome.runtime.sendMessage({
        type: 'dogear-article-extracted',
        result: { ok: false, error: 'X article body not found after scrolling (reader markup may have changed)' },
      });
      return;
    }
    contentHTML = parsed.content;
    meta = { ...meta, title: (parsed.title || meta.title).slice(0, 1000), byline: parsed.byline ?? meta.byline };
  }

  const textContent = textFromHtml(contentHTML).slice(0, 2_000_000);
  const result = {
    ok: true,
    url: location.href,
    canonicalURL: null,
    title: meta.title,
    byline: meta.byline,
    siteName: 'X',
    publishedTime: meta.publishedTime,
    contentHTML: contentHTML.slice(0, 5_000_000),
    textContent,
    excerpt: textContent.slice(0, 300) || null,
    leadImageURL: meta.leadImageURL,
    selectionText: null,
  };

  void chrome.runtime
    .sendMessage({ type: 'dogear-article-extracted', result })
    .then((res: { ok?: boolean; saved?: boolean; status?: string; error?: string | null } | undefined) => {
      if (res?.saved) toast('Dogear: article saved ✓', true);
      else if (res?.status === 'auth-error') toast(`Dogear: not saved — ${res.error ?? 'authentication failed'}. Open extension Options.`, false);
      else if (res?.status === 'permanent-error') toast(`Dogear: not saved — ${res.error ?? 'rejected by server'}. See Options → queue.`, false);
      else if (res?.ok) toast('Dogear: queued — will retry until the server confirms', true);
      else toast('Dogear: capture failed — check the extension badge', false);
    })
    .catch((err) => toast(`Dogear: capture failed — ${err instanceof Error ? err.message : 'extension background unavailable'}`, false));
}

void captureXArticle();
