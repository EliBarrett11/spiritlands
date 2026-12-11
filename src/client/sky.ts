// Starfield and the visible sun.

import * as THREE from 'three';

export function createStarfield(radius: number, count = 4000): THREE.Points {
  const pos = new Float32Array(count * 3);
  const col = new Float32Array(count * 3);
  const size = new Float32Array(count);
  const v = new THREE.Vector3();
  for (let i = 0; i < count; i++) {
    // Uniform on the sphere (client-side randomness is fine: stars are cosmetic).
    v.set(Math.random() * 2 - 1, Math.random() * 2 - 1, Math.random() * 2 - 1);
    if (v.lengthSq() > 1 || v.lengthSq() < 1e-4) { i--; continue; }
    v.setLength(radius);
    pos.set([v.x, v.y, v.z], i * 3);
    const warm = Math.random();
    const b = 0.45 + Math.random() ** 3 * 0.9;
    col.set([b * (0.85 + warm * 0.15), b * 0.9, b * (1.0 - warm * 0.2)], i * 3);
    size[i] = Math.random() < 0.06 ? 3 : Math.random() < 0.3 ? 2 : 1;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.setAttribute('size', new THREE.BufferAttribute(size, 1));
  const mat = new THREE.ShaderMaterial({
    uniforms: { uPixelRatio: { value: 1 } },
    vertexShader: /* glsl */ `
      attribute float size;
      attribute vec3 color;
      uniform float uPixelRatio;
      varying vec3 vColor;
      void main() {
        vColor = color;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        gl_PointSize = size * uPixelRatio;
      }`,
    fragmentShader: /* glsl */ `
      varying vec3 vColor;
      void main() {
        gl_FragColor = vec4(vColor, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
    depthWrite: false,
  });
  const points = new THREE.Points(geo, mat);
  points.frustumCulled = false;
  points.renderOrder = -10;
  return points;
}

/** A glowing sun disc sprite. */
export function createSunSprite(): THREE.Sprite {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, 'rgba(255,255,240,1)');
  g.addColorStop(0.12, 'rgba(255,245,200,1)');
  g.addColorStop(0.22, 'rgba(255,210,140,0.55)');
  g.addColorStop(0.5, 'rgba(255,170,90,0.12)');
  g.addColorStop(1, 'rgba(255,150,80,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({ map: tex, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true });
  const sprite = new THREE.Sprite(mat);
  sprite.renderOrder = -5;
  return sprite;
}

/** Stage 11: the moon, a pale blue-silver disc with a soft halo, opposite the sun. */
export function createMoonSprite(): THREE.Sprite {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const halo = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  halo.addColorStop(0, 'rgba(235,242,255,1)');
  halo.addColorStop(0.1, 'rgba(220,232,255,1)');
  halo.addColorStop(0.13, 'rgba(160,185,235,0.35)');
  halo.addColorStop(0.4, 'rgba(110,140,210,0.08)');
  halo.addColorStop(1, 'rgba(90,120,200,0)');
  ctx.fillStyle = halo;
  ctx.fillRect(0, 0, size, size);
  // A few soft grey "seas" on the disc.
  ctx.fillStyle = 'rgba(150,165,195,0.45)';
  for (const [x, y, r] of [[-3, -2, 3], [3, 2, 2.4], [1, -4, 1.8]] as const) {
    ctx.beginPath();
    ctx.arc(size / 2 + x, size / 2 + y, r, 0, Math.PI * 2);
    ctx.fill();
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({ map: tex, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true });
  const sprite = new THREE.Sprite(mat);
  sprite.renderOrder = -5;
  return sprite;
}
