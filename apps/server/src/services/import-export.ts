import { Buffer } from 'node:buffer';
import { and, eq } from 'drizzle-orm';
import yazl from 'yazl';
import { resolveTextQuote, type ImportKind, type ImportReport } from '@dogear/shared';
import type { Db } from '../db/index';
import { annotations, blocks as blocksTable, imports, itemTags, items, tags, tweets } from '../db/schema';
import { nowIso } from '../lib/auth';
import { countWords } from '../lib/blocks';
import { normalizeUrl, UrlNormalizationError } from '../lib/canonical-url';
import { AppError } from '../lib/errors';
import { blocksFromCapturedHtml } from '../lib/extract';
import { reindexItem } from '../lib/fts';
import { readZip, ZipError } from '../lib/zip-reader';

/**
 * Omnivore/Pocket import and JSON/Markdown export (requirement 13).
 * Imports are user-scoped, idempotent (canonical-URL dedupe), and
 * per-item transactional. Errors never include raw content.
 */

interface ImportedHighlight {
  quote: string;
  note: string | null;
}

interface ImportedRecord {
  url: string;
  title: string;
  savedAt: string | null;
  publishedTime: string | null;
  tags: string[];
  contentHTML: string | null;
  highlights: ImportedHighlight[];
  archived: boolean;
}

type RecordOutcome = 'imported' | 'skipped' | 'failed';

function importOneRecord(db: Db, userId: number, rec: ImportedRecord): RecordOutcome {
  let canonicalUrl: string;
  try {
    canonicalUrl = normalizeUrl(rec.url);
  } catch (err) {
    if (err instanceof UrlNormalizationError) return 'failed';
    throw err;
  }

  const existing = db
    .select({ id: items.id })
    .from(items)
    .where(and(eq(items.userId, userId), eq(items.canonicalUrl, canonicalUrl)))
    .get();
  if (existing) return 'skipped'; // idempotent re-import

  const parsedBlocks = rec.contentHTML ? blocksFromCapturedHtml(rec.contentHTML, rec.url) : [];
  const fullText = parsedBlocks.map((b) => b.text).join('\n');

  db.transaction((tx) => {
    const savedAt = rec.savedAt ?? nowIso();
    const item = tx
      .insert(items)
      .values({
        userId,
        type: 'article',
        url: rec.url,
        canonicalUrl,
        title: rec.title || rec.url,
        excerpt: parsedBlocks[0]?.text.slice(0, 300) ?? null,
        wordCount: countWords(fullText),
        archived: rec.archived,
        createdAt: savedAt,
        savedAt,
        publishedTime: rec.publishedTime,
        captureWarnings: [],
      })
      .returning({ id: items.id })
      .get();

    parsedBlocks.forEach((blk, idx) => {
      // Imported content keeps remote image URLs (sanitized); no remote
      // fetching happens during import (see DECISIONS.md D-008).
      tx.insert(blocksTable)
        .values({ itemId: item.id, order: idx, type: blk.type, html: blk.html, text: blk.text, contentHash: blk.contentHash })
        .run();
    });

    for (const name of rec.tags) {
      const trimmed = name.trim().slice(0, 100);
      if (!trimmed) continue;
      let tag = tx
        .select({ id: tags.id })
        .from(tags)
        .where(and(eq(tags.userId, userId), eq(tags.name, trimmed)))
        .get();
      if (!tag) tag = tx.insert(tags).values({ userId, name: trimmed }).returning({ id: tags.id }).get();
      tx.insert(itemTags).values({ itemId: item.id, tagId: tag.id }).onConflictDoNothing().run();
    }

    for (const hl of rec.highlights) {
      const quote = hl.quote.trim();
      if (!quote) continue;
      const resolved = fullText ? resolveTextQuote(fullText, { exact: quote, prefix: '', suffix: '' }) : null;
      tx.insert(annotations)
        .values({
          userId,
          itemId: item.id,
          kind: hl.note ? 'note' : 'highlight',
          color: 'yellow',
          anchor: { kind: 'textQuote', exact: quote.slice(0, 10_000), prefix: '', suffix: '' },
          note: hl.note,
          orphaned: resolved === null, // preserved but exposed for review
          createdAt: nowIso(),
          updatedAt: nowIso(),
        })
        .run();
    }

    reindexItem(db, item.id);
  });
  return 'imported';
}

function runImport(
  db: Db,
  userId: number,
  kind: ImportKind,
  records: ImportedRecord[],
  errors: string[]
): ImportReport {
  let imported = 0;
  let skipped = 0;
  let failed = 0;
  for (const rec of records) {
    try {
      const outcome = importOneRecord(db, userId, rec);
      if (outcome === 'imported') imported++;
      else if (outcome === 'skipped') skipped++;
      else {
        failed++;
        if (errors.length < 100) errors.push(`Invalid URL in record "${rec.title.slice(0, 60)}"`);
      }
    } catch {
      failed++;
      if (errors.length < 100) errors.push(`Failed to import record "${rec.title.slice(0, 60)}"`);
    }
  }
  const row = db
    .insert(imports)
    .values({ userId, kind, imported, skipped, failed, createdAt: nowIso() })
    .returning({ id: imports.id })
    .get();
  return { importId: row.id, kind, imported, skipped, failed, errors: errors.slice(0, 100) };
}

// ---------------------------------------------------------------------------
// Omnivore ZIP
// ---------------------------------------------------------------------------

interface OmnivoreMeta {
  id?: string;
  slug?: string;
  title?: string;
  url?: string;
  savedAt?: string;
  publishedAt?: string;
  labels?: Array<string | { name?: string }>;
  state?: string;
}

/** Parse an Omnivore highlights .md file: blockquote runs, optional note paragraph after. */
export function parseOmnivoreHighlights(md: string): ImportedHighlight[] {
  const out: ImportedHighlight[] = [];
  const lines = md.split('\n');
  let quote: string[] = [];
  let lastQuoteIdx = -1;
  lines.forEach((line, i) => {
    if (line.startsWith('>')) {
      quote.push(line.replace(/^>\s?/, ''));
      lastQuoteIdx = i;
    } else if (quote.length > 0 && line.trim() === '') {
      // blank line ends the quote; a following text paragraph becomes the note
      const noteLines: string[] = [];
      for (let j = i + 1; j < lines.length && lines[j]!.trim() !== '' && !lines[j]!.startsWith('>'); j++) {
        noteLines.push(lines[j]!);
      }
      out.push({ quote: quote.join('\n').trim(), note: noteLines.length ? noteLines.join('\n').trim() : null });
      quote = [];
    }
  });
  if (quote.length > 0) out.push({ quote: quote.join('\n').trim(), note: null });
  void lastQuoteIdx;
  return out.filter((h) => h.quote.length > 0);
}

export async function importOmnivoreZip(db: Db, userId: number, zip: Buffer): Promise<ImportReport> {
  let entries;
  try {
    entries = await readZip(zip);
  } catch (err) {
    if (err instanceof ZipError) throw new AppError('import_failed', `Archive rejected: ${err.message}`);
    throw err;
  }

  const errors: string[] = [];
  const contentByKey = new Map<string, string>();
  const highlightsByKey = new Map<string, ImportedHighlight[]>();
  const metas: OmnivoreMeta[] = [];

  for (const entry of entries) {
    const name = entry.path.toLowerCase();
    if (/(^|\/)metadata[^/]*\.json$/.test(name)) {
      try {
        const parsed = JSON.parse(entry.data.toString('utf8')) as unknown;
        if (Array.isArray(parsed)) metas.push(...(parsed as OmnivoreMeta[]));
      } catch {
        errors.push(`Unparseable metadata file: ${entry.path}`);
      }
    } else if (/(^|\/)content\/.+\.html$/.test(name)) {
      const key = entry.path.split('/').pop()!.replace(/\.html$/i, '');
      contentByKey.set(key, entry.data.toString('utf8'));
    } else if (/(^|\/)highlights\/.+\.md$/.test(name)) {
      const key = entry.path.split('/').pop()!.replace(/\.md$/i, '');
      highlightsByKey.set(key, parseOmnivoreHighlights(entry.data.toString('utf8')));
    }
  }

  if (metas.length === 0) throw new AppError('import_failed', 'No metadata_*.json records found — is this an Omnivore export?');

  const records: ImportedRecord[] = metas
    // Records without a URL flow through and are reported as failed.
    .map((m) => ({ ...m, url: typeof m.url === 'string' ? m.url : '' }))
    .map((m) => {
      const keys = [m.slug, m.id].filter(Boolean) as string[];
      const contentHTML = keys.map((k) => contentByKey.get(k)).find((v) => v !== undefined) ?? null;
      const highlights = keys.map((k) => highlightsByKey.get(k)).find((v) => v !== undefined) ?? [];
      const labels = (m.labels ?? []).map((l) => (typeof l === 'string' ? l : (l.name ?? ''))).filter(Boolean);
      return {
        url: m.url,
        title: m.title ?? m.url,
        savedAt: m.savedAt ?? null,
        publishedTime: m.publishedAt ?? null,
        tags: labels,
        contentHTML,
        highlights,
        archived: m.state === 'Archived' || m.state === 'ARCHIVED',
      };
    });

  return runImport(db, userId, 'omnivore', records, errors);
}

// ---------------------------------------------------------------------------
// Pocket CSV / HTML
// ---------------------------------------------------------------------------

/**
 * Convert a Pocket `time_added` (Unix seconds) to ISO, or null.
 *
 * Digit-shaped is not the same as in-range: `new Date(n * 1000)` past
 * ±8.64e15 ms is an Invalid Date whose `toISOString()` throws. That throw
 * happens while records are being built, outside the per-record error
 * handling in runImport, so one absurd timestamp would abort an entire
 * import instead of failing its own row.
 */
export function pocketTimeToIso(value: string | undefined): string | null {
  if (!value || !/^\d{1,15}$/.test(value)) return null;
  const ms = Number(value) * 1000;
  if (!Number.isFinite(ms) || Math.abs(ms) > 8.64e15) return null;
  return new Date(ms).toISOString();
}

/** Minimal RFC-4180 CSV parser (quoted fields, escaped quotes). */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else inQuotes = false;
      } else field += c;
    } else if (c === '"') {
      inQuotes = true;
    } else if (c === ',') {
      row.push(field);
      field = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      field = '';
      if (row.length > 1 || row[0] !== '') rows.push(row);
      row = [];
    } else field += c;
  }
  if (field !== '' || row.length > 0) {
    row.push(field);
    if (row.length > 1 || row[0] !== '') rows.push(row);
  }
  return rows;
}

export function importPocketCsv(db: Db, userId: number, csvText: string): ImportReport {
  const rows = parseCsv(csvText);
  if (rows.length < 2) throw new AppError('import_failed', 'CSV appears empty');
  const header = rows[0]!.map((h) => h.trim().toLowerCase());
  const urlIdx = header.indexOf('url');
  const titleIdx = header.indexOf('title');
  const timeIdx = header.indexOf('time_added');
  const tagsIdx = header.indexOf('tags');
  const statusIdx = header.indexOf('status');
  if (urlIdx === -1) throw new AppError('import_failed', 'CSV has no "url" column — is this a Pocket export?');

  const records: ImportedRecord[] = rows.slice(1).map((r) => ({
    url: r[urlIdx] ?? '',
    title: (titleIdx !== -1 ? r[titleIdx] : '') || (r[urlIdx] ?? ''),
    savedAt: timeIdx !== -1 ? pocketTimeToIso(r[timeIdx]) : null,
    publishedTime: null,
    tags: tagsIdx !== -1 && r[tagsIdx] ? r[tagsIdx]!.split('|').map((t) => t.trim()).filter(Boolean) : [],
    contentHTML: null,
    highlights: [],
    archived: statusIdx !== -1 && r[statusIdx] === 'archive',
  }));
  return runImport(db, userId, 'pocket-csv', records, []);
}

export function importPocketHtml(db: Db, userId: number, html: string): ImportReport {
  const records: ImportedRecord[] = [];
  const linkRe = /<a\s+([^>]*?)>([^<]*)<\/a>/gi;
  for (const match of html.matchAll(linkRe)) {
    const attrs = match[1]!;
    const title = match[2]!.trim();
    const href = attrs.match(/href="([^"]+)"/i)?.[1];
    if (!href) continue;
    const timeAdded = attrs.match(/time_added="(\d+)"/i)?.[1];
    const tagsAttr = attrs.match(/tags="([^"]*)"/i)?.[1] ?? '';
    records.push({
      url: href,
      title: title || href,
      savedAt: pocketTimeToIso(timeAdded),
      publishedTime: null,
      tags: tagsAttr.split(',').map((t) => t.trim()).filter(Boolean),
      contentHTML: null,
      highlights: [],
      archived: false,
    });
  }
  if (records.length === 0) throw new AppError('import_failed', 'No links found — is this a Pocket HTML export?');
  return runImport(db, userId, 'pocket-html', records, []);
}

// ---------------------------------------------------------------------------
// Export
// ---------------------------------------------------------------------------

export function exportJson(db: Db, userId: number): Record<string, unknown> {
  const itemRows = db.select().from(items).where(eq(items.userId, userId)).all();
  const out = itemRows.map((item) => {
    const blockRows = db.select().from(blocksTable).where(eq(blocksTable.itemId, item.id)).orderBy(blocksTable.order).all();
    const tweetRows = db.select().from(tweets).where(eq(tweets.itemId, item.id)).orderBy(tweets.position).all();
    const annRows = db.select().from(annotations).where(eq(annotations.itemId, item.id)).all();
    const tagRows = db
      .select({ name: tags.name })
      .from(itemTags)
      .innerJoin(tags, eq(tags.id, itemTags.tagId))
      .where(eq(itemTags.itemId, item.id))
      .all();
    return {
      type: item.type,
      title: item.title,
      url: item.url,
      canonicalUrl: item.canonicalUrl,
      rootTweetId: item.rootTweetId,
      byline: item.byline,
      siteName: item.siteName,
      excerpt: item.excerpt,
      favorite: item.favorite,
      archived: item.archived,
      createdAt: item.createdAt,
      savedAt: item.savedAt,
      publishedTime: item.publishedTime,
      progressPercent: item.progressPercent,
      tags: tagRows.map((t) => t.name),
      blocks: blockRows.map((b) => ({ order: b.order, type: b.type, html: b.html, text: b.text, contentHash: b.contentHash })),
      tweets: tweetRows.map((t) => ({
        tweetId: t.tweetId,
        permalink: t.permalink,
        authorName: t.authorName,
        authorHandle: t.authorHandle,
        text: t.text,
        timestamp: t.timestamp,
        entities: t.entities,
        media: t.media,
        likeCount: t.likeCount,
        repostCount: t.repostCount,
        quotedTweet: t.quotedTweet,
      })),
      annotations: annRows.map((a) => ({ kind: a.kind, color: a.color, anchor: a.anchor, note: a.note, orphaned: a.orphaned, createdAt: a.createdAt })),
    };
  });
  return { format: 'dogear-export', version: 1, exportedAt: nowIso(), itemCount: out.length, items: out };
}

function yamlEscape(s: string): string {
  return `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, ' ')}"`;
}

/** Collision-resistant safe filename: slug + item id. */
export function safeFilename(title: string, id: number): string {
  const slug =
    title
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[^\p{L}\p{N}]+/gu, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60) || 'item';
  return `${slug}-${id}.md`;
}

function blockToMarkdown(type: string, text: string): string {
  switch (type) {
    case 'heading1':
      return `# ${text}`;
    case 'heading2':
      return `## ${text}`;
    case 'heading3':
      return `### ${text}`;
    case 'heading4':
    case 'heading5':
    case 'heading6':
      return `#### ${text}`;
    case 'blockquote':
      return text
        .split('\n')
        .map((l) => `> ${l}`)
        .join('\n');
    case 'code':
      return `\`\`\`\n${text}\n\`\`\``;
    case 'list':
      return text
        .split('\n')
        .map((l) => `- ${l.trim()}`)
        .filter((l) => l !== '- ')
        .join('\n');
    case 'hr':
      return '---';
    default:
      return text;
  }
}

export function exportMarkdownZip(db: Db, userId: number): Promise<Buffer> {
  const itemRows = db.select().from(items).where(eq(items.userId, userId)).all();
  const zip = new yazl.ZipFile();

  for (const item of itemRows) {
    const tagRows = db
      .select({ name: tags.name })
      .from(itemTags)
      .innerJoin(tags, eq(tags.id, itemTags.tagId))
      .where(eq(itemTags.itemId, item.id))
      .all();
    const annRows = db.select().from(annotations).where(eq(annotations.itemId, item.id)).all();

    const front = [
      '---',
      `title: ${yamlEscape(item.title)}`,
      `url: ${yamlEscape(item.url)}`,
      `canonical: ${yamlEscape(item.canonicalUrl)}`,
      `type: ${item.type}`,
      `saved: ${item.savedAt}`,
      item.byline ? `author: ${yamlEscape(item.byline)}` : null,
      item.siteName ? `site: ${yamlEscape(item.siteName)}` : null,
      `favorite: ${item.favorite}`,
      `archived: ${item.archived}`,
      tagRows.length ? `tags: [${tagRows.map((t) => yamlEscape(t.name)).join(', ')}]` : null,
      '---',
    ]
      .filter((l): l is string => l !== null)
      .join('\n');

    let body = '';
    if (item.type === 'article') {
      const blockRows = db.select().from(blocksTable).where(eq(blocksTable.itemId, item.id)).orderBy(blocksTable.order).all();
      body = blockRows.map((b) => blockToMarkdown(b.type, b.text)).filter(Boolean).join('\n\n');
    } else {
      const tweetRows = db.select().from(tweets).where(eq(tweets.itemId, item.id)).orderBy(tweets.position).all();
      body = tweetRows
        .map((t) => `**@${t.authorHandle}** · ${t.timestamp}\n\n${t.text}\n\n[Tweet](${t.permalink})`)
        .join('\n\n---\n\n');
    }

    let annotationsMd = '';
    if (annRows.length > 0) {
      annotationsMd =
        '\n\n## Highlights\n\n' +
        annRows
          .map((a) => {
            const anchor = a.anchor as { exact?: string };
            const quote = (anchor.exact ?? '')
              .split('\n')
              .map((l) => `> ${l}`)
              .join('\n');
            const orphan = a.orphaned ? '\n> *(orphaned — source text changed)*' : '';
            const note = a.note ? `\n\n${a.note}` : '';
            return `${quote}${orphan}${note}`;
          })
          .join('\n\n');
    }

    zip.addBuffer(Buffer.from(`${front}\n\n# ${item.title}\n\n${body}${annotationsMd}\n`, 'utf8'), safeFilename(item.title, item.id));
  }

  zip.end();
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    zip.outputStream.on('data', (c: Buffer) => chunks.push(c));
    zip.outputStream.on('end', () => resolve(Buffer.concat(chunks)));
    zip.outputStream.on('error', reject);
  });
}
