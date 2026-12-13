// Stage 12: what the spell panel shows, worked out without the DOM so it can
// be tested: the groups by kind (attack, people, land, great spells, in two
// rows), each spell's key, its pips and the ring toward its next charge, the
// "3 spells charging" readout, why a spell can't be targeted, and the key map
// (Q to P for spells 1-10, Shift+Q to Shift+Y for 11-16).

import { KIND_ATTACK, KIND_GREAT, KIND_LAND, KIND_PEOPLE, SPELLS, SPELL_BAR, SPELL_KEYS, type SpellKind } from '../sim/spells';
import { SPELL_COST, SPELL_MAX_CHARGES, drawingSpells } from '../sim/spirit';
import { spellUnlocked } from '../sim/spellbook';
import type { Tribe } from '../sim/kin';

/** The kinds in panel order, and their captions. */
export const KIND_ORDER: readonly SpellKind[] = [KIND_ATTACK, KIND_PEOPLE, KIND_LAND, KIND_GREAT];
export const KIND_LABEL: Readonly<Record<SpellKind, string>> = {
  [KIND_ATTACK]: 'Attack', [KIND_PEOPLE]: 'People', [KIND_LAND]: 'Land', [KIND_GREAT]: 'Great',
};
/** Two rows: attack and people over land and great. */
export const PANEL_ROWS: readonly (readonly SpellKind[])[] = [[KIND_ATTACK, KIND_PEOPLE], [KIND_LAND, KIND_GREAT]];

export interface SpellGroup { kind: SpellKind; label: string; spells: number[] }

/** The spells of each kind, in book order. */
export function spellGroups(): SpellGroup[] {
  return KIND_ORDER.map((kind) => ({ kind, label: KIND_LABEL[kind], spells: SPELL_BAR.filter((sp) => SPELLS[sp]!.kind === kind) }));
}

/** A spell's key as the panel shows it ("Q", "Shift+E"). */
export function keyOf(spell: number): string {
  return SPELL_KEYS[SPELL_BAR.indexOf(spell)] ?? '';
}

/** The keycap's short form: "Q", or "⇧E" for the Shift keys. */
export function keyCap(spell: number): string {
  const k = keyOf(spell);
  return k.startsWith('Shift+') ? `⇧${k.slice(6)}` : k;
}

/** The spell a key press picks (`key` as KeyboardEvent.key, any case), or undefined. */
export function spellForKey(key: string, shift: boolean): number | undefined {
  if (key.length !== 1) return undefined;
  const k = SPELL_KEYS.indexOf((shift ? 'Shift+' : '') + key.toUpperCase());
  return k < 0 ? undefined : SPELL_BAR[k];
}

export interface SlotState {
  charges: number;
  max: number;
  /** One per pip, up to the spell's maximum: lit when stored. */
  pips: boolean[];
  /** 0..1 toward the next charge (1 when full). */
  ring: number;
  charging: boolean;
  /** Getting mana now (charging and not full). */
  drawing: boolean;
  full: boolean;
}

export function slotState(tribe: Tribe, spell: number): SlotState {
  const max = SPELL_MAX_CHARGES[spell] ?? 0;
  const charges = Math.min(max, tribe.charges[spell] ?? 0);
  const full = charges >= max;
  const cost = SPELL_COST[spell] ?? 0;
  const ring = full ? 1 : cost > 0 ? Math.max(0, Math.min(1, (tribe.progress[spell] ?? 0) / cost)) : 0;
  const charging = !!tribe.charging[spell] && spellUnlocked(tribe, spell);
  const pips: boolean[] = [];
  for (let k = 0; k < max; k++) pips.push(k < charges);
  return { charges, max, pips, ring, charging, drawing: charging && !full, full };
}

/** The readout over the panel: how the income is being shared. */
export function chargingReadout(tribe: Tribe, incomePerSecond: number): { text: string; sub: string } {
  const n = drawingSpells(tribe).length;
  let charging = 0;
  for (const sp of SPELL_BAR) if (tribe.charging[sp]) charging++;
  const inc = incomePerSecond / 100;
  if (n === 0) {
    return {
      text: charging > 0 ? 'All charged' : 'Nothing charging',
      sub: `+${inc.toFixed(1)}/s to the reserve`,
    };
  }
  // While anything charges the reserve pours in as much again (until it is empty).
  const pot = inc * (tribe.reserve > 0 ? 2 : 1);
  return {
    text: `${n} ${n === 1 ? 'spell' : 'spells'} charging`,
    sub: `${(pot / n).toFixed(1)}/s each`,
  };
}

/** Why a spell can't be targeted now (null: it can). */
export function whyNot(tribe: Tribe, spell: number, callerDown: boolean): string | null {
  if (!spellUnlocked(tribe, spell)) return 'Not in your spell book yet';
  if (callerDown) return 'The Spiritcaller is down';
  const st = slotState(tribe, spell);
  if (st.charges > 0) return null;
  if (!st.charging) return 'No charge: right-click to charge it';
  return `No charge yet: ${Math.floor(st.ring * 100)}% of the first`;
}
