// Draws the sim's entities: Kin, the Spiritcaller, Wanderers, trees, lodges,
// the Spirit Circle and wood piles, with the v4 art.
//
// Positions come from the sim (a face and grid coordinates); heights come
// from the displayed terrain, so units ride the land as it is sculpted. Unit
// positions are interpolated between ticks. People play their animation
// sheets (anims.ts) where they have one: walks by the ground covered, the
// chop on the sim's chop timer, the cast on its release tick, prayer in,
// loop and out. Without a sheet the single picture is animated in code
// (poses.ts). The random phase per unit is visual only and never touches the sim.
//
// Units and trees are billboards facing the camera with their base pinned to
// the ground; every sprite is sorted by its base point. Stage 11h: every
// building (each type, the Spirit Circle, the Campfire) is its model
// (model/lodgeView.ts), assembling bottom up as it is built, burning,
// charred and caving in, with a soft contact shadow.

import { emberHandPoints } from './fx/emberHands';
import type { ReliefView } from './relief/reliefView'; // stage 11c (relief)
import * as THREE from 'three';
import type { MatchState } from '../sim/state';
import { FACES } from '../sim/planet';
import {
  type Entity, type Kin, type Lodge, type WoodPile, KIN_HEIGHT_MILLI, TREE_HEIGHT_MILLI, CIRCLE_WIDTH_MILLI,
  PILE_HEIGHT_MILLI,
  KIND_CIRCLE, KIND_KIN, KIND_LODGE, KIND_TREE, KIND_WOODPILE, ROLE_CALLER, ROLE_KIN, ROLE_WANDERER, TREE_ORANGE, TREE_PINE,
  ROLE_EMBER, ROLE_SHADE, ROLE_SPEAR, ROLE_TRUTH, isRaptor,
} from '../sim/entities';
import { MIRE_SINK_TICKS } from '../sim/spells';
import {
  KIN_BUILDING, KIN_CASTING, KIN_CHOPPING, KIN_DEAD, KIN_DYING, KIN_FIGHTING, KIN_HOME, KIN_IDLE, KIN_PRAYING, KIN_THROWN, JOB_NONE,
  KIN_MOVING, CHOP_STRIKE_TICKS, CHOP_TICKS, KIN_CHANTING, KIN_SABOTAGE, KIN_TOWER,
  KIN_DANCING, KIN_LEVELLING, KIN_QUEUING, JOB_GUARDCALLER, KIN_DRINKING,
  KIN_ABOARD, // stage 11b
} from '../sim/kin';
import { EMBER_RELOAD_TICKS, EMBER_RELEASE_TICK, KIN_CLUB_TICKS, KIN_CLUB_HIT_TICK, SABOTAGE_TICKS } from '../sim/units';
import { BT_CAMPFIRE, BT_HUT, BUILDING_TYPES, FACING_DIRS, sideLo } from '../sim/buildings';
import { BUILD_WORK, LEVEL_JUMP_TICKS, LODGE_BUILD, LODGE_HAUL, LODGE_LEVEL, WRECK_TICKS, waitingForWood } from '../sim/lodges';
import { ATTACK_TICKS, HIT_TICK } from '../sim/combat';
import { PILE_MAX } from '../sim/woodpiles';
import { TREE_FULL } from '../sim/trees';
import { CAST_TICKS, CONVERT_TICKS, DEATH_TICKS, MAX_HP, THROW_TICKS, isActive } from '../sim/spirit';
import { CAST_RELEASE, emptyPose, unitPose, type PoseState } from './poses';
import {
  ANIM_BLEND_S, type AnimData, type AnimLibrary, deathTime, frameSlot, idleTime, loopTime, onceTime, periodOf, prayFrame,
  sectionLength, strikeTime, walkTime,
  CALLER_PRAY_AFTER_S, backFrame, castSheet, hurtTime, jumpTime, landTime, ragdollTime, rawSlot, turnStep,
  DRINK_S, DRINK_DRIP_FRAMES, DRINK_SCOOP_FRAME, SABOTAGE_FLARE_S, SABOTAGE_SPARK_FRAMES, drinkFrame, knockBack, sabotageFrame, turnSquash,
} from './anims';
import { SPELLS } from '../sim/spells';
import { HEIGHT_SCALE, PLANET_RADIUS, type PlanetView } from './planetMesh';
import { buildDepthMap, type PackedAtlas, type SpriteFrame } from './spriteAtlas';
import { FOG_SEEN, type FogMatch, type FogView } from './fogView';
import { reachOf } from '../sim/fog';
import { facingVector } from './buildingViews';
import {
  COLLAPSED_PROGRESS, FALL_BAND, SETTLE_BAND, collapseProgress, lodgePlacement, modelBuildProgress, modelBuildings, modelWorldPerStep, newPlacement,
  type LodgeFx,
} from './model/lodgeView';
import { modelFootprint } from './model/registry';
import {
  PRAYER_CLEAR_CELLS, PRAYER_PATH_DECAL_STEPS, burnState, circleStoneRadius, clearOfStones, towerStandPoint, typicalStep,
} from './model/buildingRules';

/** Where a point of a building's box is (fractions of its width from the left and of its height from the top, as the camera sees it). */
export type PicturePoint = (fx: number, fy: number, out?: THREE.Vector3) => THREE.Vector3;
const _ghostPlace = newPlacement();
import {
  DECAL_ARROW, DECAL_PLOT, DECAL_PLOT_ROUND,
  DECAL_GHOST_PLOT, DECAL_GHOST_PLOT_ROUND, DECAL_PRAYER_PATH, DECAL_CONTACT, DECAL_TRIBE, DECAL_ENEMY, DECAL_HOVER, DECAL_SELECT, DECAL_SHADOW, DecalBatch, SpriteBatch,
} from './spriteBatch';

const TREE_SPRITES = ['tree_orange', 'tree_spirit', 'tree_pine'];
/** Height of each tree species relative to the others (the pine stands tallest). */
const TREE_SPECIES_SCALE = [1, 1.05, 1.15];
/** Sprite height by growth (stump, two young stages, grown), relative to a grown tree. */
const YOUNG_SCALE = [0.5, 0.38, 0.68, 1];
/** A stump's height, relative to a Kin. */
const STUMP_KIN = 0.55;
/**
 * Every picture the game draws (buildings come in as view sets). People are
 * single images; fx_log and fx_pole are drawn in code when the atlas is packed.
 */
export const SPRITE_IDS = [
  'kin_idle', 'kin_carry_idle', 'spiritcaller_idle', 'spearbearer_idle', 'wanderer_idle',
  'emberthrower_idle', 'truthsinger_idle', 'shade_idle',
  'tree_orange', 'tree_spirit', 'tree_pine', 'stump', 'woodpile', 'fx_log', 'fx_pole',
  // Animation sheets (stage 5d).
  'kin_walk', 'kin_carry_walk', 'kin_chop', 'kin_pray', 'spiritcaller_walk', 'spiritcaller_cast', 'wanderer_walk',
  // Stage 5e: idles, deaths, the build swing, and the new units' actions.
  'kin_idle_loop', 'spiritcaller_idle_loop', 'spearbearer_idle_loop', 'emberthrower_idle_loop', 'truthsinger_idle_loop',
  'kin_die', 'spiritcaller_die', 'spearbearer_die', 'emberthrower_die', 'truthsinger_die',
  'kin_build', 'spearbearer_attack', 'emberthrower_throw', 'truthsinger_chant',
  // Stage 9b: the v5 sheets.
  'kin_attack', 'kin_hurt', 'kin_jump', 'kin_ragdoll', 'kin_land', 'kin_dance', 'kin_turn',
  'spiritcaller_attack', 'spiritcaller_hurt', 'spiritcaller_ragdoll', 'spiritcaller_land', 'spiritcaller_dance', 'spiritcaller_turn',
  'spiritcaller_pray', 'spiritcaller_cast_big',
  // Stage 9c: the v5 Shieldbearer (ids keep "spearbearer") and Emberthrower.
  'spearbearer_walk', 'spearbearer_turn', 'spearbearer_hurt', 'spearbearer_ragdoll', 'spearbearer_land', 'spearbearer_pray',
  'spearbearer_dance',
  'emberthrower_walk', 'emberthrower_turn', 'emberthrower_hurt', 'emberthrower_ragdoll', 'emberthrower_land', 'emberthrower_pray',
  // Stage 11b: the v5 Truthsinger, Shade and Wanderer (their v4 art is retired), and the Emberthrower's dance.
  'truthsinger_walk', 'truthsinger_turn', 'truthsinger_attack', 'truthsinger_hurt', 'truthsinger_ragdoll', 'truthsinger_land',
  'truthsinger_pray', 'truthsinger_dance',
  'shade_idle_loop', 'shade_walk', 'shade_turn', 'shade_attack', 'shade_sabotage', 'shade_hurt', 'shade_die', 'shade_ragdoll',
  'shade_land', 'shade_pray', 'shade_dance',
  'wanderer_idle_loop', 'wanderer_drink', 'wanderer_ragdoll', 'wanderer_land', 'wanderer_die',
  'emberthrower_dance',
] as const;

/**
 * Sheets the game uses when the art has them, and does without until then
 * (packed only if the atlas lists them). Stage 9c listed the Emberthrower's
 * dance here; stage 11b's art brought it, so none is waiting now.
 */
export const OPTIONAL_SHEETS: readonly string[] = [];

/** The ids to pack: every picture, and the optional sheets the atlas has. */
export function packIds(animations: Record<string, unknown> | undefined): string[] {
  return [...SPRITE_IDS, ...OPTIONAL_SHEETS.filter((id) => animations?.[id])];
}

/**
 * Each role's pictures: its still, the prefix of its sheets (prefix_idle_loop,
 * prefix_die), its walk sheet (none: the still walks in code) and its action
 * (played over and over by ?debug=anims).
 */
export const ROLE_ART: Record<number, { still: string; prefix: string; walk?: string; action: string; actionMode: 'loop' | 'strike' }> = {
  [ROLE_KIN]: { still: 'kin_idle', prefix: 'kin', walk: 'kin_walk', action: 'kin_build', actionMode: 'strike' },
  [ROLE_CALLER]: { still: 'spiritcaller_idle', prefix: 'spiritcaller', walk: 'spiritcaller_walk', action: 'spiritcaller_cast', actionMode: 'loop' },
  [ROLE_WANDERER]: { still: 'wanderer_idle', prefix: 'wanderer', walk: 'wanderer_walk', action: 'wanderer_drink', actionMode: 'loop' },
  [ROLE_SPEAR]: { still: 'spearbearer_idle', prefix: 'spearbearer', walk: 'spearbearer_walk', action: 'spearbearer_attack', actionMode: 'strike' },
  [ROLE_EMBER]: { still: 'emberthrower_idle', prefix: 'emberthrower', walk: 'emberthrower_walk', action: 'emberthrower_throw', actionMode: 'loop' },
  [ROLE_TRUTH]: { still: 'truthsinger_idle', prefix: 'truthsinger', walk: 'truthsinger_walk', action: 'truthsinger_chant', actionMode: 'loop' },
  [ROLE_SHADE]: { still: 'shade_idle', prefix: 'shade', walk: 'shade_walk', action: 'shade_sabotage', actionMode: 'loop' },
};
/** Idle loops run between these speeds, one per unit (client only). */
const IDLE_SPEED_MIN = 0.85;
const IDLE_SPEED_MAX = 1.15;
/** After the sim is done with a dead unit, its last death frame stays this long, then fades. */
const CORPSE_HOLD_S = 1.2;
/** Stage 12: how long a Wanderer won by Call of Kin holds its arms up. */
const UPLIFT_S = 1.3;
const CORPSE_FADE_S = 0.8;
/** The Kin's build swing: seconds per hammer stroke. */
const BUILD_PERIOD_S = 0.95;

/** A soft contact shadow under buildings (the pad is gone); false turns it off. */
export const CONTACT_SHADOWS = true;
/**
 * Tribe ground markers (stage 7): the soft ellipse under each tribe unit.
 * Its strength is TRIBE_MARKER_NEAR fully zoomed in, rising to
 * TRIBE_MARKER_FAR zoomed out (where faces and sashes are too small to read).
 * Shown on ?debug=anims.
 */
export const TRIBE_MARKER_NEAR = 0.35;
export const TRIBE_MARKER_FAR = 0.95;
/** The marker's radius in cells: TRIBE_MARKER_CELLS fully zoomed in, growing to TRIBE_MARKER_CELLS_FAR zoomed out. */
export const TRIBE_MARKER_CELLS = 0.3;
export const TRIBE_MARKER_CELLS_FAR = 0.6;

/** Stage 11: depth pulled toward the camera at a unit's feet, and at a building pixel's ground point (cells). */
export const FOOT_DEPTH_BIAS_CELLS = 0.15;
export const BUILDING_DEPTH_BIAS_CELLS = 0.3;
/** Stage 11: how far past the footprint a plot mark may reach (cells); the walkway ring is 1 cell. */
export const FOUNDATION_MARGIN_CELLS = 0.85;

/**
 * Stage 11: a plot or foundation lined up with the building's picture
 * rather than the grid. Pictures always face the camera, so the plot's
 * local x runs along the camera's right (on the ground), and its half
 * extents (cells) are the footprint's extents seen along that axis and the
 * one across it: a square footprint gets a square plot at every camera
 * turn (the size of its turned outline), a round building a circle that
 * covers its footprint. `side` and `depth` are the footprint's axes (unit
 * vectors on the ground), `camRight` the camera's right.
 */
export function alignedPlot(
  up: THREE.Vector3, side: THREE.Vector3, depth: THREE.Vector3, camRight: THREE.Vector3, fw: number, fd: number, round: boolean,
  axis: THREE.Vector3,
): { hx: number; hy: number } {
  axis.copy(camRight).addScaledVector(up, -camRight.dot(up));
  if (axis.lengthSq() < 1e-10) axis.copy(side);
  axis.normalize();
  if (round) {
    const r = Math.hypot(fw, fd) / 2;
    return { hx: r, hy: r };
  }
  const across = _apA.crossVectors(up, axis).normalize();
  return {
    hx: 0.5 * (fw * Math.abs(side.dot(axis)) + fd * Math.abs(depth.dot(axis))),
    hy: 0.5 * (fw * Math.abs(side.dot(across)) + fd * Math.abs(depth.dot(across))),
  };
}
const _apA = new THREE.Vector3();

/** Own units hidden behind a building or tree are drawn as a faint tribe-coloured silhouette. */
export const SILHOUETTES = true;
/** How long a burnt-out lodge's charred remains stay after the sim removes it (seconds), and their fade. */
const RUIN_S = 12;
const RUIN_FADE_S = 3;

// --- building sizes

/** Every lodge reserves a 3 x 3 cell square (its 3 x 3 grid points and half a cell around them). */
export const LODGE_FOOTPRINT_CELLS = 3;

/** 11h(H): a building's plot mark (site, ghost): its sim footprint (cells), round for the round buildings. */
export interface BuildingPlot {
  footprint: readonly [number, number];
  round: boolean;
}
const ROUND_PLOTS = new Set(['truth_lodge', 'campfire']);
/** The plot mark of a building type (BT_* in sim/buildings.ts). */
export function plotOf(btype: number): BuildingPlot {
  const t = BUILDING_TYPES[btype] ?? BUILDING_TYPES[0]!;
  return { footprint: [t.width, t.depth], round: ROUND_PLOTS.has(t.name) };
}

/** Which stage picture a lodge shows: site while levelling and hauling, frame while building, then the hut. */
export function lodgeStage(l: Lodge, alpha = 0): 'site' | 'frame' | 'finished' | 'charred' {
  if (l.wreck) return lodgeLook(l, alpha).char >= CHARRED_AT ? 'charred' : 'finished';
  if (l.built) return 'finished';
  return l.phase === LODGE_BUILD ? 'frame' : 'site';
}
/** How far a fire has burnt (lodgeLook's char) when the hut gives way to the charred picture. */
const CHARRED_AT = 0.85;


/**
 * Grid coordinates (floats) of the middle of a building's footprint: its
 * anchor point for odd sizes, half a step toward the positive side for even.
 */
export function footprintCentre(gi: number, gj: number, btype: number, facing: number): [number, number] {
  const t = BUILDING_TYPES[btype] ?? BUILDING_TYPES[0]!;
  const a = sideLo(t.width) + (t.width - 1) / 2;
  const b = sideLo(t.depth) + (t.depth - 1) / 2;
  const [di, dj] = FACING_DIRS[facing & 3]!;
  const [pi, pj] = FACING_DIRS[(facing + 1) & 3]!;
  return [gi + a * pi + b * di, gj + a * pj + b * dj];
}

/** Direction of a building's footprint middle. */
export function buildingDir(n: number, face: number, gi: number, gj: number, btype: number, facing: number, out: THREE.Vector3): THREE.Vector3 {
  const [ci, cj] = footprintCentre(gi, gj, btype, facing);
  return positionDir(n, face, Math.round(ci * 65536), Math.round(cj * 65536), out);
}

/** How a lodge looks at a stage, all drawn from the one hut picture. */
export interface LodgeLook {
  /** Stage 9b: how far a burning ruin has broken up (holes, scorched edges), 0..1. */
  holes?: number;
  /** Share of the hut shown, from the ground up (1: whole). */
  reveal: number;
  /** Scaffolding poles standing (0 none .. 1 all). */
  scaffold: number;
  /** Burnt toward charcoal, 0..1. */
  char: number;
  /** Collapse: 1 standing, falling toward 0.3 as it caves in. */
  stand: number;
}

/** Scaffolding poles around a site, by construction phase (levelling, hauling, building). */
const SCAFFOLD = { level: 0.34, haul: 0.67 };

/** A lodge's look from its sim state (`alpha` smooths the tick-based timers). */
export function lodgeLook(l: Lodge, alpha = 0): LodgeLook {
  if (l.wreck) {
    const t = Math.min(1, Math.max(0, (WRECK_TICKS - l.wreck + alpha) / WRECK_TICKS));
    const cave = Math.max(0, (t - 0.55) / 0.45);
    return { reveal: 1, scaffold: 0, char: Math.min(1, t / 0.5), stand: 1 - 0.7 * cave * cave, holes: Math.max(0, Math.min(1, (t - 0.45) / 0.5)) };
  }
  if (l.built) return { reveal: 1, scaffold: 0, char: 0, stand: 1 };
  if (l.phase === LODGE_LEVEL) return { reveal: 0, scaffold: SCAFFOLD.level, char: 0, stand: 1 };
  if (l.phase === LODGE_HAUL || l.phase !== LODGE_BUILD) return { reveal: 0, scaffold: SCAFFOLD.haul, char: 0, stand: 1 };
  return { reveal: 0.06 + 0.94 * Math.min(1, l.progress / BUILD_WORK), scaffold: 1, char: 0, stand: 1 };
}

/**
 * A building drawn this frame, for its effects (stage 5e): its type and
 * stage, whether it is lived in, how far it has burnt, and where a point of
 * its picture (fractions of the width from the left and of the height from
 * the top) is in the world, leaned as the shader leans it.
 */
export interface DrawnBuilding {
  id: number;
  btype: number;
  stage: string;
  /** Finished and in use (smoke from the smoke hole, lit torches). */
  lit: boolean;
  /** Burning: 0 not, up to 1 burnt out. */
  burn: number;
  /** Damage taken in a raid (stage 6): 0 unhurt, up to 1 at no health left (small fires). */
  hurt: number;
  pos: THREE.Vector3;
  width: number;
  height: number;
  opacity: number;
  at: (fx: number, fy: number, out?: THREE.Vector3) => THREE.Vector3;
  /** 11h(H): its model's type (the registry key): its anchors place the effects (ModelBuildingView.placed has where). */
  type: string;
}

/** Where a sprite ended up on screen this frame, for picking. */
export interface ScreenSprite {
  id: number;
  kind: number;
  /** Too low to hide a unit behind it (the Campfire): no silhouettes. */
  low?: boolean;
  /** Screen pixels: feet position and top. */
  x: number;
  y: number;
  top: number;
  halfW: number;
  /** Distance from the camera (for picking the front-most). */
  depth: number;
}

/** A health bar or conversion ring to draw over a unit or building (screen pixels). */
export interface UnitBar {
  x: number;
  y: number;
  /** Health left, 0..1 (1: no bar). */
  hp: number;
  /** Conversion progress 0..1, or -1. */
  convert: number;
  caller: boolean;
  /** Stage 8: the owner's tribe (the bar's colour; -1 none), how strongly the bar shows (it fades after the last hit), and a wide bar for a building. */
  tribe?: number;
  alpha?: number;
  wide?: boolean;
}

/** Stage 8: a health bar shows this long after the last hit (and while selected), then fades over BAR_FADE_S. */
export const BAR_HOLD_S = 3;
export const BAR_FADE_S = 1;

/** Whether a unit is dancing: round a Campfire, or standing at its tribe's Victory. */
function dancing(match: MatchState, e: Kin, state: string): boolean {
  return e.state === KIN_DANCING || (state === 'idle' && match.result.winner === e.tribe);
}

/** The Emberthrower's throw sheet plays over this many ticks of the reload, its release frame on the sim's release tick. */
export const EMBER_THROW_ANIM_TICKS = 18;

/**
 * Stage 9c: points on the v5 warrior sheets, as fractions of the frame's
 * width from the feet (+ forward) and of its height, measured on the art.
 * The Shieldbearer's blade at the strike frame and the rim of its shield;
 * the Emberthrower's hand on the release frame, the hand the fireball
 * gathers in over the wind-up (by drawn frame: none, a spark in the
 * lowered hand, bigger in the raised one, full in the hand coming
 * forward), and its two hands at rest (the idle flicker).
 */
export const SHEET_POINTS = {
  // Stage 11b: the new Spearbearer thrust (the blade's tip on the hit frame), the
  // Truthsinger's punch (the fist) and the Shade's strike (the fist), measured on the v5 strips.
  strike: { spearbearer_attack: [0.5, 0.58], truthsinger_attack: [0.41, 0.68], shade_attack: [0.51, 0.7] } as Record<string, [number, number]>,
  shieldRim: [0.27, 0.66] as [number, number],
  /** Stage 11b: the open book in the Truthsinger's hands as she reads (truthsinger_chant). */
  chantBook: [0.3, 0.6] as [number, number],
  /** Stage 11b: the Shade's hands at the wall on the last frames of its work loop (shade_sabotage). */
  sabotageHands: [0.1, 0.13] as [number, number],
  /** Stage 11b: the Wanderer's cupped hands in the water (wanderer_drink frame 4) and at its mouth (frames 5-6). */
  drinkScoop: [0.5, 0.06] as [number, number],
  drinkMouth: [0.42, 0.42] as [number, number],
  emberRelease: [0.42, 0.78] as [number, number],
  emberGather: [null, [-0.31, 0.72, 0.35], [-0.35, 0.83, 0.7], [0.27, 0.62, 1]] as ([number, number, number] | null)[],
  emberHands: [[0.4, 0.72], [-0.05, 0.65]] as [number, number][],
};
/** Where a sheet's hit frame lands (the default for sheets not measured). */
export function strikePoint(id: string): [number, number] {
  return SHEET_POINTS.strike[id] ?? [0.48, 0.55];
}

/**
 * Stage 9c: drawn height of each role against a Kin (the Spiritcaller
 * stands a head taller, the Shieldbearer a touch taller). Sheets are
 * matched by their prefix.
 */
export const ROLE_SCALE: Record<number, number> = { [ROLE_CALLER]: 1.12, [ROLE_SPEAR]: 1.06 };
/** The height scale for a sheet or picture id, by its role's prefix. */
export function scaleOfId(id: string): number {
  for (const [role, sc] of Object.entries(ROLE_SCALE)) {
    const pre = ROLE_ART[Number(role)]?.prefix;
    if (pre && id.startsWith(pre)) return sc;
  }
  return 1;
}
/** How see-through our own hidden Shades are drawn (the shimmer swings round this). */
export const SHADE_HIDDEN_OPACITY = 0.5;
/** A unit in a tower stands this many cells up (on its platform). */
export const TOWER_PLATFORM_CELLS = 1.3;

/** A building being placed: its type, anchor grid point, facing, and whether the spot is valid. */
export interface BuildGhost {
  btype: number;
  face: number;
  i: number;
  j: number;
  facing: number;
  ok: boolean;
}

export interface EntityViewOptions {
  selected: ReadonlySet<number>;
  hoverId: number;
  /** An enemy unit or building under the cursor while units are selected (stage 6): a red ring. */
  hoverEnemy?: number;
  /** Tree to highlight as a chop target, or -1. */
  targetTree: number;
  /** A lodge being placed: where, and whether the spot is valid. */
  ghost?: BuildGhost | null;
  /** Lodge under the cursor (highlighted), or -1. */
  hoverLodge?: number;
  /** Our selected building (highlighted, with a ring), or -1. */
  selectedLodge?: number;
}

/** Unit direction of a sim position (face + 16.16 grid coordinates). */
export function positionDir(n: number, face: number, x: number, y: number, out: THREE.Vector3): THREE.Vector3 {
  const f = FACES[face]!;
  const H = n - 1;
  const a = (2 * x) / 65536 - H;
  const b = (2 * y) / 65536 - H;
  return out.set(
    f.n[0] * H + f.u[0] * a + f.v[0] * b,
    f.n[1] * H + f.u[1] * a + f.v[1] * b,
    f.n[2] * H + f.u[2] * a + f.v[2] * b,
  ).normalize();
}

const _dir = new THREE.Vector3();
const _cdir = new THREE.Vector3();
const _pos = new THREE.Vector3();
const _top = new THREE.Vector3();
const _ndc = new THREE.Vector3();
const _t1 = new THREE.Vector3();

/** Stage 11 fx: an Emberthrower's hands this frame (world points), for the fire round them. */
export interface EmberHandsDrawn {
  id: number;
  sheet: string | null;
  index: number;
  /** Drawn height (world units) and opacity of the unit. */
  height: number;
  opacity: number;
  /** +1 facing right on screen, -1 left. */
  facing: number;
  /** [throwing hand, other hand]. */
  hands: [THREE.Vector3, THREE.Vector3];
  /** Its feet on the ground. */
  ground: THREE.Vector3;
}

export class EntityView {
  readonly sprites: SpriteBatch;
  /** Stage 11: own units' silhouettes, drawn only where something nearer covers them. */
  readonly silhouettes: SpriteBatch;
  readonly decals: DecalBatch;
  /** World size of one grid step. */
  readonly cell: number;
  /** Screen positions of units, trees and buildings drawn this frame. */
  readonly screen: ScreenSprite[] = [];
  /** Health bars and conversion rings this frame. */
  readonly bars: UnitBar[] = [];
  /** Kin chop hits this frame (world positions of the axe), for wood chips and a thunk flash. */
  readonly chopHits: THREE.Vector3[] = [];
  /** Burning lodges this frame: base position, width and how far gone (0..1), for flames, embers and smoke. */
  readonly fires: { pos: THREE.Vector3; width: number; t: number }[] = [];
  /** Lodges being built this frame: base position and width, and whether builders are at work (for dust). */
  readonly sites: { pos: THREE.Vector3; width: number; busy: boolean; edge?: THREE.Vector3 }[] = [];
  /** Praying units this frame (their heads), for rising motes. */
  readonly prayers: THREE.Vector3[] = [];
  /** The staff crystal of each casting Spiritcaller this frame, and how bright (0..1). */
  readonly castGlows: { pos: THREE.Vector3; strength: number }[] = [];
  /** Buildings drawn this frame, for their effects. */
  readonly buildingsDrawn: DrawnBuilding[] = [];
  /** Dust puffs this frame: a lodge's picture changed stage. */
  readonly puffs: { pos: THREE.Vector3; width: number }[] = [];
  /** Build hammer strikes this frame (where the hammer lands), for chips and dust. */
  readonly buildHits: THREE.Vector3[] = [];
  /** Strikes landing this frame (the weapon's tip). */
  readonly strikes: THREE.Vector3[] = [];
  /** Stage 9c: a glint off the Shieldbearer's shield rim as its blow lands. */
  readonly glints: THREE.Vector3[] = [];
  /** Stage 9c: fire held in an Emberthrower's hands this frame (the gathering fireball, the idle flicker), and how strong (0..1). */
  readonly emberGlows: { pos: THREE.Vector3; strength: number }[] = [];
  /** Emberthrowers letting go this frame: the hand, and which way they face (+1 right, -1 left). */
  readonly releases: { pos: THREE.Vector3; facing: number }[] = [];
  /** Chant beats this frame (the singer's chest), for a ring of light. */
  readonly beats: THREE.Vector3[] = [];
  /** Stage 11 fx: both hands of every Emberthrower drawn this frame (fx/emberHands.ts; unitFx.ts sets them alight). */
  readonly emberHands: EmberHandsDrawn[] = [];
  /** Stage 11b: Truthsingers reading aloud this frame: the book, and the unit (unitFx finds whom she reads to). */
  readonly chants: { id: number; pos: THREE.Vector3 }[] = [];
  /** Stage 11b: sparks at a sabotaging Shade's hands this frame (strength 0..1, growing over the last second). */
  readonly sabotageSparks: { id: number; pos: THREE.Vector3; strength: number }[] = [];
  /** Stage 11b: a Wanderer's hands dipping into the water this frame (a ripple), and dripping on the way up. */
  readonly scoops: THREE.Vector3[] = [];
  readonly drips: { id: number; pos: THREE.Vector3 }[] = [];
  /** Units that play their action whatever they are doing (?debug=anims: the A key), and since when. */
  readonly actionDebug = new Map<number, number>();
  /** Animation data by sheet id (empty: people are animated in code from single pictures). */
  readonly anims: AnimLibrary;
  /** The tribe whose units get silhouettes when hidden. */
  localTribe = 0;
  /** Stage 12: units Call of Kin just won, lifting their arms (from the next frame they're drawn), and when that began. */
  readonly liftNext = new Set<number>();
  private uplift = new Map<number, number>();
  /** Stage 10: show the shield over guards (our Spiritcaller is selected), and where (set each frame). */
  guardIcon = false;
  readonly guardMarks: THREE.Vector3[] = [];
  /** Stage 10: the fog view (null or off: everything shows). */
  fog: FogView | null = null;
  /** Stage 10: the last full look of each enemy lodge we saw, to draw it from memory in the fog. */
  private lastSeenLodge = new Map<number, Lodge>();
  /** 0 zoomed out .. 1 zoomed in (set each frame), for the tribe markers' strength. */
  zoomT = 1;
  /** The tribe markers' strength at the current zoom. */
  get markerStrength(): number {
    return TRIBE_MARKER_FAR + (TRIBE_MARKER_NEAR - TRIBE_MARKER_FAR) * this.zoomT;
  }
  /** The tribe markers' radius (cells) at the current zoom. */
  get markerCells(): number {
    return TRIBE_MARKER_CELLS_FAR + (TRIBE_MARKER_CELLS - TRIBE_MARKER_CELLS_FAR) * this.zoomT;
  }
  /** What each unit showed last frame, for cross-fading to the next animation. */
  private clips = new Map<number, { cur: Shown; prev: Shown | null; t0: number }>();
  /** When each unit stopped praying (for the prayer's ease out). */
  private prayEnd = new Map<number, number>();
  /** Stage 9b: a turn in progress (since when, which way, through the back or the front). */
  private turns = new Map<number, { t0: number; toLeft: boolean; viaBack: boolean }>();
  /** Stage 9b: each unit's last screen motion while walking (x right, y up), for facing away when it stops. */
  private lastMotion = new Map<number, { dx: number; dy: number }>();
  /** Stage 9b: when each unit last touched down from a throw (the landing roll). */
  private landAt = new Map<number, number>();
  /** Stage 9b: a burning ruin's collapse last frame (1 standing), to puff dust as it comes down. */
  private caving = new Map<number, number>();
  /** Stage 9b: units shown praying at home (the Spiritcaller kneeling at the circle), for the ease out. */
  private homePraying = new Set<number>();
  /** Axe strokes counted so far in each unit's current chop (to spot a new one landing). */
  private strokes = new Map<number, number>();
  /** When each tree was last struck (for its shake). */
  private treeHit = new Map<number, number>();
  /** Each lodge's stage picture and when it changed (for the settle and dust). */
  private stageAt = new Map<number, { stage: string; since: number }>();
  /** 11e(D): each tribe's Spirit Circle entity (praying units stand clear of its stones). */
  private circleOf = new Map<number, number>();
  /** Burning lodges seen last frame, so their remains can stay once the sim removes them. */
  private burning = new Map<number, { dir: THREE.Vector3; face: number; facing: number; tribe: number; btype: number }>();
  private ruins = new Map<number, { dir: THREE.Vector3; face: number; facing: number; tribe: number; btype: number; t0: number }>();
  /** Own units drawn this frame, for silhouettes. */
  private ownDrawn: { e: Kin; pos: THREE.Vector3; frame: SpriteFrame; height: number; left: boolean; x: number; y: number; top: number; depth: number }[] = [];
  private prev = new Map<number, THREE.Vector3>();
  private animOffset = new Map<number, number>();
  /** Each unit's idle speed (client only). */
  private idleSpeed = new Map<number, number>();
  /** The frame slot each unit's sheet showed last frame (to spot a hit, release or beat starting). */
  private lastSlot = new Map<number, { clip: string; slot: number }>();
  /** Units dying last frame: their picture, so it can stay once the sim is done with them. */
  private dyingSeen = new Map<number, { pos: THREE.Vector3; frame: SpriteFrame; height: number; left: boolean; tribe: number; seen: number }>();
  private corpses = new Map<number, { pos: THREE.Vector3; frame: SpriteFrame; height: number; left: boolean; tribe: number; t0: number }>();
  private facingLeft = new Map<number, boolean>();
  /** Eased drawn direction of each unit (rounded path corners). */
  private smooth = new Map<number, THREE.Vector3>();
  /** Where each unit was drawn last frame, and the ground it has covered. */
  private drawn = new Map<number, THREE.Vector3>();
  private walked = new Map<number, number>();
  /** Each unit's pose state and when it began (seconds), for kneeling and falling. */
  private poseState = new Map<number, { state: PoseState; since: number }>();
  /** Last health seen, and when each unit was last hurt (for the hit flash). */
  private lastHp = new Map<number, number>();
  private hitTime = new Map<number, number>();
  private lastTime = -1;
  /** Stage 11c (relief): draws trees, piles and (Relief look) buildings as depth relief; null: all flat sprites. */
  relief: ReliefView | null = null;
  /**
   * Stage 11d: the soft blob shadow under units, as a share of its usual
   * strength (the game lowers it while the relief units cast real sun shadows).
   */
  unitBlob = 1;
  /** Stage 11b: Kin drawn by vehicleView.ts instead (thrown from a sinking canoe); set by VehicleView. */
  thrownKin: ReadonlySet<number> | null = null;
  private kinPxScale: number;
  private treePxScale: number;
  private pose = emptyPose();
  /** Stage 11b: the sabotage frame drawn this frame, and the seconds left of it (for the spark at the hands). */
  private sabotageRaw = new Map<number, { raw: number; left: number }>();
  /** Stage 11b: the drink frame drawn this frame, and last frame (a scoop starts on the change). */
  private drinkRaw = new Map<number, number>();
  private drinkLast = new Map<number, number>();

  constructor(private atlas: PackedAtlas, n: number, anims: AnimLibrary = new Map()) {
    this.anims = anims;
    this.cell = (PLANET_RADIUS * Math.PI) / 2 / (n - 1);
    // Stage 11: the sprites' depth map (11h: no building pictures, so no ground splits).
    const depthMap = atlas.depthMap ?? buildDepthMap(atlas, new Map());
    this.sprites = new SpriteBatch(atlas.texture, depthMap);
    this.sprites.setDepth(null, this.cell * FOOT_DEPTH_BIAS_CELLS, this.cell * BUILDING_DEPTH_BIAS_CELLS);
    this.silhouettes = new SpriteBatch(atlas.texture, depthMap, true);
    this.silhouettes.setDepth(null, this.cell * FOOT_DEPTH_BIAS_CELLS, this.cell * BUILDING_DEPTH_BIAS_CELLS);
    this.decals = new DecalBatch();
    const kinFrame = atlas.get('kin_idle').frames[0]!;
    this.kinPxScale = ((KIN_HEIGHT_MILLI / 1000) * this.cell) / kinFrame.h;
    const tree = atlas.get('tree_orange').frames[0]!;
    this.treePxScale = ((TREE_HEIGHT_MILLI / 1000) * this.cell) / tree.h;
  }

  /** Call just before a sim step: remembers where every unit was. */
  snapshot(match: MatchState): void {
    const n = match.planet.n;
    for (const e of match.entities.list) {
      if (e.kind !== KIND_KIN) continue;
      let v = this.prev.get(e.id);
      if (!v) this.prev.set(e.id, (v = new THREE.Vector3()));
      positionDir(n, e.face, e.x, e.y, v);
    }
  }

  /** Forgets everything (new world). */
  reset(): void {
    this.prev.clear();
    this.facingLeft.clear();
    this.smooth.clear();
    this.drawn.clear();
    this.walked.clear();
    this.poseState.clear();
    this.lastHp.clear();
    this.hitTime.clear();
    this.clips.clear();
    this.prayEnd.clear();
    this.strokes.clear();
    this.treeHit.clear();
    this.stageAt.clear();
    this.burning.clear();
    this.ruins.clear();
    this.idleSpeed.clear();
    this.lastSlot.clear();
    this.dyingSeen.clear();
    this.corpses.clear();
    this.actionDebug.clear();
  }

  /** A random 0..1 per unit, so crowds don't move in step (client only). */
  private phaseOf(id: number): number {
    let o = this.animOffset.get(id);
    if (o === undefined) {
      o = Math.random(); // visual only
      this.animOffset.set(id, o);
    }
    return o;
  }

  /** World position of the ground under a direction (wading units sink in a little). */
  /**
   * Stage 10: a faint dotted ring at a unit's reach, each dot laid on the
   * ground (one flat decal that wide would float off a hill's curved sides).
   */
  private drawReach(view: PlanetView, dir: THREE.Vector3, cells: number, tribe: number): void {
    const up = _rUp.copy(dir).normalize();
    const t1 = _rT1.set(0, 1, 0).cross(up);
    if (t1.lengthSq() < 1e-6) t1.set(1, 0, 0).cross(up);
    t1.normalize();
    const t2 = _rT2.crossVectors(up, t1);
    const ang = (this.cell * cells) / PLANET_RADIUS;
    const dots = Math.max(24, Math.round(cells * 6));
    for (let k = 0; k < dots; k++) {
      const a = (k / dots) * Math.PI * 2;
      _rD.copy(up).addScaledVector(t1, Math.cos(a) * ang).addScaledVector(t2, Math.sin(a) * ang).normalize();
      this.groundPos(view, _rD, _rP);
      this.decals.add(_rP, this.cell * 0.13, DECAL_TRIBE + tribe, 0.7, this.groundNormal(view, _rD, this.cell * 0.3, _rN));
    }
  }

  groundPos(view: PlanetView, dir: THREE.Vector3, out: THREE.Vector3, minHeight = 0): THREE.Vector3 {
    const h = Math.max(minHeight, view.heightAt(dir));
    return out.copy(dir).multiplyScalar(PLANET_RADIUS + h * HEIGHT_SCALE);
  }

  /**
   * Ground normal around a direction, from the displayed heights a radius
   * `r` (world units) away: shadows lie along the slope.
   */
  groundNormal(view: PlanetView, dir: THREE.Vector3, r: number, out: THREE.Vector3): THREE.Vector3 {
    const t1 = _n1.crossVectors(dir, Math.abs(dir.y) < 0.9 ? _Y : _X).normalize();
    const t2 = _n2.crossVectors(dir, t1);
    const p0 = this.groundPos(view, dir, _g0);
    const step = r / PLANET_RADIUS;
    const pa = this.groundPos(view, _gd.copy(dir).addScaledVector(t1, step).normalize(), _ga);
    const pb = this.groundPos(view, _gd.copy(dir).addScaledVector(t2, step).normalize(), _gb);
    pa.sub(p0);
    pb.sub(p0);
    out.crossVectors(pa, pb);
    if (out.lengthSq() < 1e-12) return out.copy(dir);
    out.normalize();
    if (out.dot(dir) < 0) out.negate();
    return out;
  }

  /** Ground position under `dir`, lowered to the lowest ground within `r` around it. */
  lowestGround(view: PlanetView, dir: THREE.Vector3, r: number, out: THREE.Vector3): THREE.Vector3 {
    this.groundPos(view, dir, out);
    let low = out.length();
    const t1 = _n1.crossVectors(dir, Math.abs(dir.y) < 0.9 ? _Y : _X).normalize();
    const t2 = _n2.crossVectors(dir, t1);
    const step = r / PLANET_RADIUS;
    for (let k = 0; k < 8; k++) {
      const a = (k * Math.PI) / 4;
      _gd.copy(dir).addScaledVector(t1, Math.cos(a) * step).addScaledVector(t2, Math.sin(a) * step).normalize();
      low = Math.min(low, this.groundPos(view, _gd, _g0).length());
    }
    return out.setLength(low);
  }

  /**
   * Rounds off path corners: the drawn position eases toward the sim's
   * (interpolated) position instead of following its sharp turns at every
   * node. Also adds up the ground each unit covers, for the walk frames.
   */
  private smoothKin(id: number, dir: THREE.Vector3, dt: number): void {
    let s = this.smooth.get(id);
    if (!s) {
      this.smooth.set(id, dir.clone());
      return;
    }
    const gap = s.distanceTo(dir) * PLANET_RADIUS;
    if (gap > this.cell * 2) s.copy(dir); // jumped (new world, left a lodge, respawned): no easing
    else s.lerp(dir, 1 - Math.exp(-dt * CORNER_EASE)).normalize();
    const before = this.walked.get(id) ?? this.phaseOf(id) * 2 * this.cell;
    const moved = (this.drawn.get(id)?.distanceTo(s) ?? 0) * PLANET_RADIUS;
    this.walked.set(id, before + moved);
    let d = this.drawn.get(id);
    if (!d) this.drawn.set(id, (d = new THREE.Vector3()));
    d.copy(s);
    dir.copy(s);
  }

  /** Interpolated direction of an entity. */
  dirOf(match: MatchState, e: Entity, alpha: number, out: THREE.Vector3): THREE.Vector3 {
    positionDir(match.planet.n, e.face, e.x, e.y, out);
    if (e.kind === KIND_KIN) {
      const p = this.prev.get(e.id);
      if (p) out.lerpVectors(p, out, alpha).normalize();
    }
    return out;
  }

  private project(p: THREE.Vector3, camera: THREE.Camera, w: number, h: number): boolean {
    _ndc.copy(p).project(camera);
    if (_ndc.z > 1) return false;
    _ndc.x = (_ndc.x * 0.5 + 0.5) * w;
    _ndc.y = (-_ndc.y * 0.5 + 0.5) * h;
    return true;
  }

  private addScreen(
    e: Entity, base: THREE.Vector3, height: number, aspect: number,
    camera: THREE.PerspectiveCamera, w: number, h: number,
  ): ScreenSprite | null {
    // Hidden behind the planet?
    if (_t1.subVectors(camera.position, base).dot(base) <= 0) return null;
    if (!this.project(base, camera, w, h)) return null;
    const x = _ndc.x, y = _ndc.y;
    if (x < -50 || y < -50 || x > w + 50 || y > h + 50) return null;
    // The sprite's tall axis, leaning toward the screen's up as in the sprite shader.
    const up = _t1.copy(base).normalize();
    const view = _lv.subVectors(camera.position, base).normalize();
    const elev = view.dot(up);
    const lean = LEAN * THREE.MathUtils.smoothstep(elev, 0.3, 0.9);
    const camUp = _lc.setFromMatrixColumn(camera.matrixWorld, 1);
    camUp.addScaledVector(view, -camUp.dot(view));
    if (camUp.lengthSq() > 1e-6) up.lerp(camUp.normalize(), lean).normalize();
    _top.copy(up).multiplyScalar(height).add(base);
    if (!this.project(_top, camera, w, h)) return null;
    const top = _ndc.y;
    const px = Math.max(4, Math.hypot(_ndc.x - x, top - y));
    const s: ScreenSprite = {
      id: e.id, kind: e.kind, x, y, top: Math.min(top, y - 4), halfW: (px * aspect) / 2,
      depth: camera.position.distanceTo(base),
    };
    this.screen.push(s);
    return s;
  }

  /** Rebuilds every instance for this frame. */
  update(
    match: MatchState, view: PlanetView, camera: THREE.PerspectiveCamera,
    alpha: number, time: number, screenW: number, screenH: number, opts: EntityViewOptions,
  ): void {
    const { sprites, decals, atlas, cell } = this;
    this.relief?.begin(camera); // stage 11c (relief)
    sprites.beginFrom(camera.position);
    this.silhouettes.beginFrom(camera.position);
    this.screenRight.setFromMatrixColumn(camera.matrixWorld, 0);
    decals.begin();
    this.puffs.length = 0;
    this.buildingsDrawn.length = 0;
    this.ownDrawn.length = 0;
    this.screen.length = 0;
    this.bars.length = 0;
    this.chopHits.length = 0;
    this.fires.length = 0;
    this.sites.length = 0;
    this.prayers.length = 0;
    this.castGlows.length = 0;
    this.buildHits.length = 0;
    this.strikes.length = 0;
    this.releases.length = 0;
    this.glints.length = 0;
    this.emberGlows.length = 0;
    this.beats.length = 0;
    this.emberHands.length = 0;
    this.chants.length = 0;
    this.sabotageSparks.length = 0;
    this.scoops.length = 0;
    this.drips.length = 0;
    this.guardMarks.length = 0;
    const kinH = (KIN_HEIGHT_MILLI / 1000) * cell;
    const dt = this.lastTime < 0 ? 0 : Math.min(0.25, Math.max(0, time - this.lastTime));
    this.lastTime = time;

    for (const e of match.entities.list) {
      this.dirOf(match, e, alpha, _dir);
      if (e.kind === KIND_KIN) {
        if (e.state === KIN_HOME || e.state === KIN_DEAD) continue; // inside a lodge, or waiting to respawn
        if (e.state === KIN_ABOARD) continue; // stage 11b: aboard a canoe or balloon (vehicleView.ts draws it there)
        if (this.thrownKin?.has(e.id)) continue; // stage 11b: being thrown from a sinking canoe (vehicleView.ts draws the arc)
        // Stage 8: an enemy Shade we can't see isn't drawn at all.
        if (e.hidden && e.tribe !== this.localTribe) continue;
        // Stage 12: the Night Raptor is drawn in code (raptorView.ts), not as a sprite.
        if (isRaptor(e)) continue;
        // Stage 10: nor is any other tribe's unit (Wanderers too) out of our sight.
        if (e.tribe !== this.localTribe && this.known(match, e.node) < FOG_SEEN) continue;
        if (e.state === KIN_TOWER) {
          // Up on the tower's platform.
          const t = match.entities.byId.get(e.lodge);
          if (t && t.kind === KIND_LODGE) buildingDir(match.planet.n, t.face, t.gi, t.gj, t.btype, t.facing, _dir);
        }
        this.smoothKin(e.id, _dir, dt);
        this.drawKin(match, view, e, camera, time, alpha, screenW, screenH, opts, kinH);
      } else if (e.kind === KIND_TREE) {
        // Stage 10: trees on unexplored ground aren't drawn; on explored ground out of sight, greyed.
        const k = this.known(match, e.node);
        if (k === 0) continue;
        sprites.grey = k < FOG_SEEN ? 1 : 0;
        this.groundPos(view, _dir, _pos);
        let frame: SpriteFrame;
        let height: number;
        if (e.growth === 0) {
          frame = atlas.get('stump').frames[0]!;
          height = kinH * STUMP_KIN;
        } else {
          frame = atlas.get(TREE_SPRITES[e.species] ?? 'tree_orange').frames[0]!;
          height = frame.h * this.treePxScale * YOUNG_SCALE[e.growth]! * (TREE_SPECIES_SCALE[e.species] ?? 1);
        }
        const hl = opts.targetTree === e.id ? 1 : 0;
        const shadowR = cell * (e.growth === 0 ? 0.3 : 0.45 * YOUNG_SCALE[e.growth]!) * (e.species === TREE_ORANGE ? 1.1 : 1);
        const nrm = this.groundNormal(view, _dir, shadowR, _nrm);
        // A small shake when the axe bites.
        const since = time - (this.treeHit.get(e.id) ?? -99);
        const shake = e.growth > 0 && since >= 0 && since < TREE_SHAKE_S
          ? TREE_SHAKE * Math.sin(since * 38) * (1 - since / TREE_SHAKE_S) : 0;
        // Stage 11c (relief): close trees are drawn as depth relief; `flat` is the share the sprite still draws.
        const tflip = (e.id & 1) === 1 && e.species !== TREE_PINE;
        const flat = this.relief ? this.relief.prop(_pos, frame, height, tflip, hl, nrm, shake, sprites.grey, e.growth === 0 ? 'prop' : 'tree') : 1;
        if (flat > 0) {
          sprites.add(_pos, frame, height, tflip, hl, 0, nrm,
            shake || flat < 1 ? { pose: shake ? { sx: 1, sy: 1, shear: shake, rot: 0 } : undefined, fade: flat < 1 ? flat : undefined } : undefined);
        }
        decals.add(_pos, shadowR, DECAL_SHADOW, 1, nrm);
        decals.add(_pos, shadowR * 0.45, DECAL_CONTACT, 0.8, nrm);
        // Stage 8: a tree set alight by a fireball burns down to a stump.
        if (e.burn > 0) this.fires.push({ pos: _pos.clone(), width: height * 0.5, t: 0.5 });
        if (e.growth === TREE_FULL) this.addScreen(e, _pos, height, frame.w / frame.h, camera, screenW, screenH);
        sprites.grey = 0;
      } else if (e.kind === KIND_CIRCLE) {
        const k = e.tribe === this.localTribe ? FOG_SEEN : this.known(match, e.node);
        if (k === 0) continue;
        sprites.grey = k < FOG_SEEN ? 1 : 0;
        const width = (CIRCLE_WIDTH_MILLI / 1000) * cell;
        // Stage 7: a defeated tribe's circle goes dark (charred, its fire out).
        const out = (match.tribes[e.tribe]?.defeated ?? -1) >= 0;
        // Stage 11: a thin worn path of pale earth where they kneel, at the middle of the sim's prayer ring.
        this.circleOf.set(e.tribe, e.id);
        this.groundPos(view, _dir, _pp);
        decals.add(_pp, PRAYER_PATH_DECAL_STEPS * typicalStep(match.planet.n), DECAL_PRAYER_PATH, 1, this.groundNormal(view, _dir, width * 0.5, _pn));
        // 11h(H): a defeated tribe's circle stands dark and grey, its lights out.
        if (out) sprites.grey = Math.max(sprites.grey, 0.8);
        const b = this.drawBuilding(view, e.id, _dir, 'spirit_circle', e.face, e.facing, camera, time, {
          tribe: e.tribe, shadow: 0.5, model: out ? { burn: 0.6 } : undefined,
        });
        // On screen too (not for picking): it can hide units behind it, for silhouettes.
        this.addScreen(e, b.pos, b.height * 0.8, b.width / b.height / 0.8, camera, screenW, screenH);
        sprites.grey = 0;
      } else if (e.kind === KIND_WOODPILE) {
        const k = e.tribe === this.localTribe ? FOG_SEEN : this.known(match, e.node);
        if (k === 0) continue;
        sprites.grey = k < FOG_SEEN ? 1 : 0;
        this.drawWoodpile(view, e, _dir);
        sprites.grey = 0;
      } else if (e.kind === KIND_LODGE) {
        // Stage 10: another tribe's building out of sight is drawn as we last saw it (drawRemembered).
        if (e.tribe !== this.localTribe && this.fog?.on) {
          if (this.known(match, e.node) < FOG_SEEN) continue;
          this.lastSeenLodge.set(e.id, { ...e });
        }
        this.drawLodge(match, view, e, camera, screenW, screenH, opts.hoverLodge === e.id || opts.hoverEnemy === e.id, time, alpha,
          opts.selectedLodge === e.id, opts.hoverEnemy === e.id);
      }
    }
    this.drawRemembered(match, view, camera, screenW, screenH, time, alpha, opts.hoverEnemy ?? -1);
    this.drawRuins(match, view, camera, time);
    this.drawCorpses(match, time);
    modelBuildings()?.ghost.begin();
    if (opts.ghost) this.drawGhost(match, view, opts.ghost, camera);
    if (SILHOUETTES) this.drawSilhouettes();
  }

  /** Stage 10: what the local tribe knows of a node: FOG_SEEN in sight, 1 explored, 0 not (FOG_SEEN with no fog). */
  known(match: MatchState, node: number): number {
    if (!this.fog?.on) return FOG_SEEN;
    const f = (match as FogMatch).fog?.[this.localTribe];
    return f ? f[node] ?? 0 : FOG_SEEN;
  }

  /**
   * Stage 10: other tribes' buildings out of sight, as the local tribe last
   * saw them (the sim's memory), greyed. A building burnt down unseen still
   * stands here until we look again.
   */
  private drawRemembered(
    match: MatchState, view: PlanetView, camera: THREE.PerspectiveCamera, w: number, h: number, time: number, alpha: number, hoverEnemy: number,
  ): void {
    if (!this.fog?.on) { this.lastSeenLodge.clear(); return; }
    const mem = (match as FogMatch).memory?.[this.localTribe];
    if (!mem) return;
    for (const m of mem) {
      if (m.gone && this.known(match, m.node) >= FOG_SEEN) continue;
      const e = match.entities.byId.get(m.id);
      if (e && !e.dead && this.known(match, e.node) >= FOG_SEEN) continue; // drawn as it is
      const seen = this.lastSeenLodge.get(m.id) ?? (e && e.kind === KIND_LODGE ? e : undefined);
      if (!seen) continue;
      const ghost: Lodge = {
        ...seen, btype: m.btype, face: m.face, gi: m.gi, gj: m.gj, facing: m.facing, built: m.built, phase: m.phase,
        progress: m.progress, delivered: m.delivered, wreck: m.wreck, hp: m.hp, fire: 0, occupants: 0, queue: 0, workers: 0,
      };
      this.sprites.grey = 1;
      this.drawLodge(match, view, ghost, camera, w, h, hoverEnemy === m.id, time, alpha, false, hoverEnemy === m.id);
      this.sprites.grey = 0;
    }
  }

  /**
   * Deaths play once and hold their last frame; once the sim is done with
   * the unit (removed, or waiting to respawn) the body stays a moment longer,
   * then fades. Client only.
   */
  private drawCorpses(match: MatchState, time: number): void {
    for (const [id, d] of this.dyingSeen) {
      const e = match.entities.byId.get(id);
      if (e && !e.dead && e.kind === KIND_KIN && e.state === KIN_DYING) continue;
      this.dyingSeen.delete(id);
      // Only bodies that finished falling (a conversion or a respawn mid-fall just ends).
      if (!e || e.dead || (e.kind === KIND_KIN && e.state === KIN_DEAD)) this.corpses.set(id, { ...d, t0: time });
    }
    for (const [id, c] of this.corpses) {
      const age = time - c.t0;
      if (age < 0 || age > CORPSE_HOLD_S + CORPSE_FADE_S) {
        this.corpses.delete(id);
        continue;
      }
      const opacity = age < CORPSE_HOLD_S ? 1 : 1 - (age - CORPSE_HOLD_S) / CORPSE_FADE_S;
      this.sprites.add(c.pos, c.frame, c.height, c.left, 0, 0, undefined, { opacity, tribe: c.tribe });
    }
  }

  /**
   * A burnt-out lodge leaves its charred remains for a while after the sim
   * removes it (the ground is walkable again; this is only a picture).
   */
  private drawRuins(match: MatchState, view: PlanetView, camera: THREE.Camera, time: number): void {
    for (const [id, b] of this.burning) {
      const e = match.entities.byId.get(id);
      if (!e || e.dead) {
        this.ruins.set(id, { ...b, t0: time });
        this.burning.delete(id);
      } else if (e.kind !== KIND_LODGE || !e.wreck) {
        this.burning.delete(id);
      }
    }
    for (const [id, r] of this.ruins) {
      const age = time - r.t0;
      if (age > RUIN_S || age < 0) {
        this.ruins.delete(id);
        modelBuildings()?.forget(id); // 11g(G)
        continue;
      }
      // The remains: charred, caved in to the wall stumps, fading.
      const opacity = Math.min(1, (RUIN_S - age) / RUIN_FADE_S);
      this.drawBuilding(view, id, r.dir, BUILDING_TYPES[r.btype]?.name ?? 'lodge', r.face, r.facing, camera, time, {
        tribe: r.tribe, opacity, shadow: 0.4, model: { burn: 1, charred: true, progress: COLLAPSED_PROGRESS },
      });
    }
  }

  /** Faint silhouettes of own units standing behind a building or tree (drawn over everything). */
  private drawSilhouettes(): void {
    for (const u of this.ownDrawn) {
      const midY = (u.y + u.top) / 2;
      let hidden = false;
      for (const s of this.screen) {
        if (s.kind === KIND_KIN || s.low || s.depth >= u.depth) continue;
        // A lodge's picking box is the lower 60% of the hut; the picture reaches higher.
        const top = s.kind === KIND_LODGE ? s.y - (s.y - s.top) / 0.6 : s.top;
        if (Math.abs(u.x - s.x) < s.halfW * 0.8 && midY < s.y && midY > top) { hidden = true; break; }
      }
      if (hidden) {
        this.silhouettes.add(u.pos, u.frame, u.height, u.left, 0, 0, undefined, { tribe: u.e.tribe, silhouette: true });
      }
    }
  }

  /**
   * Draws one building (11h: always its model, model/lodgeView.ts) standing
   * on the footprint centred at `dir`: the footprint centre on the lowest
   * ground under it, up along the ground normal, its door along the sim's
   * facing. `type` is the registry's key (the sim type's name, or
   * 'spirit_circle'). Returns the box round the model (its base toward the
   * camera, width and height) and where points of that box are, for
   * effects and picking.
   */
  drawBuilding(
    view: PlanetView, id: number, dir: THREE.Vector3, type: string, face: number, facing: number,
    camera: THREE.Camera, _time: number,
    o: {
      tribe?: number; highlight?: number; shadow?: number; opacity?: number;
      /** Report it for building effects. */
      fx?: { btype: number; stage: string; lit: boolean; burn: number; hurt: number };
      /** The model's state (build progress, burn, charred, part motion, hidden parts). */
      model?: LodgeFx;
    } = {},
  ): { pos: THREE.Vector3; width: number; height: number; at: PicturePoint } {
    const { cell } = this;
    const ml = modelBuildings()!;
    const fp = modelFootprint(type);
    const span = Math.max(fp[0], fp[1]) * cell;
    const nrm = this.groundNormal(view, dir, span * 0.5, _bn);
    this.lowestGround(view, dir, span * 0.35, _bp);
    const look: LodgeFx = { tribe: o.tribe, highlight: o.highlight, grey: this.sprites.grey, opacity: o.opacity, ...o.model };
    const up = _bu.copy(_bp).normalize();
    const d = ml.draw(type, id, _bp, nrm, facingVector(face, facing, up, _bf), camera, cell, look);
    const k = modelWorldPerStep(cell);
    const fade = o.opacity ?? 1;
    const shown = (look.progress ?? 1) > 0.02;
    // The blob shadow only without sun shadows; the contact shadow under the model's footing always.
    if (o.shadow && shown && !(this.sunShadowOn?.() ?? false)) this.decals.add(_bp, span * o.shadow * 0.75, DECAL_SHADOW, 0.85 * fade, nrm);
    if (CONTACT_SHADOWS && shown) this.decals.add(_bp, ml.contactR(type) * k * 1.1, DECAL_CONTACT, 0.6 * fade, nrm);
    for (const p of d.drops) this.puffs.push({ pos: p, width: d.width * 0.35 });
    if (o.fx) {
      this.buildingsDrawn.push({
        id, btype: o.fx.btype, stage: o.fx.stage, lit: o.fx.lit, burn: o.fx.burn, hurt: o.fx.hurt, pos: d.pos.clone(), width: d.width, height: d.height,
        opacity: fade, at: d.at, type,
      });
    }
    _bp.copy(d.pos);
    return { pos: _bp, width: d.width, height: d.height, at: d.at };
  }

  /** 11g(G): whether the sun's shadow map is drawn this frame (set by game.ts). */
  sunShadowOn: (() => boolean) | null = null;

  /** 11h(H): buildings whose hideable parts are hidden this frame (a built balloon or canoe waits there; set by VehicleView). */
  hiddenParts: ReadonlySet<number> | null = null;

  /**
   * Draws a building from its sim state: its model assembling bottom up as
   * the site goes up, burning (darker, glowing edges), charred (the roof
   * sunk) and caving in (the parts dropping in order with dust).
   */
  private drawLodge(
    match: MatchState, view: PlanetView, e: Lodge, camera: THREE.PerspectiveCamera, w: number, h: number, hover: boolean, time: number,
    alpha: number, selected = false, enemy = false,
  ): void {
    const look = lodgeLook(e, alpha);
    const fam = plotOf(e.btype);
    const bt = BUILDING_TYPES[e.btype]!;
    const stage = lodgeStage(e, alpha);
    // Past charcoal the ruin caves in: its parts drop from the top.
    const caving = stage === 'charred';
    let st = this.stageAt.get(e.id);
    const changed = !!st && st.stage !== stage;
    if (!st || changed) this.stageAt.set(e.id, (st = { stage, since: changed ? time : -99 }));
    const age = time - st.since;
    buildingDir(match.planet.n, e.face, e.gi, e.gj, e.btype, e.facing, _cdir);
    const max = Math.max(1, bt.hp);
    const bs = e.wreck ? burnState(look.char, CHARRED_AT) : { level: e.fire > 0 ? Math.min(0.6, 0.15 + 0.6 * (1 - e.hp / max)) : 0, charred: false };
    const progress = e.wreck ? (caving ? collapseProgress(look.stand) : 1) : modelBuildProgress(e, bt.cost ?? 5);
    const model: LodgeFx = {
      progress, burn: bs.level, charred: bs.charred,
      band: e.wreck ? (caving ? FALL_BAND : 0) : e.built ? 0 : -SETTLE_BAND,
      hide: this.hiddenParts?.has(e.id) ?? false,
    };
    const b = this.drawBuilding(view, e.id, _cdir, bt.name, e.face, e.facing, camera, time, {
      model,
      tribe: e.tribe, highlight: selected ? 0.45 : hover ? 0.3 : 0, shadow: stage === 'site' ? 0 : 0.55,
      fx: { btype: e.btype, stage, lit: !!e.built && !e.wreck && (e.occupants > 0 || e.queue > 0 || e.btype !== BT_HUT), burn: e.wreck ? look.char : 0,
        // Stage 11b: set alight (a Shade's sabotage, a fireball): the building fire burns while it does.
        hurt: e.wreck ? 0 : Math.max(e.fire > 0 ? 0.7 : 0, 1 - e.hp / max) },
    });
    // Finishing: a puff of dust as the last parts go on.
    if (changed && stage === 'finished') this.puffs.push({ pos: b.pos.clone(), width: b.width });
    // 11h(H): the plot, drawn minimally: a faint dashed outline while it is levelled and built (the
    // model's own parts show the progress), fading once finished.
    const plotAlpha = !e.built && !e.wreck ? (e.phase === LODGE_LEVEL ? 0.7 : 0.35)
      : stage === 'finished' && !e.wreck && age >= 0 && age < PLOT_FADE_S ? 0.35 * (1 - age / PLOT_FADE_S) : 0;
    if (plotAlpha > 0) this.drawPlot(view, _cdir, e.face, e.facing, fam, camera, fam.round ? DECAL_PLOT_ROUND : DECAL_PLOT, plotAlpha, 0.1);
    // Caving in: a burst of dust as the ruin starts to come down (each part dropping puffs its own).
    if (caving && look.stand < 0.97) {
      const was = this.caving.get(e.id) ?? 1;
      if (was >= 0.97) this.puffs.push({ pos: b.pos.clone(), width: b.width * 1.2 });
      this.caving.set(e.id, look.stand);
    }
    if (selected || (enemy && !e.wreck)) {
      // A selection ring round the footprint's middle (red for an enemy building under the cursor).
      this.groundPos(view, _cdir, _pos);
      this.decals.add(_pos, this.cell * Math.max(fam.footprint[0], fam.footprint[1]) * 0.3, selected ? DECAL_SELECT : DECAL_ENEMY, 1,
        this.groundNormal(view, _cdir, this.cell, _nrm));
    }
    // Stage 8: set alight by a fireball or a Shade, it burns until the fire's damage is done.
    if (!e.wreck && e.fire > 0) this.fires.push({ pos: b.pos.clone(), width: b.width * 0.8, t: 0.45 });
    if (e.wreck) {
      this.fires.push({ pos: b.pos.clone(), width: b.width, t: look.char });
      this.burning.set(e.id, { dir: _cdir.clone(), face: e.face, facing: e.facing, tribe: e.tribe, btype: e.btype });
    }
    if (!e.built && !e.wreck) {
      const busy = e.phase === LODGE_BUILD && e.workers > 0 || e.phase === LODGE_LEVEL;
      // Dust and chips off the newest parts: the assembled height's top edge.
      const edge = e.phase === LODGE_BUILD ? b.at(0.5, 1 - Math.max(0.1, progress) * 0.9) : undefined;
      this.sites.push({ pos: b.pos.clone(), width: b.width, busy, edge });
    }
    const shown = !e.built && !e.wreck ? Math.max(0.35, progress) : 1;
    // Picked by the box round the model (its lower 60%).
    const scr = this.addScreen(e, b.pos, Math.max(b.height * 0.6 * shown, this.cell), b.width / b.height / 0.6, camera, w, h);
    if (scr && e.btype === BT_CAMPFIRE) scr.low = true;
    // Stage 8: a health bar over a hurt building, in its tribe's colour, fading after the last hit.
    const last = this.lastHp.get(e.id);
    if (last !== undefined && e.hp < last) this.hitTime.set(e.id, time);
    this.lastHp.set(e.id, e.hp);
    if (scr && !e.wreck && e.built && e.hp < max) {
      const strength = this.barStrength(e.id, time, selected);
      if (strength > 0) this.bars.push({ x: scr.x, y: scr.top - 6, hp: e.hp / max, convert: -1, caller: false, tribe: e.tribe, alpha: strength, wide: true });
    }
  }

  /**
   * Stage 11: a plot-shaped ground mark under a building (its plot or the
   * build ghost's plot), lined up with the camera's right, covering the
   * footprint at every camera turn, `grow` cells past it (kept within the
   * walkway ring).
   */
  private drawPlot(
    view: PlanetView, centre: THREE.Vector3, face: number, facing: number, fam: BuildingPlot, camera: THREE.Camera,
    kind: number, alpha: number, grow: number,
  ): void {
    if (alpha <= 0.002) return;
    const up = _pu.copy(centre).normalize();
    facingVector(face, facing, up, _pfv);
    _psv.crossVectors(up, _pfv).normalize();
    _pcr.setFromMatrixColumn(camera.matrixWorld, 0);
    const fw = fam.footprint[0], fd = fam.footprint[1];
    const { hx, hy } = alignedPlot(up, _psv, _pfv, _pcr, fw, fd, fam.round, _pax);
    const cap = Math.max(fam.footprint[0], fam.footprint[1]) / 2 + FOUNDATION_MARGIN_CELLS; // (the walkway ring round the sim footprint)
    const gx = Math.min(cap, hx + grow), gy = Math.min(cap, hy + grow);
    this.groundPos(view, centre, _pp);
    this.decals.add(_pp, gy * this.cell, kind, alpha, this.groundNormal(view, centre, this.cell * Math.min(gx, gy), _pn), _pax, gx / gy);
  }

  /**
   * The build ghost: the model, see-through, tinted green where it fits and
   * red where it doesn't (ModelGhost), over its plot, and an arrow on the
   * ground for its door.
   */
  private drawGhost(match: MatchState, view: PlanetView, g: BuildGhost, camera: THREE.Camera): void {
    const fam = plotOf(g.btype);
    const type = BUILDING_TYPES[g.btype]?.name ?? 'lodge';
    const centre = buildingDir(match.planet.n, g.face, g.i, g.j, g.btype, g.facing, _cdir);
    // Its plot under it, green where it fits and red where it doesn't.
    this.drawPlot(view, centre, g.face, g.facing, fam, camera, (fam.round ? DECAL_GHOST_PLOT_ROUND : DECAL_GHOST_PLOT) + (g.ok ? 0 : 1), 0.95, 0.05);
    const ml = modelBuildings();
    if (ml) {
      const fp = modelFootprint(type);
      const span = Math.max(fp[0], fp[1]) * this.cell;
      const nrm = this.groundNormal(view, centre, span * 0.5, _bn);
      this.lowestGround(view, centre, span * 0.35, _bp);
      const up = _bu.copy(_bp).normalize();
      ml.ghost.show(type, lodgePlacement(_bp, nrm, facingVector(g.face, g.facing, up, _bf), modelWorldPerStep(this.cell), _ghostPlace), g.ok);
    }
    // The door arrow, just outside the footprint on the door side.
    facingVector(g.face, g.facing, centre, _fv);
    const off = (fam.footprint[1] * 0.5 + 0.45) * this.cell / PLANET_RADIUS;
    _gd.copy(centre).addScaledVector(_fv, off).normalize();
    this.groundPos(view, _gd, _pos);
    const nrm = this.groundNormal(view, _gd, this.cell * 0.4, _nrm);
    this.decals.add(_pos, this.cell * 0.42, DECAL_ARROW, 1, nrm, _fv);
  }

  /** Uploads this frame's instances (after any extra decals were added). */
  finish(): void {
    this.relief?.end(); // stage 11c (relief)
    this.sprites.end();
    this.silhouettes.end();
    this.decals.end();
  }

  /** Stage 8: how strongly a health bar shows: full for a while after the last hit (or while selected), then fading. */
  barStrength(id: number, time: number, selected: boolean): number {
    if (selected) return 1;
    const since = time - (this.hitTime.get(id) ?? -99);
    if (since < BAR_HOLD_S) return 1;
    return Math.max(0, 1 - (since - BAR_HOLD_S) / BAR_FADE_S);
  }

  /** What a unit is doing, for its pose, and how far through a timed state it is. */
  private poseInput(
    match: MatchState, e: Kin, moving: boolean, alpha: number,
  ): { state: PoseState; progress: number } {
    if (e.state === KIN_DYING) return { state: 'dying', progress: (DEATH_TICKS - e.timer + alpha) / DEATH_TICKS };
    if (e.role === ROLE_CALLER && e.state === KIN_CASTING) {
      return { state: 'cast', progress: (Math.max(0, e.castTimer) + alpha) / CAST_TICKS };
    }
    if (e.state === KIN_THROWN) return { state: 'thrown', progress: (THROW_TICKS - e.timer + alpha) / THROW_TICKS };
    if (e.role === ROLE_WANDERER && e.convert > 0 && !moving) {
      return { state: 'convert', progress: Math.min(1, (e.convert + alpha) / CONVERT_TICKS) };
    }
    if (e.state === KIN_PRAYING) return { state: 'pray', progress: 0 };
    if (moving) return { state: e.carrying ? 'carry' : 'walk', progress: 0 };
    if (e.role === ROLE_KIN && (e.state === KIN_CHOPPING || (e.state === KIN_BUILDING && hammering(match, e)))) {
      return { state: 'chop', progress: 0 };
    }
    return { state: 'idle', progress: 0 };
  }

  private drawKin(
    match: MatchState, view: PlanetView, e: Kin, camera: THREE.PerspectiveCamera,
    time: number, alpha: number, w: number, h: number, opts: EntityViewOptions, kinH: number,
  ): void {
    const { atlas } = this;
    const dir = _dir;
    // Wading units sink up to about half their height.
    this.groundPos(view, dir, _pos, -(kinH * 0.45) / HEIGHT_SCALE);
    const base = _pos;
    const ground = _kg.copy(base);
    const prev = this.prev.get(e.id);
    const moving = e.state !== KIN_THROWN && e.state !== KIN_DYING && !!prev &&
      prev.distanceToSquared(positionDir(match.planet.n, e.face, e.x, e.y, _t1)) > 1e-12;

    // Facing: sprites look right; flip when moving (or working toward) left on screen.
    let left = this.facingLeft.get(e.id) ?? false;
    const wasLeft = left;
    const faceToward = (td: THREE.Vector3) => {
      const a = _top.copy(base).project(camera).x;
      const b = td.multiplyScalar(base.length()).project(camera).x;
      if (Math.abs(b - a) > 1e-5) left = b < a;
      // Working toward something: it faces it, not away from the camera.
      this.lastMotion.delete(e.id);
    };
    let flightDx = 0;
    if ((moving || e.state === KIN_THROWN) && prev) {
      // Screen motion over the whole tick. Turn only when it is mostly
      // sideways (hysteresis): walking up or down the screen with a little
      // sideways wobble, or round a corner, mustn't flicker left-right.
      const gr = PLANET_RADIUS + Math.max(0, view.heightAt(dir)) * HEIGHT_SCALE;
      const a = _top.copy(prev).multiplyScalar(gr).project(camera);
      const b = positionDir(match.planet.n, e.face, e.x, e.y, _t1).multiplyScalar(gr).project(camera);
      const dx = (b.x - a.x) * (w / h), dy = b.y - a.y;
      flightDx = dx;
      const turn = left ? dx > 0 : dx < 0;
      if (moving && turn && Math.abs(dx) > FLIP_SIDEWAYS * Math.hypot(dx, dy) && Math.abs(dx) > 1e-6) left = !left;
      if (moving && Math.hypot(dx, dy) > 1e-6) this.lastMotion.set(e.id, { dx, dy });
    } else if (e.state === KIN_CHOPPING) {
      const tree = match.entities.byId.get(e.jobTree);
      if (tree) faceToward(positionDir(match.planet.n, tree.face, tree.x, tree.y, _t1));
    } else if (e.state === KIN_CASTING && e.spellNode >= 0) {
      faceToward(nodeDir(match, e.spellNode, _t1));
    } else if (e.state === KIN_PRAYING) {
      const tribe = match.tribes[e.tribe];
      if (tribe) faceToward(nodeDir(match, tribe.homeNode, _t1));
    } else if (e.state === KIN_QUEUING) {
      // Stage 10: in a training line, looking toward the lodge's door.
      const l = match.entities.byId.get(e.site);
      if (l && l.kind === KIND_LODGE) faceToward(nodeDir(match, l.door, _t1));
    } else if (e.state === KIN_FIGHTING) {
      const t = match.entities.byId.get(e.target);
      if (t) faceToward(positionDir(match.planet.n, t.face, t.x, t.y, _t1));
    } else if (e.state === KIN_DRINKING && e.jobNode >= 0) {
      // Stage 11b: a Wanderer drinking faces the water it scoops from.
      faceToward(nodeDir(match, e.jobNode, _t1));
    } else if ((e.state === KIN_CHANTING || e.state === KIN_SABOTAGE) && e.target >= 0) {
      // Stage 11b: reading to the one being won over; kneeling at the wall it sabotages.
      const t = match.entities.byId.get(e.target);
      if (t) faceToward(t.kind === KIND_LODGE ? nodeDir(match, t.node, _t1) : positionDir(match.planet.n, t.face, t.x, t.y, _t1));
    }
    // Stage 9b: a change of side (more than a quarter turn) plays the turn
    // sheet, through the back when heading away from the camera.
    if (left !== wasLeft && this.facingLeft.has(e.id) && e.state !== KIN_THROWN && e.state !== KIN_DYING) {
      const m = this.lastMotion.get(e.id);
      this.turns.set(e.id, { t0: time, toLeft: left, viaBack: !!m && m.dy > 0.35 * Math.hypot(m.dx, m.dy) });
    }
    this.facingLeft.set(e.id, left);

    // The pose, from the unit's state, the ground it has covered and the clock.
    const { state, progress } = this.poseInput(match, e, moving, alpha);
    let ps = this.poseState.get(e.id);
    if (!ps || ps.state !== state) {
      if (ps?.state === 'pray') this.prayEnd.set(e.id, time);
      // Stage 9b: touching down from a throw starts the landing roll.
      if (ps?.state === 'thrown') this.landAt.set(e.id, time);
      this.poseState.set(e.id, (ps = { state, since: time }));
    }
    const lastHp = this.lastHp.get(e.id);
    if (lastHp !== undefined && e.hp < lastHp) this.hitTime.set(e.id, time);
    this.lastHp.set(e.id, e.hp);
    const phase = this.phaseOf(e.id);
    const facing = left ? -1 : 1;
    const walked = (this.walked.get(e.id) ?? 0) / kinH;
    const pose = unitPose({
      state, progress, time, phase, walked,
      stateTime: time - ps.since,
      hitAge: time - (this.hitTime.get(e.id) ?? -99),
      // Thrown: the way it flies, in its own facing terms. Dying: it falls backwards.
      side: state === 'thrown' ? (flightDx * facing >= 0 ? 1 : -1) : -1,
    }, this.pose);

    // The sheet frame to show, if this state has a sheet; else the still picture, posed in code.
    const sheet = this.sheetFrame(match, e, state, progress, time, alpha, walked, phase, ps.since);
    // A turn or a back-facing frame sets its own mirror.
    const drawLeft = sheet?.flip ?? left;
    const art = ROLE_ART[e.role] ?? ROLE_ART[ROLE_KIN]!;
    const still = e.carrying && atlas.has('kin_carry_idle') && this.anims.size > 0 ? 'kin_carry_idle'
      : atlas.has(art.still) ? art.still : 'kin_idle';
    const clip = sheet ? sheet.id : still;
    const frame = sheet ? atlas.get(sheet.id).frames[sheet.index]! : atlas.get(still).frames[0]!;
    if (sheet) {
      // A sheet carries its own motion: no procedural bob, sway or lean on top
      // (only the hit flash and fading are kept).
      pose.sx = 1; pose.sy = 1; pose.shear = 0; pose.rot = 0; pose.lift = 0;
      // A death sheet holds its last frame; the fade comes after (drawCorpses).
      if (state === 'dying') pose.opacity = 1;
      // (Stage 11b: the Emberthrower's dance sheet came, so the 9c stand-in sway is gone.)
      // Being won over (a Wanderer): a gentle sway on the idle loop, growing as the ring fills.
      if (state === 'convert') pose.rot = (0.05 + 0.05 * progress) * Math.sin((time + phase * 17) * 2.4);
    }
    // Stage 11b: units with no turn or hurt sheet (the Wanderer). A turn of
    // over 90 degrees flips the picture through a short squash, and a hit
    // tips it back and rights it.
    const art0 = ROLE_ART[e.role] ?? ROLE_ART[ROLE_KIN]!;
    if (!this.anims.has(`${art0.prefix}_turn`)) {
      const tn = this.turns.get(e.id);
      const sq = tn ? turnSquash(time - tn.t0) : null;
      if (sq) { pose.sx *= sq.sx; pose.sy *= sq.sy; }
    }
    if (!this.anims.has(`${art0.prefix}_hurt`) && state !== 'dying' && state !== 'thrown') {
      const kb = knockBack(time - (this.hitTime.get(e.id) ?? -99));
      if (kb) { pose.rot += kb.rot; pose.lift += kb.lift; }
    }
    const scale = ROLE_SCALE[e.role] ?? 1;
    const height = frame.h * this.kinPxScale * scale;
    const up = _ku.copy(dir);
    if (e.state === KIN_THROWN) {
      // Thrown: an arc through the air.
      const t = THREE.MathUtils.clamp(progress, 0, 1);
      base.addScaledVector(up, Math.sin(Math.PI * t) * this.cell * THROW_ARC_CELLS);
      // The ragdoll sheet is anchored at the body's middle: lift it so it tumbles clear of the ground.
      if (sheet?.id.endsWith('_ragdoll')) base.addScaledVector(up, height * RAGDOLL_LIFT);
    }
    // Stage 9: sinking into a mire (down to the shoulders, then gone), or knocked flat by an Earthshake.
    if (e.sink > 0) {
      const t = THREE.MathUtils.clamp(1 - (e.sink - alpha) / MIRE_SINK_TICKS, 0, 1);
      base.addScaledVector(up, -t * height * 0.85);
      pose.opacity *= 1 - Math.max(0, t - 0.75) * 4;
    } else if (e.stun > 0 && e.state !== KIN_DYING) {
      pose.rot = (phase > 0.5 ? 1 : -1) * 1.35;
      pose.lift = 0;
    }
    base.addScaledVector(up, pose.lift * height);
    // Stage 10: waiting in a line, a little shuffle on the spot and the odd weight shift.
    if (e.state === KIN_QUEUING) {
      const side = _rt.setFromMatrixColumn(camera.matrixWorld, 0);
      base.addScaledVector(side, Math.sin(time * 0.9 + phase * 6.3) * Math.sin(time * 0.37 + phase * 2.1) * this.cell * 0.06);
      pose.rot += 0.04 * Math.sin(time * 1.3 + phase * 5);
    }
    // Stage 8: a unit in a tower stands on its platform.
    // 11h(H): on the model's deck (`extra.stand`, placed as the Tower was drawn); it takes its depth
    // (and shadow) from the deck it stands on, not the ground under the Tower.
    let footAt = ground;
    if (e.state === KIN_TOWER) {
      const tw = match.entities.byId.get(e.lodge);
      const stand = tw && tw.kind === KIND_LODGE ? towerStandPoint(modelBuildings(), tw.id, _tf) : null;
      if (stand) {
        footAt = stand;
        base.add(_ts.subVectors(footAt, ground));
      } else base.addScaledVector(up, this.cell * TOWER_PLATFORM_CELLS);
    }
    // Praying at the Spirit Circle: never inside a stone (the sim's ring is outside them; this only guards).
    if (e.state === KIN_PRAYING) {
      const cid = this.circleOf.get(e.tribe);
      const ml = modelBuildings();
      const pl = cid !== undefined ? ml?.placed.get(cid) : undefined;
      const m = ml?.modelOf('spirit_circle');
      if (pl && m) {
        const minR = circleStoneRadius(m) * pl.scale + this.cell * PRAYER_CLEAR_CELLS;
        _ts.copy(base);
        clearOfStones(base, pl.origin, up, minR);
        ground.add(_ts.subVectors(base, _ts));
      }
    }
    // Our own hidden Shades are drawn see-through, shimmering.
    if (e.hidden && e.state !== KIN_DYING) pose.opacity *= SHADE_HIDDEN_OPACITY + 0.12 * Math.sin(time * 5 + phase * 9);
    const hover = opts.hoverId === e.id;
    const nrm = this.groundNormal(view, dir, this.cell * 0.2, _nrm);
    // Pose angles are in facing terms; the shader works in screen terms (+rot turns the top left).
    const sp = _pose;
    sp.sx = pose.sx; sp.sy = pose.sy; sp.shear = pose.shear * facing; sp.rot = -pose.rot * facing;
    const tribe = e.role === ROLE_WANDERER ? -1 : e.tribe;
    // Cross-fade (dithered) from the last animation when it changes: walk to
    // idle, a cast blending back, and so on.
    let cs = this.clips.get(e.id);
    const shown: Shown = { clip, frame, height, left: drawLeft };
    if (!cs) this.clips.set(e.id, (cs = { cur: shown, prev: null, t0: -99 }));
    else if (cs.cur.clip !== clip) {
      cs.prev = cs.cur;
      cs.t0 = time;
    }
    cs.cur = shown;
    const blend = cs.prev ? (time - cs.t0) / ANIM_BLEND_S : 1;
    if (blend >= 1 || blend < 0) cs.prev = null;
    const fade = cs.prev ? Math.max(0, Math.min(1, blend)) : 1;
    if (cs.prev && pose.opacity >= 1) {
      this.sprites.add(base, cs.prev.frame, cs.prev.height, cs.prev.left ?? drawLeft, hover ? 1 : 0, 0, nrm, {
        fade, fadeOut: true, tribe, flash: pose.flash, sortPos: footAt,
      });
    }
    this.sprites.add(base, frame, height, drawLeft, hover ? 1 : 0, 0, nrm, {
      pose: sp, flash: pose.flash, opacity: pose.opacity, tribe, fade, sortPos: footAt,
    });
    const shadowR = this.cell * (e.role === ROLE_CALLER ? 0.26 : 0.2);
    this.decals.add(footAt, shadowR, DECAL_SHADOW, (e.state === KIN_THROWN ? 0.6 : 1) * pose.opacity * this.unitBlob, nrm);
    if (tribe >= 0 && e.state !== KIN_THROWN) {
      this.decals.add(ground, this.cell * this.markerCells * scale, DECAL_TRIBE + tribe, this.markerStrength * pose.opacity, nrm);
    }
    if (opts.selected.has(e.id)) {
      this.decals.add(ground, this.cell * 0.36 * scale, DECAL_SELECT, 1);
      // Stage 10: a faint ring at how far it reaches (ranged units grow it on high ground).
      const reach = reachOf(match, e);
      if (reach > 1) this.drawReach(view, dir, reach, tribe < 0 ? 0 : tribe);
    }
    else if (hover) this.decals.add(ground, this.cell * 0.36 * scale, DECAL_HOVER, 1);
    else if (opts.hoverEnemy === e.id && isActive(e)) this.decals.add(ground, this.cell * 0.4 * scale, DECAL_ENEMY, 1);
    const s = e.state === KIN_DYING ? null : this.addScreen(e, base, kinH * scale, 0.55, camera, w, h);
    if (s && e.tribe === this.localTribe && e.role !== ROLE_WANDERER) {
      this.ownDrawn.push({ e, pos: base.clone(), frame, height, left: drawLeft, x: s.x, y: s.y, top: s.top, depth: s.depth });
    }
    if (e.state === KIN_DYING && sheet) {
      this.dyingSeen.set(e.id, { pos: base.clone(), frame, height, left: drawLeft, tribe, seen: time });
    }

    // Points on the picture (fractions of its width from the feet, and of
    // its height), placed as the shader places them, posed.
    const tall = this.tallAxis(base, camera, _ta);
    const right = _rt.crossVectors(tall, _lv.subVectors(camera.position, base).normalize()).normalize();
    const at = (fx: number, fy: number, out: THREE.Vector3) => {
      let qx = fx * frame.w / frame.h * height * sp.sx * facing;
      const qy = fy * height * sp.sy;
      qx += sp.shear * qy;
      const c = Math.cos(sp.rot), sn = Math.sin(sp.rot);
      return out.copy(base).addScaledVector(right, qx * c - qy * sn).addScaledVector(tall, qx * sn + qy * c);
    };

    // Without the carrying pictures, a log drawn on the shoulder.
    if (e.carrying && clip === 'kin_idle' && (state === 'walk' || state === 'carry' || state === 'idle')) {
      const log = atlas.get('fx_log').frames[0]!;
      at(0.02, 0.74, _lp);
      this.sprites.add(_lp, log, height * 0.16, left, 0, 0, nrm, {
        pose: { sx: 1, sy: 1, shear: 0, rot: sp.rot - 0.25 * facing }, sortPos: ground,
      });
    }
    if (state === 'pray' && time - ps.since > 0.4) this.prayers.push(at(0, 0.8, new THREE.Vector3()));
    // Stage 10: a Kin at the front of a line with no wood to pay: a log over its head.
    if (e.state === KIN_QUEUING && waitingForWood(match, e)) {
      const log = atlas.get('fx_log').frames[0]!;
      at(0, 1.12 + 0.03 * Math.sin(time * 3), _lp);
      this.sprites.add(_lp, log, height * 0.2, false, 0, 0, undefined, { pose: { sx: 1, sy: 1, shear: 0, rot: 0.15 * Math.sin(time * 2) } });
    }
    // Stage 10: guards of a selected Spiritcaller show a shield over their heads.
    if (this.guardIcon && e.tribe === this.localTribe && e.job === JOB_GUARDCALLER) this.guardMarks.push(at(0, 1.1, new THREE.Vector3()));

    // A sheet frame marked as a hit, a release or a beat starting this frame:
    // the effects land with the drawing (stage 5e).
    if (sheet) {
      const d = this.anims.get(sheet.id);
      const last = this.lastSlot.get(e.id);
      this.lastSlot.set(e.id, { clip: sheet.id, slot: sheet.slot });
      if (d && last && last.clip === sheet.id && last.slot !== sheet.slot) {
        const f = d.frames[sheet.slot];
        if (f?.hit && sheet.id === 'kin_build') this.buildHits.push(at(0.45, 0.12, new THREE.Vector3()));
        else if (f?.hit) {
          const [sx, sy] = strikePoint(sheet.id);
          this.strikes.push(at(sx, sy, new THREE.Vector3()));
          if (sheet.id === 'spearbearer_attack') this.glints.push(at(SHEET_POINTS.shieldRim[0], SHEET_POINTS.shieldRim[1], new THREE.Vector3()));
        }
        if (f?.release) {
          if (sheet.id === 'emberthrower_throw') {
            this.releases.push({ pos: at(SHEET_POINTS.emberRelease[0], SHEET_POINTS.emberRelease[1], new THREE.Vector3()), facing });
          }
        }
        if (f?.beat) this.beats.push(at(0, 0.6, new THREE.Vector3()));
      }
    } else {
      this.lastSlot.delete(e.id);
    }
    // Stage 9c: the Emberthrower's fireball gathers in its hand over the
    // wind-up (a growing glow), and while it stands at rest a faint ember
    // flickers round its hands.
    if (e.role === ROLE_EMBER && state !== 'dying' && state !== 'thrown') {
      if (sheet?.id === 'emberthrower_throw') {
        const g = SHEET_POINTS.emberGather[sheet.index];
        if (g) this.emberGlows.push({ pos: at(g[0], g[1], new THREE.Vector3()), strength: g[2] });
      } else if (state === 'idle' && (!sheet || sheet.id === 'emberthrower_idle_loop')) {
        for (let k = 0; k < SHEET_POINTS.emberHands.length; k++) {
          const [hx, hy] = SHEET_POINTS.emberHands[k]!;
          const fl = 0.5 + 0.5 * Math.sin(time * (7 + k * 2.3) + phase * 11 + k);
          this.emberGlows.push({ pos: at(hx, hy, new THREE.Vector3()), strength: 0.03 + 0.05 * fl });
        }
      }
    }
    // Stage 11 fx hook: both hands, every frame (the fireballs round them are unitFx.ts's).
    if (e.role === ROLE_EMBER && state !== 'dying' && pose.opacity > 0.05) {
      const hp = emberHandPoints(sheet?.id ?? null, sheet?.index ?? 0);
      const m = drawLeft === left ? 1 : -1;
      this.emberHands.push({
        id: e.id, sheet: sheet?.id ?? null, index: sheet?.index ?? -1, height, opacity: pose.opacity, facing: facing * m,
        hands: [at(hp[0][0] * m, hp[0][1], new THREE.Vector3()), at(hp[1][0] * m, hp[1][1], new THREE.Vector3())],
        ground: ground.clone(),
      });
    }
    // Stage 11b: the book's pages as she reads; the spark at the Shade's hands
    // on the last frames of its work (brightest in the last second, before
    // the building takes light); the Wanderer's scoop at the water and the
    // drips from its hands on the way up.
    if (sheet?.id === 'truthsinger_chant') this.chants.push({ id: e.id, pos: at(SHEET_POINTS.chantBook[0], SHEET_POINTS.chantBook[1], new THREE.Vector3()) });
    const sab = sheet?.id === 'shade_sabotage' ? this.sabotageRaw.get(e.id) : undefined;
    if (sab && SABOTAGE_SPARK_FRAMES.includes(sab.raw)) {
      const strength = sab.left < SABOTAGE_FLARE_S ? 0.6 + 0.4 * (1 - sab.left / SABOTAGE_FLARE_S) : 0.35;
      this.sabotageSparks.push({ id: e.id, pos: at(SHEET_POINTS.sabotageHands[0], SHEET_POINTS.sabotageHands[1], new THREE.Vector3()), strength });
    }
    if (sheet?.id === 'wanderer_drink') {
      const raw = this.drinkRaw.get(e.id) ?? 0;
      if (raw === DRINK_SCOOP_FRAME && this.drinkLast.get(e.id) !== raw) this.scoops.push(at(SHEET_POINTS.drinkScoop[0], SHEET_POINTS.drinkScoop[1], new THREE.Vector3()));
      if (DRINK_DRIP_FRAMES.includes(raw)) this.drips.push({ id: e.id, pos: at(SHEET_POINTS.drinkMouth[0], SHEET_POINTS.drinkMouth[1] - 0.04, new THREE.Vector3()) });
      this.drinkLast.set(e.id, raw);
    } else {
      this.drinkLast.delete(e.id);
    }
    this.sabotageRaw.delete(e.id);
    this.drinkRaw.delete(e.id);
    // The Spiritcaller's staff crystal glows softly all the time (the sheets
    // are drawn without it), brighter while she casts.
    if (e.role === ROLE_CALLER && state !== 'dying' && state !== 'cast') {
      this.castGlows.push({ pos: at(0.3, 0.93, new THREE.Vector3()), strength: 0.22 + 0.06 * Math.sin(time * 2.2 + phase * 6) });
    }
    if (state === 'cast' && pose.glow > 0.01) {
      // Her staff's crystal: at the top of the staff, on her right in the picture.
      this.castGlows.push({ pos: at(0.62, 0.9, new THREE.Vector3()), strength: pose.glow });
    }

    // Health bars over the hurt (in the tribe's colour, fading a few seconds
    // after the last hit), conversion rings over Wanderers being won over.
    if (s) {
      const max = MAX_HP[e.role] ?? 100;
      const convert = e.role === ROLE_WANDERER && e.convert > 0 ? Math.min(1, (e.convert + alpha) / CONVERT_TICKS) : -1;
      const strength = e.hp < max ? this.barStrength(e.id, time, opts.selected.has(e.id)) : 0;
      if (strength > 0 || convert >= 0) {
        this.bars.push({ x: s.x, y: s.top, hp: strength > 0 ? e.hp / max : 1, convert, caller: e.role === ROLE_CALLER,
          tribe: tribe, alpha: strength });
      }
    }

    // Wood chips, a thunk and a small tree shake when the axe bites: on the
    // sim's chop timer, so it lands with the sheet's hit frame.
    if (e.state === KIN_CHOPPING) {
      const stroke = Math.floor((CHOP_TICKS - e.timer + alpha) / CHOP_STRIKE_TICKS);
      const last = this.strokes.get(e.id);
      this.strokes.set(e.id, stroke);
      if (last !== undefined && stroke > last) {
        const tree = match.entities.byId.get(e.jobTree);
        if (tree) {
          const td = positionDir(match.planet.n, tree.face, tree.x, tree.y, new THREE.Vector3());
          const hit = ground.clone().lerp(td.multiplyScalar(ground.length()), 0.6);
          hit.addScaledVector(dir, kinH * 0.35);
          this.chopHits.push(hit);
          this.treeHit.set(tree.id, time);
        }
      }
    } else {
      this.strokes.delete(e.id);
    }
  }

  /**
   * The sheet and frame a unit shows, or null for its still picture. Walks
   * run on the ground covered; the chop on the sim's chop timer (the hit
   * frame lands on each stroke); the cast so its release frame lands on the
   * sim's release tick; prayer eases in, loops, and eases out.
   */
  private sheetFrame(
    match: MatchState, e: Kin, state: PoseState, progress: number, time: number, alpha: number,
    walked: number, phase: number, since: number,
  ): { id: string; index: number; slot: number; flip?: boolean } | null {
    const get = (id: string): AnimData | null => (this.atlas.has(id) ? this.anims.get(id) ?? null : null);
    const at = (id: string, t: number) => {
      const d = get(id);
      if (!d) return null;
      const slot = frameSlot(d, t);
      return { id, index: d.frames[slot]!.index, slot };
    };
    // A drawn frame of a sheet by its number (the turn sheets), mirrored or not.
    const atRaw = (id: string, raw: number, flip: boolean) => {
      const d = get(id);
      if (!d) return null;
      const slot = rawSlot(d, raw);
      return { id, index: d.frames[slot]!.index, slot: -1, flip };
    };
    const art = ROLE_ART[e.role] ?? ROLE_ART[ROLE_KIN]!;
    const pre = art.prefix;
    if (state === 'dying') {
      // Played once from when the fall began, then the last frame held.
      const id = `${pre}_die`;
      const d = get(id);
      return d ? at(id, deathTime(d, time - since)) : null;
    }
    if (state === 'thrown') {
      // Stage 9b: tumbling through the air (the sheet loops for the whole flight).
      const id = `${pre}_ragdoll`;
      const d = get(id);
      return d ? at(id, ragdollTime(d, time - since)) : null;
    }
    // Stage 9b: the landing roll after a throw, from the tick the sim lands
    // it. Kin get straight back to work (or flee) on that tick, so the roll
    // plays on whatever they do next; it is short enough to read as rolling
    // to their feet.
    const landed = this.landAt.get(e.id);
    if (landed !== undefined) {
      const lt = landTime(time - landed);
      if (lt !== null && get(`${pre}_land`)) return at(`${pre}_land`, lt);
      this.landAt.delete(e.id);
    }
    // ?debug=anims: the action, over and over.
    const shown = this.actionDebug.get(e.id);
    if (shown !== undefined) {
      const d = get(art.action);
      if (d) {
        const t = art.actionMode === 'strike' ? strikeTime(d, loopTime(d, time - shown)) : loopTime(d, time - shown);
        return at(art.action, t);
      }
    }
    // Stage 10: levelling a plot, jumping on a point (landing on the sim's tick).
    if (e.state === KIN_LEVELLING && get(`${pre}_jump`)) {
      return at(`${pre}_jump`, Math.min(0.999, Math.max(0, (LEVEL_JUMP_TICKS - e.timer + alpha) / LEVEL_JUMP_TICKS)));
    }
    if (e.state === KIN_CHANTING) {
      // Stage 8: the chant, its beats ringing out. Stage 11b: reading aloud
      // from the book while it entrances or converts (unitFx adds the glow
      // off the pages and the glyphs drifting to the one being won over).
      const d = get('truthsinger_chant');
      if (d) return at('truthsinger_chant', loopTime(d, time - since));
    }
    if (e.state === KIN_SABOTAGE) {
      // Stage 11b: kneeling and working at the wall for the whole sabotage, on the sim's timer.
      const d = get('shade_sabotage');
      if (d) {
        const secs = (SABOTAGE_TICKS - e.timer + alpha) / 10;
        const f = sabotageFrame(d, secs);
        this.sabotageRaw.set(e.id, { raw: f.raw, left: Math.max(0, (e.timer - alpha) / 10) });
        return { id: 'shade_sabotage', index: f.index, slot: -1 };
      }
    }
    if (e.state === KIN_DRINKING) {
      // Stage 11b: a Wanderer crouches at the water, scoops and drinks, and gets up as its 4 s end.
      const d = get('wanderer_drink');
      if (d) {
        const total = DRINK_S;
        const secs = Math.min(total, Math.max(0, total - (e.timer - alpha) / 10));
        const f = drinkFrame(d, secs, total);
        this.drinkRaw.set(e.id, f.raw);
        return { id: 'wanderer_drink', index: f.index, slot: -1 };
      }
    }
    if (e.state === KIN_FIGHTING && e.role === ROLE_EMBER) {
      // Stage 8: the throw, its release frame on the sim's release tick; the
      // still between throws.
      const d = get('emberthrower_throw');
      const into = EMBER_RELOAD_TICKS - e.atkTimer + alpha;
      if (d && e.atkTimer > 0 && into < EMBER_THROW_ANIM_TICKS) {
        return at('emberthrower_throw', onceTime(d, into / EMBER_THROW_ANIM_TICKS, EMBER_RELEASE_TICK / EMBER_THROW_ANIM_TICKS));
      }
      return null;
    }
    if (e.state === KIN_FIGHTING) {
      // A strike a second (stage 6): the thrust frame lands on the sim's hit
      // tick. Stage 9b: the Kin's club and the Spiritcaller's staff have
      // their own attack sheets; the club swings on the club's own period.
      const id = get(`${pre}_attack`) ? `${pre}_attack` : art.action;
      const d = get(id);
      if (d) {
        const period = e.role === ROLE_KIN ? KIN_CLUB_TICKS : ATTACK_TICKS;
        const hitTick = e.role === ROLE_KIN ? KIN_CLUB_HIT_TICK : HIT_TICK;
        const into = period - e.atkTimer + alpha;
        const stroke = ((((into - hitTick) % period) + period) % period) / period;
        // A hit taken while the own blow is still a way off: a short flinch first.
        const ht = hurtTime((time - (this.hitTime.get(e.id) ?? -99)) * 2);
        if (ht !== null && stroke > 0.15 && stroke < 0.55 && get(`${pre}_hurt`)) return at(`${pre}_hurt`, ht * 0.6);
        return at(id, strikeTime(d, stroke));
      }
    }
    // Stage 12: just called by Call of Kin: arms lifted to the light for a moment (the dance's arms-up frame).
    if (this.liftNext.delete(e.id)) this.uplift.set(e.id, time);
    const lift = this.uplift.get(e.id);
    if (lift !== undefined) {
      const d = get(`${pre}_dance`);
      if (time - lift < UPLIFT_S && d) return at(`${pre}_dance`, 3.5 / 8);
      this.uplift.delete(e.id);
    }
    // Stage 9b: a hit plays the hurt sheet (blended in and out by the cross-fade).
    if (state === 'idle' || state === 'chop') {
      const ht = hurtTime(time - (this.hitTime.get(e.id) ?? -99));
      if (ht !== null && get(`${pre}_hurt`)) return at(`${pre}_hurt`, ht);
    }
    // Stage 9b: dancing round a Campfire, and every survivor of the winning tribe at Victory.
    if (dancing(match, e, state)) {
      const id = `${pre}_dance`;
      const d = get(id);
      if (d) return at(id, loopTime(d, time + phase * periodOf(d)));
    }
    // Stage 9b: turning round (more than a quarter turn).
    const turn = this.turns.get(e.id);
    if (turn) {
      const st = turnStep(time - turn.t0, turn.viaBack, turn.toLeft);
      if (st && (state === 'idle' || state === 'walk' || state === 'carry') && !e.carrying) {
        const r = atRaw(`${pre}_turn`, st.raw, st.flip);
        if (r) return r;
      }
      if (!st) this.turns.delete(e.id);
    }
    if ((state === 'walk' || state === 'carry') && !e.carrying && e.pathIdx > 0 && e.pathIdx < e.path.length) {
      // Stage 9b: a path step up or down two height steps or more is jumped.
      const a = e.path[e.pathIdx - 1]!, b = e.path[e.pathIdx]!;
      if (get(`${pre}_jump`)) {
        const da = nodeDir(match, a, _j1), db = nodeDir(match, b, _j2);
        const here = positionDir(match.planet.n, e.face, e.x, e.y, _j3);
        const span = da.angleTo(db);
        const jt = jumpTime(match.heights[a]!, match.heights[b]!, span > 1e-9 ? da.angleTo(here) / span : 1);
        if (jt !== null) return at(`${pre}_jump`, jt);
      }
    }
    if (state === 'walk' || state === 'carry') {
      const id = e.role === ROLE_KIN && e.carrying ? 'kin_carry_walk' : art.walk;
      const d = id ? get(id) : null;
      return d && id ? at(id, walkTime(d, walked)) : null;
    }
    if (state === 'chop' && e.role === ROLE_KIN) {
      if (e.state === KIN_CHOPPING) {
        // Chopping: one cycle per stroke of the sim's chop timer.
        const stroke = (((CHOP_TICKS - e.timer + alpha) % CHOP_STRIKE_TICKS) + CHOP_STRIKE_TICKS) % CHOP_STRIKE_TICKS / CHOP_STRIKE_TICKS;
        const d = get('kin_chop');
        return d ? at('kin_chop', strikeTime(d, stroke)) : null;
      }
      // Building: the hammer swing on the clock (each builder at its own point).
      const b = get('kin_build');
      if (b) return at('kin_build', strikeTime(b, (time / BUILD_PERIOD_S + phase) % 1));
      const d = get('kin_chop');
      return d ? at('kin_chop', strikeTime(d, (time / HAMMER_PERIOD_S + phase) % 1)) : null;
    }
    if (state === 'cast' && e.role === ROLE_CALLER) {
      // Stage 9b: the quick cast for tiers 1 and 2, the big one for 3 and 4,
      // either way released on the sim's release tick.
      const big = castSheet(SPELLS[e.spell]?.tier ?? 1);
      const id = get(big) ? big : 'spiritcaller_cast';
      return at(id, onceTime(get(id) ?? EMPTY, progress, CAST_RELEASE));
    }
    // Stage 9b: the Spiritcaller kneels at her circle when left idle at home with no orders (visual only).
    if (e.role === ROLE_CALLER) {
      const home = match.tribes[e.tribe];
      const atHome = state === 'idle' && e.job === JOB_NONE && e.orders.length === 0 && !!home &&
        nodeDir(match, home.homeNode, _j1).angleTo(positionDir(match.planet.n, e.face, e.x, e.y, _j2)) * PLANET_RADIUS < this.cell * CALLER_PRAY_CELLS;
      const d = get('spiritcaller_pray');
      if (d && atHome && time - since > CALLER_PRAY_AFTER_S) {
        this.homePraying.add(e.id);
        const f = prayFrame(d, time - since - CALLER_PRAY_AFTER_S, -1);
        if (f !== null) return { id: 'spiritcaller_pray', index: f, slot: -1 };
      } else if (this.homePraying.delete(e.id)) {
        this.prayEnd.set(e.id, time);
      }
    }
    // Kin, the Spiritcaller and (stage 9c) warriors: anyone with a pray sheet.
    {
      const pid = `${pre}_pray`;
      const d = get(pid);
      if (d && state === 'pray') {
        const f = prayFrame(d, time - since, -1);
        return f === null ? null : { id: pid, index: f, slot: -1 };
      }
      // Just stopped praying and standing: get up (the out section) before going back to the still.
      const end = this.prayEnd.get(e.id);
      if (d && end !== undefined && state === 'idle') {
        const outFor = time - end;
        if (outFor >= 0 && outFor < sectionLength(d, 'out')) {
          const f = prayFrame(d, 0, outFor);
          if (f !== null) return { id: pid, index: f, slot: -1 };
        }
      }
    }
    // Stage 9b: standing after walking away from the camera, it shows its back.
    if (state === 'idle' && !e.carrying) {
      const m = this.lastMotion.get(e.id);
      const bf = m ? backFrame(m.dx, m.dy) : null;
      if (bf) {
        const r = atRaw(`${pre}_turn`, bf.raw, bf.flip);
        if (r) return r;
      }
    }
    if ((state === 'idle' || state === 'convert') && !e.carrying) {
      // Idle loops: each unit at its own point of the loop and its own speed.
      // (Stage 11b: a Wanderer being won over stands on its idle loop too, swaying.)
      // (A unit that last walked away from the camera shows its back instead, above.)
      const id = `${art.prefix}_idle_loop`;
      const d = get(id);
      if (d) {
        let sp = this.idleSpeed.get(e.id);
        if (sp === undefined) {
          sp = IDLE_SPEED_MIN + Math.random() * (IDLE_SPEED_MAX - IDLE_SPEED_MIN); // visual only
          this.idleSpeed.set(e.id, sp);
        }
        return at(id, idleTime(d, time, phase, sp));
      }
    }
    void match;
    return null;
  }

  /** The tall axis of a billboard standing at `base`, leaning toward the screen's up as in the sprite shader. */
  private tallAxis(base: THREE.Vector3, camera: THREE.Camera, out: THREE.Vector3): THREE.Vector3 {
    const up = out.copy(base).normalize();
    const view = _lv.subVectors(camera.position, base).normalize();
    const lean = LEAN * THREE.MathUtils.smoothstep(view.dot(up), 0.3, 0.9);
    const camUp = _lc.setFromMatrixColumn(camera.matrixWorld, 1);
    camUp.addScaledVector(view, -camUp.dot(view));
    if (camUp.lengthSq() > 1e-6) up.lerp(camUp.normalize(), lean).normalize();
    return up;
  }

  /**
   * A pile of logs (stage 5e): the woodpile picture at every size, 0.6 of a
   * Kin tall when full, a step smaller for each log taken, 0.35 at one log
   * (PILE_HEIGHT_MILLI). Mirrored by id so neighbouring piles differ.
   */
  private drawWoodpile(view: PlanetView, e: WoodPile, dir: THREE.Vector3): void {
    const logs = Math.max(0, Math.min(PILE_MAX, e.logs));
    if (logs === 0) return;
    const frame = this.atlas.get('woodpile').frames[0]!;
    const height = (PILE_HEIGHT_MILLI[logs]! / 1000) * this.cell;
    const p = this.groundPos(view, dir, _pos);
    const width = (height * frame.w) / frame.h;
    const nrm = this.groundNormal(view, dir, width * 0.5, _nrm);
    this.decals.add(p, width * 0.55, DECAL_SHADOW, 0.8, nrm);
    // Stage 11c (relief): wood piles are drawn as relief too, close up.
    const flat = this.relief ? this.relief.prop(p, frame, height, (e.id & 1) === 1, 0, nrm, 0, this.sprites.grey, 'prop') : 1;
    if (flat > 0) this.sprites.add(p, frame, height, (e.id & 1) === 1, 0, 0, nrm, flat < 1 ? { fade: flat } : undefined);
  }

  /** World height of a standing Kin. */
  get kinHeight(): number {
    return (KIN_HEIGHT_MILLI / 1000) * this.cell;
  }

  /**
   * Draws one picture standing at `dir` (debug pages): a person, a tree, a
   * stump or a wood pile (`woodpile_<logs>`), at the size the game draws it.
   */
  drawStill(view: PlanetView, dir: THREE.Vector3, setId: string, tribe = 0): { pos: THREE.Vector3; height: number } {
    const pile = /^woodpile_(\d)$/.exec(setId);
    const frame = this.atlas.get(pile ? 'woodpile' : setId).frames[0]!;
    const kinH = this.kinHeight;
    let height: number;
    if (pile) height = (PILE_HEIGHT_MILLI[Number(pile[1])]! / 1000) * this.cell;
    else if (setId === 'stump') height = kinH * STUMP_KIN;
    else if (TREE_SPRITES.includes(setId)) height = frame.h * this.treePxScale * (TREE_SPECIES_SCALE[TREE_SPRITES.indexOf(setId)] ?? 1);
    else height = frame.h * this.kinPxScale * scaleOfId(setId);
    const pos = this.groundPos(view, dir, new THREE.Vector3());
    const nrm = this.groundNormal(view, dir, this.cell * 0.3, new THREE.Vector3());
    this.decals.add(pos, Math.min(this.cell * 0.4, (height * frame.w) / frame.h * 0.5), DECAL_SHADOW, 0.8, nrm);
    this.sprites.add(pos, frame, height, false, 0, 0, nrm, { tribe });
    return { pos, height };
  }

  /**
   * Draws frame `t` (0..1 of the cycle) of an animation sheet standing at
   * `dir`, for the debug pages. Returns the feet position, the height, the
   * frame slot shown, and a point on the picture (fractions of the width from
   * the feet and of the height), for effects.
   */
  drawSheet(
    view: PlanetView, dir: THREE.Vector3, id: string, t: number, tribe = 0, left = false, opacity = 1, index?: number,
  ): { pos: THREE.Vector3; height: number; slot: number; at: (fx: number, fy: number) => THREE.Vector3 } | null {
    const d = this.anims.get(id);
    if (!d || !this.atlas.has(id)) return null;
    const slot = frameSlot(d, t);
    const frame = this.atlas.get(id).frames[index ?? d.frames[slot]!.index]!;
    const height = frame.h * this.kinPxScale * scaleOfId(id);
    const pos = this.groundPos(view, dir, new THREE.Vector3());
    // Stage 9b: the ragdoll sheet is anchored at the body's middle: lift it clear of the ground.
    if (id.endsWith('_ragdoll')) pos.addScaledVector(pos.clone().normalize(), height * RAGDOLL_LIFT);
    const nrm = this.groundNormal(view, dir, this.cell * 0.3, new THREE.Vector3());
    this.decals.add(pos, this.cell * 0.2, DECAL_SHADOW, 0.8 * opacity * this.unitBlob, nrm);
    this.sprites.add(pos, frame, height, left, 0, 0, nrm, { tribe, opacity });
    const up = pos.clone().normalize();
    const facing = left ? -1 : 1;
    const at = (fx: number, fy: number) => {
      // Upright billboard: good enough for placing effects on the debug page.
      return pos.clone().addScaledVector(up, fy * height).addScaledVector(this.screenRight, fx * frame.w / frame.h * height * facing);
    };
    return { pos, height, slot, at };
  }

  /** The camera's right on the ground, set each frame (for debug-page effects). */
  readonly screenRight = new THREE.Vector3(1, 0, 0);

  /** World position of an entity right now (for effects and markers). */
  worldPos(match: MatchState, view: PlanetView, e: Entity, alpha: number, out = new THREE.Vector3()): THREE.Vector3 {
    this.dirOf(match, e, alpha, _dir);
    return this.groundPos(view, _dir, out);
  }

  /** Counts of the tribe's Kin for the HUD. */
  static kinCounts(match: MatchState, tribe = 0): { total: number; busy: number; idle: number; home: number; praying: number } {
    let total = 0, idle = 0, home = 0, praying = 0;
    for (const e of match.entities.list) {
      if (e.kind !== KIND_KIN || e.role !== ROLE_KIN || e.tribe !== tribe) continue;
      total++;
      if (e.state === KIN_HOME) home++;
      if (e.state === KIN_PRAYING) praying++;
      if (e.state === KIN_HOME) continue;
      if (e.state === KIN_IDLE || (e.state === KIN_MOVING && e.job === JOB_NONE)) idle++;
    }
    return { total, busy: total - idle - home, idle, home, praying };
  }
}

/** Unit direction of a graph node. */
function nodeDir(match: MatchState, u: number, out: THREE.Vector3): THREE.Vector3 {
  const n = match.planet.n;
  const g = match.graph.g0[u]!;
  const face = Math.floor(g / (n * n));
  const rem = g - face * n * n;
  const j = Math.floor(rem / n);
  return positionDir(n, face, (rem - j * n) * 65536, j * 65536, out);
}

/** Whether a Kin at a building site is hammering (levelling or building), not waiting for wood. */
function hammering(match: MatchState, kin: Kin): boolean {
  const site = match.entities.byId.get(kin.site);
  return !!site && site.kind === KIND_LODGE && !site.built && site.phase !== LODGE_HAUL;
}

const _X = new THREE.Vector3(1, 0, 0);
const _Y = new THREE.Vector3(0, 1, 0);
const _n1 = new THREE.Vector3();
const _n2 = new THREE.Vector3();
const _g0 = new THREE.Vector3();
const _bp = new THREE.Vector3();
const _bu = new THREE.Vector3();
const _bf = new THREE.Vector3();
const _bn = new THREE.Vector3();
const _fv = new THREE.Vector3();
/** Stage 10: seconds for a finished building's plot to fade. */
const PLOT_FADE_S = 3;
const _rUp = new THREE.Vector3(), _rT1 = new THREE.Vector3(), _rT2 = new THREE.Vector3(), _rD = new THREE.Vector3(), _rP = new THREE.Vector3(), _rN = new THREE.Vector3();
const _kg = new THREE.Vector3();
const _ts = new THREE.Vector3(); // 11e(D)
const _tf = new THREE.Vector3(); // 11e(D): a manning unit's foot on the deck
const _ku = new THREE.Vector3();
/** Units face the other way only when moving at least this sideways on screen (share of their motion). */
const FLIP_SIDEWAYS = 0.35;
/** How quickly drawn units catch up with their path (per second); lower rounds corners more. */
const CORNER_EASE = 10;
/** Height of a thrown unit's arc, in cells. */
const THROW_ARC_CELLS = 1.1;
/** Stage 9b: the ragdoll sheet's anchor (the body's middle) sits this share of its height above the throw arc. */
const RAGDOLL_LIFT = 0.42;
/** Stage 9b: how near its Spirit Circle (cells) the Spiritcaller kneels to pray when left idle. */
const CALLER_PRAY_CELLS = 3.2;
const _j1 = new THREE.Vector3(), _j2 = new THREE.Vector3(), _j3 = new THREE.Vector3();

/** What a unit showed in one frame (a sheet frame or a still), for cross-fades. */
interface Shown {
  /** Sheet or still id (a change of id starts a cross-fade). */
  clip: string;
  frame: SpriteFrame;
  height: number;
  /** Its mirror (stage 9b: a turn sets its own). */
  left?: boolean;
}

const _ga = new THREE.Vector3();
const _gb = new THREE.Vector3();
const _gd = new THREE.Vector3();
const _nrm = new THREE.Vector3();
const _lv = new THREE.Vector3();
const _lc = new THREE.Vector3();
const _ta = new THREE.Vector3();
const _rt = new THREE.Vector3();
const _lp = new THREE.Vector3();
const _pose = { sx: 1, sy: 1, shear: 0, rot: 0 };
/** Seconds per hammer swing while building (no sim timer to follow). */
const HAMMER_PERIOD_S = 0.9;
/** Stand-in data for a missing sheet (never drawn). */
const EMPTY: AnimData = { id: '', mode: 'once', frameW: 1, frameH: 1, anchor: [0, 0], frames: [], report: { steps: [] } };
// Stage 11: drawPlot's scratch.
const _pu = new THREE.Vector3(), _pfv = new THREE.Vector3(), _psv = new THREE.Vector3(), _pcr = new THREE.Vector3();
const _pax = new THREE.Vector3(), _pp = new THREE.Vector3(), _pn = new THREE.Vector3();
/** A struck tree's shake: how long, and how far its top sways (shear). */
const TREE_SHAKE_S = 0.35;
const TREE_SHAKE = 0.025;
/** Matches uLean in the sprite shader. */
const LEAN = 0.85;
