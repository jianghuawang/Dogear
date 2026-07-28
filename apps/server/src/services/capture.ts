import path from 'node:path';
import { and, eq } from 'drizzle-orm';
import { parseHTML } from 'linkedom';
import type {
  ArticleCapture,
  CaptureResponse,
  SaveRequest,
  ThreadCapture,
} from '@dogear/shared';
import type { Config } from '../config';
import type { Db } from '../db/index';
import { annotations, assets, blocks, idempotencyKeys, items, tweets } from '../db/schema';
import type { AnnotationAnchor } from '@dogear/shared';
import { anchorResolves } from '../http/routes-annotations';
import { archiveImages, removeItemAssets, type ArchivedImage } from '../lib/archive-images';
import { nowIso } from '../lib/auth';
import { matchBlocksByHash, countWords, type ParsedBlock } from '../lib/blocks';
import { normalizeUrl, pickCanonical, UrlNormalizationError } from '../lib/canonical-url';
import { AppError } from '../lib/errors';
import { blocksFromCapturedHtml, extractArticle, ExtractionError } from '../lib/extract';
import { reindexItem } from '../lib/fts';
import { safeFetch, SafeFetchError, validateRemoteUrl } from '../lib/safe-fetch';

/* eslint-disable @typescript-eslint/no-explicit-any -- linkedom DOM boundary (D-002) */
type DomEl = any;
/* eslint-enable @typescript-eslint/no-explicit-any */

interface ArticleMeta {
  url: string;
  canonicalUrl: string;
  title: string;
  byline: string | null;
  siteName: string | null;
  excerpt: string | null;
  publishedTime: string | null;
  leadImageUrl: string | null;
}

function itemAssetsDir(config: Config, itemId: number): string {
  return path.join(config.assetsDir, String(itemId));
}

function existingIdempotentItem(db: Db, userId: number, key: string): number | null {
  const row = db
    .select({ itemId: idempotencyKeys.itemId })
    .from(idempotencyKeys)
    .where(and(eq(idempotencyKeys.userId, userId), eq(idempotencyKeys.key, key)))
    .get();
  return row?.itemId ?? null;
}

/**
 * Find-or-create the item row for a canonical URL (article) or root tweet id
 * (thread). Handles the concurrent-capture race via the per-user unique
 * constraint: if the insert loses, the winner's row is returned.
 */
function findOrCreateItem(
  db: Db,
  userId: number,
  init: {
    type: 'article' | 'thread';
    url: string;
    canonicalUrl: string;
    rootTweetId: string | null;
    title: string;
  }
): { itemId: number; created: boolean } {
  const byCanonical = () =>
    init.type === 'thread' && init.rootTweetId
      ? db
          .select({ id: items.id })
          .from(items)
          .where(and(eq(items.userId, userId), eq(items.rootTweetId, init.rootTweetId)))
          .get()
      : db
          .select({ id: items.id })
          .from(items)
          .where(and(eq(items.userId, userId), eq(items.canonicalUrl, init.canonicalUrl)))
          .get();

  const existing = byCanonical();
  if (existing) return { itemId: existing.id, created: false };

  try {
    const inserted = db
      .insert(items)
      .values({
        userId,
        type: init.type,
        url: init.url,
        canonicalUrl: init.canonicalUrl,
        rootTweetId: init.rootTweetId,
        title: init.title,
        createdAt: nowIso(),
        savedAt: nowIso(),
      })
      .returning({ id: items.id })
      .get();
    return { itemId: inserted.id, created: true };
  } catch (err) {
    const e = err as { code?: string };
    if (typeof e.code === 'string' && e.code.startsWith('SQLITE_CONSTRAINT')) {
      const winner = byCanonical();
      if (winner) return { itemId: winner.id, created: false };
    }
    throw err;
  }
}

/** Rewrite img src attributes in a block's HTML to archived local asset URLs. */
function rewriteBlockImages(
  html: string,
  itemId: number,
  archivedByUrl: Map<string, ArchivedImage>
): string {
  if (!html.includes('<img')) return html;
  const { document } = parseHTML(`<div id="r">${html}</div>`);
  const root = document.getElementById('r') as DomEl;
  for (const img of Array.from(root.querySelectorAll('img')) as DomEl[]) {
    const src: string = img.getAttribute('src') ?? '';
    const archived = archivedByUrl.get(src);
    if (archived) {
      img.setAttribute('src', `/api/assets/${itemId}/${archived.filename}`);
    } else {
      // Could not archive: preserve at most a safe original hyperlink.
      const a = document.createElement('a');
      if (/^https?:\/\//i.test(src)) {
        a.setAttribute('href', src);
        a.setAttribute('rel', 'noopener noreferrer nofollow');
        a.setAttribute('target', '_blank');
        a.textContent = img.getAttribute('alt') || 'Image';
        img.replaceWith(a);
      } else {
        img.remove();
      }
    }
  }
  return root.innerHTML as string;
}

/**
 * Write article content in one transaction: blocks (preserving IDs of
 * unchanged blocks by content hash), item metadata, asset rows, idempotency
 * record, and the FTS index. Preserves identity, tags, annotations,
 * favorite/archive state, created time, and reading progress on re-save.
 */
function writeArticleContent(
  db: Db,
  userId: number,
  itemId: number,
  meta: ArticleMeta,
  parsedBlocks: ParsedBlock[],
  archivedImages: ArchivedImage[],
  idempotencyKey: string,
  warnings: string[]
): void {
  const archivedByUrl = new Map(archivedImages.map((a) => [a.originalUrl, a]));

  db.transaction((tx) => {
    const existingBlocks = db
      .select({ id: blocks.id, contentHash: blocks.contentHash, order: blocks.order })
      .from(blocks)
      .where(eq(blocks.itemId, itemId))
      .all();
    const matched = matchBlocksByHash(existingBlocks, parsedBlocks);
    const keptIds = new Set(matched.values());

    for (const b of existingBlocks) {
      if (!keptIds.has(b.id)) tx.delete(blocks).where(eq(blocks.id, b.id)).run();
    }

    parsedBlocks.forEach((blk, idx) => {
      const html = rewriteBlockImages(blk.html, itemId, archivedByUrl);
      const existingId = matched.get(idx);
      if (existingId !== undefined) {
        tx.update(blocks)
          .set({ order: idx, html, text: blk.text, type: blk.type })
          .where(eq(blocks.id, existingId))
          .run();
      } else {
        tx.insert(blocks)
          .values({ itemId, order: idx, type: blk.type, html, text: blk.text, contentHash: blk.contentHash })
          .run();
      }
    });

    // Reset progress anchor if its block no longer exists (percent is the fallback).
    const item = tx.select().from(items).where(eq(items.id, itemId)).get();
    if (item?.progressBlockId != null && !keptIds.has(item.progressBlockId)) {
      tx.update(items).set({ progressBlockId: null, progressBlockOffset: null }).where(eq(items.id, itemId)).run();
    }

    tx.delete(assets).where(eq(assets.itemId, itemId)).run();
    for (const img of archivedImages) {
      tx.insert(assets)
        .values({ userId, itemId, filename: img.filename, mime: img.mime, bytes: img.bytes, createdAt: nowIso() })
        .onConflictDoNothing()
        .run();
    }

    const totalText = parsedBlocks.map((b) => b.text).join(' ');
    let leadImageUrl = meta.leadImageUrl;
    if (leadImageUrl) {
      const archived = archivedByUrl.get(leadImageUrl);
      if (archived) leadImageUrl = `/api/assets/${itemId}/${archived.filename}`;
    }
    tx.update(items)
      .set({
        url: meta.url,
        canonicalUrl: meta.canonicalUrl,
        title: meta.title,
        byline: meta.byline,
        siteName: meta.siteName,
        excerpt: meta.excerpt,
        publishedTime: meta.publishedTime,
        leadImageUrl,
        wordCount: countWords(totalText),
        savedAt: nowIso(),
        captureWarnings: warnings,
      })
      .where(eq(items.id, itemId))
      .run();

    tx.insert(idempotencyKeys)
      .values({ userId, key: idempotencyKey, itemId, createdAt: nowIso() })
      .onConflictDoNothing()
      .run();

    reindexItem(db, itemId);
  });
}

/**
 * After a re-save, annotations whose anchors no longer resolve are marked
 * orphaned (and resurrected if content returns). They are never deleted —
 * the UI exposes them for review (requirement 10).
 */
function refreshAnnotationOrphans(db: Db, itemId: number, itemType: 'article' | 'thread'): void {
  const rows = db.select().from(annotations).where(eq(annotations.itemId, itemId)).all();
  for (const row of rows) {
    const resolves = anchorResolves(db, itemId, itemType, row.anchor as AnnotationAnchor);
    if (row.orphaned === resolves) {
      db.update(annotations).set({ orphaned: !resolves }).where(eq(annotations.id, row.id)).run();
    }
  }
}

function collectImageUrls(parsedBlocks: ParsedBlock[], leadImageUrl: string | null): string[] {
  const urls: string[] = [];
  for (const blk of parsedBlocks) {
    if (!blk.html.includes('<img')) continue;
    const { document } = parseHTML(`<div id="r">${blk.html}</div>`);
    for (const img of Array.from((document.getElementById('r') as DomEl).querySelectorAll('img')) as DomEl[]) {
      const src: string = img.getAttribute('src') ?? '';
      if (/^https?:\/\//i.test(src)) urls.push(src);
    }
  }
  if (leadImageUrl && /^https?:\/\//i.test(leadImageUrl)) urls.push(leadImageUrl);
  return urls;
}

async function ingestArticle(
  db: Db,
  config: Config,
  userId: number,
  idempotencyKey: string,
  meta: ArticleMeta,
  parsedBlocks: ParsedBlock[],
  warnings: string[]
): Promise<CaptureResponse> {
  const priorItemId = existingIdempotentItem(db, userId, idempotencyKey);
  if (priorItemId !== null) {
    const item = db.select().from(items).where(eq(items.id, priorItemId)).get();
    if (item) return { itemId: item.id, created: false, type: 'article', title: item.title, warnings: [] };
  }

  if (parsedBlocks.length === 0) {
    throw new AppError('extraction_failed', 'No readable content could be extracted');
  }

  const { itemId, created } = findOrCreateItem(db, userId, {
    type: 'article',
    url: meta.url,
    canonicalUrl: meta.canonicalUrl,
    rootTweetId: null,
    title: meta.title,
  });

  try {
    const imageUrls = collectImageUrls(parsedBlocks, meta.leadImageUrl);
    const { archived, failed } = await archiveImages(imageUrls, itemAssetsDir(config, itemId), meta.url);
    const allWarnings = [...warnings];
    if (failed.length > 0) allWarnings.push(`${failed.length} image(s) could not be archived`);
    writeArticleContent(db, userId, itemId, meta, parsedBlocks, archived, idempotencyKey, allWarnings);
    if (!created) refreshAnnotationOrphans(db, itemId, 'article');
    return { itemId, created, type: 'article', title: meta.title, warnings: allWarnings };
  } catch (err) {
    if (created) {
      // Compensating cleanup: never leave a half-written new item or its assets.
      db.delete(items).where(eq(items.id, itemId)).run();
      removeItemAssets(itemAssetsDir(config, itemId));
    }
    throw err;
  }
}

/** POST /api/save — server-side fetch + extraction fallback path. */
export async function saveFromUrl(
  db: Db,
  config: Config,
  userId: number,
  req: SaveRequest
): Promise<CaptureResponse> {
  const priorItemId = existingIdempotentItem(db, userId, req.idempotencyKey);
  if (priorItemId !== null) {
    const item = db.select().from(items).where(eq(items.id, priorItemId)).get();
    if (item) return { itemId: item.id, created: false, type: item.type, title: item.title, warnings: [] };
  }

  let res;
  try {
    res = await safeFetch(req.url, {
      expectedMime: ['text/html', 'application/xhtml+xml'],
      maxCompressedBytes: 8 * 1024 * 1024,
      maxDecompressedBytes: 20 * 1024 * 1024,
    });
  } catch (err) {
    if (err instanceof SafeFetchError) {
      const blocked = err.reason === 'blocked_url' || err.reason === 'blocked_ip';
      throw new AppError(blocked ? 'fetch_blocked' : 'fetch_failed', err.message);
    }
    throw err;
  }

  let extracted;
  try {
    extracted = extractArticle(res.body.toString('utf8'), res.finalUrl);
  } catch (err) {
    if (err instanceof ExtractionError) throw new AppError('extraction_failed', err.message);
    throw err;
  }

  // rel=canonical is only trusted if it passes the same remote-URL safety rules.
  let canonicalUrl = normalizeUrl(res.finalUrl);
  if (extracted.relCanonical) {
    try {
      const candidate = pickCanonical(res.finalUrl, extracted.relCanonical);
      await validateRemoteUrl(candidate);
      canonicalUrl = candidate;
    } catch {
      // keep the fetched URL's normalization
    }
  }

  return ingestArticle(
    db,
    config,
    userId,
    req.idempotencyKey,
    {
      url: res.finalUrl,
      canonicalUrl,
      title: extracted.title,
      byline: extracted.byline,
      siteName: extracted.siteName,
      excerpt: extracted.excerpt,
      publishedTime: extracted.publishedTime,
      leadImageUrl: extracted.leadImageUrl,
    },
    extracted.blocks,
    []
  );
}

/** POST /api/captures with type:'article' — extension live-DOM capture. */
export async function captureArticle(
  db: Db,
  config: Config,
  userId: number,
  payload: ArticleCapture
): Promise<CaptureResponse> {
  let canonicalUrl: string;
  try {
    canonicalUrl = normalizeUrl(payload.canonicalURL ?? payload.url);
  } catch (err) {
    if (err instanceof UrlNormalizationError && payload.canonicalURL) {
      canonicalUrl = normalizeUrl(payload.url);
    } else {
      throw new AppError('bad_request', 'URL cannot be normalized');
    }
  }

  const parsedBlocks = blocksFromCapturedHtml(payload.contentHTML, payload.url);
  return ingestArticle(
    db,
    config,
    userId,
    payload.idempotencyKey,
    {
      url: payload.url,
      canonicalUrl,
      title: payload.title,
      byline: payload.byline ?? null,
      siteName: payload.siteName ?? null,
      excerpt: payload.excerpt ?? null,
      publishedTime: payload.publishedTime ?? null,
      leadImageUrl: payload.leadImageURL ?? null,
    },
    parsedBlocks,
    []
  );
}

/** POST /api/captures with type:'thread'. */
export async function captureThread(
  db: Db,
  config: Config,
  userId: number,
  payload: ThreadCapture
): Promise<CaptureResponse> {
  const priorItemId = existingIdempotentItem(db, userId, payload.idempotencyKey);
  if (priorItemId !== null) {
    const item = db.select().from(items).where(eq(items.id, priorItemId)).get();
    if (item) return { itemId: item.id, created: false, type: 'thread', title: item.title, warnings: [] };
  }

  const root = payload.tweets.find((t) => t.tweetId === payload.rootTweetId) ?? payload.tweets[0];
  if (!root) throw new AppError('bad_request', 'Thread capture contains no tweets');

  const title = root.text.length > 120 ? `${root.text.slice(0, 117)}…` : root.text || `Thread by @${root.authorHandle}`;
  let canonicalUrl: string;
  try {
    canonicalUrl = normalizeUrl(root.permalink);
  } catch {
    canonicalUrl = normalizeUrl(payload.url);
  }

  const { itemId, created } = findOrCreateItem(db, userId, {
    type: 'thread',
    url: payload.url,
    canonicalUrl,
    rootTweetId: payload.rootTweetId,
    title,
  });

  try {
    // Archive avatars and tweet media through the same bounded pipeline.
    const mediaUrls: string[] = [];
    for (const t of payload.tweets) {
      if (t.avatarUrl) mediaUrls.push(t.avatarUrl);
      for (const m of t.media) mediaUrls.push(m.url);
      if (t.quotedTweet?.avatarUrl) mediaUrls.push(t.quotedTweet.avatarUrl);
      for (const m of t.quotedTweet?.media ?? []) mediaUrls.push(m.url);
    }
    const { archived, failed } = await archiveImages(mediaUrls, itemAssetsDir(config, itemId), payload.url);
    const archivedByUrl = new Map(archived.map((a) => [a.originalUrl, a]));
    const localUrl = (u: string | null | undefined): string | null => {
      if (!u) return null;
      const a = archivedByUrl.get(u);
      return a ? `/api/assets/${itemId}/${a.filename}` : u;
    };

    const warnings = [...payload.captureWarnings];
    if (failed.length > 0) warnings.push(`${failed.length} media file(s) could not be archived`);

    db.transaction((tx) => {
      tx.delete(tweets).where(eq(tweets.itemId, itemId)).run();
      payload.tweets.forEach((t, idx) => {
        const quoted = t.quotedTweet
          ? {
              ...t.quotedTweet,
              avatarUrl: localUrl(t.quotedTweet.avatarUrl),
              media: t.quotedTweet.media.map((m) => ({ ...m, url: localUrl(m.url) ?? m.url })),
            }
          : null;
        tx.insert(tweets)
          .values({
            userId,
            itemId,
            position: idx,
            tweetId: t.tweetId,
            permalink: t.permalink,
            authorName: t.authorName,
            authorHandle: t.authorHandle,
            avatarUrl: localUrl(t.avatarUrl),
            text: t.text,
            timestamp: t.timestamp,
            entities: t.entities,
            media: t.media.map((m) => ({ ...m, url: localUrl(m.url) ?? m.url })),
            likeCount: t.likeCount ?? null,
            repostCount: t.repostCount ?? null,
            quotedTweet: quoted,
            replyToTweetId: t.replyToTweetId ?? null,
            parentTweetId: t.parentTweetId ?? null,
            quotedTweetId: t.quotedTweetId ?? null,
          })
          .run();
      });

      tx.delete(assets).where(eq(assets.itemId, itemId)).run();
      for (const img of archived) {
        tx.insert(assets)
          .values({ userId, itemId, filename: img.filename, mime: img.mime, bytes: img.bytes, createdAt: nowIso() })
          .onConflictDoNothing()
          .run();
      }

      const totalText = payload.tweets.map((t) => t.text).join(' ');
      tx.update(items)
        .set({
          url: payload.url,
          title,
          authorHandle: root.authorHandle,
          byline: root.authorName,
          siteName: 'X',
          excerpt: root.text.slice(0, 500),
          leadImageUrl: localUrl(root.avatarUrl),
          wordCount: countWords(totalText),
          savedAt: nowIso(),
          captureWarnings: warnings,
          publishedTime: root.timestamp,
        })
        .where(eq(items.id, itemId))
        .run();

      tx.insert(idempotencyKeys)
        .values({ userId, key: payload.idempotencyKey, itemId, createdAt: nowIso() })
        .onConflictDoNothing()
        .run();

      reindexItem(db, itemId);
    });

    if (!created) refreshAnnotationOrphans(db, itemId, 'thread');
    return { itemId, created, type: 'thread', title, warnings };
  } catch (err) {
    if (created) {
      db.delete(items).where(eq(items.id, itemId)).run();
      removeItemAssets(itemAssetsDir(config, itemId));
    }
    throw err;
  }
}
