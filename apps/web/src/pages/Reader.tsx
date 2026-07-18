import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from '@tanstack/react-router';
import type { AnnotationResponse, BlockResponse, HighlightColor, ItemDetail, ReaderPrefs } from '@dogear/shared';
import { resolveTextQuote } from '@dogear/shared';
import { useItem, useReaderPrefs, useSaveProgress, useSaveReaderPrefs, useUpdateItem } from '../queries';
import { ErrorState, Loading } from '../components/States';
import { ThreadView } from '../components/ThreadView';
import { AnnotationsPanel } from '../components/AnnotationsPanel';
import { QuoteCardDialog } from '../components/QuoteCardDialog';
import { SelectionToolbar, HIGHLIGHT_COLORS, type SelectionInfo } from '../components/SelectionToolbar';
import { useCreateAnnotation, useItemAnnotations } from '../lib/annotation-queries';
import { buildTextIndex, cpRangeToDomRange } from '../lib/dom-anchors';
import { useTranslateSelection, useTranslationSettings } from '../lib/translate-queries';
import { useItemTranslation } from '../lib/use-item-translation';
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

/** Locate a tweetOffset/textQuote annotation in the DOM; returns a Range or null. */
function annotationRange(a: AnnotationResponse, articleEl: HTMLElement | null, rootEl: HTMLElement | null): Range | null {
  if (a.anchor.kind === 'textQuote') {
    if (!articleEl) return null;
    const index = buildTextIndex(articleEl);
    const resolved = resolveTextQuote(index.fullText, a.anchor);
    if (!resolved) return null;
    return cpRangeToDomRange(index, resolved.start, resolved.end);
  }
  const tweetEl = rootEl?.querySelector<HTMLElement>(`[data-tweet-text="${a.anchor.tweetId}"]`) ?? null;
  if (!tweetEl) return null;
  const index = buildTextIndex(tweetEl);
  return cpRangeToDomRange(index, a.anchor.start, a.anchor.end);
}

/** Paint highlights with the CSS Custom Highlight API (no DOM mutation). */
function paintHighlights(annotations: AnnotationResponse[], articleEl: HTMLElement | null, rootEl: HTMLElement | null): void {
  if (typeof CSS === 'undefined' || !('highlights' in CSS)) return;
  const byColor = new Map<HighlightColor, Range[]>();
  for (const a of annotations) {
    if (a.orphaned || a.kind !== 'highlight') continue;
    const range = annotationRange(a, articleEl, rootEl);
    if (!range) continue;
    const list = byColor.get(a.color) ?? [];
    list.push(range);
    byColor.set(a.color, list);
  }
  for (const color of Object.keys(HIGHLIGHT_COLORS) as HighlightColor[]) {
    const ranges = byColor.get(color) ?? [];
    CSS.highlights.set(`dogear-${color}`, new Highlight(...ranges));
  }
}

function ReaderInner({ item, prefs }: { item: ItemDetail; prefs: ReaderPrefs }): React.ReactElement {
  const [aaOpen, setAaOpen] = useState(false);
  const [panelOpen, setPanelOpen] = useState(false);
  const [notePrompt, setNotePrompt] = useState<SelectionInfo | null>(null);
  const [quoteCard, setQuoteCard] = useState<{ quote: string; tweetAuthor: { name: string; handle: string; avatarUrl: string | null } | null } | null>(null);
  const [selTranslate, setSelTranslate] = useState<{ left: number; top: number; text: string | null; error: string | null } | null>(null);
  const translationSettings = useTranslationSettings();
  const targetLanguage = translationSettings.data?.targetLanguage ?? 'en';
  const translation = useItemTranslation(item, targetLanguage);
  const translateSelection = useTranslateSelection();
  const savePrefs = useSaveReaderPrefs();
  const saveProgress = useSaveProgress();
  const update = useUpdateItem();
  const createAnnotation = useCreateAnnotation();
  const annotationsQuery = useItemAnnotations(item.id);
  const annotations = useMemo(() => annotationsQuery.data?.annotations ?? [], [annotationsQuery.data]);
  const contentRef = useRef<HTMLDivElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const restoredRef = useRef(false);
  // Refs are null on first render; force one post-mount render so the
  // selection toolbar receives the real container element.
  const [, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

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

  // Paint highlights whenever annotations or content change.
  useEffect(() => {
    const t = setTimeout(() => paintHighlights(annotations, contentRef.current, rootRef.current), 50);
    return () => clearTimeout(t);
  }, [annotations, item.id, prefs]);

  const jumpTo = useCallback((a: AnnotationResponse) => {
    const range = annotationRange(a, contentRef.current, rootRef.current);
    const el = range?.startContainer.parentElement;
    el?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }, []);

  const addHighlight = useCallback(
    (sel: SelectionInfo, color: HighlightColor, note?: string) => {
      createAnnotation.mutate({ itemId: item.id, kind: note ? 'note' : 'highlight', color, anchor: sel.anchor, note: note ?? null });
    },
    [createAnnotation, item.id]
  );

  // Render article translations beneath their source blocks. Imperative DOM
  // work inside the isolated article container (threads render via React).
  useEffect(() => {
    const container = contentRef.current;
    if (!container || item.type !== 'article') return;
    for (const el of Array.from(container.querySelectorAll('[data-block-id]'))) {
      const id = Number(el.getAttribute('data-block-id'));
      const state = translation.enabled ? translation.map.get(id) : undefined;
      let slot = el.querySelector(':scope > .dogear-translation') as HTMLElement | null;
      if (!state || state.status === 'skipped') {
        slot?.remove();
        continue;
      }
      if (!slot) {
        slot = document.createElement('div');
        slot.className = 'dogear-translation';
        el.appendChild(slot);
      }
      slot.classList.toggle('dogear-shimmer', state.status === 'loading');
      if (state.status === 'loading') {
        slot.textContent = ' ';
      } else if (state.status === 'ok') {
        slot.textContent = state.text;
      } else if (state.status === 'error') {
        slot.textContent = '';
        const msg = document.createElement('span');
        msg.textContent = `${state.error} `;
        const retry = document.createElement('button');
        retry.type = 'button';
        retry.textContent = 'Retry';
        retry.className = 'dogear-retry';
        retry.onclick = () => translation.retry(id);
        slot.append(msg, retry);
      }
    }
  }, [translation.enabled, translation.map, translation, item]);

  const onTranslateSelection = useCallback(
    (sel: SelectionInfo) => {
      const range = window.getSelection()?.rangeCount ? window.getSelection()!.getRangeAt(0) : null;
      const rect = range?.getBoundingClientRect();
      const left = Math.max(8, Math.min((rect?.left ?? 100), window.innerWidth - 340));
      const top = Math.min((rect?.bottom ?? 100) + 8, window.innerHeight - 160);
      setSelTranslate({ left, top, text: null, error: null });
      translateSelection
        .mutateAsync({ text: sel.text, targetLanguage })
        .then((res) => setSelTranslate((s) => (s ? { ...s, text: res.text } : s)))
        .catch((err: unknown) =>
          setSelTranslate((s) => (s ? { ...s, error: err instanceof Error ? err.message : 'Translation failed' } : s))
        );
    },
    [translateSelection, targetLanguage]
  );

  const onQuoteCard = useCallback(
    (sel: SelectionInfo) => {
      let tweetAuthor: { name: string; handle: string; avatarUrl: string | null } | null = null;
      if (sel.anchor.kind === 'tweetOffset') {
        const anchorTweetId = sel.anchor.tweetId;
        const tweet = item.tweets.find((t) => t.tweetId === anchorTweetId);
        if (tweet) tweetAuthor = { name: tweet.authorName, handle: tweet.authorHandle, avatarUrl: tweet.avatarUrl };
      }
      setQuoteCard({ quote: sel.text, tweetAuthor });
    },
    [item.tweets]
  );

  const resolveTweetSelection = useCallback((range: Range) => {
    let node: Node | null = range.commonAncestorContainer;
    while (node && node !== document.body) {
      if (node instanceof HTMLElement && node.dataset.tweetText) {
        return { tweetId: node.dataset.tweetText, container: node };
      }
      node = node.parentNode;
    }
    return null;
  }, []);

  const fontFamily = prefs.fontFamily === 'serif' ? 'Georgia, "Times New Roman", serif' : 'ui-sans-serif, system-ui, sans-serif';

  return (
    <div ref={rootRef} className={cn('min-h-screen', THEME_CLASSES[prefs.theme])}>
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
          <button
            type="button"
            aria-pressed={panelOpen}
            onClick={() => setPanelOpen((o) => !o)}
            className="rounded px-2 py-1 text-sm opacity-70 hover:opacity-100"
            title="Annotations"
          >
            ✎ {annotations.length > 0 ? annotations.length : ''}
          </button>
          <button
            type="button"
            aria-pressed={translation.enabled}
            onClick={translation.toggle}
            className={cn('rounded px-2 py-1 text-sm', translation.enabled ? 'font-bold text-amber-600 opacity-100' : 'opacity-70 hover:opacity-100')}
            title={`Translate to ${targetLanguage}`}
          >
            文A
          </button>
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
          <ThreadView item={item} translation={translation.enabled ? translation : null} />
        )}
      </main>

      <SelectionToolbar
        articleContainer={item.type === 'article' ? contentRef.current : null}
        resolveTweetSelection={item.type === 'thread' ? resolveTweetSelection : undefined}
        onHighlight={(sel, color) => addHighlight(sel, color)}
        onNote={(sel) => setNotePrompt(sel)}
        onQuoteCard={onQuoteCard}
        onTranslate={onTranslateSelection}
      />

      {selTranslate ? (
        <div
          role="status"
          style={{ position: 'fixed', left: selTranslate.left, top: selTranslate.top, maxWidth: 330, zIndex: 45 }}
          className="rounded-lg border border-stone-300 bg-white p-3 text-sm text-stone-800 shadow-xl dark:border-stone-600 dark:bg-stone-900 dark:text-stone-200"
        >
          <div className="mb-1 flex items-center justify-between gap-4">
            <span className="text-[11px] font-semibold uppercase tracking-wide opacity-50">Translation</span>
            <button type="button" aria-label="Close translation" onClick={() => setSelTranslate(null)} className="opacity-50 hover:opacity-100">
              ✕
            </button>
          </div>
          {selTranslate.error ? (
            <p className="text-xs text-red-600 dark:text-red-400">{selTranslate.error}</p>
          ) : selTranslate.text ? (
            <p className="whitespace-pre-wrap">{selTranslate.text}</p>
          ) : (
            <p className="animate-pulse text-xs opacity-50">Translating…</p>
          )}
        </div>
      ) : null}

      {quoteCard ? (
        <QuoteCardDialog item={item} quote={quoteCard.quote} tweetAuthor={quoteCard.tweetAuthor} onClose={() => setQuoteCard(null)} />
      ) : null}

      {panelOpen ? (
        <AnnotationsPanel itemId={item.id} annotations={annotations} onJump={jumpTo} onClose={() => setPanelOpen(false)} />
      ) : null}

      {notePrompt ? (
        <NoteDialog
          quote={notePrompt.text}
          onSave={(note) => {
            addHighlight(notePrompt, 'yellow', note);
            setNotePrompt(null);
          }}
          onClose={() => setNotePrompt(null)}
        />
      ) : null}
    </div>
  );
}

function NoteDialog({ quote, onSave, onClose }: { quote: string; onSave: (note: string) => void; onClose: () => void }): React.ReactElement {
  const [note, setNote] = useState('');
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" role="dialog" aria-modal="true" aria-label="Add note" onClick={onClose}>
      <form
        className="w-full max-w-md rounded-xl border border-stone-200 bg-white p-4 text-stone-900 shadow-2xl dark:border-stone-700 dark:bg-stone-900 dark:text-stone-100"
        onClick={(e) => e.stopPropagation()}
        onSubmit={(e) => {
          e.preventDefault();
          onSave(note);
        }}
      >
        <p className="mb-2 border-l-4 border-amber-400 pl-2 text-xs italic opacity-70">{quote.slice(0, 240)}</p>
        <label htmlFor="note-text" className="block text-xs font-medium opacity-60">
          Note
        </label>
        <textarea
          id="note-text"
          autoFocus
          rows={4}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          onKeyDown={(e) => e.key === 'Escape' && onClose()}
          className="mt-1 w-full rounded-md border border-stone-300 bg-transparent p-2 text-sm dark:border-stone-600"
        />
        <div className="mt-3 flex justify-end gap-2">
          <button type="button" onClick={onClose} className="rounded-md px-3 py-1.5 text-xs opacity-60 hover:opacity-100">
            Cancel
          </button>
          <button type="submit" className="rounded-md bg-amber-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-amber-700">
            Save note
          </button>
        </div>
      </form>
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
