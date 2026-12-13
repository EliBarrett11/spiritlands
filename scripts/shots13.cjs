// Stage 13: title and match-start screenshots (before and after).
//   npx vite --port 5260 &
//   PORT=5260 node scripts/shots13.cjs docs/screenshots/stage-13/before [extra-url-for-match]
// SwiftShader, 1280x800 at deviceScaleFactor 2, JPEG quality 90. Never unpauses a paused game.
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');
const PORT = process.env.PORT ?? 5173;
const [out, extra = ''] = process.argv.slice(2);
(async () => {
  fs.mkdirSync(out, { recursive: true });
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const shot = async (url, name, wait) => {
    const p = await b.newPage({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2 });
    p.on('pageerror', (e) => console.log('pageerror ' + e.message));
    await p.goto(`http://localhost:${PORT}/spiritlands/${url}`);
    await wait(p);
    await p.screenshot({ path: path.join(out, name), type: 'jpeg', quality: 90, timeout: 180000 });
    console.log('wrote', name);
    await p.close();
  };
  await shot('', 'title.jpg', async (p) => { await p.waitForTimeout(9000); });
  await shot(`?seed=42${extra}`, 'match-start.jpg', async (p) => {
    await p.waitForFunction(() => window.spirit && window.spirit.match, null, { timeout: 180000 });
    await p.waitForTimeout(Number(process.env.WAIT_MS || 6000));
    await p.evaluate(() => { window.spirit.paused = true; });
    await p.waitForTimeout(800);
  });
  await b.close();
})();
