import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from '@tanstack/react-router';
import type { AnnotationResponse, BlockResponse, HighlightColor, ItemDetail, ReaderPrefs } from '@dogear/shared';
import { resolveTextQuote } from '@dogear/shared';
import { useDeleteItem, useItem, useReaderPrefs, useSaveProgress, useSaveReaderPrefs, useUpdateItem } from '../queries';
import { DeleteItemDialog } from '../components/DeleteItemDialog';
import { ErrorState, Loading } from '../components/States';
import { ThreadView } from '../components/ThreadView';
import { AnnotationsPanel } from '../components/AnnotationsPanel';
import { QuoteCardDialog } from '../components/QuoteCardDialog';
import { SelectionToolbar, HIGHLIGHT_COLORS, type SelectionInfo } from '../components/SelectionToolbar';
import { Floating, Layer, LayerHeader, useDialogIds } from '../components/ui/Layer';
import { Button, IconButton, SegmentedControl } from '../components/ui/Controls';
import { Icon } from '../components/ui/Icon';
import {
  useCreateAnnotation,
  useDeleteAnnotation,
  useItemAnnotations,
  useUpdateAnnotation,
} from '../lib/annotation-queries';
import { buildTextIndex, cpRangeToDomRange, type TextIndex } from '../lib/dom-anchors';
import { useTranslateSelection, useTranslationSettings } from '../lib/translate-queries';
import { useItemTranslation } from '../lib/use-item-translation';
import { haptic } from '../lib/haptics';
import { cn } from '../util';

/**
 * Reading themes, following the Books convention: two light, two dark, each a
 * complete pairing of page and ink rather than a background swap. The chrome
 * and the highlight strength derive from whichever is active, so the toolbar
 * always belongs to the page it floats over.
 */
interface ReaderTheme {
  bg: string;
  fg: string;
  chrome: string;
  /** Accent that stays legible on this page — not the app's tint. */
  accent: string;
  /** Hover wash for chrome controls, tuned to the page behind them. */
  hover: string;
  /** De-emphasised body text (quotes, translations) — still fully readable. */
  muted: string;
  /** Genuinely secondary text (captions). */
  faint: string;
  /** Rules and table borders. */
  hairline: string;
  /** Code and pre blocks. */
  fill: string;
  dark: boolean;
}

const READER_THEMES: Record<ReaderPrefs['theme'], ReaderTheme> = {
  paper: {
    bg: '#faf9f5',
    fg: '#1c1a17',
    chrome: 'rgba(250, 249, 245, 0.78)',
    accent: '#b45309',
    hover: 'rgba(28, 26, 23, 0.07)',
    muted: 'rgba(28, 26, 23, 0.78)',
    faint: 'rgba(28, 26, 23, 0.66)',
    hairline: 'rgba(28, 26, 23, 0.14)',
    fill: 'rgba(28, 26, 23, 0.05)',
    dark: false,
  },
  sepia: {
    bg: '#f5ecd9',
    // Deeper ink than the usual sepia brown: at #4a3b27 the page only reaches
    // ~8:1, which leaves no headroom for a muted *and* a caption tier without
    // one of them dropping below AA.
    fg: '#382c1c',
    chrome: 'rgba(245, 236, 217, 0.8)',
    accent: '#9a4c16',
    hover: 'rgba(56, 44, 28, 0.09)',
    muted: 'rgba(56, 44, 28, 0.8)',
    faint: 'rgba(56, 44, 28, 0.7)',
    hairline: 'rgba(56, 44, 28, 0.16)',
    fill: 'rgba(56, 44, 28, 0.06)',
    dark: false,
  },
  gray: {
    bg: '#33312e',
    fg: '#e6e2db',
    chrome: 'rgba(51, 49, 46, 0.78)',
    accent: '#f0b34a',
    hover: 'rgba(230, 226, 219, 0.12)',
    muted: 'rgba(230, 226, 219, 0.82)',
    faint: 'rgba(230, 226, 219, 0.68)',
    hairline: 'rgba(230, 226, 219, 0.18)',
    fill: 'rgba(230, 226, 219, 0.08)',
    dark: true,
  },
  dark: {
    bg: '#0b0b0a',
    fg: '#cbc7c0',
    chrome: 'rgba(11, 11, 10, 0.78)',
    accent: '#f5a623',
    hover: 'rgba(203, 199, 192, 0.12)',
    muted: 'rgba(203, 199, 192, 0.82)',
    faint: 'rgba(203, 199, 192, 0.66)',
    hairline: 'rgba(203, 199, 192, 0.16)',
    fill: 'rgba(203, 199, 192, 0.07)',
    dark: true,
  },
};

const THEME_LABELS: Record<ReaderPrefs['theme'], string> = {
  paper: 'Paper',
  sepia: 'Sepia',
  gray: 'Gray',
  dark: 'Night',
};

const DEFAULT_PREFS: ReaderPrefs = { theme: 'paper', fontFamily: 'serif', fontSize: 18, lineSpacing: 1.6, measure: 68 };

export function Reader({ itemId }: { itemId: number }): React.ReactElement {
  const item = useItem(itemId);
  const prefsQuery = useReaderPrefs();
  const prefs = prefsQuery.data ?? DEFAULT_PREFS;

  if (item.isLoading) return <Loading label="Opening…" />;
  if (item.isError) return <ErrorState error={item.error} onRetry={() => item.refetch()} />;
  if (!item.data) return <ErrorState error={new Error('That item no longer exists.')} />;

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
  const tweetEl = rootEl?.querySelector<HTMLElement>(`[data-tweet-text="${cssEscape(a.anchor.tweetId)}"]`) ?? null;
  if (!tweetEl) return null;
  const index = buildTextIndex(tweetEl);
  return cpRangeToDomRange(index, a.anchor.start, a.anchor.end);
}

function cssEscape(value: string): string {
  return typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(value) : value.replace(/["\\]/g, '\\$&');
}

interface PaintedHighlight {
  annotation: AnnotationResponse;
  range: Range;
}

/**
 * Resolve every paintable highlight to a DOM Range in ONE pass.
 *
 * Resolving them individually is what made this expensive: each anchor needs
 * the container's full text, so a per-annotation helper rebuilt the entire
 * text index (a TreeWalker over the article plus a full string concat) once
 * per annotation. Building each container's index at most once here turns
 * N × document into 1 × document + N anchor resolutions.
 *
 * The returned Ranges are live, so they keep tracking layout as the reader
 * reflows; only a change to the underlying text nodes invalidates them, which
 * is exactly when the caller recomputes.
 */
function buildHighlightRanges(
  annotations: AnnotationResponse[],
  articleEl: HTMLElement | null,
  rootEl: HTMLElement | null
): PaintedHighlight[] {
  let articleIndex: TextIndex | null = null;
  let articleIndexBuilt = false;
  const tweetIndexes = new Map<string, TextIndex | null>();
  const out: PaintedHighlight[] = [];

  for (const a of annotations) {
    if (a.orphaned || a.kind !== 'highlight') continue;
    let range: Range | null = null;

    if (a.anchor.kind === 'textQuote') {
      if (!articleIndexBuilt) {
        articleIndexBuilt = true;
        articleIndex = articleEl ? buildTextIndex(articleEl) : null;
      }
      if (articleIndex) {
        const resolved = resolveTextQuote(articleIndex.fullText, a.anchor);
        if (resolved) range = cpRangeToDomRange(articleIndex, resolved.start, resolved.end);
      }
    } else {
      const tweetId = a.anchor.tweetId;
      let index = tweetIndexes.get(tweetId);
      if (index === undefined) {
        const el = rootEl?.querySelector<HTMLElement>(`[data-tweet-text="${cssEscape(tweetId)}"]`) ?? null;
        index = el ? buildTextIndex(el) : null;
        tweetIndexes.set(tweetId, index);
      }
      if (index) range = cpRangeToDomRange(index, a.anchor.start, a.anchor.end);
    }

    if (range) out.push({ annotation: a, range });
  }
  return out;
}

/**
 * Find the painted highlight under a point.
 *
 * Highlights are drawn with the CSS Custom Highlight API, so they are not
 * elements and cannot receive clicks. Hit-testing therefore tests the point
 * against each Range's client rects — plural, because a highlight spanning
 * several lines produces one rect per line. Later annotations win, so the
 * most recently drawn highlight is the one you get when two overlap.
 *
 * Takes pre-resolved Ranges: this runs on every pointermove frame and must
 * not touch anchor resolution.
 */
function highlightAtPoint(painted: PaintedHighlight[], x: number, y: number): AnnotationResponse | null {
  let hit: AnnotationResponse | null = null;
  for (const { annotation, range } of painted) {
    for (const rect of Array.from(range.getClientRects())) {
      if (x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom) {
        hit = annotation;
        break;
      }
    }
  }
  return hit;
}

/** Paint highlights with the CSS Custom Highlight API (no DOM mutation). */
function paintHighlights(painted: PaintedHighlight[]): void {
  if (typeof CSS === 'undefined' || !('highlights' in CSS)) return;
  const byColor = new Map<HighlightColor, Range[]>();
  for (const { annotation, range } of painted) {
    const list = byColor.get(annotation.color) ?? [];
    list.push(range);
    byColor.set(annotation.color, list);
  }
  for (const color of Object.keys(HIGHLIGHT_COLORS) as HighlightColor[]) {
    const ranges = byColor.get(color) ?? [];
    CSS.highlights.set(`dogear-${color}`, new Highlight(...ranges));
  }
}

function ReaderInner({ item, prefs }: { item: ItemDetail; prefs: ReaderPrefs }): React.ReactElement {
  const [aaOpen, setAaOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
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
  const deleteItem = useDeleteItem();
  const navigate = useNavigate();
  const createAnnotation = useCreateAnnotation();
  const deleteAnnotation = useDeleteAnnotation(item.id);
  const updateAnnotation = useUpdateAnnotation(item.id);
  const [activeHighlight, setActiveHighlight] = useState<{ annotation: AnnotationResponse; x: number; y: number } | null>(
    null
  );
  const annotationsQuery = useItemAnnotations(item.id);
  const annotations = useMemo(() => annotationsQuery.data?.annotations ?? [], [annotationsQuery.data]);
  const contentRef = useRef<HTMLDivElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const progressRef = useRef<HTMLDivElement>(null);
  const aaButtonRef = useRef<HTMLButtonElement>(null);
  const moreButtonRef = useRef<HTMLButtonElement>(null);
  const restoredRef = useRef(false);
  // Refs are null on first render; force one post-mount render so the
  // selection toolbar receives the real container element.
  const [, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  const theme = READER_THEMES[prefs.theme];

  // Restore reading position: block anchor first, percent fallback.
  useEffect(() => {
    if (restoredRef.current || item.type !== 'article') return;
    restoredRef.current = true;
    requestAnimationFrame(() => {
      const scroller = scrollRef.current;
      if (!scroller) return;
      const el = item.progressBlockId
        ? contentRef.current?.querySelector(`[data-block-id="${item.progressBlockId}"]`)
        : null;
      if (el) {
        el.scrollIntoView({ block: 'start' });
      } else if (item.progressPercent > 0) {
        scroller.scrollTop = ((scroller.scrollHeight - scroller.clientHeight) * item.progressPercent) / 100;
      }
    });
  }, [item]);

  /**
   * Progress tracking reads the reader's own scroll container. The page body
   * does not scroll inside the app shell, so listening on `window` here never
   * fired and neither saving nor restoring position worked.
   */
  useEffect(() => {
    const scroller = scrollRef.current;
    if (!scroller) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let frame = 0;

    const paintProgress = (percent: number): void => {
      if (progressRef.current) progressRef.current.style.transform = `scaleX(${percent / 100})`;
    };

    const onScroll = (): void => {
      const max = scroller.scrollHeight - scroller.clientHeight;
      const percent = max <= 0 ? 100 : Math.min(100, Math.max(0, (scroller.scrollTop / max) * 100));
      // The indicator updates every frame; the network write is debounced.
      if (!frame) {
        frame = requestAnimationFrame(() => {
          frame = 0;
          paintProgress(percent);
        });
      }
      if (item.type !== 'article') return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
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

    scroller.addEventListener('scroll', onScroll, { passive: true });
    onScroll();
    return () => {
      scroller.removeEventListener('scroll', onScroll);
      if (timer) clearTimeout(timer);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [item.id, item.type]);

  /**
   * Resolve highlights to Ranges once per content/annotation change, then
   * paint. The resolved set is also what pointer hit-testing reads, so anchor
   * resolution never happens on an interaction path.
   */
  const paintedRef = useRef<PaintedHighlight[]>([]);
  useEffect(() => {
    const t = setTimeout(() => {
      paintedRef.current = buildHighlightRanges(annotations, contentRef.current, rootRef.current);
      paintHighlights(paintedRef.current);
    }, 50);
    return () => clearTimeout(t);
  }, [annotations, item.id, prefs]);

  /**
   * Tapping a highlight opens its actions. Only a plain click counts — if
   * there is a selection the user is choosing new text, and the selection
   * toolbar owns that interaction instead.
   */
  const onContentClick = useCallback(
    (event: React.MouseEvent) => {
      if ((event.target as HTMLElement).closest('a, button')) return;
      const selection = window.getSelection();
      if (selection && !selection.isCollapsed) return;
      const hit = highlightAtPoint(paintedRef.current, event.clientX, event.clientY);
      if (!hit) return;
      event.preventDefault();
      haptic('select');
      setActiveHighlight({ annotation: hit, x: event.clientX, y: event.clientY });
    },
    []
  );

  /**
   * A highlight has to look clickable or nobody will try. Since it isn't an
   * element, the cursor is switched by hit-testing pointer moves — throttled
   * to one test per frame, and skipped entirely when there are none.
   */
  useEffect(() => {
    const scroller = scrollRef.current;
    if (!scroller) return;
    if (!annotations.some((a) => !a.orphaned && a.kind === 'highlight')) {
      scroller.style.removeProperty('cursor');
      return;
    }
    let frame = 0;
    let lastOver = false;
    const onMove = (event: PointerEvent): void => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        // Reads the Ranges resolved by the paint effect — one rect test per
        // highlight, no anchor resolution, no DOM walk.
        const over = !!highlightAtPoint(paintedRef.current, event.clientX, event.clientY);
        if (over !== lastOver) {
          lastOver = over;
          scroller.style.cursor = over ? 'pointer' : '';
        }
      });
    };
    scroller.addEventListener('pointermove', onMove, { passive: true });
    return () => {
      scroller.removeEventListener('pointermove', onMove);
      if (frame) cancelAnimationFrame(frame);
      scroller.style.removeProperty('cursor');
    };
  }, [annotations]);

  // A deleted or recoloured highlight must not leave a stale popover behind.
  useEffect(() => {
    setActiveHighlight((current) => {
      if (!current) return null;
      const fresh = annotations.find((a) => a.id === current.annotation.id);
      return fresh ? { ...current, annotation: fresh } : null;
    });
  }, [annotations]);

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
        slot.textContent = ' ';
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
      const left = Math.max(8, Math.min(rect?.left ?? 100, window.innerWidth - 340));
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

  const fontFamily =
    prefs.fontFamily === 'serif'
      ? 'Iowan Old Style, Palatino, Palatino Linotype, Georgia, serif'
      : '-apple-system, BlinkMacSystemFont, system-ui, sans-serif';

  const readerVars = {
    background: theme.bg,
    color: theme.fg,
    '--reader-bg': theme.bg,
    '--reader-chrome': theme.chrome,
    '--reader-accent': theme.accent,
    '--reader-hover': theme.hover,
    '--reader-muted': theme.muted,
    '--reader-faint': theme.faint,
    '--reader-hairline': theme.hairline,
    '--reader-fill': theme.fill,
    '--highlight-alpha': theme.dark ? 0.3 : 0.45,
  } as React.CSSProperties;

  return (
    <div ref={rootRef} className="flex h-full flex-col" style={readerVars}>
      <header className="relative z-chrome shrink-0 reader-bar pt-safe-t">
        <div className="flex items-center gap-0.5 px-1.5">
          <Link
            to="/"
            aria-label="Back to library"
            className="inline-flex h-touch items-center gap-0.5 rounded-md pl-1 pr-2.5 text-subhead opacity-70 transition-opacity hover:opacity-100"
          >
            <Icon name="chevronLeft" size={20} />
            <span className="hidden sm:inline">Library</span>
          </Link>

          {/* Every control here is `tone="inherit"` + `.reader-control`, so it
              is coloured by the page it floats over rather than by the app
              theme. */}
          <div className="ml-auto flex items-center">
            <IconButton
              label={item.favorite ? 'Remove from favorites' : 'Add to favorites'}
              aria-pressed={item.favorite}
              data-active={item.favorite}
              tone="inherit"
              className="reader-control"
              onClick={() => update.mutate({ id: item.id, body: { favorite: !item.favorite } })}
            >
              <Icon name={item.favorite ? 'star.fill' : 'star'} size={19} />
            </IconButton>

            <IconButton
              label={item.archived ? 'Move to inbox' : 'Archive'}
              aria-pressed={item.archived}
              data-active={item.archived}
              tone="inherit"
              className="reader-control"
              onClick={() => update.mutate({ id: item.id, body: { archived: !item.archived } })}
            >
              <Icon name="archive" size={19} />
            </IconButton>

            <IconButton
              label={`Annotations${annotations.length ? ` (${annotations.length})` : ''}`}
              aria-pressed={panelOpen}
              data-active={panelOpen}
              tone="inherit"
              className="reader-control relative"
              onClick={() => setPanelOpen((o) => !o)}
            >
              <Icon name="pencil" size={19} />
              {annotations.length > 0 ? (
                <span
                  className="absolute right-1.5 top-1.5 min-w-[15px] rounded-full px-1 text-[10px] font-650 leading-[15px]"
                  style={{ background: 'var(--reader-accent)', color: 'var(--reader-bg)' }}
                >
                  {annotations.length}
                </span>
              ) : null}
            </IconButton>

            <IconButton
              label={`Translate to ${targetLanguage}`}
              aria-pressed={translation.enabled}
              data-active={translation.enabled}
              tone="inherit"
              className="reader-control"
              onClick={translation.toggle}
            >
              <Icon name="globe" size={19} />
            </IconButton>

            <IconButton
              ref={aaButtonRef}
              label="Reading preferences"
              aria-haspopup="dialog"
              aria-expanded={aaOpen}
              data-active={aaOpen}
              tone="inherit"
              className="reader-control font-serif text-[17px] font-650"
              onClick={() => setAaOpen((o) => !o)}
            >
              <span aria-hidden>
                A<span className="text-[13px]">a</span>
              </span>
            </IconButton>

            <IconButton
              ref={moreButtonRef}
              label="More actions"
              aria-haspopup="menu"
              aria-expanded={moreOpen}
              data-active={moreOpen}
              tone="inherit"
              className="reader-control"
              onClick={() => setMoreOpen((o) => !o)}
            >
              <Icon name="ellipsis" size={19} strokeWidth={2.8} />
            </IconButton>
          </div>
        </div>

        {/* How far through you are — the answer to "where am I?" that a
            reader needs most, and it costs two pixels. */}
        <div className="absolute inset-x-0 bottom-0 h-[2px] overflow-hidden" aria-hidden>
          <div
            ref={progressRef}
            className="h-full origin-left"
            style={{ transform: 'scaleX(0)', background: 'var(--reader-accent)' }}
          />
        </div>
      </header>

      <div ref={scrollRef} data-scroll className="min-h-0 flex-1 overflow-y-auto" onClick={onContentClick}>
        {item.captureWarnings.length > 0 ? (
          <div
            className="mx-auto mt-4 flex max-w-2xl items-start gap-2 rounded-md px-4 py-2.5 text-footnote"
            style={{ background: 'var(--reader-hover)' }}
            role="note"
          >
            <span className="mt-px shrink-0" style={{ color: 'var(--reader-accent)' }}>
              <Icon name="info" size={16} />
            </span>
            <span className="opacity-80">{item.captureWarnings.join(' · ')}</span>
          </div>
        ) : null}

        <article className="mx-auto px-5 pb-24 pt-8" style={{ maxWidth: `${prefs.measure * 0.58}rem` }}>
          <h1 className="text-balance text-[1.9em] font-700 leading-[1.14] tracking-[-0.02em]" style={{ fontFamily }}>
            {item.title}
          </h1>
          <p className="mt-3 flex flex-wrap items-center gap-x-1.5 text-footnote opacity-55">
            {[item.byline, item.siteName, item.publishedTime ? new Date(item.publishedTime).toLocaleDateString() : null]
              .filter(Boolean)
              .map((part, i, all) => (
                <React.Fragment key={i}>
                  <span>{part}</span>
                  {i < all.length - 1 ? <span aria-hidden>·</span> : null}
                </React.Fragment>
              ))}
          </p>

          {item.type === 'article' ? (
            <ArticleBody blocks={item.blocks} prefs={prefs} fontFamily={fontFamily} contentRef={contentRef} />
          ) : (
            <ThreadView item={item} translation={translation.enabled ? translation : null} />
          )}
        </article>
      </div>

      <SelectionToolbar
        articleContainer={item.type === 'article' ? contentRef.current : null}
        resolveTweetSelection={item.type === 'thread' ? resolveTweetSelection : undefined}
        onHighlight={(sel, color) => addHighlight(sel, color)}
        onNote={(sel) => setNotePrompt(sel)}
        onQuoteCard={onQuoteCard}
        onTranslate={onTranslateSelection}
      />

      <HighlightPopover
        state={activeHighlight}
        onClose={() => setActiveHighlight(null)}
        onRecolor={(color) => {
          if (!activeHighlight) return;
          updateAnnotation.mutate({ id: activeHighlight.annotation.id, body: { color } });
        }}
        onRemove={() => {
          if (!activeHighlight) return;
          haptic('impact');
          deleteAnnotation.mutate(activeHighlight.annotation.id);
          setActiveHighlight(null);
        }}
      />

      <AaPopover
        open={aaOpen}
        anchor={aaButtonRef}
        prefs={prefs}
        onChange={(p) => savePrefs.mutate(p)}
        onClose={() => setAaOpen(false)}
      />

      <MoreMenu
        open={moreOpen}
        anchor={moreButtonRef}
        url={item.url}
        onClose={() => setMoreOpen(false)}
        onDelete={() => {
          deleteItem.reset();
          setMoreOpen(false);
          setDeleteOpen(true);
        }}
      />

      <Floating
        open={selTranslate !== null}
        label="Translation"
        style={{ left: selTranslate?.left ?? 0, top: selTranslate?.top ?? 0, maxWidth: 330 }}
        className="rounded-lg bg-surface p-3 text-subhead text-label shadow-popover"
      >
        <div className="mb-1 flex items-center justify-between gap-4">
          <span className="text-caption-2 font-650 uppercase tracking-[0.06em] text-label-3">Translation</span>
          <button
            type="button"
            aria-label="Close translation"
            onClick={() => setSelTranslate(null)}
            className="-mr-1 text-label-3 transition-colors hover:text-label"
          >
            <Icon name="close" size={14} />
          </button>
        </div>
        {selTranslate?.error ? (
          <p className="text-footnote text-danger">{selTranslate.error}</p>
        ) : selTranslate?.text ? (
          <p className="whitespace-pre-wrap">{selTranslate.text}</p>
        ) : (
          <p className="text-footnote text-label-3">Translating…</p>
        )}
      </Floating>

      {quoteCard ? (
        <QuoteCardDialog item={item} quote={quoteCard.quote} tweetAuthor={quoteCard.tweetAuthor} onClose={() => setQuoteCard(null)} />
      ) : null}

      <AnnotationsPanel
        open={panelOpen}
        itemId={item.id}
        annotations={annotations}
        onJump={jumpTo}
        onClose={() => setPanelOpen(false)}
      />

      <DeleteItemDialog
        open={deleteOpen}
        title={item.title}
        pending={deleteItem.isPending}
        error={deleteItem.error}
        // Opened from the ⋯ menu, which is gone by the time this closes.
        returnFocusRef={moreButtonRef}
        onClose={() => {
          if (!deleteItem.isPending) setDeleteOpen(false);
        }}
        onConfirm={() => deleteItem.mutate(item.id, { onSuccess: () => navigate({ to: '/', replace: true }) })}
      />

      <NoteDialog
        open={notePrompt !== null}
        quote={notePrompt?.text ?? ''}
        onSave={(note) => {
          if (notePrompt) addHighlight(notePrompt, 'yellow', note);
          setNotePrompt(null);
        }}
        onClose={() => setNotePrompt(null)}
      />
    </div>
  );
}

function NoteDialog({
  open,
  quote,
  onSave,
  onClose,
}: {
  open: boolean;
  quote: string;
  onSave: (note: string) => void;
  onClose: () => void;
}): React.ReactElement {
  const [note, setNote] = useState('');
  const { titleId } = useDialogIds();

  useEffect(() => {
    if (open) setNote('');
  }, [open]);

  return (
    <Layer open={open} onClose={onClose} kind="modal" labelledBy={titleId} className="max-w-md">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          onSave(note);
        }}
      >
        <LayerHeader title="Add note" titleId={titleId} onClose={onClose} />
        <div className="px-4 pb-4">
          <blockquote className="mb-3 border-l-2 border-tint/50 pl-2.5 text-footnote italic text-label-2">
            {quote.slice(0, 240)}
          </blockquote>
          <textarea
            autoFocus
            rows={4}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="What struck you about this?"
            aria-label="Note"
            className="w-full resize-none rounded-md bg-fill-3 p-3 text-subhead text-label outline-none placeholder:text-label-3"
          />
          <div className="mt-3 flex justify-end gap-2">
            <Button variant="plain" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" variant="filled" feedback="success">
              Save note
            </Button>
          </div>
        </div>
      </form>
    </Layer>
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

/**
 * Actions for an existing highlight, opened by tapping it.
 *
 * It grows out of the point that was tapped, so the connection between the
 * highlight and its controls is spatial. Recolouring applies immediately and
 * keeps the popover open — it is reversible and you may want to compare.
 * Removal closes it, because there is nothing left to act on.
 */
function HighlightPopover({
  state,
  onRecolor,
  onRemove,
  onClose,
}: {
  state: { annotation: AnnotationResponse; x: number; y: number } | null;
  onRecolor: (color: HighlightColor) => void;
  onRemove: () => void;
  onClose: () => void;
}): React.ReactElement {
  const WIDTH = 250;
  const margin = 8;
  const left = state ? Math.max(margin, Math.min(state.x - WIDTH / 2, window.innerWidth - WIDTH - margin)) : 0;
  const below = state ? state.y + 14 : 0;
  const flipAbove = state ? below + 130 > window.innerHeight : false;

  return (
    <Layer
      open={state !== null}
      onClose={onClose}
      kind="popover"
      backdrop="catch"
      label="Highlight actions"
      transformOrigin={flipAbove ? 'center bottom' : 'center top'}
      surfaceStyle={{
        position: 'absolute',
        left,
        width: WIDTH,
        ...(flipAbove ? { bottom: window.innerHeight - (state?.y ?? 0) + 14 } : { top: below }),
      }}
      className="p-2"
    >
      <div className="flex items-center justify-between gap-1 px-0.5 pb-1.5" role="radiogroup" aria-label="Highlight colour">
        {(Object.keys(HIGHLIGHT_COLORS) as HighlightColor[]).map((color) => {
          const selected = state?.annotation.color === color;
          return (
            <button
              key={color}
              role="radio"
              aria-checked={selected}
              aria-label={`Change to ${color}`}
              onClick={() => onRecolor(color)}
              className="flex h-8 w-8 items-center justify-center rounded-full transition-transform hover:scale-110 active:scale-95"
            >
              <span
                className={cn(
                  'block h-5 w-5 rounded-full',
                  selected
                    ? 'shadow-[0_0_0_2px_rgb(var(--c-tint))]'
                    : 'shadow-[inset_0_0_0_1px_rgb(0_0_0/0.12)]'
                )}
                style={{ background: HIGHLIGHT_COLORS[color] }}
              />
            </button>
          );
        })}
      </div>

      {state?.annotation.note ? (
        <p className="mb-1 max-h-20 overflow-y-auto px-1.5 text-caption text-label-2" data-scroll>
          {state.annotation.note}
        </p>
      ) : null}

      <button
        type="button"
        onClick={onRemove}
        className="flex min-h-touch w-full items-center gap-2.5 rounded-md px-2 text-left text-subhead text-danger transition-colors hover:bg-danger/10"
      >
        <Icon name="trash" size={17} />
        Remove highlight
      </button>
    </Layer>
  );
}

/** Position a popover under its trigger so it grows out of the button. */
function useAnchorRect(open: boolean, anchor: React.RefObject<HTMLElement>): DOMRect | null {
  const [rect, setRect] = useState<DOMRect | null>(null);
  useEffect(() => {
    if (!open) return;
    const measure = (): void => setRect(anchor.current?.getBoundingClientRect() ?? null);
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [open, anchor]);
  return rect;
}

function AaPopover({
  open,
  anchor,
  prefs,
  onChange,
  onClose,
}: {
  open: boolean;
  anchor: React.RefObject<HTMLElement>;
  prefs: ReaderPrefs;
  onChange: (p: ReaderPrefs) => void;
  onClose: () => void;
}): React.ReactElement {
  const rect = useAnchorRect(open, anchor);
  const set = (patch: Partial<ReaderPrefs>): void => onChange({ ...prefs, ...patch });

  return (
    <Layer
      open={open}
      onClose={onClose}
      kind="popover"
      backdrop="catch"
      label="Reading preferences"
      transformOrigin="top right"
      surfaceStyle={{
        position: 'absolute',
        top: (rect?.bottom ?? 0) + 6,
        right: Math.max(8, window.innerWidth - (rect?.right ?? 0)),
        width: 'min(19rem, calc(100vw - 1rem))',
      }}
      className="p-3"
    >
      {/* Each swatch is the theme it selects — the control shows its result
          rather than describing it. */}
      <div className="mb-3 grid grid-cols-4 gap-1.5" role="radiogroup" aria-label="Reading theme">
        {(Object.keys(READER_THEMES) as Array<ReaderPrefs['theme']>).map((t) => {
          const themeStyle = READER_THEMES[t];
          const selected = prefs.theme === t;
          return (
            <button
              key={t}
              role="radio"
              aria-checked={selected}
              onClick={() => set({ theme: t })}
              style={{ background: themeStyle.bg, color: themeStyle.fg }}
              className={cn(
                'flex h-12 items-center justify-center rounded-md font-serif text-callout transition-shadow',
                selected
                  ? 'shadow-[0_0_0_2px_rgb(var(--c-tint))]'
                  : 'shadow-[inset_0_0_0_1px_var(--separator)] hover:shadow-[inset_0_0_0_1px_var(--label-3)]'
              )}
            >
              <span className="sr-only">{THEME_LABELS[t]}</span>
              <span aria-hidden>Aa</span>
            </button>
          );
        })}
      </div>

      <SegmentedControl
        className="mb-3 w-full [&>button]:flex-1"
        label="Typeface"
        value={prefs.fontFamily}
        onChange={(v) => set({ fontFamily: v })}
        options={[
          { value: 'serif', label: 'Serif' },
          { value: 'sans', label: 'Sans' },
        ]}
      />

      <Stepper
        label="Text size"
        value={`${prefs.fontSize}px`}
        onDecrease={() => set({ fontSize: Math.max(14, prefs.fontSize - 1) })}
        onIncrease={() => set({ fontSize: Math.min(28, prefs.fontSize + 1) })}
        canDecrease={prefs.fontSize > 14}
        canIncrease={prefs.fontSize < 28}
      />

      <SliderRow
        label="Line spacing"
        value={prefs.lineSpacing.toFixed(1)}
        min={1.2}
        max={2.2}
        step={0.1}
        current={prefs.lineSpacing}
        onChange={(v) => set({ lineSpacing: v })}
      />

      <SliderRow
        label="Line width"
        value={`${prefs.measure} ch`}
        min={45}
        max={90}
        step={1}
        current={prefs.measure}
        onChange={(v) => set({ measure: v })}
      />
    </Layer>
  );
}

/** Discrete values get a stepper; a slider would imply finer control than exists. */
function Stepper({
  label,
  value,
  onDecrease,
  onIncrease,
  canDecrease,
  canIncrease,
}: {
  label: string;
  value: string;
  onDecrease: () => void;
  onIncrease: () => void;
  canDecrease: boolean;
  canIncrease: boolean;
}): React.ReactElement {
  return (
    <div className="mb-3 flex items-center justify-between gap-3">
      <span className="text-footnote text-label-2">{label}</span>
      <div className="flex items-center gap-2">
        <span className="w-12 text-right text-footnote tabular-nums text-label-3">{value}</span>
        <div className="flex overflow-hidden rounded-md bg-fill-3">
          <button
            type="button"
            aria-label={`Decrease ${label.toLowerCase()}`}
            onClick={onDecrease}
            disabled={!canDecrease}
            className="flex h-9 w-11 items-center justify-center text-label transition-colors hover:bg-fill-2 disabled:opacity-30"
          >
            <Icon name="minus" size={16} strokeWidth={2} />
          </button>
          <span className="w-px bg-separator" aria-hidden />
          <button
            type="button"
            aria-label={`Increase ${label.toLowerCase()}`}
            onClick={onIncrease}
            disabled={!canIncrease}
            className="flex h-9 w-11 items-center justify-center text-label transition-colors hover:bg-fill-2 disabled:opacity-30"
          >
            <Icon name="plus" size={16} strokeWidth={2} />
          </button>
        </div>
      </div>
    </div>
  );
}

function SliderRow({
  label,
  value,
  min,
  max,
  step,
  current,
  onChange,
}: {
  label: string;
  value: string;
  min: number;
  max: number;
  step: number;
  current: number;
  onChange: (value: number) => void;
}): React.ReactElement {
  const id = React.useId();
  return (
    <div className="mb-3 last:mb-0">
      <div className="flex items-center justify-between">
        <label htmlFor={id} className="text-footnote text-label-2">
          {label}
        </label>
        <span className="text-footnote tabular-nums text-label-3">{value}</span>
      </div>
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={step}
        value={current}
        onChange={(e) => onChange(Number(e.target.value))}
        className="mt-1.5 h-touch w-full cursor-pointer bg-transparent"
      />
    </div>
  );
}

function MoreMenu({
  open,
  anchor,
  url,
  onDelete,
  onClose,
}: {
  open: boolean;
  anchor: React.RefObject<HTMLElement>;
  url: string;
  onDelete: () => void;
  onClose: () => void;
}): React.ReactElement {
  const rect = useAnchorRect(open, anchor);
  return (
    <Layer
      open={open}
      onClose={onClose}
      kind="popover"
      backdrop="catch"
      role="dialog"
      label="More actions"
      transformOrigin="top right"
      surfaceStyle={{
        position: 'absolute',
        top: (rect?.bottom ?? 0) + 6,
        right: Math.max(8, window.innerWidth - (rect?.right ?? 0)),
        width: 'min(15rem, calc(100vw - 1rem))',
      }}
      className="p-1.5"
    >
      <a
        href={url}
        target="_blank"
        rel="noopener noreferrer"
        onClick={onClose}
        className="flex min-h-touch items-center gap-2.5 rounded-md px-2.5 text-subhead text-label transition-colors hover:bg-fill-3"
      >
        <span className="text-label-3">
          <Icon name="external" size={18} />
        </span>
        Open original
      </a>
      <button
        type="button"
        onClick={() => void navigator.clipboard.writeText(url)}
        className="flex min-h-touch w-full items-center gap-2.5 rounded-md px-2.5 text-left text-subhead text-label transition-colors hover:bg-fill-3"
      >
        <span className="text-label-3">
          <Icon name="link" size={18} />
        </span>
        Copy link
      </button>
      <div className="my-1 h-px bg-separator" aria-hidden />
      {/* Destructive actions live one level down and are coloured, not
          shouted — they should be findable, not easy to hit by accident. */}
      <button
        type="button"
        onClick={onDelete}
        className="flex min-h-touch w-full items-center gap-2.5 rounded-md px-2.5 text-left text-subhead text-danger transition-colors hover:bg-danger/10"
      >
        <Icon name="trash" size={18} />
        Delete item
      </button>
    </Layer>
  );
}
