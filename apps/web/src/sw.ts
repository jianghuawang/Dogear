/// <reference lib="webworker" />
import { precacheAndRoute } from 'workbox-precaching';
import { registerRoute } from 'workbox-routing';
import { NetworkFirst, CacheFirst } from 'workbox-strategies';

/**
 * Dogear service worker (requirement 12), built with vite-plugin-pwa
 * injectManifest. Workbox provides the caching primitives; custom logic
 * covers the Android Web Share Target POST flow and the bounded offline
 * item cache.
 */

declare const self: ServiceWorkerGlobalScope;

// Versioned app shell precache.
precacheAndRoute(self.__WB_MANIFEST);

const ITEM_CACHE = 'dogear-items-v1';
const ASSET_CACHE = 'dogear-assets-v1';
const OFFLINE_LIMIT = 50;

// Never cache authentication or token responses.
const NEVER_CACHE = /\/api\/(auth|tokens|bootstrap)/;

registerRoute(
  ({ url, request }) =>
    request.method === 'GET' && url.pathname.startsWith('/api/items') && !NEVER_CACHE.test(url.pathname),
  new NetworkFirst({ cacheName: ITEM_CACHE, networkTimeoutSeconds: 5 })
);

registerRoute(
  ({ url, request }) => request.method === 'GET' && url.pathname.startsWith('/api/assets/'),
  new CacheFirst({ cacheName: ASSET_CACHE })
);

// ---------------------------------------------------------------------------
// Offline share queue in IndexedDB (survives SW and device restarts).
// ---------------------------------------------------------------------------

interface QueuedShare {
  url: string;
  idempotencyKey: string;
  createdAt: number;
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('dogear-sw', 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains('shares')) {
        req.result.createObjectStore('shares', { keyPath: 'idempotencyKey' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function enqueueShare(share: QueuedShare): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction('shares', 'readwrite');
    tx.objectStore('shares').put(share);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function listShares(): Promise<QueuedShare[]> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('shares', 'readonly');
    const req = tx.objectStore('shares').getAll();
    req.onsuccess = () => resolve(req.result as QueuedShare[]);
    req.onerror = () => reject(req.error);
  });
}

async function removeShare(key: string): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction('shares', 'readwrite');
    tx.objectStore('shares').delete(key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

/** Flush queued shares to /api/save; keep entries the server did not ack. */
async function flushShares(): Promise<{ flushed: number; remaining: number }> {
  const shares = await listShares();
  let flushed = 0;
  for (const share of shares) {
    try {
      const res = await fetch('/api/save', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: share.url, idempotencyKey: share.idempotencyKey }),
        credentials: 'same-origin',
      });
      // Delete only on acknowledged success (or permanent 4xx validation
      // errors other than auth — those will never succeed).
      if (res.ok || (res.status >= 400 && res.status < 500 && res.status !== 401 && res.status !== 403 && res.status !== 429)) {
        await removeShare(share.idempotencyKey);
        if (res.ok) flushed++;
      }
    } catch {
      // still offline — keep queued
    }
  }
  const remaining = (await listShares()).length;
  return { flushed, remaining };
}

// Android Web Share Target: POST /share-target (form-encoded).
self.addEventListener('fetch', (event: FetchEvent) => {
  const url = new URL(event.request.url);
  if (event.request.method === 'POST' && url.pathname === '/share-target') {
    event.respondWith(
      (async () => {
        const form = await event.request.formData();
        const sharedUrl = (form.get('url') as string) || (form.get('text') as string) || '';
        const match = sharedUrl.match(/https?:\/\/\S+/);
        if (match) {
          await enqueueShare({ url: match[0], idempotencyKey: crypto.randomUUID(), createdAt: Date.now() });
          // Try to flush immediately; harmless when offline.
          await flushShares().catch(() => undefined);
        }
        return Response.redirect('/?shared=1', 303);
      })()
    );
  }
});

// ---------------------------------------------------------------------------
// Bounded offline cache of the 50 most recent items + their assets.
// ---------------------------------------------------------------------------

async function syncOfflineItems(ids: number[]): Promise<void> {
  const keep = ids.slice(0, OFFLINE_LIMIT);
  const cache = await caches.open(ITEM_CACHE);
  const assetCache = await caches.open(ASSET_CACHE);
  const keepAssetUrls = new Set<string>();

  for (const id of keep) {
    try {
      const res = await fetch(`/api/items/${id}`, { credentials: 'same-origin' });
      if (!res.ok) continue;
      const body = (await res.clone().json()) as { blocks?: Array<{ html: string }>; tweets?: Array<{ avatarUrl?: string | null; media?: Array<{ url: string }> }>; leadImageUrl?: string | null };
      await cache.put(`/api/items/${id}`, res.clone());

      const assetUrls = new Set<string>();
      if (body.leadImageUrl?.startsWith('/api/assets/')) assetUrls.add(body.leadImageUrl);
      for (const b of body.blocks ?? []) {
        for (const m of b.html.matchAll(/\/api\/assets\/\d+\/[a-z0-9]+\.[a-z0-9]+/gi)) assetUrls.add(m[0]);
      }
      for (const t of body.tweets ?? []) {
        if (t.avatarUrl?.startsWith('/api/assets/')) assetUrls.add(t.avatarUrl);
        for (const m of t.media ?? []) if (m.url.startsWith('/api/assets/')) assetUrls.add(m.url);
      }
      for (const assetUrl of assetUrls) {
        keepAssetUrls.add(assetUrl);
        const hit = await assetCache.match(assetUrl);
        if (!hit) {
          try {
            const assetRes = await fetch(assetUrl, { credentials: 'same-origin' });
            if (assetRes.ok) await assetCache.put(assetUrl, assetRes);
          } catch {
            // network/quota failure on one asset must not abort the sync
          }
        }
      }
    } catch (err) {
      // QuotaExceededError or network failure: stop caching gracefully.
      if (err instanceof DOMException && err.name === 'QuotaExceededError') return;
    }
  }

  // Evict item detail entries beyond the newest 50 and orphaned assets.
  const keepItemUrls = new Set(keep.map((id) => `${self.location.origin}/api/items/${id}`));
  for (const req of await cache.keys()) {
    if (/\/api\/items\/\d+$/.test(req.url) && !keepItemUrls.has(req.url)) await cache.delete(req);
  }
  for (const req of await assetCache.keys()) {
    const path = new URL(req.url).pathname;
    if (!keepAssetUrls.has(path)) await assetCache.delete(req);
  }
}

async function removeOfflineItem(id: number): Promise<void> {
  const itemCache = await caches.open(ITEM_CACHE);
  const assetCache = await caches.open(ASSET_CACHE);
  const detailPath = `/api/items/${id}`;
  const assetPrefix = `/api/assets/${id}/`;

  await itemCache.delete(detailPath);
  for (const request of await itemCache.keys()) {
    const url = new URL(request.url);
    if (url.pathname === '/api/items') await itemCache.delete(request);
  }
  for (const request of await assetCache.keys()) {
    if (new URL(request.url).pathname.startsWith(assetPrefix)) await assetCache.delete(request);
  }
}

self.addEventListener('message', (event) => {
  const data = event.data as { type?: string; ids?: number[]; id?: number } | undefined;
  if (!data?.type) return;
  if (data.type === 'sync-offline' && Array.isArray(data.ids)) {
    event.waitUntil(syncOfflineItems(data.ids));
  }
  if (data.type === 'remove-offline-item' && typeof data.id === 'number') {
    event.waitUntil(removeOfflineItem(data.id));
  }
  if (data.type === 'enqueue-share' && typeof (data as { url?: string }).url === 'string') {
    event.waitUntil(
      enqueueShare({ url: (data as { url: string }).url, idempotencyKey: crypto.randomUUID(), createdAt: Date.now() })
    );
  }
  if (data.type === 'flush-shares') {
    event.waitUntil(
      flushShares().then((r) => {
        for (const client of [event.source].filter(Boolean) as Client[]) {
          client.postMessage({ type: 'shares-flushed', ...r });
        }
      })
    );
  }
  if (data.type === 'clear-user-cache') {
    event.waitUntil(Promise.all([caches.delete(ITEM_CACHE), caches.delete(ASSET_CACHE)]));
  }
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});
self.addEventListener('install', () => {
  void self.skipWaiting();
});
