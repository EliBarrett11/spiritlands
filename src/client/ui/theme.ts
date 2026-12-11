// Stage 11: the interface's look, set up once: the two fonts (served from
// public/fonts, both under the SIL Open Font License), the theme stylesheet
// (theme.css), the textures drawn in code (wood grain, fine grain, the carved
// bone corners) handed to the CSS as variables, and the hover and click
// sound hooks on every button.

import './theme.css';
import { wireButtonSounds } from './sfx';
import { hudRoot } from './layout';

const FONT_BASE = `${import.meta.env.BASE_URL}fonts/`;

/** The display font (titles) and the text font, with the weights the theme uses. */
const FONTS: { family: string; dir: string; file: (w: number, italic: boolean) => string; weights: number[]; italic?: number[] }[] = [
  { family: 'Cinzel', dir: 'cinzel', file: (w) => `cinzel-latin-${w}-normal.woff2`, weights: [600, 700, 800] },
  {
    family: 'Alegreya Sans', dir: 'alegreya-sans', file: (w, i) => `alegreya-sans-latin-${w}-${i ? 'italic' : 'normal'}.woff2`,
    weights: [400, 500, 700, 800], italic: [400],
  },
];

function fontFaces(): string {
  const out: string[] = [];
  for (const f of FONTS) {
    const faces = [...f.weights.map((w) => [w, false] as const), ...(f.italic ?? []).map((w) => [w, true] as const)];
    for (const [w, italic] of faces) {
      out.push(`@font-face { font-family: '${f.family}'; font-style: ${italic ? 'italic' : 'normal'}; font-weight: ${w};
        font-display: swap; src: url('${FONT_BASE}${f.dir}/${f.file(w, italic)}') format('woff2'); }`);
    }
  }
  return out.join('\n');
}

/** A small seeded random (the textures look the same every load). */
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Smooth 1D value noise over a looped table. */
function noise1(table: Float32Array, x: number): number {
  const n = table.length;
  const i = Math.floor(x), f = x - i;
  const a = table[((i % n) + n) % n]!, b = table[(((i + 1) % n) + n) % n]!;
  const t = f * f * (3 - 2 * f);
  return a + (b - a) * t;
}

/** Dark wood grain: long wavy streaks and a few knots, as light and shade over the panel colour. Tiles. */
function woodTexture(): string {
  const W = 512, H = 256;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const g = c.getContext('2d')!;
  const img = g.createImageData(W, H);
  const r = rng(11);
  const t1 = Float32Array.from({ length: 64 }, () => r());
  const t2 = Float32Array.from({ length: 128 }, () => r());
  const t3 = Float32Array.from({ length: 32 }, () => r());
  const knots = Array.from({ length: 3 }, () => ({ x: r() * W, y: r() * H, rad: 10 + r() * 14 }));
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      // The grain runs along x; it wanders with a slow wave and bends round knots.
      let yy = y + 6 * Math.sin((x / W) * Math.PI * 2 * 2 + noise1(t3, y / 24) * 6) ;
      for (const k of knots) {
        const dx = (x - k.x) / (k.rad * 3), dy = (y - k.y) / k.rad;
        const d2 = dx * dx + dy * dy;
        if (d2 < 4) yy += (y < k.y ? -1 : 1) * k.rad * 0.7 * Math.exp(-d2 * 1.4);
      }
      const rings = noise1(t1, yy / 5.5) * 0.65 + noise1(t2, yy / 1.7 + x / 300) * 0.35;
      const fine = r() * 0.18;
      let v = rings * 0.85 + fine;
      for (const k of knots) {
        const dx = x - k.x, dy = (y - k.y) * 2.4;
        const d = Math.sqrt(dx * dx + dy * dy) / k.rad;
        if (d < 1.2) v = v * 0.5 + 0.5 * (0.5 + 0.5 * Math.sin(d * 14));
      }
      const o = (y * W + x) * 4;
      // Light streaks lift, dark ones sink: encoded as white or black with alpha.
      const lift = v - 0.5;
      const col = lift > 0 ? 255 : 0;
      img.data[o] = col;
      img.data[o + 1] = lift > 0 ? 226 : 0;
      img.data[o + 2] = lift > 0 ? 180 : 0;
      img.data[o + 3] = Math.min(255, Math.abs(lift) * 2 * (lift > 0 ? 40 : 120));
    }
  }
  g.putImageData(img, 0, 0);
  return c.toDataURL('image/png');
}

/** Fine speckled grain for bone, parchment and leather. */
function grainTexture(): string {
  const N = 160;
  const c = document.createElement('canvas');
  c.width = c.height = N;
  const g = c.getContext('2d')!;
  const img = g.createImageData(N, N);
  const r = rng(29);
  for (let k = 0; k < N * N; k++) {
    const v = r();
    const o = k * 4;
    const dark = v < 0.5;
    img.data[o] = img.data[o + 1] = img.data[o + 2] = dark ? 0 : 255;
    img.data[o + 3] = Math.round(Math.abs(v - 0.5) * 2 * (dark ? 46 : 22));
  }
  g.putImageData(img, 0, 0);
  return c.toDataURL('image/png');
}

/** A carved bone corner piece, mirrored for each corner (fx, fy: -1 to flip). */
function cornerSvg(fx: number, fy: number): string {
  const svg = `<svg xmlns='http://www.w3.org/2000/svg' width='34' height='34' viewBox='0 0 34 34'>
    <g transform='translate(${fx < 0 ? 34 : 0} ${fy < 0 ? 34 : 0}) scale(${fx} ${fy})'>
    <defs><linearGradient id='b' x1='0' y1='0' x2='1' y2='1'>
      <stop offset='0' stop-color='#f3e8cf'/><stop offset='.55' stop-color='#cdb88f'/><stop offset='1' stop-color='#8a7354'/></linearGradient></defs>
    <path d='M2 2h20c-3 2-6 3-9 3.2C10 5.5 7.5 7 6 9.5 5 12 5 16 2 22z' fill='url(#b)' stroke='#2a1a0e' stroke-width='1.1'/>
    <path d='M5 5c3 0 5-.4 7.4-1.3M5 5c0 3-.4 5-1.3 7.4' fill='none' stroke='#6b5638' stroke-width='.9'/>
    <circle cx='8.4' cy='8.4' r='2.6' fill='#1a110a' stroke='#e2cfa6' stroke-width='1'/>
    <circle cx='8.4' cy='8.4' r='1.1' fill='#5ff0e0'/>
  </g></svg>`;
  return `url("data:image/svg+xml;utf8,${encodeURIComponent(svg)}")`;
}

let done = false;

/** Sets up the theme (once). Safe to call from every HUD part. */
export function ensureTheme(): void {
  if (done) return;
  done = true;
  const style = document.createElement('style');
  style.dataset.ui = 'fonts';
  style.textContent = fontFaces();
  document.head.appendChild(style);
  const root = document.documentElement.style;
  try {
    root.setProperty('--tex-wood', `url(${woodTexture()})`);
    root.setProperty('--tex-grain', `url(${grainTexture()})`);
  } catch { /* no canvas: plain gradients */ }
  root.setProperty('--orn-tl', cornerSvg(1, 1));
  root.setProperty('--orn-tr', cornerSvg(-1, 1));
  root.setProperty('--orn-bl', cornerSvg(1, -1));
  root.setProperty('--orn-br', cornerSvg(-1, -1));
  document.body.classList.add('ui-themed');
  wireButtonSounds(document);
  hudRoot();
}
