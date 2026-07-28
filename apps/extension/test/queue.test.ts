import { describe, expect, it } from 'vitest';
import { backoffDelay, CaptureQueue, classifyResponse, type QueueStorage } from '../src/lib/queue';
import type { QueuedOperation, SendOutcome } from '../src/lib/types';

/** In-memory storage that mimics chrome.storage.local persistence. */
function fakeStorage(initial: QueuedOperation[] = []): QueueStorage & { data: QueuedOperation[] } {
  const box = { data: structuredClone(initial) };
  return {
    get data() {
      return box.data;
    },
    async read() {
      return structuredClone(box.data);
    },
    async write(ops: QueuedOperation[]) {
      box.data = structuredClone(ops);
    },
  };
}

function makeOp(id = 'op-1'): Omit<QueuedOperation, 'attempts' | 'nextAttemptAt' | 'status' | 'lastError'> {
  return {
    id,
    kind: 'save',
    payload: { url: 'https://example.com/x', idempotencyKey: '00000000-0000-4000-8000-000000000001' },
    createdAt: 0,
    label: 'https://example.com/x',
  };
}

interface Harness {
  queue: CaptureQueue;
  storage: ReturnType<typeof fakeStorage>;
  clock: { now: number };
  outcomes: SendOutcome[];
  sends: QueuedOperation[];
}

function harness(outcomes: SendOutcome[], initial: QueuedOperation[] = []): Harness {
  const storage = fakeStorage(initial);
  const clock = { now: 1_000_000 };
  const sends: QueuedOperation[] = [];
  const queue = new CaptureQueue({
    storage,
    send: async (op) => {
      sends.push(op);
      const next = outcomes.shift();
      if (!next) throw new Error('unexpected send');
      return next;
    },
    now: () => clock.now,
    random: () => 0.5,
  });
  return { queue, storage, clock, outcomes, sends };
}

describe('CaptureQueue', () => {
  it('stores the operation durably before sending and deletes only after ack', async () => {
    const h = harness([{ kind: 'ok', detail: '' }]);
    await h.queue.enqueue(makeOp());
    expect(h.storage.data.length).toBe(1); // persisted before any send
    await h.queue.process();
    expect(h.sends.length).toBe(1);
    expect(h.storage.data.length).toBe(0); // deleted only after ok
  });

  it('keeps the operation and backs off after a retryable failure', async () => {
    const h = harness([{ kind: 'retryable', detail: '503' }]);
    await h.queue.enqueue(makeOp());
    const nextAt = await h.queue.process();
    expect(h.storage.data.length).toBe(1);
    expect(h.storage.data[0]!.attempts).toBe(1);
    expect(h.storage.data[0]!.status).toBe('queued');
    expect(nextAt).toBeGreaterThan(h.clock.now);
  });

  it('does not retry before the scheduled time, retries after it', async () => {
    const h = harness([{ kind: 'retryable', detail: '503' }, { kind: 'ok', detail: '' }]);
    await h.queue.enqueue(makeOp());
    const nextAt = (await h.queue.process())!;
    await h.queue.process(); // too early — nothing due
    expect(h.sends.length).toBe(1);
    h.clock.now = nextAt + 1;
    await h.queue.process();
    expect(h.sends.length).toBe(2);
    expect(h.storage.data.length).toBe(0);
  });

  it('survives a restart: a fresh queue instance picks up persisted operations', async () => {
    const h = harness([{ kind: 'retryable', detail: 'offline' }]);
    await h.queue.enqueue(makeOp());
    await h.queue.process();

    // "Restart": new queue over the same storage.
    const h2Sends: QueuedOperation[] = [];
    const queue2 = new CaptureQueue({
      storage: h.storage,
      send: async (op) => {
        h2Sends.push(op);
        return { kind: 'ok', detail: '' };
      },
      now: () => Number.MAX_SAFE_INTEGER / 2,
      random: () => 0.5,
    });
    await queue2.process();
    expect(h2Sends.length).toBe(1);
    expect(h2Sends[0]!.id).toBe('op-1'); // same stable UUID
    expect(h.storage.data.length).toBe(0);
  });

  it('parks auth failures without endless retries and supports manual retry', async () => {
    const h = harness([{ kind: 'auth', detail: '401' }, { kind: 'ok', detail: '' }]);
    await h.queue.enqueue(makeOp());
    await h.queue.process();
    expect(h.storage.data[0]!.status).toBe('auth-error');

    await h.queue.process();
    expect(h.sends.length).toBe(1); // parked: not retried automatically

    await h.queue.retryNow('op-1');
    await h.queue.process();
    expect(h.sends.length).toBe(2);
    expect(h.storage.data.length).toBe(0);
  });

  it('parks permanent validation failures for inspection', async () => {
    const h = harness([{ kind: 'permanent', detail: '400 validation_failed' }]);
    await h.queue.enqueue(makeOp());
    await h.queue.process();
    expect(h.storage.data[0]!.status).toBe('permanent-error');
    expect(h.storage.data[0]!.lastError).toContain('validation_failed');
  });

  it('enqueue is idempotent on operation id', async () => {
    const h = harness([]);
    await h.queue.enqueue(makeOp());
    await h.queue.enqueue(makeOp());
    expect(h.storage.data.length).toBe(1);
  });

  it('persists a second enqueue before a slow first send resolves', async () => {
    let releaseSend!: (outcome: SendOutcome) => void;
    let sendStarted!: () => void;
    const started = new Promise<void>((resolve) => {
      sendStarted = resolve;
    });
    const sendOutcome = new Promise<SendOutcome>((resolve) => {
      releaseSend = resolve;
    });
    const storage = fakeStorage();
    const queue = new CaptureQueue({
      storage,
      send: () => {
        sendStarted();
        return sendOutcome;
      },
      now: () => 1_000_000,
      random: () => 0.5,
    });

    await queue.enqueue(makeOp('op-1'));
    const processing = queue.process();
    await started;
    await queue.enqueue(makeOp('op-2'));
    expect(storage.data.map((op) => op.id)).toEqual(['op-1', 'op-2']);

    releaseSend({ kind: 'ok', detail: '' });
    await processing;
    expect(storage.data.map((op) => op.id)).toEqual(['op-2']);
  });

  it('serializes retry and remove mutations', async () => {
    const h = harness([], [
      { ...makeOp('auth'), attempts: 2, nextAttemptAt: 1, status: 'auth-error', lastError: '401' },
      { ...makeOp('remove'), attempts: 0, nextAttemptAt: 1, status: 'queued', lastError: null },
    ]);

    await Promise.all([h.queue.retryAuthNow(), h.queue.remove('remove')]);

    expect(h.storage.data).toHaveLength(1);
    expect(h.storage.data[0]).toMatchObject({ id: 'auth', status: 'queued', attempts: 0, lastError: null });
  });
});

describe('backoffDelay', () => {
  it('grows exponentially with jitter and caps out', () => {
    const d1 = backoffDelay(1, 0.5);
    const d2 = backoffDelay(2, 0.5);
    const d5 = backoffDelay(5, 0.5);
    expect(d2).toBeGreaterThan(d1);
    expect(d5).toBeGreaterThan(d2);
    expect(backoffDelay(30, 0.999)).toBeLessThanOrEqual(30 * 60_000);
  });

  it('jitter varies the delay', () => {
    expect(backoffDelay(3, 0)).toBeLessThan(backoffDelay(3, 0.9));
  });
});

describe('classifyResponse', () => {
  it('classifies statuses correctly', () => {
    expect(classifyResponse(201, '').kind).toBe('ok');
    expect(classifyResponse(200, '').kind).toBe('ok');
    expect(classifyResponse(401, '').kind).toBe('auth');
    expect(classifyResponse(403, '').kind).toBe('auth');
    expect(classifyResponse(400, 'bad').kind).toBe('permanent');
    expect(classifyResponse(422, 'bad').kind).toBe('permanent');
    expect(classifyResponse(429, '').kind).toBe('retryable');
    expect(classifyResponse(500, '').kind).toBe('retryable');
    expect(classifyResponse(503, '').kind).toBe('retryable');
  });
});
