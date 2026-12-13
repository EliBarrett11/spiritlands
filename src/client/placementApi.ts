// Stage 14a: the one door the client uses to ask the sim about placing
// buildings and about land (territory). Everything the build tool, the land
// borders and the ghost show comes through here, so the ghost, the sim's
// PlaceBuilding and the relay's validCommand all agree (online too).
//
// The shapes are fixed by docs/notes/stage-14a-contract.md. These are the
// sim's own functions, re-exported (the stand-ins that filled in before the
// sim's 14a work landed are gone). Nothing here writes to the match.

import { BT_DOCK } from '../sim/buildings';

export {
  SPOT_OK, SPOT_EDGE, SPOT_WATER, SPOT_STEEP, SPOT_BLOCKED, SPOT_DOOR, SPOT_SEALS, SPOT_GROUND, SPOT_SHORE, SPOT_WALKWAY,
  SPOT_TERRITORY, SPOT_ENEMY_LAND, SPOT_UNEXPLORED, SPOT_CLIFF,
  checkLodgeSpot, spotProblems, enemyLandAt, levelWork, spotContext,
  type SpotContext, type SpotProblem,
} from '../sim/lodges';

export {
  LAND_CIRCLE, LAND_TOWER, LAND_BUILDING, LAND_NONE, LAND_SHARED,
  landOwner, landMap, landVersion, landMask, inLandOf, enemyLandOf,
} from '../sim/territory';

// (placement.ts's defaultFacing, not the older one in lodges.ts the sim keeps for itself.)
export { snapSpot, defaultFacing, SNAP_STEPS, type Snap } from '../sim/placement';

/** Whether a building type is a Dock (it snaps to the shore and turns among the facings that work there). */
export function isDock(btype: number): boolean {
  return btype === BT_DOCK;
}
