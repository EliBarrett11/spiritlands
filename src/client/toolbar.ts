// The land tools: camera / raise / lower / flatten, the brush size, and
// building. While building, cards above the deck list every building type
// with its picture, cost and key (1-9 pick one); hovering a card tells what
// it is for.
//
// Stage 11: the tools sit on the lower plank of the command deck
// (ui/deck.ts) and the cards in their own dock over the middle of the screen.

import { BRUSH_SIZES, TOOL_COLORS, type SculptTool, type Tool } from './sculptTool';
import { buildingPortraitImg } from './model/portraits';
import type { BuildTool } from './buildTool';
import { BUILDING_INFO } from './buildTool';
import { BUILDING_TYPES } from '../sim/buildings';
import { deck } from './ui/deck';
import { dock } from './ui/layout';
import { h, keycap, setTip, uiButton, type GlyphName } from './ui/kit';
import { ensureTheme } from './ui/theme';
import { sfx } from './ui/sfx';

const hex = (n: number) => '#' + n.toString(16).padStart(6, '0');

const TOOLS: { tool: Tool; key: string; name: string; icon: GlyphName; desc: string }[] = [
  { tool: null, key: 'Esc', name: 'Camera', icon: 'camera', desc: 'Select and command. Drag to select, right-click to move.' },
  { tool: 'raise', key: '1', name: 'Raise', icon: 'raise', desc: 'Raise the land under the brush. Drag to paint.' },
  { tool: 'lower', key: '2', name: 'Lower', icon: 'lower', desc: 'Lower the land under the brush; below the sea it floods.' },
  { tool: 'flatten', key: '3', name: 'Flatten', icon: 'flatten', desc: 'Even the land to the height where you start the stroke.' },
];

export function createToolbar(_parent: HTMLElement, sculpt: SculptTool, build: BuildTool): void {
  ensureTheme();
  const bar = h('div', 'tb');
  const buttons = TOOLS.map((t) => {
    const b = uiButton({
      icon: t.icon, label: t.name, key: t.key, cls: 'tool',
      tip: { name: t.name, key: t.key, desc: t.desc },
      onClick: () => { build.set(null); sculpt.setTool(t.tool); },
    });
    b.style.setProperty('--c', t.tool ? hex(TOOL_COLORS[t.tool]) : '#8ff7ee');
    bar.appendChild(b);
    return { b, t };
  });

  bar.appendChild(h('div', 'sep'));

  // The brush: smaller, the sizes as dots, bigger.
  const sizeBox = h('div', 'brush');
  const size = h('div', 'size');
  const minus = uiButton({ label: '−', cls: 'tiny', tip: { name: 'Smaller brush', key: '[' }, onClick: () => sculpt.setSize(sculpt.sizeIndex - 1) });
  minus.insertAdjacentHTML('beforeend', keycap('[', 'corner'));
  const plus = uiButton({ label: '+', cls: 'tiny', tip: { name: 'Bigger brush', key: ']' }, onClick: () => sculpt.setSize(sculpt.sizeIndex + 1) });
  plus.insertAdjacentHTML('beforeend', keycap(']', 'corner'));
  const dots = h('div', 'dots');
  const dotEls = BRUSH_SIZES.map((r, k) => {
    const d = h('i');
    const px = 6 + k * 3;
    d.style.width = d.style.height = `${px}px`;
    d.dataset.sfx = '1';
    setTip(d, { name: `Brush radius ${r}` });
    d.addEventListener('click', () => sculpt.setSize(k));
    dots.appendChild(d);
    return d;
  });
  size.append(minus, dots, plus);
  const label = h('div', 'sizelabel');
  sizeBox.append(size, label);
  bar.appendChild(sizeBox);

  bar.appendChild(h('div', 'sep'));
  const lodgeBtn = uiButton({
    icon: 'build', label: 'Build', key: 'B', cls: 'tool build',
    tip: { name: 'Build', key: 'B', desc: 'Pick a building on the cards above (or 1-9). Shift-click to place several, V to turn it, Esc or right-click to stop.' },
    onClick: () => { sculpt.setTool(null); build.toggle(); },
  });
  lodgeBtn.style.setProperty('--c', '#f2c46b');
  bar.appendChild(lodgeBtn);
  deck().tools.appendChild(bar);

  // The building cards, shown while the build tool is on.
  const menu = h('div', 'bm ui-frame');
  menu.innerHTML = `<div class="bm-h"><span class="bm-t">Build</span><span class="bm-s">1-9 pick · V / Shift+wheel turn · Shift-click several · Esc stop</span></div>`;
  const grid = h('div', 'bm-grid');
  const menuBtns = BUILDING_TYPES.map((t, k) => {
    const info = BUILDING_INFO[k]!;
    const soon = !build.allowed(k);
    const b = document.createElement('button');
    b.type = 'button';
    b.className = `bcard${soon ? ' soon' : ''}`;
    b.innerHTML = `<div class="pic">${buildingPortraitImg(t.name)}</div>` +
      `<div class="nm">${info.label}</div><div class="cost">${soon ? 'soon' : `${t.cost} wood`}</div>${keycap(String(k + 1), 'corner')}`;
    setTip(b, {
      name: info.label, key: String(k + 1),
      cost: soon ? undefined : `${t.cost} wood · ${t.width} × ${t.depth}`,
      desc: info.hint,
      warn: soon ? 'Coming soon' : undefined,
    });
    b.addEventListener('click', () => { if (!build.allowed(k)) return; sculpt.setTool(null); build.set(t.name); });
    grid.appendChild(b);
    return { b, name: t.name };
  });
  menu.appendChild(grid);
  dock('buildMenu').appendChild(menu);

  let wasOpen = false;
  const refresh = () => {
    for (const { b, t } of buttons) b.classList.toggle('on', t.tool === sculpt.tool && !build.active);
    lodgeBtn.classList.toggle('on', build.active);
    menu.classList.toggle('open', build.active);
    if (build.active !== wasOpen) sfx.play(build.active ? 'ui.open' : 'ui.close');
    wasOpen = build.active;
    for (const m of menuBtns) m.b.classList.toggle('on', m.name === build.building);
    dotEls.forEach((d, k) => d.classList.toggle('on', k === sculpt.sizeIndex));
    label.textContent = `brush ${sculpt.radius}`;
  };
  sculpt.onChange(refresh);
  build.onChange(refresh);
  refresh();
}
