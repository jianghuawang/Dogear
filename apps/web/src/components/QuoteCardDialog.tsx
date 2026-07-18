import React, { useMemo, useRef, useState } from 'react';
import { toPng } from 'html-to-image';
import type { ItemDetail } from '@dogear/shared';
import { cn } from '../util';

/**
 * Quote cards (requirement 10): HTML/CSS templates exported to PNG via
 * html-to-image. Ratios 1:1, 4:5, 3:4 with source attribution. Only
 * same-origin (archived) avatar images are embedded — arbitrary client-side
 * image fetching is never done for a card; remote avatars fall back to an
 * initial-letter badge, which also avoids cross-origin canvas taint.
 */

type TemplateId = 'warm-paper' | 'ink-dark' | 'gradient' | 'minimal-white' | 'tweet';
type Ratio = '1:1' | '4:5' | '3:4';

const RATIO_SIZE: Record<Ratio, { w: number; h: number }> = {
  '1:1': { w: 1080, h: 1080 },
  '4:5': { w: 1080, h: 1350 },
  '3:4': { w: 1080, h: 1440 },
};

interface TemplateStyle {
  bg: string;
  color: string;
  accent: string;
  fontFamily: string;
}

const TEMPLATES: Record<Exclude<TemplateId, 'tweet'>, TemplateStyle> = {
  'warm-paper': { bg: '#f7f1e3', color: '#3f3428', accent: '#b45309', fontFamily: 'Georgia, "Noto Serif SC", serif' },
  'ink-dark': { bg: '#1c1917', color: '#f5f5f4', accent: '#f59e0b', fontFamily: 'Georgia, "Noto Serif SC", serif' },
  gradient: { bg: 'linear-gradient(135deg, #7c3aed 0%, #db2777 55%, #f59e0b 100%)', color: '#ffffff', accent: '#ffffff', fontFamily: 'ui-sans-serif, system-ui, "Noto Sans SC", sans-serif' },
  'minimal-white': { bg: '#ffffff', color: '#111111', accent: '#111111', fontFamily: 'ui-sans-serif, system-ui, "Noto Sans SC", sans-serif' },
};

interface Props {
  item: ItemDetail;
  quote: string;
  /** Tweet author when the quote came from a thread (enables the tweet template). */
  tweetAuthor?: { name: string; handle: string; avatarUrl: string | null } | null;
  onClose(): void;
}

function isSameOrigin(url: string | null): boolean {
  if (!url) return false;
  if (url.startsWith('/')) return true;
  try {
    return new URL(url, window.location.origin).origin === window.location.origin;
  } catch {
    return false;
  }
}

export function QuoteCardDialog({ item, quote, tweetAuthor, onClose }: Props): React.ReactElement {
  const isTweet = !!tweetAuthor;
  // Tweet quotes automatically select the tweet template.
  const [template, setTemplate] = useState<TemplateId>(isTweet ? 'tweet' : 'warm-paper');
  const [ratio, setRatio] = useState<Ratio>('1:1');
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const cardRef = useRef<HTMLDivElement>(null);

  const size = RATIO_SIZE[ratio];
  const previewScale = 320 / size.w;

  // Long-text handling: shrink font as the quote grows; hard-clamp at 700 chars.
  const displayQuote = quote.length > 700 ? `${quote.slice(0, 697)}…` : quote;
  const fontSize = useMemo(() => {
    const len = [...displayQuote].length;
    if (len < 90) return 52;
    if (len < 180) return 42;
    if (len < 320) return 34;
    if (len < 500) return 28;
    return 24;
  }, [displayQuote]);

  const attribution =
    isTweet && tweetAuthor
      ? `@${tweetAuthor.handle} · X`
      : [item.byline, item.siteName ?? new URL(item.url).hostname].filter(Boolean).join(' · ');

  const style: TemplateStyle =
    template === 'tweet'
      ? { bg: '#0f1419', color: '#e7e9ea', accent: '#1d9bf0', fontFamily: 'ui-sans-serif, system-ui, "Noto Sans SC", sans-serif' }
      : TEMPLATES[template];

  const avatarEmbeddable = isTweet && isSameOrigin(tweetAuthor?.avatarUrl ?? null);

  const doExport = async () => {
    if (!cardRef.current) return;
    setExporting(true);
    setError(null);
    try {
      const dataUrl = await toPng(cardRef.current, {
        width: size.w,
        height: size.h,
        pixelRatio: 1,
        style: { transform: 'scale(1)', transformOrigin: 'top left' },
      });
      const a = document.createElement('a');
      a.href = dataUrl;
      a.download = `dogear-quote-${item.id}-${ratio.replace(':', 'x')}.png`;
      a.click();
    } catch (err) {
      setError(
        `Export failed: ${err instanceof Error ? err.message : 'unknown error'}. ` +
          'If this card includes remote images, the browser may block canvas export (cross-origin).'
      );
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/60 p-4" role="dialog" aria-modal="true" aria-label="Quote card" onClick={onClose}>
      <div className="w-full max-w-2xl rounded-xl border border-stone-200 bg-white p-4 text-stone-900 shadow-2xl dark:border-stone-700 dark:bg-stone-900 dark:text-stone-100" onClick={(e) => e.stopPropagation()}>
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <div role="radiogroup" aria-label="Template" className="flex flex-wrap gap-1">
            {(['warm-paper', 'ink-dark', 'gradient', 'minimal-white', ...(isTweet ? (['tweet'] as const) : [])] as TemplateId[]).map((t) => (
              <button
                key={t}
                role="radio"
                aria-checked={template === t}
                onClick={() => setTemplate(t)}
                className={cn('rounded-md border px-2 py-1 text-xs capitalize', template === t ? 'border-amber-500 bg-amber-50 dark:bg-amber-900/20' : 'border-stone-300 dark:border-stone-600')}
              >
                {t.replace('-', ' ')}
              </button>
            ))}
          </div>
          <div role="radiogroup" aria-label="Aspect ratio" className="ml-auto flex gap-1">
            {(['1:1', '4:5', '3:4'] as Ratio[]).map((r) => (
              <button
                key={r}
                role="radio"
                aria-checked={ratio === r}
                onClick={() => setRatio(r)}
                className={cn('rounded-md border px-2 py-1 text-xs', ratio === r ? 'border-amber-500 bg-amber-50 dark:bg-amber-900/20' : 'border-stone-300 dark:border-stone-600')}
              >
                {r}
              </button>
            ))}
          </div>
        </div>

        <div className="flex justify-center overflow-hidden rounded-lg bg-stone-100 p-4 dark:bg-stone-800">
          <div style={{ width: size.w * previewScale, height: size.h * previewScale, overflow: 'hidden' }}>
            {/* The actual card is rendered full-size and scaled for preview;
                html-to-image captures the unscaled node. */}
            <div style={{ transform: `scale(${previewScale})`, transformOrigin: 'top left' }}>
              <div
                ref={cardRef}
                style={{
                  width: size.w,
                  height: size.h,
                  background: style.bg,
                  color: style.color,
                  fontFamily: style.fontFamily,
                  display: 'flex',
                  flexDirection: 'column',
                  justifyContent: 'center',
                  padding: 96,
                  boxSizing: 'border-box',
                }}
              >
                {template === 'tweet' && tweetAuthor ? (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 20, marginBottom: 48 }}>
                    {avatarEmbeddable ? (
                                            <img src={tweetAuthor.avatarUrl!} alt="" style={{ width: 88, height: 88, borderRadius: 999, objectFit: 'cover' }} />
                    ) : (
                      <div style={{ width: 88, height: 88, borderRadius: 999, background: '#1d9bf0', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 44, fontWeight: 700, color: '#fff' }}>
                        {tweetAuthor.name.slice(0, 1).toUpperCase()}
                      </div>
                    )}
                    <div>
                      <div style={{ fontSize: 34, fontWeight: 700 }}>{tweetAuthor.name}</div>
                      <div style={{ fontSize: 28, opacity: 0.6 }}>@{tweetAuthor.handle}</div>
                    </div>
                  </div>
                ) : (
                  <div style={{ fontSize: 60, color: style.accent, marginBottom: 24, lineHeight: 1 }}>“</div>
                )}
                <p style={{ fontSize, lineHeight: 1.45, margin: 0, whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>{displayQuote}</p>
                <div style={{ marginTop: 56, fontSize: 24, opacity: 0.75 }}>
                  <div style={{ fontWeight: 700, marginBottom: 6 }}>{item.title.slice(0, 90)}</div>
                  <div>{attribution}</div>
                  <div style={{ marginTop: 20, fontSize: 20, opacity: 0.6 }}>· saved with Dogear ·</div>
                </div>
              </div>
            </div>
          </div>
        </div>

        {error ? (
          <p role="alert" className="mt-2 text-xs text-red-600 dark:text-red-400">
            {error}
          </p>
        ) : null}
        <div className="mt-3 flex justify-end gap-2">
          <button type="button" onClick={onClose} className="rounded-md px-3 py-1.5 text-xs opacity-60 hover:opacity-100">
            Close
          </button>
          <button
            type="button"
            onClick={() => void doExport()}
            disabled={exporting}
            className="rounded-md bg-amber-600 px-4 py-1.5 text-xs font-medium text-white hover:bg-amber-700 disabled:opacity-60"
          >
            {exporting ? 'Exporting…' : 'Export PNG'}
          </button>
        </div>
      </div>
    </div>
  );
}
