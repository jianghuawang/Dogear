import { Hono } from 'hono';
import { z } from 'zod';
import { CapturePayload, SaveRequest, ThreadCapture } from '@dogear/shared';
import { limiters } from '../lib/rate-limit';
import { captureArticle, captureThread, saveFromUrl } from '../services/capture';
import { AppError } from '../lib/errors';
import { parseBody, rateLimit, requireAuth, type AppEnv } from './middleware';

export const captureRoutes = new Hono<AppEnv>();
captureRoutes.use('*', requireAuth());

captureRoutes.post('/save', rateLimit(limiters.remoteFetch), async (c) => {
  const body = await parseBody(c, SaveRequest);
  const res = await saveFromUrl(c.get('db'), c.get('config'), c.get('user').id, body);
  return c.json(res, res.created ? 201 : 200);
});

/**
 * Idempotent batch capture for the X bookmarks importer (requirement 5).
 * At most 20 captures per batch; each entry succeeds or fails individually
 * and the client must never mark a failed entry imported.
 */
const BatchRequest = z.object({ captures: z.array(ThreadCapture).min(1).max(20) });

captureRoutes.post('/captures/batch', rateLimit(limiters.capture), async (c) => {
  const body = await parseBody(c, BatchRequest);
  const db = c.get('db');
  const config = c.get('config');
  const userId = c.get('user').id;
  const results: Array<{ rootTweetId: string; ok: boolean; itemId?: number; created?: boolean; error?: string }> = [];
  for (const capture of body.captures) {
    try {
      const res = await captureThread(db, config, userId, capture);
      results.push({ rootTweetId: capture.rootTweetId, ok: true, itemId: res.itemId, created: res.created });
    } catch (err) {
      results.push({
        rootTweetId: capture.rootTweetId,
        ok: false,
        error: err instanceof AppError ? err.message : 'capture failed',
      });
    }
  }
  return c.json({ results });
});

captureRoutes.post('/captures', rateLimit(limiters.capture), async (c) => {
  const body = await parseBody(c, CapturePayload);
  const db = c.get('db');
  const config = c.get('config');
  const userId = c.get('user').id;
  const res =
    body.type === 'article'
      ? await captureArticle(db, config, userId, body)
      : await captureThread(db, config, userId, body);
  return c.json(res, res.created ? 201 : 200);
});
