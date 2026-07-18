import { describe, expect, it } from 'vitest';
import { buildTextQuote, resolveTextQuote, tweetAnchorValid } from '@dogear/shared';

const TEXT =
  'The quick brown fox jumps over the lazy dog. ' +
  'A second sentence follows the first one closely. ' +
  'The quick brown fox appears again in this text. ' +
  'Finally, a completely different closing sentence ends the paragraph.';

describe('resolveTextQuote — exact', () => {
  it('resolves a unique exact match with confidence 1', () => {
    const r = resolveTextQuote(TEXT, { exact: 'second sentence follows', prefix: '', suffix: '' });
    expect(r).not.toBeNull();
    expect(r!.method).toBe('exact');
    expect(r!.confidence).toBe(1);
    expect([...TEXT].slice(r!.start, r!.end).join('')).toBe('second sentence follows');
  });

  it('disambiguates repeated text using prefix/suffix', () => {
    const r = resolveTextQuote(TEXT, {
      exact: 'The quick brown fox',
      prefix: 'closely. ',
      suffix: ' appears again',
    });
    expect(r).not.toBeNull();
    // The second occurrence (after "closely. ") must win.
    expect(r!.start).toBeGreaterThan(50);
  });

  it('returns null for ambiguous repeated text with no distinguishing context', () => {
    const doubled = 'alpha beta gamma. alpha beta gamma.';
    const r = resolveTextQuote(doubled, { exact: 'alpha beta gamma', prefix: '', suffix: '' });
    expect(r).toBeNull(); // never silently pick between equals
  });
});

describe('resolveTextQuote — shifted and fuzzy', () => {
  it('resolves when surrounding content shifted (exact still present)', () => {
    const shifted = `A brand new intro paragraph was inserted. ${TEXT}`;
    const r = resolveTextQuote(shifted, buildTextQuote(TEXT, 46, 69));
    expect(r).not.toBeNull();
    expect([...shifted].slice(r!.start, r!.end).join('')).toContain('second sentence');
  });

  it('fuzzy-matches lightly edited text above the confidence threshold', () => {
    const edited = TEXT.replace('second sentence follows the first one closely', 'second sentance follows the frist one closely');
    const r = resolveTextQuote(edited, {
      exact: 'A second sentence follows the first one closely.',
      prefix: 'lazy dog. ',
      suffix: ' The quick',
    });
    expect(r).not.toBeNull();
    expect(r!.method).toBe('fuzzy');
    expect(r!.confidence).toBeGreaterThanOrEqual(0.8);
    const matched = [...edited].slice(r!.start, r!.end).join('');
    expect(matched).toContain('sentance');
  });

  it('returns null (orphan) when the text is gone entirely', () => {
    const r = resolveTextQuote(TEXT, {
      exact: 'This passage never existed in the document at all, not even close.',
      prefix: '',
      suffix: '',
    });
    expect(r).toBeNull();
  });

  it('returns null for heavily corrupted matches below the threshold', () => {
    const r = resolveTextQuote(TEXT, {
      exact: 'Xhe zuick crown vox mumps aver uhe wazy hog entirely rewritten now',
      prefix: '',
      suffix: '',
    });
    expect(r).toBeNull();
  });
});

describe('resolveTextQuote — Unicode', () => {
  const uni = '序章：这是一段中文文本，包含表情 🎉🚀 和组合字符 café résumé。结尾还有更多中文字符延续文本长度。';

  it('resolves CJK + emoji exact matches with code-point offsets', () => {
    const quote = buildTextQuote(uni, 10, 30);
    const r = resolveTextQuote(uni, quote);
    expect(r).not.toBeNull();
    expect(r!.start).toBe(10);
    expect(r!.end).toBe(30);
  });

  it('offsets are code points, not UTF-16 units (emoji are single units)', () => {
    const text = '🎉🎉🎉 target phrase here';
    const r = resolveTextQuote(text, { exact: 'target phrase', prefix: '🎉🎉🎉 ', suffix: ' here' });
    expect(r).not.toBeNull();
    expect(r!.start).toBe(4); // 3 emoji + space = 4 code points (would be 7 UTF-16 units)
  });

  it('normalizes NFC/NFD differences', () => {
    const nfd = 'café society'; // café in NFD
    const r = resolveTextQuote(nfd, { exact: 'café', prefix: '', suffix: ' society' });
    expect(r).not.toBeNull();
  });
});

describe('tweetAnchorValid', () => {
  const tweet = 'Shipping 🚀 today: 中文支持 and more!';

  it('accepts a valid code-point range whose text matches', () => {
    const cps = [...tweet];
    const exact = cps.slice(9, 20).join('');
    expect(tweetAnchorValid(tweet, 9, 20, exact)).toBe(true);
  });

  it('rejects out-of-range or mismatched anchors', () => {
    expect(tweetAnchorValid(tweet, 0, 500, 'whatever')).toBe(false);
    expect(tweetAnchorValid(tweet, 0, 8, 'wrong txt')).toBe(false);
  });
});
