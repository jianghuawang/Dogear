import React, { useCallback, useEffect, useId, useRef } from 'react';
import { createPortal } from 'react-dom';
import { SPRING, project, rubberband, useDrag, usePresence } from '../../lib/motion';
import { haptic } from '../../lib/haptics';
import { cn } from '../../util';

/**
 * Presented layers — modals, sheets, side panels and popovers.
 *
 * Three things every layer here gets right, which the previous plain
 * conditional renders did not:
 *
 *  1. It animates in and out along the *same* path. A sheet that rises from
 *     the bottom leaves through the bottom.
 *  2. It stays interruptible. Grabbing a sheet that is halfway through
 *     dismissing retargets the same spring — the surface follows your finger
 *     back up instead of finishing the dismiss and then reopening.
 *  3. Focus is trapped while it is open and restored to the trigger when it
 *     closes, and Escape always works.
 */

export type LayerKind = 'modal' | 'sheet' | 'panel' | 'popover';

const ENTER_SPRING = {
  modal: SPRING.ui,
  sheet: SPRING.sheet,
  panel: SPRING.sheet,
  popover: SPRING.snappy,
} as const;

/* ------------------------------------------------------------ focus trap */

function focusableWithin(container: HTMLElement): HTMLElement[] {
  const selector =
    'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';
  return Array.from(container.querySelectorAll<HTMLElement>(selector)).filter(
    (el) => el.offsetParent !== null || el === document.activeElement
  );
}

function useFocusTrap(
  active: boolean,
  containerRef: React.RefObject<HTMLElement>,
  autoFocus: boolean,
  returnFocusRef?: React.RefObject<HTMLElement>
): void {
  useEffect(() => {
    if (!active) return;
    const previous = document.activeElement as HTMLElement | null;
    const container = containerRef.current;
    if (container && autoFocus) {
      // Focus the surface itself, not its first control. Screen readers still
      // announce the dialog and Tab still lands on the first control, but a
      // navigation drawer no longer opens with a focus ring drawn around its
      // logo — which reads as an error rather than a starting point. A layer
      // that wants a specific control focused says so with `autoFocus` on it.
      const alreadyInside = container.contains(document.activeElement);
      if (!alreadyInside) container.focus({ preventScroll: true });
    }

    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Tab') return;
      const node = containerRef.current;
      if (!node) return;
      const focusable = focusableWithin(node);
      if (focusable.length === 0) {
        event.preventDefault();
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (!first || !last) return;
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('keydown', onKeyDown, true);

      // Returning focus to the trigger is what keeps keyboard users from
      // being dumped at the top of the document — but only when this layer
      // still *owns* focus. When one layer opens another (the reader's ⋯ menu
      // opening the delete confirmation), the first layer's exit animation
      // outlives the second layer's mount; restoring unconditionally would
      // yank focus out of the new dialog and pin it to a button that is
      // about to be removed, leaving Escape to drop focus onto <body>.
      const node = containerRef.current;
      const focused = document.activeElement as HTMLElement | null;
      const ownsFocus = !focused || focused === document.body || (node?.contains(focused) ?? false);
      if (!ownsFocus) return;

      // `returnFocusRef` wins when the control that opened this layer is
      // itself transient (a menu item), because that node will be gone.
      const target = returnFocusRef?.current ?? previous;
      if (target?.isConnected) target.focus({ preventScroll: true });
    };
  }, [active, containerRef, autoFocus, returnFocusRef]);
}

/* ------------------------------------------------------------ scroll lock */

let lockCount = 0;

function useScrollLock(active: boolean): void {
  useEffect(() => {
    if (!active) return;
    lockCount += 1;
    if (lockCount === 1) {
      const width = window.innerWidth - document.documentElement.clientWidth;
      document.body.style.overflow = 'hidden';
      // Compensating for the scrollbar stops the page shifting sideways as a
      // modal opens — a jump that reads as sloppiness.
      if (width > 0) document.body.style.paddingRight = `${width}px`;
    }
    return () => {
      lockCount -= 1;
      if (lockCount === 0) {
        document.body.style.overflow = '';
        document.body.style.paddingRight = '';
      }
    };
  }, [active]);
}

/* ------------------------------------------------------------------ layer */

export interface LayerProps {
  open: boolean;
  onClose: () => void;
  kind?: LayerKind;
  children: React.ReactNode;
  /** Accessible name; supply one of these two. */
  label?: string;
  labelledBy?: string;
  describedBy?: string;
  /**
   * How the layer treats what's behind it:
   *  - `dim`   a modal task — darken the page and trap interaction
   *  - `catch` invisible click-away, for light-dismiss popovers
   *  - `none`  a parallel panel that deliberately does not block the flow
   */
  backdrop?: 'dim' | 'catch' | 'none';
  /** Inline styles for the surface — popovers use this to sit on their trigger. */
  surfaceStyle?: React.CSSProperties;
  /** Refuse light dismiss — for destructive confirmations mid-flight. */
  dismissible?: boolean;
  /** `alertdialog` for destructive confirmations. */
  role?: 'dialog' | 'alertdialog';
  /** Which edge a `panel` lives on — and therefore which way it dismisses. */
  side?: 'left' | 'right';
  /** Anchor a popover to its trigger, so it scales out of the button. */
  transformOrigin?: string;
  className?: string;
  /** Extra classes for the positioning container. */
  containerClassName?: string;
  /** Skip auto-focusing the first control (search fields focus themselves). */
  autoFocus?: boolean;
  /** Drop the default surface styling when the caller supplies its own. */
  unstyled?: boolean;
  /**
   * Where focus should land on close. Set this when the control that opened
   * the layer is itself transient — a menu item that will be unmounted —
   * so keyboard users are not dropped onto the document body.
   */
  returnFocusRef?: React.RefObject<HTMLElement>;
}

export function Layer({
  open,
  onClose,
  kind = 'modal',
  children,
  label,
  labelledBy,
  describedBy,
  backdrop = 'dim',
  surfaceStyle,
  dismissible = true,
  role = 'dialog',
  side = 'right',
  transformOrigin,
  className,
  containerClassName,
  autoFocus = true,
  unstyled = false,
  returnFocusRef,
}: LayerProps): React.ReactElement | null {
  const scrimRef = useRef<HTMLDivElement>(null);
  const surfaceRef = useRef<HTMLDivElement>(null);
  const sizeRef = useRef(1);
  const draggingRef = useRef(false);
  /** +1 when the exit direction is down/right, −1 when it is left. */
  const exitSign = kind === 'panel' && side === 'left' ? -1 : 1;

  /** Paint one frame of the transition at progress `p` (0 closed, 1 open). */
  const apply = useCallback(
    (p: number) => {
      const clamped = Math.max(0, Math.min(1, p));
      if (scrimRef.current) scrimRef.current.style.opacity = String(clamped);

      const surface = surfaceRef.current;
      if (!surface) return;

      switch (kind) {
        case 'sheet':
          // Rises from and returns through the bottom edge.
          surface.style.transform = `translate3d(0, ${(1 - p) * 100}%, 0)`;
          surface.style.opacity = '1';
          break;
        case 'panel':
          surface.style.transform = `translate3d(${exitSign * (1 - p) * 100}%, 0, 0)`;
          surface.style.opacity = '1';
          break;
        case 'popover':
          // Grows out of its trigger rather than appearing at its centre.
          surface.style.transform = `scale(${0.86 + 0.14 * clamped})`;
          surface.style.opacity = String(clamped);
          break;
        default:
          surface.style.transform = `scale(${0.94 + 0.06 * clamped})`;
          surface.style.opacity = String(clamped);
      }
    },
    [kind, exitSign]
  );

  const { rendered, spring } = usePresence(open, apply, {
    enter: ENTER_SPRING[kind],
    exit: SPRING.ui,
  });

  useScrollLock(rendered && kind !== 'popover');
  useFocusTrap(rendered, surfaceRef, autoFocus, returnFocusRef);

  useEffect(() => {
    if (!rendered) return;
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape' && dismissible) {
        event.stopPropagation();
        onClose();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [rendered, dismissible, onClose]);

  /* --------------------------------------------------- drag to dismiss */

  const axis = kind === 'sheet' ? 'y' : 'x';

  const drag = useDrag({
    axis,
    threshold: 8,
    ignore: 'button,a,input,textarea,select,[data-no-drag]',
    onStart: () => {
      draggingRef.current = true;
      const surface = surfaceRef.current;
      sizeRef.current = Math.max(1, kind === 'sheet' ? surface?.offsetHeight ?? 1 : surface?.offsetWidth ?? 1);
      // Take the surface off the spring; from here it tracks the finger 1:1.
      spring.current.stop();
    },
    onMove: (state) => {
      const size = sizeRef.current;
      const delta = (kind === 'sheet' ? state.dy : state.dx) * exitSign;
      // Dragging toward the exit tracks 1:1; dragging the other way meets
      // progressive resistance instead of a dead stop.
      const travel = delta >= 0 ? delta : -rubberband(-delta, size);
      apply(1 - travel / size);
    },
    onEnd: (state) => {
      draggingRef.current = false;
      const size = sizeRef.current;
      const delta = (kind === 'sheet' ? state.dy : state.dx) * exitSign;
      const velocity = (kind === 'sheet' ? state.vy : state.vx) * exitSign;
      const progress = 1 - Math.max(0, delta) / size;

      // Decide from where the flick is *going*, not from where it stopped.
      const projected = delta + project(velocity);
      const shouldDismiss = projected > size * 0.4;

      spring.current.jump(progress);
      if (shouldDismiss) {
        haptic('impact');
        spring.current.set(0, { velocity: -velocity / size, config: SPRING.flick });
        onClose();
      } else {
        // Hand the release velocity straight to the spring so there is no
        // seam between the drag and the animation.
        spring.current.set(1, { velocity: -velocity / size, config: SPRING.sheet });
      }
    },
  });

  if (!rendered) return null;

  const surfaceBase = unstyled
    ? ''
    : kind === 'sheet'
      ? 'w-full max-w-lg rounded-t-sheet bg-surface shadow-modal pb-safe-b'
      : kind === 'panel'
        ? cn('h-full w-[min(22rem,88vw)] bg-surface shadow-panel', side === 'left' && 'rotate-0 [box-shadow:12px_0_40px_-12px_rgb(0_0_0/0.22)]')
        : kind === 'popover'
          ? 'rounded-lg bg-surface shadow-popover'
          : 'w-full max-w-sm rounded-xl bg-surface shadow-modal';

  const containerBase =
    kind === 'sheet'
      ? 'fixed inset-0 flex items-end justify-center'
      : kind === 'panel'
        ? cn('fixed inset-0 flex', side === 'left' ? 'justify-start' : 'justify-end')
        : kind === 'popover'
          ? 'fixed inset-0'
          : 'fixed inset-0 flex items-center justify-center p-4';

  const content = (
    <div className={cn(containerBase, 'z-modal', containerClassName)}>
      {backdrop === 'none' ? null : (
        <div
          ref={scrimRef}
          aria-hidden
          onPointerDown={() => dismissible && onClose()}
          className="absolute inset-0 z-0"
          style={{ background: backdrop === 'dim' ? 'var(--scrim)' : 'transparent', opacity: 0 }}
        />
      )}
      <div
        ref={surfaceRef}
        role={role}
        aria-modal={backdrop === 'dim' ? true : undefined}
        aria-label={label}
        aria-labelledby={labelledBy}
        aria-describedby={describedBy}
        tabIndex={-1}
        style={{ ...surfaceStyle, opacity: 0, transformOrigin, willChange: 'transform, opacity' }}
        className={cn('relative z-10 outline-none', surfaceBase, className)}
        {...(kind === 'sheet' || kind === 'panel' ? drag : {})}
      >
        {kind === 'sheet' ? (
          // A grabber both invites the drag and marks where it is safe to grab.
          <div className="flex justify-center pb-1 pt-2.5" aria-hidden>
            <span className="h-1 w-9 rounded-full bg-label-4" />
          </div>
        ) : null}
        {children}
      </div>
    </div>
  );

  return createPortal(content, document.body);
}

/**
 * A transient, non-blocking surface — a readout that appears next to what it
 * describes. Unlike `Layer` it never traps focus or locks scrolling, because
 * it is not a task the user has to finish or dismiss before continuing.
 */
export function Floating({
  open,
  children,
  style,
  className,
  transformOrigin = 'top left',
  role = 'status',
  label,
}: {
  open: boolean;
  children: React.ReactNode;
  style?: React.CSSProperties;
  className?: string;
  transformOrigin?: string;
  role?: string;
  label?: string;
}): React.ReactElement | null {
  const ref = useRef<HTMLDivElement>(null);
  const { rendered } = usePresence(
    open,
    (p) => {
      const node = ref.current;
      if (!node) return;
      const clamped = Math.max(0, Math.min(1, p));
      node.style.opacity = String(clamped);
      node.style.transform = `scale(${0.9 + 0.1 * clamped})`;
    },
    { enter: SPRING.snappy }
  );

  if (!rendered) return null;

  return createPortal(
    <div
      ref={ref}
      role={role}
      aria-label={label}
      style={{ ...style, opacity: 0, transformOrigin, willChange: 'transform, opacity' }}
      className={cn('fixed z-popover', className)}
    >
      {children}
    </div>,
    document.body
  );
}

/* --------------------------------------------------------- dialog pieces */

export function LayerHeader({
  title,
  onClose,
  titleId,
  trailing,
}: {
  title: string;
  onClose?: () => void;
  titleId?: string;
  trailing?: React.ReactNode;
}): React.ReactElement {
  return (
    <div className="flex items-center justify-between gap-3 px-4 pb-2 pt-3.5">
      <h2 id={titleId} className="text-headline text-label">
        {title}
      </h2>
      <div className="flex items-center gap-1">
        {trailing}
        {onClose ? (
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="-mr-2 inline-flex h-touch w-touch items-center justify-center rounded-full text-label-3 transition-colors hover:text-label"
          >
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden>
              <path d="M6.6 6.6 17.4 17.4M17.4 6.6 6.6 17.4" />
            </svg>
          </button>
        ) : null}
      </div>
    </div>
  );
}

/** Stable ids for wiring aria-labelledby / aria-describedby. */
export function useDialogIds(): { titleId: string; descriptionId: string } {
  const titleId = useId();
  const descriptionId = useId();
  return { titleId, descriptionId };
}
