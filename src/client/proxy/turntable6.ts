// Stage 11e (C), reworked in stage 11f (K): ?debug=shapes6, the baked v6
// buildings on a turntable; the baked atlases with their seams; and the
// checks behind scripts/turn11e.cjs and scripts/stable11f.cjs.
//
//   &only=lodge,tower   which buildings (default all)
//   &yaw=45             hold the turn (degrees; default: spinning)
//   &pitch=55           the camera's look-down angle (degrees); &zoom=1 (distance factor, larger is farther)
//   &sun=noon|dusk|night, &tribe=0|1 (red, blue; -1 none), &size=300
//   &relief=5 (the relief amount), &unlit=1 (the baked picture without light)
//   &ortho=1&view=0..3: painted camera k's own projection (orthographic, at its pitch and azimuth)
//   &burn=0.6, &charred=1, &rise=0.5, &balloon=0 (hide the balloon): part D's looks
//   &atlas=1            the baked atlases instead: charts (grey), seams (red), keep-together areas (cyan)
//   &low=1              the Low quality (coarser mesh, 1024² atlas)
//
// window.shapes6: { ready, ids, render(), setYaw(d), setSun(s), setCamera(o), check(yaw), stable(id, frames) }.
// check(yaw) draws every building unlit with no anti-aliasing and counts,
// inside each outline, empty pixels where the shape is (holes), magenta and
// black pixels. stable(id, frames) renders the building from each frame's
// camera twice (its atlas UV, then its unlit colour) and returns, for each
// of the bake's stability sample points, its colour wherever it is seen.

import * as THREE from 'three';
import { lighting, moonDirection } from '../shaders';
import { PLANET_RADIUS } from '../planetMesh';
import { UPGRADES } from '../buildings3d';
import { ASSET_BASE } from '../assets';
import { loadLibrary6, ensureType, setMaxAnisotropy, type Type6 } from './library';
import type { Baked6Debug } from './v6';
import { ShapesView, setBalloonHidden, setBurn, setRise, type ShapePlacement } from './shapesView';

const SUNS: Record<string, THREE.Vector3> = {
  noon: new THREE.Vector3(0.45, 0.85, 0.3).normalize(),
  dusk: new THREE.Vector3(0.95, 0.06, 0.3).normalize(),
  night: new THREE.Vector3(0.6, -0.75, 0.2).normalize(),
};

export interface CheckResult { id: string; yaw: number; inside: number; holes: number; magenta: number; black: number }
export interface StableFrame { yaw: number; pitch?: number; zoom?: number }
/** Per sample point, per frame: [r, g, b, texels per pixel there] where it is seen, or null. */
export interface StableResult { id: string; frames: StableFrame[]; colours: ([number, number, number, number] | null)[][]; size: number }

export async function startTurntable6(app: HTMLElement): Promise<void> {
  const params = new URLSearchParams(location.search);
  document.body.style.background = '#1d2027';
  app.style.cssText = 'position:static;padding:8px';
  document.documentElement.style.overflow = document.body.style.overflow = 'auto';
  const head = document.createElement('div');
  head.style.cssText = 'font:13px monospace;color:#dde;margin:4px';
  head.textContent = 'loading baked v6 buildings...';
  app.append(head);
  const lib = await loadLibrary6();
  const only = params.get('only');
  const ids = [...lib.keys()].filter((id) => !only || only.split(',').includes(id)).sort();
  // The bakes' debug files (charts, seams, sample points): only this page reads them, never the game.
  const dbg = new Map<string, Baked6Debug>();
  await Promise.all(ids.map(async (id) => {
    const f = lib.get(id)!.baked.debug;
    const r = f ? await fetch(`${ASSET_BASE}${f}`).catch(() => null) : null;
    if (r?.ok) dbg.set(id, (await r.json()) as Baked6Debug);
  }));
  if (params.get('atlas') === '1') {
    await showAtlases(app, head, ids.map((id) => lib.get(id)!), dbg);
    return;
  }
  const view = new ShapesView(lib);
  view.register();
  view.low = params.get('low') === '1';
  const size = Number(params.get('size') ?? 300);
  const renderer = new THREE.WebGLRenderer({ antialias: params.get('aa') !== '0', alpha: true, preserveDrawingBuffer: true });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.setPixelRatio(1);
  renderer.setSize(size, size, false);
  setMaxAnisotropy(renderer.capabilities.getMaxAnisotropy());
  const scene = new THREE.Scene();
  scene.add(view.group);
  const reliefP = params.get('relief');
  if (reliefP !== null) view.forceRelief = Number(reliefP);
  for (const name of ['relief', 'bump', 'living'] as const) {
    const v = params.get(`up_${name}`);
    if (v !== null) UPGRADES[name] = v !== '0';
  }
  // Load every type, then draw.
  await new Promise<void>((resolve) => {
    const poll = () => (ids.every((id) => ensureType(lib.get(id)!, view.lod, view.relief()) || lib.get(id)!.state[view.lod] === 'failed') ? resolve() : setTimeout(poll, 100));
    poll();
  });
  const tribe = Number(params.get('tribe') ?? 0);
  let pitchDeg = Number(params.get('pitch') ?? 55);
  let zoom = Number(params.get('zoom') ?? 1);
  const R = PLANET_RADIUS;
  const k = 0.004;
  // Ids for part D's looks.
  ids.forEach((_, i) => {
    if (params.get('burn') !== null || params.get('charred') !== null) setBurn(i, Number(params.get('burn') ?? 1), params.get('charred') === '1');
    if (params.get('rise') !== null) setRise(i, Number(params.get('rise')));
    if (params.get('balloon') === '0') setBalloonHidden(i, true);
  });
  const place = (yawDeg: number): ShapePlacement => {
    const a = (yawDeg * Math.PI) / 180;
    return {
      origin: new THREE.Vector3(0, R, 0), up: new THREE.Vector3(0, 1, 0),
      right: new THREE.Vector3(Math.cos(a), 0, -Math.sin(a)), fwd: new THREE.Vector3(Math.sin(a), 0, Math.cos(a)),
      scale: k, sx: 1, sy: 1,
    };
  };
  const persp = new THREE.PerspectiveCamera(30, 1, 0.05, 100);
  const ortho = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.05, 100);
  const useOrtho = params.get('ortho') === '1';
  const orthoView = Math.max(0, Math.min(3, Number(params.get('view') ?? 0)));
  let cam: THREE.Camera = persp;
  const tiles = ids.map((id) => {
    const box = document.createElement('div');
    box.style.cssText = 'display:inline-block;margin:4px;vertical-align:top;text-align:center;font:11px monospace;color:#ccd';
    const c = document.createElement('canvas');
    c.width = c.height = size;
    c.style.cssText = `width:${size}px;height:${size}px;background:#2c303a`;
    box.append(c, Object.assign(document.createElement('div'), { textContent: id }));
    app.append(box);
    return { id, c, g: c.getContext('2d', { willReadFrequently: true })! };
  });
  let yaw = Number(params.get('yaw') ?? 0);
  const setSun = (name: string) => {
    const d = SUNS[name] ?? SUNS.noon!;
    lighting.uSunDir.value.copy(d);
    moonDirection(d, lighting.uMoonDir.value);
  };
  setSun(params.get('sun') ?? 'noon');
  view.unlit = params.get('unlit') === '1';
  const frame = (t: Type6, p: ShapePlacement) => {
    if (useOrtho) {
      // The painted camera of view k, exactly (with the building at yaw 0).
      const v = t.proxy.views[orthoView]!, crop = t.b6.views[orthoView]!.crop;
      const ph = (v.azimuthDeg * Math.PI) / 180, th = (v.pitchDeg * Math.PI) / 180;
      const s = v.scale;
      let l = (crop[0] - v.anchor[0]) / s, r = (crop[2] - v.anchor[0]) / s, b = (v.anchor[1] - crop[3]) / s, tp = (v.anchor[1] - crop[1]) / s;
      const half = Math.max(r - l, tp - b) / 2, cx = (l + r) / 2, cy = (b + tp) / 2;
      l = cx - half; r = cx + half; b = cy - half; tp = cy + half;
      Object.assign(ortho, { left: l * k, right: r * k, top: tp * k, bottom: b * k, near: 0.01, far: 50 });
      ortho.updateProjectionMatrix();
      const d = new THREE.Vector3(Math.sin(ph) * Math.cos(th), Math.sin(th), Math.cos(ph) * Math.cos(th));
      ortho.position.copy(p.origin).addScaledVector(d, 20);
      ortho.up.set(-Math.sin(ph) * Math.sin(th), Math.cos(th), -Math.cos(ph) * Math.sin(th));
      ortho.lookAt(p.origin);
      ortho.updateMatrixWorld(true);
      cam = ortho;
      return;
    }
    cam = persp;
    const b = t.geos[view.lod]?.boundingBox ?? new THREE.Box3(new THREE.Vector3(-400, 0, -400), new THREE.Vector3(400, 600, 400));
    const half = b.max.clone().sub(b.min).length() * 0.5 * p.scale;
    const pitch = (pitchDeg * Math.PI) / 180;
    const dist = (half / Math.tan((15 * Math.PI) / 180)) * 1.2 * zoom;
    const centre = p.origin.clone().addScaledVector(p.up, ((b.min.y + b.max.y) / 2) * p.scale);
    persp.position.set(0, Math.sin(pitch) * dist, Math.cos(pitch) * dist).add(centre);
    persp.up.set(0, 1, 0);
    persp.lookAt(centre);
    persp.updateMatrixWorld(true);
  };
  const drawTile = (i: number, y: number, clear: number, clearAlpha: number, target: THREE.WebGLRenderTarget | null = null) => {
    const t = lib.get(ids[i]!)!;
    view.begin();
    const p = place(y);
    view.add(t, p, { tribe }, i);
    frame(t, p);
    view.end();
    renderer.setRenderTarget(target);
    renderer.setClearColor(clear, clearAlpha);
    renderer.clear();
    renderer.render(scene, cam);
    renderer.setRenderTarget(null);
  };
  const draw = () => {
    tiles.forEach((tile, i) => {
      drawTile(i, yaw, 0x445566, 1);
      tile.g.clearRect(0, 0, size, size);
      tile.g.drawImage(renderer.domElement, 0, 0, size, size);
    });
  };
  const gl = renderer.getContext();
  const check = (y: number): CheckResult[] => {
    const out: CheckResult[] = [];
    const wasUnlit = view.unlit;
    ids.forEach((id, i) => {
      view.unlit = true;
      drawTile(i, y, 0x000000, 0);
      const w = renderer.domElement.width, h = renderer.domElement.height;
      const px = new Uint8Array(w * h * 4);
      gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
      // Outside: flood from the border through empty pixels.
      const outside = new Uint8Array(w * h);
      const stack: number[] = [];
      for (let x = 0; x < w; x++) stack.push(x, (h - 1) * w + x);
      for (let yy = 0; yy < h; yy++) stack.push(yy * w, yy * w + w - 1);
      while (stack.length) {
        const q = stack.pop()!;
        if (outside[q] || px[q * 4 + 3]! > 0) continue;
        outside[q] = 1;
        const x = q % w, yy = (q / w) | 0;
        if (x > 0) stack.push(q - 1);
        if (x < w - 1) stack.push(q + 1);
        if (yy > 0) stack.push(q - w);
        if (yy < h - 1) stack.push(q + w);
      }
      const r: CheckResult = { id, yaw: y, inside: 0, holes: 0, magenta: 0, black: 0 };
      for (let q = 0; q < w * h; q++) {
        if (outside[q]) continue;
        r.inside++;
        // The shape is opaque: an enclosed empty pixel is an opening between parts, not a hole in a texture.
        if (px[q * 4 + 3] === 0) continue;
        const R8 = px[q * 4]!, G8 = px[q * 4 + 1]!, B8 = px[q * 4 + 2]!;
        if (R8 > 180 && B8 > 180 && G8 < 90) r.magenta++;
        if (R8 + G8 + B8 < 4) r.black++;
      }
      out.push(r);
    });
    view.unlit = wasUnlit;
    return out;
  };
  // The stability test (scripts/stable11f.cjs): see the header.
  let rt: THREE.WebGLRenderTarget | null = null;
  const stable = (id: string, frames: StableFrame[], rtSize = size): StableResult => {
    const i = ids.indexOf(id);
    const t = lib.get(id)!;
    const samples = dbg.get(id)?.samples ?? [];
    if (!rt || rt.width !== rtSize) {
      rt?.dispose();
      // Plain RGBA8 (an sRGB target would re-encode the UV pass): the colour pass comes out linear, and is encoded below.
      rt = new THREE.WebGLRenderTarget(rtSize, rtSize, { depthBuffer: true, samples: 0 });
    }
    renderer.setSize(rtSize, rtSize, false);
    const wasUnlit = view.unlit, wasPitch = pitchDeg, wasZoom = zoom;
    const S = t.baked.atlas.size;
    const colours: ([number, number, number, number] | null)[][] = samples.map(() => []);
    const uvPx = new Uint8Array(rtSize * rtSize * 4), colPx = new Uint8Array(rtSize * rtSize * 4);
    for (const f of frames) {
      pitchDeg = f.pitch ?? wasPitch;
      zoom = f.zoom ?? 1;
      view.unlit = 2;
      drawTile(i, f.yaw, 0x000000, 0, rt);
      renderer.readRenderTargetPixels(rt, 0, 0, rtSize, rtSize, uvPx);
      view.unlit = 1;
      drawTile(i, f.yaw, 0x000000, 0, rt);
      renderer.readRenderTargetPixels(rt, 0, 0, rtSize, rtSize, colPx);
      // Pixels by the atlas cell (8 texels) they show.
      const cells = new Map<number, number[]>();
      const tu = new Float32Array(rtSize * rtSize), tv = new Float32Array(rtSize * rtSize);
      for (let q = 0; q < rtSize * rtSize; q++) {
        if (colPx[q * 4 + 3]! < 255) { tu[q] = -1; continue; }
        const u = ((uvPx[q * 4]! * 256 + uvPx[q * 4 + 1]!) / 65535) * S, v = ((uvPx[q * 4 + 2]! * 256 + uvPx[q * 4 + 3]!) / 65535) * S;
        tu[q] = u; tv[q] = v;
        const key = Math.floor(u / 8) * 4096 + Math.floor(v / 8);
        let l = cells.get(key);
        if (!l) cells.set(key, (l = []));
        l.push(q);
      }
      samples.forEach((s, si) => {
        const su = s.uv[0] * S, sv = s.uv[1] * S;
        let best = -1, bd = Infinity;
        for (let dx = -1; dx <= 1; dx++) {
          for (let dy = -1; dy <= 1; dy++) {
            const l = cells.get((Math.floor(su / 8) + dx) * 4096 + Math.floor(sv / 8) + dy);
            if (!l) continue;
            for (const q of l) {
              const d = Math.hypot(tu[q]! - su, tv[q]! - sv);
              if (d < bd) { bd = d; best = q; }
            }
          }
        }
        if (best < 0) { colours[si]!.push(null); return; }
        // Within this pixel's own footprint (texels per pixel, from its neighbours).
        const x = best % rtSize, y = (best / rtSize) | 0;
        let foot = 1;
        for (const q of [x + 1 < rtSize ? best + 1 : -1, y + 1 < rtSize ? best + rtSize : -1]) {
          if (q >= 0 && tu[q]! >= 0) foot = Math.max(foot, Math.hypot(tu[q]! - tu[best]!, tv[q]! - tv[best]!));
        }
        if (bd > foot * 0.75 + 0.5) { colours[si]!.push(null); return; }
        colours[si]!.push([toSrgb8(colPx[best * 4]!), toSrgb8(colPx[best * 4 + 1]!), toSrgb8(colPx[best * 4 + 2]!), Math.round(foot * 10) / 10]);
      });
    }
    view.unlit = wasUnlit; pitchDeg = wasPitch; zoom = wasZoom;
    renderer.setSize(size, size, false);
    return { id, frames, colours, size: rtSize };
  };
  const api = {
    ready: false, ids,
    render: draw,
    setYaw: (d: number) => { yaw = d; draw(); },
    setSun: (s: string) => { setSun(s); draw(); },
    setCamera: (o: { yaw?: number; pitch?: number; zoom?: number }) => {
      if (o.yaw !== undefined) yaw = o.yaw;
      if (o.pitch !== undefined) pitchDeg = o.pitch;
      if (o.zoom !== undefined) zoom = o.zoom;
      draw();
    },
    check,
    stable,
    samples: (id: string) => dbg.get(id)?.samples.length ?? 0,
    triangles: () => Object.fromEntries(ids.map((id) => [id, view.triangles(id)])),
  };
  (window as unknown as { shapes6: typeof api }).shapes6 = api;
  head.textContent = `baked v6 Shapes turntable${view.unlit ? ' (unlit)' : ''}: &yaw= &pitch= &zoom= &sun= &tribe= &relief= &unlit=1 &ortho=1&view=k &burn= &charred=1 &rise= &balloon=0 &atlas=1 &low=1`;
  draw();
  api.ready = true;
  if (params.get('yaw') === null) {
    let last = performance.now();
    const loop = (now: number) => {
      yaw = (yaw + ((now - last) / 1000) * 30) % 360;
      last = now;
      lighting.uTime.value = now / 1000;
      draw();
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  }
}

/** A linear 8-bit channel as sRGB 8-bit. */
function toSrgb8(v: number): number {
  const c = v / 255;
  return Math.round(255 * (c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055));
}

/** A PNG's pixels exactly as stored (a 2D canvas would premultiply them, and the colour atlas's alpha is the tribe mask). */
async function rawPixels(url: string): Promise<{ w: number; h: number; d: Uint8Array } | null> {
  try {
    const r = await fetch(url);
    if (!r.ok) return null;
    const bmp = await createImageBitmap(await r.blob(), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
    const c = document.createElement('canvas');
    const gl = c.getContext('webgl2')!;
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, bmp);
    const fb = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    const d = new Uint8Array(bmp.width * bmp.height * 4);
    gl.readPixels(0, 0, bmp.width, bmp.height, gl.RGBA, gl.UNSIGNED_BYTE, d);
    return { w: bmp.width, h: bmp.height, d };
  } catch {
    return null;
  }
}

/** Each building's baked atlas, with its charts (grey), seams (red) and keep-together areas (cyan), from the bake's label map. */
async function showAtlases(app: HTMLElement, head: HTMLElement, types: Type6[], dbg: Map<string, Baked6Debug>): Promise<void> {
  const px = Number(new URLSearchParams(location.search).get('size') ?? 1024);
  const VIEW_RGB = [[240, 240, 240], [240, 90, 90], [90, 220, 90], [90, 120, 250]];
  for (const t of types) {
    const tx = t.baked.textures;
    const d = dbg.get(t.id);
    const [colour, label] = await Promise.all([rawPixels(`${ASSET_BASE}${tx.colour}`), d ? rawPixels(`${ASSET_BASE}${d.label}`) : null]);
    if (!colour) continue;
    const S = t.baked.atlas.size;
    const box = document.createElement('div');
    box.style.cssText = 'display:inline-block;margin:4px;vertical-align:top;font:12px monospace;color:#ccd';
    const c = document.createElement('canvas');
    c.width = c.height = S;
    c.style.cssText = `width:${px}px;height:${px}px;background:#000`;
    const g = c.getContext('2d', { willReadFrequently: true })!;
    const col = { data: colour.d };
    const img = g.createImageData(S, S);
    const lab = label?.d ?? null;
    for (let q = 0; q < S * S; q++) {
      const o = q * 4;
      let r = col.data[o]!, gg = col.data[o + 1]!, b = col.data[o + 2]!;
      if (col.data[o + 3]! > 127) { r = Math.min(255, r * 0.9 + 25); gg *= 0.5; b *= 0.5; } // tribe mask: reddish
      if (lab) {
        const x = q % S, y = (q / S) | 0;
        const L = lab[o]!, A = lab[o + 1]!, C = lab[o + 2]!;
        const nb = [x + 1 < S ? o + 4 : -1, y + 1 < S ? o + S * 4 : -1, x > 0 ? o - 4 : -1, y > 0 ? o - S * 4 : -1];
        let seam = false, keepEdge = false, chartEdge = false;
        for (const p of nb) {
          if (p < 0) continue;
          if (lab[p + 2] !== C) chartEdge = true;
          else if (L > 0 && lab[p]! > 0 && lab[p] !== L) seam = true;
          if (A > 0 && lab[p + 1] !== A) keepEdge = true;
        }
        if (C === 0) { r *= 0.25; gg *= 0.25; b *= 0.25; }
        if (chartEdge) { r = gg = b = 150; }
        if (keepEdge) { r = 40; gg = 240; b = 240; }
        if (seam) { r = 255; gg = 30; b = 30; }
        if (!seam && !keepEdge && !chartEdge && L > 0 && y % 64 < 3) { const v = VIEW_RGB[L - 1]!; r = v[0]!; gg = v[1]!; b = v[2]!; }
      }
      img.data[o] = r; img.data[o + 1] = gg; img.data[o + 2] = b; img.data[o + 3] = 255;
    }
    g.putImageData(img, 0, 0);
    const m = (d?.match ?? []).map((q) => `${q.view} ${(q.off * 100).toFixed(1)}%`).join(', ');
    const cap = document.createElement('div');
    cap.textContent = `${t.id}: ${S}², ${t.baked.atlas.texelsPerUnit} texels/unit, ${d?.charts.length ?? 0} charts, ${d?.seams.length ?? 0} seams, ${d?.keep.length ?? 0} keep areas; match ${m}`;
    box.append(cap, c);
    app.append(box);
  }
  head.textContent = 'baked atlases: chart borders grey, seams red, keep-together areas cyan; dashes: the view a texel took (white front, red right, green back, blue left)';
  (window as unknown as { shapes6: { ready: boolean } }).shapes6 = { ready: true };
}
