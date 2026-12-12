// Stage 11e (D) screenshots: the building rules (prompt parts 5 and 6). The
// world is staged with the sim's own functions in a paused game (never
// unpaused: ticks are advanced by hand), using scripts/shots11e.cjs.
//
//   npx vite --port 5184 &
//   PORT=5184 node scripts/shots11e-rules.cjs docs/screenshots/stage-11e/rules [scene...]
//
// Scenes: tower-000/090/180/270 (a manned Tower from four sides), dock-canoe
// (a new canoe waiting past the slipway), balloon-waiting and balloon-gone
// (the Balloon Lodge before and after its balloon leaves), circle-praying,
// lodge-rising (held at 45% by EntityView.debugRise), lodge-burning,
// lodge-charred and lodge-collapsing.
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const { open, advance } = require('./shots11e.cjs');

const [out, ...want] = process.argv.slice(2);
const DEG = Math.PI / 180;

/** A manned Tower seen from `heading` (degrees). */
async function tower(b, heading) {
  const p = await open(b);
  await p.evaluate(() => {
    const T = window.T; T.quiet(); const m = T.m;
    const tower = T.lodge(0, m.tribes[0].homeNode, 8, 15, 5);
    const e = T.spawn(0, T.open(tower.node, 2, 3)[0], T.ent.ROLE_EMBER);
    T.cmd(0, { type: 'EnterTower', units: [e.id], tower: tower.id });
    window.T.tower = tower;
  });
  await advance(p, 100);
  const g = await p.evaluate(() => window.T.tower.garrison);
  if (g < 0) throw new Error('nobody in the tower');
  await p.evaluate((h) => { const T = window.T; T.look(T.frameOn(T.lodges.footprintOf(T.m, T.tower), h, 2.5), 24, h); }, heading * DEG);
  return p;
}

/** A finished Lodge near home, framed close; `then(T, l)` runs in the page on it. */
async function lodge(b, then, ticks = 0, extra = '') {
  const p = await open(b);
  await p.evaluate((src) => {
    const T = window.T; T.quiet(); const m = T.m;
    const l = T.lodge(0, m.tribes[0].homeNode, 6, 14, 0);
    window.T.l = l;
    (0, eval)(`(${src})`)(T, l);
  }, then.toString());
  if (ticks) await advance(p, ticks, 1);
  await p.evaluate(() => { const T = window.T; T.look(T.frameOn(T.lodges.footprintOf(T.m, T.l), 0, 0.5), 18, 0); });
  return p;
}

const SCENES = {
  'tower-000': (b) => tower(b, 0),
  'tower-090': (b) => tower(b, 90),
  'tower-180': (b) => tower(b, 180),
  'tower-270': (b) => tower(b, 270),
  async 'dock-canoe'(b) {
    const p = await open(b);
    const ok = await p.evaluate(() => {
      const T = window.T; T.quiet(); const m = T.m;
      const d = T.lodge(0, m.tribes[0].homeNode, 3, 40, 7, [0, 1, 2, 3]);
      if (!d) return false;
      T.launch(d); window.T.dock = d;
      return true;
    });
    if (!ok) throw new Error('no Dock spot near home');
    await advance(p, 30);
    const v = await p.evaluate(() => {
      const T = window.T, c = T.m.entities.list.find((e) => e.kind === T.ent.KIND_CANOE && !e.dead);
      return c ? { canoe: c.id, node: c.node, dock: T.dock.node, facing: T.dock.facing } : null;
    });
    console.log('canoe', JSON.stringify(v));
    if (!v) throw new Error('no canoe launched');
    // From the side: the land on one hand, the water on the other.
    await p.evaluate((c) => { const T = window.T; T.look(T.frameOn([T.dock.node, c], 0, 0.5), 20, T.headingFrom(T.dock.node, c) + Math.PI / 2); }, v.node);
    return p;
  },
  async 'balloon-waiting'(b) {
    const p = await open(b);
    await p.evaluate(() => {
      const T = window.T; T.quiet(); const m = T.m;
      const l = T.lodge(0, m.tribes[0].homeNode, 6, 16, 8);
      T.launch(l); window.T.bl = l;
    });
    await advance(p, 30);
    const v = await p.evaluate(() => { const T = window.T; const v = T.m.entities.list.find((e) => e.kind === T.ent.KIND_BALLOON && !e.dead); return v ? v.id : null; });
    if (v === null) throw new Error('no balloon launched');
    await p.evaluate(() => { const T = window.T; T.look(T.frameOn(T.lodges.footprintOf(T.m, T.bl), 0, 1), 17, 0); });
    return p;
  },
  async 'balloon-gone'(b) {
    const p = await open(b);
    await p.evaluate(() => {
      const T = window.T; T.quiet(); const m = T.m;
      const l = T.lodge(0, m.tribes[0].homeNode, 6, 16, 8);
      T.launch(l); window.T.bl = l;
    });
    await advance(p, 30);
    // A Kin boards it and it flies off.
    await p.evaluate(() => {
      const T = window.T, m = T.m;
      const v = m.entities.list.find((e) => e.kind === T.ent.KIND_BALLOON && !e.dead);
      const k = T.spawn(0, T.open(v.node, 1, 2)[0], T.ent.ROLE_KIN);
      T.cmd(0, { type: 'Board', units: [k.id], vehicle: v.id });
      window.T.v = v;
    });
    await advance(p, 80);
    await p.evaluate(() => {
      const T = window.T, m = T.m;
      const far = T.open(T.bl.node, 14, 16)[0]; const g = T.loc(far);
      T.cmd(0, { type: 'MoveVehicle', vehicle: T.v.id, face: g.face, i: g.i, j: g.j });
    });
    await advance(p, 200);
    const st = await p.evaluate(() => ({ state: window.T.v.state, alt: window.T.v.alt, passengers: window.T.v.passengers.length }));
    console.log('balloon after', JSON.stringify(st));
    await p.evaluate(() => { const T = window.T; T.look(T.frameOn(T.lodges.footprintOf(T.m, T.bl), 0, 1), 17, 0); });
    return p;
  },
  async 'circle-praying'(b) {
    const p = await open(b);
    await p.evaluate(() => {
      const T = window.T; T.quiet(); const m = T.m;
      const c = m.entities.list.find((e) => e.id === m.tribes[0].circle);
      const ks = T.open(c.node, 5, 7).filter((_, k) => k % 3 === 0).slice(0, 6).map((u) => T.spawn(0, u, T.ent.ROLE_KIN));
      T.cmd(0, { type: 'Pray', units: ks.map((k) => k.id) });
      window.T.c = c;
    });
    await advance(p, 120);
    const n = await p.evaluate(() => window.T.m.entities.list.filter((e) => e.kind === window.T.ent.KIND_KIN && e.state === window.T.kin.KIN_PRAYING).length);
    console.log('praying', n);
    await p.evaluate(() => { const T = window.T; T.look(T.frameOn([T.c.node], 0, 0.5), 17, 0); });
    return p;
  },
  async 'lodge-rising'(b) {
    // A site, drawn once as a frame going up, then finished: its shape rises (held at 45%).
    const p = await open(b);
    await p.evaluate(async () => {
      const T = window.T; T.quiet(); const m = T.m;
      const L = await import('/spiritlands/src/sim/lodges.ts');
      const u = T.clear(m.tribes[0].homeNode, 6, 14).find((v) => { const g = T.loc(v); return L.checkLodgeSpot(m, g.face, g.i, g.j, 0, 0) === L.SPOT_OK; });
      const g = T.loc(u);
      const l = L.createLodge(m, m.tribes[0], g.face, g.i, g.j, false, 0, 0);
      l.phase = L.LODGE_BUILD; l.progress = L.BUILD_WORK - 1; l.delivered = 5;
      window.T.l = l;
      T.look(T.frameOn(T.lodges.footprintOf(m, l), 0, 0.5), 15, 0);
      window.spirit.entityView.debugRise = 0.45;
    });
    await p.waitForTimeout(4000);
    await p.evaluate(() => { window.T.l.built = true; });
    return p;
  },
  'lodge-burning': (b) => lodge(b, (T, l) => T.lodges.wreckLodge(T.m, l, T.lodges.WRECK_TICKS, true), 9),
  'lodge-charred': (b) => lodge(b, (T, l) => T.lodges.wreckLodge(T.m, l, T.lodges.WRECK_TICKS, true), 20),
  'lodge-collapsing': (b) => lodge(b, (T, l) => T.lodges.wreckLodge(T.m, l, T.lodges.WRECK_TICKS, true), 33),
};

if (require.main === module) (async () => {
  if (!out) { console.log('usage: node scripts/shots11e-rules.cjs <outdir> [scene...]\nscenes: ' + Object.keys(SCENES).join(' ')); process.exit(1); }
  fs.mkdirSync(out, { recursive: true });
  const list = want.length ? want : Object.keys(SCENES);
  for (const name of list) {
    if (!SCENES[name]) { console.log('unknown scene', name); continue; }
    const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
    try {
      const p = await SCENES[name](b);
      await p.waitForTimeout(3000);
      await p.screenshot({ path: path.join(out, `${name}.jpg`), type: 'jpeg', quality: 90, timeout: 240000 });
      console.log('shot', name);
    } catch (e) { console.log('fail', name, e.message); }
    await b.close();
  }
})();
