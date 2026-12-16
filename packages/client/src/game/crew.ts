/** Crew codes are capabilities: share them with the friends who should join this island. */
export const CREW_CODE = /^[A-HJ-NP-Z2-9]{6}$/;

export function normalizeCrewCode(value: string): string {
  return value.trim().toUpperCase();
}

export function serverHttpUrl(serverUrl: string): string {
  const url = new URL(serverUrl);
  if (url.protocol !== 'ws:' && url.protocol !== 'wss:') throw new Error('Room server must start with ws:// or wss://');
  url.protocol = url.protocol === 'wss:' ? 'https:' : 'http:';
  url.pathname = url.pathname.replace(/\/+$/, '') + '/crew';
  url.search = '';
  url.hash = '';
  return url.href;
}

export function rememberedCrew(serverUrl: string): string {
  try {
    const code = localStorage.getItem(`bw:crew:${new URL(serverUrl).origin}`) ?? '';
    return CREW_CODE.test(code) ? code : '';
  } catch { return ''; }
}

export function rememberCrew(serverUrl: string, code: string): void {
  if (!CREW_CODE.test(code)) return;
  try { localStorage.setItem(`bw:crew:${new URL(serverUrl).origin}`, code); } catch { /* invite still works */ }
}

/** Security is decided by the page origin; the separate WSS room URL cannot enable a microphone. */
export function voiceContextMessage(secure: boolean, microphoneApi: boolean): string {
  if (!secure) return 'Voice unavailable on this page. Open the game using HTTPS (or localhost). The WSS room address only secures the game connection.';
  if (!microphoneApi) return 'This page is secure, but this browser does not offer microphone access.';
  return 'Secure page — voice is available. Enable your microphone in Settings and allow browser access.';
}
