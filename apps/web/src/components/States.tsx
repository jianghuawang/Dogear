import React from 'react';
import { ApiClientError } from '../api';

export function Loading({ label = 'Loading…' }: { label?: string }): React.ReactElement {
  return (
    <div className="flex items-center justify-center py-16 text-sm text-stone-500 dark:text-stone-400" role="status">
      <svg className="mr-2 h-4 w-4 animate-spin" viewBox="0 0 24 24" fill="none" aria-hidden>
        <circle cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="3" opacity="0.25" />
        <path d="M12 2a10 10 0 0 1 10 10" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
      </svg>
      {label}
    </div>
  );
}

export function Empty({ title, hint }: { title: string; hint?: string }): React.ReactElement {
  return (
    <div className="py-16 text-center">
      <p className="text-sm font-medium text-stone-600 dark:text-stone-300">{title}</p>
      {hint ? <p className="mt-1 text-xs text-stone-400 dark:text-stone-500">{hint}</p> : null}
    </div>
  );
}

export function ErrorState({ error, onRetry }: { error: unknown; onRetry?: () => void }): React.ReactElement {
  const offline = error instanceof ApiClientError && error.status === 0;
  const message =
    error instanceof ApiClientError ? error.message : error instanceof Error ? error.message : 'Something went wrong';
  return (
    <div className="py-16 text-center" role="alert">
      <p className="text-sm font-medium text-stone-600 dark:text-stone-300">
        {offline ? 'You appear to be offline' : message}
      </p>
      {onRetry ? (
        <button
          type="button"
          onClick={onRetry}
          className="mt-3 rounded-md border border-stone-300 px-3 py-1.5 text-xs font-medium text-stone-600 hover:bg-stone-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 dark:border-stone-600 dark:text-stone-300 dark:hover:bg-stone-800"
        >
          Retry
        </button>
      ) : null}
    </div>
  );
}
