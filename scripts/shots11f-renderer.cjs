// Stage 11f (K) screenshots: the baked buildings on the ?debug=shapes6
// turntable (src/client/proxy/turntable6.ts), every building at 0, 45, 90,
// 135 and 180 degrees by day, a night set, the Low quality, and a baked-atlas
// contact sheet per building with its seams drawn (red), keep-together areas
// (cyan) and chart edges (grey).
//
//   npx vite --port 5192 &
//   node scripts/shots11f-renderer.cjs [port] [out=docs/screenshots/stage-11f/renderer] [set...]
//
// Sets: day, night, low, atlas (default all). SwiftShader, 1280x800 at
// deviceScaleFactor 2, JPEG q90. Nothing here runs the game.
let chromium;
try { ({ chromium } = require('playwright')); } catch { ({ chromium } = require('/opt/node22/lib/node_modules/playwright')); }
const fs = require('fs');
const path = require('path');

const args = process.argv.slice(2);
const port = Number(args[0] || 5192);
const out = args[1] || 'docs/screenshots/stage-11f/renderer';
const want = args.slice(2);
const on = (s) => !want.length || want.includes(s);
// 240 px cells fit five to a row, every building in the 1280 x 800 frame.
const IDS = ['lodge', 'truth_lodge', 'ember_lodge', 'spear_lodge', 'shade_lodge', 'tower', 'dock', 'balloon_lodge', 'spirit_circle', 'campfire'];

(async () => {
  fs.mkdirSync(out, { recursive: true });
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const shot = async (name, q) => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2 });
    page.on('pageerror', (e) => console.log('pageerror', e.message));
    await page.goto(`http://localhost:${port}/spiritlands/?debug=shapes6&${q}`, { timeout: 240000 });
    await page.waitForFunction(() => (window.shapes6 && window.shapes6.ready) || window.atlas6Ready, null, { timeout: 240000 });
    await page.waitForTimeout(500);
    const file = path.join(out, `${name}.jpg`);
    await page.screenshot({ path: file, type: 'jpeg', quality: 90, timeout: 240000 });
    await page.close();
    console.log(file);
  };
  for (const yaw of [0, 45, 90, 135, 180]) if (on('day')) await shot(`day-${String(yaw).padStart(3, '0')}`, `yaw=${yaw}&size=240&sun=noon`);
  for (const yaw of [45, 135]) if (on('night')) await shot(`night-${String(yaw).padStart(3, '0')}`, `yaw=${yaw}&size=240&sun=night`);
  if (on('night')) await shot('dusk-090', 'yaw=90&size=240&sun=dusk');
  if (on('low')) await shot('low-045', 'yaw=45&size=240&sun=noon&low=1');
  if (on('atlas')) for (const id of IDS) await shot(`atlas-${id}`, `atlas=1&only=${id}&size=740`);
  await browser.close();
})();
