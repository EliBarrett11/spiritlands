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
//     on, a home guard of HOME_GUARD plus the next wave. Stage 10: by sending
//     its nearest free Kin to queue at the lodge (the Train shortcut) when the
//     lodge has no one in its line or inside.
//   - Up to PRAYERS Kin pray once it has PRAY_MIN_POP Kin.
//   - Stage 9b: one Campfire once it has CAMPFIRE_HUTS finished huts (before
//     anything else it wants then). Once the Campfire is built and the tribe
//     has DANCE_MIN_POP Kin, idle Kin dance there: DANCERS_MIN, one more for
//     every DANCE_POP_STEP Kin beyond, up to DANCERS_MAX; below DANCE_MIN_POP
//     the dancers go back to gathering. Dancers don't count toward the
//     TRAIN_MIN_POP workers kept back from training. It never builds the Dock
//     or the Balloon Lodge.
//   - Stage 9b, the last defence: with no warriors at all and an enemy
//     warrior it can see within KIN_DEFEND_RANGE cells of home, every Kin out
//     and about within KIN_DEFEND_REACH cells of home attacks the one nearest
//     home with its club.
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
//     difficulty allows any spell). Below CALLER_RETREAT_HP per cent health
//     she goes home. Stage 10: with a wave of CALLER_WAVE_MIN or more, up to
//     ESCORT_SIZE of its Spearbearers (the oldest) are her escort instead
//     (GuardCaller): they keep round her and fight what comes near her, until
//     the wave is over.
//
//   Spells (stage 9; stage 12: charging; difficulty.ts has each level's plan)
//   - Charging (chargeList): only spells of its difficulty, at most
//     `charging` at once, none full: the ones it needs now (Call of Kin with
//     Wanderers known, Land Bridge with a wave cut off by water, Level Ground
//     with no room to build), then (Hard, from 10 minutes) one great spell
//     and nothing else beside it but those needs, then its plan's spells for the
//     time of the match.
//   - Casting: only with a stored charge; on Normal at most tier3PerWave
//     tier-3 spells a wave; Fire Mountain (Hard) at most once a wave.
//   - With the wave: Mist Veil on it in its first VEIL_SETOUT after it
//     leaves the gathering point (veilWave). Then, in order (spellAtFight):
//     Fire Mountain on the enemy building nearest their circle, if she is
//     within MOUNTAIN_WALK cells of range; Night Raptor once the enemy has
//     RAPTOR_WARRIORS warriors in the field; Spirit Ward on her wave as it
//     comes within WARD_FIGHT cells of enemy warriors; Sky Spear on
//     Truthsingers, then Emberthrowers; Trance Song on the biggest group of
//     enemy followers in reach (TRANCE_MIN); Stinging Swarm on enemies
//     fighting her warriors, or on a lodge full of enemy Kin; Earthshake,
//     Ember Rain and Whirlwind on clusters of CLUSTER_MIN enemy buildings;
//     Sea's Hunger on HUNGER_MIN enemy buildings near water; Sky Spear on an
//     enemy building; Spirit Bolt on the biggest cluster of enemy units.
//   - Fairness: never with any of her own buildings in the area, never with
//     as many of her own units as enemies (a spell on buildings: none of hers).
//   - At home (homeSpells): Sinking Mire in front of an enemy wave coming in;
//     Night Raptor and Trance Song (TRANCE_HOME_MIN) on enemies near home;
//     Level Ground when there is no room left to build; Call of Kin on groups
//     of Wanderers (CALL_GROUP). Land Bridge when water cuts the army off
//     from its target.
//
//   Fog of war (stage 10)
//   - It sees only what its tribe sees (fog.ts visibleTo): enemy units,
//     Wanderers included, only on ground in sight; enemy buildings as its
//     tribe last saw them (the fog memory). Targets, spells and the reaction
//     to the enemy army all use that. Spells only go on explored ground.
//   - Scouting: from SCOUT_START, while it knows no enemy building and has
//     SCOUT_MIN_KIN Kin, one Kin walks to the unexplored land farthest from
//     home; a scout stuck for SCOUT_STUCK_THINKS looks rules out unexplored
//     land within SCOUT_BAD cells of where it was going. Once something is
//     found it goes back to gathering. A lost scout is replaced after
//     SCOUT_RETRY.
//   - A wave with nothing known to attack searches (GOAL_SEARCH): it
//     attack-moves on the farthest unexplored land. Buildings out of sight
//     are attack-moved on (their door) rather than attacked.
//   - Bridging toward unexplored water: she walks to her own shore and casts
//     at the explored water nearest the target, a stretch at a time.
//   - The Spiritcaller remembers Wanderers she has seen; with none known she
//     walks a ring of PATROL_POINTS points PATROL_RADIUS cells out, every
//     PATROL_EVERY, to find them.
//   - Healing: below CALLER_RETREAT_HP per cent health she goes home (where
//     she heals fast) and stays until she is above CALLER_BACK_HP; late in
//     the match she no longer goes home.
//
//   Several enemies (stage 13)
//   - It plays any tribe slot (new RivalAI(tribeId, ...)). updateTarget picks
//     targetTribe each look: the tribe that hit its units or went for its
//     things most recently within ATTACK_MEMORY (3 minutes), else the nearest
//     it has found (a walk from home, a step onto water counting WATER_STEP),
//     lower id on ties; -1 while it has found no one. Held while a wave is out.
//     Late in a match of three or four tribes, a tribe down to FINISH_MAX
//     known buildings is finished off first.
//   - Waves (findGoal), Shade raids, balloon raids and Fire Mountain go for the
//     target tribe's things (any enemy's when none of its are known); fights
//     take on any enemy warrior in reach; spells try the target tribe's
//     things first, and every other tribe's units count as enemies in the
//     fairness rules. Scouting goes on until a building of every enemy tribe
//     standing is known.
//   - With three or four tribes: each AI thinks on its own tick of the
//     AI_THINK_TICKS (thinkPhase); a wave with nothing of its target known
//     looks round that tribe's home (SEARCH_RINGS); the late game's joiners
//     go in batches of LATE_JOIN_MIN. (Two-tribe play is as before there.)
//   - Any count of tribes: members idle on one spot while the wave goes for a
//     goal are walked there in parts (waypoint); a canoe wave ashore for
//     SEA_RAID_AFTER raids on its own; one that got no one aboard sends the
//     next waves on foot for SEA_RETRY.
//
// Gathering, building and moving into lodges are the Kin's own behaviour.

import type { Command, CommandPayload, PlayerId } from '../sim/commands';
import type { MatchState } from '../sim/state';
import { bfs } from '../sim/graph';
import { chord2 } from '../sim/topology';
import { isqrt } from '../sim/fixed';
import { MAX_CLIMB, nodeHeight } from '../sim/pathfind';
import {
  type Kin, type Lodge, type Vehicle, CANOE_SEATS, KIND_BALLOON, KIND_CANOE, VEH_IDLE, vehiclesOf, KIND_CIRCLE, KIND_KIN, KIND_LODGE, KIND_TREE, ROLE_CALLER, ROLE_EMBER, ROLE_KIN, ROLE_SHADE, ROLE_SPEAR, ROLE_TRUTH,
  ROLE_WANDERER, isRaptor as isRaptorUnit, kinOf,
} from '../sim/entities';
import { TREE_FULL } from '../sim/trees';
import {
  BT_BALLOON, BT_CAMPFIRE, BT_DOCK, BT_EMBER, BT_HUT, BT_SHADE, BT_SPEAR, BT_TOWER, BT_TRUTH, BUILDING_TYPES,
} from '../sim/buildings';
import {
  JOB_ATTACK, JOB_DANCE, JOB_FLEE, JOB_GATHER, JOB_MOVE, JOB_NONE, JOB_PRAY, JOB_TOWER, KIN_CARRYING, KIN_FIGHTING, KIN_HOME,
  KIN_IDLE, KIN_SABOTAGE, KIN_TOWER, stepsChord2, KIN_ABOARD, JOB_BOARD,
} from '../sim/kin';
import {
  SPOT_OK, SPOT_TERRITORY, type SpotContext, checkLodgeSpot, defaultFacing, footprintAt, levelJumpsAt, pierNode, lodgeById, spotContext,
} from '../sim/lodges';
import { LAND_CIRCLE, LAND_TOWER } from '../sim/territory';
import { BALLOON_WOOD, CANOE_MAX, CANOE_WOOD, vehicleById, vehicleCount, wrecked } from '../sim/vehicles';
import { MAX_NEIGHBOURS } from '../sim/graph';
import type { Tribe } from '../sim/kin';
import {
  MAX_HP, SECOND, SPELL_BOLT, SPELL_BRIDGE, SPELL_IDS, SPELL_RANGE, chargesOf, isActive,
} from '../sim/spirit';
import * as SP from '../sim/spells';
import {
  SPELLS, SPELL_LEVEL, SPELL_MIRE, SPELL_MOUNTAIN, SPELL_SHAKE, SPELL_SKY, SPELL_SWARM, SPELL_WARD, SPELL_WHIRL,
} from '../sim/spells';
import { spellUnlocked } from '../sim/spellbook';
import { isWarrior } from '../sim/combat';
import { explored, seesNode, visibleTo } from '../sim/fog';
import {
  DIFFICULTIES, DIFF_NORMAL, LATE_GAME, LATE_WAVE_EVERY, WAVE_MAX, type Difficulty, waveSize,
} from '../sim/difficulty';
import { CHANT_RANGE, EMBER_RANGE } from '../sim/units';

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
// --- stage 9b: the Campfire and the Kin's clubs
/** The Campfire comes once the tribe has this many finished huts. */
export const CAMPFIRE_HUTS = 6;
/** Kin dance once the tribe has DANCE_MIN_POP: DANCERS_MIN, one more every DANCE_POP_STEP Kin beyond, up to DANCERS_MAX. */
export const DANCE_MIN_POP = 8;
export const DANCE_POP_STEP = 4;
export const DANCERS_MIN = 2;
export const DANCERS_MAX = 4;
/** The last defence: with no warriors, an enemy warrior within this many cells of home... */
export const KIN_DEFEND_RANGE = 8;
/** ...is attacked by every Kin out and about within this many cells of home. */
export const KIN_DEFEND_REACH = 14;
export const GUARD_RADIUS = 12;
/** Building spots are looked for this far from home (cells). */
export const BUILD_RADIUS = 16;
/** Stage 10: valid building spots it weighs (nearest first) before taking the one needing the fewest levelling jumps. */
export const BUILD_CHOICES = 8;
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
/** Stage 10: Spearbearers of a big wave that escort her (GuardCaller). */
export const ESCORT_SIZE = 1;
/** She goes home below this share (per cent) of her health. */
export const CALLER_RETREAT_HP = 30;
/** A bolt is counted as hitting units this close to where it lands (tenths of a step; the blast is 2 steps). */
export const BOLT_COUNT_TENTHS = 22;
/**
 * How far (steps) the AI looks over land to decide whether water cuts the army off.
 * Stage 9c: the whole land mass (more steps than any walk on the planet). It was
 * 160, and on maps where the walk between villages winds past 160 steps (seed 30:
 * 167 to 176) every wave thought the water cut it off and turned back.
 */
export const REACH_STEPS = 4096;
/** A retreat ends when the group is home or after this long. */
export const RETREAT_MAX = 90 * SECOND;
// --- stage 8: the mixed army
/** Emberthrowers keep this many cells behind the front of the group. */
export const EMBER_BEHIND = 3;
/** Emberthrowers aim at a clump: an enemy warrior with at least this many enemy units within the splash. */
export const CLUMP_MIN = 3;
/** Reacting: with at least REACT_MIN enemy warriors seen, REACT_SHARE per cent of them Emberthrowers and Shades means
 * REACT_SHIFT per cent more Spearbearers; REACT_MASS per cent Spearbearers means that much more Emberthrowers. */
export const REACT_MIN = 4;
export const REACT_SHARE = 40;
export const REACT_MASS = 60;
export const REACT_SHIFT = 20;
/** Shades raid buildings at least this many cells from their tribe's Spirit Circle when there are any (outlying ones). */
export const RAID_OUTLYING = 8;

// --- stage 9: spells
/** Spirit Ward goes up once an enemy warrior is this close (cells) to the wave, on at least WARD_MIN of it. */
export const WARD_FIGHT = 9;
export const WARD_MIN = 3;
/** Stinging Swarm: on at least SWARM_MIN enemies with her warriors within SWARM_FIGHT cells, or a lodge with SWARM_LODGE_MIN Kin in. */
export const SWARM_MIN = 3;
export const SWARM_FIGHT = 5;
export const SWARM_LODGE_MIN = 3;
/** Whirlwind and Earthshake: on at least CLUSTER_MIN enemy buildings. */
export const CLUSTER_MIN = 3;
/** Whirlwind's reach, counted round its start (it wanders up to 5 cells), in tenths. */
export const WHIRL_COUNT_TENTHS = 55;
/** Fire Mountain: counted over its cone and the lava's first steps (tenths); at least MOUNTAIN_CLEAR cells from their circle. */
export const MOUNTAIN_COUNT_TENTHS = 60;
/** Stage 12 balance: Whirlwind also goes on this many enemy units within WHIRL_COUNT_TENTHS (with fewer of hers). */
export const WHIRL_UNITS = 6;
export const MOUNTAIN_CLEAR = 4;
/** ...and only when the target is at most this many cells beyond her range. */
export const MOUNTAIN_WALK = 10;
/** Sinking Mire: at least MIRE_MIN enemy warriors between MIRE_INNER and MIRE_WATCH cells of home. */
export const MIRE_MIN = 3;
export const MIRE_WATCH = 22;
export const MIRE_INNER = 7;
/** Level Ground: at least this far from home (cells), clear of the circle's ring. */
export const LEVEL_MIN = 7;
/**
 * Stage 12: enemy warriors in the field for Night Raptor, to cast it and
 * (Hard) to save for it rather than Fire Mountain: those it has seen out of
 * their buildings within the last FIELD_MEMORY (it can't see a whole army at once).
 */
export const RAPTOR_WARRIORS = 10;
export const FIELD_MEMORY = 60 * SECOND;
/** Stage 12: Mist Veil goes on a wave in its first VEIL_SETOUT after it leaves the gathering point, on spots with VEIL_MIN members not yet veiled. */
export const VEIL_SETOUT = 20 * SECOND;
export const VEIL_MIN = 3;
/** Stage 12: Trance Song on the biggest group of enemy followers in reach, of at least TRANCE_MIN (TRANCE_HOME_MIN at home). */
export const TRANCE_MIN = 3;
export const TRANCE_HOME_MIN = 5;
/** Stage 12: Sea's Hunger on HUNGER_MIN or more enemy buildings with water within HUNGER_WATER cells. */
export const HUNGER_MIN = 2;
export const HUNGER_WATER = 5;
/** Stage 12: Call of Kin on a group of CALL_GROUP Wanderers (on fewer only with every charge stored). */
export const CALL_GROUP = 2;

// --- stage 10: fog of war, scouting and healing
/** A scout (a Kin) sets out this long into the match when no enemy building is known. */
export const SCOUT_START = 10 * SECOND;
/** A scout is within this many cells of a waypoint when it moves on to the next. */
export const SCOUT_ARRIVE = 4;
/** A scout that hasn't moved for this many looks is stuck (water, cliffs): on to the next waypoint. */
export const SCOUT_STUCK_THINKS = 3;
/** A point the scout couldn't get to rules out unexplored land within this many cells of it. */
export const SCOUT_BAD = 8;
/** With no Wanderer seen near home, the Spiritcaller walks round PATROL_POINTS points PATROL_RADIUS cells out, every PATROL_EVERY. */
export const PATROL_POINTS = 6;
export const PATROL_RADIUS = 13;
export const PATROL_EVERY = 3 * 60 * SECOND;
/** A lost scout is replaced after this long. */
export const SCOUT_RETRY = 60 * SECOND;
/** Fewest Kin before one is sent scouting. */
export const SCOUT_MIN_KIN = 4;
/** The Spiritcaller goes home below CALLER_RETREAT_HP per cent of her health and back out above this. */
export const CALLER_BACK_HP = 80;

// --- stage 13: several enemies
/** A tribe that hit its units or went for its things within this long is the one it goes for (most recent first). */
export const ATTACK_MEMORY = 3 * 60 * SECOND;
/** In the walk to an enemy home, a step onto water counts this many (a bridge or a canoe crosses it). */
export const WATER_STEP = 2;
/** Late in a match of three or four tribes, a tribe with this many known buildings or fewer is finished off first. */
export const FINISH_MAX = 2;
/** Walking distances to the enemy homes are worked out again this often (bridges and sculpting change the land). */
export const WALK_EVERY = 60 * SECOND;

/** Stage 13: a wave with nothing of the target tribe known looks round its home: spots out of sight this long. */
export const HOME_RECHECK = 3 * 60 * SECOND;
/** ...the home, then rings of (radius cells, points) round it. */
export const SEARCH_RINGS: readonly (readonly [number, number])[] = [[8, 4], [16, 6], [24, 8], [32, 10]];
/** Stage 13 (three or four tribes): late in the match, those at home join the wave out in batches of at least this many. */
export const LATE_JOIN_MIN = 6;
/** A stuck member is sent this many steps along the walk to the goal first. */
export const WAYPOINT_STEPS = 24;
/** At most this many waypoint searches a look. */
export const WAYPOINT_SEARCHES = 4;
/** After a canoe wave in which no one got aboard, waves go on foot for this long. */
export const SEA_RETRY = 6 * 60 * SECOND;
/** A wave landed by canoe raids on its own this long after it lands (the next wave can then go). */
export const SEA_RAID_AFTER = 4 * 60 * SECOND;

/** A wave's goal while it searches for the enemy (goalNode is then searchNode). */
export const GOAL_SEARCH = -2;

export const PHASE_HOME = 0;
export const PHASE_GATHER = 1;
export const PHASE_ATTACK = 2;
export const PHASE_RETREAT = 3;
/** Stage 11b: a wave by canoe boarding at the Dock, then on the water. */
export const PHASE_EMBARK = 4;
export const PHASE_SAIL = 5;
export const PHASE_NAMES = ['home', 'gathering', 'attacking', 'retreating', 'embarking', 'sailing'] as const;

// --- Stage 11b: canoes and balloons
/** A target whose walk is more than this many times the straight line (or that can't be walked to) is gone for by water. */
export const SEA_DETOUR = 3;
/** How far from home (steps) it looks for a shore for the Dock, and how many shore points it tries. */
export const DOCK_SEARCH = 40;
export const DOCK_TRIES = 80;
/** Water within this many cells of the target counts as reaching it (the Dock's water must). */
export const SEA_REACH = 8;
/** After a failed look for a Dock spot, it waits this long before looking again (and builds as usual meanwhile). */
export const DOCK_RETRY = 2 * 60 * SECOND;
/** A canoe within this many cells of its Dock is at home (ready for a wave). */
export const DOCK_NEAR = 12;
/** Most time to board, and to sail and land, before the wave goes on without the stragglers. */
export const EMBARK_WAIT = 60 * SECOND;
export const SAIL_WAIT = 150 * SECOND;
/** Hard: the Balloon Lodge after this many waves; balloons it keeps; raiders a balloon takes. */
export const BALLOON_AFTER_WAVES = 3;
export const BALLOONS_WANTED = 2;
export const RAID_MIN = 2;
export const RAID_MAX = 4;
/** Most time a raid waits to board, and to find a landing. */
export const RAID_BOARD_WAIT = 30 * SECOND;
export const RAID_FLY_WAIT = 120 * SECOND;
/** A balloon within this many cells of its lodge is at home. */
export const BALLOON_NEAR = 8;
/**
 * Stage 14a, claiming land: towers it puts up away from home (more than
 * LAND_CIRCLE + OUTPOST_GAP cells out) to build round, at most MAX_OUTPOSTS
 * (MAX_OUTPOSTS_CRAMPED when there is no room left at home).
 */
export const OUTPOST_GAP = 2;
export const MAX_OUTPOSTS = 2;
export const MAX_OUTPOSTS_CRAMPED = 4;
/** How far (steps from home) it looks for an outpost's spot, and how near home at least. */
export const OUTPOST_SEARCH = 28;
export const OUTPOST_MIN = LAND_CIRCLE + 1;
/** Fewer grown trees than this within FOREST_NEAR cells of home: it claims a forest farther out. */
export const FOREST_LOW = 12;
export const FOREST_NEAR = 12;
/** Finished huts before it goes for a far forest. */
export const FOREST_HUTS = 4;
/** Ticks between looks for an outpost spot that found none. */
export const OUTPOST_RETRY = 60 * SECOND;

export interface RivalOptions {
  /** Difficulty index (difficulty.ts). Default Normal. */
  difficulty?: number;
  /** Whether it attacks (stage 7). Default true. */
  attacks?: boolean;
}

/** What a spell would catch at a spot, as the AI counts it. */
export interface AreaCount { enemies: number; own: number; enemyLodges: number; ownLodges: number }
const NO_COUNT: AreaCount = { enemies: 0, own: 0, enemyLodges: 0, ownLodges: 0 };
/** One spell order the AI gave (for tests and the debug HUD). */
export interface SpellOrder extends AreaCount { tick: number; spell: number; node: number; singer?: boolean }
/**
 * Stage 10: an enemy building as the AI knows it: from its tribe's memory of
 * last-seen buildings (fog.ts), so as it was when last seen. What can't be
 * seen from outside (who is inside) only while it is in sight.
 */
export interface KnownLodge { id: number; node: number; door: number; tribe: number; built: number; fire: number; occupants: number; inSight: boolean }
/** What the AI sees for spells: units up and about (own without the Spiritcaller), standing buildings, and the enemy's it knows. */
interface Sight { enemies: Kin[]; own: Kin[]; enemyLodges: KnownLodge[]; ownLodges: Lodge[] }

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

/** Lodge types for each trained role, Spearbearer to Shade. */
const ROLE_LODGES = [BT_SPEAR, BT_EMBER, BT_TRUTH, BT_SHADE] as const;
const ARMY_ROLES = [ROLE_SPEAR, ROLE_EMBER, ROLE_TRUTH, ROLE_SHADE] as const;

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
  /** Stage 8: Shades sent on their own to sabotage outlying buildings. */
  raiders: number[] = [];
  /** Stage 8: the share of each kind it trains now (the difficulty's mix, shifted by what the enemy fields). */
  mix: number[] = [];
  /** Targets the group couldn't get to (cleared each wave), and each member's last spot and target. */
  unreachable = new Set<number>();
  /** Stage 11: enemy Spirit Circles it has had in sight while it knew of nothing else (findGoal). */
  circlesSeen = new Set<number>();
  private last = new Map<number, { node: number; target: number; still: number; hp: number }>();
  /** Stage 13: members with nothing to do, where they stood and for how many looks (sent part of the way when stuck). */
  private idleAt = new Map<number, { node: number; goal: number; n: number; via: boolean }>();
  /** Spells the AI has ordered, with what it counted at the target (for tests and the debug HUD). */
  spellOrders: SpellOrder[] = [];
  /** Stage 9: tier 3 spells cast since the last wave set out. */
  tier3 = 0;
  /** Stage 9: the last look found no spot for the building it wants (she levels ground). */
  noRoom = false;
  /** Stage 9: the wave a Fire Mountain was last called for (-1: none). */
  mountainWave = -1;
  /** Stage 9b: times it has sent its Kin to fight (the last defence; for the balance sweep). */
  kinDefences = 0;
  /** Stage 10: the Spearbearers escorting the Spiritcaller on this wave (GuardCaller). */
  escort: number[] = [];
  /** Stage 10: the scout (a Kin's id, -1 for none), the waypoint it is heading for, and how long it has stood still. */
  scout = -1;
  /** Stage 10: the point the scout is walking to (-1: none yet), and points it couldn't get to. */
  scoutTarget = -1;
  private scoutBad: number[] = [];
  private scoutLast = { node: -1, still: 0 };
  /** Stage 10: where a wave with nothing found yet goes looking (GOAL_SEARCH). */
  searchNode = -1;
  /** Stage 10: our shore of the last crossing bridgeTarget found (-1: none). */
  private bridgeFrom = -1;
  /** Stage 10: the Spiritcaller's walk round home looking for Wanderers (step -1: not walking; when it last ended). */
  private patrolStep = -1;
  private patrolAt = -1;
  private patrolLast = { node: -1, still: 0 };
  private ring: number[] | null = null;
  /** Stage 10: tick the last scout set out or was lost (-1: never). */
  scoutAt = -1;
  /** Stage 10: times it has sent a scout (for tests and the sweep). */
  scouts = 0;
  /** Stage 10: where it last saw each Wanderer (by id), for the Spiritcaller to go and win them. */
  wanderers = new Map<number, number>();
  /** Stage 10: the Spiritcaller is resting at home (below CALLER_RETREAT_HP until above CALLER_BACK_HP). */
  callerHome = false;
  /** Times the Spiritcaller was sent home to heal (for tests and the sweep). */
  callerRetreats = 0;
  private knownCache: { tick: number; tribe: number; match: MatchState | null; list: KnownLodge[] } = { tick: -1, tribe: -1, match: null, list: [] };
  /** Stage 11b: whether the target (or the place it looks for one) is best gone for by water, and for which node and when it was worked out. */
  sea = false;
  private seaNode = -1;
  private seaAt = -1;
  /** Stage 11b: the tick the last look for a Dock spot failed (-1: none). */
  private noDockAt = -1;
  /** Stage 14a: the tick the last look for an outpost spot failed (-1: none). */
  private noOutpostAt = -1;
  /** Stage 14a: outpost towers it has placed (for tests and the sweep). */
  outposts = 0;
  /** Stage 14a: the tick it last placed one (-1: never); a lost one is put up again only after OUTPOST_RETRY. */
  private outpostAt = -1;
  /** Stage 14a: the Dock spot a claiming tower was put up for: the Dock goes there once the land is its own. */
  private dockPlan: { face: number; i: number; j: number; facing: number } | null = null;
  /** Stage 11b: this wave goes by canoe, in these canoes. */
  bySea = false;
  boats: number[] = [];
  /** Stage 11b: one passenger left in each canoe that has landed a wave, to sail it home (phase 0 out, 1 going home, 2 getting off). */
  rowers: { vehicle: number; unit: number; phase: number }[] = [];
  /** Stage 12: enemy warriors it has seen in the field (id: tick last seen), forgotten after FIELD_MEMORY. */
  fieldSeen = new Map<number, number>();
  /** Stage 12: the most it has counted there (for the sweep). */
  fieldPeak = 0;
  /** Stage 13: the tick a canoe wave last failed to board anyone (-1: never). */
  seaFailAt = -1;
  /** Stage 11b: waves sent by canoe (for tests and the sweep). */
  canoeWaves = 0;
  /** Stage 11b (Hard): the balloon raid under way, if any (phase 0 boarding, 1 flying to land). */
  raid: { vehicle: number; units: number[]; target: number; phase: number; tick: number; tries: number; drop: number } | null = null;
  /** Stage 11b: balloon raids that landed (for tests and the sweep). */
  balloonRaids = 0;
  /**
   * Stage 13: the tribe it goes for (-1: none found yet): the one that
   * attacked it most recently within ATTACK_MEMORY, else the nearest it has
   * found (walking distance from home, water steps counting double). Late in a
   * match of three or four tribes a tribe down to FINISH_MAX known buildings
   * comes first. Held while a wave is out.
   */
  targetTribe = -1;
  /** Stage 13: per tribe id, the last tick that tribe hit its units or went for its things (-1: never). */
  attackedAt: number[] = [];
  /** Stage 13: per tribe id, whether it has found that tribe (a building, a unit or its circle seen, or attacked by it). */
  found: boolean[] = [];
  /** Stage 13: per tribe id, the walk from home to that tribe's home (steps, a step onto water counting WATER_STEP), and when worked out. */
  walk: number[] = [];
  private walkAt = -1;
  /** Stage 13: the spots round each enemy home a wave searches (by tribe id), and when it last had each in sight. */
  private searchSpots = new Map<number, number[]>();
  private lookedAt = new Map<number, number>();
  /** Stage 13: the tick of its last look (hits since then are new). */
  private lastLook = -1;

  constructor(readonly player: PlayerId, opts: RivalOptions = {}) {
    this.diff = DIFFICULTIES[opts.difficulty ?? DIFF_NORMAL] ?? DIFFICULTIES[DIFF_NORMAL]!;
    this.attacks = opts.attacks ?? true;
    this.mix = [...this.diff.mix];
  }

  /** Whether the AI thinks on this tick. */
  due(m: MatchState): boolean {
    return m.tick % AI_THINK_TICKS === this.thinkPhase(m.tribes.length);
  }

  /**
   * Stage 13: the tick in each AI_THINK_TICKS it thinks on. With three or
   * four tribes each AI has its own (tribe id times AI_THINK_TICKS / n), so
   * their looks don't all land on one tick; with two, 0 as before.
   */
  thinkPhase(tribes: number): number {
    return tribes > 2 ? Math.floor((this.player % tribes) * AI_THINK_TICKS / tribes) : 0;
  }

  /** Tick the next wave is due (stage 8: every LATE_WAVE_EVERY once the match passes LATE_GAME). */
  nextWaveAt(): number {
    const due = this.diff.firstWave + this.waves * this.diff.waveEvery;
    if (due <= LATE_GAME) return due;
    return Math.max(LATE_GAME, this.launchedAt + LATE_WAVE_EVERY);
  }

  /** Whether the match has dragged on into the late game (whole army, no holding back). */
  late(m: MatchState): boolean {
    return m.tick >= LATE_GAME;
  }

  /** The commands for this tick's look at the match (empty when it isn't due). */
  think(m: MatchState): Command[] {
    if (!this.due(m)) return [];
    const tribe = m.tribes.find((t) => t.player === this.player);
    if (!tribe || tribe.defeated >= 0 || m.result.endTick >= 0) return [];
    const out: CommandPayload[] = [];
    const tick = m.tick + COMMAND_LEAD;
    this.updateTarget(m, tribe.id, tribe.homeNode);
    if (this.diff.spells.includes(SP.SPELL_RAPTOR)) this.seeEnemyArmy(m, tribe.id);

    const units: Kin[] = [];
    const lodges: Lodge[] = [];
    for (const e of m.entities.list) {
      if (e.dead) continue;
      if (e.kind === KIND_KIN && e.tribe === tribe.id && isActive(e)) units.push(e);
      else if (e.kind === KIND_LODGE && e.tribe === tribe.id && !e.wreck) lodges.push(e);
    }
    const kin = units.filter((k) => k.role === ROLE_KIN);
    const army = units.filter(isWarrior);
    const huts = lodges.filter((l) => l.btype === BT_HUT);
    const builtHuts = huts.filter((l) => l.built).length;
    const site = lodges.some((l) => !l.built);

    // Build: one site at a time. Lost buildings are rebuilt by the same rules.
    // (Stage 10: and only with Kin left to build it; a tribe with none would
    // otherwise put a fresh site down each time the last was wrecked.)
    // Stage 11b: whether the target is across water (or a long way round).
    this.seaCheck(m, tribe.id, tribe.homeNode);
    if (!site && kin.length > 0) {
      // Stage 14a: everything but a tower or Campfire must go on its own land;
      // to build somewhere new it puts up a tower there first (an outpost),
      // and builds there once the tower is finished.
      const ctx = spotContext(m);
      const outposts = lodges.filter((l) => l.btype === BT_TOWER && this.isOutpost(m, tribe.homeNode, l));
      let want = this.nextBuilding(lodges.filter((l) => !outposts.includes(l)), huts.length, builtHuts);
      // Stage 11b: the Dock (Normal and Hard) or the Balloon Lodge (Hard) first, when wanted.
      const yard = this.boatyard(m, lodges);
      let dock: { face: number; i: number; j: number; facing: number } | null = null;
      let claim: { face: number; i: number; j: number; facing: number } | null = null;
      const towerCost = BUILDING_TYPES[BT_TOWER]!.cost;
      const dockCost = BUILDING_TYPES[BT_DOCK]!.cost;
      if (lodges.some((l) => l.btype === BT_DOCK)) this.dockPlan = null;
      if (this.dockPlan && tribe.wood >= dockCost) {
        // (The Dock it claimed a shore for, once the tower there is finished,
        // whatever the sea check says by then. Anything but the land in the
        // way: the plan is dropped and it looks again.)
        const p = this.dockPlan;
        const r = checkLodgeSpot(m, p.face, p.i, p.j, p.facing, BT_DOCK, tribe.id, ctx);
        if (r === SPOT_OK) { dock = p; want = BT_DOCK; }
        else if (r !== SPOT_TERRITORY) this.dockPlan = null;
      }
      if (dock) {
        // (the planned Dock)
      } else if (yard === BT_DOCK && tribe.wood >= dockCost) {
        dock = this.dockSpot(m, tribe.homeNode, this.seaNode, tribe.id, ctx, true);
        if (dock) want = BT_DOCK;
        else {
          // (A coast it can use outside its land: a tower by it first.)
          const far = outposts.length < MAX_OUTPOSTS_CRAMPED ? this.dockSpot(m, tribe.homeNode, this.seaNode, tribe.id, ctx, false) : null;
          if (far && this.outpostReady(m)) claim = this.claimNear(m, tribe.id, far, ctx);
          if (claim) this.dockPlan = far;
          else this.noDockAt = m.tick;
        }
      } else if (yard === BT_BALLOON) want = BT_BALLOON;
      const forestLow = builtHuts >= FOREST_HUTS && this.forestLow(m, tribe.homeNode);
      if (claim) {
        if (tribe.wood >= towerCost) this.placeOutpost(m, claim, out);
      } else if (want >= 0 && tribe.wood >= BUILDING_TYPES[want]!.cost) {
        const spot = dock ?? this.buildSpot(m, tribe.homeNode, tribe.id, want, ctx, forestLow ? outposts : []);
        if (spot) out.push({ type: 'PlaceBuilding', building: BUILDING_TYPES[want]!.name, ...spot });
        else if (outposts.length < MAX_OUTPOSTS_CRAMPED && this.outpostReady(m)) {
          // No room left on its land: it claims more (the nearest open ground, by trees if it can).
          const at = this.outpostSpot(m, tribe.id, tribe.homeNode, ctx);
          if (at) this.placeOutpost(m, at, out);
        }
        // Stage 9: out of flat land, the Spiritcaller levels some.
        this.noRoom = !spot;
      } else if (forestLow && outposts.length < MAX_OUTPOSTS && this.outpostReady(m) && !outposts.some((l) => this.nearForest(m, l.node))
        && tribe.wood >= towerCost + BUILDING_TYPES[BT_HUT]!.cost) {
        // The trees near home are running out: a tower by a forest farther out, to build and gather round.
        const at = this.outpostSpot(m, tribe.id, tribe.homeNode, ctx);
        if (at) this.placeOutpost(m, at, out);
      }
    }

    // Train: one at a time per unit lodge, toward the army mix.
    this.react(m, tribe.id);
    const groupSet = new Set([...this.group, ...this.raiders, ...this.escort, ...this.boatCrew()]);
    const atHome = army.filter((k) => !groupSet.has(k.id));
    const wantArmy = this.attacks ? (this.late(m) ? WAVE_MAX : HOME_GUARD + waveSize(this.diff, this.waves)) : MAX_SPEARS;
    const counts = [0, 0, 0, 0];
    for (const k of atHome) counts[ARMY_ROLES.indexOf(k.role as (typeof ARMY_ROLES)[number])]!++;
    let total = atHome.length;
    for (const l of lodges) {
      const r = ROLE_LODGES.indexOf(l.btype as (typeof ROLE_LODGES)[number]);
      if (r >= 0) { counts[r]! += l.queue; total += l.queue; }
    }
    const free = lodges.filter((l) => l.built && l.queue === 0 && ROLE_LODGES.includes(l.btype as (typeof ROLE_LODGES)[number]));
    // (Stage 9b: the dancers aren't counted among the workers kept back.)
    const dancing = kin.filter((k) => k.job === JOB_DANCE).length;
    while (free.length > 0 && kin.length - dancing > TRAIN_MIN_POP && total < wantArmy) {
      // The kind furthest below its share whose lodge is free.
      let pick = -1, bestGap = -0x7fffffff;
      for (let r = 0; r < 4; r++) {
        if (this.mix[r]! <= 0 || !free.some((l) => l.btype === ROLE_LODGES[r])) continue;
        const gap = this.mix[r]! * (total + 1) - counts[r]! * 100;
        if (gap > bestGap) { bestGap = gap; pick = r; }
      }
      if (pick < 0) break;
      const l = free.find((x) => x.btype === ROLE_LODGES[pick])!;
      // (Stage 14a: training costs no wood; the wood is kept for buildings, boats and balloons.)
      out.push({ type: 'Train', building: l.id, count: 1 });
      free.splice(free.indexOf(l), 1);
      counts[pick]!++;
      total++;
    }
    // Stage 11b: canoes at the Dock, balloons at the Balloon Lodge.
    this.buildBoats(m, tribe.id, lodges, tribe.wood, out);

    // Stage 9b: the last defence, Kin with clubs, when there are no warriors at all.
    const defending = army.length === 0 ? this.kinDefence(m, tribe.id, tribe.homeNode, kin, out) : new Set<number>();
    // Stage 10: a scout looks for the enemy while no building of theirs is known.
    this.scoutOrders(m, tribe.id, tribe.homeNode, kin, defending, out);
    if (this.scout >= 0) defending.add(this.scout);

    // Prayer.
    const prayers = kin.filter((k) => k.job === JOB_PRAY);
    const praying = prayers.length;
    const idleKin = kin.filter((k) => k.state === KIN_IDLE && k.job === JOB_NONE && !k.carrying && !defending.has(k.id));
    if (praying > 0 && kin.length < PRAY_MIN_POP) {
      // Too few Kin: the prayers go back to work, gathering at the tree nearest home.
      const tree = this.nearestTree(m, tribe.homeNode);
      if (tree >= 0) out.push({ type: 'GatherTree', units: prayers.map((k) => k.id), tree });
    } else if (praying < PRAYERS && kin.length >= PRAY_MIN_POP) {
      const pick = idleKin.splice(0, PRAYERS - praying).map((k) => k.id);
      if (pick.length > 0) out.push({ type: 'Pray', units: pick });
    }

    // Stage 9b: dancing at the Campfire.
    const fire = lodges.find((l) => l.btype === BT_CAMPFIRE && l.built);
    if (fire) {
      const dancers = kin.filter((k) => k.job === JOB_DANCE);
      const want = kin.length < DANCE_MIN_POP ? 0
        : Math.min(DANCERS_MAX, DANCERS_MIN + Math.floor((kin.length - DANCE_MIN_POP) / DANCE_POP_STEP));
      if (dancers.length > want) {
        // Too many for the tribe's size: the newest go back to gathering.
        const tree = this.nearestTree(m, tribe.homeNode);
        const back = dancers.slice().sort((x, y) => y.id - x.id).slice(0, dancers.length - want).map((k) => k.id);
        if (tree >= 0) out.push({ type: 'GatherTree', units: back, tree });
      } else if (dancers.length < want) {
        const pick = idleKin.splice(0, want - dancers.length).map((k) => k.id);
        if (pick.length > 0) out.push({ type: 'Dance', units: pick, campfire: fire.id });
      }
    }

    // The tower by home: kept manned (an Emberthrower if one is home, else a Spearbearer).
    // (Stage 14a: not its outposts, away from home.)
    const towers = lodges.filter((l) => l.btype === BT_TOWER && l.built && !this.isOutpost(m, tribe.homeNode, l));
    const climbing = new Set(atHome.filter((k) => k.job === JOB_TOWER).map((k) => k.site));
    const posted = new Set<number>();
    for (const t of towers) {
      if (t.garrison >= 0 || climbing.has(t.id)) continue;
      const pool = atHome.filter((k) => k.state !== KIN_TOWER && k.job !== JOB_TOWER && !posted.has(k.id));
      const who = pool.find((k) => k.role === ROLE_EMBER) ?? pool.find((k) => k.role === ROLE_SPEAR);
      if (who) {
        posted.add(who.id);
        out.push({ type: 'EnterTower', units: [who.id], tower: t.id });
      }
    }

    // Waves.
    const home = atHome.filter((k) => k.state !== KIN_TOWER && k.job !== JOB_TOWER && !posted.has(k.id));
    if (this.attacks) this.waveOrders(m, tribe.id, tribe.homeNode, home, out);
    // Stage 11b: canoes sailed home by their rowers, and (Hard) balloon raids.
    this.rowerOrders(m, tribe.id, out);
    if (this.attacks) this.balloonOrders(m, tribe.id, home.filter((k) => !this.group.includes(k.id)), out);

    // The Spiritcaller: with the wave, or converting Wanderers near home.
    // Stage 10: below CALLER_RETREAT_HP she goes home to heal, and stays
    // there until she is above CALLER_BACK_HP.
    const caller = units.find((k) => k.role === ROLE_CALLER);
    this.seeWanderers(m, tribe.id);
    if (caller) {
      const max = MAX_HP[ROLE_CALLER]!;
      if (this.late(m)) this.callerHome = false;
      else if (!this.callerHome && caller.hp * 100 < max * CALLER_RETREAT_HP) {
        this.callerHome = true;
        this.callerRetreats++;
      } else if (this.callerHome && caller.hp * 100 > max * CALLER_BACK_HP) this.callerHome = false;
    }
    if (caller && (!caller.spell || this.callerHome)) {
      const hurt = this.callerHome;
      const away = this.withCaller && (this.phase === PHASE_GATHER || this.phase === PHASE_ATTACK);
      if (away && !hurt) this.callerOrders(m, tribe.id, 0, caller, out);
      else if (hurt) {
        if (chord2(m.graph.topo, caller.node, tribe.homeNode) > stepsChord2(m.graph, 30) && caller.jobNode !== tribe.homeNode) {
          out.push({ type: 'MoveUnits', units: [caller.id], ...gridOf(m, tribe.homeNode) });
        }
      } else if (!this.homeSpells(m, tribe.id, 0, caller, out)) this.convertOrders(m, tribe.homeNode, caller, out);
    }

    // Stage 12: what to charge, now the wave, the Wanderers and the building plans are up to date.
    this.chargingPlan(m, tribe, out);

    // Warriors at home (not in the group, the raid or the tower) go and guard it.
    const inWave = new Set([...this.group, ...this.raiders, ...this.escort, ...this.boatCrew()]);
    const idle = home.filter((k) => !inWave.has(k.id) && k.guard !== GUARD_RADIUS && k.target < 0 && k.job !== JOB_TOWER)
      .map((k) => k.id);
    if (idle.length > 0) out.push({ type: 'Guard', units: idle, ...gridOf(m, tribe.homeNode), radius: GUARD_RADIUS });

    return out.map((c) => ({ ...c, tick, player: this.player }) as Command);
  }

  /**
   * The next building it wants (or -1): the Campfire once it has
   * CAMPFIRE_HUTS finished huts (stage 9b); otherwise huts first, then the Spear Lodge, the
   * Ember Lodge, the Truthsinger Lodge (Normal and Hard), the tower by home,
   * the Shade Lodge (Hard), and a second Spear Lodge, with huts between, up
   * to MAX_LODGES huts. Lodges for kinds its mix doesn't use are skipped.
   */
  nextBuilding(lodges: readonly Lodge[], huts: number, builtHuts = 0): number {
    const has = (bt: number) => lodges.filter((l) => l.btype === bt).length;
    // Stage 9b: the Campfire, once there are CAMPFIRE_HUTS finished huts (it is cheap).
    if (builtHuts >= CAMPFIRE_HUTS && has(BT_CAMPFIRE) === 0) return BT_CAMPFIRE;
    const uses = (r: number) => this.mix[r]! > 0 || this.diff.mix[r]! > 0;
    const steps: [number, number][] = [
      [SPEAR_AFTER_LODGES, BT_SPEAR], [SPEAR_AFTER_LODGES + 1, BT_EMBER], [SPEAR_AFTER_LODGES + 2, BT_TRUTH],
      [SPEAR_AFTER_LODGES + 2, BT_TOWER], [SPEAR_AFTER_LODGES + 3, BT_SHADE],
    ];
    for (const [needHuts, bt] of steps) {
      if (huts < needHuts) return BT_HUT;
      const r = ROLE_LODGES.indexOf(bt as (typeof ROLE_LODGES)[number]);
      if (r >= 0 && !uses(r)) continue;
      if (bt === BT_TOWER && !this.attacks) continue;
      if (has(bt) === 0) return bt;
    }
    if (this.attacks && huts >= SECOND_SPEAR_HUTS && has(BT_SPEAR) < 2) return BT_SPEAR;
    return huts < MAX_LODGES ? BT_HUT : -1;
  }

  /**
   * Shifts the mix toward what beats the enemy's army: more Spearbearers
   * against many Emberthrowers or Shades, more Emberthrowers against massed
   * Spearbearers. Hidden Shades aren't counted (it can't see them).
   */
  react(m: MatchState, tribe: number): void {
    const seen = [0, 0, 0, 0];
    let all = 0;
    for (const e of m.entities.list) {
      if (e.kind !== KIND_KIN || e.dead || e.tribe < 0 || e.tribe === tribe || !isWarrior(e) || !isActive(e)) continue;
      if (!visibleTo(m, tribe, e)) continue;
      seen[ARMY_ROLES.indexOf(e.role as (typeof ARMY_ROLES)[number])]!++;
      all++;
    }
    const mix = [...this.diff.mix];
    const shift = (to: number, by: number) => {
      // Taken evenly from the other kinds it uses.
      let left = by;
      for (let r = 0; r < 4 && left > 0; r++) {
        if (r === to) continue;
        const take = Math.min(mix[r]!, Math.ceil(by / 3));
        mix[r]! -= take;
        left -= take;
      }
      mix[to]! += by - left;
    };
    if (all >= REACT_MIN && (seen[1]! + seen[3]!) * 100 >= all * REACT_SHARE) shift(0, REACT_SHIFT);
    else if (all >= REACT_MIN && seen[0]! * 100 >= all * REACT_MASS && this.diff.mix[1]! > 0) shift(1, REACT_SHIFT);
    this.mix = mix;
  }

  /**
   * Stage 9b, the last defence (called only when the tribe has no warriors):
   * an enemy warrior it can see within KIN_DEFEND_RANGE cells of home is
   * attacked by every Kin out and about within KIN_DEFEND_REACH cells (not
   * those in a lodge, nor any already fighting). Returns the Kin it sent.
   */
  private kinDefence(m: MatchState, tribe: number, home: number, kin: readonly Kin[], out: CommandPayload[]): Set<number> {
    const topo = m.graph.topo;
    const range2 = stepsChord2(m.graph, KIN_DEFEND_RANGE * 10);
    let foe = -1, foeD = 0;
    for (const e of m.entities.list) {
      if (e.kind !== KIND_KIN || e.dead || e.tribe < 0 || e.tribe === tribe || !isWarrior(e) || !isActive(e)) continue;
      if (e.state === KIN_TOWER || !visibleTo(m, tribe, e)) continue;
      const d = chord2(topo, home, e.node);
      if (d <= range2 && (foe < 0 || d < foeD)) { foe = e.id; foeD = d; }
    }
    const sent = new Set<number>();
    if (foe < 0) return sent;
    const reach2 = stepsChord2(m.graph, KIN_DEFEND_REACH * 10);
    for (const k of kin) {
      if (k.state === KIN_HOME || k.job === JOB_ATTACK || chord2(topo, home, k.node) > reach2) continue;
      sent.add(k.id);
    }
    if (sent.size > 0) {
      out.push({ type: 'Attack', units: [...sent], target: foe });
      this.kinDefences++;
    }
    return sent;
  }

  // --- stage 13: which tribe it goes for

  /**
   * Stage 13: notes who has attacked it since its last look and which
   * tribes it has found, then picks the target tribe (targetTribe): the one
   * that attacked it most recently within ATTACK_MEMORY (ties: the nearer,
   * then the lower id), else the nearest found (walking distance from home,
   * lower id on ties), else -1. While a wave is out the target is held
   * (unless that tribe is beaten), so the wave and the alert agree.
   * Reads only the match (and its own memory), so every copy of it agrees.
   */
  updateTarget(m: MatchState, tribe: number, home: number): void {
    const n = m.tribes.length;
    while (this.attackedAt.length < n) { this.attackedAt.push(-1); this.found.push(false); this.walk.push(-1); }
    const enemy = (t: number) => t >= 0 && t < n && t !== tribe;
    // Hits on its units since the last look (the unit keeps the tribe that last hurt it), and
    // enemy units going for its units or buildings now.
    for (const k of kinOf(m.entities)) {
      if (k.tribe === tribe) {
        if (enemy(k.hitBy) && k.hurtTick > this.lastLook && k.hurtTick <= m.tick) {
          if (k.hurtTick > this.attackedAt[k.hitBy]!) this.attackedAt[k.hitBy] = k.hurtTick;
        }
        continue;
      }
      if (k.dead || !enemy(k.tribe) || k.target < 0) continue;
      const t = m.entities.byId.get(k.target);
      if (t && !t.dead && (t.kind === KIND_KIN || t.kind === KIND_LODGE) && t.tribe === tribe) this.attackedAt[k.tribe] = m.tick;
    }
    this.lastLook = m.tick;
    // Found: a building known, a unit (not a Wanderer) in sight, its circle explored, or it attacked.
    for (const l of this.known(m, tribe)) if (enemy(l.tribe)) this.found[l.tribe] = true;
    for (let t = 0; t < n; t++) if (this.attackedAt[t]! >= 0) this.found[t] = true;
    for (const e of m.entities.list) {
      if (e.dead || (e.kind !== KIND_KIN && e.kind !== KIND_CIRCLE) || !enemy(e.tribe) || this.found[e.tribe]) continue;
      if (e.kind === KIND_KIN) {
        if (e.role !== ROLE_WANDERER && isActive(e) && e.state !== KIN_HOME && e.state !== KIN_TOWER && visibleTo(m, tribe, e)) this.found[e.tribe] = true;
      } else if (e.kind === KIND_CIRCLE && (!m.fogOn || explored(m, tribe, e.node))) this.found[e.tribe] = true;
    }
    if (this.walkAt < 0 || m.tick - this.walkAt >= WALK_EVERY) this.walkHomes(m, tribe, home);
    const alive = (t: number) => enemy(t) && m.tribes[t]!.defeated < 0;
    // Held while a wave is out.
    if (this.phase !== PHASE_HOME && alive(this.targetTribe)) return;
    const nearer = (a: number, b: number) => this.walk[a]! < this.walk[b]! || (this.walk[a] === this.walk[b] && a < b);
    let best = -1;
    // Late in the match (three or four tribes), first a tribe down to FINISH_MAX known
    // buildings or fewer (the fewest, then the nearest): finish it off before the rest.
    if (n > 2 && this.late(m)) {
      const count = new Array<number>(n).fill(0);
      for (const l of this.known(m, tribe)) if (enemy(l.tribe)) count[l.tribe]!++;
      for (let t = 0; t < n; t++) {
        if (!alive(t) || !this.found[t] || count[t]! > FINISH_MAX) continue;
        if (best < 0 || count[t]! < count[best]! || (count[t] === count[best] && nearer(t, best))) best = t;
      }
      if (best >= 0) { this.targetTribe = best; return; }
    }
    for (let t = 0; t < n; t++) {
      const at = this.attackedAt[t]!;
      if (!alive(t) || at < 0 || m.tick - at > ATTACK_MEMORY) continue;
      if (best < 0 || at > this.attackedAt[best]! || (at === this.attackedAt[best] && nearer(t, best))) best = t;
    }
    if (best < 0) {
      for (let t = 0; t < n; t++) if (alive(t) && this.found[t] && (best < 0 || nearer(t, best))) best = t;
    }
    this.targetTribe = best;
  }

  /**
   * Stage 13: the walk from home to each enemy home, in steps, a step onto
   * water counting WATER_STEP (a Land Bridge or a canoe takes it across; a
   * plain walk over land would call a home over a narrow strait as far off
   * as the far side of the planet). A search by cost buckets over the whole
   * planet (about 25 000 points), once every WALK_EVERY: cheap.
   */
  private walkHomes(m: MatchState, tribe: number, home: number): void {
    const n = m.tribes.length;
    const g = m.graph;
    const at = new Map<number, number>();
    for (let t = 0; t < n; t++) if (t !== tribe) { this.walk[t] = -1; at.set(m.tribes[t]!.homeNode, t); }
    let left = at.size;
    const dist = new Int32Array(g.topo.uniqueCount).fill(-1);
    const buckets: number[][] = [[home]];
    dist[home] = 0;
    for (let d = 0; d < buckets.length && left > 0; d++) {
      const b = buckets[d];
      if (!b) continue;
      for (const u of b) {
        if (dist[u] !== d) continue;
        const t = at.get(u);
        if (t !== undefined && this.walk[t]! < 0) { this.walk[t] = d; left--; }
        const base = u * MAX_NEIGHBOURS;
        for (let k = 0; k < g.count[u]!; k++) {
          const v = g.nbr[base + k]!;
          const dv = d + (land(m, v) ? 1 : WATER_STEP);
          if (dist[v] >= 0 && dist[v]! <= dv) continue;
          dist[v] = dv;
          (buckets[dv] ??= []).push(v);
        }
      }
    }
    this.walkAt = m.tick;
  }

  /** Stage 13: whether an enemy thing of tribe `t` belongs to the target tribe (any enemy while there is none). */
  private ofTarget(t: number): boolean {
    return this.targetTribe < 0 || t === this.targetTribe;
  }

  /** Stage 13: the target tribe's things first, then the rest (order kept within each). */
  private targetFirst<T extends { tribe: number }>(list: readonly T[]): T[] {
    if (this.targetTribe < 0) return list.slice();
    return [...list.filter((e) => e.tribe === this.targetTribe), ...list.filter((e) => e.tribe !== this.targetTribe)];
  }

  // --- waves

  private waveOrders(m: MatchState, tribe: number, home: number, atHome0: Kin[], out: CommandPayload[]): void {
    const late = this.late(m);
    // Shades don't march with the wave: once the first wave is out they raid on their own.
    if (this.waves > 0 || late) {
      for (const k of atHome0) if (k.role === ROLE_SHADE && !this.raiders.includes(k.id)) this.raiders.push(k.id);
    }
    this.raidOrders(m, tribe, out);
    const atHome = atHome0.filter((k) => !this.raiders.includes(k.id));
    const alive = this.members(m, tribe, this.group);
    this.group = alive.map((k) => k.id);
    this.escort = this.members(m, tribe, this.escort).map((k) => k.id);
    if (this.phase !== PHASE_HOME && alive.length === 0) {
      this.endWave(m.tick);
      return;
    }
    const topo = m.graph.topo;
    // Late in the match everyone at home joins the wave that's out.
    // (Stage 11b: not after a wave that went by water.)
    // (Stage 13: with three or four tribes, in batches of LATE_JOIN_MIN: the walk to a far
    // tribe is long, and one at a time they were picked off on the way.)
    const joinMin = m.tribes.length > 2 ? LATE_JOIN_MIN : 1;
    if (late && !this.bySea && (this.phase === PHASE_GATHER || this.phase === PHASE_ATTACK) && atHome.length >= joinMin) {
      const join = atHome.map((k) => k.id);
      this.group = [...this.group, ...join].sort((x, y) => x - y);
      this.groupStart += join.length;
      const to = this.phase === PHASE_GATHER ? this.gather : this.goalNode(m, this.goal);
      if (to >= 0) out.push({ type: 'AttackMove', units: join, ...gridOf(m, to) });
    }
    switch (this.phase) {
      case PHASE_HOME: {
        const due = this.nextWaveAt();
        if (m.tick < due) return;
        // Not before the economy is going: WAVE_MIN_HUTS finished huts.
        let huts = 0;
        for (const e of m.entities.list) if (e.kind === KIND_LODGE && e.tribe === tribe && e.btype === BT_HUT && e.built && !e.wreck) huts++;
        if (huts < WAVE_MIN_HUTS && !late) return;
        // Late: the whole army goes, as soon as there is anyone.
        const need = late ? 1 : waveSize(this.diff, this.waves);
        const spare = atHome.length - (late ? 0 : HOME_GUARD);
        const waited = m.tick >= due + WAVE_WAIT;
        if (spare < need && !(waited && spare * 2 >= need)) return;
        const goal = this.pickGoal(m, tribe, home, true);
        if (goal === -1) return;
        // Stage 11b: across water (or a long way round), by canoe once there is a Dock.
        if (this.seaWave(m, tribe, home, goal, atHome, need, spare, late, waited, out)) return;
        // The newest go; the oldest stay as the guard.
        const go = late ? atHome : atHome.slice().sort((x, y) => y.id - x.id).slice(0, Math.min(need, spare));
        this.group = go.map((k) => k.id).sort((x, y) => x - y);
        this.unreachable.clear();
        this.last.clear();
        this.idleAt.clear();
        this.groupStart = this.group.length;
        this.goal = goal;
        this.gather = this.gatherPoint(m, home, this.goalNode(m, goal));
        const across = !this.reachable(m, home, this.goalNode(m, goal));
        this.withCaller = this.diff.spells.length > 0 && (this.groupStart >= CALLER_WAVE_MIN || across || late);
        // Stage 10: her escort, the oldest Spearbearers of a big wave (CALLER_WAVE_MIN or more).
        this.escort = [];
        if (this.withCaller && this.group.length >= CALLER_WAVE_MIN) {
          const spears = go.filter((k) => k.role === ROLE_SPEAR).sort((x, y) => x.id - y.id);
          this.escort = spears.slice(0, Math.max(0, Math.min(ESCORT_SIZE, this.group.length - 1))).map((k) => k.id);
          if (this.escort.length > 0) {
            const esc = new Set(this.escort);
            this.group = this.group.filter((id) => !esc.has(id));
            this.groupStart = this.group.length;
            out.push({ type: 'GuardCaller', units: this.escort });
          }
        }
        this.phase = PHASE_GATHER;
        this.phaseTick = m.tick;
        this.launchedAt = m.tick;
        this.waves++;
        this.tier3 = 0;
        out.push({ type: 'MoveUnits', units: this.group, ...gridOf(m, this.gather) });
        return;
      }
      case PHASE_GATHER: {
        const near = stepsChord2(m.graph, 30);
        const there = alive.every((k) => chord2(topo, k.node, this.gather) <= near);
        if (!there && m.tick - this.phaseTick < GATHER_WAIT) return;
        this.phase = PHASE_ATTACK;
        this.phaseTick = m.tick;
        const goal = this.pickGoal(m, tribe, home, true);
        if (goal !== -1) this.goal = goal;
        out.push({ type: 'AttackMove', units: this.group, ...gridOf(m, this.goalNode(m, this.goal)) });
        return;
      }
      case PHASE_EMBARK:
      case PHASE_SAIL:
        this.seaOrders(m, alive, out);
        return;
      case PHASE_ATTACK: {
        if (this.bySea) {
          // Stage 13: after SEA_RAID_AFTER ashore the landed wave raids on its own (as the
          // Shades do) and the next wave can go: a few survivors stuck far off used to keep
          // the wave "out" for the rest of the match, with the army idle at home.
          // (Any still aboard then, their canoe stuck, are put off where it is.)
          if (m.tick - this.phaseTick >= SEA_RAID_AFTER) {
            for (const id of this.boats) {
              const v = vehicleById(m, id);
              if (v && !wrecked(v) && alive.some((k) => k.state === KIN_ABOARD && k.vehicle === id)) out.push({ type: 'Unload', vehicle: id });
            }
            for (const k of alive) if (!this.raiders.includes(k.id)) this.raiders.push(k.id);
            this.endWave(m.tick);
            return;
          }
          // Stage 11b: landed by canoe, there is no going back: they fight on (those still aboard land first).
          const ashore = alive.filter((k) => k.state !== KIN_ABOARD);
          if (ashore.length > 0) this.fightOrders(m, tribe, home, ashore, out);
          return;
        }
        // (Late in the match it never falls back.)
        if (!late && alive.length * 100 <= this.groupStart * (100 - RETREAT_LOSS)) {
          this.phase = PHASE_RETREAT;
          this.phaseTick = m.tick;
          out.push({ type: 'MoveUnits', units: this.group, ...gridOf(m, home) });
          return;
        }
        const goalNode = this.goalNode(m, this.goal);
        this.cut = goalNode >= 0 && !this.reachable(m, alive[0]!.node, goalNode);
        if (this.cut && !this.canBridge(m, tribe)) {
          // Cut off by water with no one to bridge it: this wave can't get there.
          this.phase = PHASE_RETREAT;
          this.phaseTick = m.tick;
          out.push({ type: 'MoveUnits', units: this.group, ...gridOf(m, home) });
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

  /** The units of `ids` still alive, active and still ours (a converted one leaves). */
  private members(m: MatchState, tribe: number, ids: readonly number[]): Kin[] {
    return ids
      .map((id) => m.entities.byId.get(id))
      .filter((e): e is Kin => !!e && e.kind === KIND_KIN && !e.dead && e.tribe === tribe && (isActive(e) || e.state === KIN_ABOARD));
  }

  /** Shades: each without work goes to sabotage the enemy building farthest out from its Spirit Circle. */
  private raidOrders(m: MatchState, tribe: number, out: CommandPayload[]): void {
    const alive = this.members(m, tribe, this.raiders);
    this.raiders = alive.map((k) => k.id);
    // (Stage 11b: not those off on a balloon raid, nor any aboard.)
    const flying = new Set(this.raid?.units ?? []);
    const idle = alive.filter((k) => k.state !== KIN_SABOTAGE && k.state !== KIN_ABOARD && !flying.has(k.id)
      && (k.target < 0 || !m.entities.byId.get(k.target)));
    if (idle.length === 0) return;
    const topo = m.graph.topo;
    const far2 = stepsChord2(m.graph, RAID_OUTLYING * 10);
    let best: KnownLodge | null = null, bestD = -1, bestOut = false;
    // (Stage 10: only buildings it knows, as last seen. Stage 13: the target tribe's, if it knows any.)
    const known = this.known(m, tribe);
    const theirs = known.filter((e) => this.ofTarget(e.tribe));
    for (const e of theirs.length > 0 ? theirs : known) {
      if (e.fire > 0 || this.unreachable.has(e.id)) continue;
      const d = chord2(topo, m.tribes[e.tribe]!.homeNode, e.node);
      const isOut = d >= far2;
      if (bestOut && !isOut) continue;
      if (!best || (isOut && !bestOut) || d > bestD || (d === bestD && e.id < best.id)) {
        best = e; bestD = d; bestOut = isOut;
      }
    }
    if (!best) return;
    // Out of sight it walks there first (hidden), then sabotages what it finds.
    if (best.inSight) out.push({ type: 'Attack', units: idle.map((k) => k.id), target: best.id });
    else {
      const go = idle.filter((k) => k.jobNode !== best.door || k.job !== JOB_MOVE).map((k) => k.id);
      if (go.length > 0) out.push({ type: 'MoveUnits', units: go, ...gridOf(m, best.door) });
    }
  }

  private endWave(tick: number): void {
    this.phase = PHASE_HOME;
    this.phaseTick = tick;
    this.group = [];
    this.escort = [];
    this.groupStart = 0;
    this.withCaller = false;
    this.cut = false;
    this.bySea = false;
    this.boats = [];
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
    if (!this.diff.spells.includes(SPELL_BRIDGE) || !this.withCaller) return false;
    const t = m.tribes[tribe]!;
    const c = m.entities.byId.get(t.caller);
    return !!c && c.kind === KIND_KIN && !c.dead && c.hp * 100 >= MAX_HP[ROLE_CALLER]! * CALLER_RETREAT_HP;
  }

  /**
   * Orders in the fight, by kind. Spearbearers (and anyone else): enemy
   * warriors it can see, then buildings, then on to the goal. Emberthrowers:
   * clumps of enemies with none of ours near, then warriors, then buildings,
   * keeping EMBER_BEHIND cells behind the front Spearbearer. Truthsingers: the
   * biggest group of enemies in sight.
   */
  private fightOrders(m: MatchState, tribe: number, home: number, alive: Kin[], out: CommandPayload[]): void {
    const topo = m.graph.topo;
    // A member that hasn't moved for STUCK_THINKS looks while going for the same
    // target can't get there (water, or walled in): that target is dropped.
    // (Stage 8: only its own target counts, and only while that target isn't
    // losing health: someone in the group is getting at it.)
    for (const k of alive) {
      const want = k.target;
      const te = want >= 0 ? m.entities.byId.get(want) : undefined;
      const hp = te && (te.kind === KIND_KIN || te.kind === KIND_LODGE) ? te.hp : -1;
      const prev = this.last.get(k.id);
      const still = prev && want >= 0 && prev.node === k.node && prev.target === want && prev.hp === hp
        && k.state !== KIN_FIGHTING && k.guard <= 0 ? prev.still + 1 : 0;
      this.last.set(k.id, { node: k.node, target: want, still, hp });
      // (Not while she bridges the water: then they wait on the shore, nor for singers, who stand to chant.)
      if (still >= STUCK_THINKS && !this.cut && k.role !== ROLE_TRUTH) this.unreachable.add(want);
    }
    const r2 = stepsChord2(m.graph, ENGAGE_RANGE * 10);
    const emberR2 = stepsChord2(m.graph, (EMBER_RANGE + 2) * 10);
    const splash2 = stepsChord2(m.graph, 15);
    const warriors: Kin[] = [];
    const enemies: Kin[] = [];
    const own: Kin[] = [];
    // (Stage 10: enemy units it sees now, enemy buildings as it remembers them.)
    // (Stage 13: the target tribe's buildings, if it knows any; enemy units of any tribe.)
    const allBuildings = this.known(m, tribe).filter((b) => !this.unreachable.has(b.id));
    const targetBuildings = allBuildings.filter((b) => this.ofTarget(b.tribe));
    const buildings = targetBuildings.length > 0 ? targetBuildings : allBuildings;
    for (const e of m.entities.list) {
      if (e.dead) continue;
      if (e.kind === KIND_KIN && e.tribe === tribe && isActive(e)) own.push(e);
      if (this.unreachable.has(e.id)) continue;
      if (e.kind === KIND_KIN && e.tribe >= 0 && e.tribe !== tribe && isActive(e) && e.state !== KIN_TOWER
        && e.state !== KIN_HOME && visibleTo(m, tribe, e)) {
        enemies.push(e);
        if (isWarrior(e)) warriors.push(e);
      }
    }
    const nearest = <T extends { id: number; node: number }>(k: Kin, list: readonly T[], max2: number, ok: (e: T) => boolean = () => true) => {
      let best = -1, bestD = 0;
      for (const e of list) {
        const d = chord2(topo, k.node, e.node);
        if (d <= max2 && ok(e) && (best < 0 || d < bestD || (d === bestD && e.id < best))) { best = e.id; bestD = d; }
      }
      return best;
    };
    const count = (list: readonly Kin[], node: number, max2: number) => {
      let n = 0;
      for (const e of list) if (chord2(topo, node, e.node) <= max2) n++;
      return n;
    };
    // The front of the group: the Spearbearer nearest the goal.
    const goalNode = this.goalNode(m, this.goal);
    const lin = (a: number, b: number) => isqrt(chord2(topo, a, b));
    const cell = isqrt(stepsChord2(m.graph, 10));
    let front: Kin | null = null, frontD = 0;
    if (goalNode >= 0) {
      for (const k of alive) {
        if (k.role !== ROLE_SPEAR) continue;
        const d = lin(k.node, goalNode);
        if (!front || d < frontD) { front = k; frontD = d; }
      }
    }
    const orders = new Map<number, number[]>();
    const byId = new Map(buildings.map((b) => [b.id, b]));
    const toDoor = new Map<number, number[]>();
    const order = (target: number, k: Kin) => {
      if (k.target === target) return;
      // Stage 10: a building out of sight (as last seen) is walked to, fighting on the way.
      const b = byId.get(target);
      if (b && !b.inSight) {
        if (k.amove === b.door) return;
        const list = toDoor.get(b.door) ?? [];
        list.push(k.id);
        toDoor.set(b.door, list);
        return;
      }
      const list = orders.get(target) ?? [];
      list.push(k.id);
      orders.set(target, list);
    };
    const moving: number[] = [];
    const hold: number[] = [];
    const singerTo = new Map<number, number[]>();
    for (const k of alive) {
      const cur = k.target >= 0 && !this.unreachable.has(k.target) ? m.entities.byId.get(k.target) : undefined;
      const onWarrior = !!cur && cur.kind === KIND_KIN && isWarrior(cur) && isActive(cur) && visibleTo(m, tribe, cur);
      if (k.role === ROLE_TRUTH) {
        // To the biggest group of enemies in sight (she chants by herself once there).
        let best = -1, bestN = 0;
        const chant2 = stepsChord2(m.graph, CHANT_RANGE * 10);
        for (const e of enemies) {
          if (chord2(topo, k.node, e.node) > r2 * 2) continue;
          const n = count(enemies, e.node, chant2);
          if (n > bestN || (n === bestN && best >= 0 && e.id < best)) { best = e.node; bestN = n; }
        }
        if (best >= 0) {
          if (chord2(topo, k.node, best) > stepsChord2(m.graph, (CHANT_RANGE - 1) * 10)) {
            const list = singerTo.get(best) ?? [];
            list.push(k.id);
            singerTo.set(best, list);
          }
        } else if (front && lin(k.node, front.node) > 4 * cell) {
          const list = singerTo.get(front.node) ?? [];
          list.push(k.id);
          singerTo.set(front.node, list);
        } else if (k.target < 0 && k.amove < 0 && !front) moving.push(k.id);
        continue;
      }
      if (k.role === ROLE_EMBER) {
        // A clump: CLUMP_MIN enemies round one, none of ours.
        const clump = nearest(k, warriors, emberR2,
          (e) => count(enemies, e.node, splash2) >= CLUMP_MIN && count(own, e.node, splash2) === 0);
        if (clump >= 0) { order(clump, k); continue; }
        if (onWarrior) continue;
        const w = nearest(k, warriors, emberR2);
        if (w >= 0) { order(w, k); continue; }
        if (cur && cur.kind === KIND_LODGE && !cur.wreck) continue;
        // Keep behind the front.
        if (front && goalNode >= 0 && lin(k.node, goalNode) < frontD + EMBER_BEHIND * cell) {
          const b = nearest(k, buildings, emberR2);
          if (b >= 0) order(b, k);
          else if (k.guard <= 0) hold.push(k.id);
          continue;
        }
        const b = nearest(k, buildings, r2);
        if (b >= 0) { order(b, k); continue; }
        if ((k.target < 0 && k.amove < 0) || (k.target >= 0 && !cur)) moving.push(k.id);
        continue;
      }
      if (onWarrior) continue;
      let best = nearest(k, warriors, r2);
      if (best < 0 && !(cur && cur.kind === KIND_LODGE && !cur.wreck)) best = nearest(k, buildings, r2);
      if (best >= 0) order(best, k);
      else if ((k.target < 0 && k.amove < 0) || (k.target >= 0 && !cur)) moving.push(k.id);
    }
    for (const [target, units] of [...orders].sort((a, b) => a[0] - b[0])) out.push({ type: 'Attack', units, target });
    for (const [node, units] of [...toDoor].sort((a, b) => a[0] - b[0])) out.push({ type: 'AttackMove', units, ...gridOf(m, node) });
    for (const [node, units] of [...singerTo].sort((a, b) => a[0] - b[0])) out.push({ type: 'AttackMove', units, ...gridOf(m, node) });
    for (const id of hold) {
      const k = m.entities.byId.get(id) as Kin;
      out.push({ type: 'Guard', units: [id], ...gridOf(m, k.node), radius: EMBER_RANGE });
    }
    if (moving.length > 0) {
      const goal = this.pickGoal(m, tribe, home, true);
      if (goal === -1) {
        // Nothing left to fight (or look for): go home.
        this.phase = PHASE_RETREAT;
        this.phaseTick = m.tick;
        out.push({ type: 'MoveUnits', units: alive.map((k) => k.id), ...gridOf(m, home) });
        return;
      }
      this.goal = goal;
      const to = this.goalNode(m, goal);
      // Stage 13: members left with nothing to do on the same spot for STUCK_THINKS looks
      // (the walk there was too long to find in one go) are sent part of the way first, then
      // the next part each time they stop, until something to fight comes in reach.
      const stuck: number[] = [];
      for (const id of moving) {
        const k = m.entities.byId.get(id) as Kin;
        const p = this.idleAt.get(id);
        const via = !!p && p.via && p.goal === goal;
        const n = p && p.node === k.node && p.goal === goal ? p.n + 1 : 0;
        this.idleAt.set(id, { node: k.node, goal, n, via });
        // (One already walking the way there in parts goes on to the next part.)
        if (n >= STUCK_THINKS || via) stuck.push(id);
      }
      // (At most WAYPOINT_SEARCHES searches a look; members on one spot share one.)
      const ways = new Map<number, number>();
      const sent = new Map<number, number[]>();
      let dead = false;
      for (const id of stuck) {
        if (to < 0) break;
        const node = (m.entities.byId.get(id) as Kin).node;
        if (node === to) continue;
        if (!ways.has(node)) {
          if (ways.size >= WAYPOINT_SEARCHES) continue;
          ways.set(node, this.waypoint(m, node, to, WAYPOINT_STEPS));
        }
        const way = ways.get(node)!;
        if (way < 0) { dead = true; continue; }
        this.idleAt.set(id, { node, goal, n: 0, via: true });
        const list = sent.get(way) ?? [];
        list.push(id);
        sent.set(way, list);
      }
      // (No walk there at all from where one stands: the goal is given up.)
      if (dead && goal >= 0) this.unreachable.add(goal);
      for (const [way, units] of [...sent].sort((x, y) => x[0] - y[0])) out.push({ type: 'AttackMove', units, ...gridOf(m, way) });
      const rest = moving.filter((id) => ![...sent.values()].some((l) => l.includes(id)));
      if (rest.length > 0) out.push({ type: 'AttackMove', units: rest, ...gridOf(m, to) });
    }
  }

  /**
   * Stage 13: the point `steps` steps from `from` along a shortest walk to
   * `to` as units walk (land, round buildings, no climb past MAX_CLIMB), `to`
   * itself if nearer, or -1 if `to` can't be walked to from there. One
   * search from `to`; used only when a member is stuck.
   */
  waypoint(m: MatchState, from: number, to: number, steps: number): number {
    const g = m.graph;
    const depth = new Map<number, number>([[to, 0]]);
    let frontier = [to];
    for (let d = 1; frontier.length > 0 && !depth.has(from); d++) {
      const next: number[] = [];
      for (const u of frontier) {
        const hu = nodeHeight(g, m.heights, u);
        for (let k = 0; k < g.count[u]!; k++) {
          const v = g.nbr[u * MAX_NEIGHBOURS + k]!;
          if (depth.has(v) || (m.blocked[v] && v !== from)) continue;
          const hv = nodeHeight(g, m.heights, v);
          if (hv <= 0) continue;
          const diag = g.nbrDiag[u * MAX_NEIGHBOURS + k] === 1;
          if (Math.abs(hv - hu) > (diag ? (MAX_CLIMB * 14) / 10 : MAX_CLIMB)) continue;
          depth.set(v, d);
          next.push(v);
        }
      }
      frontier = next;
    }
    if (!depth.has(from)) return -1;
    let u = from;
    for (let s = 0; s < steps && u !== to; s++) {
      const du = depth.get(u)!;
      let next = -1;
      for (let k = 0; k < g.count[u]!; k++) {
        const v = g.nbr[u * MAX_NEIGHBOURS + k]!;
        const dv = depth.get(v);
        if (dv !== undefined && dv < du && (next < 0 || v < next)) next = v;
      }
      if (next < 0) break;
      u = next;
    }
    return u === from ? -1 : u;
  }

  /**
   * The enemy building nearest home that it knows of (lowest id on ties),
   * else the nearest enemy unit it can see, else (stage 10) an enemy Spirit
   * Circle it has found; -1 if none.
   */
  private pickGoal(m: MatchState, tribe: number, home: number, search = false): number {
    const found = this.findGoal(m, tribe, home);
    if (found >= 0 || !search || !m.fogOn) return found;
    // Stage 13 (three or four tribes): nothing of the target tribe known: the wave looks
    // round its home (the home, then SEARCH_RINGS of points out from it), each spot again
    // once out of sight for HOME_RECHECK, the longest unseen first. What a tribe builds
    // after its ground was explored is never on the unexplored land the search below
    // walks to, and a beaten-down tribe's last hut kept matches going for an hour.
    const t = this.targetTribe;
    if (m.tribes.length > 2 && t >= 0 && t !== tribe && m.tribes[t]!.defeated < 0) {
      let spots = this.searchSpots.get(t);
      if (!spots) {
        const h = m.tribes[t]!.homeNode;
        spots = [h];
        for (const [radius, count] of SEARCH_RINGS) spots.push(...ringAround(m, h, radius, count));
        this.searchSpots.set(t, spots);
      }
      let best = -1, bestAt = 0;
      for (const u of spots) {
        if (seesNode(m, tribe, u)) this.lookedAt.set(u, m.tick);
        const at = this.lookedAt.get(u) ?? -1;
        if (at >= 0 && m.tick - at < HOME_RECHECK) continue;
        if (best < 0 || at < bestAt) { best = u; bestAt = at; }
      }
      if (best >= 0) {
        this.searchNode = best;
        return GOAL_SEARCH;
      }
    }
    if (this.searchNode < 0 || explored(m, tribe, this.searchNode)) this.searchNode = this.farthestUnexplored(m, tribe, home, []);
    return this.searchNode >= 0 ? GOAL_SEARCH : -1;
  }

  /** Stage 13: findGoalOf for the target tribe, else for any enemy. */
  private findGoal(m: MatchState, tribe: number, home: number): number {
    if (this.targetTribe >= 0) {
      const g = this.findGoalOf(m, tribe, home, this.targetTribe);
      if (g >= 0) return g;
    }
    return this.findGoalOf(m, tribe, home, -1);
  }

  /** The goal (see pickGoal) among tribe `of`'s things (-1: any enemy's). */
  private findGoalOf(m: MatchState, tribe: number, home: number, of: number): number {
    const topo = m.graph.topo;
    const mine = (t: number) => of < 0 || t === of;
    let best = -1, bestD = 0;
    for (const e of this.known(m, tribe)) {
      if (this.unreachable.has(e.id) || !mine(e.tribe)) continue;
      const d = chord2(topo, home, e.node);
      if (best < 0 || d < bestD || (d === bestD && e.id < best)) { best = e.id; bestD = d; }
    }
    if (best >= 0) return best;
    for (const e of m.entities.list) {
      if (e.dead || this.unreachable.has(e.id)) continue;
      if (e.kind === KIND_KIN && e.tribe >= 0 && e.tribe !== tribe && mine(e.tribe) && e.role !== ROLE_WANDERER && isActive(e)
        && e.state !== KIN_HOME && e.state !== KIN_TOWER && visibleTo(m, tribe, e)) {
        const d = chord2(topo, home, e.node);
        if (best < 0 || d < bestD || (d === bestD && e.id < best)) { best = e.id; bestD = d; }
      }
    }
    if (best >= 0) return best;
    for (const e of m.entities.list) {
      if (e.kind !== KIND_CIRCLE || e.dead || e.tribe === tribe || !mine(e.tribe) || this.unreachable.has(e.id)) continue;
      if (m.tribes[e.tribe]?.defeated !== -1 || !explored(m, tribe, e.node)) continue;
      // Stage 11: a circle its units have had in sight, with nothing else of the enemy's
      // known, is done with: the wave searches the unexplored land for what is left
      // (a building out in the fog could keep a beaten tribe alive past the hour).
      if (seesNode(m, tribe, e.node)) this.circlesSeen.add(e.id);
      if (this.circlesSeen.has(e.id)) continue;
      const d = chord2(topo, home, e.node);
      if (best < 0 || d < bestD) { best = e.id; bestD = d; }
    }
    return best;
  }

  /** Where a goal is: a known building's door (as last seen), else the unit's or circle's node; -1 if gone. */
  private goalNode(m: MatchState, id: number): number {
    if (id === GOAL_SEARCH) return this.searchNode;
    const tribe = m.tribes.find((t) => t.player === this.player)?.id ?? -1;
    const b = this.known(m, tribe).find((e) => e.id === id);
    if (b) return b.door;
    const e = m.entities.byId.get(id);
    if (!e || e.kind === KIND_LODGE) return -1;
    return e.node;
  }

  /**
   * Stage 10: the enemy buildings its tribe knows of, as last seen (fog.ts's
   * memory; with fog off, every standing one). Burning wrecks are left out.
   */
  known(m: MatchState, tribe: number): KnownLodge[] {
    // (Worked out once a look: the memory only changes as the match steps.)
    if (this.knownCache.tick === m.tick && this.knownCache.tribe === tribe && this.knownCache.match === m) return this.knownCache.list;
    const list: KnownLodge[] = [];
    if (!m.fogOn) {
      for (const e of m.entities.list) {
        if (e.kind !== KIND_LODGE || e.dead || e.wreck || e.tribe < 0 || e.tribe === tribe) continue;
        list.push({ id: e.id, node: e.node, door: e.door, tribe: e.tribe, built: e.built, fire: e.fire, occupants: e.occupants, inSight: true });
      }
    } else {
      for (const e of m.memory[tribe] ?? []) {
        // (Stage 13: nor those of a tribe already beaten: all its buildings fell with it.)
        if (e.wreck || m.tribes[e.tribe]?.defeated !== -1) continue;
        const l = m.entities.byId.get(e.id);
        const inSight = !!l && l.kind === KIND_LODGE && !l.dead && visibleTo(m, tribe, l);
        list.push({
          id: e.id, node: e.node, door: e.door, tribe: e.tribe, built: e.built, fire: e.fire,
          occupants: inSight && l.kind === KIND_LODGE ? l.occupants : 0, inSight,
        });
      }
    }
    this.knownCache = { tick: m.tick, tribe, match: m, list };
    return list;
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

  /** With the wave: spells on the fight, a bridge over water, else follow the group. */
  private callerOrders(m: MatchState, tribe: number, mana: number, caller: Kin, out: CommandPayload[]): void {
    const topo = m.graph.topo;
    if (this.veilWave(m, tribe, caller, out)) return;
    if (this.spellAtFight(m, tribe, mana, caller, -1, out)) return;
    const goalNode = this.goalNode(m, this.goal);
    const building = m.effects.some((fx) => fx.tribe === tribe && fx.spell === SPELL_BRIDGE);
    if (this.phase === PHASE_ATTACK && this.cut && !building && goalNode >= 0 && this.may(m, tribe, SPELL_BRIDGE, mana)) {
      const bridge = this.bridgeTarget(m, caller.node, goalNode);
      if (bridge >= 0) {
        if (this.cast(m, SPELL_BRIDGE, bridge, NO_COUNT, out)) return;
        // Stage 10: the far shore isn't explored yet (spells need explored
        // ground): she goes to our shore of the crossing, bridges out over the
        // water as far toward it as she can see, and looks again from the end.
        const from = this.bridgeFrom;
        if (from >= 0 && chord2(topo, caller.node, from) > stepsChord2(m.graph, 20)) {
          out.push({ type: 'MoveUnits', units: [caller.id], ...gridOf(m, from) });
          return;
        }
        const part = this.seenWaterToward(m, tribe, bridge, caller.node, SPELL_RANGE[SPELL_BRIDGE]! - 2);
        if (part >= 0 && this.cast(m, SPELL_BRIDGE, part, NO_COUNT, out)) return;
        out.push({ type: 'MoveUnits', units: [caller.id], ...gridOf(m, bridge) });
        return;
      }
    }
    // Follow the group, a little behind its first member.
    const lead = this.members(m, tribe, this.group)[0];
    if (lead && chord2(topo, caller.node, lead.node) > stepsChord2(m.graph, 40)) {
      out.push({ type: 'MoveUnits', units: [caller.id], ...gridOf(m, lead.node) });
    }
  }

  /** Whether the difficulty and the tribe allow a spell now, and the mana is there (tier 3: one a wave on Normal). */
  may(m: MatchState, tribe: number, spell: number, mana: number): boolean {
    const t = m.tribes[tribe]!;
    void mana;
    // Stage 12: a stored charge, not mana, pays for a cast.
    if (!this.diff.spells.includes(spell) || !spellUnlocked(t, spell) || chargesOf(t, spell) < 1) return false;
    if (SPELLS[spell]!.tier === 3 && this.diff.tier3PerWave >= 0 && this.tier3 >= this.diff.tier3PerWave) return false;
    if (spell === SPELL_MOUNTAIN && this.mountainWave === this.waves) return false; // one a wave
    // (Stage 12: Fire Mountain charges on its own, so there is no saving mana for it.)
    return true;
  }

  /**
   * Stage 12: the spells it wants charging now, best first, at most
   * `diff.charging` and none full: those it needs now (Call of Kin with
   * Wanderers known, Land Bridge with a wave cut off by water or the target
   * across it, Level Ground with no room to build), then (Hard, from
   * `greatFrom`) one great spell, then its plan's spells for this stage of the
   * match, then the later stages' (so it keeps charging while it can). Only
   * spells of `diff.spells`. Saving for a great spell, it charges nothing
   * else but what it needs now.
   */
  chargeList(m: MatchState, t: Tribe): number[] {
    const d = this.diff;
    const want: number[] = [];
    let room = d.charging;
    const add = (sp: number) => {
      if (want.length >= room || want.includes(sp) || !d.spells.includes(sp)) return;
      if (!spellUnlocked(t, sp) || chargesOf(t, sp) >= SPELLS[sp]!.charges) return;
      want.push(sp);
    };
    if (this.wanderers.size > 0) add(SP.SPELL_CALL);
    if (this.cut || (this.sea && !this.bySea && this.withCaller)) add(SPELL_BRIDGE);
    if (this.noRoom) add(SPELL_LEVEL);
    const great = this.greatPick(m, t);
    if (great > 0) {
      // Saving: all the income not needed now goes to it.
      add(great);
      room = want.length;
    }
    let stage = 0;
    for (let k = 0; k < d.plan.length; k++) if (m.tick >= d.plan[k]!.from) stage = k;
    for (let k = stage; k < d.plan.length; k++) for (const sp of d.plan[k]!.spells) add(sp);
    for (let k = stage - 1; k >= 0; k--) for (const sp of d.plan[k]!.spells) add(sp);
    return want;
  }

  /**
   * Stage 12 (Hard): the great spell to save toward now (0: none): none
   * before `greatFrom` or while one is stored; the one it has started on, if
   * any; else Night Raptor if the enemy has RAPTOR_WARRIORS warriors in the
   * field (fieldArmy), Fire Mountain if not.
   */
  greatPick(m: MatchState, t: Tribe): number {
    const d = this.diff;
    if (d.great.length === 0 || d.greatFrom < 0 || m.tick < d.greatFrom) return 0;
    if (d.great.some((sp) => chargesOf(t, sp) > 0)) return 0;
    let best = 0;
    for (const sp of d.great) if (t.progress[sp]! > 0 && (best === 0 || t.progress[sp]! > t.progress[best]!)) best = sp;
    if (best > 0) return best;
    if (d.great.includes(SP.SPELL_RAPTOR) && this.fieldArmy() >= RAPTOR_WARRIORS) return SP.SPELL_RAPTOR;
    return d.great.includes(SPELL_MOUNTAIN) ? SPELL_MOUNTAIN : d.great[0]!;
  }

  /** Stage 12: notes the enemy warriors it can see out of their buildings (for Night Raptor), and forgets old sightings. */
  seeEnemyArmy(m: MatchState, tribe: number): void {
    for (const e of m.entities.list) {
      if (e.kind !== KIND_KIN || e.dead || e.tribe < 0 || e.tribe === tribe || !isWarrior(e) || !isActive(e)) continue;
      if (e.state === KIN_HOME || e.state === KIN_TOWER) continue;
      if (visibleTo(m, tribe, e)) this.fieldSeen.set(e.id, m.tick);
    }
    for (const [id, at] of [...this.fieldSeen]) if (m.tick - at > FIELD_MEMORY) this.fieldSeen.delete(id);
    if (this.fieldSeen.size > this.fieldPeak) this.fieldPeak = this.fieldSeen.size;
  }

  /** Stage 12: enemy warriors in the field, as far as it knows (seen within FIELD_MEMORY). */
  fieldArmy(): number {
    return this.fieldSeen.size;
  }

  /** Stage 12: turns charging on for chargeList's spells and off for the rest, ordering only what changes. */
  private chargingPlan(m: MatchState, t: Tribe, out: CommandPayload[]): void {
    const want = new Set(this.chargeList(m, t));
    for (let sp = 1; sp < SPELLS.length; sp++) {
      const on = want.has(sp);
      if (!!t.charging[sp] !== on) out.push({ type: 'SetCharging', spell: SPELL_IDS[sp]!, on });
    }
  }

  /** Orders a spell; false (and nothing ordered) if the ground there is unexplored (stage 10: the sim would refuse it). */
  private cast(m: MatchState, spell: number, node: number, c: AreaCount, out: CommandPayload[], singer = false): boolean {
    const tribe = m.tribes.find((t) => t.player === this.player);
    if (!tribe || !explored(m, tribe.id, node)) return false;
    this.spellOrders.push({ tick: m.tick, spell, node, ...c, ...(singer ? { singer } : {}) });
    if (SPELLS[spell]!.tier === 3) this.tier3++;
    if (spell === SPELL_MOUNTAIN) this.mountainWave = this.waves;
    out.push({ type: 'CastSpell', spell: SPELL_IDS[spell], ...gridOf(m, node) });
    return true;
  }

  /** Units and buildings the AI can see, for choosing where spells go. Own units leave out the Spiritcaller (she's immune). */
  private sight(m: MatchState, tribe: number): Sight {
    const enemies: Kin[] = [], own: Kin[] = [], ownLodges: Lodge[] = [];
    const enemyLodges = this.known(m, tribe);
    for (const e of m.entities.list) {
      if (e.dead) continue;
      if (e.kind === KIND_LODGE) {
        if (e.wreck) continue;
        if (e.tribe === tribe) ownLodges.push(e);
        continue;
      }
      if (e.kind !== KIND_KIN || !isActive(e) || e.state === KIN_HOME || e.state === KIN_TOWER || e.tribe < 0) continue;
      if (e.tribe === tribe) { if (e.role !== ROLE_CALLER) own.push(e); }
      else if (e.role !== ROLE_WANDERER && visibleTo(m, tribe, e)) enemies.push(e);
    }
    // (Stage 13: the target tribe's first, so spells pick its things where they can; counts are over every enemy.)
    return { enemies: this.targetFirst(enemies), own, enemyLodges: this.targetFirst(enemyLodges), ownLodges };
  }

  /**
   * What a spell at `node` would catch: enemy and own units within `tenths`,
   * enemy buildings within it, and own buildings within it plus 2 cells (a
   * building's footprint reaches about that far from its node).
   */
  countAt(m: MatchState, v: Sight, node: number, tenths: number): AreaCount {
    const topo = m.graph.topo;
    const r2 = stepsChord2(m.graph, tenths);
    const wide2 = stepsChord2(m.graph, tenths + 20);
    let enemies = 0, own = 0, enemyLodges = 0, ownLodges = 0;
    for (const e of v.enemies) if (chord2(topo, node, e.node) <= r2) enemies++;
    for (const e of v.own) if (chord2(topo, node, e.node) <= wide2) own++;
    for (const l of v.enemyLodges) if (chord2(topo, node, l.node) <= r2) enemyLodges++;
    for (const l of v.ownLodges) if (chord2(topo, node, l.node) <= wide2) ownLodges++;
    return { enemies, own, enemyLodges, ownLodges };
  }

  /**
   * Spells on a fight, from where she stands (within `nearHome` cells of home
   * if that isn't -1), in the order the header lists them (Fire Mountain,
   * Night Raptor, Spirit Ward, Sky Spear on Truthsingers and Emberthrowers,
   * Trance Song, Stinging Swarm, Earthshake, Ember Rain and Whirlwind on
   * clusters of buildings, Sea's Hunger, Sky Spear on a building, then Spirit
   * Bolt on the biggest cluster). Never where her own units would be as many as the enemies hit
   * (a spell on buildings: none of hers there at all), never on her own buildings.
   */
  private spellAtFight(m: MatchState, tribe: number, mana: number, caller: Kin, nearHome: number, out: CommandPayload[]): boolean {
    const topo = m.graph.topo;
    const v = this.sight(m, tribe);
    if (v.enemies.length === 0 && v.enemyLodges.length === 0) return false;
    const home = m.tribes[tribe]!.homeNode;
    const reach = (spell: number, u: number) => {
      if (chord2(topo, caller.node, u) > stepsChord2(m.graph, SPELL_RANGE[spell]! * 10)) return false;
      return nearHome < 0 || chord2(topo, home, u) <= stepsChord2(m.graph, nearHome * 10);
    };
    // A spell that hurts units: fewer of hers than enemies; one on buildings: none of hers.
    const fair = (c: AreaCount, onBuildings: boolean) =>
      c.ownLodges === 0 && (c.own < c.enemies || (onBuildings && c.own === 0));

    // Fire Mountain on the enemy's home (Hard, once a wave, when it's awake).
    if (nearHome < 0 && this.phase === PHASE_ATTACK && this.may(m, tribe, SPELL_MOUNTAIN, mana)) {
      const target = this.mountainTarget(m, tribe, v);
      // (Only when she is near: not a walk across the planet.)
      if (target >= 0 && chord2(topo, caller.node, target) <= stepsChord2(m.graph, (SPELL_RANGE[SPELL_MOUNTAIN]! + MOUNTAIN_WALK) * 10)) {
        const c = this.countAt(m, v, target, MOUNTAIN_COUNT_TENTHS);
        if (fair(c, true)) { if (this.cast(m, SPELL_MOUNTAIN, target, c, out)) return true; }
      }
    }
    // Stage 12: Night Raptor once the enemy has RAPTOR_WARRIORS warriors in the field.
    if (this.raptorAt(m, tribe, v, reach, out)) return true;
    // Spirit Ward on her wave about to meet the enemy (its dome on the most of them).
    if (nearHome < 0 && this.phase === PHASE_ATTACK && this.may(m, tribe, SPELL_WARD, mana)) {
      const group = this.members(m, tribe, this.group);
      const r2 = stepsChord2(m.graph, SP.WARD_RADIUS * 10);
      const fight2 = stepsChord2(m.graph, WARD_FIGHT * 10);
      const warded = group.filter((k) => k.ward > 0).length;
      const fighting = group.some((k) => v.enemies.some((e) => isWarrior(e) && chord2(topo, k.node, e.node) <= fight2));
      if (fighting && warded * 2 < group.length) {
        let best = -1, bestN = 0;
        for (const k of group) {
          if (!reach(SPELL_WARD, k.node)) continue;
          let n = 0;
          for (const o of group) if (o.ward === 0 && chord2(topo, k.node, o.node) <= r2) n++;
          if (n > bestN) { best = k.node; bestN = n; }
        }
        if (best >= 0 && bestN >= WARD_MIN) { if (this.cast(m, SPELL_WARD, best, { enemies: 0, own: bestN, enemyLodges: 0, ownLodges: 0 }, out)) return true; }
      }
    }
    // Sky Spear on Truthsingers, then Emberthrowers.
    if (this.may(m, tribe, SPELL_SKY, mana)) {
      for (const role of [ROLE_TRUTH, ROLE_EMBER]) {
        for (const e of v.enemies) {
          if (e.role !== role || !reach(SPELL_SKY, e.node)) continue;
          const c = this.countAt(m, v, e.node, SP.SKY_SPLASH_TENTHS);
          if (fair(c, false)) { if (this.cast(m, SPELL_SKY, e.node, c, out, role === ROLE_TRUTH)) return true; }
        }
      }
    }
    // Stage 12: Trance Song on the biggest group of enemy followers in reach.
    if (this.tranceAt(m, tribe, v, reach, TRANCE_MIN, out)) return true;
    // Stinging Swarm on enemies fighting her warriors, or on a lodge full of enemy Kin.
    if (this.may(m, tribe, SPELL_SWARM, mana)) {
      const near2 = stepsChord2(m.graph, SWARM_FIGHT * 10);
      let best = -1, bestC: AreaCount | null = null;
      for (const e of v.enemies) {
        if (!reach(SPELL_SWARM, e.node)) continue;
        if (!v.own.some((o) => isWarrior(o) && chord2(topo, o.node, e.node) <= near2)) continue;
        const c = this.countAt(m, v, e.node, SP.SWARM_RADIUS * 10);
        if (c.enemies >= SWARM_MIN && fair(c, false) && (!bestC || c.enemies - c.own > bestC.enemies - bestC.own)) { best = e.node; bestC = c; }
      }
      if (!bestC) {
        for (const l of v.enemyLodges) {
          if (!l.built || l.occupants < SWARM_LODGE_MIN || !reach(SPELL_SWARM, l.node)) continue;
          const c = this.countAt(m, v, l.node, SP.SWARM_RADIUS * 10);
          if (c.ownLodges === 0 && c.own <= c.enemies) { best = l.node; bestC = { ...c, enemies: c.enemies + l.occupants }; break; }
        }
      }
      if (bestC) { if (this.cast(m, SPELL_SWARM, best, bestC, out)) return true; }
    }
    // Stage 12 balance: Whirlwind also on a crowd of WHIRL_UNITS enemy units (its wander throws them about).
    if (this.may(m, tribe, SPELL_WHIRL, mana)) {
      let best = -1, bestC: AreaCount | null = null;
      for (const e of v.enemies) {
        if (!reach(SPELL_WHIRL, e.node)) continue;
        const c = this.countAt(m, v, e.node, WHIRL_COUNT_TENTHS);
        if (c.enemies >= WHIRL_UNITS && fair(c, false) && (!bestC || c.enemies - c.own > bestC.enemies - bestC.own)) { best = e.node; bestC = c; }
      }
      if (bestC) { if (this.cast(m, SPELL_WHIRL, best, bestC, out)) return true; }
    }
    // Earthshake, Ember Rain (stage 12) and Whirlwind on clusters of enemy buildings.
    const clusters = [[SPELL_SHAKE, SP.SHAKE_RADIUS * 10], [SP.SPELL_EMBER, (SP.EMBER_RADIUS + SP.EMBER_HIT_CELLS) * 10], [SPELL_WHIRL, WHIRL_COUNT_TENTHS]] as const;
    for (const [spell, tenths] of clusters) {
      if (!this.may(m, tribe, spell, mana)) continue;
      let best = -1, bestC: AreaCount | null = null;
      for (const l of v.enemyLodges) {
        if (!reach(spell, l.node)) continue;
        const c = this.countAt(m, v, l.node, tenths);
        if (c.enemyLodges >= CLUSTER_MIN && fair(c, true) && (!bestC || c.enemyLodges > bestC.enemyLodges)) { best = l.node; bestC = c; }
      }
      if (bestC) { if (this.cast(m, spell, best, bestC, out)) return true; }
    }
    // Stage 12: Sea's Hunger on enemy buildings near water.
    if (this.may(m, tribe, SP.SPELL_HUNGER, mana)) {
      const spot = this.hungerTarget(m, v, reach);
      if (spot && this.cast(m, SP.SPELL_HUNGER, spot.node, spot.c, out)) return true;
    }
    // Sky Spear on an enemy building (not already alight).
    if (this.may(m, tribe, SPELL_SKY, mana)) {
      for (const l of v.enemyLodges) {
        if (!l.built || l.fire > 0 || !reach(SPELL_SKY, l.node)) continue;
        const c = this.countAt(m, v, l.node, SP.SKY_SPLASH_TENTHS);
        if (fair(c, true)) { if (this.cast(m, SPELL_SKY, l.node, c, out)) return true; }
      }
    }
    // Spirit Bolt on the biggest cluster.
    if (this.may(m, tribe, SPELL_BOLT, mana)) {
      const bolt = this.boltTarget(m, tribe, caller, mana, nearHome);
      if (bolt) {
        this.spellOrders.push({ tick: m.tick, spell: SPELL_BOLT, enemyLodges: 0, ...bolt });
        out.push({ type: 'CastSpell', spell: SPELL_IDS[SPELL_BOLT], ...gridOf(m, bolt.node) });
        return true;
      }
    }
    return false;
  }

  /**
   * Stage 12: Night Raptor, once the enemy has RAPTOR_WARRIORS warriors in
   * the field (fieldArmy): on the enemy warrior in reach with the most
   * enemy warriors round it (the bird hunts from there). It hurts only
   * enemies, but she still keeps to the fairness rule for the area.
   */
  private raptorAt(m: MatchState, tribe: number, v: Sight, reach: (spell: number, u: number) => boolean, out: CommandPayload[]): boolean {
    if (!this.may(m, tribe, SP.SPELL_RAPTOR, 0) || this.fieldArmy() < RAPTOR_WARRIORS) return false;
    const warriors = v.enemies.filter(isWarrior);
    if (warriors.length === 0) return false;
    const topo = m.graph.topo;
    const near2 = stepsChord2(m.graph, 40);
    let best = -1, bestN = 0, bestC: AreaCount | null = null;
    for (const e of warriors) {
      if (!reach(SP.SPELL_RAPTOR, e.node)) continue;
      let n = 0;
      for (const o of warriors) if (chord2(topo, e.node, o.node) <= near2) n++;
      if (n <= bestN) continue;
      const c = this.countAt(m, v, e.node, 40);
      if (c.ownLodges === 0 && c.own < c.enemies) { best = e.node; bestN = n; bestC = c; }
    }
    return !!bestC && this.cast(m, SP.SPELL_RAPTOR, best, bestC, out);
  }

  /**
   * Stage 12: Trance Song on the enemy follower in reach with the most enemy
   * followers it could take round it (not Spiritcallers, not warded), at
   * least `min`, never with as many of hers there.
   */
  private tranceAt(m: MatchState, tribe: number, v: Sight, reach: (spell: number, u: number) => boolean, min: number, out: CommandPayload[]): boolean {
    if (!this.may(m, tribe, SP.SPELL_TRANCE, 0)) return false;
    const topo = m.graph.topo;
    const r2 = stepsChord2(m.graph, SP.TRANCE_RADIUS * 10);
    const takeable = v.enemies.filter((e) => e.role !== ROLE_CALLER && e.ward === 0 && e.song === 0 && !isRaptorUnit(e));
    let best = -1, bestC: AreaCount | null = null;
    for (const e of takeable) {
      if (!reach(SP.SPELL_TRANCE, e.node)) continue;
      let n = 0;
      for (const o of takeable) if (chord2(topo, e.node, o.node) <= r2) n++;
      if (n < min || (bestC && n <= bestC.enemies)) continue;
      const c = this.countAt(m, v, e.node, SP.TRANCE_RADIUS * 10);
      if (c.ownLodges === 0 && c.own < n) { best = e.node; bestC = { ...c, enemies: n }; }
    }
    return !!bestC && this.cast(m, SP.SPELL_TRANCE, best, bestC, out);
  }

  /**
   * Stage 12: Sea's Hunger's spot: the enemy building in reach, with water
   * within HUNGER_WATER cells, whose round area holds the most enemy
   * buildings (HUNGER_MIN or more), with none of hers and none of her units.
   */
  hungerTarget(m: MatchState, v: Sight, reach: (spell: number, u: number) => boolean): { node: number; c: AreaCount } | null {
    let best: { node: number; c: AreaCount } | null = null;
    for (const l of v.enemyLodges) {
      if (!reach(SP.SPELL_HUNGER, l.node) || m.locked[l.node]) continue;
      // (A building is wrecked if any of its footprint is in the area: counted a cell further out.)
      const c = this.countAt(m, v, l.node, (SP.HUNGER_RADIUS + 1) * 10);
      if (c.enemyLodges < HUNGER_MIN || c.ownLodges > 0 || c.own > 0 || (best && c.enemyLodges <= best.c.enemyLodges)) continue;
      let wet = false;
      bfs(m.graph, l.node, HUNGER_WATER, (u) => {
        if (!land(m, u)) wet = true;
        return !wet;
      });
      if (wet) best = { node: l.node, c };
    }
    return best;
  }

  /**
   * Stage 12: Mist Veil on a wave setting out: in its first VEIL_SETOUT
   * after leaving the gathering point (and before it meets enemy warriors),
   * on the member with the most unveiled members within VEIL_RADIUS
   * (VEIL_MIN or more). From home she casts it only if the spot is near.
   */
  private veilWave(m: MatchState, tribe: number, caller: Kin, out: CommandPayload[]): boolean {
    if (this.phase !== PHASE_ATTACK || this.bySea || m.tick - this.phaseTick > VEIL_SETOUT) return false;
    if (!this.may(m, tribe, SP.SPELL_VEIL, 0)) return false;
    const topo = m.graph.topo;
    const group = this.members(m, tribe, this.group);
    const v = this.sight(m, tribe);
    const fight2 = stepsChord2(m.graph, WARD_FIGHT * 10);
    if (group.some((k) => v.enemies.some((e) => isWarrior(e) && chord2(topo, k.node, e.node) <= fight2))) return false;
    const r2 = stepsChord2(m.graph, SP.VEIL_RADIUS * 10);
    const far2 = stepsChord2(m.graph, (SP.VEIL_RANGE + (this.withCaller ? 6 : 2)) * 10);
    let best = -1, bestN = 0;
    for (const k of group) {
      if (k.veil > 0 || chord2(topo, caller.node, k.node) > far2) continue;
      let n = 0;
      for (const o of group) if (o.veil === 0 && chord2(topo, k.node, o.node) <= r2) n++;
      if (n > bestN) { best = k.node; bestN = n; }
    }
    return best >= 0 && bestN >= VEIL_MIN && this.cast(m, SP.SPELL_VEIL, best, { enemies: 0, own: bestN, enemyLodges: 0, ownLodges: 0 }, out);
  }

  /** Fire Mountain's spot: the enemy building nearest their Spirit Circle but clear of it (its ground can't move). */
  private mountainTarget(m: MatchState, tribe: number, v: Sight): number {
    const topo = m.graph.topo;
    // (Stage 13: the target tribe's home.)
    const enemy = this.targetTribe >= 0 && this.targetTribe !== tribe && m.tribes[this.targetTribe]!.defeated < 0
      ? m.tribes[this.targetTribe]! : m.tribes.find((t) => t.id !== tribe && t.defeated < 0);
    if (!enemy) return -1;
    const clear2 = stepsChord2(m.graph, MOUNTAIN_CLEAR * 10);
    let best = -1, bestD = 0;
    for (const l of v.enemyLodges) {
      if (l.tribe !== enemy.id || m.locked[l.node]) continue;
      // (Stage 10: only on ground she has seen; a building glimpsed at its edge may stand on unexplored ground.)
      if (!explored(m, tribe, l.node)) continue;
      const d = chord2(topo, enemy.homeNode, l.node);
      if (d < clear2) continue;
      if (best < 0 || d < bestD) { best = l.node; bestD = d; }
    }
    return best;
  }

  /**
   * At home: Sinking Mire in front of an enemy wave heading for home, and
   * Level Ground when there's no flat spot left to build on. Returns true if
   * she was given an order.
   */
  private homeSpells(m: MatchState, tribe: number, mana: number, caller: Kin, out: CommandPayload[]): boolean {
    if (this.diff.spells.length === 0) return false;
    const topo = m.graph.topo;
    const home = m.tribes[tribe]!.homeNode;
    const v = this.sight(m, tribe);
    // An enemy wave coming: warriors within MIRE_WATCH cells of home but not yet in it.
    if (this.may(m, tribe, SPELL_MIRE, mana)) {
      const watch2 = stepsChord2(m.graph, MIRE_WATCH * 10);
      const inner2 = stepsChord2(m.graph, MIRE_INNER * 10);
      const coming = v.enemies.filter((e) => isWarrior(e) && chord2(topo, home, e.node) <= watch2 && chord2(topo, home, e.node) > inner2);
      if (coming.length >= MIRE_MIN && !m.effects.some((fx) => fx.tribe === tribe && fx.spell === SPELL_MIRE)) {
        // The leader (nearest home), and the point 2 cells on toward home.
        let lead = coming[0]!;
        for (const e of coming) if (chord2(topo, home, e.node) < chord2(topo, home, lead.node)) lead = e;
        let spot = lead.node, spotD = chord2(topo, home, lead.node);
        bfs(m.graph, lead.node, 2, (u) => {
          if (!land(m, u)) return false;
          const d = chord2(topo, home, u);
          if (d < spotD) { spot = u; spotD = d; }
          return true;
        });
        const c = this.countAt(m, v, spot, SP.MIRE_RADIUS * 10);
        if (c.ownLodges === 0 && c.own < c.enemies && chord2(topo, caller.node, spot) <= stepsChord2(m.graph, (SP.MIRE_RANGE + 6) * 10)) {
          if (this.cast(m, SPELL_MIRE, spot, c, out)) return true;
        }
      }
    }
    // Stage 12: enemies within MIRE_WATCH cells of home: Night Raptor (once the enemy has
    // RAPTOR_WARRIORS warriors in the field) and Trance Song on a big group (TRANCE_HOME_MIN).
    const watch2 = stepsChord2(m.graph, MIRE_WATCH * 10);
    const homeReach = (spell: number, u: number) =>
      chord2(topo, home, u) <= watch2 && chord2(topo, caller.node, u) <= stepsChord2(m.graph, (SPELL_RANGE[spell]! + 4) * 10);
    if (this.raptorAt(m, tribe, v, homeReach, out)) return true;
    if (this.tranceAt(m, tribe, v, homeReach, TRANCE_HOME_MIN, out)) return true;
    // (No other spells at home: as in stage 7, she fights with her waves. Casting at every
    // raid on home made attacks stall and matches run past an hour.)
    // No room to build: level the first empty patch of land.
    if (this.noRoom && this.may(m, tribe, SPELL_LEVEL, mana) && !m.effects.some((fx) => fx.tribe === tribe && fx.spell === SPELL_LEVEL)) {
      const spot = this.levelSpot(m, home, v);
      if (spot >= 0) {
        if (this.cast(m, SPELL_LEVEL, spot, this.countAt(m, v, spot, SP.LEVEL_RADIUS * 10), out)) return true;
      }
    }
    return false;
  }

  /** Where to level: a land point LEVEL_MIN to BUILD_RADIUS cells from home, nothing built or standing within reach, the bumpiest first. */
  private levelSpot(m: MatchState, home: number, v: Sight): number {
    const topo = m.graph.topo;
    const min2 = stepsChord2(m.graph, LEVEL_MIN * 10);
    const clear2 = stepsChord2(m.graph, (SP.LEVEL_RADIUS + 3) * 10);
    let best = -1, bestBump = 0;
    bfs(m.graph, home, BUILD_RADIUS, (u, d) => {
      if (!land(m, u)) return false;
      if (d % 2 !== 0 || chord2(topo, home, u) < min2 || m.locked[u]) return true;
      for (const l of [...v.ownLodges, ...v.enemyLodges]) if (chord2(topo, u, l.node) <= clear2) return true;
      const h0 = nodeHeight(m.graph, m.heights, u);
      if (h0 <= 0) return true;
      let bump = 0;
      for (let k = 0; k < m.graph.count[u]!; k++) bump += Math.abs(nodeHeight(m.graph, m.heights, m.graph.nbr[u * 8 + k]!) - h0);
      if (bump > bestBump) { best = u; bestBump = bump; }
      return true;
    });
    return best;
  }

  /**
   * Where to bolt: the enemy unit within range with the most enemies round it,
   * counting own units against it; never where it would hit as many own units
   * as enemies. Null if nowhere is worth it or the mana isn't there.
   */
  boltTarget(m: MatchState, tribe: number, caller: Kin, mana: number, nearHome = -1):
    { node: number; enemies: number; own: number; ownLodges: number; singer?: boolean } | null {
    void mana;
    if (!this.diff.spells.includes(SPELL_BOLT) || chargesOf(m.tribes[tribe]!, SPELL_BOLT) < 1) return null;
    const topo = m.graph.topo;
    const range2 = stepsChord2(m.graph, SPELL_RANGE[SPELL_BOLT]! * 10);
    const home2 = nearHome < 0 ? 0 : stepsChord2(m.graph, nearHome * 10);
    const home = m.tribes[tribe]!.homeNode;
    const hit2 = stepsChord2(m.graph, BOLT_COUNT_TENTHS);
    const enemies: Kin[] = [];
    const own: Kin[] = [];
    // Stage 12: the bolt damages and lights buildings, so none of hers within its reach plus a footprint.
    const ownLodges: Lodge[] = [];
    const lodge2 = stepsChord2(m.graph, BOLT_COUNT_TENTHS + 20);
    for (const e of m.entities.list) {
      if (e.kind === KIND_LODGE && !e.dead && !e.wreck && e.tribe === tribe) ownLodges.push(e);
      if (e.kind !== KIND_KIN || e.dead || !isActive(e) || e.state === KIN_HOME || e.state === KIN_TOWER || e.tribe < 0) continue;
      if (e.tribe === tribe) own.push(e);
      else if (e.role !== ROLE_WANDERER && visibleTo(m, tribe, e)) enemies.push(e);
    }
    let best: { node: number; enemies: number; own: number; ownLodges: number; singer?: boolean } | null = null;
    let bestScore = 0;
    // (Stage 13: with the wave, centred on the target tribe's units; at home, on anyone's.)
    const centres = nearHome < 0 ? enemies.filter((e) => this.ofTarget(e.tribe)) : enemies;
    for (const c of centres) {
      if (chord2(topo, caller.node, c.node) > range2) continue;
      if (nearHome >= 0 && chord2(topo, home, c.node) > home2) continue;
      if (ownLodges.some((l) => chord2(topo, c.node, l.node) <= lodge2)) continue;
      let ne = 0, no = 0;
      for (const e of enemies) if (chord2(topo, c.node, e.node) <= hit2) ne++;
      for (const e of own) if (chord2(topo, c.node, e.node) <= hit2) no++;
      if (no >= ne) continue;
      // Enemy Truthsingers first: they would take her warriors.
      const singer = c.role === ROLE_TRUTH;
      const score = ne * 2 - no * 3 + (singer ? 100 : 0);
      if (score > bestScore) { best = { node: c.node, enemies: ne, own: no, ownLodges: 0, ...(singer ? { singer } : {}) }; bestScore = score; }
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
    this.bridgeFrom = -1;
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
    this.bridgeFrom = bu;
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
    // (Stage 10: the Wanderers where it last saw them.)
    let best = -1, bestId = -1;
    let bestD = 0;
    for (const [id, node] of this.wanderers) {
      const d = chord2(m.graph.topo, home, node);
      if (d <= r2 && (best < 0 || d < bestD || (d === bestD && id < bestId))) { best = node; bestId = id; bestD = d; }
    }
    // Stage 12: Call of Kin from range on the biggest group of Wanderers (CALL_GROUP or more; any with every charge stored).
    if (this.callOfKin(m, home, caller, out)) return;
    if (best >= 0) {
      if (chord2(m.graph.topo, caller.node, best) > stepsChord2(m.graph, 20)) {
        out.push({ type: 'MoveUnits', units: [caller.id], ...gridOf(m, best) });
      }
    } else if (!this.patrol(m, home, caller, out) && chord2(m.graph.topo, caller.node, home) > stepsChord2(m.graph, 50)) {
      out.push({ type: 'MoveUnits', units: [caller.id], ...gridOf(m, home) });
    }
  }

  /**
   * Stage 12: Call of Kin on the Wanderers it knows of within CONVERT_RADIUS
   * of home or the spell's range of her: on the one with the most others
   * within CALL_RADIUS, if they are CALL_GROUP or more, or (every charge
   * stored) on any. Returns whether it cast.
   */
  callOfKin(m: MatchState, home: number, caller: Kin, out: CommandPayload[]): boolean {
    const t = m.tribes.find((tr) => tr.player === this.player);
    if (!t || !this.diff.spells.includes(SP.SPELL_CALL) || chargesOf(t, SP.SPELL_CALL) < 1) return false;
    const topo = m.graph.topo;
    const home2 = stepsChord2(m.graph, CONVERT_RADIUS * 10);
    const range2 = stepsChord2(m.graph, (SPELL_RANGE[SP.SPELL_CALL]! - 2) * 10);
    const ring2 = stepsChord2(m.graph, SP.CALL_RADIUS * 10);
    const known = [...this.wanderers].sort((a, b) => a[0] - b[0]);
    let best = -1, bestN = 0;
    for (const [, node] of known) {
      const d = chord2(topo, caller.node, node);
      if (d > range2 && chord2(topo, home, node) > home2) continue;
      let n = 0;
      for (const [, o] of known) if (chord2(topo, node, o) <= ring2) n++;
      // (Ties: the nearest to her.)
      if (n > bestN || (n === bestN && best >= 0 && d < chord2(topo, caller.node, best))) { best = node; bestN = n; }
    }
    const full = chargesOf(t, SP.SPELL_CALL) >= SPELLS[SP.SPELL_CALL]!.charges;
    if (best < 0 || (bestN < CALL_GROUP && !full)) return false;
    return this.cast(m, SP.SPELL_CALL, best, { enemies: bestN, own: 0, enemyLodges: 0, ownLodges: 0 }, out);
  }

  /**
   * Stage 10: with no Wanderer seen near home, the Spiritcaller walks once
   * round home (PATROL_POINTS points PATROL_RADIUS cells out) to look for
   * some, then again every PATROL_EVERY. Returns whether she was sent (or is on her way).
   */
  private patrol(m: MatchState, home: number, caller: Kin, out: CommandPayload[]): boolean {
    if (!m.fogOn) return false;
    if (this.patrolStep < 0) {
      if (this.patrolAt >= 0 && m.tick - this.patrolAt < PATROL_EVERY) return false;
      this.patrolStep = 0;
      this.patrolLast = { node: -1, still: 0 };
    }
    const ring = this.patrolRing(m, home);
    if (this.patrolStep >= ring.length) {
      this.patrolStep = -1;
      this.patrolAt = m.tick;
      return false;
    }
    const to = ring[this.patrolStep]!;
    const still = this.patrolLast.node === caller.node ? this.patrolLast.still + 1 : 0;
    this.patrolLast = { node: caller.node, still };
    if (chord2(m.graph.topo, caller.node, to) <= stepsChord2(m.graph, 30) || still >= SCOUT_STUCK_THINKS) {
      this.patrolStep++;
      this.patrolLast = { node: caller.node, still: 0 };
      if (this.patrolStep >= ring.length) return this.patrol(m, home, caller, out);
      out.push({ type: 'MoveUnits', units: [caller.id], ...gridOf(m, ring[this.patrolStep]!) });
    } else if (caller.job !== JOB_MOVE) {
      out.push({ type: 'MoveUnits', units: [caller.id], ...gridOf(m, to) });
    }
    return true;
  }

  /** PATROL_POINTS land points about PATROL_RADIUS cells from home, spread round it, in walking order. */
  private patrolRing(m: MatchState, home: number): number[] {
    if (!this.ring) this.ring = ringAround(m, home, PATROL_RADIUS, PATROL_POINTS);
    return this.ring;
  }


  // --- stage 10: what it has seen, and scouting

  /** The explored water point within `cells` of `from` nearest `to` (lowest id on ties), or -1. */
  private seenWaterToward(m: MatchState, tribe: number, to: number, from: number, cells: number): number {
    const topo = m.graph.topo;
    const r2 = stepsChord2(m.graph, cells * 10);
    let best = -1, bestD = 0;
    bfs(m.graph, from, cells * 2, (u) => {
      if (chord2(topo, from, u) > r2) return false;
      if (land(m, u) || !explored(m, tribe, u)) return true;
      const d = chord2(topo, u, to);
      if (best < 0 || d < bestD || (d === bestD && u < best)) { best = u; bestD = d; }
      return true;
    });
    return best;
  }

  /**
   * Remembers where it saw each Wanderer: updated for those in sight, and
   * forgotten once the spot is in sight with the Wanderer no longer there
   * (it wandered off or was won over).
   */
  private seeWanderers(m: MatchState, tribe: number): void {
    for (const e of m.entities.list) {
      if (e.kind !== KIND_KIN || e.dead || e.role !== ROLE_WANDERER || !isActive(e)) continue;
      if (visibleTo(m, tribe, e)) this.wanderers.set(e.id, e.node);
    }
    for (const [id, node] of [...this.wanderers]) {
      const e = m.entities.byId.get(id);
      const seen = !!e && e.kind === KIND_KIN && !e.dead && e.role === ROLE_WANDERER && isActive(e) && visibleTo(m, tribe, e);
      if (!seen && seesNode(m, tribe, node)) this.wanderers.delete(id);
    }
  }

  /**
   * Stage 10, searching: the unexplored land point farthest from home (in a
   * straight line through the planet, so the far side first), skipping any
   * within SCOUT_BAD cells of a point in `bad`; -1 if there is none. The AI
   * knows the lie of the land (the terrain isn't hidden), just not what is on it.
   */
  farthestUnexplored(m: MatchState, tribe: number, home: number, bad: readonly number[]): number {
    const topo = m.graph.topo;
    const bad2 = stepsChord2(m.graph, SCOUT_BAD * 10);
    let best = -1, bestD = -1;
    for (let u = 0; u < topo.uniqueCount; u++) {
      if (explored(m, tribe, u) || !land(m, u)) continue;
      const d = chord2(topo, home, u);
      if (d <= bestD) continue;
      if (bad.some((b) => chord2(topo, b, u) <= bad2)) continue;
      best = u;
      bestD = d;
    }
    return best;
  }

  /**
   * Sends a Kin to scout while the tribe knows no enemy building: from
   * SCOUT_START, one at a time (a lost one is replaced after SCOUT_RETRY). It
   * walks to the farthest unexplored land from home, then the next, and so on
   * (one it can't get to, it gives up on: water, cliffs). Once a building is
   * found it goes back to work.
   */
  private scoutOrders(m: MatchState, tribe: number, home: number, kin: readonly Kin[], busy: ReadonlySet<number>, out: CommandPayload[]): void {
    if (!m.fogOn) return;
    // (Stage 13: until it knows a building of every enemy tribe still standing.)
    const known = this.known(m, tribe);
    const found = known.length > 0 && m.tribes.every((t) => t.id === tribe || t.defeated >= 0 || known.some((l) => l.tribe === t.id));
    const cur = this.scout >= 0 ? m.entities.byId.get(this.scout) : undefined;
    const alive = !!cur && cur.kind === KIND_KIN && !cur.dead && cur.tribe === tribe && cur.role === ROLE_KIN && isActive(cur);
    if (this.scout >= 0 && !alive) {
      this.scout = -1;
      this.scoutAt = m.tick;
    }
    if (found) {
      if (alive) {
        // Back to work.
        const tree = this.nearestTree(m, home);
        if (tree >= 0) out.push({ type: 'GatherTree', units: [this.scout], tree });
        else out.push({ type: 'MoveUnits', units: [this.scout], ...gridOf(m, home) });
        this.scout = -1;
      }
      return;
    }
    let k: Kin;
    if (this.scout < 0) {
      if (m.tick < SCOUT_START || kin.length < SCOUT_MIN_KIN) return;
      if (this.scoutAt >= 0 && m.tick - this.scoutAt < SCOUT_RETRY) return;
      // The newest Kin out working (not carrying, building, praying or dancing).
      let pick: Kin | null = null;
      for (const c of kin) {
        if (busy.has(c.id) || c.carrying || c.state === KIN_HOME || c.state === KIN_CARRYING) continue;
        if (c.job !== JOB_GATHER && c.job !== JOB_NONE) continue;
        if (!pick || c.id > pick.id) pick = c;
      }
      if (!pick) return;
      this.scout = pick.id;
      this.scoutAt = m.tick;
      this.scouts++;
      this.scoutTarget = -1;
      k = pick;
    } else {
      k = cur as Kin;
      if (k.job === JOB_FLEE) return; // (running from warriors; it carries on afterwards)
    }
    const still = this.scoutLast.node === k.node ? this.scoutLast.still + 1 : 0;
    this.scoutLast = { node: k.node, still };
    if (this.scoutTarget >= 0 && still >= SCOUT_STUCK_THINKS) {
      // As near as it can get: that way is closed (give it up), and on to the next.
      this.scoutBad.push(this.scoutTarget);
      this.scoutTarget = -1;
    }
    if (this.scoutTarget < 0 || explored(m, tribe, this.scoutTarget)) {
      this.scoutTarget = this.farthestUnexplored(m, tribe, home, this.scoutBad);
      this.scoutLast = { node: k.node, still: 0 };
      if (this.scoutTarget < 0) {
        // Nothing left it can look at: start again from the far side.
        this.scoutBad = [];
        return;
      }
      out.push({ type: 'MoveUnits', units: [k.id], ...gridOf(m, this.scoutTarget) });
    } else if (k.job !== JOB_MOVE) {
      out.push({ type: 'MoveUnits', units: [k.id], ...gridOf(m, this.scoutTarget) });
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

  /** A valid spot for a building near home, rings outward, in node order (stage 10: the flattest of the first few). */
  // --- Stage 11b: canoes and balloons

  /** Units off on boat work: rowers sailing canoes home, and a balloon raid. */
  private boatCrew(): number[] {
    return [...this.rowers.map((r) => r.unit), ...(this.raid?.units ?? [])];
  }

  /**
   * Whether the target it would go for (the nearest known enemy building or
   * unit, else the place a wave would look for one: the farthest land it
   * hasn't seen) is best gone for by water: it can't be walked to, or the
   * walk is more than SEA_DETOUR times the straight line. Worked out once a
   * minute (a Land Bridge may have joined the land), or when a wave is due.
   */
  private seaCheck(m: MatchState, tribe: number, home: number): void {
    if (this.diff.boats <= 0 || !this.attacks) {
      this.sea = false;
      return;
    }
    if (this.seaAt >= 0 && m.tick - this.seaAt < 60 * SECOND) return;
    const goal = this.findGoal(m, tribe, home);
    // (Nothing found yet: where a wave would go looking, the farthest land it hasn't seen.)
    const node = goal >= 0 ? this.goalNode(m, goal)
      : !m.fogOn ? -1
      : this.searchNode >= 0 && !explored(m, tribe, this.searchNode) ? this.searchNode
      : this.farthestUnexplored(m, tribe, home, []);
    this.seaAt = -1;
    this.sea = this.seaRoute(m, home, node);
    this.seaNode = node;
    this.seaAt = m.tick;
  }

  /** Whether `goal` can't be walked to from `from`, or only the long way round (SEA_DETOUR). */
  seaRoute(m: MatchState, from: number, goal: number): boolean {
    if (from < 0 || goal < 0) return false;
    if (goal === this.seaNode && this.seaAt >= 0) return this.sea;
    let depth = -1;
    bfs(m.graph, from, REACH_STEPS, (u, d) => {
      if (depth >= 0 || !land(m, u)) return false;
      if (u === goal) depth = d;
      return depth < 0;
    });
    if (depth < 0) return true;
    const cell = isqrt(stepsChord2(m.graph, 10));
    const cells = cell > 0 ? Math.floor(isqrt(chord2(m.graph.topo, from, goal)) / cell) : 0;
    return depth > SEA_DETOUR * Math.max(1, cells);
  }

  /** The Dock (Normal and Hard, when the target is across water) or the Balloon Lodge (Hard, after BALLOON_AFTER_WAVES waves) it wants now, or -1. */
  private boatyard(m: MatchState, lodges: readonly Lodge[]): number {
    if (!this.attacks || this.diff.boats <= 0) return -1;
    const has = (bt: number) => lodges.some((l) => l.btype === bt);
    // (Not before the first wave has gone, the old way: the economy first, and
    // the Spiritcaller's Land Bridge often joins the land for good.)
    if (this.sea && !has(BT_DOCK) && lodges.some((l) => l.btype === BT_SPEAR && l.built)
      && this.waves > 0
      && (this.noDockAt < 0 || m.tick - this.noDockAt >= DOCK_RETRY)) return BT_DOCK;
    if (this.diff.boats >= 2 && this.waves >= BALLOON_AFTER_WAVES && !has(BT_BALLOON)) return BT_BALLOON;
    return -1;
  }

  /**
   * A spot for the Dock: on the shore within DOCK_SEARCH steps of home,
   * nearest the target first, its pier over water that reaches the target
   * (within SEA_REACH cells of it); null if there is none.
   */
  private dockSpot(
    m: MatchState, home: number, target: number, tribe: number, ctx: SpotContext, onLand: boolean,
  ): { face: number; i: number; j: number; facing: number } | null {
    const topo = m.graph.topo;
    const coast: number[] = [];
    bfs(m.graph, home, DOCK_SEARCH, (u) => {
      if (!land(m, u)) return false;
      if (!m.blocked[u]) {
        const base = u * MAX_NEIGHBOURS;
        for (let k = 0; k < m.graph.count[u]!; k++) {
          if (!land(m, m.graph.nbr[base + k]!)) { coast.push(u); break; }
        }
      }
      return true;
    });
    if (target >= 0) {
      const d = new Map(coast.map((u) => [u, chord2(topo, u, target)]));
      coast.sort((a, b) => d.get(a)! - d.get(b)! || a - b);
    }
    const tried = new Set<number>();
    const dry = new Set<number>();
    for (let c = 0; c < coast.length && c < DOCK_TRIES; c++) {
      const u0 = coast[c]!;
      const cands = [u0];
      const base = u0 * MAX_NEIGHBOURS;
      for (let k = 0; k < m.graph.count[u0]!; k++) cands.push(m.graph.nbr[base + k]!);
      for (const u of cands) {
        if (tried.has(u) || !land(m, u)) continue;
        tried.add(u);
        const { face, i, j } = gridOf(m, u);
        for (let f = 0; f < 4; f++) {
          // (Stage 14a: on its land; or, looking for a coast to claim, anywhere but another tribe's land.)
          if (onLand ? checkLodgeSpot(m, face, i, j, f, BT_DOCK, tribe, ctx) !== SPOT_OK
            : !this.claimable(m, tribe, face, i, j, f, BT_DOCK, ctx)) continue;
          const pier = pierNode(m, face, i, j, f);
          if (pier < 0 || dry.has(pier)) continue;
          if (target >= 0 && !this.seaReaches(m, pier, target, dry)) continue;
          return { face, i, j, facing: f };
        }
      }
    }
    return null;
  }

  /** Whether the water at `from` reaches within SEA_REACH cells of `target` (the water it searched is added to `dry` if not). */
  private seaReaches(m: MatchState, from: number, target: number, dry: Set<number>): boolean {
    const topo = m.graph.topo;
    const r2 = stepsChord2(m.graph, SEA_REACH * 10);
    let ok = false;
    const seen: number[] = [];
    bfs(m.graph, from, REACH_STEPS, (u) => {
      if (ok || land(m, u)) return false;
      seen.push(u);
      if (chord2(topo, u, target) <= r2) ok = true;
      return !ok;
    }, 40000);
    if (!ok) for (const u of seen) dry.add(u);
    return ok;
  }

  /** Orders canoes (while the target is across water) and (Hard) balloons. Returns the wood left. */
  private buildBoats(m: MatchState, tribe: number, lodges: readonly Lodge[], wood: number, out: CommandPayload[]): number {
    if (!this.attacks || this.diff.boats <= 0) return wood;
    if (this.sea) {
      const want = this.canoesFor(waveSize(this.diff, this.waves));
      let have = vehicleCount(m, tribe, KIND_CANOE);
      for (const l of lodges) {
        if (l.btype !== BT_DOCK || !l.built || l.queue > 0 || have >= want || wood < CANOE_WOOD) continue;
        out.push({ type: 'BuildVehicle', building: l.id });
        have++;
        wood -= CANOE_WOOD;
      }
    }
    if (this.diff.boats >= 2) {
      let have = vehicleCount(m, tribe, KIND_BALLOON);
      for (const l of lodges) {
        if (l.btype !== BT_BALLOON || !l.built || l.queue > 0 || have >= BALLOONS_WANTED || wood < BALLOON_WOOD) continue;
        out.push({ type: 'BuildVehicle', building: l.id });
        have++;
        wood -= BALLOON_WOOD;
      }
    }
    return wood;
  }

  /** The tribe's empty canoes waiting at their Dock (within DOCK_NEAR cells), lowest id first. */
  private homeCanoes(m: MatchState, tribe: number): Vehicle[] {
    const near2 = stepsChord2(m.graph, DOCK_NEAR * 10);
    const out: Vehicle[] = [];
    for (const v of vehiclesOf(m.entities)) {
      if (v.dead || wrecked(v) || v.tribe !== tribe || v.kind !== KIND_CANOE || v.passengers.length > 0 || v.state !== VEH_IDLE) continue;
      if (this.rowers.some((r) => r.vehicle === v.id)) continue;
      const dock = v.home >= 0 ? lodgeById(m, v.home) : null;
      if (!dock || chord2(m.graph.topo, v.node, dock.node) > near2) continue;
      out.push(v);
    }
    return out;
  }

  /**
   * A wave due for a target across water (or the long way round) goes by
   * canoe when there are enough canoes waiting at the Dock (canoesFor: a
   * rower each besides the wave), in loads of up to CANOE_SEATS. Returns
   * false to send the wave the old way (on foot, the Spiritcaller bridging):
   * no Dock or not enough canoes yet, or too few to spare.
   */
  private seaWave(
    m: MatchState, tribe: number, home: number, goal: number, atHome: Kin[], need: number, spare: number, late: boolean,
    waited: boolean, out: CommandPayload[],
  ): boolean {
    if (this.diff.boats <= 0 || (this.seaFailAt >= 0 && m.tick - this.seaFailAt < SEA_RETRY)) return false;
    const goalNode = this.goalNode(m, goal);
    if (goalNode < 0 || !this.seaRoute(m, home, goalNode)) return false;
    // (So the Dock and canoes are wanted now, if they aren't yet.)
    this.sea = true;
    this.seaNode = goalNode;
    this.seaAt = m.tick;
    const canoes = this.homeCanoes(m, tribe);
    // Enough canoes for the wave and a rower each (late: everyone, in what there is).
    const boats = late ? Math.min(canoes.length, Math.ceil(atHome.length / CANOE_SEATS)) : this.canoesFor(need);
    if (boats <= 0) return false;
    if (canoes.length < boats) {
      // The canoes are on their way (a Dock building them, or about to): it waits for them, up to WAVE_WAIT.
      let dock = false;
      for (const e of m.entities.list) if (e.kind === KIND_LODGE && !e.dead && !e.wreck && e.tribe === tribe && e.btype === BT_DOCK) dock = true;
      return dock && !late && !waited && vehicleCount(m, tribe, KIND_CANOE) + (this.sea ? 1 : 0) > canoes.length;
    }
    const count = late ? Math.min(atHome.length, boats * CANOE_SEATS) : Math.min(need + boats, spare, boats * CANOE_SEATS);
    // (Too few to spare for the fighters and the rowers: the old way.)
    if (!late && (count - boats) * 2 < need) return false;
    const go = atHome.slice().sort((x, y) => y.id - x.id).slice(0, count);
    this.group = go.map((k) => k.id).sort((x, y) => x - y);
    this.unreachable.clear();
    this.last.clear();
    this.groupStart = this.group.length;
    this.goal = goal;
    this.gather = -1;
    this.withCaller = false;
    this.escort = [];
    this.bySea = true;
    this.boats = [];
    // Loads as even as can be, CANOE_SEATS at most.
    const per = Math.ceil(this.group.length / boats);
    for (let k = 0, c = 0; k < this.group.length && c < boats; k += per, c++) {
      const v = canoes[c]!;
      out.push({ type: 'Board', units: this.group.slice(k, k + per), vehicle: v.id });
      this.boats.push(v.id);
    }
    this.phase = PHASE_EMBARK;
    this.phaseTick = m.tick;
    this.launchedAt = m.tick;
    this.waves++;
    this.tier3 = 0;
    this.canoeWaves++;
    return true;
  }

  /** Canoes a wave of `fighters` needs: CANOE_SEATS a load, one of them the rower who sails it home. */
  canoesFor(fighters: number): number {
    return Math.min(CANOE_MAX, Math.ceil(fighters / (CANOE_SEATS - 1)));
  }

  /**
   * A wave by canoe. Boarding: stragglers are sent again; after
   * EMBARK_WAIT those still ashore stay home. Then each canoe sails for the
   * target and puts the wave ashore, keeping one aboard (the lowest id) to
   * sail it home. Once all are ashore (or after SAIL_WAIT) they attack; a
   * canoe that found no shore by the target takes them to the nearest.
   */
  private seaOrders(m: MatchState, alive: Kin[], out: CommandPayload[]): void {
    const goalNode = this.goalNode(m, this.goal);
    const aboard = alive.filter((k) => k.state === KIN_ABOARD);
    if (this.phase === PHASE_EMBARK) {
      if (aboard.length < alive.length && m.tick - this.phaseTick < EMBARK_WAIT) {
        const lost = alive.filter((k) => k.state !== KIN_ABOARD && k.job !== JOB_BOARD);
        for (const id of this.boats) {
          if (lost.length === 0) break;
          const v = vehicleById(m, id);
          if (!v || wrecked(v)) continue;
          const coming = alive.filter((k) => k.job === JOB_BOARD && k.site === v.id).length;
          const room = CANOE_SEATS - v.passengers.length - coming;
          if (room > 0) out.push({ type: 'Board', units: lost.splice(0, room).map((k) => k.id), vehicle: v.id });
        }
        return;
      }
      // Off they go; any still ashore stay home.
      this.group = aboard.map((k) => k.id);
      if (aboard.length === 0) {
        // (Stage 13: no one got aboard: the next waves go on foot for SEA_RETRY.)
        this.seaFailAt = m.tick;
        this.endWave(m.tick);
        return;
      }
      for (const id of this.boats) {
        const v = vehicleById(m, id);
        if (!v || wrecked(v) || v.passengers.length === 0) continue;
        const on = v.passengers.slice().sort((x, y) => x - y);
        let drop = on;
        if (on.length > 1) {
          const rower = on[0]!;
          this.rowers.push({ vehicle: v.id, unit: rower, phase: 0 });
          drop = on.slice(1);
          this.group = this.group.filter((u) => u !== rower);
        }
        out.push({ type: 'Unload', vehicle: v.id, units: drop, ...(goalNode >= 0 ? gridOf(m, goalNode) : {}) });
      }
      this.groupStart = this.group.length;
      this.phase = PHASE_SAIL;
      this.phaseTick = m.tick;
      return;
    }
    // Sailing.
    if (aboard.length === 0 || m.tick - this.phaseTick >= SAIL_WAIT) {
      this.phase = PHASE_ATTACK;
      this.phaseTick = m.tick;
      const ashore = alive.filter((k) => k.state !== KIN_ABOARD).map((k) => k.id);
      if (ashore.length > 0 && goalNode >= 0) out.push({ type: 'AttackMove', units: ashore, ...gridOf(m, goalNode) });
      return;
    }
    const mine = new Set(aboard.map((k) => k.id));
    for (const id of this.boats) {
      const v = vehicleById(m, id);
      if (!v || wrecked(v) || v.state !== VEH_IDLE) continue;
      const drop = v.passengers.filter((p) => mine.has(p));
      if (drop.length > 0) out.push({ type: 'Unload', vehicle: v.id, units: drop });
    }
  }

  /** Rowers sail their canoes home to the Dock once the wave is ashore, and get off there. */
  private rowerOrders(m: MatchState, tribe: number, out: CommandPayload[]): void {
    const keep: { vehicle: number; unit: number; phase: number }[] = [];
    for (const r of this.rowers) {
      const v = vehicleById(m, r.vehicle);
      const k = m.entities.byId.get(r.unit);
      if (!v || wrecked(v) || !k || k.kind !== KIND_KIN || k.dead || k.tribe !== tribe || k.state !== KIN_ABOARD) continue;
      keep.push(r);
      if (v.state !== VEH_IDLE) continue;
      if (r.phase === 0) {
        // Waiting till the wave is off.
        if (v.passengers.some((p) => p !== r.unit)) continue;
        const dock = v.home >= 0 ? lodgeById(m, v.home) : null;
        const pier = dock ? pierNode(m, dock.face, dock.gi, dock.gj, dock.facing) : -1;
        const to = pier >= 0 ? pier : dock ? dock.door : -1;
        if (to >= 0) {
          out.push({ type: 'MoveVehicle', vehicle: v.id, ...gridOf(m, to) });
          r.phase = 1;
        } else {
          out.push({ type: 'Unload', vehicle: v.id });
          r.phase = 2;
        }
      } else {
        out.push({ type: 'Unload', vehicle: v.id });
        r.phase = 2;
      }
    }
    this.rowers = keep;
  }

  /**
   * Hard: once BALLOON_AFTER_WAVES waves are out, a balloon raid at a time:
   * 2 to 4 (Shades near home first, then Emberthrowers, then Spearbearers)
   * board a balloon at home and are flown behind the enemy's lines, to the
   * known enemy building farthest from the enemy towers it knows, and put
   * down by it to attack it.
   */
  private balloonOrders(m: MatchState, tribe: number, home: Kin[], out: CommandPayload[]): void {
    if (this.diff.boats < 2) return;
    const r = this.raid;
    if (r) {
      const v = vehicleById(m, r.vehicle);
      const units = this.members(m, tribe, r.units);
      if (!v || wrecked(v) || units.length === 0) {
        this.raid = null;
        return;
      }
      if (r.phase === 0) {
        const aboard = units.filter((k) => k.state === KIN_ABOARD && k.vehicle === v.id);
        if (aboard.length < units.length && m.tick - r.tick < RAID_BOARD_WAIT) return;
        if (aboard.length === 0) {
          this.raid = null;
          return;
        }
        r.units = aboard.map((k) => k.id);
        const t = this.known(m, tribe).find((e) => e.id === r.target) ?? this.raidTarget(m, tribe);
        if (t) {
          r.target = t.id;
          r.drop = t.door;
        }
        out.push({ type: 'Unload', vehicle: v.id, ...gridOf(m, r.drop) });
        r.phase = 1;
        r.tick = m.tick;
        return;
      }
      if (v.passengers.length === 0) {
        // Down: they go for the building (and then raid on their own).
        const ids = units.filter((k) => k.state !== KIN_ABOARD).map((k) => k.id);
        const t = this.known(m, tribe).find((e) => e.id === r.target);
        if (t && ids.length > 0) {
          out.push(t.inSight ? { type: 'Attack', units: ids, target: t.id } : { type: 'AttackMove', units: ids, ...gridOf(m, t.door) });
        }
        for (const id of ids) if (!this.raiders.includes(id)) this.raiders.push(id);
        this.balloonRaids++;
        this.raid = null;
        return;
      }
      if (v.state !== VEH_IDLE || m.tick - r.tick < 3 * SECOND) return;
      // Nowhere to land there: another spot near the building, or home after a few tries.
      r.tries++;
      r.tick = m.tick;
      const lodge = v.home >= 0 ? lodgeById(m, v.home) : null;
      if (r.tries > 6 && lodge) {
        out.push({ type: 'Unload', vehicle: v.id, ...gridOf(m, lodge.door) });
        r.drop = lodge.door;
        r.target = -1;
        return;
      }
      const spots: number[] = [];
      bfs(m.graph, r.drop, 4, (u) => {
        if (!land(m, u)) return false;
        if (!m.blocked[u]) spots.push(u);
        return true;
      });
      if (spots.length > 0) out.push({ type: 'Unload', vehicle: v.id, ...gridOf(m, spots[(r.tries * 7) % spots.length]!) });
      return;
    }
    if (this.waves < BALLOON_AFTER_WAVES) return;
    const near2 = stepsChord2(m.graph, BALLOON_NEAR * 10);
    let balloon: Vehicle | null = null;
    for (const v of vehiclesOf(m.entities)) {
      if (v.dead || wrecked(v) || v.tribe !== tribe || v.kind !== KIND_BALLOON || v.passengers.length > 0 || v.state !== VEH_IDLE) continue;
      const lodge = v.home >= 0 ? lodgeById(m, v.home) : null;
      if (lodge && chord2(m.graph.topo, v.node, lodge.node) <= near2) { balloon = v; break; }
    }
    if (!balloon) return;
    const target = this.raidTarget(m, tribe);
    if (!target) return;
    const close2 = stepsChord2(m.graph, 20 * 10);
    const shades = this.members(m, tribe, this.raiders)
      .filter((k) => k.role === ROLE_SHADE && k.state !== KIN_SABOTAGE && k.state !== KIN_ABOARD && chord2(m.graph.topo, k.node, balloon.node) <= close2);
    const ready = (k: Kin) => k.state !== KIN_TOWER && k.job !== JOB_TOWER && k.state !== KIN_ABOARD;
    const pool = [
      ...shades,
      ...home.filter((k) => k.role === ROLE_EMBER && ready(k)),
      ...home.filter((k) => k.role === ROLE_SPEAR && ready(k)),
    ];
    const pick = pool.slice(0, RAID_MAX).map((k) => k.id);
    if (pick.length < RAID_MIN) return;
    out.push({ type: 'Board', units: pick, vehicle: balloon.id });
    this.raid = { vehicle: balloon.id, units: pick, target: target.id, phase: 0, tick: m.tick, tries: 0, drop: target.door };
  }

  /** The known enemy building farthest from the enemy towers it knows (lowest id on ties), or null. */
  private raidTarget(m: MatchState, tribe: number): KnownLodge | null {
    const topo = m.graph.topo;
    const towers: number[] = [];
    if (!m.fogOn) {
      for (const e of m.entities.list) {
        if (e.kind === KIND_LODGE && !e.dead && !e.wreck && e.tribe >= 0 && e.tribe !== tribe && e.btype === BT_TOWER) towers.push(e.node);
      }
    } else {
      for (const e of m.memory[tribe] ?? []) if (!e.wreck && e.tribe !== tribe && e.btype === BT_TOWER) towers.push(e.node);
    }
    let best: KnownLodge | null = null, bestD = -1;
    // (Stage 13: the target tribe's, if it knows any.)
    const known = this.known(m, tribe);
    const theirs = known.filter((e) => this.ofTarget(e.tribe));
    for (const e of theirs.length > 0 ? theirs : known) {
      if (e.fire > 0 || this.unreachable.has(e.id)) continue;
      let d = 0x7fffffff;
      for (const t of towers) d = Math.min(d, chord2(topo, t, e.node));
      if (!best || d > bestD || (d === bestD && e.id < best.id)) { best = e; bestD = d; }
    }
    return best;
  }

  private buildSpot(m: MatchState, home: number, tribe: number, btype: number, ctx: SpotContext, first: readonly Lodge[] = []):
    { face: number; i: number; j: number; facing: number } | null {
    const t = m.tribes[tribe]!;
    const minD = stepsChord2(m.graph, BUILD_MIN * 10);
    let found: { face: number; i: number; j: number; facing: number } | null = null;
    let bestJumps = 0, seen = 0;
    // Stage 14a: round home, and round its finished outposts (round those
    // first when `first` names them: the trees at home are running out).
    const cands: number[] = [];
    const round = (from: number, radius: number) => bfs(m.graph, from, radius, (u) => {
      if (!land(m, u)) return false;
      cands.push(u);
      return true;
    });
    const outposts: Lodge[] = [];
    for (const e of m.entities.list) {
      if (e.kind === KIND_LODGE && !e.dead && !e.wreck && e.built && e.tribe === tribe && e.btype === BT_TOWER && this.isOutpost(m, home, e)) outposts.push(e);
    }
    for (const l of first) if (l.built && !l.wreck) round(l.node, LAND_TOWER);
    round(home, BUILD_RADIUS);
    for (const l of outposts) if (!first.includes(l)) round(l.node, LAND_TOWER);
    const tried = new Set<number>();
    for (const u of cands) {
      if (tried.has(u)) continue;
      tried.add(u);
      if (chord2(m.graph.topo, home, u) < minD) continue;
      const { face, i, j } = gridOf(m, u);
      // Every other point, so buildings leave lanes between them.
      if (((i + j) & 1) !== 0) continue;
      const facing = defaultFacing(m, t, face, i, j);
      if (checkLodgeSpot(m, face, i, j, facing, btype, tribe, ctx) === SPOT_OK) {
        // Stage 10: of the first BUILD_CHOICES valid spots, the one needing the fewest jumps to level.
        const jumps = levelJumpsAt(m, face, i, j, btype, facing);
        if (!found || jumps < bestJumps) {
          found = { face, i, j, facing };
          bestJumps = jumps;
        }
        if (++seen >= BUILD_CHOICES || bestJumps === 0) break;
      }
    }
    return found;
  }

  // --- Stage 14a: claiming land with towers

  /** Whether a tower of its own stands away from home (an outpost, more than LAND_CIRCLE + OUTPOST_GAP cells out). */
  private isOutpost(m: MatchState, home: number, l: Lodge): boolean {
    return chord2(m.graph.topo, home, l.node) > stepsChord2(m.graph, (LAND_CIRCLE + OUTPOST_GAP) * 10);
  }

  private placeOutpost(m: MatchState, at: { face: number; i: number; j: number; facing: number }, out: CommandPayload[]): void {
    out.push({ type: 'PlaceBuilding', building: BUILDING_TYPES[BT_TOWER]!.name, ...at });
    this.outposts++;
    this.outpostAt = m.tick;
  }

  /**
   * Whether it may put up an outpost now: not within OUTPOST_RETRY of the
   * last (one whose site was torn down is not put straight back up where
   * the enemy stands).
   */
  private outpostReady(m: MatchState): boolean {
    return this.outpostAt < 0 || m.tick - this.outpostAt >= OUTPOST_RETRY;
  }

  /**
   * Whether a building could go here once the tribe's land reached it: the
   * spot is fine but for the land rule (checked without it), and none of it
   * is on ground it hasn't explored or on another tribe's land.
   */
  private claimable(m: MatchState, tribe: number, face: number, i: number, j: number, facing: number, btype: number, ctx: SpotContext): boolean {
    if (checkLodgeSpot(m, face, i, j, facing, btype, -1, ctx) !== SPOT_OK) return false;
    const nodes = footprintAt(m, face, i, j, btype, facing);
    if (!nodes) return false;
    const own = 1 << tribe;
    return nodes.every((u) => (ctx.land[u]! & ~own) === 0 && explored(m, tribe, u));
  }

  /**
   * A spot for a tower that will give land to the building spot `want` (a
   * Dock, say): 3 to 6 steps from it, clear of its footprint and walkway,
   * nearest first; null if there is none.
   */
  private claimNear(m: MatchState, tribe: number, want: { face: number; i: number; j: number; facing: number }, ctx: SpotContext):
    { face: number; i: number; j: number; facing: number } | null {
    const n = m.graph.n;
    const anchor = m.graph.topo.uniqueOf[(want.face * n + want.j) * n + want.i]!;
    const keep = new Set(footprintAt(m, want.face, want.i, want.j, BT_DOCK, want.facing) ?? []);
    const wide = new Set<number>();
    for (const u of keep) {
      wide.add(u);
      const base = u * MAX_NEIGHBOURS;
      for (let k = 0; k < m.graph.count[u]!; k++) {
        const v = m.graph.nbr[base + k]!;
        wide.add(v);
        for (let q = 0; q < m.graph.count[v]!; q++) wide.add(m.graph.nbr[v * MAX_NEIGHBOURS + q]!);
      }
    }
    const cands: number[] = [];
    bfs(m.graph, anchor, 6, (u, depth) => {
      if (depth >= 3 && land(m, u)) cands.push(u);
      return true;
    });
    const t = m.tribes[tribe]!;
    for (const u of cands) {
      const { face, i, j } = gridOf(m, u);
      const facing = defaultFacing(m, t, face, i, j);
      if (checkLodgeSpot(m, face, i, j, facing, BT_TOWER, tribe, ctx) !== SPOT_OK) continue;
      const nodes = footprintAt(m, face, i, j, BT_TOWER, facing)!;
      if (nodes.some((v) => wide.has(v))) continue;
      return { face, i, j, facing };
    }
    return null;
  }

  /** Whether fewer than FOREST_LOW grown trees stand within FOREST_NEAR cells of `node`. */
  private forestLow(m: MatchState, node: number): boolean {
    const r2 = stepsChord2(m.graph, FOREST_NEAR * 10);
    let trees = 0;
    for (const e of m.entities.list) {
      if (e.kind !== KIND_TREE || e.dead || e.growth !== TREE_FULL || e.logs <= 0) continue;
      if (chord2(m.graph.topo, node, e.node) <= r2 && ++trees >= FOREST_LOW) return false;
    }
    return true;
  }

  private nearForest(m: MatchState, node: number): boolean {
    return !this.forestLow(m, node);
  }

  /**
   * A spot for an outpost tower: on explored land OUTPOST_MIN to
   * OUTPOST_SEARCH steps from home, outside its own land and off every other
   * tribe's, where the most grown trees stand within 6 cells (then the
   * nearest home). At most one look every OUTPOST_RETRY that finds nothing.
   */
  private outpostSpot(m: MatchState, tribe: number, home: number, ctx: SpotContext):
    { face: number; i: number; j: number; facing: number } | null {
    if (this.noOutpostAt >= 0 && m.tick - this.noOutpostAt < OUTPOST_RETRY) return null;
    const depthOf = new Map<number, number>();
    bfs(m.graph, home, OUTPOST_SEARCH, (u, depth) => {
      if (!land(m, u)) return false;
      if (depth >= OUTPOST_MIN && ctx.land[u] === 0 && explored(m, tribe, u)) depthOf.set(u, depth);
      return true;
    });
    const trees: number[] = [];
    for (const e of m.entities.list) {
      if (e.kind === KIND_TREE && !e.dead && e.growth === TREE_FULL && e.logs > 0) trees.push(e.node);
    }
    const near2 = stepsChord2(m.graph, 60);
    // Candidates every third point (by node id order within each depth), scored by trees round them.
    const cands = [...depthOf.keys()].filter((u) => u % 3 === 0).sort((a, b) => depthOf.get(a)! - depthOf.get(b)! || a - b);
    const t = m.tribes[tribe]!;
    let best: { face: number; i: number; j: number; facing: number } | null = null;
    let bestScore = -1, looked = 0;
    for (const u of cands) {
      let score = 0;
      for (const v of trees) if (chord2(m.graph.topo, u, v) <= near2) score++;
      if (score <= bestScore) continue;
      const { face, i, j } = gridOf(m, u);
      const facing = defaultFacing(m, t, face, i, j);
      if (checkLodgeSpot(m, face, i, j, facing, BT_TOWER, tribe, ctx) !== SPOT_OK) continue;
      best = { face, i, j, facing };
      bestScore = score;
      if (++looked >= 40) break;
    }
    if (!best) this.noOutpostAt = m.tick;
    return best;
  }
}

/** `count` land points about `radius` cells from `home`, spread round it, in walking order. */
function ringAround(m: MatchState, home: number, radius: number, count: number): number[] {
  const topo = m.graph.topo;
  const lo = stepsChord2(m.graph, (radius - 2) * 10), hi = stepsChord2(m.graph, (radius + 2) * 10);
  const cands: number[] = [];
  bfs(m.graph, home, radius * 2, (u) => {
    const d = chord2(topo, home, u);
    if (d > hi) return false;
    if (d >= lo && land(m, u) && !m.blocked[u]) cands.push(u);
    return true;
  });
  cands.sort((a, b) => a - b);
  // Spread out: each next point the farthest from those already picked.
  const picked: number[] = [];
  while (picked.length < count && cands.length > 0) {
    let best = cands[0]!, bestD = -1;
    if (picked.length > 0) {
      for (const u of cands) {
        let d = 0x7fffffff;
        for (const p of picked) d = Math.min(d, chord2(topo, u, p));
        if (d > bestD) { best = u; bestD = d; }
      }
    }
    picked.push(best);
    cands.splice(cands.indexOf(best), 1);
  }
  // Walking order: each time the nearest not yet visited.
  const ring: number[] = [];
  let at = home;
  while (picked.length > 0) {
    let k = 0;
    for (let i = 1; i < picked.length; i++) if (chord2(topo, at, picked[i]!) < chord2(topo, at, picked[k]!)) k = i;
    at = picked.splice(k, 1)[0]!;
    ring.push(at);
  }
  return ring;
}
