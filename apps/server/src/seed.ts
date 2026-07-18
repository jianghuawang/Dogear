/**
 * Deterministic seed script (requirement 14): creates a demo user, sample
 * articles, a thread, tags, reading progress, and annotations.
 *
 *   pnpm --filter @dogear/server seed
 *
 * Idempotent: captures dedupe by canonical URL / root tweet id.
 */
import { eq } from 'drizzle-orm';
import { loadConfig } from './config';
import { closeDb, openDb } from './db';
import { annotations, items, users } from './db/schema';
import { createApiToken, hashPassword, nowIso } from './lib/auth';
import { captureArticle, captureThread } from './services/capture';
import { reindexItem } from './lib/fts';

const SEED_EMAIL = 'demo@dogear.local';
const SEED_PASSWORD = 'demo-password-123';

async function main(): Promise<void> {
  const config = loadConfig();
  const db = openDb({ dbPath: config.dbPath, assetsDir: config.assetsDir });

  let user = db.select().from(users).where(eq(users.email, SEED_EMAIL)).get();
  if (!user) {
    user = db
      .insert(users)
      .values({ email: SEED_EMAIL, passwordHash: await hashPassword(SEED_PASSWORD), createdAt: nowIso() })
      .returning()
      .get();
    const { token } = createApiToken(db, user.id, 'seed-token');
    console.log(`Created seed user ${SEED_EMAIL} / ${SEED_PASSWORD}`);
    console.log(`API token (shown once): ${token}`);
  }

  const article1 = await captureArticle(db, config, user.id, {
    type: 'article',
    idempotencyKey: '5eed0000-0000-4000-8000-000000000001',
    url: 'https://example.com/essays/attention',
    canonicalURL: 'https://example.com/essays/attention',
    title: 'How to Pay Attention',
    byline: 'A. Writer',
    siteName: 'Example Essays',
    publishedTime: '2025-11-02T09:00:00Z',
    contentHTML:
      '<p>Attention is the rarest and purest form of generosity, and almost nobody knows how to give it anymore.</p>' +
      '<h2>The cost of switching</h2>' +
      '<p>Every context switch taxes working memory. The bill arrives later, as fatigue you cannot explain.</p>' +
      '<blockquote>The shortest way to do many things is to do only one thing at a time.</blockquote>' +
      '<p>Reading long-form text is strength training for the attention span. Start small and be consistent.</p>',
    textContent:
      'Attention is the rarest and purest form of generosity, and almost nobody knows how to give it anymore. The cost of switching. Every context switch taxes working memory. The bill arrives later, as fatigue you cannot explain. The shortest way to do many things is to do only one thing at a time. Reading long-form text is strength training for the attention span. Start small and be consistent.',
    excerpt: 'Attention is the rarest and purest form of generosity.',
  });

  await captureArticle(db, config, user.id, {
    type: 'article',
    idempotencyKey: '5eed0000-0000-4000-8000-000000000002',
    url: 'https://example.com/notes/sqlite',
    canonicalURL: 'https://example.com/notes/sqlite',
    title: 'SQLite Is All You Need',
    byline: 'DB Enthusiast',
    siteName: 'Example Notes',
    publishedTime: '2025-12-14T12:00:00Z',
    contentHTML:
      '<p>For a single-node application, SQLite in WAL mode outperforms most network databases while being dramatically simpler to operate.</p>' +
      '<p>Backups are a file copy. Migrations are a transaction. The failure modes fit in your head.</p>',
    textContent:
      'For a single-node application, SQLite in WAL mode outperforms most network databases while being dramatically simpler to operate. Backups are a file copy. Migrations are a transaction. The failure modes fit in your head.',
    excerpt: 'SQLite in WAL mode outperforms most network databases.',
  });

  const thread = await captureThread(db, config, user.id, {
    type: 'thread',
    idempotencyKey: '5eed0000-0000-4000-8000-000000000003',
    rootTweetId: '1750000000000000001',
    url: 'https://x.com/builder/status/1750000000000000001',
    captureWarnings: [],
    tweets: [
      {
        tweetId: '1750000000000000001',
        permalink: 'https://x.com/builder/status/1750000000000000001',
        authorName: 'The Builder',
        authorHandle: 'builder',
        avatarUrl: null,
        text: 'Thread: everything I learned shipping a self-hosted app in 30 days 🧵',
        timestamp: '2026-01-05T16:00:00.000Z',
        entities: [],
        media: [],
        likeCount: 1200,
        repostCount: 300,
      },
      {
        tweetId: '1750000000000000002',
        permalink: 'https://x.com/builder/status/1750000000000000002',
        authorName: 'The Builder',
        authorHandle: 'builder',
        avatarUrl: null,
        text: '1/ Boring tech wins. SQLite + one binary beats a k8s cluster you have to babysit.',
        timestamp: '2026-01-05T16:02:00.000Z',
        entities: [],
        media: [],
        replyToTweetId: '1750000000000000001',
      },
      {
        tweetId: '1750000000000000003',
        permalink: 'https://x.com/builder/status/1750000000000000003',
        authorName: 'The Builder',
        authorHandle: 'builder',
        avatarUrl: null,
        text: '2/ Write the README before the code. If you cannot explain the deploy story in five lines, neither can your users.',
        timestamp: '2026-01-05T16:05:00.000Z',
        entities: [],
        media: [],
        replyToTweetId: '1750000000000000002',
      },
    ],
  });

  // Tags, progress, and annotations on the first article.
  const { itemTags: itemTagsTable, tags: tagsTable, blocks } = await import('./db/schema');
  let tag = db.select().from(tagsTable).where(eq(tagsTable.name, 'focus')).get();
  if (!tag) tag = db.insert(tagsTable).values({ userId: user.id, name: 'focus' }).returning().get();
  db.insert(itemTagsTable).values({ itemId: article1.itemId, tagId: tag.id }).onConflictDoNothing().run();

  const firstBlock = db.select().from(blocks).where(eq(blocks.itemId, article1.itemId)).get();
  db.update(items)
    .set({ progressPercent: 35, progressBlockId: firstBlock?.id ?? null, progressBlockOffset: 10 })
    .where(eq(items.id, article1.itemId))
    .run();

  const existingAnn = db.select().from(annotations).where(eq(annotations.itemId, article1.itemId)).all();
  if (existingAnn.length === 0) {
    db.insert(annotations)
      .values({
        userId: user.id,
        itemId: article1.itemId,
        kind: 'highlight',
        color: 'yellow',
        anchor: {
          kind: 'textQuote',
          exact: 'Attention is the rarest and purest form of generosity',
          prefix: '',
          suffix: ', and almost nobody knows how',
        },
        note: 'Opening line — the thesis.',
        createdAt: nowIso(),
        updatedAt: nowIso(),
      })
      .run();
    reindexItem(db, article1.itemId);
  }

  console.log(`Seeded: 2 articles, 1 thread (item ${thread.itemId}), 1 tag, progress, 1 annotation.`);
  closeDb(db);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
