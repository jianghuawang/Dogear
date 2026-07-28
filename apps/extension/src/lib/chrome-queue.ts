import { CaptureQueue, classifyResponse, type QueueStorage } from './queue';
import { hasServerAccess } from './server-access';
import { loadSettings } from './settings';
import type { QueuedOperation, SendOutcome } from './types';

/**
 * Chrome bindings for the pure queue: chrome.storage.local persistence
 * (unlimitedStorage is declared in the manifest for captured payloads),
 * fetch-based sender, alarm scheduling, and badge feedback.
 */

const STORAGE_KEY = 'dogear-queue';
const ALARM = 'dogear-queue-retry';

const storage: QueueStorage = {
  async read() {
    try {
      const data = await chrome.storage.local.get(STORAGE_KEY);
      return (data[STORAGE_KEY] as QueuedOperation[] | undefined) ?? [];
    } catch (err) {
      await setBadge('✗', '#b91c1c', 'Dogear: storage failure — queued captures are unavailable');
      throw err;
    }
  },
  async write(ops) {
    try {
      await chrome.storage.local.set({ [STORAGE_KEY]: ops });
    } catch (err) {
      await setBadge('✗', '#b91c1c', 'Dogear: storage failure — captures may be lost');
      throw err;
    }
  },
};

async function send(op: QueuedOperation): Promise<SendOutcome> {
  const settings = await loadSettings();
  if (!settings.serverUrl || !settings.token) {
    return { kind: 'auth', detail: 'Extension is not configured (server URL / token missing)' };
  }
  if (!(await hasServerAccess(settings.serverUrl).catch(() => false))) {
    return { kind: 'auth', detail: `Server access is not granted for ${settings.serverUrl}; open Options and save the connection again` };
  }
  const path = op.kind === 'capture' ? '/api/captures' : '/api/save';
  let res: Response;
  try {
    res = await fetch(`${settings.serverUrl}${path}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${settings.token}`,
      },
      body: JSON.stringify(op.payload),
    });
  } catch (err) {
    return { kind: 'retryable', detail: err instanceof Error ? err.message : 'network error' };
  }
  const text = res.ok ? '' : await res.text().catch(() => '');
  return classifyResponse(res.status, text);
}

async function setBadge(text: string, color: string, title?: string): Promise<void> {
  try {
    await chrome.action.setBadgeText({ text });
    await chrome.action.setBadgeBackgroundColor({ color });
    if (title) await chrome.action.setTitle({ title });
  } catch {
    // Badge is best-effort feedback only.
  }
}

export async function updateBadge(ops: QueuedOperation[]): Promise<void> {
  const auth = ops.filter((o) => o.status === 'auth-error').length;
  const permanent = ops.filter((o) => o.status === 'permanent-error').length;
  const queued = ops.filter((o) => o.status === 'queued').length;
  if (auth > 0) {
    await setBadge('!', '#b91c1c', 'Dogear: authentication error — open Options');
  } else if (permanent > 0) {
    await setBadge('✗', '#b91c1c', `Dogear: ${permanent} capture(s) failed — open Options to inspect`);
  } else if (queued > 0) {
    await setBadge(String(queued), '#d97706', `Dogear: ${queued} capture(s) queued`);
  } else {
    await setBadge('', '#16a34a');
  }
}

export const queue = new CaptureQueue({
  storage,
  send,
  now: () => Date.now(),
  random: () => Math.random(),
  onStateChange: (ops) => void updateBadge(ops),
});

/** Run the queue and (re)schedule the retry alarm for the next due attempt. */
export async function pumpQueue(): Promise<void> {
  const nextAt = await queue.process();
  await chrome.alarms.clear(ALARM);
  if (nextAt !== null) {
    await chrome.alarms.create(ALARM, { when: Math.max(nextAt, Date.now() + 1000) });
  }
}

export function registerQueueAlarm(): void {
  chrome.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === ALARM) void pumpQueue();
  });
}

/** Momentary per-save badge: ✓ after acknowledged success. */
export async function flashSaved(): Promise<void> {
  await setBadge('✓', '#16a34a', 'Dogear: saved');
  setTimeout(() => {
    void queue.list().then((ops) => updateBadge(ops));
  }, 2500);
}
