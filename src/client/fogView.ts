// Fog of war on screen (stage 10). The sim keeps, per tribe, whether each
// grid point is unexplored, explored or visible right now. This view keeps
// an eased copy of the local tribe's map in a small data texture (one texel
// per grid point, the six faces stacked one above another; R = explored,
// G = visible) that the terrain and water shaders sample with linear
// filtering, so the edges come out soft. Newly seen ground brightens in over
// a moment rather than popping. Client only: it reads the match, nothing more.

import * as THREE from 'three';
import type { MatchState } from '../sim/state';

/** Seconds for newly explored ground to brighten in. */
const REVEAL_S = 0.6;
/** Seconds for ground to fade as it drops out of sight. */
const HIDE_S = 0.45;

/** Fog uniforms, spread into the terrain and water materials. */
const blank = new THREE.DataTexture(new Uint8Array([255, 255, 0, 255]), 1, 1);
blank.needsUpdate = true;
export const fogUniforms = {
  tFog: { value: blank as THREE.Texture },
  /** 0 off (fog off or a revealed map), 1 on. */
  uFogOn: { value: 0 },
};

/** Vertex side: passes the grid coordinate (attribute `fogUV`) on. */
export const FOG_VERTEX = /* glsl */ `
  attribute vec2 fogUV;
  varying vec2 vFogUV;
`;

/**
 * Fragment side: `applyFog(col, p)` darkens explored ground and blacks out
 * unexplored ground. Needs COMMON (vnoise, uTime) before it.
 */
export const FOG_FRAGMENT = /* glsl */ `
  uniform sampler2D tFog;
  uniform float uFogOn;
  varying vec2 vFogUV;
  vec3 applyFog(vec3 col, vec3 p) {
    if (uFogOn < 0.5) return col;
    vec4 f = texture2D(tFog, vFogUV);
    // The edges drift a little, like mist moving.
    float nz = vnoise(p * 0.45 + vec3(uTime * 0.07, uTime * -0.05, uTime * 0.04)) - 0.5;
    float ex = smoothstep(0.2, 0.8, f.r + nz * 0.35);
    float vi = smoothstep(0.2, 0.8, f.g + nz * 0.35);
    float lum = dot(col, vec3(0.299, 0.587, 0.114));
    // Explored but out of sight: darkened and mostly grey.
    vec3 seen = mix(vec3(lum), col, 0.3) * 0.48 + vec3(0.0, 0.004, 0.018);
    // Unexplored: near black with a blue tint, faintly mottled.
    vec3 dark = vec3(0.018, 0.026, 0.065) * (0.75 + 0.5 * (nz + 0.5));
    return mix(mix(dark, seen, ex), col, vi);
  }
`;

/** The texture coordinate of grid point (face, gi, gj) in an n-sized planet's fog texture. */
export function fogUV(n: number, face: number, gi: number, gj: number, out: Float32Array, k: number): void {
  out[k * 2] = (gi + 0.5) / n;
  out[k * 2 + 1] = (face * n + gj + 0.5) / (6 * n);
}

/** A grid point in sight (the sim's FOG_VISIBLE). */
export const FOG_SEEN = 2;

/** A remembered building, as the client reads the sim's memory. */
export interface RememberedLodge {
  id: number; btype: number; face: number; gi: number; gj: number; node: number; facing: number;
  /** The tribe the building belonged to (the sim keeps it). */
  tribe?: number;
  built: number; phase: number; progress: number; delivered: number; wreck: number; hp: number; gone: number;
}

/** The fog fields of a match (stage 10 sim). */
export type FogMatch = MatchState & { fog?: Uint8Array[]; fogOn?: boolean; memory?: RememberedLodge[][] };

export class FogView {
  readonly texture: THREE.DataTexture;
  private readonly data: Uint8Array;
  /** Eased explored / visible amounts per grid index (0..1). */
  private readonly ex: Float32Array;
  private readonly vi: Float32Array;
  private readonly count: number;
  private primed = false;
  /** False when the match has no fog or the map is revealed. */
  on = false;

  constructor(n: number) {
    this.count = 6 * n * n;
    this.data = new Uint8Array(this.count * 4);
    this.ex = new Float32Array(this.count);
    this.vi = new Float32Array(this.count);
    this.texture = new THREE.DataTexture(this.data, n, 6 * n, THREE.RGBAFormat, THREE.UnsignedByteType);
    this.texture.magFilter = THREE.LinearFilter;
    this.texture.minFilter = THREE.LinearFilter;
    this.texture.generateMipmaps = false;
    this.texture.needsUpdate = true;
    fogUniforms.tFog.value = this.texture;
  }

  /** Whether the local tribe sees fog at all in this match. */
  static active(match: MatchState, reveal: boolean): boolean {
    const m = match as FogMatch;
    return !reveal && m.fogOn !== false && !!m.fog;
  }

  /** Eases toward the local tribe's fog map and re-uploads the texture if anything moved. */
  update(dt: number, match: MatchState, tribe: number, reveal: boolean): void {
    this.on = FogView.active(match, reveal);
    fogUniforms.uFogOn.value = this.on ? 1 : 0;
    if (!this.on) return;
    const fog = (match as FogMatch).fog?.[tribe];
    if (!fog) return;
    const uniq = match.graph.topo.uniqueOf;
    const up = this.primed ? dt / REVEAL_S : 1;
    const down = this.primed ? dt / HIDE_S : 1;
    let dirty = !this.primed;
    const { ex, vi, data } = this;
    for (let g = 0; g < this.count; g++) {
      const s = fog[uniq[g]!]!;
      const te = s >= 1 ? 1 : 0;
      const tv = s >= 2 ? 1 : 0;
      let e = ex[g]!, v = vi[g]!;
      if (e !== te) { e = te > e ? Math.min(te, e + up) : Math.max(te, e - down); ex[g] = e; }
      if (v !== tv) { v = tv > v ? Math.min(tv, v + up) : Math.max(tv, v - down); vi[g] = v; }
      const r = (e * 255) | 0, gg = (v * 255) | 0;
      if (data[g * 4] !== r || data[g * 4 + 1] !== gg) {
        data[g * 4] = r;
        data[g * 4 + 1] = gg;
        dirty = true;
      }
    }
    this.primed = true;
    if (dirty) this.texture.needsUpdate = true;
  }

  /** Eased visibility (0..1) at a grid index, for fading sprites at the edge of sight. */
  visibleAt(g: number): number {
    return this.on ? this.vi[g]! : 1;
  }

  /** Eased explored amount (0..1) at a grid index. */
  exploredAt(g: number): number {
    return this.on ? this.ex[g]! : 1;
  }
}
