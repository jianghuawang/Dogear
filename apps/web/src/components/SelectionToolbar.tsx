import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { AnnotationAnchor, HighlightColor } from '@dogear/shared';
import { buildTextQuote } from '@dogear/shared';
import { rangeToCpOffsets } from '../lib/dom-anchors';
import { SPRING, usePresence } from '../lib/motion';
import { haptic } from '../lib/haptics';
import { Icon } from './ui/Icon';

/**
 * The floating toolbar over a text selection.
 *
 * It grows out of the selection rather than fading in on top of it, so the
 * connection between what you highlighted and what you can do to it is
 * spatial rather than something you have to work out. It follows the
 * selection on scroll, stays inside the viewport, and leaves the same way it
 * arrived.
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

const TOOLBAR_W = 322;
const TOOLBAR_H = 46;
const MARGIN = 8;

export function SelectionToolbar(props: Props): React.ReactElement | null {
  const [state, setState] = useState<ToolbarState | null>(null);
  const toolbarRef = useRef<HTMLDivElement>(null);

  const { rendered } = usePresence(
    state !== null,
    (p) => {
      const node = toolbarRef.current;
      if (!node) return;
      const clamped = Math.max(0, Math.min(1, p));
      node.style.opacity = String(clamped);
      // Rises slightly as it grows, hinting toward the selection it serves.
      node.style.transform = `translateY(${(1 - clamped) * 6}px) scale(${0.9 + 0.1 * clamped})`;
    },
    { enter: SPRING.snappy }
  );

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
  }, [props.articleContainer, props.resolveTweetSelection]);

  useEffect(() => {
    const onSelChange = (): void => {
      // Defer so the selection has settled (touch selection included).
      setTimeout(refresh, 120);
    };
    const onScrollOrResize = (): void => refresh();
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') setState(null);
    };
    document.addEventListener('selectionchange', onSelChange);
    // Capture phase so the reader's own scroll container is heard too.
    window.addEventListener('scroll', onScrollOrResize, { passive: true, capture: true });
    window.addEventListener('resize', onScrollOrResize);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('selectionchange', onSelChange);
      window.removeEventListener('scroll', onScrollOrResize, { capture: true });
      window.removeEventListener('resize', onScrollOrResize);
      document.removeEventListener('keydown', onKey);
    };
  }, [refresh]);

  if (!rendered) return null;

  const rect = state?.rect;
  let left = (rect?.left ?? 0) + (rect?.width ?? 0) / 2 - TOOLBAR_W / 2;
  left = Math.max(MARGIN, Math.min(left, window.innerWidth - TOOLBAR_W - MARGIN));
  let top = (rect?.top ?? 0) - TOOLBAR_H - MARGIN;
  let originY = 'bottom';
  if (top < MARGIN) {
    top = (rect?.bottom ?? 0) + MARGIN; // flip below rather than clip
    originY = 'top';
  }

  const act = (fn: () => void) => (): void => {
    haptic('select');
    fn();
    window.getSelection()?.removeAllRanges();
    setState(null);
  };

  const current = state?.sel;

  return (
    <div
      ref={toolbarRef}
      role="toolbar"
      aria-label="Selection actions"
      style={{
        position: 'fixed',
        left,
        top,
        width: TOOLBAR_W,
        zIndex: 40,
        opacity: 0,
        transformOrigin: `center ${originY}`,
      }}
      className="flex items-center gap-1 rounded-xl px-2 py-1.5 shadow-popover material-thick"
    >
      {(Object.keys(HIGHLIGHT_COLORS) as HighlightColor[]).map((color) => (
        <button
          key={color}
          type="button"
          aria-label={`Highlight ${color}`}
          title={`Highlight ${color}`}
          onClick={current ? act(() => props.onHighlight(current, color)) : undefined}
          className="flex h-8 w-8 items-center justify-center rounded-full transition-transform hover:scale-110 active:scale-95"
        >
          <span
            className="h-5 w-5 rounded-full shadow-[inset_0_0_0_1px_rgb(0_0_0/0.12)]"
            style={{ background: HIGHLIGHT_COLORS[color] }}
          />
        </button>
      ))}

      <span className="mx-0.5 h-5 w-px bg-separator" aria-hidden />

      <ToolbarAction icon="pencil" label="Add note" onClick={current ? act(() => props.onNote(current)) : undefined} />
      {props.onQuoteCard ? (
        <ToolbarAction
          icon="quote.fill"
          label="Create quote card"
          onClick={current ? act(() => props.onQuoteCard?.(current)) : undefined}
        />
      ) : null}
      {props.onTranslate ? (
        <ToolbarAction
          icon="globe"
          label="Translate selection"
          onClick={current ? act(() => props.onTranslate?.(current)) : undefined}
        />
      ) : null}
      <ToolbarAction
        icon="copy"
        label="Copy selection"
        onClick={current ? act(() => void navigator.clipboard.writeText(current.text)) : undefined}
      />
    </div>
  );
}

function ToolbarAction({
  icon,
  label,
  onClick,
}: {
  icon: Parameters<typeof Icon>[0]['name'];
  label: string;
  onClick: (() => void) | undefined;
}): React.ReactElement {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      className="flex h-8 w-8 items-center justify-center rounded-md text-label-2 transition-colors hover:bg-fill-2 hover:text-label"
    >
      <Icon name={icon} size={17} />
    </button>
  );
}
