// Stage 11i (items 2-4): grounding, night and pixel-look comparison shots.
// Seed 42, a paused game (never unpaused), the village of scripts/game11h.cjs.
// One page per run; every shot re-frames the camera. JPEG quality 90.
//
//   npx vite --port 5260 &
//   PORT=5260 node scripts/polish11i.cjs <outdir> <set> [tag]
//
// Sets:
//   ground: Lodge, War Lodge, Tower, Dock and Spirit Circle close, by day
//     (`ground-<tag>.jpg`, a montage, and one file each);
//   night: the village at night, default zoom and close (`night-{default,close}-<tag>.jpg`);
//   grid: the pixel-look variants at close, default and far zoom, a Lodge
//     with Kin beside it (`grid/<variant>-<zoom>.jpg`; montage `grid-<zoom>.jpg`).
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { chromium } = require('playwright');
const { open, advance } = require('./stage.cjs');

const [out, set = 'ground', tag = 'after'] = process.argv.slice(2);
const Q = 90;

function village() {
  const T = window.T; T.quiet(); const m = T.m; const h = m.tribes[0].homeNode;
  const at = {}; const lodges = [];
  const rings = [[5, 9], [7, 12], [9, 15], [12, 20], [15, 28]];
  for (const bt of [7, 6, 8, 0, 1, 2, 3, 4, 5, 0, 0, 0, 0]) {
    let r = null;
    for (const [a, z] of (bt === 7 ? [[4, 12], [8, 18], [12, 26]] : rings)) { r = T.lodge(0, h, a, z, bt, [0, 1, 2, 3]); if (r) break; }
    if (r && bt === 0) lodges.push(r.node);
    if (r && !(bt in at)) at[bt] = r;
  }
  for (const v of T.open(h, 3, 9).filter((_, k) => k % 6 === 0).slice(0, 14)) T.spawn(0, v, v % 4 === 0 ? T.ent.ROLE_EMBER : T.ent.ROLE_KIN);
  T.built = at; T.lodgeNodes = lodges;
}

async function frame(p, nodes, dist, heading, pitch, sun, away = 0) {
  await p.evaluate(([nodes, d, h, pt, s, aw]) => {
    const T = window.T;
    const ns = nodes === 'village' ? [T.m.tribes[0].homeNode, ...Object.values(T.built).map((l) => l.node)] : nodes;
    T.look(T.frameOn(ns, h, aw, 0.12), d, h, pt);
    T.sun(s);
  }, [nodes, dist, heading * Math.PI / 180, pitch, sun, away]);
  await p.waitForTimeout(2500);
}

async function shot(p, file) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  await p.screenshot({ path: file, type: 'jpeg', quality: Q, timeout: 240000 });
  console.log('shot', file);
}

const montage = (files, file, tile) => {
  execFileSync('montage', [...files, '-filter', 'point', '-resize', zn === 'close' ? '100%' : zn === 'default' ? '200%' : '300%', '-tile', tile, '-geometry', '+4+4', '-resize', '50%', '-quality', String(Q), file]);
  console.log('montage', file);
};

(async () => {
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const p = await open(b, 2, 42, '&debug=stages');
  await p.waitForFunction(() => window.spirit.models && window.spirit.models.view.ready, null, { timeout: 120000 });
  await p.evaluate(`(${village.toString()})()`);
  await advance(p, 40);
  fs.mkdirSync(out, { recursive: true });
  const nodeOf = (bt) => p.evaluate((bt) => (bt === 'circle' ? window.T.m.tribes[0].homeNode : window.T.built[bt].node), bt);
  if (set === 'ground') {
    const files = [];
    for (const [name, bt, d] of [['lodge', 0, 13], ['war_lodge', 1, 15], ['tower', 5, 13], ['dock', 7, 15], ['spirit_circle', 'circle', 15]]) {
      await frame(p, [await nodeOf(bt)], d, 20, 45, 0.95);
      const f = path.join(out, 'ground', `${name}-${tag}.jpg`);
      await shot(p, f); files.push(f);
    }
    montage(files, path.join(out, `ground-${tag}.jpg`), '3x2');
  } else if (set === 'night') {
    await frame(p, 'village', 55, 0, 71, -0.6);
    await shot(p, path.join(out, `night-default-${tag}.jpg`));
    await frame(p, [await nodeOf(0), await nodeOf(2)], 26, 20, 50, -0.6);
    await shot(p, path.join(out, `night-close-${tag}.jpg`));
    await frame(p, [await nodeOf('circle')], 18, 20, 45, -0.6);
    await shot(p, path.join(out, `night-circle-${tag}.jpg`));
    await frame(p, [await nodeOf(8)], 18, 20, 45, -0.6);
    await shot(p, path.join(out, `night-balloon-${tag}.jpg`));
  } else if (set === 'grid') {
    // Variants: [name, outline darken, outline width (px), light steps, texels per step].
    const V = JSON.parse(process.env.VARIANTS || '[["base",0.35,1,4,213.33]]');
    const zooms = [['close', 12, 40], ['default', 55, 71], ['far', 90, 71]];
    const lodge = await nodeOf(0);
    // Kin at the Lodge's door, to compare the model's pixels and outline against the unit sprites.
    await p.evaluate(() => { const T = window.T, L = T.built[0]; T.open(L.node, 2, 3).slice(0, 3).forEach((v, k) => T.spawn(0, v, k === 1 ? T.ent.ROLE_SPEAR : T.ent.ROLE_KIN)); });
    await advance(p, 2, 1);
    for (const [zn, d, pt] of zooms) {
      const files = [];
      await frame(p, [lodge], d, 20, pt, 0.95);
      for (const [vn, dk, w, st, tps] of V) {
        await p.evaluate(([dk, w, st, tps]) => {
          const M = window.spirit.models;
          M.outline.material.uniforms.uDarken.value = dk;
          M.outline.material.uniforms.uWidth.value = w;
          M.look.texelsPerStep = tps;
          M.uniforms.uTPS.value = tps;
          M.uniforms.uSteps.value = st;
        }, [dk, w, st, tps]);
        await p.waitForTimeout(800);
        // Crop round the Lodge (the middle of the screen).
        const f = path.join(out, 'grid', `${vn}-${zn}.jpg`);
        fs.mkdirSync(path.dirname(f), { recursive: true });
        await p.screenshot({ path: f, type: 'jpeg', quality: Q, clip: zn === 'close' ? { x: 340, y: 140, width: 600, height: 420 } : zn === 'default' ? { x: 490, y: 230, width: 300, height: 210 } : { x: 540, y: 265, width: 200, height: 140 } });
        console.log('shot', f);
        files.push(f);
      }
      execFileSync('montage', [...files, '-filter', 'point', '-resize', zn === 'close' ? '100%' : zn === 'default' ? '200%' : '300%', '-tile', `${Math.min(files.length, 4)}x`, '-geometry', '+4+4', '-pointsize', '22', '-quality', String(Q), path.join(out, `grid-${zn}.jpg`)]);
      // Labels: the file names in order are the variant names.
      console.log('grid', zn, V.map((v) => v[0]).join(' '));
    }
  }
  await b.close();
})().catch((e) => { console.error(e); process.exit(1); });
