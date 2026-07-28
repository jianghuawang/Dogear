// @vitest-environment happy-dom
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { queryArticleTitle, queryLongformArticle } from '../src/lib/selectors';
import { BlockAccumulator, blockBaseKey, cleanBlockHtml, collectBlocks } from '../src/lib/x-article';

function el(html: string): Element {
  const div = document.createElement('div');
  div.innerHTML = html;
  return div.firstElementChild!;
}

describe('collectBlocks', () => {
  it('descends single-child wrapper chains to the real block list', () => {
    const container = el('<div><div><div><p>one</p><p>two</p><p>three</p></div></div></div>');
    expect(collectBlocks(container).map((b) => b.textContent)).toEqual(['one', 'two', 'three']);
  });

  it('returns direct children when the container already fans out', () => {
    const container = el('<div><p>a</p><p>b</p></div>');
    expect(collectBlocks(container).length).toBe(2);
  });
});

describe('cleanBlockHtml', () => {
  it('strips reader chrome but keeps text and images', () => {
    const html = cleanBlockHtml(el('<div><p>Body text</p><button>Share</button><svg></svg><img src="https://pbs.twimg.com/x.jpg"></div>'));
    expect(html).toContain('Body text');
    expect(html).toContain('pbs.twimg.com/x.jpg');
    expect(html).not.toContain('<button');
    expect(html).not.toContain('<svg');
  });

  it('drops empty placeholder blocks', () => {
    expect(cleanBlockHtml(el('<div><div style="height:200px"></div></div>'))).toBeNull();
    expect(cleanBlockHtml(el('<div><button>Reply</button></div>'))).toBeNull();
  });
});

describe('BlockAccumulator across virtualized scroll passes', () => {
  it('retains all blocks in first-seen order and dedupes overlap between passes', () => {
    const acc = new BlockAccumulator();
    // Pass 1: blocks A, B visible.
    acc.add(el('<div><p>Alpha paragraph</p><p>Beta paragraph</p></div>'));
    // Pass 2: X dropped A, rendered B, C, D.
    acc.add(el('<div><p>Beta paragraph</p><p>Gamma paragraph</p><p>Delta paragraph</p></div>'));
    // Pass 3: only the tail remains.
    const added = acc.add(el('<div><p>Delta paragraph</p></div>'));
    expect(added).toBe(0);
    const html = acc.html();
    const order = ['Alpha', 'Beta', 'Gamma', 'Delta'].map((w) => html.indexOf(w));
    expect(order.every((i) => i >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order); // document order preserved
    expect(html.match(/Beta paragraph/g)?.length).toBe(1); // deduped, not repeated
    expect(acc.blockCount).toBe(4);
  });

  it('keeps legitimately identical paragraphs that co-occur in one pass', () => {
    const acc = new BlockAccumulator();
    acc.add(el('<div><p>Same line</p><p>Same line</p></div>'));
    expect(acc.blockCount).toBe(2);
    // Seeing them again in the next pass adds nothing.
    acc.add(el('<div><p>Same line</p><p>Same line</p></div>'));
    expect(acc.blockCount).toBe(2);
  });

  it('does not count stripped-empty blocks', () => {
    const acc = new BlockAccumulator();
    acc.add(el('<div><div></div><p>Real</p><button>Chrome</button></div>'));
    expect(acc.blockCount).toBe(1);
    expect(acc.size).toBeGreaterThan(0);
  });
});

describe('real X article read-page fixture', () => {
  const FIXTURE = fs.readFileSync(path.join(__dirname, 'fixtures', 'x-article-page.html'), 'utf8');

  function loadFixture(): Document {
    document.documentElement.innerHTML = FIXTURE;
    return document;
  }

  it('queryLongformArticle finds the reader nested inside the tweet article', () => {
    const doc = loadFixture();
    const reader = queryLongformArticle(doc);
    expect(reader).not.toBeNull();
    expect(reader?.getAttribute('data-testid')).toBe('twitterArticleRichTextView');
  });

  it('accumulates the real body blocks including images', () => {
    const doc = loadFixture();
    const reader = queryLongformArticle(doc)!;
    const acc = new BlockAccumulator();
    const added = acc.add(reader);
    expect(added).toBeGreaterThanOrEqual(9);
    const html = acc.html();
    expect(html).toContain('pbs.twimg.com/media/');
    expect(html).toContain('context'); // body prose survived
    // A second pass over the same DOM adds nothing (dedup across passes).
    expect(acc.add(reader)).toBe(0);
  });

  it('finds the article title via its testid', () => {
    const doc = loadFixture();
    const title = queryArticleTitle(doc.querySelector('main')!);
    expect(title?.textContent).toContain('context engineering');
  });
});

describe('blockBaseKey', () => {
  it('distinguishes blocks by tag, text, and image sources', () => {
    expect(blockBaseKey(el('<p>hi</p>'))).not.toBe(blockBaseKey(el('<h2>hi</h2>')));
    expect(blockBaseKey(el('<p><img src="a.jpg"></p>'))).not.toBe(blockBaseKey(el('<p><img src="b.jpg"></p>')));
    expect(blockBaseKey(el('<p>hi  there</p>'))).toBe(blockBaseKey(el('<p>hi there</p>'))); // whitespace-normalized
  });
});
