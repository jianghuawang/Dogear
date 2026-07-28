import { useEffect, useSyncExternalStore } from 'react';
import type { AppTheme } from '@dogear/shared';

const KEY = 'dogear-theme';
const listeners = new Set<() => void>();

/** Resolved page colour, mirrored into the browser/status bar chrome. */
const CHROME_COLOR = { light: '#ffffff', dark: '#0f0e0d' } as const;

function stored(): AppTheme {
  const v = localStorage.getItem(KEY);
  return v === 'light' || v === 'dark' || v === 'system' ? v : 'system';
}

export function setAppTheme(theme: AppTheme): void {
  localStorage.setItem(KEY, theme);
  applyTheme(true);
  listeners.forEach((l) => l());
}

function systemPrefersDark(): boolean {
  return window.matchMedia('(prefers-color-scheme: dark)').matches;
}

/**
 * Keep one JS-managed `theme-color` ahead of the static media-query tags in
 * `index.html`: the first matching tag wins, so this one carries an explicit
 * light/dark override while the static pair still covers the first paint.
 */
function syncChromeColor(dark: boolean): void {
  let meta = document.querySelector<HTMLMetaElement>('meta[data-managed-theme-color]');
  if (!meta) {
    meta = document.createElement('meta');
    meta.name = 'theme-color';
    meta.setAttribute('data-managed-theme-color', '');
    document.head.prepend(meta);
  }
  meta.content = dark ? CHROME_COLOR.dark : CHROME_COLOR.light;
}

/**
 * @param animate ease the change when the user flips it themselves — an
 * abrupt full-page brightness jump is jarring, and is one of the things
 * reduced-motion users are protected from.
 */
export function applyTheme(animate = false): void {
  const theme = stored();
  const dark = theme === 'dark' || (theme === 'system' && systemPrefersDark());
  const root = document.documentElement;

  if (animate && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    root.style.setProperty('transition', 'background-color 260ms cubic-bezier(0.32,0.72,0,1)');
    window.setTimeout(() => root.style.removeProperty('transition'), 320);
  }

  root.classList.toggle('dark', dark);
  syncChromeColor(dark);
}

export function useAppTheme(): AppTheme {
  const theme = useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    stored,
    () => 'system' as const
  );
  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => applyTheme(true);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);
  return theme;
}
