// Stage 13: scripted "human" orders for the lockstep tests (from the client's
// own match, so they are sent at whatever time the client gets there).

import type { MatchState } from '../../src/sim/state';
import type { CommandPayload } from '../../src/sim/commands';
import { KIND_KIN, KIND_TREE, ROLE_KIN } from '../../src/sim/entities';
import { MAX_NEIGHBOURS, bfs } from '../../src/sim/graph';
import { gridOf, type NetPlayer } from './harness';

/** The next scripted order for `tribe` on this tick, or null (one every `every` ticks, cycling through 4 kinds). */
export function scriptedOrder(m: MatchState, tribe: number, every = 37, offset = 0): CommandPayload | null {
  if ((m.tick + offset) % every !== 0) return null;
  const t = m.tribes[tribe];
  if (!t || t.defeated >= 0) return null;
  const kin: number[] = [];
  for (const e of m.entities.list) if (e.kind === KIND_KIN && e.tribe === tribe && !e.dead && e.role === ROLE_KIN) kin.push(e.id);
  if (kin.length === 0) return null;
  const n = Math.floor((m.tick + offset) / every);
  const home = t.homeNode;
  switch (n % 4) {
    case 0: {
      const count = m.graph.count[home]!;
      const v = m.graph.nbr[home * MAX_NEIGHBOURS + (n % count)]!;
      return { type: 'MoveUnits', units: kin.slice(0, 3), ...gridOf(m, v >= 0 ? v : home) };
    }
    case 1: {
      const near = new Set<number>();
      bfs(m.graph, home, 10, (u) => {
        near.add(u);
        return true;
      });
      const tree = m.entities.list.find((e) => e.kind === KIND_TREE && !e.dead && near.has(e.node));
      return tree ? { type: 'GatherTree', units: kin.slice(3, 6), tree: tree.id } : null;
    }
    case 2:
      return { type: 'Pray', units: kin.slice(6, 8) };
    default:
      return { type: 'MoveUnits', units: kin.slice(0, 2), ...gridOf(m, home), queued: true };
  }
}

/** An onStep for a scripted human player. */
export function scripted(every: number, offset: number): (p: NetPlayer, m: MatchState) => void {
  return (p, m) => {
    const lc = p.lc;
    if (!lc || !lc.canCommand) return;
    const cmd = scriptedOrder(m, lc.myTribe, every, offset);
    if (cmd) lc.sendCommand(cmd);
  };
}
