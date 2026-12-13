// Stage 9b: the Campfire (dancing for mana, resting to heal, one a tribe,
// built by the rival), and the coming-soon Dock and Balloon Lodge (the Dock
// must touch water; neither can be built in a normal match).
import { describe, expect, it } from 'vitest';
import { createMatch, step } from '../../src/sim/state';
import { CommandQueue, type Command } from '../../src/sim/commands';
import { planetIndex } from '../../src/sim/planet';
import {
  KIND_KIN, KIND_LODGE, ROLE_KIN, ROLE_SPEAR, compactEntities, removeEntity, type Kin, type Lodge,
} from '../../src/sim/entities';
import {
  BT_BALLOON, BT_CAMPFIRE, BT_DOCK, BT_HUT, BT_SPEAR, BT_TOWER, BUILDING_TYPES, CAMPFIRE_HEAL_PER_SECOND,
  CAMPFIRE_HEAL_RANGE, CAMPFIRE_HEAL_TICKS, CAMPFIRE_MANA_PER_DANCER, CAMPFIRE_MAX, CAMPFIRE_SPOTS, COMING_SOON,
  buildingTypeOf, doorPoint, footprintGrid, isComingSoon,
} from '../../src/sim/buildings';
import {
  JOB_DANCE, JOB_NONE, KIN_DANCING, KIN_IDLE, KIN_MOVING, type SimEvent, spawnKinAt, stepsChord2,
} from '../../src/sim/kin';
import {
  SPOT_OK, SPOT_SHORE, buildingAllowed, checkLodgeSpot, createLodge, footprintOf, pierNode, wreckLodge,
} from '../../src/sim/lodges';
import { campfireOf, campfireSpots } from '../../src/sim/campfire';
import { MANA_BASE, MANA_PER_KIN, MAX_HP, manaIncome } from '../../src/sim/spirit';
import { addWood } from '../../src/sim/woodpiles';
import { chord2 } from '../../src/sim/topology';
import { RivalAI } from '../../src/ai/rival';
import { building, claimLand, lab, N, nodeOf, order, put, run, type Lab } from './unitlab';

const events = <T extends SimEvent['type']>(L: Lab, type: T) => L.events.filter((e): e is Extract<SimEvent, { type: T }> => e.type === type);

/** A lab with tribe 0's Kin, lodges and piles gone (no births, nobody wandering in), and a finished Campfire at (30, 30). */
function fireLab(): { L: Lab; fire: Lodge } {
  const L = lab();
  for (const e of L.s.entities.list) {
    if (e.kind === KIND_LODGE && e.tribe === 0) removeEntity(L.s.entities, e);
    if (e.kind === KIND_KIN && e.tribe === 0 && e.role === ROLE_KIN) removeEntity(L.s.entities, e);
  }
  compactEntities(L.s.entities);
  const fire = building(L, 0, BT_CAMPFIRE, 30, 30);
  return { L, fire };
}

describe('the new buildings', () => {
  it('have the design numbers, and the Dock and Balloon Lodge are coming soon', () => {
    const row = (k: number) => {
      const t = BUILDING_TYPES[k]!;
      return [t.name, t.width, t.depth, t.cost, t.hp, t.trains, t.housing];
    };
    expect(BT_CAMPFIRE).toBe(6);
    expect(BT_DOCK).toBe(7);
    expect(BT_BALLOON).toBe(8);
    expect(row(BT_CAMPFIRE)).toEqual(['campfire', 2, 2, 3, 150, -1, 0]);
    expect(row(BT_DOCK)).toEqual(['dock', 3, 3, 8, 300, -1, 0]);
    expect(row(BT_BALLOON)).toEqual(['balloon_lodge', 4, 2, 10, 350, -1, 0]);
    expect(BUILDING_TYPES[BT_TOWER]!.name).toBe('tower'); // the old order is kept
    for (const k of [BT_CAMPFIRE, BT_DOCK, BT_BALLOON]) expect(buildingTypeOf(BUILDING_TYPES[k]!.name)).toBe(k);
    // Stage 11b: the Dock and Balloon Lodge work now; nothing is coming soon.
    expect(COMING_SOON).toEqual([]);
    expect([BT_HUT, BT_CAMPFIRE, BT_DOCK, BT_BALLOON].map(isComingSoon)).toEqual([false, false, false, false]);
    expect([CAMPFIRE_MAX, CAMPFIRE_SPOTS, CAMPFIRE_MANA_PER_DANCER, CAMPFIRE_HEAL_RANGE, CAMPFIRE_HEAL_PER_SECOND, CAMPFIRE_HEAL_TICKS])
      .toEqual([1, 8, 20, 3, 2, 10]);
    expect(createMatch(1).comingSoon).toBe(false);
    expect(createMatch(1, { comingSoon: true }).comingSoon).toBe(true);
  });
});

describe('dancing', () => {
  it('gives each of up to 8 Kin its own spot in the ring round the fire; the rest are refused', () => {
    const { L, fire } = fireLab();
    const spots = campfireSpots(L.s, fire);
    expect(spots.length).toBe(CAMPFIRE_SPOTS);
    expect(new Set(spots).size).toBe(CAMPFIRE_SPOTS);
    // In the ring just outside the 2 x 2 footprint (the eight beside its sides).
    const feet = footprintOf(L.s, fire);
    for (const u of spots) {
      expect(feet).not.toContain(u);
      expect(feet.some((f) => chord2(L.s.graph.topo, u, f) <= stepsChord2(L.s.graph, 16))).toBe(true);
    }
    const kin = Array.from({ length: 10 }, (_, k) => put(L, 0, ROLE_KIN, 22, 25 + k));
    const spear = put(L, 0, ROLE_SPEAR, 22, 36);
    order(L, 0, { type: 'Dance', units: [...kin.map((k) => k.id), spear.id], campfire: fire.id });
    run(L, 200, () => kin.slice(0, 8).every((k) => k.state === KIN_DANCING));
    expect(kin.slice(0, 8).map((k) => k.state)).toEqual(new Array(8).fill(KIN_DANCING));
    expect(kin.slice(0, 8).map((k) => k.jobNode)).toEqual(spots);
    expect(kin.slice(0, 8).every((k) => k.node === k.jobNode)).toBe(true);
    // The last two (and the Spearbearer: stage 9c lets it dance, but the ring is full) weren't sent.
    for (const k of [...kin.slice(8), spear]) expect(k.job).not.toBe(JOB_DANCE);
    expect(manaIncome(L.s, L.s.tribes[0]!).dancing).toBe(8);
    // A second order for the same Kin keeps their spots; another Kin is still refused.
    order(L, 0, { type: 'Dance', units: [kin[9]!.id, kin[0]!.id], campfire: fire.id });
    run(L, 3);
    expect(kin[0]!.jobNode).toBe(spots[0]);
    expect(kin[9]!.job).not.toBe(JOB_DANCE);
  });

  it('only for the owner\'s finished Campfire', () => {
    const { L, fire } = fireLab();
    const k = put(L, 0, ROLE_KIN, 22, 25);
    const theirs = put(L, 1, ROLE_KIN, 22, 27);
    order(L, 1, { type: 'Dance', units: [theirs.id, k.id], campfire: fire.id }); // not player 1's fire
    run(L, 3);
    expect([k.job, theirs.job]).not.toContain(JOB_DANCE);
    const site = createLodge(L.s, L.s.tribes[1]!, L.face, 40, 40, false, 0, BT_CAMPFIRE);
    order(L, 1, { type: 'Dance', units: [theirs.id], campfire: site.id }); // a site, not lit yet
    order(L, 0, { type: 'Dance', units: [k.id], campfire: 999999 });
    run(L, 3);
    expect([k.job, theirs.job]).not.toContain(JOB_DANCE);
  });

  it('brings 0.2 mana a second per dancer, exactly, through the prayer accumulator', () => {
    const { L, fire } = fireLab();
    const kin = Array.from({ length: 6 }, (_, k) => put(L, 0, ROLE_KIN, 26, 26 + k));
    order(L, 0, { type: 'Dance', units: kin.slice(0, 5).map((k) => k.id), campfire: fire.id });
    run(L, 200, () => kin.slice(0, 5).every((k) => k.state === KIN_DANCING));
    const tribe = L.s.tribes[0]!;
    const inc = manaIncome(L.s, tribe);
    expect(inc).toEqual({ kin: 6, praying: 0, dancing: 5, perSecond: MANA_BASE + MANA_PER_KIN * 6 + CAMPFIRE_MANA_PER_DANCER * 5 });
    // (Stage 12: nothing charging, so it all goes to the reserve.)
    tribe.charging.fill(0);
    tribe.shareRem = 0;
    const before = tribe.reserve;
    run(L, 600);
    expect(manaIncome(L.s, tribe).dancing).toBe(5);
    // 60 seconds: 0.5 + 6 x 0.1 + 5 x 0.2 = 2.1 mana a second, in hundredths.
    expect(tribe.reserve - before).toBe(210 * 60);
  });

  it('stops when the Campfire is wrecked: the dancers go idle', () => {
    const { L, fire } = fireLab();
    const kin = [put(L, 0, ROLE_KIN, 26, 26), put(L, 0, ROLE_KIN, 26, 28)];
    order(L, 0, { type: 'Dance', units: kin.map((k) => k.id), campfire: fire.id });
    run(L, 200, () => kin.every((k) => k.state === KIN_DANCING));
    wreckLodge(L.s, fire, 40, true);
    for (const k of kin) {
      expect(k.job).toBe(JOB_NONE);
      expect(k.state).toBe(KIN_IDLE);
    }
    expect(manaIncome(L.s, L.s.tribes[0]!).dancing).toBe(0);
  });

  it('a dancer that ran from a warrior comes back to dance', () => {
    const { L, fire } = fireLab();
    L.s.tribes[0]!.homeNode = nodeOf(L.s, L.face, 12, 30);
    const k = put(L, 0, ROLE_KIN, 26, 26);
    order(L, 0, { type: 'Dance', units: [k.id], campfire: fire.id });
    run(L, 200, () => k.state === KIN_DANCING);
    const spear = put(L, 1, ROLE_SPEAR, 28, 33);
    run(L, 30);
    expect(k.job).not.toBe(JOB_DANCE);
    spear.hp = 0;
    removeEntity(L.s.entities, spear);
    run(L, 600, () => k.state === KIN_DANCING);
    expect(k.state).toBe(KIN_DANCING);
    expect(k.site).toBe(fire.id);
  });
});

describe('healing by the fire', () => {
  it('resting units within 3 cells heal 2 a second, up to full health; the walking, the far and the enemy don\'t', () => {
    const { L, fire } = fireLab();
    // The footprint covers i 30-31, j 30-31. A grid step here (the middle of a face) is 1.25 cells.
    const near = put(L, 0, ROLE_KIN, 28, 30); // 2 steps west
    const edge = put(L, 0, ROLE_KIN, 30, 33); // 2 steps past the far row: 2.5 cells
    const far = put(L, 0, ROLE_KIN, 30, 34); // 3 steps: 3.75 cells
    const nearlyFull = put(L, 0, ROLE_KIN, 33, 31);
    const enemy = put(L, 1, ROLE_KIN, 33, 29);
    const walker = put(L, 0, ROLE_KIN, 28, 29);
    const resting = [near, edge, far, nearlyFull, enemy];
    for (const k of [near, edge, far, enemy, walker]) k.hp = 50;
    nearlyFull.hp = MAX_HP[ROLE_KIN]! - 1;
    const feet = footprintOf(L.s, fire);
    const dist = (k: Kin) => Math.min(...feet.map((u) => chord2(L.s.graph.topo, k.node, u)));
    const range2 = stepsChord2(L.s.graph, CAMPFIRE_HEAL_RANGE * 10);
    expect([near, edge].every((k) => dist(k) <= range2)).toBe(true);
    expect(dist(far)).toBeGreaterThan(range2);
    expect(dist(walker)).toBeLessThanOrEqual(range2);
    // Nobody wanders off: the idle get a fresh wait every tick.
    // (Stage 10: and everyone counts as just hurt, so only the fire heals them, not the slow healing of the unhurt.)
    const still = () => {
      for (const k of resting) if (k.state === KIN_IDLE) k.timer = 50;
      for (const k of [...resting, walker]) k.hurtTick = L.s.tick;
    };
    still();
    run(L, 20, () => { still(); return L.s.tick % CAMPFIRE_HEAL_TICKS === 1; });
    // The walker goes past the fire along j 29 (right beside it) for the next 3 seconds.
    order(L, 0, { type: 'MoveUnits', units: [walker.id], face: L.face, i: 34, j: 29 });
    const hp0 = [near, edge, far, nearlyFull, enemy, walker].map((k) => k.hp);
    let moving = true;
    run(L, 1, () => { still(); return false; });
    run(L, 3 * CAMPFIRE_HEAL_TICKS - 1, () => { still(); moving &&= walker.state === KIN_MOVING; return false; });
    expect(moving).toBe(true);
    expect(walker.hp).toBe(hp0[5]);
    run(L, 7 * CAMPFIRE_HEAL_TICKS, () => { still(); return false; });
    // Ten heal beats in all for the resting.
    expect(near.hp - hp0[0]!).toBe(10 * CAMPFIRE_HEAL_PER_SECOND);
    expect(edge.hp - hp0[1]!).toBe(10 * CAMPFIRE_HEAL_PER_SECOND);
    expect(far.hp).toBe(hp0[2]);
    expect(nearlyFull.hp).toBe(MAX_HP[ROLE_KIN]); // never above full
    expect(enemy.hp).toBe(hp0[4]); // not the enemy's fire
  });

  it('heals warriors at rest too (a Spearbearer standing by)', () => {
    const { L } = fireLab();
    const spear = put(L, 0, ROLE_SPEAR, 28, 31);
    spear.hp = 100;
    run(L, 10 * CAMPFIRE_HEAL_TICKS);
    expect(spear.hp).toBe(100 + 10 * CAMPFIRE_HEAL_PER_SECOND);
  });
});

describe('one Campfire a tribe', () => {
  it('refuses a second, even while the first is a site; and gives the spot code for the client', () => {
    const s = createMatch(5, { rival: true });
    addWood(s, s.tribes[0]!, 20);
    const q = new CommandQueue();
    const spots = openSpots(s, 0, BT_CAMPFIRE, 2);
    q.push({ type: 'PlaceBuilding', tick: 0, player: 0, building: 'campfire', ...spots[0]! });
    q.push({ type: 'PlaceBuilding', tick: 1, player: 0, building: 'campfire', ...spots[1]! });
    const evs: SimEvent[] = [];
    for (let t = 0; t < 3; t++) { step(s, q.take(s.tick)); evs.push(...s.events); }
    const fires = s.entities.list.filter((e): e is Lodge => e.kind === KIND_LODGE && e.btype === BT_CAMPFIRE && e.tribe === 0);
    expect(fires.length).toBe(1);
    expect(fires[0]!.built).toBe(0);
    expect(evs.filter((e) => e.type === 'sitePlaced').length).toBe(1);
    expect(evs.filter((e) => e.type === 'placeFailed').length).toBe(1);
    expect(campfireOf(s, 0)).toBe(fires[0]);
    expect(buildingAllowed(s, 0, BT_CAMPFIRE)).toBe(false);
    expect(buildingAllowed(s, 1, BT_CAMPFIRE)).toBe(true); // the other tribe may have its own
  });
});

/** Valid spots for `btype` near a tribe's home, `count` of them far enough apart not to overlap. */
function openSpots(s: ReturnType<typeof createMatch>, tribe: number, btype: number, count: number): { face: number; i: number; j: number; facing: number }[] {
  const n = s.graph.n;
  const g = s.graph.g0[s.tribes[tribe]!.homeNode]!;
  const face = Math.floor(g / (n * n));
  const hi = g % n, hj = Math.floor((g - face * n * n) / n);
  const out: { face: number; i: number; j: number; facing: number }[] = [];
  for (let d = 6; d <= 18 && out.length < count; d++) {
    for (let dj = -d; dj <= d && out.length < count; dj++) {
      for (let di = -d; di <= d && out.length < count; di++) {
        if (Math.max(Math.abs(di), Math.abs(dj)) !== d) continue;
        const i = hi + di, j = hj + dj;
        if (out.some((o) => Math.abs(o.i - i) < 5 && Math.abs(o.j - j) < 5)) continue;
        if (checkLodgeSpot(s, face, i, j, 0, btype) === SPOT_OK) out.push({ face, i, j, facing: 0 });
      }
    }
  }
  expect(out.length).toBe(count);
  return out;
}

describe('the Dock and the Balloon Lodge (coming soon)', () => {
  /** The lab face with a lake: every point with i >= 40 is water. */
  function lakeLab(): Lab {
    const L = lab();
    for (let j = 1; j < N - 1; j++) for (let i = 40; i < N - 1; i++) L.s.heights[planetIndex(N, L.face, i, j)] = -4;
    return L;
  }

  it('a Dock must touch the shore, its pier (door point) over water', () => {
    const L = lakeLab();
    // Facing +i (0): the front row is at i + 1 and the pier point one past it.
    expect(doorPoint(38, 30, BT_DOCK, 0)).toEqual([40, 30]);
    expect(checkLodgeSpot(L.s, L.face, 38, 30, 0, BT_DOCK)).toBe(SPOT_OK);
    expect(pierNode(L.s, L.face, 38, 30, 0)).toBe(nodeOf(L.s, L.face, 40, 30));
    // Dry land all round: the shore code.
    expect(checkLodgeSpot(L.s, L.face, 20, 30, 0, BT_DOCK)).toBe(SPOT_SHORE);
    // Turned away from the water: dry again.
    expect(checkLodgeSpot(L.s, L.face, 38, 30, 2, BT_DOCK)).toBe(SPOT_SHORE);
    // Its footprint must still be on land.
    expect(checkLodgeSpot(L.s, L.face, 39, 30, 0, BT_DOCK)).not.toBe(SPOT_OK);
    // Other buildings by the water are unchanged: a hut with its door in the lake has no door point, but finds one on the ring.
    expect(checkLodgeSpot(L.s, L.face, 38, 30, 0, BT_HUT)).toBe(SPOT_OK);
    expect(SPOT_SHORE).toBe(8);
  });

  it('can be placed in any match since stage 11b, comingSoon or not (the Balloon Lodge too)', () => {
    for (const soon of [false, true]) {
      const L = lakeLab();
      L.s.comingSoon = soon;
      addWood(L.s, L.s.tribes[0]!, 25);
      // (Stage 14a: on the tribe's land, from towers of its own.)
      claimLand(L.s, 0, L.face, 38, 30, BT_DOCK, 0, (i, j) => i >= 36 || Math.abs(j - 30) < 3);
      claimLand(L.s, 0, L.face, 20, 20, BT_BALLOON, 0);
      order(L, 0, { type: 'PlaceBuilding', building: 'dock', face: L.face, i: 38, j: 30, facing: 0 });
      order(L, 0, { type: 'PlaceBuilding', building: 'balloon_lodge', face: L.face, i: 20, j: 20, facing: 0 });
      run(L, 3);
      const placed = L.s.entities.list.filter((e): e is Lodge => e.kind === KIND_LODGE && e.tribe === 0 && (e.btype === BT_DOCK || e.btype === BT_BALLOON));
      expect(placed.map((l) => l.btype).sort()).toEqual([BT_DOCK, BT_BALLOON].sort());
      expect(events(L, 'placeFailed').length).toBe(0);
      expect(buildingAllowed(L.s, 0, BT_DOCK)).toBe(true);
      expect(buildingAllowed(L.s, 0, BT_BALLOON)).toBe(true);
      {
        // The Dock's door (where builders bring wood) is on land, not out on the pier.
        const dock = placed.find((l) => l.btype === BT_DOCK)!;
        expect(L.s.heights[L.s.graph.g0[dock.door]!]!).toBeGreaterThan(0);
        expect(footprintGrid(L.s.graph.topo, N, L.face, 38, 30, BT_DOCK, 0)).toEqual(footprintOf(L.s, dock));
      }
    }
  });
});

describe('the rival and the Campfire', () => {
  it('builds one once it has 6 huts, sends 2 to 4 Kin to dance, and never the Dock or the Balloon Lodge', () => {
    const s = createMatch(7, { rival: true });
    const tribe = s.tribes[1]!;
    // Fast-forward: six finished huts and a Spear Lodge, plenty of wood and Kin.
    const spots = openSpots(s, 1, BT_HUT, 6);
    for (const sp of spots) createLodge(s, tribe, sp.face, sp.i, sp.j, true, sp.facing, BT_HUT);
    const sl = openSpots(s, 1, BT_SPEAR, 1)[0]!;
    createLodge(s, tribe, sl.face, sl.i, sl.j, true, sl.facing, BT_SPEAR);
    addWood(s, tribe, 30);
    const ai = new RivalAI(1, { attacks: false });
    const q = new CommandQueue();
    const sent: Command[] = [];
    let siteAt = -1, litAt = -1, dancing = 0;
    for (let t = 0; t < 4000; t++) {
      for (const c of ai.think(s)) { q.push(c); sent.push(c); }
      step(s, q.take(s.tick));
      const fire = campfireOf(s, 1);
      if (fire && siteAt < 0) siteAt = s.tick;
      if (fire?.built && litAt < 0) litAt = s.tick;
      dancing = s.entities.list.filter((e) => e.kind === KIND_KIN && e.tribe === 1 && e.state === KIN_DANCING).length;
      if (litAt >= 0 && dancing >= 2) break;
    }
    expect(siteAt).toBeGreaterThan(0);
    expect(litAt).toBeGreaterThan(siteAt);
    expect(dancing).toBeGreaterThanOrEqual(2);
    expect(dancing).toBeLessThanOrEqual(4);
    // One PlaceBuilding for the fire, none for the coming-soon buildings, and the dancers are Kin.
    const places = sent.filter((c): c is Extract<Command, { type: 'PlaceBuilding' }> => c.type === 'PlaceBuilding');
    expect(places.filter((c) => c.building === 'campfire').length).toBe(1);
    expect(places.some((c) => c.building === 'dock' || c.building === 'balloon_lodge')).toBe(false);
    const dances = sent.filter((c): c is Extract<Command, { type: 'Dance' }> => c.type === 'Dance');
    expect(dances.length).toBeGreaterThan(0);
    for (const d of dances) for (const id of d.units) expect((s.entities.byId.get(id) as Kin | undefined)?.role ?? ROLE_KIN).toBe(ROLE_KIN);
    // Its workers aren't all taken: at least 6 Kin besides the dancers (training stops while it has 8 or fewer).
    expect(kinOfMatch(s, 1).filter((k) => k.job !== JOB_DANCE).length).toBeGreaterThanOrEqual(6);
  }, 60_000);

  it('never chooses the Dock or the Balloon Lodge, whatever it has', () => {
    const ai = new RivalAI(1);
    const fake = (btype: number, n: number) => Array.from({ length: n }, () => ({ btype, built: 1 }) as Lodge);
    for (let huts = 0; huts <= 12; huts++) {
      for (const extra of [[], fake(BT_CAMPFIRE, 1), fake(BT_SPEAR, 2)]) {
        const want = ai.nextBuilding([...fake(BT_HUT, huts), ...extra], huts, huts);
        expect([BT_DOCK, BT_BALLOON]).not.toContain(want);
      }
    }
  });

  it('with no warriors left, sends its Kin with clubs at an enemy warrior near home', () => {
    const s = createMatch(7, { rival: true, wanderers: 0 });
    const ai = new RivalAI(1);
    // An enemy Spearbearer walks into the rival's village.
    let spot = -1;
    for (const e of s.entities.list) if (e.kind === KIND_KIN && e.tribe === 1 && e.role === ROLE_KIN) { spot = e.node; break; }
    const q = new CommandQueue();
    // Let the rival's Kin come out and settle (a think on tick 0 happens first).
    for (let t = 0; t < 41; t++) { for (const c of ai.think(s)) q.push(c); step(s, q.take(s.tick)); }
    const foe = spawnKinAt(s, 0, spot, ROLE_SPEAR);
    let attack: Extract<Command, { type: 'Attack' }> | undefined;
    for (let t = 0; t < 60 && !attack; t++) {
      for (const c of ai.think(s)) {
        q.push(c);
        if (c.type === 'Attack') attack = c;
      }
      step(s, q.take(s.tick));
    }
    expect(attack).toBeDefined();
    expect(attack!.target).toBe(foe.id);
    expect(attack!.units.length).toBeGreaterThan(0);
    for (const id of attack!.units) expect((s.entities.byId.get(id) as Kin).role).toBe(ROLE_KIN);
    expect(ai.kinDefences).toBe(1);
  }, 30_000);
});

function kinOfMatch(s: ReturnType<typeof createMatch>, tribe: number): Kin[] {
  return s.entities.list.filter((e): e is Kin => e.kind === KIND_KIN && !e.dead && e.tribe === tribe && e.role === ROLE_KIN);
}
