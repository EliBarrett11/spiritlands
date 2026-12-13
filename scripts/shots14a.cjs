// Stage 14a: the before and after screenshots (settlements, placement, training,
// canoes and balloons). One script for both sets: the scenes are staged with the
// sim's own functions round tribe 0's home (scripts/stage.cjs: a paused game,
// never unpaused, ticks stepped by hand), spots are found by search, not by
// coordinates, so the same scenes come out on the before and after builds.
// SwiftShader, 1280x800 at deviceScaleFactor 2, JPEG quality 90.
//
//   npx vite --port 5281 &
//   PORT=5281 node scripts/shots14a.cjs docs/screenshots/stage-14a/before
//   PORT=5281 node scripts/shots14a.cjs docs/screenshots/stage-14a/after
//   PORT=5281 node scripts/shots14a.cjs <outdir> canoe-close balloon-close   (just some)
//
// SEED (default 42) picks the map; EXTRA is appended to every game URL.
//
// Scenes (the before set is the first six; the rest are taken when what they
// show exists in the build, else skipped with a note):
//   settlement-close     home settlement at the default camera (zoom 55, its own pitch)
//   build-lodge-ghost    the Build menu open with a Lodge ghost on a free spot
//   dock-ghost           the Build menu with a Dock ghost on the nearest coast
//   training-line        a Shieldbearer lodge with a line of Kin waiting to train
//   canoe-close          a canoe with passengers on the water, close up
//   balloon-close        a balloon with passengers in the air, close up
//   paths-default, paths-close
//                        a settlement of ~8 finished buildings at the default camera
//                        and close up (the trodden paths, once they exist; taken on
//                        the before build too, as the baseline)
//   land-borders-tower   [needs src/sim/territory.ts] Build mode, home and a finished
//                        Lookout Tower outpost, zoomed out to show the land borders
//   outside-land-ghost   [needs src/sim/territory.ts] a Lodge ghost outside our land
//   docks-3-coasts       [needs src/sim/placement.ts] three files, -1 -2 -3: a Dock
//                        ghost snapping on three coasts far apart
//   vehicles-model-debug [optional] two files, -canoe -balloon: ?debug=model&building=canoe
//                        and =balloon (skipped while that page has no such model)
//
// The models replace the pictures outright (no Pictures setting), so canoe-close
// and balloon-close, taken again on the after build, are the comparison.
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');
const { open, advance } = require('./stage.cjs');

const [out, ...want] = process.argv.slice(2);
const SEED = Number(process.env.SEED ?? 42);
const QUALITY = 90;
const DEFAULT_DIST = 55; // the game's start distance (game.ts START_DIST)
const DEG = Math.PI / 180;

// ---------------------------------------------------------------------------
// Page helpers (run in the page after stage.cjs's open())

/** Installs window.U: feature checks, the camera, screen points, staging bits. */
async function install(p) {
  return p.evaluate(async () => {
    const S = window.spirit, T = window.T, m = T.m;
    // A source file exists in this build (vite answers index.html for a missing one).
    const has = async (f) => {
      try { const r = await fetch('/spiritlands/' + f); return r.ok && /javascript/.test(r.headers.get('content-type') || ''); } catch { return false; }
    };
    const feat = {
      territory: await has('src/sim/territory.ts'),
      placement: await has('src/sim/placement.ts'),
    };
    const territory = feat.territory ? await import('/spiritlands/src/sim/territory.ts') : null;
    const placement = feat.placement ? await import('/spiritlands/src/sim/placement.ts') : null;
    const vehicles = await import('/spiritlands/src/sim/vehicles.ts');
    const trainline = await import('/spiritlands/src/sim/trainline.ts');
    const L = T.lodges;
    const home = m.tribes[0].homeNode;
    const player = m.tribes[0].player ?? 0;
    const unit = (u) => S.view.dirOf(T.loc(u)).clone().normalize();
    const U = {
      feat, territory, placement, vehicles, trainline, home, player,
      /** The sim's placement check for tribe 0 (the land rule applies where it exists). */
      check: (u, facing, btype) => { const g = T.loc(u); return L.checkLodgeSpot(m, g.face, g.i, g.j, facing, btype, 0); },
      /** Chord distance between two nodes in cells (about). */
      cells(a, b) {
        let cell = 0; T.graph.bfs(m.graph, a, 1, (v, d) => { if (d === 1 && !cell) cell = unit(a).distanceTo(unit(v)); return true; });
        return unit(a).distanceTo(unit(b)) / (cell || 1);
      },
      /**
       * Camera on node `u`: `dist` away, turned `heading`; `pitch` pinned in
       * degrees, or null for the game's own pitch at that zoom (the default camera).
       */
      look(u, dist, heading = 0, pitch = null) {
        T.look(u, dist, heading, pitch ?? 40);
        if (pitch === null) delete S.controls.pitchDeg; // back to GlobeCamera's own getter
      },
      /** The screen point (CSS px) over node `u`'s ground. */
      screenOf(u) {
        const d = unit(u);
        const pt = d.multiplyScalar(S.view.surfaceRadius(d));
        S.camera.updateMatrixWorld(); pt.project(S.camera);
        return { x: (pt.x * 0.5 + 0.5) * window.innerWidth, y: (-pt.y * 0.5 + 0.5) * window.innerHeight, z: pt.z };
      },
      /** Finished buildings round home: `types` in order, each at the first spot in the rings (tribe 0). */
      settle(types) {
        const at = []; const rings = [[5, 9], [7, 12], [9, 15], [12, 20]];
        for (const bt of types) {
          let r = null;
          for (const [a, z] of rings) { r = T.lodge(0, home, a, z, bt, [0, 1, 2, 3]); if (r) break; }
          if (r) at.push(r);
        }
        return at;
      },
      kin(n, from = home, a = 3, z = 9, step = 6) {
        const ks = [];
        for (const v of T.open(from, a, z).filter((_, k) => k % step === 0).slice(0, n)) ks.push(T.spawn(0, v, T.ent.ROLE_KIN));
        return ks;
      },
      /** A dry node `a`..`z` steps from `from` where a `btype` fits (some facing, land rule included), nearest first. */
      spotFor(btype, from, a, z, facings = [0, 1, 2, 3], pred = () => true) {
        for (const list of [T.clear(from, a, z), T.open(from, a, z)]) {
          for (const u of list) {
            if (!pred(u)) continue;
            for (const f of facings) if (U.check(u, f, btype) === L.SPOT_OK) return { node: u, facing: f };
          }
        }
        return null;
      },
    };
    window.U = U;
    // The fps counter (its badge changed since stage.cjs's hider was written).
    for (const el of document.querySelectorAll('body *')) {
      const t = el.textContent.trim();
      if (/^fps\s*\d+/.test(t) && t.length < 16) el.style.visibility = 'hidden';
    }
    T.quiet();
    for (const a of S.rivalAIs || []) if (a.ai) a.ai.think = () => [];
    return feat;
  });
}

async function ready(p) {
  await p.waitForFunction(() => window.spirit.models && window.spirit.models.view.ready, null, { timeout: 180000 });
}

/** A new game page, staged helpers installed; returns [page, features]. */
async function game(b, extra = '') {
  const p = await open(b, 2, SEED, extra + (process.env.EXTRA ?? ''));
  await ready(p);
  const feat = await install(p);
  return [p, feat];
}

/** Opens the Build tool on `building` and puts the pointer over node `u` (window.U.target); `facing` turns the ghost to it. */
async function pointAt(p, building, facing = null) {
  await p.evaluate((bld) => { window.spirit.build.turns = 0; window.spirit.build.set(bld); }, building);
  await p.waitForTimeout(800);
  const pt = await p.evaluate(() => window.U.screenOf(window.U.target));
  await p.mouse.move(pt.x - 6, pt.y - 6);
  await p.mouse.move(pt.x, pt.y);
  await p.waitForTimeout(2500);
  const r = await p.evaluate((want) => {
    const S = window.spirit, U = window.U, T = window.T;
    const b = S.build; const g = T.loc(U.target);
    // Turn the ghost to the wanted facing (V turns), where the old build tool's facing() exists and nothing snaps it.
    if (want !== null && !U.feat.placement && b.hover && typeof b.facing === 'function') b.turns = (want - b.facing(T.m) + 8) & 3;
    return { want: g, hover: b.hover };
  }, facing);
  await p.waitForTimeout(1500);
  Object.assign(r, await p.evaluate(() => { const b = window.spirit.build; return { ok: b.ok, reason: b.reason, turns: b.turns }; }));
  console.log('  ghost', JSON.stringify(r));
  return r;
}

/**
 * A whole-screen black-out guard: on the before build the Dock's placement ghost
 * makes the bloom pass spread a NaN or a huge value over the frame (SwiftShader
 * at least), so the whole 3D view goes black or white. If the view's middle is
 * black (any scene), or for a Dock scene turning the bloom off changes it a lot,
 * the bloom pass stays off for this shot and a WARNING says so.
 */
async function blackGuard(p, name, suspect = false) {
  const lum = async () => {
    const png = await p.screenshot({ type: 'png', clip: { x: 200, y: 120, width: 880, height: 380 }, timeout: 180000 });
    return p.evaluate(async (b64) => {
      const img = new Image(); img.src = 'data:image/png;base64,' + b64; await img.decode();
      const c = document.createElement('canvas'); c.width = 88; c.height = 38;
      const g = c.getContext('2d'); g.drawImage(img, 0, 0, 88, 38);
      const d = g.getImageData(0, 0, 88, 38).data; let s = 0;
      for (let k = 0; k < d.length; k += 4) s += (d[k] + d[k + 1] + d[k + 2]) / 3;
      return s / (d.length / 4);
    }, png.toString('base64'));
  };
  const bloom = (on) => p.evaluate((on) => {
    const c = window.spirit.composer; const out = [];
    if (c) for (const x of c.passes) if (/Bloom/.test(x.constructor.name)) { x.enabled = on; out.push(x.constructor.name); }
    return out;
  }, on);
  const l = await lum();
  // Every scene: a black view. Dock ghost scenes (`suspect`): also a view the bloom changes a lot (it can blow out white).
  if (l >= 20 && !suspect) return;
  const names = await bloom(false);
  await p.waitForTimeout(2500);
  const l2 = await lum();
  if (l >= 20 && Math.abs(l2 - l) < 25) { await bloom(true); await p.waitForTimeout(2500); return; }
  console.log(`  WARNING ${name}: the 3D view was broken by the bloom (mean ${l.toFixed(1)}, ${l2.toFixed(1)} without); turned off ${names.join(', ') || 'nothing'} for this shot`);
}

// ---------------------------------------------------------------------------
// Scenes. Each is async (b) => page (to shoot) or null (skipped), or for a
// group, an object { name: page|null }.

const SCENES = {};
const AFTER_ONLY = new Set(['land-borders-tower', 'outside-land-ghost', 'docks-3-coasts', 'vehicles-model-debug']);

// The home settlement at the default camera: Lodges, a Shieldbearer lodge, a tower and a campfire round the circle, some Kin.
SCENES['settlement-close'] = async (b) => {
  const [p] = await game(b);
  const r = await p.evaluate(() => {
    const U = window.U, T = window.T;
    const at = U.settle([0, 0, 1, 0, 5, 6]);
    U.kin(10);
    T.at = at.map((l) => l.node);
    return at.length;
  });
  console.log('  buildings', r);
  await advance(p, 40);
  await p.evaluate(() => { const U = window.U, T = window.T; U.look(T.frameOn([U.home, ...T.at], 0, 0, 0.12), 55, 0, null); T.sun(0.95); });
  return p;
};

/** A settlement, the default camera, then the Build tool over a spot found by `find` (source, returns {node, facing}). */
async function ghostScene(b, building, find, dist = DEFAULT_DIST, heading = 0, alone = false) {
  const [p] = await game(b);
  const ok = await p.evaluate(([src, d, h, al]) => {
    const U = window.U, T = window.T;
    U.settle([0, 0, 1]);
    U.kin(8);
    const s = (0, eval)(src)(U, T);
    if (!s) return null;
    U.target = s.node; U.targetFacing = s.facing;
    // (alone: just the spot, a little up the screen, clear of the Build menu.)
    U.look(al ? T.frameOn([s.node], h, -3) : T.frameOn([U.home, s.node], h, 0, 0.12), d, h, null);
    T.sun(0.95);
    return { facing: s.facing, loc: T.loc(s.node) };
  }, [find, dist, heading, alone]);
  if (!ok) { console.log('  no spot found'); return p; }
  await advance(p, 20);
  await pointAt(p, building, ok.facing);
  return p;
}

// A free Lodge spot 6..14 steps from home.
SCENES['build-lodge-ghost'] = (b) => ghostScene(b, 'lodge', '(U) => U.spotFor(0, U.home, 6, 14, [0])');

// The nearest coast where a Dock fits (or, with snapping, where the hovered shore snaps to one).
const DOCK_SPOT = `(U, T) => {
  const L = T.lodges, m = T.m;
  // Shore points: dry, with water within 2 steps.
  const shore = (u) => { let w = false; T.graph.bfs(m.graph, u, 2, (v) => { if (m.heights[m.graph.g0[v]] <= 0) w = true; return !w; }); return w; };
  return U.spotFor(7, U.home, 3, 24, [0, 1, 2, 3], shore);
}`;
SCENES['dock-ghost'] = (b) => ghostScene(b, 'dock', DOCK_SPOT, 36, 0, true);

// A Shieldbearer lodge with a line of Kin (QueueTrain, the sim's own order).
SCENES['training-line'] = async (b) => {
  const [p] = await game(b);
  const ok = await p.evaluate(() => {
    const U = window.U, T = window.T, m = T.m;
    U.settle([0]);
    let L = null;
    for (const [a, z] of [[6, 12], [8, 16], [10, 22]]) { L = T.lodge(0, U.home, a, z, 1, [0, 1, 2, 3]); if (L) break; }
    if (!L) return false;
    T.L = L;
    const ks = U.kin(8, L.node, 4, 9, 3);
    const n = U.trainline.orderQueueTrain(m, U.player, ks.map((k) => k.id), L.id);
    T.line = ks.map((k) => k.id);
    return { sent: ks.length, queued: n, lodge: L.id };
  });
  console.log('  line', JSON.stringify(ok));
  if (!ok) return p;
  for (let t = 0; t < 900; t += 60) {
    await advance(p, 60);
    const q = await p.evaluate(() => { const T = window.T; return T.L.line ? T.L.line.length : -1; });
    const walking = await p.evaluate(() => { const T = window.T; return T.line.map((id) => T.m.entities.byId.get(id)).filter((k) => k && !k.dead && k.state === 1).length; });
    if (t >= 120 && walking === 0) { console.log('  in line', q, 'after', t + 60, 'ticks'); break; }
  }
  await p.evaluate(() => {
    const U = window.U, T = window.T, m = T.m;
    const nodes = [...T.lodges.footprintOf(m, T.L), ...T.line.map((id) => m.entities.byId.get(id)).filter((k) => k && !k.dead).map((k) => k.node)];
    U.look(T.frameOn(nodes, 20 * Math.PI / 180, 0.3), 24, 20 * Math.PI / 180, 45);
    T.sun(0.95);
  });
  return p;
};

/**
 * A vehicle of `btype`'s lodge (7 Dock, 8 Balloon Lodge) launches one; Kin
 * board it (the sim's orderBoard) and it sets off (orderMoveVehicle) toward a
 * point `far` steps away; the camera follows it close up.
 */
async function vehicleScene(b, btype) {
  const [p] = await game(b);
  const r = await p.evaluate((bt) => {
    const U = window.U, T = window.T;
    let L = null;
    for (const [a, z] of (bt === 7 ? [[3, 12], [6, 20], [10, 30]] : [[6, 14], [4, 18], [8, 26]])) { L = T.lodge(0, U.home, a, z, bt, [0, 1, 2, 3]); if (L) break; }
    if (!L) return null;
    T.L = L; T.launch(L);
    return { lodge: L.id, node: L.node };
  }, btype);
  console.log('  lodge', JSON.stringify(r));
  if (!r) return p;
  await advance(p, 4, 1);
  const v = await p.evaluate((bt) => {
    const U = window.U, T = window.T, m = T.m;
    const kind = U.vehicles.vehicleKindOf(bt);
    const veh = m.entities.list.find((e) => e.kind === kind && !e.dead && e.tribe === 0);
    if (!veh) return null;
    T.V = veh;
    const spot = U.vehicles.boardSpot(m, veh);
    const seats = U.vehicles.seatsOf(veh);
    const ks = U.kin(seats, spot >= 0 ? spot : veh.node, 0, 4, 1);
    const sent = U.vehicles.orderBoard(m, U.player, ks.map((k) => k.id), veh.id);
    return { id: veh.id, seats, sent };
  }, btype);
  console.log('  vehicle', JSON.stringify(v));
  if (!v) return p;
  for (let t = 0; t < 400; t += 20) {
    await advance(p, 20);
    const n = await p.evaluate(() => window.T.V.passengers.length);
    if (n >= Math.min(v.sent, v.seats) && n > 0) { console.log('  aboard', n, 'after', t + 20); break; }
  }
  // Off it goes: a canoe toward open water 8..16 steps out, a balloon toward land 14..24 steps off.
  const go = await p.evaluate((bt) => {
    const U = window.U, T = window.T, m = T.m, V = T.V;
    const water = (u) => m.heights[m.graph.g0[u]] <= 0;
    const cands = [];
    T.graph.bfs(m.graph, V.node, bt === 7 ? 16 : 24, (u, d) => {
      if (d >= (bt === 7 ? 8 : 14) && (bt === 7 ? water(u) : true)) cands.push(u);
      return bt === 7 ? water(u) || d === 0 : true;
    });
    // Farthest from home among the candidates, so it heads out of the settlement.
    cands.sort((a, b2) => U.cells(U.home, b2) - U.cells(U.home, a));
    const to = cands[0];
    if (to === undefined) return null;
    const g = T.loc(to);
    return U.vehicles.orderMoveVehicle(m, U.player, V.id, g.face, g.i, g.j);
  }, btype);
  console.log('  moving', go);
  await advance(p, btype === 7 ? 40 : 60, 5);
  await p.evaluate((bt) => {
    const U = window.U, T = window.T, V = T.V;
    const h = T.headingFrom(U.home, V.node) || 0;
    // Look a little past it (a balloon's picture rises up the screen).
    U.look(T.frameOn([V.node], h, bt === 7 ? 0 : 4), bt === 7 ? 14 : 30, h, 45);
    T.sun(0.95);
  }, btype);
  return p;
}
SCENES['canoe-close'] = (b) => vehicleScene(b, 7);
SCENES['balloon-close'] = (b) => vehicleScene(b, 8);

// A settlement of 8 finished buildings (the trodden paths, where they exist), at the default camera and close up.
async function pathsScene(b, dist, pitch) {
  const [p] = await game(b);
  const r = await p.evaluate(() => {
    const U = window.U, T = window.T;
    const at = U.settle([0, 0, 0, 1, 0, 2, 5, 0]);
    U.kin(8);
    T.at = at.map((l) => l.node);
    return at.length;
  });
  console.log('  buildings', r);
  await advance(p, 40);
  await p.evaluate(([d, pi]) => { const U = window.U, T = window.T; U.look(T.frameOn([U.home, ...T.at], 0, 0, 0.12), d, 0, pi); T.sun(0.95); }, [dist, pitch]);
  return p;
}
SCENES['paths-default'] = (b) => pathsScene(b, DEFAULT_DIST, null);
SCENES['paths-close'] = (b) => pathsScene(b, 30, 50);

// [after] Build mode with the land borders: home and a finished Lookout Tower outpost, zoomed out.
SCENES['land-borders-tower'] = async (b) => {
  const [p, feat] = await game(b);
  if (!feat.territory) { console.log('  skip: no src/sim/territory.ts'); await p.close(); return null; }
  const r = await p.evaluate(() => {
    const U = window.U, T = window.T;
    U.settle([0, 0, 1, 0]);
    U.kin(8);
    // The outpost: a finished tower 20..30 steps out (no land rule for this staging).
    const tw = T.lodge(0, U.home, 20, 30, 5, [0, 1, 2, 3]);
    if (!tw) return null;
    T.tower = tw.node;
    const s = U.spotFor(0, U.home, 6, 14, [0]);
    U.target = s ? s.node : U.home;
    return { tower: T.loc(tw.node) };
  });
  console.log('  outpost', JSON.stringify(r));
  await advance(p, 20);
  if (r) await p.evaluate(() => { const U = window.U, T = window.T; U.look(T.frameOn([U.home, T.tower], 0, 0, 0.1), 95, 0, null); T.sun(0.95); });
  await pointAt(p, 'lodge');
  return p;
};

// [after] A Lodge ghost outside our land ("Outside your land"), one the snap can't rescue.
SCENES['outside-land-ghost'] = async (b) => {
  const [p, feat] = await game(b);
  if (!feat.territory) { console.log('  skip: no src/sim/territory.ts'); await p.close(); return null; }
  const r = await p.evaluate(() => {
    const U = window.U, T = window.T, m = T.m, L = T.lodges;
    U.settle([0, 0, 1]);
    U.kin(8);
    const TERR = L.SPOT_TERRITORY ?? 10;
    let node = null;
    for (const u of T.clear(U.home, 14, 26)) {
      const g = T.loc(u);
      if (L.checkLodgeSpot(m, g.face, g.i, g.j, 0, 0) !== L.SPOT_OK) continue; // fine but for the land
      if (L.checkLodgeSpot(m, g.face, g.i, g.j, 0, 0, 0) !== TERR) continue;
      if (U.placement && U.placement.snapSpot(m, 0, 0, g.face, g.i, g.j, 0).reason === L.SPOT_OK) continue;
      node = u; break;
    }
    if (node === null) return null;
    U.target = node;
    U.look(T.frameOn([U.home, node], 0, 0, 0.12), 70, 0, null);
    T.sun(0.95);
    return T.loc(node);
  });
  console.log('  outside', JSON.stringify(r));
  await advance(p, 20);
  if (r) await pointAt(p, 'lodge');
  return p;
};

// [after] Three Dock ghosts on three coasts far apart (a tower claims each first where land exists).
for (const k of [1, 2, 3]) {
  SCENES[`docks-3-coasts-${k}`] = async (b) => {
    const [p, feat] = await game(b);
    if (!feat.placement) { console.log('  skip: no src/sim/placement.ts'); await p.close(); return null; }
    const r = await p.evaluate((k) => {
      const U = window.U, T = window.T, m = T.m, L = T.lodges;
      const water = (u) => m.heights[m.graph.g0[u]] <= 0;
      const shore = (u) => { let w = false; T.graph.bfs(m.graph, u, 2, (v) => { if (water(v)) w = true; return !w; }); return w; };
      // Coasts: shore points where a Dock fits (ignoring land), each 14+ cells from those chosen before, nearest home first.
      const picked = [];
      for (const u of T.open(U.home, 3, 60)) {
        if (!shore(u) || picked.some((q) => U.cells(q.node, u) < 14)) continue;
        const g = T.loc(u);
        const f = [0, 1, 2, 3].find((f) => L.checkLodgeSpot(m, g.face, g.i, g.j, f, 7) === L.SPOT_OK);
        if (f === undefined) continue;
        picked.push({ node: u, facing: f });
        if (picked.length === k) break;
      }
      const s = picked[k - 1];
      if (!s) return null;
      // Claim the coast with a finished tower, unless it is home land already.
      if (U.territory && U.check(s.node, s.facing, 7) !== L.SPOT_OK) T.lodge(0, s.node, 4, 9, 5, [0, 1, 2, 3]);
      U.target = s.node;
      U.look(T.frameOn([s.node], 0, -3), 36, 0, null);
      T.sun(0.95);
      return { at: T.loc(s.node), facing: s.facing, home: Math.round(U.cells(U.home, s.node)) };
    }, k);
    console.log('  coast', k, JSON.stringify(r));
    await advance(p, 20);
    if (r) await pointAt(p, 'dock', r.facing);
    return p;
  };
}

// [after, optional] The canoe and balloon models on the model debug page (?debug=model&building=canoe|balloon),
// beside the paintings. Skipped while the page has no such model (it shows a placeholder then).
for (const kind of ['canoe', 'balloon']) {
  SCENES[`vehicles-model-debug-${kind}`] = async (b) => {
    const p = await b.newPage({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2 });
    p.on('pageerror', (e) => console.log('pageerror ' + e.message));
    await p.goto(`http://localhost:${process.env.PORT ?? 5173}/spiritlands/?debug=model&panel=0&building=${kind}`, { timeout: 180000 });
    try {
      await p.waitForFunction(() => window.model11g && window.model11g.ready, null, { timeout: 180000 });
    } catch { console.log('  skip: no model debug page'); await p.close(); return null; }
    const info = await p.evaluate((k) => { window.model11g.set({ building: k }); return window.model11g.info; }, kind);
    console.log('  model', JSON.stringify({ building: info.building, placeholder: info.placeholder, size: info.size }));
    if (info.building !== kind || info.placeholder) { console.log('  skip: no', kind, 'model yet'); await p.close(); return null; }
    return p;
  };
}

const GROUPS = {
  'docks-3-coasts': ['docks-3-coasts-1', 'docks-3-coasts-2', 'docks-3-coasts-3'],
  'vehicles-model-debug': ['vehicles-model-debug-canoe', 'vehicles-model-debug-balloon'],
};
const BEFORE = ['settlement-close', 'build-lodge-ghost', 'dock-ghost', 'training-line', 'canoe-close', 'balloon-close'];
const DEFAULT = [...BEFORE, 'paths-default', 'paths-close', ...[...AFTER_ONLY].flatMap((s) => GROUPS[s] ?? [s])];

module.exports = { SCENES, GROUPS, BEFORE };
if (require.main === module) (async () => {
  if (!out) {
    console.log('usage: PORT=<port> node scripts/shots14a.cjs <outdir> [scene...]\nscenes: ' + [...Object.keys(SCENES), ...Object.keys(GROUPS)].join(' '));
    process.exit(1);
  }
  fs.mkdirSync(out, { recursive: true });
  const list = (want.length ? want : DEFAULT).flatMap((s) => GROUPS[s] ?? [s]);
  for (const name of list) {
    if (!SCENES[name]) { console.log('unknown scene', name); continue; }
    console.log('scene', name);
    const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
    try {
      const p = await SCENES[name](b);
      if (p) {
        await p.waitForTimeout(3000);
        if (!name.startsWith('vehicles-model-debug')) await blackGuard(p, name, /dock/.test(name));
        await p.screenshot({ path: path.join(out, `${name}.jpg`), type: 'jpeg', quality: QUALITY, timeout: 180000 });
        console.log('shot', name);
      } else console.log('skipped', name);
    } catch (e) { console.log('fail', name, e.message); }
    await b.close();
  }
})();
