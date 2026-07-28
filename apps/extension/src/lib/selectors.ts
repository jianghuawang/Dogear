/**
 * ─────────────────────────────────────────────────────────────────────────
 *  selectors.ts — THE single fix-it file for X (Twitter) DOM changes.
 * ─────────────────────────────────────────────────────────────────────────
 *
 * ALL X DOM selectors and DOM queries used by thread capture and bookmarks
 * import live HERE and only here. When X changes its markup, fix this file:
 *
 *  1. Open a tweet detail page, inspect the failing element.
 *  2. Update the selector chain below (first match wins — append new
 *     selectors at the FRONT, keep old ones as fallbacks).
 *  3. Re-run `pnpm vitest run apps/extension` — the static HTML fixture in
 *     test/fixtures/tweet-page.html guards against regressions in the
 *     extraction logic itself (it does NOT prove live-X compatibility).
 *
 * Every query helper is defensive: it returns null instead of throwing when
 * a node is absent, and callers must handle null.
 */

export type ElementLike = Element;

/** Try a list of CSS selectors in order; first hit wins. */
function first(root: ParentNode, selectors: string[]): Element | null {
  for (const sel of selectors) {
    try {
      const el = root.querySelector(sel);
      if (el) return el;
    } catch {
      // invalid selector in an older fallback — skip
    }
  }
  return null;
}

function all(root: ParentNode, selectors: string[]): Element[] {
  for (const sel of selectors) {
    try {
      const els = Array.from(root.querySelectorAll(sel));
      if (els.length > 0) return els;
    } catch {
      // skip invalid selector
    }
  }
  return [];
}

// ── Timeline / page structure ───────────────────────────────────────────

export const TWEET_ARTICLE_SELECTORS = ['article[data-testid="tweet"]', 'article[role="article"]'];

/** All tweet articles currently in the (virtualized) DOM, in DOM order. */
export function queryTweetArticles(root: ParentNode): Element[] {
  return all(root, TWEET_ARTICLE_SELECTORS);
}

/** The tweet <article> containing an arbitrary element (e.g. a right-click target). */
export function closestTweetArticle(el: Element): Element | null {
  for (const sel of TWEET_ARTICLE_SELECTORS) {
    try {
      const hit = el.closest(sel);
      if (hit) return hit;
    } catch {
      // invalid selector fallback — skip
    }
  }
  return null;
}

/** The timeline cell wrapping a tweet article (used for DOM-order context). */
export function closestTimelineCell(article: Element): Element | null {
  return article.closest('[data-testid="cellInnerDiv"]') ?? article.parentElement;
}

// ── Per-tweet fields (call with a tweet <article> as root) ──────────────
//
// Every field helper accepts an optional `exclude` subtree (the quoted-tweet
// container): quoted tweets embed their own permalink/time/User-Name nodes,
// which must never be mistaken for the outer tweet's fields.

function firstOutside(root: ParentNode, selectors: string[], exclude: Element | null): Element | null {
  for (const sel of selectors) {
    try {
      for (const el of Array.from(root.querySelectorAll(sel))) {
        if (exclude?.contains(el)) continue;
        return el;
      }
    } catch {
      // invalid selector in an older fallback — skip
    }
  }
  return null;
}

export function queryTweetText(article: ParentNode, exclude: Element | null = null): Element | null {
  return firstOutside(article, ['div[data-testid="tweetText"]', '[data-testid="tweetText"]', 'div[lang]'], exclude);
}

export function queryUserName(article: ParentNode, exclude: Element | null = null): Element | null {
  return firstOutside(article, ['div[data-testid="User-Name"]', '[data-testid="User-Name"]'], exclude);
}

export function queryAvatarImage(article: ParentNode, exclude: Element | null = null): HTMLImageElement | null {
  const el = firstOutside(
    article,
    ['div[data-testid^="UserAvatar-Container"] img', '[data-testid="Tweet-User-Avatar"] img', 'img[src*="profile_images"]'],
    exclude
  );
  return (el as HTMLImageElement) ?? null;
}

/** The permalink <a> containing the tweet's <time> element. */
export function queryPermalinkAnchor(article: ParentNode, exclude: Element | null = null): HTMLAnchorElement | null {
  const anchors = all(article, ['a[href*="/status/"]']).filter((a) => !exclude?.contains(a));
  for (const a of anchors) {
    if (a.querySelector('time')) return a as HTMLAnchorElement;
  }
  return (anchors[0] as HTMLAnchorElement) ?? null;
}

export function queryTime(article: ParentNode, exclude: Element | null = null): Element | null {
  return firstOutside(article, ['a[href*="/status/"] time', 'time[datetime]', 'time'], exclude);
}

export function queryPhotos(article: ParentNode): HTMLImageElement[] {
  return all(article, ['div[data-testid="tweetPhoto"] img', '[data-testid="tweetPhoto"] img']).filter(
    (el): el is HTMLImageElement => el.tagName === 'IMG'
  );
}

export function queryVideoPoster(article: ParentNode): string | null {
  const video = first(article, ['video[poster]', '[data-testid="videoPlayer"] video']);
  const poster = video?.getAttribute('poster');
  return poster && poster.length > 0 ? poster : null;
}

/**
 * Quoted tweet container. X renders quoted tweets as a nested bordered
 * region inside the outer tweet; it contains its own User-Name + tweetText.
 */
export function queryQuotedTweetContainer(article: Element): Element | null {
  const text = queryTweetText(article);
  const candidates = all(article, [
    'div[aria-labelledby] div[role="link"][tabindex="0"]',
    'div[role="link"][tabindex="0"]',
  ]);
  for (const c of candidates) {
    if (text && c.contains(text)) continue; // that's the outer text region
    if (queryTweetText(c) && queryUserName(c)) return c;
  }
  return null;
}

/**
 * Inline "Show more" link X appends inside tweetText when a long post is
 * truncated (timeline cards, and thread continuation tweets on detail pages).
 * It is a navigation affordance, not tweet content — extraction must skip it
 * and flag the tweet as truncated.
 */
export const SHOW_MORE_LINK_SELECTORS = ['a[data-testid="tweet-text-show-more-link"]', 'button[data-testid="tweet-text-show-more-link"]'];

export function isShowMoreLink(el: Element): boolean {
  return SHOW_MORE_LINK_SELECTORS.some((sel) => {
    try {
      return el.matches(sel);
    } catch {
      return false;
    }
  });
}

/**
 * X long-form "Articles" (premium posts) render their body in a rich-text
 * reader container instead of tweetText. When present on a /status/ page,
 * thread extraction cannot see the body — capture must fall back to the
 * Readability article path.
 */
export function queryLongformArticle(root: ParentNode): Element | null {
  // The reader BODY nests inside article[data-testid="tweet"] on real read
  // pages (verified against live X DOM 2026-07), so these must match even
  // with a tweet-article ancestor. Preview cards never carry these testids.
  const body = first(root, [
    '[data-testid="twitterArticleRichTextView"]',
    '[data-testid="longformRichTextComponent"]',
    '[data-testid="twitterArticleReadView"]',
    '[data-testid="twitterArticleReader"]',
  ]);
  if (body) return body;
  // Generic fallback for renamed testids. Here article CARDS embedded in
  // ordinary tweets (cover image, title chip…) would match too, and those DO
  // sit inside a tweet <article> on timelines — exclude them.
  for (const el of all(root, ['[data-testid^="twitterArticle"]'])) {
    if (!closestTweetArticle(el)) return el;
  }
  return null;
}

/** Title of an X long-form article on its read page. */
export function queryArticleTitle(root: ParentNode): Element | null {
  return first(root, ['[data-testid="twitter-article-title"]', 'main h1', 'h1']);
}

// ── Metrics (optional; NEVER used as identity) ──────────────────────────

export function queryLikeCount(article: ParentNode): string | null {
  const el = first(article, ['button[data-testid="like"]', 'button[data-testid="unlike"]', '[data-testid="like"]']);
  return el?.getAttribute('aria-label') ?? null;
}

export function queryRetweetCount(article: ParentNode): string | null {
  const el = first(article, ['button[data-testid="retweet"]', 'button[data-testid="unretweet"]', '[data-testid="retweet"]']);
  return el?.getAttribute('aria-label') ?? null;
}

// ── Exclusion signals ────────────────────────────────────────────────────

/** Promoted/ad tweets: exclude entirely. */
export function isPromoted(article: Element): boolean {
  if (first(article, ['[data-testid="placementTracking"]'])) return true;
  const ctx = first(article, ['[data-testid="socialContext"]']);
  const txt = ctx?.textContent?.toLowerCase() ?? '';
  if (/promoted|ad\b|anzeige|推广/.test(txt)) return true;
  // Fallback: bare "Promoted"/"Ad" span at the tweet footer.
  for (const span of Array.from(article.querySelectorAll('span'))) {
    const t = span.textContent?.trim();
    if (t === 'Promoted' || t === 'Ad') return true;
  }
  return false;
}

/** "Discover more" / related-tweets section header cells break the thread. */
export function isSectionBreakCell(cell: Element): boolean {
  const heading = first(cell, ['h2', '[role="heading"]']);
  const t = heading?.textContent?.toLowerCase() ?? '';
  return /discover more|more replies|相关|发现更多/.test(t);
}

/** All timeline cells in DOM order (used to find thread cursor cells). */
export function queryTimelineCells(root: ParentNode): Element[] {
  return all(root, ['[data-testid="cellInnerDiv"]']);
}

/**
 * Long self-threads are COLLAPSED by X behind a mid-thread cursor cell
 * ("Show more" / "显示更多" / "さらに表示"…) — scrolling alone never loads the
 * middle of the thread; the cursor must be clicked. This must NEVER match
 * "Show more replies" (or localized variants), which expands other people's
 * replies instead.
 */
export function isThreadCursorCell(cell: Element): boolean {
  if (cell.querySelector('article')) return false; // real tweets are never cursors
  const btn = first(cell, ['button', '[role="button"]']);
  const label = btn?.textContent?.trim().toLowerCase() ?? '';
  if (!label || label.length > 40) return false;
  // Negative guard: replies expanders are not thread cursors.
  if (/repl|回复|回覆|返信|답글|antwort|répons|respuest/.test(label)) return false;
  return /^(show more|show|show this thread|显示更多|顯示更多|显示此话题|さらに表示|더 ?보기|mehr anzeigen|voir plus|mostrar más)$/.test(label);
}

/** Find the first thread-cursor cell currently in the DOM. */
export function queryFirstThreadCursorCell(root: ParentNode): Element | null {
  for (const cell of queryTimelineCells(root)) {
    if (isThreadCursorCell(cell)) return cell;
  }
  return null;
}

/** Find the first clickable thread-cursor button currently in the DOM. */
export function queryThreadCursorButton(root: ParentNode): HTMLElement | null {
  const cell = queryFirstThreadCursorCell(root);
  if (!cell) return null;
  return (first(cell, ['button', '[role="button"]']) as HTMLElement) ?? null;
}

// ── Bookmarks page (requirement 5) ──────────────────────────────────────

export const BOOKMARKS_TIMELINE_SELECTORS = ['div[aria-label*="Bookmarks"]', 'main[role="main"]', 'main'];

export function queryBookmarksTimeline(root: ParentNode): Element | null {
  return first(root, BOOKMARKS_TIMELINE_SELECTORS);
}
