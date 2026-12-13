// ?debug=textures (stage 11g, part T): the v7 building textures that
// tools/art7.mjs writes to public/assets/buildings7/.
//
// The palette, then every tile repeated 3×3 and every decal on a checker,
// all scaled up with nearest filtering (`image-rendering: pixelated`). Tiles
// and decals with a tribe mask also show the mask and the texture tinted red
// and blue (masked texels are baked grey v: tribe × v / tribeKeyLevel, as
// the sprites' key); the window and lantern show their glow maps.
// &scale=k sets the zoom (default 1 for tiles, 2 for rope; 4 or 5 for decals; device pixels double it).
//
// 11i(1): a before/after row for the decals tools/art7.mjs cleans up after
// the shrink (window and lantern sharpened; feathers with a dark rim and a
// lighter spine): the plain shrink (compare/<id>.png) beside the result, and
// links to ?debug=model with the 11i(1) shader fixes on and off.
//
// window.texturesDebug: { ready, count }.

import { ASSET_BASE } from '../assets';
import { TRIBE_COLOURS } from '../names';
import { COLOUR_BLUE, COLOUR_RED } from '../../net/protocol';

interface TexEntry { file: string; size: [number, number]; mask?: string; glow?: string; glowColour?: 'self'; wrap?: 'x'; steps?: number; before?: string; seam?: { before: Record<string, number[]>; after: Record<string, number[]> } }
interface TexturesJson { palette: string[]; decalTexelsPerStep: number; tribeKeyLevel: number; tiles: Record<string, TexEntry>; decals: Record<string, TexEntry> }

const BASE = `${ASSET_BASE}buildings7/`;

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((ok, fail) => {
    const img = new Image();
    img.onload = () => ok(img);
    img.onerror = () => fail(new Error(`could not load ${url}`));
    img.src = url;
  });
}

function pixels(img: HTMLImageElement): ImageData {
  const c = document.createElement('canvas');
  c.width = img.width; c.height = img.height;
  const g = c.getContext('2d')!;
  g.drawImage(img, 0, 0);
  return g.getImageData(0, 0, c.width, c.height);
}

/** A canvas showing `src` repeated nx × ny, on a checker where transparent, drawn `scale`× with nearest filtering. */
function view(src: ImageData, nx: number, ny: number, scale: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = src.width * nx; c.height = src.height * ny;
  const g = c.getContext('2d')!;
  for (let y = 0; y < c.height; y += 4) for (let x = 0; x < c.width; x += 4) {
    g.fillStyle = ((x + y) >> 2) & 1 ? '#969696' : '#6e6e6e';
    g.fillRect(x, y, 4, 4);
  }
  const tmp = document.createElement('canvas');
  tmp.width = src.width; tmp.height = src.height;
  tmp.getContext('2d')!.putImageData(src, 0, 0);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) g.drawImage(tmp, i * src.width, j * src.height);
  c.style.width = `${c.width * scale}px`;
  c.style.height = `${c.height * scale}px`;
  c.style.imageRendering = 'pixelated';
  return c;
}

/** The texture with its masked (grey key) texels tinted as the shader does. */
function tint(src: ImageData, mask: ImageData, rgb: readonly [number, number, number], key: number): ImageData {
  const out = new ImageData(new Uint8ClampedArray(src.data), src.width, src.height);
  for (let p = 0; p < out.data.length; p += 4) {
    if (mask.data[p]! < 128) continue;
    for (let k = 0; k < 3; k++) out.data[p + k] = rgb[k]! * src.data[p]! / key;
  }
  return out;
}

function card(parent: HTMLElement, title: string, note: string, canvases: HTMLCanvasElement[]): void {
  const box = document.createElement('div');
  box.style.cssText = 'display:inline-block;vertical-align:top;margin:0 18px 18px 0';
  const h = document.createElement('div');
  h.style.cssText = 'font:bold 13px sans-serif;margin-bottom:2px';
  h.textContent = title;
  const n = document.createElement('div');
  n.style.cssText = 'font:11px sans-serif;color:#aab;margin-bottom:4px';
  n.textContent = note;
  const row = document.createElement('div');
  row.style.cssText = 'display:flex;gap:8px;align-items:flex-start';
  for (const c of canvases) row.appendChild(c);
  box.append(h, n, row);
  parent.appendChild(box);
}

function heading(parent: HTMLElement, text: string): void {
  const h = document.createElement('h2');
  h.style.cssText = 'font:bold 16px sans-serif;margin:14px 0 8px';
  h.textContent = text;
  parent.appendChild(h);
}

export async function startTexturesDebug(app: HTMLElement): Promise<void> {
  const state = { ready: false, count: 0 };
  (window as unknown as { texturesDebug: typeof state }).texturesDebug = state;
  // index.html pins the page to the window (overflow hidden) for the game; this page scrolls.
  document.documentElement.style.cssText = 'height:auto;overflow:auto';
  document.body.style.cssText = 'margin:0;height:auto;overflow:visible;background:#22262e;color:#e8e8ee';
  app.style.cssText = 'position:static;padding:14px';
  const params = new URLSearchParams(location.search);
  const zoom = params.has('scale') ? Number(params.get('scale')) : 0;
  const json = await fetch(`${BASE}textures.json`, { cache: 'no-cache' }).then((r) => r.json()) as TexturesJson;
  const title = document.createElement('div');
  title.style.cssText = 'font:bold 18px sans-serif;margin-bottom:6px';
  title.textContent = `?debug=textures: v7 building textures (${Object.keys(json.tiles).length} tiles, ${Object.keys(json.decals).length} decals, decals at ${json.decalTexelsPerStep} texels per step)`;
  app.appendChild(title);

  const pal = document.createElement('div');
  pal.style.cssText = 'display:flex;flex-wrap:wrap;width:720px;margin-bottom:6px';
  for (const c of json.palette) {
    const s = document.createElement('div');
    s.title = c;
    s.style.cssText = `width:30px;height:18px;background:${c}`;
    pal.appendChild(s);
  }
  const palNote = document.createElement('div');
  palNote.style.cssText = 'font:11px sans-serif;color:#aab';
  palNote.textContent = `palette: ${json.palette.length} colours from the v6 building sheets`;
  app.append(pal, palNote);

  // 11i(1): before / after.
  const cleaned = Object.entries(json.decals).filter(([, e]) => e.before);
  if (cleaned.length) {
    heading(app, '11i(1): small decals, before / after (plain shrink | sharpened, or rim and spine)');
    const row = document.createElement('div');
    row.id = 'before-after';
    row.style.cssText = 'display:inline-block;padding:8px;background:#2c313b';
    for (const [id, e] of cleaned) {
      const before = pixels(await loadImage(BASE + e.before!));
      const after = pixels(await loadImage(BASE + e.file));
      const s = zoom || Math.max(1, Math.min(5, Math.floor(300 / Math.max(e.size[0], e.size[1]))));
      card(row, id, `${e.size.join('×')}: before, after; at 1×: before, after`, [view(before, 1, 1, s), view(after, 1, 1, s), view(before, 1, 1, 1), view(after, 1, 1, 1)]);
    }
    app.appendChild(row);
    const links = document.createElement('div');
    links.style.cssText = 'font:12px sans-serif;margin:6px 0 10px';
    links.innerHTML = 'Shader fixes (rope strands, bark bump and log tint, night glow halo) on the models: ' +
      ['lodge', 'tower', 'spear_lodge'].map((b) => `${b} <a href="?debug=model&building=${b}&dist=14&painted=0">on</a> / <a href="?debug=model&building=${b}&dist=14&painted=0&fx11i=0">off</a>` +
        ` (night <a href="?debug=model&building=${b}&dist=14&painted=0&sun=night">on</a> / <a href="?debug=model&building=${b}&dist=14&painted=0&sun=night&fx11i=0">off</a>)`).join('; ');
    links.querySelectorAll('a').forEach((a) => { a.style.color = '#9cf'; });
    app.appendChild(links);
  }

  const key = json.tribeKeyLevel;
  const red = TRIBE_COLOURS[COLOUR_RED]!.rgb, blue = TRIBE_COLOURS[COLOUR_BLUE]!.rgb;
  heading(app, 'Tiles, 3×3');
  for (const [id, e] of Object.entries(json.tiles)) {
    const img = pixels(await loadImage(BASE + e.file));
    const s = zoom || (e.size[0] <= 64 ? 2 : 1);
    const ny = e.wrap === 'x' ? 1 : 3;
    const seam = e.seam ? `seam p90 ${e.seam.before.p90!.join('/')} → ${e.seam.after.p90!.join('/')}, band ${e.seam.before.band!.join('/')} → ${e.seam.after.band!.join('/')}` : '';
    const list = [view(img, 3, ny, s)];
    if (e.mask) {
      const m = pixels(await loadImage(BASE + e.mask));
      list.length = 0;
      list.push(view(tint(img, m, blue, key), 3, ny, s), view(tint(img, m, red, key), 3, ny, s), view(img, 1, ny, s), view(m, 1, ny, s));
    }
    // 11h(F): a tile's glow map (clay_hot's cracks).
    if (e.glow) list.push(view(pixels(await loadImage(BASE + e.glow)), 1, ny, s));
    card(app, `${id} ${e.size.join('×')}${e.wrap === 'x' ? ' (repeats left to right)' : ''}`, `${seam}${e.mask ? '; tinted blue, red, as stored (grey key), mask' : ''}${e.glow ? '; glow' : ''}`, list);
    if (e.mask) app.appendChild(document.createElement('br'));
    state.count++;
  }
  heading(app, 'Decals');
  for (const [id, e] of Object.entries(json.decals)) {
    const img = pixels(await loadImage(BASE + e.file));
    // 11h(F): big batch 2 decals (the canoe is 234 tall) at a smaller zoom.
    const s = zoom || (e.wrap === 'x' ? 2 : Math.max(1, Math.min(5, Math.floor(400 / Math.max(e.size[0], e.size[1])))));
    const list = [view(img, e.wrap === 'x' ? 3 : 1, 1, s)];
    const notes = [`${e.steps} steps${e.wrap === 'x' ? ', repeats left to right (shown 3×)' : ''}`];
    if (e.mask) {
      const m = pixels(await loadImage(BASE + e.mask));
      list.unshift(view(tint(img, m, blue, key), 1, 1, s), view(tint(img, m, red, key), 1, 1, s));
      list.push(view(m, 1, 1, s));
      notes.push('tinted blue, red, as stored, mask');
    }
    if (e.glow) {
      list.push(view(pixels(await loadImage(BASE + e.glow)), 1, 1, s));
      notes.push(e.glowColour === 'self' ? 'glow (its own colour)' : 'glow');
    }
    card(app, `${id} ${e.size.join('×')}`, notes.join('; '), list);
    state.count++;
  }
  state.ready = true;
}
