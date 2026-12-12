// Stage 11f screenshots (Part 0 before, and the same views after): the village
// turned 0/45/90/180 degrees, the Spirit Circle with a Lodge beside it, the
// War Lodge and Balloon Lodge close up, and a stability strip per building
// (Lodge, War Lodge, Spirit Circle, Tower): 13 frames orbiting 0..60 degrees
// in 5 degree steps, then 6 frames zooming from closest to farthest at a fixed
// heading, each cropped round the building and laid out as one image.
// The world is staged with the sim's own functions in a paused game (never
// unpaused: ticks are advanced by hand) near tribe 0's home. Self-contained;
// the staging helpers follow scripts/shots11e.cjs.
//
//   npx vite --port 5190 &
//   PORT=5190 node scripts/shots11f.cjs docs/screenshots/stage-11f/before [scene...]
//
// PORT: the dev server's port (default 5173). EXTRA: appended to the game URL.
// SEED: the map (default 42). RAW: a folder to keep each strip frame's full screenshot in. Each scene runs in its own browser. Chromium uses
// SwiftShader (no GPU). Output is JPEG, quality 90. Full scenes render at
// deviceScaleFactor 2, strip frames at 1 (composed with sharp).
const { chromium } = require('playwright');
const sharp = require('sharp');
const fs = require('fs');
const path = require('path');

const [out, ...want] = process.argv.slice(2);
const PORT = process.env.PORT ?? 5173;
const EXTRA = process.env.EXTRA ?? '';
const SEED = Number(process.env.SEED ?? 42);
/** The camera's least steep look, degrees below the horizon (globeCamera.ts MIN_PITCH_DEG). */
const TILT = 40;
const QUALITY = 90;

async function open(b, dsf = 2, seed = SEED, extra = EXTRA) {
  const p = await b.newPage({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: dsf });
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
  // (Turned 45 degrees, the Shade Lodge comes nearest the camera: frame a little lower.)
  'village-045': (b) => vil(b, H0 + 45 * DEG, null, 0.24),
  'village-090': (b) => vil(b, H0 + 90 * DEG),
  'village-180': (b) => vil(b, H0 + 180 * DEG),
  // The tribe's Spirit Circle with a finished Lodge a few steps away, seen side on so both show.
  async 'circle-lodge'(b) {
    const p = await open(b);
    const ok = await p.evaluate(() => {
      const T = window.T; T.quiet(); const m = T.m;
      const c = m.entities.list.find((e) => e.id === m.tribes[0].circle);
      const l = T.lodge(0, c.node, 4, 8, 0);
      if (!l) return false;
      T.open(c.node, 3, 6).filter((_, k) => k % 7 === 0).slice(0, 5).forEach((v) => T.spawn(0, v, T.ent.ROLE_KIN));
      T.circleNode = c.node; T.lodgeObj = l;
      return true;
    });
    if (!ok) throw new Error('no Lodge spot near the circle');
    await advance(p, 40);
    await p.evaluate(() => {
      const T = window.T, l = T.lodgeObj;
      const h = T.headingFrom(T.circleNode, l.node) + Math.PI / 2;
      T.look(T.frameOn([T.circleNode, ...T.lodges.footprintOf(T.m, l)], h, 0.8), 30, h);
    });
    return p;
  },
  'warlodge-close': (b) => close(b, 1, 20, 0),
  'balloonlodge-close': (b) => close(b, 8, 26, 1.5),
  'strip-lodge': (b) => strip(b, 0),
  'strip-warlodge': (b) => strip(b, 1),
  'strip-circle': (b) => strip(b, null),
  'strip-tower': (b) => strip(b, 5),
};

// ---- Stability strips ----
// Crop box per building, in cells: width, height, and where the building's
// ground centre sits from the top (fraction of the height).
const CROP = { 0: [4.4, 4.6, 0.75], 1: [5, 4.8, 0.72], null: [8, 6.6, 0.6], 5: [3.6, 5, 0.85] };
// The orbit's camera distance per building (the Spirit Circle is wide, the Tower tall).
const ORBIT_DIST = { 0: 20, 1: 20, null: 28, 5: 24 };
const ORBIT = Array.from({ length: 13 }, (_, k) => k * 5);
const ZOOM_HEADING = 30;
const ZOOM = [13, 17, 23, 31, 42, 56];
const TILE = [220, 220];

async function strip(b, bt) {
  const p = await open(b, 1);
  await p.evaluate((bt) => {
    const T = window.T; T.quiet(); const m = T.m;
    const l = bt === null ? m.entities.list.find((e) => e.id === m.tribes[0].circle) : T.lodge(0, m.tribes[0].homeNode, 6, 14, bt);
    const foot = bt === null ? [l.node] : T.lodges.footprintOf(m, l);
    const S = window.spirit;
    const dirs = foot.map((u) => S.view.dirOf(T.loc(u)).clone().normalize());
    T.centreDir = dirs.reduce((a, d) => a.add(d), dirs[0].clone().multiplyScalar(0)).normalize();
    let cell = 0; T.graph.bfs(m.graph, l.node, 1, (u, d) => { if (d === 1 && !cell) cell = S.view.dirOf(T.loc(l.node)).clone().normalize().distanceTo(S.view.dirOf(T.loc(u)).clone().normalize()); return true; });
    T.cellAngle = cell;
    // The camera at the building's centre: dist, heading (degrees), pitch (null: the game's own for the zoom).
    T.orbit = (dist, hdeg, pitch) => {
      const dir = T.centreDir.clone();
      S.controls.lookAtDirection(dir);
      S.setSunsetAt(dir, 0.95);
      S.controls.dist = S.controls.targetDist = dist; S.controls.heading = hdeg * Math.PI / 180;
      if (pitch === null) delete S.controls.pitchDeg;
      else Object.defineProperty(S.controls, 'pitchDeg', { get: () => pitch, configurable: true });
      T.lookDir = dir;
    };
    // Where the ground centre is on screen and how many CSS pixels one cell spans there.
    T.measure = () => {
      const c = S.controls.camera, d = T.centreDir.clone();
      const r = S.controls.probe.surfaceRadius(d);
      const g = d.clone().multiplyScalar(r);
      const depth = g.clone().sub(c.position).dot(c.getWorldDirection(g.clone()));
      const f = 400 / Math.tan(c.fov * Math.PI / 360);
      const v = g.clone().project(c);
      return { x: (v.x + 1) * 640, y: (1 - v.y) * 400, px: T.cellAngle * r * f / depth, pitch: S.controls.pitchDeg };
    };
  }, bt);
  await advance(p, 40);
  // No HUD in the strip frames: hide everything but the game canvas.
  await p.evaluate(() => {
    const cv = [...document.querySelectorAll('canvas')].sort((a, b) => b.width * b.height - a.width * a.height)[0];
    for (const el of document.body.querySelectorAll('*')) if (el !== cv && !el.contains(cv)) el.style.visibility = 'hidden';
    cv.style.visibility = 'visible';
  });
  const frames = [];
  const shoot = async (dist, hdeg, pitch, label, first) => {
    await p.evaluate(([d, h, pt]) => window.T.orbit(d, h, pt), [dist, hdeg, pitch]);
    await p.waitForTimeout(first ? 4000 : 1200);
    await frames60(p);
    const m = await p.evaluate(() => window.T.measure());
    const buf = await p.screenshot({ type: 'png', timeout: 240000 });
    frames.push({ buf, m, label: label(m) });
    if (process.env.RAW) { fs.mkdirSync(process.env.RAW, { recursive: true }); fs.writeFileSync(path.join(process.env.RAW, `${bt}-${frames.length - 1}.png`), buf); }
    console.log('frame', frames[frames.length - 1].label, JSON.stringify(m));
  };
  let first = true;
  for (const h of ORBIT) { await shoot(ORBIT_DIST[bt], h, TILT, () => `${h}°`, first); first = false; }
  for (const d of ZOOM) await shoot(d, ZOOM_HEADING, null, (m) => `d${d} ${m.pitch.toFixed(0)}°`, false);
  return { strip: frames, crop: CROP[bt], dist: ORBIT_DIST[bt] };
}

// Waits for a few rendered frames.
function frames60(p) {
  return p.evaluate(() => new Promise((res) => { let n = 0; const f = () => (++n >= 3 ? res() : requestAnimationFrame(f)); requestAnimationFrame(f); }));
}

// One frame cropped round the building and scaled to a tile.
async function tile(f, crop) {
  const [wc, hc, gy] = crop, { x, y, px } = f.m;
  const w = Math.round(wc * px), h = Math.round(hc * px);
  const left = Math.round(x - w / 2), top = Math.round(y - gy * h);
  const meta = await sharp(f.buf).metadata();
  // Clamp to the screenshot, padding what falls outside with black.
  const l0 = Math.max(0, left), t0 = Math.max(0, top);
  const r0 = Math.min(meta.width, left + w), b0 = Math.min(meta.height, top + h);
  const img = await sharp(f.buf).extract({ left: l0, top: t0, width: r0 - l0, height: b0 - t0 })
    .extend({ left: l0 - left, top: t0 - top, right: left + w - r0, bottom: top + h - b0, background: '#000' })
    .png().toBuffer();
  // (A second pass: sharp resizes before it extends within one pipeline.)
  return sharp(img).resize(TILE[0], TILE[1], { fit: 'fill' }).png().toBuffer();
}

async function compose(frames, crop, file, title) {
  const pad = 4, lab = 22, head = 28, cols = 13, rows = 2;
  const W = pad + cols * (TILE[0] + pad), H = head + rows * (TILE[1] + lab + pad) + pad;
  const parts = [];
  const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}"><text x="${pad + 2}" y="20" font-family="sans-serif" font-size="17" fill="#eee">${esc(title)}</text>`;
  for (let k = 0; k < frames.length; k++) {
    const row = k < 13 ? 0 : 1, col = k < 13 ? k : k - 13;
    const x = pad + col * (TILE[0] + pad), y = head + row * (TILE[1] + lab + pad);
    parts.push({ input: await tile(frames[k], crop), left: x, top: y + lab });
    svg += `<text x="${x + 3}" y="${y + 16}" font-family="sans-serif" font-size="15" fill="#eee">${esc(frames[k].label)}</text>`;
  }
  svg += '</svg>';
  await sharp({ create: { width: W, height: H, channels: 3, background: '#222' } })
    .composite([{ input: Buffer.from(svg), left: 0, top: 0 }, ...parts])
    .jpeg({ quality: QUALITY }).toFile(file);
}

const STRIP_TITLE = {
  'strip-lodge': 'Lodge', 'strip-warlodge': 'War Lodge', 'strip-circle': 'Spirit Circle', 'strip-tower': 'Tower',
};

module.exports = { open, advance, SCENES };
if (require.main === module) (async () => {
  if (!out) { console.log('usage: node scripts/shots11f.cjs <outdir> [scene...]\nscenes: ' + Object.keys(SCENES).join(' ')); process.exit(1); }
  fs.mkdirSync(out, { recursive: true });
  const list = want.length ? want : Object.keys(SCENES);
  for (const name of list) {
    if (!SCENES[name]) { console.log('unknown scene', name); continue; }
    const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
    try {
      const r = await SCENES[name](b);
      if (r.strip) {
        await compose(r.strip, r.crop, path.join(out, `${name}.jpg`),
          `${STRIP_TITLE[name]}: orbit ${ORBIT[0]}°..${ORBIT[ORBIT.length - 1]}° at ${TILT}° tilt, distance ${r.dist} (row 1); zoom closest to farthest at ${ZOOM_HEADING}°, game pitch (row 2)`);
      } else {
        await r.waitForTimeout(3000);
        console.log(name, 'pitch', await measuredPitch(r), 'on screen', JSON.stringify(await onScreen(r)));
        await r.screenshot({ path: path.join(out, `${name}.jpg`), type: 'jpeg', quality: QUALITY, timeout: 240000 });
      }
      console.log('shot', name);
    } catch (e) { console.log('fail', name, e.message); }
    await b.close();
  }
})();
