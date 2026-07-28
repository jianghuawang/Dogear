import fs from 'node:fs';
import path from 'node:path';
import { Hono } from 'hono';
import { ZodError } from 'zod';
import type { Config } from './config';
import type { Db } from './db/index';
import { AppError, errorResponse } from './lib/errors';
import type { Logger } from './lib/logger';
import { requestContext, securityHeaders, type AppEnv } from './http/middleware';
import { authRoutes } from './http/routes-auth';
import { captureRoutes } from './http/routes-capture';
import { itemRoutes } from './http/routes-items';
import { assetRoutes } from './http/routes-assets';
import { settingsRoutes } from './http/routes-settings';
import { annotationRoutes } from './http/routes-annotations';
import { translateRoutes } from './http/routes-translate';
import { importExportRoutes } from './http/routes-import-export';

const VERSION = '0.1.0';

const STATIC_MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.map': 'application/json',
};

export function createApp(db: Db, config: Config, logger: Logger): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  app.use('*', requestContext(db, config, logger));
  app.use('*', securityHeaders());

  app.onError((err, c) => {
    if (err instanceof AppError) {
      if (err.code === 'internal') c.get('logger')?.error({ err: err.message }, 'internal error');
      return errorResponse(c, err);
    }
    if (err instanceof ZodError) {
      return errorResponse(c, new AppError('validation_failed', 'Validation failed', err.flatten()));
    }
    c.get('logger')?.error({ err: err.message, stack: err.stack }, 'unhandled error');
    return errorResponse(c, new AppError('internal', 'Internal server error'));
  });

  app.get('/api/health', (c) => c.json({ status: 'ok', version: VERSION }));

  app.route('/api', authRoutes);
  app.route('/api', captureRoutes);
  app.route('/api', itemRoutes);
  app.route('/api', assetRoutes);
  app.route('/api', settingsRoutes);
  app.route('/api', annotationRoutes);
  app.route('/api', translateRoutes);
  app.route('/api', importExportRoutes);

  // Unknown API routes are 404 JSON — never the SPA fallback (requirement 1).
  app.all('/api/*', (c) =>
    errorResponse(c, new AppError('not_found', `No such API route: ${c.req.method} ${c.req.path}`))
  );

  /**
   * Content Security Policy for the app shell — the second line of defense
   * behind the HTML sanitizer, for the one place sanitized third-party HTML
   * is injected (web Reader's ArticleBody).
   *
   * `script-src 'self'` is exact, not aspirational: the built index.html
   * carries no inline script, only hashed module bundles and the PWA's
   * external registerSW.js. `style-src` must keep 'unsafe-inline' because
   * React sets element style attributes throughout. `img-src` must keep
   * https: because imported Omnivore/Pocket articles intentionally retain
   * remote image URLs (D-008) rather than archiving them.
   */
  const APP_CSP = [
    "default-src 'self'",
    "base-uri 'self'",
    "object-src 'none'",
    "frame-ancestors 'none'",
    "form-action 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: https:",
    "font-src 'self'",
    "connect-src 'self'",
    "manifest-src 'self'",
    "worker-src 'self'",
  ].join('; ');

  // Static SPA with index.html fallback.
  if (config.webDistDir && fs.existsSync(config.webDistDir)) {
    const distDir = path.resolve(config.webDistDir);
    app.get('*', (c) => {
      let urlPath: string;
      try {
        urlPath = decodeURIComponent(new URL(c.req.url).pathname);
      } catch {
        // Malformed percent-escape: a bad request, not a server fault.
        urlPath = '/';
      }
      let filePath = path.resolve(path.join(distDir, urlPath));
      if (!filePath.startsWith(distDir + path.sep) && filePath !== distDir) {
        filePath = path.join(distDir, 'index.html');
      }
      if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
        filePath = path.join(distDir, 'index.html');
      }
      if (!fs.existsSync(filePath)) return c.text('Not found', 404);
      const ext = path.extname(filePath).toLowerCase();
      const mime = STATIC_MIME[ext] ?? 'application/octet-stream';
      const isHashedAsset = /\/assets\//.test(filePath) || ext === '.woff2';
      return c.body(new Uint8Array(fs.readFileSync(filePath)), 200, {
        'Content-Type': mime,
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': APP_CSP,
        'Cache-Control': isHashedAsset ? 'public, max-age=31536000, immutable' : 'no-cache',
      });
    });
  }

  return app;
}
