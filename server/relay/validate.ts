// The relay's check on a command before it goes into a turn.
//
// TODO(stage 13 merge): swap this for `validCommand(cmd): cmd is CommandPayload`
// from src/sim/commands.ts once the sim agent's change lands. That one checks
// every field's type and the array bounds; this minimal stand-in only checks
// that the command is plain integer JSON with a known `type`.

import type { CommandPayload } from '../../src/sim/commands';
import { plainIntegerJson } from '../../src/net/protocol';

/** Every CommandPayload `type` (src/sim/commands.ts). */
export const COMMAND_TYPES: ReadonlySet<string> = new Set<CommandPayload['type']>([
  'noop',
  'RaiseLand',
  'LowerLand',
  'FlattenLand',
  'MoveUnits',
  'GatherTree',
  'PlaceBuilding',
  'Pray',
  'CastSpell',
  'SetCharging',
  'Train',
  'Attack',
  'AttackMove',
  'Guard',
  'EnterTower',
  'ExitTower',
  'Dance',
  'QueueTrain',
  'GuardCaller',
  'Patrol',
  'StandGround',
  'Board',
  'MoveVehicle',
  'Unload',
  'BuildVehicle',
]);

/** Plain JSON object, integers only, with a known command type. */
export function relayValidCommand(cmd: unknown): cmd is CommandPayload {
  if (typeof cmd !== 'object' || cmd === null || Array.isArray(cmd)) return false;
  const type = (cmd as { type?: unknown }).type;
  if (typeof type !== 'string' || !COMMAND_TYPES.has(type)) return false;
  return plainIntegerJson(cmd);
}
