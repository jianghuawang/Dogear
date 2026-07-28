import React, { useCallback, useEffect, useLayoutEffect, useRef } from 'react';
import { SPRING, useSpring } from '../../lib/motion';
import { haptic } from '../../lib/haptics';
import { cn } from '../../util';

/**
 * Interactive primitives.
 *
 * The rule they all share: feedback happens on pointer-*down*, never on
 * release. Waiting for a click to show that a control was touched is the
 * single fastest way to make an interface feel dead.
 */

/* ------------------------------------------------------------ press feel */

interface PressOptions {
  /** How far the surface gives under the finger. Larger controls move less. */
  scale?: number;
  disabled?: boolean;
}

interface PressFeedback<T extends HTMLElement> {
  ref: React.RefObject<T>;
  pressProps: {
    onPointerDown: (event: React.PointerEvent) => void;
    onPointerUp: () => void;
    onPointerCancel: () => void;
    onPointerLeave: () => void;
    'data-pressable': string;
  };
}

/**
 * Spreadable press feedback for any element — buttons, links, list rows.
 * The spring means a rapid tap-tap-tap never queues up or jumps: each press
 * retargets from wherever the scale currently is.
 */
export function usePressFeedback<T extends HTMLElement>(options: PressOptions = {}): PressFeedback<T> {
  const { scale = 0.97, disabled = false } = options;
  const ref = useRef<T>(null);
  const spring = useSpring(1, SPRING.snappy, (value) => {
    const node = ref.current;
    if (node) node.style.transform = value === 1 ? '' : `scale(${value})`;
  });

  const release = useCallback(() => spring.current.set(1), [spring]);

  const onPointerDown = useCallback(
    (event: React.PointerEvent) => {
      if (disabled) return;
      if (event.pointerType === 'mouse' && event.button !== 0) return;
      spring.current.set(scale);
    },
    [disabled, scale, spring]
  );

  return {
    ref,
    pressProps: {
      onPointerDown,
      onPointerUp: release,
      onPointerCancel: release,
      onPointerLeave: release,
      'data-pressable': '',
    },
  };
}

/* ----------------------------------------------------------------- button */

/**
 * Variants exist for every colour a button needs, rather than being patched
 * with a `className` override — two competing text-colour utilities resolve
 * by stylesheet order, not by the order they appear in the class string, so
 * an override silently loses. Destructive and muted intent are declared here.
 */
type ButtonVariant = 'filled' | 'tinted' | 'gray' | 'plain' | 'plain-danger' | 'plain-muted' | 'destructive';
type ButtonSize = 'sm' | 'md' | 'lg';

const VARIANT_CLASSES: Record<ButtonVariant, string> = {
  filled: 'bg-tint text-tint-fg font-550 hover:bg-tint/90',
  tinted: 'bg-tint/12 text-tint font-550 hover:bg-tint/18',
  gray: 'bg-fill-2 text-label font-450 hover:bg-fill-1',
  plain: 'text-tint font-450 hover:bg-fill-3',
  'plain-danger': 'text-danger font-450 hover:bg-danger/10',
  'plain-muted': 'text-label-2 font-450 hover:bg-fill-3 hover:text-label',
  destructive: 'bg-danger text-white font-550 hover:brightness-95',
};

const SIZE_CLASSES: Record<ButtonSize, string> = {
  sm: 'h-8 px-3 text-footnote rounded-sm gap-1.5',
  md: 'h-touch px-4 text-subhead rounded-md gap-2',
  lg: 'h-12 px-5 text-body rounded-lg gap-2',
};

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  /** Fires a haptic on activation — reserve for commits, not navigation. */
  feedback?: 'select' | 'impact' | 'success' | 'error';
}

export function Button({
  variant = 'gray',
  size = 'md',
  feedback,
  className,
  disabled,
  onClick,
  children,
  ...rest
}: ButtonProps): React.ReactElement {
  const { ref, pressProps } = usePressFeedback<HTMLButtonElement>({ disabled: !!disabled });
  return (
    <button
      ref={ref}
      type="button"
      disabled={disabled}
      onClick={(event) => {
        if (feedback) haptic(feedback);
        onClick?.(event);
      }}
      {...pressProps}
      {...rest}
      className={cn(
        'inline-flex select-none items-center justify-center whitespace-nowrap transition-colors',
        'disabled:pointer-events-none disabled:opacity-40',
        VARIANT_CLASSES[variant],
        SIZE_CLASSES[size],
        className
      )}
    >
      {children}
    </button>
  );
}

/**
 * A square control whose *hit area* is always at least 44px even when the
 * glyph inside is small.
 */
export interface IconButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  label: string;
  active?: boolean;
  /**
   * `inherit` emits no colour at all, so the button takes the colour of the
   * surface it sits on. Required for the reader toolbar, which floats over a
   * *reading* theme that is independent of the app's light/dark setting.
   */
  tone?: 'default' | 'tint' | 'danger' | 'inherit';
}

export const IconButton = React.forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
  { label, active = false, tone = 'default', className, disabled, children, ...rest },
  forwardedRef
) {
  const { ref, pressProps } = usePressFeedback<HTMLButtonElement>({ scale: 0.9, disabled: !!disabled });
  return (
    <button
      ref={(node) => {
        (ref as React.MutableRefObject<HTMLButtonElement | null>).current = node;
        if (typeof forwardedRef === 'function') forwardedRef(node);
        else if (forwardedRef) forwardedRef.current = node;
      }}
      type="button"
      aria-label={label}
      title={label}
      disabled={disabled}
      {...pressProps}
      {...rest}
      className={cn(
        'inline-flex h-touch w-touch shrink-0 items-center justify-center rounded-md transition-colors',
        'disabled:pointer-events-none disabled:opacity-40',
        tone === 'inherit'
          ? ''
          : tone === 'danger'
            ? 'text-danger hover:bg-danger/10'
            : tone === 'tint' || active
              ? 'text-tint hover:bg-tint/10'
              : 'text-label-2 hover:bg-fill-3 hover:text-label',
        className
      )}
    >
      {children}
    </button>
  );
});

/* ------------------------------------------------------ segmented control */

export interface SegmentedOption<T extends string> {
  value: T;
  label: string;
}

/**
 * The selection is a single pill that *travels* between segments rather than
 * appearing in place — the motion tells you where the selection came from,
 * and the sliding pill is what makes the group read as one control.
 */
export function SegmentedControl<T extends string>({
  value,
  onChange,
  options,
  label,
  className,
}: {
  value: T;
  onChange: (value: T) => void;
  options: ReadonlyArray<SegmentedOption<T>>;
  label: string;
  className?: string;
}): React.ReactElement {
  const containerRef = useRef<HTMLDivElement>(null);
  const pillRef = useRef<HTMLSpanElement>(null);
  const buttonsRef = useRef<Map<T, HTMLButtonElement>>(new Map());
  const positioned = useRef(false);

  // X and width get their own springs: a single spring over a 2D distance
  // desyncs as soon as the two axes have different velocities.
  const x = useSpring(0, SPRING.snappy, (v) => {
    const pill = pillRef.current;
    if (pill) pill.style.transform = `translateX(${v}px)`;
  });
  const width = useSpring(0, SPRING.snappy, (v) => {
    const pill = pillRef.current;
    if (pill) pill.style.width = `${v}px`;
  });

  const reposition = useCallback(
    (instant: boolean) => {
      const container = containerRef.current;
      const active = buttonsRef.current.get(value);
      if (!container || !active) return;
      const left = active.offsetLeft;
      const w = active.offsetWidth;
      if (instant) {
        x.current.jump(left);
        width.current.jump(w);
      } else {
        x.current.set(left);
        width.current.set(w);
      }
    },
    [value, x, width]
  );

  useLayoutEffect(() => {
    reposition(!positioned.current);
    positioned.current = true;
  }, [reposition]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => reposition(true));
    observer.observe(container);
    return () => observer.disconnect();
  }, [reposition]);

  return (
    <div
      ref={containerRef}
      role="tablist"
      aria-label={label}
      className={cn('relative inline-flex select-none rounded-md bg-fill-3 p-0.5', className)}
    >
      <span
        ref={pillRef}
        aria-hidden
        className="pointer-events-none absolute inset-y-0.5 left-0 rounded-[7px] bg-surface shadow-chip"
      />
      {options.map((option) => {
        const selected = option.value === value;
        return (
          <button
            key={option.value}
            ref={(node) => {
              if (node) buttonsRef.current.set(option.value, node);
              else buttonsRef.current.delete(option.value);
            }}
            type="button"
            role="tab"
            aria-selected={selected}
            onClick={() => {
              if (!selected) haptic('select');
              onChange(option.value);
            }}
            className={cn(
              'relative z-10 min-h-[34px] rounded-[7px] px-3.5 text-footnote transition-colors',
              selected ? 'font-550 text-label' : 'font-450 text-label-2 hover:text-label'
            )}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

/* ----------------------------------------------------------------- switch */

/** A switch, not a checkbox — the knob springs across and the track fills. */
export function Switch({
  checked,
  onChange,
  label,
  disabled,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  disabled?: boolean;
}): React.ReactElement {
  const knobRef = useRef<HTMLSpanElement>(null);
  const TRAVEL = 20;
  const knob = useSpring(checked ? TRAVEL : 0, SPRING.snappy, (v) => {
    const node = knobRef.current;
    if (node) node.style.transform = `translateX(${v}px)`;
  });

  useEffect(() => {
    knob.current.set(checked ? TRAVEL : 0);
  }, [checked, knob]);

  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => {
        haptic('select');
        onChange(!checked);
      }}
      className={cn(
        'relative inline-flex h-[31px] w-[51px] shrink-0 items-center rounded-full p-0.5 transition-colors duration-200 ease-standard',
        checked ? 'bg-tint' : 'bg-fill-1',
        disabled && 'pointer-events-none opacity-40'
      )}
    >
      <span ref={knobRef} className="h-[27px] w-[27px] rounded-full bg-white shadow-chip" />
    </button>
  );
}
