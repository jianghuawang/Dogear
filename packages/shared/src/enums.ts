import { z } from 'zod';

export const ItemType = z.enum(['article', 'thread']);
export type ItemType = z.infer<typeof ItemType>;

export const BlockType = z.enum([
  'paragraph',
  'heading1',
  'heading2',
  'heading3',
  'heading4',
  'heading5',
  'heading6',
  'blockquote',
  'code',
  'list',
  'image',
  'figure',
  'table',
  'hr',
]);
export type BlockType = z.infer<typeof BlockType>;

export const HighlightColor = z.enum(['yellow', 'green', 'blue', 'pink', 'purple']);
export type HighlightColor = z.infer<typeof HighlightColor>;

export const AnnotationKind = z.enum(['highlight', 'note']);
export type AnnotationKind = z.infer<typeof AnnotationKind>;

export const ReaderTheme = z.enum(['paper', 'sepia', 'gray', 'dark']);
export type ReaderTheme = z.infer<typeof ReaderTheme>;

export const AppTheme = z.enum(['light', 'dark', 'system']);
export type AppTheme = z.infer<typeof AppTheme>;

export const TargetLanguage = z.enum(['zh-Hans', 'zh-Hant', 'en', 'ja', 'ko', 'fr', 'de', 'es']);
export type TargetLanguage = z.infer<typeof TargetLanguage>;

export const TARGET_LANGUAGE_LABELS: Record<TargetLanguage, string> = {
  'zh-Hans': 'Simplified Chinese',
  'zh-Hant': 'Traditional Chinese',
  en: 'English',
  ja: 'Japanese',
  ko: 'Korean',
  fr: 'French',
  de: 'German',
  es: 'Spanish',
};

export const LibraryFilter = z.enum(['all', 'articles', 'threads']);
export type LibraryFilter = z.infer<typeof LibraryFilter>;

export const LibraryView = z.enum(['inbox', 'archive', 'favorites']);
export type LibraryView = z.infer<typeof LibraryView>;

export const ErrorCode = z.enum([
  'bad_request',
  'validation_failed',
  'unauthorized',
  'forbidden',
  'not_found',
  'conflict',
  'rate_limited',
  'payload_too_large',
  'unsupported_media_type',
  'fetch_failed',
  'fetch_blocked',
  'extraction_failed',
  'translation_failed',
  'provider_error',
  'import_failed',
  'internal',
]);
export type ErrorCode = z.infer<typeof ErrorCode>;
