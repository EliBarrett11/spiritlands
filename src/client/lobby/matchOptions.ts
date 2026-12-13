// Stage 13: from a lobby to a match. Every way a match starts (the lobby's
// Start, the URL options ?seed= ?rival=off ?difficulty= ?ais=, the end
// screen's Play again, and later the online `start` message) goes through
// matchOptionsFrom, so the sim's options are built in one place.

import { DIFF_NORMAL } from '../../sim/difficulty';
import type { MatchOptions } from '../../sim/state';
import { COLOUR_RED, PROTOCOL_VERSION, type LobbyView, type SlotInfo, type StartInfo, type StartTribe } from '../../net/protocol';
import { aiSlot, cleanSeed, emptySlot, firstFreeColour, lobbyView, startTribes } from './lobbyRules';

/**
 * Whether the sim takes `MatchOptions.tribes` (1 to 4 tribes, each with its
 * colour and AI). Until it does, a match is the old one or two tribes:
 * the player (tribe 0, the red Bison Clan) and, with any AI in the lobby, one
 * rival (tribe 1, the blue Heron Clan) at the first AI's difficulty.
 * TODO(stage13-merge): set to true once src/sim has MatchOptions.tribes and Tribe.colour/ai.
 */
export const SIM_HAS_TRIBES = false;

/** Everything the client needs to build and run a match. */
export interface MatchPlan {
  seed: number;
  /** For createMatch (the client adds its debug options: kinCount, comingSoon). */
  options: MatchOptions;
  /** Our tribe id (-1: watching). */
  local: number;
  /** The tribes this client runs the AI for, with their difficulty. */
  ais: { tribe: number; difficulty: number }[];
  /** The tribes the lobby asked for (slot order; tribe id = index once the sim has tribes). */
  tribes: StartTribe[];
  reveal: boolean;
  /** Game speed for the whole match (1 or 2). */
  speed: number;
  /** Only our tribe: no win or lose. */
  sandbox: boolean;
}

/** The seed a lobby's settings ask for: the typed number, else `random()`. */
export function seedOf(text: string, random: () => number): number {
  const s = cleanSeed(text);
  const n = s === '' ? NaN : Number.parseInt(s, 10);
  return Number.isFinite(n) ? n | 0 : random() | 0;
}

/** A start message from a lobby (offline the client makes it; online the relay sends it). */
export function startInfoFrom(view: LobbyView, seed: number, build = ''): StartInfo {
  return { seed, tribes: startTribes(view), reveal: view.settings.reveal, speed: view.settings.speed === 2 ? 2 : 1, build, proto: PROTOCOL_VERSION };
}

/**
 * The match a start message asks for, seen from the player in `mySlot`.
 * `simHasTribes` is for the tests (both paths); the game uses SIM_HAS_TRIBES.
 */
export function matchOptionsFrom(start: StartInfo, mySlot: number, simHasTribes = SIM_HAS_TRIBES): MatchPlan {
  const tribes = start.tribes.slice(0, 4);
  const firstAi = tribes.find((t) => t.ai !== null);
  const difficulty = firstAi?.ai ?? DIFF_NORMAL;
  const fog = !start.reveal;
  const speed = start.speed === 2 ? 2 : 1;
  const sandbox = tribes.length === 1 && tribes[0]!.ai === null;
  if (simHasTribes) {
    // TODO(stage13-merge): this is the path once the sim takes `tribes` (tribe id = index, slot order).
    const options = { tribes: tribes.map((t) => ({ colour: t.colour, ai: t.ai })), difficulty, fog } as MatchOptions;
    return {
      seed: start.seed, options, tribes, reveal: start.reveal, speed, sandbox,
      local: tribes.findIndex((t) => t.slot === mySlot),
      ais: tribes.flatMap((t, id) => (t.ai !== null ? [{ tribe: id, difficulty: t.ai }] : [])),
    };
  }
  // Today's sim: the player is tribe 0 and a rival (tribe 1) is on when the lobby has any other tribe.
  // TODO(stage13-merge): pass `tribes` here (see above) instead of rival/difficulty.
  const rival = tribes.length > 1;
  return {
    seed: start.seed,
    options: { rival, difficulty, fog },
    tribes, reveal: start.reveal, speed, sandbox: !rival,
    local: 0,
    ais: rival ? [{ tribe: 1, difficulty }] : [],
  };
}

/** A world-preview home: a grid point on the planet. */
export interface PreviewHome { face: number; i: number; j: number }

/**
 * Where the tribes' homes will be for a seed, for the lobby's world preview
 * (in slot order). TODO(stage13-merge): use the sim's findHomes(graph, heights, n)
 * (with the match RNG's deal) once it exists; until then no homes are marked.
 */
export function previewHomes(_seed: number, _n: number): PreviewHome[] {
  return [];
}

/**
 * The lobby the page's URL asks for (and the match behind the title): you
 * (Red, the Bison Clan, as before stage 13) and ?ais=N AIs (Blue, Yellow,
 * Green), else one AI rival unless ?rival=off; every AI at `difficulty`.
 */
export function urlLobby(search: string, difficulty: number, name = 'Chief'): LobbyView {
  const q = new URLSearchParams(search);
  const raw = q.get('ais');
  const asked = raw === null ? NaN : Number.parseInt(raw, 10);
  const n = Number.isFinite(asked) ? Math.max(0, Math.min(3, asked)) : q.get('rival') === 'off' ? 0 : 1;
  const slots: SlotInfo[] = [{ ...emptySlot('closed'), kind: 'human', name, colour: COLOUR_RED, ready: true, connected: true }];
  for (let k = 0; k < n; k++) slots.push(aiSlot(difficulty, firstFreeColour(slots)));
  return lobbyView(slots, { seed: '', reveal: false, speed: 1 });
}
