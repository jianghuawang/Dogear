import { Hono } from 'hono';
import { CapturePayload, SaveRequest } from '@dogear/shared';
import { limiters } from '../lib/rate-limit';
import { captureArticle, captureThread, saveFromUrl } from '../services/capture';
import { parseBody, rateLimit, requireAuth, type AppEnv } from './middleware';

export const captureRoutes = new Hono<AppEnv>();
captureRoutes.use('*', requireAuth());

captureRoutes.post('/save', rateLimit(limiters.remoteFetch), async (c) => {
  const body = await parseBody(c, SaveRequest);
  const res = await saveFromUrl(c.get('db'), c.get('config'), c.get('user').id, body);
  return c.json(res, res.created ? 201 : 200);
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
