// Instanced billboards and ground decals.
//
// SpriteBatch draws every unit, tree and building in one draw call from the
// packed atlas. Each sprite stands on the planet with its up axis along the
// surface normal and turns only about that axis to face the camera. Edges are
// alpha tested and depth is written, so overlapping sprites need no sorting.
//
// DecalBatch draws flat things lying on the ground in one more draw call:
// soft shadows, selection rings, hover rings and move markers.

import * as THREE from 'three';
import type { SpriteFrame } from './spriteAtlas';
import { COMMON, lighting } from './shaders';

function growAttr(old: THREE.InstancedBufferAttribute, count: number): THREE.InstancedBufferAttribute {
  const arr = new Float32Array(count * old.itemSize);
  arr.set(old.array as Float32Array);
  const a = new THREE.InstancedBufferAttribute(arr, old.itemSize);
  a.setUsage(THREE.DynamicDrawUsage);
  return a;
}

function makeAttr(count: number, size: number): THREE.InstancedBufferAttribute {
  const a = new THREE.InstancedBufferAttribute(new Float32Array(count * size), size);
  a.setUsage(THREE.DynamicDrawUsage);
  return a;
}

abstract class Batch {
  readonly mesh: THREE.Mesh;
  protected geo = new THREE.InstancedBufferGeometry();
  protected capacity: number;
  count = 0;
  private names: string[];
  private sizes: number[];

  constructor(material: THREE.ShaderMaterial, attrs: Record<string, number>, quad: number[], capacity = 256) {
    this.capacity = capacity;
    this.geo.setAttribute('corner', new THREE.Float32BufferAttribute(quad, 2));
    this.geo.setIndex([0, 1, 2, 0, 2, 3]);
    this.names = Object.keys(attrs);
    this.sizes = Object.values(attrs);
    this.names.forEach((n, k) => this.geo.setAttribute(n, makeAttr(capacity, this.sizes[k]!)));
    this.mesh = new THREE.Mesh(this.geo, material);
    this.mesh.frustumCulled = false;
  }

  protected attr(name: string): Float32Array {
    return (this.geo.getAttribute(name) as THREE.InstancedBufferAttribute).array as Float32Array;
  }

  /** Starts a frame: instances are added again from scratch. */
  begin(): void {
    this.count = 0;
  }

  protected reserve(): number {
    if (this.count >= this.capacity) {
      this.capacity *= 2;
      for (const n of this.names) {
        this.geo.setAttribute(n, growAttr(this.geo.getAttribute(n) as THREE.InstancedBufferAttribute, this.capacity));
      }
    }
    return this.count++;
  }

  end(): void {
    for (const n of this.names) {
      const a = this.geo.getAttribute(n) as THREE.InstancedBufferAttribute;
      a.clearUpdateRanges();
      a.addUpdateRange(0, this.count * a.itemSize);
      a.needsUpdate = true;
    }
    this.geo.instanceCount = this.count;
  }
}

const spriteVertex = /* glsl */ `
  attribute vec2 corner;
  attribute vec3 iPos;
  attribute vec2 iSize;
  attribute vec4 iUv;
  attribute vec4 iMisc; // anchor x, flip, highlight, ghost (0 none, 1 valid, 2 invalid)
  uniform float uLean;
  uniform vec3 uCamUp;
  varying vec2 vUv;
  varying float vHighlight;
  varying float vGhost;
  varying vec3 vUp;
  varying vec3 vFacing;
  void main() {
    vec3 up = normalize(iPos);
    vec3 toCam = cameraPosition - iPos;
    vec3 f = toCam - up * dot(toCam, up);
    float fl = length(f);
    f = fl > 1e-5 ? f / fl : normalize(cross(up, vec3(0.0, 1.0, 0.01)));
    // Seen from high above, an upright sprite shrinks to a sliver, and
    // perspective tips sprites near the screen edges over. So as the view
    // steepens, the sprite blends toward facing the screen squarely (its up
    // toward the screen's up). From the side it stands on the surface normal
    // and turns only about it.
    vec3 view = normalize(toCam);
    float elev = dot(view, up);
    float lean = uLean * smoothstep(0.3, 0.9, elev);
    vec3 screenUp = uCamUp - view * dot(uCamUp, view);
    float su = length(screenUp);
    screenUp = su > 1e-3 ? screenUp / su : up;
    vec3 tallAxis = normalize(mix(up, screenUp, lean));
    vec3 right = cross(tallAxis, view);
    float rl = length(right);
    right = rl > 1e-4 ? right / rl : normalize(cross(up, f));
    float flip = iMisc.y;
    float anchor = flip > 0.5 ? 1.0 - iMisc.x : iMisc.x;
    float lx = (corner.x - anchor) * iSize.x;
    vec3 p = iPos + right * lx + tallAxis * (corner.y * iSize.y);
    float u = flip > 0.5 ? 1.0 - corner.x : corner.x;
    vUv = vec2(mix(iUv.x, iUv.z, u), mix(iUv.y, iUv.w, corner.y));
    vHighlight = iMisc.z;
    vGhost = iMisc.w;
    vUp = up;
    vFacing = f;
    gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
  }`;

const spriteFragment = /* glsl */ `
  ${COMMON}
  uniform sampler2D uMap;
  varying vec2 vUv;
  varying float vHighlight;
  varying float vGhost;
  varying vec3 vUp;
  varying vec3 vFacing;
  void main() {
    vec4 c = texture2D(uMap, vUv);
    if (c.a < 0.5) discard;
    // Build ghosts are see-through: a pixel checkerboard, tinted green or red.
    if (vGhost > 0.5 && mod(floor(gl_FragCoord.x) + floor(gl_FragCoord.y), 2.0) > 0.5) discard;
    vec3 rgb = c.rgb / c.a;
    // Lit like the ground beneath (mostly by the surface normal), so sprites
    // follow the day-night cycle. A touch of the facing direction adds shape.
    vec3 lit = shade(rgb, normalize(vUp * 0.8 + vFacing * 0.2), vUp);
    lit = mix(lit, vec3(1.0, 0.97, 0.85), vHighlight * 0.3) + vHighlight * 0.05;
    if (vGhost > 0.5) {
      vec3 tint = vGhost < 1.5 ? vec3(0.35, 1.0, 0.45) : vec3(1.0, 0.3, 0.25);
      lit = mix(rgb, tint, 0.55);
    }
    gl_FragColor = vec4(lit, 1.0);
    #include <colorspace_fragment>
  }`;

export class SpriteBatch extends Batch {
  constructor(texture: THREE.Texture) {
    const material = new THREE.ShaderMaterial({
      uniforms: {
        ...lighting,
        uMap: { value: texture },
        uLean: { value: 0.85 },
        uCamUp: { value: new THREE.Vector3(0, 1, 0) },
      },
      vertexShader: spriteVertex,
      fragmentShader: spriteFragment,
      side: THREE.DoubleSide,
    });
    super(material, { iPos: 3, iSize: 2, iUv: 4, iMisc: 4 }, [0, 0, 1, 0, 1, 1, 0, 1], 512);
    this.mesh.renderOrder = 2;
  }

  /** Call once per frame with the camera, before rendering. */
  setCamera(camera: THREE.Camera): void {
    const m = this.mesh.material as THREE.ShaderMaterial;
    (m.uniforms.uCamUp!.value as THREE.Vector3).setFromMatrixColumn(camera.matrixWorld, 1).normalize();
  }

  /**
   * Adds one sprite standing at `pos` (world), `height` world units tall,
   * keeping the frame's aspect ratio.
   */
  add(pos: THREE.Vector3, frame: SpriteFrame, height: number, flip = false, highlight = 0, ghost = 0): void {
    const k = this.reserve();
    const p = this.attr('iPos'), s = this.attr('iSize'), uv = this.attr('iUv'), m = this.attr('iMisc');
    p[k * 3] = pos.x; p[k * 3 + 1] = pos.y; p[k * 3 + 2] = pos.z;
    s[k * 2] = (height * frame.w) / frame.h; s[k * 2 + 1] = height;
    uv[k * 4] = frame.u0; uv[k * 4 + 1] = frame.v0; uv[k * 4 + 2] = frame.u1; uv[k * 4 + 3] = frame.v1;
    m[k * 4] = frame.anchorX; m[k * 4 + 1] = flip ? 1 : 0; m[k * 4 + 2] = highlight; m[k * 4 + 3] = ghost;
  }
}

export const DECAL_SHADOW = 0;
export const DECAL_SELECT = 1;
export const DECAL_HOVER = 2;
export const DECAL_MARKER = 3;

const decalVertex = /* glsl */ `
  attribute vec2 corner;
  attribute vec4 iPos;  // xyz, radius
  attribute vec2 iKind; // kind, alpha
  attribute vec3 iNormal; // ground normal (zero: the sphere's normal)
  varying vec2 vLocal;
  varying vec2 vKind;
  void main() {
    vec3 up = dot(iNormal, iNormal) > 0.25 ? normalize(iNormal) : normalize(iPos.xyz);
    vec3 t1 = normalize(cross(up, abs(up.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0)));
    vec3 t2 = cross(up, t1);
    float r = iPos.w;
    vec3 p = iPos.xyz + up * (0.04 + r * 0.12) + (t1 * corner.x + t2 * corner.y) * r;
    vLocal = corner;
    vKind = iKind;
    gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
  }`;

const decalFragment = /* glsl */ `
  varying vec2 vLocal;
  varying vec2 vKind;
  void main() {
    float r = length(vLocal);
    if (r > 1.0) discard;
    float kind = vKind.x;
    vec4 c;
    if (kind < 0.5) {
      c = vec4(0.02, 0.03, 0.02, (1.0 - smoothstep(0.35, 1.0, r)) * 0.42);
    } else if (kind < 1.5) {
      float band = smoothstep(0.66, 0.74, r) * (1.0 - smoothstep(0.9, 0.98, r));
      c = vec4(0.45, 1.0, 0.75, band * 0.95);
    } else if (kind < 2.5) {
      float band = smoothstep(0.7, 0.78, r) * (1.0 - smoothstep(0.9, 0.98, r));
      c = vec4(1.0, 1.0, 1.0, band * 0.6);
    } else {
      float band = smoothstep(0.62, 0.72, r) * (1.0 - smoothstep(0.86, 0.96, r));
      float dot = 1.0 - smoothstep(0.12, 0.2, r);
      c = vec4(0.55, 1.0, 0.55, max(band, dot) * 0.95);
    }
    c.a *= vKind.y;
    if (c.a < 0.01) discard;
    gl_FragColor = c;
    #include <colorspace_fragment>
  }`;

export class DecalBatch extends Batch {
  constructor() {
    const material = new THREE.ShaderMaterial({
      vertexShader: decalVertex,
      fragmentShader: decalFragment,
      side: THREE.DoubleSide,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    super(material, { iPos: 4, iKind: 2, iNormal: 3 }, [-1, -1, 1, -1, 1, 1, -1, 1], 512);
    this.mesh.renderOrder = 3;
  }

  /** Adds a decal; `normal` tilts it to lie along sloped ground. */
  add(pos: THREE.Vector3, radius: number, kind: number, alpha = 1, normal?: THREE.Vector3): void {
    const k = this.reserve();
    const p = this.attr('iPos'), m = this.attr('iKind'), nm = this.attr('iNormal');
    p[k * 4] = pos.x; p[k * 4 + 1] = pos.y; p[k * 4 + 2] = pos.z; p[k * 4 + 3] = radius;
    m[k * 2] = kind; m[k * 2 + 1] = alpha;
    if (normal) { nm[k * 3] = normal.x; nm[k * 3 + 1] = normal.y; nm[k * 3 + 2] = normal.z; }
    else { nm[k * 3] = 0; nm[k * 3 + 1] = 0; nm[k * 3 + 2] = 0; }
  }
}
