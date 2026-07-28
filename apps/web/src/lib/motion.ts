/**
 * Motion primitives — springs, gestures, momentum.
 *
 * Everything a user can touch animates with a spring, never a fixed-duration
 * curve: springs start from the *current* on-screen value, so an animation can
 * be grabbed and reversed mid-flight without a jump, and a gesture's release
 * velocity can be handed straight to the animation with no visible seam.
 *
 * Springs are parameterised the way Apple's designers think about them —
 * `response` (how quickly it reaches the target, in seconds) and `damping`
 * (the damping ratio: 1 = critically damped / no overshoot, <1 bounces) —
 * rather than mass/stiffness/damping.
 */

import { useEffect, useRef, useState } from 'react';

export interface SpringConfig {
  /** Seconds to approach the target. Lower = snappier. NOT a duration. */
  response: number;
  /** Damping ratio. 1 = no overshoot; <1 overshoots and settles. */
  damping: number;
}

/**
 * House springs. Default to a critically damped `ui` spring; bounce is only
 * earned when the gesture itself carried momentum (a flick, a drag release).
 */
export const SPRING = {
  /** Instant-feeling UI feedback: presses, toggles, segment pills. */
  snappy: { response: 0.28, damping: 1 },
  /** Default for anything appearing, moving, or resizing. */
  ui: { response: 0.4, damping: 1 },
  /** Large, calm repositioning. */
  gentle: { response: 0.55, damping: 1 },
  /** Sheets and drawers — a touch of overshoot, because you threw them. */
  sheet: { response: 0.32, damping: 0.86 },
  /** Momentum landings after a flick. */
  flick: { response: 0.4, damping: 0.8 },
} satisfies Record<string, SpringConfig>;

/* ------------------------------------------------------------------ ticker */

type Tick = (dt: number) => void;

const ticking = new Set<Tick>();
let rafId = 0;
let lastTime = 0;

function frame(now: number): void {
  // Clamp dt so a backgrounded tab doesn't integrate a huge step on return.
  const dt = lastTime ? Math.min((now - lastTime) / 1000, 1 / 30) : 1 / 60;
  lastTime = now;
  for (const tick of [...ticking]) tick(dt);
  if (ticking.size > 0) {
    rafId = requestAnimationFrame(frame);
  } else {
    rafId = 0;
    lastTime = 0;
  }
}

function subscribe(tick: Tick): void {
  ticking.add(tick);
  if (!rafId) rafId = requestAnimationFrame(frame);
}

function unsubscribe(tick: Tick): void {
  ticking.delete(tick);
}

/* ---------------------------------------------------------- accessibility */

let reducedMotionQuery: MediaQueryList | null = null;

/** True when the user asked for reduced motion; springs then snap instead. */
export function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || !window.matchMedia) return false;
  reducedMotionQuery ??= window.matchMedia('(prefers-reduced-motion: reduce)');
  return reducedMotionQuery.matches;
}

/* ---------------------------------------------------------------- spring */

export interface SetOptions {
  /** Initial velocity in units/second — hand the gesture's release velocity here. */
  velocity?: number;
  /** Skip the animation and land immediately. */
  instant?: boolean;
  /** Override the spring for this move only. */
  config?: SpringConfig;
}

/**
 * A single-axis spring. Retargeting mid-flight keeps the current value *and*
 * velocity, so reversals blend instead of hitting a brick wall.
 *
 * 2D motion should use two independent springs — a single spring over a 2D
 * distance desyncs when the axes carry different velocities.
 */
export class Spring {
  value: number;
  velocity = 0;
  target: number;

  private config: SpringConfig;
  private readonly onFrame: (value: number, velocity: number) => void;
  private onRest: (() => void) | undefined;
  private running = false;
  private readonly tick: Tick;

  constructor(
    initial: number,
    config: SpringConfig,
    onFrame: (value: number, velocity: number) => void,
    onRest?: () => void
  ) {
    this.value = initial;
    this.target = initial;
    this.config = config;
    this.onFrame = onFrame;
    this.onRest = onRest;
    this.tick = (dt) => this.step(dt);
  }

  get isAnimating(): boolean {
    return this.running;
  }

  setConfig(config: SpringConfig): void {
    this.config = config;
  }

  setOnRest(onRest: (() => void) | undefined): void {
    this.onRest = onRest;
  }

  /** Retarget. The current value and velocity carry through — this is what
   *  makes an in-flight animation grabbable and reversible. */
  set(target: number, options: SetOptions = {}): void {
    this.target = target;
    if (options.config) this.config = options.config;
    if (options.velocity !== undefined) this.velocity = options.velocity;

    if (options.instant || prefersReducedMotion()) {
      this.stop();
      this.value = target;
      this.velocity = 0;
      this.onFrame(this.value, 0);
      this.onRest?.();
      return;
    }
    if (!this.running) {
      this.running = true;
      subscribe(this.tick);
    }
  }

  /** Jump to a value without animating and without firing onRest. */
  jump(value: number): void {
    this.stop();
    this.value = value;
    this.target = value;
    this.velocity = 0;
    this.onFrame(value, 0);
  }

  stop(): void {
    if (!this.running) return;
    this.running = false;
    unsubscribe(this.tick);
  }

  /**
   * Stop animating, but stay usable.
   *
   * This deliberately does NOT clear `onRest`. React StrictMode runs effects
   * mount → cleanup → mount in development, so a cleanup that tears down
   * callbacks leaves the spring permanently unable to report that it has
   * settled. For `usePresence` that meant layers never unmounted, and their
   * full-screen click-catchers silently swallowed every subsequent click.
   */
  dispose(): void {
    this.stop();
  }

  private step(dt: number): void {
    const { response, damping } = this.config;
    const omega = (2 * Math.PI) / response;
    const stiffness = omega * omega;
    const dampingCoefficient = 2 * damping * omega;

    // Fixed 240 Hz substeps keep the integration stable at any display rate.
    const substep = 1 / 240;
    let remaining = dt;
    while (remaining > 0) {
      const h = Math.min(substep, remaining);
      remaining -= h;
      const displacement = this.value - this.target;
      const acceleration = -stiffness * displacement - dampingCoefficient * this.velocity;
      this.velocity += acceleration * h;
      this.value += this.velocity * h;
    }

    // Rest when both the offset and the speed are below perceptible.
    const scale = Math.max(1, Math.abs(this.target));
    if (Math.abs(this.value - this.target) < 0.0015 * scale && Math.abs(this.velocity) < 0.015 * scale) {
      this.value = this.target;
      this.velocity = 0;
      this.stop();
      this.onFrame(this.value, 0);
      this.onRest?.();
      return;
    }
    this.onFrame(this.value, this.velocity);
  }
}

/* ------------------------------------------------------------- projection */

/**
 * Where a flick would come to rest, using the same exponential decay as
 * native scroll deceleration. Snap targets are chosen from *this* point, not
 * from the release point — that is what makes a flick feel thrown.
 */
export function project(velocity: number, decelerationRate = 0.998): number {
  return ((velocity / 1000) * decelerationRate) / (1 - decelerationRate);
}

/**
 * Progressive resistance past a boundary. A hard stop reads as frozen;
 * continuous resistance reads as "responsive, but there's nothing more here".
 */
export function rubberband(overshoot: number, dimension: number, constant = 0.55): number {
  if (overshoot === 0 || dimension === 0) return 0;
  return (overshoot * dimension * constant) / (dimension + constant * Math.abs(overshoot));
}

/** Pick the snap point nearest a (projected) position. */
export function nearestSnapPoint(position: number, points: readonly number[]): number {
  let best = points[0] ?? 0;
  let bestDistance = Infinity;
  for (const point of points) {
    const distance = Math.abs(point - position);
    if (distance < bestDistance) {
      bestDistance = distance;
      best = point;
    }
  }
  return best;
}

/* --------------------------------------------------------------- velocity */

interface Sample {
  x: number;
  y: number;
  t: number;
}

/**
 * Short position history — velocity at release must come from the last few
 * moves, not from the single final delta (which is noisy and often zero).
 */
export class VelocityTracker {
  private samples: Sample[] = [];

  reset(): void {
    this.samples = [];
  }

  add(x: number, y: number, t: number): void {
    this.samples.push({ x, y, t });
    if (this.samples.length > 6) this.samples.shift();
  }

  /** Pixels per second over the trailing ~100ms window. */
  velocity(): { x: number; y: number } {
    const last = this.samples[this.samples.length - 1];
    if (!last) return { x: 0, y: 0 };
    let first = this.samples[0];
    for (const sample of this.samples) {
      if (last.t - sample.t <= 110) {
        first = sample;
        break;
      }
    }
    if (!first || first === last) return { x: 0, y: 0 };
    const dt = (last.t - first.t) / 1000;
    if (dt <= 0) return { x: 0, y: 0 };
    return { x: (last.x - first.x) / dt, y: (last.y - first.y) / dt };
  }
}

/* ------------------------------------------------------------------ hooks */

/**
 * A spring bound to a component's lifetime. `apply` runs every frame — write
 * straight to the DOM (transform/opacity) rather than through React state.
 */
export function useSpring(
  initial: number,
  config: SpringConfig,
  apply: (value: number, velocity: number) => void
): React.MutableRefObject<Spring> {
  const applyRef = useRef(apply);
  applyRef.current = apply;

  const springRef = useRef<Spring | null>(null);
  springRef.current ??= new Spring(initial, config, (v, vel) => applyRef.current(v, vel));

  useEffect(() => {
    const spring = springRef.current;
    return () => spring?.dispose();
  }, []);

  return springRef as React.MutableRefObject<Spring>;
}

export interface PresenceConfig {
  enter?: SpringConfig;
  exit?: SpringConfig;
}

/**
 * Mount/unmount driven by a 0→1 spring. The element stays mounted until the
 * exit spring rests, and grabbing it mid-exit simply retargets to 1 — the
 * surface follows the finger back instead of finishing, then reopening.
 */
export function usePresence(
  open: boolean,
  apply: (progress: number, velocity: number) => void,
  config: PresenceConfig = {}
): { rendered: boolean; spring: React.MutableRefObject<Spring> } {
  const [rendered, setRendered] = useState(open);
  const applyRef = useRef(apply);
  applyRef.current = apply;
  const openRef = useRef(open);
  openRef.current = open;

  // Routed through a ref so the callback is always current and can never be
  // torn down by an effect cleanup.
  const onRestRef = useRef<() => void>(() => undefined);
  onRestRef.current = () => {
    // Only unmount if the spring rested at the closed end *and* the
    // component is still meant to be closed.
    if (!openRef.current && (springRef.current?.value ?? 0) <= 0.001) setRendered(false);
  };

  const springRef = useRef<Spring | null>(null);
  springRef.current ??= new Spring(
    open ? 1 : 0,
    config.enter ?? SPRING.ui,
    (v, vel) => applyRef.current(v, vel),
    () => onRestRef.current()
  );

  useEffect(() => {
    const spring = springRef.current;
    if (!spring) return;
    if (open) {
      setRendered(true);
      spring.set(1, { config: config.enter ?? SPRING.ui });
    } else if (rendered) {
      // Mirror the path back out (§ symmetric enter/exit).
      spring.set(0, { config: config.exit ?? config.enter ?? SPRING.ui });
    }
  }, [open]);

  // Paint the entering frame before the browser shows it, so a surface never
  // flashes at its final position for one frame.
  useEffect(() => {
    if (rendered) applyRef.current(springRef.current?.value ?? 0, 0);
  }, [rendered]);

  useEffect(() => {
    const spring = springRef.current;
    return () => spring?.dispose();
  }, []);

  /**
   * Safety net. A layer that is closed, settled, and still mounted is a
   * click-blocking overlay with nothing in it — the worst possible failure
   * for this component, so the invariant is enforced rather than assumed.
   */
  useEffect(() => {
    const spring = springRef.current;
    if (!open && rendered && spring && !spring.isAnimating && spring.value <= 0.001) setRendered(false);
  });

  return { rendered, spring: springRef as React.MutableRefObject<Spring> };
}

/* -------------------------------------------------------------- gestures */

export interface DragState {
  /** Total offset from the grab point. */
  dx: number;
  dy: number;
  /** Release velocity in px/s. */
  vx: number;
  vy: number;
  /** Which axis the gesture committed to, once past the threshold. */
  axis: 'x' | 'y' | null;
}

export interface DragOptions {
  /** Only track this axis; movement dominated by the other axis yields to scroll. */
  axis?: 'x' | 'y';
  /** Movement (px) before the gesture commits to a direction. */
  threshold?: number;
  onStart?: () => void;
  onMove?: (state: DragState, event: PointerEvent) => void;
  onEnd?: (state: DragState) => void;
  /** Ignore pointer-downs that land on interactive descendants. */
  ignore?: string;
  /** Decline the gesture outright — used to yield the screen-edge strip to
   *  page navigation. */
  canStart?: (event: React.PointerEvent) => boolean;
}

/**
 * 1:1 pointer tracking with capture, axis disambiguation and release
 * velocity. All plausible directions are watched from the first move; the
 * losing axis is cancelled once intent is clear.
 */
export function useDrag(options: DragOptions): { onPointerDown: (event: React.PointerEvent) => void } {
  const optionsRef = useRef(options);
  optionsRef.current = options;

  const onPointerDown = (event: React.PointerEvent): void => {
    if (event.button !== 0 && event.pointerType === 'mouse') return;
    const opts = optionsRef.current;
    const target = event.target as HTMLElement | null;
    if (opts.ignore && target?.closest(opts.ignore)) return;
    if (opts.canStart && !opts.canStart(event)) return;

    const element = event.currentTarget as HTMLElement;
    const startX = event.clientX;
    const startY = event.clientY;
    const threshold = opts.threshold ?? 10;
    const tracker = new VelocityTracker();
    tracker.add(startX, startY, event.timeStamp);

    let axis: 'x' | 'y' | null = null;
    let committed = false;
    let cancelled = false;

    const state = (): DragState => {
      const velocity = tracker.velocity();
      return { dx: lastX - startX, dy: lastY - startY, vx: velocity.x, vy: velocity.y, axis };
    };
    let lastX = startX;
    let lastY = startY;

    const onPointerMove = (moveEvent: PointerEvent): void => {
      if (cancelled) return;
      lastX = moveEvent.clientX;
      lastY = moveEvent.clientY;
      tracker.add(lastX, lastY, moveEvent.timeStamp);
      const dx = lastX - startX;
      const dy = lastY - startY;

      if (!committed) {
        if (Math.abs(dx) < threshold && Math.abs(dy) < threshold) return;
        axis = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y';
        if (opts.axis && axis !== opts.axis) {
          // The other axis won — let the page scroll, and stop tracking.
          cancelled = true;
          cleanup();
          return;
        }
        committed = true;
        element.setPointerCapture(moveEvent.pointerId);
        opts.onStart?.();
      }
      if (moveEvent.cancelable) moveEvent.preventDefault();
      opts.onMove?.(state(), moveEvent);
    };

    const onPointerUp = (): void => {
      cleanup();
      if (committed && !cancelled) opts.onEnd?.(state());
    };

    function cleanup(): void {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);
    }

    window.addEventListener('pointermove', onPointerMove, { passive: false });
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerUp);
  };

  return { onPointerDown };
}
