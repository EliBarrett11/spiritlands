import { describe, expect, it } from 'vitest';
import {
  VIEW_BACK, VIEW_FRONT, VIEW_HYSTERESIS_DEG, VIEW_LEFT, VIEW_RIGHT, chooseView, wrapDeg,
} from '../../src/client/buildingViews';

describe('building view choice', () => {
  it('picks the view of each 90 degree sector with no previous view', () => {
    const cases: [number, number][] = [
      [0, VIEW_FRONT], [30, VIEW_FRONT], [-44, VIEW_FRONT],
      [46, VIEW_LEFT], [90, VIEW_LEFT], [134, VIEW_LEFT],
      [136, VIEW_BACK], [180, VIEW_BACK], [-180, VIEW_BACK], [-136, VIEW_BACK], [225 + 90, VIEW_FRONT],
      [-46, VIEW_RIGHT], [-90, VIEW_RIGHT], [270, VIEW_RIGHT], [-134, VIEW_RIGHT],
    ];
    for (const [a, v] of cases) expect(chooseView(a, -1), `angle ${a}`).toBe(v);
  });

  it('holds the previous view 10 degrees past each boundary', () => {
    const h = VIEW_HYSTERESIS_DEG;
    for (let v = 0; v < 4; v++) {
      const centre = v * 90;
      for (const side of [-1, 1]) {
        const edge = centre + side * 45;
        // Just past the boundary, but within the hysteresis: stay.
        expect(chooseView(edge + side * (h - 1), v), `view ${v} side ${side}`).toBe(v);
        // Beyond the hysteresis: switch to the neighbour.
        const next = (v + side + 4) % 4;
        expect(chooseView(edge + side * (h + 1), v), `view ${v} side ${side} beyond`).toBe(next);
        // Coming back from the neighbour, it needs to pass the boundary by 10 degrees too.
        expect(chooseView(edge - side * (h - 1), next)).toBe(next);
        expect(chooseView(edge - side * (h + 1), next)).toBe(v);
      }
    }
  });

  it('keeps the last view when looking straight down', () => {
    for (let v = 0; v < 4; v++) for (const a of [0, 90, 180, 270, 33]) expect(chooseView(a, v, true)).toBe(v);
    // With no last view yet, it still picks one from the angle.
    expect(chooseView(180, -1, true)).toBe(VIEW_BACK);
  });

  it('wraps angles', () => {
    expect(wrapDeg(190)).toBe(-170);
    expect(wrapDeg(-190)).toBe(170);
    expect(wrapDeg(720)).toBe(0);
  });
});
