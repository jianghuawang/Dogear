import { Readability } from '@mozilla/readability';

/**
 * Content script injected on user-initiated capture (activeTab + scripting).
 * Runs Readability on a CLONED copy of the live rendered DOM — the page
 * itself is never mutated. Reports the result via chrome.runtime message.
 */

interface CaptureResult {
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
}

function extract(): CaptureResult {
  try {
    const selectionText = window.getSelection()?.toString() || null;

    const cloned = document.cloneNode(true) as Document;
    const article = new Readability(cloned, { charThreshold: 100 }).parse();
    if (!article || !article.content) {
      return { ok: false, error: 'Readability could not extract an article from this page' };
    }

    const canonical = document.querySelector<HTMLLinkElement>('link[rel="canonical"]')?.href ?? null;
    const ogImage = document.querySelector<HTMLMetaElement>('meta[property="og:image"]')?.content ?? null;
    const published =
      document.querySelector<HTMLMetaElement>('meta[property="article:published_time"]')?.content ?? null;

    return {
      ok: true,
      url: location.href,
      canonicalURL: canonical,
      title: (article.title || document.title || location.href).slice(0, 1000),
      byline: article.byline ?? null,
      siteName: article.siteName ?? null,
      publishedTime: article.publishedTime ?? published,
      contentHTML: article.content,
      textContent: (article.textContent ?? '').slice(0, 2_000_000),
      excerpt: article.excerpt ?? null,
      leadImageURL: ogImage,
      selectionText,
    };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'extraction failed' };
  }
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
    // toast is best-effort; some pages may block DOM insertion
  }
}

const extracted = extract();
if (!extracted.ok) {
  toast(`Dogear: could not extract an article from this page — ${extracted.error ?? 'no readable content'}`, false);
}
void chrome.runtime
  .sendMessage({ type: 'dogear-article-extracted', result: extracted })
  .then((res: { ok?: boolean; saved?: boolean; status?: string; error?: string | null } | undefined) => {
    if (!extracted.ok) return; // already reported above
    if (res?.saved) toast('Dogear: page saved ✓', true);
    else if (res?.status === 'auth-error') toast(`Dogear: not saved — ${res.error ?? 'authentication failed'}. Open extension Options.`, false);
    else if (res?.status === 'permanent-error') toast(`Dogear: not saved — ${res.error ?? 'rejected by server'}. See Options → queue.`, false);
    else if (res?.ok) toast('Dogear: queued — will retry until the server confirms', true);
    else toast('Dogear: capture failed — check the extension badge', false);
  })
  .catch((err) => {
    if (!extracted.ok) return;
    toast(`Dogear: capture failed — ${err instanceof Error ? err.message : 'extension background unavailable'}`, false);
  });
