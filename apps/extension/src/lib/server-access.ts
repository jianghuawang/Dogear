export function serverOriginPattern(serverUrl: string): string | null {
  try {
    const url = new URL(serverUrl);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    if (url.username || url.password) return null;
    return `${url.origin}/*`;
  } catch {
    return null;
  }
}

export async function hasServerAccess(serverUrl: string): Promise<boolean> {
  const origin = serverOriginPattern(serverUrl);
  if (!origin) return false;
  return chrome.permissions.contains({ origins: [origin] });
}

export async function requestServerAccess(serverUrl: string): Promise<boolean> {
  const origin = serverOriginPattern(serverUrl);
  if (!origin) return false;
  return chrome.permissions.request({ origins: [origin] });
}
