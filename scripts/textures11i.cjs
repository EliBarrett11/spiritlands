// Stage 11i(1): before/after shots of the weak-texture fixes.
//   PORT=5240 node scripts/textures11i.cjs [outdir] [ids...]
// (start the dev server first: npx vite --port 5240). Writes JPEG (quality 90) into
// <outdir> (default docs/screenshots/stage-11i/textures):
//   decals_before_after.jpg          ?debug=textures' 11i(1) before/after row;
//   <id>_{day,night}_fx{on,off}.jpg  ?debug=model, close, the 11i(1) shader fixes on and off.
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const PORT = process.env.PORT || 5240;
const out = process.argv[2] || 'docs/screenshots/stage-11i/textures';
const ids = process.argv.length > 3 ? process.argv.slice(3) : ['lodge', 'tower', 'spear_lodge'];
fs.mkdirSync(out, { recursive: true });
const BASE = `http://localhost:${PORT}/spiritlands/`;
const DEFAULTS = { kin: true, yaw: 25, dist: 55, pitch: 0, sun: 'noon', tribe: 1, progress: 1, painted: false, crisp: true, stepped: true, outline: 1, half: false, shadows: true, tps: 213.33, time: 3 };

(async () => {
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const page = await b.newPage({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2 });
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') console.log('page:', m.text()); });
  page.on('pageerror', (e) => console.log('pageerror:', e.message));
  await page.goto(`${BASE}?debug=textures`, { timeout: 240000 });
  await page.waitForFunction(() => window.texturesDebug && window.texturesDebug.ready, null, { timeout: 240000 });
  await page.locator('#before-after').screenshot({ path: path.join(out, 'decals_before_after.jpg'), type: 'jpeg', quality: 90, timeout: 240000 });
  console.log('shot decals_before_after');
  await page.goto(`${BASE}?debug=model&panel=0`, { timeout: 240000 });
  await page.waitForFunction(() => window.model11g && window.model11g.ready, null, { timeout: 240000 });
  for (const id of ids) {
    await page.evaluate((bb) => window.model11g.set({ building: bb }), id);
    const info = await page.evaluate(() => window.model11g.info);
    const fp = info.size.footprint;
    const dist = 9 * Math.max(1, Math.max(fp[0], fp[1]) / 3);
    for (const sun of ['noon', 'night']) {
      for (const fx of [true, false]) {
        await page.evaluate((s) => window.model11g.set(s), { ...DEFAULTS, dist, sun, fx11i: fx });
        const file = path.join(out, `${id}_${sun === 'noon' ? 'day' : 'night'}_fx${fx ? 'on' : 'off'}.jpg`);
        await page.screenshot({ path: file, type: 'jpeg', quality: 90, timeout: 240000 });
        console.log('shot', file);
      }
    }
  }
  await b.close();
})().catch((e) => { console.error(e); process.exit(1); });
