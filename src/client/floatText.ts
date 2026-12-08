// Little "+1" labels that float up from a point in the world and fade out.

import * as THREE from 'three';

const LIFE = 1.1;

export class FloatingText {
  private items: { el: HTMLDivElement; pos: THREE.Vector3; age: number }[] = [];
  private layer: HTMLDivElement;
  private v = new THREE.Vector3();

  constructor(parent: HTMLElement) {
    this.layer = document.createElement('div');
    Object.assign(this.layer.style, {
      position: 'fixed', inset: '0', pointerEvents: 'none', overflow: 'hidden', zIndex: '8',
    } satisfies Partial<CSSStyleDeclaration>);
    parent.appendChild(this.layer);
  }

  spawn(pos: THREE.Vector3, text: string): void {
    if (this.items.length > 40) return;
    const el = document.createElement('div');
    el.textContent = text;
    Object.assign(el.style, {
      position: 'absolute', font: 'bold 15px/1 ui-monospace, Menlo, Consolas, monospace', color: '#ffd27a',
      textShadow: '0 1px 0 #3a1d05, 0 0 4px rgba(0,0,0,0.6)', transform: 'translate(-50%, -100%)',
      whiteSpace: 'nowrap',
    } satisfies Partial<CSSStyleDeclaration>);
    this.layer.appendChild(el);
    this.items.push({ el, pos: pos.clone(), age: 0 });
  }

  update(dt: number, camera: THREE.Camera, w: number, h: number): void {
    for (const it of this.items) {
      it.age += dt;
      const t = it.age / LIFE;
      // Hidden behind the planet: don't show.
      const facing = this.v.subVectors(camera.position, it.pos).dot(it.pos) > 0;
      this.v.copy(it.pos).project(camera);
      const visible = facing && this.v.z < 1;
      it.el.style.display = visible ? 'block' : 'none';
      it.el.style.left = `${(this.v.x * 0.5 + 0.5) * w}px`;
      it.el.style.top = `${(-this.v.y * 0.5 + 0.5) * h - 18 - t * 26}px`;
      it.el.style.opacity = String(Math.min(1, (1 - t) * 2.5));
    }
    this.items = this.items.filter((it) => {
      if (it.age < LIFE) return true;
      it.el.remove();
      return false;
    });
  }

  clear(): void {
    for (const it of this.items) it.el.remove();
    this.items = [];
  }
}
