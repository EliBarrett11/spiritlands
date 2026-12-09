// The rival tribe's AI: the Heron Clan (stage 6), which attacks in waves (stage 7).
//
// It only reads the match and returns commands, stamped COMMAND_LEAD ticks
// ahead, which go through the same command queue as the player's. It never
// changes the match and uses no randomness. Since stage 7 it keeps a little
// memory of its own (which wave is next, which Spearbearers are in the attack
// group, and what the group is doing), updated only when it thinks, so two
// AIs that see the same matches give the same commands. Rules, checked every
// AI_THINK_TICKS:
//
//   Economy (stage 6)
//   - Build: a hut whenever it has the wood and fewer than MAX_LODGES, one
//     site at a time, on the first valid spot near home; from
//     SPEAR_AFTER_LODGES huts a Spear Lodge comes first, and with attacks on
//     a second one from SECOND_SPEAR_HUTS huts. Lost buildings are rebuilt
//     the same way.
//   - Train Spearbearers, one at a time per Spear Lodge, while it has more
//     than TRAIN_MIN_POP Kin: up to MAX_SPEARS with attacks off; with attacks
//     on, a home guard of HOME_GUARD plus the next wave.
//   - Up to PRAYERS Kin pray once it has PRAY_MIN_POP Kin.
//   - The Spiritcaller converts Wanderers within CONVERT_RADIUS cells of home.
//   - Spearbearers at home guard it, fighting enemies within GUARD_RADIUS.
//
//   Attacks (stage 7; difficulty.ts has the times and sizes)
//   - Wave n is due at firstWave + n * waveEvery, and none goes before the
//     tribe has WAVE_MIN_HUTS finished huts. Once due, it sets out as soon
//     as the Spearbearers beyond the home guard number the wave's size (or,
//     after WAVE_WAIT, half of it). The group walks to a gathering point at
//     the edge of the base, toward the enemy, waits up to GATHER_WAIT, then
//     attack-moves on the enemy building nearest home.
//   - In the fight, every ENGAGE_RANGE cells round each member: enemy
//     warriors first, then buildings, then whatever the attack-move meets (Kin).
//   - When it has lost RETREAT_LOSS per cent of the group, it walks home and
//     the survivors rejoin the guard until the next wave.
//   - The Spiritcaller goes with waves of CALLER_WAVE_MIN or more (if the
//     difficulty allows spells). She casts Spirit Bolt at the biggest cluster
//     of enemy units within its range, never where she'd hit as many of her own
//     as of them, and Land Bridge when water cuts the army off from its
//     target. Below CALLER_RETREAT_HP per cent health she goes home.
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
import { JOB_NONE, JOB_PRAY, KIN_FIGHTING, KIN_HOME, KIN_IDLE, stepsChord2 } from '../sim/kin';
import { SPOT_OK, checkLodgeSpot, defaultFacing } from '../sim/lodges';
import {
  MAX_HP, SECOND, SPELL_BOLT, SPELL_BRIDGE, SPELL_COST, SPELL_IDS, SPELL_RANGE, isActive,
} from '../sim/spirit';
import { isWarrior } from '../sim/combat';
import { DIFFICULTIES, DIFF_NORMAL, type Difficulty, waveSize } from '../sim/difficulty';

/** The AI looks at the match this often (2 seconds). */
export const AI_THINK_TICKS = 2 * SECOND;
/** Commands are stamped this many ticks ahead, like the player's. */
export const COMMAND_LEAD = 2;
export const MAX_LODGES = 10;
export const SPEAR_AFTER_LODGES = 4;
/** Spearbearers kept with attacks off (stage 6). */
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

/** Spearbearers that always stay home. */
export const HOME_GUARD = 3;
/** With attacks on, a second Spear Lodge once it has this many huts. */
export const SECOND_SPEAR_HUTS = 8;
/** No wave sets out before the tribe has this many finished huts. */
export const WAVE_MIN_HUTS = 6;
/** A wave goes with half its size if it has waited this long past its time. */
export const WAVE_WAIT = 2 * 60 * SECOND;
/** The gathering point is this many cells from home, toward the enemy. */
export const GATHER_DIST = 9;
/** The group waits at most this long at the gathering point. */
export const GATHER_WAIT = 30 * SECOND;
/** Retreat once this share (per cent) of the group is lost. */
export const RETREAT_LOSS = 60;
/** Members look for warriors and buildings to fight this close (cells). */
export const ENGAGE_RANGE = 8;
/** A member still for this many looks while going for one target can't reach it. */
export const STUCK_THINKS = 3;
/** The Spiritcaller goes with waves at least this big. */
export const CALLER_WAVE_MIN = 8;
/** She goes home below this share (per cent) of her health. */
export const CALLER_RETREAT_HP = 30;
/** A bolt is counted as hitting units this close to where it lands (tenths of a step; the blast is 2 steps). */
export const BOLT_COUNT_TENTHS = 22;
/** How far (steps) the AI looks over land to decide whether water cuts the army off. */
export const REACH_STEPS = 160;
/** A retreat ends when the group is home or after this long. */
export const RETREAT_MAX = 90 * SECOND;

export const PHASE_HOME = 0;
export const PHASE_GATHER = 1;
export const PHASE_ATTACK = 2;
export const PHASE_RETREAT = 3;
export const PHASE_NAMES = ['home', 'gathering', 'attacking', 'retreating'] as const;

export interface RivalOptions {
  /** Difficulty index (difficulty.ts). Default Normal. */
  difficulty?: number;
  /** Whether it attacks (stage 7). Default true. */
  attacks?: boolean;
}

/** (face, i, j) of a node, on its first face. */
function gridOf(m: MatchState, u: number): { face: number; i: number; j: number } {
  const n = m.graph.n;
  const g = m.graph.g0[u]!;
  const face = Math.floor(g / (n * n));
  const rem = g - face * n * n;
  const j = Math.floor(rem / n);
  return { face, i: rem - j * n, j };
}

const land = (m: MatchState, u: number) => nodeHeight(m.graph, m.heights, u) > 0;

export class RivalAI {
  readonly diff: Difficulty;
  readonly attacks: boolean;
  /** Waves sent so far. */
  waves = 0;
  /** The attack group (unit ids) and what it is doing. */
  group: number[] = [];
  groupStart = 0;
  phase = PHASE_HOME;
  phaseTick = 0;
  /** Where the group gathers, and the building (or unit) it goes for. */
  gather = -1;
  goal = -1;
  /** Whether the Spiritcaller goes with this wave. */
  withCaller = false;
  /** Whether water cuts the group off from its goal (she bridges it). */
  cut = false;
  /** Tick the last wave set out (-1: none yet), for the client's alert. */
  launchedAt = -1;
  /** Targets the group couldn't get to (cleared each wave), and each member's last spot and target. */
  unreachable = new Set<number>();
  private last = new Map<number, { node: number; target: number; still: number }>();
  /** Spells the AI has ordered (for tests and the debug HUD). */
  spellOrders: { tick: number; spell: number; node: number; enemies: number; own: number }[] = [];

  constructor(readonly player: PlayerId, opts: RivalOptions = {}) {
    this.diff = DIFFICULTIES[opts.difficulty ?? DIFF_NORMAL] ?? DIFFICULTIES[DIFF_NORMAL]!;
    this.attacks = opts.attacks ?? true;
  }

  /** Whether the AI thinks on this tick. */
  due(m: MatchState): boolean {
    return m.tick % AI_THINK_TICKS === 0;
  }

  /** Tick the next wave is due. */
  nextWaveAt(): number {
    return this.diff.firstWave + this.waves * this.diff.waveEvery;
  }

  /** The commands for this tick's look at the match (empty when it isn't due). */
  think(m: MatchState): Command[] {
    if (!this.due(m)) return [];
    const tribe = m.tribes.find((t) => t.player === this.player);
    if (!tribe || tribe.defeated >= 0 || m.result.endTick >= 0) return [];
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
    const spearLodges = lodges.filter((l) => l.btype === BT_SPEAR);
    const site = lodges.some((l) => !l.built);

    // Build: one site at a time. Lost buildings are rebuilt by the same rules.
    if (!site) {
      let want = -1;
      const spearWanted = huts.length >= SPEAR_AFTER_LODGES
        && (spearLodges.length === 0 || (this.attacks && huts.length >= SECOND_SPEAR_HUTS && spearLodges.length < 2));
      if (spearWanted) {
        if (tribe.wood >= BUILDING_TYPES[BT_SPEAR]!.cost) want = BT_SPEAR;
      } else if (huts.length < MAX_LODGES && tribe.wood >= BUILDING_TYPES[BT_HUT]!.cost) {
        want = BT_HUT;
      }
      if (want >= 0) {
        const spot = this.buildSpot(m, tribe.homeNode, tribe.id, want);
        if (spot) out.push({ type: 'PlaceBuilding', building: BUILDING_TYPES[want]!.name, ...spot });
      }
    }

    // Train Spearbearers: one at a time per Spear Lodge.
    const groupSet = new Set(this.group);
    const wantSpears = this.attacks ? HOME_GUARD + waveSize(this.diff, this.waves) : MAX_SPEARS;
    const atHome = spears.filter((k) => !groupSet.has(k.id));
    let queued = 0;
    for (const l of spearLodges) queued += l.queue;
    let wood = tribe.wood;
    for (const l of spearLodges) {
      if (!l.built || l.queue > 0 || kin.length <= TRAIN_MIN_POP) continue;
      if (atHome.length + queued >= wantSpears || wood < BUILDING_TYPES[BT_SPEAR]!.trainWood) continue;
      out.push({ type: 'Train', building: l.id, count: 1 });
      queued++;
      wood -= BUILDING_TYPES[BT_SPEAR]!.trainWood;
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

    // Waves.
    if (this.attacks) this.waveOrders(m, tribe.id, tribe.homeNode, atHome, out);

    // The Spiritcaller: with the wave, or converting Wanderers near home.
    const caller = units.find((k) => k.role === ROLE_CALLER);
    if (caller && !caller.spell) {
      const hurt = caller.hp * 100 < MAX_HP[ROLE_CALLER]! * CALLER_RETREAT_HP;
      const away = this.withCaller && (this.phase === PHASE_GATHER || this.phase === PHASE_ATTACK);
      if (away && !hurt) this.callerOrders(m, tribe.id, tribe.mana, caller, out);
      else if (hurt && chord2(m.graph.topo, caller.node, tribe.homeNode) > stepsChord2(m.graph, 50)) {
        out.push({ type: 'MoveUnits', units: [caller.id], ...gridOf(m, tribe.homeNode) });
      } else if (!hurt) this.convertOrders(m, tribe.homeNode, caller, out);
    }

    // Spearbearers at home (not in the group) go and guard it.
    const idle = atHome.filter((k) => k.guard !== GUARD_RADIUS && k.target < 0).map((k) => k.id);
    if (idle.length > 0) out.push({ type: 'Guard', units: idle, ...gridOf(m, tribe.homeNode), radius: GUARD_RADIUS });

    return out.map((c) => ({ ...c, tick, player: this.player }) as Command);
  }

  // --- waves

  private waveOrders(m: MatchState, tribe: number, home: number, atHome: Kin[], out: CommandPayload[]): void {
    const alive = this.group
      .map((id) => m.entities.byId.get(id))
      .filter((e): e is Kin => !!e && e.kind === KIND_KIN && isActive(e));
    if (this.phase !== PHASE_HOME && alive.length === 0) {
      this.endWave(m.tick);
      return;
    }
    const topo = m.graph.topo;
    switch (this.phase) {
      case PHASE_HOME: {
        const due = this.nextWaveAt();
        if (m.tick < due) return;
        // Not before the economy is going: WAVE_MIN_HUTS finished huts.
        let huts = 0;
        for (const e of m.entities.list) if (e.kind === KIND_LODGE && e.tribe === tribe && e.btype === BT_HUT && e.built && !e.wreck) huts++;
        if (huts < WAVE_MIN_HUTS) return;
        const need = waveSize(this.diff, this.waves);
        const spare = atHome.length - HOME_GUARD;
        const late = m.tick >= due + WAVE_WAIT;
        if (spare < need && !(late && spare * 2 >= need)) return;
        const goal = this.pickGoal(m, tribe, home);
        if (goal < 0) return;
        // The newest Spearbearers go; the oldest stay as the guard.
        const go = atHome.slice().sort((a, b) => b.id - a.id).slice(0, Math.min(need, spare));
        this.group = go.map((k) => k.id).sort((a, b) => a - b);
        this.unreachable.clear();
        this.last.clear();
        this.groupStart = this.group.length;
        this.goal = goal;
        this.gather = this.gatherPoint(m, home, this.goalNode(m, goal));
        const across = !this.reachable(m, home, this.goalNode(m, goal));
        this.withCaller = this.diff.spells && (this.groupStart >= CALLER_WAVE_MIN || across);
        this.phase = PHASE_GATHER;
        this.phaseTick = m.tick;
        this.launchedAt = m.tick;
        this.waves++;
        out.push({ type: 'MoveUnits', units: this.group, ...gridOf(m, this.gather) });
        return;
      }
      case PHASE_GATHER: {
        const near = stepsChord2(m.graph, 30);
        const there = alive.every((k) => chord2(topo, k.node, this.gather) <= near);
        if (!there && m.tick - this.phaseTick < GATHER_WAIT) return;
        this.phase = PHASE_ATTACK;
        this.phaseTick = m.tick;
        const goal = this.pickGoal(m, tribe, home);
        if (goal >= 0) this.goal = goal;
        out.push({ type: 'AttackMove', units: alive.map((k) => k.id), ...gridOf(m, this.goalNode(m, this.goal)) });
        return;
      }
      case PHASE_ATTACK: {
        if (alive.length * 100 <= this.groupStart * (100 - RETREAT_LOSS)) {
          this.phase = PHASE_RETREAT;
          this.phaseTick = m.tick;
          out.push({ type: 'MoveUnits', units: alive.map((k) => k.id), ...gridOf(m, home) });
          return;
        }
        const goalNode = this.goalNode(m, this.goal);
        this.cut = goalNode >= 0 && !this.reachable(m, alive[0]!.node, goalNode);
        if (this.cut && !this.canBridge(m, tribe)) {
          // Cut off by water with no one to bridge it: this wave can't get there.
          this.phase = PHASE_RETREAT;
          this.phaseTick = m.tick;
          out.push({ type: 'MoveUnits', units: alive.map((k) => k.id), ...gridOf(m, home) });
          return;
        }
        this.fightOrders(m, tribe, home, alive, out);
        return;
      }
      case PHASE_RETREAT: {
        const homeR = stepsChord2(m.graph, 60);
        const back = alive.every((k) => chord2(topo, k.node, home) <= homeR);
        if (back || m.tick - this.phaseTick >= RETREAT_MAX) this.endWave(m.tick);
        return;
      }
    }
  }

  private endWave(tick: number): void {
    this.phase = PHASE_HOME;
    this.phaseTick = tick;
    this.group = [];
    this.groupStart = 0;
    this.withCaller = false;
    this.cut = false;
  }

  /** Whether `goal` can be walked to from `from` over land (looking REACH_STEPS steps out). */
  reachable(m: MatchState, from: number, goal: number): boolean {
    if (from < 0 || goal < 0) return false;
    let found = false;
    bfs(m.graph, from, REACH_STEPS, (u) => {
      if (found || !land(m, u)) return false;
      if (u === goal) found = true;
      return !found;
    });
    return found;
  }

  /** Whether the tribe's Spiritcaller could bridge for the group (spells on, she's with it and up). */
  private canBridge(m: MatchState, tribe: number): boolean {
    if (!this.diff.spells || !this.withCaller) return false;
    const t = m.tribes[tribe]!;
    const c = m.entities.byId.get(t.caller);
    return !!c && c.kind === KIND_KIN && !c.dead && c.hp * 100 >= MAX_HP[ROLE_CALLER]! * CALLER_RETREAT_HP;
  }

  /** Target priority in the fight: warriors, then buildings, then on to the goal (meeting Kin on the way). */
  private fightOrders(m: MatchState, tribe: number, home: number, alive: Kin[], out: CommandPayload[]): void {
    const topo = m.graph.topo;
    // A member that hasn't moved for STUCK_THINKS looks while going for the same
    // target can't get there (water, or walled in): that target is dropped.
    for (const k of alive) {
      const want = k.target >= 0 ? k.target : this.goal;
      const prev = this.last.get(k.id);
      const still = prev && prev.node === k.node && prev.target === want && k.state !== KIN_FIGHTING ? prev.still + 1 : 0;
      this.last.set(k.id, { node: k.node, target: want, still });
      // (Not while she bridges the water: then they wait on the shore.)
      if (still >= STUCK_THINKS && want >= 0 && !this.cut) this.unreachable.add(want);
    }
    const r2 = stepsChord2(m.graph, ENGAGE_RANGE * 10);
    const warriors: Kin[] = [];
    const buildings: Lodge[] = [];
    for (const e of m.entities.list) {
      if (e.dead) continue;
      if (this.unreachable.has(e.id)) continue;
      if (e.kind === KIND_KIN && e.tribe >= 0 && e.tribe !== tribe && isWarrior(e) && isActive(e)) warriors.push(e);
      else if (e.kind === KIND_LODGE && e.tribe !== tribe && !e.wreck) buildings.push(e);
    }
    const orders = new Map<number, number[]>();
    const moving: number[] = [];
    for (const k of alive) {
      const cur = k.target >= 0 && !this.unreachable.has(k.target) ? m.entities.byId.get(k.target) : undefined;
      const onWarrior = !!cur && cur.kind === KIND_KIN && isWarrior(cur) && isActive(cur);
      if (onWarrior) continue;
      let best = -1, bestD = 0;
      for (const w of warriors) {
        const d = chord2(topo, k.node, w.node);
        if (d <= r2 && (best < 0 || d < bestD || (d === bestD && w.id < best))) { best = w.id; bestD = d; }
      }
      if (best < 0 && !(cur && cur.kind === KIND_LODGE && !cur.wreck)) {
        for (const l of buildings) {
          const d = chord2(topo, k.node, l.node);
          if (d <= r2 && (best < 0 || d < bestD || (d === bestD && l.id < best))) { best = l.id; bestD = d; }
        }
      }
      if (best >= 0) {
        if (k.target !== best) {
          const list = orders.get(best) ?? [];
          list.push(k.id);
          orders.set(best, list);
        }
      } else if ((k.target < 0 && k.amove < 0) || (k.target >= 0 && !cur)) {
        moving.push(k.id);
      }
    }
    for (const [target, units] of [...orders].sort((a, b) => a[0] - b[0])) out.push({ type: 'Attack', units, target });
    if (moving.length > 0) {
      const goal = this.pickGoal(m, tribe, home);
      if (goal < 0) {
        // Nothing left to fight: go home.
        this.phase = PHASE_RETREAT;
        this.phaseTick = m.tick;
        out.push({ type: 'MoveUnits', units: alive.map((k) => k.id), ...gridOf(m, home) });
        return;
      }
      this.goal = goal;
      out.push({ type: 'AttackMove', units: moving, ...gridOf(m, this.goalNode(m, goal)) });
    }
  }

  /** The enemy building nearest home (lowest id on ties), else the nearest enemy unit; -1 if none. */
  private pickGoal(m: MatchState, tribe: number, home: number): number {
    const topo = m.graph.topo;
    let best = -1, bestD = 0, bestIsLodge = false;
    for (const e of m.entities.list) {
      if (e.dead || this.unreachable.has(e.id)) continue;
      let isLodge: boolean;
      if (e.kind === KIND_LODGE && e.tribe !== tribe && !e.wreck) isLodge = true;
      else if (e.kind === KIND_KIN && e.tribe >= 0 && e.tribe !== tribe && e.role !== ROLE_WANDERER && isActive(e)
        && e.state !== KIN_HOME) isLodge = false;
      else continue;
      if (bestIsLodge && !isLodge) continue;
      const d = chord2(topo, home, e.node);
      if (best < 0 || (isLodge && !bestIsLodge) || d < bestD || (d === bestD && e.id < best)) {
        best = e.id; bestD = d; bestIsLodge = isLodge;
      }
    }
    return best;
  }

  private goalNode(m: MatchState, id: number): number {
    const e = m.entities.byId.get(id);
    if (!e) return -1;
    if (e.kind === KIND_LODGE) return e.door;
    return e.node;
  }

  /** A land node about GATHER_DIST cells from home, nearest the target. */
  private gatherPoint(m: MatchState, home: number, target: number): number {
    let best = home, bestD = 0;
    bfs(m.graph, home, GATHER_DIST, (u, d) => {
      if (!land(m, u)) return false;
      if (d === GATHER_DIST && !m.blocked[u]) {
        const dd = target >= 0 ? chord2(m.graph.topo, u, target) : 0;
        if (best === home || dd < bestD) { best = u; bestD = dd; }
      }
      return true;
    });
    return best;
  }

  // --- the Spiritcaller

  private callerOrders(m: MatchState, tribe: number, mana: number, caller: Kin, out: CommandPayload[]): void {
    const topo = m.graph.topo;
    const bolt = this.boltTarget(m, tribe, caller, mana);
    if (bolt) {
      this.spellOrders.push({ tick: m.tick, spell: SPELL_BOLT, ...bolt });
      out.push({ type: 'CastSpell', spell: SPELL_IDS[SPELL_BOLT], ...gridOf(m, bolt.node) });
      return;
    }
    const goalNode = this.goalNode(m, this.goal);
    const building = m.effects.some((fx) => fx.tribe === tribe && fx.spell === SPELL_BRIDGE);
    if (this.phase === PHASE_ATTACK && this.cut && !building && goalNode >= 0 && mana >= SPELL_COST[SPELL_BRIDGE]!) {
      const bridge = this.bridgeTarget(m, caller.node, goalNode);
      if (bridge >= 0) {
        this.spellOrders.push({ tick: m.tick, spell: SPELL_BRIDGE, node: bridge, enemies: 0, own: 0 });
        out.push({ type: 'CastSpell', spell: SPELL_IDS[SPELL_BRIDGE], ...gridOf(m, bridge) });
        return;
      }
    }
    // Follow the group, a little behind its first member.
    const lead = this.group.map((id) => m.entities.byId.get(id)).find((e): e is Kin => !!e && e.kind === KIND_KIN && isActive(e));
    if (lead && chord2(topo, caller.node, lead.node) > stepsChord2(m.graph, 40)) {
      out.push({ type: 'MoveUnits', units: [caller.id], ...gridOf(m, lead.node) });
    }
  }

  /**
   * Where to bolt: the enemy unit within range with the most enemies round it,
   * counting own units against it; never where it would hit as many own units
   * as enemies. Null if nowhere is worth it or the mana isn't there.
   */
  boltTarget(m: MatchState, tribe: number, caller: Kin, mana: number):
    { node: number; enemies: number; own: number } | null {
    if (!this.diff.spells || mana < SPELL_COST[SPELL_BOLT]!) return null;
    const topo = m.graph.topo;
    const range2 = stepsChord2(m.graph, SPELL_RANGE[SPELL_BOLT]! * 10);
    const hit2 = stepsChord2(m.graph, BOLT_COUNT_TENTHS);
    const enemies: Kin[] = [];
    const own: Kin[] = [];
    for (const e of m.entities.list) {
      if (e.kind !== KIND_KIN || e.dead || !isActive(e) || e.state === KIN_HOME || e.tribe < 0) continue;
      if (e.tribe === tribe) own.push(e);
      else if (e.role !== ROLE_WANDERER) enemies.push(e);
    }
    let best: { node: number; enemies: number; own: number } | null = null;
    let bestScore = 0;
    for (const c of enemies) {
      if (chord2(topo, caller.node, c.node) > range2) continue;
      let ne = 0, no = 0;
      for (const e of enemies) if (chord2(topo, c.node, e.node) <= hit2) ne++;
      for (const e of own) if (chord2(topo, c.node, e.node) <= hit2) no++;
      if (no >= ne) continue;
      const score = ne * 2 - no * 3;
      if (score > bestScore) { best = { node: c.node, enemies: ne, own: no }; bestScore = score; }
    }
    return best;
  }

  /**
   * Land Bridge: if water cuts `from` off from `goal` over land, the point on
   * the goal's land nearest any shore of ours, if a bridge could reach it; else -1.
   */
  bridgeTarget(m: MatchState, from: number, goal: number): number {
    const mine = new Set<number>();
    let reached = false;
    bfs(m.graph, from, REACH_STEPS, (u) => {
      if (!land(m, u)) return false;
      mine.add(u);
      if (u === goal) reached = true;
      return !reached;
    });
    if (reached) return -1;
    const theirs: number[] = [];
    bfs(m.graph, goal, REACH_STEPS, (u) => {
      if (!land(m, u) || mine.has(u)) return false;
      theirs.push(u);
      return true;
    });
    const shore = (set: Iterable<number>) => {
      const s: number[] = [];
      for (const u of set) {
        const c = m.graph.count[u]!;
        for (let k = 0; k < c; k++) {
          if (!land(m, m.graph.nbr[u * 8 + k]!)) { s.push(u); break; }
        }
      }
      return s;
    };
    const a = shore(mine), b = shore(theirs);
    if (a.length === 0 || b.length === 0) return -1;
    // The narrowest crossing: our shore point u, their shore point v.
    let bu = -1, bv = -1, bestD = 0;
    for (const v of b) {
      for (const u of a) {
        const d = chord2(m.graph.topo, u, v);
        if (bu < 0 || d < bestD) { bu = u; bv = v; bestD = d; }
      }
    }
    const steps = SPELL_RANGE[SPELL_BRIDGE]! - 2;
    if (bestD <= stepsChord2(m.graph, steps * 10)) return bv;
    // Too wide for one bridge: build as far toward v as one reaches, and bridge again from there.
    let best = -1, bd = 0;
    const max2 = stepsChord2(m.graph, steps * 10);
    bfs(m.graph, bu, steps, (u) => {
      if (chord2(m.graph.topo, bu, u) > max2) return false;
      const d = chord2(m.graph.topo, u, bv);
      if (best < 0 || d < bd) { best = u; bd = d; }
      return true;
    });
    return best;
  }

  private convertOrders(m: MatchState, home: number, caller: Kin, out: CommandPayload[]): void {
    const r2 = stepsChord2(m.graph, CONVERT_RADIUS * 10);
    let best: Kin | null = null;
    let bestD = 0;
    for (const e of m.entities.list) {
      if (e.kind !== KIND_KIN || e.dead || e.role !== ROLE_WANDERER || !isActive(e)) continue;
      const d = chord2(m.graph.topo, home, e.node);
      if (d <= r2 && (!best || d < bestD)) { best = e; bestD = d; }
    }
    if (best) {
      if (chord2(m.graph.topo, caller.node, best.node) > stepsChord2(m.graph, 20)) {
        out.push({ type: 'MoveUnits', units: [caller.id], ...gridOf(m, best.node) });
      }
    } else if (chord2(m.graph.topo, caller.node, home) > stepsChord2(m.graph, 50)) {
      out.push({ type: 'MoveUnits', units: [caller.id], ...gridOf(m, home) });
    }
  }

  // --- economy helpers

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
      if (!land(m, u)) return false;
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

