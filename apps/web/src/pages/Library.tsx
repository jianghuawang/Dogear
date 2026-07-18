import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from '@tanstack/react-router';
import type { LibraryFilter, LibraryView } from '@dogear/shared';
import { useItems, useUpdateItem } from '../queries';
import { ItemRow } from '../components/ItemRow';
import { Empty, ErrorState, Loading } from '../components/States';
import { syncOfflineCache } from '../lib/pwa';
import { cn, isTextEntryTarget } from '../util';

const FILTERS: Array<{ id: LibraryFilter; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'articles', label: 'Articles' },
  { id: 'threads', label: 'Threads' },
];

export function Library({ view, tag }: { view: LibraryView; tag?: string }): React.ReactElement {
  const [filter, setFilter] = useState<LibraryFilter>('all');
  const [selIdx, setSelIdx] = useState(0);
  const [tagPromptFor, setTagPromptFor] = useState<number | null>(null);
  const navigate = useNavigate();
  const query = useItems(view, filter, tag ?? null);
  const update = useUpdateItem();

  const items = useMemo(() => query.data?.pages.flatMap((p) => p.items) ?? [], [query.data]);

  useEffect(() => {
    setSelIdx((i) => Math.min(i, Math.max(0, items.length - 1)));
  }, [items.length]);

  // After a successful library sync, refresh the bounded offline cache.
  useEffect(() => {
    if (view === 'inbox' && !tag && query.isSuccess && items.length > 0) {
      syncOfflineCache(items.map((i) => i.id));
    }
  }, [view, tag, query.isSuccess, items]);

  const onKey = useCallback(
    (e: KeyboardEvent) => {
      if (isTextEntryTarget(e) || e.metaKey || e.ctrlKey || e.altKey) return;
      const item = items[selIdx];
      switch (e.key) {
        case 'j':
          e.preventDefault();
          setSelIdx((i) => {
            const next = Math.min(i + 1, items.length - 1);
            document.querySelector(`[data-item-row="${items[next]?.id}"]`)?.scrollIntoView({ block: 'nearest' });
            return next;
          });
          break;
        case 'k':
          e.preventDefault();
          setSelIdx((i) => {
            const next = Math.max(i - 1, 0);
            document.querySelector(`[data-item-row="${items[next]?.id}"]`)?.scrollIntoView({ block: 'nearest' });
            return next;
          });
          break;
        case 'Enter':
          if (item) navigate({ to: '/read/$itemId', params: { itemId: String(item.id) } });
          break;
        case 'e':
          if (item) update.mutate({ id: item.id, body: { archived: !item.archived } });
          break;
        case 'f':
          if (item) update.mutate({ id: item.id, body: { favorite: !item.favorite } });
          break;
        case 't':
          if (item) {
            e.preventDefault();
            setTagPromptFor(item.id);
          }
          break;
        case 'u':
          if (item) void navigator.clipboard.writeText(item.url);
          break;
      }
    },
    [items, selIdx, navigate, update]
  );

  useEffect(() => {
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onKey]);

  const title = tag ? `# ${tag}` : view === 'inbox' ? 'Inbox' : view === 'archive' ? 'Archive' : 'Favorites';

  return (
    <div className="flex h-full flex-col">
      <header className="flex items-center justify-between border-b border-stone-200 px-4 py-2.5 dark:border-stone-800">
        <h1 className="text-sm font-semibold text-stone-900 dark:text-stone-100">{title}</h1>
        <div role="tablist" aria-label="Type filter" className="flex gap-1">
          {FILTERS.map((f) => (
            <button
              key={f.id}
              role="tab"
              aria-selected={filter === f.id}
              onClick={() => setFilter(f.id)}
              className={cn(
                'rounded-md px-2.5 py-1 text-xs font-medium focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-500',
                filter === f.id
                  ? 'bg-stone-200 text-stone-900 dark:bg-stone-700 dark:text-stone-100'
                  : 'text-stone-500 hover:bg-stone-100 dark:text-stone-400 dark:hover:bg-stone-800'
              )}
            >
              {f.label}
            </button>
          ))}
        </div>
      </header>

      <div className="flex-1 overflow-y-auto">
        {query.isLoading ? <Loading /> : null}
        {query.isError ? <ErrorState error={query.error} onRetry={() => query.refetch()} /> : null}
        {query.isSuccess && items.length === 0 ? (
          <Empty
            title={view === 'inbox' ? 'Your inbox is empty' : 'Nothing here yet'}
            hint="Save something with the extension, the bookmarklet, or Settings → Save a URL."
          />
        ) : null}
        <ul aria-label="Items">
          {items.map((item, i) => (
            <li key={item.id}>
              <ItemRow item={item} selected={i === selIdx} />
            </li>
          ))}
        </ul>
        {query.hasNextPage ? (
          <div className="p-4 text-center">
            <button
              type="button"
              onClick={() => query.fetchNextPage()}
              disabled={query.isFetchingNextPage}
              className="rounded-md border border-stone-300 px-4 py-1.5 text-xs font-medium text-stone-600 hover:bg-stone-100 dark:border-stone-600 dark:text-stone-300 dark:hover:bg-stone-800"
            >
              {query.isFetchingNextPage ? 'Loading…' : 'Load more'}
            </button>
          </div>
        ) : null}
      </div>

      {tagPromptFor !== null ? (
        <TagDialog
          initial={items.find((i) => i.id === tagPromptFor)?.tags ?? []}
          onSave={(tags) => {
            update.mutate({ id: tagPromptFor, body: { tags } });
            setTagPromptFor(null);
          }}
          onClose={() => setTagPromptFor(null)}
        />
      ) : null}

      <footer className="hidden border-t border-stone-200 px-4 py-1.5 text-[11px] text-stone-400 dark:border-stone-800 md:block">
        j/k navigate · Enter open · e archive · f favorite · t tag · u copy URL · ⌘K search
      </footer>
    </div>
  );
}

function TagDialog({
  initial,
  onSave,
  onClose,
}: {
  initial: string[];
  onSave: (tags: string[]) => void;
  onClose: () => void;
}): React.ReactElement {
  const [value, setValue] = useState(initial.join(', '));
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" role="dialog" aria-modal="true" aria-label="Edit tags" onClick={onClose}>
      <form
        className="w-full max-w-sm rounded-xl border border-stone-200 bg-white p-4 shadow-2xl dark:border-stone-700 dark:bg-stone-900"
        onClick={(e) => e.stopPropagation()}
        onSubmit={(e) => {
          e.preventDefault();
          onSave(
            value
              .split(',')
              .map((t) => t.trim())
              .filter(Boolean)
          );
        }}
      >
        <label className="block text-xs font-medium text-stone-500 dark:text-stone-400" htmlFor="tag-input">
          Tags (comma separated)
        </label>
        <input
          id="tag-input"
          autoFocus
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => e.key === 'Escape' && onClose()}
          className="mt-1 w-full rounded-md border border-stone-300 bg-transparent px-2 py-1.5 text-sm text-stone-900 dark:border-stone-600 dark:text-stone-100"
        />
        <div className="mt-3 flex justify-end gap-2">
          <button type="button" onClick={onClose} className="rounded-md px-3 py-1.5 text-xs text-stone-500 hover:bg-stone-100 dark:hover:bg-stone-800">
            Cancel
          </button>
          <button type="submit" className="rounded-md bg-amber-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-amber-700">
            Save
          </button>
        </div>
      </form>
    </div>
  );
}
