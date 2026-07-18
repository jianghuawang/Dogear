import { Hono } from 'hono';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import {
  TargetLanguage,
  TranslateRequest,
  TranslationSettingsUpdate,
  type TranslationSettingsResponse,
} from '@dogear/shared';
import { settings } from '../db/schema';
import { AppError } from '../lib/errors';
import { limiters } from '../lib/rate-limit';
import { DEFAULT_MODEL, getTranslationConfig, testTranslation, translateBlocks, translateText } from '../services/translate';
import { parseBody, rateLimit, requireAuth, type AppEnv } from './middleware';

export const translateRoutes = new Hono<AppEnv>();
translateRoutes.use('*', requireAuth());

function maskKey(key: string | null): string | null {
  if (!key) return null;
  if (key.length <= 8) return '••••';
  return `${key.slice(0, 6)}…${key.slice(-4)}`;
}

translateRoutes.get('/settings/translation', (c) => {
  const db = c.get('db');
  const user = c.get('user');
  const cfg = getTranslationConfig(db, user.id);
  const res: TranslationSettingsResponse = {
    apiKeyMasked: maskKey(cfg.apiKey),
    model: cfg.model,
    targetLanguage: (cfg.targetLanguage as TranslationSettingsResponse['targetLanguage']) ?? 'en',
  };
  return c.json(res);
});

translateRoutes.put('/settings/translation', async (c) => {
  const db = c.get('db');
  const user = c.get('user');
  const body = await parseBody(c, TranslationSettingsUpdate);
  const existing = db.select().from(settings).where(eq(settings.userId, user.id)).get();
  const patch = {
    ...(body.apiKey !== undefined ? { openrouterKey: body.apiKey } : {}),
    ...(body.model !== undefined ? { translationModel: body.model } : {}),
    ...(body.targetLanguage !== undefined ? { targetLanguage: body.targetLanguage } : {}),
  };
  if (existing) {
    db.update(settings).set(patch).where(eq(settings.userId, user.id)).run();
  } else {
    db.insert(settings)
      .values({ userId: user.id, translationModel: body.model ?? DEFAULT_MODEL, targetLanguage: body.targetLanguage ?? 'en', openrouterKey: body.apiKey ?? null })
      .run();
  }
  const cfg = getTranslationConfig(db, user.id);
  return c.json({
    apiKeyMasked: maskKey(cfg.apiKey),
    model: cfg.model,
    targetLanguage: cfg.targetLanguage,
  });
});

translateRoutes.post('/settings/translation/clear', (c) => {
  const db = c.get('db');
  const user = c.get('user');
  db.update(settings).set({ openrouterKey: null }).where(eq(settings.userId, user.id)).run();
  return c.json({ ok: true });
});

translateRoutes.post('/settings/translation/test', rateLimit(limiters.translate), async (c) => {
  const db = c.get('db');
  const user = c.get('user');
  return c.json(await testTranslation(db, user.id));
});

translateRoutes.post('/translate', rateLimit(limiters.translate), async (c) => {
  const db = c.get('db');
  const user = c.get('user');
  const body = await parseBody(c, TranslateRequest);
  const blocksOut = await translateBlocks(db, user.id, body.itemId, body.blockIds, body.targetLanguage);
  return c.json({ blocks: blocksOut });
});

const SelectionTranslateRequest = z.object({
  text: z.string().min(1).max(5000),
  targetLanguage: TargetLanguage,
});

translateRoutes.post('/translate/selection', rateLimit(limiters.translate), async (c) => {
  const db = c.get('db');
  const user = c.get('user');
  const body = await parseBody(c, SelectionTranslateRequest);
  if (!body.text.trim()) throw new AppError('bad_request', 'Nothing to translate');
  const text = await translateText(db, user.id, body.text, body.targetLanguage);
  return c.json({ text });
});
