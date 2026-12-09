import { describe, expect, it } from 'vitest';
import {
  CAST_RELEASE, CHOP_PERIOD, DEATH_TILT, PRAY_KNEEL, WALK_STRIDE, chopStrikes, stepsTaken, unitPose,
  type PoseInput,
} from '../../src/client/poses';
import { CAST_RELEASE_TICK, CAST_TICKS } from '../../src/sim/spirit';

const base: PoseInput = {
  state: 'idle', walked: 0, time: 0, phase: 0, stateTime: 0, progress: 0, hitAge: 99, side: -1,
};

/** Lift (bob) over time for a unit walking at `speed` body heights per second. */
function bobTrace(speed: number, seconds: number, dt = 1 / 240): number[] {
  const out: number[] = [];
  for (let t = 0; t < seconds; t += dt) out.push(unitPose({ ...base, state: 'walk', time: t, walked: speed * t }).lift);
  return out;
}

/** Ground contacts (the bob touching down) in a trace. */
function footfalls(trace: number[]): number {
  let n = 0;
  for (let k = 1; k < trace.length - 1; k++) if (trace[k]! <= trace[k - 1]! && trace[k]! < trace[k + 1]!) n++;
  return n;
}

describe('procedural poses', () => {
  it('are pure: the same input gives the same pose', () => {
    const i: PoseInput = { ...base, state: 'walk', walked: 3.3, time: 12.5, phase: 0.4 };
    expect(unitPose(i)).toEqual(unitPose({ ...i }));
  });

  it('walking faster bobs faster: twice the speed, twice the steps per second', () => {
    const slow = footfalls(bobTrace(0.8, 4));
    const fast = footfalls(bobTrace(1.6, 4));
    expect(slow).toBeGreaterThan(3);
    expect(fast / slow).toBeGreaterThan(1.8);
    expect(fast / slow).toBeLessThan(2.2);
  });

  it("feet don't slide: the walk follows the ground covered, not the clock", () => {
    // Same distance at any time gives the same pose.
    const a = unitPose({ ...base, state: 'walk', walked: 2.37, time: 1 });
    const b = unitPose({ ...base, state: 'walk', walked: 2.37, time: 9.4 });
    expect(a).toEqual(b);
    // Standing still (no ground covered) freezes the step.
    const c = unitPose({ ...base, state: 'walk', walked: 5, time: 0 });
    const d = unitPose({ ...base, state: 'walk', walked: 5, time: 3 });
    expect(c.lift).toBe(d.lift);
    // Two steps per stride: the pose repeats every stride of ground covered.
    for (const w of [0.1, 0.33, 0.71]) {
      const p = unitPose({ ...base, state: 'walk', walked: w });
      const q = unitPose({ ...base, state: 'walk', walked: w + WALK_STRIDE });
      expect(q.lift).toBeCloseTo(p.lift, 9);
      expect(q.rot).toBeCloseTo(p.rot, 9);
    }
    expect(stepsTaken(WALK_STRIDE)).toBeCloseTo(2, 9);
    // Each step is a hop that lands (lift 0) on the footfall, so the planted foot doesn't move.
    expect(unitPose({ ...base, state: 'walk', walked: WALK_STRIDE / 2 }).lift).toBeCloseTo(0, 9);
  });

  it('tilts about 4 degrees side to side in step', () => {
    const tilts = Array.from({ length: 200 }, (_, k) => unitPose({ ...base, state: 'walk', walked: k * 0.01 }).rot);
    expect(Math.max(...tilts)).toBeCloseTo((4 * Math.PI) / 180, 2);
    expect(Math.min(...tilts)).toBeCloseTo((-4 * Math.PI) / 180, 2);
  });

  it('breathes by about 1.5% when idle', () => {
    const ys = Array.from({ length: 400 }, (_, k) => unitPose({ ...base, time: k * 0.02 }).sy);
    expect(Math.max(...ys) - 1).toBeCloseTo(0.015, 3);
    expect(1 - Math.min(...ys)).toBeCloseTo(0.015, 3);
  });

  it('kneels to about 75% height when praying', () => {
    expect(unitPose({ ...base, state: 'pray', stateTime: 0 }).sy).toBeCloseTo(1, 5);
    expect(unitPose({ ...base, state: 'pray', stateTime: 3 }).sy).toBeCloseTo(PRAY_KNEEL, 5);
  });

  it('chops in rhythm, one strike per swing', () => {
    expect(chopStrikes(0, CHOP_PERIOD * 10, 0.3)).toBe(10);
    expect(chopStrikes(1, 1, 0.3)).toBe(0);
  });

  it('leans back while casting, then snaps forward at the release tick the sim uses', () => {
    expect(CAST_RELEASE).toBe(CAST_RELEASE_TICK / CAST_TICKS);
    const before = unitPose({ ...base, state: 'cast', progress: CAST_RELEASE - 0.01 });
    const after = unitPose({ ...base, state: 'cast', progress: CAST_RELEASE + 0.06 });
    expect(before.shear).toBeLessThan(-0.1);
    expect(before.glow).toBeGreaterThan(0.9);
    expect(after.shear).toBeGreaterThan(0.05);
  });

  it('tips over about 80 degrees and fades out when dying', () => {
    const end = unitPose({ ...base, state: 'dying', progress: 1, side: -1 });
    expect(Math.abs(end.rot)).toBeCloseTo(DEATH_TILT, 5);
    expect(end.lift).toBeLessThan(0);
    expect(end.opacity).toBe(0);
    expect(unitPose({ ...base, state: 'dying', progress: 0.3 }).opacity).toBe(1);
  });

  it('flashes white when hit', () => {
    expect(unitPose({ ...base, hitAge: 0 }).flash).toBe(1);
    expect(unitPose({ ...base, hitAge: 5 }).flash).toBe(0);
  });

  it('a random phase keeps a crowd out of step', () => {
    const a = unitPose({ ...base, time: 3, phase: 0.1 });
    const b = unitPose({ ...base, time: 3, phase: 0.6 });
    expect(a.sy).not.toBeCloseTo(b.sy, 4);
  });
});
