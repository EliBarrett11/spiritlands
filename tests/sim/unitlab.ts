// Shared helpers for the stage 8 unit tests: a flat, empty lab face and
// units placed on it by grid point.
import { createMatch, step, type MatchState } from '../../src/sim/state';
import { CommandQueue, type Command, type CommandPayload } from '../../src/sim/commands';
import { planetIndex } from '../../src/sim/planet';
import {
  KIND_KIN, ROLE_CALLER, compactEntities, nodeFace, placeAtNode, removeEntity, type Kin,
} from '../../src/sim/entities';
import { spawnKinAt, type SimEvent } from '../../src/sim/kin';
import { createLodge } from '../../src/sim/lodges';
import { isActive } from '../../src/sim/spirit';

export const N = 64;

export interface Lab { s: MatchState; face: number; q: CommandQueue; events: SimEvent[] }

/**
 * A flat lab face (the far side from tribe 0's home), empty but for what a
 * test puts there. Stage 10: fog of war off unless asked for (these tests are
 * about how units fight, not what they can see).
 */
export function lab(seed = 11, fog = false): Lab {
  const s = createMatch(seed, { wanderers: 0, rival: true, fog });
  const face = nodeFace(s.graph, s.tribes[0]!.homeNode) ^ 1;
  for (let j = 1; j < N - 1; j++) for (let i = 1; i < N - 1; i++) s.heights[planetIndex(N, face, i, j)] = 10;
  for (const e of s.entities.list) if (e.face === face && e.kind !== KIND_KIN) removeEntity(s.entities, e);
  for (const e of s.entities.list) if (e.kind === KIND_KIN && e.face === face && e.role !== ROLE_CALLER) removeEntity(s.entities, e);
  compactEntities(s.entities);
  return { s, face, q: new CommandQueue(), events: [] };
}

export function nodeOf(s: MatchState, face: number, i: number, j: number): number {
  return s.graph.topo.uniqueOf[planetIndex(N, face, i, j)]!;
}

export function put(L: Lab, tribe: number, role: number, i: number, j: number): Kin {
  const u = nodeOf(L.s, L.face, i, j);
  const k = spawnKinAt(L.s, tribe, u, role);
  placeAtNode(L.s.graph, k, u);
  return k;
}

/** A finished building of `btype` for `tribe` anchored at (i, j) on the lab face. */
export function building(L: Lab, tribe: number, btype: number, i: number, j: number, facing = 0) {
  return createLodge(L.s, L.s.tribes[tribe]!, L.face, i, j, true, facing, btype);
}

export function order(L: Lab, player: number, c: CommandPayload): void {
  L.q.push({ ...c, tick: L.s.tick, player } as Command);
}

/** Steps until `until` holds (or `max` ticks), collecting events. Returns the ticks played. */
export function run(L: Lab, max: number, until: () => boolean = () => false): number {
  let t = 0;
  for (; t < max && !until(); t++) {
    step(L.s, L.q.take(L.s.tick));
    L.events.push(...L.s.events);
  }
  return t;
}

export const alive = (k: Kin) => !k.dead && isActive(k);
export const describeUnits = (ks: Kin[]) => ks.map((k) => (alive(k) ? `${k.tribe}:${k.hp}` : 'dead')).join(',');
