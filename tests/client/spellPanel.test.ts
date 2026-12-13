// Stage 12: the spell panel's state, without a browser: groups by kind, pips
// and the ring toward the next charge, the readout, why a spell can't be
// targeted, and the keys (Q to P, Shift+Q to Shift+Y) with no clash with the
// game's other keys (read from game.ts's key handler).
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { KIND_ORDER, PANEL_ROWS, chargingReadout, keyCap, keyOf, slotState, spellForKey, spellGroups, whyNot } from '../../src/client/spellPanelState';
import { SPELLS, SPELL_BAR, SPELL_BOLT, SPELL_CALL, SPELL_KEYS, SPELL_MOUNTAIN, SPELL_RAPTOR, SPELL_WARD } from '../../src/sim/spells';
import { SPELL_COST, SPELL_MAX_CHARGES } from '../../src/sim/spirit';
import type { Tribe } from '../../src/sim/kin';

function tribe(): Tribe {
  const n = SPELLS.length;
  return { charging: new Array(n).fill(0), progress: new Array(n).fill(0), charges: new Array(n).fill(0), reserve: 0 } as unknown as Tribe;
}

describe('spell panel: groups', () => {
  it('puts every spell in exactly one group, by its kind, in book order', () => {
    const groups = spellGroups();
    expect(groups.map((g) => g.kind)).toEqual([...KIND_ORDER]);
    const all = groups.flatMap((g) => g.spells);
    expect([...all].sort((a, b) => a - b)).toEqual([...SPELL_BAR]);
    for (const g of groups) {
      for (const sp of g.spells) expect(SPELLS[sp]!.kind).toBe(g.kind);
      expect([...g.spells].sort((a, b) => a - b)).toEqual(g.spells);
    }
    expect(groups.find((g) => g.kind === 'great')!.spells).toEqual([SPELL_RAPTOR, SPELL_MOUNTAIN]);
  });

  it('lays the four kinds out in two rows', () => {
    expect(PANEL_ROWS.flat()).toEqual([...KIND_ORDER]);
    expect(PANEL_ROWS.length).toBe(2);
  });
});

describe('spell panel: pips and ring', () => {
  it('lights a pip per stored charge, up to the maximum', () => {
    const t = tribe();
    t.charges[SPELL_BOLT] = 2;
    const st = slotState(t, SPELL_BOLT);
    expect(st.max).toBe(SPELL_MAX_CHARGES[SPELL_BOLT]);
    expect(st.pips).toEqual([true, true, false, false]);
    expect(slotState(t, SPELL_RAPTOR).pips).toEqual([false]);
  });

  it('fills the ring with progress toward the next charge, and full when every charge is stored', () => {
    const t = tribe();
    t.charging[SPELL_WARD] = 1;
    t.progress[SPELL_WARD] = SPELL_COST[SPELL_WARD]! / 4;
    let st = slotState(t, SPELL_WARD);
    expect(st.ring).toBeCloseTo(0.25, 6);
    expect(st.charging && st.drawing && !st.full).toBe(true);
    t.charges[SPELL_WARD] = SPELL_MAX_CHARGES[SPELL_WARD]!;
    st = slotState(t, SPELL_WARD);
    expect(st.ring).toBe(1);
    expect(st.full).toBe(true);
    expect(st.drawing).toBe(false);
  });
});

describe('spell panel: readout and reasons', () => {
  it('says how many spells share the income', () => {
    const t = tribe();
    expect(chargingReadout(t, 150).text).toBe('Nothing charging');
    t.charging[SPELL_BOLT] = t.charging[SPELL_CALL] = t.charging[SPELL_WARD] = 1;
    const r = chargingReadout(t, 150);
    expect(r.text).toBe('3 spells charging');
    expect(r.sub).toBe('0.5/s each');
    t.reserve = 100;
    expect(chargingReadout(t, 150).sub).toBe('1.0/s each'); // the reserve pours in as much again
    t.charging[SPELL_CALL] = t.charging[SPELL_WARD] = 0;
    expect(chargingReadout(t, 150).text).toBe('1 spell charging');
    t.charges[SPELL_BOLT] = SPELL_MAX_CHARGES[SPELL_BOLT]!;
    expect(chargingReadout(t, 150).text).toBe('All charged');
  });

  it('says why a spell with no charge can\'t be targeted', () => {
    const t = tribe();
    expect(whyNot(t, SPELL_BOLT, false)).toMatch(/right-click to charge/);
    t.charging[SPELL_BOLT] = 1;
    t.progress[SPELL_BOLT] = SPELL_COST[SPELL_BOLT]! / 2;
    expect(whyNot(t, SPELL_BOLT, false)).toBe('No charge yet: 50% of the first');
    t.charges[SPELL_BOLT] = 1;
    expect(whyNot(t, SPELL_BOLT, false)).toBeNull();
    expect(whyNot(t, SPELL_BOLT, true)).toBe('The Spiritcaller is down');
  });
});

describe('spell panel: keys', () => {
  it('maps Q to P onto spells 1-10 and Shift+Q to Shift+Y onto 11-16', () => {
    const plain = 'QWERTYUIOP';
    for (let k = 0; k < 10; k++) {
      expect(spellForKey(plain[k]!.toLowerCase(), false)).toBe(SPELL_BAR[k]);
      expect(keyOf(SPELL_BAR[k]!)).toBe(plain[k]);
    }
    for (let k = 0; k < 6; k++) {
      expect(spellForKey(plain[k]!, true)).toBe(SPELL_BAR[10 + k]);
      expect(keyCap(SPELL_BAR[10 + k]!)).toBe(`⇧${plain[k]}`);
    }
    expect(spellForKey('u', true)).toBeUndefined(); // Shift+U..P are free
    expect(spellForKey('F9', false)).toBeUndefined();
    expect(spellForKey('a', false)).toBeUndefined();
    expect(new Set(SPELL_KEYS).size).toBe(SPELL_BAR.length);
  });

  it("doesn't clash with the game's other keys", () => {
    const src = readFileSync(new URL('../../src/client/game.ts', import.meta.url), 'utf8');
    const start = src.indexOf("window.addEventListener('keydown'");
    const body = src.slice(start, src.indexOf("window.addEventListener('keyup'", start) > 0 ? src.indexOf("window.addEventListener('keyup'", start) : undefined);
    const lines = body.split('\n');
    const spellAt = lines.findIndex((l) => l.includes('spellForKey('));
    expect(spellAt).toBeGreaterThan(0);
    // The case lines just above it are the spell keys' own.
    // (Skipping the case's first lines: U unloads a selected vehicle first.)
    let last = spellAt - 1;
    while (last > spellAt - 4 && !/^\s*case '/.test(lines[last]!)) last--;
    let first = last + 1;
    while (first > 0 && /^\s*case '/.test(lines[first - 1]!)) first--;
    const own = new Set<string>();
    for (const l of lines.slice(first, spellAt)) for (const m of l.matchAll(/case '(.)'/g)) own.add(m[1]!.toUpperCase());
    expect([...own].sort().join('')).toBe([...'QWERTYUIOP'].sort().join(''));
    // No other case in the handler takes a spell letter, with or without Shift.
    for (const [k, l] of lines.entries()) {
      if (k >= first && k < spellAt) continue;
      for (const m of l.matchAll(/case '(.)'/g)) expect('QWERTYUIOP'.includes(m[1]!.toUpperCase()), `line: ${l.trim()}`).toBe(false);
    }
    // The planet reset moved to F9, and the key list says so.
    expect(body).toContain("case 'F9':");
    const help = readFileSync(new URL('../../src/client/hud.ts', import.meta.url), 'utf8');
    expect(help).toContain("'Shift+Q W E R T Y'");
    expect(help).toContain("'F9 · N'");
    expect(help).not.toMatch(/'Shift\+R/);
  });
});
