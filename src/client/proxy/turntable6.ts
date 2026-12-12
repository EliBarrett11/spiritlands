// Stage 11e (C): ?debug=shapes6, the v6 buildings on a turntable, and the
// turning check (scripts/turn11e.cjs).
//
//   &only=lodge,tower   which buildings (default all)
//   &yaw=45             hold the turn (degrees; default: spinning)
//   &pitch=55           the camera's look-down angle (degrees)
//   &sun=noon|dusk|night, &tribe=0|1 (red, blue; -1 none), &size=300
//   &relief=5 (the relief amount), &unlit=1 (the picture as painted), &view=0..3 (every face from one view)
//   &ortho=1: the painted cameras' own projection (orthographic, at each view's pitch)
//   &burn=0.6, &charred=1, &rise=0.5, &balloon=0 (hide the painted balloon): part D's looks
//   &proxydir=proxies-standin  the stand-in bake (dev)
//
// window.shapes6: { ready, render(), setYaw(d), setSun(s), check(yaw) }.
// check(yaw) draws every building unlit at that turn with no anti-aliasing
// and counts, inside each outline (every pixel the background can't reach
// from the tile's border): empty pixels (holes), magenta pixels (unkeyed
// sheet) and streaks (the shader's stretch test, material.ts). A hole is an
// empty pixel enclosed by the picture where the shape itself is drawn (a
// second pass without the alpha test); openings between parts don't count.

import * as THREE from 'three';
import { lighting, moonDirection } from '../shaders';
import { PLANET_RADIUS } from '../planetMesh';
import { setTurning, UPGRADES } from '../buildings3d';
import { loadLibrary6, ensureType, setMaxAnisotropy, type Type6 } from './library';
import { ShapesView, setBalloonHidden, setBurn, setRise, type ShapePlacement } from './shapesView';

const SUNS: Record<string, THREE.Vector3> = {
  noon: new THREE.Vector3(0.45, 0.85, 0.3).normalize(),
  dusk: new THREE.Vector3(0.95, 0.06, 0.3).normalize(),
  night: new THREE.Vector3(0.6, -0.75, 0.2).normalize(),
};

export interface CheckResult { id: string; yaw: number; inside: number; holes: number; magenta: number; streak: number }

export async function startTurntable6(app: HTMLElement): Promise<void> {
  const params = new URLSearchParams(location.search);
  document.body.style.background = '#1d2027';
  app.style.cssText = 'position:static;padding:8px';
  document.documentElement.style.overflow = document.body.style.overflow = 'auto';
  const head = document.createElement('div');
  head.style.cssText = 'font:13px monospace;color:#dde;margin:4px';
  head.textContent = 'loading v6 buildings...';
  app.append(head);
  const lib = await loadLibrary6();
  const view = new ShapesView(lib);
  view.register();
  setTurning('fixed');
  const size = Number(params.get('size') ?? 300);
  const renderer = new THREE.WebGLRenderer({ antialias: params.get('aa') !== '0', alpha: true, preserveDrawingBuffer: true });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.setPixelRatio(1);
  renderer.setSize(size, size, false);
  setMaxAnisotropy(renderer.capabilities.getMaxAnisotropy());
  const scene = new THREE.Scene();
  scene.add(view.group);
  const only = params.get('only');
  const ids = [...lib.keys()].filter((id) => !only || only.split(',').includes(id)).sort();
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
  const pitchDeg = Number(params.get('pitch') ?? 55);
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
  view.forceView = Number(params.get('view') ?? -1);
  const frame = (t: Type6, p: ShapePlacement) => {
    if (useOrtho) {
      // The painted camera of view k, exactly (with the building at yaw 0).
      const kv = Math.max(0, view.forceView);
      const v = t.proxy.views[kv]!, crop = t.b6.views[kv]!.crop;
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
    const dist = (half / Math.tan((15 * Math.PI) / 180)) * 1.2;
    const centre = p.origin.clone().addScaledVector(p.up, ((b.min.y + b.max.y) / 2) * p.scale);
    persp.position.set(0, Math.sin(pitch) * dist, Math.cos(pitch) * dist).add(centre);
    persp.up.set(0, 1, 0);
    persp.lookAt(centre);
    persp.updateMatrixWorld(true);
  };
  const drawTile = (i: number, y: number, clear: number, clearAlpha: number) => {
    const t = lib.get(ids[i]!)!;
    view.begin();
    const p = place(y);
    view.add(t, p, { tribe }, i);
    frame(t, p);
    view.end(cam);
    renderer.setClearColor(clear, clearAlpha);
    renderer.clear();
    renderer.render(scene, cam);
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
    for (const s of view.group.children) {
      const m = (s as THREE.Mesh).material as THREE.ShaderMaterial;
      if (m.alphaToCoverage) { m.alphaToCoverage = false; m.needsUpdate = true; }
    }
    ids.forEach((id, i) => {
      view.unlit = true;
      view.begin();
      drawTile(i, y, 0x000000, 0);
      // uUnlit 2: the stretch test.
      for (const s of view.group.children) {
        const m = (s as THREE.Mesh).material as THREE.ShaderMaterial;
        if (m.uniforms?.uUnlit) m.uniforms.uUnlit.value = 2;
      }
      renderer.clear();
      renderer.render(scene, cam);
      const w = renderer.domElement.width, h = renderer.domElement.height;
      const px = new Uint8Array(w * h * 4);
      gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
      // uUnlit 3: where the shape itself is (no alpha test; cards left out).
      const geo = new Uint8Array(w * h * 4);
      for (const s of view.group.children) {
        const m = (s as THREE.Mesh).material as THREE.ShaderMaterial;
        if (m.uniforms?.uUnlit) m.uniforms.uUnlit.value = 3;
        if (s.name.startsWith('cards6')) s.visible = false;
      }
      renderer.clear();
      renderer.render(scene, cam);
      gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, geo);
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
      const r: CheckResult = { id, yaw: y, inside: 0, holes: 0, magenta: 0, streak: 0 };
      for (let q = 0; q < w * h; q++) {
        if (outside[q]) continue;
        r.inside++;
        const a = px[q * 4 + 3]!;
        // A hole: the shape is there, enclosed, but shows nothing (an opening between parts is not one).
        if (a === 0) { if (geo[q * 4 + 3]! > 0) r.holes++; continue; }
        const R8 = px[q * 4]!, G8 = px[q * 4 + 1]!, B8 = px[q * 4 + 2]!;
        if (R8 > 180 && B8 > 180 && G8 < 90) r.magenta++;
        if (a < 200) r.streak++;
      }
      out.push(r);
    });
    view.unlit = wasUnlit;
    for (const s of view.group.children) {
      const m = (s as THREE.Mesh).material as THREE.ShaderMaterial;
      if (m.uniforms?.uUnlit) m.uniforms.uUnlit.value = wasUnlit ? 1 : 0;
      if (!m.defines?.DEPTH_ONLY && !m.alphaToCoverage) { m.alphaToCoverage = true; m.needsUpdate = true; }
    }
    return out;
  };
  const api = {
    ready: false, ids,
    render: draw,
    setYaw: (d: number) => { yaw = d; draw(); },
    setSun: (s: string) => { setSun(s); draw(); },
    check,
    triangles: () => Object.fromEntries(ids.map((id) => [id, view.triangles(id)])),
  };
  (window as unknown as { shapes6: typeof api }).shapes6 = api;
  head.textContent = `v6 Shapes turntable (Fixed${view.unlit ? ', unlit' : ''}): &yaw= &pitch= &sun= &tribe= &relief= &unlit=1 &burn= &charred=1 &rise= &balloon=0`;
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
