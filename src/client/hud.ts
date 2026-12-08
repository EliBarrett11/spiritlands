// Small corner overlay: FPS, tick, checksum, seed, tool and mesh rebuild time.

export interface HudInfo {
  tick: number;
  checksum: string;
  seed: number;
  land: number; // per mille
  tool: string;
  brush: number;
  rebuildMs: number;
  rebuildPatches: number;
  entities: number;
  tickMs: number;
  pathNodes: number;
  pathQueue: number;
  selected: number;
  showPaths: boolean;
  speed: number;
  wanderers: number;
}

export class DebugHud {
  readonly el: HTMLDivElement;
  private text: HTMLDivElement;
  private shakeBtn: HTMLButtonElement;
  private frames = 0;
  private acc = 0;
  private fps = 0;
  shake = true;

  constructor(parent: HTMLElement) {
    this.el = document.createElement('div');
    Object.assign(this.el.style, {
      position: 'fixed', top: '8px', left: '8px', padding: '8px 10px',
      background: 'rgba(4, 8, 16, 0.62)', border: '1px solid rgba(120, 220, 210, 0.25)',
      borderRadius: '6px', font: '12px/1.45 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
      color: '#cfeeea', userSelect: 'none', zIndex: '10',
    } satisfies Partial<CSSStyleDeclaration>);
    this.text = document.createElement('div');
    this.text.style.whiteSpace = 'pre';
    this.text.style.pointerEvents = 'none';
    this.shakeBtn = document.createElement('button');
    Object.assign(this.shakeBtn.style, {
      marginTop: '6px', font: 'inherit', color: 'inherit', background: 'rgba(255,255,255,0.08)',
      border: '1px solid rgba(120, 220, 210, 0.3)', borderRadius: '4px', padding: '1px 6px', cursor: 'pointer',
    } satisfies Partial<CSSStyleDeclaration>);
    this.shakeBtn.addEventListener('click', () => {
      this.shake = !this.shake;
      this.syncShake();
    });
    this.shakeBtn.addEventListener('pointerdown', (e) => e.stopPropagation());
    this.syncShake();
    this.el.append(this.text, this.shakeBtn);
    parent.appendChild(this.el);
  }

  private syncShake(): void {
    this.shakeBtn.textContent = `camera shake: ${this.shake ? 'on' : 'off'}`;
  }

  update(dt: number, info: HudInfo): void {
    this.frames++;
    this.acc += dt;
    if (this.acc >= 0.5) {
      this.fps = this.frames / this.acc;
      this.frames = 0;
      this.acc = 0;
    }
    this.text.textContent =
      `fps      ${this.fps.toFixed(0)}\n` +
      `tick     ${info.tick}\n` +
      `checksum ${info.checksum}\n` +
      `seed     ${info.seed}\n` +
      `land     ${(info.land / 10).toFixed(1)}%\n` +
      `tool     ${info.tool}\n` +
      `brush    ${info.brush}\n` +
      `rebuild  ${info.rebuildMs.toFixed(2)} ms (${info.rebuildPatches} patches)\n` +
      `entities ${info.entities}\n` +
      `sim tick ${info.tickMs.toFixed(2)} ms\n` +
      `paths    ${info.pathNodes} nodes (${info.pathQueue} waiting)\n` +
      `selected ${info.selected}${info.showPaths ? '  (paths shown)' : ''}\n` +
      `speed    x${info.speed}\n` +
      `wanderers ${info.wanderers} left\n` +
      `\n` +
      `click/drag: select Kin  dbl-click: all on screen\n` +
      `right-click: move / chop tree  P: show paths\n` +
      `1/2/3 raise/lower/flatten  Esc camera\n` +
      `B build lodge (shift-click: several, R turns it)\n` +
      `H Spiritcaller  Z Spirit Bolt  X Land Bridge\n` +
      `[ ] brush size  Shift+R reset  N new seed\n` +
      `spin: middle-drag, Space+drag or arrow keys\n` +
      `right-drag: turn  wheel: zoom`;
  }
}

export interface TribeInfo {
  wood: number;
  kin: number;
  housing: number;
  busy: number;
  idle: number;
  home: number;
  praying: number;
  lodges: number;
  building: number;
}

/** Top-right tribe panel: Kin and housing, wood, and lodges. */
export class TribeHud {
  private el: HTMLDivElement;

  constructor(parent: HTMLElement) {
    this.el = document.createElement('div');
    Object.assign(this.el.style, {
      position: 'fixed', top: '8px', right: '8px', padding: '8px 12px',
      background: 'rgba(20, 12, 6, 0.66)', border: '1px solid rgba(255, 190, 110, 0.35)',
      borderRadius: '6px', font: 'bold 14px/1.5 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
      color: '#ffe2b0', userSelect: 'none', pointerEvents: 'none', zIndex: '10', whiteSpace: 'pre',
    } satisfies Partial<CSSStyleDeclaration>);
    parent.appendChild(this.el);
  }

  update(t: TribeInfo): void {
    const text =
      `Kin     ${t.kin} / housing ${t.housing}\n` +
      `        ${t.busy} busy, ${t.idle} idle, ${t.home} home\n` +
      (t.praying ? `        ${t.praying} praying\n` : '') +
      `Wood    ${t.wood}\n` +
      `Lodges  ${t.lodges}${t.building ? `  (+${t.building} building)` : ''}`;
    if (this.el.textContent !== text) this.el.textContent = text;
  }
}
