// Stage 7: match stats, defeat and the result.
//
// Stats are counted at the end of each tick from that tick's events (which are
// themselves deterministic), so they need no hooks scattered through the
// rules. A tribe is defeated when it has no Kin, no warriors and no buildings
// (lodges of every type and their sites) left; its Spiritcaller then fades away
// for good. With two or more tribes, the match ends when only one is left
// standing (or none, a draw).

import { KIND_CANOE, KIND_KIN, KIND_LODGE, ROLE_CALLER, ROLE_KIN, ROLE_WANDERER, isRaptor, type Kin } from './entities';
import type { SimEvent, Tribe, World } from './kin';

export interface TribeStats {
  /** Kin the tribe started with. */
  startKin: number;
  /** Most Kin and warriors alive at once. */
  peakPop: number;
  /** Kin born in lodges. */
  born: number;
  /** Wanderers converted. */
  converted: number;
  /** Logs delivered to the piles. */
  wood: number;
  /** Buildings finished (not counting the starting hut). */
  built: number;
  /** Finished buildings wrecked (raided, or sculpted away). */
  buildingsLost: number;
  /** Kin who went into a training lodge (each becomes one warrior; stage 14a: one let out of a wrecked lodge is taken off again). */
  enlisted: number;
  /** Warriors trained (came out of a lodge). */
  trained: number;
  /** Trained units killed. */
  unitsLost: number;
  /** Kin killed. */
  kinLost: number;
  /** Enemy Kin and units this tribe killed. */
  kills: number;
  /** Spells released. */
  spells: number;
  // --- stage 8
  /** Fireballs thrown. */
  fireballs: number;
  /** Enemy buildings a Shade set alight. */
  sabotaged: number;
  /** Units won over by the tribe's Truthsingers (enemy Kin and warriors, and Wanderers). */
  chanted: number;
  /** Enemy Kin won over by its Truthsingers, and its own Kin won over by the enemy's. */
  kinWon: number;
  kinTaken: number;
  /** Its warriors won over by the enemy's Truthsingers. */
  unitsTaken: number;
  /** Stage 11b: canoes and balloons built and lost (sunk, fallen), and units carried (each unit put ashore counts once a trip). */
  canoesBuilt: number;
  canoesLost: number;
  balloonsBuilt: number;
  balloonsLost: number;
  carried: number;
}

export const STAT_KEYS = [
  'startKin', 'peakPop', 'born', 'converted', 'wood', 'built', 'buildingsLost', 'enlisted', 'trained', 'unitsLost',
  'kinLost', 'kills', 'spells', 'fireballs', 'sabotaged', 'chanted', 'kinWon', 'kinTaken', 'unitsTaken',
  'canoesBuilt', 'canoesLost', 'balloonsBuilt', 'balloonsLost', 'carried',
] as const satisfies readonly (keyof TribeStats)[];

export function newStats(startKin: number): TribeStats {
  return {
    startKin, peakPop: 0, born: 0, converted: 0, wood: 0, built: 0, buildingsLost: 0, enlisted: 0, trained: 0, unitsLost: 0,
    kinLost: 0, kills: 0, spells: 0, fireballs: 0, sabotaged: 0, chanted: 0, kinWon: 0, kinTaken: 0, unitsTaken: 0,
    canoesBuilt: 0, canoesLost: 0, balloonsBuilt: 0, balloonsLost: 0, carried: 0,
  };
}

/** No winner yet. */
export const RESULT_NONE = -1;
/** Every tribe fell on the same tick. */
export const RESULT_DRAW = -2;

/** The match's result: who won, and on which tick (-1 while it's still going). */
export interface MatchResult {
  winner: number;
  endTick: number;
}

function tribeOfEntity(w: World, id: number): Tribe | null {
  const e = w.entities.byId.get(id);
  if (!e || (e.kind !== KIND_KIN && e.kind !== KIND_LODGE) || e.tribe < 0) return null;
  return w.tribes[e.tribe] ?? null;
}

/** Counts this tick's events into each tribe's stats. */
function countEvents(w: World, events: readonly SimEvent[]): void {
  for (const ev of events) {
    switch (ev.type) {
      case 'birth': { const t = tribeOfEntity(w, ev.unit); if (t) t.stats.born++; break; }
      case 'converted': {
        const t = w.tribes[ev.tribe];
        if (!t) break;
        if (ev.chant) t.stats.chanted++;
        if (ev.from < 0) {
          t.stats.converted++; // a Wanderer
          break;
        }
        const f = w.tribes[ev.from];
        if (ev.role === ROLE_KIN) {
          t.stats.kinWon++;
          if (f) f.stats.kinTaken++;
        } else if (f) f.stats.unitsTaken++;
        break;
      }
      case 'throw': { const t = w.tribes[ev.tribe]; if (t && ev.kind === 1) t.stats.fireballs++; break; }
      case 'sabotage': { const t = w.tribes[ev.tribe]; if (t) t.stats.sabotaged++; break; }
      case 'wood': { const t = w.tribes[ev.tribe]; if (t) t.stats.wood++; break; }
      case 'lodgeDone': { const t = tribeOfEntity(w, ev.lodge); if (t) t.stats.built++; break; }
      case 'lodgeWrecked': { const t = tribeOfEntity(w, ev.lodge); if (t) t.stats.buildingsLost++; break; }
      case 'trainStart': { const t = tribeOfEntity(w, ev.lodge); if (t) t.stats.enlisted++; break; }
      // (Stage 14a: the lodge was wrecked with a Kin training inside: it came back out, a Kin again.)
      case 'trainCancelled': { const t = tribeOfEntity(w, ev.lodge); if (t) t.stats.enlisted--; break; }
      // Stage 11b.
      case 'vehicleBuilt': { const t = w.tribes[ev.tribe]; if (t) { if (ev.kind === KIND_CANOE) t.stats.canoesBuilt++; else t.stats.balloonsBuilt++; } break; }
      case 'vehicleWrecked': { const t = w.tribes[ev.tribe]; if (t) { if (ev.kind === KIND_CANOE) t.stats.canoesLost++; else t.stats.balloonsLost++; } break; }
      case 'unloaded': { const t = tribeOfEntity(w, ev.unit); if (t) t.stats.carried++; break; }
      case 'trained': { const t = tribeOfEntity(w, ev.unit); if (t) t.stats.trained++; break; }
      case 'spellRelease': {
        const t = w.tribes[ev.tribe];
        if (t) { t.stats.spells++; t.spellCasts[ev.spell]!++; }
        break;
      }
      case 'spellKill': { const t = w.tribes[ev.tribe]; if (t) t.spellKills[ev.spell]!++; break; }
      case 'spellWreck': { const t = w.tribes[ev.tribe]; if (t) t.spellWrecks[ev.spell]!++; break; }
      case 'death': {
        if (ev.tribe < 0 || ev.role === ROLE_WANDERER) break;
        const t = w.tribes[ev.tribe];
        if (!t) break;
        if (ev.role === ROLE_KIN) t.stats.kinLost++;
        else if (ev.role !== ROLE_CALLER && !isRaptor(ev)) t.stats.unitsLost++;
        if (ev.killer >= 0 && ev.killer !== ev.tribe) {
          const k = w.tribes[ev.killer];
          if (k) k.stats.kills++;
        }
        break;
      }
    }
  }
}

/** Kin and warriors that are alive (not dying or dead), per tribe. */
function isAlive(e: Kin): boolean {
  return !e.dead && e.hp > 0;
}

/**
 * End-of-tick bookkeeping: stats, peak population, defeat and the result.
 * `killCaller` is spirit.ts's way of making a defeated tribe's Spiritcaller fade.
 */
export function updateOutcome(w: World & { result: MatchResult; tick: number }, killCaller: (t: Tribe) => void): void {
  countEvents(w, w.events);
  const n = w.tribes.length;
  const pop = new Array<number>(n).fill(0);
  const buildings = new Array<number>(n).fill(0);
  for (const e of w.entities.list) {
    if (e.dead) continue;
    if (e.kind === KIND_KIN) {
      if (e.tribe >= 0 && e.role !== ROLE_CALLER && e.role !== ROLE_WANDERER && !isRaptor(e) && isAlive(e)) pop[e.tribe]!++;
    } else if (e.kind === KIND_LODGE) {
      if (!e.wreck) buildings[e.tribe]!++;
    }
  }
  for (const t of w.tribes) if (pop[t.id]! > t.stats.peakPop) t.stats.peakPop = pop[t.id]!;
  // Sandbox (one tribe): no win or lose.
  if (n < 2 || w.result.endTick >= 0) return;
  for (const t of w.tribes) {
    if (t.defeated >= 0 || pop[t.id]! > 0 || buildings[t.id]! > 0) continue;
    t.defeated = w.tick;
    killCaller(t);
    w.events.push({ type: 'defeated', tribe: t.id });
  }
  let standing = -1, left = 0;
  for (const t of w.tribes) {
    if (t.defeated < 0) {
      standing = t.id;
      left++;
    }
  }
  if (left <= 1) {
    w.result.winner = left === 1 ? standing : RESULT_DRAW;
    w.result.endTick = w.tick;
    w.events.push({ type: 'matchOver', winner: w.result.winner });
  }
}

/**
 * The Kin a tribe should have by its stats: start + born + converted (and,
 * stage 8, + Kin won by chanting - Kin lost to enemy chanting) - Kin
 * lost - Kin who went in to train (each becomes a warrior, or is lost if the
 * lodge burns while training).
 * For tests and the debug HUD.
 */
export function expectedKin(t: Tribe): number {
  const s = t.stats;
  return s.startKin + s.born + s.converted + s.kinWon - s.kinTaken - s.kinLost - s.enlisted;
}
