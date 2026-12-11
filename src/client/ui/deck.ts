// Stage 11: the command deck at the bottom centre: the spell bar on a wide
// carved plank, and the land tools on a narrower one under it. The building
// cards open above the deck, in their own dock (layout.ts: buildMenu).

import { dock } from './layout';
import { h } from './kit';

export interface Deck {
  root: HTMLDivElement;
  spells: HTMLDivElement;
  tools: HTMLDivElement;
}

let made: Deck | null = null;

export function deck(): Deck {
  if (made) return made;
  const root = dock('deck');
  const spells = h('div', 'deck-spells ui-frame');
  const tools = h('div', 'deck-tools ui-frame');
  root.append(spells, tools);
  made = { root, spells, tools };
  return made;
}
