// Stage 11: the bottom-left panel's frame. Above it, the control group tabs;
// inside, on the left the Spiritcaller (spiritHud.ts) and on the right the
// context: the building panel (trainPanel.ts), else the selection panel
// (armyControl.ts), else the village at a glance (hud.ts). Each part shows
// itself with the class `on`; the CSS picks the first that is on.

import { dock } from './layout';
import { h } from './kit';

export interface SelectionSlots {
  tabs: HTMLDivElement;
  hero: HTMLDivElement;
  ctx: HTMLDivElement;
}

let slots: SelectionSlots | null = null;

export function selectionSlots(): SelectionSlots {
  if (slots) return slots;
  const root = dock('selection');
  const tabs = h('div', 'sel-tabs');
  const frame = h('div', 'sel-frame ui-frame');
  const hero = h('div', 'sel-hero');
  const ctx = h('div', 'sel-ctx');
  frame.append(hero, h('div', 'sel-div'), ctx);
  root.append(tabs, frame);
  slots = { tabs, hero, ctx };
  return slots;
}
