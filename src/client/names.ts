// The names the player sees for units and buildings, in one place so they
// can be changed again easily. The code keeps its own ids (ROLE_SPEAR,
// spearbearer_*, BT_SPEAR, SPEAR_*): only these strings are shown.

import { BT_BALLOON, BT_CAMPFIRE, BT_DOCK, BT_EMBER, BT_HUT, BT_SHADE, BT_SPEAR, BT_TOWER, BT_TRUTH } from '../sim/buildings';
import { ROLE_CALLER, ROLE_EMBER, ROLE_KIN, ROLE_SHADE, ROLE_RAPTOR, ROLE_SPEAR, ROLE_TRUTH, ROLE_WANDERER } from '../sim/entities';

/** Shown name of each unit, by role (ROLE_*). Stage 9c: the Spearbearer became the Shieldbearer. */
export const UNIT_NAMES: Readonly<Record<number, string>> = {
  [ROLE_KIN]: 'Kin',
  [ROLE_CALLER]: 'Spiritcaller',
  [ROLE_WANDERER]: 'Wanderer',
  [ROLE_SPEAR]: 'Shieldbearer',
  [ROLE_EMBER]: 'Emberthrower',
  [ROLE_TRUTH]: 'Truthsinger',
  [ROLE_SHADE]: 'Shade',
  // Stage 12: the Night Raptor spell's bird (drawn as a placeholder until the effects stage).
  [ROLE_RAPTOR]: 'Night Raptor',
};

/** Shown name of each building, by type (BT_*). Stage 9c: the Spear Lodge became the War Lodge. */
export const BUILDING_NAMES: Readonly<Record<number, string>> = {
  [BT_HUT]: 'Lodge',
  [BT_SPEAR]: 'War Lodge',
  [BT_EMBER]: 'Ember Lodge',
  [BT_TRUTH]: 'Truthsinger Lodge',
  [BT_SHADE]: 'Shade Lodge',
  [BT_TOWER]: 'Watchtower',
  [BT_CAMPFIRE]: 'Campfire',
  [BT_DOCK]: 'Dock',
  [BT_BALLOON]: 'Balloon Lodge',
};

/** A unit's shown name (or `fallback` for an unknown role). */
export function unitName(role: number, fallback = 'unit'): string {
  return UNIT_NAMES[role] ?? fallback;
}

/** The plural, for counts and buttons ("Shieldbearers", "Kin"). */
export function unitPlural(role: number): string {
  const n = unitName(role);
  return n === 'Kin' ? n : `${n}s`;
}
