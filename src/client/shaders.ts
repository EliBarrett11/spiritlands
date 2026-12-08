// Custom shaders: terrain (5-texture triplanar blend), water, atmosphere.

import * as THREE from 'three';
import { PLANET_RADIUS, HEIGHT_SCALE } from './planetMesh';

/** Shared lighting uniforms, updated once per frame. */
export const lighting = {
  uSunDir: { value: new THREE.Vector3(1, 0, 0) },
  uSunColor: { value: new THREE.Color(1.0, 0.95, 0.85) },
  uAmbient: { value: new THREE.Color(0.2, 0.24, 0.32) },
  uNightAmbient: { value: new THREE.Color(0.075, 0.09, 0.16) },
  uAtmoColor: { value: new THREE.Color(0.38, 0.62, 1.0) },
  uTime: { value: 0 },
  /** A spell's light pulse: where on the planet (unit direction), how bright (0 off) and how wide (chord). */
  uFlashDir: { value: new THREE.Vector3(1, 0, 0) },
  uFlash: { value: 0 },
  uFlashRadius: { value: 0.05 },
};

/** Lighting helpers shared by every lit shader (terrain, sprites). */
export const COMMON = /* glsl */ `
  uniform vec3 uSunDir;
  uniform vec3 uSunColor;
  uniform vec3 uAmbient;
  uniform vec3 uNightAmbient;
  uniform vec3 uAtmoColor;
  uniform float uTime;
  uniform vec3 uFlashDir;
  uniform float uFlash;
  uniform float uFlashRadius;

  float hash13(vec3 p) {
    p = fract(p * 0.1031);
    p += dot(p, p.zyx + 31.32);
    return fract((p.x + p.y) * p.z);
  }
  float vnoise(vec3 p) {
    vec3 i = floor(p);
    vec3 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(mix(hash13(i), hash13(i + vec3(1,0,0)), f.x), mix(hash13(i + vec3(0,1,0)), hash13(i + vec3(1,1,0)), f.x), f.y),
      mix(mix(hash13(i + vec3(0,0,1)), hash13(i + vec3(1,0,1)), f.x), mix(hash13(i + vec3(0,1,1)), hash13(i + vec3(1,1,1)), f.x), f.y),
      f.z);
  }
  // Day/night: how much sunlight reaches a point with this surface "up" vector.
  float daylight(vec3 up) {
    return smoothstep(-0.18, 0.25, dot(up, uSunDir));
  }
  vec3 shade(vec3 albedo, vec3 n, vec3 up) {
    float day = daylight(up);
    float diff = max(dot(n, uSunDir), 0.0);
    // Soft wrap so the terminator isn't a hard line.
    float wrap = max((dot(n, uSunDir) + 0.25) / 1.25, 0.0) * 0.25;
    vec3 amb = mix(uNightAmbient, uAmbient, day);
    // Warm the light near sunrise and sunset.
    float low = 1.0 - smoothstep(0.0, 0.45, dot(up, uSunDir));
    vec3 sunCol = mix(uSunColor, vec3(1.0, 0.55, 0.3), low * day);
    // A spell's cyan light pulse, falling off with distance on the planet.
    float fl = uFlash * (1.0 - smoothstep(0.0, uFlashRadius, length(up - uFlashDir)));
    return albedo * (amb + sunCol * (diff * 0.95 + wrap) * day + vec3(0.35, 1.0, 0.95) * fl);
  }
`;

const terrainVertex = /* glsl */ `
  varying vec3 vPos;
  varying vec3 vNormal;
  void main() {
    vPos = position;
    vNormal = normal;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const terrainFragment = /* glsl */ `
  ${COMMON}
  uniform sampler2D tSand;
  uniform sampler2D tGrass;
  uniform sampler2D tEarth;
  uniform sampler2D tRock;
  uniform sampler2D tSnow;
  uniform float uTexScale;
  uniform float uRadius;
  uniform float uHeightScale;
  uniform float uSnowLine;
  varying vec3 vPos;
  varying vec3 vNormal;

  // Triplanar sample of one texture with precomputed derivatives, so it is
  // safe to skip textures (and projection axes) that have no weight.
  vec3 tri(sampler2D t, vec3 p, vec3 dpx, vec3 dpy, vec3 bw) {
    vec3 c = vec3(0.0);
    if (bw.x > 0.01) c += bw.x * textureGrad(t, p.zy, dpx.zy, dpy.zy).rgb;
    if (bw.y > 0.01) c += bw.y * textureGrad(t, p.xz, dpx.xz, dpy.xz).rgb;
    if (bw.z > 0.01) c += bw.z * textureGrad(t, p.xy, dpx.xy, dpy.xy).rgb;
    return c;
  }

  void main() {
    vec3 up = normalize(vPos);
    vec3 n = normalize(vNormal);
    float h = (length(vPos) - uRadius) / uHeightScale; // integer height units
    float slope = 1.0 - dot(n, up);

    // Break up the blend boundaries with a little noise.
    float nz = vnoise(vPos * 0.35) * 2.0 - 1.0;
    float nz2 = vnoise(vPos * 1.7 + 11.0) * 2.0 - 1.0;

    // Layered weights: grass base, then earth, rock, sand, snow on top.
    float wSand = 0.0, wGrass = 1.0, wEarth = 0.0, wRock = 0.0, wSnow = 0.0;
    float a;
    a = smoothstep(0.035, 0.07, slope + nz * 0.02 + nz2 * 0.008) ;
    a = max(a, smoothstep(26.0, 44.0, h + nz * 10.0) * 0.85);
    wSand *= 1.0 - a; wGrass *= 1.0 - a; wEarth = wEarth * (1.0 - a) + a;
    a = smoothstep(0.09, 0.14, slope + nz * 0.02 + nz2 * 0.01);
    a = max(a, smoothstep(50.0, 64.0, h + nz * 8.0));
    wSand *= 1.0 - a; wGrass *= 1.0 - a; wEarth *= 1.0 - a; wRock = wRock * (1.0 - a) + a;
    a = 1.0 - smoothstep(2.6, 4.6, h + nz * 1.2 + nz2 * 0.6);
    a *= 1.0 - smoothstep(0.08, 0.16, slope);
    wGrass *= 1.0 - a; wEarth *= 1.0 - a; wRock *= 1.0 - a; wSand = wSand * (1.0 - a) + a;
    a = smoothstep(uSnowLine - 6.0, uSnowLine + 4.0, h + nz * 10.0 + nz2 * 3.0);
    a *= 1.0 - smoothstep(0.2, 0.32, slope);
    wSand *= 1.0 - a; wGrass *= 1.0 - a; wEarth *= 1.0 - a; wRock *= 1.0 - a; wSnow = wSnow * (1.0 - a) + a;

    // Triplanar projection weights (sharpened so most pixels use one axis).
    vec3 bw = pow(abs(n), vec3(6.0));
    bw /= (bw.x + bw.y + bw.z);
    vec3 p = vPos * uTexScale;
    vec3 dpx = dFdx(p);
    vec3 dpy = dFdy(p);

    vec3 col = vec3(0.0);
    if (wSand > 0.004) col += wSand * tri(tSand, p, dpx, dpy, bw);
    if (wGrass > 0.004) col += wGrass * tri(tGrass, p, dpx, dpy, bw);
    if (wEarth > 0.004) col += wEarth * tri(tEarth, p, dpx, dpy, bw);
    if (wRock > 0.004) col += wRock * tri(tRock, p, dpx, dpy, bw);
    if (wSnow > 0.004) col += wSnow * tri(tSnow, p, dpx, dpy, bw);

    // Underwater: darken and tint with depth (the water drawn on top adds colour).
    if (h < 0.0) {
      float d = clamp(-h / 25.0, 0.0, 1.0);
      col = mix(col, col * vec3(0.35, 0.55, 0.6), d);
    }

    vec3 lit = shade(col, n, up);

    // Atmospheric haze toward the planet's limb, on the sunlit side.
    vec3 V = normalize(cameraPosition - vPos);
    float rim = pow(1.0 - max(dot(up, V), 0.0), 3.0);
    // Only from far away: up close this would wash out the horizon.
    float far = smoothstep(40.0, 160.0, length(cameraPosition - vPos));
    lit = mix(lit, uAtmoColor * (0.15 + 0.6 * daylight(up)), rim * 0.5 * far);

    gl_FragColor = vec4(lit, 1.0);
    #include <colorspace_fragment>
  }
`;

export function createTerrainMaterial(textures: Record<string, THREE.Texture>): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      ...lighting,
      tSand: { value: textures.tex_sand },
      tGrass: { value: textures.tex_grass },
      tEarth: { value: textures.tex_earth },
      tRock: { value: textures.tex_rock },
      tSnow: { value: textures.tex_snow },
      uTexScale: { value: 1 / 4 },
      uRadius: { value: PLANET_RADIUS },
      uHeightScale: { value: HEIGHT_SCALE },
      uSnowLine: { value: 72 },
    },
    vertexShader: terrainVertex,
    fragmentShader: terrainFragment,
  });
}

// ---------------------------------------------------------------------------
// Water

const waterVertex = /* glsl */ `
  attribute float depth;
  varying vec3 vPos;
  varying float vDepth;
  void main() {
    vPos = position;
    vDepth = depth;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const waterFragment = /* glsl */ `
  ${COMMON}
  varying vec3 vPos;
  varying float vDepth;

  // Animated wave height field on the sphere surface.
  float waves(vec3 p) {
    float t = uTime;
    float w = 0.0;
    w += sin(dot(p, vec3(0.9, 0.2, 0.4)) * 1.3 + t * 1.1);
    w += sin(dot(p, vec3(-0.3, 0.8, 0.5)) * 1.9 - t * 1.4) * 0.6;
    w += sin(dot(p, vec3(0.5, -0.6, 0.7)) * 3.1 + t * 2.0) * 0.35;
    w += (vnoise(p * 0.8 + vec3(t * 0.3, 0.0, t * 0.2)) - 0.5) * 1.2;
    return w;
  }

  void main() {
    vec3 up = normalize(vPos);
    float depth = vDepth;
    if (depth < -0.5) discard;

    // Perturb the normal with the wave gradient (finite differences).
    float e = 0.15;
    vec3 tx = normalize(cross(up, vec3(0.0, 1.0, 0.001)));
    vec3 ty = cross(up, tx);
    float w0 = waves(vPos);
    float gx = (waves(vPos + tx * e) - w0) / e;
    float gy = (waves(vPos + ty * e) - w0) / e;
    // Fade fine wave detail with distance so it doesn't shimmer or moire.
    float px = length(fwidth(vPos));
    float detail = 1.0 - smoothstep(0.08, 0.6, px);
    vec3 n = normalize(up - (tx * gx + ty * gy) * 0.06 * detail);

    // Colour shifts with depth: turquoise shallows to deep blue.
    float d = clamp(depth / 40.0, 0.0, 1.0);
    vec3 shallow = vec3(0.16, 0.72, 0.72);
    vec3 mid = vec3(0.07, 0.38, 0.6);
    vec3 deep = vec3(0.03, 0.13, 0.34);
    vec3 col = depth < 8.0 ? mix(shallow, mid, smoothstep(0.0, 8.0, depth)) : mix(mid, deep, smoothstep(8.0, 40.0, depth));

    // Moving ripple highlights, quantised a little for a pixel-art feel.
    float rip = waves(vPos * 3.5 + vec3(0.0, uTime * 0.25, 0.0));
    col += vec3(0.04, 0.06, 0.07) * floor(smoothstep(1.0, 1.7, rip) * 3.0) / 3.0 * detail;

    // Foam band where water meets the shore.
    float band = 1.0 - smoothstep(0.0, 2.6, depth);
    float foamWave = 0.5 + 0.5 * sin(depth * 2.4 - uTime * 2.2 + vnoise(vPos * 1.4) * 4.0);
    float foam = band * step(0.45, foamWave * band + band * 0.35);
    foam = max(foam, 1.0 - smoothstep(0.0, 0.5, depth));
    col = mix(col, vec3(0.92, 0.97, 1.0), foam * 0.85);

    vec3 lit = shade(col, n, up);

    // Sun glint and sky reflection.
    vec3 V = normalize(cameraPosition - vPos);
    vec3 H = normalize(uSunDir + V);
    float spec = pow(max(dot(n, H), 0.0), 120.0) * daylight(up);
    float fres = pow(1.0 - max(dot(n, V), 0.0), 4.0);
    lit += uSunColor * spec * 0.9;
    lit = mix(lit, uAtmoColor * (0.2 + 0.5 * daylight(up)), fres * 0.3);

    float alpha = mix(0.62, 0.94, smoothstep(0.0, 14.0, depth));
    alpha = max(alpha, foam * 0.9);
    gl_FragColor = vec4(lit, alpha);
    #include <colorspace_fragment>
  }
`;

export function createWaterMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: { ...lighting },
    vertexShader: waterVertex,
    fragmentShader: waterFragment,
    transparent: true,
    depthWrite: false,
  });
}

// ---------------------------------------------------------------------------
// Atmosphere: a back-faced shell. For each pixel we find where the view ray
// passes closest to the planet and use the air density there, so it glows as
// a rim from space and fills the sky when the camera is close to the ground.

const atmoVertex = /* glsl */ `
  varying vec3 vWorld;
  void main() {
    vec4 w = modelMatrix * vec4(position, 1.0);
    vWorld = w.xyz;
    gl_Position = projectionMatrix * viewMatrix * w;
  }
`;

const atmoFragment = /* glsl */ `
  ${COMMON}
  uniform float uRadius;
  uniform float uScaleHeight;
  uniform float uIntensity;
  varying vec3 vWorld;
  void main() {
    vec3 ro = cameraPosition;
    vec3 rd = normalize(vWorld - ro);
    float t = max(0.0, -dot(ro, rd));
    vec3 p = ro + rd * t;
    float alt = max(length(p) - uRadius, 0.0);
    float density = exp(-alt / uScaleHeight);
    vec3 up = normalize(p);
    float day = smoothstep(-0.35, 0.35, dot(up, uSunDir));
    // Sunset band near the terminator.
    float sunset = (1.0 - smoothstep(0.0, 0.5, abs(dot(up, uSunDir) + 0.05))) * 0.8;
    vec3 col = mix(uAtmoColor, vec3(1.0, 0.5, 0.25), sunset * 0.6);
    // Forward scattering glow around the sun.
    float mie = pow(max(dot(rd, uSunDir), 0.0), 16.0) * 0.6;
    float night = 0.05;
    vec3 c = (col * density * (day + night) + vec3(1.0, 0.8, 0.6) * mie * density * day) * uIntensity;
    gl_FragColor = vec4(c, 1.0);
    #include <colorspace_fragment>
  }
`;

export const ATMOSPHERE_RADIUS = PLANET_RADIUS * 1.14;

export function createAtmosphere(): THREE.Mesh {
  const mat = new THREE.ShaderMaterial({
    uniforms: { ...lighting, uRadius: { value: PLANET_RADIUS }, uScaleHeight: { value: PLANET_RADIUS * 0.03 }, uIntensity: { value: 0.55 } },
    vertexShader: atmoVertex,
    fragmentShader: atmoFragment,
    side: THREE.BackSide,
    blending: THREE.AdditiveBlending,
    transparent: true,
    depthWrite: false,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(ATMOSPHERE_RADIUS, 96, 64), mat);
  mesh.renderOrder = 2;
  return mesh;
}
