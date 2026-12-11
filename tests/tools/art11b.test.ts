// Stage 11b: Elliott's v5 Truthsinger, Shade and Wanderer, and the
// Emberthrower's dance. Every new id is in the manifest from art/raw/v5,
// the Truthsinger and Shade with the blue key and the Wanderer with none
// (and no pixel that would read as the key); every sheet has a data file
// whose frames sit in the atlas; the v4 Truthsinger and Shade art is gone.
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';
import { SPRITE_IDS } from '../../src/client/entityView';

const root = join(__dirname, '..', '..');
const assets = join(root, 'public/assets');
const manifest = JSON.parse(readFileSync(join(root, 'art/manifest.json'), 'utf8'));
const atlas = JSON.parse(readFileSync(join(assets, 'atlas.json'), 'utf8'));
const items: { id: string; dir?: string; kind: string; tribeColour?: boolean; tribeKey?: string }[] = manifest.items;
const byId = new Map(items.map((i) => [i.id, i]));

const SHEETS = {
  truthsinger: ['idle_loop', 'walk', 'turn', 'attack', 'chant', 'hurt', 'die', 'ragdoll', 'land', 'pray', 'dance'],
  shade: ['idle_loop', 'walk', 'turn', 'attack', 'sabotage', 'hurt', 'die', 'ragdoll', 'land', 'pray', 'dance'],
  wanderer: ['idle_loop', 'walk', 'drink', 'ragdoll', 'land', 'die'],
};
const SHEET_IDS = [...Object.entries(SHEETS).flatMap(([pre, s]) => s.map((n) => `${pre}_${n}`)), 'emberthrower_dance'];
const STILLS = ['truthsinger_idle', 'shade_idle', 'wanderer_idle'];
const NEW_IDS = [...STILLS, ...SHEET_IDS];
const keyed = (id: string) => !id.startsWith('wanderer');

describe('stage 11b art', () => {
  it('names every new picture, from art/raw/v5, the blue key on all but the Wanderer', () => {
    for (const id of NEW_IDS) {
      const it = byId.get(id);
      expect(it, id).toBeDefined();
      expect(it!.dir, id).toBe('v5');
      if (keyed(id)) {
        expect(it!.tribeColour, id).toBe(true);
        expect(it!.tribeKey, id).toBe('blue');
      } else {
        expect(it!.tribeColour ?? false, id).toBe(false);
      }
    }
  });

  it('gives every sheet a data file whose frames sit inside its picture in the atlas', () => {
    for (const id of SHEET_IDS) {
      const a = atlas.animations[id];
      expect(a, id).toBeDefined();
      expect(existsSync(join(assets, a.file)), a.file).toBe(true);
      expect(existsSync(join(assets, a.data)), a.data).toBe(true);
      const d = JSON.parse(readFileSync(join(assets, a.data), 'utf8')) as { id: string; frames: { index: number }[] };
      expect(d.id, id).toBe(id);
      expect(d.frames.length, id).toBeGreaterThanOrEqual(8);
      for (const f of d.frames) {
        const r = a.frames[f.index];
        expect(r, `${id} frame ${f.index}`).toBeDefined();
        expect(r.x + r.w, id).toBeLessThanOrEqual(a.frameW * a.frames.length);
      }
    }
  });

  it('marks tribe pixels on the Truthsinger and Shade, and none on the Wanderer', async () => {
    for (const id of STILLS) {
      const n = atlas.sprites[id]?.tribePixels ?? 0;
      if (keyed(id)) expect(n, id).toBeGreaterThan(200);
      else expect(n, id).toBe(0);
    }
    // The strips: the key is stored as pure red (v, 0, 0).
    for (const id of SHEET_IDS) {
      const { data, info } = await sharp(join(assets, atlas.animations[id].file)).raw().ensureAlpha().toBuffer({ resolveWithObject: true });
      let key = 0;
      for (let p = 0; p < info.width * info.height; p++) {
        const o = p * 4;
        if (data[o + 3]! > 0 && data[o]! > 0 && data[o + 1] === 0 && data[o + 2] === 0) key++;
      }
      if (keyed(id)) expect(key, id).toBeGreaterThan(500);
      else expect(key, id).toBe(0);
    }
  });

  it('has no v4 Truthsinger or Shade art left', () => {
    for (const it of items) {
      // (Their lodges are buildings, not unit art.)
      if (/^(truthsinger|shade)_(?!lodge)/.test(it.id)) expect(it.dir, it.id).toBe('v5');
    }
    for (const id of ['shade_prowl', 'shade_kneel']) {
      expect(atlas.animations[id], id).toBeUndefined();
      expect(byId.has(id), id).toBe(false);
      expect(SPRITE_IDS as readonly string[], id).not.toContain(id);
    }
    const old = Object.keys(atlas.animations).concat(Object.keys(atlas.sprites))
      .filter((id) => /^(truthsinger|shade|wanderer)_(?!lodge)/.test(id) && !NEW_IDS.includes(id));
    expect(old).toEqual([]);
  });

  it('loads every new picture in the game', () => {
    for (const id of NEW_IDS) expect(SPRITE_IDS as readonly string[], id).toContain(id);
  });

  it('marks the strikes, the chant beats and the sections', () => {
    const load = (id: string) => JSON.parse(readFileSync(join(assets, atlas.animations[id].data), 'utf8')) as
      { frames: { index: number; hit?: boolean; beat?: boolean }[]; sections?: Record<string, unknown> };
    for (const id of ['truthsinger_attack', 'shade_attack', 'spearbearer_attack']) {
      expect(load(id).frames.filter((f) => f.hit).length, id).toBe(1);
    }
    expect(load('truthsinger_chant').frames.filter((f) => f.beat).length).toBeGreaterThan(0);
    for (const id of ['shade_sabotage', 'wanderer_drink', 'truthsinger_pray', 'shade_pray']) {
      expect(Object.keys(load(id).sections ?? {}).sort(), id).toEqual(['in', 'loop', 'out']);
    }
  });

  it('draws the three at about the Kin\'s v5 height', () => {
    const kin = atlas.animations.kin_idle_loop.frameH;
    for (const id of ['truthsinger_idle_loop', 'shade_idle_loop', 'wanderer_idle_loop']) {
      expect(atlas.animations[id].frameH / kin, id).toBeGreaterThan(0.9);
      expect(atlas.animations[id].frameH / kin, id).toBeLessThan(1.1);
    }
  });
});
