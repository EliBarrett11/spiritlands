// Stage 11f (R) screenshots: the Spirit Circle sized from its art with units
// praying round it on the thin worn path, a Lodge and War Lodge standing on
// their contact shadows (no brown pad), the same in the Flat look (pads kept),
// and a building site on its scaffold ground. The world is staged with the
// sim's own functions in a paused game (never unpaused: ticks are advanced by
// hand), using scripts/shots11e.cjs.
//
//   npx vite --port 5194 &
//   PORT=5194 node scripts/shots11f-rules.cjs docs/screenshots/stage-11f/rules [scene...]
//
// Scenes: circle-praying, circle-lodge, lodges-shapes, lodges-relief,
// lodges-flat, site-scaffold.
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const { open, advance } = require('./shots11e.cjs');

const [out, ...want] = process.argv.slice(2);

/** Units sent to pray at tribe 0's circle; `then` frames the camera (in the page). */
async function circle(b, frame) {
  const p = await open(b, undefined, '&buildings3d=shapes');
  await p.evaluate(() => {
    const T = window.T; T.quiet(); const m = T.m;
    const c = m.entities.list.find((e) => e.id === m.tribes[0].circle);
    const ks = T.open(c.node, 5, 7).filter((_, k) => k % 3 === 0).slice(0, 8).map((u) => T.spawn(0, u, T.ent.ROLE_KIN));
    T.cmd(0, { type: 'Pray', units: ks.map((k) => k.id) });
    window.T.c = c;
  });
  await advance(p, 140);
  const n = await p.evaluate(() => window.T.m.entities.list.filter((e) => e.kind === window.T.ent.KIND_KIN && e.state === window.T.kin.KIN_PRAYING).length);
  console.log('praying', n);
  await p.evaluate((src) => (0, eval)(`(${src})`)(window.T), frame.toString());
  return p;
}

/** A Lodge and a War Lodge near home in `look`, framed together. */
async function lodges(b, look) {
  const p = await open(b, undefined, `&buildings3d=${look}`);
  await p.evaluate(() => {
    const T = window.T; T.quiet(); const m = T.m;
    const a = T.lodge(0, m.tribes[0].homeNode, 6, 14, 0);
    const w = T.lodge(0, a.node, 3, 8, 1);
    window.T.pair = [a, w];
  });
  await advance(p, 2);
  await p.evaluate(() => {
    const T = window.T;
    const nodes = [...T.lodges.footprintOf(T.m, T.pair[0]), ...T.lodges.footprintOf(T.m, T.pair[1])];
    T.look(T.frameOn(nodes, 0, 0.5), 22, 0);
  });
  return p;
}

const SCENES = {
  'circle-praying': (b) => circle(b, (T) => T.look(T.frameOn([T.c.node], 0, 0.5), 17, 0)),
  // The circle with a Lodge beside it, to judge its size.
  async 'circle-lodge'(b) {
    const p = await circle(b, () => {});
    await p.evaluate(() => {
      const T = window.T, m = T.m;
      const l = T.lodge(0, T.c.node, 5, 9, 0);
      const nodes = [T.c.node, ...T.lodges.footprintOf(m, l)];
      T.look(T.frameOn(nodes, 0, 0.5), 24, 0);
    });
    await advance(p, 2);
    return p;
  },
  'lodges-shapes': (b) => lodges(b, 'shapes'),
  'lodges-relief': (b) => lodges(b, 'relief'),
  'lodges-flat': (b) => lodges(b, 'flat'),
  async 'site-scaffold'(b) {
    // A site part built (frame going up, materials delivered) next to a finished Lodge.
    const p = await open(b, undefined, '&buildings3d=shapes');
    await p.evaluate(async () => {
      const T = window.T; T.quiet(); const m = T.m;
      const L = await import('/spiritlands/src/sim/lodges.ts');
      const done = T.lodge(0, m.tribes[0].homeNode, 6, 14, 0);
      const u = T.clear(done.node, 3, 8).find((v) => { const g = T.loc(v); return L.checkLodgeSpot(m, g.face, g.i, g.j, 0, 0) === L.SPOT_OK; });
      const g = T.loc(u);
      const l = L.createLodge(m, m.tribes[0], g.face, g.i, g.j, false, 0, 0);
      l.phase = L.LODGE_BUILD; l.progress = Math.floor(L.BUILD_WORK * 0.3); l.delivered = 3;
      const nodes = [...T.lodges.footprintOf(m, l), ...T.lodges.footprintOf(m, done)];
      T.look(T.frameOn(nodes, 0, 0.5), 20, 0);
    });
    return p;
  },
};

if (require.main === module) (async () => {
  if (!out) { console.log('usage: node scripts/shots11f-rules.cjs <outdir> [scene...]\nscenes: ' + Object.keys(SCENES).join(' ')); process.exit(1); }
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
