import React from 'react';
import { Link } from '@tanstack/react-router';
import type { ItemSummary } from '@dogear/shared';
import { cn, readTimeMinutes, timeAgo } from '../util';

export function ItemRow({
  item,
  selected,
}: {
  item: ItemSummary;
  selected: boolean;
}): React.ReactElement {
  const source = item.type === 'thread' ? `@${item.authorHandle ?? ''}` : (item.siteName ?? new URL(item.url).hostname);
  return (
    <Link
      to="/read/$itemId"
      params={{ itemId: String(item.id) }}
      data-item-row={item.id}
      aria-current={selected ? 'true' : undefined}
      className={cn(
        'group flex gap-3 border-b border-stone-200/70 px-3 py-3 outline-none transition-colors dark:border-stone-800',
        selected ? 'bg-amber-50 ring-1 ring-inset ring-amber-300 dark:bg-stone-800 dark:ring-amber-600' : 'hover:bg-stone-100 dark:hover:bg-stone-800/60'
      )}
    >
      <div className="hidden h-14 w-14 shrink-0 overflow-hidden rounded-md bg-stone-200 dark:bg-stone-700 sm:block">
        {item.leadImageUrl ? (
          <img src={item.leadImageUrl} alt="" className="h-full w-full object-cover" loading="lazy" />
        ) : (
          <div className="flex h-full w-full items-center justify-center text-lg" aria-hidden>
            {item.type === 'thread' ? '🧵' : '📄'}
          </div>
        )}
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <p className="truncate text-sm font-medium text-stone-900 dark:text-stone-100">
            {item.favorite ? <span aria-label="favorite">⭐ </span> : null}
            {item.title}
          </p>
        </div>
        <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-stone-500 dark:text-stone-400">
          <span className="truncate">{source}</span>
          <span aria-hidden>·</span>
          <span>{timeAgo(item.savedAt)}</span>
          <span aria-hidden>·</span>
          <span>{readTimeMinutes(item.wordCount)} min</span>
          {item.tags.map((t) => (
            <span key={t} className="rounded bg-stone-200 px-1 py-px text-[10px] text-stone-600 dark:bg-stone-700 dark:text-stone-300">
              {t}
            </span>
          ))}
        </p>
        {item.progressPercent > 0 ? (
          <div className="mt-2 h-1 w-full overflow-hidden rounded bg-stone-200 dark:bg-stone-700" aria-hidden>
            <div className="h-full bg-amber-500" style={{ width: `${item.progressPercent}%` }} />
          </div>
        ) : null}
      </div>
    </Link>
  );
}
