import type { QueuedOperation, SendOutcome } from './types';

/**
 * Durable capture queue (requirement 3). Pure logic with injected storage,
 * sender, and clock so it is unit-testable and survives service-worker
 * restarts: every mutation is persisted before/after network attempts, and a
 * queued operation is deleted ONLY after acknowledged success.
 */

export interface QueueStorage {
  read(): Promise<QueuedOperation[]>;
  write(ops: QueuedOperation[]): Promise<void>;
}

export interface QueueDeps {
  storage: QueueStorage;
  send(op: QueuedOperation): Promise<SendOutcome>;
  now(): number;
  random(): number;
  onStateChange?(ops: QueuedOperation[]): void;
}

const BASE_DELAY_MS = 5_000;
const MAX_DELAY_MS = 30 * 60_000;
const MAX_RETRYABLE_ATTEMPTS = 40; // then parked as permanent for inspection

export function backoffDelay(attempts: number, random: number): number {
  const exp = Math.min(MAX_DELAY_MS, BASE_DELAY_MS * 2 ** Math.min(attempts, 12));
  const jitter = 0.5 + random; // 0.5x–1.5x
  return Math.min(MAX_DELAY_MS, Math.round(exp * jitter));
}

export class CaptureQueue {
  private processing = false;

  constructor(private readonly deps: QueueDeps) {}

  /** Durably store an operation. MUST complete before any network attempt. */
  async enqueue(op: Omit<QueuedOperation, 'attempts' | 'nextAttemptAt' | 'status' | 'lastError'>): Promise<void> {
    const ops = await this.deps.storage.read();
    if (ops.some((o) => o.id === op.id)) return; // already stored
    ops.push({ ...op, attempts: 0, nextAttemptAt: this.deps.now(), status: 'queued', lastError: null });
    await this.deps.storage.write(ops);
    this.deps.onStateChange?.(ops);
  }

  async list(): Promise<QueuedOperation[]> {
    return this.deps.storage.read();
  }

  /** Re-queue a parked (auth/permanent) operation for manual retry. */
  async retryNow(id: string): Promise<void> {
    const ops = await this.deps.storage.read();
    const op = ops.find((o) => o.id === id);
    if (!op) return;
    op.status = 'queued';
    op.attempts = 0;
    op.nextAttemptAt = this.deps.now();
    op.lastError = null;
    await this.deps.storage.write(ops);
    this.deps.onStateChange?.(ops);
  }

  async remove(id: string): Promise<void> {
    const ops = (await this.deps.storage.read()).filter((o) => o.id !== id);
    await this.deps.storage.write(ops);
    this.deps.onStateChange?.(ops);
  }

  /**
   * Process all due queued operations once. Returns the epoch ms of the next
   * scheduled attempt, or null when nothing is pending.
   */
  async process(): Promise<number | null> {
    if (this.processing) return null;
    this.processing = true;
    try {
      let ops = await this.deps.storage.read();
      for (const op of ops) {
        if (op.status !== 'queued' || op.nextAttemptAt > this.deps.now()) continue;

        let outcome: SendOutcome;
        try {
          outcome = await this.deps.send(op);
        } catch (err) {
          outcome = { kind: 'retryable', detail: err instanceof Error ? err.message : 'network error' };
        }

        ops = await this.deps.storage.read(); // re-read: enqueues may have happened
        const current = ops.find((o) => o.id === op.id);
        if (!current) continue;

        switch (outcome.kind) {
          case 'ok':
            // Delete only after acknowledged success.
            ops = ops.filter((o) => o.id !== op.id);
            break;
          case 'auth':
            current.status = 'auth-error';
            current.lastError = outcome.detail;
            break;
          case 'permanent':
            current.status = 'permanent-error';
            current.lastError = outcome.detail;
            break;
          case 'retryable':
            current.attempts += 1;
            current.lastError = outcome.detail;
            if (current.attempts >= MAX_RETRYABLE_ATTEMPTS) {
              current.status = 'permanent-error';
            } else {
              current.nextAttemptAt = this.deps.now() + backoffDelay(current.attempts, this.deps.random());
            }
            break;
        }
        await this.deps.storage.write(ops);
        this.deps.onStateChange?.(ops);
      }

      const pending = ops.filter((o) => o.status === 'queued');
      if (pending.length === 0) return null;
      return Math.min(...pending.map((o) => o.nextAttemptAt));
    } finally {
      this.processing = false;
    }
  }
}

/** Classify an HTTP response into a queue outcome. */
export function classifyResponse(status: number, bodyText: string): SendOutcome {
  if (status >= 200 && status < 300) return { kind: 'ok', detail: '' };
  if (status === 401 || status === 403) return { kind: 'auth', detail: `Authentication failed (${status})` };
  if (status === 429 || status >= 500) return { kind: 'retryable', detail: `Server responded ${status}` };
  if (status >= 400 && status < 500) {
    return { kind: 'permanent', detail: `Rejected by server (${status}): ${bodyText.slice(0, 300)}` };
  }
  return { kind: 'retryable', detail: `Unexpected status ${status}` };
}
