import React, { useState } from 'react';
import type { ItemDetail, QuotedTweet, TweetEntity, TweetMedia, TweetResponse } from '@dogear/shared';
import type { ItemTranslation } from '../lib/use-item-translation';
import { Layer } from './ui/Layer';
import { Icon } from './ui/Icon';

/**
 * Native thread renderer. Captured tweet HTML is NEVER injected — tweets
 * render from structured text + entity offsets, with entity boundaries
 * preserved via Unicode code-point slicing.
 *
 * Styling inherits the reader's theme rather than the app's, so a thread and
 * an article read as the same surface in sepia or at night.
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
          // Reader-theme accent, not the app tint — a thread is read on the
          // same surface as an article.
          style={{ color: 'var(--reader-accent, rgb(var(--c-tint)))' }}
          className="underline decoration-current/40 underline-offset-2 hover:decoration-current"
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
  return <p className="whitespace-pre-wrap break-words text-[0.95em] leading-[1.5]">{parts}</p>;
}

function MediaGrid({ media, onOpen }: { media: TweetMedia[]; onOpen: (url: string) => void }): React.ReactElement | null {
  const images = media.filter((m) => m.kind === 'image' || m.kind === 'videoPoster');
  if (images.length === 0) return null;
  return (
    <div className={images.length === 1 ? 'mt-3' : 'mt-3 grid grid-cols-2 gap-1'}>
      {images.map((m, i) => (
        <button
          key={i}
          type="button"
          onClick={() => onOpen(m.url)}
          className="group relative overflow-hidden rounded-lg shadow-[inset_0_0_0_1px_rgb(0_0_0/0.08)] transition-transform active:scale-[0.99]"
          aria-label={m.kind === 'videoPoster' ? 'Video poster — open larger view' : `Image ${i + 1} — open larger view`}
        >
          <img src={m.url} alt={m.alt ?? ''} loading="lazy" className="max-h-96 w-full object-cover" />
          {m.kind === 'videoPoster' ? (
            <span className="absolute inset-0 flex items-center justify-center bg-black/25 text-white">
              <span className="flex h-11 w-11 items-center justify-center rounded-full bg-black/55 pl-0.5" aria-hidden>
                <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor">
                  <path d="M7 4.5 19.5 12 7 19.5V4.5Z" />
                </svg>
              </span>
              <span className="sr-only">video</span>
            </span>
          ) : null}
        </button>
      ))}
    </div>
  );
}

function Avatar({ url, name }: { url: string | null; name: string }): React.ReactElement {
  if (url) return <img src={url} alt="" className="h-10 w-10 shrink-0 rounded-full object-cover" loading="lazy" />;
  return (
    <div
      className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-subhead font-650 opacity-60"
      style={{ background: 'rgb(128 128 128 / 0.22)' }}
      aria-hidden
    >
      {name.slice(0, 1).toUpperCase()}
    </div>
  );
}

function QuotedCard({ quoted, onOpen }: { quoted: QuotedTweet; onOpen: (url: string) => void }): React.ReactElement {
  return (
    <div className="mt-3 rounded-lg p-3" style={{ boxShadow: 'inset 0 0 0 1px rgb(128 128 128 / 0.28)' }}>
      <div className="mb-1 flex items-baseline gap-1.5">
        <span className="text-footnote font-650">{quoted.authorName}</span>
        <span className="text-footnote opacity-55">@{quoted.authorHandle}</span>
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
    <div className="mt-7">
      <ol>
        {item.tweets.map((tweet: TweetResponse, i) => (
          <li key={tweet.id} data-tweet-id={tweet.tweetId} className="relative flex gap-3 pb-6">
            {/* The spine that makes a list of tweets read as one thread. */}
            {i < item.tweets.length - 1 ? (
              <span
                aria-hidden
                className="absolute left-5 top-12 w-px"
                style={{ height: 'calc(100% - 2.75rem)', background: 'currentColor', opacity: 0.14 }}
              />
            ) : null}

            <Avatar url={tweet.avatarUrl} name={tweet.authorName} />

            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-baseline gap-x-1.5">
                <span className="text-subhead font-650">{tweet.authorName}</span>
                <span className="text-footnote opacity-55">@{tweet.authorHandle}</span>
                <span aria-hidden className="opacity-30">
                  ·
                </span>
                <time dateTime={tweet.timestamp} className="text-caption opacity-50">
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
                <p className="mt-2.5 flex gap-4 text-caption opacity-50">
                  {tweet.likeCount != null ? (
                    <span className="flex items-center gap-1">
                      <Icon name="heart" size={13} />
                      {nfmt(tweet.likeCount)}
                    </span>
                  ) : null}
                  {tweet.repostCount != null ? (
                    <span className="flex items-center gap-1">
                      <Icon name="repeat" size={13} />
                      {nfmt(tweet.repostCount)}
                    </span>
                  ) : null}
                </p>
              ) : null}
            </div>
          </li>
        ))}
      </ol>

      <div className="mt-2 flex justify-center pt-5" style={{ boxShadow: 'inset 0 1px 0 rgb(128 128 128 / 0.22)' }}>
        <a
          href={item.url}
          target="_blank"
          rel="noopener noreferrer"
          style={{ color: 'var(--reader-accent, rgb(var(--c-tint)))' }}
          className="inline-flex min-h-touch items-center gap-1.5 text-subhead font-550"
        >
          View original on X
          <Icon name="external" size={15} />
        </a>
      </div>

      <Layer
        open={lightbox !== null}
        onClose={() => setLightbox(null)}
        kind="modal"
        label="Image viewer"
        unstyled
        containerClassName="items-center justify-center p-4"
        className="max-h-full max-w-full"
      >
        <img src={lightbox ?? ''} alt="" className="max-h-[88vh] max-w-full rounded-lg object-contain shadow-modal" />
        <button
          type="button"
          aria-label="Close image viewer"
          onClick={() => setLightbox(null)}
          className="absolute -top-2 right-0 flex h-touch w-touch translate-y-[-100%] items-center justify-center rounded-full bg-black/50 text-white backdrop-blur"
        >
          <Icon name="close" size={20} />
        </button>
      </Layer>
    </div>
  );
}
