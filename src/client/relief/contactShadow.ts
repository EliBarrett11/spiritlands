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

import * as THREE from 'three';
import { COMMON, lighting } from '../shaders';
import type { BuildingFamily } from '../entityView';

/** Contact shadows on (the constant; UPGRADES.contact toggles them live). */
export const CONTACT_SHADOW = true;
/** How they look: darkness at the footprint's edge, the blur outside it (cells), and how dark the middle stays (share). */
export const CONTACT = {
  strength: 0.62,
  blurCells: 0.42,
  inner: 0.55,
  /** The band's edge, as a share of the footprint (a little inside it: walls stand inside the plot's edge). */
  fit: 0.92,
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
}

/** The contact shadow for a family at a cell size: its footprint (fit), a ring for round buildings. */
export function contactShadowSize(fam: BuildingFamily, cell: number): ContactSize {
  const [fw, fd] = fam.footprint;
  const blur = CONTACT.blurCells * cell;
  if (fam.round) {
    // Round buildings: a ring the size of the round walls (the picture's width, within the footprint).
    const r = Math.min(Math.max(fw, fd), fam.cells) / 2 * CONTACT.fit * cell;
    return { hx: r, hy: r, blur, round: true, corner: r };
  }
  const hx = (fw / 2) * CONTACT.fit * cell;
  const hy = (fd / 2) * CONTACT.fit * cell;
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
  void main() {
    float blur = vSize.z;
    float d;
    if (vSize.w < 0.0) {
      d = length(vP) - vSize.x;
    } else {
      float r = vSize.w;
      vec2 q = abs(vP) - vSize.xy + r;
      d = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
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

const ATTRS: Record<string, number> = { iPos: 4, iNormal: 3, iAxis: 3, iSize: 4 };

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
    const p = at('iPos'), nm = at('iNormal'), ax = at('iAxis'), s = at('iSize');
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
