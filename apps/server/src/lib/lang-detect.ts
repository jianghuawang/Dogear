import type { TargetLanguage } from '@dogear/shared';

/**
 * Lightweight per-block language detection (requirement 11). Script-based
 * for CJK/Korean/Japanese; stopword-frequency heuristics for Latin
 * languages. Only used to SKIP blocks already in the target language, so a
 * conservative "unknown" (never skip) is the safe default.
 */

const STOPWORDS: Record<'en' | 'fr' | 'de' | 'es', string[]> = {
  en: ['the', 'and', 'of', 'to', 'is', 'that', 'you', 'with', 'for', 'are', 'was', 'this'],
  fr: ['le', 'la', 'les', 'et', 'de', 'des', 'est', 'que', 'une', 'dans', 'pour', 'pas'],
  de: ['der', 'die', 'das', 'und', 'ist', 'nicht', 'mit', 'ein', 'eine', 'für', 'auf', 'sich'],
  es: ['el', 'la', 'los', 'las', 'de', 'que', 'es', 'una', 'para', 'con', 'por', 'está'],
};

export function detectLanguage(text: string): TargetLanguage | 'unknown' {
  const sample = text.slice(0, 2000);
  const cps = [...sample];
  if (cps.length === 0) return 'unknown';

  let han = 0;
  let kana = 0;
  let hangul = 0;
  for (const c of cps) {
    const code = c.codePointAt(0)!;
    if ((code >= 0x4e00 && code <= 0x9fff) || (code >= 0x3400 && code <= 0x4dbf)) han++;
    else if ((code >= 0x3040 && code <= 0x30ff)) kana++;
    else if (code >= 0xac00 && code <= 0xd7af) hangul++;
  }
  const cjkish = han + kana + hangul;
  if (cjkish / cps.length > 0.15) {
    if (hangul > kana && hangul > han * 0.2) return 'ko';
    if (kana > 0 && kana >= han * 0.1) return 'ja';
    // Han-dominant: cannot reliably split Simplified/Traditional — report
    // Simplified; the caller treats zh-Hans/zh-Hant as distinct targets and
    // only skips on an exact match.
    return 'zh-Hans';
  }

  const words = sample
    .toLowerCase()
    .split(/[^\p{L}']+/u)
    .filter(Boolean);
  if (words.length < 5) return 'unknown';
  const wordSet = words.slice(0, 300);
  let best: TargetLanguage | 'unknown' = 'unknown';
  let bestHits = 0;
  for (const [lang, stops] of Object.entries(STOPWORDS) as Array<['en' | 'fr' | 'de' | 'es', string[]]>) {
    const hits = wordSet.filter((w) => stops.includes(w)).length;
    if (hits > bestHits) {
      bestHits = hits;
      best = lang;
    }
  }
  return bestHits >= Math.max(2, wordSet.length * 0.03) ? best : 'unknown';
}
