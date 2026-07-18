import { Hono } from 'hono';
import { and, eq } from 'drizzle-orm';
import {
  AnnotationAnchor,
  CreateAnnotationRequest,
  UpdateAnnotationRequest,
  resolveTextQuote,
  tweetAnchorValid,
  type AnnotationResponse,
} from '@dogear/shared';
import type { Db } from '../db/index';
import { annotations, blocks, items, tweets } from '../db/schema';
import { nowIso } from '../lib/auth';
import { AppError } from '../lib/errors';
import { reindexItem } from '../lib/fts';
import { parseBody, requireAuth, type AppEnv } from './middleware';

export const annotationRoutes = new Hono<AppEnv>();
annotationRoutes.use('*', requireAuth());

export function itemPlainText(db: Db, itemId: number, type: 'article' | 'thread'): string {
  if (type === 'article') {
    return db
      .select({ text: blocks.text })
      .from(blocks)
      .where(eq(blocks.itemId, itemId))
      .orderBy(blocks.order)
      .all()
      .map((b) => b.text)
      .join('\n');
  }
  return db
    .select({ text: tweets.text })
    .from(tweets)
    .where(eq(tweets.itemId, itemId))
    .orderBy(tweets.position)
    .all()
    .map((t) => t.text)
    .join('\n');
}

/** Determine whether an anchor currently resolves against its item's content. */
export function anchorResolves(db: Db, itemId: number, itemType: 'article' | 'thread', anchor: AnnotationAnchor): boolean {
  if (anchor.kind === 'textQuote') {
    const text = itemPlainText(db, itemId, itemType);
    return resolveTextQuote(text, anchor) !== null;
  }
  const tweet = db
    .select({ text: tweets.text })
    .from(tweets)
    .where(and(eq(tweets.itemId, itemId), eq(tweets.tweetId, anchor.tweetId)))
    .get();
  if (!tweet) return false;
  return tweetAnchorValid(tweet.text, anchor.start, anchor.end, anchor.exact);
}

function toResponse(row: typeof annotations.$inferSelect): AnnotationResponse {
  return {
    id: row.id,
    itemId: row.itemId,
    kind: row.kind,
    color: row.color as AnnotationResponse['color'],
    anchor: row.anchor as AnnotationResponse['anchor'],
    note: row.note,
    orphaned: row.orphaned,
    createdAt: row.createdAt,
  };
}

annotationRoutes.post('/annotations', async (c) => {
  const db = c.get('db');
  const user = c.get('user');
  const body = await parseBody(c, CreateAnnotationRequest);

  const item = db
    .select({ id: items.id, type: items.type })
    .from(items)
    .where(and(eq(items.id, body.itemId), eq(items.userId, user.id)))
    .get();
  if (!item) throw new AppError('not_found', 'Item not found');

  if (body.anchor.kind === 'textQuote' && item.type === 'thread') {
    throw new AppError('bad_request', 'Thread annotations use tweetOffset anchors');
  }
  if (body.anchor.kind === 'tweetOffset' && item.type === 'article') {
    throw new AppError('bad_request', 'Article annotations use textQuote anchors');
  }

  // Never silently attach to a low-confidence location: an anchor that does
  // not resolve at creation time is rejected outright.
  if (!anchorResolves(db, item.id, item.type, body.anchor)) {
    throw new AppError('conflict', 'The selected text could not be anchored unambiguously; annotation not created');
  }

  const row = db
    .insert(annotations)
    .values({
      userId: user.id,
      itemId: item.id,
      kind: body.kind,
      color: body.color,
      anchor: body.anchor,
      note: body.note ?? null,
      orphaned: false,
      createdAt: nowIso(),
      updatedAt: nowIso(),
    })
    .returning()
    .get();
  reindexItem(db, item.id);
  return c.json(toResponse(row), 201);
});

annotationRoutes.get('/items/:id/annotations', (c) => {
  const db = c.get('db');
  const user = c.get('user');
  const itemId = Number(c.req.param('id'));
  const item = db
    .select({ id: items.id })
    .from(items)
    .where(and(eq(items.id, itemId), eq(items.userId, user.id)))
    .get();
  if (!item) throw new AppError('not_found', 'Item not found');
  const rows = db.select().from(annotations).where(eq(annotations.itemId, itemId)).all();
  return c.json({ annotations: rows.map(toResponse) });
});

annotationRoutes.get('/annotations', (c) => {
  const db = c.get('db');
  const user = c.get('user');
  const rows = db.select().from(annotations).where(eq(annotations.userId, user.id)).all();
  return c.json({ annotations: rows.map(toResponse) });
});

annotationRoutes.patch('/annotations/:id', async (c) => {
  const db = c.get('db');
  const user = c.get('user');
  const id = Number(c.req.param('id'));
  const body = await parseBody(c, UpdateAnnotationRequest);
  const row = db
    .select()
    .from(annotations)
    .where(and(eq(annotations.id, id), eq(annotations.userId, user.id)))
    .get();
  if (!row) throw new AppError('not_found', 'Annotation not found');
  const updated = db
    .update(annotations)
    .set({
      ...(body.color !== undefined ? { color: body.color } : {}),
      ...(body.note !== undefined ? { note: body.note } : {}),
      updatedAt: nowIso(),
    })
    .where(eq(annotations.id, id))
    .returning()
    .get();
  reindexItem(db, row.itemId);
  return c.json(toResponse(updated));
});

annotationRoutes.delete('/annotations/:id', (c) => {
  const db = c.get('db');
  const user = c.get('user');
  const id = Number(c.req.param('id'));
  const row = db
    .select()
    .from(annotations)
    .where(and(eq(annotations.id, id), eq(annotations.userId, user.id)))
    .get();
  if (!row) throw new AppError('not_found', 'Annotation not found');
  db.delete(annotations).where(eq(annotations.id, id)).run();
  reindexItem(db, row.itemId);
  return c.json({ ok: true });
});
