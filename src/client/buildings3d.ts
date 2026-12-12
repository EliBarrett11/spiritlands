// Stage 11c: STUB written by part C (relief) so it can build before part B's
// real module lands. Part B owns this file: at the merge, B's version wins
// and replaces this one whole. It holds only the API in the stage 11c
// contract (section 5) plus the drawer registry, with no settings UI.

export type Look3D = 'flat' | 'relief' | 'shapes';
export type Turning = 'follow' | 'fixed';

/** What a building drawer is asked about (a lodge, the Spirit Circle, or a burnt-out ruin). */
export interface BuildingRef {
  id: number;
  btype: number;
  /** 'finished', 'charred' (burning or a ruin), 'site', 'frame', or 'circle'. */
  stage: string;
}

/** The five upgrades, all live. */
export const UPGRADES = { back: true, relief: true, bump: true, living: true, contact: true };

let look: Look3D = urlLook() ?? 'shapes';
let turning: Turning = 'follow';
const listeners = new Set<(l: Look3D) => void>();
const drawers: ((b: BuildingRef) => boolean)[] = [];

function urlLook(): Look3D | null {
  if (typeof location === 'undefined') return null;
  const v = new URLSearchParams(location.search).get('buildings3d');
  return v === 'flat' || v === 'relief' || v === 'shapes' ? v : null;
}

export function getLook(): Look3D { return look; }
export function setLook(l: Look3D): void {
  if (l === look) return;
  look = l;
  for (const cb of [...listeners]) cb(l);
}
export function getTurning(): Turning { return turning; }
export function setTurning(t: Turning): void { turning = t; }
export function onLookChange(cb: (l: Look3D) => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

/** A 3D look claims buildings it draws itself (the flat sprite is then skipped). */
export function registerBuildingDrawer(claims: (b: BuildingRef) => boolean): () => void {
  drawers.push(claims);
  return () => { const k = drawers.indexOf(claims); if (k >= 0) drawers.splice(k, 1); };
}
export function drawsBuilding(b: BuildingRef): boolean {
  return drawers.some((d) => d(b));
}
