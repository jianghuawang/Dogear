import React, { useState } from 'react';
import type { ItemDetail, QuotedTweet, TweetEntity, TweetMedia, TweetResponse } from '@dogear/shared';
import type { ItemTranslation } from '../lib/use-item-translation';

/**
 * Native thread renderer (requirement 9). Captured tweet HTML is NEVER
 * injected — tweets render from structured text + entity offsets, with
 * entity boundaries preserved via Unicode code-point slicing.
 */

function cpSlice(text: string, start: number, end?: number): string {
  return [...text].slice(start, end).join('');
}

function TweetText({ text, entities }: { text: string; entities: TweetEntity[] }): React.ReactElement {
  const sorted = [...entities].sort((a, b) => a.start - b.start);
  const parts: React.ReactNode[] = [];
  let cursor = 0;
  sorted.forEach((ent, i) => {
    if (ent.start > cursor) parts.push(<React.Fragment key={`t${i}`}>{cpSlice(text, cursor, ent.start)}</React.Fragment>);
    const safeHref = /^https?:\/\//i.test(ent.href) ? ent.href : null;
    parts.push(
      safeHref ? (
        <a
          key={`e${i}`}
          href={safeHref}
          target="_blank"
          rel="noopener noreferrer nofollow"
          className="text-amber-700 underline decoration-amber-400 underline-offset-2 hover:text-amber-800 dark:text-amber-400"
        >
          {ent.display}
        </a>
      ) : (
        <span key={`e${i}`}>{ent.display}</span>
      )
    );
    cursor = Math.max(cursor, ent.end);
  });
  const tail = cpSlice(text, cursor);
  if (tail) parts.push(<React.Fragment key="tail">{tail}</React.Fragment>);
  return <p className="whitespace-pre-wrap break-words text-[15px] leading-relaxed">{parts}</p>;
}

function MediaGrid({ media, onOpen }: { media: TweetMedia[]; onOpen: (url: string) => void }): React.ReactElement | null {
  const images = media.filter((m) => m.kind === 'image' || m.kind === 'videoPoster');
  if (images.length === 0) return null;
  return (
    <div className={images.length === 1 ? 'mt-3' : 'mt-3 grid grid-cols-2 gap-1.5'}>
      {images.map((m, i) => (
        <button
          key={i}
          type="button"
          onClick={() => onOpen(m.url)}
          className="overflow-hidden rounded-lg border border-black/10 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-500"
          aria-label={m.kind === 'videoPoster' ? 'Video poster (opens larger view)' : `Image ${i + 1} (opens larger view)`}
        >
          <img src={m.url} alt={m.alt ?? ''} loading="lazy" className="max-h-96 w-full object-cover" />
          {m.kind === 'videoPoster' ? <span className="sr-only">video</span> : null}
        </button>
      ))}
    </div>
  );
}

function Avatar({ url, name }: { url: string | null; name: string }): React.ReactElement {
  if (url) return <img src={url} alt="" className="h-10 w-10 rounded-full object-cover" loading="lazy" />;
  return (
    <div className="flex h-10 w-10 items-center justify-center rounded-full bg-stone-300 text-sm font-semibold text-stone-600 dark:bg-stone-700 dark:text-stone-300" aria-hidden>
      {name.slice(0, 1).toUpperCase()}
    </div>
  );
}

function QuotedCard({ quoted, onOpen }: { quoted: QuotedTweet; onOpen: (url: string) => void }): React.ReactElement {
  return (
    <div className="mt-3 rounded-lg border border-black/15 p-3 text-sm dark:border-white/15">
      <div className="mb-1 flex items-center gap-2">
        <span className="font-semibold">{quoted.authorName}</span>
        <span className="opacity-60">@{quoted.authorHandle}</span>
      </div>
      <TweetText text={quoted.text} entities={quoted.entities} />
      <MediaGrid media={quoted.media} onOpen={onOpen} />
    </div>
  );
}

function formatTime(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

function nfmt(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1000) return `${(n / 1000).toFixed(1)}K`;
  return String(n);
}

function TweetTranslation({ translation, tweetRowId }: { translation: ItemTranslation; tweetRowId: number }): React.ReactElement | null {
  const state = translation.map.get(tweetRowId);
  if (!state || state.status === 'skipped') return null;
  return (
    <div className="dogear-translation">
      {state.status === 'loading' ? (
        <span className="dogear-shimmer block h-4 w-3/4 rounded" aria-label="Translating…" />
      ) : state.status === 'ok' ? (
        state.text
      ) : (
        <>
          <span>{state.error} </span>
          <button type="button" className="dogear-retry" onClick={() => translation.retry(tweetRowId)}>
            Retry
          </button>
        </>
      )}
    </div>
  );
}

export function ThreadView({ item, translation }: { item: ItemDetail; translation?: ItemTranslation | null }): React.ReactElement {
  const [lightbox, setLightbox] = useState<string | null>(null);
  return (
    <div className="mt-6">
      <ol className="space-y-0">
        {item.tweets.map((tweet: TweetResponse, i) => (
          <li key={tweet.id} data-tweet-id={tweet.tweetId} className="relative flex gap-3 pb-6">
            {i < item.tweets.length - 1 ? (
              <span aria-hidden className="absolute left-5 top-12 h-[calc(100%-2.5rem)] w-px bg-black/10 dark:bg-white/10" />
            ) : null}
            <Avatar url={tweet.avatarUrl} name={tweet.authorName} />
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-baseline gap-x-2">
                <span className="font-semibold">{tweet.authorName}</span>
                <span className="text-sm opacity-60">@{tweet.authorHandle}</span>
                <time dateTime={tweet.timestamp} className="text-xs opacity-50">
                  {formatTime(tweet.timestamp)}
                </time>
              </div>
              <div className="mt-1" data-tweet-text={tweet.tweetId}>
                <TweetText text={tweet.text} entities={tweet.entities} />
              </div>
              {translation ? <TweetTranslation translation={translation} tweetRowId={tweet.id} /> : null}
              <MediaGrid media={tweet.media} onOpen={setLightbox} />
              {tweet.quotedTweet ? <QuotedCard quoted={tweet.quotedTweet} onOpen={setLightbox} /> : null}
              {tweet.likeCount != null || tweet.repostCount != null ? (
                <p className="mt-2 flex gap-4 text-xs opacity-50">
                  {tweet.likeCount != null ? <span>♥ {nfmt(tweet.likeCount)}</span> : null}
                  {tweet.repostCount != null ? <span>↻ {nfmt(tweet.repostCount)}</span> : null}
                </p>
              ) : null}
            </div>
          </li>
        ))}
      </ol>

      <div className="mt-4 border-t border-black/10 pt-4 text-center dark:border-white/10">
        <a
          href={item.url}
          target="_blank"
          rel="noopener noreferrer"
          className="text-sm font-medium text-amber-700 underline underline-offset-2 dark:text-amber-400"
        >
          View Original on X ↗
        </a>
      </div>

      {lightbox ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Image viewer"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-4"
          onClick={() => setLightbox(null)}
          onKeyDown={(e) => e.key === 'Escape' && setLightbox(null)}
        >
          <button type="button" aria-label="Close image viewer" className="absolute right-4 top-4 text-2xl text-white" onClick={() => setLightbox(null)}>
            ✕
          </button>
          <img src={lightbox} alt="" className="max-h-full max-w-full rounded-lg object-contain" />
        </div>
      ) : null}
    </div>
  );
}
