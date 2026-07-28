/**
 * X long-form article body accumulation. The article reader renders its rich-
 * text blocks lazily while scrolling (and may drop offscreen nodes), so a
 * single end-of-scroll snapshot can miss most of the body. The accumulator is
 * fed the reader container once per scroll pass and retains every block it has
 * ever seen, deduped by content identity, in first-seen order — which matches
 * document order when scrolling downward.
 *
 * Pure DOM-in / HTML-out: no scrolling, no chrome.* APIs — testable in
 * happy-dom.
 */

/** Elements that are reader chrome or unsafe, never article content. */
const STRIP_SELECTOR = 'script,style,svg,button,[role="button"],input,textarea,iframe,[aria-hidden="true"]';

/**
 * The reader container often nests the block list inside single-child
 * wrapper divs; descend to the first level that actually fans out.
 */
export function collectBlocks(container: Element): Element[] {
  let node: Element = container;
  for (let depth = 0; depth < 6 && node.children.length === 1; depth++) {
    node = node.children[0]!;
  }
  return Array.from(node.children);
}

/** Content identity of a block: tag + normalized text + embedded image URLs. */
export function blockBaseKey(el: Element): string {
  const text = (el.textContent ?? '').replace(/\s+/g, ' ').trim();
  const imgs = Array.from(el.querySelectorAll('img'))
    .map((img) => img.getAttribute('src') ?? '')
    .join(',');
  return `${el.tagName.toLowerCase()}|${text}|${imgs}`;
}

/**
 * Clone a block and strip non-content elements. Returns null for blocks with
 * neither text nor an image (spacers, placeholders, interactive chrome).
 */
export function cleanBlockHtml(el: Element): string | null {
  try {
    if (el.matches(STRIP_SELECTOR)) return null; // the block itself is chrome
  } catch {
    // matches() unavailable — fall through to descendant stripping
  }
  const clone = el.cloneNode(true) as Element;
  for (const junk of Array.from(clone.querySelectorAll(STRIP_SELECTOR))) junk.remove();
  const hasText = (clone.textContent ?? '').trim().length > 0;
  const hasImage = clone.querySelector('img[src]') !== null;
  if (!hasText && !hasImage) return null;
  return clone.outerHTML;
}

export class BlockAccumulator {
  private readonly seen = new Set<string>();
  private readonly blocks: string[] = [];
  private chars = 0;

  /**
   * Feed the current reader container. Repeated identical blocks WITHIN one
   * pass are distinguished by occurrence index so legitimate duplicate
   * paragraphs survive; across passes the same occurrence dedupes.
   * Returns the number of newly retained blocks.
   */
  add(container: Element): number {
    const occurrences = new Map<string, number>();
    let added = 0;
    for (const block of collectBlocks(container)) {
      const base = blockBaseKey(block);
      const n = occurrences.get(base) ?? 0;
      occurrences.set(base, n + 1);
      const key = `${base}#${n}`;
      if (this.seen.has(key)) continue;
      this.seen.add(key);
      const html = cleanBlockHtml(block);
      if (!html) continue;
      this.blocks.push(html);
      this.chars += html.length;
      added++;
    }
    return added;
  }

  get blockCount(): number {
    return this.blocks.length;
  }

  /** Total retained HTML length — used as a "did we get a real body?" signal. */
  get size(): number {
    return this.chars;
  }

  html(): string {
    return this.blocks.join('\n');
  }
}
