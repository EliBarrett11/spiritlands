// Stage 11h (F): screenshots of one modelled building on ?debug=model.
//   PORT=5210 node scripts/model11h.cjs <id> <outdir>
// (start the dev server first: npx vite --port 5210). <id> is a registry id
// (src/client/model/registry.ts: lodge, truth_lodge, ember_lodge, spear_lodge,
// shade_lodge, tower, dock, balloon_lodge, spirit_circle, campfire).
// Writes JPEG (quality 90) shots into <outdir>:
//   <id>_side_by_side.jpg        the model beside its v6 painting (inset), default camera (11h(H): the painted 11f shape is gone);
//   <id>_turn_{000,090,180}_{day,night}.jpg   the turntable, close, a Kin at the door;
//   <id>_assembly_{000,050,100}.jpg           the site assembling.
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const PORT = process.env.PORT || 5210;
const id = process.argv[2] || 'lodge';
const out = process.argv[3] || `docs/screenshots/stage-11h/${id}`;
fs.mkdirSync(out, { recursive: true });

const DEFAULTS = { kin: true, yaw: 0, dist: 55, pitch: 0, sun: 'noon', tribe: 1, progress: 1, painted: false, crisp: true, stepped: true, outline: 1, half: false, shadows: true, tps: 213.33, time: 3 };

(async () => {
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const page = await b.newPage({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2 });
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') console.log('page:', m.text()); });
  page.on('pageerror', (e) => console.log('pageerror:', e.message));
  await page.goto(`http://localhost:${PORT}/spiritlands/?debug=model&panel=0&building=${encodeURIComponent(id)}`, { timeout: 240000 });
  await page.waitForFunction(() => window.model11g && window.model11g.ready, null, { timeout: 240000 });
  await page.evaluate((b) => window.model11g.set({ building: b }), id);
  const info = await page.evaluate(() => window.model11g.info);
  console.log(JSON.stringify({ building: info.building, placeholder: info.placeholder, size: info.size, vertices: info.vertices, triangles: info.triangles }));
  // A close view scaled to the building's footprint (16 world units suits the 3×3 Lodge).
  const fp = info.size.footprint;
  const close = 16 * Math.max(1, Math.max(fp[0], fp[1]) / 3);
  const shots = [
    ['side_by_side', {}],
    ...[0, 90, 180].flatMap((y) => ['noon', 'night'].map((sun) => [`turn_${String(y).padStart(3, '0')}_${sun === 'noon' ? 'day' : 'night'}`, { yaw: y, dist: close, painted: false, sun }])),
    ...[0, 50, 100].map((p) => [`assembly_${String(p).padStart(3, '0')}`, { dist: close, painted: false, progress: p / 100 }]),
  ];
  for (const [name, o] of shots) {
    await page.evaluate((s) => window.model11g.set(s), { ...DEFAULTS, ...o });
    const file = path.join(out, `${id}_${name}.jpg`);
    await page.screenshot({ path: file, type: 'jpeg', quality: 90, timeout: 240000 });
    console.log('shot', file);
  }
  await b.close();
})().catch((e) => { console.error(e); process.exit(1); });
