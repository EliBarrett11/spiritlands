// The names the player sees for units and buildings, in one place so they
// can be changed again easily. The code keeps its own ids (ROLE_SPEAR,
// spearbearer_*, BT_SPEAR, SPEAR_*): only these strings are shown.

import { BT_BALLOON, BT_CAMPFIRE, BT_DOCK, BT_EMBER, BT_HUT, BT_SHADE, BT_SPEAR, BT_TOWER, BT_TRUTH } from '../sim/buildings';
import { COLOUR_BLUE, COLOUR_COUNT, COLOUR_RED } from '../net/protocol';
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

// --- Stage 13: tribe colours and clan names
//
// The sim knows only a tribe's colour index (COLOUR_* in src/net/protocol.ts);
// what the player sees (the colour's name, its clan, the cloth and marker
// colours) is here, in one table indexed by colour. Everything that draws or
// names a tribe goes through tribeColourIndex(m, tribeId).


export interface TribeColour {
  /** The colour's name: 'Blue'. */
  name: string;
  /** Its clan: 'Heron Clan'. */
  clan: string;
  /** The cloth colour, sRGB 0..255 (sprites, models; markers and minimap dots a little brighter). */
  rgb: readonly [number, number, number];
  /** The same as CSS (text, swatches). */
  css: string;
}

const css = (c: readonly [number, number, number]) => `rgb(${c[0]}, ${c[1]}, ${c[2]})`;
const colour = (name: string, clan: string, rgb: readonly [number, number, number]): TribeColour => ({ name, clan, rgb, css: css(rgb) });

/**
 * By colour index: Blue (Heron Clan), Red (Bison Clan), Yellow (Owl Clan), Green (Serpent Clan).
 * Green replaced the old violet in stage 13: an emerald (hue about 152°), well
 * away from the planet's yellow-green grass (hue 73° to 92°) and darker and
 * bluer than it, but short of the spirit cyan (about 174°) and the sea.
 */
export const TRIBE_COLOURS: readonly TribeColour[] = [
  colour('Blue', 'Heron Clan', [52, 110, 214]),
  colour('Red', 'Bison Clan', [214, 32, 26]),
  colour('Yellow', 'Owl Clan', [214, 186, 40]),
  colour('Green', 'Serpent Clan', [20, 192, 112]),
];

/** Something with the match's tribe list (a MatchState). */
export interface HasTribes { readonly tribes: readonly unknown[] }

/**
 * A tribe's colour index (COLOUR_*). The one place the client reads it.
 * TODO(stage13-merge): once the sim's Tribe has `colour`, this is just `m.tribes[id].colour`;
 * until then tribe 0 is the red Bison Clan and every other tribe the blue Heron Clan, as before.
 */
export function tribeColourIndex(m: HasTribes, id: number): number {
  const c = (m.tribes[id] as { colour?: number } | undefined)?.colour;
  if (typeof c === 'number' && c >= 0 && c < COLOUR_COUNT) return c;
  return id === 0 ? COLOUR_RED : COLOUR_BLUE;
}

/** A tribe's entry in TRIBE_COLOURS. */
export function tribeColour(m: HasTribes, id: number): TribeColour {
  return TRIBE_COLOURS[tribeColourIndex(m, id)]!;
}

/** A tribe's clan name ('Heron Clan'). */
export function clanName(m: HasTribes, id: number): string {
  return tribeColour(m, id).clan;
}

/** "Red (Bison Clan)". */
export function colourAndClan(colourIndex: number): string {
  const c = TRIBE_COLOURS[colourIndex];
  return c ? `${c.name} (${c.clan})` : 'Unknown';
}
