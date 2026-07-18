/**
 * Strict positive-allowlist HTML sanitizer (requirement 6). Operates on a
 * linkedom DOM. Everything not explicitly allowed is removed: scripts, forms,
 * iframes/embeds, event handlers, styles, dangerous URL schemes.
 */

const ALLOWED_TAGS = new Set([
  'p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'ul', 'ol', 'li', 'blockquote', 'pre', 'code',
  'em', 'strong', 'b', 'i', 'u', 's', 'sup', 'sub', 'mark', 'small',
  'a', 'img', 'figure', 'figcaption',
  'table', 'thead', 'tbody', 'tfoot', 'tr', 'td', 'th', 'caption',
  'hr', 'br', 'span', 'div', 'cite', 'q', 'abbr', 'time', 'dl', 'dt', 'dd',
]);

/** Tags whose entire subtree is dropped (not just unwrapped). */
const DROP_SUBTREE = new Set([
  'script', 'style', 'noscript', 'template', 'iframe', 'frame', 'frameset',
  'object', 'embed', 'applet', 'form', 'input', 'button', 'select', 'textarea',
  'option', 'label', 'fieldset', 'video', 'audio', 'source', 'track', 'canvas',
  'svg', 'math', 'link', 'meta', 'base', 'dialog', 'slot', 'portal', 'head', 'title',
]);

const ALLOWED_ATTRS: Record<string, Set<string>> = {
  a: new Set(['href', 'title']),
  img: new Set(['src', 'alt', 'width', 'height']),
  td: new Set(['colspan', 'rowspan']),
  th: new Set(['colspan', 'rowspan', 'scope']),
  time: new Set(['datetime']),
  '*': new Set([]),
};

function isSafeHref(value: string): boolean {
  const v = value.trim().toLowerCase();
  if (v.startsWith('#')) return false;
  try {
    const u = new URL(value, 'https://placeholder.invalid/');
    return (u.protocol === 'http:' || u.protocol === 'https:') && u.hostname !== 'placeholder.invalid';
  } catch {
    return false;
  }
}

function isSafeImgSrc(value: string): boolean {
  // Local rewritten asset URLs or absolute http(s). data:/javascript:/etc. rejected.
  if (value.startsWith('/api/assets/')) return true;
  try {
    const u = new URL(value);
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

interface ElementLike {
  nodeType: number;
  tagName?: string;
  parentNode: ElementLike | null;
  childNodes: ArrayLike<ElementLike>;
  attributes?: ArrayLike<{ name: string; value: string }>;
  removeAttribute?: (name: string) => void;
  setAttribute?: (name: string, value: string) => void;
  getAttribute?: (name: string) => string | null;
  remove?: () => void;
  replaceWith?: (...nodes: unknown[]) => void;
  textContent: string | null;
}

/**
 * Sanitize an element's subtree in place. `root` itself is not removed.
 */
export function sanitizeSubtree(root: ElementLike): void {
  const children = Array.from(root.childNodes as ArrayLike<ElementLike>);
  for (const node of children) {
    if (node.nodeType === 3) continue; // text
    if (node.nodeType === 8) {
      node.remove?.(); // comments
      continue;
    }
    if (node.nodeType !== 1) {
      node.remove?.();
      continue;
    }
    const tag = (node.tagName ?? '').toLowerCase();

    if (DROP_SUBTREE.has(tag)) {
      node.remove?.();
      continue;
    }

    if (!ALLOWED_TAGS.has(tag)) {
      // Unwrap: sanitize children first, then replace element with them.
      sanitizeSubtree(node);
      const grandchildren = Array.from(node.childNodes as ArrayLike<ElementLike>);
      node.replaceWith?.(...grandchildren);
      continue;
    }

    // Allowed element: scrub attributes.
    const allowed = ALLOWED_ATTRS[tag] ?? ALLOWED_ATTRS['*']!;
    const attrs = Array.from(node.attributes ?? []);
    for (const attr of attrs) {
      const name = attr.name.toLowerCase();
      if (!allowed.has(name) || name.startsWith('on')) {
        node.removeAttribute?.(attr.name);
        continue;
      }
      if (tag === 'a' && name === 'href' && !isSafeHref(attr.value)) {
        node.removeAttribute?.(attr.name);
      }
      if (tag === 'img' && name === 'src' && !isSafeImgSrc(attr.value)) {
        node.removeAttribute?.(attr.name);
      }
    }
    if (tag === 'a' && node.getAttribute?.('href')) {
      node.setAttribute?.('rel', 'noopener noreferrer nofollow');
      node.setAttribute?.('target', '_blank');
    }
    if (tag === 'img' && !node.getAttribute?.('src')) {
      node.remove?.();
      continue;
    }

    sanitizeSubtree(node);
  }
}
