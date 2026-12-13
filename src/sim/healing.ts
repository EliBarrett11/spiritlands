// Stage 10: healing. Every unit heals HEAL_PER_SECOND hp a second once it
// hasn't been hurt for HEAL_DELAY_TICKS (10 s); the Spiritcaller heals
// CALLER_HOME_HEAL a second instead within CALLER_HOME_RANGE cells of her own
// Spirit Circle (after the same 10 s). Healing lands once a second, on ticks
// that are a multiple of the tick rate, for every unit at once. It adds to
// the Campfire's healing (campfire.ts). The numbers are in units.ts.

import { KIND_KIN, ROLE_CALLER, isRaptor } from './entities';
import { type World, within } from './kin';
import { MAX_HP, SECOND, isActive } from './spirit';
import { CALLER_HOME_HEAL, CALLER_HOME_RANGE, HEAL_DELAY_TICKS, HEAL_PER_SECOND } from './units';

/** How much a unit heals on the next healing tick (0 if it is hurt too recently, full or down). */
export function healRate(w: World, k: { tribe: number; role: number; node: number; hurtTick: number }): number {
  if (w.tick - k.hurtTick < HEAL_DELAY_TICKS) return 0;
  if (k.role === ROLE_CALLER && k.tribe >= 0) {
    const t = w.tribes[k.tribe];
    if (t && within(w.graph, k.node, t.homeNode, CALLER_HOME_RANGE * 10)) return CALLER_HOME_HEAL;
  }
  return HEAL_PER_SECOND;
}

/** Heals every unit that may, once a second. */
export function updateHealing(w: World): void {
  if (w.tick % SECOND !== 0) return;
  for (const e of w.entities.list) {
    if (e.kind !== KIND_KIN || e.dead || !isActive(e) || e.hp <= 0 || isRaptor(e)) continue;
    const max = MAX_HP[e.role] ?? 0;
    if (e.hp >= max) continue;
    const r = healRate(w, e);
    if (r > 0) e.hp = Math.min(max, e.hp + r);
  }
}
