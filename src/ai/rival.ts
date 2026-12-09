// The rival tribe's AI (stage 6): the Heron Clan.
//
// It only reads the match and returns commands, stamped COMMAND_LEAD ticks
// ahead, which go through the same command queue as the player's. It never
// changes the state itself, keeps nothing between calls and uses no
// randomness, so it gives the same commands for the same state on every
// machine. Rules, checked every AI_THINK_TICKS:
//
//   - Build: a lodge (hut) whenever it has the wood and fewer than
//     MAX_LODGES, one site at a time, on the first valid spot near home;
//     once it has SPEAR_AFTER_LODGES lodges, a Spear Lodge comes first.
//   - Train Spearbearers at the Spear Lodge, up to MAX_SPEARS.
//   - Up to PRAYERS Kin pray at the Spirit Circle.
//   - The Spiritcaller converts Wanderers within CONVERT_RADIUS cells of
//     home, then walks back.
//   - Spearbearers guard home, fighting enemies within GUARD_RADIUS cells.
//   - It never casts spells and never attacks the player.
//
// Gathering, building and moving into lodges are the Kin's own behaviour.

import type { Command, CommandPayload, PlayerId } from '../sim/commands';
import type { MatchState } from '../sim/state';
import { bfs } from '../sim/graph';
import { chord2 } from '../sim/topology';
import { nodeHeight } from '../sim/pathfind';
import {
  type Kin, type Lodge, KIND_KIN, KIND_LODGE, KIND_TREE, ROLE_CALLER, ROLE_KIN, ROLE_SPEAR, ROLE_WANDERER,
} from '../sim/entities';
import { TREE_FULL } from '../sim/trees';
import { BT_HUT, BT_SPEAR, BUILDING_TYPES } from '../sim/buildings';
import { JOB_NONE, JOB_PRAY, KIN_IDLE, stepsChord2 } from '../sim/kin';
import { SPOT_OK, checkLodgeSpot, defaultFacing } from '../sim/lodges';
import { SECOND, isActive } from '../sim/spirit';

/** The AI looks at the match this often (2 seconds). */
export const AI_THINK_TICKS = 2 * SECOND;
/** Commands are stamped this many ticks ahead, like the player's. */
export const COMMAND_LEAD = 2;
export const MAX_LODGES = 10;
export const SPEAR_AFTER_LODGES = 4;
export const MAX_SPEARS = 6;
export const PRAYERS = 3;
/** Fewest Kin before any pray (so a small tribe keeps gathering and breeding). */
export const PRAY_MIN_POP = 10;
/** Kin always kept as workers: no training below this. */
export const TRAIN_MIN_POP = 8;
export const CONVERT_RADIUS = 20;
export const GUARD_RADIUS = 12;
/** Building spots are looked for this far from home (cells). */
export const BUILD_RADIUS = 16;
/** ...but not closer than this (keeps the circle and its prayer ring clear). */
export const BUILD_MIN = 4;

/** (face, i, j) of a node, on its first face. */
function gridOf(m: MatchState, u: number): { face: number; i: number; j: number } {
  const n = m.graph.n;
  const g = m.graph.g0[u]!;
  const face = Math.floor(g / (n * n));
  const rem = g - face * n * n;
  const j = Math.floor(rem / n);
  return { face, i: rem - j * n, j };
}

export class RivalAI {
  constructor(readonly player: PlayerId) {}

  /** Whether the AI thinks on this tick. */
  due(m: MatchState): boolean {
    return m.tick % AI_THINK_TICKS === 0;
  }

  /** The commands for this tick's look at the match (empty when it isn't due). */
  think(m: MatchState): Command[] {
    if (!this.due(m)) return [];
    const tribe = m.tribes.find((t) => t.player === this.player);
    if (!tribe) return [];
    const out: CommandPayload[] = [];
    const tick = m.tick + COMMAND_LEAD;

    const units: Kin[] = [];
    const lodges: Lodge[] = [];
    for (const e of m.entities.list) {
      if (e.dead) continue;
      if (e.kind === KIND_KIN && e.tribe === tribe.id && isActive(e)) units.push(e);
      else if (e.kind === KIND_LODGE && e.tribe === tribe.id && !e.wreck) lodges.push(e);
    }
    const kin = units.filter((k) => k.role === ROLE_KIN);
    const spears = units.filter((k) => k.role === ROLE_SPEAR);
    const huts = lodges.filter((l) => l.btype === BT_HUT);
    const spearLodge = lodges.find((l) => l.btype === BT_SPEAR) ?? null;
    const site = lodges.some((l) => !l.built);

    // Build: one site at a time.
    if (!site) {
      let want = -1;
      if (huts.length >= SPEAR_AFTER_LODGES && !spearLodge) {
        if (tribe.wood >= BUILDING_TYPES[BT_SPEAR]!.cost) want = BT_SPEAR;
      } else if (huts.length < MAX_LODGES && tribe.wood >= BUILDING_TYPES[BT_HUT]!.cost) {
        want = BT_HUT;
      }
      if (want >= 0) {
        const spot = this.buildSpot(m, tribe.homeNode, tribe.id, want);
        if (spot) out.push({ type: 'PlaceBuilding', building: BUILDING_TYPES[want]!.name, ...spot });
      }
    }

    // Train Spearbearers.
    if (spearLodge && spearLodge.built && kin.length > TRAIN_MIN_POP && spears.length + spearLodge.queue < MAX_SPEARS
      && spearLodge.queue === 0 && tribe.wood >= BUILDING_TYPES[BT_SPEAR]!.trainWood) {
      out.push({ type: 'Train', building: spearLodge.id, count: 1 });
    }

    // Prayer.
    const prayers = kin.filter((k) => k.job === JOB_PRAY);
    const praying = prayers.length;
    if (praying > 0 && kin.length < PRAY_MIN_POP) {
      // Too few Kin: the prayers go back to work, gathering at the tree nearest home.
      const tree = this.nearestTree(m, tribe.homeNode);
      if (tree >= 0) out.push({ type: 'GatherTree', units: prayers.map((k) => k.id), tree });
    } else if (praying < PRAYERS && kin.length >= PRAY_MIN_POP) {
      const free = kin.filter((k) => k.state === KIN_IDLE && k.job === JOB_NONE && !k.carrying);
      const pick = free.slice(0, PRAYERS - praying).map((k) => k.id);
      if (pick.length > 0) out.push({ type: 'Pray', units: pick });
    }

    // The Spiritcaller: convert Wanderers near home, then come back.
    const caller = units.find((k) => k.role === ROLE_CALLER);
    if (caller && !caller.spell) {
      const r2 = stepsChord2(m.graph, CONVERT_RADIUS * 10);
      let best: Kin | null = null;
      let bestD = 0;
      for (const e of m.entities.list) {
        if (e.kind !== KIND_KIN || e.dead || e.role !== ROLE_WANDERER || !isActive(e)) continue;
        const d = chord2(m.graph.topo, tribe.homeNode, e.node);
        if (d <= r2 && (!best || d < bestD)) { best = e; bestD = d; }
      }
      if (best) {
        if (chord2(m.graph.topo, caller.node, best.node) > stepsChord2(m.graph, 20)) {
          out.push({ type: 'MoveUnits', units: [caller.id], ...gridOf(m, best.node) });
        }
      } else if (chord2(m.graph.topo, caller.node, tribe.homeNode) > stepsChord2(m.graph, 50)) {
        out.push({ type: 'MoveUnits', units: [caller.id], ...gridOf(m, tribe.homeNode) });
      }
    }

    // Spearbearers not yet on guard go and guard home.
    const idle = spears.filter((k) => k.guard !== GUARD_RADIUS && k.target < 0).map((k) => k.id);
    if (idle.length > 0) out.push({ type: 'Guard', units: idle, ...gridOf(m, tribe.homeNode), radius: GUARD_RADIUS });

    return out.map((c) => ({ ...c, tick, player: this.player }) as Command);
  }

  /** The full-grown tree with logs nearest `from` (ties: lowest id), or -1. */
  private nearestTree(m: MatchState, from: number): number {
    let best = -1;
    let bestD = 0;
    for (const e of m.entities.list) {
      if (e.kind !== KIND_TREE || e.dead || e.growth !== TREE_FULL || e.logs <= 0) continue;
      const d = chord2(m.graph.topo, from, e.node);
      if (best < 0 || d < bestD) { best = e.id; bestD = d; }
    }
    return best;
  }

  /** The first valid spot for a building near home, rings outward, in node order. */
  private buildSpot(m: MatchState, home: number, tribe: number, btype: number):
    { face: number; i: number; j: number; facing: number } | null {
    const t = m.tribes[tribe]!;
    const minD = stepsChord2(m.graph, BUILD_MIN * 10);
    let found: { face: number; i: number; j: number; facing: number } | null = null;
    const cands: number[] = [];
    bfs(m.graph, home, BUILD_RADIUS, (u) => {
      if (nodeHeight(m.graph, m.heights, u) <= 0) return false;
      cands.push(u);
      return true;
    });
    for (const u of cands) {
      if (chord2(m.graph.topo, home, u) < minD) continue;
      const { face, i, j } = gridOf(m, u);
      // Every other point, so buildings leave lanes between them.
      if (((i + j) & 1) !== 0) continue;
      const facing = defaultFacing(m, t, face, i, j);
      if (checkLodgeSpot(m, face, i, j, facing, btype) === SPOT_OK) {
        found = { face, i, j, facing };
        break;
      }
    }
    return found;
  }
}
