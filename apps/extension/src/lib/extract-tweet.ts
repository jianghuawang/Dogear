import type { CapturedTweet, QuotedTweet, TweetEntity, TweetMedia } from '@dogear/shared';
import {
  isPromoted,
  isShowMoreLink,
  queryAvatarImage,
  queryLikeCount,
  queryPermalinkAnchor,
  queryPhotos,
  queryQuotedTweetContainer,
  queryRetweetCount,
  queryTime,
  queryTweetText,
  queryUserName,
  queryVideoPoster,
} from './selectors';

/**
 * Pure tweet extraction (requirement 4): (rootElement) => Tweet |
 * ExtractionError. No scrolling, no DOM walking beyond the given element,
 * no chrome.* APIs — fully testable in happy-dom against the static fixture.
 *
 * A tweet with missing REQUIRED fields (id, permalink, author, timestamp)
 * yields an ExtractionError — never a silently empty tweet. Engagement
 * counts and DOM position are never used as identity.
 */

export class TweetExtractionError extends Error {
  constructor(
    message: string,
    public readonly field: string
  ) {
    super(message);
    this.name = 'TweetExtractionError';
  }
}

export type ExtractResult =
  | { ok: true; tweet: CapturedTweet; /** True when X truncated the text behind an inline "Show more" link. */ truncated: boolean }
  | { ok: false; error: TweetExtractionError };

const cp = (s: string): string[] => [...s];

export function tweetIdFromPermalink(href: string): string | null {
  const m = href.match(/\/status(?:es)?\/(\d+)/);
  return m?.[1] ?? null;
}

export function handleFromPermalink(href: string): string | null {
  const m = href.match(/(?:^|\.com)?\/([A-Za-z0-9_]{1,20})\/status(?:es)?\/\d+/);
  return m?.[1] ?? null;
}

/** Parse "1234 Likes. Like" style aria-labels into a number, or null. */
export function parseMetric(ariaLabel: string | null): number | null {
  if (!ariaLabel) return null;
  const m = ariaLabel.replace(/[,.]/g, '').match(/(\d+)/);
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isSafeInteger(n) && n >= 0 ? n : null;
}

/**
 * Extract display text and ordered entities from a tweetText element,
 * preserving displayed-text ↔ destination pairs. Offsets are Unicode code
 * points into the returned text.
 */
export function extractTextAndEntities(textEl: Element): { text: string; entities: TweetEntity[]; truncated: boolean } {
  let text = '';
  let truncated = false;
  const entities: TweetEntity[] = [];

  const walk = (node: Node): void => {
    if (node.nodeType === 3) {
      text += node.textContent ?? '';
      return;
    }
    if (node.nodeType !== 1) return;
    const el = node as Element;
    const tag = el.tagName.toLowerCase();

    if (isShowMoreLink(el)) {
      // The "Show more" affordance on truncated long posts is not content.
      truncated = true;
      return;
    }
    if (tag === 'img') {
      // Emoji are rendered as <img alt="🎉">.
      text += el.getAttribute('alt') ?? '';
      return;
    }
    if (tag === 'a') {
      const display = el.textContent ?? '';
      const hrefRaw = el.getAttribute('href') ?? '';
      let href: string | null = null;
      try {
        href = new URL(hrefRaw, 'https://x.com/').toString();
      } catch {
        href = null;
      }
      const start = cp(text).length;
      text += display;
      const end = cp(text).length;
      if (href && display.trim() && end > start) {
        const kind: TweetEntity['kind'] = display.startsWith('@') ? 'mention' : display.startsWith('#') ? 'hashtag' : 'url';
        entities.push({ start, end, kind, display, href });
      }
      return;
    }
    for (const child of Array.from(el.childNodes)) walk(child);
  };

  for (const child of Array.from(textEl.childNodes)) walk(child);
  return { text, entities, truncated };
}

/** Extract author display name + handle from a User-Name block. */
export function extractAuthor(userNameEl: Element): { name: string; handle: string } | null {
  let name = '';
  let handle = '';
  for (const a of Array.from(userNameEl.querySelectorAll('a'))) {
    const t = (a.textContent ?? '').trim();
    if (!t) continue;
    if (t.startsWith('@')) {
      if (!handle) handle = t.slice(1);
    } else if (!name) {
      name = t;
    }
  }
  // Fallback: derive the handle from a profile href like /someuser
  if (!handle) {
    for (const a of Array.from(userNameEl.querySelectorAll('a[href^="/"]'))) {
      const m = a.getAttribute('href')?.match(/^\/([A-Za-z0-9_]{1,20})$/);
      if (m?.[1]) {
        handle = m[1];
        break;
      }
    }
  }
  if (!name) name = handle;
  if (!handle) return null;
  return { name, handle };
}

function extractMedia(article: Element, excludeWithin: Element | null): TweetMedia[] {
  const media: TweetMedia[] = [];
  for (const img of queryPhotos(article)) {
    if (excludeWithin?.contains(img)) continue;
    const src = img.getAttribute('src');
    if (!src || !/^https?:\/\//.test(src)) continue;
    media.push({ kind: 'image', url: src, alt: img.getAttribute('alt') ?? undefined });
  }
  const poster = queryVideoPoster(article);
  if (poster && /^https?:\/\//.test(poster) && !(excludeWithin && article.querySelector('video') && excludeWithin.contains(article.querySelector('video')!))) {
    media.push({ kind: 'videoPoster', url: poster });
  }
  return media;
}

function extractCore(
  container: Element,
  opts: { excludeQuoted?: Element | null } = {}
): Omit<QuotedTweet, 'entities' | 'media'> & { entities: TweetEntity[]; media: TweetMedia[]; textTruncated: boolean } {
  const quoted = opts.excludeQuoted ?? null;

  const permalinkAnchor = queryPermalinkAnchor(container, quoted);
  const permalinkHref = permalinkAnchor?.getAttribute('href') ?? '';
  const tweetId = tweetIdFromPermalink(permalinkHref);
  if (!tweetId) throw new TweetExtractionError('Tweet id / permalink not found', 'tweetId');
  const permalink = new URL(permalinkHref, 'https://x.com/').toString();

  const timeEl = queryTime(container, quoted);
  const timestamp = timeEl?.getAttribute('datetime');
  if (!timestamp) throw new TweetExtractionError('Timestamp not found', 'timestamp');

  const userNameEl = queryUserName(container, quoted);
  const author = userNameEl ? extractAuthor(userNameEl) : null;
  const fallbackHandle = handleFromPermalink(permalinkHref);
  const finalAuthor = author ?? (fallbackHandle ? { name: fallbackHandle, handle: fallbackHandle } : null);
  if (!finalAuthor) throw new TweetExtractionError('Author name/handle not found', 'author');

  const textEl = queryTweetText(container, quoted);
  let text = '';
  let entities: TweetEntity[] = [];
  let textTruncated = false;
  if (textEl) {
    ({ text, entities, truncated: textTruncated } = extractTextAndEntities(textEl));
  }

  const avatarImg = queryAvatarImage(container, quoted);
  const avatarSrc = avatarImg?.getAttribute('src') ?? null;

  return {
    tweetId,
    permalink,
    authorName: finalAuthor.name,
    authorHandle: finalAuthor.handle,
    avatarUrl: avatarSrc && /^https?:\/\//.test(avatarSrc) ? avatarSrc : null,
    text,
    timestamp,
    entities,
    media: extractMedia(container, quoted),
    likeCount: parseMetric(queryLikeCount(container)),
    repostCount: parseMetric(queryRetweetCount(container)),
    textTruncated,
  };
}

/**
 * Extract a full tweet (with optional nested quoted tweet) from a tweet
 * <article> element.
 */
export function extractTweet(article: Element): ExtractResult {
  try {
    if (isPromoted(article)) {
      return { ok: false, error: new TweetExtractionError('Promoted content is excluded', 'promoted') };
    }
    const quotedContainer = queryQuotedTweetContainer(article);
    const { textTruncated, ...core } = extractCore(article, { excludeQuoted: quotedContainer });

    let quotedTweet: QuotedTweet | null = null;
    let quotedTweetId: string | null = null;
    if (quotedContainer) {
      try {
        const { textTruncated: _quotedTruncated, ...q } = extractCore(quotedContainer);
        quotedTweet = q;
        quotedTweetId = q.tweetId;
      } catch {
        // Quoted tweet is optional; a malformed one is dropped, not fatal.
        quotedTweet = null;
      }
    }

    if (!core.text && core.media.length === 0 && !quotedTweet) {
      return { ok: false, error: new TweetExtractionError('Tweet has no text, media, or quote', 'content') };
    }

    return {
      ok: true,
      tweet: { ...core, quotedTweet, quotedTweetId, replyToTweetId: null, parentTweetId: null },
      truncated: textTruncated,
    };
  } catch (err) {
    if (err instanceof TweetExtractionError) return { ok: false, error: err };
    return {
      ok: false,
      error: new TweetExtractionError(err instanceof Error ? err.message : 'unknown extraction failure', 'unknown'),
    };
  }
}
