// Loads processed art from public/assets (written by `npm run art`).

import * as THREE from 'three';

export const ASSET_BASE = `${import.meta.env.BASE_URL}assets/`;

export interface AtlasFrame { x: number; y: number; w: number; h: number }
/**
 * Stage 11d: a unit sheet's or still's depth strip (see docs/notes/stage-11d-contract.md):
 * a greyscale PNG with one cellW x cellH cell per frame, left to right in the
 * frames' order; the stored value is depth / max (white near), 0 outside the figure.
 */
export interface AtlasDepthStrip { file: string; cellW: number; cellH: number; max: number }
export interface Atlas {
  version: number;
  unitHeight: number;
  treeWidth: number;
  buildingWidth: number;
  textures: Record<string, { file: string; size: number; placeholder?: boolean }>;
  sprites: Record<string, { file: string; category: string; w: number; h: number; anchor: [number, number]; depth?: AtlasDepthStrip }>;
  /**
   * Animation sheets (stage 5d): a strip of cleaned frames, the data file
   * with their timing (see anims.ts), and the debug pictures of the sheet.
   */
  animations?: Record<string, {
    file: string; category: string; fps: number; frameW: number; frameH: number;
    anchor: [number, number]; frames: AtlasFrame[]; smooth?: boolean;
    data?: string; debug?: { raw: string; clean: string; frames: number };
    depth?: AtlasDepthStrip;
  }>;
  icons: Record<string, { file: string; w: number; h: number }>;
  /** Building view sets (stage 4c): every view shares one frame size and anchor. */
  views?: Record<string, AtlasViewSet>;
  missing: { id: string; file: string; kind: string; error?: string }[];
}

export interface AtlasViewSet {
  category: string;
  w: number;
  h: number;
  /** Base centre (pixels from the left, and from the top: the bottom edge of the base row). */
  anchor: [number, number];
  /** Raw art pixels per output pixel, and the raw canvas width in output pixels. */
  rawPerPx: number;
  canvasPx: number;
  worldScale: number;
  leanDeg: number | null;
  views: Record<string, { file: string; baseRun: number }>;
  /** Views drawn by mirroring another (left: 'right'). */
  mirrored: Record<string, string>;
  tribePixels: number;
  /** Lodge stage pictures (stage 5d): which stage this is, of which building. */
  stage?: string;
  stageOf?: string;
  /** Stage 5e: the base point found in the picture, and the main structure's width (pixels). */
  base?: [number, number];
  structPx?: number;
  /** Pad removal tried and not shipped: the shipped (pad) picture and the attempt without it. */
  padDebug?: { pad: string; nopad: string; kept?: boolean };
}

export async function loadAtlas(): Promise<Atlas | null> {
  try {
    const res = await fetch(`${ASSET_BASE}atlas.json`, { cache: 'no-cache' });
    if (!res.ok) return null;
    return (await res.json()) as Atlas;
  } catch {
    return null;
  }
}

export const TERRAIN_TEXTURES = [
  'tex_sand', 'tex_grass', 'tex_grass_dry', 'tex_earth', 'tex_rock', 'tex_rock_moss', 'tex_snow',
] as const;
const FALLBACK_COLORS: Record<string, number> = {
  tex_sand: 0xd8c08a, tex_grass: 0x4f8f3c, tex_grass_dry: 0xa89a44, tex_earth: 0x86603f, tex_rock: 0x7a7a74,
  tex_rock_moss: 0x55603e, tex_snow: 0xeef3fb,
};

function configure(tex: THREE.Texture, anisotropy: number): void {
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  // The v4 textures are detailed paintings: smooth filtering and trilinear mipmaps.
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = anisotropy;
  tex.needsUpdate = true;
}

function solidTexture(color: number): THREE.Texture {
  const c = new THREE.Color(color);
  const data = new Uint8Array(4 * 4 * 4);
  for (let i = 0; i < 16; i++) {
    const v = 0.9 + ((i * 7) % 5) * 0.04;
    data[i * 4] = Math.min(255, c.r * 255 * v);
    data[i * 4 + 1] = Math.min(255, c.g * 255 * v);
    data[i * 4 + 2] = Math.min(255, c.b * 255 * v);
    data[i * 4 + 3] = 255;
  }
  return new THREE.DataTexture(data, 4, 4);
}

export async function loadTerrainTextures(atlas: Atlas | null, anisotropy: number): Promise<Record<string, THREE.Texture>> {
  const loader = new THREE.TextureLoader();
  const out: Record<string, THREE.Texture> = {};
  await Promise.all(TERRAIN_TEXTURES.map(async (id) => {
    const file = atlas?.textures[id]?.file ?? `textures/${id}.png`;
    let tex: THREE.Texture;
    try {
      tex = await loader.loadAsync(`${ASSET_BASE}${file}`);
    } catch {
      console.warn(`texture ${id} missing; using a flat colour`);
      tex = solidTexture(FALLBACK_COLORS[id] ?? 0x888888);
    }
    configure(tex, anisotropy);
    out[id] = tex;
  }));
  return out;
}
