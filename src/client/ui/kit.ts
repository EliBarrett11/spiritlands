// Stage 11: small building blocks shared by every HUD part: glyphs, keycaps,
// themed buttons and the one tooltip (name, key, cost, a short description).

import { GLYPHS, type GlyphName } from './glyphs';
import { ensureTheme } from './theme';

export type { GlyphName };

/** An interface glyph as inline SVG (strokes in currentColor). */
export function glyph(name: GlyphName, cls = ''): string {
  return `<svg class="gl${cls ? ` ${cls}` : ''}" viewBox="0 0 24 24" aria-hidden="true">${GLYPHS[name]}</svg>`;
}

/** A keycap showing a hotkey. */
export function keycap(key: string, cls = ''): string {
  return `<kbd class="kc${cls ? ` ${cls}` : ''}">${key}</kbd>`;
}

export interface TipContent {
  name: string;
  key?: string;
  /** "3 wood · 15 s", "40 mana": shown in gold. */
  cost?: string;
  desc?: string;
  /** A warning line (locked, not enough wood). */
  warn?: string;
  /** Extra plain lines (range, charges). */
  meta?: string;
}

type TipSource = TipContent | (() => TipContent | null);

let tipEl: HTMLDivElement | null = null;
let tipFor: HTMLElement | null = null;
let tipSrc: TipSource | null = null;
let tipTimer = 0;
let tipHtml = '';

function tipBox(): HTMLDivElement {
  if (tipEl) return tipEl;
  ensureTheme();
  tipEl = document.createElement('div');
  tipEl.className = 'ui-tip';
  document.body.appendChild(tipEl);
  return tipEl;
}

export function tipHtmlOf(t: TipContent): string {
  return `<div class="tt-h"><span class="tt-n">${t.name}</span>${t.key ? keycap(t.key) : ''}</div>` +
    (t.cost ? `<div class="tt-c">${t.cost}</div>` : '') +
    (t.meta ? `<div class="tt-m">${t.meta}</div>` : '') +
    (t.desc ? `<div class="tt-d">${t.desc}</div>` : '') +
    (t.warn ? `<div class="tt-w">${t.warn}</div>` : '');
}

function placeTip(): void {
  if (!tipFor || !tipSrc || !tipFor.isConnected) { hideTip(); return; }
  const content = typeof tipSrc === 'function' ? tipSrc() : tipSrc;
  if (!content) { hideTip(); return; }
  const box = tipBox();
  const html = tipHtmlOf(content);
  if (html !== tipHtml) { box.innerHTML = html; tipHtml = html; }
  const r = tipFor.getBoundingClientRect();
  if (r.width === 0 && r.height === 0) { hideTip(); return; }
  box.classList.add('show');
  const w = box.offsetWidth, h = box.offsetHeight, gap = 10;
  // Above the button, or below it in the top half of the screen.
  const below = r.top < window.innerHeight * 0.35;
  const x = Math.max(6, Math.min(window.innerWidth - w - 6, r.left + r.width / 2 - w / 2));
  const y = below ? r.bottom + gap : r.top - h - gap;
  box.style.left = `${x.toFixed(0)}px`;
  box.style.top = `${Math.max(6, y).toFixed(0)}px`;
  box.classList.toggle('below', below);
}

function hideTip(): void {
  tipFor = null;
  tipSrc = null;
  if (tipTimer) { clearInterval(tipTimer); tipTimer = 0; }
  tipEl?.classList.remove('show');
}

/** Gives an element a tooltip; a function is asked again while the tooltip is up (live numbers). */
export function setTip(el: HTMLElement, src: TipSource): void {
  el.removeAttribute('title');
  (el as HTMLElement & { _tip?: TipSource })._tip = src;
  if (el.dataset.tip === '1') return;
  el.dataset.tip = '1';
  el.addEventListener('pointerenter', () => {
    tipFor = el;
    tipSrc = (el as HTMLElement & { _tip?: TipSource })._tip ?? null;
    placeTip();
    if (!tipTimer) tipTimer = window.setInterval(placeTip, 200);
  });
  el.addEventListener('pointerleave', () => { if (tipFor === el) hideTip(); });
  el.addEventListener('pointerdown', () => { if (tipFor === el) tipEl?.classList.remove('show'); });
}

export interface ButtonSpec {
  label?: string;
  icon?: GlyphName;
  /** The hotkey shown on the button (and in the tooltip). */
  key?: string;
  tip?: TipSource;
  cls?: string;
  onClick?: (e: MouseEvent) => void;
}

/** A themed button: icon, label and keycap, with hover and press states. */
export function uiButton(spec: ButtonSpec): HTMLButtonElement {
  ensureTheme();
  const b = document.createElement('button');
  b.type = 'button';
  b.className = `ui-btn${spec.cls ? ` ${spec.cls}` : ''}`;
  b.innerHTML = (spec.icon ? glyph(spec.icon) : '') + (spec.label ? `<span class="lb">${spec.label}</span>` : '') +
    (spec.key ? keycap(spec.key, 'corner') : '');
  if (spec.tip) setTip(b, spec.tip);
  if (spec.onClick) b.addEventListener('click', (e) => { e.stopPropagation(); spec.onClick!(e); });
  return b;
}

/** Presses a key as if typed (for buttons that do what a hotkey already does). */
export function pressKey(key: string, opts: KeyboardEventInit = {}): void {
  window.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, ...opts }));
  window.dispatchEvent(new KeyboardEvent('keyup', { key, bubbles: true, ...opts }));
}

/** A small element helper. */
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', html = ''): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (html) e.innerHTML = html;
  return e;
}
