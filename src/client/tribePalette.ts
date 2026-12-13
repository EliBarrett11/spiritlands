// Stage 13: the tribe palette. Everything that draws a tribe looks its colour
// up here by tribe id: the shaders' uTribe0..uTribe3 uniforms (indexed by
// tribe id), the model buildings' tint, the minimap's dots and the HUD text.
// The colours themselves come from each tribe's chosen colour (names.ts
// TRIBE_COLOURS), so setTribePalette is called when a match starts.
//
// The uniforms are shared objects: every material spreads TRIBE_UNIFORMS into
// its own uniforms (as they do `lighting`), so changing the four colours here
// changes every material at once.

import * as THREE from 'three';
import { COLOUR_BLUE, COLOUR_GREEN, COLOUR_RED, COLOUR_YELLOW } from '../net/protocol';
import { TRIBE_COLOURS, tribeColourIndex, type HasTribes } from './names';

/** Tribe ids the shaders can tell apart. */
export const MAX_TRIBES = 4;
/** How much brighter than the cloth colour the ground markers (and minimap dots) are drawn. */
export const TRIBE_MARKER_GAIN = 1.15;
/** Before any match: tribe 0 red, 1 blue, 2 yellow, 3 green (the old order, with green for violet). */
export const DEFAULT_PALETTE: readonly number[] = [COLOUR_RED, COLOUR_BLUE, COLOUR_YELLOW, COLOUR_GREEN];

const srgb = (c: readonly [number, number, number], out = new THREE.Color()) => out.setRGB(c[0] / 255, c[1] / 255, c[2] / 255, THREE.SRGBColorSpace);

/** Colour index of each tribe id. */
const palette: number[] = [...DEFAULT_PALETTE];
/** Linear colour of each tribe id (the models' tint). */
const linear: THREE.Color[] = DEFAULT_PALETTE.map((c) => srgb(TRIBE_COLOURS[c]!.rgb));

const markerCssOf = (c: number) => `rgb(${TRIBE_COLOURS[c]!.rgb.map((v) => Math.min(255, Math.round(v * TRIBE_MARKER_GAIN))).join(', ')})`;
/** Marker CSS of each tribe id (cached: the minimap asks every frame). */
const markerCss: string[] = DEFAULT_PALETTE.map(markerCssOf);

/** The shared uniforms: uTribe0..uTribe3, by tribe id (linear colours). Spread these into a material's uniforms. */
export const TRIBE_UNIFORMS: { uTribe0: THREE.IUniform<THREE.Color>; uTribe1: THREE.IUniform<THREE.Color>; uTribe2: THREE.IUniform<THREE.Color>; uTribe3: THREE.IUniform<THREE.Color> } = {
  uTribe0: { value: linear[0]!.clone() },
  uTribe1: { value: linear[1]!.clone() },
  uTribe2: { value: linear[2]!.clone() },
  uTribe3: { value: linear[3]!.clone() },
};
const uniformList = [TRIBE_UNIFORMS.uTribe0, TRIBE_UNIFORMS.uTribe1, TRIBE_UNIFORMS.uTribe2, TRIBE_UNIFORMS.uTribe3];

/** Listeners told after the palette changes (cached colours, e.g. the model buildings). */
const listeners = new Set<() => void>();

/**
 * Sets each tribe id's colour index (`colours[id]`, COLOUR_*). Ids past the
 * list keep the first colours not used by it, so every id stays distinct.
 * Updates every material's uTribe uniforms (shared) and tells the listeners.
 */
export function setTribePalette(colours: readonly number[]): void {
  const used = new Set<number>();
  const next: (number | undefined)[] = [];
  for (let id = 0; id < MAX_TRIBES; id++) {
    const c = colours[id];
    if (c !== undefined && TRIBE_COLOURS[c] && !used.has(c)) { next[id] = c; used.add(c); }
  }
  for (let id = 0; id < MAX_TRIBES; id++) {
    if (next[id] !== undefined) continue;
    const free = DEFAULT_PALETTE.find((x) => !used.has(x)) ?? DEFAULT_PALETTE[id]!;
    next[id] = free;
    used.add(free);
  }
  for (let id = 0; id < MAX_TRIBES; id++) {
    palette[id] = next[id]!;
    srgb(TRIBE_COLOURS[palette[id]!]!.rgb, linear[id]!);
    uniformList[id]!.value.copy(linear[id]!);
    markerCss[id] = markerCssOf(palette[id]!);
  }
  for (const fn of [...listeners]) fn();
}

/** Sets the palette from a match's tribes (their chosen colours). */
export function setTribePaletteFrom(m: HasTribes): void {
  setTribePalette(m.tribes.map((_, id) => tribeColourIndex(m, id)));
}

/** Calls `fn` after every palette change; returns a function that stops it. */
export function onTribePalette(fn: () => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

/** The palette now: colour index per tribe id. */
export function tribePalette(): readonly number[] {
  return palette;
}

/** A tribe id's colour index now. */
export function paletteColour(tribe: number): number {
  return palette[tribe] ?? palette[0]!;
}

/** A tribe id's cloth colour, sRGB 0..255. */
export function tribeRgb(tribe: number): readonly [number, number, number] {
  return TRIBE_COLOURS[paletteColour(tribe)]!.rgb;
}

/** A tribe id's linear colour (the models' tint; do not change it). */
export function tribeLinear(tribe: number): THREE.Color | undefined {
  return tribe >= 0 ? linear[tribe] : undefined;
}

/** A tribe id's marker colour as CSS (the minimap dots: a little brighter than the cloth). */
export function tribeCss(tribe: number): string {
  return markerCss[tribe] ?? '#fff';
}

/** A tribe id's cloth colour as CSS (text, swatches). */
export function tribeTextCss(tribe: number): string {
  return TRIBE_COLOURS[paletteColour(tribe)]!.css;
}
