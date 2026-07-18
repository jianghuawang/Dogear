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

void chrome.runtime.sendMessage({ type: 'dogear-article-extracted', result: extract() });
