// Stage 11b: the canoe's and balloon's pure look and input helpers
// (vehicleLook.ts): the balloon's height while lowering and falling, the
// sinking and falling motions, frame crops, and the right-click choice and
// its cursor. (14a: the picture poses and picture seats went with the
// pictures; the models' seats are tested in vehicles14a.test.ts.)
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { KIND_BALLOON, KIND_CANOE, VEH_IDLE, VEH_UNLOADING, VEH_WRECKED } from '../../src/sim/entities';
import { BT_BALLOON, BT_DOCK, BT_HUT } from '../../src/sim/buildings';
import {
  BALLOON_CRUISE_KIN, BALLOON_FALL_TICKS, BALLOON_LANDED_KIN, BALLOON_LOWER_TICKS, BALLOON_ALT_FULL,
  VEHICLE_BUILD, approachAltitude, balloonCruise, balloonFall, canoeSink, cropFrame,
  cursorOf, fallAltitude, lowerAltitude, rightClickAction, topOf, vehicleKindOf, wreckProgress, type RightClickInput,
} from '../../src/client/vehicleLook';
import type { SpriteFrame } from '../../src/client/spriteAtlas';

const close = (a: number, b: number, eps = 1e-6) => expect(Math.abs(a - b)).toBeLessThan(eps);

describe('balloon height', () => {
  it('follows the sim height: on the ground at 0, cruising at full', () => {
    expect(balloonCruise(BALLOON_ALT_FULL)).toBe(BALLOON_CRUISE_KIN);
    expect(balloonCruise(0)).toBe(BALLOON_LANDED_KIN);
    expect(balloonCruise(50)).toBeCloseTo((BALLOON_CRUISE_KIN + BALLOON_LANDED_KIN) / 2);
  });

  it('lowers from where it was to the ground over the timer, never rising', () => {
    close(lowerAltitude(6, BALLOON_LOWER_TICKS), 6);
    close(lowerAltitude(6, 0), BALLOON_LANDED_KIN);
    let last = Infinity;
    for (let t = BALLOON_LOWER_TICKS; t >= 0; t--) {
      const a = lowerAltitude(6, t);
      expect(a).toBeLessThanOrEqual(last + 1e-9);
      last = a;
    }
    // Halfway the ease is at half height.
    close(lowerAltitude(6, BALLOON_LOWER_TICKS / 2), (6 + BALLOON_LANDED_KIN) / 2, 1e-9);
  });

  it('falls faster and faster and hits the ground at the end', () => {
    close(fallAltitude(6, BALLOON_FALL_TICKS), 6);
    close(fallAltitude(6, 0), 0);
    const d1 = fallAltitude(6, BALLOON_FALL_TICKS) - fallAltitude(6, BALLOON_FALL_TICKS - 5);
    const d2 = fallAltitude(6, 5) - fallAltitude(6, 0);
    expect(d2).toBeGreaterThan(d1);
  });

  it('interpolates between ticks with alpha', () => {
    const a = wreckProgress(10, 20, 0), b = wreckProgress(10, 20, 0.5), c = wreckProgress(9, 20, 0);
    expect(b).toBeGreaterThan(a);
    expect(b).toBeLessThan(c);
  });

  it('climbs and sinks toward its target without overshooting', () => {
    expect(approachAltitude(1, 6, 0.5)).toBeGreaterThan(1);
    expect(approachAltitude(5.99, 6, 1)).toBe(6);
    expect(approachAltitude(6, 1.3, 100)).toBe(1.3);
  });

  it('spins, sags and tips over as it falls, faster and faster, and fades as it hits', () => {
    const start = balloonFall(0);
    expect(start.spin).toBeCloseTo(0, 9);
    expect(start.sag).toBeCloseTo(1, 9);
    expect(start.tip).toBeCloseTo(0, 9);
    expect(start.opacity).toBe(1);
    const end = balloonFall(1, -1);
    expect(end.sag).toBeLessThan(0.8);
    expect(end.tip).toBeLessThan(-1);
    expect(end.spin).toBeGreaterThan(Math.PI * 4);
    expect(end.opacity).toBe(0);
    expect(balloonFall(0.5).spin).toBeLessThan(balloonFall(1).spin / 3);
  });
});

describe('sinking and frame crops', () => {
  it('tips bow down and slides under from afloat to gone, fading at the end', () => {
    expect(canoeSink(0)).toEqual({ pitch: 0, roll: 0, under: 0, slide: 0, opacity: 1 });
    const end = canoeSink(1);
    // Under by more than the hull's height (0.13 + 0.1 steps) and tipped bow down.
    expect(end.under).toBeGreaterThan(0.5);
    expect(end.pitch).toBeGreaterThan(0.3);
    expect(end.opacity).toBe(0);
    expect(canoeSink(0.5).under).toBeGreaterThan(canoeSink(0.25).under);
  });

  const f: SpriteFrame = { u0: 0, v0: 0.2, u1: 0.5, v1: 0.6, w: 100, h: 80, anchorX: 0.5, anchorY: 0 };
  it('cropFrame cuts rows and keeps the anchor where it was on the picture', () => {
    const c = cropFrame(f, 0.25);
    close(c.v0, 0.3);
    close(c.v1, 0.6);
    close(c.h, 60);
    // The old anchor (the bottom) now lies a third of the cut frame below it.
    close(c.anchorY, -1 / 3);
  });

  it('topOf keeps the top share, anchored on the cut', () => {
    const t = topOf(f, 0.3);
    close(t.h, 24);
    close(t.v1, 0.6);
    close(t.v0, 0.6 - 0.4 * 0.3);
    expect(t.anchorY).toBe(0);
  });
});

describe('right-click', () => {
  const base: RightClickInput = { units: 0, vehicle: null, over: null, ground: 'land' };
  const canoe = { kind: KIND_CANOE, passengers: 2, state: VEH_IDLE };
  const balloon = { kind: KIND_BALLOON, passengers: 2, state: VEH_IDLE };
  const over = (free: number, extra: Partial<NonNullable<RightClickInput['over']>> = {}) =>
    ({ id: 42, kind: KIND_CANOE, free, state: VEH_IDLE, selected: false, ...extra });

  it('units on our vehicle with a free seat board it', () => {
    expect(rightClickAction({ ...base, units: 3, over: over(2) })).toEqual({ kind: 'board', vehicle: 42 });
    expect(rightClickAction({ ...base, units: 3, over: over(0) }).kind).toBe('none');
    expect(rightClickAction({ ...base, units: 3, over: over(2, { state: VEH_WRECKED }) }).kind).toBe('none');
    expect(rightClickAction({ ...base, units: 0, over: over(2) }).kind).toBe('none');
  });

  it('a canoe sails on water and shores and unloads on land', () => {
    expect(rightClickAction({ ...base, vehicle: canoe, ground: 'water' }).kind).toBe('sail');
    expect(rightClickAction({ ...base, vehicle: canoe, ground: 'shore' }).kind).toBe('sail');
    expect(rightClickAction({ ...base, vehicle: canoe, ground: 'land' }).kind).toBe('unload');
    expect(rightClickAction({ ...base, vehicle: canoe, ground: null }).kind).toBe('none');
  });

  it('a balloon flies anywhere, and lowers on its own spot', () => {
    for (const g of ['water', 'shore', 'land'] as const) expect(rightClickAction({ ...base, vehicle: balloon, ground: g }).kind).toBe('fly');
    expect(rightClickAction({ ...base, vehicle: balloon, onSelf: true }).kind).toBe('unload');
    expect(rightClickAction({ ...base, vehicle: balloon, over: over(2, { kind: KIND_BALLOON, selected: true }) }).kind).toBe('unload');
  });

  it('a wrecked vehicle takes no orders; unloading ones still do', () => {
    expect(rightClickAction({ ...base, vehicle: { ...canoe, state: VEH_WRECKED }, ground: 'water' }).kind).toBe('none');
    expect(rightClickAction({ ...base, vehicle: { ...balloon, state: VEH_UNLOADING }, ground: 'land' }).kind).toBe('fly');
  });

  it('the cursor shows the same choice', () => {
    expect(cursorOf({ kind: 'board', vehicle: 1 })).toBe('board');
    expect(cursorOf({ kind: 'sail' })).toBe('sail');
    expect(cursorOf({ kind: 'fly' })).toBe('fly');
    expect(cursorOf({ kind: 'unload' })).toBe('unload');
    expect(cursorOf({ kind: 'none' })).toBeNull();
  });
});

describe('building vehicles', () => {
  it('the Dock builds canoes and the Balloon Lodge balloons, at the brief\'s costs', () => {
    expect(vehicleKindOf(BT_DOCK)).toBe(KIND_CANOE);
    expect(vehicleKindOf(BT_BALLOON)).toBe(KIND_BALLOON);
    expect(vehicleKindOf(BT_HUT)).toBe(-1);
    expect(VEHICLE_BUILD[KIND_CANOE]).toMatchObject({ wood: 4, ticks: 200, max: 4, seats: 6 });
    expect(VEHICLE_BUILD[KIND_BALLOON]).toMatchObject({ wood: 6, ticks: 250, max: 3, seats: 4 });
  });

  it('14a: the pictures are gone from the atlas (the vehicles are models)', () => {
    const atlas = JSON.parse(readFileSync(join(__dirname, '..', '..', 'public/assets/atlas.json'), 'utf8'));
    expect(atlas.sprites.boat).toBeUndefined();
    expect(atlas.sprites.balloon).toBeUndefined();
  });
});
