// Training lines (stage 10): Kin queue at a unit lodge's door to be trained.
//
// - QueueTrain (units, building): the player's Kin among `units` walk to their
//   own finished unit lodge (War, Ember, Truthsinger or Shade Lodge) and join
//   its line at the back, in the order the command lists them (those already
//   in that line keep their place). Lodge.line holds their ids, front first.
//   Each has its own spot (lineSpots): the front spot is the door, the rest
//   wrap round the building from the point straight out from the door, along
//   the ring two points out from the footprint (just outside the walkway), then
//   three out if that runs short; only free land points count. At most
//   LINE_MAX (and no more than there are spots): Kin sent to a full line are
//   refused and carry on with what they were doing.
// - Walking there they have JOB_TRAINLINE and KIN_MOVING; on their spot,
//   KIN_QUEUING (`jobNode` is the spot, `site` the lodge).
// - When no one is inside, the Kin at the front (standing at the door) goes
//   in and pays the unit's wood then. Without the wood it waits at the front
//   (waitingForWood). The unit comes out of the door trainTicks later (the
//   Hard rival's trainPercent applies).
// - A Kin in the line given any other order (or fleeing, converted, killed)
//   leaves it, and those behind step up to their new spots. A Kin that fled
//   from the line joins it again at the back once it stops running.
// - If the lodge burns down or is wrecked, the line breaks up (the Kin go
//   idle) and the unit inside is lost.
// - Train (building, count) is a shortcut: it sends the `count` nearest free
//   Kin of the tribe (idle, gathering without a log, walking home, or resting
//   in a lodge that keeps one inside) to the line the same way.
//
// Lodge.queue is kept, derived: the line's length plus the one inside.

import { idiv } from './fixed';
import { BUILDING_TYPES, FACING_DIRS, doorPoint, footprintPoint, sideLo } from './buildings';
import { type Kin, type Lodge, KIND_KIN, ROLE_KIN, removeEntity } from './entities';
import {
  type World, JOB_MOVE, JOB_TRAINLINE, KIN_HOME, KIN_MOVING, KIN_QUEUING, TASK_NONE,
  exitLodge, goIdleUnit, ownUnits, requestPath, spawnKinAt, within,
} from './kin';
import { PATH_GOAL } from './pathfind';
import { isActive } from './spirit';
import { takeWoodNear } from './woodpiles';
import type { PlayerId } from './commands';
import { free } from './solid';
import { lodgeById, nearestFreeKin } from './lodges';

/** Most Kin in one lodge's training line. */
export const LINE_MAX = 12;
/** Ticks a Kin at the front that couldn't reach the door waits before trying again. */
export const LINE_RETRY_TICKS = 30;

/** A finished, standing unit lodge (one that trains) with this id, or null. */
function trainingLodge(w: World, id: unknown): Lodge | null {
  if (typeof id !== 'number' || (id | 0) !== id) return null;
  const l = lodgeById(w, id);
  return l && l.built && !l.wreck && BUILDING_TYPES[l.btype]!.trains >= 0 ? l : null;
}

/** The unique node at footprint offset (a across, b deep toward the door) of a building, or -1 off its face. */
function gridNode(w: World, l: Lodge, a: number, b: number): number {
  const n = w.graph.n;
  const [gi, gj] = footprintPoint(l.gi, l.gj, l.facing, a, b);
  if (gi < 0 || gj < 0 || gi > n - 1 || gj > n - 1) return -1;
  return w.graph.topo.uniqueOf[(l.face * n + gj) * n + gi]!;
}

/**
 * The offsets (a, b) of the ring `r` points out from a footprint, in order
 * round it: from the point straight out from the door, along the front toward
 * +a, down that side, along the back, up the other side and back along the
 * front to just short of where it started.
 */
function ringOrder(t: { width: number; depth: number }, r: number): [number, number][] {
  const a0 = sideLo(t.width) - r, a1 = sideLo(t.width) + t.width - 1 + r;
  const b0 = sideLo(t.depth) - r, b1 = sideLo(t.depth) + t.depth - 1 + r;
  const out: [number, number][] = [];
  for (let a = 0; a <= a1; a++) out.push([a, b1]);
  for (let b = b1 - 1; b >= b0; b--) out.push([a1, b]);
  for (let a = a1 - 1; a >= a0; a--) out.push([a, b0]);
  for (let b = b0 + 1; b <= b1; b++) out.push([a0, b]);
  for (let a = a0 + 1; a < 0; a++) out.push([a, b1]);
  return out;
}

/**
 * Stage 10: the spots of a lodge's training line, front first (at most
 * LINE_MAX): its door, then the free land points two out from the footprint
 * (just outside the walkway ring), wrapping round the building from the one
 * straight out from the door, then those three out if more are needed.
 */
export function lineSpots(w: World, l: Lodge): number[] {
  const t = BUILDING_TYPES[l.btype]!;
  const out: number[] = [l.door];
  for (const r of [2, 3]) {
    for (const [a, b] of ringOrder(t, r)) {
      if (out.length >= LINE_MAX) return out;
      const u = gridNode(w, l, a, b);
      if (u >= 0 && !out.includes(u) && free(w, u)) out.push(u);
    }
  }
  return out;
}

/** Puts a Kin at the back of a lodge's line, walking to `spot`. */
function joinLine(w: World, k: Kin, l: Lodge, spot: number): void {
  if (k.state === KIN_HOME) {
    const home = lodgeById(w, k.lodge);
    if (home) exitLodge(w, k, home, false);
  }
  l.line.push(k.id);
  k.orders = [];
  k.job = JOB_TRAINLINE;
  k.site = l.id;
  k.jobNode = spot;
  k.jobTree = -1;
  k.task = TASK_NONE;
  k.target = -1;
  k.amove = -1;
  k.fightBack = 0;
  k.speedCap = 0;
  k.timer = 0;
  k.state = KIN_MOVING;
  requestPath(w, k, spot, PATH_GOAL, 0);
}

/** Room left in a lodge's line (its spots may be fewer than LINE_MAX). */
function room(spots: readonly number[], l: Lodge): number {
  return Math.min(LINE_MAX, spots.length) - l.line.length;
}

/** Whether `k` is (still) a member of `l`'s line. */
function inLine(w: World, l: Lodge, id: number): Kin | null {
  const e = w.entities.byId.get(id);
  if (!e || e.kind !== KIND_KIN || e.dead || !isActive(e) || e.tribe !== l.tribe) return null;
  return e.job === JOB_TRAINLINE && e.site === l.id ? e : null;
}

/**
 * QueueTrain: the player's Kin among `units` join the line at their own
 * finished unit lodge `building`, at the back, in the order given (see the
 * head of this file). Returns how many are in it from this order.
 */
export function orderQueueTrain(w: World, player: PlayerId, units: unknown, building: unknown): number {
  const l = trainingLodge(w, building);
  if (!l) return 0;
  const tribe = w.tribes[l.tribe];
  if (!tribe || tribe.player !== player) return 0;
  // (Checked before ownUnits, which brings Kin out of their lodges.)
  const kin = ownUnits(w, player, units).filter((k) => k.role === ROLE_KIN && k.tribe === l.tribe);
  if (kin.length === 0) return 0;
  tidyLine(w, l);
  const spots = lineSpots(w, l);
  let sent = 0;
  for (const k of kin) {
    if (l.line.includes(k.id)) {
      sent++;
      continue;
    }
    if (room(spots, l) <= 0) break; // the line is full: the rest are refused
    joinLine(w, k, l, spots[l.line.length]!);
    sent++;
  }
  l.queue = l.line.length + (l.trainTimer > 0 ? 1 : 0);
  return sent;
}

/**
 * Train (the shortcut): the `count` nearest free Kin of the lodge's tribe
 * join its line. Returns how many were sent.
 */
export function orderTrain(w: World, player: PlayerId, building: unknown, count: unknown): number {
  if (typeof count !== 'number' || (count | 0) !== count || count < 1) return 0;
  const l = trainingLodge(w, building);
  if (!l) return 0;
  const tribe = w.tribes[l.tribe];
  if (!tribe || tribe.player !== player) return 0;
  tidyLine(w, l);
  const spots = lineSpots(w, l);
  let sent = 0;
  while (sent < count && room(spots, l) > 0) {
    const k = nearestFreeKin(w, l);
    if (!k) break;
    joinLine(w, k, l, spots[l.line.length]!);
    sent++;
  }
  l.queue = l.line.length + (l.trainTimer > 0 ? 1 : 0);
  w.events.push(sent > 0 ? { type: 'trainQueued', lodge: l.id, node: l.node } : { type: 'trainFailed', lodge: l.id, node: l.node });
  return sent;
}

/**
 * A Kin that fled from a line (or fought back) joins it again at the back,
 * if the lodge still stands and has room. Returns whether it did.
 */
export function rejoinLine(w: World, k: Kin, lodge: number): boolean {
  const l = trainingLodge(w, lodge);
  if (!l || l.tribe !== k.tribe || k.role !== ROLE_KIN) return false;
  tidyLine(w, l);
  if (l.line.includes(k.id)) l.line.splice(l.line.indexOf(k.id), 1);
  const spots = lineSpots(w, l);
  if (room(spots, l) <= 0) return false;
  joinLine(w, k, l, spots[l.line.length]!);
  return true;
}

/** A Kin reached its spot in the line: it stands there (queuing). Returns false if its lodge is gone. */
export function lineArrived(w: World, k: Kin): boolean {
  const l = trainingLodge(w, k.site);
  if (!l || !l.line.includes(k.id)) return false;
  k.state = KIN_QUEUING;
  k.path = [];
  k.pathIdx = 0;
  k.timer = LINE_RETRY_TICKS;
  return true;
}

/** Whether a Kin is at the front of its line, ready to go in, but its tribe hasn't the wood (the client shows a log). */
export function waitingForWood(w: World, k: Kin): boolean {
  if (k.job !== JOB_TRAINLINE || k.state !== KIN_QUEUING) return false;
  const l = trainingLodge(w, k.site);
  if (!l || l.line[0] !== k.id || l.trainTimer > 0) return false;
  const tribe = w.tribes[l.tribe];
  return !!tribe && tribe.wood < BUILDING_TYPES[l.btype]!.trainWood;
}

/** The lodge is gone or wrecked: everyone in its line goes idle. */
export function disbandLine(w: World, l: Lodge): void {
  for (const id of l.line) {
    const k = inLine(w, l, id);
    if (k) goIdleUnit(w, k);
  }
  l.line = [];
  l.queue = l.trainTimer > 0 ? 1 : 0;
}

/** Drops from the line anyone no longer in it (another order, dead, converted). */
function tidyLine(w: World, l: Lodge): void {
  if (l.line.length === 0) return;
  l.line = l.line.filter((id) => inLine(w, l, id) !== null);
}

/** Training done: the new unit steps out of the door and walks a couple of steps clear. */
function finishTraining(w: World, l: Lodge): void {
  const type = BUILDING_TYPES[l.btype]!;
  l.trainTimer = 0;
  l.trainee = -1;
  const unit = spawnKinAt(w, l.tribe, l.door, type.trains);
  const n = w.graph.n;
  const [di, dj] = FACING_DIRS[l.facing]!;
  const [doorI, doorJ] = doorPoint(l.gi, l.gj, l.btype, l.facing);
  const oi = doorI + di * 2, oj = doorJ + dj * 2;
  let out = -1;
  if (oi >= 0 && oj >= 0 && oi < n && oj < n) out = w.graph.topo.uniqueOf[(l.face * n + oj) * n + oi]!;
  if (out < 0 || !free(w, out)) out = l.door;
  unit.job = JOB_MOVE;
  unit.jobNode = out;
  unit.task = TASK_NONE;
  unit.state = KIN_MOVING;
  requestPath(w, unit, out, PATH_GOAL, 0);
  w.events.push({ type: 'trained', lodge: l.id, unit: unit.id, node: l.door });
}

/**
 * One tick of a finished unit lodge's training (after the unit update): the
 * line is tidied and its Kin sent on to their spots, the unit inside counts
 * down and comes out, and the Kin at the front goes in if it can pay.
 */
export function updateTraining(w: World, l: Lodge): void {
  tidyLine(w, l);
  if (l.trainTimer > 0 && --l.trainTimer <= 0) finishTraining(w, l);
  if (l.trainTimer === 0 && l.line.length > 0) {
    const k = inLine(w, l, l.line[0]!)!;
    if (k.state === KIN_QUEUING) {
      if (within(w.graph, k.node, l.door, 15)) {
        const type = BUILDING_TYPES[l.btype]!;
        const tribe = w.tribes[l.tribe]!;
        if (tribe.wood >= type.trainWood) {
          tribe.woodUsed += takeWoodNear(w, tribe.id, l.node, type.trainWood);
          l.line.shift();
          // The Hard rival trains faster (stage 7): trainPercent of the normal time.
          l.trainTimer = Math.max(1, idiv(type.trainTicks * tribe.trainPercent, 100));
          l.trainee = k.id;
          w.events.push({ type: 'trainStart', lodge: l.id, node: l.door });
          removeEntity(w.entities, k);
        }
      } else if (--k.timer <= 0) {
        // Not at the door (its way was blocked): try again now and then.
        k.timer = LINE_RETRY_TICKS;
        k.state = KIN_MOVING;
        requestPath(w, k, l.door, PATH_GOAL, 0);
      }
    }
  }
  if (l.line.length > 0) {
    const spots = lineSpots(w, l);
    const cap = Math.min(LINE_MAX, spots.length);
    // (Spots lost to a new building or the sea: those at the back drop out.)
    while (l.line.length > cap) {
      const k = inLine(w, l, l.line.pop()!);
      if (k) goIdleUnit(w, k);
    }
    for (let i = 0; i < l.line.length; i++) {
      const k = inLine(w, l, l.line[i]!)!;
      const spot = spots[i]!;
      if (k.jobNode !== spot) {
        // Stepping up (or the spots moved): on to its new spot.
        k.jobNode = spot;
        if (k.state === KIN_QUEUING || k.state === KIN_MOVING) {
          k.state = KIN_MOVING;
          requestPath(w, k, spot, PATH_GOAL, 0);
        }
      }
    }
  }
  l.queue = l.line.length + (l.trainTimer > 0 ? 1 : 0);
}
