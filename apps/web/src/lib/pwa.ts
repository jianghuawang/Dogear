/** App-side glue for the service worker: offline sync + share-queue flushing. */

export function swMessage(message: unknown): void {
  if (!('serviceWorker' in navigator)) return;
  navigator.serviceWorker.ready
    .then((reg) => reg.active?.postMessage(message))
    .catch(() => undefined);
}

/** Keep the newest ≤50 items (and their assets) available offline. */
export function syncOfflineCache(ids: number[]): void {
  swMessage({ type: 'sync-offline', ids: ids.slice(0, 50) });
}

/** Remove a deleted item from the targeted offline caches. */
export function removeOfflineItem(id: number): void {
  swMessage({ type: 'remove-offline-item', id });
}

/** Retry queued offline saves on launch and reconnect (Background Sync is not universal). */
export function installShareFlush(): void {
  if (!('serviceWorker' in navigator)) return;
  const flush = () => swMessage({ type: 'flush-shares' });
  flush(); // application launch
  window.addEventListener('online', flush);
}

export function clearUserCaches(): void {
  swMessage({ type: 'clear-user-cache' });
}

/** Queue a bare-URL save while offline. */
export function enqueueOfflineSave(url: string): void {
  swMessage({ type: 'enqueue-share', url });
}
