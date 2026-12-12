// Stage 11e (C), part 8: the 360-degree turning check.
//
// Usage: start the dev server (npx vite --port 5182), then
//   node scripts/turn11e.cjs [port] [--step=15] [--pitch=55] [--only=lodge,tower] [--proxydir=proxies-standin] [--size=256]
//
// Opens ?debug=shapes6 (src/client/proxy/turntable6.ts) on SwiftShader and,
// for every v6 building, every `step` degrees round a full turn, draws it
// unlit with no anti-aliasing and counts inside its outline (the pixels the
// background can't reach from the border): empty pixels (holes), magenta
// (unkeyed sheet) and streaks (one texel smeared over 4+ px one way while
// the other way is not: the shader's stretch test). Prints a JSON line per
// building and a table; exits 1 if any turn has a hole or magenta share
// over --max (default 0.2%) or streaks over --maxStreak (default 5%).
// A hole counts only where the shape itself is drawn (openings between parts,
// such as the Tower's legs, are not holes).
let chromium;
try { ({ chromium } = require('playwright')); } catch { ({ chromium } = require('/opt/node22/lib/node_modules/playwright')); }

const opt = (name, d) => { const a = process.argv.find((x) => x.startsWith(`--${name}=`)); return a ? a.slice(name.length + 3) : d; };
const port = Number(process.argv.slice(2).find((a) => !a.startsWith('--')) || 5182);
const step = Number(opt('step', 15));
const pitch = Number(opt('pitch', 55));
const size = Number(opt('size', 256));
const only = opt('only', '');
const dir = opt('proxydir', '');
const max = Number(opt('max', 0.002));
const maxStreak = Number(opt('maxStreak', 0.05));

(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 300)); });
  const q = `debug=shapes6&yaw=0&aa=0&size=${size}&pitch=${pitch}${only ? `&only=${only}` : ''}${dir ? `&proxydir=${dir}` : ''}`;
  await page.goto(`http://localhost:${port}/spiritlands/?${q}`, { timeout: 180000 });
  await page.waitForFunction(() => window.shapes6 && window.shapes6.ready, null, { timeout: 180000 });
  const rows = {};
  for (let yaw = 0; yaw < 360; yaw += step) {
    const res = await page.evaluate((y) => window.shapes6.check(y), yaw);
    for (const r of res) (rows[r.id] ??= []).push(r);
  }
  let bad = 0;
  const table = [];
  for (const [id, rs] of Object.entries(rows)) {
    const share = (k) => rs.map((r) => (r.inside ? r[k] / r.inside : 0));
    const worst = (k) => { const s = share(k); const m = Math.max(...s); return { max: m, at: rs[s.indexOf(m)].yaw }; };
    const h = worst('holes'), mg = worst('magenta'), st = worst('streak');
    const fail = h.max > max || mg.max > max || st.max > maxStreak || rs.some((r) => r.inside === 0);
    if (fail) bad++;
    const line = { id, turns: rs.length, holes: h, magenta: mg, streak: st, empty: rs.filter((r) => r.inside === 0).map((r) => r.yaw), ok: !fail };
    console.log(JSON.stringify(line));
    table.push(`| ${id} | ${(h.max * 100).toFixed(2)}% (${h.at}°) | ${(mg.max * 100).toFixed(2)}% (${mg.at}°) | ${(st.max * 100).toFixed(2)}% (${st.at}°) | ${fail ? 'FAIL' : 'ok'} |`);
  }
  console.log(`\n| Building | Worst holes | Worst magenta | Worst streaks | |\n| --- | --- | --- | --- | --- |\n${table.join('\n')}`);
  if (errors.length) console.log('page errors:', errors.slice(0, 5));
  await browser.close();
  process.exit(bad ? 1 : 0);
})();
