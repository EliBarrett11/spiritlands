// Stage 13: which relay the client talks to for online play.
//
//   1. `?relay=wss://…` in the page's address (testing), else
//   2. VITE_RELAY_URL, baked in at build time (.env.production, committed: it isn't a secret), else
//   3. ws://localhost:8787 in dev (`npm run relay:dev`), else
//   4. none: Play online says "Online play isn't set up yet".

/** The dev relay (`npm run relay:dev`). */
export const DEV_RELAY_URL = 'ws://localhost:8787';
export const NO_RELAY_MESSAGE = "Online play isn't set up yet";

export interface RelaySources {
  /** The page's query string (location.search). */
  search: string;
  /** import.meta.env.VITE_RELAY_URL. */
  envUrl?: string;
  /** import.meta.env.DEV. */
  dev: boolean;
}

/** A relay address as given (http(s) is turned into ws(s)); null if it isn't one. */
export function normaliseRelayUrl(raw: string | null | undefined): string | null {
  const v = (raw ?? '').trim();
  if (!v) return null;
  const m = /^(wss?|https?):\/\/[^\s/?#]+/i.exec(v);
  if (!m) return null;
  return v.replace(/^http/i, 'ws').replace(/\/+$/, '');
}

/** The relay to use, or null when online play isn't set up. */
export function chooseRelayUrl(src: RelaySources): string | null {
  const q = new URLSearchParams(src.search).get('relay');
  const fromQuery = normaliseRelayUrl(q);
  if (fromQuery) return fromQuery;
  const fromEnv = normaliseRelayUrl(src.envUrl);
  if (fromEnv) return fromEnv;
  return src.dev ? DEV_RELAY_URL : null;
}

/** The relay for this page (see chooseRelayUrl). */
export function relayUrl(): string | null {
  const env = import.meta.env as { VITE_RELAY_URL?: string; DEV?: boolean };
  return chooseRelayUrl({
    search: typeof location !== 'undefined' ? location.search : '',
    envUrl: env.VITE_RELAY_URL,
    dev: !!env.DEV,
  });
}

/** The relay's HTTP address (POST /lobby makes a lobby): wss → https, ws → http. */
export function relayHttpUrl(ws: string): string {
  return ws.replace(/^ws/i, 'http');
}
