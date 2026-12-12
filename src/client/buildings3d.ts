// Stage 11c: how buildings are drawn, and who draws them.
//
//   Flat:   the painted pictures, as before (spriteBatch.ts).
//   Relief: the pictures pushed out by their depth (drawn by the Relief
//           part, which registers its drawer here).
//   Shapes: each building a simple 3D proxy painted from its pictures
//           (proxy/shapesView.ts), turning with the camera (Follow) or
//           keeping its facing on the ground (Fixed).
//
// The look and the turning are client settings (settings.ts, remembered);
// `?buildings3d=flat|relief|shapes` sets the starting look for one visit,
// and Shift+B cycles the looks. UPGRADES are the live toggles for the parts
// of the Shapes look (the debug panel, F3, switches them).

import type * as THREE from 'three';
import { settings, type BuildingLook, type BuildingTurning } from './settings';

export type Look3D = BuildingLook;
export type Turning = BuildingTurning;

export const LOOKS: readonly Look3D[] = ['flat', 'relief', 'shapes'];
export const LOOK_NAMES: Record<Look3D, string> = { flat: 'Flat', relief: 'Relief', shapes: 'Shapes' };

/** The Shapes look's upgrades: each has its own constant (the default) and a live toggle. */
export const UPGRADE_BACK = true;
export const UPGRADE_RELIEF = true;
export const UPGRADE_BUMP = true;
export const UPGRADE_LIVING = true;
export const UPGRADE_CONTACT = true;

/**
 * Live toggles: `back` (back pictures on the faces that look away), `relief`
 * (the shapes' faces pushed out by the relief map), `bump` (light detail
 * from it), `living` (swaying cloth, glowing windows at night) and `contact`
 * (contact shadows, drawn by the Relief part).
 */
export const UPGRADES = {
  back: UPGRADE_BACK,
  relief: UPGRADE_RELIEF,
  bump: UPGRADE_BUMP,
  living: UPGRADE_LIVING,
  contact: UPGRADE_CONTACT,
};
export type UpgradeName = keyof typeof UPGRADES;

type Listener = (look: Look3D, turning: Turning) => void;
const listeners = new Set<Listener>();
/** A look for this visit only (?buildings3d=), until the player picks one. */
let visitLook: Look3D | null = null;

export function parseLook(v: string | null | undefined): Look3D | null {
  const s = (v ?? '').toLowerCase();
  return (LOOKS as readonly string[]).includes(s) ? (s as Look3D) : null;
}

/** Reads `?buildings3d=` (once, at start). */
export function lookFromUrl(search: string): void {
  const l = parseLook(new URLSearchParams(search).get('buildings3d'));
  if (l && l !== getLook()) {
    visitLook = l;
    notify();
  }
}

export function getLook(): Look3D {
  return visitLook ?? settings.buildingLook;
}

export function setLook(look: Look3D): void {
  const was = getLook();
  visitLook = null;
  // A change of the stored look tells the listeners (below); only the visit's look going away needs telling here.
  if (settings.buildingLook !== look) settings.set({ buildingLook: look });
  else if (getLook() !== was) notify();
}

/** The next look in turn (the hotkey). */
export function cycleLook(): Look3D {
  const next = LOOKS[(LOOKS.indexOf(getLook()) + 1) % LOOKS.length]!;
  setLook(next);
  return next;
}

export function getTurning(): Turning {
  return settings.buildingTurning;
}

export function setTurning(t: Turning): void {
  if (settings.buildingTurning === t) return;
  settings.set({ buildingTurning: t });
}

/** Calls `cb` when the look or the turning changes; returns a function that stops it. */
export function onLookChange(cb: Listener): () => void {
  listeners.add(cb);
  return () => { listeners.delete(cb); };
}

function notify(): void {
  for (const cb of [...listeners]) cb(getLook(), getTurning());
}

// Changes made elsewhere (the settings panel) reach the listeners too.
settings.subscribe((_s, changed) => {
  if (changed.includes('buildingLook') || changed.includes('buildingTurning')) {
    if (changed.includes('buildingLook')) visitLook = null;
    notify();
  }
});

/** A short status line for the debug HUD. */
export function lookStatus(): string {
  const l = getLook();
  const on = (Object.keys(UPGRADES) as UpgradeName[]).filter((k) => UPGRADES[k]).join(' ');
  return `${LOOK_NAMES[l]}${l === 'shapes' ? ` ${getTurning()}` : ''} [${on}]`;
}

// ---------------------------------------------------------------------------
// Who draws a building

/** What the entity view knows about one building as it draws it (world units; vectors are not kept). */
export interface BuildingDraw {
  /** The picture set (the finished building's id: 'lodge', 'dock', 'spirit_circle', ...). */
  art: string;
  /** The entity (negative for stand-ins: ghosts, ruins). */
  id?: number;
  /** The lowest ground under the footprint's middle, and the ground's normal there. */
  ground?: THREE.Vector3;
  normal?: THREE.Vector3;
  /** Which way the building faces on the ground (unit, tangent), and the camera. */
  facing?: THREE.Vector3;
  camera?: THREE.Camera;
  /** World units per processed picture pixel, and how far in front of the middle the picture's bottom edge is (pixels). */
  perPx?: number;
  frontPx?: number;
  /** The flat picture's look: tribe (-1 none), highlight, opacity, char (past 1 broken up), collapse (1 standing), settle stretch, grey (remembered). */
  tribe?: number;
  highlight?: number;
  opacity?: number;
  char?: number;
  stand?: number;
  settle?: number;
  grey?: number;
}

/** Where a point of the building's picture is on the drawn building (frame fractions from the top-left), in world space. */
export type PicturePoint = (fx: number, fy: number, out?: THREE.Vector3) => THREE.Vector3;

/**
 * A drawer for a look: `claims` says whether it draws this building now (its
 * art is loaded); if it does, the entity view leaves out the flat picture,
 * calls `draw`, and keeps the foundation, health bar, selection ring and
 * silhouettes. `draw` may return where picture points land (for effects).
 */
export interface BuildingDrawer {
  claims(b: BuildingDraw): boolean;
  draw?(b: BuildingDraw): PicturePoint | void;
  /** Whether this drawer casts real sun shadows (the flat blob shadow is then left out). */
  castsShadows?(): boolean;
}

const drawers = new Map<Look3D, BuildingDrawer>();

/** Registers the drawer for a look (Shapes: B's proxies; Relief: C's relief meshes). Returns a function that removes it. */
export function registerBuildingDrawer(look: Look3D, drawer: BuildingDrawer): () => void {
  drawers.set(look, drawer);
  return () => { if (drawers.get(look) === drawer) drawers.delete(look); };
}

/** The drawer that draws this building in the current look, or null (the flat picture). */
export function drawsBuilding(b: BuildingDraw): BuildingDrawer | null {
  const look = getLook();
  if (look === 'flat') return null;
  const d = drawers.get(look);
  return d && d.claims(b) ? d : null;
}
