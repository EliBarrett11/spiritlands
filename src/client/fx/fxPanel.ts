// Stage 11: the ?debug=fx effects panel. Buttons trigger every effect near
// our village so it can be looked at: each spell is cast for real by our
// Spiritcaller (the page adds followers, and stage 12 fills every spell's
// charges), Emberthrowers are set down standing in their fire or sent into
// a battle, and the one-off effects are played from made-up events (client
// only). This is a debug page: it changes the match through the sim's own
// functions and the command queue, as the screenshot scripts do.

import * as THREE from 'three';
import type { MatchState } from '../../sim/state';
import { bfs } from '../../sim/graph';
import { spawnKinAt } from '../../sim/kin';
import { KIND_KIN, ROLE_EMBER, ROLE_KIN, ROLE_SPEAR, ROLE_TRUTH, ROLE_WANDERER } from '../../sim/entities';
import { callerOf, fillCharges } from '../../sim/spirit';
import { SPELLS } from '../../sim/spells';
import { MISSILE_FIREBALL } from '../../sim/combat';
import type { SpellFx } from '../spellFx';
import type { UnitFx } from '../unitFx';
import type { PlanetView } from '../planetMesh';
import type { GlobeCamera } from '../globeCamera';
import type { VehicleDebug, VehicleScene } from '../vehicleDebug'; // stage 11b

/** What the panel needs from the game (window.spirit, the debug handle). */
interface Spirit {
  match: MatchState;
  view: PlanetView;
  queue: { push(c: unknown): void };
  spellFx: SpellFx;
  unitFx: UnitFx;
  controls: GlobeCamera;
  renderer: THREE.WebGLRenderer;
  quality: 'high' | 'low';
  setQuality(q: 'high' | 'low'): void;
  setSunsetAt(dir: THREE.Vector3, height?: number): void;
  vehicleDebug?: VehicleDebug | null; // stage 11b
}

const spirit = (): Spirit | null => (window as unknown as { spirit?: Spirit }).spirit ?? null;

export class FxSpellPanel {
  private panel: HTMLDivElement;
  private readout: HTMLDivElement;
  private grown = false;
  private target = -1;
  private night = false;

  constructor(parent: HTMLElement) {
    this.panel = document.createElement('div');
    Object.assign(this.panel.style, {
      position: 'fixed', top: '8px', right: '8px', width: '270px', padding: '8px 10px', zIndex: '12',
      background: 'rgba(4, 8, 16, 0.82)', border: '1px solid rgba(255, 170, 90, 0.4)', borderRadius: '8px',
      font: '12px/1.5 ui-monospace, Menlo, Consolas, monospace', color: '#f3e2cf',
    } satisfies Partial<CSSStyleDeclaration>);
    this.panel.addEventListener('pointerdown', (e) => e.stopPropagation());
    const title = document.createElement('div');
    title.textContent = 'stage 11-12 effects';
    title.style.fontWeight = 'bold';
    this.panel.appendChild(title);
    const row = (label: string, buttons: [string, () => void][]) => {
      const r = document.createElement('div');
      r.style.margin = '4px 0';
      const l = document.createElement('div');
      l.textContent = label;
      l.style.opacity = '0.7';
      r.appendChild(l);
      for (const [name, fn] of buttons) {
        const b = document.createElement('button');
        b.textContent = name;
        b.dataset.fx = name;
        Object.assign(b.style, { margin: '2px', font: 'inherit', fontSize: '11px', padding: '1px 5px', cursor: 'pointer' });
        b.addEventListener('click', () => fn());
        r.appendChild(b);
      }
      this.panel.appendChild(r);
    };
    row('spells (cast for real)', SPELLS.slice(1).map((sp, k) => [sp.name, () => this.cast(k + 1)]));
    // Stage 12: people for the new spells to work on, round the target.
    row('stage 12 (then cast)', [
      ['wanderers', () => this.people(-1, ROLE_WANDERER, 6, 2)],
      ['enemies', () => this.people(1, ROLE_KIN, 7, 2)],
      ['enemies far', () => this.people(1, ROLE_KIN, 6, 6)],
      ['our squad', () => this.people(0, ROLE_SPEAR, 6, 1)],
    ]);
    row('units', [
      ['ember squad', () => this.squad()],
      ['ember battle', () => this.battle()],
      ['truthsingers', () => this.singers()],
    ]);
    row('one-off', [
      ['fireball impact', () => this.event('missileHit')],
      ['bolt blast', () => this.event('boltHit')],
      ['sky strike', () => this.event('skyStrike')],
      ['splash', () => this.event('splash')],
      ['death puff', () => this.event('death')],
      ['conversion', () => this.event('converted')],
      ['chant conversion', () => this.event('chant')],
    ]);
    // Stage 11b: canoes and balloons (fakes drawn beside the match; vehicleDebug.ts).
    row('vehicles (stage 11b)', [
      ['wake', () => this.vehicle('paddle')],
      ['burner', () => this.vehicle('cruise')],
      ['sinking', () => this.vehicle('sink')],
      ['crash', () => this.vehicle('fall')],
    ]);
    row('view', [
      ['day/night', () => this.toggleNight()],
      ['near', () => this.zoom(10)],
      ['mid', () => this.zoom(26)],
      ['far', () => this.zoom(70)],
      ['high/low', () => { const S = spirit(); if (S) S.setQuality(S.quality === 'high' ? 'low' : 'high'); }],
    ]);
    this.readout = document.createElement('div');
    this.readout.style.whiteSpace = 'pre';
    this.readout.style.marginTop = '6px';
    this.panel.appendChild(this.readout);
    parent.appendChild(this.panel);
  }

  /** A clear spot of land `a`..`z` steps from our Spiritcaller. */
  private spot(a: number, z: number): number {
    const S = spirit();
    if (!S) return -1;
    const m = S.match;
    const c = callerOf(m, m.tribes[0]!);
    const from = c ? c.node : m.tribes[0]!.homeNode;
    let found = -1;
    bfs(m.graph, from, z, (u, d) => {
      if (m.heights[m.graph.g0[u]!]! <= 0) return false;
      if (found < 0 && d >= a && !m.blocked[u]) found = u;
      return found < 0;
    });
    return found;
  }

  private loc(u: number): { face: number; i: number; j: number } {
    const m = spirit()!.match;
    const n = m.planet.n;
    const g = m.graph.g0[u]!;
    const face = Math.floor(g / (n * n));
    const rem = g - face * n * n;
    return { face, i: rem % n, j: Math.floor(rem / n) };
  }

  private look(u: number, dist?: number): void {
    const S = spirit();
    if (!S || u < 0) return;
    S.controls.lookAtDirection(S.view.dirOf(this.loc(u)));
    if (dist) S.controls.targetDist = dist;
  }

  /** Stage 11b: plays one vehicle scene on a loop and looks at it. */
  private vehicle(scene: VehicleScene): void {
    const S = spirit();
    const D = S?.vehicleDebug;
    if (!S || !D) return;
    D.play(S.match, [scene], true);
    const d = D.focus(S.match, S.view, scene === 'paddle' || scene === 'sink' ? 'water' : 'land');
    if (d) { S.controls.lookAtDirection(d); S.controls.targetDist = 22; }
  }

  private zoom(d: number): void {
    const S = spirit();
    if (S) S.controls.targetDist = d;
  }

  private toggleNight(): void {
    const S = spirit();
    if (!S || this.target < 0) return;
    this.night = !this.night;
    S.setSunsetAt(S.view.dirOf(this.loc(this.target)).clone().normalize(), this.night ? -0.7 : 0.9);
  }

  /** Every tier awake: followers round home (once). */
  private grow(): void {
    const S = spirit();
    if (!S || this.grown) return;
    const m = S.match;
    const spots: number[] = [];
    bfs(m.graph, m.tribes[0]!.homeNode, 16, (u, d) => {
      if (m.heights[m.graph.g0[u]!]! <= 0) return false;
      if (d >= 5 && !m.blocked[u]) spots.push(u);
      return true;
    });
    for (let k = 0; k < 70 && spots.length > 0; k++) spawnKinAt(m, 0, spots[(k * 2) % spots.length]!, ROLE_KIN);
    this.grown = true;
  }

  private cast(spell: number): void {
    const S = spirit();
    if (!S) return;
    this.grow();
    const m = S.match;
    const u = this.target >= 0 ? this.target : (this.target = this.spot(8, 10));
    if (u < 0) return;
    fillCharges(m.tribes[0]!);
    S.queue.push({ type: 'CastSpell', spell: SPELLS[spell]!.id, ...this.loc(u), tick: m.tick + 2, player: 0 });
    this.look(u, 26);
  }

  /** Stage 12: `n` units of `role` for `tribe` (-1: Wanderers) within `r` steps of the target. */
  private people(tribe: number, role: number, n: number, r: number): void {
    const S = spirit();
    if (!S) return;
    const m = S.match;
    if (tribe >= m.tribes.length) return;
    const u = this.target >= 0 ? this.target : (this.target = this.spot(8, 10));
    const spots: number[] = [];
    bfs(m.graph, u, r, (v, d) => { if (!m.blocked[v] && m.heights[m.graph.g0[v]!]! > 0 && d >= r - 1) spots.push(v); return true; });
    for (let k = 0; k < n && spots.length > 0; k++) spawnKinAt(m, tribe, spots[Math.floor((k * spots.length) / n)]!, role);
    this.look(u, 22);
  }

  private squad(): void {
    const S = spirit();
    if (!S) return;
    const m = S.match;
    const u = this.target >= 0 ? this.target : (this.target = this.spot(8, 10));
    const spots: number[] = [];
    bfs(m.graph, u, 2, (v) => { if (!m.blocked[v] && m.heights[m.graph.g0[v]!]! > 0) spots.push(v); return true; });
    for (let k = 0; k < 6 && k < spots.length; k++) spawnKinAt(m, 0, spots[k * 2 % spots.length]!, ROLE_EMBER);
    this.look(u, 12);
  }

  private battle(): void {
    const S = spirit();
    if (!S) return;
    const m = S.match;
    const u = this.target >= 0 ? this.target : (this.target = this.spot(8, 10));
    const ring: number[] = [];
    bfs(m.graph, u, 7, (v, d) => { if (m.heights[m.graph.g0[v]!]! <= 0) return false; if (d >= 5 && !m.blocked[v]) ring.push(v); return true; });
    const ours: number[] = [], theirs: number[] = [];
    for (let k = 0; k < 24 && k < ring.length; k++) {
      const v = ring[Math.floor((k / 24) * ring.length)]!;
      const side = k < 12 ? 0 : 1;
      if (m.tribes.length < 2 && side === 1) continue;
      const e = spawnKinAt(m, side, v, k % 3 === 2 ? ROLE_SPEAR : ROLE_EMBER);
      (side === 0 ? ours : theirs).push(e.id);
    }
    const at = this.loc(u);
    S.queue.push({ type: 'AttackMove', units: ours, ...at, tick: m.tick + 2, player: 0 });
    if (theirs.length) S.queue.push({ type: 'AttackMove', units: theirs, ...at, tick: m.tick + 2, player: 1 });
    this.look(u, 26);
  }

  private singers(): void {
    const S = spirit();
    if (!S) return;
    const m = S.match;
    const u = this.target >= 0 ? this.target : (this.target = this.spot(8, 10));
    const spots: number[] = [];
    bfs(m.graph, u, 3, (v) => { if (!m.blocked[v] && m.heights[m.graph.g0[v]!]! > 0) spots.push(v); return true; });
    const ours = [0, 1, 2].map((k) => spawnKinAt(m, 0, spots[k]!, ROLE_TRUTH).id);
    if (m.tribes.length > 1) for (let k = 0; k < 3; k++) spawnKinAt(m, 1, spots[spots.length - 1 - k]!, ROLE_KIN);
    S.queue.push({ type: 'AttackMove', units: ours, ...this.loc(spots[spots.length - 1]!), tick: m.tick + 2, player: 0 });
    this.look(u, 14);
  }

  /** One-off effects from made-up events (client only). */
  private event(kind: string): void {
    const S = spirit();
    if (!S) return;
    const m = S.match;
    const u = this.target >= 0 ? this.target : (this.target = this.spot(8, 10));
    if (u < 0) return;
    const fx = S.spellFx, ufx = S.unitFx;
    const kin = m.entities.list.find((e) => e.kind === KIND_KIN && !e.dead && e.tribe === 0 && e.role === ROLE_KIN);
    const send = (ev: unknown) => { fx.onEvent(ev as never); ufx.onEvent(ev as never); };
    switch (kind) {
      case 'missileHit': send({ type: 'missileHit', kind: MISSILE_FIREBALL, node: u, hit: false, tribe: 0 }); break;
      case 'boltHit': send({ type: 'boltHit', node: u }); break;
      case 'skyStrike': send({ type: 'skyStrike', node: u, tribe: 0 }); break;
      case 'splash': {
        // The nearest water.
        let w = -1;
        bfs(m.graph, u, 30, (v) => { if (w < 0 && m.heights[m.graph.g0[v]!]! <= 0) w = v; return w < 0; });
        if (w >= 0) { send({ type: 'splash', node: w }); this.look(w, 14); }
        return;
      }
      case 'death': if (kin) send({ type: 'death', unit: kin.id, role: ROLE_KIN, node: kin.node, tribe: 0, killer: -1 }); break;
      case 'converted': if (kin) send({ type: 'converted', unit: kin.id, tribe: 0, node: kin.node, from: 1, role: ROLE_KIN, by: -1, chant: false }); break;
      case 'chant': if (kin) send({ type: 'converted', unit: kin.id, tribe: 0, node: kin.node, from: 1, role: ROLE_KIN, by: -1, chant: true }); break;
    }
    if (kind === 'death' || kind === 'converted' || kind === 'chant') { if (kin) this.look(kin.node, 10); }
    else this.look(u, 18);
  }

  update(): void {
    const S = spirit();
    if (!S) return;
    const st = S.spellFx.fx.stats;
    // Whole-frame totals (every pass), read for the last frame, then reset.
    S.renderer.info.autoReset = false;
    const info = { ...S.renderer.info.render };
    S.renderer.info.reset();
    this.readout.textContent =
      `quality ${S.quality}\n` +
      `particles: alpha ${st.alpha}, glow ${st.glow}, distort ${st.distort}\n` +
      `spawned ${st.spawnedPerS.toFixed(0)}/s, trails ${st.ribbons} (${st.ribbonVerts} v)\n` +
      `ground marks ${st.marks}, lights ${st.lightsReal}/${st.lightsOffered}\n` +
      `fx cpu ${st.ms.toFixed(2)} ms/frame\n` +
      `draw calls ${info.calls}, tris ${info.triangles}`;
  }
}
