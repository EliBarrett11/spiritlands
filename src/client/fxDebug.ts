// ?debug=fx (stage 5e): the building effects on show, with their settings.
// Every finished building stands in a row on open ground near the village,
// and one more burns down over and over, so fire, smoke, glows and wind can
// be judged together. The panel turns each group of effects on and off,
// sets the particle density, the wind's strength and speed and the glow
// brightness, and shows the particles alive, spawns per second and what
// the effects update costs each frame. G still switches High and Low
// (which resets these settings to that level's values).
//
// Stage 11: a second panel (right) triggers every effect to look at: each
// spell cast for real by our Spiritcaller (followers are added so every
// tier is awake, and mana filled), Emberthrowers standing in their fire,
// an Emberthrower battle, and the one-off effects (fireball impact, Spirit
// Bolt blast, Sky Spear strike, splash, death puff, conversions). Day and
// night, three zooms, and the engine's readout: particles alive, trails,
// ground marks, lights offered and real, update cost and draw calls.

import * as THREE from 'three';
import { PLANET_RADIUS, type PlanetView } from './planetMesh';
import { FAMILIES, type EntityView } from './entityView';
import type { BuildingFx, FxSettings } from './buildingFx';
import { BUILDING_INFO } from './buildTool';
import { FxSpellPanel } from './fx/fxPanel';

/** One burn, start to end, then again (seconds). */
const BURN_S = 9;
const ID_BASE = -5000;

export class FxDebug {
  private panel: HTMLDivElement;
  private readout: HTMLDivElement;
  private inputs: { key: keyof FxSettings; el: HTMLInputElement }[] = [];
  private centre = new THREE.Vector3();
  private across = new THREE.Vector3();
  private down = new THREE.Vector3();
  private labels: HTMLDivElement[] = [];
  /** Stage 11: every other effect, on a second panel. */
  readonly effects: FxSpellPanel;

  constructor(parent: HTMLElement, private fx: BuildingFx) {
    this.effects = new FxSpellPanel(parent);
    this.panel = document.createElement('div');
    Object.assign(this.panel.style, {
      position: 'fixed', top: '8px', left: '8px', width: '250px', padding: '8px 10px', zIndex: '12',
      background: 'rgba(4, 8, 16, 0.82)', border: '1px solid rgba(120, 220, 210, 0.35)', borderRadius: '8px',
      font: '12px/1.5 ui-monospace, Menlo, Consolas, monospace', color: '#cfeeea',
    } satisfies Partial<CSSStyleDeclaration>);
    this.panel.addEventListener('pointerdown', (e) => e.stopPropagation());
    const title = document.createElement('div');
    title.textContent = '?debug=fx  building effects';
    title.style.fontWeight = 'bold';
    this.panel.appendChild(title);
    const toggles: (keyof FxSettings)[] = ['fire', 'smoke', 'wind', 'glows', 'life', 'units'];
    for (const key of toggles) {
      const row = document.createElement('label');
      row.style.display = 'block';
      const el = document.createElement('input');
      el.type = 'checkbox';
      el.addEventListener('change', () => { (fx.settings[key] as boolean) = el.checked; });
      row.append(el, ` ${key}`);
      this.panel.appendChild(row);
      this.inputs.push({ key, el });
    }
    const sliders: { key: keyof FxSettings; min: number; max: number; step: number }[] = [
      { key: 'density', min: 0, max: 2, step: 0.05 },
      { key: 'windStrength', min: 0, max: 8, step: 0.1 },
      { key: 'windSpeed', min: 0, max: 3, step: 0.05 },
      { key: 'glow', min: 0, max: 2, step: 0.05 },
    ];
    for (const sl of sliders) {
      const row = document.createElement('label');
      row.style.display = 'block';
      const el = document.createElement('input');
      el.type = 'range';
      el.min = String(sl.min);
      el.max = String(sl.max);
      el.step = String(sl.step);
      el.style.width = '120px';
      el.style.verticalAlign = 'middle';
      const val = document.createElement('span');
      el.addEventListener('input', () => { (fx.settings[sl.key] as number) = Number(el.value); });
      row.append(`${sl.key} `, el, val);
      this.panel.appendChild(row);
      this.inputs.push({ key: sl.key, el });
    }
    this.readout = document.createElement('div');
    this.readout.style.whiteSpace = 'pre';
    this.readout.style.marginTop = '6px';
    this.panel.appendChild(this.readout);
    parent.appendChild(this.panel);
    for (let k = 0; k <= FAMILIES.length; k++) {
      const l = document.createElement('div');
      Object.assign(l.style, {
        position: 'fixed', transform: 'translate(-50%, 4px)', font: '11px ui-monospace, Menlo, monospace', color: '#fff',
        textShadow: '0 1px 2px #000, 0 0 4px #000', pointerEvents: 'none', zIndex: '11', whiteSpace: 'nowrap',
      } satisfies Partial<CSSStyleDeclaration>);
      l.textContent = k < FAMILIES.length ? BUILDING_INFO[k]!.label : 'burning';
      parent.appendChild(l);
      this.labels.push(l);
    }
  }

  /** Picks open, flat ground near `dir` (no trees). Returns where the camera should look. */
  place(dir: THREE.Vector3, view: PlanetView, cell: number, trees: readonly THREE.Vector3[]): THREE.Vector3 {
    const home = dir.clone().normalize();
    const t1 = new THREE.Vector3().crossVectors(home, Math.abs(home.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0)).normalize();
    const t2 = new THREE.Vector3().crossVectors(home, t1);
    const step = cell / PLANET_RADIUS;
    const c = new THREE.Vector3(), p = new THREE.Vector3();
    let best = Infinity;
    for (let k = 0; k < 48; k++) {
      const a = (k / 16) * Math.PI * 2;
      const r = 10 + Math.floor(k / 16) * 6;
      c.copy(home).addScaledVector(t1, Math.cos(a) * r * step).addScaledVector(t2, Math.sin(a) * r * step).normalize();
      let lo = Infinity, hi = -Infinity;
      for (let x = -9; x <= 9; x += 2) {
        for (let y = -6; y <= 6; y += 2) {
          p.copy(c).addScaledVector(t1, x * step).addScaledVector(t2, y * step).normalize();
          const h = view.heightAt(p);
          lo = Math.min(lo, h);
          hi = Math.max(hi, h);
        }
      }
      let inWay = 0;
      for (const t of trees) if (t.distanceTo(c) < 11 * step) inWay++;
      const score = (lo <= 0 ? 1000 : 0) + (hi - lo) + inWay * 2;
      if (score < best) {
        best = score;
        this.centre.copy(c);
      }
    }
    return this.centre.clone();
  }

  draw(view: PlanetView, entities: EntityView, camera: THREE.Camera, time: number, w: number, h: number): void {
    this.effects.update();
    // Keep the panel in step with the settings (G resets them).
    for (const { key, el } of this.inputs) {
      const v = this.fx.settings[key];
      if (typeof v === 'boolean') el.checked = v;
      else if (document.activeElement !== el) el.value = String(v);
      if (typeof v === 'number') (el.nextSibling as HTMLElement).textContent = ` ${v.toFixed(2)}`;
    }
    const st = this.fx.stats;
    this.readout.textContent =
      `particles alive: dust ${st.dust}, glow ${st.glow}\n` +
      `spawned: ${st.spawnedPerS.toFixed(0)} /s\n` +
      `effects update: ${st.ms.toFixed(2)} ms/frame`;

    const right = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0);
    this.across.copy(right).addScaledVector(this.centre, -right.dot(this.centre)).normalize();
    this.down.crossVectors(this.across, this.centre).normalize();
    const cell = entities.cell;
    const step = cell / PLANET_RADIUS;
    const d = new THREE.Vector3(), ndc = new THREE.Vector3();
    const n = FAMILIES.length + 1;
    const gap = 4.4;
    for (let k = 0; k < n; k++) {
      const burning = k === FAMILIES.length;
      const btype = burning ? 0 : k;
      const fam = FAMILIES[btype]!;
      // Two rows: the hut, Spear, Ember and Truthsinger lodges; then the Shade Lodge, the tower and the fire.
      const row = k < 4 ? 0 : 1;
      const col = row === 0 ? k - 1.5 : k - 5;
      d.copy(this.centre)
        .addScaledVector(this.across, col * gap * step)
        .addScaledVector(this.down, (row - 0.5) * 5.2 * step)
        .normalize();
      const burn = burning ? ((time % BURN_S) / BURN_S) : 0;
      const b = entities.drawBuilding(view, ID_BASE - k, d, burn > 0.85 ? fam.charred ?? fam.finished : fam.finished, fam.cells,
        0, 0, camera, time, {
          tribe: 0, shadow: 0.5, char: burning && burn <= 0.85 ? Math.min(1, burn / 0.5) : 0, crossfade: false,
          fx: { btype, stage: burning ? 'burning' : 'finished', lit: true, burn, hurt: 0 },
        });
      ndc.copy(b.pos).project(camera);
      const l = this.labels[k]!;
      l.style.display = ndc.z < 1 ? 'block' : 'none';
      l.style.left = `${(ndc.x * 0.5 + 0.5) * w}px`;
      l.style.top = `${(-ndc.y * 0.5 + 0.5) * h}px`;
    }
  }
}
