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
      `\n` +
      `1/2/3 raise/lower/flatten  Esc camera\n` +
      `[ ] brush size  R reset  N new seed\n` +
      `drag: spin (tool: middle or Space+drag)\n` +
      `right-drag: turn  wheel: zoom`;
  }
}
