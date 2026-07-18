import { eq } from 'drizzle-orm';
import type { Db } from '../db/index';
import { annotations, blocks, items, tweets } from '../db/schema';
import type { SearchSnippetPart } from '@dogear/shared';

/**
 * FTS5 index maintenance and query helpers. The FTS row's rowid equals the
 * item id; user isolation is enforced by joining `items` and filtering on
 * user_id in every query (requirement 7).
 */

export function reindexItem(db: Db, itemId: number): void {
  const item = db.select().from(items).where(eq(items.id, itemId)).get();
  const sqlite = db.$client;
  sqlite.prepare('DELETE FROM items_fts WHERE rowid = ?').run(itemId);
  if (!item) return;

  let content = '';
  if (item.type === 'article') {
    const rows = db.select({ text: blocks.text }).from(blocks).where(eq(blocks.itemId, itemId)).all();
    content = rows.map((r) => r.text).join('\n');
  } else {
    const rows = db.select({ text: tweets.text }).from(tweets).where(eq(tweets.itemId, itemId)).all();
    content = rows.map((r) => r.text).join('\n');
  }

  const annRows = db
    .select({ note: annotations.note, anchor: annotations.anchor })
    .from(annotations)
    .where(eq(annotations.itemId, itemId))
    .all();
  const notes = annRows
    .flatMap((a) => {
      const anchor = a.anchor as { exact?: string } | null;
      return [a.note ?? '', anchor?.exact ?? ''];
    })
    .filter(Boolean)
    .join('\n');

  sqlite
    .prepare('INSERT INTO items_fts (rowid, title, author, source, content, notes) VALUES (?, ?, ?, ?, ?, ?)')
    .run(
      itemId,
      item.title,
      [item.byline ?? '', item.authorHandle ?? ''].filter(Boolean).join(' '),
      item.siteName ?? '',
      content,
      notes
    );
}

/** Escape user input into a safe quoted FTS5 query (parameterized; no syntax injection). */
export function toFtsQuery(userInput: string): string {
  const terms = userInput
    .split(/\s+/)
    .map((t) => t.replace(/"/g, '""'))
    .filter(Boolean)
    .slice(0, 12);
  if (terms.length === 0) return '""';
  return terms.map((t) => `"${t}"*`).join(' ');
}

const SNIPPET_START = '\u0001';
const SNIPPET_END = '\u0002';

/** Split an FTS snippet (using / markers) into safe text parts. */
export function parseSnippet(snippet: string): SearchSnippetPart[] {
  const parts: SearchSnippetPart[] = [];
  let rest = snippet;
  while (rest.length > 0) {
    const start = rest.indexOf(SNIPPET_START);
    if (start === -1) {
      parts.push({ text: rest, highlighted: false });
      break;
    }
    if (start > 0) parts.push({ text: rest.slice(0, start), highlighted: false });
    const end = rest.indexOf(SNIPPET_END, start);
    if (end === -1) {
      parts.push({ text: rest.slice(start + 1), highlighted: false });
      break;
    }
    parts.push({ text: rest.slice(start + 1, end), highlighted: true });
    rest = rest.slice(end + 1);
  }
  return parts.filter((p) => p.text.length > 0);
}

export interface FtsSearchRow {
  itemId: number;
  snippet: string;
}

export function searchItems(db: Db, userId: number, query: string, limit: number): FtsSearchRow[] {
  const ftsQuery = toFtsQuery(query);
  const rows = db.$client
    .prepare(
      `SELECT f.rowid AS itemId,
              snippet(items_fts, -1, ?, ?, '…', 20) AS snip
       FROM items_fts f
       JOIN items i ON i.id = f.rowid
       WHERE items_fts MATCH ? AND i.user_id = ?
       ORDER BY bm25(items_fts, 8.0, 4.0, 4.0, 1.0, 2.0)
       LIMIT ?`
    )
    .all(SNIPPET_START, SNIPPET_END, ftsQuery, userId, limit) as Array<{ itemId: number; snip: string }>;
  return rows.map((r) => ({ itemId: r.itemId, snippet: r.snip }));
}
