import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { AnnotationAnchor, HighlightColor } from '@dogear/shared';
import { buildTextQuote } from '@dogear/shared';
import { rangeToCpOffsets } from '../lib/dom-anchors';

/**
 * Floating selection toolbar (requirement 10): five highlight colors, Note,
 * Quote Card, Translate, Copy. Stays inside the viewport, follows the
 * selection on scroll/resize, dismisses on Escape/click-away/collapse.
 */

export const HIGHLIGHT_COLORS: Record<HighlightColor, string> = {
  yellow: '#fde047',
  green: '#86efac',
  blue: '#93c5fd',
  pink: '#f9a8d4',
  purple: '#d8b4fe',
};

export interface SelectionInfo {
  anchor: AnnotationAnchor;
  text: string;
}

interface Props {
  /** Article content container (textQuote anchors) — or null for threads. */
  articleContainer: HTMLElement | null;
  /** For threads: resolve the selection to a tweet element. */
  resolveTweetSelection?: (range: Range) => { tweetId: string; container: HTMLElement } | null;
  onHighlight(sel: SelectionInfo, color: HighlightColor): void;
  onNote(sel: SelectionInfo): void;
  onQuoteCard?(sel: SelectionInfo): void;
  onTranslate?(sel: SelectionInfo): void;
}

interface ToolbarState {
  sel: SelectionInfo;
  rect: DOMRect;
}

function anchorFromSelection(props: Props, range: Range): SelectionInfo | null {
  const text = range.toString();
  if (!text.trim()) return null;

  if (props.articleContainer && props.articleContainer.contains(range.commonAncestorContainer)) {
    const offsets = rangeToCpOffsets(props.articleContainer, range);
    if (!offsets) return null;
    const fullText = props.articleContainer.textContent ?? '';
    const quote = buildTextQuote(fullText, offsets.start, offsets.end);
    return { anchor: { kind: 'textQuote', ...quote }, text };
  }

  const tweetHit = props.resolveTweetSelection?.(range);
  if (tweetHit) {
    const offsets = rangeToCpOffsets(tweetHit.container, range);
    if (!offsets || offsets.end <= offsets.start) return null;
    return {
      anchor: { kind: 'tweetOffset', tweetId: tweetHit.tweetId, start: offsets.start, end: offsets.end, exact: text },
      text,
    };
  }
  return null;
}

export function SelectionToolbar(props: Props): React.ReactElement | null {
  const [state, setState] = useState<ToolbarState | null>(null);
  const toolbarRef = useRef<HTMLDivElement>(null);

  const refresh = useCallback(() => {
    const selection = window.getSelection();
    if (!selection || selection.isCollapsed || selection.rangeCount === 0) {
      setState(null);
      return;
    }
    const range = selection.getRangeAt(0);
    const info = anchorFromSelection(props, range);
    if (!info) {
      setState(null);
      return;
    }
    setState({ sel: info, rect: range.getBoundingClientRect() });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.articleContainer, props.resolveTweetSelection]);

  useEffect(() => {
    const onSelChange = () => {
      // Defer so the selection has settled (touch selection included).
      setTimeout(refresh, 120);
    };
    const onScrollOrResize = () => refresh();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setState(null);
    };
    const onPointerDown = (e: PointerEvent) => {
      if (toolbarRef.current?.contains(e.target as Node)) return;
      // click-away with no new selection dismisses (selectionchange follows)
    };
    document.addEventListener('selectionchange', onSelChange);
    window.addEventListener('scroll', onScrollOrResize, { passive: true });
    window.addEventListener('resize', onScrollOrResize);
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onPointerDown);
    return () => {
      document.removeEventListener('selectionchange', onSelChange);
      window.removeEventListener('scroll', onScrollOrResize);
      window.removeEventListener('resize', onScrollOrResize);
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onPointerDown);
    };
  }, [refresh]);

  if (!state) return null;

  const TOOLBAR_W = 300;
  const TOOLBAR_H = 44;
  const margin = 8;
  let left = state.rect.left + state.rect.width / 2 - TOOLBAR_W / 2;
  left = Math.max(margin, Math.min(left, window.innerWidth - TOOLBAR_W - margin));
  let top = state.rect.top - TOOLBAR_H - margin;
  if (top < margin) top = state.rect.bottom + margin; // keep inside viewport

  const act = (fn: () => void) => {
    fn();
    window.getSelection()?.removeAllRanges();
    setState(null);
  };

  return (
    <div
      ref={toolbarRef}
      role="toolbar"
      aria-label="Selection actions"
      style={{ position: 'fixed', left, top, width: TOOLBAR_W, zIndex: 40 }}
      className="flex items-center gap-1 rounded-xl border border-stone-300 bg-white px-2 py-1.5 shadow-xl dark:border-stone-600 dark:bg-stone-900"
    >
      {(Object.keys(HIGHLIGHT_COLORS) as HighlightColor[]).map((color) => (
        <button
          key={color}
          type="button"
          aria-label={`Highlight ${color}`}
          onClick={() => act(() => props.onHighlight(state.sel, color))}
          className="h-6 w-6 rounded-full border border-black/10 transition-transform hover:scale-110 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-500"
          style={{ background: HIGHLIGHT_COLORS[color] }}
        />
      ))}
      <span className="mx-1 h-5 w-px bg-stone-200 dark:bg-stone-700" aria-hidden />
      <button type="button" onClick={() => act(() => props.onNote(state.sel))} className="rounded px-1.5 py-0.5 text-xs font-medium text-stone-600 hover:bg-stone-100 dark:text-stone-300 dark:hover:bg-stone-800">
        Note
      </button>
      {props.onQuoteCard ? (
        <button type="button" onClick={() => act(() => props.onQuoteCard!(state.sel))} className="rounded px-1.5 py-0.5 text-xs font-medium text-stone-600 hover:bg-stone-100 dark:text-stone-300 dark:hover:bg-stone-800">
          Quote
        </button>
      ) : null}
      {props.onTranslate ? (
        <button type="button" onClick={() => act(() => props.onTranslate!(state.sel))} className="rounded px-1.5 py-0.5 text-xs font-medium text-stone-600 hover:bg-stone-100 dark:text-stone-300 dark:hover:bg-stone-800">
          Translate
        </button>
      ) : null}
      <button
        type="button"
        onClick={() => act(() => void navigator.clipboard.writeText(state.sel.text))}
        className="rounded px-1.5 py-0.5 text-xs font-medium text-stone-600 hover:bg-stone-100 dark:text-stone-300 dark:hover:bg-stone-800"
      >
        Copy
      </button>
    </div>
  );
}
