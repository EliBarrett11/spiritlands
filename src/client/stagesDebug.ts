// ?debug=stages: every building's stages side by side on the ground, one row
// per building, a Kin at the start of each row for scale, and at the end of
// each row a spot that blinks between them, so their sizes can be compared
// where they would really stand. Stage 5e: all six buildings, each on one
// shared scale and base point.
//
// Stage 9b: the v5 buildings have one finished picture each, and their
// stages are drawn in code: the site (the bottom of the picture, corner
// stakes, the logs brought so far), the rise behind a scaffold, the fire,
// then the ruin breaking up and caving in. The retired v4 stage pictures
// stay in a last "v4" row: one spot per old building, blinking through its
// site, frame, finished and charred pictures.

import * as THREE from 'three';
import { PLANET_RADIUS, type PlanetView } from './planetMesh';
import { FAMILIES, SITE_REVEAL, V4_FAMILIES, codeStages, type BuildingFamily, type EntityView } from './entityView';
import { BUILDING_INFO } from './buildTool';
import { BUILDING_TYPES } from '../sim/buildings';

/** The stages: site, rising behind its scaffold, finished, burning, the broken ruin caving in. */
const STAGES: { name: string; art: 'site' | 'frame' | 'finished' | 'charred'; char: number; rise?: number }[] = [
  { name: 'site', art: 'site', char: 0 },
  { name: 'rising', art: 'frame', char: 0, rise: 0.55 },
  { name: 'finished', art: 'finished', char: 0 },
  { name: 'burning', art: 'finished', char: 0.7 },
  { name: 'charred', art: 'charred', char: 1.6 },
];
const ROWS: { name: string; fam: BuildingFamily; btype: number }[] = FAMILIES.map((fam, k) => ({
  name: BUILDING_INFO[k]?.label ?? `building ${k}`, fam, btype: k,
}));
/** The v4 row: each old building blinks through these pictures. */
const V4_STAGES = ['site', 'frame', 'finished', 'charred'] as const;
const BLINK_S = 1.1;
/** Stage 11: Kin walking round each finished building, and how fast (radians a second). */
const WALKERS = 3;
const WALK_RAD_S = 0.35;
/** Ids for the debug pictures (no sim entity uses negative ids). */
const ID_BASE = -1000;

export class StagesDebug {
  /** `&row=N` (1 = Lodge): draw only that row, for a close look. */
  readonly only: number | null;
  /** Stage 11b: `&tribe=N`, the tribe colour the buildings are drawn in (to check the key in both). */
  readonly tribe: number;
  private caption: HTMLDivElement;
  /** Centre of the layout, and its across/down axes on the ground. */
  private centre = new THREE.Vector3();
  private across = new THREE.Vector3();
  private down = new THREE.Vector3();

  constructor(parent: HTMLElement) {
    const row = Number(new URLSearchParams(location.search).get('row'));
    this.only = row >= 1 && row <= ROWS.length + 1 ? row - 1 : null;
    this.tribe = Math.max(0, Math.min(1, Number(new URLSearchParams(location.search).get('tribe')) || 0));
    this.caption = document.createElement('div');
    Object.assign(this.caption.style, {
      position: 'fixed', top: '8px', left: '50%', transform: 'translateX(-50%)', padding: '6px 12px',
      background: 'rgba(4, 8, 16, 0.75)', border: '1px solid rgba(120, 220, 210, 0.35)', borderRadius: '6px',
      font: '12px/1.45 ui-monospace, Menlo, Consolas, monospace', color: '#cfeeea', zIndex: '11', whiteSpace: 'pre',
      pointerEvents: 'none', textAlign: 'center',
    } satisfies Partial<CSSStyleDeclaration>);
    this.caption.textContent =
      `?debug=stages  rows (top to bottom): ${ROWS.map((r) => r.name).join(', ')}, then v4\n` +
      `columns: a Kin for scale, ${STAGES.map((s) => s.name).join(', ')}, then one spot blinking through them\n` +
      'v5 stages are drawn in code from the finished picture; the last row blinks through the retired v4 stage pictures\n' +
      'add &row=N (1 = Lodge … 10 = v4) to look at one row up close';
    parent.appendChild(this.caption);
  }

  /**
   * Lays the rows out on open land beside a spot (the village), across the
   * camera's view. Returns the layout's centre, for the camera to look at.
   */
  place(dir: THREE.Vector3, camera: THREE.Camera, view: PlanetView, cell: number): THREE.Vector3 {
    const home = dir.clone().normalize();
    const right = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0);
    this.across.copy(right).addScaledVector(home, -right.dot(home)).normalize();
    this.down.crossVectors(this.across, home).normalize().negate();
    // Try spots around the village; keep the one with the most land under the layout.
    const step = cell / PLANET_RADIUS;
    const c = new THREE.Vector3(), p = new THREE.Vector3();
    let best = -1;
    for (let k = 0; k < 12; k++) {
      const a = (k / 12) * Math.PI * 2;
      c.copy(home).addScaledVector(this.across, Math.cos(a) * 20 * step).addScaledVector(this.down, Math.sin(a) * 18 * step).normalize();
      let land = 0;
      for (let y = -3; y <= 3; y++) {
        for (let x = -3; x <= 3; x++) {
          p.copy(c).addScaledVector(this.across, x * 3.5 * step).addScaledVector(this.down, y * 5 * step).normalize();
          if (view.heightAt(p) > 0) land++;
        }
      }
      if (land > best) {
        best = land;
        this.centre.copy(c);
      }
    }
    // Look a little below the middle, so the last row clears the panels at the bottom.
    const down = new THREE.Vector3().crossVectors(this.across, this.centre).normalize();
    return this.centre.clone().addScaledVector(down, this.only === null ? 4 * step : -1.2 * step).normalize();
  }

  draw(view: PlanetView, entities: EntityView, camera: THREE.Camera, time: number): void {
    {
      // Rows run across the screen, however the camera turns.
      const right = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0);
      this.across.copy(right).addScaledVector(this.centre, -right.dot(this.centre)).normalize();
      this.down.crossVectors(this.across, this.centre).normalize();
    }
    const cell = entities.cell;
    const rowStep = 3.9 * cell / PLANET_RADIUS;
    const rows = this.only === null ? ROWS.length + 1 : 1;
    const rowOf = (r: number) => (this.only === null ? r : 0);
    const d = new THREE.Vector3();
    const blinkOf = (n: number) => Math.floor(Math.max(0, time) / BLINK_S) % n;
    const atFor = (r: number, colStep: number, n: number) => (c: number) => d.copy(this.centre)
      .addScaledVector(this.across, (c - n / 2) * colStep)
      .addScaledVector(this.down, (r - (rows - 1) / 2) * rowStep)
      .normalize();
    ROWS.forEach((row, r) => {
      if (this.only !== null && this.only !== r) return;
      const n = STAGES.length;
      const blink = blinkOf(n);
      const colStep = (Math.max(3, row.fam.footprint[0]) + 0.5) * cell / PLANET_RADIUS;
      const at = atFor(rowOf(r), colStep, n);
      entities.drawStill(view, at(-0.75), 'kin_idle', 0);
      for (let c = 0; c <= n; c++) {
        const st = STAGES[c < n ? c : blink]!;
        const id = ID_BASE - r * 20 - c;
        const code = codeStages(row.fam);
        const pic = row.fam[st.art];
        // Drawn in code (v5, and the v4 tower's ruin): the finished picture revealed, burnt, broken and caved in.
        const caved = st.art === 'charred' && !pic;
        const reveal = code && st.art === 'site' ? SITE_REVEAL : code && st.art === 'frame' ? st.rise : undefined;
        const spot = at(c).clone();
        // Stage 11: the finished building on its foundation, with Kin walking round it to check
        // that the picture hides them behind it and shows them through its gaps.
        if (st.name === 'finished' && c < n) {
          entities.drawFoundation(view, spot, row.fam, camera);
          const R = (Math.max(...row.fam.footprint) / 2 + 0.55) * cell / PLANET_RADIUS;
          for (let k = 0; k < WALKERS; k++) {
            const a = time * WALK_RAD_S + (k / WALKERS) * Math.PI * 2;
            const w = d.copy(spot).addScaledVector(this.across, Math.cos(a) * R).addScaledVector(this.down, Math.sin(a) * R * 0.8).normalize();
            // Moving along +a: leftward on screen when sin(a) > 0 (the near side runs right to left).
            entities.drawSheet(view, w.clone(), 'kin_walk', (time * 1.4 + k * 0.3) % 1, k % 2, Math.sin(a) < 0);
          }
        }
        const b = entities.drawBuilding(view, id, spot, pic ?? row.fam.finished, row.fam.cells, 0, 0, camera, time, {
          tribe: this.tribe, shadow: st.art === 'site' ? 0 : 0.5, char: caved ? st.char : st.char < 1 ? st.char : 0,
          stand: caved ? 0.6 : undefined, crossfade: c === n && !caved && reveal === undefined, reveal,
        });
        if (code && (st.art === 'site' || st.art === 'frame')) {
          const cost = BUILDING_TYPES[row.btype]?.cost ?? 5;
          entities.drawCodeSite(view, spot, 0, 0, cost, Math.ceil(cost * 0.6), row.fam, b, st.rise ?? 0);
        }
        if (st.char > 0) entities.fires.push({ pos: b.pos.clone(), width: b.width, t: Math.min(1, st.char) });
      }
    });
    // The v4 row: each retired building blinking through its stage pictures.
    if (this.only === null || this.only === ROWS.length) {
      const r = ROWS.length;
      const n = V4_FAMILIES.length;
      const colStep = 4.2 * cell / PLANET_RADIUS;
      const at = atFor(rowOf(r), colStep, n);
      entities.drawStill(view, at(-0.75), 'kin_idle', 0);
      const blink = blinkOf(V4_STAGES.length);
      V4_FAMILIES.forEach((fam, c) => {
        const pic = fam[V4_STAGES[blink]!] ?? fam.finished;
        entities.drawBuilding(view, ID_BASE - r * 20 - c, at(c), pic, fam.cells, 0, 0, camera, time, {
          tribe: 0, shadow: 0.5, crossfade: true,
        });
      });
    }
  }
}
