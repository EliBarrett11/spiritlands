// Stage 14a: marks drawn into the ground by the terrain shader: land borders
// (territory) and trodden paths. One small data texture, one texel per grid
// point with the six faces stacked (the same layout and `fogUV` coordinate
// as the fog, fogView.ts), sampled with linear filtering so every edge comes
// out soft:
//   R  our land (255 inside)
//   G  land of other tribes we have explored (255 inside)
//   B  that tribe's colour index (x 85), spread one point past its edge
//   A  a trodden path (255 on it)
// The land channels are rebuilt only when the sim's landVersion changes (or
// the viewer, or which enemy land we have explored); the path channel only
// when the trodden paths change (troddenPaths.ts). Drawing costs a texture
// lookup in the terrain shader. Client only: it reads the match.

import * as THREE from 'three';
import type { MatchState } from '../sim/state';
import { MAX_NEIGHBOURS } from '../sim/graph';
import { landMap, landVersion } from './placementApi';
import { TRIBE_COLOURS, tribeColourIndex } from './names';

const blank = new THREE.DataTexture(new Uint8Array([0, 0, 0, 0]), 1, 1);
blank.needsUpdate = true;

/** Uniforms spread into the terrain material. */
export const marksUniforms = {
  tMarks: { value: blank as THREE.Texture },
  uMarksSize: { value: new THREE.Vector2(1, 1) },
  /** 0..1: how strongly the land borders show (eased in and out). */
  uLandOn: { value: 0 },
  /** 0..1: the trodden paths (setting Paths). */
  uPathsOn: { value: 1 },
  /** Our tribe's colour, and the four tribe colours by colour index (linear). */
  uMyCol: { value: new THREE.Color(1, 0.2, 0.2) },
  uTribeCols: { value: TRIBE_COLOURS.map((c) => new THREE.Color(`rgb(${c.rgb[0]}, ${c.rgb[1]}, ${c.rgb[2]})`)) },
};

/**
 * Fragment side, after `tri()` (shaders.ts terrain): `trodden(col, ...)`
 * paints the paths into the ground colour before lighting, `landMarks(lit)`
 * draws the borders over the lit colour.
 */
export const MARKS_FRAGMENT = /* glsl */ `
  uniform sampler2D tMarks;
  uniform vec2 uMarksSize;
  uniform float uLandOn;
  uniform float uPathsOn;
  uniform vec3 uMyCol;
  uniform vec3 uTribeCols[4];

  float markHash(vec3 q) { return fract(sin(dot(q, vec3(12.9898, 78.233, 37.719))) * 43758.5453); }

  // Packed, darker earth with a few pebbles, a grass fringe at the edges, in
  // blocks the size of a few texels so it keeps the pixel look.
  vec3 trodden(vec3 col, vec3 p, vec3 dpx, vec3 dpy, vec3 bw, float k) {
    if (uPathsOn < 0.01) return col;
    float w = texture2D(tMarks, vFogUV).a;
    if (w < 0.03) return col;
    vec3 q = floor(vPos * 24.0);
    float nz = vnoise(q / 24.0 * 1.9 + 7.0) - 0.5;
    float a = smoothstep(0.44, 0.62, w + nz * 0.22) * uPathsOn;
    float fringe = smoothstep(0.24, 0.44, w + nz * 0.22) * (1.0 - a) * uPathsOn;
    vec3 earth = tri(tEarth, p * 0.9, dpx * 0.9, dpy * 0.9, bw, k);
    float l = dot(earth, vec3(0.3, 0.59, 0.11));
    vec3 packed = mix(vec3(l), earth, 0.35) * vec3(0.8, 0.72, 0.6);
    float r = markHash(q);
    packed = mix(packed, vec3(0.5, 0.47, 0.42), step(0.975, r) * 0.75); // pebbles
    packed *= 1.0 - step(0.9, r) * step(r, 0.955) * 0.22;                // dark grit
    packed *= 0.92 + 0.08 * smoothstep(0.6, 1.0, w);                     // worn deepest in the middle
    col = mix(col, col * vec3(0.78, 0.86, 0.62), fringe * 0.75);         // trampled grass at the edges
    return mix(col, packed, a);
  }

  vec3 tribeCol(float b) {
    float ci = floor(b * 3.0 + 0.5);
    return ci < 0.5 ? uTribeCols[0] : ci < 1.5 ? uTribeCols[1] : ci < 2.5 ? uTribeCols[2] : uTribeCols[3];
  }

  // Our land: a soft line along its edge in our colour, a faint tint inside.
  // Other tribes' land we have seen: their colour, with diagonal hatching.
  vec3 landMarks(vec3 lit) {
    if (uLandOn < 0.01) return lit;
    vec4 m = texture2D(tMarks, vFogUV);
    float nz = (vnoise(vPos * 0.8 + 3.0) - 0.5) * 0.1;
    float mine = m.r + nz;
    if (mine > 0.05) {
      float inside = smoothstep(0.42, 0.62, mine);
      lit = mix(lit, mix(lit, uMyCol, 0.5), inside * 0.2 * uLandOn);
      float fw = fwidth(mine);
      float line = 1.0 - smoothstep(0.1, 0.16 + fw * 1.5, abs(mine - 0.5));
      lit = mix(lit, uMyCol * 1.4 + 0.12, line * 0.95 * uLandOn);
    }
    float en = m.g + nz;
    if (en > 0.05) {
      vec2 tc = (floor(vFogUV * uMarksSize) + 0.5) / uMarksSize;
      vec3 ec = tribeCol(texture2D(tMarks, tc).b);
      float inside = smoothstep(0.42, 0.62, en);
      float s = (vFogUV.x * uMarksSize.x + vFogUV.y * uMarksSize.y) * 0.8;
      float d = abs(fract(s) - 0.5);
      float hatch = 1.0 - smoothstep(0.05, 0.05 + fwidth(s) * 1.5, d);
      lit = mix(lit, mix(lit, ec, 0.6), inside * (0.06 + 0.24 * hatch) * uLandOn);
      float fw = fwidth(en);
      float line = 1.0 - smoothstep(0.1, 0.16 + fw * 1.5, abs(en - 0.5));
      lit = mix(lit, ec * 1.3 + 0.08, line * 0.9 * uLandOn);
    }
    return lit;
  }
`;

/** Seconds for the borders to fade in or out. */
const FADE_S = 0.25;
/** How often (seconds) to look whether we have explored more enemy land. */
const EXPLORE_CHECK_S = 1.5;

export class GroundMarks {
  readonly texture: THREE.DataTexture;
  private readonly data: Uint8Array;
  /** Times the land channels were rebuilt (tests). */
  landBuilds = 0;
  /** Times the path channel was rewritten (tests). */
  pathBuilds = 0;
  private landKey = '';
  private exploredCount = -1;
  private exploreWait = 0;
  private shown = 0;
  private of: MatchState | null = null;

  constructor(readonly n: number) {
    this.data = new Uint8Array(6 * n * n * 4);
    this.texture = new THREE.DataTexture(this.data, n, 6 * n, THREE.RGBAFormat, THREE.UnsignedByteType);
    this.texture.magFilter = THREE.LinearFilter;
    this.texture.minFilter = THREE.LinearFilter;
    this.texture.generateMipmaps = false;
    this.texture.needsUpdate = true;
  }

  /** Makes this the texture the terrain draws. */
  attach(): void {
    marksUniforms.tMarks.value = this.texture;
    marksUniforms.uMarksSize.value.set(this.n, 6 * this.n);
  }

  /**
   * Per frame: rebuilds the land channels if the land changed, and eases the
   * borders in (`show`) or out. `explored(node)` says whether the viewer has
   * explored a node (leave it out with no fog).
   */
  update(dt: number, m: MatchState, viewer: number, show: boolean, explored?: (node: number) => boolean): void {
    const key = `${landVersion(m)}|${viewer}`;
    let rebuild = key !== this.landKey || m !== this.of;
    this.of = m;
    this.exploreWait -= dt;
    if (!rebuild && explored && this.exploreWait <= 0) {
      this.exploreWait = EXPLORE_CHECK_S;
      rebuild = this.countExplored(m, viewer, explored) !== this.exploredCount;
    }
    if (rebuild) {
      this.landKey = key;
      this.buildLand(m, viewer, explored);
    }
    const target = show ? 1 : 0;
    if (this.shown < target) this.shown = Math.min(target, this.shown + dt / FADE_S);
    else if (this.shown > target) this.shown = Math.max(target, this.shown - dt / FADE_S);
    marksUniforms.uLandOn.value = this.shown;
    const c = TRIBE_COLOURS[tribeColourIndex(m, viewer)]!;
    marksUniforms.uMyCol.value.set(`rgb(${c.rgb[0]}, ${c.rgb[1]}, ${c.rgb[2]})`);
  }

  private countExplored(m: MatchState, viewer: number, explored: (node: number) => boolean): number {
    const map = landMap(m);
    let k = 0;
    for (let u = 0; u < map.length; u++) {
      const o = map[u]!;
      if (o >= 0 && o !== viewer && explored(u)) k++;
    }
    return k;
  }

  /** Writes R (ours), G (others', explored) and B (their colour) for every grid point. */
  private buildLand(m: MatchState, viewer: number, explored?: (node: number) => boolean): void {
    const map = landMap(m);
    const N = map.length;
    const r = new Uint8Array(N), g = new Uint8Array(N), b = new Uint8Array(N);
    let count = 0;
    for (let u = 0; u < N; u++) {
      const o = map[u]!;
      if (o === viewer) r[u] = 255;
      else if (o >= 0 && (!explored || explored(u))) {
        g[u] = 255;
        b[u] = tribeColourIndex(m, o) * 85 + 1;
        count++;
      }
    }
    // The colour spreads one point past the edge, so the soft edge keeps it.
    const graph = m.graph;
    const spread = b.slice();
    for (let u = 0; u < N; u++) {
      if (b[u]) continue;
      const base = u * MAX_NEIGHBOURS;
      for (let s = 0; s < graph.count[u]!; s++) {
        const v = graph.nbr[base + s]!;
        if (b[v]) { spread[u] = b[v]!; break; }
      }
    }
    const uniq = graph.topo.uniqueOf;
    const d = this.data;
    for (let k = 0; k < uniq.length; k++) {
      const u = uniq[k]!;
      d[k * 4] = r[u]!;
      d[k * 4 + 1] = g[u]!;
      d[k * 4 + 2] = Math.max(0, spread[u]! - 1);
    }
    this.exploredCount = explored ? count : -1;
    this.landBuilds++;
    this.texture.needsUpdate = true;
  }

  /** Writes the trodden paths (a weight per graph node, or null for none). */
  setPaths(m: MatchState, weights: Uint8Array | null): void {
    const uniq = m.graph.topo.uniqueOf;
    const d = this.data;
    for (let k = 0; k < uniq.length; k++) d[k * 4 + 3] = weights ? weights[uniq[k]!]! : 0;
    this.pathBuilds++;
    this.texture.needsUpdate = true;
  }

  dispose(): void {
    if (marksUniforms.tMarks.value === this.texture) marksUniforms.tMarks.value = blank;
    this.texture.dispose();
  }
}

/**
 * Stage 14a: the land's edge points for the minimap (a few per edge), with
 * the tribe they belong to: nodes of a tribe's land with a neighbour that
 * isn't. `keep(node, tribe)` filters (our own, or enemy land we explored).
 */
export function landEdgeNodes(m: MatchState, keep: (node: number, tribe: number) => boolean): { node: number; tribe: number }[] {
  const map = landMap(m);
  const graph = m.graph;
  const out: { node: number; tribe: number }[] = [];
  for (let u = 0; u < map.length; u++) {
    const o = map[u]!;
    if (o < 0) continue;
    const base = u * MAX_NEIGHBOURS;
    let edge = false;
    for (let s = 0; s < graph.count[u]!; s++) if (map[graph.nbr[base + s]!] !== o) { edge = true; break; }
    if (edge && keep(u, o)) out.push({ node: u, tribe: o });
  }
  return out;
}
