import { z } from 'zod';
import {
  AnnotationKind,
  BlockType,
  ErrorCode,
  HighlightColor,
  ItemType,
  LibraryFilter,
  LibraryView,
  ReaderTheme,
  TargetLanguage,
} from './enums';

// ---------------------------------------------------------------------------
// Error envelope
// ---------------------------------------------------------------------------

export const ApiError = z.object({
  error: z.object({
    code: ErrorCode,
    message: z.string(),
    details: z.unknown().optional(),
  }),
});
export type ApiError = z.infer<typeof ApiError>;

// ---------------------------------------------------------------------------
// Auth
// ---------------------------------------------------------------------------

export const RegisterRequest = z.object({
  email: z.string().email().max(320),
  password: z.string().min(8).max(256),
});
export type RegisterRequest = z.infer<typeof RegisterRequest>;

export const LoginRequest = RegisterRequest;
export type LoginRequest = z.infer<typeof LoginRequest>;

export const UserResponse = z.object({
  id: z.number().int(),
  email: z.string(),
  createdAt: z.string(),
});
export type UserResponse = z.infer<typeof UserResponse>;

export const BootstrapStatus = z.object({
  needsOwner: z.boolean(),
  signupsAllowed: z.boolean(),
});
export type BootstrapStatus = z.infer<typeof BootstrapStatus>;

// ---------------------------------------------------------------------------
// API tokens
// ---------------------------------------------------------------------------

export const CreateTokenRequest = z.object({
  name: z.string().min(1).max(100),
});
export type CreateTokenRequest = z.infer<typeof CreateTokenRequest>;

export const CreateTokenResponse = z.object({
  id: z.number().int(),
  name: z.string(),
  /** Full token value. Shown exactly once. */
  token: z.string(),
  createdAt: z.string(),
});
export type CreateTokenResponse = z.infer<typeof CreateTokenResponse>;

export const TokenMetadata = z.object({
  id: z.number().int(),
  name: z.string(),
  prefix: z.string(),
  createdAt: z.string(),
  lastUsedAt: z.string().nullable(),
});
export type TokenMetadata = z.infer<typeof TokenMetadata>;

export const TokenListResponse = z.object({ tokens: z.array(TokenMetadata) });
export type TokenListResponse = z.infer<typeof TokenListResponse>;

// ---------------------------------------------------------------------------
// Tweets & thread capture
// ---------------------------------------------------------------------------

export const TweetEntity = z.object({
  /** Unicode code-point offsets into `text`. */
  start: z.number().int().nonnegative(),
  end: z.number().int().nonnegative(),
  kind: z.enum(['url', 'mention', 'hashtag']),
  /** Text as displayed (e.g. example.com/page or @handle). */
  display: z.string(),
  /** Destination URL. */
  href: z.string().url(),
});
export type TweetEntity = z.infer<typeof TweetEntity>;

export const TweetMedia = z.object({
  kind: z.enum(['image', 'videoPoster']),
  url: z.string().url(),
  alt: z.string().optional(),
});
export type TweetMedia = z.infer<typeof TweetMedia>;

const tweetBase = {
  tweetId: z.string().regex(/^\d+$/),
  permalink: z.string().url(),
  authorName: z.string().min(1),
  authorHandle: z.string().min(1),
  avatarUrl: z.string().url().nullable(),
  text: z.string(),
  /** ISO 8601. */
  timestamp: z.string().min(1),
  entities: z.array(TweetEntity).default([]),
  media: z.array(TweetMedia).default([]),
  likeCount: z.number().int().nonnegative().nullable().optional(),
  repostCount: z.number().int().nonnegative().nullable().optional(),
};

export const QuotedTweet = z.object(tweetBase);
export type QuotedTweet = z.infer<typeof QuotedTweet>;

export const CapturedTweet = z.object({
  ...tweetBase,
  quotedTweet: QuotedTweet.nullable().optional(),
  replyToTweetId: z.string().regex(/^\d+$/).nullable().optional(),
  parentTweetId: z.string().regex(/^\d+$/).nullable().optional(),
  quotedTweetId: z.string().regex(/^\d+$/).nullable().optional(),
});
export type CapturedTweet = z.infer<typeof CapturedTweet>;

export const ThreadCapture = z.object({
  type: z.literal('thread'),
  idempotencyKey: z.string().uuid(),
  rootTweetId: z.string().regex(/^\d+$/),
  tweets: z.array(CapturedTweet).min(1).max(50),
  url: z.string().url(),
  captureWarnings: z.array(z.string()).default([]),
});
export type ThreadCapture = z.infer<typeof ThreadCapture>;

// ---------------------------------------------------------------------------
// Article capture
// ---------------------------------------------------------------------------

export const ArticleCapture = z.object({
  type: z.literal('article'),
  idempotencyKey: z.string().uuid(),
  url: z.string().url(),
  canonicalURL: z.string().url().nullable().optional(),
  title: z.string().min(1).max(1000),
  byline: z.string().max(500).nullable().optional(),
  siteName: z.string().max(300).nullable().optional(),
  publishedTime: z.string().max(100).nullable().optional(),
  contentHTML: z.string().max(5_000_000),
  textContent: z.string().max(2_000_000),
  excerpt: z.string().max(2000).nullable().optional(),
  leadImageURL: z.string().url().nullable().optional(),
  selectionText: z.string().max(100_000).nullable().optional(),
});
export type ArticleCapture = z.infer<typeof ArticleCapture>;

export const CapturePayload = z.discriminatedUnion('type', [ArticleCapture, ThreadCapture]);
export type CapturePayload = z.infer<typeof CapturePayload>;

export const SaveRequest = z.object({
  url: z.string().url(),
  idempotencyKey: z.string().uuid(),
});
export type SaveRequest = z.infer<typeof SaveRequest>;

export const CaptureResponse = z.object({
  itemId: z.number().int(),
  /** true when this capture created a new item (vs. updated an existing one). */
  created: z.boolean(),
  type: ItemType,
  title: z.string(),
  warnings: z.array(z.string()).default([]),
});
export type CaptureResponse = z.infer<typeof CaptureResponse>;

// ---------------------------------------------------------------------------
// Items & library
// ---------------------------------------------------------------------------

export const ItemSummary = z.object({
  id: z.number().int(),
  type: ItemType,
  title: z.string(),
  url: z.string(),
  canonicalUrl: z.string(),
  siteName: z.string().nullable(),
  byline: z.string().nullable(),
  authorHandle: z.string().nullable(),
  excerpt: z.string().nullable(),
  leadImageUrl: z.string().nullable(),
  wordCount: z.number().int(),
  favorite: z.boolean(),
  archived: z.boolean(),
  createdAt: z.string(),
  savedAt: z.string(),
  publishedTime: z.string().nullable(),
  progressPercent: z.number().min(0).max(100),
  tags: z.array(z.string()),
});
export type ItemSummary = z.infer<typeof ItemSummary>;

export const BlockResponse = z.object({
  id: z.number().int(),
  order: z.number().int(),
  type: BlockType,
  html: z.string(),
  text: z.string(),
  contentHash: z.string(),
});
export type BlockResponse = z.infer<typeof BlockResponse>;

export const TweetResponse = z.object({
  id: z.number().int(),
  tweetId: z.string(),
  permalink: z.string(),
  authorName: z.string(),
  authorHandle: z.string(),
  avatarUrl: z.string().nullable(),
  text: z.string(),
  timestamp: z.string(),
  entities: z.array(TweetEntity),
  media: z.array(TweetMedia),
  likeCount: z.number().int().nullable(),
  repostCount: z.number().int().nullable(),
  quotedTweet: QuotedTweet.nullable(),
});
export type TweetResponse = z.infer<typeof TweetResponse>;

export const ItemDetail = ItemSummary.extend({
  blocks: z.array(BlockResponse),
  tweets: z.array(TweetResponse),
  captureWarnings: z.array(z.string()),
  progressBlockId: z.number().int().nullable(),
  progressBlockOffset: z.number().int().nullable(),
});
export type ItemDetail = z.infer<typeof ItemDetail>;

export const ListItemsQuery = z.object({
  view: LibraryView.default('inbox'),
  filter: LibraryFilter.default('all'),
  tag: z.string().optional(),
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(30),
});
export type ListItemsQuery = z.infer<typeof ListItemsQuery>;

export const ListItemsResponse = z.object({
  items: z.array(ItemSummary),
  nextCursor: z.string().nullable(),
});
export type ListItemsResponse = z.infer<typeof ListItemsResponse>;

export const UpdateItemRequest = z.object({
  favorite: z.boolean().optional(),
  archived: z.boolean().optional(),
  tags: z.array(z.string().min(1).max(100)).max(50).optional(),
});
export type UpdateItemRequest = z.infer<typeof UpdateItemRequest>;

export const CountsResponse = z.object({
  inbox: z.number().int(),
  archive: z.number().int(),
  favorites: z.number().int(),
  tags: z.array(z.object({ name: z.string(), count: z.number().int() })),
});
export type CountsResponse = z.infer<typeof CountsResponse>;

export const ProgressUpdateRequest = z.object({
  percent: z.number().min(0).max(100),
  blockId: z.number().int().nullable().optional(),
  blockOffset: z.number().int().nonnegative().nullable().optional(),
});
export type ProgressUpdateRequest = z.infer<typeof ProgressUpdateRequest>;

export const KnownTweetsQuery = z.object({
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(500).default(200),
});
export type KnownTweetsQuery = z.infer<typeof KnownTweetsQuery>;

export const KnownTweetsResponse = z.object({
  tweetIds: z.array(z.string()),
  nextCursor: z.string().nullable(),
});
export type KnownTweetsResponse = z.infer<typeof KnownTweetsResponse>;

// ---------------------------------------------------------------------------
// Search
// ---------------------------------------------------------------------------

export const SearchQuery = z.object({
  q: z.string().min(1).max(500),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});
export type SearchQuery = z.infer<typeof SearchQuery>;

export const SearchSnippetPart = z.object({
  text: z.string(),
  highlighted: z.boolean(),
});
export type SearchSnippetPart = z.infer<typeof SearchSnippetPart>;

export const SearchResult = z.object({
  item: ItemSummary,
  /** Snippet split into safe text parts; never raw HTML. */
  snippet: z.array(SearchSnippetPart),
});
export type SearchResult = z.infer<typeof SearchResult>;

export const SearchResponse = z.object({ results: z.array(SearchResult) });
export type SearchResponse = z.infer<typeof SearchResponse>;

// ---------------------------------------------------------------------------
// Annotations
// ---------------------------------------------------------------------------

export const TextQuoteAnchor = z.object({
  kind: z.literal('textQuote'),
  exact: z.string().min(1).max(10_000),
  prefix: z.string().max(64),
  suffix: z.string().max(64),
});
export type TextQuoteAnchor = z.infer<typeof TextQuoteAnchor>;

export const TweetOffsetAnchor = z.object({
  kind: z.literal('tweetOffset'),
  tweetId: z.string().regex(/^\d+$/),
  /** Unicode code-point offsets, NOT UTF-16 indexes. */
  start: z.number().int().nonnegative(),
  end: z.number().int().positive(),
  exact: z.string().min(1).max(10_000),
});
export type TweetOffsetAnchor = z.infer<typeof TweetOffsetAnchor>;

export const AnnotationAnchor = z.discriminatedUnion('kind', [TextQuoteAnchor, TweetOffsetAnchor]);
export type AnnotationAnchor = z.infer<typeof AnnotationAnchor>;

export const CreateAnnotationRequest = z.object({
  itemId: z.number().int(),
  kind: AnnotationKind,
  color: HighlightColor.default('yellow'),
  anchor: AnnotationAnchor,
  note: z.string().max(20_000).nullable().optional(),
});
export type CreateAnnotationRequest = z.infer<typeof CreateAnnotationRequest>;

export const UpdateAnnotationRequest = z.object({
  color: HighlightColor.optional(),
  note: z.string().max(20_000).nullable().optional(),
});
export type UpdateAnnotationRequest = z.infer<typeof UpdateAnnotationRequest>;

export const AnnotationResponse = z.object({
  id: z.number().int(),
  itemId: z.number().int(),
  kind: AnnotationKind,
  color: HighlightColor,
  anchor: AnnotationAnchor,
  note: z.string().nullable(),
  orphaned: z.boolean(),
  createdAt: z.string(),
});
export type AnnotationResponse = z.infer<typeof AnnotationResponse>;

export const AnnotationListResponse = z.object({
  annotations: z.array(AnnotationResponse),
});
export type AnnotationListResponse = z.infer<typeof AnnotationListResponse>;

// ---------------------------------------------------------------------------
// Settings & translation
// ---------------------------------------------------------------------------

export const ReaderPrefs = z.object({
  theme: ReaderTheme.default('paper'),
  fontFamily: z.enum(['serif', 'sans']).default('serif'),
  fontSize: z.number().int().min(14).max(28).default(18),
  lineSpacing: z.number().min(1.2).max(2.2).default(1.6),
  measure: z.number().int().min(45).max(90).default(68),
});
export type ReaderPrefs = z.infer<typeof ReaderPrefs>;

export const TranslationSettingsUpdate = z.object({
  /** Provider key; write-only. Omit to keep the stored key. */
  apiKey: z.string().min(1).max(500).optional(),
  model: z.string().min(1).max(200).optional(),
  targetLanguage: TargetLanguage.optional(),
});
export type TranslationSettingsUpdate = z.infer<typeof TranslationSettingsUpdate>;

export const TranslationSettingsResponse = z.object({
  /** Masked placeholder like "sk-or-…abcd" or null when unset. Never the real key. */
  apiKeyMasked: z.string().nullable(),
  model: z.string(),
  targetLanguage: TargetLanguage,
});
export type TranslationSettingsResponse = z.infer<typeof TranslationSettingsResponse>;

export const TranslateRequest = z.object({
  itemId: z.number().int(),
  targetLanguage: TargetLanguage,
  /** Block IDs (article) or tweet row IDs (thread) to translate; ≤10 handled per provider request server-side. */
  blockIds: z.array(z.number().int()).min(1).max(200),
});
export type TranslateRequest = z.infer<typeof TranslateRequest>;

export const TranslatedBlock = z.object({
  blockId: z.number().int(),
  status: z.enum(['ok', 'skipped', 'error']),
  text: z.string().nullable(),
  error: z.string().nullable().optional(),
});
export type TranslatedBlock = z.infer<typeof TranslatedBlock>;

export const TranslateResponse = z.object({ blocks: z.array(TranslatedBlock) });
export type TranslateResponse = z.infer<typeof TranslateResponse>;

export const TranslationTestResponse = z.object({
  ok: z.boolean(),
  message: z.string(),
});
export type TranslationTestResponse = z.infer<typeof TranslationTestResponse>;

// ---------------------------------------------------------------------------
// Import / export
// ---------------------------------------------------------------------------

export const ImportKind = z.enum(['omnivore', 'pocket-csv', 'pocket-html']);
export type ImportKind = z.infer<typeof ImportKind>;

export const ImportReport = z.object({
  importId: z.number().int(),
  kind: ImportKind,
  imported: z.number().int(),
  skipped: z.number().int(),
  failed: z.number().int(),
  errors: z.array(z.string()).max(100),
});
export type ImportReport = z.infer<typeof ImportReport>;

export const HealthResponse = z.object({
  status: z.literal('ok'),
  version: z.string(),
});
export type HealthResponse = z.infer<typeof HealthResponse>;
