// Stage 14a: what the build ghost says when a spot won't do, one short line
// per reason code (SPOT_* from the sim, through placementApi.ts). The enemy
// land reason names the clan whose land it is.

import { BT_TOWER } from '../sim/buildings';
import { BUILDING_NAMES, clanName, type HasTribes } from './names';
import {
  SPOT_BLOCKED, SPOT_CLIFF, SPOT_DOOR, SPOT_EDGE, SPOT_ENEMY_LAND, SPOT_GROUND, SPOT_OK, SPOT_SEALS, SPOT_SHORE,
  SPOT_STEEP, SPOT_TERRITORY, SPOT_UNEXPLORED, SPOT_WALKWAY, SPOT_WATER,
} from './placementApi';

/** The tower's shown name, which claims land. */
const TOWER = BUILDING_NAMES[BT_TOWER] ?? 'Lookout Tower';

/** Every reason's text, by SPOT_* code (the enemy land one without the clan). */
export const SPOT_TEXT: Readonly<Record<number, string>> = {
  [SPOT_EDGE]: "Can't build here",
  [SPOT_WATER]: 'In the water',
  [SPOT_STEEP]: 'Too steep',
  [SPOT_BLOCKED]: 'Something is in the way',
  [SPOT_DOOR]: 'Blocks a door',
  [SPOT_SEALS]: 'It would wall off the land behind it',
  [SPOT_GROUND]: 'The ground is spoilt (mire or lava)',
  [SPOT_SHORE]: 'A Dock needs the shore, its pier over open water',
  [SPOT_WALKWAY]: 'Leave a path all round it',
  [SPOT_TERRITORY]: `Outside your land: build a ${TOWER} here first`,
  [SPOT_ENEMY_LAND]: "That is another tribe's land",
  [SPOT_UNEXPLORED]: "You haven't explored there yet",
  [SPOT_CLIFF]: 'The shore is too steep here',
};

/**
 * The line the ghost shows for a reason. `enemy` is the tribe whose land it is
 * (enemyLandAt), for SPOT_ENEMY_LAND: "That is the Owl Clan's land".
 */
export function spotText(m: HasTribes, reason: number, enemy = -1): string {
  if (reason === SPOT_OK) return '';
  if (reason === SPOT_ENEMY_LAND && enemy >= 0) return `That is the ${clanName(m, enemy)}'s land`;
  return SPOT_TEXT[reason] ?? "Can't build here";
}
