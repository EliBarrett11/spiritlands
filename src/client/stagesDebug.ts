// ?debug=stages: every building's stages side by side on the ground, one row
// per building, a Kin at the start of each row for scale, and at the end of
// each row a spot that blinks between them, so their sizes can be compared
// where they would really stand. Stage 5e: all six buildings, each on one
// shared scale and base point. The tower has no charred picture, so its
// last stage is the code fire's end: the finished tower burnt and caved in.

import * as THREE from 'three';
import { PLANET_RADIUS, type PlanetView } from './planetMesh';
import { FAMILIES, type EntityView } from './entityView';
import { BUILDING_INFO } from './buildTool';

/** The stages: the stage pictures, and the finished building burning. */
const STAGES: { name: string; art: 'site' | 'frame' | 'finished' | 'charred'; char: number }[] = [
  { name: 'site', art: 'site', char: 0 },
  { name: 'frame', art: 'frame', char: 0 },
  { name: 'finished', art: 'finished', char: 0 },
  { name: 'burning', art: 'finished', char: 0.7 },
  { name: 'charred', art: 'charred', char: 0 },
];
const ROWS = FAMILIES.map((fam, k) => ({ name: BUILDING_INFO[k]!.label, fam }));
const BLINK_S = 1.1;
/** Ids for the debug pictures (no sim entity uses negative ids). */
const ID_BASE = -1000;

export class StagesDebug {
  private caption: HTMLDivElement;
  /** Centre of the layout, and its across/down axes on the ground. */
  private centre = new THREE.Vector3();
  private across = new THREE.Vector3();
  private down = new THREE.Vector3();

  constructor(parent: HTMLElement) {
    this.caption = document.createElement('div');
    Object.assign(this.caption.style, {
      position: 'fixed', top: '8px', left: '50%', transform: 'translateX(-50%)', padding: '6px 12px',
      background: 'rgba(4, 8, 16, 0.75)', border: '1px solid rgba(120, 220, 210, 0.35)', borderRadius: '6px',
      font: '12px/1.45 ui-monospace, Menlo, Consolas, monospace', color: '#cfeeea', zIndex: '11', whiteSpace: 'pre',
      pointerEvents: 'none', textAlign: 'center',
    } satisfies Partial<CSSStyleDeclaration>);
    this.caption.textContent =
      `?debug=stages  rows (top to bottom): ${ROWS.map((r) => r.name).join(', ')}\n` +
      `columns: a Kin for scale, ${STAGES.map((s) => s.name).join(', ')}, then one spot blinking through them\n` +
      'the tower has no charred picture: its last stage is the code fire caved in';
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
      c.copy(home).addScaledVector(this.across, Math.cos(a) * 17 * step).addScaledVector(this.down, Math.sin(a) * 14 * step).normalize();
      let land = 0;
      for (let y = -2; y <= 2; y++) {
        for (let x = -3; x <= 3; x++) {
          p.copy(c).addScaledVector(this.across, x * 3.5 * step).addScaledVector(this.down, y * 3 * step).normalize();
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
    return this.centre.clone().addScaledVector(down, 4 * step).normalize();
  }

  draw(view: PlanetView, entities: EntityView, camera: THREE.Camera, time: number): void {
    {
      // Rows run across the screen, however the camera turns.
      const right = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0);
      this.across.copy(right).addScaledVector(this.centre, -right.dot(this.centre)).normalize();
      this.down.crossVectors(this.across, this.centre).normalize();
    }
    const cell = entities.cell;
    const rowStep = 4.2 * cell / PLANET_RADIUS;
    const d = new THREE.Vector3();
    ROWS.forEach((row, r) => {
      const n = STAGES.length;
      const blink = Math.floor(Math.max(0, time) / BLINK_S) % n;
      const colStep = (Math.max(3, row.fam.footprint[0]) + 0.5) * cell / PLANET_RADIUS;
      const at = (c: number) => d.copy(this.centre)
        .addScaledVector(this.across, (c - n / 2) * colStep)
        .addScaledVector(this.down, (r - (ROWS.length - 1) / 2) * rowStep)
        .normalize();
      entities.drawStill(view, at(-0.75), 'kin_idle', 0);
      for (let c = 0; c <= n; c++) {
        const st = STAGES[c < n ? c : blink]!;
        const id = ID_BASE - r * 20 - c;
        const pic = row.fam[st.art];
        // No charred picture (the tower): the finished one burnt and caved in.
        const caved = st.art === 'charred' && !pic;
        const b = entities.drawBuilding(view, id, at(c), pic ?? row.fam.finished, row.fam.cells, 0, 0, camera, time, {
          tribe: 0, shadow: st.art === 'site' ? 0 : 0.5, char: caved ? 1 : st.char,
          stand: caved ? 0.35 : undefined, crossfade: c === n && !caved,
        });
        if (st.char > 0) entities.fires.push({ pos: b.pos.clone(), width: b.width, t: st.char });
      }
    });
  }
}
