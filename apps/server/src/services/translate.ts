import crypto from 'node:crypto';
import { and, eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import { TARGET_LANGUAGE_LABELS, type TargetLanguage, type TranslatedBlock } from '@dogear/shared';
import type { Db } from '../db/index';
import { blocks, items, settings, translations, tweets } from '../db/schema';
import { nowIso } from '../lib/auth';
import { normalizeBlockText } from '../lib/blocks';
import { AppError } from '../lib/errors';
import { detectLanguage } from '../lib/lang-detect';
import { safeFetch, SafeFetchError } from '../lib/safe-fetch';

/**
 * OpenRouter translation proxy (requirement 11).
 * - provider key stored server-side only; never returned or logged
 * - ≤ 10 blocks per provider request, ≤ 3 concurrent requests
 * - strict JSON-array responses validated for ids, cardinality, order, and
 *   string values; malformed or rate-limited responses retried with bounded
 *   backoff; blocks are never merged, split, reordered, or omitted
 * - cache key (user, item, blockHash, targetLanguage, model)
 */

// OPENROUTER_BASE_URL supports OpenRouter-compatible proxies (e.g. LiteLLM).
// All requests still go through the SSRF-safe fetcher regardless of origin.
const OPENROUTER_URL = process.env.OPENROUTER_BASE_URL
  ? `${process.env.OPENROUTER_BASE_URL.replace(/\/$/, '')}/chat/completions`
  : 'https://openrouter.ai/api/v1/chat/completions';

/** Test-only provider override, honored only under Vitest (see D-007). */
let providerUrl = OPENROUTER_URL;
export function __setProviderUrlForTests(url: string | null): void {
  if (!process.env.VITEST) return;
  providerUrl = url ?? OPENROUTER_URL;
}
const MAX_BLOCKS_PER_REQUEST = 10;
const MAX_CONCURRENT = 3;
const MAX_ATTEMPTS = 3;

export const DEFAULT_MODEL = 'google/gemini-2.5-flash-lite';

export function tweetContentHash(text: string): string {
  return crypto.createHash('sha256').update(`tweet\n${normalizeBlockText(text)}`).digest('hex');
}

interface TranslatableUnit {
  /** Block row id (article) or tweet row id (thread) — stable caller-supplied id. */
  id: number;
  text: string;
  contentHash: string;
}

export interface TranslationConfig {
  apiKey: string;
  model: string;
}

export function getTranslationConfig(db: Db, userId: number): { apiKey: string | null; model: string; targetLanguage: string } {
  const row = db.select().from(settings).where(eq(settings.userId, userId)).get();
  return {
    apiKey: row?.openrouterKey ?? null,
    model: row?.translationModel ?? DEFAULT_MODEL,
    targetLanguage: row?.targetLanguage ?? 'en',
  };
}

const ProviderItem = z.object({ id: z.number().int(), text: z.string() });

/** Extract and validate the strict JSON array from a chat completion. */
function parseProviderResponse(body: string, expected: TranslatableUnit[]): Map<number, string> {
  const parsed: unknown = JSON.parse(body);
  const content = z
    .object({ choices: z.array(z.object({ message: z.object({ content: z.string() }) })).min(1) })
    .parse(parsed).choices[0]!.message.content;

  // Model may wrap the array in a code fence; strip conservatively.
  const jsonText = content.replace(/^\s*```(?:json)?\s*/i, '').replace(/\s*```\s*$/i, '');
  const arr = z.array(ProviderItem).parse(JSON.parse(jsonText));

  if (arr.length !== expected.length) {
    throw new Error(`cardinality mismatch: expected ${expected.length}, got ${arr.length}`);
  }
  for (let i = 0; i < expected.length; i++) {
    if (arr[i]!.id !== expected[i]!.id) {
      throw new Error(`order/id mismatch at position ${i}`);
    }
    if (typeof arr[i]!.text !== 'string' || arr[i]!.text.length === 0) {
      throw new Error(`empty translation for block ${arr[i]!.id}`);
    }
  }
  return new Map(arr.map((x) => [x.id, x.text]));
}

async function callProvider(
  units: TranslatableUnit[],
  target: TargetLanguage,
  config: TranslationConfig
): Promise<Map<number, string>> {
  const targetLabel = TARGET_LANGUAGE_LABELS[target];
  const payload = {
    model: config.model,
    messages: [
      {
        role: 'system',
        content:
          `You are a translation engine. Translate each item's "text" into ${targetLabel}. ` +
          'Respond with ONLY a JSON array of objects {"id": number, "text": string}, ' +
          'in the SAME order and with the SAME ids as the input. Never merge, split, reorder, or omit items. ' +
          'Preserve meaning and tone; keep code, names, and URLs untranslated.',
      },
      { role: 'user', content: JSON.stringify(units.map((u) => ({ id: u.id, text: u.text }))) },
    ],
    temperature: 0.2,
  };

  let lastError: Error | null = null;
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    if (attempt > 0) await new Promise((r) => setTimeout(r, 500 * 2 ** attempt));
    try {
      const res = await safeFetch(providerUrl, {
        method: 'POST',
        body: JSON.stringify(payload),
        headers: {
          authorization: `Bearer ${config.apiKey}`,
          'content-type': 'application/json',
        },
        expectedMime: ['application/json'],
        maxDecompressedBytes: 8 * 1024 * 1024,
        totalTimeoutMs: 45_000,
      });
      return parseProviderResponse(res.body.toString('utf8'), units);
    } catch (err) {
      if (err instanceof SafeFetchError && err.reason === 'http_error' && /40[13]\b/.test(err.message)) {
        throw new AppError('provider_error', 'Translation provider rejected the API key');
      }
      if (err instanceof SafeFetchError && err.reason === 'http_error' && /404\b/.test(err.message)) {
        throw new AppError('provider_error', `Model "${config.model}" is unavailable on the provider (404)`);
      }
      lastError = err as Error;
      // retryable: rate limit, malformed JSON, transient network — bounded by MAX_ATTEMPTS
    }
  }
  throw new AppError('translation_failed', `Translation failed after ${MAX_ATTEMPTS} attempts: ${lastError?.message ?? 'unknown'}`);
}

/** Run promise factories with bounded concurrency. */
async function withConcurrency<T>(factories: Array<() => Promise<T>>, limit: number): Promise<Array<T | Error>> {
  const results: Array<T | Error> = new Array(factories.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, factories.length) }, async () => {
    while (next < factories.length) {
      const i = next++;
      try {
        results[i] = await factories[i]!();
      } catch (err) {
        results[i] = err as Error;
      }
    }
  });
  await Promise.all(workers);
  return results;
}

export async function translateBlocks(
  db: Db,
  userId: number,
  itemId: number,
  blockIds: number[],
  target: TargetLanguage
): Promise<TranslatedBlock[]> {
  const item = db
    .select({ id: items.id, type: items.type })
    .from(items)
    .where(and(eq(items.id, itemId), eq(items.userId, userId)))
    .get();
  if (!item) throw new AppError('not_found', 'Item not found');

  const cfg = getTranslationConfig(db, userId);
  if (!cfg.apiKey) throw new AppError('bad_request', 'No OpenRouter API key configured in Settings');

  // Load units by stable row id, preserving the caller's requested order.
  let units: TranslatableUnit[];
  if (item.type === 'article') {
    const rows = db
      .select({ id: blocks.id, text: blocks.text, contentHash: blocks.contentHash })
      .from(blocks)
      .where(and(eq(blocks.itemId, itemId), inArray(blocks.id, blockIds)))
      .all();
    const byId = new Map(rows.map((r) => [r.id, r]));
    units = blockIds.flatMap((id) => (byId.has(id) ? [byId.get(id)!] : []));
  } else {
    const rows = db
      .select({ id: tweets.id, text: tweets.text })
      .from(tweets)
      .where(and(eq(tweets.itemId, itemId), inArray(tweets.id, blockIds)))
      .all();
    const byId = new Map(rows.map((r) => [r.id, { ...r, contentHash: tweetContentHash(r.text) }]));
    units = blockIds.flatMap((id) => (byId.has(id) ? [byId.get(id)!] : []));
  }
  if (units.length !== blockIds.length) {
    throw new AppError('bad_request', 'Some block ids do not belong to this item');
  }

  const out = new Map<number, TranslatedBlock>();

  // 1. Cache hits
  const hashes = units.map((u) => u.contentHash);
  const cached = hashes.length
    ? db
        .select()
        .from(translations)
        .where(
          and(
            eq(translations.userId, userId),
            eq(translations.itemId, itemId),
            eq(translations.targetLanguage, target),
            eq(translations.model, cfg.model),
            inArray(translations.blockHash, hashes)
          )
        )
        .all()
    : [];
  const cacheByHash = new Map(cached.map((c) => [c.blockHash, c.text]));

  const pending: TranslatableUnit[] = [];
  for (const u of units) {
    const hit = cacheByHash.get(u.contentHash);
    if (hit !== undefined) {
      out.set(u.id, { blockId: u.id, status: 'ok', text: hit, error: null });
      continue;
    }
    if (!u.text.trim()) {
      out.set(u.id, { blockId: u.id, status: 'skipped', text: null, error: null });
      continue;
    }
    // 2. Skip blocks already in the target language.
    if (detectLanguage(u.text) === target) {
      out.set(u.id, { blockId: u.id, status: 'skipped', text: null, error: null });
      continue;
    }
    pending.push(u);
  }

  // 3. Batch ≤10 per request, ≤3 concurrent.
  const batches: TranslatableUnit[][] = [];
  for (let i = 0; i < pending.length; i += MAX_BLOCKS_PER_REQUEST) {
    batches.push(pending.slice(i, i + MAX_BLOCKS_PER_REQUEST));
  }
  const results = await withConcurrency(
    batches.map((batch) => () => callProvider(batch, target, { apiKey: cfg.apiKey!, model: cfg.model })),
    MAX_CONCURRENT
  );

  results.forEach((result, i) => {
    const batch = batches[i]!;
    if (result instanceof Error) {
      const message = result instanceof AppError ? result.message : 'Translation request failed';
      for (const u of batch) out.set(u.id, { blockId: u.id, status: 'error', text: null, error: message });
      return;
    }
    for (const u of batch) {
      const text = result.get(u.id);
      if (text === undefined) {
        out.set(u.id, { blockId: u.id, status: 'error', text: null, error: 'Missing from provider response' });
        continue;
      }
      db.insert(translations)
        .values({ userId, itemId, blockHash: u.contentHash, targetLanguage: target, model: cfg.model, text, createdAt: nowIso() })
        .onConflictDoNothing()
        .run();
      out.set(u.id, { blockId: u.id, status: 'ok', text, error: null });
    }
  });

  return blockIds.map((id) => out.get(id) ?? { blockId: id, status: 'error', text: null, error: 'Not processed' });
}

/** One-off selection translation (no cache; inline popover use). */
export async function translateText(db: Db, userId: number, text: string, target: TargetLanguage): Promise<string> {
  const cfg = getTranslationConfig(db, userId);
  if (!cfg.apiKey) throw new AppError('bad_request', 'No OpenRouter API key configured in Settings');
  const unit: TranslatableUnit = { id: 1, text: text.slice(0, 5000), contentHash: '' };
  const result = await callProvider([unit], target, { apiKey: cfg.apiKey, model: cfg.model });
  const t = result.get(1);
  if (t === undefined) throw new AppError('translation_failed', 'Provider returned no translation');
  return t;
}

/** Settings "Test" action: verifies key + model with a minimal request. */
export async function testTranslation(db: Db, userId: number): Promise<{ ok: boolean; message: string }> {
  const cfg = getTranslationConfig(db, userId);
  if (!cfg.apiKey) return { ok: false, message: 'No API key saved yet.' };
  try {
    await callProvider(
      [{ id: 1, text: 'Hello', contentHash: '' }],
      (cfg.targetLanguage as TargetLanguage) ?? 'en',
      { apiKey: cfg.apiKey, model: cfg.model }
    );
    return { ok: true, message: `Model ${cfg.model} responded correctly.` };
  } catch (err) {
    if (err instanceof AppError) return { ok: false, message: err.message };
    const msg = (err as Error).message;
    if (/404|model/i.test(msg)) return { ok: false, message: `Model "${cfg.model}" appears to be unavailable on OpenRouter.` };
    return { ok: false, message: `Test failed: ${msg}` };
  }
}
