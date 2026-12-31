import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import './style.css';
import {
  FASTNET_ROCK_POS,
  MapId,
  createBathymetryTexture,
  getActiveMapConfig,
  getTerrainHeight,
  loadTerrainDEM,
  setActiveMap,
} from './world/terrainData';
import { OceanMesh } from './world/ocean';
import { PlanarWaterReflection } from './world/planarReflection';
import { UnderwaterRefractionPass } from './world/waterRefraction';
import { SkyAtmosphere, WEATHER_PRESETS, WeatherPresetId } from './world/sky';
import { fetchLiveWeather, MAP_GEO_COORDS } from './world/liveWeather';
import { ArchipelagoWorld } from './world/archipelago';
import { TallyHoBoat } from './boat/tallyHo';
import { BoatId, getBoatSpec, loadSavedBoatId, saveBoatId } from './boat/boatCatalog';
import { RemoteFleetManager } from './boat/remoteFleet';
import {
  BoatSyncState,
  EnvSyncState,
  MultiplayerClient,
  RemotePeer,
  loadSavedSailorName,
  saveSailorName,
} from './net/multiplayer';
import { SailingPhysics, SavedSession, SimInput } from './physics/sailingPhysics';
import { CameraController } from './camera/cameraController';
import { GamepadController, getGamepadLabels } from './input/gamepad';
import { SoundEngine } from './audio/soundEngine';
import { NauticalHud, StartSelection } from './ui/hud';
import { LensSprayOverlay } from './ui/lensSpray';
import { LensFlareOverlay } from './ui/lensFlare';
import {
  QualityLevel,
  QualityProfile,
  getEffectiveQualityProfile,
  isMobileTouchDevice,
  loadSavedQuality,
  saveQuality,
} from './graphicsQuality';
import { MAP_CONFIGS } from './world/mapConfig';
import { getLang, tr } from './i18n';
import { loadingTracker } from './loadingProgress';
import { PwaManager } from './pwa';
import { RegattaSystem } from './world/regattaSystem';

const SAVE_KEY = 'tally_ho_save_v5';

function clampNum(val: unknown, min: number, max: number, fallback: number): number {
  if (typeof val !== 'number' || !Number.isFinite(val)) return fallback;
  return Math.max(min, Math.min(max, val));
}

function loadSavedSession(): SavedSession | null {
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    if (!raw || raw.length > 8192) return null;
    const parsed = JSON.parse(raw) as Partial<SavedSession>;
    if (!parsed || typeof parsed !== 'object') return null;
    if (typeof parsed.x !== 'number' || !Number.isFinite(parsed.x)) return null;
    if (typeof parsed.z !== 'number' || !Number.isFinite(parsed.z)) return null;
    const mapId: MapId =
      parsed.mapId === 'solent'
        ? 'solent'
        : parsed.mapId === 'stbarth'
          ? 'stbarth'
          : parsed.mapId === 'fastnet'
            ? 'fastnet'
            : 'kerrera';
    const maxWorld =
      mapId === 'stbarth' ? 22000 : mapId === 'kerrera' ? 21000 : mapId === 'fastnet' ? 19000 : 10000;
    const weatherPresetId =
      typeof parsed.weatherPresetId === 'string' &&
      Object.prototype.hasOwnProperty.call(WEATHER_PRESETS, parsed.weatherPresetId)
        ? parsed.weatherPresetId
        : undefined;
    return {
      mapId,
      x: clampNum(parsed.x, -maxWorld, maxWorld, 0),
      z: clampNum(parsed.z, -maxWorld, maxWorld, 0),
      heading: clampNum(parsed.heading, -Math.PI * 4, Math.PI * 4, 0),
      sailHoist: clampNum(parsed.sailHoist, 0, 1, 0.9),
      mainSheet: clampNum(parsed.mainSheet, 0, 1, 0.24),
      anchorState:
        parsed.anchorState === 'MOORED' ||
        parsed.anchorState === 'ANCHORED' ||
        parsed.anchorState === 'STOWED' ||
        parsed.anchorState === 'DROPPING' ||
        parsed.anchorState === 'RAISING'
          ? parsed.anchorState
          : 'STOWED',
      anchorX: clampNum(parsed.anchorX, -maxWorld, maxWorld, 0),
      anchorZ: clampNum(parsed.anchorZ, -maxWorld, maxWorld, 0),
      anchorChainLen: clampNum(parsed.anchorChainLen, 5, 120, 28),
      motorOn: typeof parsed.motorOn === 'boolean' ? parsed.motorOn : false,
      baseWindSpeedKts: clampNum(parsed.baseWindSpeedKts, 0, 60, 15),
      baseWindDirDeg: clampNum(parsed.baseWindDirDeg, 0, 360, 245),
      gustiness: clampNum(parsed.gustiness, 0, 1, 0.18),
      realisticTiller: typeof parsed.realisticTiller === 'boolean' ? parsed.realisticTiller : true,
      weatherPresetId,
      timeOfDayHours:
        typeof parsed.timeOfDayHours === 'number' && Number.isFinite(parsed.timeOfDayHours)
          ? clampNum(parsed.timeOfDayHours, 0, 24, 14)
          : undefined,
      cloudCover:
        typeof parsed.cloudCover === 'number' && Number.isFinite(parsed.cloudCover)
          ? clampNum(parsed.cloudCover, 0, 1, 0.38)
          : undefined,
      savedAt: clampNum(parsed.savedAt, 0, Number.MAX_SAFE_INTEGER, Date.now()),
    };
  } catch {
    return null;
  }
}

const SHARED_ARCHIPELAGO_URLS = [
  './textures/terrain/cliff_diff.jpg',
  './textures/terrain/cliff_nor.jpg',
  './textures/terrain/grass_diff.jpg',
  './textures/terrain/grass_nor.jpg',
  './textures/terrain/sand_diff.jpg',
  './textures/terrain/sand_nor.jpg',
  './textures/terrain/pebble_diff.jpg',
  './textures/terrain/pebble_nor.jpg',
  './models/rock_outcrop_01.glb',
  './models/rock_outcrop_02.glb',
  './models/rock_outcrop_03.glb',
  './models/rock_outcrop_04.glb',
  './models/spruce_volumetric.glb',
  './models/scots_pine_volumetric.glb',
  './models/birch_volumetric.glb',
];

function getExpectedBootUrls(
  mapId: MapId,
  weatherId: WeatherPresetId | null,
  includeShared: boolean,
  boatId: BoatId = 'tally-ho'
): string[] {
  const urls: string[] = [MAP_CONFIGS[mapId].demUrl];
  if (includeShared) {
    urls.push(getBoatSpec(boatId).modelUrl, ...SHARED_ARCHIPELAGO_URLS);
  }
  if (mapId === 'stbarth') {
    urls.push(
      './models/stbarth_island.glb',
      './models/stmartin_island.glb',
      './models/twin_otter.glb',
      './models/coconut_palm.glb',
      './models/royal_palm.glb',
      './models/tropical_tree.glb',
      './models/tropical_grove.glb',
      './models/flamboyant_tree.glb'
    );
  } else if (mapId === 'fastnet') {
    urls.push('./models/fastnet_rock.glb', './models/fastnet_harbors.glb?v=2');
  } else if (mapId === 'solent') {
    urls.push('./models/solent_landmarks.glb?v=1');
  }
  if (weatherId) {
    urls.push(`./hdri/${weatherId}.hdr`);
  }
  return urls;
}

function createBootOverlayElement(): HTMLElement {
  const bootEl = document.createElement('div');
  bootEl.id = 'boot-overlay';
  bootEl.className = 'boot-overlay';

  const card = document.createElement('div');
  card.className = 'boot-card';

  const eyebrow = document.createElement('div');
  eyebrow.className = 'boot-eyebrow';
  eyebrow.textContent = '1910 GAFF CUTTER';

  const title = document.createElement('strong');
  title.textContent = 'TALLY HO';

  const track = document.createElement('div');
  track.className = 'boot-progress-track';
  const fill = document.createElement('div');
  fill.id = 'boot-progress-fill';
  fill.className = 'boot-progress-fill is-indeterminate';
  track.appendChild(fill);

  const meta = document.createElement('div');
  meta.className = 'boot-progress-meta';
  const statusEl = document.createElement('span');
  statusEl.id = 'boot-status';
  statusEl.textContent = tr('Initialisation du simulateur…', 'Initializing simulator…');
  const pctEl = document.createElement('span');
  pctEl.id = 'boot-pct';
  meta.append(statusEl, pctEl);

  card.append(eyebrow, title, track, meta);
  bootEl.appendChild(card);
  return bootEl;
}

function updateBootProgress(
  bootEl: HTMLElement,
  pct: number,
  status: string,
  loadedBytes?: number,
  totalBytes?: number
): void {
  const clamped = Math.max(0, Math.min(100, pct));
  const fill = bootEl.querySelector<HTMLElement>('#boot-progress-fill');
  if (fill) {
    fill.classList.remove('is-indeterminate');
    fill.style.width = `${clamped.toFixed(1)}%`;
  }
  const statusEl = bootEl.querySelector<HTMLElement>('#boot-status');
  if (statusEl) {
    statusEl.textContent = status;
  }
  const pctEl = bootEl.querySelector<HTMLElement>('#boot-pct');
  if (pctEl) {
    const pctRounded = Math.round(clamped);
    if (loadedBytes !== undefined && totalBytes && totalBytes > 0) {
      const unit = getLang() === 'fr' ? 'Mo' : 'MB';
      const mbLoaded = (Math.min(loadedBytes, totalBytes) / (1024 * 1024)).toFixed(1);
      const mbTotal = (totalBytes / (1024 * 1024)).toFixed(1);
      pctEl.textContent = `${pctRounded}% · ${mbLoaded} / ${mbTotal} ${unit}`;
    } else {
      pctEl.textContent = `${pctRounded}%`;
    }
  }
}

function setBootOverlaySafe(
  el: HTMLElement,
  title: string,
  message: string,
  hintPrefix?: string,
  hintCode?: string,
  hintSuffix?: string
): void {
  el.classList.remove('hidden', 'fade-out');
  const strong = document.createElement('strong');
  strong.textContent = title;
  const span = document.createElement('span');
  span.textContent = message;
  const nodes: Node[] = [strong, span];
  if (hintPrefix || hintCode || hintSuffix) {
    const hint = document.createElement('span');
    hint.style.maxWidth = '520px';
    hint.style.color = '#c9d7e0';
    hint.style.lineHeight = '1.5';
    hint.style.marginTop = '8px';
    if (hintPrefix) hint.appendChild(document.createTextNode(hintPrefix));
    if (hintCode) {
      const codeEl = document.createElement('code');
      codeEl.textContent = hintCode;
      hint.appendChild(codeEl);
    }
    if (hintSuffix) hint.appendChild(document.createTextNode(hintSuffix));
    nodes.push(hint);
  }
  el.replaceChildren(...nodes);
}

function createWebGLRenderer(isMobile: boolean): THREE.WebGLRenderer {
  const attempts: THREE.WebGLRendererParameters[] = isMobile
    ? [{ antialias: false, powerPreference: 'default', failIfMajorPerformanceCaveat: false }]
    : [
        { antialias: true, powerPreference: 'default', failIfMajorPerformanceCaveat: false },
        { antialias: false, powerPreference: 'default', failIfMajorPerformanceCaveat: false },
      ];
  let lastErr: unknown = null;
  for (const opts of attempts) {
    try {
      return new THREE.WebGLRenderer(opts);
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr instanceof Error
    ? lastErr
    : new Error(tr('Impossible d’initialiser WebGL dans ce navigateur.', 'Unable to initialize WebGL in this browser.'));
}

async function bootstrap() {
  const pwa = new PwaManager();
  pwa.registerServiceWorker();

  const appEl = document.getElementById('app')!;
  let bootEl = document.getElementById('boot-overlay');
  if (!bootEl) {
    bootEl = createBootOverlayElement();
    appEl.appendChild(bootEl);
  }
  let bootHideTimer = 0;
  const showBootOverlay = (pct: number, status: string) => {
    window.clearTimeout(bootHideTimer);
    bootEl!.classList.remove('hidden', 'fade-out', 'error');
    updateBootProgress(bootEl!, pct, status);
  };
  const finishAndHideBootOverlay = (status: string) => {
    updateBootProgress(bootEl!, 100, status);
    window.clearTimeout(bootHideTimer);
    bootHideTimer = window.setTimeout(() => {
      bootEl!.classList.add('fade-out');
      bootHideTimer = window.setTimeout(() => {
        bootEl!.classList.add('hidden');
      }, 220);
    }, 120);
  };

  updateBootProgress(
    bootEl,
    5,
    tr('Initialisation du moteur 3D…', 'Initializing 3D engine…')
  );

  await new Promise((r) => requestAnimationFrame(r));

  const isMobileDevice = isMobileTouchDevice();
  document.body.classList.toggle('is-mobile', isMobileDevice);

  let renderer: THREE.WebGLRenderer;
  try {
    renderer = createWebGLRenderer(isMobileDevice);
  } catch (err) {
    bootEl.classList.add('error');
    setBootOverlaySafe(
      bootEl,
      tr('WebGL indisponible dans ce navigateur', 'WebGL unavailable in this browser'),
      err instanceof Error ? err.message : String(err),
      tr('Dans Google Chrome : ouvrez ', 'In Chrome: open '),
      'chrome://settings/system',
      tr(
        ', activez « Utiliser l’accélération graphique si disponible » et relancez Chrome (ou utilisez Firefox).',
        ', enable "Use graphics acceleration when available" and relaunch Chrome (or try Firefox).'
      )
    );
    return;
  }

  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(window.innerWidth, window.innerHeight, false);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.90;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.domElement.className = 'sim-canvas';
  appEl.appendChild(renderer.domElement);

  renderer.domElement.addEventListener('webglcontextlost', (e) => {
    e.preventDefault();
    bootEl!.classList.remove('hidden', 'fade-out');
    bootEl!.classList.add('error');
    setBootOverlaySafe(
      bootEl!,
      tr('Contexte WebGL interrompu', 'WebGL context lost'),
      tr('Rechargez la page pour reprendre la navigation.', 'Reload the page to resume sailing.')
    );
  });

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(74, window.innerWidth / window.innerHeight, 0.15, 45000);

  const savedSession = loadSavedSession();
  let activeMapId: MapId =
    savedSession?.mapId === 'solent'
      ? 'solent'
      : savedSession?.mapId === 'stbarth'
        ? 'stbarth'
        : savedSession?.mapId === 'kerrera'
          ? 'kerrera'
          : 'fastnet';
  let activeWeatherId: WeatherPresetId = 'nordic';
  if (savedSession?.weatherPresetId && WEATHER_PRESETS[savedSession.weatherPresetId as WeatherPresetId]) {
    activeWeatherId = savedSession.weatherPresetId as WeatherPresetId;
  }

  let activeBoatId: BoatId = loadSavedBoatId();
  const activeCfg = setActiveMap(activeMapId);
  loadingTracker.beginBatch(
    getExpectedBootUrls(activeMapId, activeWeatherId, true, activeBoatId),
    8,
    96,
    (info) => updateBootProgress(bootEl!, info.pct, info.stage, info.loadedBytes, info.totalBytes)
  );

  try {
    await loadTerrainDEM(activeMapId);
  } catch (err) {
    loadingTracker.endBatch();
    bootEl.classList.add('error');
    setBootOverlaySafe(
      bootEl,
      tr('Erreur de chargement du relief', 'Error loading terrain data'),
      err instanceof Error ? err.message : String(err)
    );
    return;
  }

  const bathymetryTex = createBathymetryTexture(activeMapId);
  const sky = new SkyAtmosphere(scene);
  const initGeo = MAP_GEO_COORDS[activeMapId];
  sky.setGeoLocation(initGeo.lat, initGeo.lon);
  sky.setFogScale(
    activeMapId === 'stbarth'
      ? 0.42
      : activeMapId === 'fastnet'
        ? 0.52
        : activeMapId === 'solent'
          ? 0.58
          : 0.50
  );
  const ocean = new OceanMesh(
    bathymetryTex,
    activeCfg.worldHalfSize,
    activeCfg.isFreshwater,
    Boolean(activeCfg.isTropical)
  );
  const syncOceanBoatScale = (bId: BoatId) => {
    const spec = getBoatSpec(bId);
    const r = spec.rigType;
    const lenS = bId === 'victory' ? 3.92 : r === 'frigate_3m' ? 2.95 : r === 'dutch_jacht' ? 1.26 : 1.0;
    const beamS = bId === 'victory' ? 4.02 : r === 'frigate_3m' ? 2.75 : r === 'dutch_jacht' ? 1.42 : 1.0;
    ocean.setBoatClass(r === 'fife15mr', lenS, beamS);
    ocean.setHullProfile(spec.waterline);
    const shadowHalf = bId === 'victory' ? 74 : r === 'frigate_3m' ? 56 : r === 'dutch_jacht' ? 36 : 28;
    const shadowFocusY = bId === 'victory' ? 16 : r === 'frigate_3m' ? 12 : r === 'dutch_jacht' ? 7 : 4.5;
    sky.setShadowFrustum(shadowHalf, shadowFocusY);
  };
  syncOceanBoatScale(activeBoatId);
  ocean.setSunLight(sky.sunLight);
  scene.add(ocean.mesh);
  const archipelago = new ArchipelagoWorld(scene);
  const boat = new TallyHoBoat(scene, activeBoatId, false);
  const remoteFleet = new RemoteFleetManager(scene);

  let activeQuality: QualityLevel = loadSavedQuality();
  const initialProfile = getEffectiveQualityProfile(activeQuality, isMobileDevice);
  const planarReflection = new PlanarWaterReflection(initialProfile.planarReflectionSize);
  const waterRefraction = new UnderwaterRefractionPass();
  const refractionScaleFor = (profile: QualityProfile): number =>
    profile.level === 'hd' ? 0.75 : profile.level === 'med' ? 0.50 : 0;
  let composer: EffectComposer | null = null;
  let composerRT: THREE.WebGLRenderTarget | null = null;
  let bloomPass: UnrealBloomPass | null = null;

  const rebuildPostProcessing = (profile: QualityProfile) => {
    composer?.dispose();
    composerRT?.dispose();
    composer = null;
    composerRT = null;
    bloomPass = null;
    if (!profile.enableBloom) return;

    const w = Math.max(1, window.innerWidth);
    const h = Math.max(1, window.innerHeight);
    composerRT = new THREE.WebGLRenderTarget(w, h, {
      type: THREE.HalfFloatType,
      samples: profile.msaaSamples,
    });
    composer = new EffectComposer(renderer, composerRT);
    composer.setPixelRatio(Math.min(window.devicePixelRatio || 1, profile.pixelRatioCap));
    composer.setSize(w, h);
    composer.addPass(new RenderPass(scene, camera));
    bloomPass = new UnrealBloomPass(new THREE.Vector2(w, h), 0.14, 0.45, 1.15);
    composer.addPass(bloomPass);
    composer.addPass(new OutputPass());
  };

  let lastViewportW = 0;
  let lastViewportH = 0;
  let lastViewportDpr = 0;

  const syncViewportSize = (force = false) => {
    const profile = getEffectiveQualityProfile(activeQuality, isMobileDevice);
    const w = Math.max(1, Math.round(appEl.clientWidth || window.innerWidth));
    const h = Math.max(1, Math.round(appEl.clientHeight || window.innerHeight));
    const dpr = Math.min(window.devicePixelRatio || 1, profile.pixelRatioCap);
    if (!force && w === lastViewportW && h === lastViewportH && Math.abs(dpr - lastViewportDpr) < 0.001) {
      return;
    }
    lastViewportW = w;
    lastViewportH = h;
    lastViewportDpr = dpr;

    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setPixelRatio(dpr);
    renderer.setSize(w, h, false);
    waterRefraction.setQualityScale(refractionScaleFor(profile), w, h);
    if (composer) {
      composer.setPixelRatio(dpr);
      composer.setSize(w, h);
      bloomPass?.setSize(w, h);
    }
  };

  const applyQuality = (level: QualityLevel) => {
    activeQuality = level;
    saveQuality(level);
    const profile = getEffectiveQualityProfile(level, isMobileDevice);
    if (profile.shadowMapSize <= 0) {
      renderer.shadowMap.enabled = false;
      sky.sunLight.castShadow = false;
    } else {
      renderer.shadowMap.enabled = true;
      sky.sunLight.castShadow = true;
      sky.setShadowMapSize(profile.shadowMapSize);
    }
    ocean.setQuality(profile);
    sky.setCloudQualitySteps(isMobileDevice ? (level === 'hd' ? 8 : 5) : level === 'hd' ? 10 : level === 'med' ? 8 : 5);
    archipelago.setQuality(profile);
    planarReflection.setSize(profile.planarReflectionSize);
    rebuildPostProcessing(profile);
    syncViewportSize(true);
  };
  applyQuality(activeQuality);

  window.addEventListener('resize', () => syncViewportSize());
  window.addEventListener('orientationchange', () => syncViewportSize(true));
  document.addEventListener('fullscreenchange', () => syncViewportSize(true));
  document.addEventListener('webkitfullscreenchange', () => syncViewportSize(true));
  if ('ResizeObserver' in window) {
    new ResizeObserver(() => syncViewportSize()).observe(appEl);
  }

  if (activeWeatherId !== 'nordic') {
    sky.applyPreset(WEATHER_PRESETS[activeWeatherId]);
  }
  if (typeof savedSession?.timeOfDayHours === 'number') {
    sky.setTimeOfDay(savedSession.timeOfDayHours);
  }
  if (typeof savedSession?.cloudCover === 'number') {
    sky.setCloudCover(savedSession.cloudCover);
  }

  try {
    await Promise.all([
      boat.loadModel(),
      archipelago.loadMap(activeMapId),
      sky.loadPresetHDRI(renderer, activeWeatherId).then((tex) => ocean.setSkyEnvTexture(tex)),
    ]);
  } catch (err) {
    loadingTracker.endBatch();
    bootEl.classList.add('error');
    setBootOverlaySafe(
      bootEl,
      tr('Erreur de chargement de la scène 3D', 'Error loading 3D scene'),
      err instanceof Error ? err.message : String(err)
    );
    return;
  }

  loadingTracker.endBatch();
  finishAndHideBootOverlay(tr('Prêt !', 'Ready!'));

  const physics = new SailingPhysics();
  physics.setBoatProfile(activeBoatId);
  const camCtrl = new CameraController();
  camCtrl.setBoatId(activeBoatId);
  const audio = new SoundEngine();
  const regatta = new RegattaSystem(scene, {
    onBeep: (high) => audio.playRegattaBeep(high),
    onHorn: (double) => audio.playRegattaHorn(double),
    onMarkChime: () => audio.playMarkChime(),
    onToast: (msg, dur) => physics.showToast(msg, dur),
  });
  let paused = false;
  let simTime = 0;

  if (savedSession) {
    // Guard against legacy Kerrera saved coordinates that now sit on land in Firth of Clyde
    const savedOnWater =
      Math.abs(savedSession.x) < activeCfg.worldHalfSize - 250 &&
      Math.abs(savedSession.z) < activeCfg.worldHalfSize - 250 &&
      getTerrainHeight(savedSession.x, savedSession.z) <= -3.0;
    if (savedOnWater) {
      physics.importSaveData(savedSession);
    }
  }

  const persistSession = () => {
    try {
      const data = physics.exportSaveData(activeWeatherId);
      data.timeOfDayHours = sky.timeOfDayHours;
      data.cloudCover = sky.cloudCoverValue;
      localStorage.setItem(SAVE_KEY, JSON.stringify(data));
    } catch {
      // Ignore storage quota errors
    }
  };

  const setPaused = (next: boolean) => {
    paused = next;
    hud.setPaused(paused);
    audio.setPaused(paused || hud.welcomeOpen);
    pwa.setWakeLockActive(!paused && !hud?.welcomeOpen);
    if (paused) persistSession();
    return paused;
  };

  const applySelection = (sel: StartSelection) => {
    if (sel.kind === 'resume_current') {
      return;
    }
    if (sel.kind === 'saved') {
      const cfgNow = getActiveMapConfig();
      const savedOk =
        Math.abs(sel.session.x) < cfgNow.worldHalfSize - 250 &&
        Math.abs(sel.session.z) < cfgNow.worldHalfSize - 250 &&
        getTerrainHeight(sel.session.x, sel.session.z) <= -3.0;
      if (savedOk) {
        physics.importSaveData(sel.session);
      } else {
        physics.reset(physics.state.realisticTiller);
      }
    } else if (sel.kind === 'location') {
      physics.applyStartLocation(sel.location);
    } else if (sel.kind === 'custom') {
      physics.applyCustomPosition(sel.x, sel.z);
    }
    camCtrl.resetHelmLook();
    persistSession();
  };

  let hud!: NauticalHud;
  let applyingRemoteEnv = false;

  const buildBoatSyncState = (): BoatSyncState => {
    const s = physics.state;
    return {
      x: s.x,
      z: s.z,
      vx: s.vx,
      vz: s.vz,
      heading: s.heading,
      yHeave: s.yHeave,
      heel: s.heel,
      pitch: s.pitch,
      speedKts: s.speedKts,
      sailHoist: s.sailHoist,
      boomAngle: s.boomAngle,
      tillerAngle: s.tillerAngle,
      tack: s.tack,
      headsailSide: s.headsailSide,
      headsailTrim: s.headsailTrim,
      mainTrim: s.mainSheet,
      luffFactor: s.luffFactor,
      windPressure: s.windPressure,
      anchorDeployed: s.anchorDeployed,
      anchorSeabedDepth: s.depthUnderKeel,
      motorOn: s.motorOn,
      spinnakerHoist: s.spinnakerHoist,
      spinnakerPoleSide: s.spinnakerPoleSide,
    };
  };

  const buildEnvSyncState = (): EnvSyncState => ({
    mapId: activeMapId,
    weatherPresetId: activeWeatherId,
    baseWindSpeedKts: physics.state.baseWindSpeedKts,
    baseWindDirDeg: physics.state.baseWindDirDeg,
    gustiness: physics.state.gustiness,
    timeOfDayHours: sky.timeOfDayHours,
    cloudCover: sky.cloudCoverValue,
    simTime,
  });

  let mapSwitchInFlight: { target: MapId; promise: Promise<void> } | null = null;

  let liveWeatherActive = false;
  let liveWeatherTimer: number | null = null;
  const disableLiveWeather = () => {
    if (!liveWeatherActive) return;
    liveWeatherActive = false;
    if (liveWeatherTimer !== null) {
      window.clearInterval(liveWeatherTimer);
      liveWeatherTimer = null;
    }
    sky.clearLiveSolarAngles();
    hud.setLiveWeatherState(false, false, '');
  };
  const refreshLiveWeather = async (showToastMsg = false) => {
    hud.setLiveWeatherState(true, true, tr('Synchronisation Open-Meteo…', 'Syncing Open-Meteo…'));
    try {
      const data = await fetchLiveWeather(activeMapId);
      if (!liveWeatherActive || data.mapId !== activeMapId) return;
      physics.state.baseWindSpeedKts = data.windSpeedSimKts;
      physics.state.baseWindDirDeg = data.windDirDeg;
      physics.state.gustiness = data.gustiness;
      sky.applyLiveCloudLayers(
        data.skyPresetId,
        data.cloudCover,
        data.lowCloud,
        data.highCloud,
        data.aerosol,
        data.storminess
      );
      sky.setLiveSolarAngles(data.solar.elevationDeg, data.solar.azimuthDeg, data.localHours);
      hud.syncEnvironmentControls(
        data.windSpeedSimKts,
        data.windDirDeg,
        data.localHours,
        data.cloudCover,
        data.gustiness
      );
      const loc = tr(data.locationLabelFr, data.locationLabelEn);
      const sum = tr(data.summaryFr, data.summaryEn);
      const spdUnit = tr('nds', 'kts');
      const statusLine = `${loc} · ${data.localTimeStr} · ${data.windSpeedKts} ${spdUnit} ${String(data.windDirDeg).padStart(3, '0')}° · ${data.temperatureC}°C · ${sum}`;
      hud.setLiveWeatherState(true, false, statusLine, data.skyPresetId);
      sendEnvIfHost();
      if (showToastMsg) {
        physics.showToast(tr(`Météo réelle : ${statusLine}`, `Live Weather: ${statusLine}`), 3.4);
      }
    } catch (err) {
      console.warn('Live weather fetch failed:', err);
      disableLiveWeather();
      physics.showToast(tr('Météo réelle indisponible (hors-ligne)', 'Live weather unavailable (offline)'), 2.8);
    }
  };

  const switchMap = async (nextMapId: MapId): Promise<void> => {
    if (mapSwitchInFlight) {
      if (mapSwitchInFlight.target === nextMapId) {
        return mapSwitchInFlight.promise;
      }
      await mapSwitchInFlight.promise;
      if (activeMapId === nextMapId) return;
    }

    const run = async () => {
      activeMapId = nextMapId;
      const cfg = setActiveMap(nextMapId);
      showBootOverlay(5, tr('Chargement du bassin…', 'Loading sea area…'));
      loadingTracker.beginBatch(
        getExpectedBootUrls(nextMapId, null, false, activeBoatId),
        5,
        95,
        (info) => updateBootProgress(bootEl!, info.pct, info.stage, info.loadedBytes, info.totalBytes)
      );
      try {
        await loadTerrainDEM(nextMapId);
        const nextBath = createBathymetryTexture(nextMapId);
        ocean.setMapSurface(nextBath, cfg.worldHalfSize, cfg.isFreshwater, Boolean(cfg.isTropical));
        const nextGeo = MAP_GEO_COORDS[nextMapId];
        sky.setGeoLocation(nextGeo.lat, nextGeo.lon);
        sky.setFogScale(
          nextMapId === 'stbarth'
            ? 0.42
            : nextMapId === 'fastnet'
              ? 0.52
              : nextMapId === 'solent'
                ? 0.58
                : 0.50
        );
        if (nextMapId !== 'solent') {
          regatta.clearRace();
          if (!applyingRemoteEnv && multiplayer.getIsHost()) {
            multiplayer.sendRegatta(null);
          }
        }
        await archipelago.loadMap(nextMapId);
        physics.reset(physics.state.realisticTiller);
        if (nextMapId === 'stbarth') {
          physics.state.baseWindSpeedKts = 16;
          physics.state.baseWindDirDeg = 75;
          physics.state.gustiness = 0.16;
        }
        if (liveWeatherActive) {
          void refreshLiveWeather(true);
        }
        camCtrl.resetHelmLook();
        persistSession();
        if (!applyingRemoteEnv && multiplayer.getIsHost()) {
          multiplayer.sendEnv(buildEnvSyncState());
        }
      } finally {
        loadingTracker.endBatch();
        finishAndHideBootOverlay(tr('Bassin chargé', 'Sea area ready'));
      }
    };

    const p = run().finally(() => {
      if (mapSwitchInFlight?.promise === p) {
        mapSwitchInFlight = null;
      }
    });
    mapSwitchInFlight = { target: nextMapId, promise: p };
    return p;
  };

  const findClearSpawnSpot = (
    anchorX: number,
    anchorZ: number,
    anchorHeading: number,
    peers: RemotePeer[]
  ): { x: number; z: number } => {
    const fwdX = Math.sin(anchorHeading);
    const fwdZ = -Math.cos(anchorHeading);
    const rightX = Math.cos(anchorHeading);
    const rightZ = Math.sin(anchorHeading);
    const aabbs = getActiveMapConfig().aabbs;

    const candidates: readonly [number, number][] = [
      [28, 0],
      [-28, 0],
      [28, -22],
      [-28, -22],
      [46, 0],
      [-46, 0],
      [0, -34],
      [0, 34],
      [46, -30],
      [-46, -30],
      [64, 0],
      [-64, 0],
    ];

    const isClear = (tx: number, tz: number, checkHarbor: boolean): boolean => {
      if (getTerrainHeight(tx, tz) > -3.0) return false;
      for (const p of peers) {
        const dx = tx - p.render.x;
        const dz = tz - p.render.z;
        if (dx * dx + dz * dz < 20.0 * 20.0) return false;
      }
      if (checkHarbor) {
        for (const box of aabbs) {
          if (tx >= box.minX - 6 && tx <= box.maxX + 6 && tz >= box.minZ - 6 && tz <= box.maxZ + 6) {
            return false;
          }
        }
      }
      return true;
    };

    for (const [rightM, fwdM] of candidates) {
      const tx = anchorX + rightX * rightM + fwdX * fwdM;
      const tz = anchorZ + rightZ * rightM + fwdZ * fwdM;
      if (isClear(tx, tz, true)) return { x: tx, z: tz };
    }

    let bestSpot: { x: number; z: number } | null = null;
    let bestDepth = -Infinity;
    for (const [rightM, fwdM] of candidates) {
      const tx = anchorX + rightX * rightM + fwdX * fwdM;
      const tz = anchorZ + rightZ * rightM + fwdZ * fwdM;
      let tooClose = false;
      for (const p of peers) {
        const dx = tx - p.render.x;
        const dz = tz - p.render.z;
        if (dx * dx + dz * dz < 20.0 * 20.0) {
          tooClose = true;
          break;
        }
      }
      if (tooClose) continue;
      const depth = -getTerrainHeight(tx, tz);
      if (depth > bestDepth) {
        bestDepth = depth;
        bestSpot = { x: tx, z: tz };
      }
    }

    return bestSpot ?? { x: anchorX + rightX * 32, z: anchorZ + rightZ * 32 };
  };

  const separateIfOverlappingPeers = (peers: RemotePeer[]) => {
    if (peers.length === 0) return;
    const st = physics.state;
    let nearest: RemotePeer | null = null;
    let bestDistSq = 18.0 * 18.0;
    for (const p of peers) {
      const dx = st.x - p.render.x;
      const dz = st.z - p.render.z;
      const d2 = dx * dx + dz * dz;
      if (d2 < bestDistSq) {
        bestDistSq = d2;
        nearest = p;
      }
    }
    if (!nearest) return;

    const spot = findClearSpawnSpot(nearest.render.x, nearest.render.z, nearest.render.heading, peers);
    st.x = spot.x;
    st.z = spot.z;
    if (st.anchorState === 'MOORED') {
      st.anchorState = 'STOWED';
      st.anchorDeployed = 0;
    }
    camCtrl.resetHelmLook();
    physics.showToast(
      tr(`Position décalée à couple de ${nearest.name}`, `Shifted clear alongside ${nearest.name}`),
      2.8
    );
  };

  let joinedRoomCode: string | null = null;

  const multiplayer = new MultiplayerClient({
    getBoatState: () => buildBoatSyncState(),
    getEnvState: () => buildEnvSyncState(),
    onStatusChange: (status) => {
      const isNewRoomEntry = Boolean(
        status.connected && status.roomCode && status.roomCode !== joinedRoomCode
      );
      if (status.connected && status.roomCode) {
        joinedRoomCode = status.roomCode;
      } else if (!status.reconnecting) {
        joinedRoomCode = null;
      }
      if (isNewRoomEntry && status.peers.length > 0) {
        separateIfOverlappingPeers(status.peers);
      }
      hud?.setMultiplayerStatus(status, physics.state.x, physics.state.z);
      if (!status.connected) {
        remoteFleet.disposeAll();
        physics.setRemoteBoats([]);
        hud?.setChartRemoteBoats([]);
        ocean.setRemoteBoats([], 0, 0);
      }
    },
    onRegattaSync: async (cfg) => {
      if (cfg?.active && activeMapId !== 'solent') {
        applyingRemoteEnv = true;
        try {
          await switchMap('solent');
          hud?.refreshMapUI(false);
        } finally {
          applyingRemoteEnv = false;
        }
      }
      regatta.applyRemoteConfig(cfg);
      if (cfg) {
        hud?.syncRegattaSelection(cfg.courseId, cfg.length, cfg.startMode);
      }
    },
    onPeerRegattaProgress: (peerId, progress) => {
      regatta.setPeerProgress(peerId, progress);
    },
    onEnvSync: async (env) => {
      applyingRemoteEnv = true;
      try {
        if (env.mapId !== activeMapId) {
          await switchMap(env.mapId);
          hud?.refreshMapUI(false);
          separateIfOverlappingPeers(multiplayer.getStatus().peers);
        }
        const presetId = env.weatherPresetId as WeatherPresetId;
        if (WEATHER_PRESETS[presetId] && presetId !== activeWeatherId) {
          activeWeatherId = presetId;
          sky.applyPreset(WEATHER_PRESETS[presetId]);
          void sky.loadPresetHDRI(renderer, presetId).then((tex) => {
            if (activeWeatherId === presetId) {
              ocean.setSkyEnvTexture(tex);
            }
          });
        }
        physics.state.baseWindSpeedKts = env.baseWindSpeedKts;
        physics.state.baseWindDirDeg = env.baseWindDirDeg;
        physics.state.gustiness = env.gustiness;
        if (!multiplayer.getIsHost() && typeof env.simTime === 'number' && Math.abs(simTime - env.simTime) > 1.5) {
          simTime = env.simTime;
        }
        sky.setTimeOfDay(env.timeOfDayHours);
        sky.setCloudCover(env.cloudCover);
        hud?.syncEnvironmentControls(
          env.baseWindSpeedKts,
          env.baseWindDirDeg,
          env.timeOfDayHours,
          env.cloudCover,
          env.gustiness
        );
      } finally {
        applyingRemoteEnv = false;
      }
    },
    onChat: (msg) => {
      hud?.appendMultiChat(msg);
      if (hud && !hud.multiOpen) {
        physics.showToast(`📻 ${msg.name}: ${msg.text}`, 3.5);
      }
    },
    onToast: (msg, dur) => physics.showToast(msg, dur),
  });

  const isGuestLocked = () => !applyingRemoteEnv && multiplayer.isInRoom() && !multiplayer.getIsHost();

  const sendEnvIfHost = () => {
    if (!applyingRemoteEnv && multiplayer.getIsHost()) {
      multiplayer.sendEnv(buildEnvSyncState());
    }
  };

  const lensFlare = new LensFlareOverlay(appEl);
  const lensSpray = new LensSprayOverlay(appEl);
  window.addEventListener('resize', () => {
    lensFlare.resize();
    lensSpray.resize();
  });

  const gamepad = new GamepadController({
    onConnectionChange: (connected, family, id) => {
      hud?.setGamepadUiState(gamepad.inputMode, family, connected, id);
      const lbl = getGamepadLabels(family);
      if (connected) {
        physics.showToast(
          gamepad.settings.enabled
            ? `🎮 ${tr('Manette connectée', 'Controller connected')} (${lbl.familyLabel})`
            : `🎮 ${tr('Contrôleur détecté (désactivé — cliquez 🎮 pour l’activer)', 'Controller detected (disabled — click 🎮 to enable)')}`,
          3.4
        );
      } else {
        physics.showToast(`🎮 ${tr('Manette déconnectée', 'Controller disconnected')}`, 2.6);
      }
    },
    onInputModeChange: (mode, family) => {
      hud?.setGamepadUiState(mode, family, gamepad.connected, gamepad.controllerId);
    },
  });

  hud = new NauticalHud(
    appEl,
    savedSession,
    activeQuality,
    { volume: audio.volume, muted: audio.muted },
    {
    onSelectMap: async (nextMapId) => {
      if (isGuestLocked()) return;
      await switchMap(nextMapId);
    },
    onQualityChange: (level) => {
      applyQuality(level);
      hud.setQuality(level);
    },
    onLaunch: (sel) => {
      audio.unlock();
      applySelection(sel);
      setPaused(false);
    },
    onReposition: (sel) => {
      audio.unlock();
      applySelection(sel);
      setPaused(false);
    },
    onSelectWeather: (preset) => {
      if (isGuestLocked()) return;
      activeWeatherId = preset.id;
      sky.applyPreset(preset);
      void sky.loadPresetHDRI(renderer, preset.id).then((tex) => {
        if (activeWeatherId === preset.id) {
          ocean.setSkyEnvTexture(tex);
        }
      });
      disableLiveWeather();
      physics.state.baseWindSpeedKts = preset.windSpeedKts;
      physics.state.baseWindDirDeg = preset.windDirDeg;
      physics.state.gustiness = preset.gustiness;
      sendEnvIfHost();
      physics.showToast(
        tr(
          `Météo : ${preset.label} (${preset.windSpeedKts} nds)`,
          `Weather: ${preset.labelEn} (${preset.windSpeedKts} kts)`
        )
      );
    },
    onWindChange: (speedKts, dirDeg, gustiness) => {
      if (isGuestLocked()) return;
      physics.state.baseWindSpeedKts = speedKts;
      physics.state.baseWindDirDeg = dirDeg;
      physics.state.gustiness = gustiness;
      sendEnvIfHost();
    },
    onTimeOfDayChange: (hours) => {
      if (isGuestLocked()) return;
      sky.setTimeOfDay(hours);
      sendEnvIfHost();
    },
    onCloudCoverChange: (cover) => {
      if (isGuestLocked()) return;
      sky.setCloudCover(cover);
      sendEnvIfHost();
    },
    onSkyCloudPresetChange: (presetId) => {
      if (isGuestLocked()) return;
      sky.applySkyCloudPreset(presetId);
      sendEnvIfHost();
    },
    onToggleLiveWeather: () => {
      if (isGuestLocked()) return;
      if (liveWeatherActive) {
        disableLiveWeather();
        physics.showToast(tr('Météo réelle désactivée (mode manuel)', 'Live weather off (manual mode)'), 2.2);
      } else {
        liveWeatherActive = true;
        void refreshLiveWeather(true);
        if (liveWeatherTimer !== null) window.clearInterval(liveWeatherTimer);
        liveWeatherTimer = window.setInterval(() => {
          if (liveWeatherActive && !isGuestLocked()) {
            void refreshLiveWeather(false);
          }
        }, 600_000);
      }
    },
    onToggleTillerMode: (realistic) => {
      physics.state.realisticTiller = realistic;
      if (!hud.welcomeOpen) {
        physics.showToast(
          realistic
            ? tr('Barre franche réaliste activée (souris gauche = cap à droite)', 'Realistic tiller enabled (drag left = bow turns starboard)')
            : tr('Souris inversée / intuitive (souris gauche = cap à gauche)', 'Intuitive steering enabled (drag left = bow turns port)')
        );
      }
    },
    onToggleCamera: () => {
      const m = camCtrl.toggleMode();
      physics.showToast(
        m === 'HELM'
          ? tr('Vue : À la barre', 'View: At the Helm')
          : tr('Vue : Drone (Overlook)', 'View: Overlook Camera')
      );
    },
    onToggleMotor: () => {
      audio.unlock();
      physics.toggleMotor();
    },
    onSetMotorGear: (gear) => {
      audio.unlock();
      physics.setMotorGear(gear);
    },
    onSetMotorPower: (power) => {
      physics.setMotorPower(power);
    },
    onToggleSpinnaker: () => physics.toggleSpinnaker(),
    onToggleAnchorSmart: () => {
      audio.unlock();
      const st = physics.state.anchorState;
      if (st === 'ANCHORED' || st === 'MOORED' || st === 'DROPPING') {
        physics.raiseAnchor();
      } else {
        physics.dropAnchor();
      }
    },
    onCenterTiller: () => {
      camCtrl.resetHelmLook();
      physics.state.tillerTarget = 0;
      physics.showToast(tr('Barre franche centrée', 'Tiller centered'));
    },
    onToggleAutopilot: () => physics.toggleAutopilot(),
    onTogglePause: () => setPaused(!paused),
    onOpenMenu: () => {
      setPaused(true);
    },
    onToggleMute: () => {
      audio.unlock();
      audio.setMuted(!audio.muted);
      return { volume: audio.volume, muted: audio.muted };
    },
    onVolumeChange: (vol) => {
      audio.unlock();
      audio.setVolume(vol);
    },
    onSelectBoat: async (nextBoatId) => {
      if (nextBoatId === activeBoatId) return;
      activeBoatId = nextBoatId;
      saveBoatId(nextBoatId);
      physics.setBoatProfile(nextBoatId);
      camCtrl.setBoatId(nextBoatId);
      syncOceanBoatScale(nextBoatId);
      await boat.switchBoat(nextBoatId);
      boat.clearSailOverrides();
      refreshFurledSailsBar();
      hud.setBoatSelection(nextBoatId);
      multiplayer.sendBoatMeta(nextBoatId, loadSavedSailorName());
      const spec = getBoatSpec(nextBoatId);
      physics.showToast(`⛵ ${spec.name} (${spec.year}) — ${tr(spec.rigLabelFr, spec.rigLabelEn)}`);
    },
    onMultiCreate: (name) => {
      saveSailorName(name);
      void multiplayer.createRoom(name, activeBoatId, buildBoatSyncState(), buildEnvSyncState());
    },
    onMultiJoin: (code, name) => {
      saveSailorName(name);
      void multiplayer.joinRoom(code, name, activeBoatId, buildBoatSyncState());
    },
    onMultiLeave: () => {
      multiplayer.leaveRoom();
      remoteFleet.disposeAll();
      physics.setRemoteBoats([]);
      hud.setChartRemoteBoats([]);
      ocean.setRemoteBoats([], 0, 0);
    },
    onMultiSendChat: (text) => {
      multiplayer.sendChat(text);
    },
    onMultiJoinHostPos: () => {
      audio.unlock();
      setPaused(false);
      const host = multiplayer.getHostPeer();
      if (!host) {
        physics.showToast(tr('Hôte introuvable dans le salon.', 'Host not found in room.'));
        return;
      }
      const spot = findClearSpawnSpot(
        host.render.x,
        host.render.z,
        host.render.heading,
        multiplayer.getStatus().peers
      );
      const st = physics.state;
      st.x = spot.x;
      st.z = spot.z;
      st.vx = host.render.vx;
      st.vz = host.render.vz;
      st.heading = host.render.heading;
      st.speedKts = host.render.speedKts;
      st.sailHoist = host.render.sailHoist;
      st.mainSheet = host.render.mainTrim;
      st.anchorState = 'STOWED';
      st.anchorDeployed = 0;
      camCtrl.resetHelmLook();
      physics.showToast(
        tr(`En route bord à bord avec ${host.name} !`, `Sailing alongside ${host.name}!`),
        3.2
      );
    },
    onToggleFullscreen: async () => {
      const res = await pwa.toggleFullscreen();
      if (res === 'ios_guide') {
        physics.showToast(
          tr(
            'Sur iPhone/iPad : touchez Partager (⬆) puis « Sur l’écran d’accueil » pour lancer en plein écran.',
            'On iPhone/iPad: tap Share (⬆) then "Add to Home Screen" for true fullscreen.'
          ),
          5.5
        );
      } else if (res === 'unsupported') {
        physics.showToast(
          tr(
            'Plein écran bloqué par ce navigateur (utilisez F11 ou installez l’app).',
            'Fullscreen unavailable in this browser (try F11 or Install App).'
          ),
          4.0
        );
      }
    },
    onInstallApp: async () => {
      const res = await pwa.promptInstall();
      if (res === 'ios_guide') {
        physics.showToast(
          tr(
            'iOS Safari : touchez Partager (⬆) puis « Sur l’écran d’accueil » pour installer Tally Ho.',
            'iOS Safari: tap Share (⬆) then "Add to Home Screen" to install Tally Ho.'
          ),
          6.0
        );
      } else if (res === 'accepted') {
        physics.showToast(
          tr('Application Tally Ho installée !', 'Tally Ho app installed!'),
          3.5
        );
      }
    },
    onRegattaLaunch: (courseId, length, startMode) => {
      if (isGuestLocked() || activeMapId !== 'solent') return;
      audio.unlock();
      const cfg = regatta.startRace(
        courseId,
        length,
        startMode,
        physics.state.baseWindDirDeg
      );
      if (multiplayer.getIsHost()) {
        multiplayer.sendRegatta(cfg);
      }
    },
    onRegattaStop: () => {
      if (isGuestLocked()) return;
      regatta.clearRace();
      if (multiplayer.getIsHost()) {
        multiplayer.sendRegatta(null);
      }
    },
    onRegattaGoToStart: () => {
      const pose = regatta.getStartApproachPose();
      if (!pose) return;
      audio.unlock();
      setPaused(false);
      const st = physics.state;
      st.x = pose.x;
      st.z = pose.z;
      st.vx = 0;
      st.vz = 0;
      st.heading = pose.heading;
      st.sailHoist = 1.0;
      st.mainSheet = 0.25;
      st.anchorState = 'STOWED';
      st.anchorDeployed = 0;
      st.motorOn = false;
      st.motorThrottle = 0;
      camCtrl.resetHelmLook();
      physics.showToast(
        tr('En approche de la ligne de départ ⛵', 'Approaching the starting line ⛵'),
        2.6
      );
    },
    onRegattaToggleLabels: (show) => {
      regatta.setShowLongRangeLabels(show);
    },
    getGamepadSettings: () => gamepad.settings,
    onUpdateGamepadSettings: (patch) => gamepad.updateSettings(patch),
    onTestGamepadRumble: () => gamepad.rumble(0.75, 0.5, 220),
    onCalibrateGamepadNeutral: () => gamepad.calibrateNeutral(),
    onResetGamepadCalibration: () => gamepad.resetCalibration(),
  },
  activeBoatId
  );

  hud.setFullscreenState(pwa.isFullscreen());
  hud.setInstallAvailable(pwa.shouldShowInstallButton());
  pwa.onFullscreenChange((active) => hud.setFullscreenState(active));
  pwa.onInstallAvailabilityChange((show) => hud.setInstallAvailable(show));

  const inviteRoom = new URLSearchParams(window.location.search).get('room');
  if (inviteRoom && inviteRoom.trim()) {
    hud.openMultiplayerModal(inviteRoom.trim());
  }

  const keys = new Set<string>();
  let isCtrlHeld = false;
  let pendingSteerNormX: number | null = null;
  let wasChartOpen = false;
  let chartSteerGraceUntil = 0;
  let leftMouseDown = false;
  let rightMouseDown = false;
  let lastMouseX = 0;
  let lastMouseY = 0;

  const canvas = renderer.domElement;

  // ── Direct-Click Sail Raycasting, Hover Tooltip & Furled-Sail Quick-Hoist Bar ──
  const sailRaycaster = new THREE.Raycaster();
  const sailNdc = new THREE.Vector2();
  let leftDownX = 0;
  let leftDownY = 0;
  let leftDownOnCanvas = false;
  let lastHoverCheckMs = 0;

  const sailHoverTip = document.createElement('div');
  sailHoverTip.style.cssText =
    'position:fixed;z-index:45;pointer-events:none;display:none;padding:5px 10px;border-radius:8px;' +
    'background:rgba(8,20,31,0.88);border:1px solid rgba(212,162,76,0.55);color:#f3ece0;' +
    'font:600 12px/1.35 system-ui,-apple-system,sans-serif;box-shadow:0 4px 14px rgba(0,0,0,0.45);' +
    'backdrop-filter:blur(6px);white-space:nowrap;';
  document.body.appendChild(sailHoverTip);

  const furledSailsBar = document.createElement('div');
  furledSailsBar.style.cssText =
    'position:fixed;left:14px;bottom:94px;z-index:60;display:none;flex-wrap:wrap;align-items:center;gap:6px;max-width:520px;' +
    'padding:6px 9px;border-radius:10px;background:rgba(8,20,31,0.82);border:1px solid rgba(212,162,76,0.42);' +
    'backdrop-filter:blur(8px);box-shadow:0 4px 16px rgba(0,0,0,0.45);pointer-events:auto;';
  document.body.appendChild(furledSailsBar);

  function refreshFurledSailsBar() {
    if (!boat.supportsIndividualSails() || !boat.hasSailOverrides()) {
      furledSailsBar.style.display = 'none';
      furledSailsBar.replaceChildren();
      return;
    }
    const sails = boat.getAllInteractiveSails();
    const furled = sails.filter((sl) => sl.targetHoist < 0.5);
    if (furled.length === 0) {
      furledSailsBar.style.display = 'none';
      furledSailsBar.replaceChildren();
      return;
    }
    furledSailsBar.replaceChildren();
    const hdr = document.createElement('span');
    hdr.textContent = tr('Voiles carguées :', 'Furled sails:');
    hdr.style.cssText = 'color:#9fb6c8;font:600 11px/1.2 system-ui,-apple-system,sans-serif;margin-right:2px;';
    furledSailsBar.appendChild(hdr);
    for (const sl of furled) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = `▲ ${tr(sl.labelFr, sl.labelEn)}`;
      btn.title = tr('Cliquer pour hisser cette voile', 'Click to hoist this sail');
      btn.style.cssText =
        'cursor:pointer;padding:4px 9px;border-radius:7px;border:1px solid rgba(212,162,76,0.55);' +
        'background:rgba(10,24,36,0.84);color:#f3d89c;font:600 11.5px/1.2 system-ui,-apple-system,sans-serif;' +
        'backdrop-filter:blur(6px);';
      btn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        const updated = boat.toggleSail(sl.key);
        if (updated) {
          physics.showToast(
            `⛵ ${tr(updated.labelFr, updated.labelEn)} — ${tr('Hissée', 'Hoisted')}`,
            1.6
          );
        }
        refreshFurledSailsBar();
      });
      furledSailsBar.appendChild(btn);
    }
    const resetBtn = document.createElement('button');
    resetBtn.type = 'button';
    resetBtn.textContent = tr('↻ Tout (↑/↓)', '↻ All (↑/↓)');
    resetBtn.title = tr('Revenir au réglage global des voiles', 'Return to global sail hoist');
    resetBtn.style.cssText =
      'cursor:pointer;padding:4px 9px;border-radius:7px;border:1px solid rgba(148,176,198,0.45);' +
      'background:rgba(14,32,46,0.82);color:#cbd9e6;font:600 11.5px/1.2 system-ui,-apple-system,sans-serif;' +
      'backdrop-filter:blur(6px);';
    resetBtn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      boat.clearSailOverrides();
      refreshFurledSailsBar();
      physics.showToast(tr('⛵ Voilure repassée en mode global (↑/↓)', '⛵ Returned to global sail control (↑/↓)'), 1.8);
    });
    furledSailsBar.appendChild(resetBtn);
    furledSailsBar.style.display = 'flex';
  }

  function pickInteractiveSail(clientX: number, clientY: number): string | null {
    if (!boat.supportsIndividualSails()) return null;
    const targets = boat.getInteractiveSailTargets();
    if (targets.length === 0) return null;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    sailNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    sailNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    sailRaycaster.setFromCamera(sailNdc, camera);
    const hits = sailRaycaster.intersectObjects(targets, true);
    for (const h of hits) {
      const k = boat.getSailKeyFromObject(h.object);
      if (k) return k;
    }
    return null;
  }

  function hideSailHover() {
    boat.setHoveredSail(null);
    sailHoverTip.style.display = 'none';
    if (canvas.style.cursor === 'pointer') canvas.style.cursor = '';
  }

  canvas.addEventListener('contextmenu', (e) => e.preventDefault());

  canvas.addEventListener('mousedown', (e) => {
    audio.unlock();
    if (e.button === 0) {
      if (!(e.target as HTMLElement | null)?.closest?.('.gp-virtual-pad')) {
        gamepad.notifyKeyboardOrMouseActivity();
      }
      leftMouseDown = true;
      leftDownOnCanvas = true;
      leftDownX = e.clientX;
      leftDownY = e.clientY;
      lastMouseX = e.clientX;
      lastMouseY = e.clientY;
    } else if (e.button === 2) {
      rightMouseDown = true;
      lastMouseX = e.clientX;
      lastMouseY = e.clientY;
    }
  });

  window.addEventListener('mouseup', (e) => {
    if (e.button === 0) {
      const wasShortClick =
        leftDownOnCanvas &&
        Math.hypot(e.clientX - leftDownX, e.clientY - leftDownY) < 6 &&
        !hud.welcomeOpen &&
        !hud.chartOpen &&
        !hud.multiOpen &&
        !hud.gamepadOpen;
      leftMouseDown = false;
      leftDownOnCanvas = false;
      if (wasShortClick && boat.supportsIndividualSails()) {
        const key = pickInteractiveSail(e.clientX, e.clientY);
        if (key) {
          const info = boat.toggleSail(key);
          if (info) {
            const action = info.targetHoist > 0.5 ? tr('Hissée', 'Hoisted') : tr('Carguée', 'Furled');
            physics.showToast(`⛵ ${tr(info.labelFr, info.labelEn)} — ${action}`, 1.7);
            refreshFurledSailsBar();
          }
        }
      }
    }
    if (e.button === 2) rightMouseDown = false;
  });

  canvas.addEventListener('dblclick', (e) => {
    if (hud.welcomeOpen || hud.chartOpen || hud.multiOpen) return;
    if (
      camCtrl.mode === 'OVERLOOK' &&
      camCtrl.dronePanOffset.lengthSq() > 0.01 &&
      !pickInteractiveSail(e.clientX, e.clientY)
    ) {
      camCtrl.resetDronePan();
    }
  });

  window.addEventListener('mousemove', (e) => {
    if (hud.welcomeOpen || hud.chartOpen || hud.multiOpen || hud.gamepadOpen) {
      hideSailHover();
      return;
    }

    const dx = e.clientX - lastMouseX;
    const dy = e.clientY - lastMouseY;
    lastMouseX = e.clientX;
    lastMouseY = e.clientY;

    if (rightMouseDown || leftMouseDown) {
      hideSailHover();
      if (camCtrl.mode === 'OVERLOOK' && (rightMouseDown || e.ctrlKey)) {
        camCtrl.panDrone(dx, dy);
      } else {
        camCtrl.lookOrbit(dx, dy);
      }
    } else if (!paused && performance.now() > chartSteerGraceUntil && !(e.target as HTMLElement | null)?.closest?.('.glass, button, input, .welcome-overlay, .chart-modal, .multi-modal, .gp-virtual-pad')) {
      pendingSteerNormX = THREE.MathUtils.clamp((e.clientX / Math.max(1, window.innerWidth)) * 2 - 1, -1, 1);
      const nowMs = performance.now();
      if (boat.supportsIndividualSails() && nowMs - lastHoverCheckMs > 45) {
        lastHoverCheckMs = nowMs;
        const key = pickInteractiveSail(e.clientX, e.clientY);
        if (key) {
          boat.setHoveredSail(key);
          const info = boat.getSailInfo(key);
          if (info) {
            const act = info.targetHoist > 0.5 ? tr('Cliquer pour carguer', 'Click to furl') : tr('Cliquer pour hisser', 'Click to hoist');
            sailHoverTip.textContent = `⛵ ${tr(info.labelFr, info.labelEn)} · ${act}`;
            sailHoverTip.style.left = `${Math.min(window.innerWidth - 260, e.clientX + 16)}px`;
            sailHoverTip.style.top = `${Math.max(12, e.clientY - 34)}px`;
            sailHoverTip.style.display = 'block';
            canvas.style.cursor = 'pointer';
          }
        } else {
          hideSailHover();
        }
      } else if (sailHoverTip.style.display === 'block') {
        sailHoverTip.style.left = `${Math.min(window.innerWidth - 260, e.clientX + 16)}px`;
        sailHoverTip.style.top = `${Math.max(12, e.clientY - 34)}px`;
      }
    } else {
      hideSailHover();
    }
  });

  canvas.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      camCtrl.zoom(e.deltaY < 0 ? 1 : -1);
    },
    { passive: false }
  );

  let touchMode: 'none' | 'single' | 'pinch' = 'none';
  let lastTouchX = 0;
  let lastTouchY = 0;
  let lastPinchDist = 0;
  let lastPinchMidX = 0;
  let lastPinchMidY = 0;

  const touchDistAndMid = (t0: Touch, t1: Touch) => {
    const dx = t1.clientX - t0.clientX;
    const dy = t1.clientY - t0.clientY;
    return {
      dist: Math.hypot(dx, dy),
      midX: (t0.clientX + t1.clientX) * 0.5,
      midY: (t0.clientY + t1.clientY) * 0.5,
    };
  };

  canvas.addEventListener(
    'touchstart',
    (e) => {
      audio.unlock();
      if (hud.welcomeOpen || hud.chartOpen || hud.multiOpen) return;
      e.preventDefault();
      if (e.touches.length === 1) {
        touchMode = 'single';
        lastTouchX = e.touches[0].clientX;
        lastTouchY = e.touches[0].clientY;
        if (!paused && camCtrl.mode === 'HELM') {
          pendingSteerNormX = THREE.MathUtils.clamp((lastTouchX / Math.max(1, window.innerWidth)) * 2 - 1, -1, 1);
        }
      } else if (e.touches.length >= 2) {
        touchMode = 'pinch';
        const pm = touchDistAndMid(e.touches[0], e.touches[1]);
        lastPinchDist = pm.dist;
        lastPinchMidX = pm.midX;
        lastPinchMidY = pm.midY;
      }
    },
    { passive: false }
  );

  canvas.addEventListener(
    'touchmove',
    (e) => {
      if (hud.welcomeOpen || hud.chartOpen || hud.multiOpen) return;
      e.preventDefault();
      if (touchMode === 'single' && e.touches.length === 1) {
        const t = e.touches[0];
        const dx = t.clientX - lastTouchX;
        const dy = t.clientY - lastTouchY;
        lastTouchX = t.clientX;
        lastTouchY = t.clientY;
        if (camCtrl.mode === 'OVERLOOK') {
          camCtrl.lookOrbit(dx * 1.15, dy * 1.15);
        } else if (!paused) {
          pendingSteerNormX = THREE.MathUtils.clamp((t.clientX / Math.max(1, window.innerWidth)) * 2 - 1, -1, 1);
        }
      } else if (e.touches.length >= 2) {
        const pm = touchDistAndMid(e.touches[0], e.touches[1]);
        if (touchMode === 'pinch' && lastPinchDist > 0) {
          const dd = pm.dist - lastPinchDist;
          if (Math.abs(dd) > 0.5) {
            camCtrl.zoom(dd * 0.025);
          }
          camCtrl.lookOrbit((pm.midX - lastPinchMidX) * 1.1, (pm.midY - lastPinchMidY) * 1.1);
        }
        touchMode = 'pinch';
        lastPinchDist = pm.dist;
        lastPinchMidX = pm.midX;
        lastPinchMidY = pm.midY;
      }
    },
    { passive: false }
  );

  const endCanvasTouch = (e: TouchEvent) => {
    if (e.touches.length === 1) {
      touchMode = 'single';
      lastTouchX = e.touches[0].clientX;
      lastTouchY = e.touches[0].clientY;
    } else if (e.touches.length === 0) {
      touchMode = 'none';
      lastPinchDist = 0;
    }
  };
  canvas.addEventListener('touchend', endCanvasTouch, { passive: true });
  canvas.addEventListener('touchcancel', endCanvasTouch, { passive: true });

  window.addEventListener('keydown', (e) => {
    const targetEl = e.target as HTMLElement | null;
    const targetTag = targetEl?.tagName;
    const inputType =
      targetTag === 'INPUT' ? ((targetEl as HTMLInputElement).type || 'text').toLowerCase() : '';
    const isTypingInput =
      targetTag === 'TEXTAREA' ||
      targetTag === 'SELECT' ||
      targetEl?.isContentEditable === true ||
      (targetTag === 'INPUT' &&
        !['range', 'checkbox', 'radio', 'button', 'submit', 'reset'].includes(inputType));
    if (isTypingInput) {
      if (e.code === 'Escape' && hud.multiOpen) {
        targetEl?.blur();
        hud.toggleMultiplayer(false);
      }
      return;
    }
    if (
      targetEl &&
      (targetTag === 'INPUT' || targetTag === 'BUTTON') &&
      typeof targetEl.blur === 'function'
    ) {
      targetEl.blur();
    }

    audio.unlock();
    gamepad.notifyKeyboardOrMouseActivity();
    const code = e.code;
    const ctrl = e.ctrlKey || e.metaKey;
    isCtrlHeld = ctrl;

    if (
      ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(code) ||
      (ctrl && ['KeyA', 'KeyZ', 'KeyM'].includes(code))
    ) {
      e.preventDefault();
    }

    if (e.repeat && ['KeyO', 'KeyH', 'KeyA', 'KeyM', 'KeyN', 'KeyP', 'KeyI', 'KeyC', 'KeyZ', 'KeyU', 'KeyW', 'Space', 'Escape'].includes(code)) {
      return;
    }

    keys.add(code);

    if (code === 'Escape') {
      if (hud.gamepadOpen) {
        hud.closeGamepadModal();
      } else if (hud.multiOpen) {
        hud.toggleMultiplayer(false);
      } else if (hud.chartOpen) {
        hud.toggleChart(false);
      } else if (!hud.welcomeOpen) {
        hud.openMenu();
        setPaused(true);
      } else if (hud.canResume()) {
        hud.resumeFromMenu();
      }
      return;
    }

    if (code === 'KeyU') {
      hud.toggleMultiplayer();
      return;
    }

    if (code === 'Space' && !hud.welcomeOpen) {
      setPaused(!paused);
      return;
    }

    if (code === 'KeyO') {
      const m = camCtrl.toggleMode();
      physics.showToast(
        m === 'HELM'
          ? tr('Vue : À la barre', 'View: At the Helm')
          : tr('Vue : Drone (Overlook)', 'View: Overlook Camera')
      );
    } else if (code === 'KeyH') {
      camCtrl.setMode('HELM');
      camCtrl.resetHelmLook();
      physics.showToast(tr('Vue : À la barre', 'View: At the Helm'));
    } else if (code === 'KeyC') {
      camCtrl.resetHelmLook();
      physics.state.tillerTarget = 0;
      physics.showToast(tr('Barre franche centrée', 'Tiller centered'));
    } else if (code === 'KeyA') {
      if (ctrl) physics.raiseAnchor();
      else physics.dropAnchor();
    } else if (code === 'KeyM') {
      if (ctrl) physics.stopMotor();
      else if (e.shiftKey) physics.toggleReverseMotor();
      else physics.toggleMotor();
    } else if (code === 'KeyZ') {
      camCtrl.zoom(ctrl ? -1.4 : 1.4);
    } else if (code === 'KeyN') {
      hud.toggleChart();
    } else if (code === 'KeyS' && !hud.welcomeOpen) {
      physics.toggleSpinnaker();
    } else if (code === 'KeyP' && !hud.welcomeOpen) {
      physics.toggleAutopilot();
    } else if (code === 'KeyI') {
      hud.toggleHud();
    } else if (code === 'KeyW' && !hud.welcomeOpen) {
      const on = lensSpray.toggleEnabled();
      physics.showToast(
        on
          ? `💦 ${tr('Gouttes sur la caméra activées (W)', 'Camera droplets ON (W)')}`
          : `🧼 ${tr('Essuie-glace : gouttes caméra désactivées (W)', 'Lens Wiper: camera droplets OFF (W)')}`,
        2.4
      );
    }
  });

  window.addEventListener('keyup', (e) => {
    isCtrlHeld = e.ctrlKey || e.metaKey;
    keys.delete(e.code);
  });

  window.addEventListener('beforeunload', persistSession);

  let lastTime = performance.now() / 1000;
  let lastSaveTime = 0;
  let lastMultiUiUpdate = 0;
  let prevGroundWarn = 0;
  let fpsAccum = 0;
  let fpsFrames = 0;
  let renderFrameIdx = 0;
  let lastReflOk = false;
  let lastRefrOk = false;
  let hasRenderedWelcomeFrame = false;

  function frame() {
    requestAnimationFrame(frame);
    if (isMobileDevice && hud.welcomeOpen && hasRenderedWelcomeFrame) {
      return;
    }
    if (hud.welcomeOpen) {
      hasRenderedWelcomeFrame = true;
    }
    syncViewportSize();

    const now = performance.now() / 1000;
    if (wasChartOpen && !hud.chartOpen) {
      pendingSteerNormX = null;
      chartSteerGraceUntil = performance.now() + 650;
    }
    wasChartOpen = hud.chartOpen;
    const frameDt = Math.max(0.001, now - lastTime);
    const rawDt = Math.min(0.08, frameDt);
    lastTime = now;
    const activeDt = paused || hud.welcomeOpen || (hud.chartOpen && !multiplayer.isInRoom()) ? 0 : rawDt;
    simTime += activeDt;

    const gp = gamepad.poll(rawDt);

    // Gamepad edge actions (menu / welcome / modals / sailing toggles)
    if (gp.pressMenu) {
      if (hud.gamepadOpen) {
        hud.closeGamepadModal();
      } else if (hud.multiOpen) {
        hud.toggleMultiplayer(false);
      } else if (hud.chartOpen) {
        hud.toggleChart(false);
      } else if (!hud.welcomeOpen) {
        hud.openMenu();
        setPaused(true);
      } else if (hud.canResume()) {
        hud.resumeFromMenu();
      }
    } else if (hud.welcomeOpen && gp.pressConfirm) {
      audio.unlock();
      hud.triggerStartOrResume();
    } else if (gp.pressBack && (hud.gamepadOpen || hud.chartOpen || hud.multiOpen)) {
      if (hud.gamepadOpen) hud.closeGamepadModal();
      else if (hud.chartOpen) hud.toggleChart(false);
      else if (hud.multiOpen) hud.toggleMultiplayer(false);
    } else if (!hud.welcomeOpen && !hud.gamepadOpen) {
      if (gp.pressChart) {
        hud.toggleChart();
      } else if (!hud.chartOpen && !hud.multiOpen) {
        if (gp.pressViewMode) {
          const m = camCtrl.toggleMode();
          physics.showToast(
            m === 'HELM'
              ? tr('Vue : À la barre', 'View: At the Helm')
              : tr('Vue : Drone (Overlook)', 'View: Overlook Camera')
          );
        }
        if (gp.pressAnchor) {
          audio.unlock();
          const st = physics.state.anchorState;
          if (st === 'STOWED' || st === 'RAISING') physics.dropAnchor();
          else physics.raiseAnchor();
          gamepad.rumble(0.45, 0.25, 130);
        }
        if (gp.pressAutopilot) {
          physics.toggleAutopilot();
        }
        if (gp.pressSpinnaker) {
          physics.toggleSpinnaker();
        }
        if (gp.pressEngineFwd) {
          audio.unlock();
          physics.toggleMotor();
        }
        if (gp.pressEngineRev) {
          audio.unlock();
          physics.toggleReverseMotor();
        }
        if (gp.pressCenterTiller) {
          physics.state.tillerTarget = 0;
          physics.showToast(tr('Barre franche centrée', 'Tiller centered'));
        }
        if (gp.pressResetCamera) {
          camCtrl.resetHelmLook();
          camCtrl.resetDronePan();
        }
      }
    }

    const modalBlocksKeys = hud.welcomeOpen || hud.chartOpen || hud.multiOpen || hud.gamepadOpen;
    const keySheetDir = modalBlocksKeys ? 0 : (keys.has('ArrowRight') ? 1 : 0) - (keys.has('ArrowLeft') ? 1 : 0);
    const keyHoistDir = modalBlocksKeys ? 0 : (keys.has('ArrowUp') ? 1 : 0) - (keys.has('ArrowDown') ? 1 : 0);
    const sheetDir = Math.max(-1, Math.min(1, keySheetDir + hud.touchSheetDir + (modalBlocksKeys ? 0 : gp.sheetAxis)));
    const hoistDir = Math.max(-1, Math.min(1, keyHoistDir + hud.touchHoistDir + (modalBlocksKeys ? 0 : gp.hoistDir)));
    const steerKeyDir = modalBlocksKeys
      ? 0
      : Math.max(-1, Math.min(1, (keys.has('KeyD') ? 1 : 0) - (keys.has('KeyQ') ? 1 : 0) + gp.steerAxis));

    if (!modalBlocksKeys) {
      if (Math.abs(gp.camDx) > 0.001 || Math.abs(gp.camDy) > 0.001) {
        camCtrl.lookOrbit(gp.camDx, gp.camDy);
      }
      if (Math.abs(gp.zoomAxis) > 0.01) {
        camCtrl.zoom(gp.zoomAxis * rawDt * 3.5);
      }
    }

    if (keys.has('KeyZ')) {
      camCtrl.zoom((isCtrlHeld ? -1 : 1) * rawDt * 3.5);
    }

    const activePeers = multiplayer.isInRoom() ? multiplayer.stepInterpolation(rawDt) : [];
    physics.setRemoteBoats(
      activePeers.map((p) => ({
        id: p.id,
        name: p.name,
        boatId: p.boatId,
        x: p.render.x,
        z: p.render.z,
        vx: p.render.vx,
        vz: p.render.vz,
        heading: p.render.heading,
        sailHoist: p.render.sailHoist,
        spinnakerHoist: p.render.spinnakerHoist ?? 0,
        heel: p.render.heel,
      }))
    );

    if (activeDt > 0) {
      if (hoistDir !== 0 && boat.hasSailOverrides()) {
        boat.clearSailOverrides();
        refreshFurledSailsBar();
      }
      const input: SimInput = {
        steerAbsNormX: pendingSteerNormX,
        steerKeyDir,
        centerTiller: false,
        sheetDir,
        hoistDir,
        customSails: boat.getCustomSailPhysics(),
      };
      physics.step(activeDt, simTime, input);
      if (simTime - lastSaveTime > 3.0) {
        lastSaveTime = simTime;
        persistSession();
      }
    }
    pendingSteerNormX = null;

    const s = physics.state;

    if (s.groundingWarning > 1.3 && prevGroundWarn <= 1.3) {
      audio.playGroundingThud();
      gamepad.rumble(0.9, 0.55, 260);
    } else if (s.waveImpact > 0.72) {
      gamepad.rumble(Math.min(0.65, s.waveImpact * 0.55), 0.3, 110);
    }
    prevGroundWarn = s.groundingWarning;

    boat.root.position.set(s.x, s.yHeave, s.z);
    boat.root.rotation.y = -s.heading;
    boat.root.rotation.z = -s.heel;
    boat.root.rotation.x = s.pitch;
    boat.root.updateMatrixWorld(true);

    boat.setFirstPersonHandVisible(camCtrl.getBlend() < 0.22);

    boat.update(
      {
        time: simTime,
        sailHoist: s.sailHoist,
        boomAngle: s.boomAngle,
        rudderAngle: s.tillerAngle,
        tack: s.tack,
        headsailSide: s.headsailSide,
        headsailTrim: s.headsailTrim,
        mainTrim: s.mainSheet,
        sheetRate: s.sheetRate,
        luffFactor: s.luffFactor,
        windPressure: s.windPressure,
        waveImpact: s.waveImpact,
        awaRad: s.apparentWindAngleRad,
        boatSpeedKts: s.speedKts,
        anchorDeployed: s.anchorDeployed,
        anchorSeabedDepth: s.depthUnderKeel,
        motorOn: s.motorOn,
        trueWindSpeedKts: s.trueWindSpeedKts,
        spinnakerHoist: s.spinnakerHoist,
        spinnakerPoleSide: s.spinnakerPoleSide,
        nightFactor: sky.nightFactor,
        daylightFactor: sky.daylightFactor,
        twilightFactor: sky.twilightFactor,
      },
      activeDt
    );

    camCtrl.update(camera, boat.root, s, rawDt, simTime);
    lensSpray.update({
      dt: rawDt,
      helmBlend: camCtrl.getBlend(),
      waveImpact: s.waveImpact,
      trueWindSpeedKts: s.trueWindSpeedKts,
      awaRad: s.apparentWindAngleRad,
      boatSpeedKts: s.speedKts,
      storminess: sky.storminess,
      cloudCover: sky.cloudCoverValue,
      daylightFactor: sky.daylightFactor,
      paused: paused || hud.welcomeOpen || hud.chartOpen || hud.multiOpen,
    });

    // Keep ocean swell & shoreline surf locked to steady regional wind so local gusts never rotate/reverse waves
    const seaWindSpeedKts = s.baseWindSpeedKts;
    const seaWindDirRad = (s.baseWindDirDeg * Math.PI) / 180;

    const regattaSnap =
      activeMapId === 'solent'
        ? regatta.update(
            simTime,
            activeDt,
            seaWindSpeedKts,
            seaWindDirRad,
            sky.nightFactor,
            s.x,
            s.z,
            s.heading,
            camera.position
          )
        : regatta.getSnapshot(s.x, s.z, s.heading);

    const selfName = loadSavedSailorName();
    const regattaStandings = regattaSnap.active
      ? regatta.getStandings(
          selfName,
          s.x,
          s.z,
          activePeers.map((p) => ({ id: p.id, name: p.name }))
        )
      : [];

    if (multiplayer.isConnectedAndInRoom()) {
      multiplayer.sendState(buildBoatSyncState());
      if (regattaSnap.active) {
        multiplayer.sendRegattaProgress(regatta.getSelfProgress(s.x, s.z));
      }
      remoteFleet.syncAndUpdate(
        activePeers,
        simTime,
        activeDt,
        s.ambientTrueWindSpeedKts,
        seaWindSpeedKts,
        seaWindDirRad,
        sky.nightFactor,
        sky.daylightFactor,
        sky.twilightFactor,
        s.apparentWindAngleRad
      );
      ocean.setRemoteBoats(remoteFleet.getOceanWakeBoats(), s.x, s.z);
      hud.setChartRemoteBoats(remoteFleet.getChartBoats());
      if (hud.multiOpen && simTime - lastMultiUiUpdate > 0.45) {
        lastMultiUiUpdate = simTime;
        hud.setMultiplayerStatus(multiplayer.getStatus(), s.x, s.z);
      }
    } else {
      ocean.setRemoteBoats([], s.x, s.z);
    }

    sky.update(simTime, camera.position, boat.root.position);
    lensFlare.update({
      dt: rawDt,
      camera,
      sunDir: sky.sunDir,
      sunColor: sky.sunColor,
      daylightFactor: sky.daylightFactor,
      cloudCover: sky.cloudCoverValue,
      storminess: sky.storminess,
      boatRoot: boat.root,
      paused: hud.welcomeOpen || hud.chartOpen || hud.multiOpen,
    });
    const sunClear = 1.0 - Math.max(0, Math.min(1, (sky.cloudCoverValue - 0.2) / 0.72)) * 0.85;
    boat.setSunLighting(sky.sunDir, sky.sunColor, sky.daylightFactor * sunClear);
    ocean.update(
      simTime,
      s.x,
      s.yHeave,
      s.z,
      s.heading,
      s.speedKts,
      seaWindSpeedKts,
      seaWindDirRad,
      sky.sunDir,
      sky.sunColor,
      sky.skyHorizon,
      sky.skyZenith,
      sky.fogColor,
      sky.fogDensity,
      sky.daylightFactor,
      sky.twilightFactor,
      sky.cloudCoverValue
    );
    archipelago.update(
      simTime,
      seaWindSpeedKts,
      seaWindDirRad,
      sky.sunDir,
      sky.sunColor,
      sky.fogColor,
      sky.fogDensity,
      activeDt,
      sky.nightFactor,
      s.x,
      s.z,
      s.heading,
      s.speedKts
    );

    audio.update({
      time: simTime,
      apparentWindKts: s.apparentWindSpeedKts,
      trueWindKts: s.trueWindSpeedKts,
      baseWindKts: s.baseWindSpeedKts,
      gustiness: s.gustiness,
      storminess: sky.storminessValue,
      cloudCover: sky.cloudCoverValue,
      lightningStrike: sky.lastLightningStrike,
      headingRad: s.heading,
      speedKts: s.speedKts,
      shelter: s.shelter,
      isMooredOrAnchored: s.anchorState === 'MOORED' || s.anchorState === 'ANCHORED',
      anchorState: s.anchorState,
      luffFactor: s.luffFactor,
      heelRad: s.heel,
      yHeave: s.yHeave,
      pitchRad: s.pitch,
      motorThrottle: Math.abs(s.motorThrottle),
      anchorMoving: s.anchorState === 'DROPPING' || s.anchorState === 'RAISING',
      sheetRate: s.sheetRate,
      waveImpact: s.waveImpact,
    });
    hud.update(s, camCtrl.mode, simTime, regattaSnap, regattaStandings);

    const sprayObj = boat.getSprayObject();
    renderFrameIdx++;

    // Interleave planar reflection (even frames) & underwater refraction (odd frames) so the GPU
    // never pays for 4 full 3D scene passes on the same frame — huge FPS boost with zero visual loss!
    const nearFastnet =
      activeMapId === 'fastnet' &&
      Math.hypot(s.x - FASTNET_ROCK_POS.x, s.z - FASTNET_ROCK_POS.z) < 950;
    const needRefraction = s.depthUnderKeel < 45.0 || s.baseWindSpeedKts < 18.0 || nearFastnet;

    if (planarReflection.isEnabled()) {
      if (!lastReflOk || !needRefraction || (renderFrameIdx & 1) === 0) {
        lastReflOk = planarReflection.render(renderer, scene, camera, ocean.mesh, [
          ...(sprayObj ? [sprayObj] : []),
          ...archipelago.getReflectionHideObjects(),
        ]);
      }
      ocean.setReflection(planarReflection.getTexture(), planarReflection.textureMatrix, lastReflOk);
    } else {
      lastReflOk = false;
      ocean.setReflection(null, null, false);
    }

    if (waterRefraction.isEnabled() && needRefraction) {
      if (!lastRefrOk || !planarReflection.isEnabled() || (renderFrameIdx & 1) === 1) {
        lastRefrOk = waterRefraction.render(renderer, scene, camera, ocean.mesh, [
          ...(sprayObj ? [sprayObj] : []),
          ...archipelago.getRefractionHideObjects(),
        ]);
      }
      ocean.setRefraction(
        waterRefraction.getColorTexture(),
        waterRefraction.getDepthTexture(),
        camera.near,
        camera.far,
        lastRefrOk
      );
    } else {
      lastRefrOk = false;
      ocean.setRefraction(null, null, camera.near, camera.far, false);
    }

    if (composer) {
      composer.render();
    } else {
      renderer.render(scene, camera);
    }

    fpsAccum += frameDt;
    fpsFrames++;
    if (fpsAccum >= 0.45) {
      hud.setFps(Math.round(fpsFrames / fpsAccum));
      fpsAccum = 0;
      fpsFrames = 0;
    }
  }

  // Lightweight, cookie-free presence ping so the private server status feed can count solo & multiplayer sailors
  const presenceSid = `${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36)}`;
  const detectDeviceInfo = (): { deviceType: 'desktop' | 'mobile' | 'tablet'; deviceLabel: string } => {
    const ua = navigator.userAgent || '';
    const isIpad = /iPad/i.test(ua) || (/Macintosh/i.test(ua) && navigator.maxTouchPoints > 1);
    const isIphone = /iPhone|iPod/i.test(ua);
    const isAndroid = /Android/i.test(ua);
    const isTablet = isIpad || (isAndroid && !/Mobile/i.test(ua)) || (isMobileDevice && Math.min(window.screen.width, window.screen.height) >= 720);
    if (isIpad) return { deviceType: 'tablet', deviceLabel: 'iPad' };
    if (isTablet) return { deviceType: 'tablet', deviceLabel: isAndroid ? 'Tablette Android' : 'Tablette' };
    if (isIphone) return { deviceType: 'mobile', deviceLabel: 'iPhone' };
    if (isAndroid || isMobileDevice) return { deviceType: 'mobile', deviceLabel: isAndroid ? 'Android' : 'Mobile' };
    if (/Win/i.test(ua)) return { deviceType: 'desktop', deviceLabel: 'PC · Windows' };
    if (/Mac/i.test(ua)) return { deviceType: 'desktop', deviceLabel: 'Mac' };
    if (/Linux/i.test(ua)) return { deviceType: 'desktop', deviceLabel: 'PC · Linux' };
    return { deviceType: 'desktop', deviceLabel: 'PC' };
  };
  const isElectronApp = Boolean(
    (window as unknown as { sailingUpDesktop?: { isElectron?: boolean } }).sailingUpDesktop?.isElectron
  );
  const locHost = window.location.hostname;
  const isItchEmbed =
    locHost.endsWith('.itch.zone') || locHost.endsWith('.itch.io') || locHost === 'itch.io';
  const pingApiUrl =
    isElectronApp || isItchEmbed || window.location.protocol === 'file:'
      ? 'https://tallyho.demartinenchile.com/api/ping'
      : './api/ping';
  const deviceInfo = detectDeviceInfo();
  const taggedDeviceLabel = isElectronApp
    ? deviceInfo.deviceLabel.replace(/^PC/, 'App')
    : isItchEmbed
      ? `itch.io · ${deviceInfo.deviceLabel.replace(/^PC · /, '')}`
      : deviceInfo.deviceLabel;
  const sendPresencePing = () => {
    if (document.visibilityState === 'hidden') return;
    fetch(pingApiUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sid: presenceSid,
        mapId: activeMapId,
        boatId: activeBoatId,
        lang: getLang(),
        quality: activeQuality,
        deviceType: deviceInfo.deviceType,
        device: taggedDeviceLabel,
      }),
      keepalive: true,
    }).catch(() => {});
  };
  sendPresencePing();
  window.setInterval(sendPresencePing, 45_000);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') sendPresencePing();
  });

  requestAnimationFrame(frame);
}

bootstrap().catch((err) => {
  console.error('Failed to start Tally Ho simulator:', err);
  const appEl = document.getElementById('app');
  if (appEl) {
    const el = document.createElement('div');
    el.className = 'boot-overlay error';
    setBootOverlaySafe(
      el,
      tr('Erreur au démarrage', 'Startup error'),
      err instanceof Error ? err.message : String(err)
    );
    appEl.appendChild(el);
  }
});
