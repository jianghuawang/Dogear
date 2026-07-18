import { useCallback, useRef, useState } from 'react';
import type { ItemDetail, TargetLanguage, TranslatedBlock } from '@dogear/shared';
import { useTranslateBlocks } from './translate-queries';

export type BlockTranslationState =
  | { status: 'loading' }
  | { status: 'ok'; text: string }
  | { status: 'skipped' }
  | { status: 'error'; error: string };

export interface ItemTranslation {
  enabled: boolean;
  map: Map<number, BlockTranslationState>;
  toggle(): void;
  retry(blockId: number): void;
}

const CHUNK = 30; // ids per API call; the server further batches ≤10 per provider request

export function useItemTranslation(item: ItemDetail, target: TargetLanguage): ItemTranslation {
  const [enabled, setEnabled] = useState(false);
  const [map, setMap] = useState<Map<number, BlockTranslationState>>(new Map());
  const translate = useTranslateBlocks();
  const runningRef = useRef(false);

  const ids = item.type === 'article' ? item.blocks.map((b) => b.id) : item.tweets.map((t) => t.id);

  const apply = useCallback((blocks: TranslatedBlock[]) => {
    setMap((prev) => {
      const next = new Map(prev);
      for (const b of blocks) {
        if (b.status === 'ok' && b.text !== null) next.set(b.blockId, { status: 'ok', text: b.text });
        else if (b.status === 'skipped') next.set(b.blockId, { status: 'skipped' });
        else next.set(b.blockId, { status: 'error', error: b.error ?? 'Translation failed' });
      }
      return next;
    });
  }, []);

  const run = useCallback(
    async (targetIds: number[]) => {
      if (runningRef.current) return;
      runningRef.current = true;
      try {
        setMap((prev) => {
          const next = new Map(prev);
          for (const id of targetIds) next.set(id, { status: 'loading' });
          return next;
        });
        for (let i = 0; i < targetIds.length; i += CHUNK) {
          const chunk = targetIds.slice(i, i + CHUNK);
          try {
            const res = await translate.mutateAsync({ itemId: item.id, targetLanguage: target, blockIds: chunk });
            apply(res.blocks);
          } catch (err) {
            setMap((prev) => {
              const next = new Map(prev);
              for (const id of chunk) next.set(id, { status: 'error', error: err instanceof Error ? err.message : 'failed' });
              return next;
            });
          }
        }
      } finally {
        runningRef.current = false;
      }
    },
    [item.id, target, translate, apply]
  );

  const toggle = useCallback(() => {
    setEnabled((on) => {
      const next = !on;
      if (next) void run(ids);
      return next;
    });
  }, [run, ids]);

  const retry = useCallback((blockId: number) => void run([blockId]), [run]);

  return { enabled, map, toggle, retry };
}
