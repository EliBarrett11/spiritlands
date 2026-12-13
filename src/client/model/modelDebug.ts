// Stage 11g (M): ?debug=model. The Modelled Lodge beside the painted 11f
// Lodge (the baked Shapes look, at its in-game size), on a patch of ground at
// the planet's surface, seen from the game's camera (fov 50, the globe
// camera's pitch for the distance; the default zoom is the game's start
// distance, 55). A Kin stands in each doorway.
//
// Controls: turntable, zoom, sun (noon, dusk, night), tribe, the pixel-look
// toggles (crisp texels, stepped light, outline, half resolution, shadows),
// the TEXELS_PER_STEP slider and the assembly progress (by aOrder).
//
// URL: &yaw=0 &dist=55 &pitch=0 (degrees; 0: the globe camera's for the distance) &sun=noon|dusk|night &tribe=0|1|-1 &crisp=0 &stepped=0
// &outline=0|2 &half=1 &shadows=0 &tps=213 &progress=1 &kin=0 &painted=0 &panel=0
// &w=1280&h=800 (the canvas, css px) &anim=1 (keep animating).
// 11i(1): &fx11i=0 turns off the weak-texture shader fixes (texFx11i.ts) to compare.
//
// window.model11g: { ready, render(), set(o), measure(frames), info }.
//
// 11h(F): &building=<id> (any registry id, registry.ts; default lodge) shows
// that building's model beside its painted 11f shape and its v6 painting
// (inset); window.model11g.set({ building }) switches it (scripts/model11h.cjs).

import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { COMMON, lighting, moonDirection } from '../shaders';
import { PLANET_RADIUS } from '../planetMesh';
import { PLANET_N } from '../../sim/planet';
import { ASSET_BASE } from '../assets';
import { SunShadow } from '../sunShadow';
import { drawScaleOf } from '../buildingScale';
import { loadLibrary6, ensureType, type Type6 } from '../proxy/library';
import { ShapesView, type ShapePlacement } from '../proxy/shapesView';
import { KIN_H } from './lodge';
import type { BuildingModel } from './building';
import { MODEL_IDS, modelEntry, modelFootprint } from './registry';
import { loadModelAtlas, type ModelAtlas } from './atlas';
import {
  applyPixelLook, createOccluderNormalMaterial, MODEL_LAYER, MODEL_UNIFORMS, ModelOutlinePass, modelMesh, PIXEL_LOOK, setHalfRes,
  setModelLook, TEXELS_PER_STEP, useAtlas, useModelPass,
} from './pixelLook';

const R = PLANET_RADIUS;
/** World units per grid step (the game's cell for the default planet). */
const CELL = (PLANET_RADIUS * Math.PI) / 2 / (PLANET_N - 1);
/** The game's camera distance at the start (game.ts START_DIST) and the globe camera's zoom range. */
const START_DIST = 55;
const MIN_DIST = 4.5, MAX_DIST = 420;
/** The two buildings' centres are ±gap steps from the middle (1.75 for the Lodge; 11h: wider for wider buildings). */
const gapOf = (id: string) => { const f = modelFootprint(id); return Math.max(1.75, Math.max(f[0], f[1]) / 2 + 0.25); };
/** 11h(F): the painted 11f shapes' picture width in cells (entityView's families), for their in-game size. */
const PAINT_CELLS: Record<string, number> = {
  lodge: 2.75, spear_lodge: 3.9, ember_lodge: 2.8, truth_lodge: 2.85, shade_lodge: 3.3, tower: 1.75, campfire: 1.95, dock: 2.7, balloon_lodge: 3.9, spirit_circle: 3,
};

const SUNS: Record<string, THREE.Vector3> = {
  noon: new THREE.Vector3(0.45, 0.85, 0.3).normalize(),
  dusk: new THREE.Vector3(0.95, 0.06, 0.3).normalize(),
  night: new THREE.Vector3(0.6, -0.75, 0.2).normalize(),
};

/** The globe camera's pitch (degrees below the horizon) at a distance (globeCamera.ts). */
function pitchFor(dist: number): number {
  const t = 1 - THREE.MathUtils.clamp(Math.log(dist / MIN_DIST) / Math.log(MAX_DIST / MIN_DIST), 0, 1);
  const s = THREE.MathUtils.smoothstep(t, 0.3, 1);
  return 75 + (40 - 75) * s;
}

const groundMaterial = () => new THREE.ShaderMaterial({
  uniforms: { ...lighting, uGap: { value: 1.75 * CELL }, uPatch: { value: 1.25 * CELL } },
  vertexShader: /* glsl */ `
    varying vec3 vWorld;
    void main() { vec4 w = modelMatrix * vec4(position, 1.0); vWorld = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
  fragmentShader: /* glsl */ `
    ${COMMON}
    varying vec3 vWorld;
    uniform float uGap;
    uniform float uPatch;
    void main() {
      vec3 up = normalize(vWorld);
      float nz = vnoise(vWorld * 1.7) * 0.6 + vnoise(vWorld * 6.0) * 0.4;
      vec3 albedo = mix(vec3(0.16, 0.24, 0.07), vec3(0.3, 0.36, 0.12), nz);
      // A worn earth patch under each footprint.
      float d = min(length(vWorld.xz - vec2(-uGap, 0.0)), length(vWorld.xz - vec2(uGap, 0.0)));
      albedo = mix(vec3(0.33, 0.25, 0.16) * (0.85 + 0.3 * nz), albedo, smoothstep(uPatch, uPatch * 1.28, d));
      vec3 c = shadeFull(albedo, up, up, 1.0, sunShadowMap(vWorld, up)) + albedo * fxPointLights(vWorld, up);
      gl_FragColor = vec4(c, 1.0);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`,
});

export interface ModelDebugSettings {
  yaw: number; dist: number; pitch: number; sun: string; tribe: number; progress: number; painted: boolean; time: number;
  kin: boolean; crisp: boolean; stepped: boolean; outline: number; half: boolean; shadows: boolean; tps: number;
  /** 11h(F): the registry id shown. */
  building: string;
  /** 11i(1): the weak-texture shader fixes (texFx11i.ts). */
  fx11i: boolean;
}

export async function startModelDebug(app: HTMLElement): Promise<void> {
  const params = new URLSearchParams(location.search);
  const num = (k: string, d: number) => (params.get(k) !== null ? Number(params.get(k)) : d);
  const S: ModelDebugSettings = {
    yaw: num('yaw', 0), dist: num('dist', START_DIST), pitch: num('pitch', 0), sun: params.get('sun') ?? 'noon', tribe: num('tribe', 1),
    progress: num('progress', 1), kin: params.get('kin') !== '0', painted: params.get('painted') !== '0', time: num('time', 3),
    crisp: params.get('crisp') !== '0', stepped: params.get('stepped') !== '0', outline: num('outline', 1),
    half: params.get('half') === '1', shadows: params.get('shadows') !== '0', tps: num('tps', TEXELS_PER_STEP),
    building: params.get('building') ?? 'lodge',
    fx11i: params.get('fx11i') !== '0', // 11i(1)
  };
  let GAP = gapOf(S.building);
  document.body.style.cssText = 'margin:0;background:#15171c;overflow:hidden';
  app.style.cssText = 'position:relative';
  const W = num('w', 1280), H = num('h', 800);
  const head = document.createElement('div');
  head.style.cssText = 'position:absolute;left:8px;top:6px;font:12px monospace;color:#dde;z-index:2;text-shadow:0 1px 2px #000';
  head.textContent = `loading the modelled ${S.building}...`;
  app.append(head);

  // Elliott's v6 front painting, for reference (the Flat look's picture).
  const inset = Object.assign(document.createElement('img'), { title: 'v6 front painting' });
  const setInset = () => { inset.src = `${ASSET_BASE}sprites/${modelEntry(S.building).paintingId}_v6.png`; };
  setInset();
  if (params.get('inset') !== '0') {
    inset.style.cssText = 'position:absolute;right:8px;bottom:8px;height:200px;z-index:2;background:#0006;border:1px solid #fff3';
    app.append(inset);
  }
  const renderer = new THREE.WebGLRenderer({ antialias: false, preserveDrawingBuffer: true });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  const basePR = Math.min(2, window.devicePixelRatio || 1);
  renderer.setPixelRatio(basePR);
  renderer.setSize(W, H);
  app.append(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x0b0e16);
  const camera = new THREE.PerspectiveCamera(50, W / H, 0.1, 2000);
  const composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 }));
  composer.setPixelRatio(basePR);
  composer.setSize(W, H);
  composer.addPass(new RenderPass(scene, camera));
  const outline = new ModelOutlinePass(scene, camera, CELL);
  composer.addPass(outline);
  composer.addPass(new OutputPass());

  // Ground: a patch tangent to the planet at the top.
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(80, 80, 1, 1).rotateX(-Math.PI / 2), groundMaterial());
  ground.position.set(0, R, 0);
  scene.add(ground);
  {
    const gm = ground.material as THREE.ShaderMaterial;
    gm.uniforms.uGap!.value = GAP * CELL;
    gm.uniforms.uPatch!.value = (Math.max(...modelFootprint(S.building)) / 2) * 0.833 * CELL;
  }

  // The Modelled Lodge.
  const atlas: ModelAtlas = await loadModelAtlas();
  useAtlas(atlas);
  const t0 = performance.now();
  let seed = num('seed', 1);
  let model: BuildingModel = modelEntry(S.building).build(seed);
  const buildMs = performance.now() - t0;
  const modelled = new THREE.Group();
  modelled.position.set(-GAP * CELL, R, 0);
  modelled.scale.setScalar(CELL);
  scene.add(modelled);
  const meshes = [modelMesh(model.solid, 'solid'), modelMesh(model.feathers, 'feathers'), modelMesh(model.cloth, 'cloth')];
  modelled.add(...meshes);

  // The painted 11f Lodge (Shapes look), at its in-game size.
  const lib = await loadLibrary6();
  const shapes = new ShapesView(lib);
  let t6: Type6 | undefined;
  scene.add(shapes.group);
  // EntityView.drawBuilding: world per frame px = cells × cell × draw scale / structPx (LODGE_FAMILY.cells 2.75, atlas structPx 320).
  let perPx = 0;
  const loadPainted = async () => {
    const id = modelEntry(S.building).paintingId;
    t6 = lib.get(id);
    perPx = ((PAINT_CELLS[id] ?? 2.75) * CELL * drawScaleOf(id)) / 320;
    const t = t6;
    if (t) {
      await new Promise<void>((resolve) => {
        const poll = () => (ensureType(t, shapes.lod, shapes.relief()) || t.state[shapes.lod] === 'failed' ? resolve() : setTimeout(poll, 100));
        poll();
      });
    }
  };
  await loadPainted();

  // Kin standing in the doorways: camera-facing quads (so they can hide the outline behind them).
  const kinTex = await new THREE.TextureLoader().loadAsync(`${ASSET_BASE}sprites/kin_idle.png`).catch(() => null);
  if (kinTex) kinTex.colorSpace = THREE.SRGBColorSpace;
  const kinW = (58 / 128) * KIN_H * CELL, kinHt = KIN_H * CELL;
  const kinGeo = new THREE.PlaneGeometry(kinW, kinHt).translate(kinW * (0.5 - 19 / 58), kinHt / 2, 0);
  const kinMat = new THREE.MeshBasicMaterial({ map: kinTex, alphaTest: 0.5, side: THREE.DoubleSide });
  const kins = [0, 1].map(() => {
    const k = new THREE.Mesh(kinGeo, kinMat);
    k.userData.modelMaterials = { normal: createOccluderNormalMaterial(kinTex ?? undefined) };
    k.layers.enable(MODEL_LAYER);
    scene.add(k);
    return k;
  });

  const sun = new SunShadow(2048);
  const lantern = new THREE.Vector3();

  const placeAll = () => {
    const a = (S.yaw * Math.PI) / 180;
    modelled.rotation.set(0, a, 0);
    modelled.updateMatrixWorld(true);
    shapes.begin();
    if (t6 && S.painted) {
      const p: ShapePlacement = {
        origin: new THREE.Vector3(GAP * CELL, R, 0), up: new THREE.Vector3(0, 1, 0),
        right: new THREE.Vector3(Math.cos(a), 0, -Math.sin(a)), fwd: new THREE.Vector3(Math.sin(a), 0, Math.cos(a)),
        scale: shapes.scaleOf(t6, perPx), sx: 1, sy: 1,
      };
      shapes.add(t6, p, { tribe: S.tribe }, 1);
    }
    shapes.end();
    // Kin in each doorway (a little in front of the opening), facing the camera.
    // 11h(F): a building with no door has its Kin beside the front, on the sim's door node line.
    const fp = model.size.footprint;
    const door = model.anchors.door ?? [model.anchors.doorNode?.[0] ?? 0, 0, Math.min(fp[1] / 2 + 0.1, model.anchors.doorNode?.[2] ?? fp[1] / 2 + 0.1)];
    // 11h(B2): a little outside the opening on its own side (the Dock's shed door faces -z).
    const d = new THREE.Vector3(door[0], 0, door[2] + (door[2] < 0 ? -0.06 : 0.06)).applyAxisAngle(new THREE.Vector3(0, 1, 0), a);
    kins[0]!.position.set(-GAP * CELL + d.x * CELL, R, d.z * CELL);
    // 11h(B2): a building with a manning stand (the Tower) has its Kin standing on it, as the game draws it.
    const stand = model.anchors.extra?.stand;
    if (stand) {
      const st = new THREE.Vector3(stand[0], 0, stand[2]).applyAxisAngle(new THREE.Vector3(0, 1, 0), a);
      kins[0]!.position.set(-GAP * CELL + st.x * CELL, R + stand[1] * CELL, st.z * CELL);
    }
    // The painted Lodge's door: about 0.9 steps in front of its middle at draw scale 0.75.
    const dp = new THREE.Vector3(0, 0, S.building === 'lodge' ? 0.95 : fp[1] * 0.35).applyAxisAngle(new THREE.Vector3(0, 1, 0), a);
    kins[1]!.position.set(GAP * CELL + dp.x * CELL, R, dp.z * CELL);
    kins[0]!.visible = S.kin;
    kins[1]!.visible = S.painted && S.kin;
    // The Kin quads are unlit: dim them with the light (debug only).
    kinMat.color.setScalar(S.sun === 'night' ? 0.4 : S.sun === 'dusk' ? 0.75 : 1);
    for (const k of kins) {
      k.quaternion.copy(camera.quaternion);
      k.rotation.set(0, Math.atan2(camera.position.x - k.position.x, camera.position.z - k.position.z), 0);
    }
    const la = model.anchors.lanterns[0];
    if (la) { lantern.set(la[0], la[1], la[2]); modelled.localToWorld(lantern); }
  };

  const placeCamera = () => {
    const pitch = ((S.pitch > 0 ? S.pitch : pitchFor(S.dist)) * Math.PI) / 180;
    const target = new THREE.Vector3(S.painted ? 0 : -GAP * CELL, R + 0.6 * CELL, 0);
    camera.position.set(target.x, target.y + Math.sin(pitch) * S.dist, target.z + Math.cos(pitch) * S.dist);
    camera.up.set(0, 1, 0);
    camera.lookAt(target);
    camera.updateMatrixWorld(true);
  };

  const applyLook = () => {
    PIXEL_LOOK.crisp = S.crisp;
    PIXEL_LOOK.stepped = S.stepped;
    PIXEL_LOOK.outline = S.outline > 0;
    PIXEL_LOOK.halfRes = S.half;
    PIXEL_LOOK.shadows = S.shadows;
    PIXEL_LOOK.texelsPerStep = S.tps;
    PIXEL_LOOK.fx11i = S.fx11i; // 11i(1)
    applyPixelLook(atlas);
    outline.enabled = S.outline > 0;
    outline.show = S.outline;
    const pr = setHalfRes(renderer, basePR, S.half, composer);
    void pr;
    for (const m of meshes) setModelLook(m, { tribe: S.tribe, progress: S.progress });
  };

  const render = () => {
    applyLook();
    placeCamera();
    placeAll();
    const sd = SUNS[S.sun] ?? SUNS.noon!;
    lighting.uSunDir.value.copy(sd);
    moonDirection(sd, lighting.uMoonDir.value);
    lighting.uTime.value = S.time;
    // The lantern's light pool from dusk (G wires the same anchor into the game's light pool).
    const dusk = 1 - THREE.MathUtils.smoothstep(sd.y, -0.12, 0.28);
    if (dusk > 0.01 && S.progress >= 1 && model.anchors.lanterns.length) {
      lighting.uFxLightPos.value[0]!.set(lantern.x, lantern.y, lantern.z, 1.6 * CELL);
      lighting.uFxLightCol.value[0]!.set(1.0 * dusk, 0.62 * dusk, 0.28 * dusk, 1);
      lighting.uFxLightCount.value = 1;
    } else lighting.uFxLightCount.value = 0;
    // Sun shadows: both Lodges cast; everything receives.
    if (S.shadows && sun.fit(new THREE.Vector3(0, R, 0), sd, 8)) {
      if (S.painted) shapes.renderShadow(renderer, sun);
      useModelPass(modelled, 'depth');
      sun.render(renderer, modelled, !S.painted);
      useModelPass(modelled, 'colour');
    } else sun.on = false;
    sun.setSampling(S.shadows && sun.on);
    composer.render();
  };

  const measure = (frames = 20): number => {
    // A one-pixel read after the frames waits for the GPU to finish them.
    const gl = renderer.getContext();
    const px = new Uint8Array(4);
    const sync = () => gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
    render();
    sync();
    const t = performance.now();
    for (let i = 0; i < frames; i++) { S.time += 1 / 60; render(); sync(); }
    return (performance.now() - t) / frames;
  };

  const rebuild = (sd: number) => {
    seed = sd;
    model = modelEntry(S.building).build(seed);
    meshes[0]!.geometry = model.solid;
    meshes[1]!.geometry = model.feathers;
    meshes[2]!.geometry = model.cloth;
  };
  // 11h(F): another registry building (its model, painted shape, inset, spacing and ground patch).
  const setBuilding = async (id: string) => {
    if (id === S.building) return;
    S.building = id;
    rebuild(seed);
    GAP = gapOf(id);
    modelled.position.set(-GAP * CELL, R, 0);
    const gm = ground.material as THREE.ShaderMaterial;
    gm.uniforms.uGap!.value = GAP * CELL;
    gm.uniforms.uPatch!.value = (Math.max(...modelFootprint(id)) / 2) * 0.833 * CELL;
    setInset();
    await loadPainted();
    describeInfo();
  };

  // The panel.
  const panel = document.createElement('div');
  panel.style.cssText = 'position:absolute;right:8px;top:8px;width:250px;padding:8px;background:#000a;color:#dde;font:12px monospace;z-index:2;border-radius:4px';
  if (params.get('panel') === '0') panel.style.display = 'none';
  app.append(panel);
  const row = (label: string, el: HTMLElement) => {
    const d = document.createElement('label');
    d.style.cssText = 'display:block;margin:3px 0';
    d.append(label, ' ', el);
    panel.append(d);
  };
  const slider = (label: string, key: 'yaw' | 'dist' | 'progress' | 'tps', min: number, max: number, step: number) => {
    const i = Object.assign(document.createElement('input'), { type: 'range', min: String(min), max: String(max), step: String(step), value: String(S[key]) });
    i.style.width = '150px';
    i.oninput = () => { S[key] = Number(i.value); render(); };
    row(label, i);
  };
  const check = (label: string, key: 'crisp' | 'stepped' | 'half' | 'shadows' | 'painted' | 'fx11i') => {
    const i = Object.assign(document.createElement('input'), { type: 'checkbox', checked: S[key] });
    i.onchange = () => { S[key] = i.checked; render(); };
    row(label, i);
  };
  const select = (label: string, opts: [string, string][], get: () => string, set: (v: string) => void) => {
    const s = document.createElement('select');
    for (const [v, t] of opts) s.append(Object.assign(document.createElement('option'), { value: v, textContent: t }));
    s.value = get();
    s.onchange = () => { set(s.value); render(); };
    row(label, s);
  };
  slider('turn', 'yaw', -180, 180, 5);
  slider('zoom', 'dist', MIN_DIST, 80, 0.5);
  slider('build', 'progress', 0, 1, 0.01);
  slider('texels/step', 'tps', 32, 320, 1);
  select('sun', [['noon', 'noon'], ['dusk', 'dusk'], ['night', 'night']], () => S.sun, (v) => { S.sun = v; });
  select('tribe', [['0', 'red'], ['1', 'blue'], ['-1', 'none']], () => String(S.tribe), (v) => { S.tribe = Number(v); });
  select('outline', [['1', 'on'], ['0', 'off'], ['2', 'lines only']], () => String(S.outline), (v) => { S.outline = Number(v); });
  check('crisp texels', 'crisp');
  check('stepped light', 'stepped');
  check('half resolution', 'half');
  check('sun shadows', 'shadows');
  check('painted 11f shape', 'painted');
  check('11i(1) texture fixes', 'fx11i');
  select('building', MODEL_IDS.map((id) => [id, id] as [string, string]), () => S.building, () => undefined);
  {
    const sel = panel.querySelectorAll('select');
    const bs = sel[sel.length - 1]!;
    bs.onchange = () => { void setBuilding(bs.value).then(render); };
  }
  const ms = document.createElement('button');
  ms.textContent = 'measure frame time';
  ms.onclick = () => { ms.textContent = `${measure(20).toFixed(1)} ms/frame`; };
  panel.append(ms);

  const info: Record<string, unknown> = {};
  const describeInfo = () => {
    Object.assign(info, {
      building: S.building, placeholder: !!modelEntry(S.building).placeholder,
      atlas: atlas.source, atlasSize: [atlas.width, atlas.height], buildMs,
      vertices: [model.solid, model.feathers, model.cloth].map((g) => g.getAttribute('position').count),
      triangles: [model.solid, model.feathers, model.cloth].map((g) => (g.getIndex()?.count ?? 0) / 3),
      size: model.size, anchors: model.anchors, cell: CELL,
    });
    const v = (info.vertices as number[]).reduce((a, b) => a + b, 0), t = (info.triangles as number[]).reduce((a, b) => a + b, 0);
    head.textContent = `Modelled ${S.building}${info.placeholder ? ' (TODO 11h: placeholder)' : ''} (left) vs painted 11f (right). atlas: ${atlas.source} ${atlas.width}x${atlas.height}; ` +
      `${v} verts, ${t} tris; ${model.size.eaves !== undefined ? `eaves ${model.size.eaves.toFixed(2)}, ` : ''}height ${model.size.height.toFixed(2)} steps`;
  };
  describeInfo();

  render();
  if (params.get('anim') === '1') {
    const loop = () => { S.time = performance.now() / 1000; render(); requestAnimationFrame(loop); };
    loop();
  }
  (window as unknown as { model11g: unknown }).model11g = {
    ready: true,
    render,
    // 11h(F): set({ building }) is async (it loads the painted shape): await it.
    set: async (o: Partial<ModelDebugSettings> & { seed?: number }) => {
      const { building, ...rest } = o;
      if (building !== undefined) await setBuilding(building);
      if (o.seed !== undefined) rebuild(o.seed);
      Object.assign(S, rest);
      render();
    },
    measure,
    info,
    settings: S,
    // 11g(G): for scripts/stable11g.cjs (the stability test on rendered pixels).
    ctx: { THREE, renderer, camera, modelled, meshes, cell: CELL, uniforms: MODEL_UNIFORMS, get model() { return model; } },
    unlit: (on: boolean) => { MODEL_UNIFORMS.uUnlit.value = on ? 1 : 0; render(); },
  };
}
