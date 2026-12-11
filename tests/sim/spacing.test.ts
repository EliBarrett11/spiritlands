// Stage 11: every unit has its own space (src/sim/spacing.ts).
import { describe, expect, it } from 'vitest';
import { step } from '../../src/sim/state';
import { type Kin, ROLE_CALLER, ROLE_KIN, ROLE_SPEAR, ROLE_EMBER, KIND_KIN } from '../../src/sim/entities';
import { isqrt } from '../../src/sim/fixed';
import { BODY_RADIUS, bodyRadius, hasBody, unfoldPosition } from '../../src/sim/spacing';
import { BODY_RADIUS_MILLI } from '../../src/sim/units';
import { KIN_IDLE, KIN_MOVING } from '../../src/sim/kin';
import { lab, order, put, run, N } from './unitlab';

function dist(a: Kin, b: Kin): number {
  const [bx, by] = a.face === b.face ? [b.x, b.y] : unfoldPosition(N, a.face, b.face, b.x, b.y);
  const dx = bx - a.x, dy = by - a.y;
  return isqrt(dx * dx + dy * dy);
}

/** Pairs of units on the ground closer than their two radii. */
function overlaps(ks: Kin[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < ks.length; i++) {
    for (let j = i + 1; j < ks.length; j++) {
      const a = ks[i]!, b = ks[j]!;
      if (!hasBody(a) || !hasBody(b)) continue;
      const d = dist(a, b);
      if (d < bodyRadius(a) + bodyRadius(b)) out.push(`${a.id}-${b.id}: ${(d / 65536).toFixed(2)}`);
    }
  }
  return out;
}

const settled = (ks: Kin[]) => ks.every((k) => k.state === KIN_IDLE && k.pathIdx >= k.path.length && !k.pathPending);

describe('unit spacing', () => {
  it('has the body radii asked for', () => {
    expect(BODY_RADIUS_MILLI[ROLE_KIN]).toBe(350);
    expect(BODY_RADIUS_MILLI[ROLE_CALLER]).toBe(400);
    expect(BODY_RADIUS[ROLE_SPEAR]).toBe(BODY_RADIUS[ROLE_KIN]);
  });

  it('two units ordered to the same point end apart', () => {
    const L = lab();
    const a = put(L, 0, ROLE_SPEAR, 20, 20);
    const b = put(L, 0, ROLE_SPEAR, 26, 22);
    order(L, 0, { type: 'MoveUnits', units: [a.id], face: L.face, i: 30, j: 30 });
    order(L, 0, { type: 'MoveUnits', units: [b.id], face: L.face, i: 30, j: 30 });
    run(L, 5);
    expect(a.state).toBe(KIN_MOVING);
    run(L, 300, () => settled([a, b]) && overlaps([a, b]).length === 0);
    run(L, 20);
    expect(settled([a, b])).toBe(true);
    expect(dist(a, b)).toBeGreaterThanOrEqual(bodyRadius(a) + bodyRadius(b));
  });

  it('two units placed on one spot step apart', () => {
    const L = lab();
    const a = put(L, 0, ROLE_SPEAR, 30, 30);
    const b = put(L, 1, ROLE_EMBER, 30, 30);
    // (Different tribes would fight; make them friends for this test by giving b tribe 0.)
    b.tribe = 0;
    run(L, 40);
    expect(dist(a, b)).toBeGreaterThanOrEqual(bodyRadius(a) + bodyRadius(b));
  });

  for (const each of [false, true]) {
    it(`a crowd of 30 sent to one spot ends with no overlaps (${each ? 'thirty single orders' : 'one order'})`, () => {
      const L = lab();
      const crowd: Kin[] = [];
      for (let k = 0; k < 30; k++) crowd.push(put(L, 0, k % 5 === 4 ? ROLE_EMBER : ROLE_SPEAR, 12 + (k % 6) * 2, 12 + Math.floor(k / 6) * 2));
      if (each) for (const k of crowd) order(L, 0, { type: 'MoveUnits', units: [k.id], face: L.face, i: 40, j: 40 });
      else order(L, 0, { type: 'MoveUnits', units: crowd.map((k) => k.id), face: L.face, i: 40, j: 40 });
      run(L, 5);
      const t = 5 + run(L, 900, () => settled(crowd) && overlaps(crowd).length === 0);
      run(L, 20);
      process.stderr.write(`crowd of 30 (${each ? 'single orders' : 'one order'}): settled in ${t} ticks\n`);
      expect(settled(crowd)).toBe(true);
      expect(overlaps(crowd)).toEqual([]);
      // They all got near the spot.
      for (const k of crowd) expect(Math.abs((k.x >> 16) - 40) + Math.abs((k.y >> 16) - 40)).toBeLessThan(10);
    });
  }

  it('a walker steers round a standing unit instead of through it', () => {
    const L = lab();
    const stander = put(L, 0, ROLE_SPEAR, 30, 30);
    const walker = put(L, 0, ROLE_SPEAR, 24, 30);
    order(L, 0, { type: 'MoveUnits', units: [walker.id], face: L.face, i: 36, j: 30 });
    let closest = Infinity;
    run(L, 200, () => {
      closest = Math.min(closest, dist(stander, walker));
      return settled([walker]) && walker.x >> 16 >= 35;
    });
    expect(walker.x >> 16).toBeGreaterThanOrEqual(35);
    // It never walked through: it kept most of a body width from the stander all the way.
    expect(closest).toBeGreaterThan((bodyRadius(stander) + bodyRadius(walker)) >> 1);
    expect(Math.abs(stander.y - (30 << 16))).toBeLessThan(65536);
  });

  it('separation gives the same checksum on two sims run in step', () => {
    const L1 = lab(), L2 = lab();
    for (const L of [L1, L2]) {
      const crowd: Kin[] = [];
      for (let k = 0; k < 30; k++) crowd.push(put(L, k % 2, k % 3 === 0 ? ROLE_KIN : ROLE_SPEAR, 10 + (k % 6), 10 + Math.floor(k / 6)));
      for (const k of crowd) if (k.tribe === 0) order(L, 0, { type: 'MoveUnits', units: [k.id], face: L.face, i: 30, j: 30 });
      for (const k of crowd) if (k.tribe === 1) order(L, 1, { type: 'MoveUnits', units: [k.id], face: L.face, i: 31, j: 30 });
    }
    for (let t = 0; t < 600; t++) {
      expect(step(L2.s, L2.q.take(L2.s.tick))).toBe(step(L1.s, L1.q.take(L1.s.tick)));
    }
    const units = L1.s.entities.list.filter((e) => e.kind === KIND_KIN).length;
    expect(units).toBeGreaterThan(0);
  });
});
