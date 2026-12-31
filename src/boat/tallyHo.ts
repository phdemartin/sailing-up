import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { FIFE_RIG, JOHANNA_RIG, RIG } from './rigConstants';
import { loadingTracker, onThreeProgress } from '../loadingProgress';
import { BoatId, getBoatSpec } from './boatCatalog';
import type { CustomSailPhysics } from '../physics/sailingPhysics';

export interface InteractiveSailInfo {
  key: string;
  labelFr: string;
  labelEn: string;
  hoist: number;        // current animated 0..1
  targetHoist: number;  // 0 or 1 (or default)
  overridden: boolean;
  areaWeight: number;
  heightWeight: number;
  foreAftBias: number;
}

const glbTemplateCache = new Map<BoatId, THREE.Group>();
const glbLoadPromises = new Map<BoatId, Promise<THREE.Group>>();
const haloTexCache = new Map<string, THREE.CanvasTexture>();

const COL_PORT_OFF = new THREE.Color(0x4a1616);
const COL_PORT_ON = new THREE.Color(0xff2828);
const COL_STBD_OFF = new THREE.Color(0x143e24);
const COL_STBD_ON = new THREE.Color(0x24eb68);
const COL_MAST_OFF = new THREE.Color(0x2c3238);
const COL_MAST_ON = new THREE.Color(0xfff5d8);
const COL_STERN_OFF = new THREE.Color(0x2c3238);
const COL_STERN_ON = new THREE.Color(0xffeec8);

function getLightHaloTexture(colorHex: string): THREE.CanvasTexture {
  const existing = haloTexCache.get(colorHex);
  if (existing) return existing;
  const size = 64;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const grad = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  grad.addColorStop(0.0, '#ffffff');
  grad.addColorStop(0.18, colorHex);
  grad.addColorStop(0.45, colorHex + '66');
  grad.addColorStop(1.0, '#00000000');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  haloTexCache.set(colorHex, tex);
  return tex;
}

export interface TallyHoUpdateParams {
  time: number;
  sailHoist: number;         // 0..1
  boomAngle: number;         // rad (+ = boom to starboard, - = boom to port)
  rudderAngle: number;       // rad (+ = tiller port / rudder stbd, - = tiller stbd / rudder port)
  tack: 'STARBOARD' | 'PORT';
  headsailSide: number;      // +1 = leeward stbd (port tack), -1 = leeward port (stbd tack)
  headsailTrim: number;      // 0..1 (0 = sheeted tight, 1 = eased out)
  mainTrim: number;          // 0..1
  sheetRate: number;         // >0 easing out (winch unwinding), <0 hauling in (winch cranking)
  luffFactor: number;        // 0..1 sail flutter intensity
  windPressure: number;      // 0..1.5 camber fullness
  waveImpact: number;        // 0..1 upwind wave bow plunge
  awaRad: number;            // apparent wind angle relative to bow (-PI..PI, + = from stbd)
  boatSpeedKts: number;
  anchorDeployed: number;    // 0 = stowed, 0..1 = chain paid out
  anchorSeabedDepth: number; // positive meters below WL
  motorOn: boolean;
  trueWindSpeedKts: number;  // true wind speed for deck hatches & skylight openings
  spinnakerHoist: number;    // 0..1 downwind spinnaker hoist progress
  spinnakerPoleSide: number; // -1 (port) .. +1 (starboard) animated windward pole side
  nightFactor?: number;      // 0..1 for warm cockpit & nav lights
  daylightFactor?: number;   // 0..1 solar elevation factor
  twilightFactor?: number;   // 0..1 sunrise/sunset warmth
}

interface SailMesh {
  mesh: THREE.Mesh;
  geom: THREE.BufferGeometry;
  uSegs: number;
  vSegs: number;
}

export class TallyHoBoat {
  public readonly root = new THREE.Group();
  public readonly hullGroup = new THREE.Group();
  public boatId: BoatId;
  private readonly isRemote: boolean;
  private modelRoot: THREE.Group | null = null;
  private hullWaterMask: THREE.Mesh | null = null;
  private modelLoadToken = 0;

  private rudderAssembly: THREE.Object3D | null = null;
  private propellerObj: THREE.Object3D | null = null;
  private helmHandGroup: THREE.Object3D | null = null;
  private helmWheelPivot: THREE.Object3D | null = null;
  private whipstaffPivot: THREE.Object3D | null = null;
  private boomPivot: THREE.Object3D | null = null;
  private gaffPivot: THREE.Object3D | null = null;
  private foreBoomPivot: THREE.Object3D | null = null;
  private foreGaffPivot: THREE.Object3D | null = null;
  private foreLowerYardPivot: THREE.Object3D | null = null;
  private foreUpperYardPivot: THREE.Object3D | null = null;
  private duyfForeLowerYardPivot: THREE.Object3D | null = null;
  private duyfForeUpperYardPivot: THREE.Object3D | null = null;
  private duyfMainLowerYardPivot: THREE.Object3D | null = null;
  private duyfMainUpperYardPivot: THREE.Object3D | null = null;
  private duyfSpritYardPivot: THREE.Object3D | null = null;
  private duyfMizzenYardPivot: THREE.Object3D | null = null;
  private hermForeLowerYardPivot: THREE.Object3D | null = null;
  private hermForeTopYardPivot: THREE.Object3D | null = null;
  private hermForeTgallYardPivot: THREE.Object3D | null = null;
  private hermMainLowerYardPivot: THREE.Object3D | null = null;
  private hermMainTopYardPivot: THREE.Object3D | null = null;
  private hermMainTgallYardPivot: THREE.Object3D | null = null;
  private hermMizLowerYardPivot: THREE.Object3D | null = null;
  private hermMizTopYardPivot: THREE.Object3D | null = null;
  private hermMizTgallYardPivot: THREE.Object3D | null = null;
  private hermSpankerBoomPivot: THREE.Object3D | null = null;
  private hermSpankerGaffPivot: THREE.Object3D | null = null;
  private hermSpritYardPivot: THREE.Object3D | null = null;
  private anchorObj: THREE.Object3D | null = null;
  private winchPortJibDrum: THREE.Object3D | null = null;
  private winchPortStayDrum: THREE.Object3D | null = null;
  private winchStbdJibDrum: THREE.Object3D | null = null;
  private winchStbdStayDrum: THREE.Object3D | null = null;
  private mainsheetWinchDrum: THREE.Object3D | null = null;
  private capstanDrumPivot: THREE.Object3D | null = null;
  private lastAnchorDeployed = 0;
  private companionwayDoorPort: THREE.Object3D | null = null;
  private companionwayDoorStbd: THREE.Object3D | null = null;
  private companionwayHatchSlide: THREE.Object3D | null = null;
  private skylightWingPort: THREE.Object3D | null = null;
  private skylightWingStbd: THREE.Object3D | null = null;
  private hatchSlideBaseZ = 3.14;
  private cabinOpen = 1;
  private skylightOpen = 1;
  private openingsInitialized = false;
  private winchAngle = 0;

  private mainSail!: SailMesh;
  private foreSail!: SailMesh;
  private topsail!: SailMesh;
  private foreTopsail!: SailMesh;
  private foreSquareTopsail!: SailMesh;
  private fishermanSail!: SailMesh;
  private staysail!: SailMesh;
  private jib!: SailMesh;
  private flyingJib!: SailMesh;
  private spinnakerSail!: SailMesh;
  private duyfForeCourse!: SailMesh;
  private duyfForeTopsail!: SailMesh;
  private duyfMainCourse!: SailMesh;
  private duyfMainTopsail!: SailMesh;
  private duyfSpritSail!: SailMesh;
  private duyfMizzenLateen!: SailMesh;
  private hermForeTgall!: SailMesh;
  private hermMainTgall!: SailMesh;
  private hermMizTop!: SailMesh;
  private hermMizTgall!: SailMesh;
  private hermOuterJib!: SailMesh;
  private hermMainStaysail!: SailMesh;
  private hermTopStaysail!: SailMesh;
  private hermSpritsail!: SailMesh;
  // Individual direct-click sail management (tall ships & schooners)
  private sailOverrides = new Map<string, number>();
  private sailActual = new Map<string, number>();
  private sailLastDefault = new Map<string, number>();
  private hoveredSailKey: string | null = null;
  private hoveredSailMesh: THREE.Mesh | null = null;
  private hoveredSailOrigMat: THREE.Material | THREE.Material[] | null = null;
  private hoverSailMat: THREE.MeshStandardMaterial | null = null;
  private duyfRigLines: THREE.LineSegments | null = null;
  private duyfRigPosAttr: THREE.BufferAttribute | null = null;
  private tallShipRopes: THREE.Mesh[] = [];
  private burgee!: SailMesh;
  private foreBurgee!: SailMesh;
  private redEnsign!: SailMesh;
  private ensignMat!: THREE.MeshStandardMaterial;
  private ensignTexUK: THREE.CanvasTexture | null = null;
  private ensignTexWhite: THREE.CanvasTexture | null = null;
  private ensignTexFR: THREE.CanvasTexture | null = null;
  private ensignTexVOC: THREE.CanvasTexture | null = null;
  private portTelltale!: SailMesh;
  private stbdTelltale!: SailMesh;
  private cockpitNightLight: THREE.PointLight | null = null;
  private cabinLampLight: THREE.PointLight | null = null;
  private portNavLight: THREE.PointLight | null = null;
  private stbdNavLight: THREE.PointLight | null = null;
  private portNavBox!: THREE.Mesh;
  private portNavBulb!: THREE.Mesh;
  private stbdNavBox!: THREE.Mesh;
  private stbdNavBulb!: THREE.Mesh;
  private portNavMat!: THREE.MeshStandardMaterial;
  private stbdNavMat!: THREE.MeshStandardMaterial;
  private mastNavMat!: THREE.MeshStandardMaterial;
  private sternNavMat!: THREE.MeshStandardMaterial;
  private portNavHalo!: THREE.Sprite;
  private stbdNavHalo!: THREE.Sprite;
  private mastNavBulb!: THREE.Mesh;
  private mastNavHalo!: THREE.Sprite;
  private foreMastNavBulb!: THREE.Mesh;
  private foreMastNavHalo!: THREE.Sprite;
  private sternNavBulb!: THREE.Mesh;
  private sternNavHalo!: THREE.Sprite;
  private cabinDoorHalo!: THREE.Sprite;
  private cabinGlowMats: THREE.MeshStandardMaterial[] = [];
  private tallShipLanternMats: THREE.MeshStandardMaterial[] = [];
  private tallShipWindowMats: THREE.MeshStandardMaterial[] = [];
  private tallShipWindowEmissiveTex: THREE.CanvasTexture | null = null;
  private tallShipLanternHalos: THREE.Sprite[] = [];
  private sternLanternLight: THREE.PointLight | null = null;
  private victoryGuns: Array<{ obj: THREE.Object3D; deck: 'Low' | 'Mid' | 'Upp'; side: number; baseX: number }> = [];
  private victoryGunLids: Array<{ obj: THREE.Object3D; deck: 'Low' | 'Mid' | 'Upp'; side: number; baseX: number; baseY: number }> = [];
  private duyfGuns: Array<{ obj: THREE.Object3D; side: number; baseX: number }> = [];
  private duyfGunLids: Array<{ obj: THREE.Object3D; side: number }> = [];
  private duyfCannonsDeployed = false;
  private duyfCannonDeployFrac = 0; // 0 = closed/inboard, 1 = open/run-out
  private gunportCloseFrac: Record<'Low' | 'Mid' | 'Upp', number> = { Low: 0, Mid: 0, Upp: 0 };
  private outerBowspritStays: THREE.Object3D[] = [];
  private portTellMat!: THREE.MeshStandardMaterial;
  private stbdTellMat!: THREE.MeshStandardMaterial;
  private reefRollMesh!: THREE.Mesh;
  private foreReefRollMesh!: THREE.Mesh;

  private nameplateSprite: THREE.Sprite | null = null;
  private nameplateTex: THREE.CanvasTexture | null = null;
  private nameplateLastText = '';

  private readonly _colSailDay = new THREE.Color(0xfbf4e2);
  private readonly _colSailSunset = new THREE.Color(0xff9f68);
  private readonly _colSailNight = new THREE.Color(0x4c6180);
  private readonly _colSailOut = new THREE.Color();
  private readonly _colEmisDay = new THREE.Color(0x2b2316);
  private readonly _colEmisSunset = new THREE.Color(0xa83414);
  private readonly _colEmisNight = new THREE.Color(0x080f1a);
  private readonly _colEmisOut = new THREE.Color();

  private anchorChainLine!: THREE.Line;
  private anchorChainGeom!: THREE.BufferGeometry;
  private ropeTackleMeshes: THREE.Mesh[] = [];
  private pulleyBlocks: {
    boom: THREE.Group;
    traveller: THREE.Group;
    mainLead: THREE.Group;
    jibLead: THREE.Group;
    stayLead: THREE.Group;
    flyingLead: THREE.Group;
  } | null = null;
  private runningBackstayMesh!: THREE.Mesh;
  private spinnakerPoleMesh!: THREE.Mesh;
  private spiGuyMesh!: THREE.Mesh;
  private spiSheetMesh!: THREE.Mesh;
  private spiSheetAftMesh!: THREE.Mesh;
  private spiHalyardMesh!: THREE.Mesh;
  private spiToppingLiftMesh!: THREE.Mesh;

  private sprayPoints: THREE.Points | null = null;
  private sprayMat: THREE.PointsMaterial | null = null;
  private sprayPositions!: Float32Array;
  private sprayVelocities!: Float32Array;
  private sprayAges!: Float32Array;

  private readonly sailMaterial: THREE.MeshStandardMaterial;
  private readonly spinnakerMaterial: THREE.MeshStandardMaterial;
  private readonly sailBacklightUniforms = {
    uSunDir: { value: new THREE.Vector3(0.4, 0.4, -0.8).normalize() },
    uSunColor: { value: new THREE.Color(0xfff1d6) },
    uBacklightStrength: { value: 1.0 },
    uTranslucencyMap: { value: null as THREE.Texture | null },
  };

  constructor(scene: THREE.Scene, boatId: BoatId = 'tally-ho', isRemote = false) {
    this.boatId = boatId;
    this.isRemote = isRemote;
    this.root.rotation.order = 'YXZ';
    this.root.add(this.hullGroup);
    scene.add(this.root);

    const spec = getBoatSpec(boatId);
    this._colSailDay.setHex(spec.sailTintHex);
    const canvasTex = this.createCanvasSailTexture();
    const sailRoughTex = this.createSailRoughnessTexture();
    const translucencyTex = this.createSailTranslucencyTexture();
    this.sailBacklightUniforms.uTranslucencyMap.value = translucencyTex;

    // Note: use roughnessMap (never bumpMap) on dynamically reefed/collapsed sail meshes because
    // Three.js perturbNormalArb() divides by dFdx/dFdy area and produces NaN on zero-area reefed triangles,
    // which poisons UnrealBloomPass into a giant black rectangle!
    this.sailMaterial = new THREE.MeshStandardMaterial({
      map: canvasTex,
      roughnessMap: sailRoughTex,
      color: spec.sailTintHex,
      emissive: 0x3b3222,
      emissiveIntensity: 0.04,
      roughness: 1.0,
      metalness: 0.0,
      side: THREE.DoubleSide,
      shadowSide: THREE.DoubleSide,
    });
    this.applyBacklitSailShader(this.sailMaterial, 0.26, true);

    const spiTex = this.createSpinnakerTexture(boatId);
    this.spinnakerMaterial = new THREE.MeshStandardMaterial({
      map: spiTex,
      color: 0xffffff,
      emissive: 0x3b2a1a,
      emissiveIntensity: 0.04,
      roughness: 0.44,
      metalness: 0.0,
      side: THREE.DoubleSide,
      shadowSide: THREE.DoubleSide,
    });
    this.applyBacklitSailShader(this.spinnakerMaterial, 0.52, false);

    this.buildSails();
    this.buildReefRoll();
    this.buildDynamicLines();
    if (!this.isRemote) {
      this.buildSprayFX();
    }
  }

  private static async fetchTemplate(boatId: BoatId): Promise<THREE.Group> {
    const cached = glbTemplateCache.get(boatId);
    if (cached) return cached;

    let pending = glbLoadPromises.get(boatId);
    if (!pending) {
      const url = getBoatSpec(boatId).modelUrl;
      const loader = new GLTFLoader();
      pending = loader
        .loadAsync(url, onThreeProgress(url))
        .then((gltf) => {
          loadingTracker.markDone(url);
          glbTemplateCache.set(boatId, gltf.scene);
          return gltf.scene;
        })
        .catch((err) => {
          glbLoadPromises.delete(boatId);
          throw err;
        });
      glbLoadPromises.set(boatId, pending);
    }
    return pending;
  }

  private clearPivotRefs() {
    this.rudderAssembly = null;
    this.propellerObj = null;
    this.helmHandGroup = null;
    this.helmWheelPivot = null;
    this.whipstaffPivot = null;
    this.boomPivot = null;
    this.gaffPivot = null;
    this.foreBoomPivot = null;
    this.foreGaffPivot = null;
    this.foreLowerYardPivot = null;
    this.foreUpperYardPivot = null;
    this.duyfForeLowerYardPivot = null;
    this.duyfForeUpperYardPivot = null;
    this.duyfMainLowerYardPivot = null;
    this.duyfMainUpperYardPivot = null;
    this.duyfSpritYardPivot = null;
    this.duyfMizzenYardPivot = null;
    this.hermForeLowerYardPivot = null;
    this.hermForeTopYardPivot = null;
    this.hermForeTgallYardPivot = null;
    this.hermMainLowerYardPivot = null;
    this.hermMainTopYardPivot = null;
    this.hermMainTgallYardPivot = null;
    this.hermMizLowerYardPivot = null;
    this.hermMizTopYardPivot = null;
    this.hermMizTgallYardPivot = null;
    this.hermSpankerBoomPivot = null;
    this.hermSpankerGaffPivot = null;
    this.hermSpritYardPivot = null;
    this.anchorObj = null;
    this.winchPortJibDrum = null;
    this.winchPortStayDrum = null;
    this.winchStbdJibDrum = null;
    this.winchStbdStayDrum = null;
    this.mainsheetWinchDrum = null;
    this.capstanDrumPivot = null;
    this.companionwayDoorPort = null;
    this.companionwayDoorStbd = null;
    this.companionwayHatchSlide = null;
    this.skylightWingPort = null;
    this.skylightWingStbd = null;
    for (const mat of this.cabinGlowMats) {
      mat.dispose();
    }
    this.cabinGlowMats = [];
    for (const mat of this.tallShipLanternMats) {
      mat.dispose();
    }
    this.tallShipLanternMats = [];
    for (const mat of this.tallShipWindowMats) {
      mat.dispose();
    }
    this.tallShipWindowMats = [];
    for (const sp of this.tallShipLanternHalos) {
      sp.removeFromParent();
      sp.material.map?.dispose();
      sp.material.dispose();
    }
    this.tallShipLanternHalos = [];
    if (this.sternLanternLight) {
      this.sternLanternLight.intensity = 0;
    }
    this.victoryGuns = [];
    this.victoryGunLids = [];
    this.duyfGuns = [];
    this.duyfGunLids = [];
    this.duyfCannonsDeployed = false;
    this.duyfCannonDeployFrac = 0;
    this.gunportCloseFrac = { Low: 0, Mid: 0, Upp: 0 };
    this.outerBowspritStays = [];
  }

  public async loadModel(boatId: BoatId = this.boatId): Promise<void> {
    const token = ++this.modelLoadToken;
    const template = await TallyHoBoat.fetchTemplate(boatId);
    if (token !== this.modelLoadToken) return;

    this.boatId = boatId;
    const spec = getBoatSpec(boatId);
    this._colSailDay.setHex(spec.sailTintHex);
    this.sailMaterial.color.setHex(spec.sailTintHex);
    const oldSpiTex = this.spinnakerMaterial.map;
    this.spinnakerMaterial.map = this.createSpinnakerTexture(boatId);
    this.spinnakerMaterial.needsUpdate = true;
    oldSpiTex?.dispose();
    const isSchooner = spec.rigType === 'schooner';
    const isTopsailSchooner = spec.rigType === 'topsail_schooner';
    const isDutchJacht = spec.rigType === 'dutch_jacht';
    const isFrigate = spec.rigType === 'frigate_3m';
    const isTwoMast = isSchooner || isTopsailSchooner;
    const isFife = spec.rigType === 'fife15mr';
    this.foreSail.mesh.visible = isTwoMast;
    this.foreTopsail.mesh.visible = false;
    this.foreSquareTopsail.mesh.visible = false;
    this.fishermanSail.mesh.visible = false;
    this.duyfForeCourse.mesh.visible = isDutchJacht || isFrigate;
    this.duyfForeTopsail.mesh.visible = isDutchJacht || isFrigate;
    this.duyfMainCourse.mesh.visible = isDutchJacht || isFrigate;
    this.duyfMainTopsail.mesh.visible = isDutchJacht || isFrigate;
    this.duyfSpritSail.mesh.visible = isDutchJacht || isFrigate;
    this.duyfMizzenLateen.mesh.visible = isDutchJacht || isFrigate;
    this.hermForeTgall.mesh.visible = isFrigate;
    this.hermMainTgall.mesh.visible = isFrigate;
    this.hermMizTop.mesh.visible = isFrigate;
    this.hermMizTgall.mesh.visible = isFrigate;
    this.hermOuterJib.mesh.visible = isFrigate;
    this.hermMainStaysail.mesh.visible = isFrigate;
    this.hermTopStaysail.mesh.visible = isFrigate;
    this.hermSpritsail.mesh.visible = isFrigate;
    this.foreBurgee.mesh.visible = isTwoMast || isDutchJacht || isFrigate;
    this.redEnsign.mesh.visible = isTopsailSchooner || isDutchJacht || isFrigate;
    if ((isTopsailSchooner || isDutchJacht || isFrigate) && this.ensignMat) {
      const targetTex = isDutchJacht
        ? this.ensignTexVOC
        : boatId === 'victory'
          ? this.ensignTexWhite
          : boatId === 'la-belle-poule' || isFrigate
            ? this.ensignTexFR
            : this.ensignTexUK;
      if (targetTex && this.ensignMat.map !== targetTex) {
        this.ensignMat.map = targetTex;
        this.ensignMat.needsUpdate = true;
      }
    }
    const mastY = boatId === 'victory'
      ? 62.55
      : isFrigate
        ? 51.30
      : isDutchJacht
        ? 21.30
      : isTopsailSchooner
        ? JOHANNA_RIG.mainTopmastTruck[1] - 0.08
        : isSchooner
          ? 18.88
          : isFife
            ? FIFE_RIG.topmastTruck[1] - 0.12
            : 18.08;
    const mastZ = boatId === 'victory'
      ? 4.06
      : isFrigate
        ? 3.70
      : isDutchJacht
        ? -0.10
      : isTopsailSchooner
        ? JOHANNA_RIG.mainTopmastTruck[2]
        : isSchooner
          ? -0.08
          : isFife
            ? FIFE_RIG.topmastTruck[2]
            : -1.36;
    this.mastNavBulb.position.set(0, mastY, mastZ);
    this.mastNavHalo.position.set(0, mastY, mastZ);
    const foreNavY = isDutchJacht ? 18.20 : isTopsailSchooner ? JOHANNA_RIG.foreTopmastTruck[1] - 0.05 : 16.46;
    const foreNavZ = isDutchJacht ? -5.02 : isTopsailSchooner ? JOHANNA_RIG.foreTopmastTruck[2] : -4.00;
    this.foreMastNavBulb.position.set(0, foreNavY, foreNavZ);
    this.foreMastNavHalo.position.set(0, foreNavY, foreNavZ);
    this.foreMastNavBulb.visible = isTwoMast || isDutchJacht;
    this.foreMastNavHalo.visible = false;
    const sternBulbPos: [number, number, number] = isDutchJacht
      ? [0, 5.20, 9.05]
      : isFife
        ? [0, 0.96, 9.88]
        : isTopsailSchooner
          ? [0, 1.88, 7.62]
          : [0, 1.56, 7.05];
    this.sternNavBulb.position.set(...sternBulbPos);
    this.sternNavHalo.position.set(...sternBulbPos);
    this.positionPortStbdNavLights(isSchooner, isFife, isTopsailSchooner, isDutchJacht);

    if (this.modelRoot) {
      this.modelRoot.removeFromParent();
      this.modelRoot = null;
    }
    this.clearPivotRefs();

    const model = template.clone(true);
    model.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        const m = obj as THREE.Mesh;
        m.castShadow = !this.isRemote;
        m.receiveShadow = true;
        if (
          /PortholeGlass|AldenPortGlass|SkyGlass|PilotWingGlass|ForehatchGlass|CabinLampGlow|DeckPrismGlass/.test(
            obj.name
          ) &&
          m.material instanceof THREE.MeshStandardMaterial
        ) {
          const glowMat = m.material.clone();
          glowMat.emissive.setHex(obj.name.includes('CabinLampGlow') ? 0xffb85c : 0xff9a38);
          glowMat.emissiveIntensity = 0;
          m.material = glowMat;
          this.cabinGlowMats.push(glowMat);
        } else if (
          /SternLant(?:ern)?Glass/.test(obj.name) &&
          m.material instanceof THREE.MeshStandardMaterial
        ) {
          // Authentic glowing stern lanterns on HMS Victory (3), L'Hermione (1) & Duyfken (1)
          const lantMat = m.material.clone();
          lantMat.emissive.setHex(0xffb84a);
          lantMat.emissiveIntensity = 0;
          m.material = lantMat;
          this.tallShipLanternMats.push(lantMat);
          // Add warm golden halo sprite at the exact lantern glass center
          m.geometry.computeBoundingBox();
          const bb = m.geometry.boundingBox;
          if (bb) {
            const center = new THREE.Vector3();
            bb.getCenter(center);
            m.updateWorldMatrix(true, false);
            center.applyMatrix4(m.matrixWorld);
            const hCanvas = document.createElement('canvas');
            hCanvas.width = 64;
            hCanvas.height = 64;
            const hCtx = hCanvas.getContext('2d')!;
            const grad = hCtx.createRadialGradient(32, 32, 2, 32, 32, 32);
            grad.addColorStop(0, 'rgba(255, 224, 150, 0.95)');
            grad.addColorStop(0.35, 'rgba(255, 175, 65, 0.55)');
            grad.addColorStop(1, 'rgba(255, 140, 20, 0.0)');
            hCtx.fillStyle = grad;
            hCtx.fillRect(0, 0, 64, 64);
            const hTex = new THREE.CanvasTexture(hCanvas);
            const spMat = new THREE.SpriteMaterial({
              map: hTex,
              transparent: true,
              opacity: 0,
              blending: THREE.AdditiveBlending,
              depthWrite: false,
            });
            const sp = new THREE.Sprite(spMat);
            const haloSize = boatId === 'victory' ? 3.8 : boatId === 'hermione' ? 2.8 : 1.75;
            sp.scale.set(haloSize, haloSize, 1);
            sp.position.copy(center);
            sp.visible = false;
            this.hullGroup.add(sp);
            this.tallShipLanternHalos.push(sp);
          }
        } else if (
          /SternWin_|QGWin_|SternPortGlass_/.test(obj.name) &&
          m.material instanceof THREE.MeshStandardMaterial
        ) {
          // Subtle, cozy candlelit cabin windows on all 3 Tall Ships:
          // Use an emissiveMap where ONLY the glass panes glow warm amber and the wooden mullions ("petits bois")
          // stay pure black (dark silhouette in contre-jour at night, light wood by day)!
          const winMat = m.material.clone();
          winMat.emissive.setHex(0xffa43c);
          if (/SternWin_|QGWin_/.test(obj.name)) {
            if (!this.tallShipWindowEmissiveTex) {
              const w = 128;
              const h = 160;
              const c = document.createElement('canvas');
              c.width = w;
              c.height = h;
              const ctx = c.getContext('2d')!;
              // Warm candlelit glass gradient (brighter lower-middle inside cabin, softer near ceiling)
              const g = ctx.createLinearGradient(0, 0, 0, h);
              g.addColorStop(0.0, '#b8681c');
              g.addColorStop(0.55, '#ffd078');
              g.addColorStop(1.0, '#ffae42');
              ctx.fillStyle = g;
              ctx.fillRect(0, 0, w, h);
              // Pure black outer frame + 3x4 wooden mullions ("petits bois") -> dark backlit silhouette at night!
              ctx.fillStyle = '#000000';
              const pad = 9;
              ctx.fillRect(0, 0, w, pad);
              ctx.fillRect(0, h - pad, w, pad);
              ctx.fillRect(0, 0, pad, h);
              ctx.fillRect(w - pad, 0, pad, h);
              for (const bx of [Math.floor(w / 3), Math.floor((2 * w) / 3)]) {
                ctx.fillRect(bx - 4, 0, 8, h);
              }
              for (const by of [Math.floor(h / 4), Math.floor(h / 2), Math.floor((3 * h) / 4)]) {
                ctx.fillRect(0, by - 4, w, 8);
              }
              const tex = new THREE.CanvasTexture(c);
              tex.colorSpace = THREE.SRGBColorSpace;
              this.tallShipWindowEmissiveTex = tex;
            }
            winMat.emissiveMap = this.tallShipWindowEmissiveTex;
          }
          winMat.emissiveIntensity = 0;
          m.material = winMat;
          this.tallShipWindowMats.push(winMat);
        }
        // Collect HMS Victory cannons & hinged gunport lids for heavy-weather animation!
        if (boatId === 'victory') {
          const gm = /^Gun_(Low|Mid|Upp)_(-?1)_(\d+)$/.exec(obj.name);
          if (gm) {
            this.victoryGuns.push({
              obj,
              deck: gm[1] as 'Low' | 'Mid' | 'Upp',
              side: Number(gm[2]),
              baseX: obj.position.x,
            });
          } else {
            const lm = /^GPLid_(Low|Mid|Upp)_(-?1)_(\d+)$/.exec(obj.name);
            if (lm) {
              this.victoryGunLids.push({
                obj,
                deck: lm[1] as 'Low' | 'Mid' | 'Upp',
                side: Number(lm[2]),
                baseX: obj.position.x,
                baseY: obj.position.y,
              });
            }
          }
        }
      }
      if (obj.name === 'RudderAssembly' || obj.name === 'RudderPivot') {
        obj.rotation.order = 'XYZ';
        this.rudderAssembly = obj;
      }
      if (obj.name === 'PropellerAssembly') this.propellerObj = obj;
      if (obj.name === 'HelmHandGroup') this.helmHandGroup = obj;
      if (this.boatId === 'duyfken') {
        const dgm = /^DuyfGun_(-?1)_(\d+)$/.exec(obj.name);
        if (dgm) {
          this.duyfGuns.push({ obj, side: Number(dgm[1]), baseX: obj.position.x });
        } else {
          const dlm = /^DuyfGPLid_(-?1)_(\d+)$/.exec(obj.name);
          if (dlm) {
            this.duyfGunLids.push({ obj, side: Number(dlm[1]) });
          }
        }
      }
      if (obj.name === 'HelmWheelPivot') this.helmWheelPivot = obj;
      if (obj.name === 'WhipstaffPivot') this.whipstaffPivot = obj;
      if (obj.name === 'BoomPivot') this.boomPivot = obj;
      if (obj.name === 'GaffPivot') this.gaffPivot = obj;
      if (obj.name === 'ForeBoomPivot') this.foreBoomPivot = obj;
      if (obj.name === 'ForeGaffPivot') this.foreGaffPivot = obj;
      if (obj.name === 'ForeLowerYardPivot') this.foreLowerYardPivot = obj;
      if (obj.name === 'ForeUpperYardPivot') this.foreUpperYardPivot = obj;
      if (obj.name === 'DuyfForeLowerYardPivot') this.duyfForeLowerYardPivot = obj;
      if (obj.name === 'DuyfForeUpperYardPivot') this.duyfForeUpperYardPivot = obj;
      if (obj.name === 'DuyfMainLowerYardPivot') this.duyfMainLowerYardPivot = obj;
      if (obj.name === 'DuyfMainUpperYardPivot') this.duyfMainUpperYardPivot = obj;
      if (obj.name === 'DuyfSpritYardPivot') this.duyfSpritYardPivot = obj;
      if (obj.name === 'DuyfMizzenYardPivot') this.duyfMizzenYardPivot = obj;
      if (obj.name === 'HermForeLowerYardPivot') this.hermForeLowerYardPivot = obj;
      if (obj.name === 'HermForeTopYardPivot') this.hermForeTopYardPivot = obj;
      if (obj.name === 'HermForeTgallYardPivot') this.hermForeTgallYardPivot = obj;
      if (obj.name === 'HermMainLowerYardPivot') this.hermMainLowerYardPivot = obj;
      if (obj.name === 'HermMainTopYardPivot') this.hermMainTopYardPivot = obj;
      if (obj.name === 'HermMainTgallYardPivot') this.hermMainTgallYardPivot = obj;
      if (obj.name === 'HermMizLowerYardPivot') this.hermMizLowerYardPivot = obj;
      if (obj.name === 'HermMizTopYardPivot') this.hermMizTopYardPivot = obj;
      if (obj.name === 'HermMizTgallYardPivot') this.hermMizTgallYardPivot = obj;
      if (obj.name === 'HermSpankerBoomPivot') this.hermSpankerBoomPivot = obj;
      if (obj.name === 'HermSpankerGaffPivot') this.hermSpankerGaffPivot = obj;
      if (obj.name === 'HermSpritYardPivot') this.hermSpritYardPivot = obj;
      if (obj.name === 'AnchorObj') this.anchorObj = obj;
      if (obj.name === 'WinchPortJib_Drum') this.winchPortJibDrum = obj;
      if (obj.name === 'WinchPortStay_Drum') this.winchPortStayDrum = obj;
      if (obj.name === 'WinchStbdJib_Drum') this.winchStbdJibDrum = obj;
      if (obj.name === 'WinchStbdStay_Drum') this.winchStbdStayDrum = obj;
      if (obj.name === 'MainsheetWinch_Drum') this.mainsheetWinchDrum = obj;
      if (obj.name === 'CapstanDrumPivot') this.capstanDrumPivot = obj;
      if (obj.name === 'CompanionwayDoorPort') this.companionwayDoorPort = obj;
      if (obj.name === 'CompanionwayDoorStbd') this.companionwayDoorStbd = obj;
      if (obj.name === 'CompanionwayHatchSlide') {
        this.companionwayHatchSlide = obj;
        this.hatchSlideBaseZ = obj.position.z;
      }
      if (obj.name === 'SkylightWingPort') this.skylightWingPort = obj;
      if (obj.name === 'SkylightWingStbd') this.skylightWingStbd = obj;
      if (/^(Jibstay|TopmastStay)/i.test(obj.name)) {
        this.outerBowspritStays.push(obj);
      }
    });

    this.modelRoot = model;
    this.hullGroup.add(model);
    this.rebuildHullWaterMask(boatId);

    // Position the warm candlelight stern-lantern PointLight right behind the tall ship's stern lanterns!
    if (this.sternLanternLight) {
      if (boatId === 'victory') {
        this.sternLanternLight.position.set(0, 14.2, 33.4);
        this.sternLanternLight.distance = 28;
      } else if (boatId === 'hermione') {
        this.sternLanternLight.position.set(0, 7.8, 23.2);
        this.sternLanternLight.distance = 20;
      } else if (boatId === 'duyfken') {
        this.sternLanternLight.position.set(0, 6.25, 12.15);
        this.sternLanternLight.distance = 12;
      } else {
        this.sternLanternLight.intensity = 0;
      }
    }
  }

  private rebuildHullWaterMask(boatId: BoatId): void {
    if (this.hullWaterMask) {
      this.hullGroup.remove(this.hullWaterMask);
      this.hullWaterMask.geometry.dispose();
      (this.hullWaterMask.material as THREE.Material).dispose();
      this.hullWaterMask = null;
    }
    const wl = getBoatSpec(boatId).waterline;
    const n = wl.halfBeams.length;
    if (n < 2) return;

    // Build a top-facing (FrontSide) invisible depth-only lid strictly tucked inside the 3D hull planking.
    // Rendered at renderOrder=1 (after opaque boat interior at 0, before ocean at 2):
    // - Keeps cockpits, cabins & gun decks 100% dry in exact 3D lockstep with heel & pitch
    // - Backface-culled from underneath lifted bows/sterns so ZERO holes EVER appear in the sea!
    const maskY = Math.min(wl.freeboardY * 0.48, 2.2);
    const positions: number[] = [];
    const indices: number[] = [];
    const span = wl.bowFwd - wl.sternFwd;
    // Trim 4% at stem & sternpost so mask never protrudes past narrow overhanging stems
    const fStart = wl.sternFwd + span * 0.04;
    const fEnd = wl.bowFwd - span * 0.04;

    for (let i = 0; i < n; i++) {
      const u = i / (n - 1);
      const fwd = fStart + (fEnd - fStart) * u;
      const z = -fwd;
      // Tuck strictly inside the outer planking (86% width minus small plank-thickness margin)
      const hb = Math.max(0.04, wl.halfBeams[i] * 0.86 - 0.09);
      positions.push(-hb, maskY, z); // port (2*i)
      positions.push(hb, maskY, z);  // stbd (2*i + 1)
    }
    for (let i = 0; i < n - 1; i++) {
      const p0 = i * 2;
      const s0 = i * 2 + 1;
      const p1 = (i + 1) * 2;
      const s1 = (i + 1) * 2 + 1;
      // Counter-clockwise when viewed from +Y (normal pointing straight UP +Y):
      // Note z decreases as i increases (fwd increases -> z more negative)
      indices.push(p0, s0, s1);
      indices.push(p0, s1, p1);
    }

    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geom.setIndex(indices);
    geom.computeVertexNormals();

    const mat = new THREE.MeshBasicMaterial({
      colorWrite: false,
      depthWrite: true,
      depthTest: true,
      side: THREE.FrontSide,
    });
    const mask = new THREE.Mesh(geom, mat);
    mask.name = 'HullWaterDepthMask';
    mask.renderOrder = 1;
    mask.castShadow = false;
    mask.receiveShadow = false;
    this.hullWaterMask = mask;
    this.hullGroup.add(mask);
  }

  public async switchBoat(boatId: BoatId): Promise<void> {
    if (boatId === this.boatId && this.modelRoot) return;
    await this.loadModel(boatId);
  }

  public setNameplate(label: string, accentHex = '#e8edf2'): void {
    const clean = label.trim();
    const key = `${clean}|${accentHex}`;
    if (!clean) {
      if (this.nameplateSprite) this.nameplateSprite.visible = false;
      this.nameplateLastText = '';
      return;
    }
    if (this.nameplateSprite && this.nameplateLastText === key) {
      this.nameplateSprite.visible = true;
      return;
    }
    this.nameplateLastText = key;

    const canvas = document.createElement('canvas');
    canvas.width = 384;
    canvas.height = 96;
    const ctx = canvas.getContext('2d')!;
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    // Pill background
    ctx.fillStyle = 'rgba(11, 18, 28, 0.78)';
    ctx.strokeStyle = accentHex;
    ctx.lineWidth = 4;
    const rx = 14, ry = 18, rw = 356, rh = 60, rad = 30;
    ctx.beginPath();
    ctx.moveTo(rx + rad, ry);
    ctx.lineTo(rx + rw - rad, ry);
    ctx.arcTo(rx + rw, ry, rx + rw, ry + rad, rad);
    ctx.lineTo(rx + rw, ry + rh - rad);
    ctx.arcTo(rx + rw, ry + rh, rx + rw - rad, ry + rh, rad);
    ctx.lineTo(rx + rad, ry + rh);
    ctx.arcTo(rx, ry + rh, rx, ry + rh - rad, rad);
    ctx.lineTo(rx, ry + rad);
    ctx.arcTo(rx, ry, rx + rad, ry, rad);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#f8fafc';
    ctx.font = 'bold 28px Inter, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(clean.slice(0, 24), canvas.width * 0.5, canvas.height * 0.5 + 1);

    if (this.nameplateTex) this.nameplateTex.dispose();
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    this.nameplateTex = tex;

    if (!this.nameplateSprite) {
      const mat = new THREE.SpriteMaterial({
        map: tex,
        transparent: true,
        depthTest: true,
        depthWrite: false,
      });
      const sprite = new THREE.Sprite(mat);
      sprite.position.set(0, 20.4, -0.5);
      sprite.scale.set(6.4, 1.6, 1);
      this.hullGroup.add(sprite);
      this.nameplateSprite = sprite;
    } else {
      const mat = this.nameplateSprite.material as THREE.SpriteMaterial;
      mat.map = tex;
      mat.needsUpdate = true;
      this.nameplateSprite.visible = true;
    }
  }

  public dispose(): void {
    this.modelLoadToken++;
    this.root.removeFromParent();
    for (const s of [
      this.mainSail,
      this.foreSail,
      this.topsail,
      this.foreTopsail,
      this.fishermanSail,
      this.staysail,
      this.jib,
      this.flyingJib,
      this.spinnakerSail,
      this.burgee,
      this.foreBurgee,
      this.portTelltale,
      this.stbdTelltale,
    ]) {
      s?.geom.dispose();
    }
    for (const mat of this.cabinGlowMats) {
      mat.dispose();
    }
    this.cabinGlowMats = [];
    for (const mat of this.tallShipLanternMats) {
      mat.dispose();
    }
    this.tallShipLanternMats = [];
    for (const mat of this.tallShipWindowMats) {
      mat.dispose();
    }
    this.tallShipWindowMats = [];
    for (const sp of this.tallShipLanternHalos) {
      sp.removeFromParent();
      sp.material.map?.dispose();
      sp.material.dispose();
    }
    this.tallShipLanternHalos = [];
    if (this.sternLanternLight) {
      this.sternLanternLight.intensity = 0;
    }
    this.victoryGuns = [];
    this.victoryGunLids = [];
    this.duyfGuns = [];
    this.duyfGunLids = [];
    this.duyfCannonsDeployed = false;
    this.duyfCannonDeployFrac = 0;
    this.gunportCloseFrac = { Low: 0, Mid: 0, Upp: 0 };
    this.outerBowspritStays = [];
    for (const sp of [
      this.portNavHalo,
      this.stbdNavHalo,
      this.mastNavHalo,
      this.foreMastNavHalo,
      this.sternNavHalo,
      this.cabinDoorHalo,
    ]) {
      sp?.material.dispose();
    }
    this.spinnakerMaterial.map?.dispose();
    this.nameplateTex?.dispose();
    if (this.nameplateSprite) {
      (this.nameplateSprite.material as THREE.SpriteMaterial).dispose();
    }
  }

  public setFirstPersonHandVisible(visible: boolean) {
    if (this.helmHandGroup) {
      this.helmHandGroup.visible = visible;
    }
  }

  public getSprayObject(): THREE.Object3D | null {
    return this.sprayPoints;
  }

  private createCanvasSailTexture(): THREE.CanvasTexture {
    const w = 1024;
    const h = 1024;
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d')!;

    // Deterministic PRNG for authentic weathered maritime canvas patina
    let seed = 18051927;
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };

    ctx.fillStyle = '#efe5d2';
    ctx.fillRect(0, 0, w, h);

    // 1. Traditional narrow sewn flax/cotton cloths (20 panels) with distinct aged tone shifts & stitched double seams
    const panels = 20;
    const panelH = h / panels;
    for (let i = 0; i < panels; i++) {
      const y = i * panelH;
      const jitter = Math.round((rand() - 0.5) * 14);
      const r = Math.min(248, Math.max(216, 236 + jitter));
      const g = Math.min(240, Math.max(204, 226 + Math.round(jitter * 0.92)));
      const b = Math.min(224, Math.max(182, 206 + Math.round(jitter * 0.80)));
      ctx.fillStyle = `rgb(${r}, ${g}, ${b})`;
      ctx.fillRect(0, y, w, panelH + 1);

      // Subtle per-panel shading gradient (gives each sewn cloth strip slight 3D pillowing)
      const pg = ctx.createLinearGradient(0, y, 0, y + panelH);
      pg.addColorStop(0.0, 'rgba(115, 96, 70, 0.12)');
      pg.addColorStop(0.14, 'rgba(255, 250, 240, 0.04)');
      pg.addColorStop(0.86, 'rgba(255, 250, 240, 0.0)');
      pg.addColorStop(1.0, 'rgba(105, 86, 62, 0.15)');
      ctx.fillStyle = pg;
      ctx.fillRect(0, y, w, panelH);

      // Crisp overlapped double-stitched seam line
      ctx.fillStyle = 'rgba(112, 92, 66, 0.34)';
      ctx.fillRect(0, y - 1.2, w, 2.4);
      ctx.fillStyle = 'rgba(252, 246, 234, 0.28)';
      ctx.fillRect(0, y + 1.4, w, 1.0);
    }

    // 2. Organic salt-spray & maritime weathering patina (soft blotches + warmer lower foot weathering)
    for (let i = 0; i < 65; i++) {
      const cx = rand() * w;
      const cy = rand() * h;
      const rad = 45 + rand() * 140;
      const dark = rand() < 0.68;
      const a = 0.025 + rand() * 0.045;
      const g = ctx.createRadialGradient(cx, cy, rad * 0.1, cx, cy, rad);
      g.addColorStop(0, dark ? `rgba(126, 106, 78, ${a.toFixed(3)})` : `rgba(252, 248, 238, ${(a * 0.85).toFixed(3)})`);
      g.addColorStop(1, 'rgba(126, 106, 78, 0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(cx, cy, rad, 0, Math.PI * 2);
      ctx.fill();
    }

    // Subtle salt/spray darkening near foot & bolt-rope edges
    const footGrad = ctx.createLinearGradient(0, h * 0.72, 0, h);
    footGrad.addColorStop(0, 'rgba(110, 92, 68, 0)');
    footGrad.addColorStop(1, 'rgba(102, 84, 60, 0.16)');
    ctx.fillStyle = footGrad;
    ctx.fillRect(0, h * 0.72, w, h * 0.28);

    // 3. Woven flax/cotton linen cross-hatch micro-grain
    ctx.fillStyle = 'rgba(118, 98, 72, 0.055)';
    for (let y = 0; y < h; y += 3) {
      ctx.fillRect(0, y, w, 1);
    }
    ctx.fillStyle = 'rgba(118, 98, 72, 0.045)';
    for (let x = 0; x < w; x += 4) {
      ctx.fillRect(x, 0, 1, h);
    }

    // 4. Crisp sculpted diagonal tension creases radiating from clew, tack & head corners (highlight + shadow pairs!)
    const drawCreaseFan = (ox: number, oy: number, angles: number[], len: number) => {
      for (const ang of angles) {
        const ex = ox + Math.cos(ang) * len;
        const ey = oy + Math.sin(ang) * len;
        const cpx = (ox + ex) * 0.5 + (rand() - 0.5) * 32;
        const cpy = (oy + ey) * 0.5 + (rand() - 0.5) * 32;
        const lw = 5 + rand() * 7;

        // Soft sunlit fold ridge
        const hg = ctx.createLinearGradient(ox, oy, ex, ey);
        hg.addColorStop(0, 'rgba(255, 251, 242, 0.22)');
        hg.addColorStop(0.55, 'rgba(255, 251, 242, 0.09)');
        hg.addColorStop(1, 'rgba(255, 251, 242, 0)');
        ctx.strokeStyle = hg;
        ctx.lineWidth = lw;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(ox - 4, oy - 3);
        ctx.quadraticCurveTo(cpx - 4, cpy - 3, ex - 4, ey - 3);
        ctx.stroke();

        // Adjacent shadow crease
        const cg = ctx.createLinearGradient(ox, oy, ex, ey);
        cg.addColorStop(0, 'rgba(86, 68, 46, 0.19)');
        cg.addColorStop(0.55, 'rgba(86, 68, 46, 0.08)');
        cg.addColorStop(1, 'rgba(86, 68, 46, 0)');
        ctx.strokeStyle = cg;
        ctx.lineWidth = lw * 0.85;
        ctx.beginPath();
        ctx.moveTo(ox, oy);
        ctx.quadraticCurveTo(cpx, cpy, ex, ey);
        ctx.stroke();
      }
    };
    drawCreaseFan(w, h, [-2.82, -2.62, -2.42, -2.22, -2.02, -1.85], 580);
    drawCreaseFan(0, h, [-0.40, -0.65, -0.90, -1.15, -1.35], 490);
    drawCreaseFan(0, 0, [0.38, 0.65, 0.92, 1.20], 450);
    drawCreaseFan(w, 0, [1.95, 2.25, 2.55, 2.78], 410);

    // 5. Two authentic reinforced horizontal reef bands + dangling dark reef points (garcettes de ris)
    const reefYs = [h * 0.62, h * 0.785];
    for (const ry of reefYs) {
      // Double-thickness stitched canvas reef band
      ctx.fillStyle = 'rgba(132, 110, 82, 0.22)';
      ctx.fillRect(0, ry - 5, w, 10);
      ctx.strokeStyle = 'rgba(96, 78, 54, 0.42)';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(0, ry - 5);
      ctx.lineTo(w, ry - 5);
      ctx.moveTo(0, ry + 5);
      ctx.lineTo(w, ry + 5);
      ctx.stroke();

      // Dangling reef-point ties (garcettes) + stitched grommet eyelets
      for (let x = 28; x < w - 20; x += 46) {
        ctx.fillStyle = 'rgba(72, 56, 38, 0.52)';
        ctx.beginPath();
        ctx.arc(x, ry, 2.3, 0, Math.PI * 2);
        ctx.fill();

        const sway = (rand() - 0.5) * 5;
        const tieLen = 22 + rand() * 10;
        ctx.strokeStyle = 'rgba(84, 66, 46, 0.58)';
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.moveTo(x, ry + 1);
        ctx.quadraticCurveTo(x + sway * 0.5, ry + tieLen * 0.55, x + sway, ry + tieLen);
        ctx.stroke();
      }
    }

    // 6. Reinforced stitched bolt-rope hems (ralingues) & corner patches
    ctx.fillStyle = 'rgba(116, 96, 70, 0.24)';
    ctx.fillRect(0, 0, w, 11);
    ctx.fillRect(0, h - 12, w, 12);
    ctx.fillRect(0, 0, 11, h);
    ctx.fillRect(w - 11, 0, 11, h);

    const drawCornerPatch = (cx: number, cy: number, r: number) => {
      const g = ctx.createRadialGradient(cx, cy, r * 0.15, cx, cy, r);
      g.addColorStop(0, 'rgba(114, 94, 68, 0.28)');
      g.addColorStop(0.75, 'rgba(128, 108, 80, 0.14)');
      g.addColorStop(1, 'rgba(128, 108, 80, 0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fill();
    };
    drawCornerPatch(0, h, 96);
    drawCornerPatch(w, h, 96);
    drawCornerPatch(0, 0, 78);
    drawCornerPatch(w, 0, 78);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.anisotropy = 8;
    return tex;
  }

  private createSailRoughnessTexture(): THREE.CanvasTexture {
    // NaN-free PBR roughness map: slightly smoother (0.78) on sunlit cloth panel bellies,
    // rougher/matte (0.97) along stitched seams, reef bands, creases & weathered hems.
    const w = 512;
    const h = 512;
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d')!;

    ctx.fillStyle = 'rgb(218, 218, 218)'; // ~0.85 base canvas roughness
    ctx.fillRect(0, 0, w, h);

    const panels = 20;
    const panelH = h / panels;
    for (let i = 0; i < panels; i++) {
      const y = i * panelH;
      const pg = ctx.createLinearGradient(0, y, 0, y + panelH);
      pg.addColorStop(0.0, 'rgb(246, 246, 246)');
      pg.addColorStop(0.25, 'rgb(206, 206, 206)');
      pg.addColorStop(0.75, 'rgb(210, 210, 210)');
      pg.addColorStop(1.0, 'rgb(248, 248, 248)');
      ctx.fillStyle = pg;
      ctx.fillRect(0, y, w, panelH);
    }

    // Matte reef bands
    ctx.fillStyle = 'rgb(248, 248, 248)';
    ctx.fillRect(0, h * 0.62 - 3, w, 6);
    ctx.fillRect(0, h * 0.785 - 3, w, 6);

    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.anisotropy = 4;
    return tex;
  }

  private createSailTranslucencyTexture(): THREE.CanvasTexture {
    // High-res grayscale transmission mask synchronized with the 20 sewn panels,
    // 2 reinforced reef bands, reef points, bolt-rope hems & corner patches.
    const w = 1024;
    const h = 1024;
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d')!;

    ctx.fillStyle = '#efefef';
    ctx.fillRect(0, 0, w, h);

    const panels = 20;
    const panelH = h / panels;
    for (let i = 0; i < panels; i++) {
      const y = i * panelH;
      const v = 234 + ((i % 3) - 1) * 7;
      ctx.fillStyle = `rgb(${v}, ${v}, ${v})`;
      ctx.fillRect(0, y, w, panelH);

      // Double-layer overlapped seam attenuates backlight visibly like real stitched flax sails
      ctx.fillStyle = 'rgba(118, 118, 118, 0.62)';
      ctx.fillRect(0, y - 1.5, w, 3.0);
    }

    // Two reinforced reef bands + reef points
    for (const ry of [h * 0.62, h * 0.785]) {
      ctx.fillStyle = 'rgba(122, 122, 122, 0.56)';
      ctx.fillRect(0, ry - 4.5, w, 9.0);
      for (let x = 28; x < w - 20; x += 46) {
        ctx.fillStyle = 'rgba(95, 95, 95, 0.58)';
        ctx.fillRect(x - 1.2, ry - 1, 2.4, 24);
      }
    }

    // Narrow perimeter tabling / bolt-rope hems
    ctx.fillStyle = 'rgba(130, 130, 130, 0.48)';
    ctx.fillRect(0, 0, w, 11);
    ctx.fillRect(0, h - 12, w, 12);
    ctx.fillRect(0, 0, 11, h);
    ctx.fillRect(w - 11, 0, 11, h);

    // Corner reinforcement patches (tack, clew, head, peak)
    const drawCornerPatch = (cx: number, cy: number, r: number) => {
      const g = ctx.createRadialGradient(cx, cy, r * 0.15, cx, cy, r);
      g.addColorStop(0, 'rgba(110, 110, 110, 0.58)');
      g.addColorStop(0.65, 'rgba(145, 145, 145, 0.30)');
      g.addColorStop(1, 'rgba(240, 240, 240, 0.0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fill();
    };
    drawCornerPatch(0, h, 96);
    drawCornerPatch(w, h, 96);
    drawCornerPatch(0, 0, 78);
    drawCornerPatch(w, 0, 78);

    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.anisotropy = 8;
    return tex;
  }

  private applyBacklitSailShader(mat: THREE.MeshStandardMaterial, intensity: number, useSeamMask: boolean) {
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uSunDir = this.sailBacklightUniforms.uSunDir;
      shader.uniforms.uSunColor = this.sailBacklightUniforms.uSunColor;
      shader.uniforms.uBacklightStrength = this.sailBacklightUniforms.uBacklightStrength;
      shader.uniforms.uTranslucencyMap = this.sailBacklightUniforms.uTranslucencyMap;

      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
          uniform vec3 uSunDir;
          uniform vec3 uSunColor;
          uniform float uBacklightStrength;
          uniform sampler2D uTranslucencyMap;`
        )
        .replace(
          '#include <lights_fragment_end>',
          `#include <lights_fragment_end>
          {
            vec3 sViewDir = normalize(vViewPosition);
            vec3 sSunView = normalize((viewMatrix * vec4(uSunDir, 0.0)).xyz);
            float backFacing = max(0.0, dot(-geometryNormal, sSunView));
            float viewThroughSun = pow(max(0.0, dot(sViewDir, -sSunView)), 2.0);
            float sunShadowVis = 1.0;
            #if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 0
              if ( receiveShadow ) {
                DirectionalLightShadow dirSh = directionalLightShadows[ 0 ];
                // Slight negative bias (~0.25m toward sun) prevents thin double-sided sail self-shadowing
                // while projecting crisp shadows of the mainsail, mast, gaff & rigging through the backlit sail!
                sunShadowVis = getShadow(
                  directionalShadowMap[ 0 ],
                  dirSh.shadowMapSize,
                  dirSh.shadowIntensity,
                  dirSh.shadowBias - 0.0014,
                  dirSh.shadowRadius,
                  vDirectionalShadowCoord[ 0 ]
                );
              }
            #endif
            float clothTrans = ${useSeamMask ? 'texture2D(uTranslucencyMap, vMapUv).r' : '0.92'};
            // Realistic canvas translucency: shadowed side stays clearly darker than sunlit face, with warm glow only when looking through toward the sun
            float scatter = (0.16 * backFacing + 0.48 * viewThroughSun * backFacing) * clothTrans * uBacklightStrength * (0.08 + 0.92 * sunShadowVis);
            vec3 warmTint = mix(vec3(1.04, 0.95, 0.80), vec3(1.14, 0.98, 0.76), viewThroughSun);
            reflectedLight.directDiffuse += diffuseColor.rgb * uSunColor * warmTint * scatter * ${intensity.toFixed(2)};
          }`
        );
    };
    mat.customProgramCacheKey = () => `backlit-sail-v3-${useSeamMask ? 'canvas' : 'spi'}-${intensity}`;
  }

  public setSunLighting(sunDir: THREE.Vector3, sunColor: THREE.Color, backlightStrength: number): void {
    this.sailBacklightUniforms.uSunDir.value.copy(sunDir).normalize();
    this.sailBacklightUniforms.uSunColor.value.copy(sunColor);
    this.sailBacklightUniforms.uBacklightStrength.value = Math.max(0, Math.min(1.5, backlightStrength));
  }

  private createSpinnakerTexture(boatId: BoatId = this.boatId): THREE.CanvasTexture {
    const w = 1024;
    const h = 1024;
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d')!;

    const drawDiamond = (cx: number, cy: number, rx: number, ry: number, fill: string, stroke?: string, lw = 6) => {
      ctx.beginPath();
      ctx.moveTo(cx, cy - ry);
      ctx.lineTo(cx + rx, cy);
      ctx.lineTo(cx, cy + ry);
      ctx.lineTo(cx - rx, cy);
      ctx.closePath();
      ctx.fillStyle = fill;
      ctx.fill();
      if (stroke) {
        ctx.strokeStyle = stroke;
        ctx.lineWidth = lw;
        ctx.stroke();
      }
    };

    const drawStar = (cx: number, cy: number, outerR: number, innerR: number, points: number, fill: string, stroke?: string) => {
      ctx.beginPath();
      for (let i = 0; i < points * 2; i++) {
        const ang = (i * Math.PI) / points - Math.PI / 2;
        const r = i % 2 === 0 ? outerR : innerR;
        const px = cx + Math.cos(ang) * r;
        const py = cy + Math.sin(ang) * r;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.fillStyle = fill;
      ctx.fill();
      if (stroke) {
        ctx.strokeStyle = stroke;
        ctx.lineWidth = 4;
        ctx.stroke();
      }
    };

    const drawNameBanner = (
      title: string,
      cy: number,
      fillCol: string,
      outlineCol: string,
      fontSize = 68,
      accentCol?: string
    ) => {
      ctx.save();
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = `700 ${fontSize}px Georgia, "Times New Roman", serif`;
      ctx.lineJoin = 'round';
      ctx.lineWidth = 10;
      ctx.strokeStyle = outlineCol;
      ctx.strokeText(title, w * 0.5, cy);
      ctx.fillStyle = fillCol;
      ctx.fillText(title, w * 0.5, cy);
      if (accentCol) {
        const ruleW = Math.min(340, ctx.measureText(title).width * 0.86);
        ctx.strokeStyle = accentCol;
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.moveTo(w * 0.5 - ruleW * 0.5, cy + fontSize * 0.54);
        ctx.lineTo(w * 0.5 + ruleW * 0.5, cy + fontSize * 0.54);
        ctx.stroke();
      }
      ctx.restore();
    };

    if (boatId === 'tuiga') {
      // Crisp ivory-white canvas with Monaco crimson & gold chevrons + crown emblem
      ctx.fillStyle = '#faf7ef';
      ctx.fillRect(0, 0, w, h);

      ctx.fillStyle = '#b91c24';
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(w, 0);
      ctx.lineTo(w, h * 0.24);
      ctx.lineTo(w * 0.5, h * 0.30);
      ctx.lineTo(0, h * 0.24);
      ctx.closePath();
      ctx.fill();

      ctx.fillStyle = '#d4a648';
      ctx.beginPath();
      ctx.moveTo(0, h * 0.24);
      ctx.lineTo(w * 0.5, h * 0.30);
      ctx.lineTo(w, h * 0.24);
      ctx.lineTo(w, h * 0.265);
      ctx.lineTo(w * 0.5, h * 0.325);
      ctx.lineTo(0, h * 0.265);
      ctx.closePath();
      ctx.fill();

      ctx.fillStyle = '#b91c24';
      ctx.fillRect(0, h * 0.80, w, h * 0.20);
      ctx.fillStyle = '#d4a648';
      ctx.fillRect(0, h * 0.785, w, h * 0.015);

      // Monaco Yacht Club D3 Diamond & Crown Crest
      drawDiamond(512, 435, 118, 92, '#faf7ef', '#b91c24', 8);
      drawDiamond(512, 435, 102, 78, '#b91c24', '#d4a648', 4);
      ctx.fillStyle = '#faf7ef';
      ctx.font = '700 66px Georgia, serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('D3', 512, 442);
      drawStar(512, 336, 22, 9, 5, '#d4a648', '#8f1920');

      drawNameBanner('TUIGA', 605, '#8f1920', '#faf7ef', 84, '#d4a648');
    } else if (boatId === 'lady-anne') {
      // Iconic J-Class / 15m JI tri-color: crimson crown, snow-white belly, Admiralty navy foot
      ctx.fillStyle = '#b81d24';
      ctx.fillRect(0, 0, w, h * 0.30);
      ctx.fillStyle = '#fbfaf5';
      ctx.fillRect(0, h * 0.30, w, h * 0.42);
      ctx.fillStyle = '#143b70';
      ctx.fillRect(0, h * 0.72, w, h * 0.28);

      ctx.fillStyle = '#d6a84a';
      ctx.fillRect(0, h * 0.295, w, 10);
      ctx.fillRect(0, h * 0.715, w, 10);

      // Classic Regatta Diamond Crest "D10" & gold thistle star
      drawDiamond(512, 425, 128, 96, '#ffffff', '#143b70', 9);
      ctx.fillStyle = '#143b70';
      ctx.font = '700 64px Georgia, serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('D10', 512, 430);
      drawStar(512, 342, 20, 8, 5, '#d6a84a', '#143b70');

      drawNameBanner('THE LADY ANNE', 600, '#143b70', '#fbfaf5', 60, '#b81d24');
    } else if (boatId === 'pen-duick') {
      // Breton crimson, black V-cheeks, white compass ring & black-headed gull silhouette
      ctx.fillStyle = '#b91c1c';
      ctx.fillRect(0, 0, w, h);

      // Sleek charcoal-black twin bottom corner gussets
      ctx.fillStyle = '#17191d';
      ctx.beginPath();
      ctx.moveTo(0, h * 0.62);
      ctx.lineTo(w * 0.42, h);
      ctx.lineTo(0, h);
      ctx.closePath();
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(w, h * 0.62);
      ctx.lineTo(w * 0.58, h);
      ctx.lineTo(w, h);
      ctx.closePath();
      ctx.fill();

      // White & gold diagonal pinstripe accent
      ctx.strokeStyle = '#f8fafc';
      ctx.lineWidth = 10;
      ctx.beginPath();
      ctx.moveTo(0, h * 0.62);
      ctx.lineTo(w * 0.42, h);
      ctx.moveTo(w, h * 0.62);
      ctx.lineTo(w * 0.58, h);
      ctx.stroke();

      // Circular white medallion with black-headed gull ("Pen Duick") soaring wing silhouette
      ctx.beginPath();
      ctx.arc(512, 420, 108, 0, Math.PI * 2);
      ctx.fillStyle = '#faf8f2';
      ctx.fill();
      ctx.lineWidth = 8;
      ctx.strokeStyle = '#d4a648';
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(418, 410);
      ctx.quadraticCurveTo(466, 355, 512, 412);
      ctx.quadraticCurveTo(558, 355, 606, 410);
      ctx.quadraticCurveTo(560, 388, 512, 434);
      ctx.quadraticCurveTo(464, 388, 418, 410);
      ctx.closePath();
      ctx.fillStyle = '#17191d';
      ctx.fill();
      ctx.beginPath();
      ctx.arc(512, 396, 11, 0, Math.PI * 2);
      ctx.fill();

      drawNameBanner('PEN DUICK', 605, '#faf8f2', '#17191d', 74, '#d4a648');
    } else {
      // Period-authentic 1910–1945 antique cream/ecru cotton canvas (Tally Ho, Jolie Brise, La Goleta,
      // and square courses on Johanna Lucretia & La Belle Poule — no modern colored nylon!)
      const isSquareCourse = boatId === 'johanna-lucretia' || boatId === 'la-belle-poule';
      const baseCream =
        boatId === 'la-belle-poule'
          ? '#f5efe0'
          : boatId === 'johanna-lucretia'
            ? '#efe4cb'
            : '#f2e8d0';
      ctx.fillStyle = baseCream;
      ctx.fillRect(0, 0, w, h);

      // Subtle natural woven cotton cloth shading across vertical laizes (cloth strips)
      const nCloths = isSquareCourse ? 14 : 18;
      for (let i = 0; i < nCloths; i++) {
        const x0 = (i / nCloths) * w;
        const cw = w / nCloths;
        const shade = (i % 2 === 0 ? 1 : -1) * 0.018;
        ctx.fillStyle = shade > 0 ? 'rgba(255, 250, 235, 0.28)' : 'rgba(138, 115, 78, 0.06)';
        ctx.fillRect(x0, 0, cw, h);
      }

      // Soft warm sun-aged cotton border & stitched bolt-rope hem
      ctx.strokeStyle = 'rgba(130, 108, 72, 0.30)';
      ctx.lineWidth = 14;
      ctx.strokeRect(7, 7, w - 14, h - 14);

      if (isSquareCourse) {
        // Authentic tall-ship square course ("voile de fortune carrée"): horizontal reef bands & clew patches
        ctx.fillStyle = 'rgba(150, 126, 88, 0.14)';
        ctx.fillRect(0, h * 0.24, w, 18);
        ctx.fillRect(0, h * 0.48, w, 18);
        // Subtle stitched reef points along both reef bands
        ctx.strokeStyle = 'rgba(105, 86, 58, 0.36)';
        ctx.lineWidth = 3;
        for (let i = 1; i < nCloths; i++) {
          const rx = (i / nCloths) * w;
          ctx.beginPath();
          ctx.moveTo(rx, h * 0.24 - 8);
          ctx.lineTo(rx, h * 0.24 + 26);
          ctx.moveTo(rx, h * 0.48 - 8);
          ctx.lineTo(rx, h * 0.48 + 26);
          ctx.stroke();
        }
        // Triangular reinforced corner patches at all four corners
        ctx.fillStyle = 'rgba(155, 132, 94, 0.18)';
        for (const [cx, cy, dx, dy] of [
          [0, 0, 120, 120],
          [w, 0, -120, 120],
          [0, h, 140, -140],
          [w, h, -140, -140],
        ]) {
          ctx.beginPath();
          ctx.moveTo(cx, cy);
          ctx.lineTo(cx + dx, cy);
          ctx.lineTo(cx, cy + dy);
          ctx.closePath();
          ctx.fill();
        }
      } else {
        // Authentic 1910–1927 Edwardian cotton spinnaker: subtle head & clew reinforcement patches
        ctx.fillStyle = 'rgba(155, 132, 94, 0.16)';
        ctx.beginPath();
        ctx.moveTo(w * 0.36, 0);
        ctx.lineTo(w * 0.64, 0);
        ctx.lineTo(w * 0.50, 115);
        ctx.closePath();
        ctx.fill();
        for (const [cx, dx] of [
          [0, 135],
          [w, -135],
        ]) {
          ctx.beginPath();
          ctx.moveTo(cx, h);
          ctx.lineTo(cx + dx, h);
          ctx.lineTo(cx, h - 135);
          ctx.closePath();
          ctx.fill();
        }
      }
    }

    // Subtle tri-radial & cross-cut panel seam lines
    const seamCol =
      boatId === 'pen-duick' ? 'rgba(255, 225, 220, 0.16)' : 'rgba(30, 26, 20, 0.12)';
    ctx.strokeStyle = seamCol;
    ctx.lineWidth = 2;
    for (let iu = 1; iu < 16; iu++) {
      const x = (iu / 16) * w;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, h);
      ctx.stroke();
    }
    for (let iv = 1; iv < 10; iv++) {
      const y = (iv / 10) * h;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.anisotropy = 4;
    return tex;
  }

  private createRedEnsignTexture(): THREE.CanvasTexture {
    const w = 512;
    const h = 256;
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d')!;

    // Traditional British Merchant Navy Red Ensign crimson field
    ctx.fillStyle = '#b61c24';
    ctx.fillRect(0, 0, w, h);

    // Union Jack in upper-hoist canton (u near 0, v near 1 -> canvas y near 0)
    const cw = w * 0.48;
    const ch = h * 0.50;
    ctx.fillStyle = '#0c2364';
    ctx.fillRect(0, 0, cw, ch);

    // White saltire diagonals
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = ch * 0.20;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(cw, ch);
    ctx.moveTo(cw, 0);
    ctx.lineTo(0, ch);
    ctx.stroke();

    // Red saltire diagonals
    ctx.strokeStyle = '#c81d25';
    ctx.lineWidth = ch * 0.09;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(cw, ch);
    ctx.moveTo(cw, 0);
    ctx.lineTo(0, ch);
    ctx.stroke();

    // White St George cross fimbriation
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(cw * 0.40, 0, cw * 0.20, ch);
    ctx.fillRect(0, ch * 0.36, cw, ch * 0.28);

    // Red St George cross
    ctx.fillStyle = '#c81d25';
    ctx.fillRect(cw * 0.44, 0, cw * 0.12, ch);
    ctx.fillRect(0, ch * 0.41, cw, ch * 0.18);

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    return tex;
  }

  private createWhiteEnsignTexture(): THREE.CanvasTexture {
    // Authentic 1805 Royal Navy White Ensign (Nelson's Trafalgar flagship HMS Victory!)
    const w = 512;
    const h = 256;
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d')!;

    ctx.fillStyle = '#f6f3ea';
    ctx.fillRect(0, 0, w, h);

    // Full-field crimson St George's Cross
    ctx.fillStyle = '#c41e24';
    ctx.fillRect(w * 0.455, 0, w * 0.09, h);
    ctx.fillRect(0, h * 0.41, w, h * 0.18);

    // Union Jack in upper-hoist canton
    const cw = w * 0.455;
    const ch = h * 0.41;
    ctx.fillStyle = '#0c2364';
    ctx.fillRect(0, 0, cw, ch);

    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = ch * 0.20;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(cw, ch);
    ctx.moveTo(cw, 0);
    ctx.lineTo(0, ch);
    ctx.stroke();

    ctx.strokeStyle = '#c81d25';
    ctx.lineWidth = ch * 0.09;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(cw, ch);
    ctx.moveTo(cw, 0);
    ctx.lineTo(0, ch);
    ctx.stroke();

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(cw * 0.40, 0, cw * 0.20, ch);
    ctx.fillRect(0, ch * 0.36, cw, ch * 0.28);

    ctx.fillStyle = '#c81d25';
    ctx.fillRect(cw * 0.44, 0, cw * 0.12, ch);
    ctx.fillRect(0, ch * 0.41, cw, ch * 0.18);

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    return tex;
  }

  private createFrenchEnsignTexture(): THREE.CanvasTexture {
    const w = 512;
    const h = 256;
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d')!;

    // Official French Navy ("Marine Nationale") optical proportions: 30% Bleu / 33% Blanc / 37% Rouge
    const wBlue = Math.round(w * 0.30);
    const wWhite = Math.round(w * 0.33);
    ctx.fillStyle = '#002654';
    ctx.fillRect(0, 0, wBlue, h);
    ctx.fillStyle = '#fafaf8';
    ctx.fillRect(wBlue, 0, wWhite, h);
    ctx.fillStyle = '#ce1126';
    ctx.fillRect(wBlue + wWhite, 0, w - (wBlue + wWhite), h);

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    return tex;
  }

  private createDutchVOCEnsignTexture(): THREE.CanvasTexture {
    const w = 512;
    const h = 256;
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d')!;

    // Iconic 1606 Duyfken golden-yellow flag with the Rampant Red Dutch Lion (Generaliteitsvlag — Photo 1, 2 & 4!)
    ctx.fillStyle = '#f2c81b';
    ctx.fillRect(0, 0, w, h);

    // Subtle woven cloth shading
    const grad = ctx.createLinearGradient(0, 0, w, h);
    grad.addColorStop(0, 'rgba(255,255,255,0.08)');
    grad.addColorStop(1, 'rgba(120,70,0,0.08)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    // Heraldic Rampant Crimson-Red Dutch Lion centered on the yellow field
    ctx.save();
    ctx.translate(w * 0.48, h * 0.52);
    ctx.scale(1.05, 1.05);
    ctx.fillStyle = '#b91c1c';
    ctx.strokeStyle = '#7c1212';
    ctx.lineWidth = 3;

    // Torso & chest
    ctx.beginPath();
    ctx.moveTo(-26, -42);
    ctx.quadraticCurveTo(10, -56, 22, -26);
    ctx.quadraticCurveTo(28, 10, 14, 42);
    ctx.quadraticCurveTo(-8, 48, -22, 24);
    ctx.quadraticCurveTo(-34, -8, -26, -42);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Head & mane
    ctx.beginPath();
    ctx.arc(-18, -54, 21, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    // Roaring snout
    ctx.beginPath();
    ctx.moveTo(-34, -60);
    ctx.lineTo(-48, -54);
    ctx.lineTo(-34, -46);
    ctx.closePath();
    ctx.fill();

    // Crown (gold)
    ctx.fillStyle = '#ffd84d';
    ctx.beginPath();
    ctx.moveTo(-28, -73);
    ctx.lineTo(-24, -84);
    ctx.lineTo(-18, -76);
    ctx.lineTo(-12, -85);
    ctx.lineTo(-7, -73);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Forelegs (raised, holding sword & bundle of arrows!)
    ctx.fillStyle = '#b91c1c';
    ctx.beginPath();
    ctx.moveTo(-24, -36);
    ctx.lineTo(-64, -56);
    ctx.lineTo(-56, -42);
    ctx.lineTo(-22, -22);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(-22, -14);
    ctx.lineTo(-62, -20);
    ctx.lineTo(-56, -6);
    ctx.lineTo(-20, 0);
    ctx.closePath();
    ctx.fill();

    // Hind legs (rampant stride)
    ctx.beginPath();
    ctx.moveTo(-14, 30);
    ctx.lineTo(-54, 68);
    ctx.lineTo(-38, 74);
    ctx.lineTo(-2, 42);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(10, 32);
    ctx.lineTo(42, 76);
    ctx.lineTo(24, 80);
    ctx.lineTo(-2, 46);
    ctx.closePath();
    ctx.fill();

    // Flowing S-curved rampant tail
    ctx.strokeStyle = '#b91c1c';
    ctx.lineWidth = 10;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(16, 26);
    ctx.bezierCurveTo(64, 14, 32, -46, 62, -56);
    ctx.stroke();

    // Raised silver/white sword in upper paw & bundle of 7 arrows in lower paw
    ctx.strokeStyle = '#f8f6ee';
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(-62, -52);
    ctx.lineTo(-36, -88);
    ctx.stroke();
    ctx.strokeStyle = '#7c1212';
    ctx.lineWidth = 3;
    for (let a = -2; a <= 2; a++) {
      ctx.beginPath();
      ctx.moveTo(-60, -14);
      ctx.lineTo(-78 + a * 3, -32 + a * 5);
      ctx.stroke();
    }
    ctx.restore();

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    return tex;
  }

  private makeGridSail(uSegs: number, vSegs: number, mat?: THREE.Material): SailMesh {
    const vertCount = (uSegs + 1) * (vSegs + 1);
    const positions = new Float32Array(vertCount * 3);
    const uvs = new Float32Array(vertCount * 2);
    const indices: number[] = [];

    for (let iv = 0; iv <= vSegs; iv++) {
      const v = iv / vSegs;
      for (let iu = 0; iu <= uSegs; iu++) {
        const u = iu / uSegs;
        const idx = iv * (uSegs + 1) + iu;
        uvs[idx * 2] = u;
        uvs[idx * 2 + 1] = v;
      }
    }

    for (let iv = 0; iv < vSegs; iv++) {
      for (let iu = 0; iu < uSegs; iu++) {
        const a = iv * (uSegs + 1) + iu;
        const b = a + 1;
        const c = a + (uSegs + 1) + 1;
        const d = a + (uSegs + 1);
        indices.push(a, b, c, a, c, d);
      }
    }

    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geom.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    geom.setIndex(indices);

    const mesh = new THREE.Mesh(geom, mat ?? this.sailMaterial);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    this.hullGroup.add(mesh);

    return { mesh, geom, uSegs, vSegs };
  }

  private buildSails() {
    this.mainSail = this.makeGridSail(14, 16);
    this.foreSail = this.makeGridSail(12, 14);
    this.topsail = this.makeGridSail(10, 12);
    this.foreTopsail = this.makeGridSail(8, 8);
    this.foreSquareTopsail = this.makeGridSail(12, 10);
    this.fishermanSail = this.makeGridSail(10, 10);
    const rigType = getBoatSpec(this.boatId).rigType;
    const isTwoMast = rigType === 'schooner' || rigType === 'topsail_schooner';
    const isTopsailSchooner = rigType === 'topsail_schooner';
    this.foreSail.mesh.visible = isTwoMast;
    this.foreTopsail.mesh.visible = rigType === 'schooner';
    this.foreSquareTopsail.mesh.visible = isTopsailSchooner;
    this.fishermanSail.mesh.visible = isTwoMast;
    this.staysail = this.makeGridSail(10, 12);
    this.jib = this.makeGridSail(10, 12);
    this.flyingJib = this.makeGridSail(9, 10);
    this.spinnakerSail = this.makeGridSail(20, 22, this.spinnakerMaterial);
    this.spinnakerSail.mesh.visible = false;
    this.duyfForeCourse = this.makeGridSail(12, 10);
    this.duyfForeTopsail = this.makeGridSail(10, 9);
    this.duyfMainCourse = this.makeGridSail(14, 10);
    this.duyfMainTopsail = this.makeGridSail(12, 9);
    this.duyfSpritSail = this.makeGridSail(10, 8);
    this.duyfMizzenLateen = this.makeGridSail(10, 10);
    this.hermForeTgall = this.makeGridSail(10, 8);
    this.hermMainTgall = this.makeGridSail(10, 8);
    this.hermMizTop = this.makeGridSail(10, 8);
    this.hermMizTgall = this.makeGridSail(8, 8);
    this.hermOuterJib = this.makeGridSail(10, 8);
    this.hermMainStaysail = this.makeGridSail(10, 8);
    this.hermTopStaysail = this.makeGridSail(10, 8);
    this.hermSpritsail = this.makeGridSail(10, 8);
    for (const ds of [
      this.duyfForeCourse,
      this.duyfForeTopsail,
      this.duyfMainCourse,
      this.duyfMainTopsail,
      this.duyfSpritSail,
      this.duyfMizzenLateen,
    ]) {
      ds.mesh.visible = rigType === 'dutch_jacht' || rigType === 'frigate_3m';
    }
    for (const hs of [
      this.hermForeTgall,
      this.hermMainTgall,
      this.hermMizTop,
      this.hermMizTgall,
      this.hermOuterJib,
      this.hermMainStaysail,
      this.hermTopStaysail,
      this.hermSpritsail,
    ]) {
      hs.mesh.visible = rigType === 'frigate_3m';
    }
    if (!this.duyfRigLines) {
      const rigLineBuf = new Float32Array(36 * 2 * 3);
      const rigLineGeom = new THREE.BufferGeometry();
      this.duyfRigPosAttr = new THREE.BufferAttribute(rigLineBuf, 3);
      rigLineGeom.setAttribute('position', this.duyfRigPosAttr);
      const rigLineMat = new THREE.LineBasicMaterial({ color: 0x6f5a3e, transparent: true, opacity: 0.88 });
      this.duyfRigLines = new THREE.LineSegments(rigLineGeom, rigLineMat);
      this.duyfRigLines.frustumCulled = false;
      this.duyfRigLines.visible = rigType === 'dutch_jacht' || rigType === 'frigate_3m';
      this.root.add(this.duyfRigLines);
    }
    if (this.tallShipRopes.length === 0) {
      const tsRopeGeom = new THREE.CylinderGeometry(0.045, 0.045, 1.0, 5);
      // Warm light natural hemp beige (authentic 17th-18th century running rigging!)
      const tsRopeMat = new THREE.MeshStandardMaterial({ color: 0xd6c39c, roughness: 0.90 });
      for (let i = 0; i < 26; i++) {
        const rm = new THREE.Mesh(tsRopeGeom, tsRopeMat);
        rm.frustumCulled = false;
        rm.visible = false;
        this.hullGroup.add(rm);
        this.tallShipRopes.push(rm);
      }
    }

    const burgeeMat = new THREE.MeshStandardMaterial({
      color: 0xc22821,
      emissive: 0x3b0806,
      roughness: 0.75,
      side: THREE.DoubleSide,
    });
    this.burgee = this.makeGridSail(8, 2, burgeeMat);
    this.burgee.mesh.castShadow = false;
    this.foreBurgee = this.makeGridSail(8, 2, burgeeMat);
    this.foreBurgee.mesh.castShadow = false;
    this.foreBurgee.mesh.visible = isTwoMast;

    this.ensignTexUK = this.createRedEnsignTexture();
    this.ensignTexWhite = this.createWhiteEnsignTexture();
    this.ensignTexFR = this.createFrenchEnsignTexture();
    this.ensignTexVOC = this.createDutchVOCEnsignTexture();
    this.ensignMat = new THREE.MeshStandardMaterial({
      map:
        this.boatId === 'duyfken'
          ? this.ensignTexVOC
          : this.boatId === 'victory'
            ? this.ensignTexWhite
            : this.boatId === 'la-belle-poule' || this.boatId === 'hermione'
              ? this.ensignTexFR
              : this.ensignTexUK,
      roughness: 0.78,
      emissive: 0x161218,
      emissiveIntensity: 0.06,
      side: THREE.DoubleSide,
    });
    this.redEnsign = this.makeGridSail(10, 4, this.ensignMat);
    this.redEnsign.mesh.castShadow = false;
    this.redEnsign.mesh.visible = isTopsailSchooner || rigType === 'dutch_jacht';

    // 3D Shroud Telltales (port = crimson red, starboard = emerald green) in helmsman's forward field of view
    this.portTellMat = new THREE.MeshStandardMaterial({
      color: 0xf03232,
      emissive: 0x5c0e0e,
      emissiveIntensity: 0.45,
      roughness: 0.72,
      side: THREE.DoubleSide,
    });
    this.stbdTellMat = new THREE.MeshStandardMaterial({
      color: 0x22de6c,
      emissive: 0x0b4c24,
      emissiveIntensity: 0.45,
      roughness: 0.72,
      side: THREE.DoubleSide,
    });
    this.portTelltale = this.makeGridSail(7, 1, this.portTellMat);
    this.stbdTelltale = this.makeGridSail(7, 1, this.stbdTellMat);
    this.portTelltale.mesh.castShadow = false;
    this.stbdTelltale.mesh.castShadow = false;

    if (!this.isRemote) {
      // Warm cockpit night lamp, interior cabin oil-lamp & localized port/starboard deck nav glow (local boat only)
      this.cockpitNightLight = new THREE.PointLight(0xffb45c, 0, 9.5, 1.5);
      this.cockpitNightLight.position.set(0, 1.98, 4.15);
      this.hullGroup.add(this.cockpitNightLight);

      this.cabinLampLight = new THREE.PointLight(0xffbe72, 0, 5.4, 1.8);
      this.cabinLampLight.position.set(0.32, 0.92, 1.65);
      this.hullGroup.add(this.cabinLampLight);

      this.portNavLight = new THREE.PointLight(0xff2820, 0, 4.5, 1.8);
      this.portNavLight.position.set(-1.76, 1.80, -1.85);
      this.hullGroup.add(this.portNavLight);

      this.stbdNavLight = new THREE.PointLight(0x20f068, 0, 4.5, 1.8);
      this.stbdNavLight.position.set(1.76, 1.80, -1.85);
      this.hullGroup.add(this.stbdNavLight);

      // Warm golden candlelight pool for Tall Ship stern lanterns (Victory, L'Hermione, Duyfken)
      this.sternLanternLight = new THREE.PointLight(0xffb44c, 0, 26, 1.5);
      this.sternLanternLight.position.set(0, 14.2, 33.4);
      this.hullGroup.add(this.sternLanternLight);
    }

    const makeHalo = (hex: string, scale: number, x: number, y: number, z: number): THREE.Sprite => {
      const spMat = new THREE.SpriteMaterial({
        map: getLightHaloTexture(hex),
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const sp = new THREE.Sprite(spMat);
      sp.position.set(x, y, z);
      sp.scale.set(scale, scale, 1);
      sp.visible = false;
      this.hullGroup.add(sp);
      return sp;
    };

    const housingMat = new THREE.MeshStandardMaterial({ color: 0x1e2226, roughness: 0.45, metalness: 0.7 });
    const housingGeom = new THREE.BoxGeometry(0.14, 0.22, 0.18);
    const navGeom = new THREE.SphereGeometry(0.082, 10, 8);
    this.portNavMat = new THREE.MeshStandardMaterial({
      color: COL_PORT_OFF.getHex(),
      emissive: 0xff2218,
      emissiveIntensity: 0,
      roughness: 0.25,
    });
    this.stbdNavMat = new THREE.MeshStandardMaterial({
      color: COL_STBD_OFF.getHex(),
      emissive: 0x1df268,
      emissiveIntensity: 0,
      roughness: 0.25,
    });
    this.mastNavMat = new THREE.MeshStandardMaterial({
      color: COL_MAST_OFF.getHex(),
      emissive: 0xffe8b0,
      emissiveIntensity: 0,
      roughness: 0.22,
    });
    this.sternNavMat = new THREE.MeshStandardMaterial({
      color: COL_STERN_OFF.getHex(),
      emissive: 0xffdf9e,
      emissiveIntensity: 0,
      roughness: 0.24,
    });

    this.portNavBox = new THREE.Mesh(housingGeom, housingMat);
    this.portNavBulb = new THREE.Mesh(navGeom, this.portNavMat);
    this.stbdNavBox = new THREE.Mesh(housingGeom, housingMat);
    this.stbdNavBulb = new THREE.Mesh(navGeom, this.stbdNavMat);
    this.hullGroup.add(this.portNavBox, this.portNavBulb, this.stbdNavBox, this.stbdNavBulb);
    this.portNavHalo = makeHalo('#ff2820', 1.45, -1.75, 1.85, -1.96);
    this.stbdNavHalo = makeHalo('#20f068', 1.45, 1.75, 1.85, -1.96);
    this.positionPortStbdNavLights(rigType === 'schooner', rigType === 'fife15mr', isTopsailSchooner);

    const mastY = isTopsailSchooner ? JOHANNA_RIG.mainTopmastTruck[1] - 0.08 : isTwoMast ? 18.88 : 18.08;
    const mastZ = isTopsailSchooner ? JOHANNA_RIG.mainTopmastTruck[2] : isTwoMast ? -0.08 : -1.36;
    this.mastNavBulb = new THREE.Mesh(navGeom, this.mastNavMat);
    this.mastNavBulb.position.set(0, mastY, mastZ);
    this.hullGroup.add(this.mastNavBulb);
    this.mastNavHalo = makeHalo('#fff0c8', 1.75, 0, mastY, mastZ);

    const foreNavY = isTopsailSchooner ? JOHANNA_RIG.foreTopmastTruck[1] - 0.05 : 16.46;
    const foreNavZ = isTopsailSchooner ? JOHANNA_RIG.foreTopmastTruck[2] : -4.00;
    this.foreMastNavBulb = new THREE.Mesh(navGeom, this.mastNavMat);
    this.foreMastNavBulb.position.set(0, foreNavY, foreNavZ);
    this.foreMastNavBulb.visible = isTwoMast;
    this.hullGroup.add(this.foreMastNavBulb);
    this.foreMastNavHalo = makeHalo('#fff0c8', 1.35, 0, foreNavY, foreNavZ);
    this.foreMastNavHalo.visible = false;

    this.sternNavBulb = new THREE.Mesh(new THREE.SphereGeometry(0.068, 10, 8), this.sternNavMat);
    this.sternNavBulb.position.set(0, 1.56, 7.05);
    this.hullGroup.add(this.sternNavBulb);
    this.sternNavHalo = makeHalo('#ffe8b2', 1.15, 0, 1.56, 7.05);

    this.cabinDoorHalo = makeHalo('#ff9c3a', 1.55, 0, 1.34, 3.22);
  }

  /** Attach port (red) & starboard (green) nav-light boards directly onto each yacht's actual shrouds. */
  private positionPortStbdNavLights(
    isSchooner: boolean,
    isFife: boolean,
    isTopsailSchooner: boolean,
    isDutchJacht = false
  ) {
    // Interpolated directly on Shroud_±1_1 (or ForeShroud_±1_1 for 2-masted schooners)
    const navX = isDutchJacht ? 2.45 : isTopsailSchooner ? 1.93 : isSchooner ? 1.78 : isFife ? 1.33 : 1.75;
    const navY = isDutchJacht ? 2.68 : isTopsailSchooner ? 2.45 : isSchooner ? 1.95 : isFife ? 1.78 : 1.85;
    const navZ = isDutchJacht ? -0.15 : isTopsailSchooner ? -4.60 : isSchooner ? -4.39 : isFife ? -2.30 : -1.96;

    if (this.portNavBox) this.portNavBox.position.set(-navX, navY - 0.02, navZ);
    if (this.portNavBulb) this.portNavBulb.position.set(-navX - 0.03, navY, navZ - 0.02);
    if (this.stbdNavBox) this.stbdNavBox.position.set(navX, navY - 0.02, navZ);
    if (this.stbdNavBulb) this.stbdNavBulb.position.set(navX + 0.03, navY, navZ - 0.02);
    if (this.portNavHalo) this.portNavHalo.position.set(-navX - 0.04, navY, navZ - 0.03);
    if (this.stbdNavHalo) this.stbdNavHalo.position.set(navX + 0.04, navY, navZ - 0.03);
    if (this.portNavLight) this.portNavLight.position.set(-navX - 0.06, navY, navZ - 0.04);
    if (this.stbdNavLight) this.stbdNavLight.position.set(navX + 0.06, navY, navZ - 0.04);
  }

  private buildReefRoll() {
    const rollGeom = new THREE.CylinderGeometry(0.11, 0.14, RIG.mainFootLength, 10);
    rollGeom.rotateX(Math.PI / 2);
    rollGeom.translate(0, 0.16, RIG.mainFootLength * 0.5 + 0.15);
    this.reefRollMesh = new THREE.Mesh(rollGeom, this.sailMaterial);
    this.reefRollMesh.castShadow = true;
    this.hullGroup.add(this.reefRollMesh);
    this.foreReefRollMesh = new THREE.Mesh(rollGeom, this.sailMaterial);
    this.foreReefRollMesh.castShadow = true;
    this.foreReefRollMesh.visible = false;
    this.hullGroup.add(this.foreReefRollMesh);
  }

  private buildDynamicLines() {
    const chainMat = new THREE.LineBasicMaterial({ color: 0x3b3e42 });
    this.anchorChainGeom = new THREE.BufferGeometry();
    const chainPts = new Float32Array(20 * 3);
    this.anchorChainGeom.setAttribute('position', new THREE.BufferAttribute(chainPts, 3));
    this.anchorChainLine = new THREE.Line(this.anchorChainGeom, chainMat);
    this.anchorChainLine.visible = false;
    this.anchorChainLine.frustumCulled = false;
    this.hullGroup.add(this.anchorChainLine);

    // Visible 3D rope cylinders: 6 for mainsheet tackle (via centreline traveller + rail turning block -> winch)
    // + 2 Jib + 2 Staysail + 2 Flying Jib sheet via rail turning blocks
    const ropeMat = new THREE.MeshStandardMaterial({ color: 0xc4b592, roughness: 0.88 });
    const ropeGeom = new THREE.CylinderGeometry(0.014, 0.014, 1.0, 6);
    for (let i = 0; i < 12; i++) {
      const m = new THREE.Mesh(ropeGeom, ropeMat);
      m.castShadow = true;
      m.frustumCulled = false;
      this.hullGroup.add(m);
      this.ropeTackleMeshes.push(m);
    }

    // Classic brass & oak 3D pulley blocks ("poulies") for mainsheet tackle & headsail rail turning leads
    const blockWoodMat = new THREE.MeshStandardMaterial({ color: 0x5c361a, roughness: 0.45, metalness: 0.08 });
    const blockBrassMat = new THREE.MeshStandardMaterial({ color: 0xc49a3a, roughness: 0.32, metalness: 0.82 });
    const blockSheaveMat = new THREE.MeshStandardMaterial({ color: 0x2a241d, roughness: 0.55, metalness: 0.35 });
    const createPulleyBlock = (scale = 1.0): THREE.Group => {
      const g = new THREE.Group();
      // Cheek shell (oak/ash oval block)
      const cheek = new THREE.Mesh(new THREE.BoxGeometry(0.075 * scale, 0.13 * scale, 0.095 * scale), blockWoodMat);
      cheek.castShadow = true;
      g.add(cheek);
      // Brass strap around block + shackle ring
      const strap = new THREE.Mesh(new THREE.BoxGeometry(0.082 * scale, 0.142 * scale, 0.026 * scale), blockBrassMat);
      g.add(strap);
      // Recessed sheave wheel
      const sheave = new THREE.Mesh(new THREE.CylinderGeometry(0.042 * scale, 0.042 * scale, 0.084 * scale, 12), blockSheaveMat);
      sheave.rotation.z = Math.PI * 0.5;
      g.add(sheave);
      // Brass axle pin
      const pin = new THREE.Mesh(new THREE.CylinderGeometry(0.012 * scale, 0.012 * scale, 0.094 * scale, 8), blockBrassMat);
      pin.rotation.z = Math.PI * 0.5;
      g.add(pin);
      this.hullGroup.add(g);
      return g;
    };
    this.pulleyBlocks = {
      boom: createPulleyBlock(1.05),
      traveller: createPulleyBlock(1.10),
      mainLead: createPulleyBlock(0.95),
      jibLead: createPulleyBlock(0.92),
      stayLead: createPulleyBlock(0.90),
      flyingLead: createPulleyBlock(0.88),
    };
    // Add brass boom bail collar on top of the boom block so it visibly hugs & attaches to the boom spar
    const boomBail = new THREE.Mesh(new THREE.TorusGeometry(0.085, 0.012, 8, 16), blockBrassMat);
    boomBail.position.set(0, 0.125, 0);
    this.pulleyBlocks.boom.add(boomBail);

    // Dynamic windward running backstay (leeward backstay stays cast off so it never clips the mainsail!)
    const stayMat = new THREE.MeshStandardMaterial({ color: 0x222426, roughness: 0.55, metalness: 0.45 });
    this.runningBackstayMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.010, 0.010, 1.0, 6), stayMat);
    this.runningBackstayMesh.frustumCulled = false;
    this.hullGroup.add(this.runningBackstayMesh);

    // Spruce spinnaker pole ("tangon") + guy, sheet & topping lift
    const poleMat = new THREE.MeshStandardMaterial({ color: 0xc28a49, roughness: 0.44 });
    this.spinnakerPoleMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.048, 0.056, 1.0, 10), poleMat);
    this.spinnakerPoleMesh.castShadow = true;
    this.spinnakerPoleMesh.visible = false;
    this.hullGroup.add(this.spinnakerPoleMesh);

    this.spiGuyMesh = new THREE.Mesh(ropeGeom, ropeMat);
    this.spiGuyMesh.visible = false;
    this.spiSheetMesh = new THREE.Mesh(ropeGeom, ropeMat);
    this.spiSheetMesh.visible = false;
    this.spiSheetAftMesh = new THREE.Mesh(ropeGeom, ropeMat);
    this.spiSheetAftMesh.visible = false;
    this.spiHalyardMesh = new THREE.Mesh(ropeGeom, ropeMat);
    this.spiHalyardMesh.visible = false;
    this.spiToppingLiftMesh = new THREE.Mesh(ropeGeom, ropeMat);
    this.spiToppingLiftMesh.visible = false;
    this.hullGroup.add(this.spiGuyMesh, this.spiSheetMesh, this.spiSheetAftMesh, this.spiHalyardMesh, this.spiToppingLiftMesh);
  }

  private placeRope(mesh: THREE.Mesh, p0: THREE.Vector3, p1: THREE.Vector3) {
    const diff = new THREE.Vector3().subVectors(p1, p0);
    const len = diff.length();
    if (len < 0.01) {
      mesh.visible = false;
      return;
    }
    mesh.visible = true;
    mesh.position.copy(p0).addScaledVector(diff, 0.5);
    mesh.scale.set(1, len, 1);
    mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), diff.normalize());
  }

  private createSprayTexture(): THREE.CanvasTexture {
    // Crisp fine water-droplet burst (ZERO white snowball / cotton orb!)
    const size = 128;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d')!;
    ctx.clearRect(0, 0, size, size);

    // Ultra-subtle mist whisper only (0.09 max, never a solid white ball)
    const mist = ctx.createRadialGradient(size * 0.5, size * 0.5, 2, size * 0.5, size * 0.5, size * 0.42);
    mist.addColorStop(0.0, 'rgba(240, 248, 255, 0.09)');
    mist.addColorStop(0.55, 'rgba(232, 244, 252, 0.04)');
    mist.addColorStop(1.0, 'rgba(225, 240, 250, 0.0)');
    ctx.fillStyle = mist;
    ctx.fillRect(0, 0, size, size);

    // 48 fine, crisp sparkling water droplets scattered organically
    let seed = 42197;
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    for (let i = 0; i < 72; i++) {
      const ang = rand() * Math.PI * 2;
      const rad = Math.sqrt(rand()) * (size * 0.44);
      const px = size * 0.5 + Math.cos(ang) * rad;
      const py = size * 0.5 + Math.sin(ang) * rad;
      const dr = 0.45 + Math.pow(rand(), 2.4) * 1.15;
      const da = 0.28 + rand() * 0.44;
      const dg = ctx.createRadialGradient(px, py, 0.1, px, py, dr);
      dg.addColorStop(0.0, `rgba(255, 255, 255, ${da.toFixed(2)})`);
      dg.addColorStop(0.55, `rgba(238, 248, 255, ${(da * 0.52).toFixed(2)})`);
      dg.addColorStop(1.0, 'rgba(225, 242, 252, 0.0)');
      ctx.fillStyle = dg;
      ctx.beginPath();
      ctx.arc(px, py, dr, 0, Math.PI * 2);
      ctx.fill();
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  private buildSprayFX() {
    const count = 1050;
    this.sprayPositions = new Float32Array(count * 3);
    this.sprayVelocities = new Float32Array(count * 3);
    this.sprayAges = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      this.sprayAges[i] = Math.random();
    }

    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.BufferAttribute(this.sprayPositions, 3));
    this.sprayMat = new THREE.PointsMaterial({
      map: this.createSprayTexture(),
      color: 0xf4f9fc,
      size: 0.62,
      transparent: true,
      opacity: 0.56,
      depthWrite: false,
    });
    this.sprayPoints = new THREE.Points(geom, this.sprayMat);
    this.sprayPoints.frustumCulled = false;
    this.hullGroup.add(this.sprayPoints);
  }

  public update(p: TallyHoUpdateParams, dt: number) {
    // 1. Rudder, Propeller, Tiller & Windward Sailor Hand
    if (this.rudderAssembly) {
      this.rudderAssembly.rotation.y = p.rudderAngle;
    }
    if (this.propellerObj) {
      if (p.motorOn) {
        this.propellerObj.rotation.z += dt * 20.0;
      } else if (Math.abs(p.boatSpeedKts) > 0.35) {
        this.propellerObj.rotation.z += dt * Math.abs(p.boatSpeedKts) * 0.45;
      }
    }
    if (this.helmHandGroup) {
      // Flip X so hand always reaches from the windward side of the cockpit (+1 Starboard, -1 Port)
      this.helmHandGroup.scale.x = p.tack === 'STARBOARD' ? 1 : -1;
    }
    if (this.helmWheelPivot) {
      this.helmWheelPivot.rotation.z = -p.rudderAngle * 3.8;
    }
    if (this.whipstaffPivot) {
      // Authentic 1606 whipstaff ("kolderstok"): pushing top of staff to port turns rudder to starboard!
      this.whipstaffPivot.rotation.z = -p.rudderAngle * 0.72;
    }

    // 2. Spin Bronze Cockpit Winches when trimming/easing sheets!
    if (Math.abs(p.sheetRate) > 0.01) {
      this.winchAngle += p.sheetRate * dt * 14.0;
      if (this.mainsheetWinchDrum) this.mainsheetWinchDrum.rotation.y = this.winchAngle;
      if (p.headsailSide > 0) {
        if (this.winchStbdJibDrum) this.winchStbdJibDrum.rotation.y = this.winchAngle;
        if (this.winchStbdStayDrum) this.winchStbdStayDrum.rotation.y = this.winchAngle;
      } else {
        if (this.winchPortJibDrum) this.winchPortJibDrum.rotation.y = this.winchAngle;
        if (this.winchPortStayDrum) this.winchPortStayDrum.rotation.y = this.winchAngle;
      }
    }

    // 3. Sail Progression:
    //    - Cutter / Fife 15m JI: 3 stages
    //    - Gaff Schooner (La Goleta): 4 stages with exclusive Fore Topsail <-> Fisherman swap
    //    - Topsail Schooner (Johanna Lucretia): 4 stages where Square Fore-Topsail AND Fisherman Staysail fly TOGETHER!
    const rigType = getBoatSpec(this.boatId).rigType;
    const isSchooner = rigType === 'schooner';
    const isTopsailSchooner = rigType === 'topsail_schooner';
    const isDutchJacht = rigType === 'dutch_jacht';
    const isFrigate = rigType === 'frigate_3m';
    const isTwoMast = isSchooner || isTopsailSchooner;
    const isFife = rigType === 'fife15mr';

    if (isDutchJacht) {
      this.hermForeTgall.mesh.visible = false;
      this.hermMainTgall.mesh.visible = false;
      this.hermMizTop.mesh.visible = false;
      this.hermMizTgall.mesh.visible = false;
      this.hermOuterJib.mesh.visible = false;
      this.hermMainStaysail.mesh.visible = false;
      this.hermTopStaysail.mesh.visible = false;
      this.hermSpritsail.mesh.visible = false;
      this.updateDutchJachtRig(p, dt);
    } else if (isFrigate) {
      this.updateFrigateRig(p, dt);
    } else {
      this.duyfForeCourse.mesh.visible = false;
      this.duyfForeTopsail.mesh.visible = false;
      this.duyfMainCourse.mesh.visible = false;
      this.duyfMainTopsail.mesh.visible = false;
      this.duyfSpritSail.mesh.visible = false;
      this.duyfMizzenLateen.mesh.visible = false;
      this.hermForeTgall.mesh.visible = false;
      this.hermMainTgall.mesh.visible = false;
      this.hermMizTop.mesh.visible = false;
      this.hermMizTgall.mesh.visible = false;
      this.hermOuterJib.mesh.visible = false;
      this.hermMainStaysail.mesh.visible = false;
      this.hermTopStaysail.mesh.visible = false;
      this.hermSpritsail.mesh.visible = false;
      if (this.duyfRigLines) this.duyfRigLines.visible = false;
      for (const rm of this.tallShipRopes) rm.visible = false;
      if (this.pulleyBlocks) {
        this.pulleyBlocks.boom.visible = true;
        this.pulleyBlocks.traveller.visible = true;
        this.pulleyBlocks.mainLead.visible = true;
      }
      this.runningBackstayMesh.visible = true;
    const stage1 = Math.min(1, p.sailHoist / 0.38);
    const stage2 = Math.max(0, Math.min(1, (p.sailHoist - 0.38) / 0.34));
    const stage3 = Math.max(0, Math.min(1, (p.sailHoist - 0.72) / 0.28));

    const sStage1 = Math.min(1, p.sailHoist / 0.34);
    const sStage2 = Math.max(0, Math.min(1, (p.sailHoist - 0.34) / 0.28));
    const sStage3 = Math.max(0, Math.min(1, (p.sailHoist - 0.62) / 0.20));
    const foreTopsailHoist =
      p.sailHoist <= 0.82 ? sStage3 : Math.max(0, 1 - (p.sailHoist - 0.82) / 0.08);
    const squareTopsailHoist = isTopsailSchooner
      ? Math.max(0, Math.min(1, (p.sailHoist - 0.60) / 0.22))
      : 0;
    const fishermanHoist = isTopsailSchooner
      ? Math.max(0, Math.min(1, (p.sailHoist - 0.82) / 0.16))
      : Math.max(0, Math.min(1, (p.sailHoist - 0.90) / 0.10));

    const effStage1 = isTwoMast ? sStage1 : stage1;
    const effStage2 = isTwoMast ? sStage2 : stage2;
    const effStage3 = isTwoMast ? sStage3 : stage3;
    const reefSplit = isTwoMast ? 0.34 : 0.38;

    const boomSign = p.boomAngle >= 0 ? 1 : -1;
    const absBoom = Math.abs(p.boomAngle);
    const easeFactor = THREE.MathUtils.clamp((p.mainTrim - 0.04) / 0.86, 0, 1);
    const windLoad = THREE.MathUtils.clamp(0.54 + 0.48 * p.windPressure, 0.38, 1.28);
    // Authentic classic gaff-rig helical twist ("déversement / vrillage"): opens generously on reach, broad reach & run
    const offWindTwist = THREE.MathUtils.smoothstep((Math.abs(p.awaRad) * 180) / Math.PI, 55, 140);
    const twistMag = Math.min(
      0.86,
      (0.14 + (0.58 + 0.28 * offWindTwist) * Math.pow(easeFactor, 0.80)) *
        windLoad *
        Math.min(1, absBoom / 0.12)
    );
    // Physically stop the wooden gaff spar against the leeward shroud (~65-68 deg) while preserving rich twist
    const maxGaffYaw = isFife ? 1.12 : 1.18;
    const gaffYaw = THREE.MathUtils.clamp(p.boomAngle + boomSign * twistMag, -maxGaffYaw, maxGaffYaw);
    const topsailExtraTwist = boomSign * twistMag * 0.22;

    if (this.boomPivot) {
      this.boomPivot.rotation.y = p.boomAngle;
    }
    if (this.foreBoomPivot) {
      this.foreBoomPivot.rotation.y = p.boomAngle * 0.94;
    }

    const mainHoistFactor = effStage1 * 0.65 + effStage2 * 0.35;
    const schMainHoist = this.resolveSailHoist('mainSail', mainHoistFactor, dt);
    const schMainStage1 = Math.min(1, schMainHoist / 0.65);
    const schMainStage2 = Math.max(0, Math.min(1, (schMainHoist - 0.65) / 0.35));
    const schForeHoist = isTwoMast ? this.resolveSailHoist('foreSail', mainHoistFactor, dt) : mainHoistFactor;
    const schForeStage1 = isTwoMast ? Math.min(1, schForeHoist / 0.65) : effStage1;
    const schForeStage2 = isTwoMast ? Math.max(0, Math.min(1, (schForeHoist - 0.65) / 0.35)) : effStage2;
    const schSqTopHoist = isTopsailSchooner ? this.resolveSailHoist('foreSquareTopsail', squareTopsailHoist, dt) : squareTopsailHoist;
    const schForeTopHoistRaw = isSchooner ? this.resolveSailHoist('foreTopsail', foreTopsailHoist, dt) : foreTopsailHoist;
    const schForeTopHoist = Math.min(schForeTopHoistRaw, Math.max(0, (schForeHoist - 0.55) / 0.45));
    const schFishHoist = isTwoMast ? this.resolveSailHoist('fisherman', fishermanHoist, dt) : fishermanHoist;
    const schMainTopHoistRaw = this.resolveSailHoist('mainTopsail', effStage3, dt);
    const schMainTopHoist = Math.min(schMainTopHoistRaw, Math.max(0, (schMainHoist - 0.55) / 0.45));

    let gaffThroatY: number;
    let gaffAngle: number;
    const loweredY = isTopsailSchooner
      ? JOHANNA_RIG.gaffLoweredY
      : isSchooner
        ? 2.70
        : isFife
          ? FIFE_RIG.gaffLoweredY
          : RIG.gaffLoweredY;
    const reefedY = isTopsailSchooner
      ? JOHANNA_RIG.gaffReefedY
      : isSchooner
        ? 8.80
        : isFife
          ? FIFE_RIG.gaffReefedY
          : RIG.gaffReefedY;
    const hoistedY = isTopsailSchooner
      ? JOHANNA_RIG.gaffHoistedY
      : isSchooner
        ? 12.60
        : isFife
          ? FIFE_RIG.gaffHoistedY
          : RIG.gaffHoistedY;
    const peakLowered = isFife ? FIFE_RIG.gaffPeakAngleLowered : RIG.gaffPeakAngleLowered;
    const peakReefed = isFife ? FIFE_RIG.gaffPeakAngleReefed : RIG.gaffPeakAngleReefed;
    const peakHoisted = isFife ? FIFE_RIG.gaffPeakAngleHoisted : RIG.gaffPeakAngleHoisted;
    const mainBelowReef = schMainHoist <= 0.65;
    if (mainBelowReef) {
      gaffThroatY = THREE.MathUtils.lerp(loweredY, reefedY, schMainStage1);
      gaffAngle = THREE.MathUtils.lerp(peakLowered, peakReefed, schMainStage1);
    } else {
      gaffThroatY = THREE.MathUtils.lerp(reefedY, hoistedY, schMainStage2);
      gaffAngle = THREE.MathUtils.lerp(peakReefed, peakHoisted, schMainStage2);
    }

    const mainMastBaseY = isTopsailSchooner
      ? JOHANNA_RIG.boomPivot[1]
      : isSchooner
        ? 2.12
        : isFife
          ? FIFE_RIG.mastGooseneck[1]
          : RIG.mastGooseneck[1];
    const mainMastBaseZ = isTopsailSchooner
      ? JOHANNA_RIG.boomPivot[2]
      : isSchooner
        ? -0.54
        : isFife
          ? FIFE_RIG.boomPivot[2]
          : -1.94;
    const mainMastSlopeZ = isTopsailSchooner
      ? (JOHANNA_RIG.mainCap[2] - JOHANNA_RIG.mainDeck[2]) / (JOHANNA_RIG.mainCap[1] - JOHANNA_RIG.mainDeck[1])
      : isSchooner
        ? (-0.26 - -0.65) / (15.20 - 0.85)
        : isFife
          ? (FIFE_RIG.mastCap[2] - FIFE_RIG.mastDeck[2]) / (FIFE_RIG.mastCap[1] - FIFE_RIG.mastDeck[1])
          : (RIG.mastCap[2] - RIG.mastDeck[2]) / (RIG.mastCap[1] - RIG.mastDeck[1]);
    const gaffThroatZ = mainMastBaseZ + (gaffThroatY - mainMastBaseY) * mainMastSlopeZ;

    if (this.gaffPivot) {
      this.gaffPivot.position.set(0, gaffThroatY, gaffThroatZ);
      this.gaffPivot.rotation.order = 'YXZ';
      this.gaffPivot.rotation.y = gaffYaw;
      this.gaffPivot.rotation.x = -gaffAngle;
    }

    let foreGaffThroatY = isTopsailSchooner ? JOHANNA_RIG.foreGaffLoweredY : 2.60;
    let foreGaffThroatZ = isTopsailSchooner ? JOHANNA_RIG.foreBoomPivot[2] : -4.44;
    const foreBoomAngle = p.boomAngle * 0.94;
    const foreGaffYaw = THREE.MathUtils.clamp(foreBoomAngle + boomSign * twistMag * 0.88, -1.12, 1.12);
    const foreBelowReef = isTwoMast ? schForeHoist <= 0.65 : p.sailHoist <= reefSplit;
    const foreGaffAngle = foreBelowReef
      ? THREE.MathUtils.lerp(RIG.gaffPeakAngleLowered, RIG.gaffPeakAngleReefed, schForeStage1)
      : THREE.MathUtils.lerp(RIG.gaffPeakAngleReefed, RIG.gaffPeakAngleHoisted, schForeStage2);
    if (isTwoMast) {
      const fLow = isTopsailSchooner ? JOHANNA_RIG.foreGaffLoweredY : 2.60;
      const fReef = isTopsailSchooner ? JOHANNA_RIG.foreGaffReefedY : 6.85;
      const fHigh = isTopsailSchooner ? JOHANNA_RIG.foreGaffHoistedY : 9.85;
      foreGaffThroatY = foreBelowReef
        ? THREE.MathUtils.lerp(fLow, fReef, schForeStage1)
        : THREE.MathUtils.lerp(fReef, fHigh, schForeStage2);
      const foreSlopeZ = isTopsailSchooner
        ? (JOHANNA_RIG.foreCap[2] - JOHANNA_RIG.foreDeck[2]) / (JOHANNA_RIG.foreCap[1] - JOHANNA_RIG.foreDeck[1])
        : (-4.18 - -4.55) / (13.70 - 0.85);
      const foreBaseY = isTopsailSchooner ? JOHANNA_RIG.foreBoomPivot[1] : 2.04;
      const foreBaseZ = isTopsailSchooner ? JOHANNA_RIG.foreBoomPivot[2] : -4.44;
      foreGaffThroatZ = foreBaseZ + (foreGaffThroatY - foreBaseY) * foreSlopeZ;
      if (this.foreGaffPivot) {
        this.foreGaffPivot.position.set(0, foreGaffThroatY, foreGaffThroatZ);
        this.foreGaffPivot.rotation.order = 'YXZ';
        this.foreGaffPivot.rotation.y = foreGaffYaw;
        this.foreGaffPivot.rotation.x = -foreGaffAngle;
      }
    }

    // 3a. Articulated Square Fore-Topsail Yards (dynamic bracing & upper-yard hoisting on Johanna Lucretia)
    const tackSign = p.awaRad >= 0 ? 1 : -1;
    const braceMag = THREE.MathUtils.clamp((Math.PI - Math.abs(p.awaRad)) * 0.44, 0.0, 0.94);
    const yardYaw = tackSign * braceMag * THREE.MathUtils.lerp(1.06, 0.78, p.mainTrim);
    let upperYardY: number = JOHANNA_RIG.upperYardLoweredY;
    let upperYardZ: number = JOHANNA_RIG.lowerYardZ;
    if (isTopsailSchooner) {
      const foreTopSlopeZ =
        (JOHANNA_RIG.foreTopmastTruck[2] - JOHANNA_RIG.foreCap[2]) /
        (JOHANNA_RIG.foreTopmastTruck[1] - JOHANNA_RIG.foreCap[1]);
      upperYardY = THREE.MathUtils.lerp(
        JOHANNA_RIG.upperYardLoweredY,
        JOHANNA_RIG.upperYardHoistedY,
        schSqTopHoist
      );
      upperYardZ = JOHANNA_RIG.lowerYardZ + (upperYardY - JOHANNA_RIG.lowerYardY) * foreTopSlopeZ;
      if (this.foreLowerYardPivot) {
        this.foreLowerYardPivot.rotation.y = yardYaw;
      }
      if (this.foreUpperYardPivot) {
        this.foreUpperYardPivot.position.set(0, upperYardY, upperYardZ);
        this.foreUpperYardPivot.rotation.y = yardYaw * 1.04;
      }
    }

    // 3b. Companionway Doors, Sliding Hatch & Butterfly Skylight Wings driven by Wind Strength
    const cabinOpenTarget =
      THREE.MathUtils.clamp((21.0 - p.trueWindSpeedKts) / 5.0, 0, 1) * (p.waveImpact > 0.45 ? 0 : 1);
    const skylightOpenTarget =
      THREE.MathUtils.clamp((20.0 - p.trueWindSpeedKts) / 5.0, 0, 1) * (p.waveImpact > 0.35 ? 0 : 1);
    if (!this.openingsInitialized) {
      this.cabinOpen = cabinOpenTarget;
      this.skylightOpen = skylightOpenTarget;
      this.openingsInitialized = true;
    } else {
      const kOpen = Math.min(1, dt * 1.8);
      this.cabinOpen += (cabinOpenTarget - this.cabinOpen) * kOpen;
      this.skylightOpen += (skylightOpenTarget - this.skylightOpen) * kOpen;
    }
    if (this.companionwayDoorPort) {
      this.companionwayDoorPort.rotation.y = this.cabinOpen * 1.50;
    }
    if (this.companionwayDoorStbd) {
      this.companionwayDoorStbd.rotation.y = -this.cabinOpen * 1.50;
    }
    if (this.companionwayHatchSlide) {
      this.companionwayHatchSlide.position.z = this.hatchSlideBaseZ - this.cabinOpen * 0.44;
    }
    if (this.skylightWingPort) {
      this.skylightWingPort.rotation.z = -this.skylightOpen * 0.48;
    }
    if (this.skylightWingStbd) {
      this.skylightWingStbd.rotation.z = this.skylightOpen * 0.48;
    }

    this.reefRollMesh.position.set(
      0,
      isTopsailSchooner
        ? JOHANNA_RIG.boomPivot[1]
        : isSchooner
          ? 2.12
          : isFife
            ? FIFE_RIG.boomPivot[1]
            : RIG.boomPivot[1],
      isTopsailSchooner
        ? JOHANNA_RIG.boomPivot[2]
        : isSchooner
          ? -0.54
          : isFife
            ? FIFE_RIG.boomPivot[2]
            : RIG.boomPivot[2]
    );
    this.reefRollMesh.rotation.y = p.boomAngle;
    const reefBundle = schMainHoist < 0.04 ? 1.15 : Math.max(0, 1.0 - schMainStage2) * 0.72;
    this.reefRollMesh.visible = reefBundle > 0.05;
    this.reefRollMesh.scale.set(
      0.85 + reefBundle * 0.4,
      0.85 + reefBundle * 0.4,
      isTopsailSchooner
        ? JOHANNA_RIG.mainFootLength / RIG.mainFootLength
        : isSchooner
          ? 0.72
          : isFife
            ? FIFE_RIG.mainFootLength / RIG.mainFootLength
            : 1.0
    );

    if (isTwoMast) {
      this.foreReefRollMesh.position.set(
        0,
        isTopsailSchooner ? JOHANNA_RIG.foreBoomPivot[1] : 2.04,
        isTopsailSchooner ? JOHANNA_RIG.foreBoomPivot[2] : -4.44
      );
      this.foreReefRollMesh.rotation.y = foreBoomAngle;
      const foreReefBundle = schForeHoist < 0.04 ? 1.15 : Math.max(0, 1.0 - schForeStage2) * 0.72;
      this.foreReefRollMesh.visible = foreReefBundle > 0.05;
      this.foreReefRollMesh.scale.set(
        0.82 + foreReefBundle * 0.36,
        0.82 + foreReefBundle * 0.36,
        isTopsailSchooner ? JOHANNA_RIG.foreFootLength / RIG.mainFootLength : 0.48
      );
    } else {
      this.foreReefRollMesh.visible = false;
    }

    this.updateMainsail(
      p,
      schMainStage1,
      schMainHoist,
      gaffThroatY,
      gaffThroatZ,
      gaffAngle,
      gaffYaw,
      isSchooner,
      isFife,
      isTopsailSchooner
    );
    if (isTopsailSchooner) {
      this.updateForesail(
        p,
        schForeStage1,
        schForeHoist,
        foreGaffThroatY,
        foreGaffThroatZ,
        foreGaffAngle,
        foreGaffYaw,
        foreBoomAngle,
        true
      );
      this.foreTopsail.mesh.visible = false;
      this.updateForeSquareTopsail(p, schSqTopHoist, yardYaw, upperYardY, upperYardZ);
      this.updateFishermanStaysail(p, schFishHoist, true);
    } else if (isSchooner) {
      this.updateForesail(
        p,
        schForeStage1,
        schForeHoist,
        foreGaffThroatY,
        foreGaffThroatZ,
        foreGaffAngle,
        foreGaffYaw,
        foreBoomAngle,
        false
      );
      this.updateForeTopsail(p, schForeTopHoist, foreGaffThroatY, foreGaffThroatZ, foreGaffAngle, foreGaffYaw, topsailExtraTwist);
      this.foreSquareTopsail.mesh.visible = false;
      this.updateFishermanStaysail(p, schFishHoist, false);
    } else {
      this.foreSail.mesh.visible = false;
      this.foreTopsail.mesh.visible = false;
      this.foreSquareTopsail.mesh.visible = false;
      this.fishermanSail.mesh.visible = false;
    }
    this.updateTopsail(
      p,
      schMainTopHoist,
      gaffThroatY,
      gaffThroatZ,
      gaffAngle,
      gaffYaw,
      topsailExtraTwist,
      isSchooner,
      isFife,
      isTopsailSchooner
    );
    // Lower staysail, jib & flying jib cleanly onto the foredeck whenever the spinnaker or square course is hoisted
    // so there is NEVER any clipping or interference between the jibs and the spinnaker/square course.
    const headsailKeep = 1.0 - THREE.MathUtils.smoothstep(p.spinnakerHoist ?? 0, 0.02, 0.55);
    const stayHoistEff = this.resolveSailHoist('staysail', effStage1, dt) * headsailKeep;
    const jibHoistEff = this.resolveSailHoist('jib', effStage2, dt) * headsailKeep;
    const flyJibHoistEff =
      this.resolveSailHoist('flyingJib', effStage3, dt) * (isTopsailSchooner ? 1.0 : headsailKeep);
    const stayClew = this.updateHeadsail(
      this.staysail,
      stayHoistEff,
      isTopsailSchooner
        ? JOHANNA_RIG.staysailTack
        : isSchooner
          ? [0, 1.72, -7.45]
          : isFife
            ? FIFE_RIG.staysailTack
            : RIG.staysailTack,
      isTopsailSchooner
        ? JOHANNA_RIG.staysailHead
        : isSchooner
          ? [0, 11.75, -4.25]
          : isFife
            ? FIFE_RIG.staysailHead
            : RIG.staysailHead,
      isTopsailSchooner
        ? JOHANNA_RIG.staysailClewZ
        : isSchooner
          ? -4.95
          : isFife
            ? FIFE_RIG.staysailClewZ
            : RIG.staysailClewZ,
      isTopsailSchooner
        ? JOHANNA_RIG.staysailClewY
        : isSchooner
          ? 1.95
          : isFife
            ? FIFE_RIG.staysailClewY
            : RIG.staysailClewY,
      p,
      headsailKeep > 0.5
    );
    const jibClew = this.updateHeadsail(
      this.jib,
      jibHoistEff,
      isTopsailSchooner
        ? JOHANNA_RIG.jibTack
        : isSchooner
          ? [0, 2.08, -10.10]
          : isFife
            ? FIFE_RIG.jibTack
            : RIG.jibTack,
      isTopsailSchooner
        ? JOHANNA_RIG.jibHead
        : isSchooner
          ? [0, 13.45, -4.18]
          : isFife
            ? FIFE_RIG.jibHead
            : RIG.jibHead,
      isTopsailSchooner
        ? JOHANNA_RIG.jibClewZ
        : isSchooner
          ? -5.60
          : isFife
            ? FIFE_RIG.jibClewZ
            : RIG.jibClewZ,
      isTopsailSchooner
        ? JOHANNA_RIG.jibClewY
        : isSchooner
          ? 2.45
          : isFife
            ? FIFE_RIG.jibClewY
            : RIG.jibClewY,
      p,
      headsailKeep > 0.5
    );
    const flyingJibClew = this.updateHeadsail(
      this.flyingJib,
      flyJibHoistEff,
      isTopsailSchooner
        ? JOHANNA_RIG.flyingJibTack
        : isSchooner
          ? [0, 2.33, -11.68]
          : isFife
            ? FIFE_RIG.flyingJibTack
            : RIG.flyingJibTack,
      isTopsailSchooner
        ? JOHANNA_RIG.flyingJibHead
        : isSchooner
          ? [0, 16.15, -4.02]
          : isFife
            ? FIFE_RIG.flyingJibHead
            : RIG.flyingJibHead,
      isTopsailSchooner
        ? JOHANNA_RIG.flyingJibClewZ
        : isSchooner
          ? -6.70
          : isFife
            ? FIFE_RIG.flyingJibClewZ
            : RIG.flyingJibClewZ,
      isTopsailSchooner
        ? JOHANNA_RIG.flyingJibClewY
        : isSchooner
          ? 5.30
          : isFife
            ? FIFE_RIG.flyingJibClewY
            : RIG.flyingJibClewY,
      p,
      isTopsailSchooner || headsailKeep > 0.5
    );
    this.updateBurgee(p, isSchooner, isFife, isTopsailSchooner);
    this.updateRedEnsign(p, isTopsailSchooner);
    this.updateSpinnaker(p, isSchooner, isFife, isTopsailSchooner, yardYaw);

    // 4. Visible 3D Mainsheet 4-part Tackle (underside boom block -> centreline horse traveller -> rail turning block -> cockpit winch)
    const sinB = Math.sin(p.boomAngle);
    const cosB = Math.cos(p.boomAngle);
    const boomPivZ = isTopsailSchooner
      ? JOHANNA_RIG.boomPivot[2]
      : isSchooner
        ? -0.54
        : isFife
          ? FIFE_RIG.boomPivot[2]
          : RIG.boomPivot[2];
    const boomSpan = isTopsailSchooner ? 6.65 : isSchooner ? 6.10 : isFife ? 8.50 : 8.60;
    const boomBlockY = isTopsailSchooner ? 2.38 : isSchooner ? 2.16 : isFife ? 2.14 : 2.08;
    const boomBlockMid = new THREE.Vector3(sinB * boomSpan, boomBlockY, boomPivZ + cosB * boomSpan);
    const boomBlockL = new THREE.Vector3(sinB * boomSpan - cosB * 0.045, boomBlockY, boomPivZ + cosB * boomSpan + sinB * 0.045);
    const boomBlockR = new THREE.Vector3(sinB * boomSpan + cosB * 0.045, boomBlockY, boomPivZ + cosB * boomSpan - sinB * 0.045);
    // Keep mainsheet anchored at the centreline iron horse traveller (allows true close-hauled sheeting!)
    const travHalfSpan = isFife ? 0.36 : 0.48;
    const travX = THREE.MathUtils.clamp(sinB * 0.55, -travHalfSpan, travHalfSpan);
    const travY = isTopsailSchooner ? 1.56 : isFife ? 1.22 : 1.44;
    const travZ = isFife ? 6.32 : 6.48;
    const travMid = new THREE.Vector3(travX, travY, travZ);
    const travL = new THREE.Vector3(travX - 0.035, travY, travZ);
    const travR = new THREE.Vector3(travX + 0.035, travY, travZ);
    // Turning block ("poulie de renvoi") bolted on the starboard rail/coaming leading the hauling part cleanly to the winch
    const mainLeadBlock = new THREE.Vector3(
      isFife ? 0.68 : 0.78,
      isTopsailSchooner ? 1.52 : isFife ? 1.18 : 1.40,
      isFife ? 6.26 : 6.42
    );
    const mainWinch = new THREE.Vector3(0.34, isTopsailSchooner ? 1.62 : isFife ? 1.32 : 1.52, isFife ? 6.25 : 6.40);
    const winchTail = new THREE.Vector3(0.38, isTopsailSchooner ? 1.18 : isFife ? 0.96 : 1.10, isFife ? 6.04 : 6.18);

    this.placeRope(this.ropeTackleMeshes[0], boomBlockL, travL);
    this.placeRope(this.ropeTackleMeshes[1], boomBlockR, travR);
    this.placeRope(this.ropeTackleMeshes[2], travL, boomBlockR);
    this.placeRope(this.ropeTackleMeshes[3], travR, mainLeadBlock);
    this.placeRope(this.ropeTackleMeshes[4], mainLeadBlock, mainWinch);
    this.placeRope(this.ropeTackleMeshes[11], mainWinch, winchTail);

    if (this.pulleyBlocks) {
      this.pulleyBlocks.boom.position.copy(boomBlockMid);
      this.pulleyBlocks.boom.rotation.set(0, p.boomAngle, 0);
      this.pulleyBlocks.traveller.position.copy(travMid);
      this.pulleyBlocks.traveller.rotation.set(0, Math.atan2(boomBlockMid.x - travMid.x, boomBlockMid.z - travMid.z), 0);
      this.pulleyBlocks.mainLead.position.copy(mainLeadBlock);
      this.pulleyBlocks.mainLead.rotation.set(0, Math.PI * 0.5, Math.PI * 0.42);
    }

    const leeSign = p.headsailSide >= 0 ? 1 : -1;
    // Foc (Jib) sheet: Clew -> Leeward Rail Turning Block ("poulie sur le franc-bord") -> Cockpit Winch
    const jibFairlead = new THREE.Vector3(leeSign * (isFife ? 1.52 : 1.82), isFife ? 0.94 : 1.18, isFife ? -0.90 : -0.55);
    const jibWinch = new THREE.Vector3(leeSign * (isFife ? 0.74 : 1.02), isFife ? 1.24 : 1.44, isFife ? 4.55 : 4.58);
    if (jibClew) {
      this.placeRope(this.ropeTackleMeshes[5], jibClew, jibFairlead);
      this.placeRope(this.ropeTackleMeshes[6], jibFairlead, jibWinch);
      if (this.pulleyBlocks) {
        this.pulleyBlocks.jibLead.visible = true;
        this.pulleyBlocks.jibLead.position.copy(jibFairlead);
        this.pulleyBlocks.jibLead.rotation.set(0, 0, leeSign * 0.35);
      }
    } else {
      this.ropeTackleMeshes[5].visible = false;
      this.ropeTackleMeshes[6].visible = false;
      if (this.pulleyBlocks) this.pulleyBlocks.jibLead.visible = false;
    }

    // Trinquette (Staysail) sheet: Clew -> Leeward Rail Turning Block -> Aft Winch
    const stayFairlead = new THREE.Vector3(leeSign * (isFife ? 1.44 : 1.68), isFife ? 0.94 : 1.18, isFife ? -1.45 : -1.25);
    const stayWinch = new THREE.Vector3(leeSign * (isFife ? 0.74 : 1.02), isFife ? 1.24 : 1.44, isFife ? 5.20 : 5.24);
    if (stayClew) {
      this.placeRope(this.ropeTackleMeshes[7], stayClew, stayFairlead);
      this.placeRope(this.ropeTackleMeshes[8], stayFairlead, stayWinch);
      if (this.pulleyBlocks) {
        this.pulleyBlocks.stayLead.visible = true;
        this.pulleyBlocks.stayLead.position.copy(stayFairlead);
        this.pulleyBlocks.stayLead.rotation.set(0, 0, leeSign * 0.35);
      }
    } else {
      this.ropeTackleMeshes[7].visible = false;
      this.ropeTackleMeshes[8].visible = false;
      if (this.pulleyBlocks) this.pulleyBlocks.stayLead.visible = false;
    }

    // Clin-foc (Flying Jib / Jib Topsail) sheet -> Leeward Rail Turning Block -> Aft Winch
    const flyingFairlead = new THREE.Vector3(leeSign * (isFife ? 1.56 : 1.88), isFife ? 0.95 : 1.20, isFife ? -1.85 : -1.65);
    const flyingWinch = new THREE.Vector3(leeSign * (isFife ? 0.74 : 1.02), isFife ? 1.24 : 1.44, isFife ? 5.20 : 5.24);
    if (flyingJibClew) {
      this.placeRope(this.ropeTackleMeshes[9], flyingJibClew, flyingFairlead);
      this.placeRope(this.ropeTackleMeshes[10], flyingFairlead, flyingWinch);
      if (this.pulleyBlocks) {
        this.pulleyBlocks.flyingLead.visible = true;
        this.pulleyBlocks.flyingLead.position.copy(flyingFairlead);
        this.pulleyBlocks.flyingLead.rotation.set(0, 0, leeSign * 0.35);
      }
    } else {
      this.ropeTackleMeshes[9].visible = false;
      this.ropeTackleMeshes[10].visible = false;
      if (this.pulleyBlocks) this.pulleyBlocks.flyingLead.visible = false;
    }

    // Taut windward running backstay strictly OPPOSITE the eased boom (never cuts mainsail even dead downwind!)
    const windwardSign = p.boomAngle >= 0 ? -1 : 1;
    this.placeRope(
      this.runningBackstayMesh,
      new THREE.Vector3(
        windwardSign * (isTopsailSchooner ? 1.32 : isFife ? 1.04 : 1.15),
        isTopsailSchooner ? 1.65 : isFife ? 1.06 : 1.32,
        isTopsailSchooner ? 6.95 : isFife ? 6.50 : 6.70
      ),
      isTopsailSchooner
        ? new THREE.Vector3(0, JOHANNA_RIG.mainTopmastTruck[1] - 0.20, JOHANNA_RIG.mainTopmastTruck[2])
        : isSchooner
          ? new THREE.Vector3(0, 18.65, -0.09)
          : isFife
            ? new THREE.Vector3(0, 22.85, -1.44)
            : new THREE.Vector3(0, 17.85, -1.38)
    );
    }

    // 5. Anchor, Capstan Rotation & Chain
    const dAnchor = p.anchorDeployed - this.lastAnchorDeployed;
    if (Math.abs(dAnchor) > 1e-4 && this.capstanDrumPivot) {
      this.capstanDrumPivot.rotation.y += dAnchor * 18.0;
    }
    this.lastAnchorDeployed = p.anchorDeployed;
    if (this.anchorObj) {
      this.anchorObj.visible = p.anchorDeployed < 0.05;
    }
    if (p.anchorDeployed > 0.02) {
      this.anchorChainLine.visible = true;
      const chainPos = this.anchorChainGeom.attributes.position as THREE.BufferAttribute;
      const hawse = isTopsailSchooner ? JOHANNA_RIG.anchorHawse : isFife ? FIFE_RIG.anchorHawse : RIG.anchorHawse;
      const dropDepth = Math.min(p.anchorSeabedDepth + 1.0, p.anchorDeployed * (p.anchorSeabedDepth + 1.5));
      for (let i = 0; i < 20; i++) {
        const t = i / 19;
        const x = hawse[0] * (1 - t * 0.4);
        const y = hawse[1] - t * (hawse[1] + dropDepth);
        const z = hawse[2] - Math.sin(t * Math.PI) * 1.2 - t * 2.5 * p.anchorDeployed;
        chainPos.setXYZ(i, x, y, z);
      }
      chainPos.needsUpdate = true;
    } else {
      this.anchorChainLine.visible = false;
    }

    // 6. Bow spray particles + shroud telltales + time-of-day sail & cockpit lighting
    this.updateTelltales(p);
    const nf = p.nightFactor ?? 0;
    const dl = p.daylightFactor ?? (1 - nf);
    const tw = p.twilightFactor ?? 0;

    // Tint canvas color & warm backlit glow cleanly across day, sunset, and moonlit night
    this._colSailOut.copy(this._colSailDay).lerp(this._colSailSunset, tw * 0.72);
    this.sailMaterial.color.copy(this._colSailNight).lerp(this._colSailOut, 0.18 + 0.82 * dl);
    this._colEmisOut.copy(this._colEmisDay).lerp(this._colEmisSunset, tw * 0.85);
    this.sailMaterial.emissive.copy(this._colEmisNight).lerp(this._colEmisOut, dl);
    this.sailMaterial.emissiveIntensity = 0.02 + dl * (0.02 + tw * 0.22);

    this.spinnakerMaterial.color.setRGB(
      0.34 + 0.66 * dl + tw * 0.16,
      0.32 + 0.68 * dl + tw * 0.08,
      0.38 + 0.62 * dl
    );
    this.spinnakerMaterial.emissive.copy(this._colEmisNight).lerp(this._colEmisOut, dl);
    this.spinnakerMaterial.emissiveIntensity = 0.025 + dl * (0.03 + tw * 0.22);

    this.portTellMat.emissiveIntensity = 0.18 + dl * 0.30 + tw * 0.15;
    this.stbdTellMat.emissiveIntensity = 0.18 + dl * 0.30 + tw * 0.15;

    const navVis = THREE.MathUtils.smoothstep(nf, 0.22, 0.72);
    const showHalos = navVis > 0.01;

    if (this.cockpitNightLight) this.cockpitNightLight.intensity = navVis * 2.25;
    if (this.cabinLampLight) this.cabinLampLight.intensity = navVis * 1.80;
    if (this.portNavLight) this.portNavLight.intensity = navVis * 0.85;
    if (this.stbdNavLight) this.stbdNavLight.intensity = navVis * 0.85;

    this.portNavMat.color.copy(COL_PORT_OFF).lerp(COL_PORT_ON, navVis);
    this.stbdNavMat.color.copy(COL_STBD_OFF).lerp(COL_STBD_ON, navVis);
    this.mastNavMat.color.copy(COL_MAST_OFF).lerp(COL_MAST_ON, navVis);
    this.sternNavMat.color.copy(COL_STERN_OFF).lerp(COL_STERN_ON, navVis);

    this.portNavMat.emissiveIntensity = navVis * 5.2;
    this.stbdNavMat.emissiveIntensity = navVis * 5.2;
    this.mastNavMat.emissiveIntensity = navVis * 6.0;
    this.sternNavMat.emissiveIntensity = navVis * 4.5;

    this.portNavHalo.visible = showHalos;
    this.portNavHalo.material.opacity = navVis * 0.92;
    this.stbdNavHalo.visible = showHalos;
    this.stbdNavHalo.material.opacity = navVis * 0.92;
    this.mastNavHalo.visible = showHalos;
    this.mastNavHalo.material.opacity = navVis * 0.95;
    const isSchoonerNav = isTwoMast;
    this.foreMastNavBulb.visible = isSchoonerNav;
    this.foreMastNavHalo.visible = showHalos && isSchoonerNav;
    this.foreMastNavHalo.material.opacity = navVis * 0.88;
    const hasTallShipLanterns = this.tallShipLanternMats.length > 0;
    this.sternNavBulb.visible = !hasTallShipLanterns;
    this.sternNavHalo.visible = showHalos && !hasTallShipLanterns;
    this.sternNavHalo.material.opacity = navVis * 0.72;
    this.cabinDoorHalo.visible = showHalos && !hasTallShipLanterns;
    this.cabinDoorHalo.material.opacity = navVis * (0.28 + 0.52 * this.cabinOpen);

    // Tall ship warm stern lanterns + subtle candlelit cabin windows at dusk & night!
    const candleFlicker = 1.0 + 0.06 * Math.sin(p.time * 5.7) + 0.04 * Math.sin(p.time * 13.3);
    const lanternInt = navVis * 3.4 * candleFlicker;
    for (const mat of this.tallShipLanternMats) {
      mat.emissiveIntensity = lanternInt;
    }
    for (const sp of this.tallShipLanternHalos) {
      sp.visible = showHalos;
      sp.material.opacity = navVis * 0.78 * candleFlicker;
    }
    if (this.sternLanternLight) {
      const basePool = this.boatId === 'victory' ? 8.5 : this.boatId === 'hermione' ? 5.5 : this.boatId === 'duyfken' ? 2.8 : 0;
      this.sternLanternLight.intensity = navVis * basePool * candleFlicker;
    }
    // Gentle, cozy candlelit glow strictly through the glass panes (wooden mullions stay dark in contre-jour!)
    const windowGlowInt = navVis * 0.68 * (0.96 + 0.04 * Math.sin(p.time * 3.1));
    for (const mat of this.tallShipWindowMats) {
      mat.emissiveIntensity = windowGlowInt;
    }

    // HMS Victory heavy-weather gunport closing animation:
    // As wind or heel rises, crew runs cannons in and lowers the red-lined gunport lids deck-by-deck!
    if (this.boatId === 'victory' && (this.victoryGuns.length > 0 || this.victoryGunLids.length > 0)) {
      const heelDeg = (Math.abs(this.hullGroup.rotation.z) * 180) / Math.PI;
      const windKts = p.trueWindSpeedKts;
      const targetClose: Record<'Low' | 'Mid' | 'Upp', number> = {
        Low: windKts >= 16 || heelDeg >= 5.0 ? 1 : 0,
        Mid: windKts >= 22 || heelDeg >= 9.0 ? 1 : 0,
        Upp: windKts >= 27 || heelDeg >= 13.5 ? 1 : 0,
      };
      const animStep = Math.min(1, dt * 0.85);
      for (const dk of ['Low', 'Mid', 'Upp'] as const) {
        const cur = this.gunportCloseFrac[dk];
        const tgt = targetClose[dk];
        if (Math.abs(tgt - cur) > 0.001) {
          this.gunportCloseFrac[dk] = cur + Math.sign(tgt - cur) * Math.min(Math.abs(tgt - cur), animStep);
        }
      }
      // Step 1 (0.00 -> 0.52): cannons smoothly run INWARD inside the hull
      for (const g of this.victoryGuns) {
        const cf = this.gunportCloseFrac[g.deck];
        const retract = THREE.MathUtils.smoothstep(cf, 0.0, 0.52);
        g.obj.position.x = g.baseX - g.side * 1.18 * retract;
      }
      // Step 2 (0.28 -> 1.00): hinged gunport lids swing DOWN 90 deg flush over the ports!
      for (const lid of this.victoryGunLids) {
        const cf = this.gunportCloseFrac[lid.deck];
        const swing = THREE.MathUtils.smoothstep(cf, 0.28, 1.0);
        const theta = swing * (Math.PI * 0.5);
        // Pivot around top inner hinge edge of the 0.62 m lid
        const hingeX = lid.baseX - lid.side * 0.31;
        const hingeY = lid.baseY - 0.04;
        lid.obj.position.x = hingeX + lid.side * 0.31 * Math.cos(theta) - lid.side * 0.03 * swing;
        lid.obj.position.y = hingeY - 0.38 * Math.sin(theta);
        lid.obj.rotation.z = -lid.side * theta;
      }
    }

    // Duyfken 1606 interactive cannons: closed by default, click any gunport/cannon to deploy/stow,
    // and automatically run in & close lids in heavy wind/heel so water never floods the gun deck!
    if (this.boatId === 'duyfken' && (this.duyfGuns.length > 0 || this.duyfGunLids.length > 0)) {
      const heelDeg = (Math.abs(this.hullGroup.rotation.z) * 180) / Math.PI;
      const windKts = p.trueWindSpeedKts;
      const heavyWeather = windKts >= 20 || heelDeg >= 8.0;
      const targetDeploy = this.duyfCannonsDeployed && !heavyWeather ? 1 : 0;
      const animStep = Math.min(1, dt * 1.15);
      if (Math.abs(targetDeploy - this.duyfCannonDeployFrac) > 0.001) {
        this.duyfCannonDeployFrac +=
          Math.sign(targetDeploy - this.duyfCannonDeployFrac) *
          Math.min(Math.abs(targetDeploy - this.duyfCannonDeployFrac), animStep);
      }
      // Step 1 (0.00 -> 0.62): top-hinged lids swing open 95 deg; Step 2 (0.35 -> 1.00): wheeled bronze cannons roll out!
      const lidOpen = THREE.MathUtils.smoothstep(this.duyfCannonDeployFrac, 0.0, 0.62);
      const gunOut = THREE.MathUtils.smoothstep(this.duyfCannonDeployFrac, 0.35, 1.0);
      for (const lid of this.duyfGunLids) {
        lid.obj.rotation.z = lid.side * lidOpen * (Math.PI * 0.54);
      }
      for (const g of this.duyfGuns) {
        // Closed (gunOut=0): pulled 0.68 m inboard clear of closed lid; Deployed (gunOut=1): run out at baseX!
        g.obj.position.x = g.baseX - g.side * 0.68 * (1.0 - gunOut);
      }
    }

    const cabinGlowInt = navVis * 2.95;
    for (const mat of this.cabinGlowMats) {
      mat.emissiveIntensity = cabinGlowInt;
    }
    if (this.sprayMat) {
      this.sprayMat.color.setRGB(0.055 + 0.905 * dl, 0.075 + 0.905 * dl, 0.105 + 0.885 * dl);
    }
    if (!this.isRemote && this.sprayPoints) {
      this.updateSpray(p.boatSpeedKts, p.windPressure, p.waveImpact, p.awaRad, p.trueWindSpeedKts, dt);
    }
  }

  /**
   * Physical sail-vs-shroud collision ("appui de la voile sur le hauban").
   * Prevents the leeward shroud from slicing through an eased/twisted gaff sail:
   * inside the shroud span (r <= dLen) the canvas is pushed cleanly aft of the wire;
   * outboard of the shroud (r > dLen) the canvas smoothly wraps around the wire with a realistic pillow.
   */
  private constrainToLeewardShroud(
    x: number,
    y: number,
    z: number,
    mastZAtY: number,
    bellySign: number,
    xChain: number,
    yChain: number,
    zChain: number,
    xHound: number,
    yHound: number,
    zHound: number,
    out: [number, number]
  ): void {
    out[0] = x;
    out[1] = z;
    if (y < yChain - 0.35 || y > yHound + 1.45) return;

    const ts = THREE.MathUtils.clamp((y - yChain) / Math.max(0.5, yHound - yChain), 0, 1);
    const xs = bellySign * THREE.MathUtils.lerp(xChain, xHound, ts);
    const zs = THREE.MathUtils.lerp(zChain, zHound, ts);

    const dx = xs;
    const dz = zs - mastZAtY;
    const dLen = Math.hypot(dx, dz);
    if (dLen < 0.08) return;

    const erx = dx / dLen;
    const erz = dz / dLen;
    // Unit normal pointing AFT (+Z) behind the mast-to-shroud barrier
    const eax = -bellySign * erz;
    const eaz = bellySign * erx;

    // Projection along the mast -> shroud ray
    const r = x * erx + (z - mastZAtY) * erz;
    if (r <= 0.04) return;

    // Smooth vertical & radial fades: stay at FULL weight (1.0) across the entire shroud span
    // plus a 0.45 m outboard shoulder so no discrete mesh triangle can ever bridge in front of the wire!
    const vFadeTop = 1.0 - THREE.MathUtils.smoothstep(y, yHound + 0.10, yHound + 1.15);
    const vFadeBot = THREE.MathUtils.smoothstep(y, yChain - 0.35, yChain + 0.20);
    const rFade = THREE.MathUtils.smoothstep(r, 0.02, 0.14);
    let outboardDecay = 1.0;
    const shoulder = dLen + 0.45;
    if (r > shoulder) {
      const over = r - shoulder;
      const spread = Math.max(0.95, dLen * 1.20);
      outboardDecay = Math.exp(-((over * over) / (spread * spread)));
    }
    const weight = vFadeTop * vFadeBot * rFade * outboardDecay;
    if (weight <= 0.002) return;

    // Signed distance AFT of the shroud wire line
    const dAft = (x - xs) * eax + (z - zs) * eaz;
    const clearance = 0.11;

    if (dAft < clearance) {
      const push = (clearance - dAft) * weight;
      out[0] = x + eax * push;
      out[1] = z + eaz * push;
    }
  }

  private updateDutchJachtRig(p: TallyHoUpdateParams, dt: number) {
    // Hide all standard gaff/cutter/schooner sails, pulleys & ropes
    this.mainSail.mesh.visible = false;
    this.foreSail.mesh.visible = false;
    this.topsail.mesh.visible = false;
    this.foreTopsail.mesh.visible = false;
    this.foreSquareTopsail.mesh.visible = false;
    this.fishermanSail.mesh.visible = false;
    this.staysail.mesh.visible = false;
    this.jib.mesh.visible = false;
    this.flyingJib.mesh.visible = false;
    this.spinnakerSail.mesh.visible = false;
    this.reefRollMesh.visible = false;
    this.foreReefRollMesh.visible = false;
    this.runningBackstayMesh.visible = false;
    this.spinnakerPoleMesh.visible = false;
    this.spiGuyMesh.visible = false;
    this.spiSheetMesh.visible = false;
    this.spiSheetAftMesh.visible = false;
    this.spiHalyardMesh.visible = false;
    this.spiToppingLiftMesh.visible = false;
    for (const rm of this.ropeTackleMeshes) rm.visible = false;
    if (this.pulleyBlocks) {
      this.pulleyBlocks.boom.visible = false;
      this.pulleyBlocks.traveller.visible = false;
      this.pulleyBlocks.mainLead.visible = false;
      this.pulleyBlocks.jibLead.visible = false;
      this.pulleyBlocks.stayLead.visible = false;
      this.pulleyBlocks.flyingLead.visible = false;
    }

    // 3-stage 17th-century Dutch jacht sail deployment:
    // 0.00..0.40 -> Fore & Main Courses drop from lower yards
    // 0.35..0.72 -> Fore & Main Topsails hoist up the topmasts
    // 0.68..1.00 -> Spritsail (under bowsprit) & Mizzen Lateen unfurl!
    const courseHoist = Math.min(1, p.sailHoist / 0.40);
    const topsailHoist = Math.max(0, Math.min(1, (p.sailHoist - 0.35) / 0.37));
    const extraHoist = Math.max(0, Math.min(1, (p.sailHoist - 0.68) / 0.32));

    const fcHoist = this.resolveSailHoist('foreCourse', courseHoist, dt);
    const ftHoist = this.resolveSailHoist('foreTopsail', topsailHoist, dt);
    const mcHoist = this.resolveSailHoist('mainCourse', courseHoist, dt);
    const mtHoist = this.resolveSailHoist('mainTopsail', topsailHoist, dt);
    const spritHoist = this.resolveSailHoist('spritsail', extraHoist, dt);
    const lateenHoist = this.resolveSailHoist('lateen', extraHoist, dt);

    // Responsive yard bracing: p.mainTrim = 0 (bordé/close-hauled) -> braced sharp ~55 deg; p.mainTrim = 1 (choqué/downwind) -> square!
    const tackSign = p.awaRad >= 0 ? 1 : -1;
    const yardYaw = tackSign * THREE.MathUtils.lerp(0.96, 0.10, p.mainTrim);

    // 1. Fore Course & Trapezoidal Fore Topsail (lower yard right under ForeTop at y=9.65!)
    const foreUpperY = THREE.MathUtils.lerp(11.25, 16.05, ftHoist);
    if (this.duyfForeLowerYardPivot) this.duyfForeLowerYardPivot.rotation.y = yardYaw;
    if (this.duyfForeUpperYardPivot) {
      this.duyfForeUpperYardPivot.position.y = foreUpperY;
      this.duyfForeUpperYardPivot.rotation.y = yardYaw * 1.05;
    }
    const fcPts = this.updateSquareSailPanel(this.duyfForeCourse, fcHoist, -4.92, 9.62, 3.85, 8.65, 7.45, yardYaw, p, 0.88, 1.15);
    const ftPts = this.updateSquareSailPanel(this.duyfForeTopsail, ftHoist, -4.95, foreUpperY - 0.05, 9.80, 4.65, 8.45, yardYaw * 1.05, p, 0.42, 1.05);

    // 2. Main Course & Trapezoidal Main Topsail (lower yard right under MainTop at y=11.35!)
    const mainUpperY = THREE.MathUtils.lerp(12.95, 18.95, mtHoist);
    if (this.duyfMainLowerYardPivot) this.duyfMainLowerYardPivot.rotation.y = yardYaw * 0.96;
    if (this.duyfMainUpperYardPivot) {
      this.duyfMainUpperYardPivot.position.y = mainUpperY;
      this.duyfMainUpperYardPivot.rotation.y = yardYaw * 1.02;
    }
    const mcPts = this.updateSquareSailPanel(this.duyfMainCourse, mcHoist, -0.15, 11.32, 3.75, 10.40, 8.90, yardYaw * 0.96, p, 1.08, 1.20);
    const mtPts = this.updateSquareSailPanel(this.duyfMainTopsail, mtHoist, -0.12, mainUpperY - 0.05, 11.50, 5.65, 10.10, yardYaw * 1.02, p, 0.48, 1.08);

    // 3. Spritsail billowing boldly under the steep bowsprit
    if (this.duyfSpritYardPivot) this.duyfSpritYardPivot.rotation.y = yardYaw * 0.85;
    const spPts = this.updateSquareSailPanel(this.duyfSpritSail, spritHoist, -12.15, 5.12, 2.25, 5.85, 5.20, yardYaw * 0.85, p, 0.35, 1.28);

    // 4. Mizzen Lateen Sail on tilted antenna yard
    const mizzenYaw = THREE.MathUtils.clamp(p.boomAngle * 0.85, -1.05, 1.05);
    if (this.duyfMizzenYardPivot) this.duyfMizzenYardPivot.rotation.y = mizzenYaw;
    const mizClew = this.updateMizzenLateen(lateenHoist, mizzenYaw, p);

    // 4b. Natural light-beige hemp Sheets, Tacks & Yard Braces anchored SOLIDLY to deck pinrails & catheads!
    if (this.duyfRigLines) this.duyfRigLines.visible = false;
    let rIdx = 0;
    const setRope = (ax: number, ay: number, az: number, bx: number, by: number, bz: number, thickness = 0.28) => {
      if (rIdx >= this.tallShipRopes.length) return;
      const rm = this.tallShipRopes[rIdx++];
      const p0 = new THREE.Vector3(ax, ay, az);
      const p1 = new THREE.Vector3(bx, by, bz);
      this.placeRope(rm, p0, p1);
      rm.scale.x = thickness;
      rm.scale.z = thickness;
    };
    // Lower yard braces anchored cleanly inside waist & quarterdeck rails
    setRope(fcPts.headL[0], fcPts.headL[1], fcPts.headL[2], -1.85, 2.45, 0.4, 0.26);
    setRope(fcPts.headR[0], fcPts.headR[1], fcPts.headR[2], 1.85, 2.45, 0.4, 0.26);
    setRope(mcPts.headL[0], mcPts.headL[1], mcPts.headL[2], -1.30, 3.85, 5.8, 0.26);
    setRope(mcPts.headR[0], mcPts.headR[1], mcPts.headR[2], 1.30, 3.85, 5.8, 0.26);
    if (fcHoist > 0.05) {
      // Fore Course sheets (inboard of waist bulwark) & tacks (solidly to catheads at z=-6.35)
      setRope(fcPts.clewL[0], fcPts.clewL[1], fcPts.clewL[2], -2.28, 2.15, -1.65, 0.30);
      setRope(fcPts.clewR[0], fcPts.clewR[1], fcPts.clewR[2], 2.28, 2.15, -1.65, 0.30);
      setRope(fcPts.clewL[0], fcPts.clewL[1], fcPts.clewL[2], -1.55, 2.86, -6.35, 0.28);
      setRope(fcPts.clewR[0], fcPts.clewR[1], fcPts.clewR[2], 1.55, 2.86, -6.35, 0.28);
    }
    if (mcHoist > 0.05) {
      // Main Course sheets (inboard of stern castle rail) & tacks (inboard of fore waist rail)
      setRope(mcPts.clewL[0], mcPts.clewL[1], mcPts.clewL[2], -1.55, 3.30, 4.45, 0.32);
      setRope(mcPts.clewR[0], mcPts.clewR[1], mcPts.clewR[2], 1.55, 3.30, 4.45, 0.32);
      setRope(mcPts.clewL[0], mcPts.clewL[1], mcPts.clewL[2], -2.15, 2.25, -3.55, 0.28);
      setRope(mcPts.clewR[0], mcPts.clewR[1], mcPts.clewR[2], 2.15, 2.25, -3.55, 0.28);
    }
    if (ftHoist > 0.05) {
      setRope(ftPts.clewL[0], ftPts.clewL[1], ftPts.clewL[2], fcPts.headL[0], fcPts.headL[1], fcPts.headL[2], 0.24);
      setRope(ftPts.clewR[0], ftPts.clewR[1], ftPts.clewR[2], fcPts.headR[0], fcPts.headR[1], fcPts.headR[2], 0.24);
    }
    if (mtHoist > 0.05) {
      setRope(mtPts.clewL[0], mtPts.clewL[1], mtPts.clewL[2], mcPts.headL[0], mcPts.headL[1], mcPts.headL[2], 0.24);
      setRope(mtPts.clewR[0], mtPts.clewR[1], mtPts.clewR[2], mcPts.headR[0], mcPts.headR[1], mcPts.headR[2], 0.24);
    }
    if (spritHoist > 0.05) {
      // Spritsail sheets lead cleanly back to the forecastle rail (never floating in mid-air!)
      setRope(spPts.clewL[0], spPts.clewL[1], spPts.clewL[2], -1.32, 3.15, -6.55, 0.26);
      setRope(spPts.clewR[0], spPts.clewR[1], spPts.clewR[2], 1.32, 3.15, -6.55, 0.26);
    }
    if (lateenHoist > 0.05) {
      setRope(mizClew[0], mizClew[1], mizClew[2], 0.0, 4.75, 8.65, 0.28);
    }
    for (let i = rIdx; i < this.tallShipRopes.length; i++) this.tallShipRopes[i].visible = false;

    // 5. Animated Dutch masthead pennants & waving stern VOC ensign!
    this.updateBurgee(p, false, false, false, true);
    this.updateRedEnsign(p, true, true);
  }

  private updateSquareSailPanel(
    sail: SailMesh,
    hoist: number,
    mastZ: number,
    headY: number,
    fullFootY: number,
    headSpan: number,
    footSpan: number,
    yardYaw: number,
    p: TallyHoUpdateParams,
    roachHeight = 0.65,
    bellyScale = 1.15
  ): {
    headL: [number, number, number];
    headR: [number, number, number];
    clewL: [number, number, number];
    clewR: [number, number, number];
  } {
    const cosY = Math.cos(yardYaw);
    const sinY = Math.sin(yardYaw);
    const halfHead = headSpan * 0.5;
    const headL: [number, number, number] = [-halfHead * cosY, headY, mastZ + halfHead * sinY];
    const headR: [number, number, number] = [halfHead * cosY, headY, mastZ - halfHead * sinY];
    if (hoist < 0.03) {
      sail.mesh.visible = false;
      return { headL, headR, clewL: headL, clewR: headR };
    }
    sail.mesh.visible = true;
    const { geom, uSegs, vSegs } = sail;
    const pos = geom.attributes.position as THREE.BufferAttribute;

    const footY = THREE.MathUtils.lerp(headY - 0.25, fullFootY, hoist);
    // Forward/leeward normal to the braced yard (points toward -Z when square)
    const normX = -sinY;
    const normZ = -cosY;
    const sailDrop = Math.max(0.5, headY - footY);
    const ease = THREE.MathUtils.clamp(p.mainTrim, 0, 1);
    const bellyMag =
      bellyScale *
      (0.22 * sailDrop + 0.62 * p.windPressure) *
      THREE.MathUtils.lerp(0.94, 1.22, ease) *
      hoist *
      (0.66 + 0.34 * Math.sin(Math.min(Math.PI, Math.abs(p.awaRad))));

    let clewL: [number, number, number] = headL;
    let clewR: [number, number, number] = headR;

    for (let iv = 0; iv <= vSegs; iv++) {
      const v = iv / vSegs; // 0 = foot, 1 = head (lashed straight to wooden yard)
      // Gentle catenary inward curve on trapezoidal topsail leeches
      const span = THREE.MathUtils.lerp(footSpan, headSpan, v);
      const halfSpan = span * 0.5;
      const baseY = THREE.MathUtils.lerp(footY, headY, v);

      // Authentic square-sail aerodynamics: ROUND VERTICAL BARREL billowing cleanly forward of the shrouds!
      const verticalArc = Math.pow(Math.sin(v * Math.PI), 0.74);
      const footBelly = Math.pow(1.0 - v, 1.35) * THREE.MathUtils.lerp(0.28, 0.44, ease);

      for (let iu = 0; iu <= uSegs; iu++) {
        const u = iu / uSegs; // 0 = port, 1 = stbd
        const s = (u - 0.5) * 2.0; // -1..+1
        const across = s * halfSpan;
        let x = across * cosY;
        let z = mastZ - across * sinY;
        // Classic 18th-century arched roach on the foot of square sails
        const roachY = (1.0 - v) * (1.0 - s * s) * roachHeight * hoist;
        const y = baseY + roachY;

        // 80% full cylindrical belly across the entire width, rising smoothly to 100% at centerline!
        const acrossProfile = 0.80 + 0.20 * Math.sin(u * Math.PI);
        // Eased sheets let the bottom clews float gently forward clear of the leeward shrouds!
        const clewRestraint = 1.0 - THREE.MathUtils.lerp(0.52, 0.34, ease) * (1.0 - v) * (1.0 - v) * s * s;
        const draft = bellyMag * (verticalArc * acrossProfile + footBelly * (0.65 + 0.35 * (1.0 - s * s))) * clewRestraint * (1.0 - p.luffFactor * 0.32);
        const flutter =
          p.luffFactor * 0.22 * Math.sin(p.time * 16.0 - u * 7.5 + v * 4.5) * (0.45 + 0.55 * Math.sin(u * Math.PI)) * (1.0 - v);

        x += normX * (draft + flutter);
        z += normZ * (draft + flutter);
        pos.setXYZ(iv * (uSegs + 1) + iu, x, y, z);

        if (iv === 0 && iu === 0) clewL = [x, y, z];
        if (iv === 0 && iu === uSegs) clewR = [x, y, z];
      }
    }
    pos.needsUpdate = true;
    geom.computeVertexNormals();
    return { headL, headR, clewL, clewR };
  }

  private updateMizzenLateen(hoist: number, mizzenYaw: number, p: TallyHoUpdateParams): [number, number, number] {
    if (hoist < 0.03) {
      this.duyfMizzenLateen.mesh.visible = false;
      return [0, 5.2, 8.7];
    }
    this.duyfMizzenLateen.mesh.visible = true;
    const { geom, uSegs, vSegs } = this.duyfMizzenLateen;
    const pos = geom.attributes.position as THREE.BufferAttribute;

    // Mizzen yard pivot is at Three.js (0, 9.65, +5.92), tilted 46 deg
    const pivY = 9.65;
    const pivZ = 5.92;
    const tilt = THREE.MathUtils.degToRad(46.0);
    const halfSpan = 4.55;
    const dyFwd = -Math.sin(tilt) * (halfSpan * 0.72);
    const dzFwd = -Math.cos(tilt) * (halfSpan * 0.72); // toward bow (-Z)
    const dyAft = Math.sin(tilt) * (halfSpan * 1.28);
    const dzAft = Math.cos(tilt) * (halfSpan * 1.28); // toward stern (+Z)

    const sinM = Math.sin(mizzenYaw);
    const cosM = Math.cos(mizzenYaw);
    const bellySign = p.boomAngle >= 0 ? 1 : -1;
    const perpX = cosM * bellySign;
    const perpZ = -sinM * bellySign;

    // Tack (forward lower tip of antenna), Peak (aft high tip of antenna), Clew (sheeted aft above poop)
    const tackX = dzFwd * sinM;
    const tackY = pivY + dyFwd;
    const tackZ = pivZ + dzFwd * cosM;
    const peakX = dzAft * sinM;
    const peakY = pivY + dyAft;
    const peakZ = pivZ + dzAft * cosM;
    const clewLocalZ = THREE.MathUtils.lerp(dzFwd + 0.6, 3.75, hoist);
    const clewX = clewLocalZ * sinM;
    const clewY = THREE.MathUtils.lerp(tackY + 0.8, 5.25, hoist);
    const clewZ = pivZ + clewLocalZ * cosM;

    const camber = (0.34 + 0.30 * p.windPressure) * hoist;
    for (let iv = 0; iv <= vSegs; iv++) {
      const v = iv / vSegs; // 0 = foot (tack -> clew), 1 = antenna head (tack -> peak)
      for (let iu = 0; iu <= uSegs; iu++) {
        const u = iu / uSegs; // 0 = tack, 1 = leech (clew -> peak)
        const footX = THREE.MathUtils.lerp(tackX, clewX, u);
        const footY = THREE.MathUtils.lerp(tackY, clewY, u);
        const footZ = THREE.MathUtils.lerp(tackZ, clewZ, u);
        const headX = THREE.MathUtils.lerp(tackX, peakX, u);
        const headY = THREE.MathUtils.lerp(tackY, peakY, u);
        const headZ = THREE.MathUtils.lerp(tackZ, peakZ, u);

        let x = THREE.MathUtils.lerp(footX, headX, v);
        const y = THREE.MathUtils.lerp(footY, headY, v);
        let z = THREE.MathUtils.lerp(footZ, headZ, v);

        const belly = Math.sin(u * Math.PI) * Math.sin(v * Math.PI) * camber;
        const flutter = p.luffFactor * 0.16 * Math.sin(p.time * 17.0 - u * 8.0 + v * 5.0) * Math.sin(u * Math.PI);
        x += perpX * (belly + flutter);
        z += perpZ * (belly + flutter);
        pos.setXYZ(iv * (uSegs + 1) + iu, x, y, z);
      }
    }
    pos.needsUpdate = true;
    geom.computeVertexNormals();
    return [clewX, clewY, clewZ];
  }

  private updateFrigateRig(p: TallyHoUpdateParams, dt: number) {
    // Hide all standard cutter/schooner sails, pulleys & ropes
    this.mainSail.mesh.visible = false;
    this.foreSail.mesh.visible = false;
    this.topsail.mesh.visible = false;
    this.foreTopsail.mesh.visible = false;
    this.foreSquareTopsail.mesh.visible = false;
    this.fishermanSail.mesh.visible = false;
    this.staysail.mesh.visible = false;
    this.jib.mesh.visible = false;
    this.flyingJib.mesh.visible = false;
    this.spinnakerSail.mesh.visible = false;
    this.reefRollMesh.visible = false;
    this.foreReefRollMesh.visible = false;
    this.runningBackstayMesh.visible = false;
    this.spinnakerPoleMesh.visible = false;
    this.spiGuyMesh.visible = false;
    this.spiSheetMesh.visible = false;
    this.spiSheetAftMesh.visible = false;
    this.spiHalyardMesh.visible = false;
    this.spiToppingLiftMesh.visible = false;
    for (const rm of this.ropeTackleMeshes) rm.visible = false;
    if (this.pulleyBlocks) {
      this.pulleyBlocks.boom.visible = false;
      this.pulleyBlocks.traveller.visible = false;
      this.pulleyBlocks.mainLead.visible = false;
      this.pulleyBlocks.jibLead.visible = false;
      this.pulleyBlocks.stayLead.visible = false;
      this.pulleyBlocks.flyingLead.visible = false;
    }

    // 3-stage 1779 French 32-gun Frigate sail deployment:
    // 0.00..0.38 -> Lower courses + spanker + inner jib
    // 0.34..0.72 -> Fore, Main & Mizzen Topsails hoist up the topmasts
    // 0.68..1.00 -> Fore, Main & Mizzen Topgallants + Outer Jib!
    const courseHoist = Math.min(1, p.sailHoist / 0.38);
    const topsailHoist = Math.max(0, Math.min(1, (p.sailHoist - 0.34) / 0.38));
    const tgallHoist = Math.max(0, Math.min(1, (p.sailHoist - 0.68) / 0.32));

    const fcHoist = this.resolveSailHoist('foreCourse', courseHoist, dt);
    const ftHoist = this.resolveSailHoist('foreTopsail', topsailHoist, dt);
    const ftgHoist = this.resolveSailHoist('foreTgall', tgallHoist, dt);
    const mcHoist = this.resolveSailHoist('mainCourse', courseHoist, dt);
    const mtHoist = this.resolveSailHoist('mainTopsail', topsailHoist, dt);
    const mtgHoist = this.resolveSailHoist('mainTgall', tgallHoist, dt);
    const mztHoist = this.resolveSailHoist('mizTop', topsailHoist, dt);
    const mztgHoist = this.resolveSailHoist('mizTgall', tgallHoist, dt);
    const spankerHoist = this.resolveSailHoist('spanker', courseHoist, dt);
    const innerJibHoist = this.resolveSailHoist('innerJib', courseHoist, dt);
    const outerJibHoist = this.resolveSailHoist('outerJib', tgallHoist, dt);
    const mainStayHoist = this.resolveSailHoist('mainStaysail', topsailHoist, dt);
    const topStayHoist = this.resolveSailHoist('topStaysail', topsailHoist, dt);
    const civadiereHoist = this.resolveSailHoist('civadiere', topsailHoist, dt);

    // Responsive yard bracing with authentic shroud-stop: on 18th-century square-riggers (HMS Victory & L'Hermione),
    // the lower yards physically rest against the leeward shrouds at ~34-36 deg (~0.60 rad) instead of clipping through ratlines!
    const tackSign = p.awaRad >= 0 ? 1 : -1;
    const yardYaw = tackSign * THREE.MathUtils.lerp(0.60, 0.08, p.mainTrim);

    const isVic = this.boatId === 'victory';

    // 1. Foremast
    const foreTopY = THREE.MathUtils.lerp(isVic ? 27.20 : 22.85, isVic ? 41.20 : 33.45, ftHoist);
    const foreTgallY = THREE.MathUtils.lerp(isVic ? 42.20 : 35.27, isVic ? 52.80 : 42.65, ftgHoist);
    if (this.hermForeLowerYardPivot) this.hermForeLowerYardPivot.rotation.y = yardYaw;
    if (this.hermForeTopYardPivot) {
      this.hermForeTopYardPivot.position.y = foreTopY;
      this.hermForeTopYardPivot.rotation.y = yardYaw * 1.03;
    }
    if (this.hermForeTgallYardPivot) {
      this.hermForeTgallYardPivot.position.y = foreTgallY;
      this.hermForeTgallYardPivot.rotation.y = yardYaw * 1.06;
    }
    const fc = this.updateSquareSailPanel(
      this.duyfForeCourse, fcHoist,
      isVic ? -16.85 : -14.59, isVic ? 23.80 : 20.15, isVic ? 10.80 : 7.65,
      isVic ? 25.4 : 18.6, isVic ? 22.6 : 16.4, yardYaw, p, isVic ? 2.40 : 1.85, 1.15
    );
    const ft = this.updateSquareSailPanel(
      this.duyfForeTopsail, ftHoist,
      isVic ? -16.95 : -14.68, foreTopY - 0.10, isVic ? 24.05 : 20.35,
      isVic ? 18.8 : 13.4, isVic ? 24.8 : 18.2, yardYaw * 1.03, p, isVic ? 1.15 : 0.85, 1.08
    );
    const ftg = this.updateSquareSailPanel(
      this.hermForeTgall, ftgHoist,
      isVic ? -17.00 : -14.70, foreTgallY - 0.08, isVic ? 41.40 : 33.65,
      isVic ? 12.6 : 8.9, isVic ? 18.2 : 13.0, yardYaw * 1.06, p, isVic ? 0.65 : 0.48, 1.02
    );

    // 2. Mainmast (authentically aft of midships!)
    const mainTopY = THREE.MathUtils.lerp(isVic ? 30.60 : 25.90, isVic ? 46.80 : 38.45, mtHoist);
    const mainTgallY = THREE.MathUtils.lerp(isVic ? 47.80 : 40.55, isVic ? 59.80 : 48.95, mtgHoist);
    if (this.hermMainLowerYardPivot) this.hermMainLowerYardPivot.rotation.y = yardYaw * 0.96;
    if (this.hermMainTopYardPivot) {
      this.hermMainTopYardPivot.position.y = mainTopY;
      this.hermMainTopYardPivot.rotation.y = yardYaw * 1.00;
    }
    if (this.hermMainTgallYardPivot) {
      this.hermMainTgallYardPivot.position.y = mainTgallY;
      this.hermMainTgallYardPivot.rotation.y = yardYaw * 1.04;
    }
    const mc = this.updateSquareSailPanel(
      this.duyfMainCourse, mcHoist,
      isVic ? 3.35 : 3.04, isVic ? 26.80 : 22.88, isVic ? 11.20 : 7.85,
      isVic ? 29.6 : 21.8, isVic ? 26.2 : 19.2, yardYaw * 0.96, p, isVic ? 2.85 : 2.20, 1.18
    );
    const mt = this.updateSquareSailPanel(
      this.duyfMainTopsail, mtHoist,
      isVic ? 3.30 : 3.01, mainTopY - 0.10, isVic ? 27.05 : 23.10,
      isVic ? 21.6 : 15.6, isVic ? 28.8 : 21.3, yardYaw * 1.00, p, isVic ? 1.25 : 0.95, 1.08
    );
    const mtg = this.updateSquareSailPanel(
      this.hermMainTgall, mtgHoist,
      isVic ? 3.35 : 3.03, mainTgallY - 0.08, isVic ? 47.05 : 38.70,
      isVic ? 14.6 : 10.4, isVic ? 21.0 : 15.1, yardYaw * 1.04, p, isVic ? 0.72 : 0.55, 1.02
    );

    // 3. Mizzenmast
    const mizTopY = THREE.MathUtils.lerp(isVic ? 24.80 : 21.11, isVic ? 35.80 : 29.55, mztHoist);
    const mizTgallY = THREE.MathUtils.lerp(isVic ? 36.80 : 31.17, isVic ? 44.80 : 37.05, mztgHoist);
    if (this.hermMizLowerYardPivot) this.hermMizLowerYardPivot.rotation.y = yardYaw * 0.92;
    if (this.hermMizTopYardPivot) {
      this.hermMizTopYardPivot.position.y = mizTopY;
      this.hermMizTopYardPivot.rotation.y = yardYaw * 0.96;
    }
    if (this.hermMizTgallYardPivot) {
      this.hermMizTgallYardPivot.position.y = mizTgallY;
      this.hermMizTgallYardPivot.rotation.y = yardYaw * 1.00;
    }
    const mzt = this.updateSquareSailPanel(
      this.hermMizTop, mztHoist,
      isVic ? 17.95 : 14.51, mizTopY - 0.10, isVic ? 22.05 : 18.95,
      isVic ? 14.6 : 10.6, isVic ? 19.6 : 14.6, yardYaw * 0.96, p, isVic ? 0.85 : 0.65, 1.05
    );
    const mztg = this.updateSquareSailPanel(
      this.hermMizTgall, mztgHoist,
      isVic ? 18.00 : 14.53, mizTgallY - 0.08, isVic ? 36.05 : 29.75,
      isVic ? 9.8 : 7.0, isVic ? 14.0 : 10.2, yardYaw * 1.00, p, isVic ? 0.50 : 0.38, 1.00
    );

    const spankerYaw = THREE.MathUtils.clamp(p.boomAngle * 0.74, -0.78, 0.78);
    if (this.hermSpankerBoomPivot) this.hermSpankerBoomPivot.rotation.y = spankerYaw;
    const spankerClew = this.updateFrigateSpanker(spankerHoist, spankerYaw, p);

    // 4. Live-trimmed Jibs (bow) + TWO Between-Mast Staysails
    const jibSide = p.headsailSide >= 0 ? 1 : -1;
    const jibEase = p.mainTrim;
    const innerClew: [number, number, number] = isVic
      ? [
          jibSide * THREE.MathUtils.lerp(2.2, 9.2, jibEase),
          THREE.MathUtils.lerp(13.2, 14.4, jibEase),
          THREE.MathUtils.lerp(-27.4, -30.6, jibEase),
        ]
      : [
          jibSide * THREE.MathUtils.lerp(1.6, 7.0, jibEase),
          THREE.MathUtils.lerp(9.6, 10.6, jibEase),
          THREE.MathUtils.lerp(-20.4, -23.0, jibEase),
        ];
    const outerClew: [number, number, number] = isVic
      ? [
          jibSide * THREE.MathUtils.lerp(2.6, 11.2, jibEase),
          THREE.MathUtils.lerp(16.2, 17.6, jibEase),
          THREE.MathUtils.lerp(-32.8, -36.6, jibEase),
        ]
      : [
          jibSide * THREE.MathUtils.lerp(2.0, 8.8, jibEase),
          THREE.MathUtils.lerp(12.2, 13.5, jibEase),
          THREE.MathUtils.lerp(-24.4, -28.0, jibEase),
        ];
    this.updateFrigateJib(
      this.duyfSpritSail, innerJibHoist,
      isVic ? [0, 14.20, -37.0] : [0, 10.75, -28.4],
      isVic ? [0, 26.8, -19.2] : [0, 23.2, -14.8],
      innerClew, jibSide, p
    );
    this.updateFrigateJib(
      this.hermOuterJib, outerJibHoist,
      isVic ? [0, 18.30, -44.2] : [0, 14.85, -37.8],
      isVic ? [0, 38.2, -20.0] : [0, 33.4, -14.8],
      outerClew, jibSide, p
    );

    // 4b. Spritsail ("Civadière") slung under the steeply angled bowsprit
    const spritYaw = yardYaw * 0.80;
    if (this.hermSpritYardPivot) {
      this.hermSpritYardPivot.rotation.order = 'YXZ';
      this.hermSpritYardPivot.rotation.y = spritYaw;
      this.hermSpritYardPivot.rotation.z = 0;
    }
    const civPts = this.updateSquareSailPanel(
      this.hermSpritsail, civadiereHoist,
      isVic ? -34.40 : -29.31, isVic ? 12.20 : 9.74, isVic ? 6.20 : 4.45,
      isVic ? 16.8 : 12.6, isVic ? 14.2 : 10.6, spritYaw, p, isVic ? 0.95 : 0.72, 1.24
    );

    // Lower Main Staysail & Main Topmast Staysail sized cleanly in the open bay between Fore & Main
    const mainStayClew: [number, number, number] = isVic
      ? [
          jibSide * THREE.MathUtils.lerp(1.8, 6.4, jibEase),
          THREE.MathUtils.lerp(11.6, 13.0, jibEase),
          THREE.MathUtils.lerp(-5.5, -8.2, jibEase),
        ]
      : [
          jibSide * THREE.MathUtils.lerp(1.4, 4.6, jibEase),
          THREE.MathUtils.lerp(7.2, 8.2, jibEase),
          THREE.MathUtils.lerp(-4.6, -6.4, jibEase),
        ];
    const topStayClew: [number, number, number] = isVic
      ? [
          jibSide * THREE.MathUtils.lerp(2.0, 6.8, jibEase),
          THREE.MathUtils.lerp(27.5, 29.0, jibEase),
          THREE.MathUtils.lerp(-6.2, -8.8, jibEase),
        ]
      : [
          jibSide * THREE.MathUtils.lerp(1.5, 4.8, jibEase),
          THREE.MathUtils.lerp(19.2, 20.4, jibEase),
          THREE.MathUtils.lerp(-5.2, -7.0, jibEase),
        ];
    this.updateFrigateJib(
      this.hermMainStaysail, mainStayHoist,
      isVic ? [0, 10.6, -15.5] : [0, 6.2, -13.0],
      isVic ? [0, 24.8, -3.5] : [0, 17.4, -3.2],
      mainStayClew, jibSide, p
    );
    this.updateFrigateJib(
      this.hermTopStaysail, topStayHoist,
      isVic ? [0, 26.8, -15.6] : [0, 21.8, -13.2],
      isVic ? [0, 44.5, -3.5] : [0, 33.6, -2.8],
      topStayClew, jibSide, p
    );

    // 5. Real 3D Hemp Sheets, Tacks, Jib Sheets & Yard Braces
    if (this.duyfRigLines) this.duyfRigLines.visible = false;
    let rIdx = 0;
    const setRope = (ax: number, ay: number, az: number, bx: number, by: number, bz: number, thickness = 1.15) => {
      if (rIdx >= this.tallShipRopes.length) return;
      const rm = this.tallShipRopes[rIdx++];
      this.placeRope(rm, new THREE.Vector3(ax, ay, az), new THREE.Vector3(bx, by, bz));
      rm.scale.x = thickness * (isVic ? 1.30 : 1.0);
      rm.scale.z = thickness * (isVic ? 1.30 : 1.0);
    };
    const rScaleX = isVic ? 1.38 : 1.0;
    const rDeckY = isVic ? 8.85 : 4.18;
    const rQdY = isVic ? 9.80 : 5.05;
    setRope(fc.headL[0], fc.headL[1], fc.headL[2], -4.35 * rScaleX, rDeckY, isVic ? 1.2 : 0.8, 1.15);
    setRope(fc.headR[0], fc.headR[1], fc.headR[2], 4.35 * rScaleX, rDeckY, isVic ? 1.2 : 0.8, 1.15);
    setRope(mc.headL[0], mc.headL[1], mc.headL[2], -3.52 * rScaleX, rQdY, isVic ? 17.5 : 14.2, 1.25);
    setRope(mc.headR[0], mc.headR[1], mc.headR[2], 3.52 * rScaleX, rQdY, isVic ? 17.5 : 14.2, 1.25);
    if (fcHoist > 0.05) {
      setRope(fc.clewL[0], fc.clewL[1], fc.clewL[2], -4.58 * rScaleX, rDeckY, isVic ? -6.5 : -5.5, 1.30);
      setRope(fc.clewR[0], fc.clewR[1], fc.clewR[2], 4.58 * rScaleX, rDeckY, isVic ? -6.5 : -5.5, 1.30);
      setRope(fc.clewL[0], fc.clewL[1], fc.clewL[2], -2.00 * rScaleX, isVic ? 9.3 : 4.95, isVic ? -24.5 : -19.5, 1.15);
      setRope(fc.clewR[0], fc.clewR[1], fc.clewR[2], 2.00 * rScaleX, isVic ? 9.3 : 4.95, isVic ? -24.5 : -19.5, 1.15);
    }
    if (mcHoist > 0.05) {
      setRope(mc.clewL[0], mc.clewL[1], mc.clewL[2], -3.74 * rScaleX, rQdY, isVic ? 14.2 : 11.5, 1.35);
      setRope(mc.clewR[0], mc.clewR[1], mc.clewR[2], 3.74 * rScaleX, rQdY, isVic ? 14.2 : 11.5, 1.35);
      setRope(mc.clewL[0], mc.clewL[1], mc.clewL[2], -4.32 * rScaleX, rDeckY, isVic ? -12.0 : -9.8, 1.20);
      setRope(mc.clewR[0], mc.clewR[1], mc.clewR[2], 4.32 * rScaleX, rDeckY, isVic ? -12.0 : -9.8, 1.20);
    }
    if (innerJibHoist > 0.05) {
      setRope(innerClew[0], innerClew[1], innerClew[2], jibSide * 3.36 * rScaleX, isVic ? 9.1 : 4.68, isVic ? -19.5 : -15.5, 1.15);
    }
    if (spankerHoist > 0.05) {
      setRope(spankerClew[0], spankerClew[1], spankerClew[2], 0, isVic ? 11.6 : 5.95, isVic ? 28.6 : 22.0, 1.25);
    }
    if (ftHoist > 0.05) {
      setRope(ft.clewL[0], ft.clewL[1], ft.clewL[2], fc.headL[0], fc.headL[1], fc.headL[2], 1.10);
      setRope(ft.clewR[0], ft.clewR[1], ft.clewR[2], fc.headR[0], fc.headR[1], fc.headR[2], 1.10);
    }
    if (mtHoist > 0.05) {
      setRope(mt.clewL[0], mt.clewL[1], mt.clewL[2], mc.headL[0], mc.headL[1], mc.headL[2], 1.15);
      setRope(mt.clewR[0], mt.clewR[1], mt.clewR[2], mc.headR[0], mc.headR[1], mc.headR[2], 1.15);
    }
    if (outerJibHoist > 0.05) {
      setRope(outerClew[0], outerClew[1], outerClew[2], jibSide * 3.00 * rScaleX, isVic ? 9.2 : 4.78, isVic ? -21.2 : -16.8, 1.15);
    }
    if (ftgHoist > 0.05) {
      setRope(ftg.clewL[0], ftg.clewL[1], ftg.clewL[2], ft.headL[0], ft.headL[1], ft.headL[2], 0.95);
      setRope(ftg.clewR[0], ftg.clewR[1], ftg.clewR[2], ft.headR[0], ft.headR[1], ft.headR[2], 0.95);
    }
    if (mtgHoist > 0.05) {
      setRope(mtg.clewL[0], mtg.clewL[1], mtg.clewL[2], mt.headL[0], mt.headL[1], mt.headL[2], 0.95);
      setRope(mtg.clewR[0], mtg.clewR[1], mtg.clewR[2], mt.headR[0], mt.headR[1], mt.headR[2], 0.95);
    }
    if (mztgHoist > 0.05) {
      setRope(mztg.clewL[0], mztg.clewL[1], mztg.clewL[2], mzt.headL[0], mzt.headL[1], mzt.headL[2], 0.90);
      setRope(mztg.clewR[0], mztg.clewR[1], mztg.clewR[2], mzt.headR[0], mzt.headR[1], mzt.headR[2], 0.90);
    }
    if (civadiereHoist > 0.05) {
      setRope(civPts.clewL[0], civPts.clewL[1], civPts.clewL[2], -2.65 * rScaleX, isVic ? 9.3 : 5.10, isVic ? -25.8 : -20.5, 0.95);
      setRope(civPts.clewR[0], civPts.clewR[1], civPts.clewR[2], 2.65 * rScaleX, isVic ? 9.3 : 5.10, isVic ? -25.8 : -20.5, 0.95);
    }
    for (let i = rIdx; i < this.tallShipRopes.length; i++) this.tallShipRopes[i].visible = false;

    // 6. Animated French Tricolor Stern Ensign + Long Frigate Commissioning Pennant!
    this.updateBurgee(p, false, false, false, false, true);
    this.updateRedEnsign(p, true, false, true);
  }

  private updateFrigateJib(
    sail: SailMesh,
    hoist: number,
    tack: readonly [number, number, number],
    head: readonly [number, number, number],
    clew: readonly [number, number, number],
    side: number,
    p: TallyHoUpdateParams
  ) {
    // Always keep jib/staysail visible: when furled (hoist -> 0), it packs into a neat clickable canvas bundle
    // along the bowsprit / stay foot so you can always see it and click it in 3D to hoist it back up!
    sail.mesh.visible = true;
    const { geom, uSegs, vSegs } = sail;
    const pos = geom.attributes.position as THREE.BufferAttribute;

    const effHoist = Math.max(0.0, Math.min(1.0, hoist));
    const furlBlend = 1.0 - THREE.MathUtils.smoothstep(effHoist, 0.0, 0.16);

    // Stay unit vector from tack toward head (for orienting the furled canvas roll neatly along the stay/bowsprit)
    const stDx = head[0] - tack[0];
    const stDy = head[1] - tack[1];
    const stDz = head[2] - tack[2];
    const stLen = Math.hypot(stDx, stDy, stDz) || 1;
    const axX = stDx / stLen;
    const axY = stDy / stLen;
    const axZ = stDz / stLen;
    const rad = 0.44;
    const upX = 0, upY = axZ, upZ = -axY;
    const upLen = Math.hypot(upX, upY, upZ) || 1;
    const b1X = upX / upLen, b1Y = upY / upLen, b1Z = upZ / upLen;
    const b2X = 1, b2Y = 0, b2Z = 0;
    const furlLen = Math.min(4.4, stLen * 0.25);

    const hX = THREE.MathUtils.lerp(tack[0], head[0], effHoist);
    const hY = THREE.MathUtils.lerp(tack[1], head[1], effHoist);
    const hZ = THREE.MathUtils.lerp(tack[2], head[2], effHoist);
    const cX = THREE.MathUtils.lerp(tack[0], clew[0], effHoist);
    const cY = THREE.MathUtils.lerp(tack[1], clew[1], effHoist);
    const cZ = THREE.MathUtils.lerp(tack[2], clew[2], effHoist);
    // Dynamic camber: sleek & flat when sheeted tight (mainTrim=0), deeply rounded, loose & twisted when eased (mainTrim=1)!
    const ease = THREE.MathUtils.clamp(p.mainTrim, 0, 1);
    const spanLen = Math.hypot(clew[0] - tack[0], clew[2] - tack[2]);
    const camber =
      (0.085 * spanLen + 0.55 * p.windPressure) *
      THREE.MathUtils.lerp(0.55, 2.35, ease) *
      effHoist;
    const leechTwist = ease * (0.20 * spanLen + 0.65 * p.windPressure) * effHoist;

    for (let iv = 0; iv <= vSegs; iv++) {
      const v = iv / vSegs; // 0 = foot, 1 = head
      const taper = Math.sin(v * Math.PI) * 0.82 + 0.18;
      const rollCenterX = tack[0] + axX * (v * furlLen);
      const rollCenterY = tack[1] + axY * (v * furlLen) + 0.14;
      const rollCenterZ = tack[2] + axZ * (v * furlLen);
      for (let iu = 0; iu <= uSegs; iu++) {
        const u = iu / uSegs; // 0 = luff (tack->head), 1 = leech (clew->head)
        const luffX = THREE.MathUtils.lerp(tack[0], hX, v);
        const luffY = THREE.MathUtils.lerp(tack[1], hY, v);
        const luffZ = THREE.MathUtils.lerp(tack[2], hZ, v);
        const leechX = THREE.MathUtils.lerp(cX, hX, v);
        const leechY = THREE.MathUtils.lerp(cY, hY, v);
        const leechZ = THREE.MathUtils.lerp(cZ, hZ, v);

        // Round pillowy fullness across the whole sail when eased, plus leeward upper-leech twist & soft foot curve
        const uBelly = Math.pow(Math.sin(Math.pow(u, 0.78) * Math.PI), 0.75);
        const vBelly = 0.32 * (1.0 - v) + 0.68 * Math.sin(v * Math.PI);
        const belly = uBelly * vBelly * camber * side;
        const twistOut = Math.sin(v * Math.PI * 0.88) * Math.pow(u, 1.35) * leechTwist * side;
        const footBagY = -(1.0 - v) * Math.sin(u * Math.PI) * 0.75 * ease * effHoist;
        const sailX = THREE.MathUtils.lerp(luffX, leechX, u) + belly + twistOut;
        const sailY = THREE.MathUtils.lerp(luffY, leechY, u) + footBagY;
        const sailZ = THREE.MathUtils.lerp(luffZ, leechZ, u) - Math.abs(belly) * 0.14 * ease;

        // Cylindrical furled canvas bundle along bowsprit / stay foot
        const ang = u * Math.PI * 2;
        const rLocal = rad * taper;
        const rollX = rollCenterX + (b1X * Math.cos(ang) + b2X * Math.sin(ang)) * rLocal;
        const rollY = rollCenterY + (b1Y * Math.cos(ang) + b2Y * Math.sin(ang)) * rLocal;
        const rollZ = rollCenterZ + (b1Z * Math.cos(ang) + b2Z * Math.sin(ang)) * rLocal;

        pos.setXYZ(
          iv * (uSegs + 1) + iu,
          THREE.MathUtils.lerp(sailX, rollX, furlBlend),
          THREE.MathUtils.lerp(sailY, rollY, furlBlend),
          THREE.MathUtils.lerp(sailZ, rollZ, furlBlend)
        );
      }
    }
    pos.needsUpdate = true;
    geom.computeVertexNormals();
  }

  private updateFrigateSpanker(hoist: number, spankerYaw: number, p: TallyHoUpdateParams): [number, number, number] {
    // Always keep spanker visible: like Tally Ho's gaff mainsail, lowering lowers the gaff spar top-to-bottom
    // down along the mizzenmast onto the boom, leaving a neat clickable furled bundle on the boom!
    this.duyfMizzenLateen.mesh.visible = true;
    const { geom, uSegs, vSegs } = this.duyfMizzenLateen;
    const pos = geom.attributes.position as THREE.BufferAttribute;

    const effHoist = Math.max(0.0, Math.min(1.0, hoist));
    const furlBlend = 1.0 - THREE.MathUtils.smoothstep(effHoist, 0.0, 0.14);

    const isVic = this.boatId === 'victory';
    // Pivots at mizzenmast with authentic gaff twist ("déversement") opening the peak to leeward!
    const pivZ = isVic ? 18.85 : 15.09;
    const bellySign = p.boomAngle >= 0 ? 1 : -1;
    const ease = THREE.MathUtils.clamp(p.mainTrim, 0, 1);
    const spankerTwist = bellySign * (0.14 + 0.44 * ease) * (0.65 + 0.45 * p.windPressure) * effHoist;
    const gaffYaw = THREE.MathUtils.clamp(spankerYaw + spankerTwist, -0.94, 0.94);

    // Slide the gaff spar down the mizzenmast & flatten its peak pitch onto the boom as hoist drops (just like Tally Ho!)
    if (this.hermSpankerGaffPivot) {
      this.hermSpankerGaffPivot.rotation.order = 'YXZ';
      this.hermSpankerGaffPivot.position.y = THREE.MathUtils.lerp(isVic ? 12.65 : 8.47, isVic ? 21.20 : 17.14, effHoist);
      this.hermSpankerGaffPivot.rotation.y = gaffYaw;
      this.hermSpankerGaffPivot.rotation.x = THREE.MathUtils.lerp(0.43, 0.0, effHoist);
    }

    const sinB = Math.sin(spankerYaw);
    const cosB = Math.cos(spankerYaw);
    const sinG = Math.sin(gaffYaw);
    const cosG = Math.cos(gaffYaw);

    const boomLen = isVic ? 15.2 : 11.4;
    const gaffLen = isVic ? 11.6 : 8.9;
    const tackX = 0, tackY = isVic ? 11.80 : 7.70, tackZ = pivZ;
    const throatX = 0, throatY = THREE.MathUtils.lerp(isVic ? 12.60 : 8.42, isVic ? 21.20 : 17.14, effHoist), throatZ = pivZ;
    const clewX = boomLen * sinB, clewY = isVic ? 12.50 : 8.26, clewZ = pivZ + boomLen * cosB;
    const peakX = gaffLen * sinG, peakY = THREE.MathUtils.lerp(isVic ? 13.25 : 8.98, isVic ? 27.40 : 21.86, effHoist), peakZ = pivZ + gaffLen * cosG;
    // Authentic ~10-12% gaff-sail airfoil draft (never an over-inflated balloon!)
    const camber = (0.52 + 0.42 * p.windPressure) * THREE.MathUtils.lerp(0.78, 1.22, ease) * effHoist;

    for (let iv = 0; iv <= vSegs; iv++) {
      const v = iv / vSegs;
      const localYaw = THREE.MathUtils.lerp(spankerYaw, gaffYaw, Math.pow(v, 0.85));
      const perpX = Math.cos(localYaw) * bellySign;
      const perpZ = -Math.sin(localYaw) * bellySign;
      const chordDirX = Math.sin(localYaw);
      const chordDirZ = Math.cos(localYaw);
      const vArc = Math.sin(v * Math.PI);
      const furlAng = v * Math.PI * 2;
      for (let iu = 0; iu <= uSegs; iu++) {
        const u = iu / uSegs;
        const footX = THREE.MathUtils.lerp(tackX, clewX, u);
        const footY = THREE.MathUtils.lerp(tackY, clewY, u);
        const footZ = THREE.MathUtils.lerp(tackZ, clewZ, u);
        const headX = THREE.MathUtils.lerp(throatX, peakX, u);
        const headY = THREE.MathUtils.lerp(throatY, peakY, u);
        const headZ = THREE.MathUtils.lerp(throatZ, peakZ, u);
        // Smooth continuous airfoil into a gently curved, flowing leech (zero flat pinched leech!)
        const draft = (Math.sin(Math.pow(u, 0.72) * Math.PI) * 0.85 + 0.24 * Math.pow(u, 1.2) * ease) * vArc * camber * (1.0 - furlBlend);
        const leechRoach = Math.pow(u, 1.8) * vArc * 0.55 * effHoist * (1.0 - furlBlend);
        // Neat furled cylindrical canvas bundle resting on the boom when lowered
        const furlR = 0.38 * (0.35 + 0.65 * Math.sin(u * Math.PI)) * furlBlend;
        const x = THREE.MathUtils.lerp(footX, headX, v) + perpX * (draft + Math.cos(furlAng) * furlR) + chordDirX * leechRoach;
        const y = THREE.MathUtils.lerp(footY, headY, v) + Math.sin(furlAng) * furlR + 0.18 * furlBlend;
        const z = THREE.MathUtils.lerp(footZ, headZ, v) + perpZ * (draft + Math.cos(furlAng) * furlR) + chordDirZ * leechRoach;
        pos.setXYZ(iv * (uSegs + 1) + iu, x, y, z);
      }
    }
    pos.needsUpdate = true;
    geom.computeVertexNormals();
    return [clewX, clewY, clewZ];
  }

  private updateMainsail(
    p: TallyHoUpdateParams,
    visibilityHoist: number,
    fullnessHoist: number,
    gaffThroatY: number,
    gaffThroatZ: number,
    gaffAngle: number,
    gaffYaw: number,
    isSchooner = false,
    isFife = false,
    isTopsailSchooner = false
  ) {
    if (visibilityHoist < 0.02) {
      this.mainSail.mesh.visible = false;
      return;
    }
    this.mainSail.mesh.visible = true;

    const { geom, uSegs, vSegs } = this.mainSail;
    const pos = geom.attributes.position as THREE.BufferAttribute;

    const bellySign = p.boomAngle >= 0 ? 1 : -1;

    const gaffLen = isTopsailSchooner
      ? JOHANNA_RIG.mainHeadLength
      : isSchooner
        ? 5.00
        : isFife
          ? FIFE_RIG.mainHeadLength
          : RIG.mainHeadLength;
    const boomLen = isTopsailSchooner
      ? JOHANNA_RIG.mainFootLength
      : isSchooner
        ? 6.45
        : isFife
          ? FIFE_RIG.mainFootLength
          : RIG.mainFootLength;
    const gaffHoriz = Math.cos(gaffAngle) * gaffLen;
    const gaffVert = Math.sin(gaffAngle) * gaffLen;

    const tackY = isTopsailSchooner ? JOHANNA_RIG.boomPivot[1] + 0.14 : isSchooner ? 2.24 : isFife ? 2.22 : 2.18;
    const tackZ =
      (isTopsailSchooner
        ? JOHANNA_RIG.boomPivot[2]
        : isSchooner
          ? -0.54
          : isFife
            ? FIFE_RIG.boomPivot[2]
            : RIG.boomPivot[2]) + 0.15;
    const clewY = isTopsailSchooner ? JOHANNA_RIG.boomPivot[1] + 0.24 : isSchooner ? 2.34 : isFife ? 2.34 : 2.28;

    const throatX = 0;
    const throatY = gaffThroatY;
    const throatZ = gaffThroatZ;
    const peakY = gaffThroatY + gaffVert;

    const camberMax = (0.48 + 0.44 * p.windPressure) * (0.45 + 0.55 * fullnessHoist);

    // Exact aft-most leeward shroud AND outer topmast shroud (to spreader tip) for realistic sail-on-shroud crease!
    const sXChain = isTopsailSchooner ? 2.10 : isSchooner ? 1.91 : isFife ? 1.453 : 1.84;
    const sYChain = isTopsailSchooner ? 1.62 : isSchooner ? 1.30 : isFife ? 0.903 : 1.38;
    const sZChain = isTopsailSchooner ? 0.22 : isSchooner ? -0.21 : isFife ? -1.78 : -1.72;
    const sXHound = isTopsailSchooner ? 0.13 : 0.08;
    const sYHound = isTopsailSchooner ? 14.32 : isSchooner ? 14.00 : isFife ? 15.80 : 12.60;
    const sZHound = isTopsailSchooner ? 0.15 : isSchooner ? -0.22 : isFife ? -1.66 : -1.54;
    // Outer TopShroudLow running from chainplate up to the spreader tip (prevents upper mainsail clipping!)
    const tXChain = isTopsailSchooner ? 2.08 : isSchooner ? 1.90 : isFife ? 1.406 : 1.84;
    const tZChain = isTopsailSchooner ? 0.05 : isSchooner ? -0.20 : isFife ? -2.20 : -1.98;
    const tXSpread = isTopsailSchooner ? 1.00 : isSchooner ? 0.88 : isFife ? 1.02 : 0.86;
    const tYSpread = isTopsailSchooner ? 14.35 : isSchooner ? 13.80 : isFife ? 15.65 : 12.50;
    const tZSpread = isTopsailSchooner ? 0.00 : isSchooner ? -0.18 : isFife ? -1.78 : -1.62;
    const clampedXZ: [number, number] = [0, 0];

    for (let iv = 0; iv <= vSegs; iv++) {
      const v = iv / vSegs;
      const luffX = THREE.MathUtils.lerp(0, throatX, v);
      const luffY = THREE.MathUtils.lerp(tackY, throatY, v);
      const luffZ = THREE.MathUtils.lerp(tackZ, throatZ, v);

      // Authentic progressive helical gaff-rig twist ("vrillage") from boom up to eased gaff
      const localAngle = THREE.MathUtils.lerp(p.boomAngle, gaffYaw, Math.pow(v, 0.90));
      const chordHoriz = THREE.MathUtils.lerp(boomLen, gaffHoriz, v);
      const leechX = luffX + Math.sin(localAngle) * chordHoriz;
      const leechY = THREE.MathUtils.lerp(clewY, peakY, v);
      const leechZ = luffZ + Math.cos(localAngle) * chordHoriz;

      const rowPerpX = Math.cos(localAngle) * bellySign;
      const rowPerpZ = -Math.sin(localAngle) * bellySign;

      for (let iu = 0; iu <= uSegs; iu++) {
        const u = iu / uSegs;
        let x = THREE.MathUtils.lerp(luffX, leechX, u);
        let y = THREE.MathUtils.lerp(luffY, leechY, u);
        let z = THREE.MathUtils.lerp(luffZ, leechZ, u);

        const uCurve = Math.sin(u * Math.PI) * (0.35 + 0.65 * u);
        const vCurve = Math.sin(v * Math.PI) * 0.78 + 0.22;
        const draft = camberMax * uCurve * vCurve * (1.0 - p.luffFactor * 0.45);
        // Leading-edge luff ripples FIRST when lightly eased, then full sail flaps as luffFactor rises
        const luffEdgeWeight = THREE.MathUtils.lerp(Math.pow(1 - u, 1.45) * 2.1, 1.0, p.luffFactor);
        const flutter =
          p.luffFactor * 0.30 * Math.sin(p.time * 17.5 - u * 9.5 + v * 5.5) * (1 - v * 0.18) * Math.sin(u * Math.PI) * luffEdgeWeight;

        x += rowPerpX * (draft + flutter);
        z += rowPerpZ * (draft + flutter);
        y -= 0.06 * Math.sin(u * Math.PI) * (1 - v);

        if (u > 0.02) {
          this.constrainToLeewardShroud(
            x,
            y,
            z,
            luffZ,
            bellySign,
            sXChain,
            sYChain,
            sZChain,
            sXHound,
            sYHound,
            sZHound,
            clampedXZ
          );
          x = clampedXZ[0];
          z = clampedXZ[1];
          // Also rest & crease naturally against the outer topmast shroud & spreader tip!
          this.constrainToLeewardShroud(
            x,
            y,
            z,
            luffZ,
            bellySign,
            tXChain,
            sYChain,
            tZChain,
            tXSpread,
            tYSpread,
            tZSpread,
            clampedXZ
          );
          x = clampedXZ[0];
          z = clampedXZ[1];
        }

        const idx = iv * (uSegs + 1) + iu;
        pos.setXYZ(idx, x, y, z);
      }
    }
    pos.needsUpdate = true;
    geom.computeVertexNormals();
  }

  private updateForesail(
    p: TallyHoUpdateParams,
    visibilityHoist: number,
    fullnessHoist: number,
    gaffThroatY: number,
    gaffThroatZ: number,
    gaffAngle: number,
    gaffYaw: number,
    foreBoomAngle: number,
    isTopsailSchooner = false
  ) {
    if (visibilityHoist < 0.02) {
      this.foreSail.mesh.visible = false;
      return;
    }
    this.foreSail.mesh.visible = true;

    const { geom, uSegs, vSegs } = this.foreSail;
    const pos = geom.attributes.position as THREE.BufferAttribute;
    const bellySign = foreBoomAngle >= 0 ? 1 : -1;

    const gaffLen = isTopsailSchooner ? JOHANNA_RIG.foreHeadLength : 2.95;
    const boomLen = isTopsailSchooner ? JOHANNA_RIG.foreFootLength : 3.25;
    const gaffHoriz = Math.cos(gaffAngle) * gaffLen;
    const gaffVert = Math.sin(gaffAngle) * gaffLen;

    const tackY = isTopsailSchooner ? JOHANNA_RIG.foreBoomPivot[1] + 0.14 : 2.16;
    const tackZ = isTopsailSchooner ? JOHANNA_RIG.foreBoomPivot[2] + 0.12 : -4.32;
    const clewY = isTopsailSchooner ? JOHANNA_RIG.foreBoomPivot[1] + 0.22 : 2.22;
    const throatY = gaffThroatY;
    const throatZ = gaffThroatZ;
    const peakY = gaffThroatY + gaffVert;

    const camberMax = (0.34 + 0.30 * p.windPressure) * (0.45 + 0.55 * fullnessHoist);

    // Exact aft-most foremast shroud line for physical foresail-vs-shroud collision
    const fXChain = isTopsailSchooner ? 1.72 : 1.48;
    const fYChain = isTopsailSchooner ? 1.74 : 1.54;
    const fZChain = isTopsailSchooner ? -4.02 : -4.08;
    const fXHound = isTopsailSchooner ? 0.12 : 0.07;
    const fYHound = isTopsailSchooner ? 12.32 : 12.45;
    const fZHound = isTopsailSchooner ? -4.10 : -4.14;
    const clampedXZ: [number, number] = [0, 0];

    for (let iv = 0; iv <= vSegs; iv++) {
      const v = iv / vSegs;
      const luffY = THREE.MathUtils.lerp(tackY, throatY, v);
      const luffZ = THREE.MathUtils.lerp(tackZ, throatZ, v);
      const localAngle = THREE.MathUtils.lerp(foreBoomAngle, gaffYaw, Math.pow(v, 0.90));
      const chordHoriz = THREE.MathUtils.lerp(boomLen, gaffHoriz, v);
      const leechX = Math.sin(localAngle) * chordHoriz;
      const leechY = THREE.MathUtils.lerp(clewY, peakY, v);
      const leechZ = luffZ + Math.cos(localAngle) * chordHoriz;
      const rowPerpX = Math.cos(localAngle) * bellySign;
      const rowPerpZ = -Math.sin(localAngle) * bellySign;

      for (let iu = 0; iu <= uSegs; iu++) {
        const u = iu / uSegs;
        let x = THREE.MathUtils.lerp(0, leechX, u);
        let y = THREE.MathUtils.lerp(luffY, leechY, u);
        let z = THREE.MathUtils.lerp(luffZ, leechZ, u);

        const uCurve = Math.sin(u * Math.PI) * (0.35 + 0.65 * u);
        const vCurve = Math.sin(v * Math.PI) * 0.78 + 0.22;
        const draft = camberMax * uCurve * vCurve * (1.0 - p.luffFactor * 0.45);
        const luffEdgeWeight = THREE.MathUtils.lerp(Math.pow(1 - u, 1.45) * 2.0, 1.0, p.luffFactor);
        const flutter =
          p.luffFactor * 0.23 * Math.sin(p.time * 18.0 - u * 9.5 + v * 5.5) * (1 - v * 0.18) * Math.sin(u * Math.PI) * luffEdgeWeight;

        x += rowPerpX * (draft + flutter);
        z += rowPerpZ * (draft + flutter);
        y -= 0.04 * Math.sin(u * Math.PI) * (1 - v);

        if (u > 0.02) {
          this.constrainToLeewardShroud(
            x,
            y,
            z,
            luffZ,
            bellySign,
            fXChain,
            fYChain,
            fZChain,
            fXHound,
            fYHound,
            fZHound,
            clampedXZ
          );
          x = clampedXZ[0];
          z = clampedXZ[1];
        }

        pos.setXYZ(iv * (uSegs + 1) + iu, x, y, z);
      }
    }
    pos.needsUpdate = true;
    geom.computeVertexNormals();
  }

  private updateTopsail(
    p: TallyHoUpdateParams,
    topsailHoist: number,
    gaffThroatY: number,
    gaffThroatZ: number,
    gaffAngle: number,
    gaffYaw: number,
    topsailExtraTwist: number,
    isSchooner = false,
    isFife = false,
    isTopsailSchooner = false
  ) {
    if (topsailHoist < 0.02) {
      this.topsail.mesh.visible = false;
      return;
    }
    this.topsail.mesh.visible = true;

    const { geom, uSegs, vSegs } = this.topsail;
    const pos = geom.attributes.position as THREE.BufferAttribute;

    const gaffDirX = Math.sin(gaffYaw);
    const gaffDirZ = Math.cos(gaffYaw);
    const bellySign = p.boomAngle >= 0 ? 1 : -1;

    const headLen =
      (isTopsailSchooner
        ? JOHANNA_RIG.mainHeadLength
        : isSchooner
          ? 5.00
          : isFife
            ? FIFE_RIG.mainHeadLength
            : RIG.mainHeadLength) * 0.94;
    const gaffHoriz = Math.cos(gaffAngle) * headLen;
    const gaffVert = Math.sin(gaffAngle) * headLen;
    const truck = isTopsailSchooner
      ? JOHANNA_RIG.mainTopmastTruck
      : isSchooner
        ? ([0, 18.80, -0.08] as const)
        : isFife
          ? FIFE_RIG.topmastTruck
          : RIG.topmastTruck;

    const tackP = new THREE.Vector3(0, gaffThroatY + 0.14, gaffThroatZ);
    const clewP = new THREE.Vector3(
      gaffDirX * gaffHoriz,
      gaffThroatY + gaffVert + 0.08,
      gaffThroatZ + gaffDirZ * gaffHoriz
    );
    const headP = new THREE.Vector3(
      0,
      THREE.MathUtils.lerp(gaffThroatY + 0.7, truck[1] - 0.35, topsailHoist),
      THREE.MathUtils.lerp(gaffThroatZ, truck[2], topsailHoist)
    );

    const camber = (0.20 + 0.18 * p.windPressure) * topsailHoist;

    // Exact leeward upper topmast shroud (spreader tip -> topmast hound) & aft lower shroud
    // so the gaff topsail ("flèche") rests cleanly against the leeward topmast shroud!
    const hiXBot = isTopsailSchooner ? 1.00 : isSchooner ? 0.88 : isFife ? 1.02 : 0.86;
    const hiYBot = isTopsailSchooner ? 14.35 : isSchooner ? 13.80 : isFife ? 15.65 : 12.50;
    const hiZBot = isTopsailSchooner ? 0.00 : isSchooner ? -0.18 : isFife ? -1.78 : -1.62;
    const hiXTop = isTopsailSchooner ? 0.07 : isSchooner ? 0.06 : 0.04;
    const hiYTop = isTopsailSchooner ? 19.65 : isSchooner ? 18.80 : isFife ? 22.85 : 17.85;
    const hiZTop = isTopsailSchooner ? 0.24 : isSchooner ? -0.08 : isFife ? -1.44 : -1.38;
    const maxTopsailYaw = isFife ? 1.08 : 1.12;
    const clampedTopXZ: [number, number] = [0, 0];

    for (let iv = 0; iv <= vSegs; iv++) {
      const v = iv / vSegs;
      const luffX = THREE.MathUtils.lerp(tackP.x, headP.x, v);
      const luffY = THREE.MathUtils.lerp(tackP.y, headP.y, v);
      const luffZ = THREE.MathUtils.lerp(tackP.z, headP.z, v);

      const baseLeechX = THREE.MathUtils.lerp(clewP.x, headP.x, v);
      const baseLeechY = THREE.MathUtils.lerp(clewP.y, headP.y, v);
      const baseLeechZ = THREE.MathUtils.lerp(clewP.z, headP.z, v);

      // Continue helical sail twist smoothly upward into the topsail ("flèche"), bounded by the leeward topmast shroud
      const rowTwist = topsailExtraTwist * Math.sin(v * Math.PI * 0.85);
      const localAngle = THREE.MathUtils.clamp(gaffYaw + rowTwist, -maxTopsailYaw, maxTopsailYaw);
      const dxL = baseLeechX - luffX;
      const dzL = baseLeechZ - luffZ;
      const chordRow = Math.hypot(dxL, dzL);
      const leechX = luffX + Math.sin(localAngle) * chordRow;
      const leechZ = luffZ + Math.cos(localAngle) * chordRow;
      const perpX = Math.cos(localAngle) * bellySign;
      const perpZ = -Math.sin(localAngle) * bellySign;

      for (let iu = 0; iu <= uSegs; iu++) {
        const u = iu / uSegs;
        let x = THREE.MathUtils.lerp(luffX, leechX, u);
        let y = THREE.MathUtils.lerp(luffY, baseLeechY, u);
        let z = THREE.MathUtils.lerp(luffZ, leechZ, u);

        const belly = Math.sin(u * Math.PI) * Math.sin(v * Math.PI) * camber;
        const flutter = p.luffFactor * 0.14 * Math.sin(p.time * 18.0 - u * 7.0 + v * 6.0) * Math.sin(u * Math.PI);
        x += perpX * (belly + flutter);
        z += perpZ * (belly + flutter);

        if (u > 0.02) {
          this.constrainToLeewardShroud(
            x,
            y,
            z,
            luffZ,
            bellySign,
            hiXBot,
            hiYBot,
            hiZBot,
            hiXTop,
            hiYTop,
            hiZTop,
            clampedTopXZ
          );
          x = clampedTopXZ[0];
          z = clampedTopXZ[1];
        }

        pos.setXYZ(iv * (uSegs + 1) + iu, x, y, z);
      }
    }
    pos.needsUpdate = true;
    geom.computeVertexNormals();
  }

  private updateForeTopsail(
    p: TallyHoUpdateParams,
    topsailHoist: number,
    foreGaffThroatY: number,
    foreGaffThroatZ: number,
    foreGaffAngle: number,
    foreGaffYaw: number,
    topsailExtraTwist: number
  ) {
    if (topsailHoist < 0.02) {
      this.foreTopsail.mesh.visible = false;
      return;
    }
    this.foreTopsail.mesh.visible = true;

    const { geom, uSegs, vSegs } = this.foreTopsail;
    const pos = geom.attributes.position as THREE.BufferAttribute;

    const gaffDirX = Math.sin(foreGaffYaw);
    const gaffDirZ = Math.cos(foreGaffYaw);
    const bellySign = p.boomAngle >= 0 ? 1 : -1;

    const headLen = 2.95 * 0.94;
    const gaffHoriz = Math.cos(foreGaffAngle) * headLen;
    const gaffVert = Math.sin(foreGaffAngle) * headLen;
    const foreTruck = [0, 16.32, -4.02] as const;

    const tackP = new THREE.Vector3(0, foreGaffThroatY + 0.12, foreGaffThroatZ);
    const clewP = new THREE.Vector3(
      gaffDirX * gaffHoriz,
      foreGaffThroatY + gaffVert + 0.06,
      foreGaffThroatZ + gaffDirZ * gaffHoriz
    );
    const headP = new THREE.Vector3(
      0,
      THREE.MathUtils.lerp(foreGaffThroatY + 0.55, foreTruck[1] - 0.25, topsailHoist),
      THREE.MathUtils.lerp(foreGaffThroatZ, foreTruck[2], topsailHoist)
    );

    const camber = (0.16 + 0.14 * p.windPressure) * topsailHoist;

    for (let iv = 0; iv <= vSegs; iv++) {
      const v = iv / vSegs;
      const luffX = THREE.MathUtils.lerp(tackP.x, headP.x, v);
      const luffY = THREE.MathUtils.lerp(tackP.y, headP.y, v);
      const luffZ = THREE.MathUtils.lerp(tackP.z, headP.z, v);

      const baseLeechX = THREE.MathUtils.lerp(clewP.x, headP.x, v);
      const baseLeechY = THREE.MathUtils.lerp(clewP.y, headP.y, v);
      const baseLeechZ = THREE.MathUtils.lerp(clewP.z, headP.z, v);

      const rowTwist = topsailExtraTwist * 0.85 * Math.sin(v * Math.PI * 0.85);
      const localAngle = THREE.MathUtils.clamp(foreGaffYaw + rowTwist, -1.52, 1.52);
      const chordRow = Math.hypot(baseLeechX - luffX, baseLeechZ - luffZ);
      const leechX = luffX + Math.sin(localAngle) * chordRow;
      const leechZ = luffZ + Math.cos(localAngle) * chordRow;
      const perpX = Math.cos(localAngle) * bellySign;
      const perpZ = -Math.sin(localAngle) * bellySign;

      for (let iu = 0; iu <= uSegs; iu++) {
        const u = iu / uSegs;
        let x = THREE.MathUtils.lerp(luffX, leechX, u);
        let y = THREE.MathUtils.lerp(luffY, baseLeechY, u);
        let z = THREE.MathUtils.lerp(luffZ, leechZ, u);

        const belly = Math.sin(u * Math.PI) * Math.sin(v * Math.PI) * camber;
        const flutter = p.luffFactor * 0.12 * Math.sin(p.time * 18.5 - u * 7.0 + v * 6.0) * Math.sin(u * Math.PI);
        x += perpX * (belly + flutter);
        z += perpZ * (belly + flutter);

        pos.setXYZ(iv * (uSegs + 1) + iu, x, y, z);
      }
    }
    pos.needsUpdate = true;
    geom.computeVertexNormals();
  }

  private updateForeSquareTopsail(
    p: TallyHoUpdateParams,
    hoist: number,
    yardYaw: number,
    upperYardY: number,
    upperYardZ: number
  ) {
    if (hoist < 0.03) {
      this.foreSquareTopsail.mesh.visible = false;
      return;
    }
    this.foreSquareTopsail.mesh.visible = true;

    const { geom, uSegs, vSegs } = this.foreSquareTopsail;
    const pos = geom.attributes.position as THREE.BufferAttribute;

    const lowerY = JOHANNA_RIG.lowerYardY + 0.04;
    const lowerZ = JOHANNA_RIG.lowerYardZ;
    const upperY = upperYardY - 0.04;
    const upperZ = upperYardZ;
    const lowerHalfW = JOHANNA_RIG.lowerYardHalfWidth;
    const upperHalfW = JOHANNA_RIG.upperYardHalfWidth;
    const lowerFwd = JOHANNA_RIG.lowerYardFwdOffset;
    const upperFwd = JOHANNA_RIG.upperYardFwdOffset;

    const upperYaw = yardYaw * 1.04;
    const cosL = Math.cos(yardYaw);
    const sinL = Math.sin(yardYaw);
    const cosU = Math.cos(upperYaw);
    const sinU = Math.sin(upperYaw);

    // Exact forward-leeward sail normal orthogonal to yard tangent T = (cos(yaw), 0, -sin(yaw))
    // When yaw > 0 (starboard tack, stbd yardarm fwd), normal N = (-sin(yaw), 0, -cos(yaw)) points port-forward!
    // When yaw = 0 (dead run), N = (0, 0, -1) billows straight forward!
    const absAwaDeg = (Math.abs(p.awaRad) * 180) / Math.PI;
    const fillFactor = THREE.MathUtils.smoothstep(absAwaDeg, 32, 85);
    const bellyMax = (0.38 + 0.56 * p.windPressure) * (0.35 + 0.65 * fillFactor) * hoist;

    for (let iv = 0; iv <= vSegs; iv++) {
      const v = iv / vSegs; // 0 = foot along lower yard, 1 = head along upper yard
      const rowYaw = THREE.MathUtils.lerp(yardYaw, upperYaw, v);
      const normX = -Math.sin(rowYaw);
      const normZ = -Math.cos(rowYaw);

      for (let iu = 0; iu <= uSegs; iu++) {
        const u = iu / uSegs; // 0 = port yardarm, 1 = starboard yardarm
        const sSpan = (u - 0.5) * 2.0; // -1 .. +1

        // Slight roach arch upward along the foot (classic square-topsail cut!)
        const footArch = 0.24 * (1.0 - sSpan * sSpan) * (1.0 - v) * hoist;

        const lxLocal = sSpan * lowerHalfW;
        const uxLocal = sSpan * upperHalfW;

        const botX = lxLocal * cosL + lowerFwd * sinL;
        const botZ = lowerZ - lxLocal * sinL + lowerFwd * cosL;
        const topX = uxLocal * cosU + upperFwd * sinU;
        const topZ = upperZ - uxLocal * sinU + upperFwd * cosU;

        let x = THREE.MathUtils.lerp(botX, topX, v);
        let y = THREE.MathUtils.lerp(lowerY, upperY, v) + footArch;
        let z = THREE.MathUtils.lerp(botZ, topZ, v);

        // Smooth pillowed square-sail belly + subtle edge leech flutter
        const uBell = Math.sin(u * Math.PI);
        const vBell = Math.sin(v * Math.PI);
        const draft = bellyMax * (0.22 + 0.78 * uBell) * vBell * (1.0 - p.luffFactor * 0.42);
        const flutter =
          (p.luffFactor * 0.16 + (1.0 - fillFactor) * 0.10) *
          Math.sin(p.time * 16.5 - u * 8.5 + v * 5.0) *
          vBell;

        x += normX * (draft + flutter);
        z += normZ * (draft + flutter);

        pos.setXYZ(iv * (uSegs + 1) + iu, x, y, z);
      }
    }
    pos.needsUpdate = true;
    geom.computeVertexNormals();
  }

  private updateFishermanStaysail(p: TallyHoUpdateParams, hoist: number, isTopsailSchooner = false) {
    if (hoist < 0.02) {
      this.fishermanSail.mesh.visible = false;
      return;
    }
    this.fishermanSail.mesh.visible = true;

    const { geom, uSegs, vSegs } = this.fishermanSail;
    const pos = geom.attributes.position as THREE.BufferAttribute;

    // Leeward side matches main/fore booms so the fisherman staysail eases out ("se déborde") cleanly past the shrouds
    const leeSign = p.boomAngle >= 0 ? 1 : -1;
    const footYaw = THREE.MathUtils.clamp(
      p.boomAngle * 0.96 + leeSign * (0.08 + 0.14 * p.mainTrim),
      -1.48,
      1.48
    );
    const footLen = isTopsailSchooner ? 3.95 : 3.65;

    const throat = isTopsailSchooner
      ? new THREE.Vector3(leeSign * 0.16, THREE.MathUtils.lerp(12.8, 16.35, hoist), -4.02)
      : new THREE.Vector3(leeSign * 0.14, THREE.MathUtils.lerp(11.6, 14.35, hoist), -4.10);
    const peak = isTopsailSchooner
      ? new THREE.Vector3(leeSign * 0.07, THREE.MathUtils.lerp(13.6, 19.65, hoist), 0.18)
      : new THREE.Vector3(leeSign * 0.06, THREE.MathUtils.lerp(12.2, 18.25, hoist), -0.18);
    const tack = isTopsailSchooner
      ? new THREE.Vector3(leeSign * 0.26, THREE.MathUtils.lerp(11.8, 10.75, hoist), -4.15)
      : new THREE.Vector3(leeSign * 0.24, THREE.MathUtils.lerp(10.8, 9.85, hoist), -4.18);
    const clew = new THREE.Vector3(
      tack.x + Math.sin(footYaw) * footLen,
      (isTopsailSchooner ? THREE.MathUtils.lerp(11.9, 10.65, hoist) : THREE.MathUtils.lerp(11.0, 9.75, hoist)) +
        0.35 * Math.sin(Math.abs(footYaw)),
      tack.z + Math.cos(footYaw) * footLen
    );

    const camber = (0.30 + 0.34 * p.windPressure) * (0.65 + 0.35 * Math.abs(Math.sin(footYaw))) * hoist;

    for (let iv = 0; iv <= vSegs; iv++) {
      const v = iv / vSegs;
      const fwdX = THREE.MathUtils.lerp(tack.x, throat.x, v);
      const fwdY = THREE.MathUtils.lerp(tack.y, throat.y, v);
      const fwdZ = THREE.MathUtils.lerp(tack.z, throat.z, v);

      const aftX = THREE.MathUtils.lerp(clew.x, peak.x, v);
      const aftY = THREE.MathUtils.lerp(clew.y, peak.y, v);
      const aftZ = THREE.MathUtils.lerp(clew.z, peak.z, v);

      const dx = aftX - fwdX;
      const dz = aftZ - fwdZ;
      const len = Math.max(0.2, Math.hypot(dx, dz));
      const perpX = leeSign * (dz / len);
      const perpZ = -leeSign * (dx / len);

      for (let iu = 0; iu <= uSegs; iu++) {
        const u = iu / uSegs;
        let x = THREE.MathUtils.lerp(fwdX, aftX, u);
        let y = THREE.MathUtils.lerp(fwdY, aftY, u);
        let z = THREE.MathUtils.lerp(fwdZ, aftZ, u);

        const belly = Math.sin(u * Math.PI) * (0.35 + 0.65 * Math.sin(v * Math.PI)) * camber;
        const flutter = p.luffFactor * 0.16 * Math.sin(p.time * 17.5 - u * 8.0 + v * 5.0) * Math.sin(u * Math.PI);
        x += perpX * (belly + flutter);
        z += perpZ * (belly + flutter);

        pos.setXYZ(iv * (uSegs + 1) + iu, x, y, z);
      }
    }
    pos.needsUpdate = true;
    geom.computeVertexNormals();
  }

  private updateHeadsail(
    sail: SailMesh,
    hoist: number,
    tack: readonly [number, number, number],
    headTop: readonly [number, number, number],
    baseClewZ: number,
    clewY: number,
    p: TallyHoUpdateParams,
    keepFurledBundle = false
  ): THREE.Vector3 | null {
    if (!keepFurledBundle && hoist < 0.02) {
      sail.mesh.visible = false;
      return null;
    }
    sail.mesh.visible = true;

    const { geom, uSegs, vSegs } = sail;
    const pos = geom.attributes.position as THREE.BufferAttribute;

    const effHoist = Math.max(0.0, Math.min(1.0, hoist));
    const furlBlend = keepFurledBundle ? 1.0 - THREE.MathUtils.smoothstep(effHoist, 0.0, 0.16) : 0.0;

    // Furled canvas bundle axis along the stay foot / bowsprit
    const stDx = headTop[0] - tack[0];
    const stDy = headTop[1] - tack[1];
    const stDz = headTop[2] - tack[2];
    const stLen = Math.hypot(stDx, stDy, stDz) || 1;
    const axX = stDx / stLen, axY = stDy / stLen, axZ = stDz / stLen;
    const upY = axZ, upZ = -axY;
    const upLen = Math.hypot(upY, upZ) || 1;
    const b1Y = upY / upLen, b1Z = upZ / upLen;
    const furlLen = Math.min(2.1, stLen * 0.22);
    const furlRad = 0.17;

    // Swing headsail clew along a true hinged arc around its stay so easing opens all headsails wide!
    const footLen = Math.max(2.0, baseClewZ - tack[2]);
    const headYaw = (0.14 + p.headsailTrim * 1.12) * p.headsailSide; // ~8 deg hauled -> ~72 deg eased
    const clewX = Math.sin(headYaw) * footLen;
    const clewZ = tack[2] + Math.cos(headYaw) * footLen;
    const actualHeadY = THREE.MathUtils.lerp(tack[1] + 0.5, headTop[1], effHoist);
    const actualHeadZ = THREE.MathUtils.lerp(tack[2], headTop[2], effHoist);
    const actualClewY = THREE.MathUtils.lerp(tack[1], clewY, effHoist);

    // Dynamic trim-driven camber: flat & aerodynamic when hauled tight, deeply rounded & loose when eased!
    const trimEase = THREE.MathUtils.clamp(p.headsailTrim, 0, 1);
    const camber = (0.28 + 0.28 * p.windPressure) * THREE.MathUtils.lerp(0.62, 1.95, trimEase) * effHoist;

    for (let iv = 0; iv <= vSegs; iv++) {
      const v = iv / vSegs;
      const luffX = THREE.MathUtils.lerp(tack[0], headTop[0], v);
      const luffY = THREE.MathUtils.lerp(tack[1], actualHeadY, v);
      const luffZ = THREE.MathUtils.lerp(tack[2], actualHeadZ, v);

      const baseSpan = footLen * (1 - v);
      // Generous upper-leech twist ("déversement") when eased
      const localYaw = headYaw + p.headsailSide * Math.pow(v, 0.9) * 0.44 * trimEase;
      const leechX = luffX + Math.sin(localYaw) * baseSpan;
      const leechY = THREE.MathUtils.lerp(actualClewY, actualHeadY, v);
      const leechZ = luffZ + Math.cos(localYaw) * baseSpan;

      const stayDirZ = Math.max(0.1, leechZ - luffZ);
      const perpLen = Math.hypot(leechX - luffX, stayDirZ);
      const perpX = p.headsailSide * (stayDirZ / perpLen);
      const perpZ = -p.headsailSide * ((leechX - luffX) / perpLen);

      const taper = Math.sin(v * Math.PI) * 0.80 + 0.20;
      const rcX = tack[0] + axX * (v * furlLen);
      const rcY = tack[1] + axY * (v * furlLen) + 0.06;
      const rcZ = tack[2] + axZ * (v * furlLen);

      for (let iu = 0; iu <= uSegs; iu++) {
        const u = iu / uSegs;
        let x = THREE.MathUtils.lerp(luffX, leechX, u);
        let y = THREE.MathUtils.lerp(luffY, leechY, u);
        let z = THREE.MathUtils.lerp(luffZ, leechZ, u);

        const bellyProfile = Math.pow(Math.sin(Math.pow(u, 0.75) * Math.PI), THREE.MathUtils.lerp(1.0, 0.72, trimEase));
        const belly = bellyProfile * (1 - v * 0.65) * camber * (1.0 - p.luffFactor * 0.45);
        const luffEdgeWeight = THREE.MathUtils.lerp(Math.pow(1 - u, 1.45) * 2.0, 1.0, p.luffFactor);
        const flutter =
          p.luffFactor * 0.22 * Math.sin(p.time * 19.5 - u * 10.0 + v * 6.0) * Math.sin(u * Math.PI) * luffEdgeWeight;
        x += perpX * (belly + flutter);
        z += perpZ * (belly + flutter);
        y -= (1.0 - v) * Math.sin(u * Math.PI) * 0.24 * trimEase * effHoist;

        if (furlBlend > 0.001) {
          const ang = u * Math.PI * 2;
          const rLocal = furlRad * taper;
          const rx = rcX + Math.sin(ang) * rLocal;
          const ry = rcY + b1Y * Math.cos(ang) * rLocal;
          const rz = rcZ + b1Z * Math.cos(ang) * rLocal;
          x = THREE.MathUtils.lerp(x, rx, furlBlend);
          y = THREE.MathUtils.lerp(y, ry, furlBlend);
          z = THREE.MathUtils.lerp(z, rz, furlBlend);
        }

        pos.setXYZ(iv * (uSegs + 1) + iu, x, y, z);
      }
    }
    pos.needsUpdate = true;
    geom.computeVertexNormals();
    return effHoist >= 0.03 ? new THREE.Vector3(clewX, actualClewY, clewZ) : null;
  }

  private updateSpinnaker(
    p: TallyHoUpdateParams,
    isSchooner = false,
    isFife = false,
    isTopsailSchooner = false,
    yardYaw = 0
  ) {
    const hoist = THREE.MathUtils.clamp(p.spinnakerHoist ?? 0, 0, 1);
    const hideOuterStays = !isTopsailSchooner && hoist > 0.05;
    for (const stayObj of this.outerBowspritStays) {
      stayObj.visible = !hideOuterStays;
    }
    if (hoist < 0.01) {
      this.spinnakerSail.mesh.visible = false;
      this.spinnakerPoleMesh.visible = false;
      this.spiGuyMesh.visible = false;
      this.spiSheetMesh.visible = false;
      this.spiSheetAftMesh.visible = false;
      this.spiHalyardMesh.visible = false;
      this.spiToppingLiftMesh.visible = false;
      return;
    }
    this.spinnakerSail.mesh.visible = true;
    this.spiSheetAftMesh.visible = !isTopsailSchooner;
    this.spiHalyardMesh.visible = !isTopsailSchooner;

    const absAwa = Math.abs(p.awaRad);
    const absAwaDeg = (absAwa * 180) / Math.PI;
    const hoistEase = THREE.MathUtils.smoothstep(hoist, 0, 1);

    // Authentic Topsail Schooner Square Course ("Voile de fortune carrée" / misaine carrée)
    // deployed directly beneath the lower foremast yard on La Belle Poule & Johanna Lucretia
    if (isTopsailSchooner) {
      this.spinnakerPoleMesh.visible = false;
      this.spiToppingLiftMesh.visible = false;

      const { geom, uSegs, vSegs } = this.spinnakerSail;
      const pos = geom.attributes.position as THREE.BufferAttribute;

      const headY = JOHANNA_RIG.lowerYardY - 0.06;
      const footY = THREE.MathUtils.lerp(headY - 0.25, 3.35, hoistEase);
      const yardZ = JOHANNA_RIG.lowerYardZ;
      const headHalfW = JOHANNA_RIG.lowerYardHalfWidth * 0.98;
      const footHalfW = headHalfW * THREE.MathUtils.lerp(0.92, 1.10, hoistEase);
      const fwdOff = JOHANNA_RIG.lowerYardFwdOffset;

      const cosY = Math.cos(yardYaw);
      const sinY = Math.sin(yardYaw);
      const normX = -sinY;
      const normZ = -cosY;

      const fillFactor = THREE.MathUtils.smoothstep(absAwaDeg, 45, 115);
      const bellyMax = (1.15 + 0.95 * p.windPressure) * (0.42 + 0.58 * fillFactor) * hoistEase;

      let portClew = new THREE.Vector3();
      let stbdClew = new THREE.Vector3();

      for (let iv = 0; iv <= vSegs; iv++) {
        const v = iv / vSegs; // 0 = foot clews, 1 = head laced to lower yard
        const halfW = THREE.MathUtils.lerp(footHalfW, headHalfW, v);

        for (let iu = 0; iu <= uSegs; iu++) {
          const u = iu / uSegs; // 0 = port yardarm, 1 = starboard yardarm
          const sSpan = (u - 0.5) * 2.0; // -1 .. +1

          // Classic tall-ship arched foot roach so the square course clears the foredeck & bowsprit cleanly
          const footArch = 0.92 * (1.0 - sSpan * sSpan) * (1.0 - v) * hoistEase;
          const localX = sSpan * halfW;

          const baseX = localX * cosY + fwdOff * sinY;
          const baseZ = yardZ - localX * sinY + fwdOff * cosY;
          const baseY = THREE.MathUtils.lerp(footY, headY, v) + footArch;

          const uBell = Math.sin(u * Math.PI);
          const vBell = Math.sin(v * Math.PI);
          // Square courses belly forward strongly in the lower-middle third
          const vBellyShape = Math.pow(vBell, 0.72) * (1.15 - 0.35 * v);
          const draft = bellyMax * (0.18 + 0.82 * uBell) * vBellyShape * (1.0 - p.luffFactor * 0.40);
          const flutter =
            (p.luffFactor * 0.18 + (1.0 - fillFactor) * 0.14) *
            Math.sin(p.time * 14.5 - u * 8.0 + v * 5.5) *
            vBell;

          const x = baseX + normX * (draft + flutter);
          const y = baseY - 0.20 * uBell * (1.0 - v) * hoistEase;
          const z = baseZ + normZ * (draft + flutter);

          pos.setXYZ(iv * (uSegs + 1) + iu, x, y, z);

          if (iv === 0 && iu === 0) portClew.set(x, y, z);
          if (iv === 0 && iu === uSegs) stbdClew.set(x, y, z);
        }
      }
      pos.needsUpdate = true;
      geom.computeVertexNormals();

      // Square-course sheets / tacks led cleanly aft to the port & starboard bulwark fairleads
      this.placeRope(this.spiGuyMesh, stbdClew, new THREE.Vector3(1.96, 1.56, -0.45));
      this.placeRope(this.spiSheetMesh, portClew, new THREE.Vector3(-1.96, 1.56, -0.45));
      return;
    }

    const poleSide = THREE.MathUtils.clamp(p.spinnakerPoleSide ?? 1, -1, 1);
    const absPoleSide = Math.abs(poleSide);
    const swapDip = 1.0 - absPoleSide; // 1.0 when dipping straight under forestay mid-gybe

    const mastZ = isSchooner ? -4.35 : isFife ? -2.35 : -2.02;
    const mastPoleY = isSchooner ? 2.45 : isFife ? 2.75 : 2.55;
    // Masthead halyard block & eased spinnaker head (~1.2m forward, ~0.45m eased down like real racing trim!)
    const mastHeadY = isSchooner ? 16.05 : isFife ? 22.65 : 17.75;
    const mastHeadZ = isSchooner ? -4.15 : isFife ? -1.52 : -1.46;
    const headTopY = mastHeadY - 0.55;
    const headTopZ = mastHeadZ - (isFife ? 1.85 : 1.75);
    const bowTipZ = isSchooner ? -11.75 : isFife ? -14.10 : -11.55;
    // Authentic J-measurement: spinnaker pole length = exact horizontal distance from mast to Forestay at pole height!
    // Allows resting the pole tip right against the forestay on a beam reach (vent de travers)
    const poleLen = isSchooner ? 3.10 : isFife ? 6.20 : 4.65;

    // 0 on beam reach (vent de travers), 1 on dead run (vent arrière)
    const runFactor = THREE.MathUtils.smoothstep(absAwaDeg, 88, 172);

    // 1. Spinnaker Pole ("Tangon") — Rests right against the forestay (~3.5°) on a beam reach, squares out to ~73° on a dead run
    const poleAngleFromBow = THREE.MathUtils.clamp(absAwa - Math.PI * 0.50, 0.06, 1.28);
    const poleYaw = poleSide * poleAngleFromBow;
    const poleLift = THREE.MathUtils.smoothstep(hoist, 0.04, 0.55);
    const tipY = mastPoleY + 0.85 * poleLift - 0.50 * (1 - poleLift) - 0.95 * swapDip;

    const poleBase = new THREE.Vector3(0, mastPoleY, mastZ - 0.14);
    const poleDirX = Math.sin(poleYaw);
    const poleDirZ = -Math.cos(poleYaw);
    const poleTip = new THREE.Vector3(
      poleDirX * poleLen,
      tipY,
      mastZ + poleDirZ * poleLen
    );
    this.placeRope(this.spinnakerPoleMesh, poleBase, poleTip);
    const poleMid = poleBase.clone().lerp(poleTip, 0.55);
    this.placeRope(this.spiToppingLiftMesh, new THREE.Vector3(0, mastHeadY - 2.4, mastHeadZ - 0.08), poleMid);

    // 2. Fixed-orientation symmetrical spinnaker: Starboard corner stays at u=0, Port corner stays at u=1
    // Eased halyard lets the spherical upper bubble fly cleanly forward of the masthead & stays!
    const bagCenter = new THREE.Vector3(0, 1.95, bowTipZ + 1.4);
    const headP = bagCenter.clone().lerp(new THREE.Vector3(0, headTopY, headTopZ), hoistEase);
    this.placeRope(this.spiHalyardMesh, new THREE.Vector3(0, mastHeadY, mastHeadZ - 0.06), headP);

    const poleHoldCorner = (s: number) =>
      new THREE.Vector3(
        s * Math.sin(poleAngleFromBow) * poleLen,
        mastPoleY + 0.85 * poleLift,
        mastZ - Math.cos(poleAngleFromBow) * poleLen
      );
    // On a beam reach / reach (runFactor=0): leeward sheet is TRIMMED AFT (abreast of shrouds/cockpit)
    // On a dead run (runFactor=1): leeward sheet eases generously forward so the full rounded foot clears Forestay!
    const sheetHoldCorner = (s: number) =>
      new THREE.Vector3(
        s * THREE.MathUtils.lerp(isFife ? 2.55 : 2.70, poleLen * 0.72, runFactor),
        mastPoleY + THREE.MathUtils.lerp(0.45, 1.15, runFactor),
        THREE.MathUtils.lerp(mastZ + 1.40, mastZ - poleLen * 1.18, runFactor)
      );

    // Smooth blend: 1 = pole clipped to Starboard corner, 0 = pole clipped to Port corner
    const tStbdPole = THREE.MathUtils.smoothstep(poleSide, -0.45, 0.45);
    const stbdTarget = sheetHoldCorner(1).lerp(poleHoldCorner(1), tStbdPole);
    const portTarget = sheetHoldCorner(-1).lerp(poleHoldCorner(-1), 1 - tStbdPole);
    if (poleSide > 0.65) {
      stbdTarget.copy(poleTip);
    } else if (poleSide < -0.65) {
      portTarget.copy(poleTip);
    }

    const cornerSpread = THREE.MathUtils.smoothstep(hoist, 0.08, 0.84);
    const stbdP = bagCenter.clone().lerp(stbdTarget, cornerSpread);
    const portP = bagCenter.clone().lerp(portTarget, cornerSpread);

    // Route windward afterguy straight to windward rail; route leeward sheet OUTSIDE shrouds & UNDER the eased boom
    // in 2 clean segments (clew -> low outboard rail block -> aft cockpit winch) so it NEVER cuts through the mainsail!
    const railX = isFife ? 1.62 : 1.88;
    const railY = isFife ? 0.98 : 1.24;
    if (poleSide >= 0) {
      this.placeRope(this.spiGuyMesh, stbdP, new THREE.Vector3(railX * 0.96, railY, 2.6));
      const leeTurn = new THREE.Vector3(-railX, railY, -1.2);
      this.placeRope(this.spiSheetMesh, portP, leeTurn);
      this.placeRope(this.spiSheetAftMesh, leeTurn, new THREE.Vector3(-railX * 0.90, railY, 4.6));
    } else {
      this.placeRope(this.spiGuyMesh, portP, new THREE.Vector3(-railX * 0.96, railY, 2.6));
      const leeTurn = new THREE.Vector3(railX, railY, -1.2);
      this.placeRope(this.spiSheetMesh, stbdP, leeTurn);
      this.placeRope(this.spiSheetAftMesh, leeTurn, new THREE.Vector3(railX * 0.90, railY, 4.6));
    }

    // 3. Authentic Winged Classic/Racing Spinnaker Canopy:
    //    - Sharp pinched triangular head at masthead halyard (NO blunt Easter-egg dome!)
    //    - Broad flying shoulders peaking around v = 0.55–0.65 with proud sweeping C-arc luff profile
    //    - Crisp, taut, pointed tack & clew corners pinned exactly to pole tip & sheet, with an open arched foot!
    const { geom, uSegs, vSegs } = this.spinnakerSail;
    const pos = geom.attributes.position as THREE.BufferAttribute;

    const spiFill = THREE.MathUtils.smoothstep(absAwaDeg, 52, 82);
    const spiCollapse = 1.0 - THREE.MathUtils.smoothstep(absAwaDeg, 48, 72);

    const footMidX = 0.5 * (stbdP.x + portP.x);
    const footMidZ = 0.5 * (stbdP.z + portP.z);

    const chordX = portP.x - stbdP.x;
    const chordZ = portP.z - stbdP.z;
    const chordLen = Math.hypot(chordX, chordZ);
    const chordHalf = 0.5 * chordLen;
    const sX = chordLen > 0.2 ? chordX / chordLen : -1;
    const sZ = chordLen > 0.2 ? chordZ / chordLen : 0;

    // Horizontal outward normal perpendicular to foot chord:
    // Always projects forward (-Z) on a run, and cleanly outward to LEEWARD (-poleSide in X) on a reach!
    let nX = -sZ;
    let nZ = sX;
    const leeSign = poleSide >= 0 ? -1 : 1;
    if (nZ > 0.22 || (Math.abs(nZ) <= 0.22 && nX * leeSign < 0)) {
      nX = -nX;
      nZ = -nZ;
    }

    const isAntiqueCotton = !isFife;
    // Flatter, wing-like reaching camber on a beam reach -> full buoyant spherical balloon on a broad reach / dead run!
    const fullness = THREE.MathUtils.lerp(0.68, 1.12, runFactor);
    const scaleMult = isFife ? 1.0 : 0.80;
    const activeFill = hoistEase * (0.28 + 0.72 * spiFill) * (0.72 + 0.28 * absPoleSide);
    const maxDepth =
      (isAntiqueCotton ? 3.5 : 4.75) *
      scaleMult *
      fullness *
      (0.86 + 0.22 * Math.min(1.2, p.windPressure)) *
      activeFill;
    // Keep cloth width realistic and never pinched into a narrow cigar even when pole & sheet angle changes
    const effectiveHalfW = Math.max(chordHalf, poleLen * 0.58);
    // Subtle crown lift that NEVER rises above the halyard tension line
    const crownLift = (isAntiqueCotton ? 0.38 : 0.55) * scaleMult * activeFill * THREE.MathUtils.lerp(0.65, 1.0, runFactor);

    for (let iv = 0; iv <= vSegs; iv++) {
      const v = iv / vSegs;
      const cx = THREE.MathUtils.lerp(footMidX, headP.x, v);
      const cz = THREE.MathUtils.lerp(footMidZ, headP.z, v);

      const sinVPi = Math.sin(v * Math.PI);
      // Sleeker spherical upper-third bubble tapering smoothly down to tack & clew (slightly flatter on a reach)
      const upperBubbleW =
        (isAntiqueCotton ? 1.35 : 1.85) *
        THREE.MathUtils.lerp(0.78, 1.05, runFactor) *
        Math.pow(v, 1.25) *
        Math.pow(1.0 - v, 0.50);
      const halfWidth = chordHalf * Math.pow(1.0 - v, 1.55) + effectiveHalfW * upperBubbleW;

      // Forward spherical dome aligned cleanly with halyard pull at top (v -> 1)
      // + generous aerodynamic foot round (0.88..0.82) so the foot billows cleanly forward past Forestay!
      const upperBubbleD = 2.30 * Math.pow(v, 1.05) * Math.pow(1.0 - v, 0.52);
      const footBelly = (isAntiqueCotton ? 0.88 : 0.82) * Math.pow(1.0 - v, 1.25);
      const depth = maxDepth * (upperBubbleD + footBelly);

      // Soft outward spherical edge fullness in the upper bubble (strictly 0 at v=0 clews and v=1 head)
      const edgeSweep = (isAntiqueCotton ? 0.11 : 0.15) * maxDepth * Math.pow(v, 1.15) * Math.pow(1.0 - v, 0.60) * 2.0;

      for (let iu = 0; iu <= uSegs; iu++) {
        const u = iu / uSegs;
        const theta = (u - 0.5) * Math.PI;
        const sinT = Math.sin(theta);
        const cosT = Math.cos(theta);

        // Spherical circular cross-section in the upper bubble, flowing naturally into the curved forward foot
        const offsetS = sinT * halfWidth;
        const offsetN = edgeSweep + cosT * depth;

        // Graceful, rounded downward-and-forward foot smile between higher tack/clew corners (no straight ruler!)
        const footSmileY = -(isAntiqueCotton ? 1.12 : 1.32) * scaleMult * Math.pow(1.0 - v, 1.40) * Math.pow(Math.max(0, cosT), 0.85) * activeFill;
        const crownArchY = crownLift * Math.pow(v, 1.05) * Math.pow(1.0 - v, 0.85) * 3.2 * cosT;
        const endY = THREE.MathUtils.lerp(stbdP.y, portP.y, u) * (1 - v) + headP.y * v;

        const flutter =
          (spiCollapse * 0.30 + swapDip * 0.18 + p.luffFactor * 0.12) *
          Math.sin(p.time * 16.0 - u * 8.0 + v * 6.5) *
          cosT *
          sinVPi;

        const x = cx + sX * offsetS + nX * (offsetN + flutter);
        const rawY = endY + footSmileY + crownArchY;
        const maxHalyardY = headP.y - (1.0 - v) * 0.35;
        const y = Math.min(maxHalyardY, Math.max(hoist > 0.3 ? 1.45 : 0.85, rawY));
        const z = cz + sZ * offsetS + nZ * (offsetN + flutter);
        pos.setXYZ(iv * (uSegs + 1) + iu, x, y, z);
      }
    }
    pos.needsUpdate = true;
    geom.computeVertexNormals();
  }

  private updateBurgee(
    p: TallyHoUpdateParams,
    isSchooner = false,
    isFife = false,
    isTopsailSchooner = false,
    isDutchJacht = false,
    isFrigate = false
  ) {
    const updatePennant = (sail: SailMesh, base: readonly [number, number, number], length: number, height: number) => {
      const { geom, uSegs, vSegs } = sail;
      const pos = geom.attributes.position as THREE.BufferAttribute;

      const tailDirX = -Math.sin(p.awaRad);
      const tailDirZ = Math.cos(p.awaRad);
      const perpX = Math.cos(p.awaRad);
      const perpZ = Math.sin(p.awaRad);

      for (let iv = 0; iv <= vSegs; iv++) {
        const v = iv / vSegs - 0.5;
        for (let iu = 0; iu <= uSegs; iu++) {
          const u = iu / uSegs;
          const taper = 1 - u * 0.85;
          const wave = Math.sin(p.time * 14.0 - u * 7.0) * u * 0.14;
          const x = base[0] + tailDirX * u * length + perpX * wave;
          const y = base[1] + 0.15 + v * height * taper;
          const z = base[2] + tailDirZ * u * length + perpZ * wave;
          pos.setXYZ(iv * (uSegs + 1) + iu, x, y, z);
        }
      }
      pos.needsUpdate = true;
      geom.computeVertexNormals();
    };

    const isVic = this.boatId === 'victory';
    const mainBase = isVic
      ? ([0, 62.55, 4.06] as const)
      : isFrigate
        ? ([0, 51.35, 3.70] as const)
      : isDutchJacht
        ? ([0, 21.35, 0.22] as const)
        : isTopsailSchooner
          ? JOHANNA_RIG.mainTopmastTruck
          : isSchooner
            ? ([0, 18.80, -0.08] as const)
            : isFife
              ? FIFE_RIG.topmastTruck
              : RIG.topmastTruck;
    updatePennant(
      this.burgee,
      mainBase,
      isVic ? 8.40 : isFrigate ? 6.50 : isDutchJacht ? 3.10 : isFife ? 1.85 : 1.50,
      isVic ? 0.80 : isFrigate ? 0.62 : isDutchJacht ? 0.36 : isFife ? 0.28 : 0.24
    );
    if (isSchooner || isTopsailSchooner || isDutchJacht || isFrigate) {
      this.foreBurgee.mesh.visible = true;
      const foreBase = isVic
        ? ([0, 55.05, -16.44] as const)
        : isFrigate
          ? ([0, 44.85, -14.36] as const)
        : isDutchJacht
          ? ([0, 18.02, -4.76] as const)
          : isTopsailSchooner
            ? JOHANNA_RIG.foreTopmastTruck
            : ([0, 16.40, -4.00] as const);
      updatePennant(
        this.foreBurgee,
        foreBase,
        isVic ? 3.80 : isFrigate ? 2.85 : isDutchJacht ? 1.45 : isTopsailSchooner ? 1.35 : 1.15,
        isVic ? 0.62 : isFrigate ? 0.48 : isDutchJacht ? 0.30 : 0.22
      );
    } else {
      this.foreBurgee.mesh.visible = false;
    }
  }

  private updateRedEnsign(p: TallyHoUpdateParams, visible: boolean, isDutchJacht = false, isFrigate = false) {
    if (!visible) {
      this.redEnsign.mesh.visible = false;
      return;
    }
    this.redEnsign.mesh.visible = true;
    const { geom, uSegs, vSegs } = this.redEnsign;
    const pos = geom.attributes.position as THREE.BufferAttribute;

    const isVic = this.boatId === 'victory';
    const top = isVic
      ? ([0.75, 18.00, 37.05] as const)
      : isFrigate
        ? ([0.62, 11.30, 26.33] as const)
      : isDutchJacht
        ? ([0.32, 7.65, 13.16] as const)
        : JOHANNA_RIG.ensignStaffTop;
    const bot = isVic
      ? ([0.68, 14.40, 33.65] as const)
      : isFrigate
        ? ([0.55, 8.85, 24.10] as const)
      : isDutchJacht
        ? ([0.26, 6.25, 12.10] as const)
        : JOHANNA_RIG.ensignStaffBot;
    const tailDirX = -Math.sin(p.awaRad);
    const tailDirZ = Math.cos(p.awaRad);
    const perpX = Math.cos(p.awaRad);
    const perpZ = Math.sin(p.awaRad);
    const flyLen = isVic ? 6.20 : isFrigate ? 4.25 : isDutchJacht ? 2.35 : 1.82;
    const droop = Math.max(0.05, 0.28 * (1 - Math.min(1, p.windPressure * 0.95)));

    for (let iv = 0; iv <= vSegs; iv++) {
      const v = iv / vSegs; // 0 = bottom hoist, 1 = top hoist (Union Jack canton!)
      const staffX = THREE.MathUtils.lerp(bot[0], top[0], v);
      const hy = THREE.MathUtils.lerp(bot[1], top[1], v);
      const staffZ = THREE.MathUtils.lerp(bot[2], top[2], v);

      for (let iu = 0; iu <= uSegs; iu++) {
        const u = iu / uSegs;
        // Hoist edge stays pinned flush to the raked staff (u=0), while gravity pulls the fly vertically!
        const vertBlend = Math.min(1, u * 1.4);
        const hx = THREE.MathUtils.lerp(staffX, top[0], vertBlend * 0.55);
        const hz = THREE.MathUtils.lerp(staffZ, top[2], vertBlend * 0.55);
        const ripple =
          Math.sin(p.time * (11.5 + p.windPressure * 4.5) - u * 6.8 + v * 1.1) *
          u *
          (0.11 + 0.06 * Math.min(1, p.windPressure));
        const x = hx + tailDirX * u * flyLen + perpX * ripple;
        const y = hy - u * u * droop + Math.sin(p.time * 7.5 - u * 5.0) * u * 0.04;
        const z = hz + tailDirZ * u * flyLen + perpZ * ripple;
        pos.setXYZ(iv * (uSegs + 1) + iu, x, y, z);
      }
    }
    pos.needsUpdate = true;
    geom.computeVertexNormals();
  }

  private updateTelltales(p: TallyHoUpdateParams) {
    // Wind streams FROM awaRad TOWARD tailDir = (-sin(awa), +cos(awa)) in boat local frame
    const tailDirX = -Math.sin(p.awaRad);
    const tailDirZ = Math.cos(p.awaRad);
    const perpX = Math.cos(p.awaRad);
    const perpZ = Math.sin(p.awaRad);
    const droop = Math.max(0.02, 0.14 * (1 - Math.min(1, p.windPressure * 0.9)));

    const updateOne = (sail: SailMesh, anchorX: number, anchorY: number, anchorZ: number, phaseOffset: number) => {
      const { geom, uSegs, vSegs } = sail;
      const pos = geom.attributes.position as THREE.BufferAttribute;
      const len = 0.82;
      for (let iv = 0; iv <= vSegs; iv++) {
        const v = iv / vSegs - 0.5;
        for (let iu = 0; iu <= uSegs; iu++) {
          const u = iu / uSegs;
          const taper = 1 - u * 0.72;
          const wave = Math.sin(p.time * (13.0 + p.windPressure * 4.5) - u * 6.5 + phaseOffset) * u * 0.085;
          const x = anchorX + tailDirX * u * len + perpX * wave;
          const y = anchorY - u * u * droop + v * 0.09 * taper;
          const z = anchorZ + tailDirZ * u * len + perpZ * wave;
          pos.setXYZ(iv * (uSegs + 1) + iu, x, y, z);
        }
      }
      pos.needsUpdate = true;
      geom.computeVertexNormals();
    };

    // Tied directly onto the port & starboard forward shrouds in the helmsman's line of sight
    const rigT = getBoatSpec(this.boatId).rigType;
    const isFife = rigT === 'fife15mr';
    const isTopsail = rigT === 'topsail_schooner';
    const sx = isTopsail ? 1.85 : isFife ? 1.44 : 1.54;
    const sy = isTopsail ? 3.55 : isFife ? 3.05 : 3.15;
    const sz = isTopsail ? -0.58 : isFife ? -2.35 : -2.15;
    updateOne(this.portTelltale, -sx, sy, sz, 0.0);
    updateOne(this.stbdTelltale, sx, sy, sz, 1.9);
  }

  private approxBowHalfBeam(z: number): number {
    // Matches hull_half_beam taper from stem aft toward midships for every vessel class (including 1:1 tall ships!)
    const rigT = getBoatSpec(this.boatId).rigType;
    const isVic = this.boatId === 'victory';
    const stemZ =
      isVic
        ? 28.2
        : rigT === 'frigate_3m'
          ? 21.8
          : rigT === 'dutch_jacht'
            ? 8.40
            : rigT === 'topsail_schooner'
              ? 8.35
              : 7.40;
    const t = Math.max(0, Math.min(1, (z + stemZ) / (stemZ + 0.40)));
    const maxB =
      isVic
        ? 7.90
        : rigT === 'frigate_3m'
          ? 5.62
          : rigT === 'dutch_jacht'
            ? 2.86
            : rigT === 'fife15mr'
              ? 1.80
              : rigT === 'topsail_schooner'
                ? 2.08
                : 1.95;
    return maxB * Math.pow(t, 0.72);
  }

  private updateSpray(
    speedKts: number,
    windPressure: number,
    waveImpact: number,
    awaRad: number,
    trueWindSpeedKts: number,
    dt: number
  ) {
    if (!this.sprayPoints) return;
    const upwindFactor = Math.max(0, Math.cos(awaRad * 0.85)); // strongest close-hauled / beating into seas
    const windSprayGate = Math.max(0, Math.min(1, (trueWindSpeedKts - 11.0) / 14.0));
    const active = speedKts > 3.2 || waveImpact > 0.16;
    const speedExcess = Math.max(0, (speedKts - 3.2) / 4.2);
    const impactDrive = Math.max(0, (waveImpact - 0.14) * 1.65);
    const upwindSlam = impactDrive * (0.45 + 0.85 * upwindFactor) * (0.35 + 0.65 * windSprayGate);
    const galeDrive = Math.min(1.4, Math.max(0, windPressure - 0.55) * 1.0 + upwindSlam);
    const intensity = Math.min(1.95, speedExcess * 0.82 + impactDrive + galeDrive * 0.42);
    const windDriftX = -Math.sin(awaRad) * (1.2 + windPressure * 3.1);
    const windDriftZ = Math.cos(awaRad) * (0.8 + windPressure * 1.85);
    const weatherSign = awaRad >= 0 ? 1 : -1;
    const count = this.sprayAges.length;

    const rigT = getBoatSpec(this.boatId).rigType;
    const isVic = this.boatId === 'victory';
    const stemZ = isVic ? 28.0 : rigT === 'frigate_3m' ? 21.6 : rigT === 'dutch_jacht' ? 8.3 : 7.2;
    const sprayScale = isVic ? 2.9 : rigT === 'frigate_3m' ? 2.3 : rigT === 'dutch_jacht' ? 1.25 : 1.0;

    if (this.sprayMat) {
      this.sprayMat.size = Math.min(0.64, (0.11 + intensity * 0.075 + upwindSlam * 0.055) * Math.sqrt(sprayScale));
      this.sprayMat.opacity = Math.min(0.56, 0.22 + intensity * 0.16 + upwindSlam * 0.12);
    }

    const dragFactor = Math.max(0.7, 1.0 - 1.35 * dt);
    for (let i = 0; i < count; i++) {
      const isDeckSheet = i >= 680; // Layer 3: dramatic over-the-bow upwind spray mist sweeping across foredeck!
      const isPlume = i >= 340 && i < 680; // Layer 2: fine bow-flare wave-slam fan plumes (visible from Drone!)
      // Per-particle irrational-ratio lifetime multiplier breaks all periodic "machine-gun" synchronization!
      const pJitter = 0.62 + ((i * 0.6180339887) % 1.0) * 0.82;
      const ageRate =
        (isDeckSheet
          ? 0.78 + speedKts * 0.07 + upwindSlam * 0.35
          : isPlume
            ? 0.98 + speedKts * 0.09 + impactDrive * 0.75
            : 1.42 + speedKts * 0.14 + impactDrive * 0.85) * pJitter;
      this.sprayAges[i] += dt * ageRate;

      if (this.sprayAges[i] >= 1.0) {
        this.sprayAges[i] = Math.random() * 0.38;
        const deckProb = Math.min(0.95, Math.max(0, (waveImpact - 0.24) * 1.45));
        const deckReady = isDeckSheet && trueWindSpeedKts > 12.5 && upwindFactor > 0.22 && Math.random() < deckProb;
        const plumeReady = !isPlume || waveImpact > 0.18 || (trueWindSpeedKts > 14.0 && speedKts > 5.0);
        const canSpawn = active && (isDeckSheet ? deckReady : plumeReady);

        if (!canSpawn) {
          this.sprayPositions[i * 3 + 1] = -20;
          continue;
        }

        const side = isDeckSheet
          ? (Math.random() < 0.82 ? weatherSign : -weatherSign)
          : isPlume
            ? (Math.random() < 0.74 ? weatherSign : -weatherSign)
            : (i % 2 === 0 ? 1 : -1);

        const z = isDeckSheet
          ? -(stemZ - 0.10) + Math.random() * (2.6 * sprayScale)
          : isPlume
            ? -(stemZ - 0.15) + Math.random() * (2.4 * sprayScale)
            : -(stemZ - 0.30) + Math.random() * (2.85 * sprayScale);
        const hb = this.approxBowHalfBeam(z);
        const fifeExtra = rigT === 'fife15mr' ? 0.14 : 0.0;

        this.sprayPositions[i * 3] =
          side * (hb + fifeExtra + (isDeckSheet ? 0.22 : isPlume ? 0.30 : 0.20) * sprayScale + Math.random() * 0.38 * sprayScale);
        this.sprayPositions[i * 3 + 1] =
          (isDeckSheet ? 0.45 + Math.random() * 0.75 * sprayScale : isPlume ? 0.18 + Math.random() * 0.50 * sprayScale : 0.05 + Math.random() * 0.22 * sprayScale);
        this.sprayPositions[i * 3 + 2] = z;

        if (isDeckSheet) {
          // Organic turbulent bow mist arching over the rail & drifting downwind with air drag
          const upVel = (2.6 + Math.random() * 3.2 + upwindSlam * 2.2) * Math.sqrt(sprayScale);
          const sweepX = windDriftX * (1.1 + Math.random() * 0.9) + (Math.random() - 0.5) * 1.8 * Math.sqrt(sprayScale);
          const sweepZ = 2.8 + speedKts * 0.52 + Math.random() * 2.4 + upwindSlam * 1.8 + Math.max(0.4, windDriftZ);
          this.sprayVelocities[i * 3] = sweepX;
          this.sprayVelocities[i * 3 + 1] = upVel;
          this.sprayVelocities[i * 3 + 2] = sweepZ;
        } else {
          // Fan strictly outward & leeward-aft from bow cutwater with natural chaotic spread
          const baseOutward = side * ((isPlume ? 2.4 : 1.7) + Math.random() * 2.6) * (0.45 + 0.55 * intensity) * Math.sqrt(sprayScale);
          const lateralVel = side * Math.max(1.0, Math.abs(baseOutward)) + windDriftX * (0.45 + Math.random() * 0.45);
          this.sprayVelocities[i * 3] = lateralVel;
          this.sprayVelocities[i * 3 + 1] =
            (isPlume
              ? 1.7 + Math.random() * 2.6 + upwindSlam * 2.1 + galeDrive * 0.65
              : (0.55 + Math.random() * 1.15) * (0.40 + 0.45 * intensity + impactDrive * 0.65)) * Math.sqrt(sprayScale);
          this.sprayVelocities[i * 3 + 2] = 2.0 + speedKts * 0.46 + Math.random() * 1.6 + upwindSlam * 1.6 + Math.max(0, windDriftZ);
        }
      } else if (active && this.sprayPositions[i * 3 + 1] > -10) {
        this.sprayPositions[i * 3] += this.sprayVelocities[i * 3] * dt;
        this.sprayPositions[i * 3 + 1] += this.sprayVelocities[i * 3 + 1] * dt;
        this.sprayPositions[i * 3 + 2] += this.sprayVelocities[i * 3 + 2] * dt;
        // Air drag slows fine droplets into drifting mist instead of ballistic bullets
        this.sprayVelocities[i * 3] *= dragFactor;
        this.sprayVelocities[i * 3 + 2] *= dragFactor;
        this.sprayVelocities[i * 3 + 1] -= (isDeckSheet ? 5.8 : 8.6) * dt;
      } else {
        this.sprayPositions[i * 3 + 1] = -20;
      }
    }
    (this.sprayPoints.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;
  }

  // ── Direct-Click Individual Sail Management (Tall Ships & Multi-Mast Schooners) ──

  public supportsIndividualSails(): boolean {
    return true;
  }

  private getInteractiveSailDefs(): Array<{
    key: string;
    mesh: THREE.Mesh;
    spareHandle?: THREE.Object3D | null;
    labelFr: string;
    labelEn: string;
    areaWeight: number;
    heightWeight: number;
    foreAftBias: number;
  }> {
    const rt = getBoatSpec(this.boatId).rigType;
    if (rt === 'frigate_3m') {
      return [
        { key: 'foreCourse', mesh: this.duyfForeCourse.mesh, spareHandle: this.hermForeLowerYardPivot, labelFr: 'Misaine', labelEn: 'Fore Course', areaWeight: 0.12, heightWeight: 0.35, foreAftBias: -0.55 },
        { key: 'foreTopsail', mesh: this.duyfForeTopsail.mesh, spareHandle: this.hermForeTopYardPivot, labelFr: 'Petit hunier', labelEn: 'Fore Topsail', areaWeight: 0.10, heightWeight: 0.68, foreAftBias: -0.55 },
        { key: 'foreTgall', mesh: this.hermForeTgall.mesh, spareHandle: this.hermForeTgallYardPivot, labelFr: 'Petit perroquet', labelEn: 'Fore Topgallant', areaWeight: 0.055, heightWeight: 0.95, foreAftBias: -0.55 },
        { key: 'mainCourse', mesh: this.duyfMainCourse.mesh, spareHandle: this.hermMainLowerYardPivot, labelFr: 'Grand-voile', labelEn: 'Main Course', areaWeight: 0.15, heightWeight: 0.38, foreAftBias: 0.05 },
        { key: 'mainTopsail', mesh: this.duyfMainTopsail.mesh, spareHandle: this.hermMainTopYardPivot, labelFr: 'Grand hunier', labelEn: 'Main Topsail', areaWeight: 0.125, heightWeight: 0.72, foreAftBias: 0.05 },
        { key: 'mainTgall', mesh: this.hermMainTgall.mesh, spareHandle: this.hermMainTgallYardPivot, labelFr: 'Grand perroquet', labelEn: 'Main Topgallant', areaWeight: 0.065, heightWeight: 1.0, foreAftBias: 0.05 },
        { key: 'mizTop', mesh: this.hermMizTop.mesh, spareHandle: this.hermMizTopYardPivot, labelFr: 'Perroquet de fougue', labelEn: 'Mizzen Topsail', areaWeight: 0.065, heightWeight: 0.62, foreAftBias: 0.65 },
        { key: 'mizTgall', mesh: this.hermMizTgall.mesh, spareHandle: this.hermMizTgallYardPivot, labelFr: 'Perruche', labelEn: 'Mizzen Topgallant', areaWeight: 0.035, heightWeight: 0.88, foreAftBias: 0.65 },
        { key: 'spanker', mesh: this.duyfMizzenLateen.mesh, spareHandle: this.hermSpankerBoomPivot, labelFr: 'Brigantine', labelEn: 'Spanker', areaWeight: 0.085, heightWeight: 0.32, foreAftBias: 0.90 },
        { key: 'innerJib', mesh: this.duyfSpritSail.mesh, labelFr: 'Trinquette', labelEn: 'Fore Staysail', areaWeight: 0.06, heightWeight: 0.36, foreAftBias: -0.88 },
        { key: 'outerJib', mesh: this.hermOuterJib.mesh, labelFr: 'Grand foc', labelEn: 'Jib', areaWeight: 0.065, heightWeight: 0.52, foreAftBias: -1.0 },
        { key: 'civadiere', mesh: this.hermSpritsail.mesh, spareHandle: this.hermSpritYardPivot, labelFr: 'Civadière', labelEn: 'Spritsail', areaWeight: 0.055, heightWeight: 0.24, foreAftBias: -1.0 },
        { key: 'mainStaysail', mesh: this.hermMainStaysail.mesh, labelFr: 'Voile d’étai basse', labelEn: 'Main Staysail', areaWeight: 0.04, heightWeight: 0.30, foreAftBias: -0.20 },
        { key: 'topStaysail', mesh: this.hermTopStaysail.mesh, labelFr: 'Voile d’étai haute', labelEn: 'Topmast Staysail', areaWeight: 0.04, heightWeight: 0.65, foreAftBias: -0.20 },
      ];
    }
    if (rt === 'dutch_jacht') {
      return [
        { key: 'foreCourse', mesh: this.duyfForeCourse.mesh, spareHandle: this.duyfForeLowerYardPivot, labelFr: 'Misaine', labelEn: 'Fore Course', areaWeight: 0.22, heightWeight: 0.40, foreAftBias: -0.55 },
        { key: 'foreTopsail', mesh: this.duyfForeTopsail.mesh, spareHandle: this.duyfForeUpperYardPivot, labelFr: 'Petit hunier', labelEn: 'Fore Topsail', areaWeight: 0.14, heightWeight: 0.82, foreAftBias: -0.55 },
        { key: 'mainCourse', mesh: this.duyfMainCourse.mesh, spareHandle: this.duyfMainLowerYardPivot, labelFr: 'Grand-voile', labelEn: 'Main Course', areaWeight: 0.28, heightWeight: 0.45, foreAftBias: 0.05 },
        { key: 'mainTopsail', mesh: this.duyfMainTopsail.mesh, spareHandle: this.duyfMainUpperYardPivot, labelFr: 'Grand hunier', labelEn: 'Main Topsail', areaWeight: 0.18, heightWeight: 0.90, foreAftBias: 0.05 },
        { key: 'spritsail', mesh: this.duyfSpritSail.mesh, spareHandle: this.duyfSpritYardPivot, labelFr: 'Civadière', labelEn: 'Spritsail', areaWeight: 0.09, heightWeight: 0.25, foreAftBias: -0.95 },
        { key: 'lateen', mesh: this.duyfMizzenLateen.mesh, spareHandle: this.duyfMizzenYardPivot, labelFr: 'Artimon latin', labelEn: 'Mizzen Lateen', areaWeight: 0.09, heightWeight: 0.42, foreAftBias: 0.90 },
      ];
    }
    if (rt === 'topsail_schooner' || rt === 'schooner') {
      const list: Array<{
        key: string;
        mesh: THREE.Mesh;
        spareHandle?: THREE.Object3D | null;
        labelFr: string;
        labelEn: string;
        areaWeight: number;
        heightWeight: number;
        foreAftBias: number;
      }> = [
        { key: 'mainSail', mesh: this.mainSail.mesh, spareHandle: this.boomPivot, labelFr: 'Grand-voile', labelEn: 'Mainsail', areaWeight: 0.28, heightWeight: 0.42, foreAftBias: 0.55 },
        { key: 'foreSail', mesh: this.foreSail.mesh, spareHandle: this.foreBoomPivot, labelFr: 'Misaine', labelEn: 'Foresail', areaWeight: 0.22, heightWeight: 0.40, foreAftBias: -0.15 },
        { key: 'mainTopsail', mesh: this.topsail.mesh, spareHandle: this.gaffPivot, labelFr: 'Flèche GV', labelEn: 'Main Topsail', areaWeight: 0.10, heightWeight: 0.88, foreAftBias: 0.55 },
        { key: 'fisherman', mesh: this.fishermanSail.mesh, labelFr: 'Voile d’étai', labelEn: 'Fisherman Staysail', areaWeight: 0.09, heightWeight: 0.80, foreAftBias: 0.15 },
        { key: 'staysail', mesh: this.staysail.mesh, labelFr: 'Trinquette', labelEn: 'Staysail', areaWeight: 0.09, heightWeight: 0.34, foreAftBias: -0.65 },
        { key: 'jib', mesh: this.jib.mesh, labelFr: 'Foc', labelEn: 'Jib', areaWeight: 0.09, heightWeight: 0.40, foreAftBias: -0.85 },
        { key: 'flyingJib', mesh: this.flyingJib.mesh, labelFr: 'Clin-foc', labelEn: 'Flying Jib', areaWeight: 0.06, heightWeight: 0.62, foreAftBias: -1.0 },
      ];
      if (rt === 'topsail_schooner') {
        list.push({
          key: 'foreSquareTopsail',
          mesh: this.foreSquareTopsail.mesh,
          spareHandle: this.foreUpperYardPivot,
          labelFr: 'Hunier carré',
          labelEn: 'Square Fore-Topsail',
          areaWeight: 0.11,
          heightWeight: 0.85,
          foreAftBias: -0.25,
        });
      } else {
        list.push({
          key: 'foreTopsail',
          mesh: this.foreTopsail.mesh,
          spareHandle: this.foreGaffPivot,
          labelFr: 'Flèche de misaine',
          labelEn: 'Fore Topsail',
          areaWeight: 0.08,
          heightWeight: 0.85,
          foreAftBias: -0.18,
        });
      }
      return list;
    }
    // Single-masted gaff cutters (Tally Ho, Jolie Brise) & Fife 15m JI (Tuiga, The Lady Anne, Pen Duick)
    return [
      { key: 'mainSail', mesh: this.mainSail.mesh, spareHandle: this.boomPivot, labelFr: 'Grand-voile', labelEn: 'Mainsail', areaWeight: 0.44, heightWeight: 0.44, foreAftBias: 0.35 },
      { key: 'mainTopsail', mesh: this.topsail.mesh, spareHandle: this.gaffPivot, labelFr: 'Flèche', labelEn: 'Topsail', areaWeight: 0.14, heightWeight: 0.90, foreAftBias: 0.30 },
      { key: 'staysail', mesh: this.staysail.mesh, labelFr: 'Trinquette', labelEn: 'Staysail', areaWeight: 0.15, heightWeight: 0.34, foreAftBias: -0.60 },
      { key: 'jib', mesh: this.jib.mesh, labelFr: 'Foc', labelEn: 'Jib', areaWeight: 0.16, heightWeight: 0.42, foreAftBias: -0.85 },
      { key: 'flyingJib', mesh: this.flyingJib.mesh, labelFr: 'Clin-foc', labelEn: 'Flying Jib', areaWeight: 0.11, heightWeight: 0.65, foreAftBias: -1.0 },
    ];
  }

  private resolveSailHoist(key: string, defaultHoist: number, dt: number): number {
    this.sailLastDefault.set(key, defaultHoist);
    if (!this.sailOverrides.has(key)) {
      this.sailActual.set(key, defaultHoist);
      return defaultHoist;
    }
    const target = this.sailOverrides.get(key)!;
    const prev = this.sailActual.get(key) ?? defaultHoist;
    const step = Math.min(1, dt * 0.65);
    const next = prev < target ? Math.min(target, prev + step) : Math.max(target, prev - step);
    this.sailActual.set(key, next);
    return next;
  }

  public clearSailOverrides(): void {
    this.sailOverrides.clear();
    this.sailActual.clear();
    this.setHoveredSail(null);
  }

  public hasSailOverrides(): boolean {
    return this.sailOverrides.size > 0;
  }

  public getInteractiveSailTargets(): THREE.Object3D[] {
    if (!this.supportsIndividualSails()) return [];
    const targets: THREE.Object3D[] = [];
    for (const def of this.getInteractiveSailDefs()) {
      def.mesh.userData.sailKey = def.key;
      if (def.mesh.visible) {
        // Sails deform dynamically every frame, so keep bounding volumes fresh for exact raycast picking!
        def.mesh.geometry.computeBoundingSphere();
        def.mesh.geometry.computeBoundingBox();
        targets.push(def.mesh);
      }
      if (def.spareHandle) {
        def.spareHandle.traverse((child) => {
          child.userData.sailKey = def.key;
        });
        targets.push(def.spareHandle);
      }
    }
    if (this.boatId === 'duyfken') {
      for (const lid of this.duyfGunLids) {
        lid.obj.traverse((child) => {
          child.userData.sailKey = 'duyf_cannons';
        });
        targets.push(lid.obj);
      }
      for (const g of this.duyfGuns) {
        g.obj.traverse((child) => {
          child.userData.sailKey = 'duyf_cannons';
        });
        targets.push(g.obj);
      }
    }
    return targets;
  }

  public getSailKeyFromObject(obj: THREE.Object3D | null): string | null {
    let cur: THREE.Object3D | null = obj;
    while (cur) {
      if (typeof cur.userData?.sailKey === 'string') {
        return cur.userData.sailKey;
      }
      cur = cur.parent;
    }
    return null;
  }

  public getSailInfo(key: string): InteractiveSailInfo | null {
    if (key === 'duyf_cannons' && this.boatId === 'duyfken') {
      return {
        key: 'duyf_cannons',
        labelFr: 'Canons (sabords)',
        labelEn: 'Cannons (gunports)',
        hoist: this.duyfCannonDeployFrac,
        targetHoist: this.duyfCannonsDeployed ? 1 : 0,
        overridden: false,
        areaWeight: 0,
        heightWeight: 0,
        foreAftBias: 0,
      };
    }
    const def = this.getInteractiveSailDefs().find((d) => d.key === key);
    if (!def) return null;
    const defVal = this.sailLastDefault.get(key) ?? 1;
    const hoist = this.sailActual.get(key) ?? defVal;
    const targetHoist = this.sailOverrides.has(key) ? this.sailOverrides.get(key)! : defVal;
    return {
      key: def.key,
      labelFr: def.labelFr,
      labelEn: def.labelEn,
      hoist,
      targetHoist,
      overridden: this.sailOverrides.has(key),
      areaWeight: def.areaWeight,
      heightWeight: def.heightWeight,
      foreAftBias: def.foreAftBias,
    };
  }

  public getAllInteractiveSails(): InteractiveSailInfo[] {
    return this.getInteractiveSailDefs().map((def) => {
      const defVal = this.sailLastDefault.get(def.key) ?? 1;
      const hoist = this.sailActual.get(def.key) ?? defVal;
      const targetHoist = this.sailOverrides.has(def.key) ? this.sailOverrides.get(def.key)! : defVal;
      return {
        key: def.key,
        labelFr: def.labelFr,
        labelEn: def.labelEn,
        hoist,
        targetHoist,
        overridden: this.sailOverrides.has(def.key),
        areaWeight: def.areaWeight,
        heightWeight: def.heightWeight,
        foreAftBias: def.foreAftBias,
      };
    });
  }

  public toggleSail(key: string): InteractiveSailInfo | null {
    if (key === 'duyf_cannons' && this.boatId === 'duyfken') {
      this.duyfCannonsDeployed = !this.duyfCannonsDeployed;
      return this.getSailInfo('duyf_cannons');
    }
    if (!this.supportsIndividualSails()) return null;
    const defs = this.getInteractiveSailDefs();
    const found = defs.find((d) => d.key === key);
    if (!found) return null;

    if (this.sailOverrides.size === 0) {
      for (const d of defs) {
        const cur = this.sailActual.get(d.key) ?? this.sailLastDefault.get(d.key) ?? 0;
        this.sailOverrides.set(d.key, cur > 0.35 ? 1 : 0);
        this.sailActual.set(d.key, cur);
      }
    }

    const curTarget = this.sailOverrides.get(key) ?? 0;
    const nextTarget = curTarget > 0.5 ? 0 : 1;
    this.sailOverrides.set(key, nextTarget);

    // Authentic gaff-rig coupling: a gaff topsail ("flèche") cannot fly without its gaff sail hoisted!
    if (key === 'mainSail' && nextTarget === 0 && this.sailOverrides.has('mainTopsail')) {
      this.sailOverrides.set('mainTopsail', 0);
    } else if (key === 'mainTopsail' && nextTarget === 1 && this.sailOverrides.has('mainSail')) {
      this.sailOverrides.set('mainSail', 1);
    } else if (key === 'foreSail' && nextTarget === 0 && this.sailOverrides.has('foreTopsail')) {
      this.sailOverrides.set('foreTopsail', 0);
    } else if (key === 'foreTopsail' && nextTarget === 1 && this.sailOverrides.has('foreSail')) {
      this.sailOverrides.set('foreSail', 1);
    }

    return this.getSailInfo(key);
  }

  public setHoveredSail(key: string | null): void {
    if (this.hoveredSailKey === key) return;
    if (this.hoveredSailMesh && this.hoveredSailOrigMat) {
      this.hoveredSailMesh.material = this.hoveredSailOrigMat;
      this.hoveredSailMesh = null;
      this.hoveredSailOrigMat = null;
    }
    this.hoveredSailKey = key;
    if (!key) return;
    const def = this.getInteractiveSailDefs().find((d) => d.key === key);
    if (!def || !def.mesh.visible) return;
    const origMat = def.mesh.material;
    if (origMat instanceof THREE.MeshStandardMaterial) {
      if (!this.hoverSailMat) {
        const cloned = origMat.clone();
        cloned.emissive = new THREE.Color(0x5a4214);
        cloned.emissiveIntensity = 0.55;
        this.hoverSailMat = cloned;
      } else {
        this.hoverSailMat.color.copy(origMat.color);
        this.hoverSailMat.map = origMat.map;
      }
      this.hoveredSailOrigMat = origMat;
      def.mesh.material = this.hoverSailMat;
      this.hoveredSailMesh = def.mesh;
    }
  }

  public getCustomSailPhysics(): CustomSailPhysics {
    if (!this.supportsIndividualSails() || this.sailOverrides.size === 0) {
      return { active: false, canvasFactor: 1, ceHeightFactor: 0.6, balanceBias: 0, hoistedCount: 0, totalCount: 0 };
    }
    const defs = this.getInteractiveSailDefs();
    let totalWeight = 0;
    let hoistedWeight = 0;
    let weightedHeight = 0;
    let weightedBias = 0;
    let hoistedCount = 0;
    for (const d of defs) {
      totalWeight += d.areaWeight;
      const h = this.sailActual.get(d.key) ?? 0;
      if (h > 0.15) hoistedCount++;
      const contrib = d.areaWeight * h;
      hoistedWeight += contrib;
      weightedHeight += contrib * d.heightWeight;
      weightedBias += contrib * d.foreAftBias;
    }
    const canvasFactor = totalWeight > 0 ? hoistedWeight / totalWeight : 0;
    const ceHeightFactor = hoistedWeight > 0.01 ? weightedHeight / hoistedWeight : 0.25;
    const balanceBias = hoistedWeight > 0.01 ? weightedBias / hoistedWeight : 0;
    return {
      active: true,
      canvasFactor,
      ceHeightFactor,
      balanceBias,
      hoistedCount,
      totalCount: defs.length,
    };
  }
}
