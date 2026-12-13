// ?debug=sprites: shows every processed sprite, icon and texture on a
// checkerboard, with the id and anchor point marked, and plays every
// procedural animation (poses.ts) on every person. Stage 5d adds, for each
// animation sheet: the raw sheet with its cells, the cleaned frames, and the
// final loop at game size and at 4x, with a scrub slider, a raw-order /
// my-order toggle and the pipeline's report; and the lodge pads before and
// after the attempt to clear them.

import { SPELLS, SPELL_BAR, SPELL_KEYS } from '../sim/spells';
import { ASSET_BASE, loadAtlas, type Atlas } from './assets';
import { unitPose, type PoseState } from './poses';
import type { AnimData } from './anims';
import { TICK_RATE } from '../sim/state';
import { CHOP_STRIKE_TICKS } from '../sim/kin';
import { CAST_TICKS } from '../sim/spirit';
import { WALK_SPEED_BODY } from './debugConstants';
import { TRIBE_COLOURS } from './names';
import { DEFAULT_PALETTE } from './tribePalette';

const SCALE = 2;

function checker(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  const s = 8;
  for (let y = 0; y < h; y += s) {
    for (let x = 0; x < w; x += s) {
      ctx.fillStyle = ((x / s + y / s) & 1) === 0 ? '#3a3f4b' : '#2c303a';
      ctx.fillRect(x, y, s, s);
    }
  }
}

/**
 * Stage 6: `?debug=sprites&tribe=0` or `tribe=1` shows every picture in that
 * tribe's colour, recoloured as the sprite shader does it: a marked pixel
 * (r, 0, 0) becomes the tribe colour scaled by r over the key's brightness,
 * in linear light. Without it the marked pixels show raw. Stage 13: `tribe=`
 * counts in the default palette (0 red, 1 blue, 2 yellow, 3 green), and
 * `colour=blue|red|yellow|green` (or 0..3, COLOUR_*) picks a colour by name;
 * the page also starts with the unit stills in all four colours.
 */
const TRIBE_TINTS = DEFAULT_PALETTE.map((c) => TRIBE_COLOURS[c]!.rgb);
const tribeParam = new URLSearchParams(location.search).get('tribe');
const colourParam = new URLSearchParams(location.search).get('colour');
const colourByName = colourParam === null ? -1 : TRIBE_COLOURS.findIndex((c, k) => c.name.toLowerCase() === colourParam.toLowerCase() || String(k) === colourParam);
/** The tint shown: an index into TRIBE_TINTS (by default-palette tribe id), or -1 for raw. */
const SHOW_TRIBE = colourByName >= 0 ? DEFAULT_PALETTE.indexOf(colourByName) : tribeParam === null ? -1 : Number(tribeParam);

function recolour(img: HTMLImageElement, tribe: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = img.naturalWidth;
  c.height = img.naturalHeight;
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(img, 0, 0);
  const data = ctx.getImageData(0, 0, c.width, c.height);
  const px = data.data;
  const lin = (v: number) => Math.pow(v / 255, 2.2);
  const key = lin(214);
  const tint = (TRIBE_TINTS[tribe] ?? TRIBE_TINTS[0]!).map(lin);
  for (let k = 0; k < px.length; k += 4) {
    if (px[k + 3] === 0 || px[k + 1] !== 0 || px[k + 2] !== 0 || px[k] === 0) continue;
    const f = lin(px[k]!) / key;
    for (let ch = 0; ch < 3; ch++) px[k + ch] = Math.round(255 * Math.pow(Math.min(1, tint[ch]! * f), 1 / 2.2));
  }
  ctx.putImageData(data, 0, 0);
  return c;
}

function loadImage(src: string): Promise<HTMLImageElement | HTMLCanvasElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(SHOW_TRIBE >= 0 && /\.png$/.test(src) ? recolour(img, SHOW_TRIBE) : img);
    img.onerror = () => reject(new Error(`failed to load ${src}`));
    img.src = src;
  });
}

interface Card {
  canvas: HTMLCanvasElement;
  draw: (frame: number) => void;
}

function makeCard(
  grid: HTMLElement, title: string, sub: string, w: number, h: number,
): { el: HTMLDivElement; canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } {
  const el = document.createElement('div');
  el.className = 'card';
  const canvas = document.createElement('canvas');
  const pad = 16;
  canvas.width = w * SCALE + pad * 2;
  canvas.height = h * SCALE + pad * 2;
  const ctx = canvas.getContext('2d')!;
  ctx.imageSmoothingEnabled = false;
  const label = document.createElement('div');
  label.className = 'label';
  label.innerHTML = `<b>${title}</b><span>${sub}</span>`;
  el.append(canvas, label);
  grid.appendChild(el);
  return { el, canvas, ctx };
}

function drawAnchor(ctx: CanvasRenderingContext2D, x: number, y: number, width: number): void {
  // Ground line through the anchor, plus a crosshair at the anchor itself.
  ctx.strokeStyle = 'rgba(80, 230, 210, 0.55)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0, y + 0.5);
  ctx.lineTo(width, y + 0.5);
  ctx.stroke();
  ctx.strokeStyle = '#ff4d6d';
  ctx.beginPath();
  ctx.moveTo(x - 6, y + 0.5);
  ctx.lineTo(x + 7, y + 0.5);
  ctx.moveTo(x + 0.5, y - 6);
  ctx.lineTo(x + 0.5, y + 7);
  ctx.stroke();
}

export async function startSpriteDebug(root: HTMLElement): Promise<void> {
  document.body.style.overflow = 'auto';
  root.style.position = 'static';
  const style = document.createElement('style');
  style.textContent = `
    .sd { padding: 16px 20px 40px; color: #d6ecea; font: 13px/1.4 ui-monospace, Menlo, Consolas, monospace; }
    .sd h1 { font-size: 18px; margin: 0 0 4px; }
    .sd h2 { font-size: 14px; margin: 24px 0 8px; color: #8fd9cf; border-bottom: 1px solid #234; padding-bottom: 4px; }
    .sd .grid { display: flex; flex-wrap: wrap; gap: 12px; align-items: flex-start; }
    .sd .card { background: #151821; border: 1px solid #262b38; border-radius: 6px; padding: 6px; }
    .sd .card canvas { display: block; image-rendering: pixelated; }
    .sd .label { display: flex; flex-direction: column; margin-top: 4px; }
    .sd .label span { color: #8a97a8; font-size: 11px; }
    .sd .missing { color: #ffb4a8; }
    .sd .note { color: #8a97a8; }
  `;
  document.head.appendChild(style);
  const page = document.createElement('div');
  page.className = 'sd';
  root.appendChild(page);
  page.innerHTML = `<h1>Spiritlands sprite check</h1>
    <div class="note">Every processed sprite at ${SCALE}x. Red cross = anchor (feet / base), teal line = ground. Animation sheets first (raw cells, cleaned frames, the loop at game size and 4x with its report), then the lodge pads, then the procedural animations used where a person has no sheet.
    <a href="?" style="color:#8fd9cf">back to the planet</a></div>
    <div class="note">Tribe colour: <a href="?debug=sprites" style="color:#8fd9cf">raw</a> ${TRIBE_COLOURS.map((c) =>
      `· <a href="?debug=sprites&colour=${c.name.toLowerCase()}" style="color:${c.css}">${c.name} (${c.clan})</a>`).join(' ')}</div>`;

  const atlas: Atlas | null = await loadAtlas();
  if (!atlas) {
    page.insertAdjacentHTML('beforeend', '<p class="missing">No atlas.json found. Run <code>npm run art</code>.</p>');
    return;
  }

  const section = (name: string) => {
    const h = document.createElement('h2');
    h.textContent = name;
    const grid = document.createElement('div');
    grid.className = 'grid';
    page.append(h, grid);
    return grid;
  };

  const cards: Card[] = [];

  // Stage 13: every unit still in each tribe colour (Blue, Red, Yellow, Green), side by side.
  {
    const stills = Object.entries(atlas.sprites).filter(([id, sp]) => sp.category === 'unit' && !id.startsWith('wanderer'));
    if (stills.length) {
      const g = section(`Tribe colours: ${TRIBE_COLOURS.map((c) => `${c.name} (${c.clan})`).join(' · ')}`);
      for (const [id, sp] of stills.slice(0, 12)) {
        const img = await new Promise<HTMLImageElement | null>((resolve) => {
          const im = new Image();
          im.onload = () => resolve(im);
          im.onerror = () => resolve(null);
          im.src = ASSET_BASE + sp.file;
        });
        if (!img) continue;
        const { ctx, canvas } = makeCard(g, id, 'blue · red · yellow · green', sp.w * 4 + 24, sp.h);
        checker(ctx, canvas.width, canvas.height);
        TRIBE_COLOURS.forEach((_, c) => ctx.drawImage(recolour(img, DEFAULT_PALETTE.indexOf(c)), 16 + c * (sp.w + 8) * SCALE, 16, sp.w * SCALE, sp.h * SCALE));
      }
    }
  }

  // Animation sheets (stage 5d).
  for (const id of Object.keys(atlas.animations ?? {})) {
    await animCard(section(`Animation sheet: ${id}`), atlas, id, cards);
  }

  // Lodge pads: the shipped picture and the attempt to clear its painted pad.
  const padIds = Object.keys(atlas.views ?? {}).filter((id) => atlas.views![id]!.padDebug);
  if (padIds.length) {
    const gPad = section('Lodge pads: shipped (left) · pad cleared (right)');
    for (const id of padIds) {
      const vs = atlas.views![id]!;
      const pd = vs.padDebug!;
      const { ctx, canvas } = makeCard(gPad, id,
        pd.kept ? 'kept the pad: clearing it chewed into the picture (see BUILD_LOG)' : 'pad cleared', vs.w, vs.h / 2);
      checker(ctx, canvas.width, canvas.height);
      const [a, b] = await Promise.all([pd.pad, pd.nopad].map((f) => loadImage(ASSET_BASE + f).catch(() => null)));
      if (a) ctx.drawImage(a, 16, 16, vs.w, vs.h);
      if (b) ctx.drawImage(b, 16 + vs.w + 8, 16, vs.w, vs.h);
    }
  }

  // Building view sets (stage 4c): front, right, back and the mirrored left,
  // side by side on one shared frame, so base lines and anchors can be compared.
  const viewIds = Object.keys(atlas.views ?? {});
  const VS = 1;
  if (viewIds.length) {
    const gViews = section(`Building views (${viewIds.length}): front · right · back · left (mirrored right)`);
    for (const id of viewIds) {
      const vs = atlas.views![id]!;
      const order: [string, string, boolean][] = [];
      for (const name of ['front', 'right', 'back', 'left']) {
        if (vs.views[name]) order.push([name, vs.views[name]!.file, false]);
        else if (vs.mirrored[name] && vs.views[vs.mirrored[name]!]) order.push([name, vs.views[vs.mirrored[name]!]!.file, true]);
      }
      const gap = 8;
      const w = order.length * vs.w + (order.length - 1) * gap;
      const { ctx, canvas } = makeCard(gViews, id,
        `${order.map((o) => o[0] + (o[2] ? ' (mirrored)' : '')).join(' · ')} · ${vs.w}x${vs.h} · anchor ${vs.anchor.join(',')} · scale ${vs.worldScale} · ${vs.tribePixels} tribe-colour px`,
        w / SCALE, vs.h / SCALE); // drawn at 1x so all four views fit
      checker(ctx, canvas.width, canvas.height);
      for (let k = 0; k < order.length; k++) {
        const [, file, mirror] = order[k]!;
        const img = await loadImage(ASSET_BASE + file).catch(() => null);
        const x0 = 16 + k * (vs.w + gap) * VS;
        if (img) {
          ctx.save();
          if (mirror) {
            // Mirrored about the anchor, as the game draws it.
            // Source column x lands at anchor - (x - anchorX): the base centre stays put.
            ctx.translate(x0 + 2 * vs.anchor[0] * VS, 0);
            ctx.scale(-1, 1);
            ctx.drawImage(img, 0, 16, vs.w * VS, vs.h * VS);
          } else {
            ctx.drawImage(img, x0, 16, vs.w * VS, vs.h * VS);
          }
          ctx.restore();
        }
        drawAnchor(ctx, x0 + vs.anchor[0] * VS, 16 + vs.anchor[1] * VS, canvas.width);
        ctx.fillStyle = '#d6ecea';
        ctx.fillText(order[k]![0], x0, 11);
      }
    }
  }

  // Stage 11c: the 3D source pictures of each building: the front and the
  // processed back side by side, each with its own footprint anchor (from its
  // raw block) and the front's anchor row carried across, then the front's
  // depth, relief and glow maps. Typed here, not in assets.ts.
  interface RawBlock { crop: [number, number, number, number]; anchorX: number; anchorRow: number; angleDeg: number; scale?: number }
  interface View3d {
    raw?: RawBlock;
    back?: { file: string; w: number; h: number; raw: RawBlock };
    maps?: { depth?: string; relief?: string; glow?: string; holed?: string };
    viewAngleDeg?: number;
  }
  const ids3d = viewIds.filter((id) => (atlas.views![id] as unknown as View3d).raw);
  if (ids3d.length) {
    const g3 = section(`3D source pictures (${ids3d.length}): front · back · depth · relief · glow`);
    for (const id of ids3d) {
      const vs = atlas.views![id]!;
      const v3 = vs as unknown as View3d;
      const front = vs.views['front']?.file;
      const tiles: { name: string; file: string; w: number; h: number; raw?: RawBlock }[] = [];
      if (front) tiles.push({ name: 'front', file: front, w: vs.w, h: vs.h, raw: v3.raw });
      if (v3.back) tiles.push({ name: 'back', file: v3.back.file, w: v3.back.w, h: v3.back.h, raw: v3.back.raw });
      for (const k of ['depth', 'relief', 'glow'] as const) if (v3.maps?.[k]) tiles.push({ name: k, file: v3.maps[k]!, w: vs.w, h: vs.h });
      const gap = 8;
      const TS = 0.6; // drawn small so a whole row fits
      const w = tiles.reduce((a, t) => a + t.w * TS, 0) + (tiles.length - 1) * gap;
      const h = Math.max(...tiles.map((t) => t.h * TS));
      const r = v3.raw!;
      const b = v3.back?.raw;
      const { ctx, canvas } = makeCard(g3, id,
        `${v3.viewAngleDeg ?? r.angleDeg}° · anchor ${r.anchorX},${r.anchorRow}` + (b ? ` · back ${b.angleDeg}°, anchor ${b.anchorX},${b.anchorRow}${b.scale && b.scale !== 1 ? `, scale ${b.scale}` : ''}` : ' · no back'),
        w / SCALE, h / SCALE);
      checker(ctx, canvas.width, canvas.height);
      let x0 = 16;
      let frontRowY = -1;
      for (const t of tiles) {
        const img = await loadImage(ASSET_BASE + t.file).catch(() => null);
        if (img) ctx.drawImage(img, x0, 16, t.w * TS, t.h * TS);
        ctx.fillStyle = '#d6ecea';
        ctx.fillText(t.name, x0, 11);
        if (t.raw) {
          const [cx0, cy0, cx1, cy1] = t.raw.crop;
          const ax = x0 + ((t.raw.anchorX - cx0) / (cx1 - cx0)) * t.w * TS;
          const ay = 16 + ((t.raw.anchorRow - cy0) / (cy1 - cy0)) * t.h * TS;
          if (t.name === 'front') frontRowY = ay;
          ctx.strokeStyle = '#ff4d6d';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(ax - 7, ay + 0.5); ctx.lineTo(ax + 8, ay + 0.5);
          ctx.moveTo(ax + 0.5, ay - 7); ctx.lineTo(ax + 0.5, ay + 8);
          ctx.stroke();
        }
        x0 += t.w * TS + gap;
      }
      if (frontRowY >= 0) {
        // The front's anchor row, carried across every tile.
        ctx.strokeStyle = 'rgba(80, 230, 210, 0.55)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(0, frontRowY + 0.5); ctx.lineTo(canvas.width, frontRowY + 0.5);
        ctx.stroke();
      }
    }
  }

  // Procedural animations: every pose on every person, live.
  const people = ['kin_idle', 'spiritcaller_idle', 'wanderer_idle', 'spearbearer_idle'].filter((id) => atlas.sprites[id]);
  const states: PoseState[] = ['idle', 'walk', 'carry', 'chop', 'pray', 'cast', 'thrown', 'dying', 'convert'];
  /** Timed states loop over this long, then hold a moment. */
  const LOOP_S = 1.8;
  const WALK_SPEED = 1.1; // body heights per second
  for (const id of people) {
    const s = atlas.sprites[id]!;
    const img = await loadImage(ASSET_BASE + s.file).catch(() => null);
    const g = section(`Procedural animation: ${id}`);
    for (const state of states) {
      const W = 150, H = 170;
      const el = document.createElement('div');
      el.className = 'card';
      const canvas = document.createElement('canvas');
      canvas.width = W;
      canvas.height = H;
      const ctx = canvas.getContext('2d')!;
      ctx.imageSmoothingEnabled = false;
      const label = document.createElement('div');
      label.className = 'label';
      label.innerHTML = `<b>${state}</b>`;
      el.append(canvas, label);
      g.appendChild(el);
      const phase = Math.random();
      cards.push({
        canvas,
        draw: (_frame) => {
          const t = performance.now() / 1000;
          const loop = (t % (LOOP_S + 0.6)) / LOOP_S;
          const pose = unitPose({
            state, time: t, phase, walked: t * WALK_SPEED * (state === 'carry' ? 0.8 : 1),
            stateTime: (t % (LOOP_S + 0.6)), progress: Math.min(1, loop), hitAge: state === 'thrown' ? (t % (LOOP_S + 0.6)) : 99,
            side: state === 'thrown' ? 1 : -1,
          });
          checker(ctx, W, H);
          const ax = W / 2, ay = H - 12;
          ctx.save();
          // The same transform as the sprite shader: scale, shear, then tilt about the feet.
          ctx.translate(ax, ay - pose.lift * s.h);
          ctx.rotate(pose.rot);
          ctx.transform(1, 0, -pose.shear, 1, 0, 0);
          ctx.scale(pose.sx, pose.sy);
          ctx.globalAlpha = pose.opacity;
          if (img) ctx.drawImage(img, -s.anchor[0], -s.anchor[1], s.w, s.h);
          if (pose.flash > 0) {
            ctx.globalCompositeOperation = 'source-atop';
            ctx.fillStyle = `rgba(255,255,255,${pose.flash})`;
            ctx.fillRect(-s.anchor[0], -s.anchor[1], s.w, s.h);
          }
          ctx.restore();
          if (pose.glow > 0) {
            ctx.fillStyle = `rgba(120,255,240,${pose.glow * 0.8})`;
            ctx.beginPath();
            ctx.arc(ax + s.w * 0.3, ay - s.h * 0.92, 4 + pose.glow * 6, 0, Math.PI * 2);
            ctx.fill();
          }
          drawAnchor(ctx, ax, ay, W);
        },
      });
    }
  }

  // Single sprites
  const spriteIds = Object.keys(atlas.sprites);
  const gSprites = section(`Sprites (${spriteIds.length})`);
  for (const id of spriteIds) {
    const s = atlas.sprites[id]!;
    const img = await loadImage(ASSET_BASE + s.file).catch(() => null);
    const { ctx, canvas } = makeCard(gSprites, id, `${s.category} · ${s.w}x${s.h} · anchor ${s.anchor.join(',')}`, s.w, s.h);
    checker(ctx, canvas.width, canvas.height);
    if (img) ctx.drawImage(img, 16, 16, s.w * SCALE, s.h * SCALE);
    drawAnchor(ctx, 16 + s.anchor[0] * SCALE, 16 + s.anchor[1] * SCALE, canvas.width);
  }

  // Icons
  const iconIds = Object.keys(atlas.icons);
  const gIcons = section(`Icons (${iconIds.length})`);
  for (const id of iconIds) {
    const s = atlas.icons[id]!;
    const img = await loadImage(ASSET_BASE + s.file).catch(() => null);
    const { ctx, canvas } = makeCard(gIcons, id, `${s.w}x${s.h}`, s.w / 2, s.h / 2);
    checker(ctx, canvas.width, canvas.height);
    if (img) ctx.drawImage(img, 16, 16, s.w, s.h);
  }

  // Stage 9: the spell icons, drawn in code by tools/spell-icons.mjs (and the two stage 5 ones they replace).
  const spellIcons = [...SPELL_BAR.map((sp) => SPELLS[sp]!.id), 'spirit_bolt_v1', 'land_bridge_v1'];
  const gSpell = section(`Spell icons (${SPELL_BAR.length}, made in code; the last two are the stage 5 originals)`);
  for (const id of spellIcons) {
    // Stage 11: the spell icons live in assets/ui/spells/ (`npm run art` clears assets/icons/); the stage 5 ones stay there.
    const img = await loadImage(id.endsWith('_v1') ? `${ASSET_BASE}icons/icon_${id.replace('_v1', '')}.png` : `${ASSET_BASE}ui/spells/icon_${id}.png`).catch(() => null);
    const name = SPELLS.find((sp) => sp.id === id)?.name ?? id;
    const key = SPELL_KEYS[SPELL_BAR.findIndex((sp) => SPELLS[sp]!.id === id)];
    const { ctx, canvas } = makeCard(gSpell, name, key ? `key ${key} · 128x128` : 'kept, not used', 128 / SCALE, 128 / SCALE);
    checker(ctx, canvas.width, canvas.height);
    if (img) ctx.drawImage(img, 16, 16, 128, 128);
  }

  // Textures, tiled 2x2 to show seams.
  const texIds = Object.keys(atlas.textures);
  const gTex = section(`Textures (${texIds.length}), tiled 2x2 to check seams`);
  for (const id of texIds) {
    const t = atlas.textures[id]!;
    const img = await loadImage(ASSET_BASE + t.file).catch(() => null);
    const { ctx } = makeCard(gTex, id + (t.placeholder ? ' (placeholder)' : ''), `${t.size}x${t.size}`, 128, 128);
    if (img) for (let y = 0; y < 2; y++) for (let x = 0; x < 2; x++) ctx.drawImage(img, 16 + x * 128, 16 + y * 128, 128, 128);
  }

  if (atlas.missing.length) {
    const h = document.createElement('h2');
    h.textContent = `Missing or failed (${atlas.missing.length})`;
    const list = document.createElement('div');
    list.className = 'missing';
    list.innerHTML = atlas.missing
      .map((m) => `${m.id} <span class="note">(${m.kind})</span> — art/raw/${m.file}${m.error ? ` — ${m.error}` : ''}`)
      .join('<br>');
    page.append(h, list);
  }

  let frame = 0;
  const tick = () => {
    for (const c of cards) c.draw(frame);
    frame++;
  };
  const loop = () => {
    tick();
    requestAnimationFrame(loop);
  };
  loop();
}

/** How long one cycle of a sheet plays, seconds, in "my order" (as the game times it). */
function cycleSeconds(d: AnimData): number {
  if (d.mode === 'distance') return (d.cycleBodyHeights ?? 1.5) / WALK_SPEED_BODY;
  if (d.mode === 'strike') return CHOP_STRIKE_TICKS / TICK_RATE;
  if (d.mode === 'once') return CAST_TICKS / TICK_RATE;
  return 1;
}

/** The frame (strip index) at time t seconds into "my order": the data's timing and sections. */
function myOrderFrame(d: AnimData, t: number): number {
  if (d.mode === 'sections' && d.sections) {
    const seq: [number, number][] = [];
    const sec = d.sections;
    for (const name of ['in', 'loop', 'loop', 'out']) {
      const s = sec[name];
      if (s) s.frames.forEach((f, k) => seq.push([f, s.durations[k]!]));
    }
    const total = seq.reduce((a, [, du]) => a + du, 0);
    let r = t % total;
    for (const [f, du] of seq) {
      if (r < du) return f;
      r -= du;
    }
    return seq[seq.length - 1]![0];
  }
  const c = cycleSeconds(d);
  const u = (t % (c + (d.mode === 'once' ? 0.5 : 0))) / c;
  const x = Math.min(0.9999, u);
  for (const f of d.frames) if (x < f.start + f.dur) return f.index;
  return d.frames[d.frames.length - 1]!.index;
}

/** One sheet: raw cells, cleaned frames, and the loop at game size and 4x, with controls and the report. */
async function animCard(grid: HTMLElement, atlas: Atlas, id: string, cards: Card[]): Promise<void> {
  const a = atlas.animations![id]!;
  const d: AnimData | null = a.data
    ? await fetch(ASSET_BASE + a.data).then((r) => (r.ok ? r.json() : null)).catch(() => null) : null;
  const [raw, clean, strip] = await Promise.all([
    a.debug ? loadImage(ASSET_BASE + a.debug.raw).catch(() => null) : null,
    a.debug ? loadImage(ASSET_BASE + a.debug.clean).catch(() => null) : null,
    loadImage(ASSET_BASE + a.file).catch(() => null),
  ]);
  const box = (title: string) => {
    const el = document.createElement('div');
    el.className = 'card';
    const label = document.createElement('div');
    label.className = 'label';
    label.innerHTML = `<b>${title}</b>`;
    el.appendChild(label);
    grid.appendChild(el);
    return el;
  };
  if (raw) {
    const el = box('raw sheet (cells as drawn)');
    raw.style.width = '520px';
    raw.style.display = 'block';
    el.prepend(raw);
  }
  if (clean) {
    const el = box('cleaned frames');
    clean.style.maxWidth = '720px';
    clean.style.display = 'block';
    clean.style.background = '#2c303a';
    el.prepend(clean);
  }
  if (!strip || !d) return;

  // The loop: game size (a Kin about 40 px tall) and 4x that, with a scrub slider and the order toggle.
  const GAME = 40 / 128;
  const el = box('loop: game size · 4x');
  const canvas = document.createElement('canvas');
  const big = GAME * 4;
  canvas.width = Math.ceil(a.frameW * (GAME + big)) + 48;
  canvas.height = Math.ceil(a.frameH * big) + 24;
  const ctx = canvas.getContext('2d')!;
  el.prepend(canvas);
  const controls = document.createElement('div');
  controls.style.cssText = 'display:flex;gap:10px;align-items:center;margin-top:4px;font-size:11px';
  controls.innerHTML = `<label><input type="checkbox" checked> play</label>
    <input type="range" min="0" max="1000" value="0" style="width:180px">
    <label><input type="radio" name="ord-${id}" value="mine" checked> my order</label>
    <label><input type="radio" name="ord-${id}" value="raw"> raw order</label>
    <span class="note"></span>`;
  el.appendChild(controls);
  const [play, slider] = [...controls.querySelectorAll('input')] as HTMLInputElement[];
  const readout = controls.querySelector('span')!;
  const report = document.createElement('div');
  report.className = 'note';
  report.style.cssText = 'max-width:560px;white-space:pre-wrap;font-size:11px;margin-top:6px';
  report.textContent = d.report.steps.map((x) => '· ' + x).join('\n');
  el.appendChild(report);

  const rawOrder = [...d.frames].sort((x, y) => x.raw - y.raw);
  const start = performance.now();
  cards.push({
    canvas,
    draw: () => {
      const mine = (controls.querySelector(`input[value="mine"]`) as HTMLInputElement).checked;
      const period = mine ? (d.mode === 'sections' ? 8 : cycleSeconds(d) + (d.mode === 'once' ? 0.5 : 0)) : rawOrder.length * 0.12;
      let t: number;
      if (play.checked) {
        t = ((performance.now() - start) / 1000) % period;
        slider.value = String(Math.round((t / period) * 1000));
      } else {
        t = (Number(slider.value) / 1000) * period;
      }
      const index = mine ? myOrderFrame(d, t) : rawOrder[Math.min(rawOrder.length - 1, Math.floor(t / 0.12))]!.index;
      const f = d.frames.find((x) => x.index === index);
      readout.textContent = `frame ${index + 1}${f ? ` (drawn ${f.raw})` : ''}${f?.hit ? ' · hit' : ''}${f?.release ? ' · release' : ''}${f?.plant ? ' · foot down' : ''}`;
      checker(ctx, canvas.width, canvas.height);
      const r = a.frames[index]!;
      ctx.imageSmoothingEnabled = true;
      const ground = canvas.height - 12;
      for (const [x0, k] of [[16, GAME], [32 + a.frameW * GAME, big]] as const) {
        ctx.drawImage(strip, r.x, r.y, r.w, r.h, x0, ground - a.anchor[1] * k, r.w * k, r.h * k);
        drawAnchor(ctx, x0 + a.anchor[0] * k, ground, canvas.width);
      }
    },
  });
}
