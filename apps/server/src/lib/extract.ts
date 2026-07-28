import { Readability } from '@mozilla/readability';
import { parseHTML } from 'linkedom';
import type { BlockType } from '@dogear/shared';
import { makeBlock, type ParsedBlock } from './blocks';
import { sanitizeSubtree } from './sanitize';

/**
 * Server-side article extraction: linkedom + Readability -> sanitized,
 * ordered semantic blocks.
 *
 * linkedom is a narrow third-party boundary: its DOM types are structurally
 * compatible with the small surface Readability and our sanitizer use, but it
 * does not implement the full `Document` type, so we assert at this module
 * boundary only (documented in DECISIONS.md D-002).
 */

export interface ExtractedArticle {
  title: string;
  byline: string | null;
  siteName: string | null;
  excerpt: string | null;
  publishedTime: string | null;
  leadImageUrl: string | null;
  relCanonical: string | null;
  blocks: ParsedBlock[];
}

export class ExtractionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ExtractionError';
  }
}

const BLOCK_TAG_MAP: Record<string, BlockType> = {
  p: 'paragraph',
  h1: 'heading1',
  h2: 'heading2',
  h3: 'heading3',
  h4: 'heading4',
  h5: 'heading5',
  h6: 'heading6',
  blockquote: 'blockquote',
  pre: 'code',
  ul: 'list',
  ol: 'list',
  dl: 'list',
  table: 'table',
  hr: 'hr',
  img: 'image',
  figure: 'figure',
};

const YOUTUBE_HOSTS = new Set(['www.youtube.com', 'youtube.com', 'youtube-nocookie.com', 'www.youtube-nocookie.com', 'youtu.be']);

function youtubeVideoId(src: string): string | null {
  try {
    const u = new URL(src);
    if (!YOUTUBE_HOSTS.has(u.hostname.toLowerCase())) return null;
    if (u.hostname === 'youtu.be') return u.pathname.slice(1).split('/')[0] || null;
    const embedMatch = u.pathname.match(/^\/embed\/([\w-]{6,})/);
    if (embedMatch) return embedMatch[1] ?? null;
    return u.searchParams.get('v');
  } catch {
    return null;
  }
}

/* eslint-disable @typescript-eslint/no-explicit-any -- linkedom DOM boundary (D-002); values are DOM nodes with the standard API surface used below. */
type LinkedomDoc = any;
/* eslint-enable @typescript-eslint/no-explicit-any */

/** Replace YouTube iframes with a non-executable poster link before sanitization removes them. */
function replaceYoutubeEmbeds(document: LinkedomDoc): void {
  const iframes = Array.from(document.querySelectorAll('iframe'));
  for (const iframe of iframes as LinkedomDoc[]) {
    const src = iframe.getAttribute('src') ?? '';
    const videoId = youtubeVideoId(src);
    if (!videoId || !/^[\w-]{6,20}$/.test(videoId)) continue;
    const figure = document.createElement('figure');
    const link = document.createElement('a');
    link.setAttribute('href', `https://www.youtube.com/watch?v=${videoId}`);
    const img = document.createElement('img');
    img.setAttribute('src', `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`);
    img.setAttribute('alt', 'YouTube video');
    const caption = document.createElement('figcaption');
    caption.textContent = 'Watch on YouTube';
    link.appendChild(img);
    figure.appendChild(link);
    figure.appendChild(caption);
    iframe.replaceWith(figure);
  }
}

/** Lazy-loading placeholder srcs (spacer pixels, inline data URIs) — never the real image. */
function isPlaceholderSrc(src: string): boolean {
  return src.startsWith('data:') || src.startsWith('blob:') || src.startsWith('about:');
}

function firstSrcsetUrl(srcset: string | null): string | null {
  if (!srcset) return null;
  const first = srcset.split(',')[0]?.trim().split(/\s+/)[0];
  return first || null;
}

/**
 * Pick the real image URL. Lazy-loading libraries leave a placeholder in
 * `src` and stash the actual URL in data-* attributes or srcset, so the first
 * non-placeholder candidate wins.
 */
function bestImgSrc(img: LinkedomDoc): string | null {
  const candidates: Array<string | null> = [
    img.getAttribute('src'),
    img.getAttribute('data-src'),
    img.getAttribute('data-original'),
    img.getAttribute('data-lazy-src'),
    firstSrcsetUrl(img.getAttribute('srcset')),
    firstSrcsetUrl(img.getAttribute('data-srcset')),
  ];
  for (const c of candidates) {
    if (c && !isPlaceholderSrc(c)) return c;
  }
  return null;
}

/** Resolve relative a[href] and img[src] against the final response URL. */
function resolveUrls(rootEl: LinkedomDoc, baseUrl: string): void {
  for (const a of Array.from(rootEl.querySelectorAll('a[href]')) as LinkedomDoc[]) {
    const href = a.getAttribute('href');
    if (!href) continue;
    try {
      a.setAttribute('href', new URL(href, baseUrl).toString());
    } catch {
      a.removeAttribute('href');
    }
  }
  for (const img of Array.from(rootEl.querySelectorAll('img')) as LinkedomDoc[]) {
    const src = bestImgSrc(img);
    if (!src) {
      img.remove();
      continue;
    }
    try {
      img.setAttribute('src', new URL(src, baseUrl).toString());
      img.removeAttribute('srcset');
    } catch {
      img.remove();
    }
  }
}

function elementToBlocks(el: LinkedomDoc, out: ParsedBlock[]): void {
  const tag = (el.tagName ?? '').toLowerCase();
  const mapped = BLOCK_TAG_MAP[tag];
  if (mapped) {
    const text: string = (el.textContent ?? '').trim();
    const html: string = el.outerHTML ?? '';
    if (mapped === 'hr') {
      out.push(makeBlock('hr', '<hr>', ''));
      return;
    }
    if (mapped === 'image' || mapped === 'figure') {
      const img = tag === 'img' ? el : el.querySelector('img');
      if (!img) {
        if (text) out.push(makeBlock('paragraph', `<p>${escapeHtml(text)}</p>`, text));
        return;
      }
      out.push(makeBlock(mapped, html, text || (img.getAttribute('alt') ?? '')));
      return;
    }
    if (!text && mapped !== 'table') {
      // No text, but a text-tagged wrapper (<p><img></p> is common blog
      // markup) may still carry images — keep those as image blocks.
      for (const img of Array.from(el.querySelectorAll('img')) as LinkedomDoc[]) {
        out.push(makeBlock('image', img.outerHTML ?? '', img.getAttribute('alt') ?? ''));
      }
      return;
    }
    out.push(makeBlock(mapped, html, text));
    return;
  }
  // Container (div/span/section after unwrap): recurse into children.
  const children = Array.from(el.children ?? []) as LinkedomDoc[];
  if (children.length === 0) {
    const text: string = (el.textContent ?? '').trim();
    if (text) out.push(makeBlock('paragraph', `<p>${escapeHtml(text)}</p>`, text));
    return;
  }
  for (const child of children) elementToBlocks(child, out);
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/**
 * Extract an article from raw HTML. `finalUrl` is the URL after redirects;
 * relative URLs resolve against it.
 */
export function extractArticle(html: string, finalUrl: string): ExtractedArticle {
  const { document } = parseHTML(html);

  const relCanonical =
    (document.querySelector('link[rel="canonical"]') as LinkedomDoc)?.getAttribute?.('href') ?? null;
  const ogImage =
    (document.querySelector('meta[property="og:image"]') as LinkedomDoc)?.getAttribute?.('content') ?? null;
  const metaSite =
    (document.querySelector('meta[property="og:site_name"]') as LinkedomDoc)?.getAttribute?.('content') ?? null;
  const metaPublished =
    (document.querySelector('meta[property="article:published_time"]') as LinkedomDoc)?.getAttribute?.('content') ??
    null;

  replaceYoutubeEmbeds(document);

  // Readability mutates the document; that is fine server-side.
  // Type assertion: linkedom's Document is structurally sufficient for Readability (D-002).
  // Type assertion at the linkedom boundary (D-002): Readability's parameter
  // type is the lib.dom Document, which we don't load in the server tsconfig.
  const reader = new Readability(document as unknown as ConstructorParameters<typeof Readability>[0], {
    charThreshold: 250,
  });
  const parsed = reader.parse();
  if (!parsed || !parsed.content) {
    throw new ExtractionError('Readability could not extract an article from this page');
  }

  const { document: contentDoc } = parseHTML(`<div id="dogear-root">${parsed.content}</div>`);
  const rootEl = contentDoc.getElementById('dogear-root') as LinkedomDoc;
  resolveUrls(rootEl, finalUrl);
  sanitizeSubtree(rootEl);

  const blocksOut: ParsedBlock[] = [];
  for (const child of Array.from(rootEl.children) as LinkedomDoc[]) {
    elementToBlocks(child, blocksOut);
  }
  if (blocksOut.length === 0) {
    throw new ExtractionError('No readable content blocks found');
  }

  let leadImageUrl: string | null = null;
  if (ogImage) {
    try {
      leadImageUrl = new URL(ogImage, finalUrl).toString();
    } catch {
      leadImageUrl = null;
    }
  }
  if (!leadImageUrl) {
    const firstImg = rootEl.querySelector('img');
    leadImageUrl = firstImg?.getAttribute('src') ?? null;
  }

  return {
    title: (parsed.title ?? '').trim() || finalUrl,
    byline: parsed.byline?.trim() || null,
    siteName: (parsed.siteName ?? metaSite)?.trim() || null,
    excerpt: parsed.excerpt?.trim() || null,
    publishedTime: (parsed.publishedTime ?? metaPublished)?.trim() || null,
    leadImageUrl,
    relCanonical,
    blocks: blocksOut,
  };
}

/**
 * Sanitize extension-captured article HTML (already Readability output from
 * the live DOM) into blocks, without a second Readability pass.
 */
export function blocksFromCapturedHtml(contentHTML: string, baseUrl: string): ParsedBlock[] {
  const { document } = parseHTML(`<div id="dogear-root">${contentHTML}</div>`);
  const rootEl = document.getElementById('dogear-root') as LinkedomDoc;
  replaceYoutubeEmbeds(document);
  resolveUrls(rootEl, baseUrl);
  sanitizeSubtree(rootEl);
  const out: ParsedBlock[] = [];
  for (const child of Array.from(rootEl.children) as LinkedomDoc[]) {
    elementToBlocks(child, out);
  }
  return out;
}
