// @vitest-environment happy-dom
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { DOGEAR_AMBER, PAW_ELLIPSES, dogearPaw } from '../src/lib/paw';

/**
 * The paw exists twice — as brand/paw.svg (the artwork) and as ellipse specs
 * in paw.ts (what ships inside X). A comment asking editors to keep them in
 * step enforces nothing, so this does.
 */

const PAW_SVG = path.resolve(__dirname, '../../../brand/paw.svg');

/** Pull the ellipse geometry out of the SVG, in document order. */
function svgEllipses(): Array<Record<string, number>> {
  const svg = fs.readFileSync(PAW_SVG, 'utf8');
  return [...svg.matchAll(/<ellipse\s([^>]+?)\/>/g)].map((m) => {
    const attrs = m[1]!;
    const num = (name: string): number => Number(new RegExp(`${name}="([-\\d.]+)"`).exec(attrs)?.[1]);
    const rot = /rotate\(([-\d.]+)/.exec(attrs)?.[1];
    return {
      cx: num('cx'),
      cy: num('cy'),
      rx: num('rx'),
      ry: num('ry'),
      ...(rot !== undefined ? { rot: Number(rot) } : {}),
    };
  });
}

describe('dogearPaw', () => {
  it('draws the same geometry as brand/paw.svg', () => {
    expect(svgEllipses()).toEqual(PAW_ELLIPSES.map((e) => ({ ...e })));
  });

  it('is four toes and a pad, with the pad the largest shape', () => {
    expect(PAW_ELLIPSES).toHaveLength(5);
    const areas = PAW_ELLIPSES.map((e) => e.rx * e.ry);
    const pad = areas[areas.length - 1]!;
    // The silhouette only reads as a paw while the pad dominates the toes.
    expect(Math.min(...areas.slice(0, 4).map((toe) => pad / toe))).toBeGreaterThan(2);
  });

  it('inherits the host colour by default — the whole point over the emoji', () => {
    expect(dogearPaw().getAttribute('fill')).toBe('currentColor');
  });

  it('accepts an explicit colour when it cannot inherit one', () => {
    expect(dogearPaw({ color: DOGEAR_AMBER }).getAttribute('fill')).toBe(DOGEAR_AMBER);
  });

  it('renders every ellipse, rotations included', () => {
    const svg = dogearPaw();
    const drawn = [...svg.querySelectorAll('ellipse')];
    expect(drawn).toHaveLength(5);
    expect(drawn.filter((e) => e.getAttribute('transform')?.startsWith('rotate('))).toHaveLength(4);
  });

  it('is decorative — the label belongs to the button around it', () => {
    expect(dogearPaw().getAttribute('aria-hidden')).toBe('true');
  });

  it('defaults larger than X icons, since the paw does not fill its grid', () => {
    // X draws its action-bar icons at 18.75px; the paw occupies ~70% of the
    // 24 box, so it needs a little more to carry the same visual weight.
    expect(Number(dogearPaw().getAttribute('width'))).toBeGreaterThanOrEqual(19);
  });
});

describe('the paw replaces the emoji everywhere it was rendered', () => {
  // Only the files that actually painted the emoji. paw.ts names it in its
  // own doc comment, explaining what it replaces and why — that is prose,
  // not something a user ever sees.
  const rendered = ['src/entries/bookmarks.ts', 'src/static/options.html'];

  it.each(rendered)('%s no longer renders the emoji', (rel) => {
    const source = fs.readFileSync(path.resolve(__dirname, '..', rel), 'utf8');
    expect(source).not.toContain('🐾');
  });
});
