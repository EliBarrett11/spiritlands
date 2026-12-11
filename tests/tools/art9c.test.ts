// Stage 9c: Elliott's v5 Shieldbearer (ids keep "spearbearer") and
// Emberthrower. Every new id is in the manifest from art/raw/v5 with the
// blue key, every sheet has a data file whose frames sit in the atlas, the
// v4 warrior art is gone, and the names the player sees come from one table.
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { BUILDING_NAMES, UNIT_NAMES, unitName, unitPlural } from '../../src/client/names';
import { BUILDING_INFO } from '../../src/client/buildTool';
import { PANEL_KINDS } from '../../src/client/armyControl';
import { OPTIONAL_SHEETS, ROLE_SCALE, SPRITE_IDS, packIds, scaleOfId } from '../../src/client/entityView';
import { BT_SPEAR, BUILDING_TYPES } from '../../src/sim/buildings';
import { ROLE_EMBER, ROLE_KIN, ROLE_SPEAR } from '../../src/sim/entities';

const root = join(__dirname, '..', '..');
const assets = join(root, 'public/assets');
const manifest = JSON.parse(readFileSync(join(root, 'art/manifest.json'), 'utf8'));
const atlas = JSON.parse(readFileSync(join(assets, 'atlas.json'), 'utf8'));
const items: { id: string; dir?: string; kind: string; tribeKey?: string; file?: string }[] = manifest.items;
const byId = new Map(items.map((i) => [i.id, i]));

const SHEETS = {
  spearbearer: ['idle_loop', 'walk', 'turn', 'attack', 'hurt', 'die', 'ragdoll', 'land', 'pray', 'dance'],
  // (Stage 11b: and the dance.)
  emberthrower: ['idle_loop', 'walk', 'turn', 'throw', 'hurt', 'die', 'ragdoll', 'land', 'pray', 'dance'],
};
const SHEET_IDS = Object.entries(SHEETS).flatMap(([pre, s]) => s.map((n) => `${pre}_${n}`));
const STILLS = ['spearbearer_idle', 'emberthrower_idle'];

describe('v5 warrior art', () => {
  it('names every new picture, from art/raw/v5, with the blue tribe key', () => {
    for (const id of [...STILLS, ...SHEET_IDS]) {
      const it = byId.get(id);
      expect(it, id).toBeDefined();
      expect(it!.dir, id).toBe('v5');
      expect(it!.tribeKey, id).toBe('blue');
    }
  });

  it('gives every sheet a data file whose frames sit inside its picture in the atlas', () => {
    for (const id of SHEET_IDS) {
      const a = atlas.animations[id];
      expect(a, id).toBeDefined();
      expect(existsSync(join(assets, a.file)), a.file).toBe(true);
      const d = JSON.parse(readFileSync(join(assets, a.data), 'utf8')) as { frames: { index: number }[] };
      expect(d.frames.length, id).toBeGreaterThanOrEqual(8);
      for (const f of d.frames) {
        const r = a.frames[f.index];
        expect(r, `${id} frame ${f.index}`).toBeDefined();
        expect(r.x + r.w, id).toBeLessThanOrEqual(a.frameW * a.frames.length);
      }
      // All of them drawn as 8 frames (the pipeline may add an in-between).
      expect(a.frames.length, id).toBeGreaterThanOrEqual(8);
    }
    for (const id of STILLS) expect(atlas.sprites[id]?.tribePixels, id).toBeGreaterThan(0);
  });

  it('has no v4 Spearbearer or Emberthrower art left', () => {
    for (const it of items) {
      if (it.id.startsWith('spearbearer') || it.id.startsWith('emberthrower')) expect(it.dir, it.id).toBe('v5');
    }
    // The v4 spear thrust (6 frames in a row) is retired: the attack is the 8-frame sword strike.
    expect(atlas.animations.spearbearer_attack.frames.length).toBe(8);
    const old = Object.keys(atlas.animations).concat(Object.keys(atlas.sprites))
      .filter((id) => /^(spearbearer|emberthrower)/.test(id) && !SHEET_IDS.includes(id) && !STILLS.includes(id));
    expect(old).toEqual([]);
  });

  it('marks the hit on the strike frame and the release on the throw', () => {
    const load = (id: string) => JSON.parse(readFileSync(join(assets, atlas.animations[id].data), 'utf8')) as
      { frames: { index: number; hit?: boolean; release?: boolean }[] };
    // Stage 11b: the new strike's blade lands on its sixth drawn frame.
    expect(load('spearbearer_attack').frames.filter((f) => f.hit).map((f) => f.index)).toEqual([5]);
    expect(load('emberthrower_throw').frames.filter((f) => f.release).map((f) => f.index)).toEqual([4]);
  });

  it('loads every new sheet in the game (stage 11b: the Emberthrower dance came, so it is no longer optional)', () => {
    for (const id of [...STILLS, ...SHEET_IDS]) expect(SPRITE_IDS as readonly string[], id).toContain(id);
    expect(OPTIONAL_SHEETS as readonly string[]).not.toContain('emberthrower_dance');
    expect(packIds({})).toContain('emberthrower_dance');
  });

  it('draws the Shieldbearer a touch taller than a Kin', () => {
    expect(ROLE_SCALE[ROLE_KIN] ?? 1).toBe(1);
    expect(ROLE_SCALE[ROLE_SPEAR]).toBeGreaterThan(1);
    expect(ROLE_SCALE[ROLE_SPEAR]).toBeLessThan(1.12);
    expect(scaleOfId('spearbearer_walk')).toBe(ROLE_SCALE[ROLE_SPEAR]);
    expect(scaleOfId('emberthrower_walk')).toBe(1);
  });
});

describe('display names', () => {
  it('calls the Spearbearer the Shieldbearer and the Spear Lodge the War Lodge, from one table', () => {
    expect(UNIT_NAMES[ROLE_SPEAR]).toBe('Shieldbearer');
    expect(unitName(ROLE_EMBER)).toBe('Emberthrower');
    expect(unitPlural(ROLE_SPEAR)).toBe('Shieldbearers');
    expect(unitPlural(ROLE_KIN)).toBe('Kin');
    expect(BUILDING_NAMES[BT_SPEAR]).toBe('War Lodge');
    // The Build menu, the Train panel and the selection panel read the table.
    BUILDING_TYPES.forEach((_, k) => expect(BUILDING_INFO[k]!.label, `building ${k}`).toBe(BUILDING_NAMES[k]));
    expect(BUILDING_INFO[BT_SPEAR]!.hint).toContain('Shieldbearers');
    for (const k of PANEL_KINDS) expect(k.name).toBe(UNIT_NAMES[k.role]);
  });

  it('shows the old names nowhere in the client', () => {
    const dir = join(root, 'src/client');
    for (const f of readdirSync(dir).filter((n) => n.endsWith('.ts'))) {
      // Strings only (comments may tell the history).
      const code = readFileSync(join(dir, f), 'utf8').split('\n').filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).join('\n');
      expect(/['"`][^'"`\n]*\b(Spearbearers?|Spear Lodge)\b/.test(code), f).toBe(false);
    }
  });
});
