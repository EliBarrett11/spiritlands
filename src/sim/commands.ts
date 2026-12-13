// Player input becomes command objects stamped with the tick they apply on.
// In lockstep multiplayer every client feeds the same commands into step().

export type PlayerId = number;

/** A brush aimed at one grid point of the planet. */
export interface BrushTarget {
  face: number;
  i: number;
  j: number;
  /** Brush radius in grid points. */
  radius: number;
}

export type CommandPayload =
  | { type: 'noop' }
  | ({ type: 'RaiseLand' } & BrushTarget)
  | ({ type: 'LowerLand' } & BrushTarget)
  | ({ type: 'FlattenLand' } & BrushTarget)
  /** Walk the given units to a grid point (each to its own spot around it). */
  | { type: 'MoveUnits'; units: number[]; face: number; i: number; j: number; queued?: boolean }
  /** Send the given units to chop a tree and carry its logs home. */
  | { type: 'GatherTree'; units: number[]; tree: number }
  /**
   * Place a building site ('lodge', 'spear_lodge', 'ember_lodge',
   * 'truth_lodge', 'shade_lodge', 'tower', 'campfire', and with
   * MatchOptions.comingSoon 'dock' and 'balloon_lodge'; see buildings.ts) anchored on a grid point, its door
   * pointing along `facing` (0 to 3, see Lodge.facing; out of range or
   * missing means the default, toward the Spirit Circle).
   */
  | { type: 'PlaceBuilding'; building: string; face: number; i: number; j: number; facing?: number }
  /** Send the given Kin (stage 9c: and warriors) to pray at the Spirit Circle. */
  | { type: 'Pray'; units: number[] }
  /** The player's Spiritcaller casts a spell (an id from SPELLS, e.g. 'spirit_bolt') at a grid point; stage 12: it needs a stored charge. */
  | { type: 'CastSpell'; spell: string; face: number; i: number; j: number }
  /** Stage 12: the player's tribe starts (`on` true) or stops charging a spell (an id from SPELLS). */
  | { type: 'SetCharging'; spell: string; on: boolean }
  /**
   * Stage 10: a shortcut that sends the `count` nearest free Kin of the
   * lodge's tribe to queue in its training line (see QueueTrain).
   */
  | { type: 'Train'; building: number; count: number }
  /**
   * Stage 6: the warriors among `units` attack an enemy unit or building
   * (stage 8: every warrior; a Shade sabotages; stage 9b: Kin too, with their clubs).
   */
  | { type: 'Attack'; units: number[]; target: number; queued?: boolean }
  /** Stage 6: the Spearbearers walk to a point, fighting any enemy met on the way (stage 9b: Kin too). */
  | { type: 'AttackMove'; units: number[]; face: number; i: number; j: number; queued?: boolean }
  /** Stage 6: the Spearbearers stand guard at a point, fighting enemies within `radius` cells (1 to 20). */
  | { type: 'Guard'; units: number[]; face: number; i: number; j: number; radius: number }
  /**
   * Stage 8: the first of `units` walks to the player's Lookout Tower and goes
   * up (one unit per tower). `queued` on MoveUnits, Attack and AttackMove
   * (Shift) runs the order after the ones a unit already has.
   */
  | { type: 'EnterTower'; units: number[]; tower: number }
  /** Stage 8: the units come down from their towers. */
  | { type: 'ExitTower'; units: number[] }
  /**
   * Stage 9b: the Kin (stage 9c: and Spearbearers and Emberthrowers) among `units` dance at the player's finished Campfire
   * (`campfire`, its entity id), each on its own spot, up to CAMPFIRE_SPOTS.
   */
  | { type: 'Dance'; units: number[]; campfire: number }
  /**
   * Stage 10: the player's Kin among `units` walk to their own finished unit
   * lodge `building` and queue in its training line (trainline.ts); each pays
   * the unit's wood as it goes in.
   */
  | { type: 'QueueTrain'; units: number[]; building: number }
  /** Stage 10: the warriors among `units` guard their Spiritcaller (orders.ts). */
  | { type: 'GuardCaller'; units: number[] }
  /** Stage 10: the warriors and Kin among `units` walk a loop of 2 to 8 points for ever, fighting what they meet. */
  | { type: 'Patrol'; units: number[]; points: { face: number; i: number; j: number }[] }
  /** Stage 10: the units take (`on`) or leave the stand-ground stance (orders.ts). */
  | { type: 'StandGround'; units: number[]; on: boolean }
  /** Stage 11b: units walk to `vehicle` (own canoe or balloon) and climb in, while there are seats. */
  | { type: 'Board'; units: number[]; vehicle: number }
  /** Stage 11b: a canoe sails to a water or shore point, a balloon flies to any point (needs a passenger aboard). */
  | { type: 'MoveVehicle'; vehicle: number; face: number; i: number; j: number }
  /**
   * Stage 11b: put passengers off: a canoe sails to the nearest shore (to the
   * given point if any), a balloon lowers where it is. `units` picks some of
   * them (a portrait click); empty or absent means everyone.
   */
  | { type: 'Unload'; vehicle: number; units?: number[]; face?: number; i?: number; j?: number }
  /** Stage 11b: queue a canoe at a finished Dock or a balloon at a finished Balloon Lodge (wood paid on starting). */
  | { type: 'BuildVehicle'; building: number };

export type Command = CommandPayload & {
  /** The tick on which this command is applied. */
  tick: number;
  player: PlayerId;
};

/** Holds commands until their tick comes up. Ordering is deterministic. */
export class CommandQueue {
  private byTick = new Map<number, Command[]>();

  push(cmd: Command): void {
    let list = this.byTick.get(cmd.tick);
    if (!list) {
      list = [];
      this.byTick.set(cmd.tick, list);
    }
    list.push(cmd);
  }

  /**
   * Removes and returns the commands for `tick`, sorted by player (on even
   * ticks player 0 first, on odd ticks player 1, so neither always goes
   * first) and then by arrival order, so every client applies them in the
   * same order.
   */
  take(tick: number): Command[] {
    const list = this.byTick.get(tick);
    if (!list) return [];
    this.byTick.delete(tick);
    return list
      .map((c, i) => ({ c, i }))
      // Stage 8: the players take turns going first, tick by tick.
      .sort((a, b) => ((a.c.player + tick) & 1) - ((b.c.player + tick) & 1) || a.c.player - b.c.player || a.i - b.i)
      .map((e) => e.c);
  }

  /** Drops every pending command (used when the world is reset). */
  clear(): void {
    this.byTick.clear();
  }

  get pendingCount(): number {
    let n = 0;
    for (const list of this.byTick.values()) n += list.length;
    return n;
  }
}

/**
 * Stage 13: the order a tick's commands are applied in, for a match of `n`
 * tribes: by player, taking turns going first tick by tick (the key is
 * (player - tick) mod n, smallest first), then in the order given (arrival).
 * A stable sort, so for two tribes it is CommandQueue's order. step() puts
 * every tick's commands in this order itself. Returns a new array.
 */
export function orderCommands<C extends { player: number }>(cmds: readonly C[], tick: number, n: number): C[] {
  if (n <= 1 || cmds.length <= 1) return cmds.slice();
  const key = (p: number) => (((p - tick) % n) + n) % n;
  return cmds
    .map((c, i) => ({ c, i, k: key(c.player) }))
    .sort((a, b) => a.k - b.k || a.i - b.i)
    .map((e) => e.c);
}

// --- checking commands from the network (stage 13). No imports, so the relay can use it alone.

/** Most units one command may name. */
export const CMD_MAX_UNITS = 512;
/** Most points in a Patrol. */
export const CMD_MAX_POINTS = 8;
/** Longest building or spell id. */
export const CMD_MAX_ID = 32;

type FieldKind = 'int' | 'int?' | 'bool' | 'bool?' | 'id' | 'units' | 'units?' | 'points';

const BRUSH: Record<string, FieldKind> = { face: 'int', i: 'int', j: 'int', radius: 'int' };
const AT: Record<string, FieldKind> = { face: 'int', i: 'int', j: 'int' };

/** Each command type's fields (besides `type`, and the `tick` and `player` the relay stamps). */
const COMMAND_FIELDS: Record<string, Record<string, FieldKind>> = {
  noop: {},
  RaiseLand: BRUSH,
  LowerLand: BRUSH,
  FlattenLand: BRUSH,
  MoveUnits: { units: 'units', ...AT, queued: 'bool?' },
  GatherTree: { units: 'units', tree: 'int' },
  PlaceBuilding: { building: 'id', ...AT, facing: 'int?' },
  Pray: { units: 'units' },
  CastSpell: { spell: 'id', ...AT },
  SetCharging: { spell: 'id', on: 'bool' },
  Train: { building: 'int', count: 'int' },
  Attack: { units: 'units', target: 'int', queued: 'bool?' },
  AttackMove: { units: 'units', ...AT, queued: 'bool?' },
  Guard: { units: 'units', ...AT, radius: 'int' },
  EnterTower: { units: 'units', tower: 'int' },
  ExitTower: { units: 'units' },
  Dance: { units: 'units', campfire: 'int' },
  QueueTrain: { units: 'units', building: 'int' },
  GuardCaller: { units: 'units' },
  Patrol: { units: 'units', points: 'points' },
  StandGround: { units: 'units', on: 'bool' },
  Board: { units: 'units', vehicle: 'int' },
  MoveVehicle: { vehicle: 'int', ...AT },
  Unload: { vehicle: 'int', units: 'units?', face: 'int?', i: 'int?', j: 'int?' },
  BuildVehicle: { building: 'int' },
};

function plainObject(v: unknown): v is Record<string, unknown> {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return false;
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
}

function intList(v: unknown, max: number): boolean {
  return Array.isArray(v) && v.length <= max && v.every((x) => Number.isSafeInteger(x));
}

function fieldOk(kind: FieldKind, v: unknown): boolean {
  switch (kind) {
    case 'int': return Number.isSafeInteger(v);
    case 'int?': return v === undefined || Number.isSafeInteger(v);
    case 'bool': return typeof v === 'boolean';
    case 'bool?': return v === undefined || typeof v === 'boolean';
    case 'id': return typeof v === 'string' && v.length <= CMD_MAX_ID;
    case 'units': return intList(v, CMD_MAX_UNITS);
    case 'units?': return v === undefined || intList(v, CMD_MAX_UNITS);
    case 'points':
      return Array.isArray(v) && v.length <= CMD_MAX_POINTS && v.every((p) => plainObject(p)
        && Object.keys(p).every((k) => k === 'face' || k === 'i' || k === 'j')
        && Number.isSafeInteger(p.face) && Number.isSafeInteger(p.i) && Number.isSafeInteger(p.j));
  }
}

/**
 * Stage 13: whether `cmd` is a well-formed command: a plain object of a
 * known `type` with exactly that type's fields (optional ones may be left
 * out), each of the right type, numbers only safe integers, unit lists at
 * most CMD_MAX_UNITS long and patrols at most CMD_MAX_POINTS. `tick` and
 * `player`, if there, must be integers too. It doesn't check the command
 * makes sense in the match (the sim's orders do that).
 */
export function validCommand(cmd: unknown): cmd is CommandPayload {
  if (!plainObject(cmd) || typeof cmd.type !== 'string') return false;
  if (!Object.prototype.hasOwnProperty.call(COMMAND_FIELDS, cmd.type)) return false;
  const fields = COMMAND_FIELDS[cmd.type]!;
  for (const k of Object.keys(cmd)) {
    if (k === 'type') continue;
    if (k === 'tick' || k === 'player') {
      if (!Number.isSafeInteger(cmd[k])) return false;
      continue;
    }
    if (!Object.prototype.hasOwnProperty.call(fields, k)) return false;
  }
  for (const k of Object.keys(fields)) if (!fieldOk(fields[k]!, cmd[k])) return false;
  return true;
}
