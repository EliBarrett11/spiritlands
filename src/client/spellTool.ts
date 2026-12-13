// Spell targeting (client side only): a spell bar button or its key (Q to P)
// picks a spell. While a spell is picked, a ring shows the Spiritcaller's
// range and the spell's area follows the cursor, both red when the target is
// out of range (she would walk there first) or the mana isn't there.
// Left-click casts (a CastSpell command, stamped INPUT_DELAY ticks ahead like
// every other input); Esc or right-click cancels.

import * as THREE from 'three';
import type { MatchState } from '../sim/state';
import type { CommandPayload } from '../sim/commands';
import { SPELL_BOLT, SPELL_BRIDGE, SPELL_IDS, chargesOf, SPELL_RANGE, BOLT_RADIUS, callerOf, isActive } from '../sim/spirit';
import { SPELLS } from '../sim/spells';
import { FX_ONE } from '../sim/fixed';
import { HEIGHT_SCALE, PLANET_RADIUS, type PlanetView } from './planetMesh';
import type { EntityView } from './entityView';
import { DECAL_MARKER, DECAL_RING } from './spriteBatch';
import { localTribe } from './localTribe'; // stage 13: our tribe online

const RING_POINTS = 96;
const LINE_POINTS = 48;

export class SpellTool {
  /** The picked spell (SPELL_*), or 0. */
  spell = 0;
  readonly ring: THREE.LineLoop;
  readonly line: THREE.Line;
  private ringPos = new Float32Array(RING_POINTS * 3);
  private linePos = new Float32Array(LINE_POINTS * 3);
  private ringMat: THREE.LineBasicMaterial;
  private pointer = new THREE.Vector2(-1, -1);
  private inside = false;
  private down: { x: number; y: number; button: number } | null = null;
  private listeners: (() => void)[] = [];
  /** Where the cursor points on the ground this frame. */
  private target: { face: number; i: number; j: number; point: THREE.Vector3 } | null = null;
  /** Whether the target is in range now (she casts at once) or she must walk first. */
  inRange = false;
  /** Whether the mana covers the spell now. */
  affordable = false;

  constructor(
    dom: HTMLElement,
    private host: () => { match: MatchState; view: PlanetView; entities: EntityView },
    private groundAt: (x: number, y: number) => { face: number; i: number; j: number; point: THREE.Vector3 } | null,
    private issue: (cmd: CommandPayload) => void,
    private spaceHeld: () => boolean,
  ) {
    this.ringMat = new THREE.LineBasicMaterial({ color: 0x7ff5ee, transparent: true, opacity: 0.8, depthTest: false });
    const rg = new THREE.BufferGeometry();
    rg.setAttribute('position', new THREE.BufferAttribute(this.ringPos, 3).setUsage(THREE.DynamicDrawUsage));
    this.ring = new THREE.LineLoop(rg, this.ringMat);
    const lg = new THREE.BufferGeometry();
    lg.setAttribute('position', new THREE.BufferAttribute(this.linePos, 3).setUsage(THREE.DynamicDrawUsage));
    this.line = new THREE.Line(lg, new THREE.LineDashedMaterial({
      color: 0xb8fff4, dashSize: 0.5, gapSize: 0.35, transparent: true, opacity: 0.9, depthTest: false,
    }));
    for (const o of [this.ring, this.line]) {
      o.frustumCulled = false;
      o.renderOrder = 16;
      o.visible = false;
    }
    dom.addEventListener('pointermove', (e) => {
      const r = dom.getBoundingClientRect();
      this.pointer.set(e.clientX - r.left, e.clientY - r.top);
      this.inside = true;
    });
    dom.addEventListener('pointerleave', () => { this.inside = false; });
    dom.addEventListener('pointerdown', (e) => {
      if (!this.spell || this.spaceHeld()) return;
      const r = dom.getBoundingClientRect();
      this.down = { x: e.clientX - r.left, y: e.clientY - r.top, button: e.button };
    });
    window.addEventListener('pointerup', (e) => {
      const d = this.down;
      this.down = null;
      if (!this.spell || !d || d.button !== e.button) return;
      const r = dom.getBoundingClientRect();
      const moved = Math.hypot(e.clientX - r.left - d.x, e.clientY - r.top - d.y);
      if (moved > 6) return; // a drag (turning the view), not a click
      if (e.button === 0) this.cast(e.shiftKey);
      else if (e.button === 2) this.set(0);
    });
  }

  get active(): boolean {
    return this.spell !== 0;
  }

  onChange(fn: () => void): void {
    this.listeners.push(fn);
  }

  set(spell: number): void {
    if (spell === this.spell) return;
    this.spell = spell;
    this.ring.visible = this.line.visible = false;
    for (const fn of this.listeners) fn();
  }

  /** Z / X, or a spell button: picks the spell, or drops it if already picked. */
  toggle(spell: number): void {
    this.set(this.spell === spell ? 0 : spell);
  }

  private cast(keep: boolean): void {
    const t = this.target;
    if (!t) return;
    this.issue({ type: 'CastSpell', spell: SPELL_IDS[this.spell]!, face: t.face, i: t.i, j: t.j });
    if (!keep) this.set(0);
  }

  /** World radius of a range in grid steps, as the sim measures it (typical steps). */
  static rangeWorld(match: MatchState, steps: number): number {
    return ((steps * 4) / 5) * (match.graph.maxStepChord / FX_ONE) * PLANET_RADIUS;
  }

  /** Ring, marker and line for this frame. Call after EntityView.update, before finish. */
  update(alpha: number): void {
    const { match, view, entities } = this.host();
    const tribe = match.tribes[localTribe()];
    const caller = tribe ? callerOf(match, tribe) : null;
    if (!this.spell || !caller || !isActive(caller)) {
      this.ring.visible = this.line.visible = false;
      this.target = null;
      return;
    }
    const cdir = entities.dirOf(match, caller, alpha, new THREE.Vector3());
    const range = SpellTool.rangeWorld(match, SPELL_RANGE[this.spell]!);
    // Range ring around her, following the ground.
    const t1 = new THREE.Vector3().crossVectors(cdir, Math.abs(cdir.y) < 0.9 ? _Y : _X).normalize();
    const t2 = new THREE.Vector3().crossVectors(cdir, t1);
    const ang = range / PLANET_RADIUS;
    const d = new THREE.Vector3();
    for (let k = 0; k < RING_POINTS; k++) {
      const a = (k / RING_POINTS) * Math.PI * 2;
      d.copy(cdir).multiplyScalar(Math.cos(ang))
        .addScaledVector(t1, Math.cos(a) * Math.sin(ang)).addScaledVector(t2, Math.sin(a) * Math.sin(ang)).normalize();
      const r = PLANET_RADIUS + Math.max(0, view.heightAt(d)) * HEIGHT_SCALE + 0.12;
      this.ringPos.set([d.x * r, d.y * r, d.z * r], k * 3);
    }
    this.ring.geometry.getAttribute('position').needsUpdate = true;
    this.ring.visible = true;

    this.target = this.inside ? this.groundAt(this.pointer.x, this.pointer.y) : null;
    this.line.visible = false;
    if (!this.target) return;
    const tdir = this.target.point.clone().normalize();
    this.inRange = cdir.angleTo(tdir) * PLANET_RADIUS <= range;
    this.affordable = chargesOf(tribe!, this.spell) > 0; // stage 12: a stored charge
    const ok = this.inRange && this.affordable;
    this.ringMat.color.setHex(ok ? 0x7ff5ee : 0xff4a3a);
    const gp = entities.groundPos(view, tdir, new THREE.Vector3());
    if (this.spell === SPELL_BOLT) {
      const blast = (BOLT_RADIUS / FX_ONE) * entities.cell;
      entities.decals.add(gp, blast, DECAL_RING, ok ? 1 : 0.55);
      entities.decals.add(gp, entities.cell * 0.5, DECAL_MARKER, 0.9);
    } else if (this.spell !== SPELL_BRIDGE) {
      // The spell's area round the target (Fire Mountain: its cone).
      const r = Math.max(0.6, SPELLS[this.spell]!.radius) * entities.cell;
      entities.decals.add(gp, r, DECAL_RING, ok ? 1 : 0.55);
      entities.decals.add(gp, entities.cell * 0.5, DECAL_MARKER, 0.9);
    } else {
      // The strip she will raise: from her toward the target.
      for (let k = 0; k < LINE_POINTS; k++) {
        const s = k / (LINE_POINTS - 1);
        d.copy(cdir).lerp(tdir, s).normalize();
        const r = PLANET_RADIUS + Math.max(0, view.heightAt(d)) * HEIGHT_SCALE + 0.15;
        this.linePos.set([d.x * r, d.y * r, d.z * r], k * 3);
      }
      this.line.geometry.getAttribute('position').needsUpdate = true;
      this.line.computeLineDistances();
      this.line.visible = true;
      entities.decals.add(gp, entities.cell * 0.6, DECAL_MARKER, 0.9);
    }
  }
}

const _X = new THREE.Vector3(1, 0, 0);
const _Y = new THREE.Vector3(0, 1, 0);
