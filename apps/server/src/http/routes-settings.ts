import { Hono } from 'hono';
import { eq } from 'drizzle-orm';
import { ReaderPrefs } from '@dogear/shared';
import { settings } from '../db/schema';
import { parseBody, requireAuth, type AppEnv } from './middleware';

export const settingsRoutes = new Hono<AppEnv>();
settingsRoutes.use('*', requireAuth());

settingsRoutes.get('/settings/reader', (c) => {
  const db = c.get('db');
  const user = c.get('user');
  const row = db.select().from(settings).where(eq(settings.userId, user.id)).get();
  const parsed = ReaderPrefs.safeParse(row?.readerPrefs ?? {});
  return c.json(parsed.success ? parsed.data : ReaderPrefs.parse({}));
});

settingsRoutes.put('/settings/reader', async (c) => {
  const db = c.get('db');
  const user = c.get('user');
  const prefs = await parseBody(c, ReaderPrefs);
  db.insert(settings)
    .values({ userId: user.id, readerPrefs: prefs })
    .onConflictDoUpdate({ target: settings.userId, set: { readerPrefs: prefs } })
    .run();
  return c.json(prefs);
});
