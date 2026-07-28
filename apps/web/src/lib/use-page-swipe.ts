import { useEffect, useRef } from 'react';
import { SPRING, VelocityTracker, project, rubberband, useSpring } from './motion';
import { haptic } from './haptics';

/**
 * Edge-swipe navigation — drag from the left edge to go back, from the right
 * edge to go forward.
 *
 * The gesture deliberately starts at the *screen edge*. That is the same
 * disambiguation the platform uses, and it is what lets page navigation and
 * per-row swipe actions coexist: a swipe beginning in the edge strip is a
 * page gesture, a swipe beginning anywhere else belongs to whatever is under
 * the finger.
 *
 * Touch only. A mouse already has browser-level back/forward, and claiming
 * horizontal mouse drags would break text selection.
 */

/** Width of the strip along each edge that starts a page gesture. */
export const EDGE_SWIPE_ZONE = 26;

/** Movement before the gesture commits to being horizontal. */
const THRESHOLD = 12;

/** Fraction of the viewport a projected swipe must cross to navigate. */
const COMMIT_FRACTION = 0.35;

/**
 * Deceleration used to project where the swipe was heading.
 *
 * Deliberately snappier than the 0.998 used for scroll momentum: that value
 * is tuned for coasting a long distance, and projects roughly 330px from a
 * casual 60px flick — which made a hesitant nudge at the edge navigate away.
 * Navigation is a discrete, disruptive commit, so it should take a gesture
 * that genuinely means it.
 */
const COMMIT_DECELERATION = 0.99;

function locationKey(): string {
  return `${window.location.pathname}${window.location.search}`;
}

export function usePageSwipe(targetRef: React.RefObject<HTMLElement>, enabled = true): void {
  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;

  const x = useSpring(0, SPRING.sheet, (value) => {
    const node = targetRef.current;
    if (!node) return;
    node.style.transform = value === 0 ? '' : `translate3d(${value}px, 0, 0)`;
  });

  useEffect(() => {
    let direction: 0 | 1 | -1 = 0;
    let startX = 0;
    let startY = 0;
    let committed = false;
    let pointerId: number | null = null;
    const tracker = new VelocityTracker();

    const reset = (): void => {
      direction = 0;
      committed = false;
      pointerId = null;
      tracker.reset();
    };

    const onPointerDown = (event: PointerEvent): void => {
      if (!enabledRef.current || event.pointerType === 'mouse') return;
      // A presented layer owns the screen; page navigation would be a
      // surprise underneath it.
      if (document.querySelector('[role=dialog],[role=alertdialog]')) return;

      const width = window.innerWidth;
      const fromLeft = event.clientX <= EDGE_SWIPE_ZONE;
      const fromRight = event.clientX >= width - EDGE_SWIPE_ZONE;
      if (!fromLeft && !fromRight) return;

      direction = fromLeft ? 1 : -1;
      startX = event.clientX;
      startY = event.clientY;
      committed = false;
      pointerId = event.pointerId;
      tracker.reset();
      tracker.add(startX, startY, event.timeStamp);
    };

    const onPointerMove = (event: PointerEvent): void => {
      if (!direction || event.pointerId !== pointerId) return;
      const dx = event.clientX - startX;
      const dy = event.clientY - startY;
      tracker.add(event.clientX, event.clientY, event.timeStamp);

      if (!committed) {
        if (Math.abs(dx) < THRESHOLD && Math.abs(dy) < THRESHOLD) return;
        // Vertical intent wins outright — the page must still scroll.
        if (Math.abs(dy) > Math.abs(dx) || Math.sign(dx) !== direction) {
          reset();
          return;
        }
        committed = true;
        x.current.stop();
      }

      if (event.cancelable) event.preventDefault();
      // Pulling the way the gesture goes tracks 1:1; the other way meets
      // resistance rather than a dead stop.
      const travel = Math.sign(dx) === direction ? dx : -rubberband(-dx * direction, window.innerWidth) * direction;
      x.current.jump(travel);
    };

    const onPointerUp = (event: PointerEvent): void => {
      if (!direction || event.pointerId !== pointerId) return;
      const wasCommitted = committed;
      const dir = direction;
      const velocity = tracker.velocity().x;
      const current = x.current.value;
      reset();
      if (!wasCommitted) return;

      const width = window.innerWidth;
      // Decide from where the flick is going, not where the finger stopped.
      const projected = current + project(velocity, COMMIT_DECELERATION);
      const shouldNavigate = projected * dir > width * COMMIT_FRACTION;

      if (!shouldNavigate) {
        x.current.set(0, { velocity, config: SPRING.sheet });
        return;
      }

      const before = locationKey();
      haptic('impact');
      if (dir === 1) window.history.back();
      else window.history.forward();

      // Bring the arriving page in from the side it came from: back means the
      // previous page enters from the left, forward from the right. If there
      // was no history to move to, nothing changed — spring back instead of
      // pretending something happened.
      window.setTimeout(() => {
        if (locationKey() === before) {
          x.current.set(0, { velocity, config: SPRING.sheet });
          return;
        }
        x.current.jump(-dir * window.innerWidth * 0.18);
        x.current.set(0, { velocity, config: SPRING.ui });
      }, 60);
    };

    window.addEventListener('pointerdown', onPointerDown, { passive: true });
    window.addEventListener('pointermove', onPointerMove, { passive: false });
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerUp);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);
    };
  }, [x]);
}
