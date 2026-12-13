// Stage 11h (H): light and tribe colour shared by the models and the relief
// units (moved here from the removed 11e/11f proxy material).

import * as THREE from 'three';
import { TRIBE_RGB } from '../spriteBatch';

/** How much a building's light follows its own faces (1) against the ground's normal (0). */
export const BUILDING_LIGHT_MIX = 0.5;

/**
 * The light falling on a surface (without the albedo): sun, moon,
 * hemisphere ambient and a spell's flash. The relief units light with it
 * (relief/unitBatch.ts).
 */
export const LIGHT_ON_GLSL = /* glsl */ `
  vec3 lightOn(vec3 n, vec3 up, float sunShadow) {
    float day = daylight(up);
    float ndl = dot(n, uSunDir);
    float diff = max(ndl, 0.0);
    float wrap = max((ndl + 0.25) / 1.25, 0.0) * 0.2;
    float fl = uFlash * (1.0 - smoothstep(0.0, uFlashRadius, length(up - uFlashDir)));
    return ambientLight(n, up) + sunLight(up) * (diff * 1.05 + wrap) * day * sunShadow + moonLight(n, up) + vec3(0.35, 1.0, 0.95) * fl;
  }`;

const srgb = (r: number, g: number, b: number) => new THREE.Color().setRGB(r / 255, g / 255, b / 255, THREE.SRGBColorSpace);

/** The colour (linear) the tribe key turns into, per tribe. */
export const TRIBE_LINEAR = TRIBE_RGB.map(([r, g, b]) => srgb(r, g, b));
