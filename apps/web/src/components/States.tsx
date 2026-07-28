import React from 'react';
import { ApiClientError } from '../api';
import { Button } from './ui/Controls';
import { Icon, type IconName } from './ui/Icon';

/**
 * Loading, empty and error states.
 *
 * Lists load into a skeleton of the layout they are about to become, rather
 * than a spinner in the middle of nowhere: the page keeps its shape, so
 * nothing jumps when the data lands.
 */

export function Loading({ label = 'Loading…' }: { label?: string }): React.ReactElement {
  return (
    <div className="flex items-center justify-center gap-2.5 py-20 text-subhead text-label-2" role="status">
      <Spinner />
      {label}
    </div>
  );
}

export function Spinner({ size = 16 }: { size?: number }): React.ReactElement {
  return (
    <svg
      className="animate-spin motion-reduce:animate-none"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden
    >
      <circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="2.5" opacity="0.22" />
      <path d="M12 3a9 9 0 0 1 9 9" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
    </svg>
  );
}

/** A placeholder that matches the real row's metrics, so nothing reflows. */
export function ItemRowSkeleton(): React.ReactElement {
  return (
    <div className="flex gap-3 px-4 py-3" aria-hidden>
      <div className="hidden h-14 w-14 shrink-0 rounded-md bg-fill-3 dogear-shimmer sm:block" />
      <div className="min-w-0 flex-1 space-y-2 py-0.5">
        <div className="h-3.5 w-3/4 rounded bg-fill-3 dogear-shimmer" />
        <div className="h-3 w-1/2 rounded bg-fill-3 dogear-shimmer" />
      </div>
    </div>
  );
}

export function ListSkeleton({ rows = 6 }: { rows?: number }): React.ReactElement {
  return (
    <div role="status" aria-label="Loading items">
      {Array.from({ length: rows }, (_, i) => (
        <ItemRowSkeleton key={i} />
      ))}
    </div>
  );
}

export function Empty({
  title,
  hint,
  icon = 'inbox',
  action,
}: {
  title: string;
  hint?: string;
  icon?: IconName;
  action?: React.ReactNode;
}): React.ReactElement {
  return (
    <div className="mx-auto max-w-sm px-6 py-20 text-center">
      <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-fill-3 text-label-3">
        <Icon name={icon} size={26} />
      </div>
      <p className="text-headline text-label">{title}</p>
      {hint ? <p className="mt-1.5 text-subhead text-label-2">{hint}</p> : null}
      {action ? <div className="mt-5 flex justify-center">{action}</div> : null}
    </div>
  );
}

export function ErrorState({ error, onRetry }: { error: unknown; onRetry?: () => void }): React.ReactElement {
  const offline = error instanceof ApiClientError && error.status === 0;
  const message =
    error instanceof ApiClientError ? error.message : error instanceof Error ? error.message : 'Something went wrong';
  return (
    <div className="mx-auto max-w-sm px-6 py-20 text-center" role="alert">
      <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-danger/10 text-danger">
        <Icon name={offline ? 'globe' : 'warning'} size={26} />
      </div>
      <p className="text-headline text-label">{offline ? 'You’re offline' : 'That didn’t work'}</p>
      <p className="mt-1.5 text-subhead text-label-2">
        {offline ? 'Saved items are still available. Reconnect to load the rest.' : message}
      </p>
      {onRetry ? (
        <div className="mt-5 flex justify-center">
          <Button variant="tinted" onClick={onRetry}>
            Try again
          </Button>
        </div>
      ) : null}
    </div>
  );
}
