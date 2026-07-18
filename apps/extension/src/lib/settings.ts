import type { ExtensionSettings } from './types';

/**
 * Server URL + token live in chrome.storage.local, which content scripts and
 * page scripts cannot read (only extension contexts can). The token is never
 * placed in cookies, localStorage, or the DOM.
 */

const KEY = 'dogear-settings';

/** Normalize a user-typed server URL to a bare origin. */
export function normalizeServerUrl(input: string): string | null {
  let raw = input.trim();
  if (!raw) return null;
  if (!/^https?:\/\//i.test(raw)) raw = `https://${raw}`;
  try {
    const u = new URL(raw);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    if (u.username || u.password) return null;
    return u.origin;
  } catch {
    return null;
  }
}

export async function loadSettings(): Promise<ExtensionSettings> {
  const data = await chrome.storage.local.get(KEY);
  const raw = data[KEY] as Partial<ExtensionSettings> | undefined;
  return { serverUrl: raw?.serverUrl ?? null, token: raw?.token ?? null };
}

export async function saveSettings(settings: ExtensionSettings): Promise<void> {
  await chrome.storage.local.set({ [KEY]: settings });
}
