// ?debug=scale (stage 5d): the sizes of things side by side on flat ground
// near the village, at game zoom, so they can be checked by eye: a Kin, a Kin
// carrying logs, each wood pile size (1 to 5 logs), a tree, a stump and the
// hut. Wood piles are sized from their logs (a log is about a Kin long and a
// hand thick; a full pile comes up to a Kin's knee).

import * as THREE from 'three';
import { PLANET_RADIUS, type PlanetView } from './planetMesh';
import { LODGE_FAMILY, type EntityView } from './entityView';

const ITEMS: { label: string; id: string; gap: number }[] = [
  { label: 'Kin', id: 'kin_idle', gap: 0.55 },
  { label: 'carrying', id: 'kin_carry_idle', gap: 0.65 },
  { label: '5 logs', id: 'fx_pile_5', gap: 0.8 },
  { label: '4', id: 'fx_pile_4', gap: 0.8 },
  { label: '3', id: 'fx_pile_3', gap: 0.8 },
  { label: '2', id: 'fx_pile_2', gap: 0.8 },
  { label: '1', id: 'fx_pile_1', gap: 0.8 },
  { label: 'tree', id: 'tree_orange', gap: 1.1 },
  { label: 'stump', id: 'stump', gap: 0.7 },
  { label: 'hut', id: 'lodge', gap: 2.4 },
];

export class ScaleDebug {
  private caption: HTMLDivElement;
  private labels: HTMLDivElement[] = [];
  private centre = new THREE.Vector3();
  private across = new THREE.Vector3();

  constructor(parent: HTMLElement) {
    this.caption = document.createElement('div');
    Object.assign(this.caption.style, {
      position: 'fixed', top: '8px', left: '50%', transform: 'translateX(-50%)', padding: '6px 12px',
      background: 'rgba(4, 8, 16, 0.75)', border: '1px solid rgba(120, 220, 210, 0.35)', borderRadius: '6px',
      font: '12px/1.45 ui-monospace, Menlo, Consolas, monospace', color: '#cfeeea', zIndex: '11', whiteSpace: 'pre',
      pointerEvents: 'none', textAlign: 'center',
    } satisfies Partial<CSSStyleDeclaration>);
    this.caption.textContent = '?debug=scale  left to right: ' + ITEMS.map((i) => i.label).join(', ') +
      '\nwood piles from their logs: a log is about a Kin long and a hand thick; full is knee high, one Kin wide';
    parent.appendChild(this.caption);
    for (const item of ITEMS) {
      const l = document.createElement('div');
      Object.assign(l.style, {
        position: 'fixed', transform: 'translate(-50%, 6px)', font: '11px ui-monospace, Menlo, monospace', color: '#fff',
        textShadow: '0 1px 2px #000, 0 0 4px #000', pointerEvents: 'none', zIndex: '11',
      } satisfies Partial<CSSStyleDeclaration>);
      l.textContent = item.label;
      parent.appendChild(l);
      this.labels.push(l);
    }
  }

  /** Picks the flattest open ground near `dir` for the row. Returns where the camera should look. */
  place(dir: THREE.Vector3, view: PlanetView, cell: number): THREE.Vector3 {
    const home = dir.clone().normalize();
    const t1 = new THREE.Vector3().crossVectors(home, Math.abs(home.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0)).normalize();
    const t2 = new THREE.Vector3().crossVectors(home, t1);
    const step = cell / PLANET_RADIUS;
    const c = new THREE.Vector3(), p = new THREE.Vector3();
    let best = Infinity;
    for (let k = 0; k < 16; k++) {
      const a = (k / 16) * Math.PI * 2;
      c.copy(home).addScaledVector(t1, Math.cos(a) * 9 * step).addScaledVector(t2, Math.sin(a) * 9 * step).normalize();
      let lo = Infinity, hi = -Infinity;
      for (let x = -7; x <= 7; x++) {
        for (let y = -2; y <= 2; y++) {
          p.copy(c).addScaledVector(t1, x * step).addScaledVector(t2, y * step).normalize();
          const hgt = view.heightAt(p);
          lo = Math.min(lo, hgt);
          hi = Math.max(hi, hgt);
        }
      }
      const score = (lo <= 0 ? 1000 : 0) + (hi - lo);
      if (score < best) {
        best = score;
        this.centre.copy(c);
      }
    }
    return this.centre.clone();
  }

  draw(view: PlanetView, entities: EntityView, camera: THREE.Camera, time: number, w: number, h: number): void {
    {
      // Across the screen, as the camera looks now (it settles over the first second).
      const right = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0);
      this.across.copy(right).addScaledVector(this.centre, -right.dot(this.centre)).normalize();
    }
    const cell = entities.cell;
    const total = ITEMS.reduce((s, i) => s + i.gap, 0);
    let x = -total / 2;
    const d = new THREE.Vector3(), ndc = new THREE.Vector3();
    ITEMS.forEach((item, k) => {
      x += item.gap / 2;
      d.copy(this.centre).addScaledVector(this.across, (x * cell) / PLANET_RADIUS).normalize();
      x += item.gap / 2;
      let pos: THREE.Vector3;
      if (item.id === 'lodge') {
        pos = entities.drawBuilding(view, -3000, d, LODGE_FAMILY.finished, LODGE_FAMILY.cells, 0, 0, camera, time, { tribe: 0, shadow: 0.5 }).pos.clone();
      } else {
        pos = entities.drawStill(view, d, item.id).pos;
      }
      ndc.copy(pos).project(camera);
      const l = this.labels[k]!;
      l.style.left = `${(ndc.x * 0.5 + 0.5) * w}px`;
      l.style.top = `${(-ndc.y * 0.5 + 0.5) * h}px`;
    });
  }
}
