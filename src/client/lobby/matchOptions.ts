// Stage 13: from a lobby to a match. Every way a match starts (the lobby's
// Start, the URL options ?seed= ?rival=off ?difficulty= ?ais=, the end
// screen's Play again, and later the online `start` message) goes through
// matchOptionsFrom, so the sim's options are built in one place.

import { DIFF_NORMAL } from '../../sim/difficulty';
import { createMatch, type MatchOptions } from '../../sim/state';
import { COLOUR_RED, PROTOCOL_VERSION, type LobbyView, type SlotInfo, type StartInfo, type StartTribe } from '../../net/protocol';
import { aiSlot, cleanSeed, emptySlot, firstFreeColour, lobbyView, startTribes } from './lobbyRules';

/**
 * Whether the sim takes `MatchOptions.tribes` (1 to 4 tribes, each with its
 * colour and AI): it does since stage 13. The false path (the old one or two
 * tribes, player 0 and a rival) is kept for the tests.
 */
export const SIM_HAS_TRIBES = true;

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
    // Tribe id = index, in slot order.
    const options = { tribes: tribes.map((t) => ({ colour: t.colour, ai: t.ai })), difficulty, fog } as MatchOptions;
    return {
      seed: start.seed, options, tribes, reveal: start.reveal, speed, sandbox,
      local: tribes.findIndex((t) => t.slot === mySlot),
      ais: tribes.flatMap((t, id) => (t.ai !== null ? [{ tribe: id, difficulty: t.ai }] : [])),
    };
  }
  // The pre-stage-13 shape: the player is tribe 0 and a rival (tribe 1) is on when the lobby has any other tribe.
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
 * (in slot order): the match built the way the game builds it (homes are
 * chosen and dealt before any Kin or Wanderer is placed, so none are made
 * here). About as costly as the match itself; the lobby calls it when idle.
 */
export function previewHomes(seed: number, n: number): PreviewHome[] {
  if (n < 1) return [];
  const tribes = Array.from({ length: Math.min(4, n) }, (_, k) => ({ colour: k, ai: null }));
  const m = createMatch(seed, { tribes, kinCount: 0, wanderers: 0 });
  const nn = m.planet.n;
  return m.tribes.map((t) => {
    const g = m.graph.g0[t.homeNode]!;
    const face = Math.floor(g / (nn * nn)), r = g - face * nn * nn;
    return { face, i: r % nn, j: Math.floor(r / nn) };
  });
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
