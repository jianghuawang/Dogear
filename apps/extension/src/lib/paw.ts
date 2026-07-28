/**
 * The Dogear paw, as a DOM node.
 *
 * Replaces the 🐾 emoji the button used to render. An emoji is drawn by the
 * system colour-emoji font, so it ignores `color` completely and stays the
 * same dark brown whatever it sits on — which on X's dim and lights-out
 * themes leaves it barely visible in the action bar. As SVG it takes
 * currentColor, so it picks up exactly the grey X gives reply/repost/like and
 * can turn amber on hover.
 *
 * Geometry is the canonical one from brand/paw.svg; a test keeps them in step.
 */

const SVG_NS = 'http://www.w3.org/2000/svg';

interface Ellipse {
  cx: number;
  cy: number;
  rx: number;
  ry: number;
  /** Degrees, about the ellipse's own centre. Splays the toes along an arc. */
  rot?: number;
}

/** Four toes on an arc, then the pad — the pad last so it reads as the base. */
export const PAW_ELLIPSES: Ellipse[] = [
  { cx: 4.5, cy: 11.8, rx: 2.2, ry: 2.95, rot: -24 },
  { cx: 9, cy: 7.4, rx: 2.35, ry: 3.2, rot: -9 },
  { cx: 15, cy: 7.4, rx: 2.35, ry: 3.2, rot: 9 },
  { cx: 19.5, cy: 11.8, rx: 2.2, ry: 2.95, rot: 24 },
  { cx: 12, cy: 16.5, rx: 5.5, ry: 4.3 },
];

/** Brand amber. Legible on X's white, dim and lights-out backgrounds alike. */
export const DOGEAR_AMBER = '#d97706';

export interface PawOptions {
  /**
   * Rendered size in px. The paw occupies ~70% of its 24 grid, so it wants a
   * couple of px more than X's own 18.75 icons to look the same weight.
   */
  size?: number;
  /** Omit to inherit the host's colour via currentColor. */
  color?: string;
}

export function dogearPaw({ size = 20, color }: PawOptions = {}): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('fill', color ?? 'currentColor');
  svg.setAttribute('aria-hidden', 'true');
  svg.style.display = 'block';

  for (const e of PAW_ELLIPSES) {
    const el = document.createElementNS(SVG_NS, 'ellipse');
    el.setAttribute('cx', String(e.cx));
    el.setAttribute('cy', String(e.cy));
    el.setAttribute('rx', String(e.rx));
    el.setAttribute('ry', String(e.ry));
    if (e.rot !== undefined) el.setAttribute('transform', `rotate(${e.rot} ${e.cx} ${e.cy})`);
    svg.appendChild(el);
  }
  return svg;
}
