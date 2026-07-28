import { useSyncExternalStore } from 'react';

/** Subscribe to a media query. Used to pick sheet-vs-panel presentation. */
export function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    (callback) => {
      if (typeof window === 'undefined' || !window.matchMedia) return () => undefined;
      const mq = window.matchMedia(query);
      mq.addEventListener('change', callback);
      return () => mq.removeEventListener('change', callback);
    },
    () => (typeof window !== 'undefined' && window.matchMedia ? window.matchMedia(query).matches : false),
    () => false
  );
}

/** True on compact widths, where sheets and drawers replace side panels. */
export function useIsCompact(): boolean {
  return useMediaQuery('(max-width: 767px)');
}
