// Stage 13 (client): the title with Single player / Play online, the single-
// player lobby with you and three AIs in four colours, the countdown, and the
// Green tribe close up (and ?debug=anims with all four colours).
//   npx vite --port 5270 &
//   PORT=5270 node scripts/shots13client.cjs docs/screenshots/stage-13/work-client [only]
// SwiftShader, 1280x800 at deviceScaleFactor 2, JPEG quality 90. Never unpauses a paused game.
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');
const PORT = process.env.PORT ?? 5173;
const [out, only = ''] = process.argv.slice(2);
const want = (n) => !only || only.split(',').includes(n);
(async () => {
  fs.mkdirSync(out, { recursive: true });
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const page = async (url) => {
    const p = await b.newPage({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2 });
    p.on('pageerror', (e) => console.log('pageerror ' + e.message));
    p.on('console', (m) => { if (m.type() === 'error') console.log('console', m.text()); });
    await p.goto(`http://localhost:${PORT}/spiritlands/${url}`);
    return p;
  };
  const snap = async (p, name) => {
    await p.screenshot({ path: path.join(out, name), type: 'jpeg', quality: 90, timeout: 180000 });
    console.log('wrote', name);
  };
  if (want('title') || want('lobby') || want('countdown') || want('online')) {
    const p = await page('');
    await p.waitForFunction(() => window.spirit && window.spirit.title && window.spirit.title.visible, null, { timeout: 180000 });
    await p.waitForTimeout(15000);
    if (want('title')) await snap(p, 'title.jpg');
    if (want('online')) {
      await p.click('[data-action=online]');
      await p.waitForTimeout(1200);
      await snap(p, 'title-online.jpg');
      await p.keyboard.press('Escape');
      await p.waitForTimeout(300);
    }
    if (want('lobby') || want('countdown')) {
      await p.click('[data-action=single]');
      await p.waitForTimeout(500);
      // You (Red) and three AIs: Normal, Hard, Easy, in Blue, Yellow, Green; a typed seed for the preview.
      await p.evaluate(() => {
        const L = window.spirit.lobby;
        L.name('Elliott');
        L.setSlot(1, 'ai', 1);
        L.setSlot(2, 'ai', 2);
        L.setSlot(3, 'ai', 0);
        L.settings({ seed: '42', reveal: false, speed: 1 });
      });
      await p.waitForTimeout(4000);
      if (want('lobby')) await snap(p, 'lobby-single.jpg');
      if (want('lobby')) {
        await p.click('.lb-slot[data-slot="0"] .lb-sw');
        await p.waitForTimeout(500);
        await snap(p, 'lobby-colour-picker.jpg');
        await p.click('.lb-slot[data-slot="0"] .lb-sw');
      }
      if (want('countdown')) {
        // The countdown as the lobby shows it (a SwiftShader screenshot takes longer than the 3 s it lasts,
        // so the screen's own countdown(3) is shown without starting the match).
        await p.evaluate(() => window.spirit.lobbyScreen.countdown(3));
        await p.waitForTimeout(1200);
        await snap(p, 'countdown.jpg');
      }
    }
    await p.close();
  }
  if (want('green')) {
    // You and three AIs; until the sim has tribe colours, the palette is set by hand: our tribe Green.
    const p = await page('?seed=42&ais=3');
    await p.waitForFunction(() => window.spirit && window.spirit.match, null, { timeout: 180000 });
    await p.waitForTimeout(5000);
    await p.evaluate(() => {
      const S = window.spirit;
      S.paused = true;
      S.setTribePalette([3, 2]);
      for (const d of document.querySelectorAll('div')) if (d.textContent.startsWith('fps') && d.style.position === 'fixed') d.style.display = 'none';
    });
    for (const [name, dist] of [['green-close.jpg', 18], ['green-mid.jpg', 40], ['green-far.jpg', 110]]) {
      await p.evaluate((dd) => { const S = window.spirit; S.controls.targetDist = dd; S.controls.dist = dd; S.goHome?.(); S.controls.targetDist = dd; }, dist);
      await p.waitForTimeout(2500);
      await snap(p, name);
    }
    await p.close();
  }
  if (want('anims')) {
    const p = await page('?debug=anims&seed=42');
    await p.waitForFunction(() => window.spirit && window.spirit.match, null, { timeout: 180000 });
    await p.waitForTimeout(25000);
    await p.evaluate(() => { const S = window.spirit; S.controls.dist = S.controls.targetDist; });
    await p.waitForTimeout(3000);
    await snap(p, 'anims-four-colours.jpg');
    await p.close();
  }
  if (want('sprites')) {
    const p = await page('?debug=sprites');
    await p.waitForTimeout(6000);
    const el = await p.$('h2');
    if (el) await el.scrollIntoViewIfNeeded();
    await snap(p, 'sprites-four-colours.jpg');
    await p.close();
  }
  await b.close();
})();
