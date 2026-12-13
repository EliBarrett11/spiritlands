// Stage 11h (H): every building is its model, in the game. Seed 42, a paused
// game (never unpaused: ticks are stepped by hand), staged with the sim's own
// functions round tribe 0's home (scripts/stage.cjs). SwiftShader, 1280x800
// at deviceScaleFactor 2, JPEG quality 90.
//
//   npx vite --port 5230 &
//   PORT=5230 node scripts/game11h.cjs docs/screenshots/stage-11h/game [scene...]
//
// Scenes:
//   village-{day,night}-{000,045}: every building type round home (and more
//     Lodges, the Spirit Circle), at the default zoom, turned 0° and 45°;
//   site-{000,050,100}: a Lodge site at that share of its build work;
//   burning: a Lodge set alight;
//   tower-manned: a Lookout Tower with a Spearbearer on its stand;
//   dock-canoe: a Dock with its new canoe waiting at the pier;
//   balloon-empty, balloon-waiting: a Balloon Lodge before and after its balloon is launched;
//   build-menu: the Build menu with its portraits;
//   ghost-green, ghost-red: the placement ghost where a Lodge fits and where it doesn't.
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');
const { open, advance } = require('./stage.cjs');

const [out, ...want] = process.argv.slice(2);
const QUALITY = 90;
const DEFAULT_DIST = 55; // the game's start distance (game.ts START_DIST)
const DEG = Math.PI / 180;

/** Every building type round home, plus four more Lodges (tribe 0); the coming-soon types too (?debug=stages). */
function village() {
  const T = window.T; T.quiet(); const m = T.m; const h = m.tribes[0].homeNode;
  const at = {}; const lodges = [];
  const rings = [[5, 9], [7, 12], [9, 15], [12, 20], [15, 28]];
  for (const bt of [7, 6, 8, 0, 1, 2, 3, 4, 5, 0, 0, 0, 0]) {
    let r = null;
    for (const [a, z] of (bt === 7 ? [[4, 12], [8, 18], [12, 26]] : rings)) { r = T.lodge(0, h, a, z, bt, [0, 1, 2, 3]); if (r) break; }
    if (r && bt === 0) lodges.push(r.node);
    if (r && !(bt in at)) at[bt] = r.node;
  }
  for (const v of T.open(h, 3, 9).filter((_, k) => k % 6 === 0).slice(0, 14)) T.spawn(0, v, v % 4 === 0 ? T.ent.ROLE_EMBER : T.ent.ROLE_KIN);
  T.built = at; T.lodgeNodes = lodges;
  return { types: Object.keys(at).length, lodges: lodges.length };
}

async function ready(p) {
  await p.waitForFunction(() => window.spirit.models && window.spirit.models.view.ready, null, { timeout: 120000 });
}

async function villageShot(b, night, heading) {
  const p = await open(b, 2, 42, '&debug=stages');
  await ready(p);
  const r = await p.evaluate(`(${village.toString()})()`);
  console.log('village', JSON.stringify(r));
  await advance(p, 40);
  await p.evaluate(([nt, d, h]) => {
    const T = window.T, m = T.m;
    const nodes = [m.tribes[0].homeNode, ...Object.values(T.built)];
    T.look(T.frameOn(nodes, h, 0, 0.12), d, h, 71);
    T.sun(nt ? -0.6 : 0.95);
  }, [night, DEFAULT_DIST, heading * DEG]);
  return p;
}

/**
 * One building of `btype` near home (tribe 0), returned as T.L, staged by
 * `stage` (source of `(L, T) => ...`), the camera on it.
 */
async function one(b, btype, stage, dist = 16, heading = 20, ticks = 2, near = [6, 14]) {
  const p = await open(b, 2, 42, '&debug=stages');
  await ready(p);
  const ok = await p.evaluate(([src, bt, nr]) => {
    const T = window.T; T.quiet(); const m = T.m;
    let L = null;
    for (const [a, z] of [nr, [4, 18], [8, 26]]) { L = T.lodge(0, m.tribes[0].homeNode, a, z, bt, [0, 1, 2, 3]); if (L) break; }
    if (!L) return false;
    T.L = L;
    T.open(L.node, 3, 5).filter((_, k) => k % 5 === 0).slice(0, 3).forEach((v) => T.spawn(0, v, T.ent.ROLE_KIN));
    (0, eval)(src)(L, T);
    return true;
  }, [stage, btype, near]);
  if (!ok) console.log('could not place btype', btype);
  await advance(p, ticks, 1);
  await p.evaluate(([d, h]) => { const T = window.T; T.look(T.frameOn(T.lodges.footprintOf(T.m, T.L), h * Math.PI / 180, 0.5), d, h * Math.PI / 180, 45); }, [dist, heading]);
  return p;
}

const site = (share) => `(L, T) => { L.built = 0; L.phase = T.lodges.LODGE_BUILD ?? 2; L.delivered = 5; L.progress = Math.round(${share} * T.lodges.BUILD_WORK); L.workers = 0; }`;

/** A tower unit: a Spearbearer at the door, then up the ladder (the sim's own towerArrived). */
const manTower = `(L, T) => {
  const k = T.spawn(0, L.door, T.ent.ROLE_SPEAR);
  k.site = L.id;
  T.combat.towerArrived(T.m, k);
}`;

const SCENES = {};
for (const night of [false, true]) {
  for (const h of [0, 45]) SCENES[`village-${night ? 'night' : 'day'}-${String(h).padStart(3, '0')}`] = (b) => villageShot(b, night, h);
}
for (const pc of [0, 50, 100]) SCENES[`site-${String(pc).padStart(3, '0')}`] = (b) => one(b, 0, pc === 100 ? '(L) => {}' : site(pc / 100));
SCENES.burning = (b) => one(b, 0, '(L) => { L.fire = 200; L.hp = 90; }');
SCENES['tower-manned'] = (b) => one(b, 5, manTower, 14, 20, 2);
// A Dock or Balloon Lodge launches one vehicle on the next tick (as if its build had just finished).
SCENES['dock-canoe'] = (b) => one(b, 7, '(L, T) => T.launch(L)', 18, 20, 4, [4, 12]);
SCENES['balloon-empty'] = (b) => one(b, 8, '(L) => {}', 18, 20, 2);
SCENES['balloon-waiting'] = (b) => one(b, 8, '(L, T) => T.launch(L)', 18, 20, 4);

/** The build tool on (the Build menu shows), the pointer over a spot; `bad`: over the Spirit Circle. */
async function ghost(b, bad) {
  const p = await villageShot(b, false, 0);
  await p.evaluate(() => { const S = window.spirit; S.build.set('lodge'); });
  // Find a screen point over a free spot (or the circle), from the sim's own check.
  const pt = await p.evaluate((bad) => {
    const S = window.spirit, T = window.T, m = T.m;
    const L = T.lodges;
    const cam = S.camera;
    let node = null;
    if (bad) node = m.tribes[0].homeNode;
    else {
      for (const u of T.clear(m.tribes[0].homeNode, 6, 16)) {
        const g = T.loc(u);
        if (L.checkLodgeSpot(m, g.face, g.i, g.j, 0, 0) === L.SPOT_OK) { node = u; break; }
      }
    }
    if (node === null) return null;
    const d = S.view.dirOf(T.loc(node)).clone().normalize().multiplyScalar(S.PLANET_RADIUS * 1.003);
    d.project(cam);
    return { x: (d.x * 0.5 + 0.5) * window.innerWidth, y: (-d.y * 0.5 + 0.5) * window.innerHeight };
  }, bad);
  if (pt) {
    await p.mouse.move(pt.x - 4, pt.y - 4);
    await p.mouse.move(pt.x, pt.y);
  } else console.log('no spot for the ghost');
  await p.waitForTimeout(1500);
  return p;
}
SCENES['build-menu'] = (b) => ghost(b, false);
SCENES['ghost-green'] = (b) => ghost(b, false);
SCENES['ghost-red'] = (b) => ghost(b, true);

module.exports = { SCENES };
if (require.main === module) (async () => {
  if (!out) { console.log('usage: node scripts/game11h.cjs <outdir> [scene...]\nscenes: ' + Object.keys(SCENES).join(' ')); process.exit(1); }
  fs.mkdirSync(out, { recursive: true });
  const list = want.length ? want : Object.keys(SCENES);
  for (const name of list) {
    if (!SCENES[name]) { console.log('unknown scene', name); continue; }
    const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
    try {
      const p = await SCENES[name](b);
      await p.waitForTimeout(3000);
      const info = await p.evaluate(() => {
        const v = window.spirit.models.view;
        return { keys: v.keys, visible: v.visible, low: v.low, ghost: v.ghost.group.visible ? { type: v.ghost.type, ok: v.ghost.ok } : null };
      });
      console.log(name, JSON.stringify(info));
      await p.screenshot({ path: path.join(out, `${name}.jpg`), type: 'jpeg', quality: QUALITY, timeout: 240000 });
      console.log('shot', name);
    } catch (e) { console.log('fail', name, e.message); }
    await b.close();
  }
})();
