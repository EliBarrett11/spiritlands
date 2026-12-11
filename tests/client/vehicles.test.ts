// Stage 11b: the canoe's and balloon's pure look and input helpers
// (vehicleLook.ts): heading to picture pose, seats, the balloon's height
// while lowering and falling, the sinking curve, frame crops, and the
// right-click choice and its cursor.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { KIND_BALLOON, KIND_CANOE, VEH_IDLE, VEH_UNLOADING, VEH_WRECKED, CANOE_SEATS } from '../../src/sim/entities';
import { BT_BALLOON, BT_DOCK, BT_HUT } from '../../src/sim/buildings';
import {
  BALLOON_CRUISE_KIN, BALLOON_FALL_TICKS, BALLOON_LANDED_KIN, BALLOON_LOWER_TICKS, BALLOON_ALT_FULL, CANOE_AXIS_RAD, CANOE_MAX_TURN,
  VEHICLE_BUILD, approachAltitude, balloonCruise, balloonFall, balloonSeat, canoeScreenPose, canoeSeat, canoeSink, cropFrame,
  cursorOf, fallAltitude, lowerAltitude, rightClickAction, topOf, vehicleKindOf, wreckProgress, type RightClickInput,
} from '../../src/client/vehicleLook';
import type { SpriteFrame } from '../../src/client/spriteAtlas';

const close = (a: number, b: number, eps = 1e-6) => expect(Math.abs(a - b)).toBeLessThan(eps);

describe('canoe heading to picture pose', () => {
  it('lies unturned along its native slant, mirrored for the other slant', () => {
    const a = canoeScreenPose(Math.cos(CANOE_AXIS_RAD), Math.sin(CANOE_AXIS_RAD));
    expect(a.flip).toBe(false);
    close(a.rot, 0);
    expect(a.frontU).toBe(1);
    const b = canoeScreenPose(Math.cos(CANOE_AXIS_RAD), -Math.sin(CANOE_AXIS_RAD));
    expect(b.flip).toBe(true);
    close(b.rot, 0);
    expect(b.frontU).toBe(0); // mirrored: the right end on screen is the picture's left
  });

  it('heading left leads with the left end; the axis is the same either way', () => {
    const r = canoeScreenPose(1, 0.2), l = canoeScreenPose(-1, -0.2);
    close(r.axis, l.axis);
    expect(r.flip).toBe(l.flip);
    expect(r.frontU).toBe(1 - l.frontU);
  });

  it('turns no further than its limit and squeezes when pointing into the screen', () => {
    const up = canoeScreenPose(0.01, 1, 0.3);
    expect(Math.abs(up.rot)).toBeLessThanOrEqual(CANOE_MAX_TURN + 1e-9);
    expect(up.sx).toBeGreaterThanOrEqual(0.62);
    expect(up.sx).toBeLessThan(1);
  });

  it('keeps its last mirror near horizontal, and a still canoe keeps its pose', () => {
    expect(canoeScreenPose(1, -0.05, 1, false).flip).toBe(false);
    expect(canoeScreenPose(1, 0.05, 1, true).flip).toBe(true);
    expect(canoeScreenPose(0, 0, 1, true)).toMatchObject({ flip: true, rot: 0 });
  });
});

describe('seats', () => {
  it('canoe seats run from the leading end to the other, in order', () => {
    const fwd = Array.from({ length: CANOE_SEATS }, (_, k) => canoeSeat(k, 1));
    for (let k = 1; k < fwd.length; k++) expect(fwd[k]![0]).toBeLessThan(fwd[k - 1]![0]);
    const back = Array.from({ length: CANOE_SEATS }, (_, k) => canoeSeat(k, 0));
    for (let k = 1; k < back.length; k++) expect(back[k]![0]).toBeGreaterThan(back[k - 1]![0]);
    for (const [x, y] of [...fwd, ...back]) { expect(x).toBeGreaterThan(0); expect(x).toBeLessThan(1); expect(y).toBeGreaterThan(0); expect(y).toBeLessThan(1); }
  });

  it('balloon heads are centred on the basket and spread evenly', () => {
    close(balloonSeat(0, 1), 0.5);
    close(balloonSeat(0, 2) + balloonSeat(1, 2), 1);
    const four = [0, 1, 2, 3].map((k) => balloonSeat(k, 4));
    close(four[1]! - four[0]!, four[3]! - four[2]!);
    for (const x of four) { expect(x).toBeGreaterThan(0.2); expect(x).toBeLessThan(0.8); }
  });
});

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

  it('spins and sags as it falls', () => {
    expect(balloonFall(0)).toMatchObject({ sy: 1, flip: false, rot: 0 });
    const end = balloonFall(1, -1);
    expect(end.sy).toBeLessThan(1);
    expect(end.rot).toBeLessThan(0);
    expect(end.sx).toBeGreaterThanOrEqual(0.12);
  });
});

describe('sinking and frame crops', () => {
  it('sinks from afloat to nearly gone, fading at the end', () => {
    expect(canoeSink(0)).toEqual({ tilt: 0, under: 0, opacity: 1 });
    const end = canoeSink(1);
    expect(end.under).toBeGreaterThan(0.85);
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

  it('the atlas has both pictures', () => {
    const atlas = JSON.parse(readFileSync(join(__dirname, '..', '..', 'public/assets/atlas.json'), 'utf8'));
    expect(atlas.sprites.boat).toBeTruthy();
    expect(atlas.sprites.balloon).toBeTruthy();
  });
});
