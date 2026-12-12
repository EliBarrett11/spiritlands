// ?debug=proxies (stage 11c, Shapes): every building's proxy against its pictures.
//
// Match (the default): for each building, the flat picture, the proxy drawn
// unlit from the painted camera, the difference (red: picture pixels the
// proxy misses or gets wrong; blue: proxy pixels where the picture is
// clear), the proxy's wireframe over the picture, and the match score (the
// share of the picture's pixels that differ). The same again from the back
// camera against the back picture, with relief and living layers off.
//
// &view=turn: every building lit, turning on a turntable under a moving sun
// (&yaw=45 holds the turn, &sun=noon|dusk|night holds the sun; &mode=painted
// shows every face from the front picture; &relief=0 turns relief off).
//
// window.proxyDebug: { ready, scores, render(), setYaw(deg), setSun(name) }.

import * as THREE from 'three';
import { ASSET_BASE, loadAtlas } from './assets';
import { packAtlas } from './spriteAtlas';
import { lighting, moonDirection } from './shaders';
import { PLANET_RADIUS } from './planetMesh';
import { loadProxyLibrary, type ProxyType } from './proxy/library';
import { ROUND, ShapesView, type ShapePlacement } from './proxy/shapesView11c'; // 11e(C): the 11c view moved (the game draws v6 now)
import { projectRaw, toBackSpace, viewDirection, screenUpDirection } from './proxy/projection';
import { setTurning, UPGRADES } from './buildings3d';

/** A pixel differs if its colour is this far off (sum of |r|, |g|, |b|, 0..765). */
const DIFF_RGB = 60;
const SCALE = 2;

interface Score { front: number; back: number | null; frontPx: number; backPx: number; backShift?: [number, number, number] }

const params = new URLSearchParams(location.search);

function canvas(w: number, h: number, title?: string): { c: HTMLCanvasElement; g: CanvasRenderingContext2D; box: HTMLDivElement } {
  const box = document.createElement('div');
  box.style.cssText = 'display:inline-block;margin:4px;vertical-align:top;text-align:center;font:11px monospace;color:#ccd';
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  c.style.cssText = `width:${w}px;height:${h}px;background:#2c303a;image-rendering:pixelated`;
  box.append(c);
  if (title) box.append(Object.assign(document.createElement('div'), { textContent: title }));
  return { c, g: c.getContext('2d', { willReadFrequently: true })!, box };
}

function loadImage(url: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

const SUNS: Record<string, THREE.Vector3> = {
  noon: new THREE.Vector3(0.45, 0.85, 0.3).normalize(),
  dusk: new THREE.Vector3(0.95, 0.06, 0.3).normalize(),
  night: new THREE.Vector3(0.6, -0.75, 0.2).normalize(),
};

export async function startProxyDebug(app: HTMLElement): Promise<void> {
  document.body.style.background = '#1d2027';
  app.style.cssText = 'position:static;padding:8px';
  document.documentElement.style.overflow = document.body.style.overflow = 'auto';
  document.documentElement.style.height = document.body.style.height = 'auto';
  const head = document.createElement('div');
  head.style.cssText = 'font:13px monospace;color:#dde;margin:4px';
  head.textContent = 'loading proxies...';
  app.append(head);
  const atlas = await loadAtlas();
  const packed = await packAtlas(atlas, []);
  const lib = await loadProxyLibrary(packed);
  const view = new ShapesView(lib);
  const renderer = new THREE.WebGLRenderer({ antialias: false, alpha: true, preserveDrawingBuffer: true });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.setPixelRatio(1);
  const scene = new THREE.Scene();
  scene.add(view.group);
  const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 10);
  const scores: Record<string, Score> = {};
  const api = {
    ready: false, scores,
    render: () => {}, setYaw: (_d: number) => {}, setSun: (_s: string) => {},
  };
  (window as unknown as { proxyDebug: typeof api }).proxyDebug = api;
  const R = PLANET_RADIUS;
  // One building at a time, at the planet's top, one raw pixel to `k` world units.
  const k = 0.004;
  const place = (yawDeg: number): ShapePlacement => {
    const a = (yawDeg * Math.PI) / 180;
    return {
      origin: new THREE.Vector3(0, R, 0), up: new THREE.Vector3(0, 1, 0),
      right: new THREE.Vector3(Math.cos(a), 0, -Math.sin(a)), fwd: new THREE.Vector3(Math.sin(a), 0, Math.cos(a)),
      scale: k, sx: 1, sy: 1,
    };
  };
  // The painted camera (front or back) round a building placed with place(0).
  const paintedCamera = (t: ProxyType, back: boolean): { w: number; h: number } | null => {
    const raw = back ? t.back : t.front;
    if (!raw) return null;
    const s = back ? raw.scale ?? 1 : 1;
    const th = raw.angleDeg;
    const d = viewDirection(th, back), u = screenUpDirection(th, back);
    const [x0, y0, x1, y1] = raw.crop;
    cam.left = (x0 - raw.anchorX) * s * k;
    cam.right = (x1 - raw.anchorX) * s * k;
    cam.top = (raw.anchorRow - y0) * s * k;
    cam.bottom = (raw.anchorRow - y1) * s * k;
    cam.near = 1;
    cam.far = 4000 * k + 100;
    cam.position.set(d.x, d.y, d.z).multiplyScalar(2000 * k + 50).add(new THREE.Vector3(0, R, 0));
    cam.up.set(u.x, u.y, u.z);
    cam.lookAt(0, R, 0);
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld(true);
    const w = back ? (t.backPixels?.w ?? 1) : t.frameW, h = back ? (t.backPixels?.h ?? 1) : t.frameH;
    return { w, h };
  };
  const drawOne = (t: ProxyType, p: ShapePlacement, unlit: boolean) => {
    view.begin();
    view.add(t, p, { tribe: -1 });
    view.end(cam);
    for (const m of view.group.children) {
      const mat = (m as THREE.Mesh).material as THREE.ShaderMaterial;
      if (mat.uniforms?.uUnlit) mat.uniforms.uUnlit.value = unlit ? 1 : 0;
    }
  };
  // Reads the renderer's pixels (rows from the top).
  const read = (w: number, h: number): Uint8ClampedArray => {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const g = c.getContext('2d', { willReadFrequently: true })!;
    g.drawImage(renderer.domElement, 0, 0, w, h);
    return g.getImageData(0, 0, w, h).data;
  };
  const compare = (ref: Uint8ClampedArray, got: Uint8ClampedArray, w: number, h: number, out: ImageData, ignore?: Uint8Array): { score: number; px: number } => {
    let n = 0, bad = 0;
    const o = out.data;
    for (let i = 0; i < w * h; i++) {
      const ra = ref[i * 4 + 3]! > 127, ga = got[i * 4 + 3]! > 127;
      const ign = ignore?.[i] === 1;
      if (ra) n++;
      let miss = false, extra = false;
      if (ign) { /* the back picture leaves this part out */ } else if (ra && !ga) miss = true;
      else if (!ra && ga) extra = true;
      else if (ra && ga) {
        const d = Math.abs(ref[i * 4]! - got[i * 4]!) + Math.abs(ref[i * 4 + 1]! - got[i * 4 + 1]!) + Math.abs(ref[i * 4 + 2]! - got[i * 4 + 2]!);
        if (d > DIFF_RGB) miss = true;
      }
      if (miss) bad++;
      const grey = ra ? (ref[i * 4]! + ref[i * 4 + 1]! + ref[i * 4 + 2]!) / 9 : 20;
      o[i * 4] = miss ? 255 : grey;
      o[i * 4 + 1] = miss ? 30 : grey;
      o[i * 4 + 2] = extra ? 255 : miss ? 30 : grey;
      o[i * 4 + 3] = 255;
    }
    return { score: n ? bad / n : 0, px: n };
  };
  const wire = (g: CanvasRenderingContext2D, t: ProxyType, back: boolean, sx: number, sy: number) => {
    const raw = back ? t.back! : t.front;
    const [x0, y0] = raw.crop;
    g.lineWidth = 1;
    t.faces.forEach((f, i) => {
      if (back && f.frontOnly) return;
      g.strokeStyle = `hsl(${(f.part * 67) % 360} 90% 60%)`;
      g.beginPath();
      f.pts.forEach((q, j) => {
        let [x, y, z] = [q.x, q.y, q.z];
        if (back) [x, y, z] = toBackSpace(x, y, z, raw);
        const [rx, ry] = projectRaw(x, y, z, raw);
        const px = (rx - x0) * sx, py = (ry - y0) * sy;
        if (j === 0) g.moveTo(px, py); else g.lineTo(px, py);
      });
      g.closePath();
      g.stroke();
      void i;
    });
  };

  const mode = params.get('view') ?? 'match';
  if (mode === 'turn') {
    await turntable(app, head, lib, view, renderer, scene, place, api);
    return;
  }

  // ---------------- Match
  UPGRADES.living = false;
  view.forceRelief = false;
  head.textContent = 'Shapes match: picture | proxy from the painted camera | difference | wireframe   (score: share of the picture\'s pixels that differ)';
  const onlyIds = params.get('only')?.split(',');
  for (const t of lib.values()) {
    if (onlyIds && !onlyIds.includes(t.id)) continue;
    const row = document.createElement('div');
    row.style.cssText = 'margin:6px 0;border-top:1px solid #444';
    app.append(row);
    const label = document.createElement('div');
    label.style.cssText = 'font:13px monospace;color:#fe9;margin:4px';
    row.append(label);
    const img = await loadImage(`${ASSET_BASE}${t.vs.views.front?.file}`);
    const w = t.frameW, h = t.frameH;
    const pic = canvas(w, h, 'picture');
    if (img) pic.g.drawImage(img, 0, 0);
    const ref = pic.g.getImageData(0, 0, w, h).data;
    // Front: every face from the front picture, the way the painted camera saw it.
    view.forceMode = 'turned';
    paintedCamera(t, false);
    renderer.setSize(w * SCALE, h * SCALE, false);
    drawOne(t, place(0), true);
    renderer.setClearColor(0x000000, 0);
    renderer.clear();
    renderer.render(scene, cam);
    const got = read(w, h);
    const px = canvas(w, h, 'proxy');
    px.g.putImageData(new ImageData(new Uint8ClampedArray(got), w, h), 0, 0);
    const df = canvas(w, h, 'difference');
    const di = df.g.createImageData(w, h);
    const fr = compare(ref, got, w, h, di);
    df.g.putImageData(di, 0, 0);
    const wf = canvas(w, h, 'wireframe');
    if (img) wf.g.drawImage(img, 0, 0);
    wire(wf.g, t, false, w / (t.front.crop[2] - t.front.crop[0]), h / (t.front.crop[3] - t.front.crop[1]));
    row.append(pic.box, px.box, df.box, wf.box);
    const sc: Score = { front: fr.score, back: null, frontPx: fr.px, backPx: 0 };
    // Back: from the back camera against the back picture (relief and living off).
    if (t.back && t.backPixels) {
      const bw0 = t.backPixels.w, bh0 = t.backPixels.h;
      const shrink = t.backIsRaw ? Math.min(1, 420 / Math.max(bw0, bh0)) : 1; // processed backs at 1:1 (exact)
      const bw = Math.round(bw0 * shrink), bh = Math.round(bh0 * shrink);
      const bp = canvas(bw, bh, 'back picture');
      const tmp = document.createElement('canvas');
      tmp.width = bw0;
      tmp.height = bh0;
      tmp.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(t.backPixels.rgba), bw0, bh0), 0, 0);
      bp.g.imageSmoothingEnabled = false;
      bp.g.drawImage(tmp, 0, 0, bw, bh);
      const bref = bp.g.getImageData(0, 0, bw, bh).data;
      view.forceMode = 'back';
      paintedCamera(t, true);
      renderer.setSize(bw * SCALE, bh * SCALE, false);
      drawOne(t, place(0), true);
      renderer.clear();
      renderer.render(scene, cam);
      const bgot = read(bw, bh);
      // Parts the back picture leaves out (the lodge's lantern) don't count.
      const ignore = new Uint8Array(bw * bh);
      if (t.faces.some((f) => f.frontOnly)) {
        const onlyFront = t.faces.filter((f) => f.frontOnly);
        const ig = canvas(bw, bh);
        ig.g.fillStyle = '#fff';
        const raw = t.back;
        for (const f of onlyFront) {
          ig.g.beginPath();
          f.pts.forEach((q, j) => {
            const [x, y, z] = toBackSpace(q.x, q.y, q.z, raw);
            const [rx, ry] = projectRaw(x, y, z, raw);
            const X = (rx - raw.crop[0]) * shrink * (bw0 / (raw.crop[2] - raw.crop[0])), Y = (ry - raw.crop[1]) * shrink * (bh0 / (raw.crop[3] - raw.crop[1]));
            if (j === 0) ig.g.moveTo(X, Y); else ig.g.lineTo(X, Y);
          });
          ig.g.fill();
        }
        const d = ig.g.getImageData(0, 0, bw, bh).data;
        for (let i = 0; i < bw * bh; i++) if (d[i * 4 + 3]! > 0) ignore[i] = 1;
      }
      const bpx = canvas(bw, bh, 'proxy from the back');
      bpx.g.putImageData(new ImageData(new Uint8ClampedArray(bgot), bw, bh), 0, 0);
      const bdf = canvas(bw, bh, 'difference');
      const bdi = bdf.g.createImageData(bw, bh);
      const br = compare(bref, bgot, bw, bh, bdi, ignore);
      bdf.g.putImageData(bdi, 0, 0);
      const bwf = canvas(bw, bh, 'wireframe');
      bwf.g.drawImage(bp.c, 0, 0);
      wire(bwf.g, t, true, bw / (t.back.crop[2] - t.back.crop[0]), bh / (t.back.crop[3] - t.back.crop[1]));
      const row2 = document.createElement('div');
      row.append(row2);
      row2.append(bp.box, bpx.box, bdf.box, bwf.box);
      sc.back = br.score;
      // Diagnosis: the best whole-pixel shift of the render against the picture.
      let best: [number, number, number] = [0, 0, br.score];
      for (let dy = -3; dy <= 3; dy++) {
        for (let dx = -3; dx <= 3; dx++) {
          const sh = new Uint8ClampedArray(bgot.length);
          for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) {
            const sx = x - dx, sy = y - dy;
            if (sx < 0 || sy < 0 || sx >= bw || sy >= bh) continue;
            for (let c = 0; c < 4; c++) sh[(y * bw + x) * 4 + c] = bgot[(sy * bw + sx) * 4 + c]!;
          }
          const r = compare(bref, sh, bw, bh, bdf.g.createImageData(bw, bh), ignore);
          if (r.score < best[2]) best = [dx, dy, r.score];
        }
      }
      sc.backShift = best;
      sc.backPx = br.px;
    }
    scores[t.id] = sc;
    label.textContent = `${t.id}: front ${(sc.front * 100).toFixed(2)}%` + (sc.back !== null ? `   back ${(sc.back * 100).toFixed(2)}%${t.backIsRaw ? ' (raw back painting)' : ''}` : '   (no back picture)')
      + `   ${t.faces.length} faces`;
  }
  view.forceMode = null;
  api.ready = true;
  head.textContent += '   - done';
}

async function turntable(
  app: HTMLElement, head: HTMLDivElement, lib: Map<string, ProxyType>, view: ShapesView, renderer: THREE.WebGLRenderer, scene: THREE.Scene,
  place: (yaw: number) => ShapePlacement, api: { ready: boolean; render: () => void; setYaw: (d: number) => void; setSun: (s: string) => void },
): Promise<void> {
  setTurning('fixed');
  const modeParam = params.get('mode');
  view.forceMode = modeParam === 'painted' ? 'painted' : modeParam === 'back' ? 'back' : null;
  if (params.get('relief') === '0') view.forceRelief = false;
  for (const name of ['back', 'relief', 'bump', 'living'] as const) {
    const v = params.get(name);
    if (v !== null) UPGRADES[name] = v !== '0';
  }
  const yawParam = params.get('yaw');
  const sunParam = params.get('sun');
  let yaw = yawParam !== null ? Number(yawParam) : 0;
  let sun = sunParam ?? 'noon';
  const only = params.get('only');
  const ids = [...lib.keys()].filter((id) => !only || only.split(',').includes(id));
  const size = Number(params.get('size') ?? 300);
  const cam = new THREE.PerspectiveCamera(30, 1, 0.05, 100);
  const tiles = ids.map((id) => {
    const t = canvas(size, size, id);
    app.append(t.box);
    return { id, ...t };
  });
  head.textContent = 'Shapes turntable (lit, Fixed): &yaw= holds the turn, &sun=noon|dusk|night, &mode=painted|back, &relief=0';
  renderer.setSize(size, size, false);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  const setSun = (name: string) => {
    sun = name;
    const d = SUNS[name] ?? SUNS.noon!;
    lighting.uSunDir.value.copy(d);
    moonDirection(d, lighting.uMoonDir.value);
  };
  setSun(sun);
  const draw = () => {
    for (const tile of tiles) {
      const t = lib.get(tile.id)!;
      view.begin();
      // The round ones always face the camera (see ShapesView).
      const p = place(ROUND.has(t.id) ? 0 : yaw);
      view.add(t, p, { tribe: 0 });
      // Framed round the building's bounds (turned with it), at the painted pitch, from the front.
      const b = t.arrays.values().next().value?.bounds ?? [-600, 0, -600, 600, 900, 600];
      const half = Math.hypot(b[3] - b[0], b[5] - b[2], b[4] - b[1]) * 0.5 * p.scale;
      const pitch = (55 * Math.PI) / 180;
      const dist = half / Math.tan((15 * Math.PI) / 180) * 1.1;
      const centre = p.origin.clone()
        .addScaledVector(p.right, ((b[0] + b[3]) / 2) * p.scale)
        .addScaledVector(p.up, ((b[1] + b[4]) / 2) * p.scale)
        .addScaledVector(p.fwd, ((b[2] + b[5]) / 2) * p.scale);
      cam.position.set(0, Math.sin(pitch) * dist, Math.cos(pitch) * dist).add(centre);
      cam.up.set(0, 1, 0);
      cam.lookAt(centre);
      cam.updateMatrixWorld(true);
      view.end(cam);
      renderer.setClearColor(0x445566, 1);
      renderer.clear();
      renderer.render(scene, cam);
      tile.g.clearRect(0, 0, size, size);
      tile.g.drawImage(renderer.domElement, 0, 0, size, size);
    }
  };
  api.render = draw;
  api.setYaw = (d: number) => { yaw = d; draw(); };
  api.setSun = (s: string) => { setSun(s); draw(); };
  draw();
  api.ready = true;
  if (yawParam === null) {
    let last = performance.now();
    const loop = (now: number) => {
      const dt = (now - last) / 1000;
      last = now;
      yaw = (yaw + dt * 30) % 360;
      if (sunParam === null) {
        const a = now / 1000 * 0.4;
        lighting.uSunDir.value.set(Math.cos(a) * 0.8, 0.55 + 0.4 * Math.sin(a * 0.5), Math.sin(a) * 0.8).normalize();
        moonDirection(lighting.uSunDir.value, lighting.uMoonDir.value);
      }
      lighting.uTime.value = now / 1000;
      draw();
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  }
}
