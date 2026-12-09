// ?debug=stages: every building's stages side by side on the ground, one row
// per building, and at the end of each row a spot that blinks between them,
// so their sizes can be compared where they would really stand. The lodge
// has its v4 stage pictures (stage 5d: site, frame, finished, burning,
// charred), all on one shared scale and base point; the Spear Lodge still
// has v3 stage pictures (site, frame, finished, charred).

import * as THREE from 'three';
import { PLANET_RADIUS, type PlanetView } from './planetMesh';
import { LODGE_FAMILY, SPEAR_FAMILY, type BuildingFamily, type EntityView } from './entityView';

/** The lodge's stages: its stage pictures, and the finished hut burning. */
const LODGE_STAGES: { name: string; art: 'site' | 'frame' | 'finished' | 'charred'; char: number }[] = [
  { name: 'site', art: 'site', char: 0 },
  { name: 'frame', art: 'frame', char: 0 },
  { name: 'finished', art: 'finished', char: 0 },
  { name: 'burning', art: 'finished', char: 0.7 },
  { name: 'charred', art: 'charred', char: 0 },
];
const SPEAR_STAGES = ['site', 'frame', 'finished', 'charred'] as const;
const ROWS: { name: string; fam: BuildingFamily; stages: number }[] = [
  { name: 'lodge', fam: LODGE_FAMILY, stages: LODGE_STAGES.length },
  { name: 'spear lodge (v3 stand-in)', fam: SPEAR_FAMILY, stages: SPEAR_STAGES.length },
];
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
      `lodge: ${LODGE_STAGES.map((s) => s.name).join(', ')}\n` +
      `spear lodge: ${SPEAR_STAGES.join(', ')}; each row ends with one spot blinking through them`;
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

  private oriented = false;

  draw(view: PlanetView, entities: EntityView, camera: THREE.Camera, time: number): void {
    if (!this.oriented) {
      // Rows run across the screen as the camera first looks at them.
      this.oriented = true;
      const right = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0);
      this.across.copy(right).addScaledVector(this.centre, -right.dot(this.centre)).normalize();
      this.down.crossVectors(this.across, this.centre).normalize();
    }
    const cell = entities.cell;
    const colStep = 3.8 * cell / PLANET_RADIUS;
    const rowStep = 5 * cell / PLANET_RADIUS;
    const d = new THREE.Vector3();
    ROWS.forEach((row, r) => {
      const blink = Math.floor(Math.max(0, time) / BLINK_S) % row.stages;
      for (let c = 0; c <= row.stages; c++) {
        const k = c < row.stages ? c : blink;
        d.copy(this.centre)
          .addScaledVector(this.across, (c - row.stages / 2) * colStep * (row.fam.footprint[0] > 3 ? 1.2 : 1))
          .addScaledVector(this.down, (r - (ROWS.length - 1) / 2) * rowStep)
          .normalize();
        const id = ID_BASE - r * 20 - c;
        if (row.fam === LODGE_FAMILY) {
          const st = LODGE_STAGES[k]!;
          const b = entities.drawBuilding(view, id, d, row.fam[st.art] ?? row.fam.finished, row.fam.cells, 0, 0, camera, time, {
            tribe: 0, shadow: st.art === 'site' ? 0 : 0.5, char: st.char, crossfade: c === row.stages,
          });
          if (st.char > 0) entities.fires.push({ pos: b.pos.clone(), width: b.width, t: st.char });
        } else {
          const stage = SPEAR_STAGES[k]!;
          const art = row.fam[stage] ?? row.fam.finished;
          // A bare site is drawn the width of its pad; the rest by their main structure.
          const cells = stage === 'site' ? row.fam.footprint[0] * 0.96 : row.fam.cells;
          entities.drawBuilding(view, id, d, art, cells, 0, 0, camera, time, {
            tribe: 0, shadow: 0.5, crossfade: c === row.stages,
          });
        }
      }
    });
  }
}
