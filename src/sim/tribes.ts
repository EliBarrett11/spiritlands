// Stage 13: the tribes of a match (1 to 4), each with a colour and, for an
// AI tribe, a difficulty. Tribe id = its index in the list; its player id is
// the same number. The sim knows colours only by index (names and RGB live in
// the client, src/client/names.ts); these match src/net/protocol.ts.

import { DIFFICULTIES, DIFF_NORMAL } from './difficulty';

export const COLOUR_BLUE = 0;
export const COLOUR_RED = 1;
export const COLOUR_YELLOW = 2;
export const COLOUR_GREEN = 3;
export const COLOUR_COUNT = 4;
/** Most tribes in a match. */
export const MAX_TRIBES = 4;
/** Tribe.ai for a human tribe. */
export const AI_HUMAN = -1;

/** One tribe as asked for in MatchOptions.tribes. */
export interface TribeOption {
  /** COLOUR_* (0 to 3), distinct within a match. */
  colour: number;
  /** AI difficulty (DIFF_*), or null for a human. */
  ai: number | null;
}

/** A tribe as the match builds it: `ai` -1 for a human. */
export interface TribeSetup {
  colour: number;
  ai: number;
}

function isInt(v: unknown): v is number {
  return typeof v === 'number' && Number.isSafeInteger(v);
}

/**
 * The match's tribes from MatchOptions: `tribes` if it has 1 or more entries
 * (only the first MAX_TRIBES; a missing, out-of-range or repeated colour
 * becomes the first colour no earlier tribe has; an `ai` that is not a known
 * difficulty becomes Normal, null or undefined a human). Without it, the
 * `rival` shorthand: the player (tribe 0) the red Bison Clan and, with a
 * rival, the blue Heron Clan as an AI of `difficulty`.
 */
export function matchTribes(tribes: unknown, rival: boolean, difficulty: number): TribeSetup[] {
  if (Array.isArray(tribes) && tribes.length > 0) {
    const out: TribeSetup[] = [];
    const used = new Array<boolean>(COLOUR_COUNT).fill(false);
    for (const t of tribes.slice(0, MAX_TRIBES)) {
      const o = (t && typeof t === 'object' ? t : {}) as { colour?: unknown; ai?: unknown };
      let colour = isInt(o.colour) && o.colour >= 0 && o.colour < COLOUR_COUNT && !used[o.colour] ? o.colour : -1;
      if (colour < 0) colour = used.indexOf(false);
      used[colour] = true;
      const ai = o.ai === null || o.ai === undefined ? AI_HUMAN : isInt(o.ai) && DIFFICULTIES[o.ai] ? o.ai : DIFF_NORMAL;
      out.push({ colour, ai });
    }
    return out;
  }
  const out: TribeSetup[] = [{ colour: COLOUR_RED, ai: AI_HUMAN }];
  if (rival) out.push({ colour: COLOUR_BLUE, ai: difficulty });
  return out;
}
