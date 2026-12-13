// Stage 9: the spell book (stage 12: Elliott's 16 spells, charged one by one). Every spell number is here, one constant per value,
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

// --- spell ids (commands name them by SPELL_IDS; the numbers are part of the sim state).
// Stage 12: the book's order (Elliott's list), which is also the spell bar's.
export const SPELL_NONE = 0;
export const SPELL_BOLT = 1;
export const SPELL_CALL = 2;
export const SPELL_SWARM = 3;
export const SPELL_VEIL = 4;
export const SPELL_WARD = 5;
export const SPELL_BRIDGE = 6;
export const SPELL_SKY = 7;
export const SPELL_TRANCE = 8;
export const SPELL_WHIRL = 9;
export const SPELL_MIRE = 10;
export const SPELL_LEVEL = 11;
export const SPELL_SHAKE = 12;
export const SPELL_HUNGER = 13;
export const SPELL_EMBER = 14;
export const SPELL_RAPTOR = 15;
export const SPELL_MOUNTAIN = 16;
export const SPELL_COUNT = 17;

// --- kinds (the panel groups spells by kind; stage 12 has no tier gates)
export const KIND_ATTACK = 'attack';
export const KIND_PEOPLE = 'people';
export const KIND_LAND = 'land';
export const KIND_GREAT = 'great';
export type SpellKind = typeof KIND_ATTACK | typeof KIND_PEOPLE | typeof KIND_LAND | typeof KIND_GREAT;

// --- charging (stage 12; spirit.ts's updateMana shares the income)
/**
 * Spare mana (income with nothing to charge) goes to a reserve of at most
 * this much (whole mana; the sim keeps hundredths). While anything charges,
 * the reserve flows into the charging spells RESERVE_DRAIN times as fast as
 * the income does (on top of it), so it empties at double rate.
 */
export const RESERVE_CAP = 200;
export const RESERVE_DRAIN = 1;
/** Spells charging when a match starts (no charges stored). */
export const START_CHARGING: readonly number[] = [SPELL_BOLT, SPELL_CALL];

// Stage 12: every spell's COST is its charge cost (whole mana for one stored
// charge) and CHARGES the most it stores.

// --- 1 Spirit Bolt (stage 5)
export const BOLT_COST = 25;
export const BOLT_RANGE = 12;
export const BOLT_CHARGES = 4;
/** Ticks the orb flies from the staff to the target. */
export const BOLT_FLIGHT_TICKS = 5;
/** Blast radius (cells), and the damage at its centre (half that at the edge). */
export const BOLT_RADIUS = 2;
export const BOLT_DAMAGE = 60;
/** Units are thrown this far (cells): the most at the centre, the least at the edge (stage 12: far enough to reach deep water). */
export const BOLT_THROW_MAX = 4;
export const BOLT_THROW_MIN = 2;
/** Stage 12: a building in the blast takes this much, and burns BOLT_BURN_DAMAGE more over BOLT_BURN_TICKS. */
export const BOLT_BUILDING_DAMAGE = 40;
export const BOLT_BURN_DAMAGE = 20;
export const BOLT_BURN_TICKS = 3 * S;
/** Stage 12: a thrown unit (any throw) that lands this many height units or more below where it left takes FALL_DAMAGE (units.ts). */
export const THROW_FALL_HEIGHT = 3 * HEIGHT_STEP;

// --- 2 Call of Kin (stage 12)
export const CALL_COST = 30;
export const CALL_RANGE = 20;
export const CALL_CHARGES = 3;
/** Every Wanderer within this many cells of the target joins at once. */
export const CALL_RADIUS = 3;

// --- 3 Stinging Swarm
export const SWARM_COST = 60;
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

// --- 4 Mist Veil (stage 12)
export const VEIL_COST = 70;
export const VEIL_RANGE = 10;
export const VEIL_CHARGES = 3;
/** Own units (never the Spiritcaller) within this many cells are veiled for this long: hidden as Shades are, until they attack. */
export const VEIL_RADIUS = 2;
export const VEIL_TICKS = 20 * S;

// --- 5 Spirit Ward
export const WARD_COST = 90;
export const WARD_RANGE = 10;
export const WARD_CHARGES = 2;
/** Own units within this many cells of the target are warded, for this long. */
export const WARD_RADIUS = 3;
export const WARD_TICKS = 15 * S;
/** Warded units take this share (per cent) of damage, and can't be thrown, converted, entranced or hushed. */
export const WARD_DAMAGE_PERCENT = 10;

// --- 6 Land Bridge (stage 5)
export const BRIDGE_COST = 80;
export const BRIDGE_RANGE = 15;
export const BRIDGE_CHARGES = 3;
/** Height the strip is raised to (2 steps above sea level). It never lowers land. */
export const BRIDGE_HEIGHT = 2 * HEIGHT_STEP;
/** Ticks the rising front takes to roll from the near end to the far end. */
export const BRIDGE_ROLL_TICKS = 20;
/** Height a point under the front rises per tick. */
export const BRIDGE_RISE = 8;
/** Longest a bridge effect runs (ticks), whatever happens. */
export const BRIDGE_MAX_TICKS = 40;

// --- 7 Sky Spear
export const SKY_COST = 120;
export const SKY_RANGE = 14;
export const SKY_CHARGES = 3;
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

// --- 8 Trance Song (stage 12)
export const TRANCE_COST = 150;
export const TRANCE_RANGE = 12;
export const TRANCE_CHARGES = 2;
/** Enemy followers (never a Spiritcaller, never warded) within this many cells fight for the caster's tribe for this long, then return. */
export const TRANCE_RADIUS = 2;
export const TRANCE_TICKS = 20 * S;

// --- 9 Whirlwind
export const WHIRL_COST = 200;
export const WHIRL_RANGE = 12;
export const WHIRL_CHARGES = 2;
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

// --- 10 Sinking Mire
export const MIRE_COST = 180;
export const MIRE_RANGE = 12;
export const MIRE_CHARGES = 2;
/** This many cells round the target are mire for this long. */
export const MIRE_RADIUS = 3;
export const MIRE_TICKS = 60 * S;
/** A unit that steps in (not a Spiritcaller) sinks and dies over this long. */
export const MIRE_SINK_TICKS = 2 * S;

// --- 11 Level Ground
export const LEVEL_COST = 70;
export const LEVEL_RANGE = 12;
export const LEVEL_CHARGES = 3;
/** Flattens this many cells round the target to the centre's height, over this long. */
export const LEVEL_RADIUS = 4;
export const LEVEL_TICKS = 2 * S;

// --- 12 Earthshake
export const SHAKE_COST = 280;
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
/** Stage 12: fire fissures (the match RNG picks how many, where and which way), each up to FISSURE_LENGTH points long. */
export const FISSURE_MIN = 3;
export const FISSURE_MAX = 5;
export const FISSURE_LENGTH = 6;
/** A fissure drops this much more than the plate round it (over the shake), so one near the coast lets the sea in. */
export const FISSURE_DROP = 2 * HEIGHT_STEP;
/** The fissures burn this long from the start of the shake. */
export const FISSURE_TICKS = 8 * S;
/** Units on a fissure take this much a second (dealt once a second). */
export const FISSURE_DAMAGE = 15;
/** Buildings with a footprint point within this many cells of a fissure catch fire, for this much over this long. */
export const FISSURE_BURN_CELLS = 1;
export const FISSURE_BURN_DAMAGE = 60;
export const FISSURE_BURN_TICKS = 5 * S;

// --- 13 Sea's Hunger (stage 12)
export const HUNGER_COST = 220;
export const HUNGER_RANGE = 14;
export const HUNGER_CHARGES = 2;
/** The land within this many cells sinks to HUNGER_DEPTH (below sea level) over HUNGER_TICKS. */
export const HUNGER_RADIUS = 3;
export const HUNGER_TICKS = 3 * S;
export const HUNGER_DEPTH = -2 * HEIGHT_STEP;

// --- 14 Ember Rain (stage 12)
export const EMBER_COST = 260;
export const EMBER_RANGE = 12;
export const EMBER_CHARGES = 1;
/** EMBER_STONES stones fall at points the match RNG picks within EMBER_RADIUS cells, spread over EMBER_TICKS. */
export const EMBER_RADIUS = 4;
export const EMBER_STONES = 12;
export const EMBER_TICKS = 5 * S;
/** Each stone: this much to everyone within EMBER_HIT_CELLS; buildings and trees there catch fire. */
export const EMBER_DAMAGE = 40;
export const EMBER_HIT_CELLS = 1;
export const EMBER_BURN_DAMAGE = 60;
export const EMBER_BURN_TICKS = 5 * S;

// --- 15 Night Raptor (stage 12): a unit (ROLE_RAPTOR) of the caster's tribe
/**
 * Stage 12 balance: 1100, up from the book's 450. With no tier gates, a
 * tribe on Normal income that charged only this from the start had it at
 * 2:50 (median of the sweep); on the median income it now takes 10 minutes.
 */
export const RAPTOR_COST = 1100;
export const RAPTOR_RANGE = 14;
export const RAPTOR_CHARGES = 1;
/** It lives this long, flying over anything at RAPTOR_SPEED (per cent of a Kin's walk). */
export const RAPTOR_TICKS = 30 * S;
export const RAPTOR_SPEED = 200;
/** Health (Emberthrowers, the tower and spells can hit it; melee can't reach it). */
export const RAPTOR_HP = 400;
/** It dives on its prey (the nearest enemy follower it can see) within RAPTOR_DIVE_TENTHS, for this much, every RAPTOR_DIVE_TICKS. */
export const RAPTOR_DAMAGE = 80;
export const RAPTOR_DIVE_TICKS = 2 * S;
export const RAPTOR_DIVE_TENTHS = 10;
/** It looks for prey within this many cells of itself. */
export const RAPTOR_HUNT_CELLS = 12;
/** How far it sees (fog of war). */
export const RAPTOR_SIGHT = 8;

// --- 16 Fire Mountain
/** Stage 12 balance: 1200, up from 500 (ready at 3:12 on the median Normal income; now about 11 minutes). */
export const MOUNTAIN_COST = 1200;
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
  /** Stage 12: what the panel groups it under. */
  kind: SpellKind | '';
  /** A label only (for the AI and balance): stage 12 has no tier gates. */
  tier: number;
  /** Charge cost: whole mana for one stored charge. */
  cost: number;
  /** Cells from the Spiritcaller to the target. */
  range: number;
  /** Most charges stored. */
  charges: number;
  /** Cells round the target it works on (for the targeting ring; 0: a line or a point). */
  radius: number;
  /** One line for the tooltip. */
  blurb: string;
}

/** The table, by SPELL_* (the book's order). */
export const SPELLS: readonly SpellStats[] = [
  { id: '', name: '', kind: '', tier: 0, cost: 0, range: 0, charges: 0, radius: 0, blurb: '' },
  {
    id: 'spirit_bolt', name: 'Spirit Bolt', kind: KIND_ATTACK, tier: 1, cost: BOLT_COST, range: BOLT_RANGE, charges: BOLT_CHARGES, radius: BOLT_RADIUS,
    blurb: `An orb that blasts everyone within ${BOLT_RADIUS} cells for up to ${BOLT_DAMAGE} and throws them; buildings take ${BOLT_BUILDING_DAMAGE} and burn.`,
  },
  {
    id: 'call_of_kin', name: 'Call of Kin', kind: KIND_PEOPLE, tier: 1, cost: CALL_COST, range: CALL_RANGE, charges: CALL_CHARGES, radius: CALL_RADIUS,
    blurb: `Every Wanderer within ${CALL_RADIUS} cells of the target joins your tribe at once and walks home.`,
  },
  {
    id: 'stinging_swarm', name: 'Stinging Swarm', kind: KIND_ATTACK, tier: 1, cost: SWARM_COST, range: SWARM_RANGE, charges: SWARM_CHARGES, radius: SWARM_RADIUS,
    blurb: `Spirit hornets for ${SWARM_TICKS / S} s: everyone inside panics and runs, stung ${SWARM_DAMAGE} a second; lodges empty.`,
  },
  {
    id: 'mist_veil', name: 'Mist Veil', kind: KIND_PEOPLE, tier: 2, cost: VEIL_COST, range: VEIL_RANGE, charges: VEIL_CHARGES, radius: VEIL_RADIUS,
    blurb: `Your units within ${VEIL_RADIUS} cells are hidden for ${VEIL_TICKS / S} s, as Shades are, until they attack.`,
  },
  {
    id: 'spirit_ward', name: 'Spirit Ward', kind: KIND_PEOPLE, tier: 2, cost: WARD_COST, range: WARD_RANGE, charges: WARD_CHARGES, radius: WARD_RADIUS,
    blurb: `A dome on your units for ${WARD_TICKS / S} s: ${WARD_DAMAGE_PERCENT}% damage, and no throws, conversion or trance.`,
  },
  {
    id: 'land_bridge', name: 'Land Bridge', kind: KIND_LAND, tier: 1, cost: BRIDGE_COST, range: BRIDGE_RANGE, charges: BRIDGE_CHARGES, radius: 0,
    blurb: 'Raises a strip of land from the shore toward the target, across water.',
  },
  {
    id: 'sky_spear', name: 'Sky Spear', kind: KIND_ATTACK, tier: 2, cost: SKY_COST, range: SKY_RANGE, charges: SKY_CHARGES, radius: 1,
    blurb: `Lightning: ${SKY_DAMAGE} to the one struck, ${SKY_SPLASH} round it, and buildings and trees there catch fire.`,
  },
  {
    id: 'trance_song', name: 'Trance Song', kind: KIND_PEOPLE, tier: 3, cost: TRANCE_COST, range: TRANCE_RANGE, charges: TRANCE_CHARGES, radius: TRANCE_RADIUS,
    blurb: `Enemy followers within ${TRANCE_RADIUS} cells fight for you for ${TRANCE_TICKS / S} s, then go back. A Ward stops it.`,
  },
  {
    id: 'whirlwind', name: 'Whirlwind', kind: KIND_ATTACK, tier: 3, cost: WHIRL_COST, range: WHIRL_RANGE, charges: WHIRL_CHARGES, radius: WHIRL_WANDER,
    blurb: `Wanders for ${WHIRL_TICKS / S} s, throwing units ${WHIRL_THROW_MIN}-${WHIRL_THROW_MAX} cells for ${WHIRL_DAMAGE}, uprooting trees, wrecking buildings.`,
  },
  {
    id: 'sinking_mire', name: 'Sinking Mire', kind: KIND_LAND, tier: 3, cost: MIRE_COST, range: MIRE_RANGE, charges: MIRE_CHARGES, radius: MIRE_RADIUS,
    blurb: `Mire for ${MIRE_TICKS / S} s: units that step in sink and die; buildings sink. Paths go round it.`,
  },
  {
    id: 'level_ground', name: 'Level Ground', kind: KIND_LAND, tier: 2, cost: LEVEL_COST, range: LEVEL_RANGE, charges: LEVEL_CHARGES, radius: LEVEL_RADIUS,
    blurb: `Flattens ${LEVEL_RADIUS} cells round the target to the centre's height, for room to build.`,
  },
  {
    id: 'earthshake', name: 'Earthshake', kind: KIND_LAND, tier: 3, cost: SHAKE_COST, range: SHAKE_RANGE, charges: SHAKE_CHARGES, radius: SHAKE_RADIUS,
    blurb: `The ground cracks and drops 1-2 steps; fire fissures burn for ${FISSURE_TICKS / S} s and let the sea in where they sink below it.`,
  },
  {
    id: 'seas_hunger', name: "Sea's Hunger", kind: KIND_LAND, tier: 3, cost: HUNGER_COST, range: HUNGER_RANGE, charges: HUNGER_CHARGES, radius: HUNGER_RADIUS,
    blurb: `The land within ${HUNGER_RADIUS} cells sinks below the sea over ${HUNGER_TICKS / S} s: buildings are wrecked, units drown.`,
  },
  {
    id: 'ember_rain', name: 'Ember Rain', kind: KIND_ATTACK, tier: 3, cost: EMBER_COST, range: EMBER_RANGE, charges: EMBER_CHARGES, radius: EMBER_RADIUS,
    blurb: `${EMBER_STONES} burning stones over ${EMBER_TICKS / S} s within ${EMBER_RADIUS} cells: ${EMBER_DAMAGE} each, setting buildings and trees alight.`,
  },
  {
    id: 'night_raptor', name: 'Night Raptor', kind: KIND_GREAT, tier: 4, cost: RAPTOR_COST, range: RAPTOR_RANGE, charges: RAPTOR_CHARGES, radius: 0,
    blurb: `A spirit bird hunts enemy followers for ${RAPTOR_TICKS / S} s, diving for ${RAPTOR_DAMAGE} every ${RAPTOR_DIVE_TICKS / S} s. ${RAPTOR_HP} health.`,
  },
  {
    id: 'fire_mountain', name: 'Fire Mountain', kind: KIND_GREAT, tier: 4, cost: MOUNTAIN_COST, range: MOUNTAIN_RANGE, charges: MOUNTAIN_CHARGES, radius: MOUNTAIN_RADIUS,
    blurb: `A volcano rises; lava runs down it for ${LAVA_TICKS / S} s, killing and burning, then cools to rock.`,
  },
];

/** The spell bar's order (the book's), and its keys: spells 1 to 10 on Q to P, 11 to 16 on Shift+Q to Shift+Y. */
export const SPELL_BAR: readonly number[] = SPELLS.map((_, k) => k).filter((k) => k > 0);
export const SPELL_KEYS: readonly string[] = [
  'Q', 'W', 'E', 'R', 'T', 'Y', 'U', 'I', 'O', 'P', 'Shift+Q', 'Shift+W', 'Shift+E', 'Shift+R', 'Shift+T', 'Shift+Y',
];

/** Spell ids as commands name them, by SPELL_*. */
export const SPELL_NAMES: readonly string[] = SPELLS.map((s) => s.id);
