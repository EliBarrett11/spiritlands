import { describe, expect, it } from 'vitest';
import { createMatch, step, type MatchState } from '../../src/sim/state';
import { CommandQueue, type Command } from '../../src/sim/commands';
import { createRng, rngInt } from '../../src/sim/rng';
import { cubePoint, planetIndex, HEIGHT_MAX, HEIGHT_MIN } from '../../src/sim/planet';
import { SCULPT_MAX, SCULPT_MIN, falloff, BRUSH_RADIUS_MAX } from '../../src/sim/sculpt';
import { getTopology } from '../../src/sim/topology';

type Kind = 'RaiseLand' | 'LowerLand' | 'FlattenLand';
const KINDS: Kind[] = ['RaiseLand', 'LowerLand', 'FlattenLand'];

/** A scripted session: strokes of mixed tools, one command per tick while a stroke is held. */
function scriptSession(seed: number, ticks: number, n: number): Command[] {
  const r = createRng(seed);
  const cmds: Command[] = [];
  let t = 0;
  while (t < ticks) {
    const len = 5 + rngInt(r, 30);
    const type = KINDS[rngInt(r, 3)]!;
    let face = rngInt(r, 6), i = rngInt(r, n), j = rngInt(r, n);
    const radius = 1 + rngInt(r, 10);
    const player = rngInt(r, 3);
    for (let k = 0; k < len && t < ticks; k++, t++) {
      cmds.push({ type, tick: t, player, face, i, j, radius });
      // Wander like a dragged mouse; some strokes include a second player.
      i = Math.max(0, Math.min(n - 1, i + rngInt(r, 3) - 1));
      j = Math.max(0, Math.min(n - 1, j + rngInt(r, 3) - 1));
      if (k % 7 === 3) cmds.push({ type: KINDS[(k >> 1) % 3]!, tick: t, player: 3, face: (face + 1) % 6, i: j, j: i, radius: 4 });
    }
    // Sometimes pause between strokes.
    t += rngInt(r, 4);
    face = (face + 1) % 6;
  }
  return cmds.filter((c) => c.tick < ticks);
}

function runSession(seed: number, cmds: Command[], ticks: number): { sums: number[]; state: MatchState } {
  const state = createMatch(seed);
  const queue = new CommandQueue();
  for (const c of cmds) queue.push({ ...c });
  const sums: number[] = [];
  for (let t = 0; t < ticks; t++) sums.push(step(state, queue.take(state.tick)));
  return { sums, state };
}

/** Checks that every shared point has the same height on all its faces. */
function expectNoCracks(state: MatchState): number {
  const n = state.planet.n;
  const seen = new Map<string, number>();
  let shared = 0;
  for (let face = 0; face < 6; face++) {
    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) {
        if (i !== 0 && j !== 0 && i !== n - 1 && j !== n - 1) continue;
        const key = cubePoint(n, face, i, j).join(',');
        const h = state.planet.heights[planetIndex(n, face, i, j)]!;
        const prev = seen.get(key);
        if (prev === undefined) seen.set(key, h);
        else {
          shared++;
          if (h !== prev) throw new Error(`crack at ${key}: ${prev} vs ${h}`);
        }
      }
    }
  }
  return shared;
}

describe('sculpting', () => {
  it('replays a 500-tick session with identical checksums every tick', () => {
    const n = createMatch(31).planet.n;
    const cmds = scriptSession(2024, 500, n);
    expect(cmds.length).toBeGreaterThan(300);
    const a = runSession(31, cmds, 500);
    const b = runSession(31, cmds, 500);
    for (let t = 0; t < 500; t++) expect(b.sums[t], `tick ${t}`).toBe(a.sums[t]);
    // The session really changed the terrain.
    const fresh = createMatch(31).planet.heights;
    let diff = 0;
    for (let k = 0; k < fresh.length; k++) if (fresh[k] !== a.state.planet.heights[k]) diff++;
    expect(diff).toBeGreaterThan(500);
    expectNoCracks(a.state);
  });

  it('keeps two sim instances identical when fed the same command stream', () => {
    const n = createMatch(8).planet.n;
    const cmds = scriptSession(77, 400, n);
    const s1 = createMatch(8);
    const s2 = createMatch(8);
    const q1 = new CommandQueue();
    const q2 = new CommandQueue();
    // Deliver commands to each sim in a different arrival order across players,
    // the way they might arrive from the network; per-player order is kept.
    for (const c of cmds) q1.push({ ...c });
    for (const p of [3, 2, 1, 0]) for (const c of cmds) if (c.player === p) q2.push({ ...c });
    for (let t = 0; t < 400; t++) {
      const c1 = step(s1, q1.take(s1.tick));
      const c2 = step(s2, q2.take(s2.tick));
      expect(c2, `tick ${t}`).toBe(c1);
    }
    expect(Array.from(s2.planet.heights)).toEqual(Array.from(s1.planet.heights));
  });

  it('sculpts across a face edge and a cube corner without cracks', () => {
    const state = createMatch(5);
    const n = state.planet.n;
    const before = Int32Array.from(state.planet.heights);
    const targets = [
      { face: 0, i: n - 1, j: n >> 1 }, // edge between +X and another face
      { face: 2, i: 0, j: 10 }, // another edge
      { face: 0, i: n - 1, j: n - 1 }, // a corner shared by 3 faces
      { face: 4, i: 0, j: 0 }, // another corner
    ];
    let t = 0;
    for (const target of targets) {
      for (const type of KINDS) {
        for (let k = 0; k < 12; k++, t++) {
          step(state, [{ type, tick: state.tick, player: 0, ...target, radius: 6 }]);
          expectNoCracks(state);
        }
      }
    }
    // Changes reached several faces.
    const facesChanged = new Set<number>();
    for (let g = 0; g < before.length; g++) if (before[g] !== state.planet.heights[g]) facesChanged.add(Math.floor(g / (n * n)));
    expect(facesChanged.size).toBeGreaterThanOrEqual(4);
    expect(expectNoCracks(state)).toBeGreaterThan(12 * (n - 2));
  });

  it('reports every changed point, including aliases on other faces', () => {
    const state = createMatch(5);
    const n = state.planet.n;
    const before = Int32Array.from(state.planet.heights);
    step(state, [{ type: 'RaiseLand', tick: 0, player: 0, face: 0, i: n - 1, j: n - 1, radius: 5 }]);
    const reported = new Set(state.lastChanged);
    for (let g = 0; g < before.length; g++) {
      expect(reported.has(g), `index ${g}`).toBe(before[g] !== state.planet.heights[g]);
    }
    const faces = new Set([...reported].map((g) => Math.floor(g / (n * n))));
    expect(faces.size).toBe(3);
    step(state, []);
    expect(state.lastChanged).toEqual([]);
  });

  it('never pushes heights past the clamp limits', () => {
    expect(SCULPT_MIN).toBe(HEIGHT_MIN);
    expect(SCULPT_MAX).toBe(HEIGHT_MAX);
    const state = createMatch(9);
    const n = state.planet.n;
    const check = () => {
      for (const h of state.planet.heights) {
        expect(h).toBeGreaterThanOrEqual(SCULPT_MIN);
        expect(h).toBeLessThanOrEqual(SCULPT_MAX);
      }
    };
    for (let k = 0; k < 120; k++) step(state, [{ type: 'RaiseLand', tick: state.tick, player: 0, face: 1, i: 20, j: 20, radius: 8 }]);
    check();
    expect(state.planet.heights[planetIndex(n, 1, 20, 20)]).toBe(SCULPT_MAX);
    for (let k = 0; k < 120; k++) step(state, [{ type: 'LowerLand', tick: state.tick, player: 0, face: 1, i: 20, j: 20, radius: 8 }]);
    check();
    expect(state.planet.heights[planetIndex(n, 1, 20, 20)]).toBe(SCULPT_MIN);
  });

  it('flattens toward the centre height one step per tick', () => {
    const state = createMatch(12);
    const n = state.planet.n;
    const topo = getTopology(n);
    const c = planetIndex(n, 3, 30, 30);
    const target = state.planet.heights[c]!;
    for (let k = 0; k < 200; k++) {
      const before = Int32Array.from(state.planet.heights);
      step(state, [{ type: 'FlattenLand', tick: state.tick, player: 0, face: 3, i: 30, j: 30, radius: 4 }]);
      for (const g of state.lastChanged) expect(Math.abs(state.planet.heights[g]! - before[g]!)).toBe(1);
    }
    for (let dj = -2; dj <= 2; dj++) for (let di = -2; di <= 2; di++) {
      expect(state.planet.heights[planetIndex(n, 3, 30 + di, 30 + dj)]).toBe(target);
    }
    expect(topo.uniqueCount).toBe(6 * n * n - 12 * n + 8);
  });

  it('ignores malformed brush commands', () => {
    const state = createMatch(3);
    const before = Array.from(state.planet.heights);
    const bad = [
      { face: 6, i: 0, j: 0, radius: 3 },
      { face: 0, i: -1, j: 0, radius: 3 },
      { face: 0, i: 0, j: 64, radius: 3 },
      { face: 0, i: 1, j: 1, radius: 0 },
      { face: 0, i: 1, j: 1, radius: BRUSH_RADIUS_MAX + 1 },
      { face: 0, i: 1.5, j: 1, radius: 2 },
    ];
    for (const b of bad) step(state, [{ type: 'RaiseLand', tick: state.tick, player: 0, ...b }]);
    expect(Array.from(state.planet.heights)).toEqual(before);
  });

  it('has a smooth integer falloff', () => {
    expect(falloff(0, 1000)).toBe(1024);
    expect(falloff(1000, 1000)).toBe(0);
    let prev = 1025;
    for (let d2 = 0; d2 < 1000; d2 += 10) {
      const w = falloff(d2, 1000);
      expect(w).toBeLessThanOrEqual(prev);
      prev = w;
    }
  });
});
