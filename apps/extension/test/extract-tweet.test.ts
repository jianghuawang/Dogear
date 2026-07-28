// @vitest-environment happy-dom
import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import type { CapturedTweet } from '@dogear/shared';
import { extractTweet, extractTextAndEntities, parseMetric, tweetIdFromPermalink } from '../src/lib/extract-tweet';
import { chainTweets, feedChain, newChainState, type OrderedTweet } from '../src/lib/thread-chain';
import { isPromoted, isSectionBreakCell, isThreadCursorCell, queryLongformArticle, queryTweetArticles } from '../src/lib/selectors';

const FIXTURE = fs.readFileSync(path.join(__dirname, 'fixtures', 'tweet-page.html'), 'utf8');

let articles: Element[];

beforeAll(() => {
  document.documentElement.innerHTML = FIXTURE;
  articles = queryTweetArticles(document);
});

const cpSlice = (s: string, a: number, b: number) => [...s].slice(a, b).join('');

describe('tweet extraction from the static HTML fixture', () => {
  it('finds all tweet articles', () => {
    expect(articles.length).toBe(7);
  });

  it('extracts the root tweet fully (entities, emoji, media, metrics, Unicode)', () => {
    const res = extractTweet(articles[0]!);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    const t = res.tweet;
    expect(t.tweetId).toBe('1800000000000000001');
    expect(t.permalink).toBe('https://x.com/threadauthor/status/1800000000000000001');
    expect(t.authorName).toContain('Thread Author');
    expect(t.authorHandle).toBe('threadauthor');
    expect(t.avatarUrl).toContain('profile_images');
    expect(t.timestamp).toBe('2026-02-01T10:00:00.000Z');
    // Emoji <img alt> included; CJK preserved.
    expect(t.text).toContain('🚀');
    expect(t.text).toContain('中文也支持');
    expect(t.text).toContain('🎉');
    // Entity boundaries hold under code-point offsets (🚀 is a surrogate pair
    // in UTF-16, so UTF-16 indexes would break these assertions).
    expect(t.entities.length).toBe(3);
    for (const ent of t.entities) {
      expect(cpSlice(t.text, ent.start, ent.end)).toBe(ent.display);
    }
    const url = t.entities.find((e) => e.kind === 'url');
    expect(url?.display).toBe('dogear.example/blog'); // displayed text…
    expect(url?.href).toBe('https://t.co/AbCdEf123'); // …and destination both preserved
    expect(t.media).toEqual([{ kind: 'image', url: 'https://pbs.twimg.com/media/AAA111.jpg', alt: 'architecture diagram' }]);
    expect(t.likeCount).toBe(1337);
    expect(t.repostCount).toBe(42);
  });

  it('extracts the quoted tweet as a nested structure, not merged text', () => {
    const res = extractTweet(articles[1]!);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.tweet.text).toBe('2/ The quoted take below aged well:');
    expect(res.tweet.quotedTweet?.tweetId).toBe('1700000000000000009');
    expect(res.tweet.quotedTweet?.authorHandle).toBe('quotedperson');
    expect(res.tweet.quotedTweet?.text).toBe('SQLite is underrated.');
    expect(res.tweet.quotedTweetId).toBe('1700000000000000009');
  });

  it('handles missing metrics and missing avatar as null, and captures video posters', () => {
    const res = extractTweet(articles[2]!);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.tweet.likeCount).toBeNull();
    expect(res.tweet.repostCount).toBeNull();
    expect(res.tweet.avatarUrl).toBeNull();
    expect(res.tweet.media).toEqual([{ kind: 'videoPoster', url: 'https://pbs.twimg.com/ext_tw_video_thumb/BBB222.jpg' }]);
  });

  it('excludes promoted tweets', () => {
    expect(isPromoted(articles[3]!)).toBe(true);
    const res = extractTweet(articles[3]!);
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.error.field).toBe('promoted');
  });

  it('returns an ExtractionError (never an empty tweet) when required fields are missing', () => {
    const res = extractTweet(articles[5]!);
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.error.field).toBe('tweetId');
  });

  it('strips the inline "Show more" link from truncated long posts and flags truncation', () => {
    const res = extractTweet(articles[6]!);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.truncated).toBe(true);
    expect(res.tweet.text).toBe('This long post gets cut off by X right about here…');
    // The show-more navigation link must NOT be captured as a URL entity.
    expect(res.tweet.entities).toEqual([]);
  });

  it('reports truncated=false for fully rendered tweets', () => {
    const res = extractTweet(articles[0]!);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.truncated).toBe(false);
  });

  it('detects section-break cells', () => {
    const cells = Array.from(document.querySelectorAll('[data-testid="cellInnerDiv"]'));
    const breaks = cells.filter(isSectionBreakCell);
    expect(breaks.length).toBe(1);
  });
});

describe('thread chain selection', () => {
  function orderedFromFixture(): OrderedTweet[] {
    const out: OrderedTweet[] = [];
    const cells = Array.from(document.querySelectorAll('[data-testid="cellInnerDiv"]'));
    let pendingBreak = false;
    for (const cell of cells) {
      if (isSectionBreakCell(cell)) {
        pendingBreak = true;
        continue;
      }
      const article = cell.querySelector('article[data-testid="tweet"]');
      if (!article) continue;
      const res = extractTweet(article);
      if (res.ok) {
        out.push({ tweet: res.tweet, afterSectionBreak: pendingBreak });
        pendingBreak = false;
      }
    }
    return out;
  }

  it('keeps only the same-author chain from the root; excludes replies/promos/dupes', () => {
    const state = newChainState();
    const ordered = orderedFromFixture();
    feedChain(state, '1800000000000000001', ordered);
    // Feed again to simulate a scroll pass over duplicate virtualized nodes.
    feedChain(state, '1800000000000000001', ordered);

    const tweets = chainTweets(state);
    expect(tweets.map((t) => t.tweetId)).toEqual([
      '1800000000000000001',
      '1800000000000000002',
      '1800000000000000003',
    ]);
    expect(tweets[1]!.replyToTweetId).toBe('1800000000000000001');
    expect(tweets[2]!.replyToTweetId).toBe('1800000000000000002');
  });

  it('stops the chain at a different author even without a section break', () => {
    const mk = (id: string, handle: string): CapturedTweet => ({
      tweetId: id,
      permalink: `https://x.com/${handle}/status/${id}`,
      authorName: handle,
      authorHandle: handle,
      avatarUrl: null,
      text: `tweet ${id}`,
      timestamp: '2026-01-01T00:00:00.000Z',
      entities: [],
      media: [],
      quotedTweet: null,
    });
    const state = newChainState();
    feedChain(state, '1', [
      { tweet: mk('1', 'author'), afterSectionBreak: false },
      { tweet: mk('2', 'author'), afterSectionBreak: false },
      { tweet: mk('3', 'interloper'), afterSectionBreak: false },
      { tweet: mk('4', 'author'), afterSectionBreak: false }, // after break: excluded
    ]);
    expect(chainTweets(state).map((t) => t.tweetId)).toEqual(['1', '2']);
    expect(state.chainEnded).toBe(true);
  });

  it('caps the chain at 50 tweets', () => {
    const state = newChainState();
    const ordered: OrderedTweet[] = Array.from({ length: 60 }, (_, i) => ({
      tweet: {
        tweetId: String(1000 + i),
        permalink: `https://x.com/a/status/${1000 + i}`,
        authorName: 'a',
        authorHandle: 'a',
        avatarUrl: null,
        text: `t${i}`,
        timestamp: '2026-01-01T00:00:00.000Z',
        entities: [],
        media: [],
        quotedTweet: null,
      },
      afterSectionBreak: false,
    }));
    feedChain(state, '1000', ordered);
    expect(chainTweets(state).length).toBe(50);
  });

  it('skips ancestor tweets above the root', () => {
    const mk = (id: string, handle: string): CapturedTweet => ({
      tweetId: id,
      permalink: `https://x.com/${handle}/status/${id}`,
      authorName: handle,
      authorHandle: handle,
      avatarUrl: null,
      text: `tweet ${id}`,
      timestamp: '2026-01-01T00:00:00.000Z',
      entities: [],
      media: [],
      quotedTweet: null,
    });
    const state = newChainState();
    feedChain(state, '5', [
      { tweet: mk('4', 'someoneelse'), afterSectionBreak: false }, // replied-to ancestor
      { tweet: mk('5', 'author'), afterSectionBreak: false },
      { tweet: mk('6', 'author'), afterSectionBreak: false },
    ]);
    expect(chainTweets(state).map((t) => t.tweetId)).toEqual(['5', '6']);
  });
});

describe('helpers', () => {
  it('parses tweet ids from permalinks', () => {
    expect(tweetIdFromPermalink('/a/status/123')).toBe('123');
    expect(tweetIdFromPermalink('https://x.com/a/statuses/456')).toBe('456');
    expect(tweetIdFromPermalink('/a/other/1')).toBeNull();
  });

  it('parses metrics from aria-labels and never invents counts', () => {
    expect(parseMetric('1,337 Likes. Like')).toBe(1337);
    expect(parseMetric('42 reposts. Repost')).toBe(42);
    expect(parseMetric('Like')).toBeNull();
    expect(parseMetric(null)).toBeNull();
  });

  it('extracts expanded links with display/destination separation', () => {
    const div = document.createElement('div');
    div.innerHTML = '<span>see </span><a href="https://t.co/xyz">example.com/full-path</a>';
    const { text, entities } = extractTextAndEntities(div);
    expect(text).toBe('see example.com/full-path');
    expect(entities[0]).toMatchObject({ kind: 'url', display: 'example.com/full-path', href: 'https://t.co/xyz' });
  });
});

describe('long-form article detection', () => {
  it('detects the long-form reader body but never article cards inside tweets', () => {
    const host = document.createElement('div');
    host.innerHTML = '<article data-testid="tweet"><div data-testid="twitterArticleCoverImage"></div></article>';
    expect(queryLongformArticle(host)).toBeNull();

    host.innerHTML = '<div data-testid="twitterArticleRichTextView"><p>Body</p></div>';
    expect(queryLongformArticle(host)).not.toBeNull();
  });

  it('detects the reader body even when nested inside a tweet article (real read-page layout)', () => {
    const host = document.createElement('div');
    host.innerHTML =
      '<article data-testid="tweet"><div data-testid="twitterArticleReadView">' +
      '<div data-testid="twitterArticleRichTextView"><p>Body</p></div></div></article>';
    const found = queryLongformArticle(host);
    expect(found).not.toBeNull();
    expect(found?.getAttribute('data-testid')).toBe('twitterArticleRichTextView');
  });

  it('does not fire on ordinary tweet pages', () => {
    expect(queryLongformArticle(document)).toBeNull();
  });
});

describe('thread cursor detection', () => {
  function cell(inner: string): Element {
    const div = document.createElement('div');
    div.setAttribute('data-testid', 'cellInnerDiv');
    div.innerHTML = inner;
    return div;
  }

  it('matches mid-thread "Show more" cursors in several locales', () => {
    expect(isThreadCursorCell(cell('<button><span>Show more</span></button>'))).toBe(true);
    expect(isThreadCursorCell(cell('<div role="button"><span>显示更多</span></div>'))).toBe(true);
    expect(isThreadCursorCell(cell('<button><span>さらに表示</span></button>'))).toBe(true);
    expect(isThreadCursorCell(cell('<button><span>Show this thread</span></button>'))).toBe(true);
  });

  it('never matches reply expanders or cells containing tweets', () => {
    expect(isThreadCursorCell(cell('<button><span>Show more replies</span></button>'))).toBe(false);
    expect(isThreadCursorCell(cell('<button><span>显示更多回复</span></button>'))).toBe(false);
    expect(isThreadCursorCell(cell('<button><span>Show probable spam</span></button>'))).toBe(false);
    expect(isThreadCursorCell(cell('<article data-testid="tweet"></article><button><span>Show more</span></button>'))).toBe(false);
    expect(isThreadCursorCell(cell('<div>no button here</div>'))).toBe(false);
  });
});
