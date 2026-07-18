import { index, integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';

export const users = sqliteTable(
  'users',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    email: text('email').notNull(),
    passwordHash: text('password_hash').notNull(),
    createdAt: text('created_at').notNull(),
  },
  (t) => [uniqueIndex('users_email_unique').on(t.email)]
);

export const sessions = sqliteTable(
  'sessions',
  {
    /** SHA-256 hash of the opaque session id. */
    idHash: text('id_hash').primaryKey(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    createdAt: text('created_at').notNull(),
    expiresAt: text('expires_at').notNull(),
  },
  (t) => [index('sessions_user_idx').on(t.userId)]
);

export const apiTokens = sqliteTable(
  'api_tokens',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    /** SHA-256 hash of the full token. */
    tokenHash: text('token_hash').notNull(),
    /** First 10 chars of the token for display ("dg_ab12…"). */
    prefix: text('prefix').notNull(),
    createdAt: text('created_at').notNull(),
    lastUsedAt: text('last_used_at'),
    revokedAt: text('revoked_at'),
  },
  (t) => [uniqueIndex('api_tokens_hash_unique').on(t.tokenHash), index('api_tokens_user_idx').on(t.userId)]
);

export const items = sqliteTable(
  'items',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    type: text('type', { enum: ['article', 'thread'] }).notNull(),
    url: text('url').notNull(),
    canonicalUrl: text('canonical_url').notNull(),
    /** Set for threads; dedupe key per user. */
    rootTweetId: text('root_tweet_id'),
    title: text('title').notNull(),
    byline: text('byline'),
    siteName: text('site_name'),
    authorHandle: text('author_handle'),
    excerpt: text('excerpt'),
    leadImageUrl: text('lead_image_url'),
    wordCount: integer('word_count').notNull().default(0),
    favorite: integer('favorite', { mode: 'boolean' }).notNull().default(false),
    archived: integer('archived', { mode: 'boolean' }).notNull().default(false),
    createdAt: text('created_at').notNull(),
    savedAt: text('saved_at').notNull(),
    publishedTime: text('published_time'),
    progressPercent: integer('progress_percent').notNull().default(0),
    progressBlockId: integer('progress_block_id'),
    progressBlockOffset: integer('progress_block_offset'),
    captureWarnings: text('capture_warnings', { mode: 'json' }).$type<string[]>().notNull().default([]),
  },
  (t) => [
    uniqueIndex('items_user_canonical_unique').on(t.userId, t.canonicalUrl),
    uniqueIndex('items_user_root_tweet_unique').on(t.userId, t.rootTweetId),
    index('items_user_created_idx').on(t.userId, t.createdAt),
  ]
);

export const blocks = sqliteTable(
  'blocks',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    itemId: integer('item_id')
      .notNull()
      .references(() => items.id, { onDelete: 'cascade' }),
    order: integer('display_order').notNull(),
    type: text('type').notNull(),
    html: text('html').notNull(),
    text: text('text').notNull(),
    contentHash: text('content_hash').notNull(),
  },
  (t) => [index('blocks_item_idx').on(t.itemId, t.order)]
);

export const tweets = sqliteTable(
  'tweets',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    itemId: integer('item_id')
      .notNull()
      .references(() => items.id, { onDelete: 'cascade' }),
    position: integer('position').notNull(),
    tweetId: text('tweet_id').notNull(),
    permalink: text('permalink').notNull(),
    authorName: text('author_name').notNull(),
    authorHandle: text('author_handle').notNull(),
    avatarUrl: text('avatar_url'),
    text: text('text').notNull(),
    timestamp: text('timestamp').notNull(),
    entities: text('entities', { mode: 'json' }).$type<unknown[]>().notNull().default([]),
    media: text('media', { mode: 'json' }).$type<unknown[]>().notNull().default([]),
    likeCount: integer('like_count'),
    repostCount: integer('repost_count'),
    quotedTweet: text('quoted_tweet', { mode: 'json' }),
    replyToTweetId: text('reply_to_tweet_id'),
    parentTweetId: text('parent_tweet_id'),
    quotedTweetId: text('quoted_tweet_id'),
  },
  (t) => [
    index('tweets_item_idx').on(t.itemId, t.position),
    index('tweets_user_tweet_idx').on(t.userId, t.tweetId),
  ]
);

export const tags = sqliteTable(
  'tags',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
  },
  (t) => [uniqueIndex('tags_user_name_unique').on(t.userId, t.name)]
);

export const itemTags = sqliteTable(
  'item_tags',
  {
    itemId: integer('item_id')
      .notNull()
      .references(() => items.id, { onDelete: 'cascade' }),
    tagId: integer('tag_id')
      .notNull()
      .references(() => tags.id, { onDelete: 'cascade' }),
  },
  (t) => [uniqueIndex('item_tags_unique').on(t.itemId, t.tagId)]
);

export const assets = sqliteTable(
  'assets',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    itemId: integer('item_id')
      .notNull()
      .references(() => items.id, { onDelete: 'cascade' }),
    filename: text('filename').notNull(),
    mime: text('mime').notNull(),
    bytes: integer('bytes').notNull(),
    createdAt: text('created_at').notNull(),
  },
  (t) => [uniqueIndex('assets_item_file_unique').on(t.itemId, t.filename)]
);

export const annotations = sqliteTable(
  'annotations',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    itemId: integer('item_id')
      .notNull()
      .references(() => items.id, { onDelete: 'cascade' }),
    kind: text('kind', { enum: ['highlight', 'note'] }).notNull(),
    color: text('color').notNull().default('yellow'),
    anchor: text('anchor', { mode: 'json' }).notNull(),
    note: text('note'),
    orphaned: integer('orphaned', { mode: 'boolean' }).notNull().default(false),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (t) => [index('annotations_item_idx').on(t.itemId), index('annotations_user_idx').on(t.userId)]
);

export const settings = sqliteTable('settings', {
  userId: integer('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  readerPrefs: text('reader_prefs', { mode: 'json' }),
  /** OpenRouter provider key. Never returned to clients, never logged. */
  openrouterKey: text('openrouter_key'),
  translationModel: text('translation_model').notNull().default('google/gemini-2.5-flash-lite'),
  targetLanguage: text('target_language').notNull().default('en'),
});

export const translations = sqliteTable(
  'translations',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    itemId: integer('item_id')
      .notNull()
      .references(() => items.id, { onDelete: 'cascade' }),
    blockHash: text('block_hash').notNull(),
    targetLanguage: text('target_language').notNull(),
    model: text('model').notNull(),
    text: text('text').notNull(),
    createdAt: text('created_at').notNull(),
  },
  (t) => [
    uniqueIndex('translations_cache_unique').on(t.userId, t.itemId, t.blockHash, t.targetLanguage, t.model),
  ]
);

export const idempotencyKeys = sqliteTable(
  'idempotency_keys',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    key: text('key').notNull(),
    itemId: integer('item_id')
      .notNull()
      .references(() => items.id, { onDelete: 'cascade' }),
    createdAt: text('created_at').notNull(),
  },
  (t) => [uniqueIndex('idempotency_user_key_unique').on(t.userId, t.key)]
);

export const imports = sqliteTable('imports', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  userId: integer('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  kind: text('kind').notNull(),
  imported: integer('imported').notNull().default(0),
  skipped: integer('skipped').notNull().default(0),
  failed: integer('failed').notNull().default(0),
  createdAt: text('created_at').notNull(),
});
