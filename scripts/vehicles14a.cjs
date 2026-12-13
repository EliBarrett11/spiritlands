// Stage 14a (vehicles): in-game shots of the modelled canoe and balloon, on
// ?debug=anims (the 11b fake vehicles: they never enter the sim, which stays
// as the page has it). Each shot looks at one scene's vehicle at a zoom and
// a camera heading, with the scene's loop frozen at a moment.
//   PORT=5291 node scripts/vehicles14a.cjs <outdir> [only-name-substring]
// (start the dev server first: npx vite --port 5291). JPEG quality 90.
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const PORT = process.env.PORT || 5291;
const out = process.argv[2] || 'docs/screenshots/stage-14a/work-vehicles';
const only = process.argv[3] || '';
fs.mkdirSync(out, { recursive: true });

// [name, scene, seconds into its loop, camera distance, heading (degrees), sun height over it (default 0.7: afternoon)]
const SHOTS = [
  ['canoe_paddle_close_h0', 'paddle', 2.0, 7, 0],
  ['canoe_paddle_close_h90', 'paddle', 5.5, 7, 90],
  ['canoe_paddle_close_h200', 'paddle', 9.0, 6, 200],
  ['canoe_paddle_mid', 'paddle', 3.0, 16, 30],
  ['canoe_paddle_far', 'paddle', 3.0, 45, 30],
  ['canoe_paddle_night', 'paddle', 4.0, 8, 60, -0.5],
  ['canoe_bob_close', 'bob', 1.0, 6, 300],
  ['canoe_rock_empty', 'rock', 1.0, 6, 120],
  ['canoe_sink_0.5s', 'sink', 3.5, 7, 330],
  ['canoe_sink_1.5s', 'sink', 4.5, 7, 330],
  ['canoe_sink_2.5s', 'sink', 5.5, 7, 330],
  ['balloon_cruise_close_h0', 'cruise', 2.0, 26, 0],
  ['balloon_cruise_close_h120', 'cruise', 6.0, 22, 120],
  ['balloon_cruise_mid', 'cruise', 3.0, 30, 60],
  ['balloon_cruise_far', 'cruise', 3.0, 60, 60],
  ['balloon_cruise_dusk', 'cruise', 4.0, 24, 150, 0.06],
  ['balloon_lower_landed', 'lower', 6.0, 9, 20],
  ['balloon_lower_rising', 'lower', 8.0, 14, 20],
  ['balloon_fall_0.5s', 'fall', 3.5, 20, 300],
  ['balloon_fall_1.5s', 'fall', 4.5, 16, 300],
  ['balloon_fall_2.4s', 'fall', 5.4, 12, 300],
].filter((s) => only.split(',').some((o) => s[0].includes(o)));

(async () => {
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const page = await b.newPage({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2 });
  page.on('pageerror', (e) => console.log('pageerror:', e.message));
  page.on('console', (m) => { if (m.type() === 'error') console.log('console:', m.text().slice(0, 300)); });
  await page.goto(`http://localhost:${PORT}/spiritlands/?debug=anims&seed=1&fog=off`, { timeout: 300000 });
  await page.waitForFunction(() => window.spirit && window.spirit.vehicleDebug && window.spirit.vehicleDebug.vehicle('paddle'), null, { timeout: 300000 });
  await page.waitForTimeout(3000);
  // The direction to a fractional grid point (dirOf takes whole ones).
  await page.evaluate(() => {
    window.__dirAt = (v) => {
      const S = window.spirit, n = S.match.planet.n, x = v.x / 65536, y = v.y / 65536;
      const i0 = Math.max(0, Math.min(n - 2, Math.floor(x))), j0 = Math.max(0, Math.min(n - 2, Math.floor(y))), fx = x - i0, fy = y - j0;
      const d = (i, j) => S.view.dirOf({ face: v.face, i, j }).clone();
      return d(i0, j0).multiplyScalar((1 - fx) * (1 - fy)).add(d(i0 + 1, j0).multiplyScalar(fx * (1 - fy)))
        .add(d(i0, j0 + 1).multiplyScalar((1 - fx) * fy)).add(d(i0 + 1, j0 + 1).multiplyScalar(fx * fy)).normalize();
    };
  });
  for (const [name, scene, t, dist, heading, sun = 0.7] of SHOTS) {
    await page.evaluate(({ scene, t, dist, heading, sun }) => {
      const S = window.spirit;
      const d = S.vehicleDebug;
      d.freeze(false);
      d.seek(t);
      d.freeze(true);
      const v = d.vehicle(scene);
      const dir = window.__dirAt(v);
      S.controls.lookAtDirection(dir);
      S.controls.dist = S.controls.targetDist = dist;
      S.controls.heading = (heading * Math.PI) / 180;
      S.setSunsetAt(dir, sun);
    }, { scene, t, dist, heading, sun });
    // A few frames to settle (the vehicle's look follows its fake each frame).
    await page.waitForFunction(() => { window.__f = (window.__f || 0) + 1; if (window.__f > 6) { window.__f = 0; return true; } return false; }, null, { polling: 'raf', timeout: 600000 });
    // A few times (the camera moves with its look-at point): look at the vehicle, or past a balloon high up.
    for (let k = 0; k < 3; k++) {
      await page.evaluate(({ scene }) => {
        const S = window.spirit, v = S.vehicleDebug.vehicle(scene);
        const d = S.vehicles.view.drawn.find((x) => x.id === v.id);
        let dir = window.__dirAt(v);
        if (d && d.alt > 0) {
          // A balloon up in the air: look at the ground beyond it, so that it sits mid-screen at this pitch.
          const at = d.envelope.clone().add(d.pos).multiplyScalar(0.5);
          const up = at.clone().normalize();
          const h = at.length() - S.PLANET_RADIUS;
          const away = at.clone().sub(S.camera.position);
          away.addScaledVector(up, -away.dot(up)).normalize();
          const k = h / Math.tan((S.controls.pitchDeg * Math.PI) / 180);
          dir = up.multiplyScalar(S.PLANET_RADIUS).addScaledVector(away, k).normalize();
        }
        S.controls.lookAtDirection(dir);
      }, { scene });
      await page.waitForFunction(() => { window.__f = (window.__f || 0) + 1; if (window.__f > 3) { window.__f = 0; return true; } return false; }, null, { polling: 'raf', timeout: 600000 });
    }
    if (process.env.DEBUGB) console.log(await page.evaluate(({ scene }) => { const S = window.spirit, v = S.vehicleDebug.vehicle(scene); const d = S.vehicles.view.drawn.find((x) => x.id === v.id); const r = (p) => p && p.toArray().map((x) => +x.toFixed(2)); return JSON.stringify({ id: v.id, kind: v.kind, alt: v.alt, st: v.state, drawn: S.vehicles.view.drawn.map((x) => x.id), d: d && { pos: r(d.pos), env: r(d.envelope), alt: d.alt }, cam: r(S.camera.position), vx: v.x / 65536, vy: v.y / 65536, face: v.face }); }, { scene }));
    const file = path.join(out, `${name}.jpg`);
    await page.screenshot({ path: file, type: 'jpeg', quality: 90, timeout: 180000 });
    console.log('shot', file);
  }
  await b.close();
})().catch((e) => { console.error(e); process.exit(1); });
