// Stage 9: draws every spell icon in code, in one style: a pale turquoise
// rune with a soft glow on a dark leather disc with a thin bone rim. Each
// glyph is a few vector strokes in a 128-unit box; the disc, rim and glow are
// shared. Writes 128 px PNGs to public/assets/icons/icon_<spell id>.png.
//
//   node tools/spell-icons.mjs
//
// The hand-drawn stage 5 icons for Spirit Bolt and Land Bridge are kept as
// icon_spirit_bolt_v1.png and icon_land_bridge_v1.png.
import sharp from 'sharp';
import { existsSync, copyFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = join(root, 'public/assets/icons');
const SIZE = 128;

const RUNE = '#bffff6';
const GLOW = '#3fe8d8';

/** The glyphs: SVG strokes (and a few fills) on a 128 box, centre 64,64, inside a radius of about 40. */
const GLYPHS = {
  // An orb of spirit with its trail.
  spirit_bolt: `
    <circle cx="76" cy="52" r="13"/>
    <circle cx="76" cy="52" r="4" class="f"/>
    <path d="M65 61 L34 92 M70 68 L46 92 M58 56 L32 78"/>`,
  // Hornets swirling.
  stinging_swarm: `
    <path d="M40 46 q8 -10 18 -2 M70 36 q8 -8 16 0 M84 62 q8 -6 12 4 M52 80 q8 -8 16 -2 M34 66 q6 -6 12 0"/>
    <g class="f">
      <ellipse cx="49" cy="48" rx="5" ry="3.2" transform="rotate(-20 49 48)"/>
      <ellipse cx="78" cy="38" rx="5" ry="3.2" transform="rotate(15 78 38)"/>
      <ellipse cx="90" cy="66" rx="5" ry="3.2" transform="rotate(60 90 66)"/>
      <ellipse cx="60" cy="80" rx="5" ry="3.2" transform="rotate(-10 60 80)"/>
      <ellipse cx="40" cy="68" rx="4" ry="2.6" transform="rotate(30 40 68)"/>
      <ellipse cx="68" cy="58" rx="6" ry="3.8" transform="rotate(-35 68 58)"/>
    </g>
    <path d="M64 52 l-4 -7 M72 54 l5 -6"/>`,
  // An arch of earth over the waves.
  land_bridge: `
    <path d="M28 70 Q64 26 100 70"/>
    <path d="M38 70 Q64 40 90 70"/>
    <path d="M28 70 h10 M90 70 h10"/>
    <path d="M30 86 q8 -6 16 0 t16 0 t16 0 t16 0"/>`,
  // Ground pressed flat.
  level_ground: `
    <path d="M28 78 H100"/>
    <path d="M32 62 q10 -18 20 -6 q8 10 16 -4 q10 -16 28 10" stroke-dasharray="5 6"/>
    <path d="M48 30 v18 M40 40 l8 8 l8 -8 M80 30 v18 M72 40 l8 8 l8 -8"/>
    <path d="M36 92 H92"/>`,
  // A forked bolt from the sky.
  sky_spear: `
    <path d="M70 24 L52 60 H68 L50 100"/>
    <path d="M60 80 L78 92 M58 44 L40 52"/>
    <path d="M44 28 q8 -6 16 0 M78 28 q8 -6 16 0"/>`,
  // A dome over the tribe.
  spirit_ward: `
    <path d="M30 84 Q30 34 64 34 Q98 34 98 84"/>
    <path d="M26 84 H102"/>
    <path d="M64 44 v14 M57 51 h14"/>
    <g class="f"><circle cx="50" cy="74" r="4"/><circle cx="64" cy="72" r="4"/><circle cx="78" cy="74" r="4"/></g>`,
  // The funnel.
  whirlwind: `
    <path d="M30 34 Q64 24 98 34 Q64 44 30 34"/>
    <path d="M36 50 Q64 42 90 50"/>
    <path d="M44 64 Q64 58 82 64"/>
    <path d="M52 77 Q64 72 74 77"/>
    <path d="M60 88 Q64 86 66 90 Q62 96 58 100"/>`,
  // Bubbling mud and a sinking head.
  sinking_mire: `
    <path d="M26 70 q9 -7 18 0 t18 0 t18 0 t18 0"/>
    <path d="M32 86 q8 -6 16 0 t16 0 t16 0 t16 0"/>
    <path d="M56 64 a8 8 0 0 1 16 0"/>
    <circle cx="44" cy="50" r="4"/><circle cx="84" cy="44" r="6"/><circle cx="70" cy="34" r="3"/>`,
  // Ground split by a crack, shaking.
  earthshake: `
    <path d="M26 66 H50 L56 58 L62 74 L68 62 L74 70 H102"/>
    <path d="M60 70 L56 86 L64 96"/>
    <path d="M36 80 L44 88 M92 78 L84 88"/>
    <path d="M30 44 q4 -4 0 -8 q-4 -4 0 -8 M98 44 q4 -4 0 -8 q-4 -4 0 -8"/>`,
  // A volcano with lava running down.
  fire_mountain: `
    <path d="M24 94 L54 46 H74 L104 94 Z"/>
    <path d="M58 46 q-2 10 -8 18 q-4 8 -10 14 M70 46 q4 12 12 22 q4 6 6 14" class="lava"/>
    <path d="M58 36 q-6 -8 0 -14 M70 36 q6 -10 -2 -16 M64 34 q2 -6 0 -12"/>`,
};

function svg(glyph) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}" viewBox="0 0 128 128">
  <defs>
    <radialGradient id="leather" cx="42%" cy="36%" r="70%">
      <stop offset="0" stop-color="#4a3424"/>
      <stop offset="0.6" stop-color="#2e1f15"/>
      <stop offset="1" stop-color="#170f0a"/>
    </radialGradient>
    <filter id="grain" x="0" y="0" width="100%" height="100%">
      <feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="2" seed="7" result="n"/>
      <feColorMatrix in="n" type="matrix" values="0 0 0 0 0.1  0 0 0 0 0.07  0 0 0 0 0.04  0 0 0 0.55 0"/>
      <feComposite in2="SourceGraphic" operator="in"/>
    </filter>
    <filter id="glow" x="-30%" y="-30%" width="160%" height="160%">
      <feGaussianBlur in="SourceAlpha" stdDeviation="4.5" result="b"/>
      <feFlood flood-color="${GLOW}" flood-opacity="0.95"/>
      <feComposite in2="b" operator="in" result="g"/>
      <feMerge><feMergeNode in="g"/><feMergeNode in="g"/><feMergeNode in="SourceGraphic"/></feMerge>
    </filter>
    <clipPath id="disc"><circle cx="64" cy="64" r="58"/></clipPath>
  </defs>
  <circle cx="64" cy="64" r="60" fill="#0c0806" opacity="0.6"/>
  <circle cx="64" cy="64" r="58" fill="url(#leather)"/>
  <rect width="128" height="128" clip-path="url(#disc)" filter="url(#grain)" fill="#fff"/>
  <circle cx="64" cy="64" r="51" fill="none" stroke="#1a110b" stroke-width="1.5" stroke-dasharray="3 4" opacity="0.8"/>
  <circle cx="64" cy="64" r="57" fill="none" stroke="#e9dcc0" stroke-width="2.6"/>
  <circle cx="64" cy="64" r="58.6" fill="none" stroke="#6d5a44" stroke-width="0.8"/>
  <g filter="url(#glow)" fill="none" stroke="${RUNE}" stroke-width="5.5" stroke-linecap="round" stroke-linejoin="round">
    <style>.f { fill: ${RUNE}; stroke: none; } .lava { stroke: #ffd9a0; }</style>
    ${glyph}
  </g>
</svg>`;
}

mkdirSync(outDir, { recursive: true });
// Keep the stage 5 icons the first time round.
for (const id of ['spirit_bolt', 'land_bridge']) {
  const old = join(outDir, `icon_${id}.png`);
  const keep = join(outDir, `icon_${id}_v1.png`);
  if (existsSync(old) && !existsSync(keep)) copyFileSync(old, keep);
}
for (const [id, glyph] of Object.entries(GLYPHS)) {
  const file = join(outDir, `icon_${id}.png`);
  await sharp(Buffer.from(svg(glyph))).resize(SIZE, SIZE).png({ compressionLevel: 9 }).toFile(file);
  console.log(`wrote public/assets/icons/icon_${id}.png`);
}
