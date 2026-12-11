// Stage 5c checks on the real processed art (public/assets/atlas.json) and on
// the one-size lodge: every v4 piece is processed, the only animation sheets
// are stage 5d's, people are about 128 px tall, and nothing refers to the old sizes.
import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const root = join(__dirname, '..', '..');
const atlas = JSON.parse(readFileSync(join(root, 'public/assets/atlas.json'), 'utf8'));
const manifest = JSON.parse(readFileSync(join(root, 'art/manifest.json'), 'utf8'));

/** The pieces that have v4 art (Prompt 5c Part 1). */
const V4_TEXTURES = ['tex_grass', 'tex_grass_dry', 'tex_sand', 'tex_earth', 'tex_rock', 'tex_rock_moss', 'tex_snow'];
const V4_SPRITES = ['kin_idle', 'spiritcaller_idle', 'wanderer_idle', 'tree_spirit', 'tree_pine', 'tree_orange', 'stump', 'woodpile'];
const V4_VIEWS = ['lodge_s', 'spirit_circle'];
const PEOPLE = ['kin_idle', 'spiritcaller_idle', 'wanderer_idle', 'spearbearer_idle'];

function filesUnder(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...filesUnder(p));
    else out.push(p);
  }
  return out;
}

describe('stage 5c art', () => {
  it('processes every v4 piece, smoothly, with its files present', () => {
    for (const id of V4_TEXTURES) {
      expect(atlas.textures[id], id).toBeDefined();
      expect(existsSync(join(root, 'public/assets', atlas.textures[id].file)), id).toBe(true);
    }
    for (const id of V4_SPRITES) {
      const s = atlas.sprites[id];
      expect(s, id).toBeDefined();
      expect(s.smooth, id).toBe(true);
      expect(existsSync(join(root, 'public/assets', s.file)), id).toBe(true);
    }
    for (const id of V4_VIEWS) {
      const v = atlas.views[id];
      expect(v, id).toBeDefined();
      expect(existsSync(join(root, 'public/assets', v.views.front.file)), id).toBe(true);
    }
    expect(atlas.missing).toEqual([]);
  });

  it('reads every v4 piece from art/raw/v4/', () => {
    const v4 = new Set([...V4_TEXTURES, ...V4_SPRITES, ...V4_VIEWS]);
    // Stage 9b: the Kin and Spiritcaller stills and the circle come from art/raw/v5/ now.
    // Stage 9c: and the Shieldbearer and Emberthrower stills.
    // Stage 11b: and the Wanderer's.
    const v5 = new Set(['kin_idle', 'spiritcaller_idle', 'spirit_circle', 'spearbearer_idle', 'emberthrower_idle', 'wanderer_idle']);
    for (const item of manifest.items) {
      if (v4.has(item.id)) expect(item.dir, item.id).toBe(v5.has(item.id) ? 'v5' : 'v4');
    }
  });

  it('has only the stage 5d, 5e, 9b, 9c and 11b animation sheets, each with its data file', () => {
    // Stage 5c removed the old sheets; stage 5d brought in the cleaned v4
    // ones; stage 5e added idles, deaths and the new units' actions.
    expect(Object.keys(atlas.animations ?? {}).sort()).toEqual([
      'emberthrower_idle_loop', 'emberthrower_throw', 'kin_build', 'kin_carry_walk', 'kin_chop', 'kin_die',
      'kin_idle_loop', 'kin_pray', 'kin_walk', 'spearbearer_attack',
      'spearbearer_die', 'spearbearer_idle_loop', 'spiritcaller_cast', 'spiritcaller_die',
      'spiritcaller_idle_loop', 'spiritcaller_walk', 'emberthrower_die',
      // Stage 9b: the v5 sets.
      'kin_attack', 'kin_hurt', 'kin_jump', 'kin_ragdoll', 'kin_land', 'kin_dance', 'kin_turn',
      'spiritcaller_turn', 'spiritcaller_pray', 'spiritcaller_attack', 'spiritcaller_hurt', 'spiritcaller_ragdoll',
      'spiritcaller_land', 'spiritcaller_dance', 'spiritcaller_cast_big',
      // Stage 9c: the v5 warriors (the same ids as the v4 sheets they replace, and more).
      'spearbearer_walk', 'spearbearer_turn', 'spearbearer_hurt', 'spearbearer_ragdoll', 'spearbearer_land',
      'spearbearer_pray', 'spearbearer_dance', 'emberthrower_walk', 'emberthrower_turn', 'emberthrower_hurt',
      'emberthrower_ragdoll', 'emberthrower_land', 'emberthrower_pray',
      // Stage 11b: the v5 Truthsinger, Shade and Wanderer (shade_prowl and shade_kneel are gone:
      // shade_walk and shade_sabotage replace them), and the Emberthrower's dance.
      'truthsinger_idle_loop', 'truthsinger_walk', 'truthsinger_turn', 'truthsinger_attack', 'truthsinger_chant',
      'truthsinger_hurt', 'truthsinger_die', 'truthsinger_ragdoll', 'truthsinger_land', 'truthsinger_pray', 'truthsinger_dance',
      'shade_idle_loop', 'shade_walk', 'shade_turn', 'shade_attack', 'shade_sabotage', 'shade_hurt', 'shade_die',
      'shade_ragdoll', 'shade_land', 'shade_pray', 'shade_dance',
      'wanderer_idle_loop', 'wanderer_walk', 'wanderer_drink', 'wanderer_ragdoll', 'wanderer_land', 'wanderer_die',
      'emberthrower_dance',
    ].sort());
    for (const a of Object.values(atlas.animations ?? {}) as { file: string; data: string }[]) {
      expect(existsSync(join(root, 'public/assets', a.file)), a.file).toBe(true);
      expect(existsSync(join(root, 'public/assets', a.data)), a.data).toBe(true);
    }
  });

  it('draws people about 128 px tall', () => {
    expect(atlas.unitHeight).toBe(128);
    for (const id of PEOPLE) {
      const h = atlas.sprites[id].h;
      expect(h, id).toBeGreaterThanOrEqual(120);
      expect(h, id).toBeLessThanOrEqual(136);
    }
  });

  it('draws trees about 256 px tall and buildings about 320 px wide', () => {
    for (const id of ['tree_spirit', 'tree_pine', 'tree_orange']) expect(atlas.sprites[id].h, id).toBe(256);
    expect(atlas.views.spirit_circle.w).toBe(320);
    expect(atlas.views.lodge.w).toBe(320);
    // The retired v4 lodge's stages share one frame (and so one scale and
    // base point), wide enough for the charred hut, which is drawn a little larger.
    const stages = ['lodge_site', 'lodge_frame', 'lodge_s', 'lodge_charred'].map((id) => atlas.views[id]);
    for (const v of stages) {
      expect(v.stageOf).toBe('lodge_v4');
      expect([v.w, v.h, v.anchor]).toEqual([stages[2].w, stages[2].h, stages[2].anchor]);
    }
    expect(stages[2].w).toBeGreaterThanOrEqual(320);
    expect(stages[2].w).toBeLessThanOrEqual(400);
  });

  it('makes 1024 px textures', () => {
    for (const id of V4_TEXTURES) {
      expect(atlas.textures[id].size ?? atlas.textures[id].w, id).toBe(1024);
    }
  });
});

describe('stage 5c: one lodge size', () => {
  it('nothing refers to the medium or large lodge any more', () => {
    const files = [
      ...filesUnder(join(root, 'src')),
      join(root, 'art/manifest.json'),
      join(root, 'public/assets/atlas.json'),
    ];
    const hits = files.filter((f) => /lodge_m\b|lodge_l\b|lodge_m_|lodge_l_/.test(readFileSync(f, 'utf8')));
    expect(hits).toEqual([]);
  });
});
