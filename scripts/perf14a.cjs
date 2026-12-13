// Stage 14a (vehicles): frame cost of 8 canoes and 8 balloons on screen.
// Loads the game (seed 1, no rival, no fog), puts 8 loaded canoes circling on
// the water nearest home and 8 loaded balloons circling above them (fake
// vehicles handed to VehicleView.extras, as the debug pages do: they never
// enter the sim), looks at them, and times frames with and without them.
// Run it on two builds (before and after) to compare.
//
// Usage: start the dev server (npx vite --port 5195), then
//   node scripts/perf14a.cjs [port] [frames] [warmup] [--qualities=high,low]
let chromium;
try { ({ chromium } = require('playwright')); } catch { ({ chromium } = require('/opt/node22/lib/node_modules/playwright')); }

const args = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const port = Number(args[0] || 5195);
const FRAMES = Number(args[1] || 60);
const WARMUP = Number(args[2] || 15);
const qualitiesArg = process.argv.find((a) => a.startsWith('--qualities='));
const QUALITIES = qualitiesArg ? qualitiesArg.slice(12).split(',') : ['high'];

const stat = (xs) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const mean = xs.reduce((a, b) => a + b, 0) / xs.length;
  const q = (p) => s[Math.min(s.length - 1, Math.floor(p * s.length))];
  return { mean: +mean.toFixed(2), median: +q(0.5).toFixed(2), p95: +q(0.95).toFixed(2) };
};

function probe() {
  const raf = window.requestAnimationFrame.bind(window);
  const p = { on: false, cb: [], dt: [], calls: [], tris: [], last: 0, tick: null };
  window.__perf = p;
  window.requestAnimationFrame = (fn) => raf((t) => {
    const s = window.spirit;
    const info = s && s.renderer && s.renderer.info;
    if (p.tick) p.tick(t / 1000);
    if (p.on && info) { info.autoReset = false; info.reset(); }
    const t0 = performance.now();
    fn(t);
    const t1 = performance.now();
    if (p.on) {
      p.cb.push(t1 - t0);
      if (p.last) p.dt.push(t - p.last);
      if (info) { p.calls.push(info.render.calls); p.tris.push(info.render.triangles); }
    }
    p.last = t;
  });
}

/** In the page: makes the 16 fakes and the per-frame mover; returns false if no water was found. */
async function stage() {
  const S = window.spirit;
  const graph = await import('/spiritlands/src/sim/graph.ts');
  const ent = await import('/spiritlands/src/sim/entities.ts');
  const kinM = await import('/spiritlands/src/sim/kin.ts');
  const units = await import('/spiritlands/src/sim/units.ts');
  const m = S.match, n = m.planet.n, g = m.graph;
  const water = (u) => m.heights[g.g0[u]] <= 0;
  const home = m.tribes[0].homeNode;
  // The nearest node with water all round for 6 steps.
  let centre = -1;
  graph.bfs(g, home, 120, (u) => {
    if (centre >= 0) return false;
    if (!water(u)) return true;
    let ok = true;
    const seen = new Set([u]);
    let ring = [u];
    for (let d = 0; d < 6 && ok; d++) {
      const next = [];
      for (const a of ring) for (let k = 0; k < g.count[a]; k++) { const b = g.nbr[a * 8 + k]; if (seen.has(b)) continue; if (!water(b)) { ok = false; break; } seen.add(b); next.push(b); }
      ring = next;
    }
    if (ok) centre = u;
    return centre < 0;
  });
  if (centre < 0) return false;
  const g0 = g.g0[centre], face = Math.floor(g0 / (n * n)), rem = g0 - face * n * n, ci = rem % n, cj = Math.floor(rem / n);
  const model = m.entities.list.find((e) => e.kind === ent.KIND_KIN);
  const fakes = [];
  const kin = new Map();
  let id = 9_500_000;
  const roles = [ent.ROLE_KIN, ent.ROLE_SPEAR, ent.ROLE_EMBER, ent.ROLE_TRUTH];
  for (let k = 0; k < 16; k++) {
    const canoe = k < 8;
    const v = {
      id: id++, kind: canoe ? ent.KIND_CANOE : ent.KIND_BALLOON, face, x: 0, y: 0, node: centre, dead: 0, tribe: k % 2,
      hp: canoe ? units.CANOE_HP : units.BALLOON_HP, passengers: [], state: ent.VEH_MOVING, timer: 0, home: -1, path: [], pathIdx: 0,
      dirX: 0, dirY: 0, goal: -1, pathPending: 0, atNode: -1, drop: [], alt: canoe ? 0 : units.BALLOON_ALT_FULL, hitBy: -1,
    };
    const seats = canoe ? ent.CANOE_SEATS : ent.BALLOON_SEATS;
    for (let s = 0; s < seats; s++) {
      const kk = structuredClone(model);
      kk.id = id++; kk.tribe = v.tribe; kk.role = roles[s % 4]; kk.state = kinM.KIN_ABOARD; kk.vehicle = v.id; kk.dead = 0;
      kin.set(kk.id, kk);
      v.passengers.push(kk.id);
    }
    fakes.push({ v, canoe, a0: ((k % 8) / 8) * Math.PI * 2 });
  }
  const view = S.vehicles.view;
  view.extras = { vehicles: fakes.map((f) => f.v), kin };
  window.__fakes = fakes;
  window.__perf.tick = (t) => {
    for (const f of fakes) {
      const r = f.canoe ? 3.2 : 5.5;
      const a = f.a0 + t * 0.12 * (f.canoe ? 1 : -1);
      const x = ci + Math.cos(a) * r, y = cj + Math.sin(a) * r;
      const dx = -Math.sin(a) * (f.canoe ? 1 : -1), dy = Math.cos(a) * (f.canoe ? 1 : -1);
      f.v.x = Math.round(x * 65536); f.v.y = Math.round(y * 65536);
      f.v.dirX = Math.round(dx * 65536); f.v.dirY = Math.round(dy * 65536);
      const i = Math.max(0, Math.min(n - 1, Math.round(x))), j = Math.max(0, Math.min(n - 1, Math.round(y)));
      f.v.node = g.topo.uniqueOf[face * n * n + j * n + i] ?? f.v.node;
    }
    view.snapshot(m);
  };
  const dir = S.view.dirOf({ face, i: ci, j: cj });
  S.controls.lookAtDirection(dir);
  S.controls.dist = S.controls.targetDist = 34;
  return true;
}

(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  for (const quality of QUALITIES) {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    page.on('pageerror', (e) => console.log('pageerror ' + e.message));
    await page.addInitScript(probe);
    await page.goto(`http://localhost:${port}/spiritlands/?seed=1&rival=off&fog=off`, { timeout: 300000 });
    await page.waitForFunction(() => window.spirit && window.spirit.match && window.spirit.vehicles, null, { timeout: 300000 });
    await page.waitForTimeout(3000);
    await page.evaluate((q) => window.spirit.setQuality(q), quality);
    const ok = await page.evaluate(stage);
    if (!ok) { console.log('no open water'); continue; }
    for (const on of [true, false, true, false]) {
      await page.evaluate((o) => { const v = window.spirit.vehicles.view; v.extras.vehicles = o ? window.__fakes.map((f) => f.v) : []; window.__perf.cb = []; window.__perf.dt = []; window.__perf.calls = []; window.__perf.tris = []; window.__perf.last = 0; }, on);
      await page.waitForFunction((nn) => { window.__warm = (window.__warm || 0) + 1; if (window.__warm > nn) { window.__warm = 0; return true; } return false; }, WARMUP, { polling: 'raf', timeout: 600000 });
      await page.evaluate(() => { window.__perf.on = true; });
      await page.waitForFunction((nn) => window.__perf.cb.length >= nn, FRAMES, { timeout: 1800000, polling: 500 });
      const r = await page.evaluate(() => { const p = window.__perf; p.on = false; return { cb: p.cb, dt: p.dt, calls: p.calls, tris: p.tris }; });
      console.log(JSON.stringify({ quality, vehicles: on, frames: r.cb.length, frameMs: stat(r.dt), jsMs: stat(r.cb), drawCalls: stat(r.calls), triangles: stat(r.tris) }));
    }
    if (process.env.SHOT) {
      await page.evaluate(() => { window.spirit.vehicles.view.extras.vehicles = window.__fakes.map((f) => f.v); });
      await page.waitForTimeout(2000);
      await page.screenshot({ path: process.env.SHOT, type: 'jpeg', quality: 90, timeout: 180000 });
    }
    await page.close();
  }
  await browser.close();
})();
