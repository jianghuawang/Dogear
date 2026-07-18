import type { CapturedTweet } from '@dogear/shared';

/**
 * Pure thread-chain selection (requirement 4). Given tweets in DOM order,
 * keep only the same-author continuation chain that starts at the root:
 * root first, then contiguous tweets by the same author. An intervening
 * other-author tweet or a section break ("Discover more") ends the chain —
 * everything after it (unrelated replies, recommendations) is excluded.
 * Duplicate virtualized nodes are deduped by tweetId, never by position.
 */

export interface OrderedTweet {
  tweet: CapturedTweet;
  /** True when a section-break cell appeared between this tweet and the previous one. */
  afterSectionBreak: boolean;
}

export interface ChainState {
  /** tweetId -> tweet, insertion-ordered. */
  chain: Map<string, CapturedTweet>;
  rootSeen: boolean;
  chainEnded: boolean;
  rootAuthor: string | null;
}

export function newChainState(): ChainState {
  return { chain: new Map(), rootSeen: false, chainEnded: false, rootAuthor: null };
}

/**
 * Feed one pass of currently-visible tweets (DOM order) into the chain.
 * Returns the number of newly added tweets. Safe to call repeatedly while
 * scrolling — previously retained tweets are kept even after X virtualizes
 * their nodes away.
 */
export function feedChain(state: ChainState, rootTweetId: string, ordered: OrderedTweet[], maxTweets = 50): number {
  let added = 0;
  for (const { tweet, afterSectionBreak } of ordered) {
    if (state.chain.size >= maxTweets) {
      state.chainEnded = true;
      break;
    }
    if (!state.rootSeen) {
      if (tweet.tweetId === rootTweetId) {
        state.rootSeen = true;
        state.rootAuthor = tweet.authorHandle.toLowerCase();
        if (!state.chain.has(tweet.tweetId)) {
          state.chain.set(tweet.tweetId, tweet);
          added++;
        }
      }
      // Ancestor tweets above the root (the tweet being replied to) are skipped.
      continue;
    }
    if (state.chainEnded) break;
    if (state.chain.has(tweet.tweetId)) continue; // duplicate virtualized node

    if (afterSectionBreak || tweet.authorHandle.toLowerCase() !== state.rootAuthor) {
      // First non-eligible tweet after the root ends the chain for good.
      state.chainEnded = true;
      break;
    }

    const prev = [...state.chain.values()].at(-1);
    state.chain.set(tweet.tweetId, {
      ...tweet,
      replyToTweetId: prev?.tweetId ?? null,
      parentTweetId: prev?.tweetId ?? null,
    });
    added++;
  }
  return added;
}

export function chainTweets(state: ChainState): CapturedTweet[] {
  return [...state.chain.values()];
}
