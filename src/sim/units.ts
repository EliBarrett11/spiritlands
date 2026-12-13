// Stage 8: the unit table. Every number for the four warriors (and the
// Lookout Tower's bonuses) is here, one constant per value, so DESIGN.md can
// copy it and the tests can check it. Times are ticks (10 a second), ranges
// are cells (grid steps), speeds are per cent of a Kin's walking speed.
//
// This module imports nothing from the rest of the sim but spells.ts (which
// imports nothing), so every other module can read it without an import cycle.

import { RAPTOR_HP, RAPTOR_SIGHT, RAPTOR_SPEED } from './spells';

/** Ticks per second (a test checks it matches state.TICK_RATE). */
const S = 10;

// Roles (the same numbers as entities.ts ROLE_*; a test checks they agree).
const KIN = 0, CALLER = 1, WANDERER = 2, SPEAR = 3, EMBER = 4, TRUTH = 5, SHADE = 6;

// --- Spearbearer
export const SPEAR_HP = 200;
export const SPEAR_SPEED = 100;
export const SPEAR_DAMAGE = 12;
export const SPEAR_ATTACK_TICKS = 1 * S;

// --- Emberthrower
export const EMBER_HP = 150;
export const EMBER_SPEED = 90;
/** Throwing range, cells. */
export const EMBER_RANGE = 6;
/** One fireball every 2.5 s. */
export const EMBER_RELOAD_TICKS = 25;
/** Ticks into a throw when the fireball leaves the hand (the sheet's release frame, 0.85 s into 1.52 s). */
export const EMBER_RELEASE_TICK = 9;
/**
 * Ticks a fireball is in the air at EMBER_RANGE (it lands where the target
 * stood when it was thrown). Stage 10: the flight follows the distance, in
 * proportion, between FIREBALL_FLIGHT_MIN and FIREBALL_FLIGHT_MAX.
 */
export const FIREBALL_FLIGHT_TICKS = 8;
export const FIREBALL_FLIGHT_MIN = 6;
export const FIREBALL_FLIGHT_MAX = 16;
/** Damage to the unit it lands on, and to everyone else within the splash. */
export const FIREBALL_DAMAGE = 18;
export const FIREBALL_SPLASH = 8;
/** A unit counts as hit squarely within this many tenths of a cell of the landing point... */
export const FIREBALL_DIRECT_TENTHS = 7;
/**
 * ...and takes splash within this many (1 cell: the neighbouring points.
 * A "cell" in ranges is a typical grid step, 4/5 of the longest; near the
 * middle of a cube face the steps are longest, so 1.5 reaches every
 * neighbour across, and the diagonals near face edges).
 */
export const FIREBALL_SPLASH_TENTHS = 15;
/** Fireballs do this many times their damage to buildings. */
export const FIREBALL_BUILDING_TIMES = 3;
/** A building hit by a fireball burns for this long, for this much more damage. */
export const FIREBALL_BURN_TICKS = 3 * S;
export const FIREBALL_BURN_DAMAGE = 10;
/** A tree hit squarely burns this long, then is a stump (its fire never spreads). */
export const TREE_BURN_TICKS = 4 * S;
/** The staff swat at melee range. */
export const EMBER_SWAT = 4;

// --- Truthsinger
export const TRUTH_HP = 120;
export const TRUTH_SPEED = 90;
/** Chanting reaches enemies within this many cells. */
export const CHANT_RANGE = 4;
/** Conversion times: Kin and Wanderers, then Spearbearers and Shades (8 s until stage 9). */
export const CONVERT_KIN_TICKS = 4 * S;
export const CONVERT_WARRIOR_TICKS = 6 * S;
/** A direct hit (not splash; stage 9) stops the chant this long (which frees the entranced). */
export const CHANT_HUSH_TICKS = 2 * S;
export const TRUTH_SWAT = 4;

// --- Shade
export const SHADE_HP = 120;
export const SHADE_SPEED = 110;
export const SHADE_DAMAGE = 10;
export const SHADE_ATTACK_TICKS = 1 * S;
/** Seen by enemies within this many tenths of a cell (2 cells)... */
export const SHADE_SEEN_TENTHS = 20;
/** ...by an enemy Truthsinger or an unmanned enemy tower within this many cells... */
export const SHADE_SPOT_RANGE = 6;
/** ...and for this long after it strikes or sabotages. */
export const SHADE_REVEAL_TICKS = 3 * S;
/** Sabotage: kneeling at the wall this long, then the building burns for this share of its health over this long. */
export const SABOTAGE_TICKS = 6 * S;
export const SABOTAGE_BURN_PERCENT = 50;
export const SABOTAGE_BURN_TICKS = 10 * S;

// --- The Kin's club (stage 9b)
/** A Kin's club: this much damage... */
export const KIN_CLUB_DAMAGE = 5;
/** ...once every 1.2 s... */
export const KIN_CLUB_TICKS = 12;
/** ...the blow landing this many ticks into the swing (the client times its swing animation by it). */
export const KIN_CLUB_HIT_TICK = 6;
/**
 * A Kin fighting back gives up once its attacker has been out of reach this
 * long (it chases it meanwhile), and goes back to what it was doing.
 */
export const KIN_FIGHT_BACK_TICKS = 3 * S;

// --- Every warrior
/** Melee swats (the Emberthrower's and Truthsinger's staffs) take this long. */
export const SWAT_TICKS = 1 * S;
/** Targets are compared in bands this many cells wide: the nearest band first, then the type it is strong against. */
export const TARGET_BAND = 2;

// --- The Lookout Tower (stage 8)
/** A unit inside sees (and reveals Shades) this far, cells. */
export const TOWER_SIGHT = 10;
/** An Emberthrower inside throws this much further. */
export const TOWER_EMBER_BONUS = 3;
/** A Spearbearer inside throws its spear this far, for this much, this often. */
export const TOWER_SPEAR_RANGE = 5;
export const TOWER_SPEAR_DAMAGE = 8;
export const TOWER_SPEAR_TICKS = 2 * S;
/** Ticks into a spear throw when it leaves the hand, and its flight. */
export const TOWER_SPEAR_RELEASE = 5;
export const SPEAR_FLIGHT_TICKS = 4;
/** Stage 10: a spear's flight follows the distance too (SPEAR_FLIGHT_TICKS at TOWER_SPEAR_RANGE). */
export const SPEAR_FLIGHT_MIN = 3;
export const SPEAR_FLIGHT_MAX = 8;
/** When the tower falls, the unit inside drops out with this share of its health. */
export const TOWER_DROP_PERCENT = 50;

export interface UnitStats {
  name: string;
  hp: number;
  /** Per cent of a Kin's walking speed. */
  speed: number;
  /** Melee damage and ticks per strike (0: no melee attack). */
  melee: number;
  meleeTicks: number;
  /** Throwing range (cells; 0: none). */
  range: number;
  /** Roles it is strong against: preferred as targets within the same range band. */
  strong: readonly number[];
}

/**
 * The table, by role (ROLE_*). The Spiritcaller and Wanderers are here for
 * their health and speed (the Spiritcaller's staff is in combat.ts); Kin
 * carry a club since stage 9b.
 */
export const UNITS: readonly UnitStats[] = [
  { name: 'Kin', hp: 100, speed: 100, melee: KIN_CLUB_DAMAGE, meleeTicks: KIN_CLUB_TICKS, range: 0, strong: [] },
  { name: 'Spiritcaller', hp: 300, speed: 100, melee: 0, meleeTicks: 0, range: 0, strong: [] },
  { name: 'Wanderer', hp: 100, speed: 50, melee: 0, meleeTicks: 0, range: 0, strong: [] },
  { name: 'Shieldbearer', hp: SPEAR_HP, speed: SPEAR_SPEED, melee: SPEAR_DAMAGE, meleeTicks: SPEAR_ATTACK_TICKS, range: 0, strong: [SHADE, TRUTH, EMBER] },
  { name: 'Emberthrower', hp: EMBER_HP, speed: EMBER_SPEED, melee: EMBER_SWAT, meleeTicks: SWAT_TICKS, range: EMBER_RANGE, strong: [SPEAR] },
  { name: 'Truthsinger', hp: TRUTH_HP, speed: TRUTH_SPEED, melee: TRUTH_SWAT, meleeTicks: SWAT_TICKS, range: 0, strong: [SPEAR, KIN] },
  { name: 'Shade', hp: SHADE_HP, speed: SHADE_SPEED, melee: SHADE_DAMAGE, meleeTicks: SHADE_ATTACK_TICKS, range: 0, strong: [EMBER] },
  // Stage 12: the Night Raptor (its dive is in spellbook.ts; the numbers in spells.ts).
  { name: 'Night Raptor', hp: RAPTOR_HP, speed: RAPTOR_SPEED, melee: 0, meleeTicks: 0, range: 0, strong: [] },
];

/** Health of each role (spirit.ts's MAX_HP is this). */
export const UNIT_HP: readonly number[] = UNITS.map((u) => u.hp);

/** Whether a Truthsinger can convert this role, and how long it takes (0: never). */
export function convertTicks(role: number): number {
  if (role === KIN || role === WANDERER) return CONVERT_KIN_TICKS;
  if (role === SPEAR || role === SHADE) return CONVERT_WARRIOR_TICKS;
  return 0; // Emberthrowers, Truthsingers and the Spiritcaller
}

void CALLER;

// --- Stage 10: sight (fog of war, fog.ts), healing (healing.ts), high ground
/** How far (cells) each role sees, by ROLE_* (Wanderers have no tribe, so their sight is never used). */
export const SIGHT: readonly number[] = [
  6, // Kin
  9, // Spiritcaller
  0, // Wanderer
  7, // Shieldbearer
  7, // Emberthrower
  7, // Truthsinger
  7, // Shade
  RAPTOR_SIGHT, // Night Raptor (stage 12)
];
/** Every building sees this far (a site too), the Spirit Circle further, and a manned Lookout Tower furthest. */
export const SIGHT_BUILDING = 5;
export const SIGHT_CIRCLE = 8;
export const SIGHT_TOWER = 10;
/** A ranged attack gets +1 cell per 2 height steps above its target, up to this many. */
export const RANGE_BONUS_MAX = 4;
/** Units and buildings see +1 cell per 2 height steps above the ground round them, up to this many. */
export const SIGHT_BONUS_MAX = 3;
/** Every unit heals HEAL_PER_SECOND hp a second once it hasn't been hurt for HEAL_DELAY_TICKS (10 s)... */
export const HEAL_DELAY_TICKS = 10 * S;
export const HEAL_PER_SECOND = 1;
/** ...and the Spiritcaller CALLER_HOME_HEAL a second instead within CALLER_HOME_RANGE cells of her own Spirit Circle. */
export const CALLER_HOME_HEAL = 5;
export const CALLER_HOME_RANGE = 6;

// --- Stage 11: every unit has its own space (spacing.ts)
/**
 * Body radius of each role (ROLE_*), in thousandths of a cell (grid step).
 * Two units on the ground never stand closer than the sum of their radii:
 * Kin and warriors 0.35, the Spiritcaller 0.4.
 */
export const BODY_RADIUS_MILLI: readonly number[] = [
  350, // Kin
  400, // Spiritcaller
  350, // Wanderer
  350, // Shieldbearer
  350, // Emberthrower
  350, // Truthsinger
  350, // Shade
  350, // Night Raptor (it flies: no body on the ground, spacing.ts)
];

// --- Stage 11b: the canoe and the balloon (vehicles.ts), and Wanderers drinking (spirit.ts)
/** Health of a canoe and a balloon. */
export const CANOE_HP = 250;
export const BALLOON_HP = 150;
/** Speed, per cent of a Kin's walking speed on the flat (a canoe on water, a balloon over anything). */
export const CANOE_SPEED = 130;
export const BALLOON_SPEED = 150;
/** Building one at a Dock / Balloon Lodge: wood (paid as it starts) and ticks (the Hard rival's trainPercent applies). */
export const CANOE_WOOD = 4;
export const CANOE_BUILD_TICKS = 20 * S;
export const BALLOON_WOOD = 6;
export const BALLOON_BUILD_TICKS = 25 * S;
/** Most canoes and balloons one tribe may have (those being built count). */
export const CANOE_MAX = 4;
export const BALLOON_MAX = 3;
/** How far (cells) each sees (fog of war): further than anything on the ground. */
export const SIGHT_CANOE = 8;
export const SIGHT_BALLOON = 10;
/** A wrecked canoe sinks for this long, a wrecked balloon falls for this long; then they are gone. */
export const CANOE_SINK_TICKS = 3 * S;
export const BALLOON_FALL_TICKS = 25;
/** A balloon lowers over this long to unload; it climbs BALLOON_CLIMB of BALLOON_ALT_FULL a tick as it flies off. */
export const BALLOON_LOWER_TICKS = 2 * S;
export const BALLOON_ALT_FULL = 100;
export const BALLOON_CLIMB = 5;
/** Damage each passenger takes when a balloon falls. */
export const FALL_DAMAGE = 30;
/** A unit in deep water (no land within one step) drowns after this long. */
export const DROWN_TICKS = 2 * S;
/** A unit boards from within this many tenths of a cell of a canoe, or of the ground under a balloon. */
export const BOARD_REACH_TENTHS = 25;
/** A canoe's body radius on the water (thousandths of a cell): two canoes keep twice this apart. */
export const CANOE_RADIUS_MILLI = 600;
/** Wanderers drink: a group whose home is within DRINK_RANGE cells of water... */
export const DRINK_RANGE = 6;
/** ...has a 1 in DRINK_CHANCE chance at each wander step to walk to the water's edge... */
export const DRINK_CHANCE = 5;
/** ...and drinks this long. */
export const DRINK_TICKS = 4 * S;
