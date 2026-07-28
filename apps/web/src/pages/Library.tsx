import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from '@tanstack/react-router';
import type { ItemSummary, LibraryFilter, LibraryView } from '@dogear/shared';
import { useDeleteItem, useItems, useUpdateItem } from '../queries';
import { DeleteItemDialog } from '../components/DeleteItemDialog';
import { ItemRow } from '../components/ItemRow';
import { Empty, ErrorState, ListSkeleton, Spinner } from '../components/States';
import { Layer, LayerHeader, useDialogIds } from '../components/ui/Layer';
import { Button, SegmentedControl } from '../components/ui/Controls';
import { syncOfflineCache } from '../lib/pwa';
import { haptic } from '../lib/haptics';
import { isTextEntryTarget } from '../util';

const FILTERS = [
  { value: 'all', label: 'All' },
  { value: 'articles', label: 'Articles' },
  { value: 'threads', label: 'Threads' },
] as const satisfies ReadonlyArray<{ value: LibraryFilter; label: string }>;

/** Scroll distance over which the large title hands off to the compact one. */
const TITLE_COLLAPSE = 44;

export function Library({ view, tag }: { view: LibraryView; tag?: string }): React.ReactElement {
  const [filter, setFilter] = useState<LibraryFilter>('all');
  const [selIdx, setSelIdx] = useState(0);
  const [tagPromptFor, setTagPromptFor] = useState<number | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ItemSummary | null>(null);
  const navigate = useNavigate();
  const query = useItems(view, filter, tag ?? null);
  const update = useUpdateItem();
  const deleteItem = useDeleteItem();

  const scrollRef = useRef<HTMLDivElement>(null);
  const largeTitleRef = useRef<HTMLDivElement>(null);
  const compactTitleRef = useRef<HTMLSpanElement>(null);
  const edgeRef = useRef<HTMLDivElement>(null);
  const sentinelRef = useRef<HTMLDivElement>(null);

  const items = useMemo(() => query.data?.pages.flatMap((p) => p.items) ?? [], [query.data]);

  useEffect(() => {
    setSelIdx((i) => Math.min(i, Math.max(0, items.length - 1)));
  }, [items.length]);

  useEffect(() => {
    if (view === 'inbox' && !tag && query.isSuccess && items.length > 0) {
      syncOfflineCache(items.map((i) => i.id));
    }
  }, [view, tag, query.isSuccess, items]);

  /**
   * The title collapses continuously with the scroll rather than snapping at
   * a breakpoint, and the separator under the bar only appears once content
   * is actually behind it.
   */
  useEffect(() => {
    const scroller = scrollRef.current;
    if (!scroller) return;
    let frame = 0;
    const paint = (): void => {
      frame = 0;
      const t = Math.min(1, Math.max(0, scroller.scrollTop / TITLE_COLLAPSE));
      const large = largeTitleRef.current;
      if (large) {
        large.style.opacity = String(1 - t);
        large.style.transform = `translateY(${-t * 10}px) scale(${1 - 0.08 * t})`;
      }
      if (compactTitleRef.current) compactTitleRef.current.style.opacity = String(t);
      if (edgeRef.current) edgeRef.current.style.opacity = String(Math.min(1, scroller.scrollTop / 12));
    };
    const onScroll = (): void => {
      if (!frame) frame = requestAnimationFrame(paint);
    };
    scroller.addEventListener('scroll', onScroll, { passive: true });
    paint();
    return () => {
      scroller.removeEventListener('scroll', onScroll);
      if (frame) cancelAnimationFrame(frame);
    };
  }, []);

  /** Load the next page as it comes into view instead of asking for a click. */
  useEffect(() => {
    const sentinel = sentinelRef.current;
    if (!sentinel || !query.hasNextPage) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting) && !query.isFetchingNextPage) void query.fetchNextPage();
      },
      { rootMargin: '600px' }
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [query.hasNextPage, query.isFetchingNextPage, query]);

  const archiveItem = useCallback(
    (item: ItemSummary) => update.mutate({ id: item.id, body: { archived: !item.archived } }),
    [update]
  );
  const favoriteItem = useCallback(
    (item: ItemSummary) => update.mutate({ id: item.id, body: { favorite: !item.favorite } }),
    [update]
  );

  const onKey = useCallback(
    (e: KeyboardEvent) => {
      if (isTextEntryTarget(e) || e.metaKey || e.ctrlKey || e.altKey || deleteTarget) return;
      const item = items[selIdx];
      const scrollTo = (index: number): void => {
        document.querySelector(`[data-item-row="${items[index]?.id}"]`)?.scrollIntoView({ block: 'nearest' });
      };
      switch (e.key) {
        case 'j':
          e.preventDefault();
          setSelIdx((i) => {
            const next = Math.min(i + 1, items.length - 1);
            scrollTo(next);
            return next;
          });
          break;
        case 'k':
          e.preventDefault();
          setSelIdx((i) => {
            const next = Math.max(i - 1, 0);
            scrollTo(next);
            return next;
          });
          break;
        case 'Enter':
          if (item) navigate({ to: '/read/$itemId', params: { itemId: String(item.id) } });
          break;
        case 'e':
          if (item) {
            haptic('select');
            archiveItem(item);
          }
          break;
        case 'f':
          if (item) {
            haptic('select');
            favoriteItem(item);
          }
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
    [items, selIdx, navigate, deleteTarget, archiveItem, favoriteItem]
  );

  useEffect(() => {
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onKey]);

  const title = tag ? tag : view === 'inbox' ? 'Inbox' : view === 'archive' ? 'Archive' : 'Favorites';

  return (
    <div className="flex h-full flex-col">
      {/* Floating chrome: content scrolls under it, and it earns a separator
          only once something is behind it. */}
      <header className="relative z-chrome shrink-0 material-bar">
        <div className="flex h-11 items-center gap-3 px-4">
          <span
            ref={compactTitleRef}
            className="min-w-0 truncate text-headline vibrant"
            style={{ opacity: 0 }}
            aria-hidden
          >
            {tag ? `#${title}` : title}
          </span>
          <div className="ml-auto">
            <SegmentedControl value={filter} onChange={setFilter} options={FILTERS} label="Filter by type" />
          </div>
        </div>
        <div
          ref={largeTitleRef}
          className="origin-left px-4 pb-2"
          style={{ transformOrigin: 'left center' }}
        >
          <h1 className="text-large-title text-label">
            {tag ? <span className="text-label-3">#</span> : null}
            {title}
          </h1>
        </div>
        <div
          ref={edgeRef}
          aria-hidden
          className="pointer-events-none absolute inset-x-0 top-full h-px bg-separator"
          style={{ opacity: 0 }}
        />
      </header>

      <div ref={scrollRef} data-scroll className="min-h-0 flex-1 overflow-y-auto">
        {query.isLoading ? <ListSkeleton /> : null}
        {query.isError ? <ErrorState error={query.error} onRetry={() => query.refetch()} /> : null}
        {query.isSuccess && items.length === 0 ? (
          <Empty
            icon={view === 'favorites' ? 'star' : view === 'archive' ? 'archive' : 'inbox'}
            title={
              view === 'inbox' ? 'Your inbox is empty' : view === 'archive' ? 'Nothing archived yet' : 'No favorites yet'
            }
            hint="Save pages with the Chrome extension, the bookmarklet, the share sheet, or from Settings."
            action={
              <Button variant="tinted" onClick={() => navigate({ to: '/settings' })}>
                Save a URL
              </Button>
            }
          />
        ) : null}

        <ul aria-label="Items">
          {items.map((item, i) => (
            // A real border, not an inset hairline: the row paints its own
            // opaque background over the whole content box, which would cover
            // an inset shadow but cannot cover a border.
            <li key={item.id} className="border-b border-separator">
              <ItemRow
                item={item}
                selected={i === selIdx}
                onArchive={archiveItem}
                onFavorite={favoriteItem}
                onDelete={(target) => {
                  deleteItem.reset();
                  setDeleteTarget(target);
                }}
              />
            </li>
          ))}
        </ul>

        <div ref={sentinelRef} className="flex justify-center py-6" aria-hidden={!query.hasNextPage}>
          {query.isFetchingNextPage ? (
            <span className="text-label-3">
              <Spinner />
            </span>
          ) : null}
        </div>
      </div>

      {/* Discoverability without clutter: the shortcuts are only offered where
          a keyboard actually exists. */}
      <footer className="hidden shrink-0 items-center gap-3 px-4 py-1.5 text-caption-2 text-label-3 hairline-t md:flex">
        <Shortcut keys="J K" action="Navigate" />
        <Shortcut keys="↵" action="Open" />
        <Shortcut keys="E" action="Archive" />
        <Shortcut keys="F" action="Favorite" />
        <Shortcut keys="T" action="Tag" />
        <Shortcut keys="U" action="Copy URL" />
        <Shortcut keys="⌘K" action="Search" />
      </footer>

      <TagDialog
        open={tagPromptFor !== null}
        initial={items.find((i) => i.id === tagPromptFor)?.tags ?? []}
        onSave={(tags) => {
          if (tagPromptFor !== null) update.mutate({ id: tagPromptFor, body: { tags } });
          setTagPromptFor(null);
        }}
        onClose={() => setTagPromptFor(null)}
      />

      <DeleteItemDialog
        open={deleteTarget !== null}
        title={deleteTarget?.title ?? ''}
        pending={deleteItem.isPending}
        error={deleteItem.error}
        onClose={() => {
          if (!deleteItem.isPending) setDeleteTarget(null);
        }}
        onConfirm={() => {
          if (deleteTarget) deleteItem.mutate(deleteTarget.id, { onSuccess: () => setDeleteTarget(null) });
        }}
      />
    </div>
  );
}

function Shortcut({ keys, action }: { keys: string; action: string }): React.ReactElement {
  return (
    <span className="flex items-center gap-1">
      <kbd className="rounded bg-fill-3 px-1.5 py-0.5 font-sans text-caption-2 text-label-2">{keys}</kbd>
      {action}
    </span>
  );
}

function TagDialog({
  open,
  initial,
  onSave,
  onClose,
}: {
  open: boolean;
  initial: string[];
  onSave: (tags: string[]) => void;
  onClose: () => void;
}): React.ReactElement {
  const [value, setValue] = useState('');
  const { titleId } = useDialogIds();

  // Re-seed each time it opens, so a cancelled edit never leaks into the next.
  useEffect(() => {
    if (open) setValue(initial.join(', '));
  }, [open]);

  return (
    <Layer open={open} onClose={onClose} kind="modal" labelledBy={titleId}>
      <form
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
        <LayerHeader title="Tags" titleId={titleId} onClose={onClose} />
        <div className="px-4 pb-4">
          <input
            autoFocus
            value={value}
            onChange={(e) => setValue(e.target.value)}
            placeholder="research, to-read"
            aria-label="Tags, comma separated"
            className="w-full rounded-md bg-fill-3 px-3 py-2.5 text-body text-label outline-none"
          />
          <p className="mt-1.5 text-caption text-label-3">Separate tags with commas.</p>
          <div className="mt-4 flex justify-end gap-2">
            <Button variant="plain" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" variant="filled" feedback="success">
              Save
            </Button>
          </div>
        </div>
      </form>
    </Layer>
  );
}
