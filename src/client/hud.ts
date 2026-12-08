// Small corner overlay: FPS, tick, checksum and seed.

export class DebugHud {
  readonly el: HTMLDivElement;
  private frames = 0;
  private acc = 0;
  private fps = 0;

  constructor(parent: HTMLElement) {
    this.el = document.createElement('div');
    Object.assign(this.el.style, {
      position: 'fixed', top: '8px', left: '8px', padding: '8px 10px',
      background: 'rgba(4, 8, 16, 0.62)', border: '1px solid rgba(120, 220, 210, 0.25)',
      borderRadius: '6px', font: '12px/1.45 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
      color: '#cfeeea', pointerEvents: 'none', whiteSpace: 'pre', userSelect: 'none', zIndex: '10',
    } satisfies Partial<CSSStyleDeclaration>);
    parent.appendChild(this.el);
  }

  update(dt: number, info: { tick: number; checksum: string; seed: number; land: number; zoom: number }): void {
    this.frames++;
    this.acc += dt;
    if (this.acc >= 0.5) {
      this.fps = this.frames / this.acc;
      this.frames = 0;
      this.acc = 0;
    }
    this.el.textContent =
      `fps      ${this.fps.toFixed(0)}\n` +
      `tick     ${info.tick}\n` +
      `checksum ${info.checksum}\n` +
      `seed     ${info.seed}\n` +
      `land     ${(info.land / 10).toFixed(1)}%\n` +
      `\n` +
      `drag: spin  wheel: zoom\n` +
      `right-drag: turn  N: new seed`;
  }
}
