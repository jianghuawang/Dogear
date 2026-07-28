import { requestServerAccess, serverOriginPattern } from '../lib/server-access';
import { loadSettings, normalizeServerUrl, saveSettings } from '../lib/settings';
import type { QueuedOperation } from '../lib/types';

const $ = <T extends HTMLElement>(id: string): T => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`missing #${id}`);
  return el as T;
};

const serverInput = $<HTMLInputElement>('server');
const tokenInput = $<HTMLInputElement>('token');
const statusEl = $<HTMLParagraphElement>('status');
const queueEl = $<HTMLDivElement>('queue');

function setStatus(text: string, ok: boolean): void {
  statusEl.textContent = text;
  statusEl.className = ok ? 'ok' : 'err';
}

async function init(): Promise<void> {
  const settings = await loadSettings();
  if (settings.serverUrl) serverInput.value = settings.serverUrl;
  if (settings.token) tokenInput.value = settings.token;
  await renderQueue(await sendQueueMessage('dogear-queue-list'));
}

async function persist(): Promise<{ serverUrl: string; token: string } | null> {
  const serverUrl = normalizeServerUrl(serverInput.value);
  if (!serverUrl) {
    setStatus('Server URL is not a valid http(s) origin.', false);
    return null;
  }
  const token = tokenInput.value.trim();
  if (!token) {
    setStatus('API token is required.', false);
    return null;
  }
  const originPattern = serverOriginPattern(serverUrl);
  const granted = originPattern ? await requestServerAccess(serverUrl).catch(() => false) : false;
  if (!granted) {
    setStatus(`Permission for ${originPattern ?? serverUrl} was not granted. Dogear cannot reach the server without it.`, false);
    return null;
  }
  serverInput.value = serverUrl;
  await saveSettings({ serverUrl, token });
  return { serverUrl, token };
}

$<HTMLButtonElement>('save').addEventListener('click', () => {
  void persist()
    .then(async (settings) => {
      if (!settings) return;
      setStatus('Saved.', true);
      await sendQueueMessage('dogear-queue-retry-auth');
      await renderQueue(await sendQueueMessage('dogear-queue-pump'));
    })
    .catch((err) => setStatus(`Could not save settings: ${err instanceof Error ? err.message : 'unknown error'}`, false));
});

$<HTMLButtonElement>('test').addEventListener('click', () => {
  void (async () => {
    const s = await persist();
    if (!s) return;

    try {
      const health = await fetch(`${s.serverUrl}/api/health`);
      if (!health.ok) {
        setStatus(`Server reachable but unhealthy (HTTP ${health.status}). Is this really a Dogear server?`, false);
        return;
      }
      const me = await fetch(`${s.serverUrl}/api/auth/me`, { headers: { Authorization: `Bearer ${s.token}` } });
      if (me.status === 401) {
        setStatus('Server reachable, but the API token was rejected (401). Create a fresh token in Dogear → Settings.', false);
        return;
      }
      if (!me.ok) {
        setStatus(`Unexpected response from server (HTTP ${me.status}).`, false);
        return;
      }
      const user = (await me.json()) as { email?: string };
      setStatus(`Connected as ${user.email ?? 'unknown user'} ✓`, true);
      await sendQueueMessage('dogear-queue-retry-auth');
      await renderQueue(await sendQueueMessage('dogear-queue-pump'));
    } catch (err) {
      setStatus(
        `Could not reach ${s.serverUrl}: ${err instanceof Error ? err.message : 'network error'}. Check the URL, TLS certificate, and that the server is running.`,
        false
      );
    }
  })().catch((err) => setStatus(`Connection test failed: ${err instanceof Error ? err.message : 'unknown error'}`, false));
});

async function sendQueueMessage(type: string, id?: string): Promise<QueuedOperation[]> {
  const res = (await chrome.runtime.sendMessage({ type, id })) as QueuedOperation[] | null;
  if (!res) throw new Error('The extension background worker did not respond');
  return res;
}

async function renderQueue(ops: QueuedOperation[]): Promise<void> {
  queueEl.textContent = '';
  if (ops.length === 0) {
    const p = document.createElement('p');
    p.style.cssText = 'font-size:13px;color:#a8a29e';
    p.textContent = 'Queue is empty — no captures are waiting for server confirmation.';
    queueEl.appendChild(p);
    return;
  }
  for (const op of ops) {
    const div = document.createElement('div');
    div.className = 'op';
    const title = document.createElement('div');
    title.textContent = op.label;
    const badge = document.createElement('span');
    badge.className = `badge ${op.status}`;
    badge.textContent = op.status === 'auth-error' ? 'auth error' : op.status === 'permanent-error' ? 'failed' : 'queued';
    const meta = document.createElement('div');
    meta.className = 'meta';
    meta.textContent = `${op.kind} · ${op.attempts} attempt(s)${op.lastError ? ` · ${op.lastError}` : ''}`;
    const retry = document.createElement('button');
    retry.textContent = 'Retry now';
    retry.addEventListener('click', () => {
      void sendQueueMessage('dogear-queue-retry', op.id).then(renderQueue).catch((err) => setStatus(err instanceof Error ? err.message : 'Queue retry failed', false));
    });
    const remove = document.createElement('button');
    remove.className = 'secondary';
    remove.textContent = 'Delete';
    remove.addEventListener('click', () => {
      void sendQueueMessage('dogear-queue-remove', op.id).then(renderQueue).catch((err) => setStatus(err instanceof Error ? err.message : 'Queue removal failed', false));
    });
    div.append(badge, title, meta, retry, remove);
    queueEl.appendChild(div);
  }
}

void init();
