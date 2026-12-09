// Stage 9: the spell book. Every spell number is here, one constant per value,
// so DESIGN.md can copy the table and the tests can check it. Times are ticks
// (10 a second), ranges and radii are cells, costs are whole mana (the sim
// keeps mana in hundredths: see SPELL_COST in spirit.ts), heights are height
// units (a "step" is HEIGHT_STEP units, one tick of the raise brush's centre).
//
// This module imports nothing from the rest of the sim, so every other module
// (and the client and the AI) can read it without an import cycle.

/** Ticks per second (a test checks it matches state.TICK_RATE). */
const S = 10;

/** One height "step" (the raise brush's centre per tick; a Land Bridge rises 2). */
export const HEIGHT_STEP = 4;

// --- spell ids (commands name them by SPELL_IDS; the numbers are part of the sim state)
export const SPELL_NONE = 0;
export const SPELL_BOLT = 1;
export const SPELL_BRIDGE = 2;
export const SPELL_SWARM = 3;
export const SPELL_LEVEL = 4;
export const SPELL_SKY = 5;
export const SPELL_WARD = 6;
export const SPELL_WHIRL = 7;
export const SPELL_MIRE = 8;
export const SPELL_SHAKE = 9;
export const SPELL_MOUNTAIN = 10;
export const SPELL_COUNT = 11;

// --- tiers: unlocked as the tribe grows (followers: Kin plus warriors)
/**
 * Followers a tribe needs to unlock each tier, by tier (tier 1 from the start).
 * Once unlocked a tier stays unlocked. (Later, Ancestor Totems will unlock
 * spells instead: see spellUnlocked in spellbook.ts, the one place that decides.)
 */
export const TIER_FOLLOWERS: readonly number[] = [0, 0, 25, 45, 70];
export const MAX_TIER = 4;

// --- Spirit Bolt (stage 5)
export const BOLT_COST = 50;
export const BOLT_RANGE = 12;
export const BOLT_CHARGES = 4;
/** Ticks the orb flies from the staff to the target. */
export const BOLT_FLIGHT_TICKS = 5;
/** Blast radius (cells), and the damage at its centre (half that at the edge). */
export const BOLT_RADIUS = 2;
export const BOLT_DAMAGE = 60;
/** Units are thrown this far (cells): the most at the centre, the least at the edge. */
export const BOLT_THROW_MAX = 3;
export const BOLT_THROW_MIN = 2;

// --- Stinging Swarm
export const SWARM_COST = 80;
export const SWARM_RANGE = 12;
export const SWARM_CHARGES = 3;
/** The cloud covers this many cells round the target, for this long. */
export const SWARM_RADIUS = 3;
export const SWARM_TICKS = 8 * S;
/** Damage a second to everyone in the cloud (dealt once a second). */
export const SWARM_DAMAGE = 2;
/** A unit keeps panicking this long after it has left the cloud. */
export const PANIC_TICKS = 1 * S;
/** Panicking units run to this many cells past the cloud's edge. */
export const SWARM_ESCAPE = 2;

// --- Land Bridge (stage 5)
export const BRIDGE_COST = 120;
export const BRIDGE_RANGE = 15;
export const BRIDGE_CHARGES = 2;
/** Height the strip is raised to (2 steps above sea level). It never lowers land. */
export const BRIDGE_HEIGHT = 2 * HEIGHT_STEP;
/** Ticks the rising front takes to roll from the near end to the far end. */
export const BRIDGE_ROLL_TICKS = 20;
/** Height a point under the front rises per tick. */
export const BRIDGE_RISE = 8;
/** Longest a bridge effect runs (ticks), whatever happens. */
export const BRIDGE_MAX_TICKS = 40;

// --- Level Ground
export const LEVEL_COST = 100;
export const LEVEL_RANGE = 12;
export const LEVEL_CHARGES = 3;
/** Flattens this many cells round the target to the centre's height, over this long. */
export const LEVEL_RADIUS = 4;
export const LEVEL_TICKS = 2 * S;

// --- Sky Spear
export const SKY_COST = 150;
export const SKY_RANGE = 14;
export const SKY_CHARGES = 2;
/** The strike lands this long after the release. */
export const SKY_DELAY_TICKS = 5;
/** Damage to the unit standing at the spot (within SKY_DIRECT_TENTHS), and to everyone else within SKY_SPLASH_TENTHS. */
export const SKY_DAMAGE = 120;
export const SKY_SPLASH = 40;
export const SKY_DIRECT_TENTHS = 7;
export const SKY_SPLASH_TENTHS = 15;
/** A building at the spot burns for this much over this long. */
export const SKY_BURN_DAMAGE = 150;
export const SKY_BURN_TICKS = 8 * S;

// --- Spirit Ward
export const WARD_COST = 150;
export const WARD_RANGE = 10;
export const WARD_CHARGES = 2;
/** Own units within this many cells of the target are warded, for this long. */
export const WARD_RADIUS = 3;
export const WARD_TICKS = 15 * S;
/** Warded units take this share (per cent) of damage, and can't be converted, entranced or hushed. */
export const WARD_DAMAGE_PERCENT = 50;

// --- Whirlwind
export const WHIRL_COST = 250;
export const WHIRL_RANGE = 12;
export const WHIRL_CHARGES = 1;
/** It wanders this long, a grid step every WHIRL_STEP_TICKS, toward points the match RNG picks at the cast. */
export const WHIRL_TICKS = 6 * S;
export const WHIRL_STEP_TICKS = 4;
/** The points it wanders toward lie within this many cells of the last. */
export const WHIRL_WANDER = 5;
/** It touches what is within this many tenths of a cell of it. */
export const WHIRL_REACH_TENTHS = 15;
/** A unit it touches takes this much and is thrown this far (cells, picked by the match RNG). */
export const WHIRL_DAMAGE = 30;
export const WHIRL_THROW_MIN = 4;
export const WHIRL_THROW_MAX = 6;

// --- Sinking Mire
export const MIRE_COST = 200;
export const MIRE_RANGE = 12;
export const MIRE_CHARGES = 1;
/** This many cells round the target are mire for this long. */
export const MIRE_RADIUS = 3;
export const MIRE_TICKS = 60 * S;
/** A unit that steps in (not a Spiritcaller) sinks and dies over this long. */
export const MIRE_SINK_TICKS = 2 * S;

// --- Earthshake
export const SHAKE_COST = 300;
export const SHAKE_RANGE = 12;
export const SHAKE_CHARGES = 1;
/** The ground shakes this many cells round the target, for this long. */
export const SHAKE_RADIUS = 6;
export const SHAKE_TICKS = 3 * S;
/** Heights drop by 1 or 2 steps, plate by plate (the cracks between plates drop the most). */
export const SHAKE_DROP_MIN = 1 * HEIGHT_STEP;
export const SHAKE_DROP_MAX = 2 * HEIGHT_STEP;
/** Plates the shaken ground breaks into (their centres are picked by the match RNG). */
export const SHAKE_PLATES = 5;
/** A point is on a crack when its nearest two plate centres are this close in distance (squared-chord per cent). */
export const SHAKE_CRACK_PERCENT = 115;
/** Units in the area are knocked down this long. */
export const SHAKE_KNOCK_TICKS = 2 * S;

// --- Fire Mountain
export const MOUNTAIN_COST = 600;
export const MOUNTAIN_RANGE = 14;
export const MOUNTAIN_CHARGES = 1;
/** A cone this many cells round (6 wide) rises up to this many steps, over this long. */
export const MOUNTAIN_RADIUS = 3;
export const MOUNTAIN_PEAK = 6 * HEIGHT_STEP;
export const MOUNTAIN_RISE_TICKS = 4 * S;
/** Lava then runs down this many channels (the steepest ways down), a point every LAVA_STEP_TICKS, for LAVA_TICKS. */
export const LAVA_CHANNELS = 3;
export const LAVA_STEP_TICKS = 5;
export const LAVA_MAX_STEPS = 14;
export const LAVA_TICKS = 20 * S;
/** A building lava touches burns for this share (per cent) of its health over this long. */
export const LAVA_BURN_PERCENT = 100;
export const LAVA_BURN_TICKS = 5 * S;

// --- ground a spell leaves (World.terrain, per graph node)
export const GROUND_PLAIN = 0;
/** Sinking Mire: paths avoid it; a unit that steps in sinks. */
export const GROUND_MIRE = 1;
/** Lava: paths avoid it; it kills. */
export const GROUND_LAVA = 2;
/** Cooled lava: walkable, but nothing can be built on it until it is levelled (any change of its height). */
export const GROUND_ROCK = 3;

export interface SpellStats {
  /** The command's name for it. */
  id: string;
  name: string;
  tier: number;
  /** Whole mana. */
  cost: number;
  /** Cells from the Spiritcaller to the target. */
  range: number;
  /** Most casts stored. */
  charges: number;
  /** Cells round the target it works on (for the targeting ring; 0: a line or a point). */
  radius: number;
  /** One line for the tooltip. */
  blurb: string;
}

/** The table, by SPELL_*. */
export const SPELLS: readonly SpellStats[] = [
  { id: '', name: '', tier: 0, cost: 0, range: 0, charges: 0, radius: 0, blurb: '' },
  {
    id: 'spirit_bolt', name: 'Spirit Bolt', tier: 1, cost: BOLT_COST, range: BOLT_RANGE, charges: BOLT_CHARGES, radius: BOLT_RADIUS,
    blurb: `An orb that blasts everyone within ${BOLT_RADIUS} cells for up to ${BOLT_DAMAGE} and throws them.`,
  },
  {
    id: 'land_bridge', name: 'Land Bridge', tier: 1, cost: BRIDGE_COST, range: BRIDGE_RANGE, charges: BRIDGE_CHARGES, radius: 0,
    blurb: 'Raises a strip of land from the shore toward the target, across water.',
  },
  {
    id: 'stinging_swarm', name: 'Stinging Swarm', tier: 1, cost: SWARM_COST, range: SWARM_RANGE, charges: SWARM_CHARGES, radius: SWARM_RADIUS,
    blurb: `Spirit hornets for ${SWARM_TICKS / S} s: everyone inside panics and runs, stung ${SWARM_DAMAGE} a second; lodges empty.`,
  },
  {
    id: 'level_ground', name: 'Level Ground', tier: 2, cost: LEVEL_COST, range: LEVEL_RANGE, charges: LEVEL_CHARGES, radius: LEVEL_RADIUS,
    blurb: `Flattens ${LEVEL_RADIUS} cells round the target to the centre's height, for room to build.`,
  },
  {
    id: 'sky_spear', name: 'Sky Spear', tier: 2, cost: SKY_COST, range: SKY_RANGE, charges: SKY_CHARGES, radius: 1,
    blurb: `Lightning: ${SKY_DAMAGE} to the one struck, ${SKY_SPLASH} round it, and buildings and trees there catch fire.`,
  },
  {
    id: 'spirit_ward', name: 'Spirit Ward', tier: 2, cost: WARD_COST, range: WARD_RANGE, charges: WARD_CHARGES, radius: WARD_RADIUS,
    blurb: `A dome on your units for ${WARD_TICKS / S} s: half damage, and no conversion, trance or hush.`,
  },
  {
    id: 'whirlwind', name: 'Whirlwind', tier: 3, cost: WHIRL_COST, range: WHIRL_RANGE, charges: WHIRL_CHARGES, radius: WHIRL_WANDER,
    blurb: `Wanders for ${WHIRL_TICKS / S} s, throwing units ${WHIRL_THROW_MIN}-${WHIRL_THROW_MAX} cells for ${WHIRL_DAMAGE}, uprooting trees, wrecking buildings.`,
  },
  {
    id: 'sinking_mire', name: 'Sinking Mire', tier: 3, cost: MIRE_COST, range: MIRE_RANGE, charges: MIRE_CHARGES, radius: MIRE_RADIUS,
    blurb: `Mire for ${MIRE_TICKS / S} s: units that step in sink and die; buildings sink. Paths go round it.`,
  },
  {
    id: 'earthshake', name: 'Earthshake', tier: 3, cost: SHAKE_COST, range: SHAKE_RANGE, charges: SHAKE_CHARGES, radius: SHAKE_RADIUS,
    blurb: 'The ground cracks and drops 1-2 steps: coasts flood, buildings fall, units are knocked down.',
  },
  {
    id: 'fire_mountain', name: 'Fire Mountain', tier: 4, cost: MOUNTAIN_COST, range: MOUNTAIN_RANGE, charges: MOUNTAIN_CHARGES, radius: MOUNTAIN_RADIUS,
    blurb: `A volcano rises; lava runs down it for ${LAVA_TICKS / S} s, killing and burning, then cools to rock.`,
  },
];

/** The spell bar's order (tier order), and its keys. */
export const SPELL_BAR: readonly number[] = [
  SPELL_BOLT, SPELL_SWARM, SPELL_BRIDGE, SPELL_LEVEL, SPELL_SKY, SPELL_WARD, SPELL_WHIRL, SPELL_MIRE, SPELL_SHAKE, SPELL_MOUNTAIN,
];
export const SPELL_KEYS: readonly string[] = ['Q', 'W', 'E', 'R', 'T', 'Y', 'U', 'I', 'O', 'P'];

/** Spell ids as commands name them, by SPELL_*. */
export const SPELL_NAMES: readonly string[] = SPELLS.map((s) => s.id);
