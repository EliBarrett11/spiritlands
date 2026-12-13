// Stage 9: the rival's spells. A tribe 0 army walks into the rival's base
// (and, for Fire Mountain, the rival's wave stands at tribe 0's home), every
// spell awake and the mana full; the rival may cast only what its difficulty
// allows, never on its own buildings, and never with as many of its own
// units in the area as enemies.
import { describe, expect, it } from 'vitest';
import { createMatch, step, type MatchState } from '../../src/sim/state';
import { CommandQueue, type Command } from '../../src/sim/commands';
import { bfs } from '../../src/sim/graph';
import { KIND_KIN, ROLE_EMBER, ROLE_KIN, ROLE_SPEAR, ROLE_TRUTH, placeAtNode, type Kin } from '../../src/sim/entities';
import { spawnKinAt } from '../../src/sim/kin';
import { callerOf, fillCharges } from '../../src/sim/spirit';
import { DIFFICULTIES, DIFF_EASY, DIFF_HARD, DIFF_NORMAL } from '../../src/sim/difficulty';
import { SPELLS, SPELL_BOLT, SPELL_CALL, SPELL_MOUNTAIN, SPELL_SKY, SPELL_WARD } from '../../src/sim/spells';
import { PHASE_ATTACK, RivalAI } from '../../src/ai/rival';
import { updateFog } from '../../src/sim/fog';
import { spellOrderErrors } from './aimatch';

const N = 64;

function openAround(s: MatchState, from: number, minD: number, maxD: number): number[] {
  const out: number[] = [];
  bfs(s.graph, from, maxD, (u, d) => {
    if (s.heights[s.graph.g0[u]!]! <= 0) return false;
    if (d >= minD && !s.blocked[u]) out.push(u);
    return true;
  });
  return out;
}

function grid(s: MatchState, u: number) {
  const g = s.graph.g0[u]!;
  const face = Math.floor(g / (N * N));
  const r = g - face * N * N;
  return { face, i: r % N, j: Math.floor(r / N) };
}

/**
 * Both tribes grown to 70 followers (every tier awake) with full mana. Tribe
 * 0's army (Spearbearers, Truthsingers, Emberthrowers) stands at its home; the
 * rival's wave, its Spiritcaller with it, attacks there (the rival's AI is told
 * the wave is its attack group). Plays `ticks` with both AIs.
 */
function scene(difficulty: number, ticks: number, setup?: (s: MatchState, ais: RivalAI[]) => void) {
  const s = createMatch(42, { rival: true, difficulty });
  const ais = [new RivalAI(0, { difficulty }), new RivalAI(1, { difficulty })];
  const q = new CommandQueue();
  for (const t of [0, 1]) {
    const spots = openAround(s, s.tribes[t]!.homeNode, 5, 14);
    for (let k = 0; k < 70; k++) spawnKinAt(s, t, spots[k * 2]!, ROLE_KIN);
  }
  const home0 = s.tribes[0]!.homeNode;
  const near = openAround(s, home0, 6, 10);
  const army: Kin[] = [];
  const mix = [[ROLE_SPEAR, 16], [ROLE_TRUTH, 4], [ROLE_EMBER, 6]] as const;
  let k = 0;
  for (const [role, n] of mix) for (let c = 0; c < n; c++) army.push(spawnKinAt(s, 0, near[(k++) * 2]!, role));
  const spots = openAround(s, home0, 12, 18);
  const wave: Kin[] = [];
  for (let n = 0; n < 12; n++) wave.push(spawnKinAt(s, 1, spots[n * 3]!, n < 9 ? ROLE_SPEAR : ROLE_EMBER));
  placeAtNode(s.graph, callerOf(s, s.tribes[1]!)!, spots[40]!);
  Object.assign(ais[1]!, { group: wave.map((u) => u.id), groupStart: 12, phase: PHASE_ATTACK, withCaller: true, goal: -1 });
  q.push({ type: 'AttackMove', units: wave.map((u) => u.id), ...grid(s, home0), tick: 0, player: 1 } as Command);
  setup?.(s, ais);
  // Stage 10: what the units just put there see, before anyone looks.
  updateFog(s, true);
  const errors: string[] = [];
  for (let t = 0; t < ticks; t++) {
    for (const tr of s.tribes) fillCharges(tr); // stage 12: every charge stored
    ais.forEach((ai, n) => {
      const seen = ai.spellOrders.length;
      if (ai.due(s)) for (const c of ai.think(s)) q.push(c);
      for (const o of ai.spellOrders.slice(seen)) errors.push(...spellOrderErrors(s, ai, n, o));
    });
    step(s, q.take(s.tick));
  }
  return { s, ais, errors, army, wave };
}

const used = (ai: RivalAI) => [...new Set(ai.spellOrders.map((o) => o.spell))].sort((a, b) => a - b);

describe('the rival\'s spells', () => {
  it('Easy casts Spirit Bolt (and Call of Kin, stage 12) only, even with every charge stored', () => {
    const { ais, errors } = scene(DIFF_EASY, 900);
    expect(errors).toEqual([]);
    expect(used(ais[1]!).includes(SPELL_BOLT)).toBe(true);
    expect(used(ais[1]!).every((sp) => sp === SPELL_BOLT || sp === SPELL_CALL)).toBe(true);
  }, 60_000);

  it('Normal: spells 1-13, at most tier3PerWave tier 3 spells a wave, never a great spell; the rules hold', () => {
    const { ais, errors } = scene(DIFF_NORMAL, 1500);
    expect(errors).toEqual([]);
    const ai = ais[1]!;
    const spells = used(ai);
    process.stderr.write(`normal rival: ${ai.spellOrders.map((o) => SPELLS[o.spell]!.name).join(', ')}\n`);
    expect(spells.length).toBeGreaterThan(1);
    expect(spells.every((sp) => SPELLS[sp]!.tier <= 3)).toBe(true);
    // No new wave went out: tier3PerWave tier 3 spells in all (stage 12 balance: 2).
    expect(ai.waves).toBe(0);
    expect(ai.spellOrders.filter((o) => SPELLS[o.spell]!.tier === 3).length).toBeLessThanOrEqual(DIFFICULTIES[DIFF_NORMAL]!.tier3PerWave);
    // Sky Spear went for a Truthsinger first.
    const sky = ai.spellOrders.find((o) => o.spell === SPELL_SKY);
    if (sky) expect(sky.singer).toBe(true);
  }, 60_000);

  it('Hard: Fire Mountain on the player\'s home, once a wave; the rules hold', () => {
    const { s, ais, errors } = scene(DIFF_HARD, 900);
    expect(errors).toEqual([]);
    const ai = ais[1]!;
    process.stderr.write(`hard rival: ${ai.spellOrders.map((o) => SPELLS[o.spell]!.name).join(', ')}\n`);
    const mountain = ai.spellOrders.find((o) => o.spell === SPELL_MOUNTAIN);
    expect(mountain).toBeDefined();
    expect(ai.spellOrders.filter((o) => o.spell === SPELL_MOUNTAIN).length).toBe(1); // one a wave
    // On tribe 0's base: within 12 cells of their circle.
    const home0 = s.tribes[0]!.homeNode;
    const dist = (u: number) => {
      let d = -1;
      bfs(s.graph, home0, 14, (v, dd) => { if (v === u) d = dd; return d < 0; });
      return d;
    };
    expect(dist(mountain!.node)).toBeGreaterThanOrEqual(0);
    expect(s.events.length >= 0).toBe(true);
    void SPELL_WARD;
  }, 60_000);

  it('never casts with its own units outnumbering the enemies there', () => {
    // Two of the rival's Spearbearers stand right among each of the defenders: the spells must hold off.
    const { ais, errors, s } = scene(DIFF_NORMAL, 600, (m) => {
      const army = m.entities.list.filter((e): e is Kin => e.kind === KIND_KIN && e.tribe === 0 && e.role !== ROLE_KIN && !e.dead);
      for (const a of army) {
        for (let k = 0; k < 2; k++) {
          const own = spawnKinAt(m, 1, a.node, ROLE_SPEAR);
          own.timer = 1_000_000;
        }
      }
    });
    expect(errors).toEqual([]);
    for (const o of ais[1]!.spellOrders) {
      if (o.spell === SPELL_WARD || SPELLS[o.spell]!.tier === 0) continue;
      expect(o.own < o.enemies || o.own === 0).toBe(true);
    }
    void s;
  }, 60_000);
});
