import React from 'react';

/**
 * Icon set.
 *
 * Emoji were replaced because they ignore font weight, render differently on
 * every platform, and cannot take the current colour — so they never sit
 * optically level with the text beside them. These are drawn on a single
 * 24×24 grid with one stroke weight, so a row of them reads as one family.
 *
 * Icons are decorative by default (`aria-hidden`); the label lives on the
 * control that contains them.
 */

const STROKE_PATHS: Record<string, string> = {
  inbox:
    'M3.5 13.6h4.3l1.3 2.6h5.8l1.3-2.6h4.3 M4.7 5.6 3.5 13.6V18A1.5 1.5 0 0 0 5 19.5h14a1.5 1.5 0 0 0 1.5-1.5v-4.4L19.3 5.6A1.5 1.5 0 0 0 17.8 4.5H6.2a1.5 1.5 0 0 0-1.5 1.1Z',
  archive:
    'M3.6 5.5h16.8v3.4H3.6zM5 8.9V18a1.5 1.5 0 0 0 1.5 1.5h11A1.5 1.5 0 0 0 19 18V8.9M9.8 12.4h4.4',
  star: 'M12 3.9 14.5 9l5.6.8-4.05 3.95.95 5.55L12 16.7l-5 2.6.95-5.55L3.9 9.8 9.5 9 12 3.9Z',
  tag: 'M3.6 11.3V5a1.4 1.4 0 0 1 1.4-1.4h6.3a1.4 1.4 0 0 1 1 .4l8 8a1.4 1.4 0 0 1 0 2l-6.3 6.3a1.4 1.4 0 0 1-2 0l-8-8a1.4 1.4 0 0 1-.4-1Z',
  search: 'M10.9 17.3a6.4 6.4 0 1 0 0-12.8 6.4 6.4 0 0 0 0 12.8ZM15.6 15.6l4.4 4.4',
  sidebar: 'M4.5 4.8h15a1.2 1.2 0 0 1 1.2 1.2v12a1.2 1.2 0 0 1-1.2 1.2h-15A1.2 1.2 0 0 1 3.3 18V6a1.2 1.2 0 0 1 1.2-1.2ZM9.6 4.8v14.4',
  close: 'M6.6 6.6 17.4 17.4M17.4 6.6 6.6 17.4',
  chevronLeft: 'M14.6 5.4 8 12l6.6 6.6',
  chevronRight: 'M9.4 5.4 16 12l-6.6 6.6',
  chevronDown: 'M5.4 9.4 12 16l6.6-6.6',
  trash:
    'M4.6 6.6h14.8M9.6 6.6V5a1.3 1.3 0 0 1 1.3-1.3h2.2A1.3 1.3 0 0 1 14.4 5v1.6M6.6 6.6l.85 12.1a1.5 1.5 0 0 0 1.5 1.4h6.1a1.5 1.5 0 0 0 1.5-1.4l.85-12.1M10.2 10.2v6M13.8 10.2v6',
  external: 'M14.2 4.6h5.2v5.2M19.4 4.6 11 13M16.8 14.4v4.1a1.5 1.5 0 0 1-1.5 1.5H5.6a1.5 1.5 0 0 1-1.5-1.5V8.8a1.5 1.5 0 0 1 1.5-1.5h4.1',
  pencil: 'M4.6 19.4h3.2L19.3 7.9a1.6 1.6 0 0 0 0-2.3l-.9-.9a1.6 1.6 0 0 0-2.3 0L4.6 16.2v3.2ZM14.8 6.4l2.8 2.8',
  globe:
    'M12 3.6a8.4 8.4 0 1 0 0 16.8 8.4 8.4 0 0 0 0-16.8ZM3.6 12h16.8M12 3.6c2.15 2.25 3.35 5.25 3.35 8.4S14.15 18.15 12 20.4c-2.15-2.25-3.35-5.25-3.35-8.4S9.85 5.85 12 3.6Z',
  document: 'M6.4 3.6h6.9l5.3 5.3v10.1A1.5 1.5 0 0 1 17.1 20.5H6.4a1.5 1.5 0 0 1-1.5-1.5V5.1a1.5 1.5 0 0 1 1.5-1.5ZM13 3.8v5.3h5.3M8.2 13.4h7.6M8.2 16.6h5',
  thread:
    'M20.4 12.2c0 3.55-3.75 6.45-8.4 6.45-.95 0-1.85-.12-2.7-.35L4.6 20.4l1.35-3.5c-1.2-1.25-1.95-2.9-1.95-4.7 0-3.55 3.75-6.45 8.4-6.45s8 2.9 8 6.45Z',
  plus: 'M12 5.2v13.6M5.2 12h13.6',
  check: 'M5.4 12.6 9.8 17 18.6 7.4',
  copy: 'M8.6 8.6V5.9a1.3 1.3 0 0 1 1.3-1.3h8.2a1.3 1.3 0 0 1 1.3 1.3v8.2a1.3 1.3 0 0 1-1.3 1.3h-2.7M5.9 8.6h8.2a1.3 1.3 0 0 1 1.3 1.3v8.2a1.3 1.3 0 0 1-1.3 1.3H5.9a1.3 1.3 0 0 1-1.3-1.3V9.9a1.3 1.3 0 0 1 1.3-1.3Z',
  gear: 'M12 15.1a3.1 3.1 0 1 0 0-6.2 3.1 3.1 0 0 0 0 6.2ZM19.5 12c0-.4 0-.8-.1-1.2l2-1.5-1.9-3.3-2.4.95a7.4 7.4 0 0 0-2-1.15L14.8 3.3h-3.8l-.35 2.5c-.72.27-1.4.66-2 1.15L6.2 6l-1.9 3.3 2 1.5c-.07.4-.1.8-.1 1.2s.03.8.1 1.2l-2 1.5L6.2 18l2.4-.95c.6.49 1.28.88 2 1.15l.35 2.5h3.8l.35-2.5c.72-.27 1.4-.66 2-1.15l2.4.95 1.9-3.3-2-1.5c.07-.4.1-.8.1-1.2Z',
  sun: 'M12 15.9a3.9 3.9 0 1 0 0-7.8 3.9 3.9 0 0 0 0 7.8ZM12 2.8v2.4M12 18.8v2.4M21.2 12h-2.4M5.2 12H2.8M18.5 5.5l-1.7 1.7M7.2 16.8l-1.7 1.7M18.5 18.5l-1.7-1.7M7.2 7.2 5.5 5.5',
  moon: 'M20.3 14.5A8.5 8.5 0 0 1 9.5 3.7a8.5 8.5 0 1 0 10.8 10.8Z',
  desktop: 'M5.4 4.8h13.2a1.2 1.2 0 0 1 1.2 1.2v8.4a1.2 1.2 0 0 1-1.2 1.2H5.4a1.2 1.2 0 0 1-1.2-1.2V6a1.2 1.2 0 0 1 1.2-1.2ZM8.8 19.2h6.4M12 15.6v3.6',
  download: 'M12 4.2v10.2M12 14.4l3.8-3.8M12 14.4l-3.8-3.8M4.6 15.8v2.6a1.5 1.5 0 0 0 1.5 1.5h11.8a1.5 1.5 0 0 0 1.5-1.5v-2.6',
  upload: 'M12 15.4V5.2M12 5.2 15.8 9M12 5.2 8.2 9M4.6 15.8v2.6a1.5 1.5 0 0 0 1.5 1.5h11.8a1.5 1.5 0 0 0 1.5-1.5v-2.6',
  key: 'M14.4 9.6a3.6 3.6 0 1 0 0 4.8l.9-.9h1.9l1.1-1.1 1.1 1.1 1.6-1.6-1.6-1.6h-5ZM10.2 12h.02',
  heart: 'M12 19.9 5.4 13.3a4.4 4.4 0 0 1 0-6.2 4.4 4.4 0 0 1 6.2 0l.4.4.4-.4a4.4 4.4 0 0 1 6.2 0 4.4 4.4 0 0 1 0 6.2L12 19.9Z',
  repeat: 'M4.6 9.9V8.4A2.4 2.4 0 0 1 7 6h10.6M17.6 6l-2.8-2.8M17.6 6l-2.8 2.8M19.4 14.1v1.5a2.4 2.4 0 0 1-2.4 2.4H6.4M6.4 18l2.8 2.8M6.4 18l2.8-2.8',
  photo: 'M4.8 4.9h14.4a1.4 1.4 0 0 1 1.4 1.4v11.4a1.4 1.4 0 0 1-1.4 1.4H4.8a1.4 1.4 0 0 1-1.4-1.4V6.3a1.4 1.4 0 0 1 1.4-1.4ZM3.6 16.2l4.3-4.3 3.4 3.4 3.2-3.2 5.9 5.9M15.3 9.3h.02',
  bookmark: 'M6.8 3.9h10.4a1 1 0 0 1 1 1v15.2L12 16.5l-6.2 3.6V4.9a1 1 0 0 1 1-1Z',
  link: 'M10.2 13.8a3.6 3.6 0 0 0 5.4.4l2.6-2.6a3.6 3.6 0 0 0-5.1-5.1l-1.5 1.5M13.8 10.2a3.6 3.6 0 0 0-5.4-.4l-2.6 2.6a3.6 3.6 0 0 0 5.1 5.1l1.5-1.5',
  clock: 'M12 20.4a8.4 8.4 0 1 0 0-16.8 8.4 8.4 0 0 0 0 16.8ZM12 7.2V12l3.2 2',
  info: 'M12 20.4a8.4 8.4 0 1 0 0-16.8 8.4 8.4 0 0 0 0 16.8ZM12 11v5.2M12 7.9h.02',
  warning: 'M12 4.4 21 19.6H3L12 4.4ZM12 10v3.9M12 16.7h.02',
  ellipsis: 'M6.2 12h.02M12 12h.02M17.8 12h.02',
  minus: 'M5.5 12h13',
};

/** Filled companions — used where a control reads as "on". */
const FILLED_PATHS: Record<string, string> = {
  'star.fill': 'M12 3.5 14.65 8.9l5.95.85-4.3 4.2 1.02 5.93L12 17.08 6.68 19.88 7.7 13.95l-4.3-4.2 5.95-.85L12 3.5Z',
  'heart.fill':
    'M12 20.35 5.2 13.5a4.55 4.55 0 0 1 0-6.45 4.55 4.55 0 0 1 6.45 0l.35.35.35-.35a4.55 4.55 0 0 1 6.45 0 4.55 4.55 0 0 1 0 6.45L12 20.35Z',
  'bookmark.fill': 'M6.8 3.6h10.4a1.2 1.2 0 0 1 1.2 1.2v15.6L12 16.7l-6.4 3.7V4.8a1.2 1.2 0 0 1 1.2-1.2Z',
  'quote.fill':
    'M10.4 12.1H6.9c0-2.55 1.4-4.25 3.5-4.9V4.9C6.55 5.65 4.2 8.35 4.2 12.4v6.7h6.2v-7ZM19.8 12.1h-3.5c0-2.55 1.4-4.25 3.5-4.9V4.9c-3.85.75-6.2 3.45-6.2 7.5v6.7h6.2v-7Z',
  'circle.fill': 'M12 20.4a8.4 8.4 0 1 0 0-16.8 8.4 8.4 0 0 0 0 16.8Z',
};

export type IconName = keyof typeof STROKE_PATHS | keyof typeof FILLED_PATHS;

export interface IconProps {
  name: IconName;
  /** Matches the cap-height of the text beside it. Defaults to 20. */
  size?: number;
  className?: string;
  /** Set only when the icon is the sole carrier of meaning. */
  title?: string;
  strokeWidth?: number;
}

export function Icon({ name, size = 20, className, title, strokeWidth = 1.6 }: IconProps): React.ReactElement {
  const filled = FILLED_PATHS[name];
  const path = filled ?? STROKE_PATHS[name] ?? '';
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      className={className}
      role={title ? 'img' : undefined}
      aria-hidden={title ? undefined : true}
      aria-label={title}
      fill={filled ? 'currentColor' : 'none'}
      stroke={filled ? 'none' : 'currentColor'}
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      /* Optical alignment: icons sit fractionally above the text baseline. */
      style={{ flexShrink: 0, display: 'block' }}
    >
      {title ? <title>{title}</title> : null}
      <path d={path} />
    </svg>
  );
}
