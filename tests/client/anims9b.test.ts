// Stage 9b: the client's choices for the v5 sheets: turning, the back view,
// jumping a path step, the hurt and landing plays, and the cast for a tier.
import { describe, expect, it } from 'vitest';
import {
  HURT_S, JUMP_MIN_RISE, LAND_S, TURN_S, backFrame, castSheet, hurtTime, jumpTime, landTime, turnStep,
} from '../../src/client/anims';
import { HEIGHT_STEP } from '../../src/sim/spells';

describe('jumping', () => {
  it('jumps a path step of two height steps or more, up or down', () => {
    expect(JUMP_MIN_RISE).toBe(2 * HEIGHT_STEP);
    expect(jumpTime(10, 10 + 2 * HEIGHT_STEP, 0.25)).toBeCloseTo(0.25, 6);
    expect(jumpTime(30, 30 - 3 * HEIGHT_STEP, 0.6)).toBeCloseTo(0.6, 6);
  });
  it('walks a step of one height step or flat ground', () => {
    expect(jumpTime(10, 10 + HEIGHT_STEP, 0.5)).toBeNull();
    expect(jumpTime(10, 10, 0.5)).toBeNull();
  });
  it('plays across the step only', () => {
    expect(jumpTime(0, 20, 0)).toBe(0);
    expect(jumpTime(0, 20, 1)).toBeNull();
    expect(jumpTime(0, 20, -0.1)).toBeNull();
  });
});

describe('turning', () => {
  it('turns right to left through the front, ending mirrored on the side', () => {
    expect(turnStep(0, false, true)).toEqual({ raw: 3, flip: false });
    expect(turnStep(TURN_S / 2, false, true)).toEqual({ raw: 1, flip: false });
    expect(turnStep(TURN_S * 0.99, false, true)).toEqual({ raw: 3, flip: true });
    expect(turnStep(TURN_S, false, true)).toBeNull();
  });
  it('turns through the back when walking away, and mirrors a turn to the right', () => {
    expect(turnStep(TURN_S / 2, true, true)!.raw).toBe(6);
    expect(turnStep(0, false, false)).toEqual({ raw: 3, flip: true });
    expect(turnStep(TURN_S * 0.99, false, false)).toEqual({ raw: 3, flip: false });
  });
  it('shows its back when it last walked up the screen', () => {
    expect(backFrame(0, 1)).toEqual({ raw: 6, flip: false });
    expect(backFrame(0.8, 1)!.raw).toBe(5);
    expect(backFrame(-0.8, 1)!.raw).toBe(7);
    expect(backFrame(1, 0.2)).toBeNull();
    expect(backFrame(0, -1)).toBeNull();
  });
});

describe('hurt, landing and casting', () => {
  it('plays hurt briefly after each hit and the landing after a throw', () => {
    expect(hurtTime(0)).toBe(0);
    expect(hurtTime(HURT_S / 2)).toBeCloseTo(0.5, 6);
    expect(hurtTime(HURT_S)).toBeNull();
    expect(landTime(LAND_S / 2)).toBeCloseTo(0.5, 6);
    expect(landTime(LAND_S)).toBeNull();
  });
  it('casts tiers 1-2 quickly and tiers 3-4 with the big cast', () => {
    expect(castSheet(1)).toBe('spiritcaller_cast');
    expect(castSheet(2)).toBe('spiritcaller_cast');
    expect(castSheet(3)).toBe('spiritcaller_cast_big');
    expect(castSheet(4)).toBe('spiritcaller_cast_big');
  });
});
