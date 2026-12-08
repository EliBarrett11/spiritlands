// The planet view: fixed-tick simulation loop plus rendering at display rate.

import * as THREE from 'three';
import { createMatch, step, checksumState, TICK_MS, DAY_TICKS, type MatchState } from '../sim/state';
import { CommandQueue } from '../sim/commands';
import { formatChecksum } from '../sim/checksum';
import { landPerMille } from '../sim/planet';
import { PlanetView, PLANET_RADIUS } from './planetMesh';
import { createTerrainMaterial, createWaterMaterial, createAtmosphere, lighting } from './shaders';
import { GlobeCamera } from './globeCamera';
import { createStarfield, createSunSprite } from './sky';
import { DebugHud } from './hud';
import { loadAtlas, loadTerrainTextures } from './assets';

/** Seed from ?seed=123, otherwise a random one (client side only). */
export function seedFromUrl(): number {
  const raw = new URLSearchParams(location.search).get('seed');
  const n = raw === null ? NaN : Number.parseInt(raw, 10);
  if (Number.isFinite(n)) return n | 0;
  return randomSeed();
}

function randomSeed(): number {
  return Math.floor(Math.random() * 1_000_000);
}

function setUrlSeed(seed: number): void {
  const url = new URL(location.href);
  url.searchParams.set('seed', String(seed));
  history.replaceState(null, '', url);
}

/**
 * Sun direction for a fractional tick. The orbit is tilted so light reaches the
 * poles too. `phase` (radians) is a visual offset chosen at load so the first
 * view is in daylight; the sun is cosmetic for now and not part of sim state.
 */
export function sunDirection(tick: number, out: THREE.Vector3, phase = 0): THREE.Vector3 {
  const a = ((tick % DAY_TICKS) / DAY_TICKS) * Math.PI * 2 + phase;
  return out.set(Math.cos(a), 0.38 * Math.sin(a * 1.0 + 0.6), Math.sin(a)).normalize();
}

export async function startGame(container: HTMLElement): Promise<void> {
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setSize(container.clientWidth, container.clientHeight);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  container.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x02030a);
  const camera = new THREE.PerspectiveCamera(50, container.clientWidth / container.clientHeight, 0.1, 4000);

  const atlas = await loadAtlas();
  const textures = await loadTerrainTextures(atlas, renderer.capabilities.getMaxAnisotropy());
  const terrainMat = createTerrainMaterial(textures);
  const waterMat = createWaterMaterial();

  const stars = createStarfield(1800);
  (stars.material as THREE.ShaderMaterial).uniforms.uPixelRatio!.value = renderer.getPixelRatio();
  scene.add(stars);
  const sun = createSunSprite();
  sun.scale.setScalar(260);
  scene.add(sun);
  scene.add(createAtmosphere());

  let seed = seedFromUrl();
  setUrlSeed(seed);
  let match: MatchState;
  let view: PlanetView;
  let queue: CommandQueue;
  let checksum = 0;
  let land = 0;
  let sunPhase = 0;

  const newWorld = (s: number) => {
    seed = s;
    match = createMatch(seed);
    queue = new CommandQueue();
    checksum = checksumState(match);
    land = landPerMille(match.planet);
    if (view) {
      scene.remove(view.group);
      view.dispose();
    }
    view = new PlanetView(match.planet, terrainMat, waterMat);
    scene.add(view.group);
    const landmark = view.landmarkDirection();
    // Start in late morning over the first view.
    const probe = new THREE.Vector3();
    let best = -2;
    for (let k = 0; k < 360; k++) {
      const ph = (k / 360) * Math.PI * 2;
      const d = sunDirection(match.tick, probe, ph).dot(landmark);
      if (d > best) { best = d; sunPhase = ph; }
    }
    sunPhase -= 0.35;
    if (controls) {
      controls.probe = view;
      controls.lookAtDirection(landmark);
    }
  };
  let controls: GlobeCamera | undefined;
  newWorld(seed);
  controls = new GlobeCamera(camera, renderer.domElement, view!);
  controls.lookAtDirection(view!.landmarkDirection());

  const hud = new DebugHud(document.body);

  window.addEventListener('keydown', (e) => {
    if (e.key === 'n' || e.key === 'N') {
      const s = randomSeed();
      setUrlSeed(s);
      newWorld(s);
    }
  });

  const onResize = () => {
    const w = container.clientWidth, h = container.clientHeight;
    renderer.setSize(w, h);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  };
  window.addEventListener('resize', onResize);

  // Keep 60 fps on weaker GPUs: if frames are slow for a while, render at a
  // lower pixel ratio (down to 1); step back up when there is headroom.
  const maxRatio = Math.min(window.devicePixelRatio, 2);
  let slowTime = 0, fastTime = 0;
  const adaptResolution = (dt: number) => {
    if (document.hidden) return;
    if (dt > 1 / 50) { slowTime += dt; fastTime = 0; } else { fastTime += dt; slowTime = Math.max(0, slowTime - dt * 0.5); }
    const ratio = renderer.getPixelRatio();
    if (slowTime > 1.5 && ratio > 1) {
      renderer.setPixelRatio(Math.max(1, ratio - 0.25));
      slowTime = 0;
    } else if (fastTime > 8 && ratio < maxRatio) {
      renderer.setPixelRatio(Math.min(maxRatio, ratio + 0.25));
      fastTime = 0;
    }
  };

  // Fixed-tick loop: the sim advances in 100 ms steps; rendering interpolates.
  let last = performance.now();
  let acc = 0;
  const startTime = last;
  const sunDir = new THREE.Vector3();

  const frame = (now: number) => {
    const dt = Math.min((now - last) / 1000, 0.25);
    last = now;
    acc += dt * 1000;
    let steps = 0;
    while (acc >= TICK_MS && steps < 5) {
      checksum = step(match, queue.take(match.tick));
      acc -= TICK_MS;
      steps++;
    }
    if (steps === 5) acc = 0; // fell far behind (tab was hidden): don't spiral
    const alpha = acc / TICK_MS;

    controls!.update(dt);

    sunDirection(match.tick + alpha, sunDir, sunPhase);
    lighting.uSunDir.value.copy(sunDir);
    lighting.uTime.value = (now - startTime) / 1000;
    sun.position.copy(sunDir).multiplyScalar(1500);
    stars.position.copy(camera.position);
    sun.position.add(camera.position);

    renderer.render(scene, camera);
    adaptResolution(dt);
    hud.update(dt, { tick: match.tick, checksum: formatChecksum(checksum), seed, land, zoom: controls!.zoomT });
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);

  // Expose a few things for debugging in the console.
  Object.assign(window, { spirit: { get match() { return match; }, get view() { return view; }, camera, controls, scene, renderer, PLANET_RADIUS } });
}
