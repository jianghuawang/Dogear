import { describe, expect, it } from 'vitest';
import { blocksFromCapturedHtml } from '../src/lib/extract';

const BASE = 'https://blog.example.com/posts/hello';

describe('blocksFromCapturedHtml image handling', () => {
  it('keeps an image wrapped in a text-less paragraph as an image block', () => {
    const blocks = blocksFromCapturedHtml(
      '<p>Intro text.</p><p><img src="https://cdn.example.com/hero.jpg" alt="Hero"></p><p>After.</p>',
      BASE
    );
    expect(blocks.map((b) => b.type)).toEqual(['paragraph', 'image', 'paragraph']);
    expect(blocks[1]!.html).toContain('https://cdn.example.com/hero.jpg');
  });

  it('keeps multiple images from one empty wrapper, in order', () => {
    const blocks = blocksFromCapturedHtml(
      '<p><img src="https://cdn.example.com/1.jpg" alt="one"><img src="https://cdn.example.com/2.jpg" alt="two"></p>',
      BASE
    );
    expect(blocks.map((b) => b.type)).toEqual(['image', 'image']);
    expect(blocks[0]!.html).toContain('/1.jpg');
    expect(blocks[1]!.html).toContain('/2.jpg');
  });

  it('prefers the real lazy-load URL over a data: placeholder src', () => {
    const blocks = blocksFromCapturedHtml(
      '<p><img src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" data-src="/images/real.png" alt="lazy"></p>',
      BASE
    );
    expect(blocks).toHaveLength(1);
    expect(blocks[0]!.type).toBe('image');
    expect(blocks[0]!.html).toContain('https://blog.example.com/images/real.png');
    expect(blocks[0]!.html).not.toContain('data:image');
  });

  it('falls back to the first srcset candidate when src is missing', () => {
    const blocks = blocksFromCapturedHtml(
      '<figure><img srcset="https://cdn.example.com/a-480.jpg 480w, https://cdn.example.com/a-800.jpg 800w" alt="pic"><figcaption>Caption</figcaption></figure>',
      BASE
    );
    expect(blocks).toHaveLength(1);
    expect(blocks[0]!.type).toBe('figure');
    expect(blocks[0]!.html).toContain('https://cdn.example.com/a-480.jpg');
    expect(blocks[0]!.html).not.toContain('srcset');
  });

  it('still emits a single paragraph block when text and image are mixed', () => {
    const blocks = blocksFromCapturedHtml(
      '<p>Look at this: <img src="https://cdn.example.com/inline.jpg" alt="inline"></p>',
      BASE
    );
    expect(blocks).toHaveLength(1);
    expect(blocks[0]!.type).toBe('paragraph');
    expect(blocks[0]!.html).toContain('inline.jpg');
  });

  it('drops images that only ever had a placeholder src', () => {
    const blocks = blocksFromCapturedHtml(
      '<p><img src="data:image/gif;base64,R0lGODlhAQABAAAAACw="></p><p>Real text.</p>',
      BASE
    );
    expect(blocks.map((b) => b.type)).toEqual(['paragraph']);
    expect(blocks[0]!.text).toBe('Real text.');
  });

  it('resolves relative image srcs against the page URL', () => {
    const blocks = blocksFromCapturedHtml('<p><img src="../uploads/chart.png" alt="chart"></p>', BASE);
    expect(blocks).toHaveLength(1);
    expect(blocks[0]!.html).toContain('https://blog.example.com/uploads/chart.png');
  });
});
