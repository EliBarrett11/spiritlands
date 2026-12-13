// Stage 11c (relief): frame cost of the ?debug=perf3d village (60 buildings
// of every type, 400 trees) at each quality (high, low). 11h(H): every
// building is its model, so there is one look ('models', no &look=); an
// older build can still be measured in its looks with --looks=shapes etc.
//
// Usage: start the dev server (npx vite --port 5195), then
//   node scripts/perf3d.cjs [port] [frames] [warmup] [--gpu] [--looks=flat,relief,shapes]
// Needs Playwright (global install is fine: NODE_PATH or the path below).
// --gpu launches Chromium on the machine's GPU instead of SwiftShader.
//
// Per run it records, after the warm-up: rAF intervals (ms, mean / median /
// 95th percentile), JS time inside the frame callback (ms), draw calls and
// triangles a frame (renderer.info, summed over every pass), and GPU time a
// frame where EXT_disjoint_timer_query_webgl2 is offered.
let chromium;
try { ({ chromium } = require('playwright')); } catch { ({ chromium } = require('/opt/node22/lib/node_modules/playwright')); }

const args = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const gpu = process.argv.includes('--gpu');
const looksArg = process.argv.find((a) => a.startsWith('--looks='));
const LOOKS = looksArg ? looksArg.slice(8).split(',') : ['models'];
// 11g(G): --variants=name:urlSuffix,... runs each look once per variant (the
// suffix is added to the page URL; a name ending in "-nooutline" also turns
// the Modelled Lodge outline off), and --qualities=high,low picks qualities.
// e.g. --variants=painted:&lodges=all&lodge=painted,modelled:&lodges=all&lodge=modelled
const variantsArg = process.argv.find((a) => a.startsWith('--variants='));
const VARIANTS = variantsArg ? variantsArg.slice(11).split(',').map((v) => { const i = v.indexOf(':'); return i < 0 ? { name: v, url: '' } : { name: v.slice(0, i), url: v.slice(i + 1) }; }) : [{ name: '', url: '' }];
const qualitiesArg = process.argv.find((a) => a.startsWith('--qualities='));
const QUALITIES = qualitiesArg ? qualitiesArg.slice(12).split(',') : ['high', 'low'];
const port = Number(args[0] || 5195);
const FRAMES = Number(args[1] || 200);
const WARMUP = Number(args[2] || 30);

const stat = (xs) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const mean = xs.reduce((a, b) => a + b, 0) / xs.length;
  const q = (p) => s[Math.min(s.length - 1, Math.floor(p * s.length))];
  return { mean: +mean.toFixed(2), median: +q(0.5).toFixed(2), p95: +q(0.95).toFixed(2) };
};

/** Runs in the page before the game: wraps rAF to time each callback and count the renderer's work. */
function probe() {
  const raf = window.requestAnimationFrame.bind(window);
  const p = { on: false, cb: [], dt: [], calls: [], tris: [], gpu: [], last: 0, query: null, ext: null, gl: null, pending: [] };
  window.__perf = p;
  window.requestAnimationFrame = (fn) => raf((t) => {
    const s = window.spirit;
    const info = s && s.renderer && s.renderer.info;
    if (p.on && info) { info.autoReset = false; info.reset(); }
    if (p.on && p.ext && !p.query) { p.query = p.gl.createQuery(); p.gl.beginQuery(p.ext.TIME_ELAPSED_EXT, p.query); }
    const t0 = performance.now();
    fn(t);
    const t1 = performance.now();
    if (p.on) {
      if (p.query) { p.gl.endQuery(p.ext.TIME_ELAPSED_EXT); p.pending.push(p.query); p.query = null; }
      p.pending = p.pending.filter((q) => {
        if (!p.gl.getQueryParameter(q, p.gl.QUERY_RESULT_AVAILABLE)) return true;
        if (!p.gl.getParameter(p.ext.GPU_DISJOINT_EXT)) p.gpu.push(p.gl.getQueryParameter(q, p.gl.QUERY_RESULT) / 1e6);
        p.gl.deleteQuery(q);
        return false;
      });
      p.cb.push(t1 - t0);
      if (p.last) p.dt.push(t - p.last);
      if (info) { p.calls.push(info.render.calls); p.tris.push(info.render.triangles); }
    }
    p.last = t;
  });
}

(async () => {
  const launch = gpu
    ? { args: ['--enable-gpu', '--ignore-gpu-blocklist'], headless: false }
    : { args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] };
  const browser = await chromium.launch(launch);
  const rows = [];
  for (const look of LOOKS) for (const variant of VARIANTS) {
    for (const quality of QUALITIES) {
      const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
      await page.addInitScript(probe);
      await page.goto(`http://localhost:${port}/spiritlands/?seed=1&rival=off&fog=off&debug=perf3d${look === 'models' ? '' : `&look=${look}`}${variant.url}`, { timeout: 300000 });
      await page.waitForFunction(() => window.spirit && window.spirit.entityView, null, { timeout: 300000 });
      const renderer = await page.evaluate(([q, noOutline]) => {
        const s = window.spirit;
        s.setQuality(q);
        const mv = s.models || s.lodgeStyle;
        if (noOutline && mv) mv.look.outline = false;
        const gl = s.renderer.getContext();
        const ext = gl.getExtension('EXT_disjoint_timer_query_webgl2');
        if (ext) { window.__perf.ext = ext; window.__perf.gl = gl; }
        const dbg = gl.getExtension('WEBGL_debug_renderer_info');
        return dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
      }, [quality, variant.name.endsWith('-nooutline')]);
      // Warm up (shaders compiled, textures up), then measure.
      await page.waitForFunction((n) => { window.__warm = (window.__warm || 0) + 1; return window.__warm > n; }, WARMUP, { polling: 'raf', timeout: 600000 });
      await page.evaluate(() => { window.__perf.on = true; });
      await page.waitForFunction((n) => window.__perf.cb.length >= n, FRAMES, { timeout: 1800000, polling: 1000 });
      const r = await page.evaluate(() => {
        const p = window.__perf; p.on = false;
        const s = window.spirit;
        const mv = s.models || s.lodgeStyle;
        const lv = mv && mv.view;
        return { cb: p.cb, dt: p.dt, calls: p.calls, tris: p.tris, gpu: p.gpu, relief: s.relief.stats, life: s.life.stats, modelled: lv ? { drawn: lv.drawn, visible: lv.visible, low: lv.low, outline: mv.outline ? mv.outline.enabled : null } : null };
      });
      const row = {
        look, variant: variant.name, quality, renderer, modelled: r.modelled, frames: r.cb.length,
        frameMs: stat(r.dt), jsMs: stat(r.cb), gpuMs: stat(r.gpu),
        drawCalls: stat(r.calls), triangles: stat(r.tris),
        relief: r.relief, life: r.life,
      };
      rows.push(row);
      console.log(JSON.stringify(row));
      await page.close();
    }
  }
  await browser.close();
})();
