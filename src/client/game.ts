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
import { SculptTool, DustPuffs } from './sculptTool';
import { createToolbar } from './toolbar';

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
  let controls: GlobeCamera | undefined;
  let sculpt: SculptTool | undefined;
  const LOCAL_PLAYER = 0;

  /** Builds the world for a seed. With keepView, the camera and sun stay put (used by reset). */
  const newWorld = (s: number, keepView = false) => {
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
    if (sculpt) sculpt.view = view;
    if (controls) controls.probe = view;
    if (keepView) return;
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
    controls?.lookAtDirection(landmark);
  };
  newWorld(seed);
  controls = new GlobeCamera(camera, renderer.domElement, view!);
  controls.lookAtDirection(view!.landmarkDirection());

  let spaceHeld = false;
  sculpt = new SculptTool(renderer.domElement, camera, view!, LOCAL_PLAYER, () => spaceHeld);
  controls.leftDragRotates = () => sculpt!.leftDragRotates();
  scene.add(sculpt.ring);
  const dust = new DustPuffs();
  scene.add(dust.points);

  const hud = new DebugHud(document.body);
  createToolbar(document.body, sculpt);

  window.addEventListener('keydown', (e) => {
    if (e.target instanceof HTMLInputElement) return;
    if (e.code === 'Space') {
      spaceHeld = true;
      e.preventDefault();
      return;
    }
    if (e.repeat) return;
    switch (e.key) {
      case '1': sculpt!.setTool('raise'); break;
      case '2': sculpt!.setTool('lower'); break;
      case '3': sculpt!.setTool('flatten'); break;
      case 'Escape': sculpt!.setTool(null); break;
      case '[': sculpt!.setSize(sculpt!.sizeIndex - 1); break;
      case ']': sculpt!.setSize(sculpt!.sizeIndex + 1); break;
      case 'r': case 'R': newWorld(seed, true); break;
      case 'n': case 'N': {
        const s = randomSeed();
        setUrlSeed(s);
        newWorld(s);
        break;
      }
    }
  });
  window.addEventListener('keyup', (e) => {
    if (e.code === 'Space') spaceHeld = false;
  });
  window.addEventListener('blur', () => { spaceHeld = false; });

  const onResize = () => {
    const w = container.clientWidth, h = container.clientHeight;
    renderer.setSize(w, h);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    dust.setPixelScale(h * renderer.getPixelRatio(), camera.fov);
  };
  window.addEventListener('resize', onResize);
  onResize();

  // Keep 60 fps on weaker GPUs: if frames are slow for a while, render at a
  // lower pixel ratio (down to 1); step back up when there is headroom.
  const maxRatio = Math.min(window.devicePixelRatio, 2);
  let slowTime = 0, fastTime = 0;
  const adaptResolution = (dt: number) => {
    if (document.hidden) return;
    if (dt > 1 / 50) { slowTime += dt; fastTime = 0; } else { fastTime += dt; slowTime = Math.max(0, slowTime - dt * 0.5); }
    const ratio = renderer.getPixelRatio();
    let next = ratio;
    if (slowTime > 1.5 && ratio > 1) next = Math.max(1, ratio - 0.25);
    else if (fastTime > 8 && ratio < maxRatio) next = Math.min(maxRatio, ratio + 0.25);
    if (next !== ratio) {
      renderer.setPixelRatio(next);
      dust.setPixelScale(container.clientHeight * next, camera.fov);
      slowTime = 0;
      fastTime = 0;
    }
  };

  // Fixed-tick loop: the sim advances in 100 ms steps; rendering interpolates.
  let last = performance.now();
  let acc = 0;
  const startTime = last;
  const sunDir = new THREE.Vector3();
  const shake = new THREE.Vector3();

  const simTick = () => {
    // Input goes through the command queue, stamped INPUT_DELAY ticks ahead.
    sculpt!.issueCommands(match.tick, queue);
    const applied = queue.take(match.tick);
    checksum = step(match, applied);
    if (match.lastChanged.length > 0) {
      view.markChanged(match.lastChanged);
      land = landPerMille(match.planet);
      // Dust where our own brush changed the land this tick.
      for (const c of applied) {
        if (c.player !== LOCAL_PLAYER || c.type === 'noop') continue;
        sculpt!.sinceChange = 0;
        const loc = { face: c.face, i: c.i, j: c.j };
        const centre = view.dirOf(loc);
        const spread = view.stepChord(loc) * c.radius;
        dust.spawn(view, centre, spread, c.type === 'FlattenLand' ? 3 : 4 + c.radius);
      }
    }
  };

  const frame = (now: number) => {
    const dt = Math.min((now - last) / 1000, 0.25);
    last = now;
    acc += dt * 1000;
    let steps = 0;
    while (acc >= TICK_MS && steps < 5) {
      simTick();
      acc -= TICK_MS;
      steps++;
    }
    if (steps === 5) acc = 0; // fell far behind (tab was hidden): don't spiral
    const alpha = acc / TICK_MS;

    view.update(dt);
    controls!.update(dt);
    sculpt!.update(dt, controls!.dist);
    dust.update(dt);

    // A gentle rumble while the land moves under our brush.
    if (hud.shake && sculpt!.sinceChange < 0.15 && sculpt!.tool !== 'flatten') {
      const amp = THREE.MathUtils.clamp(controls!.dist * 0.0012, 0.004, 0.12);
      shake.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(amp);
      camera.position.add(shake);
    }

    sunDirection(match.tick + alpha, sunDir, sunPhase);
    lighting.uSunDir.value.copy(sunDir);
    lighting.uTime.value = (now - startTime) / 1000;
    sun.position.copy(sunDir).multiplyScalar(1500);
    stars.position.copy(camera.position);
    sun.position.add(camera.position);

    renderer.render(scene, camera);
    adaptResolution(dt);
    hud.update(dt, {
      tick: match.tick,
      checksum: formatChecksum(checksum),
      seed,
      land,
      tool: sculpt!.tool ?? 'camera',
      brush: sculpt!.radius,
      rebuildMs: view.lastRebuildMs,
      rebuildPatches: view.lastRebuildPatches,
    });
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);

  // Expose a few things for debugging in the console.
  Object.assign(window, {
    spirit: {
      get match() { return match; }, get view() { return view; }, get queue() { return queue; },
      get sunPhase() { return sunPhase; }, set sunPhase(v: number) { sunPhase = v; },
      camera, controls, sculpt, scene, renderer, PLANET_RADIUS,
    },
  });
}
