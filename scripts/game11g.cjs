// Stage 11g (G): the Modelled Lodge in the game, against the painted one.
// Seed 42, a paused game (never unpaused: ticks are stepped by hand), staged
// with the sim's own functions round tribe 0's home (scripts/shots11f.cjs's
// helpers). SwiftShader, 1280x800 at deviceScaleFactor 2, JPEG quality 90.
//
//   npx vite --port 5203 &
//   PORT=5203 node scripts/game11g.cjs docs/screenshots/stage-11g/game [scene...]
//
// Scenes:
//   village-{modelled,painted}-{day,night}-{default,close}: the village (every
//     building type and four extra Lodges) in each Lodge style;
//   build-{000,025,050,075,100}: a Lodge site at that share of its build work;
//   burning, charred, collapsing: a Lodge set alight; a wreck burnt to charcoal; one caving in;
//   tribes: a red and a blue Lodge side by side.
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');
const { open, advance } = require('./shots11f.cjs');

const [out, ...want] = process.argv.slice(2);
const QUALITY = 90;
const DEFAULT_DIST = 55; // the game's start distance (game.ts START_DIST)
const CLOSE_DIST = 18;
const DEG = Math.PI / 180;

/** Every building type round home, plus four more Lodges (tribe 0). */
function village() {
  const T = window.T; T.quiet(); const m = T.m; const h = m.tribes[0].homeNode;
  const at = {}; const lodges = [];
  const rings = [[5, 9], [7, 12], [9, 15], [12, 20], [15, 28]];
  for (const bt of [7, 6, 8, 0, 1, 2, 3, 4, 5, 0, 0, 0, 0]) {
    let r = null;
    for (const [a, z] of (bt === 7 ? [[4, 12], [8, 18], [12, 26]] : rings)) { r = T.lodge(0, h, a, z, bt, bt === 7 ? [0, 1, 2, 3] : [0, 1, 2, 3]); if (r) break; }
    if (r && bt === 0) lodges.push(r.node);
    if (r && !(bt in at)) at[bt] = r.node;
  }
  for (const v of T.open(h, 3, 9).filter((_, k) => k % 6 === 0).slice(0, 14)) T.spawn(0, v, v % 4 === 0 ? T.ent.ROLE_EMBER : T.ent.ROLE_KIN);
  T.built = at; T.lodgeNodes = lodges;
  return { types: Object.keys(at).length, lodges: lodges.length };
}

async function setStyle(p, style) {
  await p.evaluate((s) => window.spirit.lodgeStyle.set(s), style);
  // The model and atlas load the first time.
  await p.waitForFunction((s) => s === 'painted' || window.spirit.lodgeStyle.view.ready, style, { timeout: 120000 });
}

async function villageShot(b, style, night, close) {
  const p = await open(b, 2, 42, `&lodge=${style}`);
  const r = await p.evaluate(`(${village.toString()})()`);
  console.log('village', JSON.stringify(r));
  await setStyle(p, style);
  await advance(p, 40);
  await p.evaluate(([cl, nt, d]) => {
    const T = window.T, m = T.m;
    const nodes = [m.tribes[0].homeNode, ...Object.values(T.built)];
    if (cl) {
      const l = m.entities.list.find((e) => e.kind === T.ent.KIND_LODGE && e.btype === 0 && e.node === T.lodgeNodes[0]);
      T.look(T.frameOn(T.lodges.footprintOf(m, l), 0, 0.6), d, 0, 52);
      // A Kin by its door.
    } else T.look(T.frameOn(nodes, 0, 0, 0.12), d, 0, 71);
    T.sun(nt ? -0.6 : 0.95);
  }, [close, night, close ? CLOSE_DIST : DEFAULT_DIST]);
  return p;
}

/** One Lodge near home for the close scenes (tribe `tribe`), returned as T.L; the camera on it. */
async function oneLodge(b, style, stage, dist = 16, heading = 20) {
  const p = await open(b, 2, 42, `&lodge=${style}`);
  await setStyle(p, style);
  await p.evaluate((src) => {
    const T = window.T; T.quiet(); const m = T.m;
    const L = T.lodge(0, m.tribes[0].homeNode, 6, 14, 0, [0]);
    T.L = L;
    T.open(L.node, 3, 5).filter((_, k) => k % 5 === 0).slice(0, 3).forEach((v) => T.spawn(0, v, T.ent.ROLE_KIN));
    (0, eval)(src)(L, T);
  }, stage);
  await advance(p, 2, 1);
  await p.evaluate(([d, h]) => { const T = window.T; T.look(T.frameOn(T.lodges.footprintOf(T.m, T.L), h * Math.PI / 180, 0.5), d, h * Math.PI / 180, 45); }, [dist, heading]);
  return p;
}

// Lodge states (client staging of a paused world: the sim never runs on).
const site = (share) => `(L, T) => { L.built = 0; L.phase = T.lodges.LODGE_BUILD ?? 2; L.delivered = 5; L.progress = Math.round(${share} * T.lodges.BUILD_WORK); L.workers = 0; }`;

const SCENES = {};
for (const style of ['modelled', 'painted']) {
  for (const night of [false, true]) {
    for (const close of [false, true]) {
      SCENES[`village-${style}-${night ? 'night' : 'day'}-${close ? 'close' : 'default'}`] = (b) => villageShot(b, style, night, close);
    }
  }
}
for (const pc of [0, 25, 50, 75, 100]) {
  SCENES[`build-${String(pc).padStart(3, '0')}`] = (b) => oneLodge(b, 'modelled', pc === 100 ? '(L) => {}' : site(pc / 100));
}
// Set alight (a fireball or a Shade): burning, standing, darker as its health falls.
SCENES.burning = (b) => oneLodge(b, 'modelled', '(L) => { L.fire = 200; L.hp = 90; }');
// A wreck: half way through WRECK_TICKS it is charcoal (charred, the roof sunk); later it caves in.
SCENES.charred = (b) => oneLodge(b, 'modelled', '(L, T) => { L.wreck = Math.round(T.lodges.WRECK_TICKS * 0.48); }');
SCENES.collapsing = (b) => oneLodge(b, 'modelled', '(L, T) => { L.wreck = Math.round(T.lodges.WRECK_TICKS * 0.22); }');
// A red Lodge (tribe 0) and a blue one (tribe 1) side by side.
SCENES.tribes = async (b) => {
  const p = await open(b, 2, 42, '&lodge=modelled');
  await setStyle(p, 'modelled');
  await p.evaluate(() => {
    const T = window.T; T.quiet(); const m = T.m;
    const a = T.lodge(0, m.tribes[0].homeNode, 6, 14, 0, [0]);
    const c = T.lodge(1, a.node, 4, 6, 0, [0]);
    T.pair = [...T.lodges.footprintOf(m, a), ...T.lodges.footprintOf(m, c)];
  });
  await advance(p, 2, 1);
  await p.evaluate(() => { const T = window.T; T.look(T.frameOn(T.pair, 0, 0.5), 24, 0, 50); });
  return p;
};

module.exports = { SCENES };
if (require.main === module) (async () => {
  if (!out) { console.log('usage: node scripts/game11g.cjs <outdir> [scene...]\nscenes: ' + Object.keys(SCENES).join(' ')); process.exit(1); }
  fs.mkdirSync(out, { recursive: true });
  const list = want.length ? want : Object.keys(SCENES);
  for (const name of list) {
    if (!SCENES[name]) { console.log('unknown scene', name); continue; }
    const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
    try {
      const p = await SCENES[name](b);
      await p.waitForTimeout(3000);
      const info = await p.evaluate(() => { const v = window.spirit.lodgeStyle.view; return { style: window.spirit.lodgeStyle.get(), drawn: v.drawn, visible: v.visible, outline: window.spirit.lodgeStyle.outline.enabled }; });
      console.log(name, JSON.stringify(info));
      await p.screenshot({ path: path.join(out, `${name}.jpg`), type: 'jpeg', quality: QUALITY, timeout: 240000 });
      console.log('shot', name);
    } catch (e) { console.log('fail', name, e.message); }
    await b.close();
  }
})();
