// ?debug=sprites: shows every processed sprite, icon and texture on a
// checkerboard, with the id and anchor point marked, and plays every
// procedural animation (poses.ts) on every person.

import { ASSET_BASE, loadAtlas, type Atlas } from './assets';
import { unitPose, type PoseState } from './poses';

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
    <div class="note">Every processed sprite at ${SCALE}x. Red cross = anchor (feet / base), teal line = ground. People are single images; their animations are made in code and play live below.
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
