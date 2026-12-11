// Stage 11b: the rival AI across water (npm run test:full). Seeds whose homes
// start on different landmasses: on Normal one lands a wave by canoe (seed 3)
// and both end within 60 minutes; on Hard a balloon puts a raid down behind
// the enemy's lines (seed 4).
import { describe, expect, it } from 'vitest';
import { createMatch, checksumState, type MatchState } from '../../src/sim/state';
import { bfs } from '../../src/sim/graph';
import { nodeHeight } from '../../src/sim/pathfind';
import { chord2 } from '../../src/sim/topology';
import { KIND_BALLOON, KIND_CANOE } from '../../src/sim/entities';
import { DIFF_HARD, DIFF_NORMAL } from '../../src/sim/difficulty';
import { aiMatch } from '../sim/aimatch';
import { LIMIT, RECORDED } from '../sim/rivalry';

/** Whether the two homes are joined by land at the start of the match. */
function homesJoined(seed: number): boolean {
  const m = createMatch(seed, { rival: true, difficulty: DIFF_NORMAL });
  const [a, b] = [m.tribes[0]!.homeNode, m.tribes[1]!.homeNode];
  let found = false;
  bfs(m.graph, a, 0x7fffffff, (u) => {
    if (u === b) found = true;
    return !found && nodeHeight(m.graph, m.heights, u) > 0;
  });
  return found;
}

interface Landing { tribe: number; kind: number; node: number; tick: number }

/** Every unit put ashore from a vehicle nearer the enemy's home than its own. */
function landingsWatcher(out: Landing[]): (m: MatchState) => void {
  return (m) => {
    for (const e of m.events) {
      if (e.type !== 'unloaded') continue;
      const v = m.entities.byId.get(e.vehicle);
      if (!v || (v.kind !== KIND_CANOE && v.kind !== KIND_BALLOON)) continue;
      const own = m.tribes[v.tribe]!.homeNode, foe = m.tribes[1 - v.tribe]!.homeNode;
      if (chord2(m.graph.topo, e.node, foe) < chord2(m.graph.topo, e.node, own)) {
        out.push({ tribe: v.tribe, kind: v.kind, node: e.node, tick: m.tick });
      }
    }
  };
}

describe('the rival AI across water', () => {
  it('island seeds 1, 3 and 4 start with the homes on different landmasses', () => {
    expect(homesJoined(1)).toBe(false);
    expect(homesJoined(3)).toBe(false);
    expect(homesJoined(4)).toBe(false);
  });

  it('Normal, seed 3: a Dock, canoes, and a wave landed by canoe; the match ends within 60 minutes as recorded', () => {
    const landed: Landing[] = [];
    const r = aiMatch(3, LIMIT, DIFF_NORMAL, landingsWatcher(landed));
    expect(r.diverged).toBe(-1);
    expect(checksumState(r.b)).toBe(checksumState(r.a));
    expect(r.a.result.winner).toBe(RECORDED[3]!.winner);
    expect(r.a.result.endTick).toBe(RECORDED[3]!.end);
    expect(r.a.result.endTick).toBeLessThanOrEqual(LIMIT);
    const t = r.a.result.winner;
    expect(r.ais[t]!.canoeWaves).toBeGreaterThanOrEqual(1);
    expect(r.a.tribes[t]!.stats.canoesBuilt).toBeGreaterThanOrEqual(1);
    expect(r.a.tribes[t]!.stats.carried).toBeGreaterThanOrEqual(1);
    expect(landed.filter((l) => l.tribe === t && l.kind === KIND_CANOE).length).toBeGreaterThanOrEqual(1);
  }, 1_200_000);

  it('Normal, seed 1: ends within 60 minutes as recorded', () => {
    const r = aiMatch(1, LIMIT);
    expect(r.diverged).toBe(-1);
    expect(r.a.result.winner).toBe(RECORDED[1]!.winner);
    expect(r.a.result.endTick).toBe(RECORDED[1]!.end);
    expect(r.a.result.endTick).toBeLessThanOrEqual(LIMIT);
  }, 1_200_000);

  it('Hard, seed 4: a Balloon Lodge and a balloon raid put down behind the lines', () => {
    const landed: Landing[] = [];
    const r = aiMatch(4, LIMIT, DIFF_HARD, landingsWatcher(landed));
    expect(r.diverged).toBe(-1);
    expect(checksumState(r.b)).toBe(checksumState(r.a));
    const raiders = [0, 1].filter((t) => r.ais[t]!.balloonRaids > 0);
    expect(raiders.length).toBeGreaterThanOrEqual(1);
    const t = raiders[0]!;
    expect(r.a.tribes[t]!.stats.balloonsBuilt).toBeGreaterThanOrEqual(1);
    const drops = landed.filter((l) => l.tribe === t && l.kind === KIND_BALLOON);
    expect(drops.length).toBeGreaterThanOrEqual(2);
    // Not before the third wave.
    expect(r.ais[t]!.waves).toBeGreaterThanOrEqual(3);
  }, 1_200_000);
});
