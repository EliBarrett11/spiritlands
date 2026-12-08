// The planet view: fixed-tick simulation loop plus rendering at display rate.

import * as THREE from 'three';
import { createMatch, step, checksumState, TICK_MS, DAY_TICKS, type MatchState } from '../sim/state';
import { CommandQueue, type Command, type CommandPayload } from '../sim/commands';
import { formatChecksum } from '../sim/checksum';
import { landPerMille } from '../sim/planet';
import { PlanetView, PLANET_RADIUS } from './planetMesh';
import { createTerrainMaterial, createWaterMaterial, createAtmosphere, lighting } from './shaders';
import { GlobeCamera } from './globeCamera';
import { createStarfield, createSunSprite } from './sky';
import { DebugHud } from './hud';
import { loadAtlas, loadTerrainTextures } from './assets';
import { SculptTool, DustPuffs, INPUT_DELAY } from './sculptTool';
import { createToolbar } from './toolbar';
import { TribeHud } from './hud';
import { packAtlas } from './spriteAtlas';
import { EntityView, SPRITE_IDS } from './entityView';
import { SelectionControl } from './selection';
import { FloatingText } from './floatText';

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

/** Kin in the starting tribe, from ?kin=200 (for stress tests). */
function kinFromUrl(): number | undefined {
  const raw = new URLSearchParams(location.search).get('kin');
  const n = raw === null ? NaN : Number.parseInt(raw, 10);
  return Number.isFinite(n) ? Math.max(0, Math.min(2000, n)) : undefined;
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

/** Camera distance when a world starts: close enough to see the village. */
const START_DIST = 55;

/** Grid location of a graph node (its first alias). */
function locOfNode(match: MatchState, u: number): { face: number; i: number; j: number } {
  const n = match.planet.n;
  const g = match.graph.g0[u]!;
  const face = Math.floor(g / (n * n));
  const rem = g - face * n * n;
  const j = Math.floor(rem / n);
  return { face, i: rem - j * n, j };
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
  const packed = await packAtlas(atlas, SPRITE_IDS);
  packed.texture.anisotropy = renderer.capabilities.getMaxAnisotropy();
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
  let entityView: EntityView | undefined;
  const LOCAL_PLAYER = 0;
  const kinCount = kinFromUrl();

  /** Builds the world for a seed. With keepView, the camera and sun stay put (used by reset). */
  const newWorld = (s: number, keepView = false) => {
    seed = s;
    match = createMatch(seed, { kinCount });
    entityView?.reset();
    selection?.selected.clear();
    floats?.clear();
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
    // Start looking at our village.
    const home = match.tribes[0];
    const landmark = home ? view.dirOf(locOfNode(match, home.homeNode)) : view.landmarkDirection();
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
    if (controls) controls.targetDist = START_DIST;
  };
  let selection: SelectionControl | undefined;
  let floats: FloatingText | undefined;
  newWorld(seed);
  controls = new GlobeCamera(camera, renderer.domElement, view!);
  {
    const home = match!.tribes[0];
    controls.lookAtDirection(home ? view!.dirOf(locOfNode(match!, home.homeNode)) : view!.landmarkDirection());
    controls.dist = 200;
    controls.targetDist = START_DIST;
  }

  let spaceHeld = false;
  sculpt = new SculptTool(renderer.domElement, camera, view!, LOCAL_PLAYER, () => spaceHeld);
  // The left button selects (camera mode) or sculpts (tool mode); Space+drag spins in both.
  controls.leftDragRotates = () => spaceHeld;
  scene.add(sculpt.ring);
  const dust = new DustPuffs();
  scene.add(dust.points);

  entityView = new EntityView(packed, match!.planet.n);
  scene.add(entityView.sprites.mesh, entityView.decals.mesh);
  const issue = (cmd: CommandPayload) => {
    queue.push({ ...cmd, tick: match.tick + INPUT_DELAY, player: LOCAL_PLAYER } as Command);
  };
  selection = new SelectionControl(
    renderer.domElement, camera,
    () => ({ match, view, entities: entityView! }),
    LOCAL_PLAYER,
    () => sculpt!.tool === null && !spaceHeld,
    issue,
  );
  scene.add(selection.pathLines);
  floats = new FloatingText(document.body);

  const hud = new DebugHud(document.body);
  const tribeHud = new TribeHud(document.body);
  createToolbar(document.body, sculpt);
  const arrows = new Set<string>();
  const syncArrows = () => {
    controls!.keySpin.set(
      (arrows.has('ArrowRight') ? 1 : 0) - (arrows.has('ArrowLeft') ? 1 : 0),
      (arrows.has('ArrowUp') ? 1 : 0) - (arrows.has('ArrowDown') ? 1 : 0),
    );
  };

  window.addEventListener('keydown', (e) => {
    if (e.target instanceof HTMLInputElement) return;
    if (e.code === 'Space') {
      spaceHeld = true;
      e.preventDefault();
      return;
    }
    if (e.key.startsWith('Arrow')) {
      arrows.add(e.key);
      syncArrows();
      e.preventDefault();
      return;
    }
    if (e.repeat) return;
    switch (e.key) {
      case '1': sculpt!.setTool('raise'); break;
      case '2': sculpt!.setTool('lower'); break;
      case '3': sculpt!.setTool('flatten'); break;
      case 'Escape':
        if (sculpt!.tool) sculpt!.setTool(null);
        else selection!.selected.clear();
        break;
      case 'p': case 'P': selection!.showPaths = !selection!.showPaths; break;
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
    if (e.key.startsWith('Arrow')) {
      arrows.delete(e.key);
      syncArrows();
    }
  });
  window.addEventListener('blur', () => {
    spaceHeld = false;
    arrows.clear();
    syncArrows();
  });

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

  let tickMs = 0;
  const simTick = () => {
    // Input goes through the command queue, stamped INPUT_DELAY ticks ahead.
    sculpt!.issueCommands(match.tick, queue);
    const applied = queue.take(match.tick);
    entityView!.snapshot(match);
    const t0 = performance.now();
    checksum = step(match, applied);
    tickMs += (performance.now() - t0 - tickMs) * 0.2;
    for (const ev of match.events) {
      if (ev.type === 'wood') {
        const pile = match.entities.byId.get(match.tribes[ev.tribe]!.pile);
        if (pile) {
          const p = entityView!.worldPos(match, view, pile, 1);
          floats!.spawn(p.addScaledVector(p.clone().normalize(), entityView!.cell * 0.5), '+1');
        }
      } else if (ev.type === 'log') {
        const tree = match.entities.byId.get(ev.tree);
        if (tree) {
          const p = entityView!.worldPos(match, view, tree, 1);
          const up = p.clone().normalize();
          dust.burst(p.addScaledVector(up, entityView!.cell * 0.3), up, 10, 2, 1.3);
        }
      }
    }
    if (match.lastChanged.length > 0) {
      view.markChanged(match.lastChanged);
      land = landPerMille(match.planet);
      // Dust where our own brush changed the land this tick.
      for (const c of applied) {
        if (c.player !== LOCAL_PLAYER) continue;
        if (c.type !== 'RaiseLand' && c.type !== 'LowerLand' && c.type !== 'FlattenLand') continue;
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
    const w = container.clientWidth, h = container.clientHeight;
    entityView!.update(match, view, camera, alpha, (now - startTime) / 1000, w, h, {
      selected: selection!.selected, hoverId: selection!.hoverId, targetTree: selection!.targetTree,
    });
    for (const hit of entityView!.chopHits) dust.burst(hit, hit, 4, 2, 0.8);
    selection!.update(dt, alpha);
    entityView!.finish();
    entityView!.sprites.setCamera(camera);
    floats!.update(dt, camera, w, h);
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
      entities: match.entities.list.length,
      tickMs,
      pathNodes: match.pathfinder.nodesLastTick,
      pathQueue: match.pathfinder.queue.length + (match.pathfinder.active >= 0 ? 1 : 0),
      selected: selection!.selected.size,
      showPaths: selection!.showPaths,
    });
    const counts = EntityView.kinCounts(match);
    tribeHud.update(match.tribes[0]?.wood ?? 0, counts.total, counts.busy, counts.idle);
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);

  // Expose a few things for debugging in the console.
  Object.assign(window, {
    spirit: {
      get match() { return match; }, get view() { return view; }, get queue() { return queue; },
      get sunPhase() { return sunPhase; }, set sunPhase(v: number) { sunPhase = v; },
      camera, controls, sculpt, scene, renderer, PLANET_RADIUS, selection, entityView, issue,
    },
  });
}
