// Stage 11g screenshots (Part 0 before, Part 7 after): the Lodge with Kin
// beside it, close up and at the default zoom, turned 0/90/180 degrees, by
// day and at night; a turntable strip; the Lodge assembling.
// The world is staged with the sim's own functions in a paused game (never
// unpaused: ticks are advanced by hand) near tribe 0's home, using the
// helpers in scripts/shots11f.cjs.
//
//   npx vite --port 5200 &
//   PORT=5200 node scripts/shots11g.cjs docs/screenshots/stage-11g/before [scene...]
//   PORT=5200 STYLE=modelled node scripts/shots11g.cjs docs/screenshots/stage-11g/after/modelled
//
// Scenes (all but turntable and assembly run by default):
//   lodge-close-000-day, lodge-close-090-day, lodge-close-180-day,
//   lodge-close-000-night, lodge-close-090-night, lodge-close-180-night,
//   lodge-default-000-day, ... lodge-default-180-night
//       close: distance 16 at the 40° tilt, HUD hidden; default: the game's
//       start distance (55) at the game's pitch for it, HUD shown.
//   turntable  the Lodge every 30° from 0° to 330°, cropped and laid out as
//              one strip (one row per style in TURNTABLE_STYLES, a comma list,
//              default STYLE).
//   assembly   a Lodge site at 0/25/50/75/100% building progress (the sim's
//              progress / BUILD_WORK; 100% is the finished Lodge), one strip.
//
// STYLE: painted (default) or modelled; modelled appends &lodge=modelled to
// the game URL. PORT: the dev server's port (default 5173). SEED: the map
// (default 42). EXTRA: appended to the URL. Each scene runs in its own
// browser. Chromium uses SwiftShader (no GPU). Output is JPEG, quality 90.
const { chromium } = require('playwright');
const sharp = require('sharp');
const fs = require('fs');
const path = require('path');
const { open, advance } = require('./shots11f.cjs');

const [out, ...want] = process.argv.slice(2);
const STYLE = process.env.STYLE ?? 'painted';
const SEED = Number(process.env.SEED ?? 42);
const EXTRA = process.env.EXTRA ?? '';
const QUALITY = 90;
const TILT = 40;
const CLOSE_DIST = 16;
/** game.ts START_DIST: the zoom a match opens at. */
const DEFAULT_DIST = 55;
const DEG = Math.PI / 180;

const extraFor = (style) => (style === 'modelled' ? '&lodge=modelled' : '') + EXTRA;

/**
 * A finished Lodge near home with Kin beside it (one by the door, one at each
 * side, one behind), in a page; `built` false leaves it a site at 0% building.
 */
async function stage(b, style, dsf = 2, built = true) {
  const p = await open(b, dsf, SEED, extraFor(style));
  const ok = await p.evaluate((built) => {
    const T = window.T; T.quiet(); const m = T.m;
    let l = null;
    if (built) l = T.lodge(0, m.tribes[0].homeNode, 6, 14, 0);
    else {
      const L = T.lodges;
      // A flat clear spot if there is one (no levelling: the ground stays as it is).
      for (const u of T.clear(m.tribes[0].homeNode, 6, 14)) {
        const g = T.loc(u);
        if (L.checkLodgeSpot(m, g.face, g.i, g.j, 0, 0) !== L.SPOT_OK) continue;
        l = L.createLodge(m, m.tribes[0], g.face, g.i, g.j, false, 0, 0);
        break;
      }
      if (l) { l.phase = L.LODGE_BUILD; l.progress = 0; l.delivered = L.costOf(l); }
    }
    if (!l) return false;
    const foot = T.lodges.footprintOf(m, l), fset = new Set(foot);
    // Kin: next to the door, and two to three steps out round the footprint.
    const near = T.open(l.door, 1, 2).filter((u) => !fset.has(u));
    if (near.length) T.spawn(0, near[0], T.ent.ROLE_KIN);
    const ring = T.open(l.node, 3, 3).filter((u) => !fset.has(u));
    for (let k = 0; k < 3 && ring.length; k++) T.spawn(0, ring[Math.floor(k * ring.length / 3)], T.ent.ROLE_KIN);
    T.l = l; T.foot = foot;
    const S = window.spirit;
    const dirs = foot.map((u) => S.view.dirOf(T.loc(u)).clone().normalize());
    T.centreDir = dirs.reduce((a, d) => a.add(d), dirs[0].clone().multiplyScalar(0)).normalize();
    let cell = 0; T.graph.bfs(m.graph, l.node, 1, (u, d) => { if (d === 1 && !cell) cell = S.view.dirOf(T.loc(l.node)).clone().normalize().distanceTo(S.view.dirOf(T.loc(u)).clone().normalize()); return true; });
    T.cellAngle = cell;
    // The camera on the Lodge's centre: dist, heading (degrees), pitch (degrees), sun height.
    T.orbit = (dist, hdeg, pitch, sun = 0.95) => {
      const dir = T.centreDir.clone();
      S.controls.lookAtDirection(dir);
      S.setSunsetAt(dir, sun);
      S.controls.dist = S.controls.targetDist = dist; S.controls.heading = hdeg * Math.PI / 180;
      Object.defineProperty(S.controls, 'pitchDeg', { get: () => pitch, configurable: true });
      T.lookDir = dir;
    };
    // The game's own pitch at a distance (GlobeCamera's getter), to pin it.
    T.gamePitch = (dist) => {
      const c = S.controls, d0 = c.dist; delete c.pitchDeg; c.dist = dist;
      const v = c.pitchDeg; c.dist = d0; return v;
    };
    // Where the ground centre is on screen and how many CSS pixels one cell spans there.
    T.measure = () => {
      const c = S.controls.camera, d = T.centreDir.clone();
      const r = S.controls.probe.surfaceRadius(d);
      const g = d.clone().multiplyScalar(r);
      const depth = g.clone().sub(c.position).dot(c.getWorldDirection(g.clone()));
      const f = 400 / Math.tan(c.fov * Math.PI / 360);
      const v = g.clone().project(c);
      return { x: (v.x + 1) * 640, y: (1 - v.y) * 400, px: T.cellAngle * r * f / depth };
    };
    return true;
  }, built);
  if (!ok) throw new Error('no Lodge spot near home');
  await advance(p, 40);
  return p;
}

function hideHud(p) {
  // Everything but the game's #app (its WebGL canvas): HUD, minimap, overlays.
  // (Keeping the other full-window canvas too left the shot black.)
  return p.evaluate(() => { for (const c of document.body.children) if (c.id !== 'app') c.style.visibility = 'hidden'; });
}

function frames(p, n = 3) {
  return p.evaluate((n) => new Promise((res) => { let k = 0; const f = () => (++k >= n ? res() : requestAnimationFrame(f)); requestAnimationFrame(f); }), n);
}

/** One view: close or default zoom, heading in degrees, day or night. */
async function view(b, zoom, hdeg, night) {
  const p = await stage(b, STYLE);
  if (zoom === 'close') await hideHud(p);
  const r = await p.evaluate(([zoom, h, night, cd, dd, tilt]) => {
    const T = window.T;
    const dist = zoom === 'close' ? cd : dd;
    const pitch = zoom === 'close' ? tilt : T.gamePitch(dist);
    T.orbit(dist, h, pitch, night ? -0.7 : 0.95);
    // Frame a little above the ground centre: the roof rises up the screen.
    const f = T.frameOn(T.foot, h * Math.PI / 180, zoom === 'close' ? 0.6 : 0);
    T.look(f, dist, h * Math.PI / 180, pitch);
    window.spirit.setSunsetAt(T.lookDir, night ? -0.7 : 0.95);
    return { pitch: +pitch.toFixed(1), facing: T.l.facing };
  }, [zoom, hdeg, night, CLOSE_DIST, DEFAULT_DIST, TILT]);
  console.log('view', zoom, hdeg, night ? 'night' : 'day', JSON.stringify(r));
  return p;
}

const SCENES = {};
for (const zoom of ['close', 'default']) for (const night of [false, true]) for (const h of [0, 90, 180]) {
  SCENES[`lodge-${zoom}-${String(h).padStart(3, '0')}-${night ? 'night' : 'day'}`] = (b) => view(b, zoom, h, night);
}
const LATER = new Set(['turntable', 'assembly']);

// ---- Strips (turntable, assembly) ----
// Crop box in cells (width, height, ground centre from the top as a fraction), tile size in pixels.
const CROP = [4.6, 4.8, 0.74];
const TILE = [240, 250];

async function tile(f) {
  const [wc, hc, gy] = CROP, { x, y, px } = f.m, s = f.dsf;
  const w = Math.round(wc * px * s), h = Math.round(hc * px * s);
  const left = Math.round(x * s - w / 2), top = Math.round(y * s - gy * h);
  const meta = await sharp(f.buf).metadata();
  const l0 = Math.max(0, left), t0 = Math.max(0, top);
  const r0 = Math.min(meta.width, left + w), b0 = Math.min(meta.height, top + h);
  const img = await sharp(f.buf).extract({ left: l0, top: t0, width: r0 - l0, height: b0 - t0 })
    .extend({ left: l0 - left, top: t0 - top, right: left + w - r0, bottom: top + h - b0, background: '#000' })
    .png().toBuffer();
  return sharp(img).resize(TILE[0], TILE[1], { fit: 'fill' }).png().toBuffer();
}

/** Rows of frames ({ buf, m, dsf, label }) with a row label each, as one JPEG. */
async function compose(rows, file, title) {
  const pad = 4, lab = 22, head = 28, side = 92;
  const cols = Math.max(...rows.map((r) => r.frames.length));
  const W = side + pad + cols * (TILE[0] + pad), H = head + rows.length * (TILE[1] + lab + pad) + pad;
  const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const parts = [];
  let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}"><text x="${pad + 2}" y="20" font-family="sans-serif" font-size="17" fill="#eee">${esc(title)}</text>`;
  for (let r = 0; r < rows.length; r++) {
    const y = head + r * (TILE[1] + lab + pad);
    svg += `<text x="${pad + 2}" y="${y + lab + TILE[1] / 2}" font-family="sans-serif" font-size="15" fill="#eee">${esc(rows[r].label)}</text>`;
    for (let k = 0; k < rows[r].frames.length; k++) {
      const x = side + pad + k * (TILE[0] + pad), f = rows[r].frames[k];
      parts.push({ input: await tile(f), left: x, top: y + lab });
      svg += `<text x="${x + 3}" y="${y + 16}" font-family="sans-serif" font-size="15" fill="#eee">${esc(f.label)}</text>`;
    }
  }
  svg += '</svg>';
  await sharp({ create: { width: W, height: H, channels: 3, background: '#222' } })
    .composite([{ input: Buffer.from(svg), left: 0, top: 0 }, ...parts])
    .jpeg({ quality: QUALITY }).toFile(file);
}

async function shoot(p, label, wait) {
  await p.waitForTimeout(wait);
  await frames(p);
  const m = await p.evaluate(() => window.T.measure());
  const buf = await p.screenshot({ type: 'png', timeout: 240000 });
  console.log('frame', label, JSON.stringify(m));
  return { buf, m, dsf: 1, label };
}

const TURN = Array.from({ length: 12 }, (_, k) => k * 30);
const TURN_DIST = 20;

async function turntableRow(b, style) {
  const p = await stage(b, style, 1);
  await hideHud(p);
  const fs_ = [];
  for (const h of TURN) {
    await p.evaluate(([d, h, t]) => window.T.orbit(d, h, t), [TURN_DIST, h, TILT]);
    fs_.push(await shoot(p, `${h}°`, fs_.length ? 1200 : 4000));
  }
  await p.close();
  return { label: style, frames: fs_ };
}

const ASSEMBLY = [0, 0.25, 0.5, 0.75, 1];

async function assemblyRow(b) {
  const p = await stage(b, STYLE, 1, false);
  await hideHud(p);
  await p.evaluate(([d, t]) => window.T.orbit(d, 30, t), [TURN_DIST, TILT]);
  const fs_ = [];
  for (const a of ASSEMBLY) {
    await p.evaluate(async (a) => {
      const T = window.T, l = T.l, S = window.spirit;
      if (a >= 1) {
        // Finished: hold the 11e rise at its end so no animation is caught half way.
        S.entityView.debugRise = 1;
        l.progress = T.lodges.BUILD_WORK; l.built = 1;
      } else l.progress = Math.round(a * T.lodges.BUILD_WORK);
    }, a);
    fs_.push(await shoot(p, `${Math.round(a * 100)}%`, fs_.length ? 2500 : 4000));
  }
  return { label: STYLE, frames: fs_ };
}

if (require.main === module) (async () => {
  if (!out) { console.log('usage: [STYLE=painted|modelled] node scripts/shots11g.cjs <outdir> [scene...]\nscenes: ' + [...Object.keys(SCENES), ...LATER].join(' ')); process.exit(1); }
  fs.mkdirSync(out, { recursive: true });
  const list = want.length ? want : Object.keys(SCENES);
  for (const name of list) {
    if (!SCENES[name] && !LATER.has(name)) { console.log('unknown scene', name); continue; }
    const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
    try {
      if (name === 'turntable') {
        const styles = (process.env.TURNTABLE_STYLES ?? STYLE).split(',');
        const rows = [];
        for (const s of styles) rows.push(await turntableRow(b, s));
        await compose(rows, path.join(out, 'turntable.jpg'), `Lodge turntable: every 30° at ${TILT}° tilt, distance ${TURN_DIST}, by day`);
      } else if (name === 'assembly') {
        const row = await assemblyRow(b);
        await compose([row], path.join(out, 'assembly.jpg'), `Lodge assembling: building progress 0..100%, heading 30°, ${TILT}° tilt, distance ${TURN_DIST}`);
      } else {
        const p = await SCENES[name](b);
        await p.waitForTimeout(3000);
        await frames(p);
        await p.screenshot({ path: path.join(out, `${name}.jpg`), type: 'jpeg', quality: QUALITY, timeout: 240000 });
      }
      console.log('shot', name);
    } catch (e) { console.log('fail', name, e.message); }
    await b.close();
  }
})();
