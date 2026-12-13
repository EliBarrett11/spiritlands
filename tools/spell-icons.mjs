// Stage 9: draws every spell icon in code, in one style: a pale turquoise
// rune with a soft glow on a dark leather disc with a thin bone rim. Each
// glyph is a few vector strokes in a 128-unit box; the disc, rim and glow are
// shared. Writes 128 px PNGs to public/assets/ui/spells/icon_<spell id>.png.
//
// Stage 11: also the interface's glyphs (resources, tools, orders, menus) in
// the same hand: strokes on a 24-unit box, drawn by the client as inline SVG
// in currentColor so they take the theme's colours and hover states. They are
// written to src/client/ui/glyphs.ts. The spell icons moved out of
// public/assets/icons/ because `npm run art` clears that folder (it had
// deleted them in stage 9b).
//
//   node tools/spell-icons.mjs
import sharp from 'sharp';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = join(root, 'public/assets/ui/spells');
const glyphFile = join(root, 'src/client/ui/glyphs.ts');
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
  // Stage 12: a warm beam falling on a Wanderer who lifts her arms.
  call_of_kin: `
    <path d="M64 20 v12 M44 26 l6 9 M84 26 l-6 9 M30 42 l9 4 M98 42 l-9 4"/>
    <circle cx="64" cy="60" r="6.5"/>
    <path d="M64 70 V88 M64 88 L55 104 M64 88 L73 104"/>
    <path d="M64 74 L49 58 M64 74 L79 58"/>
    <path d="M40 104 h48"/>`,
  // Stage 12: drifting bands of mist over a closing eye.
  mist_veil: `
    <path d="M44 38 q20 14 40 0"/>
    <path d="M50 46 l-3 6 M64 49 v7 M78 46 l3 6"/>
    <path d="M24 66 q10 -8 20 0 t20 0 t20 0 t20 0"/>
    <path d="M32 80 q8 -6 16 0 t16 0 t16 0 t16 0" stroke-dasharray="7 7"/>
    <path d="M26 94 q9 -7 18 0 t18 0 t18 0 t18 0" opacity="0.7"/>`,
  // Stage 12: notes of light winding round in a swirl.
  trance_song: `
    <path d="M64 70 a4 4 0 1 1 6 -4 a10 10 0 1 1 -18 6 a17 17 0 1 1 32 -10 a24 24 0 0 1 -4 22"/>
    <ellipse cx="34" cy="50" rx="6" ry="4.4" transform="rotate(-20 34 50)" class="f"/>
    <path d="M39 48 V26 l10 -3"/>
    <ellipse cx="92" cy="100" rx="5" ry="3.8" transform="rotate(-20 92 100)" class="f"/>
    <path d="M96.5 98 V80"/>
    <g class="f"><circle cx="96" cy="34" r="2.6"/><circle cx="30" cy="96" r="2.2"/></g>`,
  // Stage 12: a round bite out of the land, the sea foaming in.
  seas_hunger: `
    <path d="M64 32 L72 38 L82 36 L88 46 L96 52 L94 62 L98 72 L90 80 L86 90 L74 92 L64 98 L54 92 L42 90 L38 80 L30 72 L34 62 L32 52 L40 46 L46 36 L56 38 Z"/>
    <path d="M44 60 q5 -5 10 0 t10 0 t10 0 t10 0"/>
    <path d="M48 74 q4 -4 8 0 t8 0 t8 0 t8 0"/>
    <path d="M24 30 l10 10 M104 30 l-10 10 M22 100 l10 -8 M106 100 l-10 -8"/>`,
  // Stage 12: burning stones streaking down.
  ember_rain: `
    <path d="M30 22 L50 50 M58 16 L76 44 M86 26 L98 46" stroke-dasharray="3 6"/>
    <path d="M26 98 H102"/>
    <path d="M58 92 l-5 -8 M66 90 v-10 M74 92 l5 -8"/>
    <g class="lf"><circle cx="54" cy="56" r="7"/><circle cx="80" cy="50" r="6"/><circle cx="100" cy="51" r="4.5"/></g>`,
  // Stage 12: a spirit bird spread wide, stooping.
  night_raptor: `
    <path d="M64 52 Q46 30 20 34 Q36 42 40 56 Q54 54 64 68 Q74 54 88 56 Q92 42 108 34 Q82 30 64 52 Z"/>
    <path d="M30 38 l6 10 M42 36 l4 12 M98 38 l-6 10 M86 36 l-4 12"/>
    <path d="M64 68 L56 92 L64 86 L72 92 Z"/>
    <circle cx="64" cy="46" r="5" class="f"/>
    <path d="M64 51 v6"/>`,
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
    <style>.f { fill: ${RUNE}; stroke: none; } .lava { stroke: #ffd9a0; } .lf { fill: #ffd9a0; stroke: none; }</style>
    ${glyph}
  </g>
</svg>`;
}

mkdirSync(outDir, { recursive: true });
for (const [id, glyph] of Object.entries(GLYPHS)) {
  const file = join(outDir, `icon_${id}.png`);
  await sharp(Buffer.from(svg(glyph))).resize(SIZE, SIZE).png({ compressionLevel: 9 }).toFile(file);
  console.log(`wrote public/assets/ui/spells/icon_${id}.png`);
}

// Stage 11: the interface glyphs. Strokes in currentColor on a 24 box; `class="f"` fills.
const UI_GLYPHS = {
  // Resources and the top bar.
  pop: '<circle cx="9" cy="7.2" r="3"/><path d="M3.5 20v-1.2a5.5 5.5 0 0 1 11 0V20"/><circle cx="16.8" cy="8.6" r="2.4"/><path d="M16.2 13.4a4.6 4.6 0 0 1 4.8 4.6V20"/>',
  wood: '<circle cx="7" cy="16" r="3.4"/><circle cx="17" cy="16" r="3.4"/><circle cx="12" cy="8.6" r="3.4"/><circle class="f" cx="7" cy="16" r="1"/><circle class="f" cx="17" cy="16" r="1"/><circle class="f" cx="12" cy="8.6" r="1"/>',
  mana: '<path d="M12 3c3.6 4.6 6.2 7.9 6.2 11.2a6.2 6.2 0 0 1-12.4 0C5.8 10.9 8.4 7.6 12 3z"/><path d="M9.4 14.6a2.7 2.7 0 0 0 2.6 2.7"/>',
  time: '<path d="M6 3h12M6 21h12"/><path d="M7.5 3c0 5 3.8 6.6 3.8 9s-3.8 4-3.8 9M16.5 3c0 5-3.8 6.6-3.8 9s3.8 4 3.8 9"/><path class="f" d="M9.6 19.6 12 16.6l2.4 3z"/>',
  shield: '<path d="M12 3l7 2.8v5.4c0 4.4-3 7.9-7 9.8-4-1.9-7-5.4-7-9.8V5.8z"/><path d="M12 7v10"/>',
  heart: '<path d="M12 20s-7.5-4.6-7.5-10A4.3 4.3 0 0 1 12 7.4 4.3 4.3 0 0 1 19.5 10c0 5.4-7.5 10-7.5 10z"/>',
  lodge: '<path d="M3 11.5 12 4l9 7.5"/><path d="M5.5 9.6V20h13V9.6"/><path d="M10 20v-5h4v5"/>',
  // Match controls and menus.
  pause: '<path class="f" d="M7 5h3.4v14H7zM13.6 5H17v14h-3.4z"/>',
  play: '<path class="f" d="M8 4.8 19 12 8 19.2z"/>',
  speed: '<path d="M4.5 6l6 6-6 6M12.5 6l6 6-6 6"/>',
  gear: '<circle cx="12" cy="12" r="2.8"/><circle cx="12" cy="12" r="6.2"/><path d="M12 2.6v3.2M12 18.2v3.2M2.6 12h3.2M18.2 12h3.2M5.4 5.4l2.2 2.2M16.4 16.4l2.2 2.2M5.4 18.6l2.2-2.2M16.4 7.6l2.2-2.2"/>',
  keys: '<rect x="2.5" y="6" width="19" height="12" rx="2.2"/><path d="M6 10h1M9.5 10h1M13 10h1M16.5 10h1M7.5 14h9"/>',
  sound: '<path d="M4 9h4l5-4v14l-5-4H4z"/><path d="M16.5 9a4 4 0 0 1 0 6M19 6.5a7.5 7.5 0 0 1 0 11"/>',
  close: '<path d="M6 6l12 12M18 6 6 18"/>',
  moon: '<path d="M15.5 3.5A8.6 8.6 0 1 0 20.5 15a7 7 0 0 1-5-11.5z"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2.5V5M12 19v2.5M2.5 12H5M19 12h2.5M5.3 5.3l1.8 1.8M16.9 16.9l1.8 1.8M5.3 18.7l1.8-1.8M16.9 7.1l1.8-1.8"/>',
  alert: '<path d="M12 3.2 21.5 20h-19z"/><path d="M12 9.6v5"/><circle class="f" cx="12" cy="17.3" r="1.1"/>',
  eye: '<path d="M2.5 12s3.5-6.5 9.5-6.5S21.5 12 21.5 12s-3.5 6.5-9.5 6.5S2.5 12 2.5 12z"/><circle cx="12" cy="12" r="2.8"/>',
  // The land tools.
  camera: '<path d="M12 3v4M12 17v4M3 12h4M17 12h4"/><circle cx="12" cy="12" r="5"/><circle class="f" cx="12" cy="12" r="1.6"/>',
  raise: '<path d="M12 3.5v10M7.6 7.9 12 3.5l4.4 4.4"/><path d="M2.8 20.5c3-4.4 5.4-5.6 9.2-5.6s6.2 1.2 9.2 5.6z"/>',
  lower: '<path d="M12 3.5v9M7.6 8.1 12 12.5l4.4-4.4"/><path d="M2.8 15.5c3 3.6 5.4 5 9.2 5s6.2-1.4 9.2-5"/>',
  flatten: '<path d="M2.8 18.5h18.4"/><path d="M7.5 3.5v9M4.9 9.9l2.6 2.6 2.6-2.6M16.5 3.5v9M13.9 9.9l2.6 2.6 2.6-2.6"/>',
  brush: '<circle cx="12" cy="12" r="8" stroke-dasharray="2.6 2.4"/><circle class="f" cx="12" cy="12" r="2.2"/>',
  build: '<path d="M3 11.5 12 4l9 7.5"/><path d="M5.5 9.6V20h13V9.6"/><path d="M10 20v-5h4v5"/>',
  // Orders.
  patrol: '<path d="M4.2 12a7.8 7.8 0 0 1 13.6-5.2"/><path d="M18.6 3v4.2h-4.2"/><path d="M19.8 12a7.8 7.8 0 0 1-13.6 5.2"/><path d="M5.4 21v-4.2h4.2"/>',
  stand: '<path d="M7 21V3.5"/><path d="M7 4.5h10.5l-2.6 3.6 2.6 3.6H7"/><path d="M3.5 21h7"/>',
  guard: '<path d="M12 3l7 2.8v5.4c0 4.4-3 7.9-7 9.8-4-1.9-7-5.4-7-9.8V5.8z"/><path class="f" d="m12 8.2 1.2 2.5 2.7.4-2 1.9.5 2.7-2.4-1.3-2.4 1.3.5-2.7-2-1.9 2.7-.4z"/>',
  pray: '<circle cx="12" cy="5.2" r="2.2"/><path d="M12 8.6v6.6M12 15.2l-3 5.8M12 15.2l3 5.8M4.5 4.5l7.5 5.6 7.5-5.6"/>',
  exit: '<path d="M14 4H5.5v16H14"/><path d="M10.5 12H21M17.4 8.4 21 12l-3.6 3.6"/>',
  train: '<circle cx="9" cy="6.5" r="2.6"/><path d="M4 20v-3.5a5 5 0 0 1 10 0V20"/><path d="M18 8.5v7M14.5 12h7"/>',
  home: '<path d="M3 12 12 4l9 8"/><path d="M6 10v10h12V10"/><circle class="f" cx="12" cy="15" r="1.6"/>',
  caller: '<path d="M8.6 21 14.6 7"/><circle cx="16" cy="4.6" r="2.4"/><path d="M19.6 2.4l1-1M20.8 6.6H22M12.6 1.6l.4 1"/>',
  idle: '<circle cx="8" cy="6.8" r="2.4"/><path d="M8 10v6M8 16l-2.6 5M8 16l2.6 5M4.4 12.6h7.2"/><path d="M14 3.5h4.2L14 7.7h4.2M16.2 11h3.2L16.2 14.2h3.2"/>',
  warriors: '<path d="M4 20.5 18.2 6.3M20 20.5 5.8 6.3"/><path class="f" d="m18.2 6.3 3.3-3.3-.9 4.6zM5.8 6.3 2.5 3l4.6.9z"/><path d="M6.5 15.8l1.7 1.7M17.5 15.8l-1.7 1.7"/>',
  paths: '<path d="M4 19.5c4-1 3.2-6 8-7s4-6 8-7" stroke-dasharray="2.2 2.6"/><circle class="f" cx="20" cy="5.2" r="2"/><circle cx="4" cy="19.5" r="1.4"/>',
  attack: '<path d="M5 19 17.5 6.5M14 4h6v6"/><path d="M4 15l5 5M3 21l2.5-2.5"/>',
  // Stage 11b: vehicles (the canoe and balloon, and the board, sail, fly and unload cursors).
  canoe: '<path d="M2.5 12.5c3 1.4 6 2 9.5 2s6.5-.6 9.5-2l-2.2 5.2c-2.2.8-4.6 1.2-7.3 1.2s-5.1-.4-7.3-1.2z"/><path d="M4.6 12.4 3.6 8.6M19.4 12.4l1-3.8"/><path class="f" d="M5.6 13.6 4.3 9.8l3 2.6z"/>',
  balloon: '<path d="M12 2.6a6.4 6.4 0 0 1 6.4 6.4c0 3.6-3.4 5.6-4.6 7.6h-3.6C9 14.6 5.6 12.6 5.6 9A6.4 6.4 0 0 1 12 2.6z"/><path d="M12 2.6c-2 2.2-2 11.8 0 14M10.2 16.6l.4 2.4M13.8 16.6l-.4 2.4"/><rect x="9.4" y="19" width="5.2" height="2.8" rx=".7"/>',
  board: '<path d="M2.5 15c3 1.2 6 1.8 9.5 1.8s6.5-.6 9.5-1.8l-2 4.4c-2.2.8-4.7 1.1-7.5 1.1s-5.3-.3-7.5-1.1z"/><path d="M12 2.8v9.4M8.2 8.6 12 12.4l3.8-3.8"/>',
  sail: '<path d="M2.5 11.5c3 1.2 6 1.8 9.5 1.8s6.5-.6 9.5-1.8l-2 4.2c-2.2.8-4.7 1.1-7.5 1.1s-5.3-.3-7.5-1.1z"/><path d="M12 12.6V3.2l5.4 6.4z"/><path d="M2.5 20.4c1.6-1.1 3.2-1.1 4.8 0s3.2 1.1 4.8 0 3.2-1.1 4.8 0 3.2 1.1 4.8 0"/>',
  fly: '<path d="M10.5 2.6a5.6 5.6 0 0 1 5.6 5.6c0 3.1-2.9 4.9-4 6.6H8.9c-1.1-1.7-4-3.5-4-6.6a5.6 5.6 0 0 1 5.6-5.6z"/><path d="M9.2 14.8l.3 2.1M11.8 14.8l-.3 2.1"/><rect x="8.6" y="17" width="3.8" height="2.4" rx=".6"/><path d="M15.4 17.6h6M18.8 15l2.6 2.6-2.6 2.6"/>',
  unload: '<path d="M2.5 13.5c2.6 1 5.2 1.6 8.2 1.6l-1.2 4.3c-2.4 0-4.7-.4-5.6-1z"/><circle cx="16.2" cy="4.6" r="2"/><path d="M15.6 7.6 14.4 13l3.6 2.4.6 4.6M14.6 9.6l3.8 1.6 2.4-1.4M14.4 13l-2.6 2.6"/>',
};

const glyphTs = `// Generated by tools/spell-icons.mjs (stage 11): the interface glyphs, strokes on a
// 24-unit box drawn in currentColor. Edit them there and run \`node tools/spell-icons.mjs\`.

export const GLYPHS = {
${Object.entries(UI_GLYPHS).map(([k, v]) => `  ${k}: '${v}',`).join('\n')}
} as const;

export type GlyphName = keyof typeof GLYPHS;
`;
writeFileSync(glyphFile, glyphTs);
console.log(`wrote src/client/ui/glyphs.ts (${Object.keys(UI_GLYPHS).length} glyphs)`);

// A contact sheet of the glyphs, for checking them by eye.
const cols = 9;
const names = Object.keys(UI_GLYPHS);
const rows = Math.ceil(names.length / cols);
const cell = 72;
const sheet = `<svg xmlns="http://www.w3.org/2000/svg" width="${cols * cell}" height="${rows * (cell + 16)}">
  <rect width="100%" height="100%" fill="#1d130c"/>
  ${names.map((n, k) => {
    const x = (k % cols) * cell, y = Math.floor(k / cols) * (cell + 16);
    return `<g transform="translate(${x + 12} ${y + 8}) scale(2)" fill="none" stroke="#bffff6" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">
      <style>.f { fill: #bffff6; stroke: none; }</style>${UI_GLYPHS[n]}</g>
      <text x="${x + cell / 2}" y="${y + cell + 8}" fill="#e9dcc0" font-family="sans-serif" font-size="10" text-anchor="middle">${n}</text>`;
  }).join('\n')}
</svg>`;
const sheetFile = join(root, 'docs/screenshots/stage-11/ui/glyphs.png');
mkdirSync(dirname(sheetFile), { recursive: true });
await sharp(Buffer.from(sheet)).png().toFile(sheetFile);
console.log('wrote docs/screenshots/stage-11/ui/glyphs.png');
