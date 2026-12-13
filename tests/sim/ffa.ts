// Stage 13: four AI tribes in a free-for-all (the 4-AI sweep in tests/full/
// and the tick timing). Slot k has colour k: the sim never reads a tribe's
// colour (only the checksum hashes it) and neither does the AI, so a colour
// can't win more often than its slot; tests/sim/target13.test.ts checks that
// the same match with the colours turned plays out the same. (With colours
// turned by seed, the colour count was only the slot count shifted by the
// seed's number: seeds 1-12 gave one colour 7 wins from slot wins of 4/3/2/3.)
import { createMatch, step, type MatchState } from '../../src/sim/state';
import { CommandQueue, type Command } from '../../src/sim/commands';
import { RESULT_NONE } from '../../src/sim/outcome';
import { DIFF_NORMAL } from '../../src/sim/difficulty';
import { MAX_TRIBES } from '../../src/sim/tribes';
import { RivalAI } from '../../src/ai/rival';

export const MIN = 600;
/** Every 4-AI match must end within this (90 minutes). */
export const FFA_LIMIT = 90 * MIN;

/** The colour of slot `slot` (`turn`: colours turned by that much). */
export const ffaColour = (slot: number, turn = 0) => (slot + turn) % MAX_TRIBES;

export function ffaMatchState(seed: number, diff: number = DIFF_NORMAL, n = MAX_TRIBES, turn = 0): MatchState {
  return createMatch(seed, { tribes: Array.from({ length: n }, (_, k) => ({ colour: ffaColour(k, turn), ai: diff })) });
}

export interface FfaResult {
  m: MatchState;
  ais: RivalAI[];
  /** Winner slot (-1: none by the limit, or a draw), its colour, and the end tick (-1: none). */
  winner: number;
  colour: number;
  end: number;
  /** Tick each tribe was beaten (-1: never). */
  defeated: number[];
  /** Time thinking (all AIs) and stepping, in ms, summed, and the worst tick of each and of both. */
  thinkMs: number; stepMs: number; worstThink: number; worstStep: number; worstTick: number; ticks: number;
}

/**
 * Plays four Normal AIs against each other until one stands or `maxTicks`.
 * `watch` sees the match after every step (with that tick's think and step times).
 */
export function ffaMatch(seed: number, maxTicks = FFA_LIMIT, diff: number = DIFF_NORMAL,
  watch?: (m: MatchState, thinkMs: number, stepMs: number, ais: RivalAI[]) => void): FfaResult {
  const m = ffaMatchState(seed, diff);
  const q = new CommandQueue();
  const ais = m.tribes.map((t) => new RivalAI(t.id, { difficulty: diff }));
  let thinkMs = 0, stepMs = 0, worstThink = 0, worstStep = 0, worstTick = 0, ticks = 0;
  while (m.result.winner === RESULT_NONE && m.result.endTick < 0 && m.tick < maxTicks) {
    const t0 = performance.now();
    for (const ai of ais) for (const c of ai.think(m)) q.push(c as Command);
    const t1 = performance.now();
    step(m, q.take(m.tick));
    const t2 = performance.now();
    const th = t1 - t0, st = t2 - t1;
    thinkMs += th; stepMs += st; ticks++;
    if (th > worstThink) worstThink = th;
    if (st > worstStep) worstStep = st;
    if (th + st > worstTick) worstTick = th + st;
    if (watch) watch(m, th, st, ais);
  }
  const winner = m.result.winner >= 0 ? m.result.winner : -1;
  return {
    m, ais, winner, colour: winner >= 0 ? m.tribes[winner]!.colour : -1, end: m.result.endTick >= 0 ? m.result.endTick : -1,
    defeated: m.tribes.map((t) => t.defeated), thinkMs, stepMs, worstThink, worstStep, worstTick, ticks,
  };
}

/** One row of the 4-AI sweep: winner slot and colour (-1: none) and end tick (-1: not over by FFA_LIMIT). */
export interface FfaRecorded { winner: number; colour: number; end: number }

/** The target: no slot and no colour wins more than 5 of the 12 (counted apart, though slot k is colour k), and every match ends (one tribe left) within 90 minutes. */
export function ffaTarget(table: Record<number, FfaRecorded>): { slotWins: number[]; colourWins: number[]; ended: number } {
  const rows = Object.values(table);
  const slotWins = [0, 1, 2, 3].map((s) => rows.filter((r) => r.winner === s).length);
  const colourWins = [0, 1, 2, 3].map((c) => rows.filter((r) => r.winner >= 0 && r.colour === c).length);
  const ended = rows.filter((r) => r.winner >= 0 && r.end >= 0 && r.end <= FFA_LIMIT).length;
  return { slotWins, colourWins, ended };
}

