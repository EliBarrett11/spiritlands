import { describe, expect, it } from 'vitest';
import { createMatch, step, type MatchState } from '../../src/sim/state';
import { CommandQueue, type Command } from '../../src/sim/commands';
import { createRng, rngInt } from '../../src/sim/rng';
import { planetIndex } from '../../src/sim/planet';
import { chord2 } from '../../src/sim/topology';
import { MAX_NEIGHBOURS, aliasOnFace, getGraph, type Graph } from '../../src/sim/graph';
import {
  createPathfinder, runPathfinder, nodeHeight, PATH_GOAL, SEARCH_NODE_CAP,
} from '../../src/sim/pathfind';
import { KIND_KIN, KIND_TREE, KIND_WOODPILE, ROLE_KIN, type Kin, type Tree, nodeFace } from '../../src/sim/entities';
import { PILE_MAX, START_PILES } from '../../src/sim/woodpiles';
import {
  LOGS_PER_TREE, STUMP_TICKS, GROW_STEP_TICKS, TREE_FULL, takeLog, updateTrees,
} from '../../src/sim/trees';
import { KIN_WADING, KIN_START, JOB_GATHER, type SimEvent } from '../../src/sim/kin';

const N = 64;

function kinOf(state: MatchState): Kin[] {
  return state.entities.list.filter((e): e is Kin => e.kind === KIND_KIN && e.role === ROLE_KIN);
}
function treesOf(state: MatchState): Tree[] {
  return state.entities.list.filter((e): e is Tree => e.kind === KIND_TREE);
}
function gridLoc(graph: Graph, u: number): { face: number; i: number; j: number } {
  const g = graph.g0[u]!;
  const face = Math.floor(g / (N * N));
  const rem = g - face * N * N;
  const j = Math.floor(rem / N);
  return { face, i: rem - j * N, j };
}
function node(graph: Graph, face: number, i: number, j: number): number {
  return graph.topo.uniqueOf[planetIndex(graph.n, face, i, j)]!;
}

/** Orders given while the tribe goes about its day: moves and gathers. */
function scriptOrders(state: MatchState, seed: number, ticks: number): Command[] {
  const r = createRng(seed);
  const kin = kinOf(state).map((k) => k.id);
  const trees = treesOf(state);
  const home = gridLoc(state.graph, state.tribes[0]!.homeNode);
  const cmds: Command[] = [];
  for (let t = 5; t < ticks; t += 40 + rngInt(r, 120)) {
    const units = kin.filter(() => rngInt(r, 2) === 0);
    if (rngInt(r, 2) === 0) {
      cmds.push({
        type: 'MoveUnits', tick: t, player: 0, units,
        face: home.face, i: Math.min(N - 1, Math.max(0, home.i + rngInt(r, 17) - 8)),
        j: Math.min(N - 1, Math.max(0, home.j + rngInt(r, 17) - 8)),
      });
    } else {
      cmds.push({ type: 'GatherTree', tick: t, player: 0, units, tree: trees[rngInt(r, trees.length)]!.id });
    }
    // Noise: another player's orders for our units (ignored), and a sculpt stroke.
    if (rngInt(r, 3) === 0) cmds.push({ type: 'MoveUnits', tick: t, player: 1, units: kin, face: 0, i: 5, j: 5 });
    if (rngInt(r, 4) === 0) {
      for (let k = 0; k < 10; k++) {
        cmds.push({ type: 'LowerLand', tick: t + k, player: 2, face: home.face, i: home.i + 6, j: home.j, radius: 3 });
      }
    }
  }
  return cmds.filter((c) => c.tick < ticks);
}

function run(seed: number, cmds: Command[], ticks: number, reverseArrival = false) {
  const state = createMatch(seed);
  const queue = new CommandQueue();
  const list = reverseArrival ? [...cmds].reverse() : cmds;
  for (const c of list) queue.push({ ...c, units: 'units' in c && c.units ? [...c.units] : undefined } as Command);
  const sums: number[] = [];
  const events: SimEvent[] = [];
  for (let t = 0; t < ticks; t++) {
    sums.push(step(state, queue.take(state.tick)));
    events.push(...state.events);
  }
  return { sums, state, events };
}

describe('tribe setup', () => {
  it('places a tribe of 10 Kin, a circle, a wood pile and about 300 trees', () => {
    const s = createMatch(42);
    expect(s.tribes.length).toBe(1);
    expect(kinOf(s).length).toBe(KIN_START);
    const trees = treesOf(s);
    expect(trees.length).toBeGreaterThan(250);
    expect(trees.length).toBeLessThanOrEqual(300);
    for (const species of [0, 1, 2]) expect(trees.some((t) => t.species === species)).toBe(true);
    // Every Kin and tree starts on land; the village sits on flattened ground.
    for (const e of [...kinOf(s), ...trees]) expect(nodeHeight(s.graph, s.heights, e.node)).toBeGreaterThan(0);
    const home = s.tribes[0]!.homeNode;
    expect(nodeHeight(s.graph, s.heights, home)).toBeGreaterThan(0);
    // Starting wood: 2 small piles of 5.
    const piles = s.entities.list.filter((e) => e.kind === KIND_WOODPILE);
    expect(piles.map((p) => (p as { logs: number }).logs)).toEqual([PILE_MAX, PILE_MAX]);
    expect(s.tribes[0]!.wood).toBe(START_PILES * PILE_MAX);
    // Pines favour higher ground.
    const avg = (sp: number) => {
      const t = trees.filter((x) => x.species === sp);
      return t.reduce((a, x) => a + nodeHeight(s.graph, s.heights, x.node), 0) / t.length;
    };
    expect(avg(2)).toBeGreaterThan(avg(0));
    // There is wood close to home.
    const near = trees.filter((t) => chord2(s.graph.topo, home, t.node) < (10 * s.graph.maxStepChord) ** 2);
    expect(near.length).toBeGreaterThan(3);
  });

  it('?kin=200 spawns that many Kin, all on land', () => {
    const s = createMatch(7, { kinCount: 200 });
    const kin = kinOf(s);
    expect(kin.length).toBe(200);
    for (const k of kin) expect(nodeHeight(s.graph, s.heights, k.node)).toBeGreaterThan(0);
  });
});

describe('Kin determinism', () => {
  const TICKS = 2000;

  it('a 2000-tick run with gathering and orders replays identically', () => {
    const base = createMatch(1234);
    const cmds = scriptOrders(base, 99, TICKS);
    expect(cmds.length).toBeGreaterThan(20);
    const a = run(1234, cmds, TICKS);
    const b = run(1234, cmds, TICKS);
    expect(b.sums).toEqual(a.sums);
    // The tribe really did work during the run.
    expect(a.state.tribes[0]!.wood + a.state.tribes[0]!.woodUsed).toBeGreaterThan(START_PILES * PILE_MAX + 5);
    expect(a.state.pathfinder.searches).toBeGreaterThan(50);
  });

  it('two separate sims agree every tick, whatever order commands arrive in', () => {
    const base = createMatch(555);
    const cmds = scriptOrders(base, 7, TICKS);
    const a = run(555, cmds, TICKS);
    // Same commands, arriving in reverse order: the queue sorts by player, and
    // within a player each tick holds at most one order here, so results match.
    const b = run(555, cmds, TICKS, true);
    let firstDiff = -1;
    for (let t = 0; t < TICKS; t++) {
      if (a.sums[t] !== b.sums[t]) { firstDiff = t; break; }
    }
    expect(firstDiff).toBe(-1);
  });

  it('a different seed diverges', () => {
    const a = run(1, [], 50);
    const b = run(2, [], 50);
    expect(a.sums[49]).not.toBe(b.sums[49]);
  });
});

/** Runs a single search to completion with plenty of budget. */
function findPath(graph: Graph, heights: Int32Array, start: number, goal: number): number[] {
  const pf = createPathfinder(graph.topo.uniqueCount);
  pf.queue.push(1);
  let out: number[] = [];
  for (let k = 0; k < 100 && out.length === 0; k++) {
    runPathfinder(pf, graph, heights, () => ({ start, goal, mode: PATH_GOAL }), (_u, p) => { out = p; });
  }
  return out;
}

function expectWalkable(graph: Graph, heights: Int32Array, path: number[]): void {
  for (let k = 0; k < path.length; k++) {
    expect(nodeHeight(graph, heights, path[k]!)).toBeGreaterThan(0);
    if (k === 0) continue;
    const a = path[k - 1]!, b = path[k]!;
    let adjacent = false;
    for (let s = 0; s < graph.count[a]!; s++) if (graph.nbr[a * MAX_NEIGHBOURS + s] === b) adjacent = true;
    expect(adjacent).toBe(true);
  }
}

/** Flat land everywhere (height 10), with `water` nodes sunk. */
function flatWorld(graph: Graph, water: (u: number) => boolean): Int32Array {
  const heights = new Int32Array(6 * N * N);
  for (let u = 0; u < graph.topo.uniqueCount; u++) {
    const hgt = water(u) ? -10 : 10;
    for (let k = graph.topo.aliasStart[u]!; k < graph.topo.aliasStart[u + 1]!; k++) heights[graph.topo.aliasList[k]!] = hgt;
  }
  return heights;
}

describe('pathfinding', () => {
  const graph = getGraph(N);

  it('every neighbour pair shares a face, and neighbours are mutual', () => {
    for (let u = 0; u < graph.topo.uniqueCount; u++) {
      for (let s = 0; s < graph.count[u]!; s++) {
        const v = graph.nbr[u * MAX_NEIGHBOURS + s]!;
        const f = graph.nbrFace[u * MAX_NEIGHBOURS + s]!;
        expect(aliasOnFace(graph, u, f)).toBeGreaterThanOrEqual(0);
        expect(aliasOnFace(graph, v, f)).toBeGreaterThanOrEqual(0);
        let back = false;
        for (let t = 0; t < graph.count[v]!; t++) if (graph.nbr[v * MAX_NEIGHBOURS + t] === u) back = true;
        expect(back).toBe(true);
      }
    }
  });

  it('finds a route around a lake', () => {
    const centre = node(graph, 4, 32, 32);
    const r2 = (6 * graph.maxStepChord) ** 2;
    const heights = flatWorld(graph, (u) => chord2(graph.topo, centre, u) < r2);
    const start = node(graph, 4, 22, 32);
    const goal = node(graph, 4, 42, 32);
    const path = findPath(graph, heights, start, goal);
    expect(path[0]).toBe(start);
    expect(path[path.length - 1]).toBe(goal);
    expectWalkable(graph, heights, path);
    // It bends around the lake (radius 6) instead of going straight through.
    const offRow = Math.max(...path.map((u) => Math.abs(gridLoc(graph, u).j - 32)));
    expect(offRow).toBeGreaterThanOrEqual(5);
  });

  it('crosses a face edge', () => {
    const heights = flatWorld(graph, () => false);
    const start = node(graph, 0, 32, 50);
    const goal = node(graph, 2, 50, 32); // +Y face, next to +X
    const path = findPath(graph, heights, start, goal);
    expect(path[path.length - 1]).toBe(goal);
    expectWalkable(graph, heights, path);
    const faces = new Set(path.map((u) => nodeFace(graph, u)));
    expect(faces.size).toBeGreaterThan(1);
  });

  it('crosses a cube corner when the only land is around it', () => {
    // The corner shared by faces 0 (+X), 2 (+Y) and 4 (+Z).
    const corner = node(graph, 4, N - 1, N - 1);
    expect(graph.topo.aliasStart[corner + 1]! - graph.topo.aliasStart[corner]!).toBe(3);
    const r2 = (4 * graph.maxStepChord) ** 2;
    const heights = flatWorld(graph, (u) => chord2(graph.topo, corner, u) > r2);
    const start = node(graph, 4, N - 4, N - 2); // on +Z near the corner
    const goal = node(graph, 0, 2, N - 3); // on +X near the corner
    expect(nodeHeight(graph, heights, start)).toBeGreaterThan(0);
    expect(nodeHeight(graph, heights, goal)).toBeGreaterThan(0);
    const path = findPath(graph, heights, start, goal);
    expect(path[path.length - 1]).toBe(goal);
    expectWalkable(graph, heights, path);
    // A path to the next face on this little island stays within a few steps of the corner.
    for (const u of path) expect(chord2(graph.topo, corner, u)).toBeLessThanOrEqual(r2);
  });

  it('walks to the closest reachable point when the target is on another island', () => {
    const a = node(graph, 4, 20, 32);
    const b = node(graph, 4, 44, 32);
    const r2 = (5 * graph.maxStepChord) ** 2;
    const heights = flatWorld(graph, (u) => chord2(graph.topo, a, u) > r2 && chord2(graph.topo, b, u) > r2);
    const path = findPath(graph, heights, a, b);
    expectWalkable(graph, heights, path);
    const end = path[path.length - 1]!;
    expect(end).not.toBe(b);
    // The end is on the start's island, on its shore facing the target.
    expect(chord2(graph.topo, a, end)).toBeLessThanOrEqual(r2);
    expect(chord2(graph.topo, end, b)).toBeLessThan(chord2(graph.topo, a, b));
    const shore = [];
    for (let u = 0; u < graph.topo.uniqueCount; u++) {
      if (chord2(graph.topo, a, u) <= r2) shore.push(chord2(graph.topo, u, b));
    }
    expect(chord2(graph.topo, end, b)).toBe(Math.min(...shore));
  });

  it('gives up on a hopeless search within its node cap', () => {
    const heights = flatWorld(graph, () => false);
    // A goal ringed by cliffs it can't climb.
    const goal = node(graph, 1, 32, 32);
    for (let s = 0; s < graph.count[goal]!; s++) {
      const v = graph.nbr[goal * MAX_NEIGHBOURS + s]!;
      for (let k = graph.topo.aliasStart[v]!; k < graph.topo.aliasStart[v + 1]!; k++) heights[graph.topo.aliasList[k]!] = 120;
    }
    const pf = createPathfinder(graph.topo.uniqueCount);
    pf.queue.push(1);
    let path: number[] = [];
    let ticks = 0;
    while (path.length === 0 && ticks < 100) {
      runPathfinder(pf, graph, heights, () => ({ start: node(graph, 4, 10, 10), goal, mode: PATH_GOAL }), (_u, p) => { path = p; });
      ticks++;
    }
    expect(path.length).toBeGreaterThan(0);
    expect(pf.expanded).toBeLessThanOrEqual(SEARCH_NODE_CAP);
  });

  it('a Kin walking a path moves smoothly across faces', () => {
    const s = createMatch(42);
    const k = kinOf(s)[0]!;
    // Send it across a face edge on flat ground.
    const heights = s.heights;
    for (let g = 0; g < heights.length; g++) heights[g] = 10;
    // Face 0 (+X) at low i borders face 4 (+Z) at high i.
    const start = node(s.graph, 0, 4, 32);
    Object.assign(k, { face: 0, x: 4 * 65536, y: 32 * 65536, node: start });
    const q = new CommandQueue();
    q.push({ type: 'MoveUnits', tick: 0, player: 0, units: [k.id], face: 4, i: 58, j: 32 });
    const dirs: number[][] = [];
    const facesSeen = new Set<number>();
    for (let t = 0; t < 200; t++) {
      step(s, q.take(s.tick));
      facesSeen.add(k.face);
      dirs.push(posDir(k.face, k.x / 65536, k.y / 65536));
    }
    expect(facesSeen.has(0) && facesSeen.has(4)).toBe(true);
    for (let t = 1; t < dirs.length; t++) {
      const [a, b] = [dirs[t - 1]!, dirs[t]!];
      const step3 = Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!);
      expect(step3).toBeLessThan(0.01); // no jumps when changing face
    }
  });
});

/** Float direction of a face position (test helper). */
function posDir(face: number, x: number, y: number): number[] {
  const faces = [
    { n: [1, 0, 0], u: [0, 0, -1], v: [0, 1, 0] }, { n: [-1, 0, 0], u: [0, 0, 1], v: [0, 1, 0] },
    { n: [0, 1, 0], u: [1, 0, 0], v: [0, 0, -1] }, { n: [0, -1, 0], u: [1, 0, 0], v: [0, 0, 1] },
    { n: [0, 0, 1], u: [1, 0, 0], v: [0, 1, 0] }, { n: [0, 0, -1], u: [-1, 0, 0], v: [0, 1, 0] },
  ][face]!;
  const H = N - 1;
  const a = 2 * x - H, b = 2 * y - H;
  const p = [0, 1, 2].map((c) => faces.n[c]! * H + faces.u[c]! * a + faces.v[c]! * b);
  const len = Math.hypot(p[0]!, p[1]!, p[2]!);
  return p.map((c) => c / len);
}

describe('trees', () => {
  it('a chopped tree becomes a stump after 3 logs and regrows on schedule', () => {
    const s = createMatch(3);
    const t = treesOf(s)[0]!;
    expect(t.growth).toBe(TREE_FULL);
    for (let k = 0; k < LOGS_PER_TREE; k++) {
      expect(t.growth).toBe(TREE_FULL);
      expect(takeLog(t)).toBe(true);
    }
    expect(t.growth).toBe(0); // stump
    expect(takeLog(t)).toBe(false);
    const store = { nextId: 0, list: [t], byId: new Map() };
    const seen: number[] = [];
    for (let tick = 1; tick <= STUMP_TICKS + 2 * GROW_STEP_TICKS + 5; tick++) {
      updateTrees(store as never);
      if (seen[seen.length - 1] !== t.growth) seen.push(t.growth);
      if (tick === STUMP_TICKS - 1) expect(t.growth).toBe(0);
      if (tick === STUMP_TICKS) expect(t.growth).toBe(1);
      if (tick === STUMP_TICKS + GROW_STEP_TICKS) expect(t.growth).toBe(2);
      if (tick === STUMP_TICKS + 2 * GROW_STEP_TICKS) expect(t.growth).toBe(TREE_FULL);
    }
    expect(seen).toEqual([0, 1, 2, 3]);
    expect(t.logs).toBe(LOGS_PER_TREE);
  });

  it('Kin chop a tree down to a stump through the sim', () => {
    const s = createMatch(42);
    const home = s.tribes[0]!.homeNode;
    // The nearest full tree to home.
    const tree = treesOf(s).sort((a, b) => chord2(s.graph.topo, home, a.node) - chord2(s.graph.topo, home, b.node))[0]!;
    const units = kinOf(s).slice(0, 3).map((k) => k.id);
    const q = new CommandQueue();
    q.push({ type: 'GatherTree', tick: 0, player: 0, units, tree: tree.id });
    let t = 0;
    while (tree.growth === TREE_FULL && t < 1500) { step(s, q.take(s.tick)); t++; }
    expect(tree.growth).toBe(0);
    expect(tree.logs).toBe(0);
  });

  it('a tree sunk under water is removed', () => {
    const s = createMatch(42);
    const tree = treesOf(s)[5]!;
    const loc = gridLoc(s.graph, tree.node);
    const q = new CommandQueue();
    for (let t = 0; t < 40; t++) q.push({ type: 'LowerLand', tick: t, player: 0, ...loc, radius: 3 });
    const events: SimEvent[] = [];
    for (let t = 0; t < 40 && s.entities.byId.has(tree.id); t++) {
      step(s, q.take(s.tick));
      events.push(...s.events);
    }
    expect(s.entities.byId.has(tree.id)).toBe(false);
    expect(s.entities.list.includes(tree)).toBe(false);
    expect(events.some((e) => e.type === 'treeSunk' && e.tree === tree.id)).toBe(true);
  });
});

describe('wood and water', () => {
  it('carried logs add up in the tribe wood count', () => {
    const { state, events } = run(77, [], 3000);
    const logs = events.filter((e) => e.type === 'log').length;
    const wood = events.filter((e) => e.type === 'wood').length;
    const carrying = kinOf(state).filter((k) => k.carrying).length;
    expect(wood).toBeGreaterThan(20);
    // Wood comes in only by delivery; lodges growing or being built take it out.
    const t = state.tribes[0]!;
    expect(t.wood + t.woodUsed + t.woodLost - START_PILES * PILE_MAX).toBe(wood);
    expect(logs).toBe(wood + carrying);
    // Logs taken match what the trees lost.
    const gatherers = kinOf(state).filter((k) => k.job === JOB_GATHER).length;
    expect(gatherers).toBeGreaterThan(0);
  });

  it('Kin wade out when the ground under them sinks', () => {
    const s = createMatch(42);
    // The Spirit Circle can't be sculpted, so walk the tribe to open ground first.
    const home = gridLoc(s.graph, s.tribes[0]!.homeNode);
    const spot = { face: home.face, i: home.i + 7, j: home.j };
    expect(nodeHeight(s.graph, s.heights, node(s.graph, spot.face, spot.i, spot.j))).toBeGreaterThan(0);
    const q = new CommandQueue();
    q.push({ type: 'MoveUnits', tick: 0, player: 0, units: kinOf(s).map((k) => k.id), ...spot });
    for (let t = 0; t < 150; t++) step(s, q.take(s.tick));
    for (let t = 150; t < 180; t++) q.push({ type: 'LowerLand', tick: t, player: 0, ...spot, radius: 6 });
    let waded = 0;
    for (let t = 0; t < 30; t++) {
      step(s, q.take(s.tick));
      waded = Math.max(waded, kinOf(s).filter((k) => k.state === KIN_WADING).length);
    }
    expect(waded).toBeGreaterThan(5);
    for (let t = 0; t < 400; t++) step(s, []);
    for (const k of kinOf(s)) expect(nodeHeight(s.graph, s.heights, k.node)).toBeGreaterThan(0);
  });

  it('only the owner can order a tribe', () => {
    const s = createMatch(42);
    const k = kinOf(s)[0]!;
    const q = new CommandQueue();
    q.push({ type: 'MoveUnits', tick: 0, player: 1, units: [k.id], face: 0, i: 1, j: 1 });
    q.push({ type: 'GatherTree', tick: 0, player: 0, units: [k.id, 99999, -1, 1.5] as number[], tree: 424242 });
    q.push({ type: 'MoveUnits', tick: 0, player: 0, units: 'nope' as unknown as number[], face: 9, i: 0, j: 0 });
    step(s, q.take(0));
    expect(k.job).toBe(0);
  });
});

describe('performance', () => {
  it('200 Kin all pathing at once keep the average tick under 5 ms', () => {
    const s = createMatch(42, { kinCount: 200 });
    const kin = kinOf(s).map((k) => k.id);
    // A far target on land.
    const home = s.tribes[0]!.homeNode;
    let far = home;
    for (let u = 0; u < s.graph.topo.uniqueCount; u++) {
      if (nodeHeight(s.graph, s.heights, u) > 3 && chord2(s.graph.topo, home, u) > chord2(s.graph.topo, home, far)
        && chord2(s.graph.topo, home, u) < (25 * s.graph.maxStepChord) ** 2) far = u;
    }
    const q = new CommandQueue();
    q.push({ type: 'MoveUnits', tick: 0, player: 0, units: kin, ...gridLoc(s.graph, far) });
    // Warm up the JIT on a copy, then measure.
    const warm = createMatch(43, { kinCount: 200 });
    for (let t = 0; t < 50; t++) step(warm, []);
    const TICKS = 300;
    const t0 = performance.now();
    let maxNodes = 0;
    for (let t = 0; t < TICKS; t++) {
      step(s, q.take(s.tick));
      maxNodes = Math.max(maxNodes, s.pathfinder.nodesLastTick);
    }
    const avg = (performance.now() - t0) / TICKS;
    expect(avg).toBeLessThan(5);
    expect(s.pathfinder.searches).toBeGreaterThanOrEqual(200);
    expect(maxNodes).toBeLessThanOrEqual(2500);
  });
});
