// Stage 11e screenshots: every building type, turned, at dusk and night,
// close-ups, a Dock with its canoe, a Balloon Lodge with its balloon and a
// manned Tower. The world is staged with the sim's own functions in a paused
// game (never unpaused: ticks are advanced by hand) near tribe 0's home.
//
//   npx vite --port 5180 &
//   PORT=5180 node scripts/shots11e.cjs docs/screenshots/stage-11e/before [scene...]
//
// PORT: the dev server's port (default 5173). EXTRA: appended to the game URL
// (for example EXTRA='&buildings3d=shapes'). SEED: the map (default 42).
// Each scene runs in its own browser. Chromium uses SwiftShader (no GPU).
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const [out, ...want] = process.argv.slice(2);
const PORT = process.env.PORT ?? 5173;
const EXTRA = process.env.EXTRA ?? '';
const SEED = Number(process.env.SEED ?? 42);
/** The camera's least steep look, degrees below the horizon (globeCamera.ts MIN_PITCH_DEG). */
const TILT = 40;

async function open(b, seed = SEED, extra = EXTRA) {
  const p = await b.newPage({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2 });
  p.on('pageerror', (e) => console.log('pageerror ' + e.message));
  p.on('console', (m) => { if (m.type() === 'error' || /^dbg/.test(m.text())) console.log('console', m.text()); });
  await p.goto(`http://localhost:${PORT}/spiritlands/?seed=${seed}${extra}`);
  await p.waitForFunction(() => window.spirit && window.spirit.match, null, { timeout: 180000 });
  await p.waitForTimeout(4500);
  await p.evaluate(async () => {
    const S = window.spirit;
    S.paused = true;
    for (const d of document.querySelectorAll('div')) if (d.textContent.startsWith('fps') && d.style.position === 'fixed') d.style.display = 'none';
    const kin = await import('/spiritlands/src/sim/kin.ts');
    const lodges = await import('/spiritlands/src/sim/lodges.ts');
    const graph = await import('/spiritlands/src/sim/graph.ts');
    const ent = await import('/spiritlands/src/sim/entities.ts');
    const spirit = await import('/spiritlands/src/sim/spirit.ts');
    const m = S.match, n = m.planet.n;
    const loc = (u) => { const g = m.graph.g0[u], f = Math.floor(g / (n * n)), r = g - f * n * n; return { face: f, i: r % n, j: Math.floor(r / n) }; };
    // Free dry nodes `a`..`z` steps from `from`.
    const open = (from, a, z) => { const o = []; graph.bfs(m.graph, from, z, (u, d) => { if (m.heights[m.graph.g0[u]] <= 0) return false; if (d >= a && !m.blocked[u]) o.push(u); return true; }); return o; };
    // The same, with no tree within 4 steps.
    const clear = (from, a, z) => {
      const trees = new Set(); for (const e of m.entities.list) if (e.kind === ent.KIND_TREE) trees.add(e.node);
      return open(from, a, z).filter((u) => { let ok = true; graph.bfs(m.graph, u, 4, (v) => { if (trees.has(v)) ok = false; return ok; }); return ok; });
    };
    window.T = {
      m, kin, lodges, ent, spirit, graph, loc, open, clear,
      spawn: (tribe, u, role) => kin.spawnKinAt(m, tribe, u, role),
      // A finished building of `btype` `a`..`z` steps from `from`, at the first
      // valid spot (trying each facing given; clear spots first), or null.
      lodge(tribe, from, a, z, btype, facings = [0]) {
        for (const list of [clear(from, a, z), open(from, a, z)]) {
          for (const u of list) {
            const g = loc(u);
            for (const f of facings) {
              if (lodges.checkLodgeSpot(m, g.face, g.i, g.j, f, btype) === lodges.SPOT_OK) return lodges.createLodge(m, m.tribes[tribe], g.face, g.i, g.j, true, f, btype);
            }
          }
        }
        return null;
      },
      // A Dock or Balloon Lodge launches one vehicle on the next tick (as if its build had just finished).
      launch(l) { l.queue = 1; l.trainTimer = 1; },
      cmd(player, c) { S.queue.push({ ...c, tick: m.tick + 2, player }); },
      // Points the camera at node `u` at midday, `dist` away, turned `heading` radians, at the 40° tilt limit.
      look(u, dist, heading = 0, pitch = 40) {
        const dir = S.view.dirOf(loc(u));
        S.controls.lookAtDirection(dir);
        S.setSunsetAt(dir.clone().normalize(), 0.95);
        S.controls.dist = S.controls.targetDist = dist; S.controls.heading = heading;
        // The pitch normally follows the zoom (40° only fully zoomed in);
        // GlobeCamera.tilt reads this.pitchDeg, so pin it on the instance.
        Object.defineProperty(S.controls, 'pitchDeg', { get: () => pitch, configurable: true });
        window.T.lookDir = dir.clone().normalize();
      },
      // The camera heading that looks along the ground from node `a` toward node `b`.
      headingFrom(a, b) {
        const da = S.view.dirOf(loc(a)).clone().normalize(), db = S.view.dirOf(loc(b)).clone().normalize();
        const up = da;
        let north = new da.constructor(0, 1, 0).addScaledVector(up, -up.y);
        if (north.lengthSq() < 1e-6) north = new da.constructor(1, 0, 0).addScaledVector(up, -up.x);
        north.normalize();
        const east = new da.constructor().crossVectors(north, up);
        const t = db.sub(da);
        return Math.atan2(t.dot(east), t.dot(north));
      },
      // The node to look at, turned `heading`, so `nodes` sit in the middle of
      // the view, a little toward the camera (the HUD covers the bottom), then
      // `away` cells further from the camera (a tall building's roof rises up the screen).
      frameOn(nodes, heading, away = 0, toward = 0.12) {
        const V = S.view.dirOf(loc(nodes[0])).constructor;
        const dirs = nodes.map((u) => S.view.dirOf(loc(u)).clone().normalize());
        const up = dirs.reduce((a, d) => a.add(d), new V()).normalize();
        let north = new V(0, 1, 0).addScaledVector(up, -up.y);
        if (north.lengthSq() < 1e-6) north = new V(1, 0, 0).addScaledVector(up, -up.x);
        north.normalize();
        const east = new V().crossVectors(north, up);
        const fwd = north.clone().multiplyScalar(Math.cos(heading)).addScaledVector(east, Math.sin(heading));
        const side = new V().crossVectors(fwd, up);
        const fs = dirs.map((d) => d.dot(fwd)), ls = dirs.map((d) => d.dot(side));
        const fmin = Math.min(...fs), fmax = Math.max(...fs), lmin = Math.min(...ls), lmax = Math.max(...ls);
        let cell = 0; graph.bfs(m.graph, nodes[0], 1, (u, d) => { if (d === 1 && !cell) cell = dirs[0].distanceTo(S.view.dirOf(loc(u)).clone().normalize()); return true; });
        const want = up.clone().addScaledVector(fwd, (fmin + fmax) / 2 - toward * (fmax - fmin) + away * cell).addScaledVector(side, (lmin + lmax) / 2).normalize();
        let best = nodes[0], bd = -2;
        graph.bfs(m.graph, nodes[0], 40, (u) => { const d = S.view.dirOf(loc(u)).clone().normalize().dot(want); if (d > bd) { bd = d; best = u; } return true; });
        return best;
      },
      sun(height) { S.setSunsetAt(window.T.lookDir, height); },
      quiet() { if (S.rivalAI) S.rivalAI.think = () => []; S.alerts && (S.alerts.show = () => {}); },
    };
  });
  return p;
}

async function advance(p, ticks, chunk = 10) {
  for (let t = 0; t < ticks; t += chunk) {
    await p.evaluate((c) => { for (let k = 0; k < c; k++) window.spirit.advance(1); }, Math.min(chunk, ticks - t));
  }
}

// The camera's real pitch (degrees below the horizon at the target), from its matrix.
async function measuredPitch(p) {
  return p.evaluate(() => {
    const c = window.spirit.controls.camera;
    const fwd = c.getWorldDirection(c.position.clone()).normalize();
    // Up at the look-at point: the planet's radial direction under the view centre.
    const up = window.T.lookDir;
    return (Math.asin(-fwd.dot(up)) * 180 / Math.PI).toFixed(1);
  });
}

// Every building type round tribe 0's home (the Dock on the nearest shore
// that takes one); returns { made, steps }.
function village() {
  const T = window.T; T.quiet(); const m = T.m; const h = m.tribes[0].homeNode;
  const made = {}; const at = {};
  const rings = [[5, 9], [7, 12], [9, 15], [12, 20], [15, 28]];
  for (const bt of [7, 6, 8, 0, 1, 2, 3, 4, 5]) {
    let r = null;
    for (const [a, z] of (bt === 7 ? [[4, 12], [8, 18], [12, 26]] : rings)) { r = T.lodge(0, h, a, z, bt, bt === 7 ? [0, 1, 2, 3] : [0]); if (r) break; }
    made[bt] = r ? 1 : 0; if (r) at[bt] = r.node;
  }
  for (const v of T.open(h, 3, 9).filter((_, k) => k % 6 === 0).slice(0, 14)) T.spawn(0, v, v % 4 === 0 ? T.ent.ROLE_EMBER : T.ent.ROLE_KIN);
  window.T.centre = h; window.T.built = at;
  const steps = {}; T.graph.bfs(m.graph, h, 40, (u, d) => { for (const [bt, v] of Object.entries(at)) if (v === u) steps[bt] = d; return true; });
  return { made, steps };
}

// Where each building lands on screen (CSS pixels), for checking the framing.
async function onScreen(p) {
  return p.evaluate(() => {
    const S = window.spirit, T = window.T, c = S.controls.camera, o = {};
    for (const [bt, u] of Object.entries(T.built ?? {})) {
      const d = S.view.dirOf(T.loc(u)).clone().normalize();
      const v = d.multiplyScalar(S.controls.probe.surfaceRadius(d)).project(c);
      o[bt] = [Math.round((v.x + 1) * 640), Math.round((1 - v.y) * 400)];
    }
    return o;
  });
}
async function vil(b, heading, sun = null, toward = 0.12) {
  const p = await open(b);
  const r = await p.evaluate(`(${village.toString()})()`);
  console.log('village', JSON.stringify(r.made), 'steps from home', JSON.stringify(r.steps));
  await advance(p, 60);
  await p.evaluate(([h, d, s, k]) => { const T = window.T; T.look(T.frameOn([T.m.tribes[0].homeNode, ...Object.values(T.built)], h, 0, k), d, h); if (s !== null) T.sun(s); }, [heading, VILLAGE_DIST, sun, toward]);
  return p;
}
const VILLAGE_DIST = Number(process.env.VILLAGE_DIST ?? 56);
const H0 = 0, DEG = Math.PI / 180;

// A close-up of one building (btype; null: the tribe's Spirit Circle).
async function close(b, bt, dist, away = 1, heading = H0) {
  const p = await open(b);
  await p.evaluate((bt) => {
    const T = window.T; T.quiet(); const m = T.m;
    const l = bt === null ? m.entities.list.find((e) => e.id === m.tribes[0].circle) : T.lodge(0, m.tribes[0].homeNode, 6, 14, bt);
    const node = l.node;
    window.T.at = node; window.T.foot = bt === null ? [node] : T.lodges.footprintOf(m, l);
    T.open(node, 3, 6).filter((_, k) => k % 7 === 0).slice(0, 5).forEach((v) => T.spawn(0, v, T.ent.ROLE_KIN));
  }, bt);
  await advance(p, 40);
  await p.evaluate(([d, h, a]) => { const T = window.T; T.look(T.frameOn(T.foot, h, a), d, h); }, [dist, heading, away]);
  return p;
}

const SCENES = {
  'village-000': (b) => vil(b, H0),
  // (Turned 45°, the Shade Lodge comes nearest the camera: frame a little lower.)
  'village-045': (b) => vil(b, H0 + 45 * DEG, null, 0.24),
  'village-090': (b) => vil(b, H0 + 90 * DEG),
  'village-180': (b) => vil(b, H0 + 180 * DEG),
  'village-dusk': (b) => vil(b, H0, 0.08),
  'village-night': (b) => vil(b, H0, -0.6),
  'lodge-close': (b) => close(b, 0, 20, 0),
  'warlodge-close': (b) => close(b, 1, 20, 0),
  'circle-close': (b) => close(b, null, 17, 1.5),
  async 'dock-canoe'(b) {
    const p = await open(b);
    const ok = await p.evaluate(() => {
      const T = window.T; T.quiet(); const m = T.m;
      const d = T.lodge(0, m.tribes[0].homeNode, 3, 40, 7, [0, 1, 2, 3]);
      if (!d) return false;
      T.launch(d); window.T.at = d.node; window.T.dock = d;
      return true;
    });
    if (!ok) throw new Error('no Dock spot near home');
    await advance(p, 30);
    const v = await p.evaluate(() => {
      const T = window.T, c = T.m.entities.list.find((e) => e.kind === T.ent.KIND_CANOE && !e.dead);
      if (c) T.at = c.node; // frame between the Dock and its canoe
      return c ? { canoe: c.id, node: c.node, dock: T.dock.node, facing: T.dock.facing } : null;
    });
    console.log('canoe', JSON.stringify(v));
    if (!v) throw new Error('no canoe launched');
    // Seen from the side (the land on one hand, the water on the other), framed on the canoe.
    await p.evaluate(() => { const T = window.T; T.look(T.at, 20, T.headingFrom(T.dock.node, T.at) + Math.PI / 2); });
    return p;
  },
  async balloon(b) {
    const p = await open(b);
    await p.evaluate(() => {
      const T = window.T; T.quiet(); const m = T.m;
      const l = T.lodge(0, m.tribes[0].homeNode, 6, 16, 8);
      T.launch(l); window.T.at = l.node;
    });
    await advance(p, 30);
    const v = await p.evaluate(() => { const T = window.T; const v = T.m.entities.list.find((e) => e.kind === T.ent.KIND_BALLOON && !e.dead); if (v) T.balloonAt = v.node; return v ? { balloon: v.id, node: v.node } : null; });
    console.log('balloon', JSON.stringify(v));
    if (!v) throw new Error('no balloon launched');
    await p.evaluate(() => { const T = window.T; T.look(T.frameOn([T.at, T.balloonAt], 0, 1), 18, 0); });
    return p;
  },
  async 'tower-manned'(b) {
    const p = await open(b);
    await p.evaluate(() => {
      const T = window.T; T.quiet(); const m = T.m;
      const tower = T.lodge(0, m.tribes[0].homeNode, 8, 15, 5);
      const e = T.spawn(0, T.open(tower.node, 2, 3)[0], T.ent.ROLE_EMBER);
      T.cmd(0, { type: 'EnterTower', units: [e.id], tower: tower.id });
      window.T.at = tower.node; window.T.tower = tower;
    });
    await advance(p, 100);
    const g = await p.evaluate(() => window.T.tower.garrison);
    console.log('tower garrison', g);
    if (g < 0) throw new Error('nobody in the tower');
    await p.evaluate(() => { const T = window.T; T.look(T.frameOn(T.lodges.footprintOf(T.m, T.tower), 0, 2.5), 22, 0); });
    return p;
  },
};

module.exports = { open, advance, SCENES };
if (require.main === module) (async () => {
  if (!out) { console.log('usage: node scripts/shots11e.cjs <outdir> [scene...]\nscenes: ' + Object.keys(SCENES).join(' ')); process.exit(1); }
  fs.mkdirSync(out, { recursive: true });
  const list = want.length ? want : Object.keys(SCENES);
  for (const name of list) {
    if (!SCENES[name]) { console.log('unknown scene', name); continue; }
    const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
    try {
      const p = await SCENES[name](b);
      await p.waitForTimeout(3000);
      console.log(name, 'pitch', await measuredPitch(p), 'on screen', JSON.stringify(await onScreen(p)));
      await p.screenshot({ path: path.join(out, `${name}.png`), timeout: 180000 });
      console.log('shot', name);
    } catch (e) { console.log('fail', name, e.message); }
    await b.close();
  }
})();
