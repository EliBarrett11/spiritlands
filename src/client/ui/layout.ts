// Stage 11: where each part of the HUD sits. The HUD is laid out in "base"
// pixels and scaled as one to the screen (gently: it grows less than the
// screen does, so text stays readable at 1280 x 720 and doesn't balloon at
// 2560 x 1440). Each dock has a fixed base size, so `computeLayout` is pure
// and the no-overlap rule can be tested without a browser.
//
//   top bar        resources, the mana orb, match time, pause and speed (top centre)
//   rival          the rival tribe's plaque (top right)
//   debug          the fps chip, opening the debug panel (top left)
//   alerts         alert banners slide in here (top centre, under the orb)
//   selection      the Spiritcaller, the selection or building panel, group tabs (bottom left)
//   deck           the spell bar over the land tools (bottom centre)
//   buildMenu      the building cards, while building (above the deck)
//   minimap        the minimap in its round frame (bottom right)

export type DockName = 'topbar' | 'rival' | 'debug' | 'alerts' | 'selection' | 'deck' | 'buildMenu' | 'minimap';

export interface Rect { x: number; y: number; w: number; h: number }

/** Each dock's size in base pixels. */
export const DOCK_SIZE: Readonly<Record<DockName, { w: number; h: number }>> = {
  topbar: { w: 780, h: 104 },
  rival: { w: 236, h: 104 }, // stage 13: up to three rivals, one line each
  debug: { w: 150, h: 34 },
  alerts: { w: 560, h: 120 },
  selection: { w: 464, h: 246 },
  deck: { w: 640, h: 282 },
  buildMenu: { w: 600, h: 176 },
  minimap: { w: 244, h: 244 },
};

/** Base margin from the screen edge. */
export const EDGE = 14;
/** The smallest base screen the layout fits; the scale drops to keep at least this. */
export const MIN_BASE_W = 1640;
export const MIN_BASE_H = 760;

/** The HUD scale for a screen: about (screen / 1080p) ^ 0.55, kept so the base screen is at least MIN_BASE. */
export function hudScale(w: number, h: number): number {
  const rel = Math.min(w / 1920, h / 1080);
  const s = Math.pow(rel, 0.55);
  return Math.max(0.4, Math.min(s, w / MIN_BASE_W, h / MIN_BASE_H, 1.6));
}

export interface Layout {
  scale: number;
  /** Screen rectangles (CSS px) of every dock. */
  docks: Record<DockName, Rect>;
}

/** Where every dock goes on a w x h screen. */
export function computeLayout(w: number, h: number): Layout {
  const s = hudScale(w, h);
  const bw = w / s, bh = h / s; // the screen in base pixels
  const size = DOCK_SIZE;
  const base: Record<DockName, Rect> = {
    topbar: { x: (bw - size.topbar.w) / 2, y: 0, ...size.topbar },
    debug: { x: EDGE, y: EDGE, ...size.debug },
    rival: { x: bw - EDGE - size.rival.w, y: EDGE, ...size.rival },
    alerts: { x: (bw - size.alerts.w) / 2, y: size.topbar.h + 16, ...size.alerts },
    selection: { x: EDGE, y: bh - EDGE - size.selection.h, ...size.selection },
    deck: { x: (bw - size.deck.w) / 2, y: bh - size.deck.h - 6, ...size.deck },
    buildMenu: { x: (bw - size.buildMenu.w) / 2, y: bh - size.deck.h - 6 - 8 - size.buildMenu.h, ...size.buildMenu },
    minimap: { x: bw - EDGE - size.minimap.w, y: bh - EDGE - size.minimap.h, ...size.minimap },
  };
  const docks = {} as Record<DockName, Rect>;
  for (const k of Object.keys(base) as DockName[]) {
    const r = base[k];
    docks[k] = { x: r.x * s, y: r.y * s, w: r.w * s, h: r.h * s };
  }
  return { scale: s, docks };
}

/** Docks that may share space with others: the build menu only shows while building, over the empty middle. */
export const OVERLAY_DOCKS: ReadonlySet<DockName> = new Set(['buildMenu']);

export function rectsOverlap(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

/** Pairs of docks that overlap (an empty list is a good layout). */
export function overlaps(l: Layout): [DockName, DockName][] {
  const names = Object.keys(l.docks) as DockName[];
  const out: [DockName, DockName][] = [];
  for (let a = 0; a < names.length; a++) {
    for (let b = a + 1; b < names.length; b++) {
      if (rectsOverlap(l.docks[names[a]!], l.docks[names[b]!])) out.push([names[a]!, names[b]!]);
    }
  }
  return out;
}

// ---- The DOM side ----

const docks = new Map<DockName, HTMLDivElement>();
let root: HTMLDivElement | null = null;
let current: Layout | null = null;
const resizeListeners = new Set<(l: Layout) => void>();

/** The HUD's root element (created on first use, with every dock). */
export function hudRoot(): HTMLDivElement {
  if (root) return root;
  root = document.createElement('div');
  root.className = 'ui-hud';
  for (const name of Object.keys(DOCK_SIZE) as DockName[]) {
    const d = document.createElement('div');
    d.className = `ui-dock ui-dock-${name}`;
    d.dataset.dock = name;
    // Clicks and wheel on the HUD never reach the planet.
    d.addEventListener('pointerdown', (e) => e.stopPropagation());
    d.addEventListener('wheel', (e) => e.stopPropagation());
    docks.set(name, d);
    root.appendChild(d);
  }
  document.body.appendChild(root);
  applyLayout();
  window.addEventListener('resize', applyLayout);
  return root;
}

/** A dock to put a HUD part in. */
export function dock(name: DockName): HTMLDivElement {
  hudRoot();
  return docks.get(name)!;
}

/** The current layout (and scale). */
export function currentLayout(): Layout {
  return current ?? computeLayout(window.innerWidth, window.innerHeight);
}

/** Calls `fn` now and on every resize. */
export function onLayout(fn: (l: Layout) => void): void {
  resizeListeners.add(fn);
  fn(currentLayout());
}

function applyLayout(): void {
  current = computeLayout(window.innerWidth, window.innerHeight);
  document.documentElement.style.setProperty('--ui-s', current.scale.toFixed(4));
  for (const [name, d] of docks) {
    const r = current.docks[name];
    const size = DOCK_SIZE[name];
    d.style.left = `${r.x.toFixed(2)}px`;
    d.style.top = `${r.y.toFixed(2)}px`;
    d.style.width = `${size.w}px`;
    d.style.height = `${size.h}px`;
    d.style.transform = `scale(${current.scale.toFixed(4)})`;
  }
  for (const fn of resizeListeners) fn(current);
}
