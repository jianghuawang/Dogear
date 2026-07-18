import fs from 'node:fs';
import path from 'node:path';
import { Hono } from 'hono';
import { and, eq } from 'drizzle-orm';
import { assets, items } from '../db/schema';
import { AppError } from '../lib/errors';
import { requireAuth, type AppEnv } from './middleware';

export const assetRoutes = new Hono<AppEnv>();
assetRoutes.use('*', requireAuth());

/**
 * Authenticated, user-scoped asset delivery (requirement 6):
 * nosniff, attachment-safe Content-Disposition, inert CSP.
 */
assetRoutes.get('/assets/:itemId/:filename', (c) => {
  const db = c.get('db');
  const config = c.get('config');
  const user = c.get('user');
  const itemId = Number(c.req.param('itemId'));
  const filename = c.req.param('filename');

  if (!Number.isInteger(itemId) || !/^[a-z0-9]+\.[a-z0-9]+$/i.test(filename)) {
    throw new AppError('bad_request', 'Invalid asset reference');
  }

  const item = db
    .select({ id: items.id })
    .from(items)
    .where(and(eq(items.id, itemId), eq(items.userId, user.id)))
    .get();
  if (!item) throw new AppError('not_found', 'Asset not found');

  const asset = db
    .select()
    .from(assets)
    .where(and(eq(assets.itemId, itemId), eq(assets.filename, filename), eq(assets.userId, user.id)))
    .get();
  if (!asset) throw new AppError('not_found', 'Asset not found');

  const filePath = path.join(config.assetsDir, String(itemId), filename);
  const resolved = path.resolve(filePath);
  if (!resolved.startsWith(path.resolve(config.assetsDir) + path.sep)) {
    throw new AppError('bad_request', 'Invalid asset path');
  }
  let body: Buffer;
  try {
    body = fs.readFileSync(resolved);
  } catch {
    throw new AppError('not_found', 'Asset not found');
  }

  return c.body(new Uint8Array(body), 200, {
    'Content-Type': asset.mime,
    'X-Content-Type-Options': 'nosniff',
    'Content-Disposition': `inline; filename="${filename}"`,
    'Content-Security-Policy': "default-src 'none'; sandbox",
    'Cache-Control': 'private, max-age=31536000, immutable',
  });
});
