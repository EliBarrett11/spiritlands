// Stage 11f (Z) screenshots: buildings drawn smaller (src/client/buildingScale.ts).
// Before and after in one run: `before-*` with ?bscale=1 (the 11e size),
// `after-*` at the chosen factor (or BSCALE=0.7 to try another). The world is
// staged with the sim's own functions in a paused game (never unpaused: ticks
// are advanced by hand), using scripts/shots11e.cjs.
//
//   npx vite --port 5195 &
//   PORT=5195 node scripts/shots11f-scale.cjs docs/screenshots/stage-11f/scale [scene...]
//
// Scenes: village (normal zoom), village-mid, village-far (fully zoomed out),
// lodge-kin (a Lodge with Kin standing round it, close up), site (a site with
// builders beside a finished Lodge), tower-manned.
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const { open, advance } = require('./shots11e.cjs');

const [out, ...want] = process.argv.slice(2);
const BSCALE = process.env.BSCALE ?? '';

/** The 11e village (every building type round home), seen from `dist`; `free`: the camera's own pitch for that zoom. */
async function village(b, extra, dist, free = false) {
  const p = await open(b, undefined, extra);
  await p.evaluate(() => {
    const T = window.T; T.quiet(); const m = T.m; const h = m.tribes[0].homeNode;
    const at = {};
    const rings = [[5, 9], [7, 12], [9, 15], [12, 20], [15, 28]];
    for (const bt of [7, 6, 8, 0, 1, 2, 3, 4, 5]) {
      let r = null;
      for (const [a, z] of (bt === 7 ? [[4, 12], [8, 18], [12, 26]] : rings)) { r = T.lodge(0, h, a, z, bt, bt === 7 ? [0, 1, 2, 3] : [0]); if (r) break; }
      if (r) at[bt] = r.node;
    }
    for (const v of T.open(h, 3, 9).filter((_, k) => k % 6 === 0).slice(0, 14)) T.spawn(0, v, v % 4 === 0 ? T.ent.ROLE_EMBER : T.ent.ROLE_KIN);
    window.T.built = at;
  });
  await advance(p, 60);
  await p.evaluate(([d, free]) => {
    const T = window.T, S = window.spirit;
    T.look(T.frameOn([T.m.tribes[0].homeNode, ...Object.values(T.built)], 0, 0, 0.12), d, 0);
    if (free) delete S.controls.pitchDeg; // the pitch the zoom gives
  }, [dist, free]);
  return p;
}

/** A Lodge with Kin on every free node next to its footprint (as near as the sim lets them stand), close up. */
async function lodgeKin(b, extra) {
  const p = await open(b, undefined, extra);
  await p.evaluate(() => {
    const T = window.T; T.quiet(); const m = T.m;
    const l = T.lodge(0, m.tribes[0].homeNode, 6, 14, 0);
    const foot = T.lodges.footprintOf(m, l);
    const fs = new Set(foot);
    const ring = new Set();
    for (const u of foot) T.graph.bfs(m.graph, u, 1, (v) => { if (!fs.has(v) && !m.blocked[v] && m.heights[m.graph.g0[v]] > 0) ring.add(v); return true; });
    [...ring].filter((_, k) => k % 2 === 0).slice(0, 7).forEach((v, k) => T.spawn(0, v, k === 3 ? T.ent.ROLE_EMBER : T.ent.ROLE_KIN));
    window.T.foot = foot;
  });
  await advance(p, 4);
  await p.evaluate(() => { const T = window.T; T.look(T.frameOn(T.foot, 0, 0.3), 11, 0); });
  return p;
}

/** A site with builders at work beside a finished Lodge. */
async function site(b, extra) {
  const p = await open(b, undefined, extra);
  await p.evaluate(async () => {
    const T = window.T; T.quiet(); const m = T.m;
    const L = await import('/spiritlands/src/sim/lodges.ts');
    const done = T.lodge(0, m.tribes[0].homeNode, 6, 14, 0);
    const u = T.clear(done.node, 3, 8).find((v) => { const g = T.loc(v); return L.checkLodgeSpot(m, g.face, g.i, g.j, 0, 0) === L.SPOT_OK; });
    const g = T.loc(u);
    const l = L.createLodge(m, m.tribes[0], g.face, g.i, g.j, false, 0, 0);
    l.phase = L.LODGE_BUILD; l.progress = Math.floor(L.BUILD_WORK * 0.4); l.delivered = 5;
    T.open(l.node, 2, 3).slice(0, 3).forEach((v) => T.spawn(0, v, T.ent.ROLE_KIN));
    window.T.pair = [l, done];
  });
  await advance(p, 40);
  await p.evaluate(() => {
    const T = window.T;
    const nodes = [...T.lodges.footprintOf(T.m, T.pair[0]), ...T.lodges.footprintOf(T.m, T.pair[1])];
    T.look(T.frameOn(nodes, 0, 0.5), 16, 0);
  });
  return p;
}

const SCENES = {
  village: (b, x) => village(b, x, 56),
  'village-mid': (b, x) => village(b, x, 120, true),
  'village-far': (b, x) => village(b, x, 420, true),
  'lodge-kin': lodgeKin,
  site,
  async 'tower-manned'(b, x) {
    const p = await open(b, undefined, x);
    await p.evaluate(() => {
      const T = window.T; T.quiet(); const m = T.m;
      const tower = T.lodge(0, m.tribes[0].homeNode, 8, 15, 5);
      const e = T.spawn(0, T.open(tower.node, 2, 3)[0], T.ent.ROLE_EMBER);
      T.cmd(0, { type: 'EnterTower', units: [e.id], tower: tower.id });
      T.open(tower.node, 2, 3).slice(1, 3).forEach((v) => T.spawn(0, v, T.ent.ROLE_KIN));
      window.T.tower = tower;
    });
    await advance(p, 100);
    console.log('tower garrison', await p.evaluate(() => window.T.tower.garrison));
    await p.evaluate(() => { const T = window.T; T.look(T.frameOn(T.lodges.footprintOf(T.m, T.tower), 0, 1.5), 14, 0); });
    return p;
  },
};

if (require.main === module) (async () => {
  if (!out) { console.log('usage: node scripts/shots11f-scale.cjs <outdir> [scene...]\nscenes: ' + Object.keys(SCENES).join(' ')); process.exit(1); }
  fs.mkdirSync(out, { recursive: true });
  const list = want.length ? want : Object.keys(SCENES);
  const runs = (process.env.RUNS ?? 'before,after').split(',');
  for (const name of list) {
    for (const run of runs) {
      if (!SCENES[name]) { console.log('unknown scene', name); continue; }
      const extra = run === 'before' ? '&bscale=1' : BSCALE ? `&bscale=${BSCALE}` : '';
      const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
      try {
        const p = await SCENES[name](b, extra);
        await p.waitForTimeout(3000);
        const file = path.join(out, `${run}-${name}${run === 'after' && BSCALE ? '-' + BSCALE : ''}.jpg`);
        await p.screenshot({ path: file, type: 'jpeg', quality: 90, timeout: 240000 });
        console.log('shot', file);
      } catch (e) { console.log('fail', name, run, e.message); }
      await b.close();
    }
  }
})();
