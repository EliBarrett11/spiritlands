// Stage 11g (G): the stability test (scripts/stable11f.cjs) for the Modelled
// Lodge. Turning or zooming round it, only the light may change; here the
// light is off (unlit: the texel colour as the shader picks it), so every
// fixed point on the Lodge should keep its colour exactly.
//
// Usage: start the dev server (npx vite --port 5203), then
//   node scripts/stable11g.cjs [port] [--step=5] [--tol=12] [--pitch=55] [--dist=4]
//
// Opens ?debug=model (the Modelled Lodge alone, no outline, no shadows, no
// tribe) on SwiftShader, 1200×800, and renders it every `step` degrees round
// a full turn (distance 4), and at three distances (3, 4.5, 7) at 0°, 45°
// and 135°. The sample points are 200 seeded texel centres on the tiled
// triangles of the solid mesh, each seen only where it faces the camera (n·v > 0.25) and a ray
// from the camera reaches it first. Per point: its colour in every frame that
// sees it; the deviation of an observation is the largest channel difference
// (0..255) from the point's median colour within its tier (how many screen
// pixels a texel spans: ≥3, 1–3, <1). Exits 1 if the 95th percentile of the
// ≥3 px tier is over --tol.
let chromium;
try { ({ chromium } = require('playwright')); } catch { ({ chromium } = require('/opt/node22/lib/node_modules/playwright')); }

const opt = (name, d) => { const a = process.argv.find((x) => x.startsWith(`--${name}=`)); return a ? a.slice(name.length + 3) : d; };
const port = Number(process.argv.slice(2).find((a) => !a.startsWith('--')) || 5203);
const step = Number(opt('step', 5));
const tol = Number(opt('tol', 12));
const pitch = Number(opt('pitch', 55));
/** The turn's camera distance and the three zooms (world units; a step is 2.49). Close enough that a texel covers a pixel or more. */
const TURN_DIST = Number(opt('dist', 4));
const ZOOMS = [3, 4.5, 7];

(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const page = await browser.newPage({ viewport: { width: 1200, height: 800 }, deviceScaleFactor: 1 });
  page.on('pageerror', (e) => console.error('page error:', e.message));
  await page.goto(`http://localhost:${port}/spiritlands/?debug=model&w=1200&h=800&pitch=${pitch}&painted=0&kin=0&outline=0&shadows=0&tribe=-1&panel=0&inset=0&dist=12`);
  await page.waitForFunction(() => window.model11g && window.model11g.ready, null, { timeout: 240000 });
  const frames = [];
  for (let y = 0; y < 360; y += step) frames.push({ yaw: y, dist: TURN_DIST });
  for (const y of [0, 45, 135]) for (const d of ZOOMS) frames.push({ yaw: y, dist: d });
  const t0 = Date.now();
  const r = await page.evaluate(async (frames) => {
    const M = window.model11g, { THREE, renderer, camera, meshes, cell, uniforms } = M.ctx;
    const V3 = THREE.Vector3;
    M.unlit(true);
    const tps = M.settings.tps;
    const solid = meshes[0], geo = solid.geometry;
    const pos = geo.getAttribute('position'), index = geo.getIndex();
    let seed = 11;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 2 ** 32);
    // 200 fixed points: the middles of seeded triangles big enough to cover several pixels (away from edges).
    const tri = (t) => [0, 1, 2].map((c) => new V3().fromBufferAttribute(pos, index.getX(t * 3 + c)));
    const uvA = geo.getAttribute('uv'), matA = geo.getAttribute('aMat');
    // A point of triangle t at the centre of a texel (tiles: texel = uv × TPS / tile size, as the shader), or null.
    const texelCentre = (t) => {
      const vs = [0, 1, 2].map((c) => index.getX(t * 3 + c));
      const rect = uniforms.uRects.value[Math.round(matA.getX(vs[0]))];
      const tp = vs.map((v) => [uvA.getX(v) * tps, uvA.getY(v) * tps]); // texel coordinates (unwrapped; tile size cancels)
      const cx = (tp[0][0] + tp[1][0] + tp[2][0]) / 3, cy = (tp[0][1] + tp[1][1] + tp[2][1]) / 3;
      const gx = Math.floor(cx) + 0.5, gy = Math.floor(cy) + 0.5;
      // Barycentric of (gx, gy) in the texel-space triangle.
      const [a, b, c] = tp;
      const den = (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1]);
      if (Math.abs(den) < 1e-9) return null;
      const l1 = ((b[1] - c[1]) * (gx - c[0]) + (c[0] - b[0]) * (gy - c[1])) / den;
      const l2 = ((c[1] - a[1]) * (gx - c[0]) + (a[0] - c[0]) * (gy - c[1])) / den;
      const l3 = 1 - l1 - l2;
      if (Math.min(l1, l2, l3) < 0.05) return null;
      void rect;
      const P = tri(t);
      return P[0].multiplyScalar(l1).add(P[1].multiplyScalar(l2)).add(P[2].multiplyScalar(l3));
    };
    const centres = [];
    const idx = [];
    while (idx.length < 200) {
      const t = Math.floor(rnd() * (index.count / 3));
      const [a, b, c] = tri(t);
      const area = b.clone().sub(a).cross(c.clone().sub(a)).length() / 2;
      // Tiled surfaces only (mode 0): decals and the fringe are alpha-cut, so a ray can hit their clear texels.
      const solidTile = [0, 1, 2].every((c) => geo.getAttribute('aMat').getY(index.getX(t * 3 + c)) < 0.5);
      const ctr = area > 0.0004 && solidTile ? texelCentre(t) : null;
      if (ctr) { idx.push(t); centres.push(ctr); }
    }
    const gl = renderer.getContext();
    const W = gl.drawingBufferWidth, H = gl.drawingBufferHeight;
    const px = new Uint8Array(4);
    const ray = new THREE.Raycaster();
    const colours = idx.map(() => []);
    for (const f of frames) {
      M.set({ yaw: f.yaw, dist: f.dist, progress: 1 });
      solid.updateMatrixWorld(true);
      const nm = new THREE.Matrix3().getNormalMatrix(solid.matrixWorld);
      idx.forEach((t, k) => {
        const w = centres[k].clone().applyMatrix4(solid.matrixWorld);
        // The shading normal (outwards), averaged over the corners.
        const nrm = geo.getAttribute('normal');
        const n = [0, 1, 2].reduce((s, c) => s.add(new V3().fromBufferAttribute(nrm, index.getX(t * 3 + c))), new V3()).applyMatrix3(nm).normalize();
        const toCam = camera.position.clone().sub(w);
        const d = toCam.length();
        const nv = n.dot(toCam.clone().normalize());
        if (nv < 0.25) { colours[k].push(null); return; }
        const p = w.clone().addScaledVector(n, 0.002 * cell);
        ray.set(camera.position, p.clone().sub(camera.position).normalize());
        const hit = ray.intersectObjects(meshes, false)[0];
        if (hit && hit.distance < camera.position.distanceTo(p) - 0.01 * cell) { colours[k].push(null); return; }
        const s = w.clone().project(camera);
        const x = Math.floor((s.x * 0.5 + 0.5) * W), y = Math.floor((s.y * 0.5 + 0.5) * H);
        if (x < 0 || y < 0 || x >= W || y >= H) { colours[k].push(null); return; }
        gl.readPixels(x, y, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
        const pixelWorld = (2 * d * Math.tan((camera.fov * Math.PI) / 360)) / H;
        const foot = (pixelWorld / (cell / tps)) / Math.max(nv, 0.25);
        colours[k].push([px[0], px[1], px[2], foot]);
      });
    }
    M.unlit(false);
    return { colours, frames: frames.length };
  }, frames);
  // Tiers by how many screen pixels a texel spans: big (≥3 px: a ±0.5 px
  // projection error stays inside the texel, so any change is instability),
  // mid (1–3 px: the probed pixel can land on the neighbouring texel) and
  // small (< 1 px: minified, the mip/nearest pick may change).
  const tiers = { big: [], mid: [], small: [] };
  const tierOf = (f) => (f <= 1 / 3 ? 'big' : f <= 1 ? 'mid' : 'small');
  let seen = 0;
  for (const obs of r.colours) {
    const got = obs.filter(Boolean);
    if (got.length < 2) continue;
    seen++;
    for (const name of Object.keys(tiers)) {
      const os = got.filter((o) => tierOf(o[3]) === name);
      if (os.length < 2) continue;
      const med = [0, 1, 2].map((c) => { const s = os.map((o) => o[c]).sort((a, b) => a - b); return s[s.length >> 1]; });
      for (const o of os) tiers[name].push(Math.max(Math.abs(o[0] - med[0]), Math.abs(o[1] - med[1]), Math.abs(o[2] - med[2])));
    }
  }
  if (process.env.DUMP) {
    r.colours.forEach((obs, k) => { const v = obs.map((o, f) => o && [f, o[0], o[1], o[2], +o[3].toFixed(2)]).filter(Boolean); if (v.length > 5) console.log(k, JSON.stringify(v.slice(0, 40))); });
  }
  const stat = (d) => {
    const s = [...d].sort((a, b) => a - b);
    const q = (p) => s[Math.min(s.length - 1, Math.floor(p * s.length))] ?? 0;
    return { n: s.length, exact: `${((s.filter((x) => x === 0).length / Math.max(1, s.length)) * 100).toFixed(1)}%`, within: `${((s.filter((x) => x <= tol).length / Math.max(1, s.length)) * 100).toFixed(1)}%`, median: q(0.5), p95: q(0.95), max: s[s.length - 1] ?? 0 };
  };
  const row = { frames: r.frames, points: 200, seen, big: stat(tiers.big), mid: stat(tiers.mid), small: stat(tiers.small), seconds: Math.round((Date.now() - t0) / 1000) };
  console.log(JSON.stringify(row));
  await browser.close();
  process.exit(row.big.p95 > tol ? 1 : 0);
})();
