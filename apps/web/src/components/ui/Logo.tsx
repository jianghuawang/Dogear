import React from 'react';
import { cn } from '../../util';

/**
 * The Dogear paw.
 *
 * Inline SVG rather than an <img>, so it takes `currentColor` and can be
 * coloured from a theme token like anything else in the app — the same reason
 * the extension draws it instead of using the 🐾 emoji, which ignores colour
 * entirely and goes invisible on dark surfaces.
 *
 * Geometry is the canonical one from brand/paw.svg.
 */
export function Logo({
  size = 22,
  className,
}: {
  size?: number;
  className?: string;
}): React.ReactElement {
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="currentColor"
      className={cn('block', className)}
      // Decorative: the word "Dogear" sits beside it in the sidebar and
      // header, and is the page heading on sign-in.
      aria-hidden
    >
      <ellipse cx="4.5" cy="11.8" rx="2.2" ry="2.95" transform="rotate(-24 4.5 11.8)" />
      <ellipse cx="9" cy="7.4" rx="2.35" ry="3.2" transform="rotate(-9 9 7.4)" />
      <ellipse cx="15" cy="7.4" rx="2.35" ry="3.2" transform="rotate(9 15 7.4)" />
      <ellipse cx="19.5" cy="11.8" rx="2.2" ry="2.95" transform="rotate(24 19.5 11.8)" />
      <ellipse cx="12" cy="16.5" rx="5.5" ry="4.3" />
    </svg>
  );
}
