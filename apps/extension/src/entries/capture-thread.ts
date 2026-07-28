import { extractTweet } from '../lib/extract-tweet';
import { chainTweets, feedChain, newChainState, type OrderedTweet } from '../lib/thread-chain';
import {
  closestTimelineCell,
  isSectionBreakCell,
  queryFirstThreadCursorCell,
  queryLongformArticle,
  queryThreadCursorButton,
  queryTweetArticles,
} from '../lib/selectors';

/**
 * Thread capture content script (requirement 4). Injected on an x.com /
 * twitter.com tweet-detail page. Starting at the root tweet it auto-scrolls,
 * retaining tweets INCREMENTALLY because X virtualizes the timeline and
 * removes nodes as you scroll. Only the same-author continuation chain from
 * the root is kept. Stops at 50 tweets, user cancellation, or
 * MAX_IDLE_SCROLLS scroll attempts with no new eligible tweet ids.
 */

const MAX_TWEETS = 50;
const MAX_IDLE_SCROLLS = 10; // documented stop condition
const SCROLL_PAUSE_MS = 850;
const MAX_CURSOR_CLICKS = 12; // "Show more" mid-thread cursors on long threads

function rootTweetIdFromUrl(href: string): string | null {
  return href.match(/\/status(?:es)?\/(\d+)/)?.[1] ?? null;
}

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
  label.textContent = 'Dogear: capturing thread…';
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

function collectVisible(truncatedIds: Set<string>): { ordered: OrderedTweet[]; errors: number } {
  const articles = queryTweetArticles(document);
  const ordered: OrderedTweet[] = [];
  let errors = 0;
  let sectionBreakPending = false;

  // Anything below an unexpanded "Show more" cursor is NOT part of the
  // resolved chain yet (X collapses the middle of long threads; the replies
  // rendered below the cursor must not terminate the chain prematurely).
  const cursorCell = queryFirstThreadCursorCell(document);

  let prevCell: Element | null = null;
  for (const article of articles) {
    if (cursorCell && cursorCell.compareDocumentPosition(article) & Node.DOCUMENT_POSITION_FOLLOWING) {
      break; // this and all later tweets sit beyond the collapse point
    }
    const cell = closestTimelineCell(article);
    // Check for section-break cells between the previous tweet's cell and this one.
    if (cell && prevCell && cell.parentElement === prevCell.parentElement) {
      let walker: Element | null = prevCell.nextElementSibling;
      while (walker && walker !== cell) {
        if (isSectionBreakCell(walker)) sectionBreakPending = true;
        walker = walker.nextElementSibling;
      }
    }
    prevCell = cell;

    const result = extractTweet(article);
    if (result.ok) {
      if (result.truncated) truncatedIds.add(result.tweet.tweetId);
      ordered.push({ tweet: result.tweet, afterSectionBreak: sectionBreakPending });
      sectionBreakPending = false;
    } else if (result.error.field !== 'promoted') {
      errors++;
    }
  }
  return { ordered, errors };
}

async function captureThread(): Promise<void> {
  const rootTweetId = rootTweetIdFromUrl(location.href);
  if (!rootTweetId) {
    void chrome.runtime.sendMessage({
      type: 'dogear-thread-extracted',
      result: { ok: false, error: 'Not a tweet detail page (no /status/<id> in URL)' },
    });
    return;
  }

  // X long-form "Articles" render their body outside tweetText — thread
  // extraction cannot capture it. Hand the page to the Readability article
  // path instead of failing (or saving just the caption).
  if (queryLongformArticle(document)) {
    void chrome.runtime.sendMessage({
      type: 'dogear-thread-extracted',
      result: { ok: false, error: 'This is an X long-form article page', fallbackToArticle: true },
    });
    return;
  }

  const pill = mountPill();
  const state = newChainState();
  const warnings: string[] = [];
  const truncatedIds = new Set<string>();
  let extractionErrors = 0;
  let idleScrolls = 0;
  let cursorClicks = 0;
  let cancelled = false;

  try {
    while (state.chain.size < MAX_TWEETS && idleScrolls < MAX_IDLE_SCROLLS) {
      if (pill.cancelled()) {
        cancelled = true;
        break;
      }
      const { ordered, errors } = collectVisible(truncatedIds);
      extractionErrors += errors;
      const added = feedChain(state, rootTweetId, ordered, MAX_TWEETS);
      pill.update(`Dogear: capturing thread… ${state.chain.size} tweet(s)`);

      if (state.chainEnded && state.chain.size > 0) break;
      if (!state.rootSeen && idleScrolls > 2) break; // root never found — bail with error below

      // Long threads: X collapses the middle behind a "Show more" cursor that
      // scrolling never expands — click it (never "Show more replies").
      if (state.rootSeen && !state.chainEnded && cursorClicks < MAX_CURSOR_CLICKS) {
        const cursor = queryThreadCursorButton(document);
        if (cursor) {
          cursorClicks++;
          pill.update(`Dogear: expanding thread… ${state.chain.size} tweet(s)`);
          cursor.scrollIntoView({ block: 'center' });
          cursor.click();
          idleScrolls = 0; // a click is progress; give the network time
          await new Promise((r) => setTimeout(r, SCROLL_PAUSE_MS + 500));
          continue;
        }
      }

      idleScrolls = added > 0 ? 0 : idleScrolls + 1;
      window.scrollBy(0, Math.round(window.innerHeight * 0.85));
      await new Promise((r) => setTimeout(r, SCROLL_PAUSE_MS));
    }
  } finally {
    pill.remove();
  }

  const tweets = chainTweets(state);
  if (!state.rootSeen || tweets.length === 0) {
    void chrome.runtime.sendMessage({
      type: 'dogear-thread-extracted',
      result: { ok: false, error: 'Root tweet could not be extracted — X markup may have changed (see selectors.ts)' },
    });
    return;
  }

  // Completeness is only established by an explicit chain end (a non-eligible
  // tweet after the chain, i.e. the replies section). Anything else gets an
  // actionable warning rather than a silent claim of completeness.
  if (cancelled) warnings.push('Capture cancelled before completion — thread may be truncated.');
  if (tweets.length >= MAX_TWEETS) warnings.push(`Stopped at the ${MAX_TWEETS}-tweet limit — thread may continue on X.`);
  if (!state.chainEnded && !cancelled && tweets.length < MAX_TWEETS) {
    warnings.push(
      `Stopped after ${MAX_IDLE_SCROLLS} scrolls with no new tweets; the end of the thread could not be confirmed.`
    );
  }
  if (extractionErrors > 0) warnings.push(`${extractionErrors} tweet(s) on the page could not be parsed and were skipped.`);
  const truncatedInChain = tweets.filter((t) => truncatedIds.has(t.tweetId));
  if (truncatedInChain.length > 0) {
    warnings.push(
      `${truncatedInChain.length} tweet(s) were truncated by X ("Show more") — open each on its own page and save again for full text.`
    );
  }
  if (cursorClicks >= MAX_CURSOR_CLICKS) {
    warnings.push(`Stopped after expanding ${MAX_CURSOR_CLICKS} "Show more" sections — the thread may continue on X.`);
  }

  void chrome.runtime.sendMessage({
    type: 'dogear-thread-extracted',
    result: { ok: true, rootTweetId, tweets, url: location.href, captureWarnings: warnings },
  });
}

void captureThread();
