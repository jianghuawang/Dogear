import crypto from 'node:crypto';
import type { BlockType } from '@dogear/shared';

export interface ParsedBlock {
  type: BlockType;
  html: string;
  text: string;
  contentHash: string;
}

/** Normalize text for hashing: NFC, collapse whitespace, trim. */
export function normalizeBlockText(text: string): string {
  return text.normalize('NFC').replace(/\s+/g, ' ').trim();
}

/**
 * Deterministic content hash based on normalized block type and text
 * (requirement 6). Independent of display order and HTML attributes, so an
 * unchanged paragraph keeps its hash across re-saves.
 */
export function blockContentHash(type: BlockType, text: string): string {
  return crypto
    .createHash('sha256')
    .update(`${type}\n${normalizeBlockText(text)}`)
    .digest('hex');
}

export function makeBlock(type: BlockType, html: string, text: string): ParsedBlock {
  return { type, html, text, contentHash: blockContentHash(type, text) };
}

/**
 * Match blocks of a re-saved item to existing blocks by content hash, using
 * nearest display order to disambiguate duplicate hashes. Returns a map from
 * new block array index -> existing block id.
 */
export function matchBlocksByHash(
  existing: Array<{ id: number; contentHash: string; order: number }>,
  incoming: Array<{ contentHash: string }>
): Map<number, number> {
  const byHash = new Map<string, Array<{ id: number; order: number }>>();
  for (const b of existing) {
    const list = byHash.get(b.contentHash) ?? [];
    list.push({ id: b.id, order: b.order });
    byHash.set(b.contentHash, list);
  }
  const result = new Map<number, number>();
  incoming.forEach((blk, idx) => {
    const candidates = byHash.get(blk.contentHash);
    if (!candidates || candidates.length === 0) return;
    // Choose the candidate whose old order is closest to the new index.
    let bestI = 0;
    let bestDist = Infinity;
    candidates.forEach((c, i) => {
      const d = Math.abs(c.order - idx);
      if (d < bestDist) {
        bestDist = d;
        bestI = i;
      }
    });
    const chosen = candidates.splice(bestI, 1)[0];
    if (chosen) result.set(idx, chosen.id);
  });
  return result;
}

export function countWords(text: string): number {
  const t = text.trim();
  if (!t) return 0;
  // CJK characters count individually; latin words by whitespace.
  const cjk = t.match(/[一-鿿぀-ヿ가-힯]/g)?.length ?? 0;
  const words = t
    .replace(/[一-鿿぀-ヿ가-힯]/g, ' ')
    .split(/\s+/)
    .filter(Boolean).length;
  return cjk + words;
}
