import path from 'node:path';
import { Hono } from 'hono';
import { and, desc, eq, inArray, lt, sql } from 'drizzle-orm';
import {
  KnownTweetsQuery,
  ListItemsQuery,
  ProgressUpdateRequest,
  SearchQuery,
  UpdateItemRequest,
  type CountsResponse,
  type ItemDetail,
  type ItemSummary,
  type QuotedTweet,
  type SearchResult,
  type TweetEntity,
  type TweetMedia,
} from '@dogear/shared';
import { blocks, itemTags, items, tags, tweets } from '../db/schema';
import type { Db } from '../db/index';
import { AppError } from '../lib/errors';
import { removeItemAssets } from '../lib/archive-images';
import { parseSnippet, searchItems } from '../lib/fts';
import { parseBody, parseQuery, requireAuth, type AppEnv } from './middleware';

export const itemRoutes = new Hono<AppEnv>();
itemRoutes.use('*', requireAuth());

type ItemRow = typeof items.$inferSelect;

function tagsForItems(db: Db, itemIds: number[]): Map<number, string[]> {
  const map = new Map<number, string[]>();
  if (itemIds.length === 0) return map;
  const rows = db
    .select({ itemId: itemTags.itemId, name: tags.name })
    .from(itemTags)
    .innerJoin(tags, eq(tags.id, itemTags.tagId))
    .where(inArray(itemTags.itemId, itemIds))
    .all();
  for (const r of rows) {
    const list = map.get(r.itemId) ?? [];
    list.push(r.name);
    map.set(r.itemId, list);
  }
  return map;
}

function toSummary(row: ItemRow, itemTagNames: string[]): ItemSummary {
  return {
    id: row.id,
    type: row.type,
    title: row.title,
    url: row.url,
    canonicalUrl: row.canonicalUrl,
    siteName: row.siteName,
    byline: row.byline,
    authorHandle: row.authorHandle,
    excerpt: row.excerpt,
    leadImageUrl: row.leadImageUrl,
    wordCount: row.wordCount,
    favorite: row.favorite,
    archived: row.archived,
    createdAt: row.createdAt,
    savedAt: row.savedAt,
    publishedTime: row.publishedTime,
    progressPercent: row.progressPercent,
    tags: itemTagNames,
  };
}

itemRoutes.get('/items', (c) => {
  const db = c.get('db');
  const user = c.get('user');
  const q = parseQuery(c, ListItemsQuery);

  const conds = [eq(items.userId, user.id)];
  if (q.view === 'inbox') conds.push(eq(items.archived, false));
  if (q.view === 'archive') conds.push(eq(items.archived, true));
  if (q.view === 'favorites') conds.push(eq(items.favorite, true));
  if (q.filter === 'articles') conds.push(eq(items.type, 'article'));
  if (q.filter === 'threads') conds.push(eq(items.type, 'thread'));
  if (q.cursor) {
    const cursorId = Number(q.cursor);
    if (!Number.isInteger(cursorId)) throw new AppError('bad_request', 'Invalid cursor');
    conds.push(lt(items.id, cursorId));
  }
  if (q.tag) {
    const tagRow = db
      .select({ id: tags.id })
      .from(tags)
      .where(and(eq(tags.userId, user.id), eq(tags.name, q.tag)))
      .get();
    if (!tagRow) return c.json({ items: [], nextCursor: null });
    const tagged = db.select({ itemId: itemTags.itemId }).from(itemTags).where(eq(itemTags.tagId, tagRow.id)).all();
    const ids = tagged.map((t) => t.itemId);
    if (ids.length === 0) return c.json({ items: [], nextCursor: null });
    conds.push(inArray(items.id, ids));
  }

  const rows = db
    .select()
    .from(items)
    .where(and(...conds))
    .orderBy(desc(items.id))
    .limit(q.limit + 1)
    .all();

  const page = rows.slice(0, q.limit);
  const tagMap = tagsForItems(db, page.map((r) => r.id));
  return c.json({
    items: page.map((r) => toSummary(r, tagMap.get(r.id) ?? [])),
    nextCursor: rows.length > q.limit ? String(page[page.length - 1]?.id ?? '') : null,
  });
});

itemRoutes.get('/counts', (c) => {
  const db = c.get('db');
  const user = c.get('user');
  const count = (where: ReturnType<typeof and>) =>
    db.select({ n: sql<number>`count(*)` }).from(items).where(where).get()?.n ?? 0;

  const tagRows = db
    .select({ name: tags.name, count: sql<number>`count(${itemTags.itemId})` })
    .from(tags)
    .leftJoin(itemTags, eq(itemTags.tagId, tags.id))
    .where(eq(tags.userId, user.id))
    .groupBy(tags.id)
    .all();

  const res: CountsResponse = {
    inbox: count(and(eq(items.userId, user.id), eq(items.archived, false))),
    archive: count(and(eq(items.userId, user.id), eq(items.archived, true))),
    favorites: count(and(eq(items.userId, user.id), eq(items.favorite, true))),
    tags: tagRows.map((t) => ({ name: t.name, count: t.count })),
  };
  return c.json(res);
});

function getOwnedItem(db: Db, userId: number, itemId: number): ItemRow {
  if (!Number.isInteger(itemId)) throw new AppError('bad_request', 'Invalid item id');
  const row = db
    .select()
    .from(items)
    .where(and(eq(items.id, itemId), eq(items.userId, userId)))
    .get();
  if (!row) throw new AppError('not_found', 'Item not found');
  return row;
}

itemRoutes.get('/items/:id', (c) => {
  const db = c.get('db');
  const user = c.get('user');
  const row = getOwnedItem(db, user.id, Number(c.req.param('id')));

  const blockRows = db
    .select()
    .from(blocks)
    .where(eq(blocks.itemId, row.id))
    .orderBy(blocks.order)
    .all();
  const tweetRows = db
    .select()
    .from(tweets)
    .where(eq(tweets.itemId, row.id))
    .orderBy(tweets.position)
    .all();
  const tagMap = tagsForItems(db, [row.id]);

  const detail: ItemDetail = {
    ...toSummary(row, tagMap.get(row.id) ?? []),
    blocks: blockRows.map((b) => ({
      id: b.id,
      order: b.order,
      type: b.type as ItemDetail['blocks'][number]['type'],
      html: b.html,
      text: b.text,
      contentHash: b.contentHash,
    })),
    tweets: tweetRows.map((t) => ({
      id: t.id,
      tweetId: t.tweetId,
      permalink: t.permalink,
      authorName: t.authorName,
      authorHandle: t.authorHandle,
      avatarUrl: t.avatarUrl,
      text: t.text,
      timestamp: t.timestamp,
      entities: t.entities as TweetEntity[],
      media: t.media as TweetMedia[],
      likeCount: t.likeCount,
      repostCount: t.repostCount,
      quotedTweet: t.quotedTweet as QuotedTweet | null,
    })),
    captureWarnings: row.captureWarnings,
    progressBlockId: row.progressBlockId,
    progressBlockOffset: row.progressBlockOffset,
  };
  return c.json(detail);
});

itemRoutes.patch('/items/:id', async (c) => {
  const db = c.get('db');
  const user = c.get('user');
  const row = getOwnedItem(db, user.id, Number(c.req.param('id')));
  const body = await parseBody(c, UpdateItemRequest);

  db.transaction((tx) => {
    const patch: Partial<typeof items.$inferInsert> = {};
    if (body.favorite !== undefined) patch.favorite = body.favorite;
    if (body.archived !== undefined) patch.archived = body.archived;
    if (Object.keys(patch).length > 0) {
      tx.update(items).set(patch).where(eq(items.id, row.id)).run();
    }
    if (body.tags !== undefined) {
      tx.delete(itemTags).where(eq(itemTags.itemId, row.id)).run();
      for (const name of body.tags) {
        const trimmed = name.trim();
        if (!trimmed) continue;
        let tagRow = tx
          .select({ id: tags.id })
          .from(tags)
          .where(and(eq(tags.userId, user.id), eq(tags.name, trimmed)))
          .get();
        if (!tagRow) {
          tagRow = tx.insert(tags).values({ userId: user.id, name: trimmed }).returning({ id: tags.id }).get();
        }
        tx.insert(itemTags).values({ itemId: row.id, tagId: tagRow.id }).onConflictDoNothing().run();
      }
    }
  });

  const updated = getOwnedItem(db, user.id, row.id);
  const tagMap = tagsForItems(db, [row.id]);
  return c.json(toSummary(updated, tagMap.get(row.id) ?? []));
});

itemRoutes.delete('/items/:id', (c) => {
  const db = c.get('db');
  const user = c.get('user');
  const row = getOwnedItem(db, user.id, Number(c.req.param('id')));
  db.transaction(() => {
    db.delete(items).where(eq(items.id, row.id)).run();
    db.$client.prepare('DELETE FROM items_fts WHERE rowid = ?').run(row.id);
  });

  try {
    removeItemAssets(path.join(c.get('config').assetsDir, String(row.id)));
  } catch (err) {
    c.get('logger').error({ err, itemId: row.id }, 'failed to remove deleted item assets');
  }

  return c.json({ ok: true });
});

itemRoutes.post('/items/:id/progress', async (c) => {
  const db = c.get('db');
  const user = c.get('user');
  const row = getOwnedItem(db, user.id, Number(c.req.param('id')));
  const body = await parseBody(c, ProgressUpdateRequest);

  if (body.blockId != null) {
    const blk = db
      .select({ id: blocks.id, itemId: blocks.itemId })
      .from(blocks)
      .where(eq(blocks.id, body.blockId))
      .get();
    if (!blk || blk.itemId !== row.id) throw new AppError('bad_request', 'Block does not belong to this item');
  }

  db.update(items)
    .set({
      progressPercent: Math.round(body.percent),
      progressBlockId: body.blockId ?? null,
      progressBlockOffset: body.blockOffset ?? null,
    })
    .where(eq(items.id, row.id))
    .run();
  return c.json({ ok: true });
});

itemRoutes.get('/search', (c) => {
  const db = c.get('db');
  const user = c.get('user');
  const q = parseQuery(c, SearchQuery);
  const hits = searchItems(db, user.id, q.q, q.limit);
  const ids = hits.map((h) => h.itemId);
  if (ids.length === 0) return c.json({ results: [] });
  const rows = db.select().from(items).where(inArray(items.id, ids)).all();
  const byId = new Map(rows.map((r) => [r.id, r]));
  const tagMap = tagsForItems(db, ids);
  const results: SearchResult[] = [];
  for (const hit of hits) {
    const row = byId.get(hit.itemId);
    if (!row) continue;
    results.push({
      item: toSummary(row, tagMap.get(row.id) ?? []),
      snippet: parseSnippet(hit.snippet),
    });
  }
  return c.json({ results });
});

itemRoutes.get('/tweets/known', (c) => {
  const db = c.get('db');
  const user = c.get('user');
  const q = parseQuery(c, KnownTweetsQuery);
  const conds = [eq(tweets.userId, user.id)];
  if (q.cursor) {
    const cur = Number(q.cursor);
    if (!Number.isInteger(cur)) throw new AppError('bad_request', 'Invalid cursor');
    conds.push(lt(tweets.id, cur));
  }
  const rows = db
    .select({ id: tweets.id, tweetId: tweets.tweetId })
    .from(tweets)
    .where(and(...conds))
    .orderBy(desc(tweets.id))
    .limit(q.limit + 1)
    .all();
  const page = rows.slice(0, q.limit);
  return c.json({
    tweetIds: [...new Set(page.map((r) => r.tweetId))],
    nextCursor: rows.length > q.limit ? String(page[page.length - 1]?.id ?? '') : null,
  });
});
