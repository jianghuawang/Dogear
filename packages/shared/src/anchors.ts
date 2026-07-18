/**
 * W3C-style TextQuoteSelector resolution (requirement 10), shared by the
 * server (re-save orphan detection) and the web reader (highlight painting).
 *
 * All offsets are Unicode CODE POINTS, never UTF-16 indexes.
 *
 * Resolution strategy (deterministic, documented):
 *  1. Exact: find every exact occurrence of `exact` in the normalized text.
 *     - one occurrence → match, confidence 1.
 *     - several → score each by prefix/suffix agreement; the best wins
 *       unless the runner-up is within AMBIGUITY_EPSILON → ambiguous, no
 *       attach (never silently pick between equals).
 *  2. Fuzzy: slide a window of |exact| code points (step |exact|/4) and
 *     score with a character-bigram Dice coefficient. The best window wins
 *     if its score ≥ FUZZY_THRESHOLD and the runner-up (non-overlapping) is
 *     not within AMBIGUITY_EPSILON. Window boundaries are then snapped by
 *     searching the window's neighborhood for the head/tail 12 code points
 *     of `exact`.
 *  A low-confidence or ambiguous anchor is NEVER attached silently — the
 *  caller receives null and must mark the annotation orphaned.
 */

export interface TextQuoteSelectorInput {
  exact: string;
  prefix: string;
  suffix: string;
}

export interface ResolvedAnchor {
  /** Code-point offsets into the normalized text. */
  start: number;
  end: number;
  /** 1 for exact matches; Dice score for fuzzy matches. */
  confidence: number;
  method: 'exact' | 'fuzzy';
}

export const FUZZY_THRESHOLD = 0.8;
export const AMBIGUITY_EPSILON = 0.05;
export const ANCHOR_CONTEXT_CP = 32;

export function normalizeAnchorText(text: string): string {
  return text.normalize('NFC');
}

const toCp = (s: string): string[] => [...s];

/**
 * Collapse whitespace runs to single spaces while keeping a map from
 * collapsed indexes back to original code-point indexes. Resolution happens
 * in the collapsed domain (rendered DOM text and stored block text differ in
 * insignificant whitespace); returned offsets are in the ORIGINAL domain.
 */
function collapseWs(cps: string[]): { norm: string[]; map: number[] } {
  const norm: string[] = [];
  const map: number[] = [];
  for (let i = 0; i < cps.length; i++) {
    if (/\s/.test(cps[i]!)) {
      if (norm[norm.length - 1] === ' ') continue;
      norm.push(' ');
      map.push(i);
    } else {
      norm.push(cps[i]!);
      map.push(i);
    }
  }
  return { norm, map };
}

function collapseOnly(s: string): string[] {
  return collapseWs(toCp(normalizeAnchorText(s))).norm;
}

function findAllExact(haystack: string[], needle: string[]): number[] {
  const out: number[] = [];
  if (needle.length === 0 || needle.length > haystack.length) return out;
  outer: for (let i = 0; i <= haystack.length - needle.length; i++) {
    for (let j = 0; j < needle.length; j++) {
      if (haystack[i + j] !== needle[j]) continue outer;
    }
    out.push(i);
  }
  return out;
}

function contextScore(haystack: string[], at: number, exactLen: number, prefix: string[], suffix: string[]): number {
  let score = 0;
  let total = 0;
  for (let i = 0; i < prefix.length; i++) {
    total++;
    const h = haystack[at - prefix.length + i];
    if (h !== undefined && h === prefix[i]) score++;
  }
  for (let i = 0; i < suffix.length; i++) {
    total++;
    const h = haystack[at + exactLen + i];
    if (h !== undefined && h === suffix[i]) score++;
  }
  return total === 0 ? 0.5 : score / total;
}

function bigrams(cps: string[]): Map<string, number> {
  const map = new Map<string, number>();
  for (let i = 0; i < cps.length - 1; i++) {
    const bg = cps[i]! + cps[i + 1]!;
    map.set(bg, (map.get(bg) ?? 0) + 1);
  }
  return map;
}

function diceScore(a: Map<string, number>, aTotal: number, bCps: string[]): number {
  if (aTotal === 0 || bCps.length < 2) return 0;
  const b = bigrams(bCps);
  let overlap = 0;
  for (const [bg, count] of b) {
    const inA = a.get(bg) ?? 0;
    overlap += Math.min(inA, count);
  }
  const bTotal = bCps.length - 1;
  return (2 * overlap) / (aTotal + bTotal);
}

export function resolveTextQuote(text: string, selector: TextQuoteSelectorInput): ResolvedAnchor | null {
  const original = toCp(normalizeAnchorText(text));
  const { norm: haystack, map } = collapseWs(original);
  const exact = collapseOnly(selector.exact);
  const prefix = collapseOnly(selector.prefix);
  const suffix = collapseOnly(selector.suffix);
  if (exact.length === 0 || haystack.length === 0) return null;

  const mapBack = (r: ResolvedAnchor): ResolvedAnchor => ({
    ...r,
    start: map[r.start] ?? 0,
    end: (map[r.end - 1] ?? original.length - 1) + 1,
  });

  // 1. Exact occurrences
  const occurrences = findAllExact(haystack, exact);
  if (occurrences.length === 1) {
    return mapBack({ start: occurrences[0]!, end: occurrences[0]! + exact.length, confidence: 1, method: 'exact' });
  }
  if (occurrences.length > 1) {
    const scored = occurrences
      .map((at) => ({ at, s: contextScore(haystack, at, exact.length, prefix, suffix) }))
      .sort((a, b) => b.s - a.s || a.at - b.at);
    const best = scored[0]!;
    const second = scored[1];
    if (second && best.s - second.s < AMBIGUITY_EPSILON) return null; // ambiguous
    return mapBack({ start: best.at, end: best.at + exact.length, confidence: best.s, method: 'exact' });
  }

  // 2. Fuzzy sliding window
  if (exact.length < 4 || haystack.length < exact.length) return null;
  const exactBigrams = bigrams(exact);
  const exactTotal = exact.length - 1;
  const step = Math.max(1, Math.floor(exact.length / 4));
  const candidates: Array<{ at: number; s: number }> = [];
  for (let at = 0; at <= haystack.length - exact.length; at += step) {
    const window = haystack.slice(at, at + exact.length);
    candidates.push({ at, s: diceScore(exactBigrams, exactTotal, window) });
  }
  candidates.sort((a, b) => b.s - a.s || a.at - b.at);
  const best = candidates[0];
  if (!best || best.s < FUZZY_THRESHOLD) return null;
  const runnerUp = candidates.find((c) => Math.abs(c.at - best.at) >= exact.length);
  if (runnerUp && best.s - runnerUp.s < AMBIGUITY_EPSILON) return null; // ambiguous

  // Snap boundaries: look for the head/tail of `exact` near the window edges.
  const HEAD = Math.min(12, exact.length);
  let start = best.at;
  let end = best.at + exact.length;
  const pad = Math.max(8, Math.floor(exact.length / 4));
  const headStr = exact.slice(0, HEAD);
  const searchZone = haystack.slice(Math.max(0, best.at - pad), Math.min(haystack.length, best.at + pad + HEAD));
  const headHits = findAllExact(searchZone, headStr);
  if (headHits.length >= 1) {
    start = Math.max(0, best.at - pad) + headHits[0]!;
  }
  const tailStr = exact.slice(-HEAD);
  const tailZoneStart = Math.max(0, end - pad - HEAD);
  const tailZone = haystack.slice(tailZoneStart, Math.min(haystack.length, end + pad));
  const tailHits = findAllExact(tailZone, tailStr);
  if (tailHits.length >= 1) {
    end = tailZoneStart + tailHits[tailHits.length - 1]! + HEAD;
  }
  if (end <= start) {
    start = best.at;
    end = best.at + exact.length;
  }
  return mapBack({ start, end, confidence: best.s, method: 'fuzzy' });
}

/** Build a TextQuoteSelector from a resolved range (code-point offsets). */
export function buildTextQuote(text: string, startCp: number, endCp: number): TextQuoteSelectorInput {
  const cps = toCp(normalizeAnchorText(text));
  return {
    exact: cps.slice(startCp, endCp).join(''),
    prefix: cps.slice(Math.max(0, startCp - ANCHOR_CONTEXT_CP), startCp).join(''),
    suffix: cps.slice(endCp, endCp + ANCHOR_CONTEXT_CP).join(''),
  };
}

/** Validate a tweet-offset anchor against the current tweet text. */
export function tweetAnchorValid(tweetText: string, start: number, end: number, exact: string): boolean {
  const cps = toCp(normalizeAnchorText(tweetText));
  if (start < 0 || end > cps.length || end <= start) return false;
  return cps.slice(start, end).join('') === normalizeAnchorText(exact);
}
