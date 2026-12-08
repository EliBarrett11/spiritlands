// ?debug=sprites: shows every processed sprite, animation, icon and texture on a
// checkerboard, with the id and anchor point marked. Animations play at 8 fps.

import { ASSET_BASE, loadAtlas, type Atlas } from './assets';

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

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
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
    <div class="note">Every processed sprite at ${SCALE}x. Red cross = anchor (feet / base), teal line = ground. Animations play at 8 fps.
    <a href="?" style="color:#8fd9cf">back to the planet</a></div>`;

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

  // Animations
  const animIds = Object.keys(atlas.animations);
  const gAnim = section(`Animations (${animIds.length})`);
  for (const id of animIds) {
    const a = atlas.animations[id]!;
    const img = await loadImage(ASSET_BASE + a.file).catch(() => null);
    const { canvas, ctx } = makeCard(gAnim, id, `${a.frames.length} frames · ${a.frameW}x${a.frameH} · anchor ${a.anchor.join(',')}`, a.frameW, a.frameH);
    cards.push({
      canvas,
      draw: (frame) => {
        checker(ctx, canvas.width, canvas.height);
        const f = a.frames[frame % a.frames.length]!;
        if (img) ctx.drawImage(img, f.x, f.y, f.w, f.h, 16, 16, f.w * SCALE, f.h * SCALE);
        drawAnchor(ctx, 16 + a.anchor[0] * SCALE, 16 + a.anchor[1] * SCALE, canvas.width);
        ctx.fillStyle = '#d6ecea';
        ctx.fillText(`${(frame % a.frames.length) + 1}/${a.frames.length}`, 4, 11);
      },
    });
  }

  // Strips: all frames side by side, to compare poses.
  const gStrip = section('Animation strips');
  for (const id of animIds) {
    const a = atlas.animations[id]!;
    const img = await loadImage(ASSET_BASE + a.file).catch(() => null);
    const w = a.frameW * a.frames.length;
    const { ctx, canvas } = makeCard(gStrip, id, a.file, w, a.frameH);
    checker(ctx, canvas.width, canvas.height);
    if (img) ctx.drawImage(img, 16, 16, w * SCALE, a.frameH * SCALE);
    for (let k = 0; k < a.frames.length; k++) {
      drawAnchor(ctx, 16 + (k * a.frameW + a.anchor[0]) * SCALE, 16 + a.anchor[1] * SCALE, 0);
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

  // Textures, tiled 2x2 to show seams.
  const texIds = Object.keys(atlas.textures);
  const gTex = section(`Textures (${texIds.length}), tiled 2x2 to check seams`);
  for (const id of texIds) {
    const t = atlas.textures[id]!;
    const img = await loadImage(ASSET_BASE + t.file).catch(() => null);
    const { ctx } = makeCard(gTex, id + (t.placeholder ? ' (placeholder)' : ''), `${t.size}x${t.size}`, t.size / 2, t.size / 2);
    if (img) for (let y = 0; y < 2; y++) for (let x = 0; x < 2; x++) ctx.drawImage(img, 16 + x * t.size / 2, 16 + y * t.size / 2, t.size / 2, t.size / 2);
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
  tick();
  setInterval(tick, 1000 / 8);
}
