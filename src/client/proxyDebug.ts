// ?debug=proxies (stage 11e, part B): every building's four-view proxy against its four painted views.
//
// Match (the default): for each building and each of its four views (front,
// right, back, left), the view's picture, the proxy drawn unlit from that
// view's fitted camera with the baked view weights (as the game wraps it),
// the difference (red: picture pixels the proxy misses or gets wrong; blue:
// proxy pixels where the picture is clear) and the proxy's wireframe over the
// picture, with the match score: the share of the view's pixels that differ.
// Then the building on a turntable, lit, turning (&yaw=45 holds the turn).
//
// &id=lodge shows one building. &view=turn shows only the turntables.
// &force=0 draws every vertex from view 0 (a check of the projection).
// Blending: by the camera's direction among the views that see each point
// (the .vis.bin extra; the default), or &blend=normal for the baked weights
// alone (by the way each face points).
//
// It reads only B's files (public/assets/proxies/<id>.json and .v6.high.bin)
// and the pictures: part A's atlas (public/assets/buildings6/) when there is
// one, else the raw sheet keyed on the fly (dev server only). It draws with
// its own small shader, not the game's (part C's), so the proxies can be
// checked on their own.
//
// window.proxyDebug: { ready, scores, setYaw(deg) }.

import * as THREE from 'three';
import { ASSET_BASE } from './assets';
import { BIN_FLOATS, readBin } from './proxy/bake6';
import { camDirection, projectView, VIEW_NAMES } from './proxy/projection';
import type { ProxyFile } from './proxy/proxyFile';

/** A pixel differs if its colour is this far off (sum of |r|, |g|, |b|, 0..765). */
const DIFF_RGB = 60;
/** On-page size of the tiles (the canvases are full size). */
const TILE_SCALE = 0.5;
const IDS = ['lodge', 'truth_lodge', 'ember_lodge', 'spear_lodge', 'shade_lodge', 'tower', 'dock', 'balloon_lodge', 'spirit_circle', 'campfire'];

const params = new URLSearchParams(location.search);
/** &force=k: every vertex from view k (checks the projection; the painted view k then matches exactly). */
const FORCE_VIEW = params.has('force') ? Number(params.get('force')) : -1;
/**
 * How views are blended. `camera` (the default): the views that see each
 * point (the vis.bin extra), weighted by how near the camera is to each, so
 * each painted camera shows its own picture exactly; the baked weights fill
 * in where no near view sees. `normal` (&blend=normal): the baked weights
 * alone (contract section 4), by the way each face points.
 */
const BY_CAMERA = params.get('blend') !== 'normal';

/** Per-view weights for a camera at azimuth `azDeg`: near views count most (fading over about 20 degrees). */
const angleGap = (a: number, b: number): number => Math.abs((((a - b) % 360) + 540) % 360 - 180);

/** Camera weights: a bell around each painted camera, narrower where views
 *  sit close together (the Tower's corner views are only ~30 degrees off the
 *  front), so a painted camera sees its own picture almost alone. */
function cameraWeights(p: ProxyFile, azDeg: number): THREE.Vector4 {
  const views = p.views!;
  const w = views.map((v, k) => {
    const gap = Math.min(...views.filter((_, j) => j !== k).map((o) => angleGap(v.azimuthDeg, o.azimuthDeg)));
    const sigma = Math.min(20, Math.max(8, 0.4 * gap));
    return Math.exp(-((angleGap(azDeg, v.azimuthDeg) / sigma) ** 2)) + 1e-3;
  });
  return new THREE.Vector4(w[0], w[1], w[2], w[3]);
}

interface Pictures {
  /** The atlas (A's colour atlas, or the keyed sheet), its pixels and texture. */
  canvas: HTMLCanvasElement;
  rgba: Uint8ClampedArray;
  w: number;
  h: number;
  tex: THREE.Texture;
  /** Per view: crop (sheet px) and atlas rect. */
  rects: { crop: number[]; atlasRect: number[] }[];
  source: string;
}

function loadImage(url: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

function tile(w: number, h: number, title: string): { c: HTMLCanvasElement; g: CanvasRenderingContext2D; box: HTMLDivElement } {
  const box = document.createElement('div');
  box.style.cssText = 'display:inline-block;margin:3px;vertical-align:top;text-align:center;font:11px monospace;color:#ccd';
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  c.style.cssText = `width:${Math.round(w * TILE_SCALE)}px;height:${Math.round(h * TILE_SCALE)}px;background:#2c303a`;
  box.append(c, Object.assign(document.createElement('div'), { textContent: title }));
  return { c, g: c.getContext('2d', { willReadFrequently: true })!, box };
}

/** Magenta on the raw sheets (tools/outlines6.mjs isKey). */
const isKey = (r: number, g: number, b: number) => g < 70 && r > 110 && b > 110 && Math.abs(r - b) < 80 && r - g > 90;

async function loadPictures(id: string, p: ProxyFile): Promise<Pictures | null> {
  const meta = await fetch(`${ASSET_BASE}buildings6/${id}.json`).then((r) => (r.ok ? r.json() : null)).catch(() => null) as
    { textures: { colour: string }; views: { crop: number[]; atlasRect: number[] }[] } | null;
  let img: HTMLImageElement | null = null;
  let rects: Pictures['rects'];
  let source: string;
  if (meta) {
    img = await loadImage(`${ASSET_BASE}${meta.textures.colour}`);
    rects = meta.views;
    source = "A's atlas";
  } else {
    img = await loadImage(`${import.meta.env.BASE_URL}art/raw/v6/${id}_4v.png`);
    rects = p.views!.map((v) => ({ crop: v.crop, atlasRect: v.atlasRect ?? v.crop }));
    source = 'raw sheet (keyed here)';
  }
  if (!img) return null;
  const canvas = document.createElement('canvas');
  canvas.width = img.width;
  canvas.height = img.height;
  const g = canvas.getContext('2d', { willReadFrequently: true })!;
  g.drawImage(img, 0, 0);
  const data = g.getImageData(0, 0, img.width, img.height);
  if (!meta) {
    // Key the magenta, and keep only each view's own crop.
    const d = data.data;
    for (let i = 0; i < d.length; i += 4) if (isKey(d[i]!, d[i + 1]!, d[i + 2]!)) d[i + 3] = 0;
    g.putImageData(data, 0, 0);
  }
  const tex = new THREE.CanvasTexture(canvas);
  // Raw bytes in, raw bytes out: the painted pixels come back exactly.
  tex.colorSpace = THREE.NoColorSpace;
  tex.flipY = false;
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return { canvas, rgba: data.data, w: img.width, h: img.height, tex, rects, source };
}

/** The proxy mesh with the baked attributes, and a material that wraps the four views (debug copy of contract section 5). */
function proxyMesh(bin: ArrayBuffer, vis: Uint8Array | null, p: ProxyFile, pics: Pictures, lit: boolean): THREE.Mesh {
  const { vertices, index } = readBin(bin);
  const nv = vertices.length / BIN_FLOATS;
  const geo = new THREE.BufferGeometry();
  const pos = new Float32Array(nv * 3), nrm = new Float32Array(nv * 3), w4 = new Float32Array(nv * 4);
  for (let k = 0; k < nv; k++) {
    const o = k * BIN_FLOATS;
    pos.set([vertices[o]!, vertices[o + 1]!, vertices[o + 2]!], k * 3);
    nrm.set([vertices[o + 3]!, vertices[o + 4]!, vertices[o + 5]!], k * 3);
    const a = vertices[o + 6]!, b = vertices[o + 7]!, w = vertices[o + 8]!;
    if (FORCE_VIEW >= 0) { w4[k * 4 + FORCE_VIEW] = 1; continue; }
    w4[k * 4 + a] += 1 - w;
    w4[k * 4 + b] += w;
  }
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  // Four weights, one per view: they interpolate cleanly across a triangle whose corners take different views.
  geo.setAttribute('w4', new THREE.BufferAttribute(w4, 4));
  // The optional extra: which views see each vertex (bit k), for blending by the camera's direction.
  const s4 = new Float32Array(nv * 4);
  for (let k = 0; k < nv; k++) for (let j = 0; j < 4; j++) s4[k * 4 + j] = vis && vis[k]! & (1 << j) ? 1 : 0;
  geo.setAttribute('s4', new THREE.BufferAttribute(s4, 4));
  geo.setIndex(new THREE.BufferAttribute(index, 1));
  const v = p.views!;
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uAtlas: { value: pics.tex },
      uSize: { value: new THREE.Vector2(pics.w, pics.h) },
      uCam: { value: v.map((c) => new THREE.Vector4(c.azimuthDeg * Math.PI / 180, c.pitchDeg * Math.PI / 180, c.scale, 0)) },
      uAnchor: { value: v.map((c, k) => new THREE.Vector4(c.anchor[0], c.anchor[1], pics.rects[k]!.atlasRect[0]! - pics.rects[k]!.crop[0]!, pics.rects[k]!.atlasRect[1]! - pics.rects[k]!.crop[1]!)) },
      // Each view's crop on the sheet: a point projecting outside it takes nothing from that view
      // (on the raw sheet it would otherwise pick up the neighbouring painting).
      uCrop: { value: pics.rects.map((r) => new THREE.Vector4(r.crop[0], r.crop[1], r.crop[2], r.crop[3])) },
      uLit: { value: lit ? 1 : 0 },
      uSun: { value: new THREE.Vector3(0.45, 0.85, 0.3).normalize() },
      uCamW: { value: new THREE.Vector4(0, 0, 0, 0) },
      uByCamera: { value: BY_CAMERA ? 1 : 0 },
    },
    vertexShader: /* glsl */ `
      attribute vec4 w4;
      attribute vec4 s4;
      varying vec4 vW;
      varying vec4 vS;
      varying vec3 vP;
      varying vec3 vN;
      void main() {
        vW = w4; vS = s4; vP = position; vN = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform sampler2D uAtlas;
      uniform vec2 uSize;
      uniform vec4 uCam[4];
      uniform vec4 uAnchor[4];
      uniform vec4 uCrop[4];
      uniform float uLit;
      uniform vec3 uSun;
      uniform vec4 uCamW;
      uniform float uByCamera;
      varying vec4 vW;
      varying vec4 vS;
      varying vec3 vP;
      varying vec3 vN;
      vec4 viewColour(int k) {
        vec4 c = uCam[k], a = uAnchor[k];
        float xr = vP.x * cos(c.x) - vP.z * sin(c.x);
        float zr = vP.x * sin(c.x) + vP.z * cos(c.x);
        float up = vP.y * cos(c.y) - zr * sin(c.y);
        vec2 sheet = vec2(a.x + c.z * xr, a.y - c.z * up);
        vec4 r = uCrop[k];
        if (sheet.x < r.x || sheet.y < r.y || sheet.x > r.z || sheet.y > r.w) return vec4(0.0);
        return texture2D(uAtlas, (sheet + a.zw) / uSize);
      }
      void main() {
        vec4 col = vec4(0.0);
        float ws = 0.0;
        // By camera (&blend=camera): the views that see this point, weighted by how near the camera is to each.
        vec4 wc = vS * uCamW;
        float wcs = wc.x + wc.y + wc.z + wc.w;
        vec4 W = (uByCamera > 0.5 && wcs > 0.02) ? wc / wcs : vW;
        for (int k = 0; k < 4; k++) {
          float w = W[k];
          if (w > 0.001) { vec4 s = viewColour(k); col += vec4(s.rgb * s.a, s.a) * w; ws += w; }
        }
        col /= max(ws, 1e-4);
        if (col.a < 0.5) discard;
        vec3 rgb = col.rgb / col.a;
        if (uLit > 0.5) rgb *= 0.55 + 0.6 * max(dot(normalize(vN), uSun), 0.0);
        gl_FragColor = vec4(rgb, 1.0);
      }`,
  });
  return new THREE.Mesh(geo, mat);
}

/** The cards: upright quads standing at `pos`, turned to the camera, showing one view's rect (contract section 5). */
interface CardMesh { mesh: THREE.Mesh; card: NonNullable<ProxyFile['cards']>[number]; mat: THREE.ShaderMaterial; clips: number[][] }

function cardMeshes(p: ProxyFile, pics: Pictures, lit: boolean): CardMesh[] {
  return (p.cards ?? []).map((card) => {
    const geo = new THREE.PlaneGeometry(card.w, card.h);
    geo.translate(0, card.h / 2, 0);
    const mat = new THREE.ShaderMaterial({
      uniforms: {
        uAtlas: { value: pics.tex },
        uSize: { value: new THREE.Vector2(pics.w, pics.h) },
        uRect: { value: new THREE.Vector4() },
        uClip: { value: new THREE.Vector4() },
        uSky: { value: new Array(16).fill(1) },
        uLit: { value: lit ? 1 : 0 },
      },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: /* glsl */ `
        uniform sampler2D uAtlas;
        uniform vec2 uSize;
        uniform vec4 uRect;
        uniform vec4 uClip;
        uniform float uSky[16];
        uniform float uLit;
        varying vec2 vUv;
        void main() {
          float fromTop = 1.0 - vUv.y;
          int col = int(clamp(floor(vUv.x * 16.0), 0.0, 15.0));
          float sky = 1.0;
          for (int i = 0; i < 16; i++) if (i == col) sky = uSky[i];
          if (fromTop > sky) discard;
          vec2 px = vec2(mix(uRect.x, uRect.z, vUv.x), mix(uRect.y, uRect.w, fromTop));
          // Only the view's own picture: past its atlasRect lie the padding and the next view.
          if (px.x < uClip.x || px.y < uClip.y || px.x > uClip.z || px.y > uClip.w) discard;
          vec4 c = texture2D(uAtlas, px / uSize);
          if (c.a < 0.5) discard;
          gl_FragColor = vec4(c.rgb * (uLit > 0.5 ? 0.95 : 1.0), 1.0);
        }`,
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(card.pos[0], card.pos[1], card.pos[2]);
    return { mesh, card, mat, clips: pics.rects.map((r) => [...r.atlasRect]) };
  });
}

/** Turns the cards to a camera at azimuth `azDeg` and shows view k's rects. */
function aimCards(cards: CardMesh[], azDeg: number, k: number): void {
  for (const c of cards) {
    c.mesh.rotation.set(0, (azDeg * Math.PI) / 180, 0);
    const v = c.card.views[k]!;
    (c.mat.uniforms.uRect!.value as THREE.Vector4).set(v.rect[0], v.rect[1], v.rect[2], v.rect[3]);
    c.mat.uniforms.uSky!.value = v.skyline;
    const cl = c.clips[k]!;
    (c.mat.uniforms.uClip!.value as THREE.Vector4).set(cl[0]!, cl[1]!, cl[2]!, cl[3]!);
  }
}

/** The view whose camera azimuth is nearest `azDeg`. */
function nearestView(p: ProxyFile, azDeg: number): number {
  let best = 0, bd = Infinity;
  p.views!.forEach((v, k) => {
    const d = Math.abs((((azDeg - v.azimuthDeg) % 360) + 540) % 360 - 180);
    if (d < bd) { bd = d; best = k; }
  });
  return best;
}

/** An orthographic camera matching view k exactly over its crop (1 render pixel = 1 sheet pixel). */
function viewCamera(c: NonNullable<ProxyFile['views']>[number]): THREE.OrthographicCamera {
  const [x0, y0, x1, y1] = c.crop;
  const cam = new THREE.OrthographicCamera((x0 - c.anchor[0]) / c.scale, (x1 - c.anchor[0]) / c.scale, (c.anchor[1] - y0) / c.scale, (c.anchor[1] - y1) / c.scale, 1, 20000);
  const d = camDirection(c);
  const f = (c.azimuthDeg * Math.PI) / 180, t = (c.pitchDeg * Math.PI) / 180;
  cam.up.set(-Math.sin(f) * Math.sin(t), Math.cos(t), -Math.cos(f) * Math.sin(t));
  cam.position.set(d.x * 8000, d.y * 8000, d.z * 8000);
  cam.lookAt(0, 0, 0);
  cam.updateProjectionMatrix();
  return cam;
}

export async function startProxyDebug(app: HTMLElement): Promise<void> {
  document.body.style.background = '#1d2027';
  app.style.cssText = 'position:static;padding:8px';
  document.documentElement.style.overflow = document.body.style.overflow = 'auto';
  document.documentElement.style.height = document.body.style.height = 'auto';
  const head = document.createElement('div');
  head.style.cssText = 'font:13px monospace;color:#dde;margin:4px';
  head.textContent = 'loading proxies...';
  app.append(head);
  const renderer = new THREE.WebGLRenderer({ antialias: false, alpha: true, preserveDrawingBuffer: true });
  renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
  renderer.setPixelRatio(1);
  const scores: Record<string, number[]> = {};
  const turns: { id: string; scene: THREE.Scene; mesh: THREE.Mesh; cards: CardMesh[]; p: ProxyFile; g: CanvasRenderingContext2D; size: number; r: number; pitch: number }[] = [];
  const only = params.get('id');
  const turnOnly = params.get('view') === 'turn';
  for (const id of IDS) {
    if (only && id !== only) continue;
    const p = await fetch(`${ASSET_BASE}proxies/${id}.json`).then((r) => r.json()) as ProxyFile;
    const bin = await fetch(`${ASSET_BASE}proxies/${id}.v6.high.bin`).then((r) => (r.ok ? r.arrayBuffer() : null));
    const visBuf = await fetch(`${ASSET_BASE}proxies/${id}.v6.high.vis.bin`).then((r) => (r.ok ? r.arrayBuffer() : null));
    const vis = visBuf ? new Uint8Array(visBuf) : null;
    if (p.version !== 6 || !bin) continue;
    const pics = await loadPictures(id, p);
    if (!pics) continue;
    const row = document.createElement('div');
    row.style.cssText = 'margin:6px 0 14px;border-top:1px solid #444';
    const title = document.createElement('div');
    title.style.cssText = 'font:13px monospace;color:#eef;margin:4px';
    row.append(title);
    app.append(row);
    const mesh = proxyMesh(bin, vis, p, pics, false);
    const scene = new THREE.Scene();
    scene.add(mesh);
    const cards = cardMeshes(p, pics, false);
    for (const c of cards) scene.add(c.mesh);
    scores[id] = [];
    if (!turnOnly) {
      for (let k = 0; k < 4; k++) {
        const v = p.views![k]!;
        const [x0, y0, x1, y1] = v.crop;
        const w = x1 - x0, h = y1 - y0;
        const r = pics.rects[k]!;
        const ax = r.atlasRect[0]!, ay = r.atlasRect[1]!;
        // The picture.
        const pic = tile(w, h, `${VIEW_NAMES[k]} picture`);
        pic.g.drawImage(pics.canvas, ax, ay, w, h, 0, 0, w, h);
        // The proxy from this view's camera.
        renderer.setSize(w, h, false);
        renderer.setClearColor(0x000000, 0);
        aimCards(cards, v.azimuthDeg, k);
        (mesh.material as THREE.ShaderMaterial).uniforms.uCamW!.value = cameraWeights(p, v.azimuthDeg);
        renderer.render(scene, viewCamera(v));
        const prox = tile(w, h, `${VIEW_NAMES[k]} proxy`);
        prox.g.drawImage(renderer.domElement, 0, 0);
        // The difference.
        const a = pic.g.getImageData(0, 0, w, h).data, b = prox.g.getImageData(0, 0, w, h).data;
        const diff = tile(w, h, '');
        const dd = diff.g.createImageData(w, h);
        let n = 0, bad = 0;
        for (let i = 0; i < w * h; i++) {
          const pa = a[i * 4 + 3]! > 127, pb = b[i * 4 + 3]! > 127;
          let c: number[] = [40, 44, 52];
          if (pa) {
            n++;
            const off = !pb || Math.abs(a[i * 4]! - b[i * 4]!) + Math.abs(a[i * 4 + 1]! - b[i * 4 + 1]!) + Math.abs(a[i * 4 + 2]! - b[i * 4 + 2]!) > DIFF_RGB;
            if (off) bad++;
            c = off ? [230, 40, 40] : [a[i * 4]! * 0.4, a[i * 4 + 1]! * 0.4, a[i * 4 + 2]! * 0.4];
          } else if (pb) c = [40, 90, 230];
          dd.data.set([c[0]!, c[1]!, c[2]!, 255], i * 4);
        }
        diff.g.putImageData(dd, 0, 0);
        const sc = n ? bad / n : 1;
        scores[id]!.push(sc);
        (diff.box.lastChild as HTMLElement).textContent = `${VIEW_NAMES[k]} differ ${(sc * 100).toFixed(2)}%`;
        // The wireframe over the picture (the low mesh's triangles).
        const wire = tile(w, h, `${VIEW_NAMES[k]} wireframe`);
        wire.g.drawImage(pic.c, 0, 0);
        wire.g.strokeStyle = 'rgba(120,255,160,0.35)';
        wire.g.lineWidth = 0.6;
        const { vertices, index } = readBin(bin);
        wire.g.beginPath();
        for (let t = 0; t < index.length; t += 3 * 4) {
          for (let e = 0; e < 3; e++) {
            const i0 = index[t + e]! * BIN_FLOATS, i1 = index[t + ((e + 1) % 3)]! * BIN_FLOATS;
            const [sx0, sr0] = projectView(vertices[i0]!, vertices[i0 + 1]!, vertices[i0 + 2]!, v);
            const [sx1, sr1] = projectView(vertices[i1]!, vertices[i1 + 1]!, vertices[i1 + 2]!, v);
            wire.g.moveTo(sx0 - x0, sr0 - y0);
            wire.g.lineTo(sx1 - x0, sr1 - y0);
          }
        }
        wire.g.stroke();
        // Cards, as their rects.
        wire.g.strokeStyle = 'rgba(255,220,80,0.9)';
        for (const c of p.cards ?? []) {
          const s = c.views[k]!.sheet;
          wire.g.strokeRect(s[0] - x0, s[1] - y0, s[2] - s[0], s[3] - s[1]);
        }
        const group = document.createElement('div');
        group.style.cssText = 'display:inline-block;margin-right:10px;vertical-align:top';
        group.append(pic.box, prox.box, diff.box, wire.box);
        row.append(group);
      }
    }
    // The turntable: lit, from a game-like camera.
    const tmesh = proxyMesh(bin, vis, p, pics, true);
    const tscene = new THREE.Scene();
    tscene.add(tmesh);
    const tcards = cardMeshes(p, pics, true);
    for (const c of tcards) tscene.add(c.mesh);
    const size = 360;
    const tt = tile(size, size, `${id} turntable`);
    tt.c.style.width = tt.c.style.height = `${size}px`;
    row.append(tt.box);
    const geo = tmesh.geometry;
    geo.computeBoundingSphere();
    turns.push({ id, scene: tscene, mesh: tmesh, cards: tcards, p, g: tt.g, size, r: geo.boundingSphere!.radius, pitch: p.views![0]!.pitchDeg });
    title.textContent = `${id}: ${scores[id]!.map((s, k) => `${VIEW_NAMES[k]} ${(s * 100).toFixed(2)}%`).join(', ')}  (pictures: ${pics.source}; ${p.parts.length} parts, ${(p.cards ?? []).length} cards)`;
  }
  let yaw = params.has('yaw') ? Number(params.get('yaw')) : null;
  const drawTurns = (deg: number) => {
    for (const t of turns) {
      const r = t.r * 1.05;
      const cam = new THREE.OrthographicCamera(-r, r, r, -r, 1, 20000);
      const f = (deg * Math.PI) / 180, th = (t.pitch * Math.PI) / 180;
      const d = new THREE.Vector3(Math.sin(f) * Math.cos(th), Math.sin(th), Math.cos(f) * Math.cos(th));
      cam.position.copy(d).multiplyScalar(8000).add(new THREE.Vector3(0, t.r * 0.4, 0));
      cam.lookAt(0, t.r * 0.4, 0);
      aimCards(t.cards, deg, nearestView(t.p, deg));
      (t.mesh.material as THREE.ShaderMaterial).uniforms.uCamW!.value = cameraWeights(t.p, deg);
      renderer.setSize(t.size, t.size, false);
      renderer.setClearColor(0x2c303a, 1);
      renderer.render(t.scene, cam);
      t.g.clearRect(0, 0, t.size, t.size);
      t.g.drawImage(renderer.domElement, 0, 0);
    }
  };
  drawTurns(yaw ?? 0);
  const all = Object.values(scores).flat();
  head.textContent = `?debug=proxies: four-view match (${BY_CAMERA ? 'blend by camera' : 'baked normal weights'}), ${Object.keys(scores).length} buildings; worst view ${(Math.max(0, ...all) * 100).toFixed(2)}% differ (missing, or colour off by over ${DIFF_RGB}; limit 2.5%)`;
  const api = { ready: true, scores, setYaw: (deg: number) => { yaw = deg; drawTurns(deg); } };
  (window as unknown as { proxyDebug: typeof api }).proxyDebug = api;
  if (yaw === null) {
    let a = 0;
    const tick = () => {
      if (yaw !== null) return;
      a = (a + 0.6) % 360;
      drawTurns(a);
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }
}
