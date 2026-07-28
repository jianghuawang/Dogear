import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from '@tanstack/react-router';
import type { ItemSummary } from '@dogear/shared';
import { SPRING, nearestSnapPoint, project, rubberband, useDrag, useSpring } from '../lib/motion';
import { EDGE_SWIPE_ZONE } from '../lib/use-page-swipe';
import { haptic } from '../lib/haptics';
import { Icon } from './ui/Icon';
import { cn, readTimeMinutes, timeAgo } from '../util';

/**
 * A library row.
 *
 * Swipe actions replace the delete button that used to sit permanently in
 * every row: the destructive control no longer competes with the title for
 * attention, and archive — by far the most common action — becomes a flick.
 *
 * The row tracks the finger 1:1, resists past the last action, and lands on
 * the snap point nearest to where the flick was *going*, not where it
 * stopped. Everything remains reachable without a pointer: the row's actions
 * are also plain buttons, revealed on hover/focus, and the library's j/k
 * bindings still drive archive, favourite and delete from the keyboard.
 */

const ACTION_WIDTH = 76;
const OPEN_LEFT = -ACTION_WIDTH * 2; // archive + delete
const OPEN_RIGHT = ACTION_WIDTH; // favourite
const SNAP_POINTS = [OPEN_LEFT, 0, OPEN_RIGHT];

/** Only one row stays open at a time, the way a native list behaves. */
let closeOtherRow: (() => void) | null = null;

export function ItemRow({
  item,
  selected,
  onDelete,
  onArchive,
  onFavorite,
}: {
  item: ItemSummary;
  selected: boolean;
  onDelete: (item: ItemSummary) => void;
  onArchive: (item: ItemSummary) => void;
  onFavorite: (item: ItemSummary) => void;
}): React.ReactElement {
  const source = item.type === 'thread' ? `@${item.authorHandle ?? ''}` : (item.siteName ?? new URL(item.url).hostname);
  const foregroundRef = useRef<HTMLDivElement>(null);
  const rowRef = useRef<HTMLDivElement>(null);
  const draggedRef = useRef(false);
  const openRef = useRef(false);
  // Mirrored into state so the swipe actions can leave the tab order while
  // they are hidden behind the row.
  const [actionsOpen, setActionsOpen] = useState(false);

  const x = useSpring(0, SPRING.sheet, (value) => {
    const node = foregroundRef.current;
    if (node) node.style.transform = `translate3d(${value}px, 0, 0)`;
  });

  const close = useCallback(() => {
    openRef.current = false;
    setActionsOpen(false);
    x.current.set(0);
  }, [x]);

  useEffect(() => () => {
    if (closeOtherRow === close) closeOtherRow = null;
  }, [close]);

  const openTo = useCallback(
    (target: number, velocity: number) => {
      if (target !== 0) {
        if (closeOtherRow && closeOtherRow !== close) closeOtherRow();
        closeOtherRow = close;
        openRef.current = true;
        setActionsOpen(true);
      } else {
        openRef.current = false;
        setActionsOpen(false);
      }
      x.current.set(target, { velocity, config: SPRING.flick });
    },
    [close, x]
  );

  const commit = useCallback(
    (action: 'archive' | 'favorite', velocity: number) => {
      haptic('impact');
      // Send the row out the way it was thrown, then let the list settle.
      x.current.set(0, { velocity, config: SPRING.flick });
      openRef.current = false;
      setActionsOpen(false);
      if (action === 'archive') onArchive(item);
      else onFavorite(item);
    },
    [item, onArchive, onFavorite, x]
  );

  const drag = useDrag({
    axis: 'x',
    threshold: 12,
    ignore: '[data-row-action]',
    // The screen edges belong to page navigation, so a swipe that starts
    // there is not a row swipe.
    canStart: (event) =>
      event.clientX > EDGE_SWIPE_ZONE && event.clientX < window.innerWidth - EDGE_SWIPE_ZONE,
    onStart: () => {
      draggedRef.current = true;
      x.current.stop();
      if (closeOtherRow && closeOtherRow !== close) closeOtherRow();
    },
    onMove: (state) => {
      const start = openRef.current ? x.current.value : 0;
      const raw = start + state.dx;
      const width = rowRef.current?.offsetWidth ?? 320;
      // Past the last action there is resistance, never a wall.
      let next = raw;
      if (raw < OPEN_LEFT) next = OPEN_LEFT - rubberband(OPEN_LEFT - raw, width);
      else if (raw > OPEN_RIGHT) next = OPEN_RIGHT + rubberband(raw - OPEN_RIGHT, width);
      x.current.jump(next);
    },
    onEnd: (state) => {
      const width = rowRef.current?.offsetWidth ?? 320;
      const current = x.current.value;
      const projected = current + project(state.vx);

      // A decisive swipe runs the action outright instead of parking the row.
      if (projected < -width * 0.55) {
        commit('archive', state.vx);
        return;
      }
      if (projected > width * 0.55) {
        commit('favorite', state.vx);
        return;
      }
      const target = nearestSnapPoint(projected, SNAP_POINTS);
      if (target !== 0) haptic('select');
      openTo(target, state.vx);
    },
  });

  return (
    <div
      ref={rowRef}
      data-item-row={item.id}
      className={cn(
        'group relative overflow-hidden bg-bg transition-colors',
        selected && 'bg-tint/[0.07]'
      )}
      style={{ touchAction: 'pan-y' }}
    >
      {/* Behind the row: revealed by the swipe, and clickable once open. While
          hidden they leave the tab order — the hover cluster below is the
          keyboard- and pointer-reachable path. */}
      <div className="absolute inset-y-0 left-0 flex" aria-hidden={!actionsOpen}>
        <RowAction
          label={item.favorite ? 'Remove from favorites' : 'Add to favorites'}
          tone="tint"
          icon={item.favorite ? 'star.fill' : 'star'}
          hidden={!actionsOpen}
          onClick={() => {
            close();
            onFavorite(item);
          }}
        />
      </div>
      <div className="absolute inset-y-0 right-0 flex" aria-hidden={!actionsOpen}>
        <RowAction
          label={item.archived ? 'Move to inbox' : 'Archive'}
          tone="neutral"
          icon="archive"
          hidden={!actionsOpen}
          onClick={() => {
            close();
            onArchive(item);
          }}
        />
        <RowAction
          label={`Delete ${item.title}`}
          tone="danger"
          icon="trash"
          hidden={!actionsOpen}
          onClick={() => {
            close();
            onDelete(item);
          }}
        />
      </div>

      <div ref={foregroundRef} className="relative bg-bg" {...drag}>
        <Link
          to="/read/$itemId"
          params={{ itemId: String(item.id) }}
          aria-current={selected ? 'true' : undefined}
          onClickCapture={(event) => {
            // A swipe must never navigate. Consume the click that follows it.
            if (draggedRef.current || openRef.current) {
              event.preventDefault();
              event.stopPropagation();
              if (openRef.current) close();
            }
            draggedRef.current = false;
          }}
          // Space for the hover actions is reserved rather than revealed, so
          // nothing reflows when the pointer enters the row.
          className="flex min-w-0 gap-3 px-4 py-3 transition-colors hover:bg-fill-4 active:bg-fill-3 md:pr-32"
        >
          <Thumbnail item={item} />

          <div className="min-w-0 flex-1">
            <div className="flex items-start gap-2">
              <h3 className="min-w-0 flex-1 text-subhead font-550 text-label [overflow-wrap:anywhere] line-clamp-2">
                {item.title}
              </h3>
              {item.favorite ? (
                <span className="mt-0.5 shrink-0 text-tint" aria-label="Favorite">
                  <Icon name="star.fill" size={13} />
                </span>
              ) : null}
            </div>

            <p className="mt-1 flex flex-wrap items-center gap-x-1.5 text-caption text-label-3">
              <span className="max-w-[12rem] truncate">{source}</span>
              <Dot />
              <span>{timeAgo(item.savedAt)}</span>
              <Dot />
              <span>{readTimeMinutes(item.wordCount)} min read</span>
            </p>

            {item.tags.length > 0 ? (
              <p className="mt-1.5 flex flex-wrap gap-1">
                {item.tags.map((t) => (
                  <span key={t} className="rounded-full bg-fill-3 px-2 py-0.5 text-caption-2 text-label-2">
                    {t}
                  </span>
                ))}
              </p>
            ) : null}

            {item.progressPercent > 0 ? (
              <div className="mt-2 flex items-center gap-2">
                <div className="h-[3px] flex-1 overflow-hidden rounded-full bg-fill-2" aria-hidden>
                  <div className="h-full rounded-full bg-tint" style={{ width: `${item.progressPercent}%` }} />
                </div>
                <span className="text-caption-2 tabular-nums text-label-3">
                  {Math.round(item.progressPercent)}%
                </span>
              </div>
            ) : null}
          </div>
        </Link>

        {/*
          Swipe is the right gesture on touch, but it is invisible with a
          mouse — the previous always-on delete button was at least findable.
          This cluster restores that: hidden until the row is hovered or
          something inside it takes focus, so the destructive control never
          competes with the title for attention, but is never more than a
          hover away. Same three actions as the swipe, in the same order.
        */}
        <div
          className={cn(
            'absolute inset-y-0 right-0 flex items-center gap-0.5 pr-2',
            // The row reserves this space at md+ (see the link's padding), so
            // the cluster needs no backdrop — a gradient here would paint over
            // the row's hover wash and read as a smear.
            'opacity-0 transition-opacity duration-150',
            'pointer-events-none md:group-hover:pointer-events-auto group-focus-within:pointer-events-auto',
            'md:group-hover:opacity-100 group-focus-within:opacity-100'
          )}
        >
          <HoverAction
            label={item.favorite ? `Remove ${item.title} from favorites` : `Add ${item.title} to favorites`}
            icon={item.favorite ? 'star.fill' : 'star'}
            active={item.favorite}
            onClick={() => onFavorite(item)}
          />
          <HoverAction
            label={item.archived ? `Move ${item.title} to inbox` : `Archive ${item.title}`}
            icon="archive"
            onClick={() => onArchive(item)}
          />
          <HoverAction label={`Delete ${item.title}`} icon="trash" danger onClick={() => onDelete(item)} />
        </div>
      </div>
    </div>
  );
}

function HoverAction({
  label,
  icon,
  active,
  danger,
  onClick,
}: {
  label: string;
  icon: Parameters<typeof Icon>[0]['name'];
  active?: boolean;
  danger?: boolean;
  onClick: () => void;
}): React.ReactElement {
  return (
    <button
      type="button"
      data-row-action
      data-row-action-kind="hover"
      aria-label={label}
      title={label}
      onClick={(event) => {
        // The row is a link; an action inside it must not navigate.
        event.preventDefault();
        event.stopPropagation();
        onClick();
      }}
      className={cn(
        'inline-flex h-9 w-9 items-center justify-center rounded-md transition-colors',
        danger
          ? 'text-label-3 hover:bg-danger/12 hover:text-danger'
          : active
            ? 'text-tint hover:bg-fill-2'
            : 'text-label-3 hover:bg-fill-2 hover:text-label'
      )}
    >
      <Icon name={icon} size={17} />
    </button>
  );
}

function Dot(): React.ReactElement {
  return (
    <span aria-hidden className="text-label-4">
      ·
    </span>
  );
}

function Thumbnail({ item }: { item: ItemSummary }): React.ReactElement {
  return (
    <div className="hidden h-14 w-14 shrink-0 overflow-hidden rounded-md bg-fill-3 sm:block">
      {item.leadImageUrl ? (
        <img src={item.leadImageUrl} alt="" className="h-full w-full object-cover" loading="lazy" />
      ) : (
        <div className="flex h-full w-full items-center justify-center text-label-3" aria-hidden>
          <Icon name={item.type === 'thread' ? 'thread' : 'document'} size={22} />
        </div>
      )}
    </div>
  );
}

function RowAction({
  label,
  icon,
  tone,
  hidden,
  onClick,
}: {
  label: string;
  icon: Parameters<typeof Icon>[0]['name'];
  tone: 'tint' | 'neutral' | 'danger';
  hidden: boolean;
  onClick: () => void;
}): React.ReactElement {
  return (
    <button
      type="button"
      data-row-action
      data-row-action-kind="swipe"
      aria-label={label}
      title={label}
      onClick={onClick}
      tabIndex={hidden ? -1 : 0}
      style={{ width: ACTION_WIDTH }}
      className={cn(
        'flex h-full flex-col items-center justify-center gap-1 text-caption-2 font-550 text-white',
        tone === 'tint' && 'bg-tint',
        tone === 'neutral' && 'bg-label-3',
        tone === 'danger' && 'bg-danger'
      )}
    >
      <Icon name={icon} size={20} />
    </button>
  );
}
