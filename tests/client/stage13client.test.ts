// Stage 13 (client): the tribe colours and clan names, the palette the
// shaders read by tribe id, the lobby's rules and the offline controller,
// which relay Play online uses, and how a lobby becomes a match.
import { describe, expect, it } from 'vitest';
import { COLOUR_BLUE, COLOUR_GREEN, COLOUR_RED, COLOUR_YELLOW, type LobbyView } from '../../src/net/protocol';
import { TRIBE_COLOURS, clanName, colourAndClan, tribeColourIndex } from '../../src/client/names';
import { DEFAULT_PALETTE, TRIBE_UNIFORMS, setTribePalette, tribeCss, tribeLinear, tribePalette, tribeRgb } from '../../src/client/tribePalette';
import { TRIBE_LINEAR } from '../../src/client/model/light';
import {
  aiSlot, cleanSeed, colourTaken, emptySlot, firstFreeColour, isSandbox, lobbyView, startCheck, startTribes,
} from '../../src/client/lobby/lobbyRules';
import { OFFLINE_SLOT, OfflineLobby, type OfflineLobbyOptions } from '../../src/client/lobby/offlineLobby';
import { matchOptionsFrom, previewHomes, seedOf, startInfoFrom, urlLobby } from '../../src/client/lobby/matchOptions';
import { DEV_RELAY_URL, chooseRelayUrl, normaliseRelayUrl } from '../../src/client/lobby/relay';
import { SettingsStore, type SettingsStorage } from '../../src/client/settings';
import { gridAt, dirOfGrid } from '../../src/client/lobby/worldPreview';
import { DIFF_EASY, DIFF_HARD, DIFF_NORMAL } from '../../src/sim/difficulty';
import { createMatch } from '../../src/sim/state';

/** Hue in degrees (0..360) of an sRGB colour. */
function hue([r, g, b]: readonly [number, number, number]): number {
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
  if (mx === mn) return 0;
  let h = mx === r ? ((g - b) / (mx - mn)) % 6 : mx === g ? (b - r) / (mx - mn) + 2 : (r - g) / (mx - mn) + 4;
  h *= 60;
  return h < 0 ? h + 360 : h;
}
const hueGap = (a: number, b: number) => Math.min(Math.abs(a - b), 360 - Math.abs(a - b));
/** The planet's grass texture's hues, 5th to 95th percentile (public/assets/textures/tex_grass.jpg; dry grass 41° to 54°). */
const GRASS_HUES = [41, 92];
/** The spirit's cyan (--spirit, #3fe8d8). */
const SPIRIT_HUE = hue([63, 232, 216]);

describe('tribe colours and names', () => {
  it('are four distinct colours with their clans, by colour index', () => {
    expect(TRIBE_COLOURS.map((c) => c.name)).toEqual(['Blue', 'Red', 'Yellow', 'Green']);
    expect(TRIBE_COLOURS.map((c) => c.clan)).toEqual(['Heron Clan', 'Bison Clan', 'Owl Clan', 'Serpent Clan']);
    expect(TRIBE_COLOURS[COLOUR_BLUE]!.name).toBe('Blue');
    expect(TRIBE_COLOURS[COLOUR_RED]!.name).toBe('Red');
    expect(TRIBE_COLOURS[COLOUR_YELLOW]!.name).toBe('Yellow');
    expect(TRIBE_COLOURS[COLOUR_GREEN]!.name).toBe('Green');
    expect(new Set(TRIBE_COLOURS.map((c) => c.css)).size).toBe(4);
    // Every pair far apart in hue.
    for (let a = 0; a < 4; a++) {
      for (let b = a + 1; b < 4; b++) expect(hueGap(hue(TRIBE_COLOURS[a]!.rgb), hue(TRIBE_COLOURS[b]!.rgb))).toBeGreaterThan(35);
    }
    expect(colourAndClan(COLOUR_RED)).toBe('Red (Bison Clan)');
  });

  it('green is a clear green, away from the grass and the spirit cyan', () => {
    const g = TRIBE_COLOURS[COLOUR_GREEN]!.rgb;
    const h = hue(g);
    expect(h).toBeGreaterThan(120);
    expect(h).toBeLessThan(165);
    expect(h - GRASS_HUES[1]!).toBeGreaterThan(40);
    expect(hueGap(h, SPIRIT_HUE)).toBeGreaterThan(20);
    // Saturated: much more green than red or blue.
    expect(g[1] - Math.max(g[0], g[2])).toBeGreaterThanOrEqual(70);
    // No longer the old violet.
    expect(TRIBE_COLOURS.some((c) => c.rgb.join() === '140,70,200')).toBe(false);
  });

  it('a tribe reads its colour from the match, else the old red player and blue rival', () => {
    expect(tribeColourIndex({ tribes: [{}, {}] }, 0)).toBe(COLOUR_RED);
    expect(tribeColourIndex({ tribes: [{}, {}] }, 1)).toBe(COLOUR_BLUE);
    expect(clanName({ tribes: [{}, {}] }, 1)).toBe('Heron Clan');
    const four = { tribes: [{ colour: COLOUR_GREEN }, { colour: COLOUR_YELLOW }, { colour: COLOUR_BLUE }, { colour: COLOUR_RED }] };
    expect([0, 1, 2, 3].map((id) => clanName(four, id))).toEqual(['Serpent Clan', 'Owl Clan', 'Heron Clan', 'Bison Clan']);
    // Today's sim match: tribe 0 the Bison Clan, tribe 1 the Heron Clan.
    const m = createMatch(5, { rival: true, planetN: 16 });
    expect(clanName(m, 0)).toBe('Bison Clan');
    expect(clanName(m, 1)).toBe('Heron Clan');
  });
});

describe('the tribe palette', () => {
  it('starts as the old order (red, blue, yellow) with green for violet', () => {
    expect(DEFAULT_PALETTE).toEqual([COLOUR_RED, COLOUR_BLUE, COLOUR_YELLOW, COLOUR_GREEN]);
  });

  it('fills the shared uniforms by tribe id from each tribe\'s colour, and keeps every id distinct', () => {
    setTribePalette([COLOUR_GREEN, COLOUR_YELLOW]);
    expect(tribePalette().slice(0, 2)).toEqual([COLOUR_GREEN, COLOUR_YELLOW]);
    expect(new Set(tribePalette()).size).toBe(4);
    expect(tribeRgb(0)).toEqual(TRIBE_COLOURS[COLOUR_GREEN]!.rgb);
    const lin = tribeLinear(0)!;
    expect(TRIBE_UNIFORMS.uTribe0.value.r).toBeCloseTo(lin.r, 6);
    expect(TRIBE_UNIFORMS.uTribe0.value.g).toBeCloseTo(lin.g, 6);
    expect(TRIBE_UNIFORMS.uTribe1.value.equals(tribeLinear(1)!)).toBe(true);
    // The models' tint follows (the same colour objects).
    expect(TRIBE_LINEAR[0]!.equals(lin)).toBe(true);
    expect(tribeCss(1)).toMatch(/^rgb\(/);
    // A repeated colour is not used twice.
    setTribePalette([COLOUR_BLUE, COLOUR_BLUE, COLOUR_BLUE]);
    expect(new Set(tribePalette()).size).toBe(4);
    expect(tribePalette()[0]).toBe(COLOUR_BLUE);
    setTribePalette(DEFAULT_PALETTE);
    expect(tribePalette()).toEqual(DEFAULT_PALETTE);
  });
});

function view(...kinds: ('you' | 'ai' | 'open' | 'closed' | 'friend')[]): LobbyView {
  const slots = kinds.map((k) => {
    if (k === 'you' || k === 'friend') return { ...emptySlot('closed'), kind: 'human' as const, name: k, colour: -1, ready: k === 'you', connected: true };
    if (k === 'ai') return aiSlot(DIFF_NORMAL, -1);
    return emptySlot(k);
  });
  for (const s of slots) if (s.kind === 'human' || s.kind === 'ai') s.colour = firstFreeColour(slots);
  return lobbyView(slots, { seed: '', reveal: false, speed: 1 });
}

describe('lobby rules', () => {
  it('hand out the first free colour, Blue, Red, Yellow, Green', () => {
    const v = view('you', 'ai', 'ai', 'ai');
    expect(v.slots.map((s) => s.colour)).toEqual([COLOUR_BLUE, COLOUR_RED, COLOUR_YELLOW, COLOUR_GREEN]);
    expect(firstFreeColour(v.slots)).toBe(-1);
    expect(colourTaken(v.slots, COLOUR_RED, 0)).toBe(true);
    expect(colourTaken(v.slots, COLOUR_RED, 1)).toBe(false);
  });

  it('allow Start once a tribe is filled and every human is ready', () => {
    expect(startCheck(view('closed', 'closed', 'closed', 'closed')).ok).toBe(false);
    expect(startCheck(view('you')).ok).toBe(true);
    expect(startCheck(view('ai', 'ai')).ok).toBe(true);
    const waiting = view('you', 'friend');
    expect(startCheck(waiting).ok).toBe(false);
    expect(startCheck(waiting).why).toMatch(/friend/);
    waiting.slots[1]!.ready = true;
    expect(startCheck(waiting).ok).toBe(true);
    // Open slots don't hold it up (they are left out).
    expect(startCheck(view('you', 'open', 'ai')).ok).toBe(true);
    const clash = view('you', 'ai');
    clash.slots[1]!.colour = clash.slots[0]!.colour;
    expect(startCheck(clash).ok).toBe(false);
    const going = view('you');
    going.phase = 'countdown';
    expect(startCheck(going).ok).toBe(false);
  });

  it('a lobby with only you is the sandbox', () => {
    expect(isSandbox(view('you'))).toBe(true);
    expect(isSandbox(view('you', 'closed', 'open'))).toBe(true);
    expect(isSandbox(view('you', 'ai'))).toBe(false);
    expect(isSandbox(view('ai'))).toBe(false);
  });

  it('the tribes are the filled slots in slot order', () => {
    const v = view('you', 'closed', 'ai', 'open');
    expect(startTribes(v).map((t) => [t.slot, t.ai])).toEqual([[0, null], [2, DIFF_NORMAL]]);
  });

  it('seeds are digits', () => {
    expect(cleanSeed('12a3')).toBe('123');
    expect(cleanSeed('  ')).toBe('');
    expect(cleanSeed('-42')).toBe('-42');
    expect(seedOf('', () => 77)).toBe(77);
    expect(seedOf('901', () => 77)).toBe(901);
  });
});

function offline(over: Partial<OfflineLobbyOptions> = {}) {
  const timers: { fn: () => void; ms: number }[] = [];
  const counts: number[] = [];
  let started: ReturnType<typeof startInfoFrom> | null = null;
  const remembered: [string, number][] = [];
  let last: LobbyView | null = null;
  const lobby = new OfflineLobby({
    name: 'Ada', colour: COLOUR_RED, ais: [DIFF_NORMAL], settings: { seed: '', reveal: false, speed: 1 },
    setTimer: (fn, ms) => { timers.push({ fn, ms }); return timers.length; },
    clearTimer: () => { timers.length = 0; },
    onCountdown: (n) => counts.push(n),
    onStart: (s) => { started = s; },
    onRemember: (n, c) => remembered.push([n, c]),
    onChange: (v) => { last = v; },
    randomSeed: () => 4242,
    ...over,
  });
  const runTimers = () => { for (const t of [...timers].sort((a, b) => a.ms - b.ms)) t.fn(); };
  return { lobby, timers, counts, started: () => started, remembered, last: () => last!, runTimers };
}

describe('the offline lobby', () => {
  it('starts with you (ready, your colour) and the AIs in the first free colours', () => {
    const { lobby, last } = offline({ ais: [DIFF_EASY, DIFF_HARD] });
    const v = lobby.lobby;
    expect(v.slots[OFFLINE_SLOT]).toMatchObject({ kind: 'human', name: 'Ada', colour: COLOUR_RED, ready: true });
    expect(v.slots.slice(1).map((s) => [s.kind, s.colour, s.ai])).toEqual([['ai', COLOUR_BLUE, DIFF_EASY], ['ai', COLOUR_YELLOW, DIFF_HARD], ['closed', -1, -1]]);
    expect(last()).toEqual(v);
    expect(lobby.canStart).toBe(true);
  });

  it('keeps colours unique and remembers yours', () => {
    const { lobby, remembered } = offline();
    lobby.colour(COLOUR_BLUE); // the AI has it
    expect(lobby.lobby.slots[0]!.colour).toBe(COLOUR_RED);
    lobby.colour(COLOUR_GREEN);
    expect(lobby.lobby.slots[0]!.colour).toBe(COLOUR_GREEN);
    expect(remembered.at(-1)).toEqual(['Ada', COLOUR_GREEN]);
    lobby.colour(COLOUR_RED, 1); // you pick the AI's colour
    expect(lobby.lobby.slots[1]!.colour).toBe(COLOUR_RED);
    lobby.colour(COLOUR_GREEN, 1);
    expect(lobby.lobby.slots[1]!.colour).toBe(COLOUR_RED);
    // A new AI slot gets the first free colour.
    lobby.setSlot(2, 'ai', DIFF_HARD);
    expect(lobby.lobby.slots[2]).toMatchObject({ kind: 'ai', ai: DIFF_HARD, colour: COLOUR_BLUE, name: 'Hard AI' });
    lobby.setSlot(3, 'ai', DIFF_EASY);
    expect(lobby.lobby.slots[3]!.colour).toBe(COLOUR_YELLOW);
    const colours = lobby.lobby.slots.map((s) => s.colour);
    expect(new Set(colours).size).toBe(4);
    // Changing an AI's difficulty keeps its colour.
    lobby.setSlot(3, 'ai', DIFF_HARD);
    expect(lobby.lobby.slots[3]).toMatchObject({ colour: COLOUR_YELLOW, ai: DIFF_HARD });
  });

  it('has no Open slots, and your own slot cannot change', () => {
    const { lobby } = offline();
    lobby.setSlot(1, 'open');
    expect(lobby.lobby.slots[1]!.kind).toBe('closed');
    lobby.setSlot(0, 'ai', 1);
    expect(lobby.lobby.slots[0]!.kind).toBe('human');
    lobby.ready(false);
    expect(lobby.lobby.slots[0]!.ready).toBe(true); // always ready offline
  });

  it('with only you it is the sandbox, and Start still works', () => {
    const { lobby, runTimers, started } = offline({ ais: [] });
    expect(isSandbox(lobby.lobby)).toBe(true);
    lobby.start();
    runTimers();
    expect(started()!.tribes).toHaveLength(1);
    expect(matchOptionsFrom(started()!, 0).sandbox).toBe(true);
  });

  it('counts down 3, 2, 1, then starts with the seed (random when blank)', () => {
    const t = offline({ ais: [DIFF_NORMAL, DIFF_HARD, DIFF_EASY] });
    t.lobby.settings({ seed: '77x', reveal: true, speed: 2 });
    expect(t.lobby.lobby.settings).toEqual({ seed: '77', reveal: true, speed: 2 });
    t.lobby.start();
    expect(t.last().phase).toBe('countdown');
    t.lobby.colour(COLOUR_GREEN); // no changes while it counts down
    expect(t.lobby.lobby.slots[0]!.colour).toBe(COLOUR_RED);
    t.runTimers();
    expect(t.counts).toEqual([3, 2, 1]);
    const s = t.started()!;
    expect(s.seed).toBe(77);
    expect(s.reveal).toBe(true);
    expect(s.speed).toBe(2);
    expect(s.tribes.map((x) => x.colour)).toEqual([COLOUR_RED, COLOUR_BLUE, COLOUR_YELLOW, COLOUR_GREEN]);
    const blank = offline();
    blank.lobby.start();
    blank.runTimers();
    expect(blank.started()!.seed).toBe(4242);
  });

  it('Back during the countdown stops it', () => {
    let left = false;
    const t = offline({ onLeave: () => { left = true; } });
    t.lobby.start();
    expect(t.timers.length).toBeGreaterThan(0);
    t.lobby.leave();
    expect(left).toBe(true);
    expect(t.timers).toHaveLength(0);
    expect(t.lobby.lobby.phase).toBe('lobby');
    expect(t.started()).toBeNull();
  });
});

describe('which relay Play online uses', () => {
  it('?relay= first, then VITE_RELAY_URL, then the dev relay in dev, else none', () => {
    expect(chooseRelayUrl({ search: '?relay=wss://r.example.dev/', envUrl: 'wss://env.example', dev: true })).toBe('wss://r.example.dev');
    expect(chooseRelayUrl({ search: '', envUrl: 'wss://env.example', dev: true })).toBe('wss://env.example');
    expect(chooseRelayUrl({ search: '', envUrl: '', dev: true })).toBe(DEV_RELAY_URL);
    expect(chooseRelayUrl({ search: '', envUrl: '', dev: false })).toBeNull();
    expect(chooseRelayUrl({ search: '', envUrl: undefined, dev: false })).toBeNull();
    expect(chooseRelayUrl({ search: '?relay=nonsense', envUrl: '', dev: false })).toBeNull();
    expect(chooseRelayUrl({ search: '?relay=https://r.example.dev', dev: false })).toBe('wss://r.example.dev');
    expect(normaliseRelayUrl('http://localhost:8787')).toBe('ws://localhost:8787');
  });
});

describe('matchOptionsFrom', () => {
  it('today: the player is tribe 0 and any AI makes one rival (tribe 1) at the first AI\'s difficulty', () => {
    const start = startInfoFrom(urlLobby('?ais=3', DIFF_HARD), 99);
    const p = matchOptionsFrom(start, 0, false);
    expect(p.options).toEqual({ rival: true, difficulty: DIFF_HARD, fog: true });
    expect(p.local).toBe(0);
    expect(p.ais).toEqual([{ tribe: 1, difficulty: DIFF_HARD }]);
    expect(p.tribes).toHaveLength(4);
    expect(p.sandbox).toBe(false);
    const solo = matchOptionsFrom(startInfoFrom(urlLobby('?rival=off', DIFF_NORMAL), 1), 0, false);
    expect(solo.options.rival).toBe(false);
    expect(solo.ais).toEqual([]);
    expect(solo.sandbox).toBe(true);
  });

  it('the old URLs build the old match', () => {
    const p = matchOptionsFrom(startInfoFrom(urlLobby('?seed=42', DIFF_NORMAL), 42), 0, false);
    expect(p.options).toEqual({ rival: true, difficulty: DIFF_NORMAL, fog: true });
    expect(p.seed).toBe(42);
    expect(urlLobby('?seed=42&difficulty=easy', DIFF_EASY).slots.map((s) => s.kind)).toEqual(['human', 'ai', 'closed', 'closed']);
    expect(urlLobby('?ais=3', DIFF_NORMAL).slots.map((s) => s.colour)).toEqual([COLOUR_RED, COLOUR_BLUE, COLOUR_YELLOW, COLOUR_GREEN]);
    expect(urlLobby('?ais=9', DIFF_NORMAL).slots.filter((s) => s.kind === 'ai')).toHaveLength(3);
  });

  it('with the sim\'s tribes: every tribe in slot order with its colour and AI, and an AI for each AI tribe', () => {
    const v = view('closed', 'you', 'ai', 'ai');
    v.slots[3]!.ai = DIFF_EASY;
    v.settings.reveal = true;
    const p = matchOptionsFrom(startInfoFrom(v, 5), 1, true);
    expect((p.options as { tribes?: unknown }).tribes).toEqual([
      { colour: v.slots[1]!.colour, ai: null }, { colour: v.slots[2]!.colour, ai: DIFF_NORMAL }, { colour: v.slots[3]!.colour, ai: DIFF_EASY },
    ]);
    expect(p.options.fog).toBe(false);
    expect(p.local).toBe(0);
    expect(p.ais).toEqual([{ tribe: 1, difficulty: DIFF_NORMAL }, { tribe: 2, difficulty: DIFF_EASY }]);
    // The two-tribe URL match is the `rival` shorthand's tribes: red player, blue rival.
    const two = matchOptionsFrom(startInfoFrom(urlLobby('', DIFF_NORMAL), 1), 0, true);
    expect((two.options as { tribes?: unknown }).tribes).toEqual([{ colour: COLOUR_RED, ai: null }, { colour: COLOUR_BLUE, ai: DIFF_NORMAL }]);
  });

  it('the world preview marks the homes the match will have', () => {
    const homes = previewHomes(1, 4);
    expect(homes).toHaveLength(4);
    const m = createMatch(1, { tribes: [0, 1, 2, 3].map((c) => ({ colour: c, ai: null })) });
    const n = m.planet.n;
    expect(homes.map((h) => m.graph.topo.uniqueOf[h.face * n * n + h.j * n + h.i])).toEqual(m.tribes.map((t) => t.homeNode));
  }, 20000);

  it('the preview finds the grid point under a direction', () => {
    for (const [f, i, j] of [[0, 5, 9], [3, 60, 3], [5, 31, 40]] as const) {
      const [x, y, z] = dirOfGrid(64, f, i, j);
      expect(gridAt(64, x, y, z)).toEqual({ face: f, i, j });
    }
  });
});

describe('the player\'s name and colour are remembered', () => {
  it('with the other settings', () => {
    const data: Record<string, string> = {};
    const st: SettingsStorage = { getItem: (k) => data[k] ?? null, setItem: (k, v) => { data[k] = v; } };
    const a = new SettingsStore(st);
    expect(a.playerName).toBe('Chief');
    expect(a.colour).toBe(COLOUR_RED);
    a.set({ playerName: '  Ada   of <b>the</b> hills  ', colour: COLOUR_GREEN });
    const b = new SettingsStore(st);
    expect(b.playerName.startsWith('Ada of bthe')).toBe(true);
    expect(b.playerName.length).toBeLessThanOrEqual(16);
    expect(b.playerName).not.toMatch(/[<>]|\s{2}/);
    expect(b.colour).toBe(COLOUR_GREEN);
    b.set({ colour: 9 });
    expect(b.colour).toBe(COLOUR_GREEN);
  });
});
