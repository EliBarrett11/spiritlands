// Bottom tool bar: camera / raise / lower / flatten, the brush size, and
// building. While building, a menu above the bar lists every building type
// with its cost and what it is for (keys 1-9 pick one).

import { BRUSH_SIZES, TOOL_COLORS, type SculptTool, type Tool } from './sculptTool';
import type { BuildTool } from './buildTool';
import { BUILDING_INFO } from './buildTool';
import { BUILDING_TYPES } from '../sim/buildings';

const hex = (n: number) => '#' + n.toString(16).padStart(6, '0');

// Placeholder pixel-style icons drawn as tiny SVGs.
const ICONS: Record<string, string> = {
  camera: `<svg viewBox="0 0 16 16" shape-rendering="crispEdges"><path fill="currentColor" d="M6 1h4v1h1v4h2v1h1v5h-1v2h-1v1H5v-1H4v-1H3v-2H2V8h1V7h2V2h1z"/></svg>`,
  raise: `<svg viewBox="0 0 16 16" shape-rendering="crispEdges"><path fill="currentColor" d="M7 2h2v1h1v1h1v1h1v1h1v1H3V6h1V5h1V4h1V3h1zM6 8h4v6H6z"/><path fill="currentColor" opacity=".5" d="M1 14h14v1H1z"/></svg>`,
  lower: `<svg viewBox="0 0 16 16" shape-rendering="crispEdges"><path fill="currentColor" d="M6 1h4v6h3v1h-1v1h-1v1h-1v1H9v1H7v-1H6V10H5V9H4V8H3V7h3z"/><path fill="currentColor" opacity=".5" d="M1 14h14v1H1z"/></svg>`,
  lodge: `<svg viewBox="0 0 16 16" shape-rendering="crispEdges"><path fill="currentColor" d="M7 1h2v1h1v1h1v1h1v1h1v1h1v1h1v1H1V7h1V6h1V5h1V4h1V3h1V2h1z"/><path fill="currentColor" opacity=".6" d="M3 9h10v5H9v-3H7v3H3z"/></svg>`,
  flatten: `<svg viewBox="0 0 16 16" shape-rendering="crispEdges"><path fill="currentColor" d="M1 9h14v2H1z"/><path fill="currentColor" opacity=".55" d="M3 6h2v2H3zm8-2h2v4h-2zM6 12h4v2H6z"/></svg>`,
};

const TOOLS: { tool: Tool; key: string; name: string; icon: string }[] = [
  { tool: null, key: 'Esc', name: 'Camera', icon: ICONS.camera! },
  { tool: 'raise', key: '1', name: 'Raise', icon: ICONS.raise! },
  { tool: 'lower', key: '2', name: 'Lower', icon: ICONS.lower! },
  { tool: 'flatten', key: '3', name: 'Flatten', icon: ICONS.flatten! },
];

export function createToolbar(parent: HTMLElement, sculpt: SculptTool, build: BuildTool): void {
  const style = document.createElement('style');
  style.textContent = `
    .tb { position: fixed; left: 50%; bottom: 14px; transform: translateX(-50%); display: flex; gap: 6px; align-items: stretch;
      padding: 6px; background: rgba(6, 10, 18, 0.72); border: 1px solid rgba(120, 220, 210, 0.25); border-radius: 10px;
      font: 11px/1.2 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; color: #cfeeea; z-index: 10; user-select: none; }
    .tb button { all: unset; cursor: pointer; width: 56px; padding: 5px 0 4px; border-radius: 7px; text-align: center;
      border: 1px solid transparent; color: #9fb4b8; }
    .tb button:hover { background: rgba(255,255,255,0.06); }
    .tb button.on { background: rgba(255,255,255,0.1); border-color: var(--c); color: var(--c); }
    .tb button svg { width: 26px; height: 26px; display: block; margin: 0 auto 3px; image-rendering: pixelated; }
    .tb .k { opacity: .6; }
    .tb .sep { width: 1px; background: rgba(120, 220, 210, 0.2); margin: 2px 2px; }
    .tb .size { display: flex; align-items: center; gap: 4px; padding: 0 4px; }
    .tb .size button { width: 22px; padding: 4px 0; font-size: 14px; }
    .tb .dots { display: flex; gap: 5px; align-items: center; padding: 0 2px; }
    .tb .dots i { display: block; border-radius: 50%; background: #50606a; cursor: pointer; }
    .tb .dots i.on { background: #cfeeea; }
    .tb .sizelabel { text-align: center; font-size: 10px; opacity: .7; margin-top: 2px; }
    .tb .cost { color: #ffc878; }
    .bm { position: fixed; left: 50%; bottom: 212px; transform: translateX(-50%); display: none; gap: 5px; padding: 6px;
      background: rgba(6, 10, 18, 0.78); border: 1px solid rgba(255, 200, 120, 0.3); border-radius: 10px; z-index: 10;
      font: 11px/1.25 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; color: #cfeeea; user-select: none; }
    .bm.open { display: flex; }
    .bm button { all: unset; cursor: pointer; width: 104px; padding: 5px 6px; border-radius: 7px; border: 1px solid transparent; color: #b9c8ca; }
    .bm button:hover { background: rgba(255,255,255,0.06); }
    .bm button.soon { opacity: 0.42; cursor: default; }
    .bm button.soon:hover { background: none; }
    .bm button.on { background: rgba(255, 200, 120, 0.12); border-color: #ffc878; color: #ffe2b0; }
    .bm .nm { font-weight: bold; }
    .bm .cost { color: #ffc878; }
    .bm .k { opacity: .55; float: right; }
    .bm .h { opacity: .7; font-size: 10px; margin-top: 2px; white-space: normal; }
  `;
  document.head.appendChild(style);

  const bar = document.createElement('div');
  bar.className = 'tb';
  // Keep clicks on the bar from reaching the canvas.
  bar.addEventListener('pointerdown', (e) => e.stopPropagation());
  bar.addEventListener('wheel', (e) => e.stopPropagation());

  const buttons = TOOLS.map((t) => {
    const b = document.createElement('button');
    b.title = `${t.name} (${t.key})`;
    b.innerHTML = `${t.icon}<div>${t.name}</div><div class="k">${t.key}</div>`;
    b.style.setProperty('--c', t.tool ? hex(TOOL_COLORS[t.tool]) : '#8fd9cf');
    b.addEventListener('click', () => { build.set(null); sculpt.setTool(t.tool); });
    bar.appendChild(b);
    return { b, t };
  });

  const sep = document.createElement('div');
  sep.className = 'sep';
  bar.appendChild(sep);

  const sizeBox = document.createElement('div');
  const size = document.createElement('div');
  size.className = 'size';
  const minus = document.createElement('button');
  minus.textContent = '[';
  minus.title = 'Smaller brush ([)';
  minus.addEventListener('click', () => sculpt.setSize(sculpt.sizeIndex - 1));
  const plus = document.createElement('button');
  plus.textContent = ']';
  plus.title = 'Bigger brush (])';
  plus.addEventListener('click', () => sculpt.setSize(sculpt.sizeIndex + 1));
  const dots = document.createElement('div');
  dots.className = 'dots';
  const dotEls = BRUSH_SIZES.map((r, k) => {
    const d = document.createElement('i');
    const px = 5 + k * 3;
    d.style.width = d.style.height = `${px}px`;
    d.title = `Brush radius ${r}`;
    d.addEventListener('click', () => sculpt.setSize(k));
    dots.appendChild(d);
    return d;
  });
  size.append(minus, dots, plus);
  const label = document.createElement('div');
  label.className = 'sizelabel';
  sizeBox.append(size, label);
  sizeBox.style.alignSelf = 'center';
  bar.appendChild(sizeBox);

  const sep2 = document.createElement('div');
  sep2.className = 'sep';
  bar.appendChild(sep2);
  const lodgeBtn = document.createElement('button');
  lodgeBtn.title = 'Build (B): pick a building above the bar (or 1-9). Shift-click to place several, R to turn, Esc or right-click to stop.';
  lodgeBtn.innerHTML = `${ICONS.lodge}<div>Build</div><div class="k">B</div>`;
  lodgeBtn.style.setProperty('--c', '#ffc878');
  lodgeBtn.style.width = '72px';
  lodgeBtn.addEventListener('click', () => { sculpt.setTool(null); build.toggle(); });
  bar.appendChild(lodgeBtn);
  parent.appendChild(bar);

  // The building menu, shown while the build tool is on.
  const menu = document.createElement('div');
  menu.className = 'bm';
  menu.addEventListener('pointerdown', (e) => e.stopPropagation());
  const menuBtns = BUILDING_TYPES.map((t, k) => {
    const b = document.createElement('button');
    const info = BUILDING_INFO[k]!;
    b.title = `${info.label}: ${t.cost} wood, ${t.width} x ${t.depth}. ${info.hint}`;
    b.innerHTML = `<div><span class="nm">${info.label}</span><span class="k">${k + 1}</span></div>` +
      `<div><span class="cost">${t.cost} wood</span> · ${t.width}×${t.depth}</div><div class="h">${info.hint}</div>`;
    if (!build.allowed(k)) {
      b.classList.add('soon');
      b.title = `${info.label}: coming soon. ${info.hint}`;
    }
    b.addEventListener('click', () => { if (!build.allowed(k)) return; sculpt.setTool(null); build.set(t.name); });
    menu.appendChild(b);
    return { b, name: t.name };
  });
  parent.appendChild(menu);

  const refresh = () => {
    for (const { b, t } of buttons) b.classList.toggle('on', t.tool === sculpt.tool && !build.active);
    lodgeBtn.classList.toggle('on', build.active);
    menu.classList.toggle('open', build.active);
    for (const m of menuBtns) m.b.classList.toggle('on', m.name === build.building);
    dotEls.forEach((d, k) => d.classList.toggle('on', k === sculpt.sizeIndex));
    label.textContent = `brush ${sculpt.radius}`;
  };
  sculpt.onChange(refresh);
  build.onChange(refresh);
  refresh();
}
