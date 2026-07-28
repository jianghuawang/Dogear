import { Buffer } from 'node:buffer';
import { Hono, type Context } from 'hono';
import { AppError } from '../lib/errors';
import { limiters } from '../lib/rate-limit';
import { readBodyCapped } from '../lib/read-body';
import { exportJson, exportMarkdownZip, importOmnivoreZip, importPocketCsv, importPocketHtml } from '../services/import-export';
import { rateLimit, requireAuth, type AppEnv } from './middleware';

export const importExportRoutes = new Hono<AppEnv>();
importExportRoutes.use('*', requireAuth());

const MAX_UPLOAD_BYTES = 100 * 1024 * 1024; // compressed upload cap

async function readUpload(c: Context<AppEnv>): Promise<Buffer> {
  // The cap is enforced while streaming, so a chunked request that declares
  // no Content-Length cannot be buffered in full before being rejected.
  const buf = await readBodyCapped(c.req.raw, MAX_UPLOAD_BYTES);
  if (buf.length === 0) throw new AppError('bad_request', 'Empty upload');
  return buf;
}

importExportRoutes.post('/import/omnivore', rateLimit(limiters.importExport), async (c) => {
  const body = await readUpload(c);
  const report = await importOmnivoreZip(c.get('db'), c.get('user').id, body);
  return c.json(report);
});

importExportRoutes.post('/import/pocket-csv', rateLimit(limiters.importExport), async (c) => {
  const body = await readUpload(c);
  const report = importPocketCsv(c.get('db'), c.get('user').id, body.toString('utf8'));
  return c.json(report);
});

importExportRoutes.post('/import/pocket-html', rateLimit(limiters.importExport), async (c) => {
  const body = await readUpload(c);
  const report = importPocketHtml(c.get('db'), c.get('user').id, body.toString('utf8'));
  return c.json(report);
});

importExportRoutes.get('/export/json', rateLimit(limiters.importExport), (c) => {
  const data = exportJson(c.get('db'), c.get('user').id);
  c.header('Content-Disposition', 'attachment; filename="dogear-export.json"');
  return c.json(data);
});

importExportRoutes.get('/export/markdown', rateLimit(limiters.importExport), async (c) => {
  const zip = await exportMarkdownZip(c.get('db'), c.get('user').id);
  return c.body(new Uint8Array(zip), 200, {
    'Content-Type': 'application/zip',
    'Content-Disposition': 'attachment; filename="dogear-markdown-export.zip"',
    'X-Content-Type-Options': 'nosniff',
  });
});
