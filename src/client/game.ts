// The planet view: fixed-tick simulation loop plus rendering at display rate.

import { ModelBuildingView, modelWorldPerStep, setModelBuildings } from './model/lodgeView'; // 11g(G)
import { MODEL_UNIFORMS, ModelOutlinePass, PIXEL_LOOK, setModelWind } from './model/pixelLook'; // 11g(G)
import { SunShadow, SUN_SHADOW_MAX, SUN_SHADOW_MIN, SUN_SHADOW_REACH } from './sunShadow';
import * as THREE from 'three';
import { setFxNightBoost, FX_NIGHT_BOOST } from './fx/lights';
import { createMatch, step, checksumState, TICK_MS, DAY_TICKS, type MatchState } from '../sim/state';
import { CommandQueue, type Command, type CommandPayload } from '../sim/commands';
import { formatChecksum } from '../sim/checksum';
import { landPerMille } from '../sim/planet';
import { PlanetView, PLANET_RADIUS } from './planetMesh';
import {
  createTerrainMaterial, createWaterMaterial, createAtmosphere, createClouds, lighting, setMaterialQuality, type Quality, moonDirection, setNightBrightness,
} from './shaders';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { GlobeCamera } from './globeCamera';
import { createStarfield, createSunSprite, createMoonSprite } from './sky';
import { DebugHud } from './hud';
import { loadAtlas, loadTerrainTextures } from './assets';
import { SculptTool, INPUT_DELAY } from './sculptTool';
import { createToolbar } from './toolbar';
import { RivalHud, TribeHud, type RivalInfo } from './hud';
import { Minimap } from './minimap';
import { FOG_SEEN, FogView, type FogMatch } from './fogView';
import { RivalAI, PHASE_ATTACK } from '../ai/rival';
import { DIFF_NORMAL, difficultyIndex } from '../sim/difficulty';
import { Alerts, EndScreen, MatchControls, PauseMenu, TitleScreen, loadSettings, matchOver, saveSettings } from './matchUi';
// Stage 13: four tribes, their colours, and the lobby.
import { clanName } from './names';
import { setTribePalette, setTribePaletteFrom, tribeCss } from './tribePalette';
import type { LobbyView, StartInfo } from '../net/protocol';
import { lobbyView, type LobbyIntents } from './lobby/lobbyRules';
import { matchOptionsFrom, startInfoFrom, urlLobby, type MatchPlan } from './lobby/matchOptions';
import { OFFLINE_SLOT, OfflineLobby } from './lobby/offlineLobby';
import { LobbyScreen } from './lobby/lobbyScreen';
import { NO_RELAY_MESSAGE, relayUrl } from './lobby/relay';
// Stage 13 (online): the relay session, the lockstep match, and their screens.
import { createLobby, loadRejoin } from '../net/connection';
import { LockstepClient } from '../net/lockstep';
import { ReportBuilder, reportSource } from '../net/report';
import type { PlayerView, RelayMessage } from '../net/protocol';
import { OnlineSession } from './lobby/onlineSession';
import { ONLINE_TAB_KEY, inviteLink, joinCodeFrom, offersWatch, rejoinChoice } from './lobby/onlineLobby';
import { DesyncScreen, MatchChat, NetBanner, PlayOnlinePanel, PlayersPanel, RejoinOverlay, clock, colourLabel, desyncText, noteText, type PlayerRow } from './netUi';
import { TRIBE_COLOURS } from './names';
import { setLocalTribe, viewTribeOf } from './localTribe';
import { formatMatchTime } from './matchUi';
import { packAtlas } from './spriteAtlas';
import { EntityView, packIds, positionDir, FOOT_DEPTH_BIAS_CELLS, BUILDING_DEPTH_BIAS_CELLS } from './entityView';
// Stage 11c (relief): depth relief, contact shadows, smoke and doorway pools, and the perf page.
import { ReliefView } from './relief/reliefView';
import { BuildingLife } from './model/buildingLife';
import { renderBuildingPortraits, setBuildingPortraits } from './model/portraits';
import { VEHICLE_MODEL_IDS, setVehiclePortraits } from './model/vehicles/registry'; // 14a
import { PERF_SCENE, PerfCaption, buildPerfScene } from './relief/perfScene';
// Stage 11d: units drawn as lit relief.
import { buildUnitDepth } from './relief/unitDepth';
import { UNIT_BLOB_SHADOWED, UnitRelief } from './relief/unitRelief';
import { unitReliefSwitch } from './relief/unitReliefSetting';
import { runUnitMatch } from './relief/unitMatch';
import { PERF_UNITS, buildUnitBattle, buildUnitCloseup, hideShades } from './relief/unitScene';
import { SelectionControl } from './selection';
import { FloatingText } from './floatText';
import { BuildTool, LodgeLabels } from './buildTool';
import { GroundMarks, marksUniforms } from './groundMarks'; // stage 14a
import { TroddenPaths } from './troddenPaths'; // stage 14a
import { KIND_CIRCLE, KIND_KIN, KIND_LODGE, KIND_TREE, ROLE_KIN, ROLE_SPEAR, ROLE_WANDERER, type Kin } from '../sim/entities';
import { KIN_HOME, KIN_IDLE, KIN_MOVING, JOB_NONE } from '../sim/kin';
import { SPOT_OK, checkLodgeSpot, housingOf } from '../sim/lodges';
import { buildingTypeOf } from '../sim/buildings';
import { BUILDING_TYPES, TRAIN_QUEUE_MAX } from '../sim/buildings';
import { TrainPanel } from './trainPanel';
import { BuildingFx } from './buildingFx';
import { canPray, isActive, wandererCount } from '../sim/spirit';
import { SPELLS } from '../sim/spells';
import { SpellTool } from './spellTool';
import { SpellFx } from './spellFx';
import { UnitFx } from './unitFx';
import { VehicleClient } from './vehicleUi'; // stage 11b: canoes and balloons
import { VEHICLE_SCENES, VehicleDebug } from './vehicleDebug'; // stage 11b
import { KIN_ABOARD } from '../sim/kin'; // stage 11b
import { ControlGroups, GroupTabs, SelectionPanel, groupCentre } from './armyControl';
import { SpiritHud, UnitBarsOverlay } from './spiritHud';
import { SpellBar } from './spellBar';
import { spellForKey } from './spellPanelState';
import { ScaleDebug } from './scaleDebug';
import { AnimsDebug } from './animsDebug';
import { FxDebug } from './fxDebug';
import { FxDust } from './fx/dust';
import { loadAnimData } from './anims';
// Stage 11 (interface): the client settings store, and the title screen's camera.
import { settings } from './settings';
import { titleCamera } from './ui/titleCam';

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

/** Sim speed from ?speed=4 (a debug option: ticks run that many times faster). */
function speedFromUrl(): number {
  const raw = new URLSearchParams(location.search).get('speed');
  const n = raw === null ? NaN : Number.parseFloat(raw);
  return Number.isFinite(n) ? Math.max(0.25, Math.min(16, n)) : 1;
}

/**
 * Stage 7: match options in the URL skip the title screen: ?seed=, ?rival=off,
 * ?difficulty=easy|normal|hard, ?quality=low|high (and any ?debug= page).
 * Stage 13: and ?ais=1..3, a quick offline match against that many AIs.
 */
function urlSkipsTitle(): boolean {
  const q = new URLSearchParams(location.search);
  // Stage 13: ?debug=desync (dev) is for online matches: the title stays.
  if (q.get('debug') === 'desync' && [...q.keys()].every((k) => k === 'debug' || k === 'desyncAt' || k === 'relay' || k === 'join')) return false;
  return ['seed', 'rival', 'difficulty', 'quality', 'debug', 'kin', 'speed', 'autoplay', 'ais'].some((k) => q.has(k));
}

/** The rival's difficulty from ?difficulty=, else `fallback`. */
function difficultyFromUrl(fallback: number): number {
  const raw = new URLSearchParams(location.search).get('difficulty');
  if (!raw) return fallback;
  const d = difficultyIndex(raw);
  return d >= 0 ? d : fallback;
}

/** Graphics quality: ?quality=low|high, else the last choice (the settings store), else High. */
function qualityFromUrl(): Quality {
  const raw = new URLSearchParams(location.search).get('quality');
  if (raw === 'low' || raw === 'high') return raw;
  return settings.quality;
}

/** Tone mapping exposure (filmic ACES). */
const EXPOSURE = 1.1;
/** Bloom on bright things (spell light, the spirit fire, sun glints): strength, radius, threshold. */
// Stage 11: effects are HDR (fire hearts and magic above 1), so the threshold sits
// just over white: they glow, sunlit ground and sprites don't wash out.
const BLOOM = { strength: 0.62, radius: 0.5, threshold: 1.05 };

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

/** Stage 13 (online): "The Owl Clan is coming" once this many of its warriors are in sight... */
const HOME_ARMY_MIN = 3;
/** ...within this many cells of our home... */
const HOME_ARMY_CELLS = 40;
/** ...and again for that tribe only after its army has been gone this long (seconds). */
const HOME_ARMY_EVERY_S = 60;
/** Dev only, ?debug=desync[&desyncAt=N]: this client knocks hp off a Kin at tick N (default 300), to see the desync screen. */
/** While catching up by fast replay, draw the world this often (ms). */
const CATCH_UP_DRAW_MS = 500;
const DEBUG_DESYNC_AT = (() => {
  if (!import.meta.env.DEV || typeof location === 'undefined') return -1;
  const q = new URLSearchParams(location.search);
  if (q.get('debug') !== 'desync') return -1;
  const n = Number.parseInt(q.get('desyncAt') ?? '', 10);
  return Number.isFinite(n) && n > 0 ? n : 300;
})();

/** Camera distance when a world starts: close enough to see the village. */
const START_DIST = 55;
/** Camera distance behind the title screen: the whole planet. */
const TITLE_DIST = 300;
/** "Your village is under attack": enemy warriors this many cells from one of our buildings... */
const ATTACK_ALERT_CELLS = 15;
/** ...at most this often (seconds). */
const ATTACK_ALERT_EVERY_S = 25;

const ZERO = new THREE.Vector3();
const THUNK_COLOR = new THREE.Color(1.0, 0.86, 0.55);
const MOTE_COLOR = new THREE.Color(0.35, 0.95, 0.9);
/** Stage 6: sparks and the flash of a hit. */
const HIT_SPARK = new THREE.Color(1.0, 0.78, 0.4);
const HIT_FLASH = new THREE.Color(1.0, 0.95, 0.8);

/** Where the camera starts: between the Spirit Circle and the starting lodge (stage 13: of our tribe). */
function villageDir(match: MatchState, view: PlanetView, tribe = 0): THREE.Vector3 {
  const home = match.tribes[tribe];
  if (!home) return view.landmarkDirection();
  const d = view.dirOf(locOfNode(match, home.homeNode));
  const lodge = match.entities.list.find((e) => e.kind === KIND_LODGE && e.tribe === tribe);
  if (lodge) d.add(view.dirOf(locOfNode(match, lodge.node))).normalize();
  return d;
}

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
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = EXPOSURE;
  container.appendChild(renderer.domElement);
  let quality = qualityFromUrl();

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x02030a);
  const camera = new THREE.PerspectiveCamera(50, container.clientWidth / container.clientHeight, 0.1, 4000);

  const atlas = await loadAtlas();
  const textures = await loadTerrainTextures(atlas, renderer.capabilities.getMaxAnisotropy());
  const terrainMat = createTerrainMaterial(textures, quality);
  const packed = await packAtlas(atlas, packIds(atlas?.animations)) // 14a: the vehicles are models now (no pictures);
  const anims = await loadAnimData(atlas);
  packed.texture.anisotropy = renderer.capabilities.getMaxAnisotropy();
  const waterMat = createWaterMaterial(quality);

  const stars = createStarfield(1800);
  (stars.material as THREE.ShaderMaterial).uniforms.uPixelRatio!.value = renderer.getPixelRatio();
  scene.add(stars);
  const sun = createSunSprite();
  sun.scale.setScalar(260);
  scene.add(sun);
  // Stage 11: the moon, opposite the sun, lights the night side.
  const moon = createMoonSprite();
  moon.scale.setScalar(150);
  scene.add(moon);
  scene.add(createAtmosphere());
  const clouds = createClouds();
  scene.add(clouds);

  // High quality renders through a composer: HDR, bloom, then tone mapping.
  // Low renders straight to the screen (tone mapped in each shader).
  const composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(1, 1, {
    type: THREE.HalfFloatType, samples: 4,
  }));
  composer.addPass(new RenderPass(scene, camera));
  const bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), BLOOM.strength, BLOOM.radius, BLOOM.threshold);
  composer.addPass(bloom);
  composer.addPass(new OutputPass());

  // Stage 7: with no match options in the URL the title screen comes first
  // (the planet turns behind it); its settings pick the next match.
  const showTitle = !urlSkipsTitle();
  let seed = seedFromUrl();
  if (!showTitle) setUrlSeed(seed);
  let match: MatchState;
  let view: PlanetView;
  let queue: CommandQueue;
  let checksum = 0;
  let land = 0;
  let sunPhase = 0;
  let controls: GlobeCamera | undefined;
  // Stage 14a: land borders and trodden paths (groundMarks.ts, troddenPaths.ts).
  let groundMarks: GroundMarks | undefined;
  let troddenPaths: TroddenPaths | undefined;
  let pathsWait = 0;
  let sculpt: SculptTool | undefined;
  let entityView: EntityView | undefined;
  /** Stage 13: our tribe (0 offline; online the tribe of our slot; a spectator looks on as tribe 0). */
  let LOCAL_PLAYER = 0;
  /** Stage 13: online, the relay session and (in a match) its LockstepClient. */
  let net: { session: OnlineSession; lc: LockstepClient | null } | null = null;
  /** Stage 13: the whole map shown (a spectator, or a defeated player watching on). */
  let revealAll = false;
  const kinCount = kinFromUrl();
  // Stage 6: the Heron Clan (player 1, blue) on the far side, run by the AI. ?rival=off for sandbox play.
  // Stage 13: every match comes from a lobby (the URL's, the single-player lobby, later an online one) through matchOptionsFrom.
  /** Stage 10: fog of war, unless ?fog=off or the title's "Reveal the map". */
  const fogUrlOff = new URLSearchParams(location.search).get('fog') === 'off';
  let fogOn = !fogUrlOff;
  let fog: FogView | null = null;
  /** Enemy buildings already announced on the minimap ("Discovered"). */
  const discovered = new Set<number>();
  const difficulty = difficultyFromUrl(DIFF_NORMAL);
  /** The match being played: from the lobby's start (matchOptionsFrom). */
  let lastStart: StartInfo = startInfoFrom(urlLobby(location.search, difficulty, settings.playerName), seed);
  let plan: MatchPlan = matchOptionsFrom(lastStart, OFFLINE_SLOT);
  /** Stage 13: one AI per AI tribe (offline the client runs them all), with its wave phase last tick (for "The Owl Clan is coming"). */
  let rivalAIs: { tribe: number; ai: RivalAI; lastPhase: number }[] = [];
  /** Debug: ?autoplay=1 lets an AI play our tribe too (AI against AI, for testing and screenshots). */
  const autoplay = new URLSearchParams(location.search).get('autoplay') === '1';
  let selfAI: RivalAI | null = null;
  /** Floating damage numbers (debug: ?debug=damage, or the D key). */
  let damageNumbers = new URLSearchParams(location.search).get('debug') === 'damage';
  /** Game speed: 1x or 2x from the HUD (F); ?speed= sets any (a debug option). */
  let speed = speedFromUrl();

  /** Builds the world for a seed. With keepView, the camera and sun stay put (used by reset). */
  const newWorld = (s: number, keepView = false, given: MatchState | null = null) => {
    seed = s;
    const options = { ...plan.options, kinCount, fog: fogOn, comingSoon: new URLSearchParams(location.search).get('debug') === 'stages' };
    // Stage 13: online the LockstepClient built the match from the relay's start message.
    match = given ?? createMatch(seed, options);
    // Stage 13: every tribe drawn in its own colour (shaders, models, minimap, HUD).
    setTribePaletteFrom(match);
    rivalAIs = (given ? [] : plan.ais) // online the LockstepClient runs every AI tribe
      .filter((a) => a.tribe !== LOCAL_PLAYER && a.tribe < match.tribes.length)
      .map((a) => ({ tribe: a.tribe, ai: new RivalAI(a.tribe, { difficulty: a.difficulty }), lastPhase: 0 }));
    selfAI = autoplay && !given ? new RivalAI(LOCAL_PLAYER, { difficulty, attacks: match.tribes.length > 1 }) : null;
    attackAlertAt = -999;
    endShownFor = null;
    alerts?.clear();
    endScreen?.hide();
    entityView?.reset();
    spellFx?.clear();
    unitFx?.clear();
    vehicles?.reset(); // stage 11b
    if (selection) selection.selectedVehicle = -1;
    spells?.set(0);
    selection?.selected.clear();
    floats?.clear();
    labels?.clear();
    queue = new CommandQueue();
    checksum = checksumState(match);
    land = landPerMille(match.planet);
    if (view) {
      scene.remove(view.group);
      view.dispose();
    }
    view = new PlanetView(match.planet, terrainMat, waterMat);
    scene.add(view.group);
    fog?.texture.dispose();
    fog = new FogView(match.planet.n);
    // Stage 14a: land borders and trodden paths, drawn into the ground.
    if (!groundMarks || groundMarks.n !== match.planet.n) {
      groundMarks?.dispose();
      groundMarks = new GroundMarks(match.planet.n);
      groundMarks.attach();
    }
    troddenPaths = new TroddenPaths();
    pathsWait = 0;
    discovered.clear();
    fog.update(0, match, LOCAL_PLAYER, revealAll);
    if (entityView) { entityView.fog = fog; entityView.localTribe = LOCAL_PLAYER; }
    armyNear.clear();
    if (sculpt) sculpt.view = view;
    if (controls) controls.probe = view;
    if (keepView) return;
    // Start looking at our village.
    const landmark = villageDir(match, view, LOCAL_PLAYER);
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
  let spellFx: SpellFx | undefined;
  let unitFx: UnitFx | undefined;
  let vehicles: VehicleClient | undefined; // stage 11b
  let spells: SpellTool | undefined;
  let floats: FloatingText | undefined;
  let labels: LodgeLabels | undefined;
  let alerts: Alerts | undefined;
  let endScreen: EndScreen | undefined;
  /** Seconds (page time) of the last "under attack" alert. */
  let attackAlertAt = -999;
  let attackCheckAt = -999;
  /** Stage 13 (online): enemy armies seen near our home, by tribe (for "The Owl Clan is coming"), and when each was last announced. */
  const armyNear = new Map<number, number>();
  let armyCheckAt = -999;
  /** The match whose end screen is up (or queued). */
  let endShownFor: MatchState | null = null;
  newWorld(seed);
  controls = new GlobeCamera(camera, renderer.domElement, view!);
  {
    controls.lookAtDirection(villageDir(match!, view!));
    controls.dist = 200;
    controls.targetDist = START_DIST;
  }

  let spaceHeld = false;
  sculpt = new SculptTool(renderer.domElement, camera, view!, LOCAL_PLAYER, () => spaceHeld);
  // The left button selects (camera mode) or sculpts (tool mode); Space+drag spins in both.
  controls.leftDragRotates = () => spaceHeld;
  // Stage 14a: Shift+wheel turns the build ghost instead of zooming (set once the build tool exists).
  scene.add(sculpt.ring);
  const dust = new FxDust(); // stage 11: the old puffs, drawn by the effects engine
  scene.add(dust.points);

  // Stage 11c (relief): built before EntityView, while the packed atlas still has its pixels (for the fallback depth).
  const relief = new ReliefView(packed, atlas);
  const life = new BuildingLife();
  // Stage 11d: the unit depth texture also needs the atlas's pixels (the fallback depth).
  const unitDepth = buildUnitDepth(packed, atlas);
  const unitRelief = new UnitRelief(packed.texture, unitDepth);
  entityView = new EntityView(packed, match!.planet.n, anims);
  entityView.fog = fog;
  scene.add(entityView.sprites.mesh, entityView.silhouettes.mesh, entityView.decals.mesh);
  entityView.relief = relief; // stage 11c (relief)
  relief.setStage11Depth(packed.depthMap, entityView.cell * FOOT_DEPTH_BIAS_CELLS, entityView.cell * BUILDING_DEPTH_BIAS_CELLS);
  scene.add(...relief.meshes, life.contact.mesh);
  // Stage 11d: unit frames added to the sprite batch go to the relief units while Unit relief is on.
  scene.add(...unitRelief.meshes);
  entityView.sprites.divert = unitRelief.divert;
  unitRelief.setFootBias(entityView.cell * FOOT_DEPTH_BIAS_CELLS);
  unitReliefSwitch.fromUrl(location.search);
  unitRelief.on = unitReliefSwitch.get();
  unitReliefSwitch.onChange((on) => { unitRelief.on = on; });
  const sunShadow = new SunShadow();
  // 11h(H): every building is its model (model/lodgeView.ts); the atlas loads before the first frame.
  const modelView = new ModelBuildingView();
  setModelBuildings(modelView);
  scene.add(modelView.group, modelView.ghost.group);
  entityView.sunShadowOn = () => sunShadow.on;
  if (new URLSearchParams(location.search).get('lowdetail') === '0') modelView.lowDetail = false;
  await modelView.load();
  // The Build menu's and building panel's portraits: each model rendered small, once, into an atlas.
  setBuildingPortraits(renderBuildingPortraits(renderer, modelView));
  setVehiclePortraits(renderBuildingPortraits(renderer, modelView, VEHICLE_MODEL_IDS)); // 14a: the canoe's and balloon's, for their panel
  const issue = (cmd: CommandPayload) => {
    // Stage 7: once the match is over, no more orders (the world keeps animating).
    if (matchOver(match)) return;
    // Stage 13: online every order goes to the relay and lands with a turn (the feedback is already local).
    if (net) {
      const lc = net.lc;
      if (lc && !lc.sendCommand(cmd)) build.showNote(noOrdersWhy(lc));
      return;
    }
    queue.push({ ...cmd, tick: match.tick + INPUT_DELAY, player: LOCAL_PLAYER } as Command);
  };
  /** Why an online order went nowhere. */
  const noOrdersWhy = (lc: LockstepClient): string =>
    lc.myTribe < 0 ? 'You are watching this match' : lc.desync ? 'The match has stopped' : lc.paused ? 'The match is paused'
      : lc.replaying ? (rejoining ? 'Still rejoining…' : 'Catching up…') : lc.myStatus === 'ai' ? 'The AI has your tribe until you catch up'
        : match.tribes[lc.myTribe]?.defeated !== undefined && match.tribes[lc.myTribe]!.defeated >= 0 ? 'Your tribe is gone: you are watching' : 'Orders are off';
  selection = new SelectionControl(
    renderer.domElement, camera,
    () => ({ match, view, entities: entityView! }),
    LOCAL_PLAYER,
    () => sculpt!.tool === null && !build?.active && !spells?.active && !spaceHeld,
    issue,
  );
  scene.add(selection.pathLines);
  floats = new FloatingText(document.body);
  // Created after selection, so a right-click that closes the tool isn't also a move order.
  const build: BuildTool = new BuildTool(renderer.domElement, camera, () => ({ match, view }), issue, () => spaceHeld);
  scene.add(build.footprint);
  scene.add(build.marks); // stage 14a: the ghost's cells and the mouse mark
  // The spell tool: also after selection, so its clicks aren't selections or orders.
  spells = new SpellTool(
    renderer.domElement, () => ({ match, view, entities: entityView! }),
    (x, y) => selection!.groundAt(x, y), issue, () => spaceHeld,
  );
  scene.add(spells.ring, spells.line);
  spellFx = new SpellFx(() => ({ match, view, entities: entityView! }), dust, floats, camera);
  scene.add(spellFx.show.group);
  composer.insertPass(spellFx.fx.stage.pass, 1); // stage 11 fx: heat haze and shockwaves (High)
  // 11g(G): the model outline, straight after the RenderPass (it reads that pass's depth), before the haze and bloom.
  // It runs only while a Modelled Lodge is in view; the composer's targets get a depth texture the first time.
  const outline = new ModelOutlinePass(scene, camera, modelWorldPerStep(entityView.cell));
  MODEL_UNIFORMS.uSeaR.value = PLANET_RADIUS; // 14a: no model outline under the sea (a canoe's keel, a sinking hull)
  outline.root = modelView.group;
  outline.sceneDepth = true;
  outline.enabled = false;
  composer.insertPass(outline, 1);
  let outlineDepth = false;
  const outlineOn = (on: boolean) => {
    if (on && !outlineDepth) {
      outlineDepth = true;
      for (const rt of [composer.renderTarget1, composer.renderTarget2]) {
        rt.dispose();
        rt.depthTexture = new THREE.DepthTexture(Math.max(1, rt.width), Math.max(1, rt.height));
      }
    }
    outline.enabled = on;
  };
  unitFx = new UnitFx(() => ({ match, view, entities: entityView! }), spellFx, dust, floats);
  // Stage 11b: canoes and balloons (vehicleUi.ts glues vehicleView, vehicleFx and the passenger panel).
  vehicles = new VehicleClient({
    atlas: packed, anims, entities: entityView, fx: spellFx.fx, issue,
    note: (t) => build.showNote(t), localTribe: LOCAL_PLAYER,
  });
  selection.note = (t) => build.showNote(t);
  const buildingFx = new BuildingFx(dust, spellFx.glow);
  scene.add(spellFx.glow.points);
  const closeOthers = (keep: 'sculpt' | 'build' | 'spell') => {
    if (keep !== 'sculpt' && sculpt!.tool) sculpt!.setTool(null);
    if (keep !== 'build' && build.active) build.set(null);
    if (keep !== 'spell' && spells!.active) spells!.set(0);
  };
  sculpt.onChange(() => { if (sculpt!.tool) closeOthers('sculpt'); });
  spells.onChange(() => { if (spells!.active) closeOthers('spell'); });
  /** The local tribe's Spiritcaller, if she is about. */
  const caller = (): Kin | null => {
    const t = match.tribes[LOCAL_PLAYER];
    const e = t ? match.entities.byId.get(t.caller) : undefined;
    return e && e.kind === KIND_KIN ? e : null;
  };
  /** H: glide the camera home (our village). */
  const goHome = () => controls!.flyTo(villageDir(match, view, LOCAL_PLAYER));
  /** C or the portrait: select her and glide the camera to her. */
  const focusCaller = () => {
    const c = caller();
    if (!c) return;
    if (isActive(c)) {
      selection!.selected.clear();
      selection!.selected.add(c.id);
    }
    controls!.flyTo(entityView!.dirOf(match, c, 1, new THREE.Vector3()));
  };
  /** Stage 10, comma: select the next idle Kin (round the tribe in turn) and fly to it. */
  let idleCursor = -1;
  const nextIdleKin = () => {
    const idle = match.entities.list.filter((e): e is Kin => e.kind === KIND_KIN && e.role === ROLE_KIN && e.tribe === LOCAL_PLAYER &&
      isActive(e) && e.state === KIN_IDLE && e.job === JOB_NONE);
    if (idle.length === 0) { build.showNote('No idle Kin'); return; }
    const k = idle.find((e) => e.id > idleCursor) ?? idle[0]!;
    idleCursor = k.id;
    selection!.selected.clear();
    selection!.selected.add(k.id);
    selection!.selectedLodge = -1;
    controls!.flyTo(entityView!.dirOf(match, k, 1, new THREE.Vector3()));
  };
  /** Stage 10, full stop: select our warriors on screen (Shift: all of them). */
  const selectWarriors = (all: boolean) => {
    const warrior = (id: number) => {
      const e = match.entities.byId.get(id);
      return !!e && e.kind === KIND_KIN && e.tribe === LOCAL_PLAYER && e.role >= ROLE_SPEAR && isActive(e) && e.state !== KIN_HOME;
    };
    const ids = all
      ? match.entities.list.filter((e) => warrior(e.id)).map((e) => e.id)
      : entityView!.screen.filter((sp) => sp.kind === KIND_KIN && warrior(sp.id)).map((sp) => sp.id);
    if (ids.length === 0) { build.showNote(all ? 'No warriors' : 'No warriors on screen'); return; }
    selection!.selected.clear();
    selection!.selectedLodge = -1;
    for (const id of ids) selection!.selected.add(id);
  };
  /** Stage 10 orders: Patrol (Z), Stand ground (S), Guard the Spiritcaller (X). */
  const armPatrol = () => {
    const picking = !selection!.patrolPoints;
    const ok = selection!.armPatrol();
    if (picking && ok) build.showNote('Patrol: click two or more points, then Enter (Esc cancels)');
    else if (picking) build.showNote('Select units to patrol');
  };
  const toggleStand = () => {
    const on = selection!.toggleStand();
    if (on !== null) build.showNote(on ? 'Stand ground: they hold their place' : 'Stand ground off');
  };
  const guardCaller = () => {
    if (selection!.guardCaller()) build.showNote('Guarding the Spiritcaller');
    else build.showNote('Select warriors to guard the Spiritcaller');
  };
  const pickSpell = (spell: number) => {
    build.set(null);
    sculpt!.setTool(null);
    spells!.toggle(spell);
  };
  /** Pray: the selected Kin and (stage 9c) warriors, or if none are selected, every idle Kin. */
  const pray = () => {
    let units = [...selection!.selected].filter((id) => {
      const e = match.entities.byId.get(id);
      return e && e.kind === KIND_KIN && canPray(e);
    });
    if (units.length === 0) {
      units = match.entities.list.filter((e) => e.kind === KIND_KIN && e.role === ROLE_KIN && e.tribe === LOCAL_PLAYER &&
        (e.state === KIN_IDLE || (e.state === KIN_MOVING && e.job === JOB_NONE))).map((e) => e.id);
    }
    if (units.length > 0) issue({ type: 'Pray', units });
  };
  const spiritHud = new SpiritHud(document.body, { focus: focusCaller, pray });
  const spellBar = new SpellBar(document.body, pickSpell, (spell, on) => issue({ type: 'SetCharging', spell: SPELLS[spell]!.id, on }));
  const unitBars = new UnitBarsOverlay(document.body);
  const debugPage = new URLSearchParams(location.search).get('debug');
  const scaleDebug = debugPage === 'scale' ? new ScaleDebug(document.body) : null;
  const animsDebug = debugPage === 'anims' ? new AnimsDebug(document.body) : null;
  const fxDebug = debugPage === 'fx' ? new FxDebug(document.body, buildingFx) : null;
  // Stage 11b: fake canoes and balloons on the anims page (all) and the fx page (from its panel).
  const vehicleDebug = animsDebug || fxDebug ? new VehicleDebug(vehicles.view) : null;
  if (vehicleDebug && animsDebug) {
    vehicleDebug.play(match!, VEHICLE_SCENES);
    vehicleDebug.addPanel(document.body, () => ({ match, view: view! }), (d) => { controls!.lookAtDirection(d); controls!.targetDist = 24; });
  }
  if (fxDebug) {
    const trees = match!.entities.list.filter((e) => e.kind === KIND_TREE)
      .map((e) => positionDir(match!.planet.n, e.face, e.x, e.y, new THREE.Vector3()));
    controls.lookAtDirection(fxDebug.place(villageDir(match!, view!), view!, entityView.cell, trees));
    controls.targetDist = 30;
  }
  if (animsDebug) {
    animsDebug.attachRelief(packed, unitDepth, () => ({ amount: unitRelief.amount, lightMix: unitRelief.lightMix })); // stage 11d
    const trees = match!.entities.list.filter((e) => e.kind === KIND_TREE)
      .map((e) => positionDir(match!.planet.n, e.face, e.x, e.y, new THREE.Vector3()));
    controls.lookAtDirection(animsDebug.place(villageDir(match!, view!), view!, entityView.cell, trees));
    controls.targetDist = 27;
  }
  // Stage 11c (relief): ?debug=perf3d, 60 buildings and 400 trees on a paused world, in &quality= (11h: &lowdetail=0).
  const perf3d = debugPage === 'perf3d' ? { caption: new PerfCaption(document.body), scene: buildPerfScene(match!) } : null;
  if (perf3d) {
    view!.markChanged(Array.from({ length: match!.planet.heights.length }, (_, k) => k));
    controls.lookAtDirection(perf3d.scene.centre);
    controls.dist = controls.targetDist = PERF_SCENE.cameraDist;
  }
  // Stage 11d: ?debug=unitrelief (a Lodge and every role, close up) and ?debug=perfunits (a 300-unit battle), paused.
  const unitScene = debugPage === 'unitrelief' ? buildUnitCloseup(match!) : null;
  const perfUnits = debugPage === 'perfunits' ? { caption: new PerfCaption(document.body), ...buildUnitBattle(match!) } : null;
  if (unitScene || perfUnits) {
    view!.markChanged(Array.from({ length: match!.planet.heights.length }, (_, k) => k));
    controls.lookAtDirection((unitScene ?? perfUnits)!.centre);
    controls.dist = controls.targetDist = unitScene ? 12 : PERF_UNITS.cameraDist;
    if (unitScene) hideShades(match!, unitScene.units);
  }
  if (scaleDebug) {
    controls.lookAtDirection(scaleDebug.place(villageDir(match!, view!), view!, entityView.cell));
    controls.targetDist = 17;
  }

  labels = new LodgeLabels(document.body);
  // Stage 7: the match flow (title, pause, end screen, alerts, speed).
  alerts = new Alerts(document.body, (t) => controls!.flyTo(t as THREE.Vector3));
  const raiseAlert = (text: string, at: THREE.Vector3) => {
    alerts!.show(text, at.clone(), (performance.now() - startTime) / 1000);
    minimap.ping(at);
  };
  /** "Your village is under attack": enemy warriors within ATTACK_ALERT_CELLS of any of our buildings. */
  const checkUnderAttack = (nowS: number) => {
    if (match.tribes.length < 2 || matchOver(match) || nowS - attackAlertAt < ATTACK_ALERT_EVERY_S) return;
    // Twice a second is plenty.
    if (nowS - attackCheckAt < 0.5) return;
    attackCheckAt = nowS;
    const n = match.planet.n;
    // A face spans a quarter turn in n - 1 steps.
    const reach = Math.cos((ATTACK_ALERT_CELLS * Math.PI) / (2 * (n - 1)));
    const ours: THREE.Vector3[] = [];
    for (const e of match.entities.list) {
      if ((e.kind === KIND_LODGE && !e.wreck || e.kind === KIND_CIRCLE) && e.tribe === LOCAL_PLAYER) {
        ours.push(positionDir(n, e.face, e.x, e.y, new THREE.Vector3()));
      }
    }
    const d = new THREE.Vector3();
    for (const e of match.entities.list) {
      if (e.kind !== KIND_KIN || e.tribe === LOCAL_PLAYER || e.role < ROLE_SPEAR || e.role === ROLE_WANDERER || !isActive(e)) continue;
      positionDir(n, e.face, e.x, e.y, d);
      if (ours.some((o) => o.dot(d) > reach)) {
        attackAlertAt = nowS;
        // Stage 13: with several enemies, say which one.
        raiseAlert(match.tribes.length > 2 ? `The ${clanName(match, e.tribe)} is attacking your village` : 'Your village is under attack', d.clone());
        return;
      }
    }
  };
  endScreen = new EndScreen(document.body, {
    // A new world, the same tribes (stage 13: online, Back to lobby brings the whole group back for a rematch).
    again: () => { if (net) backToLobby(); else startMatch({ ...lastStart, seed: randomSeed() }); },
    menu: () => toMenu(),
  });
  const pauseMenu = new PauseMenu(document.body, {
    resume: () => togglePause(),
    restart: () => { pauseMenu.hide(); newWorld(seed); },
    menu: () => { pauseMenu.hide(); toMenu(); },
  });
  const togglePause = () => {
    if (title.visible || endScreen!.visible) return;
    const lc = net?.lc;
    if (lc) {
      // Stage 13: online the menu asks the relay to pause (3 a match, 60 s each); closing it asks to resume.
      if (pauseMenu.visible) {
        pauseMenu.hide();
        if (lc.paused) lc.requestResume();
      } else {
        if (!lc.paused) lc.requestPause();
        closeOthers('sculpt');
        sculpt!.setTool(null);
        pauseMenu.show();
      }
      return;
    }
    if (pauseMenu.visible) pauseMenu.hide();
    else {
      closeOthers('sculpt');
      sculpt!.setTool(null);
      pauseMenu.show();
    }
  };
  const toggleSpeed = () => {
    if (net?.lc) { build.showNote('Online the game speed is set in the lobby'); return; }
    speed = speed >= 2 ? 1 : 2;
  };
  const matchControls = new MatchControls(document.body, { pause: togglePause, speed: toggleSpeed });
  /** Starts a match: from the lobby's start (stage 13; offline the client makes it, online the relay sends it). */
  const startMatch = (start: StartInfo) => {
    if (net) leaveOnline();
    lastStart = start;
    plan = matchOptionsFrom(start, OFFLINE_SLOT);
    setLocal(0);
    lobbyScreen.shown(false);
    title.showMain();
    title.hide();
    endScreen!.hide();
    controls!.keySpin.set(0, 0);
    fogOn = !fogUrlOff && !plan.reveal;
    speed = plan.speed;
    setUrlSeed(plan.seed);
    newWorld(plan.seed);
    groups.clear();
  };
  /** Back to the title screen: the planet turns behind it. */
  const toMenu = () => {
    if (net) leaveOnline();
    endScreen!.hide();
    pauseMenu.hide();
    alerts!.clear();
    title.showMain();
    selection!.selected.clear();
    closeOthers('sculpt');
    sculpt!.setTool(null);
    controls!.targetDist = TITLE_DIST;
    title.show([renderer.domElement]);
  };
  // Stage 13: the lobby screen, shown in the title's overlay: single player
  // (OfflineLobby) or online (the relay's lobby through OnlineSession).
  let lobby: OfflineLobby | null = null;
  /** Whoever carries out the lobby screen's intents now. */
  const ctl = (): LobbyIntents | null => lobby ?? net?.session.lobby ?? null;
  const intents: LobbyIntents = {
    setSlot: (slot, kind, ai) => ctl()?.setSlot(slot, kind, ai),
    kick: (slot) => ctl()?.kick(slot),
    colour: (c, slot) => ctl()?.colour(c, slot),
    ready: (on) => ctl()?.ready(on),
    settings: (st) => ctl()?.settings(st),
    chat: (text) => ctl()?.chat(text),
    start: () => ctl()?.start(),
    leave: () => leaveLobby(),
    name: (n) => ctl()?.name(n),
  };
  const lobbyScreen = new LobbyScreen({
    intents, onBack: () => intents.leave(),
    invite: (code) => inviteLink(location.origin, import.meta.env.BASE_URL ?? '/', code),
  });
  /** Remembers the single-player lobby (its AI slots and settings) for next time. */
  const rememberLobby = (v: LobbyView) => {
    const st = loadSettings();
    st.ais = v.slots.slice(1).map((sl) => (sl.kind === 'ai' ? sl.ai : -1));
    st.seed = v.settings.seed;
    st.reveal = v.settings.reveal;
    st.speed = v.settings.speed;
    saveSettings(st);
  };
  const openSinglePlayer = () => {
    const st = loadSettings();
    lobby = new OfflineLobby({
      name: settings.playerName,
      colour: settings.colour,
      ais: st.ais.filter((a) => a >= 0),
      settings: { seed: st.seed, reveal: st.reveal, speed: st.speed },
      onChange: (v) => { lobbyScreen.render(v, OFFLINE_SLOT); if (v.phase === 'lobby') rememberLobby(v); },
      onCountdown: (n) => lobbyScreen.countdown(n),
      onStart: (start) => { lobbyScreen.countdown(0); lobby = null; startMatch(start); },
      onLeave: () => { lobby = null; lobbyScreen.shown(false); title.showMain(); },
      onRemember: (name, colour) => settings.set({ playerName: name, colour }),
    });
    lobbyScreen.setMode(false);
    lobbyScreen.render(lobby.lobby, OFFLINE_SLOT);
    title.showLobby(lobbyScreen.el, (e) => lobbyScreen.key(e));
    lobbyScreen.shown(true);
  };

  // ---- Stage 13: online play ----
  /** Pages that write into the match (debug scenes) can't play online. */
  const debugWrites = !!(fxDebug || animsDebug || scaleDebug || perf3d || unitScene || perfUnits || vehicleDebug || autoplay);
  /** "This tab is in an online lobby or match" (a refresh rejoins it; a new tab doesn't). */
  const markTab = (code: string | null) => {
    try { if (code) sessionStorage.setItem(ONLINE_TAB_KEY, code); else sessionStorage.removeItem(ONLINE_TAB_KEY); } catch { /* blocked */ }
  };
  const tabCode = (): string | null => { try { return sessionStorage.getItem(ONLINE_TAB_KEY); } catch { return null; } };
  const NAMED_KEY = 'spiritlands.named';
  const named = (): boolean => { try { return localStorage.getItem(NAMED_KEY) === '1'; } catch { return false; } };
  const rememberName = (name: string) => {
    settings.set({ playerName: name });
    try { localStorage.setItem(NAMED_KEY, '1'); } catch { /* blocked */ }
  };
  /** Drops ?join= from the address once we leave (so a refresh doesn't join again). */
  const clearJoinUrl = () => {
    const url = new URL(location.href);
    if (!url.searchParams.has('join')) return;
    url.searchParams.delete('join');
    history.replaceState(null, '', url);
  };
  const playPanel = new PlayOnlinePanel({
    create: (name) => {
      const url = relayUrl();
      if (!url) { playPanel.message(NO_RELAY_MESSAGE); return; }
      rememberName(name);
      playPanel.setBusy(true, 'Making a lobby…');
      createLobby(url).then((code) => joinLobby(code, name, false)).catch((err: unknown) => {
        playPanel.setBusy(false);
        playPanel.message(err instanceof Error ? err.message : String(err));
      });
    },
    join: (name, code) => { rememberName(name); joinLobby(code, name, false); },
    watch: (name, code) => { rememberName(name); joinLobby(code, name, true); },
    back: () => { leaveOnline(); title.showMain(); },
  });
  const showPlayPanel = (o: { code?: string; message?: string; focusName?: boolean; watch?: boolean } = {}) => {
    if (!title.visible) title.show([renderer.domElement]);
    lobbyScreen.shown(false);
    playPanel.show({ name: settings.playerName, code: o.code, message: o.message, focusName: o.focusName });
    if (o.watch) playPanel.message(o.message ?? '', true);
    title.showLobby(playPanel.el, (e) => playPanel.key(e));
  };
  const openOnline = () => {
    if (!relayUrl()) { title.message(NO_RELAY_MESSAGE); return; }
    if (debugWrites) { title.message('Online play is off on debug pages'); return; }
    lobby = null;
    showPlayPanel({ focusName: !named() });
  };
  /** The lobby screen in online mode (the relay's view). */
  const showOnlineLobby = (v: LobbyView, slot: number) => {
    if (!title.visible) title.show([renderer.domElement]);
    if (!title.showing(lobbyScreen.el)) {
      title.showLobby(lobbyScreen.el, (e) => lobbyScreen.key(e));
      lobbyScreen.shown(true);
    }
    if (v.phase === 'lobby') lobbyScreen.countdown(0);
    lobbyScreen.render(v, slot, slot < 0 ? 'You are watching this lobby' : '');
  };
  /** Connects to a lobby (create, join, watch, an invite link, a rejoin). */
  const joinLobby = (code: string, name: string, watch: boolean) => {
    const url = relayUrl();
    if (!url) { title.message(NO_RELAY_MESSAGE); return; }
    if (net) leaveOnline();
    lobby = null;
    lobbyScreen.setMode(true); // (clears the chat: the relay sends the lobby's last lines on joining)
    playPanel.setBusy(true, watch ? 'Joining as a watcher…' : 'Connecting…');
    const session: OnlineSession = new OnlineSession({
      url, code, name, colour: settings.colour, watch,
      hooks: {
        lobby: (v, slot) => { markTab(session.code); showOnlineLobby(v, slot); },
        countdown: (n) => lobbyScreen.countdown(n),
        chat: (who, colour, text) => {
          if (net?.lc) matchChat.add((performance.now() - startTime) / 1000, text, who, TRIBE_COLOURS[colour]?.css ?? '');
          else lobbyScreen.addChat(who, colour, text);
        },
        makeClient: (start, slot, send) => {
          let t0 = 0;
          const lc: LockstepClient = new LockstepClient({
            start, slot, send,
            onBeforeStep: (m) => {
              t0 = performance.now();
              if (!lc.replaying || lc.behindTicks <= 2) beforeTick();
              // The brush paints while held: one command a tick (every other tick at 2x, for the relay's rate).
              if (!lc.replaying && lc.canCommand && !matchOver(m) && (lc.tickRate <= 10 || m.tick % 2 === 0)) {
                sculpt!.issueCommands(m.tick, { push: (c) => { lc.sendCommand(c); } });
              }
            },
            onStep: (m) => {
              tickMs += (performance.now() - t0 - tickMs) * 0.2;
              if (DEBUG_DESYNC_AT >= 0 && m.tick === DEBUG_DESYNC_AT) debugDesync(m);
              afterTick(lc.turns[m.tick - 1] ?? [], lc.replaying && lc.behindTicks > 2);
            },
          });
          return lc;
        },
        matchStarted: (lc, fresh) => { markTab(session.code); if (fresh) startOnlineMatch(lc); else netBanner.set(''); },
        backToLobby: (v, slot) => { endOnlineMatch(); showOnlineLobby(v, slot); },
        relay: (msg) => onRelay(msg),
        refused: (reason, text) => {
          if (net?.session !== session) return;
          const inMatch = !!net.lc;
          net = null;
          markTab(null);
          if (inMatch) { endOnlineMatch(); toMenu(); }
          showPlayPanel({ code, message: text, watch: offersWatch(reason) });
        },
        lost: (text, retrying) => {
          if (net?.session !== session) return;
          if (retrying) { if (net.lc) netBanner.set(text, 'lost'); else lobbyScreen.render(session.view ?? lobbyView([], { seed: '', reveal: false, speed: 1 }), session.slot, text); return; }
          const inMatch = !!net.lc;
          net = null;
          markTab(null);
          if (inMatch) netBanner.set(`${text}`, 'lost', { label: 'Main menu', on: () => { netBanner.set(''); endOnlineMatch(); toMenu(); } });
          else showPlayPanel({ code, message: text });
        },
        reconnected: () => netBanner.set(''),
      },
    });
    net = { session, lc: null };
    session.connect();
  };
  /** Leaves the online lobby or match (the relay hears `leave` / `leaveMatch`). */
  const leaveOnline = () => {
    const n = net;
    if (!n) return;
    net = null;
    n.session.leave();
    markTab(null);
    clearJoinUrl();
    endOnlineMatch();
  };
  const leaveLobby = () => {
    if (lobby) { lobby.leave(); return; }
    leaveOnline();
    lobbyScreen.shown(false);
    showPlayPanel();
  };
  const title = new TitleScreen(document.body, { single: openSinglePlayer, online: openOnline });
  if (showTitle) {
    controls.targetDist = TITLE_DIST;
    // After the rest of the HUD is built (below), so it is hidden too.
    queueMicrotask(() => title.show([renderer.domElement]));
  }

  // ---- Stage 13: the online match on this screen ----
  const playersPanel = new PlayersPanel();
  const netBanner = new NetBanner();
  const rejoinOverlay = new RejoinOverlay();
  const matchChat = new MatchChat();
  matchChat.onSend = (text) => { net?.session.send({ t: 'chat', text }); };
  /** The relay's last `players` view (for the pings). */
  let lastPlayers: PlayerView[] = [];
  let desyncShown = false;
  /** Set when a match (re)starts here: its first fast replay is a rejoin, shown as "Rejoining… 64%".
   *  A later replay is only a lag catch-up: the world keeps being drawn, under the "Catching up" banner. */
  let rejoining = false;
  let catchUpDrawAt = -1e9;
  let report: { builder: ReportBuilder; name: string } | null = null;
  /** Our tribe: who we command and see the world as (selection, brush, effects, fog, HUD). */
  const setLocal = (t: number) => {
    LOCAL_PLAYER = t;
    setLocalTribe(t);
    selection!.player = t;
    sculpt!.player = t;
    if (entityView) entityView.localTribe = t;
  };
  const tribeName = (lc: LockstepClient, t: number) => lc.start.tribes[t]?.name ?? '';
  const tribeColourOf = (lc: LockstepClient, t: number) => lc.start.tribes[t]?.colour ?? 0;
  /** The relay's `start`: the match the LockstepClient built becomes the world on screen. */
  const startOnlineMatch = (lc: LockstepClient) => {
    if (!net) return;
    net.lc = lc;
    lastStart = lc.start;
    plan = matchOptionsFrom(lc.start, net.session.slot);
    revealAll = lc.myTribe < 0;
    setLocal(viewTribeOf(lc.myTribe));
    lobbyScreen.countdown(0);
    lobbyScreen.shown(false);
    title.showMain();
    title.hide();
    endScreen!.hide();
    pauseMenu.hide();
    desyncScreen.hide();
    desyncShown = false;
    rejoining = true;
    report = null;
    controls!.keySpin.set(0, 0);
    fogOn = !lc.start.reveal;
    speed = lc.start.speed;
    newWorld(lc.start.seed, false, lc.match);
    groups.clear();
    pauseMenu.setOnline(true, () => { pauseMenu.hide(); toMenu(); }, 'Menu');
    endScreen!.setLabels('Back to lobby', 'Leave');
    playersPanel.show(true);
    matchChat.clear();
    matchChat.show(true);
    document.body.classList.toggle('net-watching', lc.myTribe < 0);
    if (lc.myTribe < 0) build.showNote('You are watching: the whole map is revealed');
    lc.markLoaded();
  };
  /** The online match's screens go (back to the lobby, or leaving). */
  const endOnlineMatch = () => {
    if (net) net.lc = null;
    endScreen!.hide();
    endScreen!.setLabels('Play again', 'Main menu');
    pauseMenu.hide();
    pauseMenu.setOnline(false);
    desyncScreen.hide();
    rejoinOverlay.hide();
    netBanner.set('');
    playersPanel.show(false);
    matchChat.show(false);
    document.body.classList.remove('net-watching');
    revealAll = false;
    report = null;
  };
  /** Back to lobby (after the end or a desync): the relay brings the whole group back. */
  const backToLobby = () => {
    if (!net) { toMenu(); return; }
    net.session.send({ t: 'backToLobby' });
    endScreen!.hide();
  };
  /** Relay messages in a match: notes, pauses, players. */
  const onRelay = (msg: RelayMessage) => {
    const lc = net?.lc;
    if (!lc) return;
    const nowS = (performance.now() - startTime) / 1000;
    if (msg.t === 'players') lastPlayers = msg.players;
    else if (msg.t === 'note') {
      matchChat.add(nowS, noteText(msg.what, tribeColourOf(lc, msg.tribe), tribeName(lc, msg.tribe)));
      if (msg.what === 'dropped' || msg.what === 'ai') sfxNote();
    } else if (msg.t === 'paused') {
      matchChat.add(nowS, msg.by >= 0 ? `${colourLabel(tribeColourOf(lc, msg.by))} paused the match` : 'The match is paused');
    } else if (msg.t === 'resumed') {
      matchChat.add(nowS, msg.by >= 0 ? `${colourLabel(tribeColourOf(lc, msg.by))} resumed the match` : 'The match goes on');
    }
  };
  const sfxNote = () => { /* the chat line is enough; alerts are for attacks */ };
  /** The players panel's rows. */
  const playerRows = (lc: LockstepClient): PlayerRow[] => lc.start.tribes.map((t, k) => {
    const pv = lastPlayers.find((p) => p.tribe === k);
    return {
      tribe: k, colour: t.colour, name: t.name, ai: t.ai, status: lc.status[k] ?? 'playing', ping: pv?.ping ?? -1,
      host: lc.hostTribe === k, you: lc.myTribe === k, defeated: (lc.match.tribes[k]?.defeated ?? -1) >= 0,
    };
  });
  /** Every frame of an online match: the banner, the rejoin progress, the desync screen, the players panel, chat. */
  const netFrame = (lc: LockstepClient, nowS: number) => {
    if (!lc.replaying) rejoining = false;
    if (rejoining) rejoinOverlay.show(lc.progress);
    else if (rejoinOverlay.visible) rejoinOverlay.hide();
    playersPanel.update(playerRows(lc));
    matchChat.update(nowS);
    // A defeated player watches on with the map revealed.
    if (!revealAll && lc.myTribe >= 0 && (lc.match.tribes[lc.myTribe]?.defeated ?? -1) >= 0) {
      revealAll = true;
      document.body.classList.add('net-watching');
    }
    if (lc.desync && !desyncShown) {
      desyncShown = true;
      pauseMenu.hide();
      endScreen!.hide();
      desyncScreen.show(desyncText(formatMatchTime(lc.desync.tick), lc.desync.tick, lc.desyncSections()));
    }
    if (report) {
      // The report re-simulates the match: a slice a frame, with progress.
      const done = report.builder.work(150);
      desyncScreen.saving(!done, report.builder.progress);
      if (done) {
        downloadText(report.name, JSON.stringify(report.builder.result()));
        desyncScreen.done(`Saved ${report.name}`);
        report = null;
      }
    }
    // The banner: a pause, our tribe in the AI's hands, catching up, watching.
    if (lc.desync) netBanner.set('');
    else if (lc.paused) {
      const by = lc.paused.by;
      const who = by >= 0 ? colourLabel(tribeColourOf(lc, by)) : 'The relay';
      const left = lc.myTribe >= 0 ? lc.paused.left[lc.myTribe] ?? 0 : -1;
      const small = `resumes by itself in ${clock(lc.pauseMsLeft())}${left >= 0 ? ` · you have ${left} pause${left === 1 ? '' : 's'} left` : ''}`;
      netBanner.set(`Paused by ${who}<small>${small}</small>`, 'pause',
        lc.myStatus === 'playing' ? { label: 'Resume', on: () => lc.requestResume() } : null);
    } else if (lc.myStatus === 'ai' && !lc.desync) {
      netBanner.set('AI in control of your tribe<small>until this game has caught up with the match</small>', 'ai');
    } else if (lc.catchingUp) {
      netBanner.set(`Catching up<small>${lc.behindTicks} turns behind</small>`, 'catch');
    } else if (revealAll && !matchOver(lc.match) && !lc.desync) {
      netBanner.set(lc.myTribe < 0 ? 'Watching<small>the whole map is revealed</small>' : 'Your tribe is gone<small>you are watching: the whole map is revealed</small>', 'watch');
    } else if (net?.session.conn.state === 'open') netBanner.set('');
  };
  /** A desync report: re-simulated in slices (netFrame), then downloaded. */
  const saveDesyncReport = () => {
    const lc = net?.lc;
    if (!lc || report) return;
    report = { builder: new ReportBuilder(reportSource(lc)), name: `spiritlands-desync-${net!.session.code}-${lc.desync?.tick ?? lc.tick}-t${lc.myTribe}.json` };
  };
  const downloadText = (name: string, text: string) => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
  };
  const desyncScreen = new DesyncScreen({
    save: () => saveDesyncReport(),
    lobby: () => backToLobby(),
    leave: () => toMenu(),
  });
  /**
   * Online alerts name the attacker from what we can see: an enemy tribe's
   * army (HOME_ARMY_MIN warriors or more, in sight) entering our home area.
   * Again for that tribe once its army has gone and HOME_ARMY_EVERY_S passed.
   */
  const checkArmies = (nowS: number) => {
    if (revealAll || matchOver(match) || nowS - armyCheckAt < 1) return;
    armyCheckAt = nowS;
    const home = match.tribes[LOCAL_PLAYER];
    if (!home) return;
    const n = match.planet.n;
    const h = view.dirOf(locOfNode(match, home.homeNode)).clone();
    const reach = Math.cos((HOME_ARMY_CELLS * Math.PI) / (2 * (n - 1)));
    const count = new Map<number, { k: number; at: THREE.Vector3 }>();
    const d = new THREE.Vector3();
    for (const e of match.entities.list) {
      if (e.kind !== KIND_KIN || e.tribe === LOCAL_PLAYER || e.role < ROLE_SPEAR || e.role === ROLE_WANDERER || !isActive(e)) continue;
      if (entityView!.known(match, e.node) < FOG_SEEN) continue;
      positionDir(n, e.face, e.x, e.y, d);
      if (d.dot(h) < reach) continue;
      const c = count.get(e.tribe) ?? { k: 0, at: d.clone() };
      c.k++;
      count.set(e.tribe, c);
    }
    for (const t of match.tribes) {
      if (t.id === LOCAL_PLAYER) continue;
      const c = count.get(t.id);
      const was = armyNear.get(t.id);
      if (c && c.k >= HOME_ARMY_MIN) {
        if (was === undefined || (was < 0 && nowS + was > HOME_ARMY_EVERY_S)) {
          armyNear.set(t.id, nowS);
          raiseAlert(`The ${clanName(match, t.id)} is coming`, c.at);
        }
      } else if (was !== undefined && was >= 0 && !c) armyNear.set(t.id, -nowS); // gone: remember when
    }
  };
  /** Dev only (?debug=desync): knock 7 hp off one of our Kin on this client alone, so the worlds drift apart. */
  const debugDesync = (m: MatchState) => {
    const k = m.entities.list.find((e) => e.kind === KIND_KIN && e.tribe === Math.max(0, LOCAL_PLAYER) && isActive(e));
    if (k && k.kind === KIND_KIN) k.hp -= 7;
    console.warn(`debug: desync made at tick ${m.tick}`);
  };
  // A page load: an invite link (?join=CODE), or a stored rejoin token
  // (refreshing mid-match rejoins at once; a token from another visit is offered on the title).
  {
    const saved = loadRejoin(localStorage);
    const joinCode = joinCodeFrom(location.search);
    const choice = rejoinChoice(saved, tabCode(), joinCode);
    if (relayUrl() && !debugWrites) {
      if (choice === 'auto' && saved) queueMicrotask(() => joinLobby(saved.code, settings.playerName, false));
      else if (joinCode) {
        if (named()) queueMicrotask(() => { showPlayPanel({ code: joinCode }); joinLobby(joinCode, settings.playerName, false); });
        else queueMicrotask(() => showPlayPanel({ code: joinCode, message: `Joining lobby ${joinCode}: type your name, then Join`, focusName: true }));
      } else if (choice === 'offer' && saved) {
        title.setRejoin(saved.code, () => joinLobby(saved.code, settings.playerName, false));
      }
    }
  }
  const trainPanel = new TrainPanel(document.body, issue);
  // Stage 8: control groups (Ctrl+1-9 / 1-9), their tabs, and the selection panel.
  const groups = new ControlGroups();
  const ownAlive = (id: number) => {
    const e = match.entities.byId.get(id);
    return !!e && e.kind === KIND_KIN && isActive(e) && e.tribe === LOCAL_PLAYER && e.state !== KIN_HOME;
  };
  const recallGroup = (n: number) => {
    const { ids, double } = groups.recall(n, performance.now(), ownAlive);
    if (ids.length === 0) return;
    selection!.selected.clear();
    selection!.selectedLodge = -1;
    for (const id of ids) selection!.selected.add(id);
    if (double) {
      const dirs = ids.map((id) => entityView!.dirOf(match, match.entities.byId.get(id)!, 1, new THREE.Vector3()));
      const c = groupCentre(dirs);
      if (c) controls!.flyTo(c);
    }
  };
  const saveGroup = (n: number) => {
    groups.save(n, [...selection!.selected].filter(ownAlive));
    build.showNote(`Group ${n}: ${groups.groups[n - 1]!.length} units`);
  };
  const groupTabs = new GroupTabs(document.body, (n, ctrl) => (ctrl ? saveGroup(n) : recallGroup(n)));
  const selPanel = new SelectionPanel(
    document.body,
    (role) => selection!.keepKind(role),
    () => issue({ type: 'ExitTower', units: [...selection!.selected] }),
    { patrol: () => armPatrol(), stand: () => toggleStand(), guard: () => guardCaller() },
  );
  const mouse = { x: 0, y: 0 };
  window.addEventListener('pointermove', (e) => { mouse.x = e.clientX; mouse.y = e.clientY; });

  const hud = new DebugHud(document.body);
  hud.unitAmount = { get: () => unitRelief.amount, set: (v: number) => { unitRelief.amount = v; } }; // stage 11d
  // The scale page shows only the row of things being compared.
  if (scaleDebug || animsDebug || fxDebug) hud.el.style.display = 'none';
  const tribeHud = new TribeHud(document.body);
  const rivalHud = new RivalHud(document.body);
  const minimap = new Minimap(document.body, (d) => controls!.flyTo(d));
  /** Bumped when the land changes, so the minimap re-samples it. */
  let landVersion = 0;
  build.comingSoon = debugPage === 'stages';
  controls!.wheelBlocked = (e) => build.wheelTurns(e);
  createToolbar(document.body, sculpt, build);
  if (animsDebug) {
    // The showcase fills the screen: no tool bar or Spiritcaller panel over it.
    for (const el of document.querySelectorAll<HTMLElement>('.tb')) el.style.display = 'none';
    spiritHud.hide();
    spellBar.hide();
  }
  const arrows = new Set<string>();
  const syncArrows = () => {
    controls!.keySpin.set(
      (arrows.has('ArrowRight') ? 1 : 0) - (arrows.has('ArrowLeft') ? 1 : 0),
      (arrows.has('ArrowUp') ? 1 : 0) - (arrows.has('ArrowDown') ? 1 : 0),
    );
  };

  window.addEventListener('keydown', (e) => {
    if (e.target instanceof HTMLInputElement) return;
    // Menus up: only P / Esc (close the pause menu) get through.
    if (title.visible || endScreen!.visible) return;
    if (pauseMenu.visible) {
      if (e.key === 'm' || e.key === 'M' || e.key === 'Escape') togglePause();
      return;
    }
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
      case '1': case '2': case '3': case '4': case '5': case '6': case '7': case '8': case '9': {
        // While building, 1-9 pick the building type; with a sculpt tool, 1-3
        // switch tools; otherwise (stage 8) Ctrl+number saves a control group
        // and the number selects it (twice: the camera flies there).
        const k = Number(e.key) - 1;
        if (build.active) {
          const t = BUILDING_TYPES[k];
          if (t) build.set(t.name);
        } else if (sculpt!.tool && k < 3 && !e.ctrlKey) {
          sculpt!.setTool((['raise', 'lower', 'flatten'] as const)[k]!);
        } else if (e.ctrlKey || e.metaKey) {
          e.preventDefault();
          saveGroup(k + 1);
        } else {
          recallGroup(k + 1);
        }
        break;
      }
      case 'Tab':
        // Stage 8: the selection panel's highlight moves to the next kind.
        e.preventDefault();
        selPanel.cycle(match, selection!.selected, e.shiftKey);
        break;
      case 'Enter':
        // Stage 10: Enter sends a patrol being picked; otherwise it keeps just
        // the highlighted kind, for orders to it alone. Stage 13: online, Enter opens the chat line.
        if (selection!.patrolPoints) {
          if (!selection!.finishPatrol()) build.showNote('A patrol needs two or more points');
        } else if (net?.lc) {
          e.preventDefault();
          matchChat.open();
        } else if (selPanel.focus >= 0) selection!.keepKind(selPanel.focus);
        break;
      case 'x': case 'X': guardCaller(); break;
      case 'z': case 'Z': armPatrol(); break;
      case 's': case 'S': toggleStand(); break;
      case 'b': case 'B':
        sculpt!.setTool(null);
        spells!.set(0);
        build.toggle();
        break;
      // Stage 9: the spell bar's keys, Q to P in book order; stage 12: Shift+Q to
      // Shift+Y for spells 11 to 16 (the planet reset moved to F9); Ctrl with a
      // spell's key switches its charging.
      case 'q': case 'Q': case 'w': case 'W': case 'e': case 'E': case 't': case 'T': case 'y': case 'Y':
      case 'u': case 'U': case 'i': case 'I': case 'o': case 'O': case 'p': case 'P': case 'r': case 'R': {
        if (!e.shiftKey && (e.key === 'u' || e.key === 'U') && vehicles!.unloadKey()) break; // stage 11b: U unloads a selected vehicle
        const sp = spellForKey(e.key, e.shiftKey);
        if (sp === undefined) break;
        if (e.ctrlKey || e.metaKey) {
          e.preventDefault();
          spellBar.toggleCharging(sp);
        } else if (spells!.spell === sp) pickSpell(sp); // the same key again cancels
        else spellBar.tryPick(sp); // stage 12: no charge, no targeting (the button shakes and says why)
        break;
      }
      case 'F9':
        // Stage 12: the planet reset (was Shift+R). Stage 13: not online (it would write into the match).
        e.preventDefault();
        if (!net?.lc) newWorld(seed, true);
        break;
      case ',': nextIdleKin(); break;
      case '.': case '>': selectWarriors(e.shiftKey); break;
      case 'h': case 'H': goHome(); break;
      case 'c': case 'C': focusCaller(); break;
      case 'f': case 'F': toggleSpeed(); break;
      case 'g': case 'G': applyQuality(quality === 'high' ? 'low' : 'high'); break;
      case 'Escape':
        if (selection!.patrolPoints) selection!.patrolPoints = null;
        else if (spells!.active) spells!.set(0);
        else if (build.active) build.set(null);
        else if (sculpt!.tool) sculpt!.setTool(null);
        else if (selection!.attackMode) selection!.attackMode = false;
        else { selection!.selected.clear(); selection!.selectedLodge = -1; selection!.selectedVehicle = -1; }
        break;
      case 'a': case 'A':
        // ?debug=anims: the selected units play their action (again to stop).
        if (debugPage === 'anims') {
          for (const id of selection!.selected) {
            if (entityView!.actionDebug.has(id)) entityView!.actionDebug.delete(id);
            else entityView!.actionDebug.set(id, (performance.now() - startTime) / 1000);
          }
        } else if (selection!.armAttack()) {
          // Attack-move: the next right-click on the ground.
          build.showNote('Attack-move: right-click where to go');
        }
        break;
      case 'd': case 'D':
        damageNumbers = !damageNumbers;
        build.showNote(`Damage numbers ${damageNumbers ? 'on' : 'off'}`);
        break;
      case 'k': case 'K': trainPanel.train(e.shiftKey ? TRAIN_QUEUE_MAX : 1); break;
      case 'j': case 'J': pray(); break; // stage 11: Pray has a key
      case 'm': case 'M': togglePause(); break;
      case 'l': case 'L': selection!.showPaths = !selection!.showPaths; break;
      case 'v': case 'V': if (build.active) build.rotate(e.shiftKey ? -1 : 1); break;
      case '[': sculpt!.setSize(sculpt!.sizeIndex - 1); break;
      case ']': sculpt!.setSize(sculpt!.sizeIndex + 1); break;
      case 'n': case 'N': {
        if (net?.lc) break; // stage 13: not online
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
    composer.setPixelRatio(renderer.getPixelRatio());
    composer.setSize(w, h);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    dust.setPixelScale(h * renderer.getPixelRatio(), camera.fov);
    spellFx!.setPixelScale(h * renderer.getPixelRatio(), camera.fov);
  };
  window.addEventListener('resize', onResize);
  let maxRatio = Math.min(window.devicePixelRatio, quality === 'high' ? 2 : 1);
  onResize();

  /** Graphics quality: High adds bombing, bump, cloud layer and shadows, swell, bloom and full resolution. */
  const applyQuality = (q: Quality) => {
    quality = q;
    settings.quality = q; // stage 11: remembered by the settings store
    setMaterialQuality(terrainMat, q);
    setMaterialQuality(waterMat, q);
    clouds.visible = q === 'high';
    lighting.uClouds.value = q === 'high' ? 1 : 0;
    maxRatio = Math.min(window.devicePixelRatio, q === 'high' ? 2 : 1);
    if (renderer.getPixelRatio() > maxRatio || q === 'high') {
      renderer.setPixelRatio(maxRatio);
      onResize();
    }
    hud.setQuality(q);
    buildingFx.setQuality(q);
    spellFx!.setQuality(q);
  };
  hud.onQuality = () => applyQuality(quality === 'high' ? 'low' : 'high');
  applyQuality(quality);
  // Stage 11: the settings panel changes the quality too.
  settings.subscribe((st) => { if (st.quality !== quality) applyQuality(st.quality); });
  // Stage 11: the remembered Night brightness slider (settings panel) drives the night ambient and moon.
  // Darker nights get slightly stronger fire and doorway light (1x at the default).
  const applyNight = (v: number) => { setNightBrightness(v); setFxNightBoost(FX_NIGHT_BOOST * (1.2 - 0.4 * v)); };
  applyNight(settings.nightBrightness);
  settings.subscribe((st, changed) => { if (changed.includes('nightBrightness')) applyNight(st.nightBrightness); });

  // Keep 60 fps on weaker GPUs: if frames are slow for a while, render at a
  // lower pixel ratio (down to 1); step back up when there is headroom.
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
      composer.setPixelRatio(next);
      dust.setPixelScale(container.clientHeight * next, camera.fov);
      spellFx!.setPixelScale(container.clientHeight * next, camera.fov);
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
  /** Debug (console): stop the sim clock; `advance(n)` then steps it by hand. */
  let paused = !!perf3d || !!unitScene || !!perfUnits; // stage 11c (relief): the perf page's world stands still
  const simTick = () => {
    // Input goes through the command queue, stamped INPUT_DELAY ticks ahead.
    if (!matchOver(match)) sculpt!.issueCommands(match.tick, queue);
    // The rival's AI reads the match and sends commands through the same queue.
    if (selfAI) for (const c of selfAI.think(match)) queue.push(c);
    for (const r of rivalAIs) {
      for (const c of r.ai.think(match)) queue.push(c);
      // A wave sets off: "The Heron Clan is coming" (stage 13: named by the tribe's colour, and only
      // when the wave is for us: RivalAI.targetTribe; with one rival every wave is).
      const forUs = match.tribes.length === 2 || r.ai.targetTribe === LOCAL_PLAYER;
      if (r.ai.phase === PHASE_ATTACK && r.lastPhase !== PHASE_ATTACK && match.tribes.length > 1 && forUs) {
        const lead = r.ai.group.map((id) => match.entities.byId.get(id)).find((e) => e && e.kind === KIND_KIN && isActive(e));
        const at = lead ? entityView!.dirOf(match, lead, 1, new THREE.Vector3()) : null;
        if (at) raiseAlert(`The ${clanName(match, r.tribe)} is coming`, at);
      }
      r.lastPhase = r.ai.phase;
    }
    const applied = queue.take(match.tick);
    beforeTick();
    const t0 = performance.now();
    checksum = step(match, applied);
    tickMs += (performance.now() - t0 - tickMs) * 0.2;
    afterTick(applied, false);
  };
  /** Before a tick: where everything is now, to interpolate from. */
  const beforeTick = () => {
    entityView!.snapshot(match);
    vehicles!.snapshot(match); // stage 11b
  };
  /**
   * After a tick (offline from simTick, online from the LockstepClient): the
   * tick's events become effects, notes and alerts, and changed land is
   * re-meshed. `quiet` (a rejoin's fast replay): only the land.
   */
  const afterTick = (applied: readonly Command[], quiet: boolean) => {
    for (const ev of quiet ? [] : match.events) {
      spellFx!.onEvent(ev);
      unitFx!.onEvent(ev);
      const va = vehicles!.onEvent(ev, match, view); // stage 11b: sinking / falling / nowhere to land
      if (va) raiseAlert(va.text, va.at);
      if (ev.type === 'chargeHint' && ev.tribe === LOCAL_PLAYER) {
        // Stage 12: no tiers to awaken; a one-time hint instead.
        const c = match.entities.byId.get(match.tribes[LOCAL_PLAYER]!.caller);
        const at = c && c.kind === KIND_KIN ? entityView!.dirOf(match, c, 1, new THREE.Vector3()) : villageDir(match, view);
        raiseAlert('Right-click a spell to charge it', at);
        spellBar.hint();
      }
      if (ev.type === 'hit' || ev.type === 'buildingHit' || ev.type === 'staff') {
        // Stage 6: sparks and a small flash on every hit (and, if asked for, the damage).
        const id = ev.type === 'buildingHit' ? ev.lodge : ev.type === 'staff' ? ev.target : ev.unit;
        const t = match.entities.byId.get(id);
        const by = ev.type === 'staff' ? match.entities.byId.get(ev.unit) : ev.by >= 0 ? match.entities.byId.get(ev.by) : undefined;
        if (t && (ev.type !== 'hit' || by)) {
          const cell = entityView!.cell;
          const p = entityView!.worldPos(match, view, t, 1);
          const up = p.clone().normalize();
          if (by) {
            // Where the blow lands: on the target's side facing the attacker.
            const q = entityView!.worldPos(match, view, by, 1);
            const toward = q.sub(p);
            toward.addScaledVector(up, -toward.dot(up));
            const reach = ev.type === 'buildingHit' ? cell * 0.9 : cell * 0.18;
            if (toward.lengthSq() > 1e-8) p.addScaledVector(toward.normalize(), reach);
          }
          p.addScaledVector(up, ev.type === 'buildingHit' ? cell * 0.45 : cell * 0.32);
          spellFx!.glow.burst(p, up, ev.type === 'buildingHit' ? 7 : 9, HIT_SPARK, 1.2, 0.07, 0.35);
          spellFx!.glow.spawn(p, ZERO, HIT_FLASH, cell * 0.35, 0.1);
          if (ev.type === 'buildingHit') dust.burst(p, up, 3, 2, 0.5);
          if (damageNumbers) floats!.spawn(p.clone().addScaledVector(up, cell * 0.3), `-${ev.type === 'staff' ? 6 : ev.damage}`);
        }
        continue;
      }
      if (ev.type === 'wood') {
        const pile = match.entities.byId.get(ev.pile);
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
      } else if (ev.type === 'levelJump') {
        // Stage 10: a builder lands on a plot point: a thump of dust and a ripple across the ground.
        const d = view.dirOf(locOfNode(match, ev.node)).clone();
        const p = entityView!.groundPos(view, d, new THREE.Vector3());
        const up = p.clone().normalize();
        dust.burst(p, up, 7, 2, 0.9);
        spellFx!.ripple(p, entityView!.cell * 0.9);
      } else if (ev.type === 'placeFailed') {
        if (ev.player === LOCAL_PLAYER) build.showNote("Can't build here");
      } else if (ev.type === 'trainStart' || ev.type === 'trained') {
        // A Kin goes in to train, or the new unit steps out: a puff at the door.
        const d = view.dirOf(locOfNode(match, ev.node)).clone();
        buildingFx.doorPuff(entityView!.groundPos(view, d, new THREE.Vector3()));
      } else if (ev.type === 'trainFailed') {
        const l = match.entities.byId.get(ev.lodge);
        if (l && l.kind === KIND_LODGE && match.tribes[l.tribe]?.player === LOCAL_PLAYER) {
          build.showNote(l.queue >= TRAIN_QUEUE_MAX ? "Can't train: the queue is full" : "Can't train here now");
        }
      } else if (ev.type === 'birth') {
        const kid = match.entities.byId.get(ev.unit);
        if (kid) {
          const p = entityView!.worldPos(match, view, kid, 1);
          const up = p.clone().normalize();
          dust.burst(p.addScaledVector(up, entityView!.cell * 0.4), up, 18, 5, 0.9);
          floats!.spawn(p.clone().addScaledVector(up, entityView!.cell * 0.5), 'new Kin');
        }
      } else if (ev.type === 'lodgeGone' || ev.type === 'siteCancelled' || ev.type === 'sitePlaced' ||
                 ev.type === 'lodgeDone') {
        const centre = view.dirOf(locOfNode(match, ev.node));
        const big = ev.type === 'lodgeGone' ? 1 : 0.5;
        dust.spawn(view, centre, entityView!.cell * 1.6 * big, ev.type === 'lodgeGone' ? 40 : 14);
        if (ev.type === 'lodgeDone') {
          const p = centre.clone().multiplyScalar(view.surfaceRadius(centre) + entityView!.cell * 1.2);
          dust.burst(p, centre, 24, 5, 1.2);
        }
      }
    }
    if (match.lastChanged.length > 0) {
      landVersion++;
      view.markChanged(match.lastChanged);
      if (quiet) return;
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
    const nowS = (now - startTime) / 1000;
    // Stage 13: online the relay is the clock: the LockstepClient runs the ticks (no menu stops them).
    const lc = net?.lc ?? null;
    if (net) net.session.pump();
    if (lc) {
      lc.frame(now);
      net!.session.pump();
      netFrame(lc, nowS);
      if (rejoining) {
        // "Rejoining… 64%": the world isn't drawn until the replay has caught up.
        requestAnimationFrame(frame);
        return;
      }
      // A lag catch-up (fast replay on a slow page): the world is drawn twice a second,
      // so the replay's slices get most frames and it can actually catch up.
      if (lc.replaying && now - catchUpDrawAt < CATCH_UP_DRAW_MS) {
        requestAnimationFrame(frame);
        return;
      }
      catchUpDrawAt = now;
    }
    const menuUp = title.visible || (pauseMenu.visible && !lc);
    let alpha: number;
    if (lc) alpha = lc.alpha;
    else {
      acc += paused || menuUp ? 0 : dt * 1000 * speed;
      let steps = 0;
      const maxSteps = Math.ceil(5 * speed);
      while (acc >= TICK_MS && steps < maxSteps) {
        simTick();
        acc -= TICK_MS;
        steps++;
      }
      if (steps === maxSteps) acc = 0; // fell far behind (tab was hidden): don't spiral
      alpha = acc / TICK_MS;
    }
    // Effects run on real time; while paused, `advance` steps them with the sim.
    const fxDt = lc ? (lc.paused || lc.desync ? 0 : dt) : paused || pauseMenu.visible ? 0 : dt;
    titleCamera(controls!, dt, title.visible); // stage 11: the slow cinematic flight behind the title
    // The end: the defeated caller fades, the circle goes dark, then the end screen.
    if (matchOver(match) && endShownFor !== match) {
      endShownFor = match;
      const m = match;
      setTimeout(() => {
        if (match !== m || title.visible) return;
        const lcNow = net?.lc;
        if (lcNow && lcNow.match === m) endScreen!.show(m, lcNow.myTribe, lcNow.start.tribes.map((t) => t.name));
        else endScreen!.show(m, LOCAL_PLAYER);
      }, 2500);
    }
    if (!menuUp && !revealAll) checkUnderAttack(nowS);
    if (lc && !menuUp) checkArmies(nowS);
    alerts!.update(nowS);
    matchControls.update(speed);

    view.update(dt);
    fog!.update(dt, match, LOCAL_PLAYER, title.visible || revealAll); // stage 11: the title's planet is shown whole (stage 13: and a spectator's)
    {
      // Stage 14a: land borders while building (or always, by the setting), and the trodden paths.
      const fogOn = fog!.on;
      const explored = fogOn ? (u: number) => entityView!.known(match, u) >= 1 : undefined;
      const showLand = !title.visible && LOCAL_PLAYER >= 0 && (build.active || settings.landBorders === 'always');
      groundMarks!.update(dt, match, LOCAL_PLAYER, showLand, explored);
      marksUniforms.uPathsOn.value = settings.paths ? 1 : 0;
      pathsWait -= dt;
      if (settings.paths && pathsWait <= 0) {
        pathsWait = 0.5;
        if (troddenPaths!.update(match, fogOn ? LOCAL_PLAYER : -1)) groundMarks!.setPaths(match, troddenPaths!.weights);
      }
    }
    controls!.update(dt);
    sculpt!.update(dt, controls!.dist);
    build.update(dt);
    const w = container.clientWidth, h = container.clientHeight;
    // Kin that went inside a lodge can't be ordered from the map: drop them from the selection.
    for (const id of selection!.selected) {
      const k = match.entities.byId.get(id);
      if (!k || (k.kind === KIND_KIN && (k.state === KIN_HOME || k.state === KIN_ABOARD /* stage 11b */ || !isActive(k) || k.tribe !== LOCAL_PLAYER))) {
        selection!.selected.delete(id);
      }
    }
    const r = renderer.domElement.getBoundingClientRect();
    const hoverLodge = build.active || sculpt!.tool ? -1 : LodgeLabels.pick(entityView!.screen, mouse.x - r.left, mouse.y - r.top);
    entityView!.zoomT = controls!.zoomT;
    // Stage 10: with our Spiritcaller selected, her guards show a shield.
    const ourCaller = caller();
    entityView!.guardIcon = !!ourCaller && selection!.selected.has(ourCaller.id);
    modelView.begin(); // 11g(G)
    unitRelief.low = quality === 'low'; // stage 11d
    unitRelief.begin(camera);
    entityView!.update(match, view, camera, alpha, (now - startTime) / 1000, w, h, {
      selected: selection!.selected, hoverId: selection!.hoverId, targetTree: selection!.targetTree,
      hoverEnemy: selection!.hoverEnemy,
      ghost: build.ghost(), hoverLodge, selectedLodge: selection!.selectedLodge,
    });
    // Stage 11b: canoes and balloons, after the units (their sprites join the same batch).
    vehicleDebug?.update(match, (now - startTime) / 1000);
    vehicles!.draw(match, view, camera, alpha, (now - startTime) / 1000, w, h, selection!.selectedVehicle, selection!.hoverVehicle);
    if (scaleDebug) scaleDebug.draw(view, entityView!, camera, (now - startTime) / 1000, w, h);
    if (animsDebug) animsDebug.draw(view, entityView!, camera, (now - startTime) / 1000, w, h);
    if (fxDebug) fxDebug.draw(view, entityView!, camera, (now - startTime) / 1000, w, h);
    // A lodge changing stage: a puff of dust round its base.
    for (const p of entityView!.puffs) {
      const up = p.pos.clone().normalize();
      const side = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0);
      for (let k = 0; k < 7; k++) {
        dust.burst(p.pos.clone().addScaledVector(side, (k / 6 - 0.5) * p.width * 0.9), up, 3, 0, 0.7);
      }
    }
    spells!.update(alpha);
    spellFx!.update(fxDt, alpha);
    unitFx!.update(fxDt, alpha, (now - startTime) / 1000);
    vehicles!.updateFx(fxDt, (now - startTime) / 1000); // stage 11b: wakes, burners, wrecks
    // Chopping: wood chips and a small thunk flash where the axe bites.
    for (const hit of entityView!.chopHits) {
      dust.burst(hit, hit, 6, 2, 0.9);
      spellFx!.glow.spawn(hit, ZERO, THUNK_COLOR, 0.22, 0.12);
    }
    // Prayer: faint cyan motes rising.
    for (const p of entityView!.prayers) {
      if (Math.random() < fxDt * 1.6) {
        const up = p.clone().normalize();
        spellFx!.glow.spawn(p, up.multiplyScalar(0.35), MOTE_COLOR, 0.12, 1.6, -0.15);
      }
    }
    // Buildings and units: fire, smoke, glows, wind, building life (buildingFx.ts).
    buildingFx.update(fxDt, (now - startTime) / 1000, entityView!, camera, (st, sp) => { entityView!.sprites.setWind(st, sp); setModelWind(st, sp); }); // 11g(G): + the model's wind
    // Contact shadows, smoke, light pools and small fires on the models' anchors (model/buildingLife.ts).
    life.update(match, camera, entityView!, spellFx!.fx, fxDt, (now - startTime) / 1000);
    if (perf3d) {
      const s = relief.stats;
      perf3d.caption.set(`?debug=perf3d  quality ${quality}  ` +
        `buildings ${perf3d.scene.buildings} (far versions ${modelView.low})  trees ${perf3d.scene.trees}\n` +
        `relief: trees ${s.trees} (flat ${s.treesFlat})  contact ${life.stats.contact}  smoke points ${life.stats.smokePoints}`);
    }
    if (perfUnits) {
      const u = unitRelief.stats;
      perfUnits.caption.set(`?debug=perfunits  ${perfUnits.units} units  unit relief ${unitRelief.on ? 'on' : 'off'}  quality ${quality}\n` +
        `relief units: near ${u.near}, mid ${u.mid}, far ${u.far}  triangles ${unitRelief.triangles}`);
    }
    labels!.update(match, entityView!.screen, hoverLodge, mouse);
    selection!.selectedLodge = trainPanel.update(match, selection!.selectedLodge);
    selPanel.patrolling = !!selection!.patrolPoints;
    selPanel.update(match, selection!.selected);
    selection!.selectedVehicle = vehicles!.panel.update(match, selection!.selectedVehicle, (id) => vehicles!.view.entity(match, id)); // stage 11b
    groupTabs.update(groups, selection!.selected, !menuUp);
    selection!.update(dt, alpha);
    entityView!.finish();
    unitRelief.end(); // stage 11d
    modelView.end(camera); // 11g(G)
    entityView!.sprites.setCamera(camera);
    entityView!.silhouettes.setCamera(camera);
    floats!.update(fxDt, camera, w, h);
    dust.update(fxDt);
    const shields = entityView!.guardMarks.map((p) => {
      const v = p.clone().project(camera);
      return { x: (v.x * 0.5 + 0.5) * w, y: (-v.y * 0.5 + 0.5) * h, z: v.z };
    }).filter((p) => p.z < 1);
    unitBars.update(entityView!.bars, w, h, (now - startTime) / 1000, shields);
    spiritHud.update(match);
    spellBar.update(match, spells!.spell);

    // A gentle rumble while the land moves under our brush.
    if (hud.shake && sculpt!.sinceChange < 0.15 && sculpt!.tool !== 'flatten') {
      const amp = THREE.MathUtils.clamp(controls!.dist * 0.0012, 0.004, 0.12);
      shake.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(amp);
      camera.position.add(shake);
    }
    // Spells shake the camera too (a bolt's blast, a bridge's rumble).
    if (hud.shake && spellFx!.shake > 0) {
      const amp = THREE.MathUtils.clamp(controls!.dist * 0.004, 0.02, 0.5) * spellFx!.shake;
      shake.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(amp);
      camera.position.add(shake);
    }

    sunDirection(match.tick + alpha, sunDir, sunPhase);
    lighting.uSunDir.value.copy(sunDir);
    lighting.uTime.value = (now - startTime) / 1000;
    sun.position.copy(sunDir).multiplyScalar(1500);
    stars.position.copy(camera.position);
    sun.position.add(camera.position);
    moonDirection(sunDir, lighting.uMoonDir.value);
    moon.position.copy(lighting.uMoonDir.value).multiplyScalar(1500).add(camera.position);

    // The sun's shadow map of the modelled buildings, round the camera's view (none at night).
    // Stage 11d: and of the relief units, whenever Unit relief is on.
    unitRelief.setCamera(camera);
    const unitsCast = unitRelief.on && unitRelief.drawn > 0;
    const modelCast = modelView.drawn > 0 && PIXEL_LOOK.shadows; // 11g(G): Modelled Lodges cast (and receive) sun shadows
    if ((unitsCast || modelCast) && SUN_SHADOWS) {
      const half = THREE.MathUtils.clamp(controls!.dist * SUN_SHADOW_REACH, SUN_SHADOW_MIN, SUN_SHADOW_MAX);
      const target = _shadowTarget.copy(camera.position).normalize().multiplyScalar(PLANET_RADIUS);
      camera.getWorldDirection(_shadowLook);
      const hit = rayPlanet(camera.position, _shadowLook, PLANET_RADIUS);
      if (hit !== null) target.copy(camera.position).addScaledVector(_shadowLook, hit);
      if (sunShadow.fit(target, sunDir, half)) {
        if (modelCast) modelView.renderShadow(renderer, sunShadow, true); // 11g(G)
        if (unitsCast) unitRelief.renderShadow(renderer, sunShadow, !modelCast);
      }
    } else sunShadow.on = false;
    sunShadow.setSampling(sunShadow.on);
    // Stage 11d: with real unit shadows, only a faint contact blob stays under each unit.
    entityView!.unitBlob = unitsCast && sunShadow.on ? UNIT_BLOB_SHADOWED : 1;
    spellFx!.beforeRender(renderer, camera, paused || pauseMenu.visible ? 0 : dt); // stage 11 fx: lights, trails, depth, distortion
    // 11g(G): the outline only while a Modelled Lodge is in view (and on High, which has the composer).
    outlineOn(quality === 'high' && PIXEL_LOOK.outline && modelView.visible > 0);
    if (quality === 'high') composer.render(dt);
    else renderer.render(scene, camera);
    adaptResolution(dt);
    hud.update(dt, {
      tick: match.tick,
      checksum: formatChecksum(lc ? lc.sums[lc.sums.length - 1]?.sum ?? 0 : checksum),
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
      speed,
      wanderers: wandererCount(match),
      unitRelief: unitRelief.stats, // stage 11d
    });
    const counts = EntityView.kinCounts(match, LOCAL_PLAYER);
    let lodges = 0, building = 0;
    for (const e of match.entities.list) {
      if (e.kind !== KIND_LODGE || e.tribe !== LOCAL_PLAYER || e.wreck) continue;
      if (e.built) lodges++;
      else building++;
    }
    let spears = 0;
    // Stage 13: every other tribe (up to three), named and coloured by its colour.
    const rivals: RivalInfo[] = match.tribes.filter((t) => t.id !== LOCAL_PLAYER).map((t) => ({
      name: clanName(match, t.id), tribe: t.id, css: tribeCss(t.id), defeated: t.defeated >= 0, kin: 0, spears: 0, lodges: 0, building: 0,
    }));
    const rivalOf = (tribe: number) => rivals.find((r) => r.tribe === tribe);
    // Stage 10: with fog, the rival's counts are only what we can see (buildings: what we remember).
    const fogKnown = fog!.on ? (u: number) => entityView!.known(match, u) : undefined;
    const seen = (u: number) => !fogKnown || fogKnown(u) >= FOG_SEEN;
    for (const e of match.entities.list) {
      if (e.kind === KIND_KIN && e.role === ROLE_SPEAR && isActive(e)) {
        if (e.tribe === LOCAL_PLAYER) spears++;
        else if (seen(e.node)) { const r = rivalOf(e.tribe); if (r) r.spears++; }
      } else if (e.kind === KIND_KIN && e.role === ROLE_KIN && e.tribe !== LOCAL_PLAYER && seen(e.node)) {
        const r = rivalOf(e.tribe);
        if (r) r.kin++;
      } else if (e.kind === KIND_LODGE && e.tribe !== LOCAL_PLAYER && !e.wreck && !fogKnown) {
        const r = rivalOf(e.tribe);
        if (r) { if (e.built) r.lodges++; else r.building++; }
      }
    }
    tribeHud.update({
      wood: match.tribes[LOCAL_PLAYER]?.wood ?? 0, kin: counts.total, housing: housingOf(match, LOCAL_PLAYER),
      busy: counts.busy, idle: counts.idle, home: counts.home, praying: counts.praying, lodges, building, spears,
      clan: clanName(match, LOCAL_PLAYER), css: tribeCss(LOCAL_PLAYER),
    });
    const memory = fogKnown ? (match as FogMatch).memory?.[LOCAL_PLAYER] ?? [] : [];
    const remembered: { tribe: number; node: number; dir: THREE.Vector3 }[] = [];
    for (const m of memory) {
      const e = match.entities.byId.get(m.id);
      const tribe = m.tribe ?? (e && e.kind === KIND_LODGE ? e.tribe : 1);
      const r = rivalOf(tribe);
      if (!m.gone && !m.wreck && r) {
        if (m.built) r.lodges++;
        else r.building++;
      }
      // A "Discovered" ping the first time we see each enemy building.
      if (!discovered.has(m.id)) {
        discovered.add(m.id);
        minimap.discovered(positionDir(match.planet.n, m.face, m.gi * 65536, m.gj * 65536, new THREE.Vector3()));
      }
      if (!m.gone) remembered.push({ tribe, node: m.node, dir: positionDir(match.planet.n, m.face, m.gi * 65536, m.gj * 65536, new THREE.Vector3()) });
    }
    if (lc) rivalHud.update([]); // online the players panel has the top right
    else rivalHud.update(rivals);
    minimap.borders = !title.visible && (build.active || settings.landBorders === 'always'); // stage 14a
    minimap.update(dt, match, camera, LOCAL_PLAYER, landVersion, fogKnown, remembered);
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);

  // Expose a few things for debugging in the console.
  Object.assign(window, {
    spirit: {
      get match() { return match; }, get view() { return view; }, get queue() { return queue; },
      get sunPhase() { return sunPhase; }, set sunPhase(v: number) { sunPhase = v; },
      camera, controls, sculpt, scene, renderer, PLANET_RADIUS, selection, entityView, issue, build,
      relief, life, perf3d, // stage 11c (relief)
      unitScene, perfUnits, // stage 11d
      // 11h(H): the modelled buildings: the view, the outline pass and the pixel look.
      models: { view: modelView, outline, look: PIXEL_LOOK, uniforms: MODEL_UNIFORMS }, // 11i: uniforms for live tuning
      // Stage 11d: Unit relief, live: get(), set(on) (remembered), setAmount(x) (UNIT_RELIEF, debug).
      unitRelief: {
        get: () => unitReliefSwitch.get(),
        set: (on: boolean) => unitReliefSwitch.set(on),
        setAmount: (x: number) => { unitRelief.amount = x; },
        setLightMix: (x: number) => { unitRelief.lightMix = x; },
        get amount() { return unitRelief.amount; },
        get lightMix() { return unitRelief.lightMix; },
        get stats() { return { ...unitRelief.stats, drawn: unitRelief.drawn, triangles: unitRelief.triangles }; },
        view: unitRelief, depth: unitDepth,
        /** The match check (scripts/unitmatch.cjs): each id's first frame, relief vs flat, straight on, light neutral. */
        match: (ids: string[], fovs?: number[], images?: boolean) => runUnitMatch(renderer, packed, unitDepth, ids, fovs, images),
      },
      // Stage 13 (online): the session, the match's LockstepClient, and test hooks for the browser check.
      net: {
        get session() { return net?.session ?? null; }, get lc() { return net?.lc ?? null; },
        joinLobby, leaveOnline, openOnline, showPlayPanel, playPanel, playersPanel, matchChat, desyncScreen,
        /** Closes the socket without a word (the relay counts it as a drop). */
        drop: (stay = false) => net?.session.drop(stay),
        latency: () => net?.lc?.latency() ?? null,
        /**
         * Browser check: a few real orders through issue() (as the UI sends them):
         * 'move' some of our Kin a few cells off, or 'build' a Lodge on the first
         * free spot near home. Returns the command, or null.
         */
        order: (what: 'move' | 'build'): CommandPayload | null => {
          const t = match.tribes[LOCAL_PLAYER];
          if (!t || !net?.lc?.canCommand) return null;
          const home = locOfNode(match, t.homeNode);
          let cmd: CommandPayload | null = null;
          if (what === 'move') {
            const units = match.entities.list.filter((e) => e.kind === KIND_KIN && e.tribe === LOCAL_PLAYER && e.role === ROLE_KIN && isActive(e)).slice(0, 4).map((e) => e.id);
            const k = match.tick % 4;
            if (units.length) cmd = { type: 'MoveUnits', units, face: home.face, i: home.i + (k < 2 ? 4 : -4), j: home.j + (k % 2 ? 4 : -4) };
          } else {
            const bt = buildingTypeOf('lodge');
            for (let r = 5; r < 14 && !cmd; r++) {
              for (let a = 0; a < 16 && !cmd; a++) {
                const i = home.i + Math.round(r * Math.cos((a * Math.PI) / 8)), j = home.j + Math.round(r * Math.sin((a * Math.PI) / 8));
                if (checkLodgeSpot(match, home.face, i, j, 0, bt, LOCAL_PLAYER) === SPOT_OK) cmd = { type: 'PlaceBuilding', building: 'lodge', face: home.face, i, j, facing: 0 };
              }
            }
          }
          if (cmd) issue(cmd);
          return cmd;
        },
      },
      spells, spellFx, unitFx, vehicles, vehicleDebug, dust, groups, saveGroup, recallGroup, focusCaller, composer, goHome, startMatch, toMenu, title, endScreen, alerts, raiseAlert,
      get rivalAI() { return rivalAIs[0]?.ai ?? null; },
      // Stage 13: every AI tribe's AI, the plan the match came from, the lobby, and the palette (debug: setTribePalette([3, 2])).
      get rivalAIs() { return rivalAIs; }, get plan() { return plan; }, get lobby() { return lobby; }, lobbyScreen, setTribePalette,
      get speed() { return speed; }, set speed(v: number) { speed = v; },
      get quality() { return quality; }, setQuality: applyQuality,
      /** Debug: turn the sun so it is just above the horizon (evening) over a direction. */
      setSunsetAt(dir: THREE.Vector3, height = 0.08) {
        const probe = new THREE.Vector3();
        let best = Infinity;
        for (let k = 0; k < 720; k++) {
          const ph = (k / 720) * Math.PI * 2;
          sunDirection(match.tick, probe, ph);
          const d = Math.abs(probe.dot(dir) - height);
          // Prefer the evening side: the sun about to set.
          const next = sunDirection(match.tick + 50, new THREE.Vector3(), ph).dot(dir);
          if (d < best && next < probe.dot(dir)) { best = d; sunPhase = ph; }
        }
      },
      get paused() { return paused; }, set paused(v: boolean) { paused = v; acc = 0; },
      advance(n: number) {
        if (net?.lc) return; // stage 13: online the relay is the clock
        for (let k = 0; k < n; k++) {
          simTick();
          spellFx!.update(TICK_MS / 1000, 0);
          unitFx!.update(TICK_MS / 1000, 0, (performance.now() - startTime) / 1000);
          // Stage 11b (art): building fire and smoke step too, so a burning building shows in a paused shot.
          buildingFx.update(TICK_MS / 1000, (performance.now() - startTime) / 1000, entityView!, camera, (st, sp) => { entityView!.sprites.setWind(st, sp); setModelWind(st, sp); }); // 11g(G): + the model's wind
          life.update(match, camera, entityView!, spellFx!.fx, TICK_MS / 1000, (performance.now() - startTime) / 1000); // stage 11c (relief)
          vehicles!.updateFx(TICK_MS / 1000, (performance.now() - startTime) / 1000); // stage 11b
          dust.update(TICK_MS / 1000);
        }
      },
    },
  });
}

/** Stage 11c: the sun's shadow map for the Shapes buildings (off: the flat blob shadows stay). */
const SUN_SHADOWS = true;
const _shadowTarget = new THREE.Vector3();
const _shadowLook = new THREE.Vector3();
/** Distance along a ray to a sphere of radius r round the origin (nearest hit in front), or null. */
function rayPlanet(o: THREE.Vector3, d: THREE.Vector3, r: number): number | null {
  const b = o.dot(d), c = o.lengthSq() - r * r;
  const disc = b * b - c;
  if (disc < 0) return null;
  const t = -b - Math.sqrt(disc);
  return t > 0 ? t : null;
}
