// ?debug=anims (stage 5e): every unit's animation sheets playing side by
// side on open ground near the village, one row per unit: idle loop, walk
// (on the spot, as if covering ground), action, and death (played once,
// held, faded, then again). The Kin's row also has its chop, carry walk and
// prayer. Effects fire on the marked frames as in the game: the build
// strike's chips, the Emberthrower's fireball at the hand, the chant's
// rings of light. Selected units in the game can be made to play their
// action with A.

import * as THREE from 'three';
import { PLANET_RADIUS, type PlanetView } from './planetMesh';
import { ROLE_ART, SHEET_POINTS, strikePoint, TRIBE_MARKER_CELLS, TRIBE_MARKER_CELLS_FAR, TRIBE_MARKER_FAR, TRIBE_MARKER_NEAR, type EntityView } from './entityView';
import { DECAL_TRIBE } from './spriteBatch';
import { TRIBE_COLOURS, UNIT_NAMES } from './names';
import { paletteColour } from './tribePalette';
import {
  type AnimData, deathTime, idleTime, loopTime, prayFrame, ragdollTime, strikeTime, walkTime, periodOf,
  DRINK_DRIP_FRAMES, DRINK_S, DRINK_SCOOP_FRAME, SABOTAGE_SPARK_FRAMES, drinkFrame, sabotageFrame,
} from './anims';
import { emberHandPoints } from './fx/emberHands';
// Stage 11d: the depth strips under each sheet, and the relief turntable (T).
import { DepthStrips, UnitTurntable } from './relief/unitTurntable';
import type { UnitDepth } from './relief/unitDepth';
import type { PackedAtlas } from './spriteAtlas';

/** Stage 9b: how a v5 sheet plays on this page (clips that play once loop with a short hold). */
function showTime(id: string, d: AnimData, time: number): number {
  if (id.endsWith('_attack')) return strikeTime(d, (time / 1.2) % 1);
  if (id.endsWith('_ragdoll')) return ragdollTime(d, time);
  if (id.endsWith('_dance')) return loopTime(d, time);
  if (id.endsWith('_turn')) return Math.min(0.999, ((time / 3.2) % 1.15));
  const hold = id.endsWith('_hurt') ? 1.0 : 1.8;
  return Math.min(0.999, ((time / hold) % 1.35));
}
import {
  ROLE_CALLER, ROLE_EMBER, ROLE_KIN, ROLE_SHADE, ROLE_SPEAR, ROLE_TRUTH, ROLE_WANDERER,
} from '../sim/entities';

/** Rows: a unit's idle, walk, action and death, or (stage 9b) a list of its other v5 sheets. */
const ROLES: { role: number; name: string; sheets?: string[] }[] = [
  { role: ROLE_KIN, name: 'Kin' },
  { role: ROLE_KIN, name: 'Kin (v5)', sheets: ['kin_attack', 'kin_hurt', 'kin_jump', 'kin_ragdoll', 'kin_land', 'kin_dance', 'kin_turn'] },
  { role: ROLE_CALLER, name: 'Spiritcaller' },
  {
    role: ROLE_CALLER, name: 'Spiritcaller (v5)',
    sheets: ['spiritcaller_cast_big', 'spiritcaller_attack', 'spiritcaller_hurt', 'spiritcaller_ragdoll', 'spiritcaller_land',
      'spiritcaller_dance', 'spiritcaller_turn', 'spiritcaller_pray'],
  },
  { role: ROLE_SPEAR, name: UNIT_NAMES[ROLE_SPEAR]! },
  {
    role: ROLE_SPEAR, name: `${UNIT_NAMES[ROLE_SPEAR]} (v5)`,
    sheets: ['spearbearer_hurt', 'spearbearer_ragdoll', 'spearbearer_land', 'spearbearer_dance', 'spearbearer_turn', 'spearbearer_pray'],
  },
  { role: ROLE_EMBER, name: UNIT_NAMES[ROLE_EMBER]! },
  {
    role: ROLE_EMBER, name: `${UNIT_NAMES[ROLE_EMBER]} (v5)`,
    sheets: ['emberthrower_hurt', 'emberthrower_ragdoll', 'emberthrower_land', 'emberthrower_turn', 'emberthrower_pray', 'emberthrower_dance'],
  },
  // Stage 11b: the v5 Truthsinger, Shade and Wanderer (their idle loop, walk, action and death are on the first row).
  { role: ROLE_TRUTH, name: 'Truthsinger' },
  {
    role: ROLE_TRUTH, name: 'Truthsinger (v5)',
    sheets: ['truthsinger_attack', 'truthsinger_hurt', 'truthsinger_ragdoll', 'truthsinger_land', 'truthsinger_dance', 'truthsinger_turn', 'truthsinger_pray'],
  },
  { role: ROLE_SHADE, name: 'Shade' },
  {
    role: ROLE_SHADE, name: 'Shade (v5)',
    sheets: ['shade_attack', 'shade_hurt', 'shade_ragdoll', 'shade_land', 'shade_dance', 'shade_turn', 'shade_pray'],
  },
  { role: ROLE_WANDERER, name: 'Wanderer' },
  { role: ROLE_WANDERER, name: 'Wanderer (v5)', sheets: ['wanderer_ragdoll', 'wanderer_land'] },
];
/** Stage 11b: seconds one sabotage plays here before it starts again (the game's is 6 s). */
const SABOTAGE_SHOW_S = 6;
const COLUMNS = ['idle', 'walk', 'action', 'death', 'extra 1', 'extra 2', 'extra 3', 'idle: tribe 2', 'idle: tribe 3', 'idle: tribe 4'];
/** Stage 13: the column of the first extra tribe colour (after the Kin's three extras). */
const TRIBE_COL0 = 7;
/** Kin's extra sheets. */
const KIN_EXTRA = ['kin_chop', 'kin_carry_walk', 'kin_pray'];
/** Walking on the spot: body heights of ground "covered" per second. */
const WALK_SPEED = 1.1;
/** A death plays, holds and fades over this long, then starts again. */
const DEATH_CYCLE_S = 4;
const COL_CELLS = 1.45;
const ROW_CELLS = 1.35;

export class AnimsDebug {
  private caption: HTMLDivElement;
  private labels = new Map<string, HTMLDivElement>();
  private centre = new THREE.Vector3();
  private across = new THREE.Vector3();
  private down = new THREE.Vector3();
  private lastSlot = new Map<string, number>();
  private lastRaw = new Map<string, number>();
  /** Stage 11d: the depth strips and the turntable (attachRelief). */
  private strips: DepthStrips | null = null;
  private turntable: UnitTurntable | null = null;
  private reliefTuning: () => { amount: number; lightMix: number } = () => ({ amount: 0.17, lightMix: 0.5 });

  /** Stage 11d: shows each sheet's depth strip under it, and adds the relief turntable (T). */
  attachRelief(packed: PackedAtlas, depth: UnitDepth, tuning: () => { amount: number; lightMix: number }): void {
    this.strips = new DepthStrips(this.parent, depth);
    const roles = Object.entries(ROLE_ART).map(([role, art]) => ({
      name: UNIT_NAMES[Number(role)] ?? art.prefix,
      sheets: [art.still, ...[...depth.cells.keys()].filter((id) => id.startsWith(`${art.prefix}_`) && id !== art.still)],
    }));
    this.turntable = new UnitTurntable(this.parent, packed, depth, roles);
    this.reliefTuning = tuning;
    this.caption.textContent += '\nstage 11d: under each sheet its depth strip (white near; the frame shown outlined).  T: the relief turntable (, and . change unit)';
  }

  constructor(private parent: HTMLElement) {
    this.caption = document.createElement('div');
    Object.assign(this.caption.style, {
      position: 'fixed', top: '8px', left: '50%', transform: 'translateX(-50%)', padding: '6px 12px',
      background: 'rgba(4, 8, 16, 0.75)', border: '1px solid rgba(120, 220, 210, 0.35)', borderRadius: '6px',
      font: '12px/1.45 ui-monospace, Menlo, Consolas, monospace', color: '#cfeeea', zIndex: '11', whiteSpace: 'pre',
      pointerEvents: 'none', textAlign: 'center',
    } satisfies Partial<CSSStyleDeclaration>);
    this.caption.textContent =
      `?debug=anims  rows: ${ROLES.map((r) => r.name).join(', ')}\n` +
      `columns: ${COLUMNS.slice(0, 4).join(', ')} (Kin also: chop, carry walk, pray); the (v5) rows: the stage 9b and 9c sheets\n` +
      '"code" = no sheet: the still is posed in code in the game.  In the game, select units and press A to play their action.\n' +
      'stage 13: the last three columns: the idle in the other tribe colours (blue, yellow, green: tribe ids 1 to 3)\n' +
      `tribe markers: strength ${TRIBE_MARKER_NEAR} zoomed in .. ${TRIBE_MARKER_FAR} zoomed out, radius ${TRIBE_MARKER_CELLS} .. ${TRIBE_MARKER_CELLS_FAR} cells (TRIBE_MARKER_* in entityView.ts)`;
    parent.appendChild(this.caption);
  }

  private label(key: string, text: string): HTMLDivElement {
    let l = this.labels.get(key);
    if (!l) {
      l = document.createElement('div');
      Object.assign(l.style, {
        position: 'fixed', transform: 'translate(-50%, 4px)', font: '10px ui-monospace, Menlo, monospace', color: '#fff',
        textShadow: '0 1px 2px #000, 0 0 4px #000', pointerEvents: 'none', zIndex: '11', whiteSpace: 'nowrap',
      } satisfies Partial<CSSStyleDeclaration>);
      this.parent.appendChild(l);
      this.labels.set(key, l);
    }
    l.textContent = text;
    return l;
  }

  /** Picks the flattest open ground near `dir`. Returns where the camera should look. */
  place(dir: THREE.Vector3, view: PlanetView, cell: number, trees: readonly THREE.Vector3[] = []): THREE.Vector3 {
    const home = dir.clone().normalize();
    const t1 = new THREE.Vector3().crossVectors(home, Math.abs(home.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0)).normalize();
    const t2 = new THREE.Vector3().crossVectors(home, t1);
    const step = cell / PLANET_RADIUS;
    const c = new THREE.Vector3(), p = new THREE.Vector3();
    let best = Infinity;
    for (let k = 0; k < 48; k++) {
      const a = (k / 16) * Math.PI * 2;
      const r = 9 + Math.floor(k / 16) * 5;
      c.copy(home).addScaledVector(t1, Math.cos(a) * r * step).addScaledVector(t2, Math.sin(a) * r * step).normalize();
      let lo = Infinity, hi = -Infinity;
      for (let x = -6; x <= 6; x++) {
        for (let y = -7; y <= 7; y++) {
          p.copy(c).addScaledVector(t1, x * step).addScaledVector(t2, y * step).normalize();
          const hgt = view.heightAt(p);
          lo = Math.min(lo, hgt);
          hi = Math.max(hi, hgt);
        }
      }
      // Trees in the way count against a spot.
      let inWay = 0;
      for (const t of trees) if (t.distanceTo(c) < 8 * step) inWay++;
      const score = (lo <= 0 ? 1000 : 0) + (hi - lo) + inWay * 0.5;
      if (score < best) {
        best = score;
        this.centre.copy(c);
      }
    }
    return this.centre.clone();
  }

  draw(view: PlanetView, entities: EntityView, camera: THREE.Camera, time: number, w: number, h: number): void {
    if (this.turntable) {
      const t = this.reliefTuning();
      this.turntable.draw(time, t.lightMix, t.amount);
    }
    const right = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0);
    this.across.copy(right).addScaledVector(this.centre, -right.dot(this.centre)).normalize();
    this.down.crossVectors(this.across, this.centre).normalize();
    const step = entities.cell / PLANET_RADIUS;
    const d = new THREE.Vector3(), ndc = new THREE.Vector3();
    const seen = new Set<string>();
    ROLES.forEach((row, r) => {
      const art = ROLE_ART[row.role]!;
      const cells: { col: number; id: string | null; t: number; opacity?: number; still?: string; slot?: number; tribe?: number }[] = [];
      if (row.sheets) {
        row.sheets.forEach((x, k) => {
          const xd = entities.anims.get(x);
          if (!xd) return;
          if (x.endsWith('_pray')) {
            // Kneel, loop, then the loop again (the out section plays in the game when she stands).
            const f = prayFrame(xd, time % 8, -1);
            cells.push({ col: k, id: x, t: 0, slot: f ?? undefined });
            return;
          }
          cells.push({ col: k, id: x, t: showTime(x, xd, time) });
        });
      } else {
      const idle = `${art.prefix}_idle_loop`;
      const id = entities.anims.get(idle);
      cells.push(id ? { col: 0, id: idle, t: idleTime(id, time, 0, 1) } : { col: 0, id: null, t: 0, still: art.still });
      const walkId = art.walk;
      const wd = walkId ? entities.anims.get(walkId) : undefined;
      cells.push(wd && walkId ? { col: 1, id: walkId, t: walkTime(wd, time * WALK_SPEED) } : { col: 1, id: null, t: 0, still: art.still });
      const ad = entities.anims.get(art.action);
      if (ad && art.action === 'shade_sabotage') {
        // Stage 11b: kneeling and working at the wall, as in the game, over and over.
        cells.push({ col: 2, id: art.action, t: 0, slot: sabotageFrame(ad, time % SABOTAGE_SHOW_S).index });
      } else if (ad && art.action === 'wanderer_drink') {
        // Stage 11b: crouch, scoop and drink, stand (4 s), and a second's pause.
        cells.push({ col: 2, id: art.action, t: 0, slot: drinkFrame(ad, time % (DRINK_S + 1), DRINK_S).index });
      } else if (ad && art.action !== walkId) {
        const t = art.actionMode === 'strike' ? strikeTime(ad, loopTime(ad, time)) : loopTime(ad, time);
        cells.push({ col: 2, id: art.action, t });
      }
      const die = `${art.prefix}_die`;
      const dd = entities.anims.get(die);
      if (dd) {
        const k = time % DEATH_CYCLE_S;
        const playFor = periodOf(dd);
        const opacity = k < playFor + 1.2 ? 1 : Math.max(0, 1 - (k - playFor - 1.2) / 0.8);
        cells.push({ col: 3, id: die, t: deathTime(dd, k), opacity });
      }
      // Stage 13: the idle again in the other tribe colours (tribe ids 1 to 3 of the palette: blue, yellow, green by default).
      if (row.role !== ROLE_WANDERER) {
        for (let tribe = 1; tribe < 4; tribe++) {
          cells.push(id ? { col: TRIBE_COL0 + tribe - 1, id: idle, t: idleTime(id, time, tribe, 1), tribe } : { col: TRIBE_COL0 + tribe - 1, id: null, t: 0, still: art.still, tribe });
        }
      }
      if (row.role === ROLE_KIN) {
        KIN_EXTRA.forEach((x, k) => {
          const xd = entities.anims.get(x);
          if (!xd) return;
          const t = x === 'kin_chop' ? strikeTime(xd, (time / 0.9) % 1) : x === 'kin_carry_walk' ? walkTime(xd, time * WALK_SPEED) : loopTime(xd, time);
          cells.push({ col: 4 + k, id: x, t });
        });
      }
      }
      for (const c of cells) {
        d.copy(this.centre)
          .addScaledVector(this.across, (c.col - 4.4) * COL_CELLS * step)
          .addScaledVector(this.down, (r - (ROLES.length - 1) / 2 - 0.4) * ROW_CELLS * step)
          .normalize();
        let pos: THREE.Vector3;
        let text: string;
        let stripId = c.id ?? c.still ?? 'kin_idle', stripIndex = 0;
        if (c.id) {
          const res = entities.drawSheet(view, d, c.id, c.t, row.role === ROLE_WANDERER ? -1 : c.tribe ?? 0, false, c.opacity ?? 1, c.slot);
          if (!res) continue;
          pos = res.pos;
          text = c.id;
          stripIndex = entities.anims.get(c.id)!.frames[c.slot ?? res.slot]?.index ?? 0;
          // Effects on the marked frames, as in the game.
          const key = `${r}:${c.col}`;
          const last = this.lastSlot.get(key);
          this.lastSlot.set(key, res.slot);
          const f = entities.anims.get(c.id)!.frames[res.slot];
          if (last !== undefined && last !== res.slot && f) {
            if (f.hit && c.id === 'kin_build') entities.buildHits.push(res.at(0.45, 0.12));
            else if (f.hit && c.id === 'kin_chop') entities.chopHits.push(res.at(0.5, 0.35));
            else if (f.hit) {
              entities.strikes.push(res.at(...strikePoint(c.id)));
              if (c.id === 'spearbearer_attack') entities.glints.push(res.at(...SHEET_POINTS.shieldRim));
            }
            if (f.release && c.id === 'emberthrower_throw') entities.releases.push({ pos: res.at(...SHEET_POINTS.emberRelease), facing: 1 });
            if (f.release && c.id === 'spiritcaller_cast') entities.castGlows.push({ pos: res.at(0.3, 0.93), strength: 1 });
            if (f.beat) entities.beats.push(res.at(0, 0.6));
          }
          if (row.role === ROLE_CALLER) entities.castGlows.push({ pos: res.at(0.3, 0.93), strength: 0.25 });
          // Stage 11b: the book's glow, the Shade's spark, the Wanderer's scoop and drips, the dance's embers.
          const raw = entities.anims.get(c.id)!.frames[c.slot ?? -1]?.raw ?? entities.anims.get(c.id)!.frames[res.slot]?.raw ?? 0;
          const fid = -1000 - r * 10 - c.col;
          if (c.id === 'truthsinger_chant') entities.chants.push({ id: fid, pos: res.at(...SHEET_POINTS.chantBook) });
          if (c.id === 'shade_sabotage' && SABOTAGE_SPARK_FRAMES.includes(raw)) {
            entities.sabotageSparks.push({ id: fid, pos: res.at(...SHEET_POINTS.sabotageHands), strength: time % SABOTAGE_SHOW_S > SABOTAGE_SHOW_S - 1 ? 1 : 0.35 });
          }
          if (c.id === 'wanderer_drink') {
            if (raw === DRINK_SCOOP_FRAME && this.lastRaw.get(key) !== raw) entities.scoops.push(res.at(...SHEET_POINTS.drinkScoop));
            if (DRINK_DRIP_FRAMES.includes(raw)) entities.drips.push({ id: fid, pos: res.at(SHEET_POINTS.drinkMouth[0], SHEET_POINTS.drinkMouth[1] - 0.04) });
            this.lastRaw.set(key, raw);
          }
          if (c.id === 'emberthrower_dance') {
            const hp = emberHandPoints(c.id, entities.anims.get(c.id)!.frames[res.slot]?.index ?? 0);
            entities.emberHands.push({ id: fid, sheet: c.id, index: res.slot, height: res.height, opacity: 1, facing: 1, hands: [res.at(...hp[0]), res.at(...hp[1])], ground: pos.clone() });
          }
          if (c.id === 'emberthrower_throw') {
            const g = SHEET_POINTS.emberGather[entities.anims.get(c.id)!.frames[res.slot]?.index ?? -1];
            if (g) entities.emberGlows.push({ pos: res.at(g[0], g[1]), strength: g[2] });
          }
        } else {
          pos = entities.drawStill(view, d, c.still ?? 'kin_idle', c.tribe ?? 0).pos;
          stripId = c.still ?? 'kin_idle';
          text = c.col === 1 ? 'walk: code' : 'idle: still';
        }
        if (row.role !== ROLE_WANDERER) {
          entities.decals.add(pos, entities.cell * entities.markerCells * (row.role === ROLE_CALLER ? 1.25 : 1), DECAL_TRIBE + (c.tribe ?? 0), entities.markerStrength * (c.opacity ?? 1));
        }
        if (c.tribe !== undefined) {
          const name = TRIBE_COLOURS[paletteColour(c.tribe)]!.name.toLowerCase();
          text = `${text.replace(/_idle_loop$/, '')} ${name}`;
        }
        const key = `${r}:${c.col}`;
        seen.add(key);
        ndc.copy(pos).project(camera);
        const l = this.label(key, text);
        l.style.display = ndc.z < 1 ? 'block' : 'none';
        l.style.left = `${(ndc.x * 0.5 + 0.5) * w}px`;
        l.style.top = `${(-ndc.y * 0.5 + 0.5) * h}px`;
        this.strips?.show(key, stripId, stripIndex, (ndc.x * 0.5 + 0.5) * w, (-ndc.y * 0.5 + 0.5) * h, ndc.z < 1 && !this.turntable?.on);
      }
    });
    for (const [k, l] of this.labels) if (!seen.has(k)) l.style.display = 'none';
    this.strips?.hideExcept(seen);
  }
}
