// Stage 8 unit effects (visual only, driven by the sim state and events):
// fireballs in flight (a hot core, an ember trail and warm light on the
// ground under them), the burst where they land and the scorch they leave
// (fading over 20 s), short blades thrown from Lookout Towers (stage 9c; were spears), chant rings spreading from each
// Truthsinger, a swirl over the entranced, a burst when a unit changes
// tribe, a puff when a Shade is revealed, and a violet glow while one
// sabotages a building.

import * as THREE from 'three';
import type { MatchState } from '../sim/state';
import type { SimEvent } from '../sim/kin';
import { KIN_CHANTING, KIN_SABOTAGE } from '../sim/kin';
import { KIND_KIN, KIND_LODGE } from '../sim/entities';
import { MISSILE_FIREBALL } from '../sim/combat';
import { CHANT_RANGE, FIREBALL_FLIGHT_TICKS, SPEAR_FLIGHT_TICKS } from '../sim/units';
import { HEIGHT_SCALE, PLANET_RADIUS, type PlanetView } from './planetMesh';
import { type EntityView, positionDir } from './entityView';
import type { DustPuffs } from './sculptTool';
import type { FloatingText } from './floatText';
import type { SpellFx } from './spellFx';
import { TRIBE_RGB, DECAL_CHANT, DECAL_FIRELIGHT, DECAL_SABOTAGE, DECAL_SCORCH } from './spriteBatch';

/** A scorch mark lasts this long (seconds), fading all the way. */
export const SCORCH_S = 20;
/** Seconds per chant ring (one per beat of the chant). */
export const CHANT_BEAT_S = 0.9;

const CORE = new THREE.Color(1.0, 0.92, 0.6);
const FLAME = new THREE.Color(1.0, 0.45, 0.1);
const EMBER = new THREE.Color(1.0, 0.3, 0.05);
const SWIRL = new THREE.Color(1.0, 0.85, 0.45);
/** A fireball in flight: dimmer than the burst, as the glows add up. */
const FLY_CORE = new THREE.Color(0.85, 0.55, 0.2);
const FLY_FLAME = new THREE.Color(0.75, 0.25, 0.04);
const VIOLET = new THREE.Color(0.62, 0.3, 1.0);
const SPEAR = new THREE.Color(0.95, 0.9, 0.8);
/** Stage 9c: the tower's thrown blade, cool steel with a bright edge. */
const BLADE = new THREE.Color(0.7, 0.8, 0.95);
const BLADE_EDGE = new THREE.Color(1.0, 0.98, 0.9);
/** Turns the blade makes in its flight. */
const BLADE_TURNS = 3;
const ZERO = new THREE.Vector3();

export class UnitFx {
  private scorch: { pos: THREE.Vector3; age: number; r: number }[] = [];
  /** Counters for the effects readout. */
  fireballs = 0;

  constructor(
    private host: () => { match: MatchState; view: PlanetView; entities: EntityView },
    private spell: SpellFx,
    private dust: DustPuffs,
    private floats: FloatingText,
  ) {}

  clear(): void {
    this.scorch = [];
  }

  private nodePos(u: number, lift = 0, out = new THREE.Vector3()): THREE.Vector3 {
    const { match, view } = this.host();
    const n = match.planet.n;
    const g = match.graph.g0[u]!;
    const face = Math.floor(g / (n * n));
    const rem = g - face * n * n;
    const j = Math.floor(rem / n);
    positionDir(n, face, (rem - j * n) * 65536, j * 65536, out);
    const h = Math.max(0, view.heightAt(out));
    return out.multiplyScalar(PLANET_RADIUS + h * HEIGHT_SCALE + lift);
  }

  private unitPos(id: number, lift = 0): THREE.Vector3 | null {
    const { match, view, entities } = this.host();
    const e = match.entities.byId.get(id);
    if (!e) return null;
    const p = entities.worldPos(match, view, e, 1);
    return p.addScaledVector(p.clone().normalize(), lift);
  }

  onEvent(ev: SimEvent): void {
    const { match, entities } = this.host();
    const cell = entities.cell;
    const glow = this.spell.glow;
    switch (ev.type) {
      case 'throw':
        if (ev.kind === MISSILE_FIREBALL) this.fireballs++;
        break;
      case 'missileHit': {
        const p = this.nodePos(ev.node, cell * 0.15);
        const up = p.clone().normalize();
        if (ev.kind === MISSILE_FIREBALL) {
          // The burst: a flash, flames thrown out, embers and smoke, and a scorch left behind.
          glow.spawn(p, ZERO, CORE, cell * 1.1, 0.16);
          glow.spawn(p, ZERO, FLAME, cell * 1.8, 0.3);
          glow.burst(p, up, 26, FLAME, cell * 1.6, 0.18, 0.5);
          glow.burst(p, up, 12, EMBER, cell * 2.2, 0.08, 0.9);
          this.dust.burst(p, up, 6, 0, 0.8);
          this.scorch.push({ pos: this.nodePos(ev.node, 0), age: 0, r: cell * (ev.hit ? 0.55 : 0.7) });
          if (this.scorch.length > 120) this.scorch.shift();
        } else {
          this.dust.burst(p, up, 4, 0, 0.6);
          if (ev.hit) glow.spawn(p, ZERO, SPEAR, cell * 0.4, 0.1);
        }
        break;
      }
      case 'treeBurn': {
        const p = this.nodePos(ev.node, cell * 0.8);
        glow.burst(p, p, 10, EMBER, cell * 0.8, 0.08, 1.2);
        break;
      }
      case 'sabotage': {
        // The building takes light.
        const l = match.entities.byId.get(ev.lodge);
        const p = l ? entities.worldPos(match, this.host().view, l, 1) : this.nodePos(ev.node);
        const up = p.clone().normalize();
        p.addScaledVector(up, cell * 0.5);
        glow.burst(p, up, 20, VIOLET, cell * 1.2, 0.14, 0.7);
        glow.burst(p, up, 18, FLAME, cell * 1.4, 0.14, 0.7);
        this.floats.spawn(p.clone().addScaledVector(up, cell * 0.6), 'sabotaged!');
        break;
      }
      case 'revealed': {
        // A Shade caught out: a puff of dark dust.
        const p = this.unitPos(ev.unit, cell * 0.25);
        if (p) this.dust.burst(p, p, 10, 0, 0.9);
        break;
      }
      case 'hushed': {
        // Only for your own singers: the enemy's chants breaking off is noise.
        const who = match.entities.byId.get(ev.unit);
        if (!who || who.kind !== KIND_KIN || who.tribe !== 0) break;
        const p = this.unitPos(ev.unit, cell * 0.8);
        if (p) this.floats.spawn(p, 'hushed');
        break;
      }
      case 'converted': {
        if (!ev.chant) break; // (a Wanderer joining has its own sparkle: spellFx)
        const p = this.unitPos(ev.unit, cell * 0.35);
        if (!p) break;
        const rgb = TRIBE_RGB[ev.tribe] ?? [255, 255, 255];
        const c = new THREE.Color(rgb[0] / 255, rgb[1] / 255, rgb[2] / 255);
        glow.burst(p, p, 30, c, cell * 1.1, 0.2, 0.9);
        glow.burst(p, p, 14, SWIRL, cell * 0.8, 0.14, 0.7);
        this.floats.spawn(p.clone().addScaledVector(p.clone().normalize(), cell * 0.5), 'converted!');
        break;
      }
      case 'towerIn': case 'towerOut': case 'stepBack': {
        const p = this.unitPos(ev.unit);
        if (p) this.dust.burst(p, p, 4, 0, 0.6);
        break;
      }
    }
  }

  /** Fireballs, rings, swirls and glows for this frame. Call between EntityView.update and finish. */
  update(dt: number, alpha: number, time: number): void {
    const { match, view, entities } = this.host();
    const cell = entities.cell;
    const glow = this.spell.glow;
    // Glows that last one frame are only made while time runs: paused, the
    // last frame's stay put (they don't age), and new ones would pile up.
    const live = dt > 0;
    // Missiles in the air: an arc from the thrower to where the target stood.
    for (const ms of match.missiles) {
      const flight = ms.kind === MISSILE_FIREBALL ? FIREBALL_FLIGHT_TICKS : SPEAR_FLIGHT_TICKS;
      const t = Math.min(1, Math.max(0, (flight - ms.timer + alpha) / flight));
      const a = this.nodePos(ms.from, cell * 0.7);
      const b = this.nodePos(ms.node, cell * 0.2);
      const p = a.lerp(b, t);
      const up = p.clone().normalize();
      p.addScaledVector(up, Math.sin(Math.PI * t) * cell * (ms.kind === MISSILE_FIREBALL ? 0.9 : 0.5));
      if (ms.kind === MISSILE_FIREBALL) {
        if (live) {
          glow.spawn(p, ZERO, FLY_CORE, cell * 0.3, dt + 0.02);
          glow.spawn(p, ZERO, FLY_FLAME, cell * 0.65, dt + 0.02);
        }
        if (dt > 0 && Math.random() < 0.95) {
          const v = new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(cell * 0.4);
          glow.spawn(p, v, EMBER, 0.12, 0.4, 0.6);
        }
        const g = b.clone().lerp(p, 0.02);
        g.setLength(PLANET_RADIUS + Math.max(0, view.heightAt(up)) * HEIGHT_SCALE);
        entities.decals.add(g, cell * 0.9, DECAL_FIRELIGHT, 0.6);
      } else if (live) {
        // A short blade turning end over end: a streak of small glows along
        // it, spun in the plane of its flight, and a glint on the edge.
        const travel = this.nodePos(ms.node, cell * 0.2).sub(this.nodePos(ms.from, cell * 0.7));
        travel.addScaledVector(up, -travel.dot(up));
        if (travel.lengthSq() < 1e-12) travel.set(1, 0, 0).addScaledVector(up, -up.x);
        travel.normalize();
        const spin = t * BLADE_TURNS * Math.PI * 2;
        const along = travel.multiplyScalar(Math.cos(spin)).addScaledVector(up, Math.sin(spin));
        const half = cell * 0.16;
        for (let k = -1; k <= 1; k++) {
          glow.spawn(p.clone().addScaledVector(along, half * k), ZERO, BLADE, cell * 0.07, dt + 0.02);
        }
        if (Math.abs(Math.sin(spin)) > 0.85) glow.spawn(p.clone().addScaledVector(along, half), ZERO, BLADE_EDGE, cell * 0.12, dt + 0.02);
      }
    }
    // Scorch marks fade over SCORCH_S.
    this.scorch = this.scorch.filter((s) => {
      s.age += dt;
      if (s.age >= SCORCH_S) return false;
      entities.decals.add(s.pos, s.r, DECAL_SCORCH, 1 - s.age / SCORCH_S);
      return true;
    });
    // Chanting singers, the entranced, and Shades at work.
    const chantR = CHANT_RANGE * cell;
    for (const e of match.entities.list) {
      if (e.kind !== KIND_KIN || e.dead) continue;
      if (e.hidden && e.tribe !== entities.localTribe) continue;
      if (e.state === KIN_CHANTING) {
        const ph = ((time + e.id * 0.37) / CHANT_BEAT_S) % 1;
        const p = entities.worldPos(match, view, e, alpha);
        entities.decals.add(p, chantR * (0.15 + 0.85 * ph), DECAL_CHANT, (1 - ph) * 0.9);
      }
      if (e.trance > 0) {
        // A slow swirl of gold over the head.
        const p = entities.worldPos(match, view, e, alpha);
        const up = p.clone().normalize();
        const t1 = new THREE.Vector3().crossVectors(up, Math.abs(up.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0)).normalize();
        const t2 = new THREE.Vector3().crossVectors(up, t1);
        for (let k = 0; k < 3; k++) {
          const a = time * 4 + (k * Math.PI * 2) / 3 + e.id;
          const q = p.clone().addScaledVector(up, cell * 0.62).addScaledVector(t1, Math.cos(a) * cell * 0.16)
            .addScaledVector(t2, Math.sin(a) * cell * 0.16);
          if (live) glow.spawn(q, ZERO, SWIRL, cell * 0.09, dt + 0.02);
        }
      }
      if (e.state === KIN_SABOTAGE) {
        const l = match.entities.byId.get(e.target);
        if (l && l.kind === KIND_LODGE) {
          // At the wall the Shade kneels by: from it, a little way toward the building.
          const at = entities.worldPos(match, view, e, 1);
          const p = at.clone().lerp(entities.worldPos(match, view, l, 1), 0.3).setLength(at.length());
          const pulse = 0.6 + 0.4 * Math.sin(time * 6 + e.id);
          entities.decals.add(p, cell * 1.4, DECAL_SABOTAGE, pulse);
          if (dt > 0 && Math.random() < dt * 8) {
            const up = p.clone().normalize();
            glow.spawn(p.clone().addScaledVector(up, cell * 0.2), up.multiplyScalar(cell * 0.4), EMBER, 0.1, 0.8);
          }
        }
      }
    }
  }
}
