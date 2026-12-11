// Stage 11: the effects system. The particle pools keep to each quality
// level's caps, the light pool lights only the brightest few, the procedural
// textures are sane, and the effects only ever read the sim: a battle and every
// spell played with the effects watching ends in the same exact state as
// without them.
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { FX_QUALITY, FxEngine } from '../../src/client/fx/engine';
import { FX_LIGHT_UNIFORMS, LightPool, MAX_FX_LIGHTS } from '../../src/client/fx/lights';
import { fxClock } from '../../src/client/fx/particles';
import {
  ATLAS_TILES, RAMP_ROWS, RAMP_WIDTH, makeNoise, makeParticleAtlas, makeRamps,
} from '../../src/client/fx/textures';
import { EMBER_HANDS, emberHandPoints, throwHandFire } from '../../src/client/fx/emberHands';
import { SpellFx } from '../../src/client/spellFx';
import { UnitFx } from '../../src/client/unitFx';
import { FxDust } from '../../src/client/fx/dust';
import { HEIGHT_SCALE, PLANET_RADIUS } from '../../src/client/planetMesh';
import { positionDir } from '../../src/client/entityView';
import { checksumState, type MatchState } from '../../src/sim/state';
import { ROLE_CALLER, ROLE_EMBER, ROLE_SPEAR, type Entity } from '../../src/sim/entities';
import { callerOf, SPELL_IDS } from '../../src/sim/spirit';
import { queueEffect } from '../../src/sim/spellbook';
import { placeAtNode } from '../../src/sim/entities';
import { lab, nodeOf, order, put, run, type Lab } from '../sim/unitlab';

const R = PLANET_RADIUS;
const up = new THREE.Vector3(0, 0, 1);

describe('particle pools', () => {
  it('Low keeps fewer particles, lights and passes than High', () => {
    const hi = FX_QUALITY.high, lo = FX_QUALITY.low;
    expect(lo.alphaCap).toBeLessThan(hi.alphaCap);
    expect(lo.glowCap).toBeLessThan(hi.glowCap);
    expect(lo.distortCap).toBe(0);
    expect(lo.lights).toBeLessThan(hi.lights);
    expect(hi.lights).toBeLessThanOrEqual(MAX_FX_LIGHTS);
    expect(lo.density).toBeLessThan(hi.density);
    expect(lo.soft || lo.distort).toBe(false);
  });

  for (const q of ['high', 'low'] as const) {
    it(`never holds more than the ${q} caps, however much is emitted`, () => {
      const fx = new FxEngine(() => R);
      fx.setQuality(q);
      const L = FX_QUALITY[q];
      expect(fx.alpha.max).toBe(L.alphaCap);
      expect(fx.glow.max).toBe(L.glowCap);
      fxClock.uFxTime.value = 10;
      const p = new THREE.Vector3(0, 0, R);
      // Far more than any cap: a big battle's worth of fire for many frames.
      for (let k = 0; k < 400; k++) {
        fx.flames(p, up, 60, 1, 5, 0.5, 1);
        fx.smoke(p, up, 40, 1, 6);
        fx.sparks(p, up, 60, 3);
      }
      expect(fx.alpha.alive()).toBeLessThanOrEqual(L.alphaCap);
      expect(fx.glow.alive()).toBeLessThanOrEqual(L.glowCap);
      expect(fx.glow.alive()).toBeGreaterThan(0);
      // Rates scale with the quality's density.
      const hiN = (() => { fx.setQuality('high'); return fx.n(100); })();
      const loN = (() => { fx.setQuality('low'); return fx.n(100); })();
      expect(loN).toBeLessThan(hiN);
    });
  }
});

describe('light pool', () => {
  it('lights the brightest few for real and fakes the rest', () => {
    const pool = new LightPool();
    pool.max = 4;
    pool.begin();
    const c = new THREE.Color(1, 0.5, 0.2);
    for (let k = 0; k < 20; k++) pool.add(new THREE.Vector3(k * 10, 0, R), c, k === 7 ? 50 : 1, 3);
    const faked: number[] = [];
    pool.end(new THREE.Vector3(0, 0, R), new THREE.Vector3(0, 0, R + 30), (l) => faked.push(l.intensity));
    expect(FX_LIGHT_UNIFORMS.uFxLightCount.value).toBe(4);
    expect(faked.length).toBe(16);
    expect(pool.stats).toEqual({ offered: 20, real: 4 });
    // The very bright one (at x = 70) is lit for real.
    expect(FX_LIGHT_UNIFORMS.uFxLightPos.value.slice(0, 4).some((v) => v.x === 70)).toBe(true);
    expect(faked).not.toContain(50);
  });

  it('joins lights close together into one instead of stacking them', () => {
    const pool = new LightPool();
    pool.max = 8;
    pool.begin();
    const c = new THREE.Color(1, 0.5, 0.2);
    // A squad of twelve hands within a step of each other.
    for (let k = 0; k < 12; k++) pool.add(new THREE.Vector3((k % 4) * 0.3, Math.floor(k / 4) * 0.3, R), c, 1, 5);
    pool.end(new THREE.Vector3(0, 0, R), new THREE.Vector3(0, 0, R + 30), () => {});
    expect(FX_LIGHT_UNIFORMS.uFxLightCount.value).toBe(1);
    const col = FX_LIGHT_UNIFORMS.uFxLightCol.value[0]!;
    // Brighter than one light, far dimmer than twelve.
    expect(col.x).toBeGreaterThan(1);
    expect(col.x).toBeLessThan(6);
  });
});

describe('procedural textures', () => {
  it('makes the atlas, noise and colour ramps at their sizes', () => {
    const atlas = makeParticleAtlas(32);
    expect(atlas.width).toBe(32 * ATLAS_TILES);
    expect(atlas.data.length).toBe(atlas.width * atlas.width * 4);
    // Every tile has something in it and fades to nothing at its edge.
    for (let t = 0; t < ATLAS_TILES * ATLAS_TILES; t++) {
      const x0 = (t % ATLAS_TILES) * 32, y0 = Math.floor(t / ATLAS_TILES) * 32;
      let sum = 0;
      for (let y = 0; y < 32; y++) for (let x = 0; x < 32; x++) sum += atlas.data[((y0 + y) * atlas.width + x0 + x) * 4 + 3]!;
      expect(sum, `tile ${t}`).toBeGreaterThan(0);
      expect(atlas.data[(y0 * atlas.width + x0) * 4 + 3], `tile ${t} corner`).toBeLessThan(40);
    }
    expect(makeNoise(32).length).toBe(32 * 32 * 4);
    const ramps = makeRamps();
    expect(ramps.length).toBe(RAMP_WIDTH * RAMP_ROWS * 4);
    expect(ramps.every((v) => Number.isFinite(v) && v >= 0)).toBe(true);
  });
});

describe('Emberthrower hands', () => {
  it('stay inside the sprite frame, and the throwing hand lends its fire', () => {
    for (const [sheet, frames] of Object.entries(EMBER_HANDS)) {
      frames.forEach((_, i) => {
        for (const [x, y] of emberHandPoints(sheet, i)) {
          // x: across the frame from the feet (half a frame each way); y: up from the feet.
          expect(Math.abs(x), `${sheet} ${i}`).toBeLessThanOrEqual(0.5);
          expect(y).toBeGreaterThanOrEqual(-0.1);
          expect(y).toBeLessThanOrEqual(1);
        }
      });
    }
    // Unknown sheets fall back to the idle anchors.
    expect(emberHandPoints('nope', 3)).toEqual(emberHandPoints('idle', 0));
    expect(throwHandFire(4)).toBe(0);
    expect(throwHandFire(3)).toBeGreaterThan(1);
  });
});

// --- Effects never touch the sim -------------------------------------------

/** Just enough of the planet and entity views for the effects to read. */
function fakeHost(m: MatchState) {
  const n = m.planet.n;
  const view = {
    group: new THREE.Group(),
    heightAt: () => 10,
    dirOf: (u: number, out = new THREE.Vector3()) => {
      const g = m.graph.g0[u]!;
      const face = Math.floor(g / (n * n)), r = g % (n * n);
      return positionDir(n, face, (r % n) * 65536, Math.floor(r / n) * 65536, out).normalize();
    },
  };
  const ground = (dir: THREE.Vector3, out: THREE.Vector3) => out.copy(dir).multiplyScalar(R + 10 * HEIGHT_SCALE);
  const entities = {
    cell: (R * Math.PI) / 2 / (n - 1),
    localTribe: 0,
    get byId() { return m.entities.byId; },
    get list() { return m.entities.list; },
    castGlows: [] as { pos: THREE.Vector3; strength: number }[],
    releases: [] as { pos: THREE.Vector3; facing: number }[],
    emberHands: [],
    // Stage 11b: the new sheets' effect points.
    chants: [], sabotageSparks: [], scoops: [], drips: [],
    decals: { add: () => {} },
    worldPos: (_m: MatchState, _v: unknown, e: Entity, _a: number, out = new THREE.Vector3()) =>
      ground(positionDir(n, e.face, e.x, e.y, out).normalize(), out),
    groundNormal: (_v: unknown, dir: THREE.Vector3, _r: number, out: THREE.Vector3) => out.copy(dir).normalize(),
    dirOf: (_m: MatchState, e: Entity, _a: number, out: THREE.Vector3) => positionDir(n, e.face, e.x, e.y, out).normalize(),
  };
  return { match: m, view, entities } as never;
}

/** An Ember battle with a Spiritcaller casting every spell on it. */
function battle(withFx: boolean): { L: Lab; seen: number; types: Set<string> } {
  const L = lab(5);
  const c = callerOf(L.s, L.s.tribes[0]!)!;
  placeAtNode(L.s.graph, c, nodeOf(L.s, L.face, 25, 15));
  c.timer = 1_000_000;
  const embers: number[] = [];
  for (let k = 0; k < 6; k++) {
    embers.push(put(L, 0, ROLE_EMBER, 20 + k, 20).id);
    put(L, 1, ROLE_SPEAR, 20 + k, 30);
  }
  order(L, 0, { type: 'AttackMove', units: embers, face: L.face, i: 25, j: 30 });
  // Every spell (SPELL_IDS[0] is no spell).
  const spells = SPELL_IDS.map((_, k) => k).slice(1);
  let host = null as unknown, spell: SpellFx | null = null, unit: UnitFx | null = null;
  if (withFx) {
    host = fakeHost(L.s);
    const dust = new FxDust();
    const floats = { spawn: () => {} } as never;
    spell = new SpellFx(() => host as never, dust, floats, new THREE.PerspectiveCamera());
    unit = new UnitFx(() => host as never, spell, dust, floats);
  }
  let seen = 0;
  const types = new Set<string>();
  for (let t = 0; t < 600; t++) {
    if (t % 40 === 5 && spells.length) {
      const s = spells[(t / 40) % spells.length | 0]!;
      if (c.role === ROLE_CALLER && !c.dead) {
        c.spellNode = nodeOf(L.s, L.face, 25, 28);
        queueEffect(L.s, c, s);
      }
    }
    const before = L.events.length;
    run(L, 1);
    if (withFx) {
      for (let k = before; k < L.events.length; k++) {
        types.add(L.events[k]!.type);
        spell!.onEvent(L.events[k]!);
        unit!.onEvent(L.events[k]!);
        seen++;
      }
      for (let f = 0; f < 2; f++) {
        spell!.update(1 / 60, f / 2);
        unit!.update(1 / 60, f / 2, t / 20);
      }
    }
  }
  return { L, seen, types };
}

describe('effects and the sim', () => {
  it('a battle and every spell end the same with or without the effects watching', () => {
    const plain = battle(false);
    const watched = battle(true);
    expect(watched.seen).toBeGreaterThan(20);
    for (const t of ['boltHit', 'missileHit', 'skyStrike']) expect([...watched.types]).toContain(t);
    expect(watched.L.events.length).toBe(plain.L.events.length);
    expect(checksumState(watched.L.s)).toBe(checksumState(plain.L.s));
  });
});
