// Stage 11b: the client's timing for the new sheets: the strikes land on
// the sim's hit tick, the Shade's sabotage kneels then works for the whole
// 6 s, the Wanderer's drink crouches, scoops and stands up as its 4 s end,
// and the Wanderer (no turn or hurt sheet) flips with a squash and tips
// back on a hit.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  type AnimData, DRINK_S, DRINK_SCOOP_FRAME, KNOCK_S, SABOTAGE_SPARK_FRAMES, TURN_SQUASH_S,
  drinkFrame, frameSlot, knockBack, sabotageFrame, sectionLength, strikeTime, turnSquash,
} from '../../src/client/anims';
import { EMBER_HANDS } from '../../src/client/fx/emberHands';
import { SABOTAGE_TICKS } from '../../src/sim/units';
import { SHEET_POINTS, strikePoint } from '../../src/client/entityView';

const root = join(__dirname, '..', '..');
const assets = join(root, 'public/assets');
const atlas = JSON.parse(readFileSync(join(assets, 'atlas.json'), 'utf8'));
const load = (id: string): AnimData => JSON.parse(readFileSync(join(assets, atlas.animations[id].data), 'utf8'));

describe('strikes', () => {
  for (const id of ['truthsinger_attack', 'shade_attack', 'spearbearer_attack']) {
    it(`${id}: the hit frame shows as the blow lands, and has its own point`, () => {
      const d = load(id);
      const hit = d.frames.findIndex((f) => f.hit);
      expect(hit).toBeGreaterThan(0);
      // stroke 0 is the sim's hit tick.
      expect(frameSlot(d, strikeTime(d, 0))).toBe(hit);
      expect(frameSlot(d, strikeTime(d, 0.999))).not.toBe(hit);
      expect(SHEET_POINTS.strike[id]).toBeDefined();
      const [x, y] = strikePoint(id);
      expect(Math.abs(x)).toBeLessThan(0.6);
      expect(y).toBeGreaterThan(0.3);
    });
  }
});

describe('the Shade\'s sabotage', () => {
  const d = load('shade_sabotage');
  const secs = SABOTAGE_TICKS / 10;
  it('kneels down, then works at the wall until the sabotage lands', () => {
    expect(sabotageFrame(d, 0).raw).toBe(1);
    const inLen = sectionLength(d, 'in');
    expect(inLen).toBeLessThan(2);
    for (let t = inLen + 0.01; t < secs; t += 0.1) {
      expect(d.sections!.loop!.raw).toContain(sabotageFrame(d, t).raw);
    }
  });
  it('shows the spark frames in its last seconds', () => {
    let seen = false;
    for (let t = secs - 2; t < secs; t += 0.05) if (SABOTAGE_SPARK_FRAMES.includes(sabotageFrame(d, t).raw)) seen = true;
    expect(seen).toBe(true);
  });
});

describe('the Wanderer\'s drink', () => {
  const d = load('wanderer_drink');
  it('crouches, scoops, and is standing again as the 4 s end', () => {
    expect(drinkFrame(d, 0).raw).toBe(1);
    let scoop = false;
    for (let t = 0; t < DRINK_S; t += 0.05) if (drinkFrame(d, t).raw === DRINK_SCOOP_FRAME) scoop = true;
    expect(scoop).toBe(true);
    expect(drinkFrame(d, DRINK_S - 0.01).raw).toBe(1);
    expect(drinkFrame(d, DRINK_S + 1).raw).toBe(1);
  });
});

describe('a flip and a hit with no sheet', () => {
  it('squashes thin in the middle of the flip, and is done after', () => {
    expect(turnSquash(TURN_SQUASH_S / 2)!.sx).toBeLessThan(0.6);
    expect(turnSquash(0)!.sx).toBeCloseTo(1, 6);
    expect(turnSquash(TURN_SQUASH_S)).toBeNull();
    expect(turnSquash(-0.1)).toBeNull();
  });
  it('tips back fast and rights itself', () => {
    expect(knockBack(KNOCK_S * 0.2)!.rot).toBeLessThan(-0.25);
    expect(Math.abs(knockBack(KNOCK_S * 0.98)!.rot)).toBeLessThan(0.02);
    expect(knockBack(KNOCK_S)).toBeNull();
  });
});

describe('the Emberthrower dance', () => {
  it('has both hands on every drawn frame', () => {
    expect(EMBER_HANDS.emberthrower_dance!.length).toBe(atlas.animations.emberthrower_dance.frames.length);
  });
});
