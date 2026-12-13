// Stage 11g (M): the Modelled Lodge's geometry, on the CPU.
// - it fits its 3×3 footprint; eaves about 2.0 wide, about 1.7 tall to the feather tips;
// - the door opening is one Kin tall (0.6 steps, within 2%) and 0.36 wide, on the line to the sim's door node;
// - every part touches a part it rests on (gap under 0.01 steps);
// - nothing sits above the feather tips;
// - the lowest skirt's ragged edge clears the door top;
// - the same seed builds the same buffers, another seed different ones;
// - solid normals point outwards (a sanity check on the kit's winding).

import { describe, expect, it } from 'vitest';
import { buildLodge, DOOR_NODE, KIN_H, LODGE, type LodgeModel } from '../../src/client/model/lodge';
import { doorNodeOf } from '../../src/client/model/building';
// 11h(F): the shared checks (the touch test's algorithm moved there).
import { aboveTop, checkBuilding, doorProblems, hashModel, partMesh, untouchedParts } from './modelChecks';
import { doorPoint, buildingTypeOf, BUILDING_TYPES } from '../../src/sim/buildings';
import { KIN_HEIGHT_MILLI } from '../../src/sim/entities';

const model = buildLodge(1);
const geos = (m: LodgeModel) => [m.solid, m.feathers, m.cloth];

describe('stage 11g: the Modelled Lodge', () => {
  it('fits its 3×3 footprint, about 2.0 wide at the eaves and 1.7 tall', () => {
    const t = BUILDING_TYPES[buildingTypeOf('lodge')]!;
    expect(model.size.footprint).toEqual([t.width, t.depth]);
    const halfW = t.width / 2, halfD = t.depth / 2;
    for (const g of geos(model)) {
      g.computeBoundingBox();
      const bb = g.boundingBox!;
      expect(bb.min.x).toBeGreaterThan(-halfW);
      expect(bb.max.x).toBeLessThan(halfW);
      expect(bb.min.z).toBeGreaterThan(-halfD);
      expect(bb.max.z).toBeLessThan(halfD);
      expect(bb.min.y).toBeGreaterThan(-0.1);
    }
    expect(model.size.eaves).toBeGreaterThan(1.9);
    expect(model.size.eaves).toBeLessThan(2.2);
    expect(model.size.height).toBeGreaterThan(1.6);
    expect(model.size.height).toBeLessThan(1.8);
  });

  it('has a door one Kin tall and 0.36 wide, facing the sim door node', () => {
    expect(KIN_H).toBe(KIN_HEIGHT_MILLI / 1000);
    expect(Math.abs(model.anchors.doorTop - 0.6) / 0.6).toBeLessThan(0.02);
    expect(model.anchors.doorWidth).toBeCloseTo(LODGE.door.width, 3);
    // The sim's door node for a facing-0 lodge at (0, 0): straight ahead of the centre.
    const [di, dj] = doorPoint(0, 0, buildingTypeOf('lodge'), 0);
    expect(DOOR_NODE).toEqual([-dj, 0, di]);
    expect(model.anchors.doorNode).toEqual(DOOR_NODE);
    // 11h(F): the generic door check and door node (the same for a 3-wide type).
    expect(doorNodeOf('lodge')).toEqual(DOOR_NODE.map((v) => v + 0));
    expect(doorProblems(model, doorNodeOf('lodge'))).toEqual([]);
    // The opening's centre is on the line from the centre to the door node, in front.
    expect(model.anchors.door[0]).toBeCloseTo(DOOR_NODE[0], 6);
    expect(model.anchors.door[2]).toBeGreaterThan(0);
    // Measured from the geometry: the posts' inner faces and the lintel's underside.
    const P = (n: string) => model.parts.find((p) => p.name === n)!;
    const inner = P('doorPostR').min[0] - P('doorPostL').max[0];
    // Rope wraps stick out of the posts a little; the bare posts' faces are the opening.
    expect(inner).toBeLessThanOrEqual(LODGE.door.width + 1e-6);
    expect(inner).toBeGreaterThan(LODGE.door.width * 0.85);
    expect(Math.abs(P('lintel').min[1] - 0.6)).toBeLessThan(0.012);
    // Nothing solid inside the opening (a Kin walks in): no logs or stones in front between the posts.
    for (const p of model.parts) {
      if (!['log', 'stone'].includes(p.kind)) continue;
      const blocks = p.max[2] > 0.5 && p.min[0] < LODGE.door.width / 2 - 0.01 && p.max[0] > -LODGE.door.width / 2 + 0.01 && p.min[1] < 0.55;
      expect(blocks, p.name).toBe(false);
    }
  });

  it('every part touches a part it rests on', () => {
    expect(untouchedParts(model)).toEqual([]);
  });

  it('has nothing above the feather tips and the eave clears the door', () => {
    expect(model.anchors.top).toBe(model.anchors.featherTop);
    expect(aboveTop(model)).toEqual([]);
    // The lowest skirt (and its fringe) over the door stays above the opening's top.
    const sk = model.parts.findIndex((p) => p.name === 'skirt0');
    const { verts } = partMesh(model, sk);
    const overDoor = verts.filter((v) => v[2]! > 0.5 && Math.abs(v[0]!) < LODGE.door.width / 2 + 0.05);
    expect(overDoor.length).toBeGreaterThan(0);
    expect(Math.min(...overDoor.map((v) => v[1]!))).toBeGreaterThanOrEqual(model.anchors.doorTop);
  });

  it('assembles in order: stones, walls, door, roof, crown, lantern', () => {
    const ord = (kind: string) => model.parts.filter((p) => p.kind === kind).map((p) => p.order);
    expect(Math.max(...ord('stone'))).toBeLessThan(Math.min(...ord('log')));
    expect(Math.max(...ord('log'))).toBeLessThan(Math.min(...ord('post')));
    expect(Math.max(...ord('post'))).toBeLessThan(Math.min(...ord('skirt')));
    expect(Math.max(...ord('skirt'))).toBeLessThan(Math.min(...ord('feather')));
    expect(Math.max(...ord('lantern'))).toBe(1);
    for (const g of geos(model)) {
      const o = g.getAttribute('aOrder').array as Float32Array;
      for (const v of o) { expect(v).toBeGreaterThanOrEqual(0); expect(v).toBeLessThanOrEqual(1); }
      expect(g.getAttribute('aPart').count).toBe(g.getAttribute('position').count);
    }
  });

  it('is built the same way from the same seed', () => {
    const a = buildLodge(1), b = buildLodge(1), c = buildLodge(2);
    expect(hashModel(a)).toEqual(hashModel(b));
    expect(hashModel(a)).not.toEqual(hashModel(c));
  });

  it('has outward normals on its logs and bands', () => {
    const g = model.solid;
    const pos = g.getAttribute('position').array as Float32Array;
    const nrm = g.getAttribute('normal').array as Float32Array;
    const part = g.getAttribute('aPart').array as Float32Array;
    const count: Record<string, [number, number]> = { log: [0, 0], band: [0, 0] };
    for (let i = 0; i < part.length; i++) {
      const p = model.parts[part[i]!]!;
      if (!(p.kind in count)) continue;
      const cx = p.kind === 'log' ? (p.min[0] + p.max[0]) / 2 : 0, cz = p.kind === 'log' ? (p.min[2] + p.max[2]) / 2 : 0;
      const d = (pos[i * 3]! - cx) * nrm[i * 3]! + (pos[i * 3 + 2]! - cz) * nrm[i * 3 + 2]!;
      count[p.kind]![d >= 0 ? 0 : 1]++;
    }
    for (const [k, [good, bad]] of Object.entries(count)) expect(bad / (good + bad), k).toBeLessThan(0.05);
  });
});

// 11h(F): the standard checks every modelled building runs.
checkBuilding('lodge', buildLodge, { doorNode: doorNodeOf('lodge') });
