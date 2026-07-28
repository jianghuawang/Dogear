/**
 * Haptic feedback.
 *
 * Three rules govern every use: it must be obvious what *caused* it, it must
 * fire on the same frame as the matching visual change, and it must earn its
 * place. Reserved for commits, snaps, and errors — never for hover, never for
 * anything that happens more than once per gesture.
 */

type HapticKind = 'select' | 'impact' | 'success' | 'warning' | 'error';

const PATTERNS: Record<HapticKind, number | number[]> = {
  select: 8,
  impact: 14,
  success: [12, 60, 20],
  warning: [18, 70, 18],
  error: [22, 60, 22, 60, 22],
};

/** Fire a haptic if the platform has one. Silently no-ops everywhere else. */
export function haptic(kind: HapticKind): void {
  if (typeof navigator === 'undefined' || typeof navigator.vibrate !== 'function') return;
  try {
    navigator.vibrate(PATTERNS[kind]);
  } catch {
    // Vibration is a courtesy; never let it break an interaction.
  }
}
