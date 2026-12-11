// Stage 11 effects: dynamic point lights. Effects offer lights each frame
// (fire, fireballs, spells, lava); the brightest few, weighted by how near
// they are to what the camera looks at, become real lights that the terrain
// and sprite shaders add (FX_LIGHTS_GLSL, called once in each lit shader).
// The rest are faked with a glow decal on the ground.
//
// Night: every light is multiplied by mix(uFxNight, 1, daylight) in the
// shader, so fires, fireballs and spells make warm pools of light at night
// (`setFxNightBoost` tunes it; the night-brightness setting can drive it).

import * as THREE from 'three';

/** Most real lights at once (the shader's loop bound). */
export const MAX_FX_LIGHTS = 8;
/** Real lights per quality: the rest become glow decals. */
export const FX_LIGHTS_BY_QUALITY = { high: 8, low: 4 } as const;
/** How much stronger lights and glows are at full night than by day (1: the same; stage 11 merge: 2.2 lit the whole village, so the night no longer read as night). */
export const FX_NIGHT_BOOST = 1.0;

/** The uniforms, shared by every lit material (spread into `lighting` in shaders.ts). */
export const FX_LIGHT_UNIFORMS = {
  uFxLightPos: { value: Array.from({ length: MAX_FX_LIGHTS }, () => new THREE.Vector4()) },
  uFxLightCol: { value: Array.from({ length: MAX_FX_LIGHTS }, () => new THREE.Vector4()) },
  uFxLightCount: { value: 0 },
  uFxNight: { value: FX_NIGHT_BOOST },
};

/** Night boost for lights and glows: 1 = as by day. */
export function setFxNightBoost(v: number): void {
  FX_LIGHT_UNIFORMS.uFxNight.value = v;
}

/**
 * GLSL (needs `daylight` from shaders.ts COMMON): the light the effects'
 * point lights add at world point `p` with normal `n`, to multiply by albedo.
 */
export const FX_LIGHTS_GLSL = /* glsl */ `
  uniform vec4 uFxLightPos[${MAX_FX_LIGHTS}];
  uniform vec4 uFxLightCol[${MAX_FX_LIGHTS}];
  uniform float uFxLightCount;
  uniform float uFxNight;
  vec3 fxPointLights(vec3 p, vec3 n) {
    vec3 sum = vec3(0.0);
    for (int i = 0; i < ${MAX_FX_LIGHTS}; i++) {
      if (float(i) >= uFxLightCount) break;
      vec4 L = uFxLightPos[i];
      vec3 d = L.xyz - p;
      float d2 = dot(d, d);
      float r2 = L.w * L.w;
      if (d2 >= r2) continue;
      // Smooth window times an inverse-square-ish core: bright near, soft edge.
      float win = 1.0 - d2 / r2;
      float att = win * win / (1.0 + d2 * 4.0 / r2);
      float ndl = clamp(dot(n, d * inversesqrt(max(d2, 1e-6))) * 0.7 + 0.3, 0.0, 1.0);
      sum += uFxLightCol[i].rgb * att * ndl;
    }
    sum *= mix(uFxNight, 1.0, daylight(normalize(p)));
    // Soft ceiling: many lights in one spot warm it up, never wash it out to white.
    return sum / (1.0 + max(max(sum.r, sum.g), sum.b) * 0.45);
  }
`;

export interface FxLight {
  pos: THREE.Vector3;
  color: THREE.Color;
  /** Brightness (1: a good campfire). */
  intensity: number;
  /** Reach in world units. */
  radius: number;
  score: number;
}

/** Collects the lights offered this frame and picks the real ones. */
export class LightPool {
  /** Real lights this quality allows. */
  max: number = FX_LIGHTS_BY_QUALITY.high;
  private lights: FxLight[] = [];
  private merged: FxLight[] = [];
  private used = 0;
  /** Lights offered and lit last frame (for the readout). */
  readonly stats = { offered: 0, real: 0 };

  begin(): void {
    this.used = 0;
  }

  /** Offers a light this frame. */
  add(pos: THREE.Vector3, color: THREE.Color, intensity: number, radius: number): void {
    if (intensity <= 0.001 || radius <= 0) return;
    let l = this.lights[this.used];
    if (!l) this.lights.push((l = { pos: new THREE.Vector3(), color: new THREE.Color(), intensity: 0, radius: 0, score: 0 }));
    this.used++;
    l.pos.copy(pos);
    l.color.copy(color);
    l.intensity = intensity;
    l.radius = radius;
  }

  /**
   * Picks the real lights (brightest, nearest the camera's focus) and
   * writes the uniforms; calls `fake` for each of the rest.
   */
  end(focus: THREE.Vector3, camPos: THREE.Vector3, fake: (l: FxLight) => void): void {
    const n = this.used;
    const view = Math.max(1, camPos.distanceTo(focus));
    for (let k = 0; k < n; k++) {
      const l = this.lights[k]!;
      // Screen importance: big bright lights near the middle of the view first.
      const d = l.pos.distanceTo(focus) / view;
      const behind = l.pos.distanceTo(camPos) > view * 2.2 ? 0.2 : 1;
      l.score = (l.intensity * l.radius * behind) / (1 + d * d * 4);
    }
    const sorted = this.lights.slice(0, n).sort((a, b) => b.score - a.score);
    // Lights close together (a squad's hands, a burning village) join into one,
    // a little brighter and wider, so they don't stack up into a white-out.
    const order: FxLight[] = [];
    for (const l of sorted) {
      let host: FxLight | null = null;
      for (const o of order) {
        if (o.pos.distanceToSquared(l.pos) < (Math.min(o.radius, l.radius) * 0.6) ** 2) { host = o; break; }
      }
      if (!host) {
        let c = this.merged[order.length];
        if (!c) this.merged.push((c = { pos: new THREE.Vector3(), color: new THREE.Color(), intensity: 0, radius: 0, score: 0 }));
        c.pos.copy(l.pos); c.color.copy(l.color); c.intensity = l.intensity; c.radius = l.radius; c.score = l.score;
        order.push(c);
        continue;
      }
      const w = l.intensity / (host.intensity + l.intensity);
      host.pos.lerp(l.pos, w * 0.5);
      host.color.lerp(l.color, w);
      host.intensity += l.intensity * 0.3;
      host.radius = Math.max(host.radius, l.radius) * 1.04;
    }
    const real = Math.min(this.max, order.length);
    const P = FX_LIGHT_UNIFORMS.uFxLightPos.value, C = FX_LIGHT_UNIFORMS.uFxLightCol.value;
    for (let k = 0; k < real; k++) {
      const l = order[k]!;
      P[k]!.set(l.pos.x, l.pos.y, l.pos.z, l.radius);
      C[k]!.set(l.color.r * l.intensity, l.color.g * l.intensity, l.color.b * l.intensity, 0);
    }
    FX_LIGHT_UNIFORMS.uFxLightCount.value = real;
    for (let k = real; k < order.length; k++) fake(order[k]!);
    this.stats.offered = n;
    this.stats.real = real;
  }
}
