import { useEffect, useSyncExternalStore } from 'react';
import type { AppTheme } from '@dogear/shared';

const KEY = 'dogear-theme';
const listeners = new Set<() => void>();

function stored(): AppTheme {
  const v = localStorage.getItem(KEY);
  return v === 'light' || v === 'dark' || v === 'system' ? v : 'system';
}

export function setAppTheme(theme: AppTheme): void {
  localStorage.setItem(KEY, theme);
  applyTheme();
  listeners.forEach((l) => l());
}

function systemPrefersDark(): boolean {
  return window.matchMedia('(prefers-color-scheme: dark)').matches;
}

export function applyTheme(): void {
  const theme = stored();
  const dark = theme === 'dark' || (theme === 'system' && systemPrefersDark());
  document.documentElement.classList.toggle('dark', dark);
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
    const onChange = () => applyTheme();
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);
  return theme;
}
