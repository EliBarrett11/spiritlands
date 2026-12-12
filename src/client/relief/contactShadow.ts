// Stage 11c (relief), upgrade 5: contact shadows.
//
// A soft, dark band on the ground hugging each finished building's
// footprint (a blurred rounded rectangle, or a ring for round buildings), so
// every building sits firmly in the earth even with the sun overhead. Drawn
// in its own instanced mesh just before the ground decals, so it lies under
// the stage 11 foundation: the foundation covers the middle, and the band
// shows as a soft dark edge round it and on the grass just outside.
// Lined up with the building as it is drawn (its door side, or its Follow
// turn), in the Relief and Shapes looks, with UPGRADES.contact.
//
// 11f(R): with no foundation under the building in those looks, the shadow
// alone grounds it: 1.2 times as dark (strength 0.9) and tight, its soft
// edge ending at the footprint plus 5% (CONTACT.reach): the dark edge sits at
// `fit` of the footprint and the blur is `blurShare` of its shorter half
// side, so fit + blurShare = reach on every side.

import * as THREE from 'three';
import { COMMON, lighting } from '../shaders';
import type { BuildingFamily } from '../entityView';

/** Contact shadows on (the constant; UPGRADES.contact toggles them live). */
export const CONTACT_SHADOW = true;
/** How they look: darkness at the footprint's edge, the blur outside it (cells), and how dark the middle stays (share). */
export const CONTACT = {
  /** 11f(R): ×1.2 (was 0.75). */
  strength: 0.9,
  /** 11f(R): the blur outside the edge, as a share of the footprint's shorter half side (was 0.42 cells). */
  blurShare: 0.12,
  inner: 0.55,
  /** The band's edge, as a share of the footprint (a little inside it: walls stand inside the plot's edge). 11f(R): was 0.92. */
  fit: 0.93,
  /** 11f(R): how far the soft edge reaches, as a share of the footprint (fit + blurShare). */
  reach: 1.05,
  /** Corner rounding, as a share of the shorter half side. */
  corner: 0.35,
} as const;

/** A contact shadow's size in world units: half extents along the building's side and depth, blur, and shape. */
export interface ContactSize {
  hx: number;
  hy: number;
  blur: number;
  round: boolean;
  corner: number;
  /** Stage 11e: a U (the War Lodge's wings round its yard): the open middle's half width and depth, as shares of hx and hy; open to the front. */
  notch?: [number, number];
}

/** Stage 11e: a U footprint's open middle (shares of the half width and half depth). */
export const CONTACT_U_NOTCH: [number, number] = [0.5, 0.62];

/**
 * Stage 11e: the contact shadow fitted to a v6 proxy's footprint (proxy
 * units times `scale`, world units per proxy unit): round, rect, long (a
 * rect, its corners less rounded) or U. Without a footprint, the family's.
 */
export function contactShadowSize6(
  fp: { shape: 'round' | 'rect' | 'u' | 'long'; r?: number; w?: number; d?: number } | undefined, scale: number, fam: BuildingFamily, cell: number,
): ContactSize {
  if (!fp) return contactShadowSize(fam, cell);
  if (fp.shape === 'round') {
    const r0 = (fp.r ?? Math.max(fp.w ?? 0, fp.d ?? 0) / 2) * scale;
    const r = r0 * CONTACT.fit;
    if (r > 0) return { hx: r, hy: r, blur: r0 * CONTACT.blurShare, round: true, corner: r };
  }
  const hx = ((fp.w ?? (fp.r ?? 0) * 2) / 2) * scale * CONTACT.fit;
  const hy = ((fp.d ?? (fp.r ?? 0) * 2) / 2) * scale * CONTACT.fit;
  if (!(hx > 0 && hy > 0)) return contactShadowSize(fam, cell);
  const blur = (Math.min(hx, hy) / CONTACT.fit) * CONTACT.blurShare; // 11f(R)
  const corner = Math.min(hx, hy) * (fp.shape === 'long' ? CONTACT.corner * 0.5 : CONTACT.corner);
  return { hx, hy, blur, round: false, corner, ...(fp.shape === 'u' ? { notch: CONTACT_U_NOTCH } : {}) };
}

/** Signed distance (world units, negative inside) from a contact shadow's edge at a point (x along the side axis, y towards the back). Pure, for tests; the shader does the same. */
export function contactDistance(s: ContactSize, x: number, y: number): number {
  if (s.round) return Math.hypot(x, y) - s.hx;
  const box = (px: number, py: number, hx: number, hy: number, r: number) => {
    const qx = Math.abs(px) - hx + r, qy = Math.abs(py) - hy + r;
    return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
  };
  let d = box(x, y, s.hx, s.hy, s.corner);
  if (s.notch) {
    // The open middle, from the front edge (y = -hy) inwards.
    const nx = s.hx * s.notch[0], ny = s.hy * s.notch[1];
    d = Math.max(d, -box(x, y + s.hy - ny + s.blur, nx, ny + s.blur, Math.min(nx, ny) * 0.3));
  }
  return d;
}

/** The contact shadow for a family at a cell size: its footprint (fit), a ring for round buildings. */
export function contactShadowSize(fam: BuildingFamily, cell: number): ContactSize {
  const [fw, fd] = fam.footprint;
  if (fam.round) {
    // Round buildings: a ring the size of the round walls (the picture's width, within the footprint).
    const r0 = Math.min(Math.max(fw, fd), fam.cells) / 2 * cell;
    const r = r0 * CONTACT.fit;
    return { hx: r, hy: r, blur: r0 * CONTACT.blurShare, round: true, corner: r };
  }
  const hx = (fw / 2) * CONTACT.fit * cell;
  const hy = (fd / 2) * CONTACT.fit * cell;
  const blur = (Math.min(fw, fd) / 2) * cell * CONTACT.blurShare; // 11f(R)
  return { hx, hy, blur, round: false, corner: Math.min(hx, hy) * CONTACT.corner };
}

/** The shadow's darkness (0..1 before strength) at a signed distance `d` from its edge (negative inside). Pure, for tests. */
export function contactAlpha(d: number, blur: number): number {
  if (d >= blur) return 0;
  if (d >= 0) { const t = 1 - d / blur; return t * t * (3 - 2 * t) * (1 - d / blur * 0.15); }
  const t = Math.min(1, -d / blur);
  return 1 - (1 - CONTACT.inner) * t * t * (3 - 2 * t);
}

const vertex = /* glsl */ `
  attribute vec2 corner;
  attribute vec4 iPos;    // centre, alpha
  attribute vec3 iNormal;
  attribute vec3 iAxis;   // the building's side axis
  attribute vec4 iSize;   // hx, hy, blur, corner (negative: round)
  attribute vec2 iNotch;  // stage 11e: a U's open middle (shares of hx, hy; 0: none)
  varying vec2 vNotch;
  varying vec2 vP;
  varying vec4 vSize;
  varying float vAlpha;
  varying vec3 vUp;
  varying vec3 vN;
  void main() {
    vec3 up = normalize(iNormal);
    vec3 t1 = normalize(iAxis - up * dot(iAxis, up));
    vec3 t2 = cross(up, t1);
    float ex = iSize.x + iSize.z, ey = iSize.y + iSize.z;
    vec2 p = corner * vec2(ex, ey);
    // Lifted a little (the planet curves away under a wide quad), less than the foundation over it.
    vec3 w = iPos.xyz + up * (0.03 + max(ex, ey) * 0.09) + t1 * p.x + t2 * p.y;
    vP = p;
    vSize = iSize;
    vNotch = iNotch;
    vAlpha = iPos.w;
    vUp = normalize(iPos.xyz);
    vN = up;
    gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0);
  }`;

const fragment = /* glsl */ `
  ${COMMON}
  uniform float uStrength;
  uniform float uInner;
  varying vec2 vP;
  varying vec4 vSize;
  varying float vAlpha;
  varying vec3 vUp;
  varying vec3 vN;
  varying vec2 vNotch;
  float box(vec2 p, vec2 h, float r) {
    vec2 q = abs(p) - h + r;
    return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
  }
  void main() {
    float blur = vSize.z;
    float d;
    if (vSize.w < 0.0) {
      d = length(vP) - vSize.x;
    } else {
      d = box(vP, vSize.xy, vSize.w);
      if (vNotch.x > 0.0) {
        vec2 nh = vSize.xy * vNotch;
        d = max(d, -box(vP + vec2(0.0, vSize.y - nh.y + blur), vec2(nh.x, nh.y + blur), min(nh.x, nh.y) * 0.3));
      }
    }
    if (d >= blur) discard;
    float a;
    if (d >= 0.0) { float t = 1.0 - d / blur; a = t * t * (3.0 - 2.0 * t) * (1.0 - d / blur * 0.15); }
    else { float t = min(1.0, -d / blur); a = 1.0 - (1.0 - uInner) * t * t * (3.0 - 2.0 * t); }
    // A shadow is the absence of light: strongest by day, fading a little at night (the ground is dark already).
    float k = mix(0.65, 1.0, daylight(vUp));
    float alpha = a * uStrength * vAlpha * k;
    if (alpha < 0.004) discard;
    gl_FragColor = vec4(0.018, 0.014, 0.01, alpha);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }`;

const ATTRS: Record<string, number> = { iPos: 4, iNormal: 3, iAxis: 3, iSize: 4, iNotch: 2 };

export class ContactShadows {
  readonly mesh: THREE.Mesh;
  private geo = new THREE.InstancedBufferGeometry();
  private capacity = 128;
  count = 0;

  constructor() {
    this.geo.setAttribute('corner', new THREE.Float32BufferAttribute([-1, -1, 1, -1, 1, 1, -1, 1], 2));
    this.geo.setIndex([0, 1, 2, 0, 2, 3]);
    for (const [n, size] of Object.entries(ATTRS)) this.geo.setAttribute(n, this.makeAttr(this.capacity, size));
    const material = new THREE.ShaderMaterial({
      uniforms: { ...lighting, uStrength: { value: CONTACT.strength }, uInner: { value: CONTACT.inner } },
      vertexShader: vertex,
      fragmentShader: fragment,
      side: THREE.DoubleSide,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    this.mesh = new THREE.Mesh(this.geo, material);
    this.mesh.frustumCulled = false;
    // Before the ground decals (1.6), so the foundation lies over it.
    this.mesh.renderOrder = 1.55;
  }

  private makeAttr(count: number, size: number): THREE.InstancedBufferAttribute {
    const a = new THREE.InstancedBufferAttribute(new Float32Array(count * size), size);
    a.setUsage(THREE.DynamicDrawUsage);
    return a;
  }

  begin(): void {
    this.count = 0;
  }

  add(centre: THREE.Vector3, normal: THREE.Vector3, axis: THREE.Vector3, size: ContactSize, alpha = 1): void {
    if (this.count >= this.capacity) {
      this.capacity *= 2;
      for (const [n, sz] of Object.entries(ATTRS)) {
        const old = this.geo.getAttribute(n) as THREE.InstancedBufferAttribute;
        const a = this.makeAttr(this.capacity, sz);
        (a.array as Float32Array).set(old.array as Float32Array);
        this.geo.setAttribute(n, a);
      }
      (this.geo as unknown as { _maxInstanceCount?: number })._maxInstanceCount = undefined;
    }
    const k = this.count++;
    const at = (n: string) => (this.geo.getAttribute(n) as THREE.InstancedBufferAttribute).array as Float32Array;
    const p = at('iPos'), nm = at('iNormal'), ax = at('iAxis'), s = at('iSize'), no = at('iNotch');
    no[k * 2] = size.notch?.[0] ?? 0; no[k * 2 + 1] = size.notch?.[1] ?? 0;
    p[k * 4] = centre.x; p[k * 4 + 1] = centre.y; p[k * 4 + 2] = centre.z; p[k * 4 + 3] = alpha;
    nm[k * 3] = normal.x; nm[k * 3 + 1] = normal.y; nm[k * 3 + 2] = normal.z;
    ax[k * 3] = axis.x; ax[k * 3 + 1] = axis.y; ax[k * 3 + 2] = axis.z;
    s[k * 4] = size.hx; s[k * 4 + 1] = size.hy; s[k * 4 + 2] = size.blur; s[k * 4 + 3] = size.round ? -1 : size.corner;
  }

  end(): void {
    for (const n of Object.keys(ATTRS)) {
      const a = this.geo.getAttribute(n) as THREE.InstancedBufferAttribute;
      a.clearUpdateRanges();
      a.addUpdateRange(0, this.count * a.itemSize);
      a.needsUpdate = true;
    }
    this.geo.instanceCount = this.count;
    this.mesh.visible = this.count > 0;
  }
}
