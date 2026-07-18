/**
 * DOM ↔ code-point offset mapping for highlight painting and selection
 * anchoring. All offsets are Unicode code points into the container's
 * concatenated text-node content.
 */

export interface TextIndex {
  fullText: string;
  /** Map a code-point offset to a DOM position. */
  locate(cp: number): { node: Text; offset: number } | null;
}

export function buildTextIndex(container: HTMLElement): TextIndex {
  const nodes: Array<{ node: Text; startCp: number; cpLen: number }> = [];
  let fullText = '';
  let cpCount = 0;
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const t = n as Text;
    const value = t.data;
    const cpLen = [...value].length;
    nodes.push({ node: t, startCp: cpCount, cpLen });
    fullText += value;
    cpCount += cpLen;
  }
  return {
    fullText,
    locate(cp) {
      for (const entry of nodes) {
        if (cp >= entry.startCp && cp <= entry.startCp + entry.cpLen) {
          const within = cp - entry.startCp;
          // Convert code-point offset within this node to UTF-16 offset.
          const utf16 = [...entry.node.data].slice(0, within).join('').length;
          return { node: entry.node, offset: utf16 };
        }
      }
      return null;
    },
  };
}

/** Convert a DOM Range inside `container` into code-point offsets. */
export function rangeToCpOffsets(container: HTMLElement, range: Range): { start: number; end: number } | null {
  const pre = range.cloneRange();
  pre.selectNodeContents(container);
  try {
    pre.setEnd(range.startContainer, range.startOffset);
  } catch {
    return null;
  }
  const start = [...pre.toString()].length;
  const selected = [...range.toString()].length;
  if (selected === 0) return null;
  return { start, end: start + selected };
}

/** Create a DOM Range for [startCp, endCp) using a prebuilt index. */
export function cpRangeToDomRange(index: TextIndex, startCp: number, endCp: number): Range | null {
  const s = index.locate(startCp);
  const e = index.locate(endCp);
  if (!s || !e) return null;
  const range = document.createRange();
  try {
    range.setStart(s.node, s.offset);
    range.setEnd(e.node, e.offset);
  } catch {
    return null;
  }
  return range;
}
