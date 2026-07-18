import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from '@tanstack/react-router';
import type { BlockResponse, ItemDetail, ReaderPrefs } from '@dogear/shared';
import { useItem, useReaderPrefs, useSaveProgress, useSaveReaderPrefs, useUpdateItem } from '../queries';
import { ErrorState, Loading } from '../components/States';
import { ThreadView } from '../components/ThreadView';
import { cn } from '../util';

const THEME_CLASSES: Record<ReaderPrefs['theme'], string> = {
  paper: 'bg-[#faf9f5] text-stone-900',
  sepia: 'bg-[#f4ecd8] text-[#433422]',
  gray: 'bg-stone-200 text-stone-800',
  dark: 'bg-stone-950 text-stone-200',
};

const DEFAULT_PREFS: ReaderPrefs = { theme: 'paper', fontFamily: 'serif', fontSize: 18, lineSpacing: 1.6, measure: 68 };

export function Reader({ itemId }: { itemId: number }): React.ReactElement {
  const item = useItem(itemId);
  const prefsQuery = useReaderPrefs();
  const prefs = prefsQuery.data ?? DEFAULT_PREFS;

  if (item.isLoading) return <Loading label="Loading item…" />;
  if (item.isError) return <ErrorState error={item.error} onRetry={() => item.refetch()} />;
  if (!item.data) return <ErrorState error={new Error('Not found')} />;

  return <ReaderInner item={item.data} prefs={prefs} />;
}

function ReaderInner({ item, prefs }: { item: ItemDetail; prefs: ReaderPrefs }): React.ReactElement {
  const [aaOpen, setAaOpen] = useState(false);
  const savePrefs = useSaveReaderPrefs();
  const saveProgress = useSaveProgress();
  const update = useUpdateItem();
  const contentRef = useRef<HTMLDivElement>(null);
  const restoredRef = useRef(false);

  // Restore reading position: block anchor first, percent fallback.
  useEffect(() => {
    if (restoredRef.current || item.type !== 'article') return;
    restoredRef.current = true;
    requestAnimationFrame(() => {
      const el = item.progressBlockId
        ? contentRef.current?.querySelector(`[data-block-id="${item.progressBlockId}"]`)
        : null;
      if (el) {
        el.scrollIntoView({ block: 'start' });
      } else if (item.progressPercent > 0) {
        const doc = document.scrollingElement;
        if (doc) doc.scrollTop = ((doc.scrollHeight - doc.clientHeight) * item.progressPercent) / 100;
      }
    });
  }, [item]);

  // Debounced progress sync from scroll position + topmost visible block.
  useEffect(() => {
    if (item.type !== 'article') return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const onScroll = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        const doc = document.scrollingElement;
        if (!doc) return;
        const max = doc.scrollHeight - doc.clientHeight;
        const percent = max <= 0 ? 100 : Math.min(100, Math.max(0, (doc.scrollTop / max) * 100));
        let blockId: number | null = null;
        const blocks = contentRef.current?.querySelectorAll('[data-block-id]') ?? [];
        for (const el of blocks) {
          const rect = el.getBoundingClientRect();
          if (rect.bottom > 80) {
            blockId = Number(el.getAttribute('data-block-id'));
            break;
          }
        }
        saveProgress.mutate({ id: item.id, percent, blockId, blockOffset: null });
      }, 1200);
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
      if (timer) clearTimeout(timer);
    };
  }, [item.id, item.type]);

  const fontFamily = prefs.fontFamily === 'serif' ? 'Georgia, "Times New Roman", serif' : 'ui-sans-serif, system-ui, sans-serif';

  return (
    <div className={cn('min-h-screen', THEME_CLASSES[prefs.theme])}>
      <header className="sticky top-0 z-10 flex items-center justify-between border-b border-black/10 bg-inherit px-4 py-2 backdrop-blur">
        <Link
          to="/"
          className="rounded px-2 py-1 text-sm opacity-70 hover:opacity-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-500"
        >
          ← Library
        </Link>
        <div className="flex items-center gap-1">
          <button
            type="button"
            title={item.favorite ? 'Unfavorite' : 'Favorite'}
            aria-pressed={item.favorite}
            onClick={() => update.mutate({ id: item.id, body: { favorite: !item.favorite } })}
            className="rounded px-2 py-1 text-sm opacity-70 hover:opacity-100"
          >
            {item.favorite ? '⭐' : '☆'}
          </button>
          <button
            type="button"
            title={item.archived ? 'Unarchive' : 'Archive'}
            aria-pressed={item.archived}
            onClick={() => update.mutate({ id: item.id, body: { archived: !item.archived } })}
            className="rounded px-2 py-1 text-sm opacity-70 hover:opacity-100"
          >
            🗄
          </button>
          <a
            href={item.url}
            target="_blank"
            rel="noopener noreferrer"
            className="rounded px-2 py-1 text-sm opacity-70 hover:opacity-100"
          >
            Open Original ↗
          </a>
          <div className="relative">
            <button
              type="button"
              aria-haspopup="dialog"
              aria-expanded={aaOpen}
              onClick={() => setAaOpen((o) => !o)}
              className="rounded px-2 py-1 text-sm font-semibold opacity-70 hover:opacity-100"
            >
              Aa
            </button>
            {aaOpen ? (
              <AaPopover prefs={prefs} onChange={(p) => savePrefs.mutate(p)} onClose={() => setAaOpen(false)} />
            ) : null}
          </div>
        </div>
      </header>

      {item.captureWarnings.length > 0 ? (
        <div className="mx-auto mt-4 max-w-2xl rounded-md border border-amber-400 bg-amber-50 px-3 py-2 text-xs text-amber-800" role="note">
          {item.captureWarnings.join(' · ')}
        </div>
      ) : null}

      <main className="mx-auto px-4 py-8" style={{ maxWidth: `${prefs.measure * 0.55}rem` }}>
        <h1 className="text-2xl font-bold leading-tight" style={{ fontFamily }}>
          {item.title}
        </h1>
        <p className="mt-2 text-sm opacity-60">
          {[item.byline, item.siteName, item.publishedTime ? new Date(item.publishedTime).toLocaleDateString() : null]
            .filter(Boolean)
            .join(' · ')}
        </p>
        {item.type === 'article' ? (
          <ArticleBody blocks={item.blocks} prefs={prefs} fontFamily={fontFamily} contentRef={contentRef} />
        ) : (
          <ThreadView item={item} />
        )}
      </main>
    </div>
  );
}

/**
 * The ONLY place sanitized server HTML is rendered. The server stores a
 * strictly sanitized allowlist subset (no scripts, handlers, iframes, forms);
 * this component must never receive any other HTML source.
 */
function ArticleBody({
  blocks,
  prefs,
  fontFamily,
  contentRef,
}: {
  blocks: BlockResponse[];
  prefs: ReaderPrefs;
  fontFamily: string;
  contentRef: React.RefObject<HTMLDivElement>;
}): React.ReactElement {
  const html = useMemo(
    () => blocks.map((b) => `<div data-block-id="${b.id}">${b.html}</div>`).join('\n'),
    [blocks]
  );
  return (
    <div
      ref={contentRef}
      className="dogear-article mt-8"
      style={{ fontFamily, fontSize: `${prefs.fontSize}px`, lineHeight: prefs.lineSpacing }}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}

function AaPopover({
  prefs,
  onChange,
  onClose,
}: {
  prefs: ReaderPrefs;
  onChange: (p: ReaderPrefs) => void;
  onClose: () => void;
}): React.ReactElement {
  const set = (patch: Partial<ReaderPrefs>) => onChange({ ...prefs, ...patch });
  return (
    <div
      role="dialog"
      aria-label="Reading preferences"
      className="absolute right-0 top-9 z-20 w-64 rounded-xl border border-stone-300 bg-white p-4 text-stone-900 shadow-2xl dark:border-stone-600 dark:bg-stone-900 dark:text-stone-100"
      onKeyDown={(e) => e.key === 'Escape' && onClose()}
    >
      <div className="mb-3 flex gap-1" role="radiogroup" aria-label="Theme">
        {(['paper', 'sepia', 'gray', 'dark'] as const).map((t) => (
          <button
            key={t}
            role="radio"
            aria-checked={prefs.theme === t}
            onClick={() => set({ theme: t })}
            className={cn(
              'flex-1 rounded-md border px-1 py-1.5 text-xs capitalize',
              THEME_CLASSES[t],
              prefs.theme === t ? 'border-amber-500 ring-1 ring-amber-500' : 'border-stone-300'
            )}
          >
            {t}
          </button>
        ))}
      </div>
      <label className="mb-2 flex items-center justify-between text-xs">
        Font
        <span className="flex gap-1">
          <button
            type="button"
            aria-pressed={prefs.fontFamily === 'serif'}
            onClick={() => set({ fontFamily: 'serif' })}
            className={cn('rounded border px-2 py-1 font-serif', prefs.fontFamily === 'serif' ? 'border-amber-500' : 'border-stone-300')}
          >
            Serif
          </button>
          <button
            type="button"
            aria-pressed={prefs.fontFamily === 'sans'}
            onClick={() => set({ fontFamily: 'sans' })}
            className={cn('rounded border px-2 py-1', prefs.fontFamily === 'sans' ? 'border-amber-500' : 'border-stone-300')}
          >
            Sans
          </button>
        </span>
      </label>
      <label className="mb-2 block text-xs">
        Size: {prefs.fontSize}px
        <input
          type="range"
          min={14}
          max={28}
          value={prefs.fontSize}
          onChange={(e) => set({ fontSize: Number(e.target.value) })}
          className="mt-1 w-full"
        />
      </label>
      <label className="mb-2 block text-xs">
        Line spacing: {prefs.lineSpacing.toFixed(1)}
        <input
          type="range"
          min={1.2}
          max={2.2}
          step={0.1}
          value={prefs.lineSpacing}
          onChange={(e) => set({ lineSpacing: Number(e.target.value) })}
          className="mt-1 w-full"
        />
      </label>
      <label className="block text-xs">
        Measure: {prefs.measure}ch
        <input
          type="range"
          min={45}
          max={90}
          value={prefs.measure}
          onChange={(e) => set({ measure: Number(e.target.value) })}
          className="mt-1 w-full"
        />
      </label>
    </div>
  );
}
