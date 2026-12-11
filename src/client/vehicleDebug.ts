// Stage 11b: canoes and balloons on the debug pages, before the sim makes
// any. Fake vehicles (and fake Kin aboard them) are handed to VehicleView as
// `extras`: they are drawn and given effects exactly like the match's, but
// they never enter the sim. Each one plays a scene on a loop, driven by page
// time: a loaded canoe bobbing, one paddling round in a circle (wake and
// splashes), an empty one rocking, one sinking; a balloon cruising round
// (sway, burner), one lowering to unload and climbing again, one falling.
//
// ?debug=anims shows them all (the "vehicles" panel looks at them and swaps
// the tribe); ?debug=fx plays one at a time from its "vehicles" row (wake,
// burner, sinking, crash). window.spirit.vehicleDebug drives both, and the
// screenshot script too.

import * as THREE from 'three';
import type { MatchState } from '../sim/state';
import { bfs } from '../sim/graph';
import { KIN_ABOARD } from '../sim/kin';
import {
  KIND_BALLOON, KIND_CANOE, KIND_KIN, ROLE_EMBER, ROLE_KIN, ROLE_SPEAR, ROLE_TRUTH,
  VEH_IDLE, VEH_MOVING, VEH_UNLOADING, VEH_WRECKED, type Kin, type Vehicle,
} from '../sim/entities';
import { TICK_RATE } from '../sim/state';
import type { PlanetView } from './planetMesh';
import type { VehicleView } from './vehicleView';
import { BALLOON_ALT_FULL, BALLOON_FALL_TICKS, BALLOON_LOWER_TICKS, CANOE_MAX_HP, CANOE_SINK_TICKS, BALLOON_MAX_HP } from './vehicleLook';
import { isWater } from './vehicleUi';

/** The scenes (`all` on the anims page; one at a time on the fx page). */
export type VehicleScene = 'bob' | 'paddle' | 'rock' | 'sink' | 'cruise' | 'lower' | 'fall';
export const VEHICLE_SCENES: VehicleScene[] = ['bob', 'paddle', 'rock', 'sink', 'cruise', 'lower', 'fall'];

const FX = 65536;
const ROLES = [ROLE_KIN, ROLE_SPEAR, ROLE_EMBER, ROLE_TRUTH, ROLE_KIN, ROLE_SPEAR];

interface Spot { face: number; i: number; j: number; node: number }

interface Fake {
  scene: VehicleScene;
  v: Vehicle;
  /** Where it sits (grid), and when its loop started (page seconds). */
  at: Spot;
  di: number;
  dj: number;
  t0: number;
  seats: number;
}

export class VehicleDebug {
  private fakes: Fake[] = [];
  private kin = new Map<number, Kin>();
  private nextId = 9_000_000;
  private water: Spot | null = null;
  private land: Spot | null = null;
  tribe = 0;
  /** Scenes playing (all of them on the anims page). */
  private playing = new Set<VehicleScene>();
  private now = 0;
  /** Page time the loops are held at (freeze), or null. */
  private hold: number | null = null;

  constructor(private view: VehicleView) {
    view.extras = { vehicles: [], kin: this.kin };
  }

  /** Starts (or restarts) scenes; `only` drops the others first (the fx page). */
  play(match: MatchState, scenes: VehicleScene[], only = false): void {
    if (only) this.playing.clear();
    for (const s of scenes) this.playing.add(s);
    this.build(match);
  }

  /** Swaps every fake to the other tribe (both tribe colours). */
  swapTribe(match: MatchState): void {
    this.tribe = 1 - this.tribe;
    this.build(match);
  }

  /** Where the canoes or the balloons are (to look at). */
  focus(match: MatchState, view: PlanetView, kind: 'water' | 'land'): THREE.Vector3 | null {
    const s = kind === 'water' ? this.water : this.land;
    void match;
    return s ? view.dirOf(s).clone() : null;
  }

  /** A small panel (the anims page): look at the canoes or the balloons, swap the tribe. */
  addPanel(parent: HTMLElement, host: () => { match: MatchState; view: PlanetView }, look: (d: THREE.Vector3) => void): void {
    const p = document.createElement('div');
    Object.assign(p.style, {
      position: 'fixed', left: '8px', bottom: '8px', padding: '6px 8px', zIndex: '12',
      background: 'rgba(4, 8, 16, 0.82)', border: '1px solid rgba(255, 170, 90, 0.4)', borderRadius: '8px',
      font: '12px/1.5 ui-monospace, Menlo, Consolas, monospace', color: '#f3e2cf',
    } satisfies Partial<CSSStyleDeclaration>);
    p.addEventListener('pointerdown', (e) => e.stopPropagation());
    p.append('vehicles (stage 11b) ');
    const button = (name: string, fn: () => void) => {
      const b = document.createElement('button');
      b.textContent = name;
      b.dataset.veh = name;
      Object.assign(b.style, { margin: '2px', font: 'inherit', fontSize: '11px', padding: '1px 5px', cursor: 'pointer' });
      b.addEventListener('click', fn);
      p.appendChild(b);
    };
    button('canoes', () => { const { match, view } = host(); const d = this.focus(match, view, 'water'); if (d) look(d); });
    button('balloons', () => { const { match, view } = host(); const d = this.focus(match, view, 'land'); if (d) look(d); });
    button('tribe', () => this.swapTribe(host().match));
    parent.appendChild(p);
  }

  /** Screenshots: jump every loop to `s` seconds in. */
  seek(s: number): void {
    for (const f of this.fakes) f.t0 = (this.hold ?? this.now) - s;
  }

  /** Screenshots: stop (or restart) the loops' clock where it is. */
  freeze(on: boolean): void {
    if (on && this.hold === null) this.hold = this.now;
    else if (!on && this.hold !== null) {
      for (const f of this.fakes) f.t0 += this.now - this.hold;
      this.hold = null;
    }
  }

  /** The fake with this scene (for the screenshot script). */
  vehicle(scene: VehicleScene): Vehicle | null {
    return this.fakes.find((f) => f.scene === scene)?.v ?? null;
  }

  private findSpots(match: MatchState): void {
    if (this.water && this.land) return;
    const g = match.graph;
    const home = match.tribes[0]?.homeNode ?? 0;
    // All water within `r` steps (its own search: bfs below is not re-entrant).
    const open = (u: number, r: number) => {
      const seen = new Set([u]);
      let ring = [u];
      for (let d = 0; d < r; d++) {
        const next: number[] = [];
        for (const a of ring) {
          for (let k = 0; k < g.count[a]!; k++) {
            const b = g.nbr[a * 8 + k]!;
            if (seen.has(b)) continue;
            if (!isWater(match, b)) return false;
            seen.add(b);
            next.push(b);
          }
        }
        ring = next;
      }
      return true;
    };
    // Open water (four steps of water all round) for the canoes, nearest our village.
    bfs(g, home, 80, (u) => {
      if (!this.water && isWater(match, u) && open(u, 7)) this.water = this.spot(match, u);
      if (!this.land && !isWater(match, u) && !match.blocked[u]) {
        // Land a little way out from the centre, for the balloons.
        const s = this.spot(match, u);
        const h = this.spot(match, home);
        if (s.face === h.face && Math.hypot(s.i - h.i, s.j - h.j) > 6) this.land = s;
      }
      return !(this.water && this.land);
    });
    if (!this.land) this.land = this.spot(match, home);
  }

  private spot(match: MatchState, u: number): Spot {
    const n = match.planet.n;
    const g0 = match.graph.g0[u]!;
    const face = Math.floor(g0 / (n * n));
    const rem = g0 - face * n * n;
    return { face, i: rem % n, j: Math.floor(rem / n), node: u };
  }

  /** (Re)makes the fakes for the scenes playing. */
  private build(match: MatchState): void {
    this.findSpots(match);
    this.fakes = [];
    this.kin.clear();
    const model = match.entities.list.find((e) => e.kind === KIND_KIN) as Kin | undefined;
    const order: VehicleScene[] = VEHICLE_SCENES.filter((s) => this.playing.has(s));
    // Canoes in a row across the water, balloons across the land.
    const canoes: VehicleScene[] = order.filter((s) => s === 'bob' || s === 'paddle' || s === 'rock' || s === 'sink');
    const balloons = order.filter((s) => !canoes.includes(s));
    const place = (list: VehicleScene[], base: Spot | null, kind: number) => {
      if (!base) return;
      list.forEach((scene, k) => {
        const di = (k - (list.length - 1) / 2) * (kind === KIND_CANOE ? 4 : 6);
        const dj = kind === KIND_CANOE ? (k % 2) * 1.2 : (k % 2) * 2;
        const seats = scene === 'rock' ? 0 : kind === KIND_CANOE ? (scene === 'paddle' ? 6 : 4) : 3;
        const v: Vehicle = {
          id: this.nextId++, kind: kind as typeof KIND_CANOE, face: base.face, x: 0, y: 0, node: base.node, dead: 0,
          tribe: this.tribe, hp: kind === KIND_CANOE ? CANOE_MAX_HP : BALLOON_MAX_HP, passengers: [],
          state: VEH_IDLE, timer: 0, home: -1, path: [], pathIdx: 0, dirX: 0, dirY: 0,
          goal: -1, pathPending: 0, atNode: -1, drop: [], alt: kind === KIND_CANOE ? 0 : BALLOON_ALT_FULL, hitBy: -1,
        };
        for (let s = 0; s < seats && model; s++) {
          const kk = structuredClone(model);
          kk.id = this.nextId++;
          kk.tribe = this.tribe;
          kk.role = ROLES[s % ROLES.length]!;
          kk.state = KIN_ABOARD;
          kk.vehicle = v.id;
          kk.dead = 0;
          this.kin.set(kk.id, kk);
          v.passengers.push(kk.id);
        }
        this.fakes.push({ scene, v, at: base, di, dj, t0: this.now, seats });
      });
    };
    place(canoes, this.water, KIND_CANOE);
    place(balloons, this.land, KIND_BALLOON);
    this.view.extras!.vehicles = this.fakes.map((f) => f.v);
    this.view.reset();
  }

  /** Moves the fakes on (call every frame, before drawing). */
  update(match: MatchState, time: number): void {
    this.now = time;
    if (this.playing.size === 0) return;
    const t = this.hold ?? time;
    for (const f of this.fakes) this.step(f, t - f.t0, match);
    this.view.snapshot(match); // they move every frame: no interpolation between ticks
  }

  private step(f: Fake, s: number, match: MatchState): void {
    const { v, at } = f;
    let ci = at.i + f.di, cj = at.j + f.dj;
    let dx = 0, dy = 0;
    // Tribe swaps reach the passengers too.
    for (const id of v.passengers) { const k = this.kin.get(id); if (k) k.tribe = v.tribe; }
    switch (f.scene) {
      case 'bob': case 'rock':
        v.state = VEH_IDLE; dx = 1; dy = 0.35; // still, at a slant
        break;
      case 'paddle': case 'cruise': {
        // Round a circle (a canoe 2.2 cells out, a balloon 4), about 14 s a turn.
        const r = f.scene === 'paddle' ? 2.2 : 4;
        const a = (s / 14) * Math.PI * 2;
        ci += Math.cos(a) * r; cj += Math.sin(a) * r;
        dx = -Math.sin(a); dy = Math.cos(a);
        v.state = VEH_MOVING;
        break;
      }
      case 'sink': {
        // 3 s afloat, 3 s going down (the sim's 30 ticks), 1.5 s gone.
        const loop = s % 7.5;
        dx = 1; dy = 0.35;
        if (loop < 3) { v.state = VEH_IDLE; v.timer = 0; this.refill(v, f.seats); }
        else if (loop < 6) { v.state = VEH_WRECKED; v.timer = Math.max(0, CANOE_SINK_TICKS - (loop - 3) * TICK_RATE); }
        else { v.state = VEH_WRECKED; v.timer = 0; }
        v.hp = v.state === VEH_WRECKED ? 0 : CANOE_MAX_HP;
        break;
      }
      case 'lower': {
        // 3 s up, 2 s lowering (the sim's 20 ticks), 2.5 s on the ground, then up again.
        const loop = s % 9;
        dx = 1; dy = 0;
        if (loop < 3) { v.state = VEH_IDLE; v.timer = 0; v.alt = BALLOON_ALT_FULL; }
        else if (loop < 5) { v.state = VEH_UNLOADING; v.timer = Math.max(0, BALLOON_LOWER_TICKS - (loop - 3) * TICK_RATE); v.alt = v.timer * BALLOON_ALT_FULL / BALLOON_LOWER_TICKS; }
        else if (loop < 7.5) { v.state = VEH_UNLOADING; v.timer = 0; v.alt = 0; }
        else { v.state = VEH_MOVING; v.timer = 0; v.alt = Math.min(BALLOON_ALT_FULL, (loop - 7.5) * TICK_RATE * 5); }
        break;
      }
      case 'fall': {
        // 3 s cruising, 2.5 s falling (the sim's 25 ticks), 1.5 s gone.
        const loop = s % 7;
        dx = 1; dy = 0.2;
        if (loop < 3) { v.state = VEH_MOVING; v.timer = 0; v.alt = BALLOON_ALT_FULL; this.refill(v, f.seats); }
        else if (loop < 5.5) { v.state = VEH_WRECKED; v.timer = Math.max(0, BALLOON_FALL_TICKS - (loop - 3) * TICK_RATE); v.alt = v.timer * BALLOON_ALT_FULL / BALLOON_FALL_TICKS; }
        else { v.state = VEH_WRECKED; v.timer = 0; v.alt = 0; }
        v.hp = v.state === VEH_WRECKED ? 0 : BALLOON_MAX_HP;
        break;
      }
    }
    const len = Math.hypot(dx, dy) || 1;
    v.dirX = Math.round((dx / len) * FX);
    v.dirY = Math.round((dy / len) * FX);
    v.x = Math.round(ci * FX);
    v.y = Math.round(cj * FX);
    // The nearest node (for fog and the ground under it).
    const n = match.planet.n;
    const i = Math.max(0, Math.min(n - 1, Math.round(ci))), j = Math.max(0, Math.min(n - 1, Math.round(cj)));
    v.node = match.graph.topo.uniqueOf[v.face * n * n + j * n + i] ?? v.node;
  }

  /** Puts the passengers back aboard after a wreck's loop. */
  private refill(v: Vehicle, seats: number): void {
    if (v.passengers.length === seats) return;
    for (const k of this.kin.values()) if (k.vehicle === v.id && !v.passengers.includes(k.id)) v.passengers.push(k.id);
  }
}
