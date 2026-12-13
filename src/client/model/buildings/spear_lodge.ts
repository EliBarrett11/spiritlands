// Stage 11h (B1): the War Lodge (4×2), built from the kit (kit.ts).
//
// The reference is Elliott's v6 sheet art/raw/v6/spear_lodge_4v.png: three
// thatched log wings in a U round an open sand yard. The back wing is taller,
// with a raised gable over its door: crossed spears and a tribe banner on
// the gable, a fixed feather crest on its ridge. A low log fence with a gate
// closes the front, a torch on each side of the gate. In the yard: a target
// on its stand, a practice dummy and a spear rack. Windows glow in the wings.
//
// The sim's door node is (-0.5, 1.5): one step in front of the fence, half a
// step left of centre (a 4-wide footprint). The door the game uses is the
// back wing's door ("the back door"), so it sits on the node's line at
// x = -0.5, as do the gate and the gable; the wings stay symmetric about the
// footprint centre. The yard is shallow so the back wing's front (and its
// door) is just in front of the centre line (z > 0, the node's side).
//
// Sized from the door (one Kin, 0.6). Sizes and decisions: docs/notes/stage-11h-b1.md.

import { DOOR_H, doorNodeOf, footprintOf, partsOf, topOf, type BuildingModel } from '../building';
import {
  GeoBuilder, MODE_STRIP, add, beam, box, clothQuad, decalQuad, featherFan, gableEnd, gemKnob, glowDisc, hipRoof, lathe, lerp3,
  mul, norm, orientedSurface, post, rng, ropeWrap, tube, type Rand, type V3,
} from '../kit';

const NODE = doorNodeOf('spear_lodge');

/** The War Lodge's sizes (steps). */
export const SPEAR = {
  outer: { x: 1.88, zBack: -0.86 },
  backWing: { zFront: 0.04, wallH: 0.72, eaveY: 0.7, ridgeY: 1.1, eaveX: 1.93, eaveZ0: -0.93, eaveZ1: 0.15, hipX: 1.5 },
  sideWing: { xIn: 1.3, zFront: 0.74, wallH: 0.58, eaveY: 0.56, ridgeY: 0.93, eaveX0: 1.22, eaveZ1: 0.86, hipZ: 0.5 },
  wallT: 0.06,
  door: { x: NODE[0], height: DOOR_H, width: 0.36, postR: 0.05, lintelR: 0.04, postZ: 0.16 },
  gable: { halfW: 0.36, eaveY: 0.86, ridgeY: 1.3, zFront: 0.22 },
  fence: { z: 0.86, h: 0.32, postR: 0.032, gateHalf: 0.23 },
  torch: { dx: 0.36, h: 0.56, r: 0.04 },
} as const;

export function buildSpearLodge(seed: number): BuildingModel {
  const r: Rand = rng(seed * 7919 + 227);
  const b = new GeoBuilder();
  const S = SPEAR, D = S.door, T = S.wallT, O = S.outer, BW = S.backWing, SW = S.sideWing;
  const dx0 = D.x - D.width / 2, dx1 = D.x + D.width / 2;

  // --- Footing: the sand yard
  b.begin('yard', 'floor', 0, 1, ['ground']);
  box(b, [-SW.xIn, -0.02, BW.zFront], [SW.xIn, 0.012, S.fence.z + 0.035], 'sand');

  // --- Walls (logs): the back wing, the two side wings; a dark room behind the door
  const walls: string[] = [];
  const wall = (name: string, min: V3, max: V3, order: number) => {
    b.begin(name, 'wall', order, 2, ['ground']);
    box(b, min, max, 'logs');
    walls.push(name);
  };
  wall('wallBack', [-O.x, 0, O.zBack], [O.x, BW.wallH, O.zBack + T], 0.08);
  wall('wallLeftBack', [-O.x, 0, O.zBack], [-O.x + T, BW.wallH, BW.zFront], 0.1);
  wall('wallRightBack', [O.x - T, 0, O.zBack], [O.x, BW.wallH, BW.zFront], 0.12);
  wall('wallFrontL', [-SW.xIn, 0, BW.zFront - T], [dx0 - D.postR, BW.wallH, BW.zFront], 0.14);
  wall('wallFrontR', [dx1 + D.postR, 0, BW.zFront - T], [SW.xIn, BW.wallH, BW.zFront], 0.16);
  wall('wallLeftOut', [-O.x, 0, BW.zFront - T], [-O.x + T, SW.wallH, SW.zFront], 0.18);
  wall('wallRightOut', [O.x - T, 0, BW.zFront - T], [O.x, SW.wallH, SW.zFront], 0.2);
  wall('wallLeftIn', [-SW.xIn, 0, BW.zFront - T], [-SW.xIn + T, SW.wallH, SW.zFront], 0.22);
  wall('wallRightIn', [SW.xIn - T, 0, BW.zFront - T], [SW.xIn, SW.wallH, SW.zFront], 0.24);
  wall('wallLeftFront', [-O.x, 0, SW.zFront - T], [-SW.xIn, SW.wallH, SW.zFront], 0.26);
  wall('wallRightFront', [SW.xIn, 0, SW.zFront - T], [O.x, SW.wallH, SW.zFront], 0.28);
  b.begin('inside', 'inside', 0.3, 2, ['ground']);
  box(b, [-SW.xIn + 0.02, 0, O.zBack + T + 0.01], [SW.xIn - 0.02, BW.wallH - 0.02, BW.zFront - T - 0.01], 'dark');

  // Corner posts (bark, rope wraps) at the outer corners and the wings' ends.
  const cornerAt: [number, number, number][] = [
    [-O.x, O.zBack, BW.wallH], [O.x, O.zBack, BW.wallH], [-O.x, SW.zFront, SW.wallH], [O.x, SW.zFront, SW.wallH],
    [-SW.xIn, SW.zFront, SW.wallH], [SW.xIn, SW.zFront, SW.wallH], [-SW.xIn, BW.zFront, BW.wallH], [SW.xIn, BW.zFront, BW.wallH],
  ];
  cornerAt.forEach(([x, z, h], k) => {
    const inset = 0.045;
    const cx = x - Math.sign(x) * inset * 0.4, cz = z - Math.sign(z || 1) * inset * 0.4;
    b.begin(`post${k}`, 'post', 0.31 + k * 0.006, 3, ['ground']);
    post(b, [cx, 0, cz], [cx, h + 0.02, cz], 0.05, { ropes: [0.18, 0.82] });
  });

  // Blue bands low on the outer walls (tribe coloured).
  const wallBand = (name: string, a: V3, c: V3, out: V3, order: number, on: string) => {
    b.begin(name, 'band', order, 4, [on]);
    const y0 = 0.12, y1 = 0.19, L = Math.hypot(c[0] - a[0], c[2] - a[2]);
    orientedSurface(b, 8, 1, (u, v) => add([a[0] + (c[0] - a[0]) * u, y1 + (y0 - y1) * v, a[2] + (c[2] - a[2]) * u], mul(out, 0.004)),
      (u, v) => [(u * L) / (y1 - y0), v], out, { slot: 'band_blue', mode: MODE_STRIP });
  };
  wallBand('bandBack', [O.x - 0.06, 0, O.zBack], [-O.x + 0.06, 0, O.zBack], [0, 0, -1], 0.33, 'wallBack');
  wallBand('bandLeft', [-O.x, 0, O.zBack + 0.06], [-O.x, 0, SW.zFront - 0.06], [-1, 0, 0], 0.34, 'wallLeftBack');
  wallBand('bandRight', [O.x, 0, SW.zFront - 0.06], [O.x, 0, O.zBack + 0.06], [1, 0, 0], 0.35, 'wallRightBack');
  wallBand('bandLeftFront', [-O.x + 0.06, 0, SW.zFront], [-SW.xIn - 0.06, 0, SW.zFront], [0, 0, 1], 0.36, 'wallLeftFront');
  wallBand('bandRightFront', [SW.xIn + 0.06, 0, SW.zFront], [O.x - 0.06, 0, SW.zFront], [0, 0, 1], 0.37, 'wallRightFront');

  // --- The front fence with its gate (on the door's line) and two torches
  const F = S.fence;
  const gx0 = D.x - F.gateHalf, gx1 = D.x + F.gateHalf;
  const fenceXs: number[] = [];
  for (let x = -SW.xIn + 0.05; x <= SW.xIn - 0.05 + 1e-6; x += (2 * SW.xIn - 0.1) / 9) fenceXs.push(x);
  const runs: [number, number][] = [[-SW.xIn + 0.05, gx0], [gx1, SW.xIn - 0.05]];
  runs.forEach(([x0, x1], k) => {
    b.begin(`fence${k}`, 'fence', 0.38 + k * 0.02, 5, ['ground', 'yard']);
    const xs = [x0, ...fenceXs.filter((x) => x > x0 + 0.08 && x < x1 - 0.08), x1];
    for (const x of xs) post(b, [x, 0, F.z], [x, F.h + r() * 0.03, F.z], F.postR, { caps: true });
    for (const y of [0.12, 0.25]) beam(b, [x0, y, F.z + F.postR * 0.9], [x1, y, F.z + F.postR * 0.9], 0.02);
    for (const x of [x0, x1]) ropeWrap(b, [x, 0.25, F.z], [0, 1, 0], F.postR * 1.25, 0.05);
  });
  // The gate: two leaves standing open inward (the way to the back door is clear).
  for (const [k, sx] of [[0, -1], [1, 1]] as const) {
    b.begin(`gate${k}`, 'gate', 0.42 + k * 0.01, 5, [`fence${k}`]);
    const hinge: V3 = [sx < 0 ? gx0 : gx1, 0, F.z];
    const ang = (sx < 0 ? -1 : 1) * 1.15; // swung in toward the yard
    const dir: V3 = [-sx * Math.cos(ang * sx), 0, -Math.abs(Math.sin(ang))];
    const w = F.gateHalf - 0.03;
    const end = add(hinge, mul(norm(dir), w));
    for (const y of [0.08, 0.24]) beam(b, add(hinge, [0, y, 0]), add(end, [0, y, 0]), 0.017);
    post(b, add(end, [0, 0.03, 0]), add(end, [0, 0.29, 0]), 0.022, { caps: true });
    post(b, lerp3(hinge, end, 0.5), add(lerp3(hinge, end, 0.5), [0, 0.27, 0]), 0.016, { caps: true });
  }
  // Torches: posts either side of the gate, a bowl on top with glowing coals (the fire effect burns there).
  const TO = S.torch;
  const fire: V3[] = [];
  const lanterns: V3[] = [];
  for (const [k, x] of [[0, D.x - TO.dx], [1, D.x + TO.dx]] as const) {
    b.begin(`torchPost${k}`, 'post', 0.44 + k * 0.01, 5, ['ground', 'yard']);
    post(b, [x, 0, F.z], [x, TO.h, F.z], TO.r, { ropes: [0.3, 0.75] });
    b.begin(`torch${k}`, 'torch', 0.95 + k * 0.01, 13, [`torchPost${k}`]);
    lathe(b, [x, TO.h - 0.01, F.z], [[0.07, 0.07], [0.075, 0.055], [0.06, 0.02], [0.035, 0]], 10, 'rope');
    glowDisc(b, [x, TO.h + 0.05, F.z], [0, 1, 0], 0.055, 0.03);
    fire.push([x, TO.h + 0.07, F.z]);
    lanterns.push([x, TO.h + 0.07, F.z]);
  }

  // --- The back door: two posts carrying a raised gable wall, a lintel; windows in the wings
  const G = S.gable;
  const pz = D.postZ;
  for (const [k, sx] of [[0, -1], [1, 1]] as const) {
    b.begin(k === 0 ? 'doorPostL' : 'doorPostR', 'post', 0.46 + k * 0.01, 6, ['ground', 'yard']);
    const x = D.x + sx * (D.width / 2 + D.postR);
    post(b, [x, 0, pz], [x, G.eaveY + 0.04, pz], D.postR, { ropes: [0.2, 0.7] });
    // A cheek board back to the wall.
    box(b, [x - 0.012, 0.0, BW.zFront - 0.01], [x + 0.012, D.height - 0.01, pz], 'planks');
  }
  b.begin('lintel', 'beam', 0.48, 6, ['doorPostL', 'doorPostR']);
  const lz = pz + D.postR * 0.3;
  beam(b, [D.x - G.halfW, D.height + D.lintelR, lz], [D.x + G.halfW, D.height + D.lintelR, lz], D.lintelR, { ropeEnds: 0.05 });
  b.begin('gableWall', 'wall', 0.49, 6, ['lintel', 'doorPostL', 'doorPostR']);
  box(b, [D.x - G.halfW + 0.02, D.height + D.lintelR * 1.6, pz - 0.06], [D.x + G.halfW - 0.02, G.eaveY + 0.01, pz + 0.02], 'planks', { open: [] });

  const windows: V3[] = [];
  const win = (k: number, c: V3, n: V3, on: string) => {
    b.begin(`window${k}`, 'window', 0.5 + k * 0.006, 7, [on]);
    decalQuad(b, c, n, 0.2, 0.2, 'window', { lift: 0.005 });
    windows.push(add(c, mul(n, 0.01)));
  };
  const wy = 0.36;
  win(0, [0.25, wy, BW.zFront], [0, 0, 1], 'wallFrontR');
  win(1, [0.95, wy, BW.zFront], [0, 0, 1], 'wallFrontR');
  win(2, [-1.05, wy, BW.zFront], [0, 0, 1], 'wallFrontL');
  win(3, [-SW.xIn, wy - 0.04, 0.42], [1, 0, 0], 'wallLeftIn');
  win(4, [SW.xIn, wy - 0.04, 0.42], [-1, 0, 0], 'wallRightIn');
  win(5, [-0.7, wy, O.zBack], [0, 0, -1], 'wallBack');
  win(6, [0.7, wy, O.zBack], [0, 0, -1], 'wallBack');
  win(7, [-O.x, wy, -0.4], [-1, 0, 0], 'wallLeftBack');
  win(8, [O.x, wy, -0.4], [1, 0, 0], 'wallRightBack');

  // --- The yard: a target on its stand, a practice dummy, a spear rack
  b.begin('target', 'prop', 0.57, 8, ['yard']);
  const tc: V3 = [-0.95, 0.012 + 0.37 / 2, 0.5];
  decalQuad(b, tc, norm([0.35, 0, 1]), 0.33, 0.37, 'target', { lift: 0, double: true });
  b.begin('dummy', 'prop', 0.58, 8, ['yard']);
  const dc: V3 = [0.15, 0.012, 0.42];
  beam(b, add(dc, [-0.1, 0.012, 0]), add(dc, [0.1, 0.012, 0]), 0.014);
  beam(b, add(dc, [0, 0.012, -0.1]), add(dc, [0, 0.012, 0.1]), 0.014);
  tube(b, dc, add(dc, [0, 0.44, 0]), 0.022, 0.02, { slot: 'bark', seg: 7, caps: true });
  tube(b, add(dc, [0, 0.17, 0]), add(dc, [0, 0.34, 0]), 0.055, 0.05, { slot: 'woven', seg: 9, caps: true });
  tube(b, add(dc, [0, 0.36, 0]), add(dc, [0, 0.45, 0]), 0.04, 0.036, { slot: 'woven', seg: 9, caps: true });
  beam(b, add(dc, [-0.13, 0.3, 0]), add(dc, [0.13, 0.3, 0]), 0.016);
  for (const y of [0.2, 0.31]) ropeWrap(b, add(dc, [0, y, 0]), [0, 1, 0], 0.06, 0.025);
  ropeWrap(b, add(dc, [0, 0.4, 0]), [0, 1, 0], 0.045, 0.02);
  b.begin('spearRack', 'prop', 0.59, 8, ['yard']);
  const rc: V3 = [0.85, 0.012, 0.32];
  for (const sx of [-1, 1]) {
    const x = rc[0] + sx * 0.17;
    beam(b, [x, rc[1], rc[2] - 0.07], [x, 0.3, rc[2]], 0.014);
    beam(b, [x, rc[1], rc[2] + 0.07], [x, 0.3, rc[2]], 0.014);
  }
  beam(b, [rc[0] - 0.2, 0.28, rc[2]], [rc[0] + 0.2, 0.28, rc[2]], 0.013);
  for (let k = 0; k < 4; k++) {
    const x = rc[0] - 0.12 + k * 0.08;
    const foot: V3 = [x, rc[1], rc[2] + 0.07], tip: V3 = [x + 0.005, 0.56, rc[2] - 0.025];
    tube(b, foot, tip, 0.008, 0.008, { slot: 'bark', seg: 5 });
    tube(b, tip, add(tip, [0.001, 0.07, -0.006]), 0.016, 0.001, { slot: 'stones', seg: 5 });
  }

  // --- Roofs, one piece at a time: the back wing, the side wings, the raised gable
  const backRoof = {
    x0: -BW.eaveX, x1: BW.eaveX, z0: BW.eaveZ0, z1: BW.eaveZ1, yEdge: BW.eaveY,
    tx0: -BW.hipX, tx1: BW.hipX, tz0: (BW.eaveZ0 + BW.eaveZ1) / 2, tz1: (BW.eaveZ0 + BW.eaveZ1) / 2, yTop: BW.ridgeY,
    inner: [-O.x + T, O.x - T, O.zBack + T, BW.zFront - T] as [number, number, number, number], innerY: BW.wallH - 0.02,
    rag: 0.025, fringe: 0.04,
  };
  const backWalls = ['wallBack', 'wallLeftBack', 'wallRightBack', 'wallFrontL', 'wallFrontR'];
  b.begin('roofBack', 'roof', 0.62, 9, backWalls);
  hipRoof(b, r, backRoof);
  const sideNames: string[] = [];
  for (const [k, sx] of [[0, -1], [1, 1]] as const) {
    const nm = k === 0 ? 'roofLeft' : 'roofRight';
    sideNames.push(nm);
    const xa = sx * SW.eaveX0, xb = sx * BW.eaveX;
    const xc = sx * ((Math.abs(SW.eaveX0) + BW.eaveX) / 2);
    b.begin(nm, 'roof', 0.66 + k * 0.04, 10 + k, sx < 0 ? ['wallLeftOut', 'wallLeftIn', 'wallLeftFront', 'roofBack'] : ['wallRightOut', 'wallRightIn', 'wallRightFront', 'roofBack']);
    hipRoof(b, r, {
      x0: Math.min(xa, xb), x1: Math.max(xa, xb), z0: -0.25, z1: SW.eaveZ1, yEdge: SW.eaveY,
      tx0: xc, tx1: xc, tz0: -0.25, tz1: SW.hipZ, yTop: SW.ridgeY,
      inner: [Math.min(sx * (O.x - T), sx * (SW.xIn - T)), Math.max(sx * (O.x - T), sx * (SW.xIn - T)), BW.zFront, SW.zFront - T], innerY: SW.wallH - 0.02,
      rag: 0.025, fringe: 0.04, skip: ['back'],
    });
  }
  // The raised gable over the door: a ridge along z from the main ridge to the front, its front end upright.
  b.begin('roofGable', 'roof', 0.76, 12, ['roofBack', 'gableWall']);
  const gz0 = backRoof.tz0;
  hipRoof(b, r, {
    x0: D.x - G.halfW - 0.06, x1: D.x + G.halfW + 0.06, z0: gz0, z1: G.zFront, yEdge: G.eaveY,
    // The back end is a hip into the main roof (no open gable at the back).
    tx0: D.x, tx1: D.x, tz0: gz0 + 0.24, tz1: G.zFront, yTop: G.ridgeY,
    inner: [D.x - G.halfW + 0.02, D.x + G.halfW - 0.02, gz0, pz + 0.02], innerY: G.eaveY - 0.005,
    rag: 0.02, fringe: 0.035,
  });
  b.begin('gableEnd', 'wall', 0.78, 12, ['roofGable', 'gableWall']);
  gableEnd(b, [D.x - G.halfW - 0.02, G.eaveY, G.zFront - 0.015], [D.x + G.halfW + 0.02, G.eaveY, G.zFront - 0.015], [D.x, G.ridgeY - 0.02, G.zFront - 0.015], [0, 0, 1], 'planks');

  // Blue bands along the wings' yard-side slopes (tribe coloured), as painted.
  const slopeStrip = (name: string, e0: V3, e1: V3, t0: V3, t1: V3, order: number, on: string[], up: V3) => {
    b.begin(name, 'band', order, 13, on);
    const v0 = 0.42, v1 = 0.62;
    const at = (u: number, v: number): V3 => {
      const vv = v0 + (v1 - v0) * v;
      return add(lerp3(lerp3(t0, t1, u), lerp3(e0, e1, u), vv), mul(up, 0.007));
    };
    const L = Math.hypot(e1[0] - e0[0], e1[2] - e0[2]);
    orientedSurface(b, 10, 1, at, (u, v) => [(u * L * 0.8) / 0.08, v], up, { slot: 'band_blue', mode: MODE_STRIP });
  };
  {
    const zt = backRoof.tz0;
    // The back roof's front face rises (rise) over a run toward +z: its outward normal is (0, run, rise).
    const out = norm([0, BW.eaveZ1 - zt, BW.ridgeY - BW.eaveY]);
    slopeStrip('roofBandBack', [D.x + G.halfW + 0.12, BW.eaveY, BW.eaveZ1], [BW.hipX, BW.eaveY, BW.eaveZ1], [D.x + G.halfW + 0.12, BW.ridgeY, zt], [BW.hipX, BW.ridgeY, zt], 0.8, ['roofBack'], out);
    slopeStrip('roofBandBackL', [-BW.hipX, BW.eaveY, BW.eaveZ1], [D.x - G.halfW - 0.12, BW.eaveY, BW.eaveZ1], [-BW.hipX, BW.ridgeY, zt], [D.x - G.halfW - 0.12, BW.ridgeY, zt], 0.81, ['roofBack'], out);
  }
  for (const [k, sx] of [[0, -1], [1, 1]] as const) {
    const xIn = sx * SW.eaveX0, xr = sx * ((Math.abs(SW.eaveX0) + BW.eaveX) / 2);
    const rise = SW.ridgeY - SW.eaveY, run = Math.abs(xr - xIn);
    const nn = norm([-sx * rise, run, 0]);
    slopeStrip(`roofBandSide${k}`, [xIn, SW.eaveY, SW.hipZ], [xIn, SW.eaveY, BW.eaveZ1 + 0.02], [xr, SW.ridgeY, SW.hipZ], [xr, SW.ridgeY, BW.eaveZ1 + 0.02], 0.82 + k * 0.01, [sideNames[k]!], nn);
  }

  // --- Over the back door: crossed spears on the gable, the tribe banner below them; the feather crest
  b.begin('spears', 'decal', 0.84, 14, ['gableEnd', 'roofGable']);
  decalQuad(b, [D.x, G.eaveY + 0.17, G.zFront - 0.015], [0, 0, 1], 0.42, 0.45, 'crossed_spears', { lift: 0.008 });
  b.begin('doorBanner', 'cloth', 0.86, 14, ['gableWall'], 'cloth');
  clothQuad(b, [D.x, G.eaveY - 0.01, pz + 0.024], [0, 0, 1], 0.2, 0.28, 'banner_tall', { belly: 0.006 });
  b.begin('crestKnot', 'crown', 0.9, 15, ['roofGable']);
  const crestZ = G.zFront - 0.12;
  const knot: V3 = [D.x, G.ridgeY - 0.03, crestZ];
  tube(b, knot, add(knot, [0, 0.07, 0]), 0.06, 0.055, { slot: 'rope', seg: 12, caps: true });
  gemKnob(b, [D.x, knot[1] + 0.045, crestZ + 0.05], 0.025, { squash: 0.9 });
  featherFan(b, r, {
    centre: add(knot, [0, 0.05, 0]), rootRadius: 0.04, count: 11, length: 0.38, width: 0.11, spread: 0.62,
    order0: 0.92, order1: 1, group: 16, on: ['crestKnot'], frontAngle: 0.2,
  });

  // --- Parts, anchors
  const parts = partsOf(b.parts);
  const top = topOf(parts);
  let eaves = 0;
  for (const p of parts) if (p.kind === 'roof') eaves = Math.max(eaves, p.max[0] - p.min[0]);
  return {
    solid: b.geometry('solid'),
    feathers: b.geometry('feathers'),
    cloth: b.geometry('cloth'),
    parts,
    anchors: {
      door: [D.x, 0, pz + D.postR],
      doorTop: D.height,
      doorNode: NODE,
      doorWidth: D.width,
      lanterns,
      windows,
      smoke: [],
      fire,
      top,
      extra: { gate: [D.x, 0, F.z], yard: [0, 0, 0.45] },
    },
    size: { eaves, height: top, footprint: footprintOf('spear_lodge') },
  };
}
