import {
  FASTNET_ROCK_POS,
} from '../world/mapConfig';
import {
  MapId,
  MooringZone,
  StartLocation,
  getActiveMapConfig,
  getActiveMapId,
  getOceanSampleDepth,
  getShelterFactor,
  getTerrainHeight,
} from '../world/terrainData';
import { sampleOcean } from '../world/ocean';
import { localizeObstacleLabel, tr } from '../i18n';
import { BoatId, getBoatSpec } from '../boat/boatCatalog';
import { computeFleetWindShadow } from './windShadow';

export type AnchorState = 'STOWED' | 'DROPPING' | 'ANCHORED' | 'RAISING' | 'MOORED';

export interface CustomSailPhysics {
  active: boolean;
  canvasFactor: number;     // 0..1.15 weighted hoisted sail area
  ceHeightFactor: number;   // 0..1 normalized center-of-effort height
  balanceBias: number;      // -1 (bow-heavy / pays off) .. +1 (stern-heavy / rounds up)
  hoistedCount: number;
  totalCount: number;
}

export interface SimInput {
  steerAbsNormX: number | null; // -1 (left screen edge) .. +1 (right screen edge)
  steerKeyDir: number;          // -1..+1 optional fallback
  centerTiller: boolean;
  sheetDir: number;             // -1 (ArrowLeft) .. +1 (ArrowRight)
  hoistDir: number;             // -1 (ArrowDown) .. +1 (ArrowUp)
  customSails?: CustomSailPhysics;
}

export interface SavedSession {
  mapId?: MapId;
  x: number;
  z: number;
  heading: number;
  sailHoist: number;
  mainSheet: number;
  anchorState: AnchorState;
  anchorX: number;
  anchorZ: number;
  anchorChainLen: number;
  motorOn: boolean;
  baseWindSpeedKts: number;
  baseWindDirDeg: number;
  gustiness: number;
  realisticTiller: boolean;
  weatherPresetId?: string;
  timeOfDayHours?: number;
  cloudCover?: number;
  savedAt: number;
}

export interface SailingState {
  x: number;
  z: number;
  heading: number;     // rad (0 = North, +PI/2 = East)
  vx: number;
  vz: number;
  yawRate: number;
  speedForwardMs: number;
  speedLeewayMs: number;
  speedKts: number;

  yHeave: number;
  heel: number;        // rad (+ = leans to starboard)
  pitch: number;       // rad (+ = bow lifts)

  tillerTarget: number;
  tillerAngle: number; // (+ = tiller port / rudder stbd / turns RIGHT forward)
  autopilotOn: boolean;
  autopilotHeadingRad: number;
  mainSheet: number;
  sheetRate: number;
  boomAngle: number;
  headsailSide: number;
  headsailTrim: number;
  sailHoist: number;
  sailConfigLabel: string;
  spinnakerTarget: number;
  spinnakerHoist: number;
  spinnakerPoleSide: number;

  baseWindSpeedKts: number;
  baseWindDirDeg: number;
  gustiness: number;
  ambientTrueWindSpeedKts: number;
  trueWindSpeedKts: number;
  trueWindDirRad: number;
  windShadowFactor: number;
  windShadowTurbulence: number;
  apparentWindSpeedKts: number;
  apparentWindAngleRad: number;
  tack: 'STARBOARD' | 'PORT';
  luffFactor: number;
  windPressure: number;
  waveImpact: number;

  motorOn: boolean;
  motorGear: -1 | 0 | 1;
  motorPower: number; // 0.15..1.0 user throttle setting
  motorThrottle: number;
  anchorState: AnchorState;
  anchorDeployed: number;
  anchorX: number;
  anchorZ: number;
  anchorChainLen: number;
  depthUnderKeel: number;
  shelter: number;

  realisticTiller: boolean;
  groundingWarning: number;
  statusToast: string | null;
  statusToastTimer: number;

  fastnetDistNm: number;
  fastnetBearingDeg: number;
  fastnetRoundingState: 'IDLE' | 'TRACKING' | 'ROUNDED';
  fastnetSweepDeg: number;
  fastnetTimerSec: number;
  fastnetBestTimeSec: number | null;
}

function wrapAngle(a: number): number {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/**
 * Thin cambered classic gaff-rig + headsail slot aerodynamic polar (CL, CD)
 * as a function of real angle of attack alpha = absAwa - |boomAngle| (radians).
 *
 * - Peak attached-flow lift right at the luffing edge: alpha ≈ 18°–22°
 * - Rapid lift collapse & luffing below ~16° (immediate visual/audio feedback)
 * - Realistic flow separation (stall / décrochage) above ~23°–48°:
 *   CL collapses sharply while separation drag CD spikes (heeling/braking wall!)
 */
export function computeSailAeroCoeffs(alphaRad: number): { cl: number; cd: number } {
  const deg = (alphaRad * 180) / Math.PI;
  const attachL =
    deg < 19.0
      ? smoothstep(4.0, 18.0, deg)
      : 1.0 - smoothstep(23.0, 48.0, deg);
  const clAttached = 1.56 * attachL;

  const sepWeight = smoothstep(22.0, 48.0, deg);
  const clSeparated = 0.78 * Math.sin(2.0 * alphaRad) * sepWeight;
  const cl = clAttached + clSeparated;

  const sinA = Math.sin(alphaRad);
  // When sheeted tight on a dead run (alpha > ~105°), sail is nearly edge-on to wind from behind
  const edgeOnScale = alphaRad > 1.8 ? 0.35 + 0.65 * Math.max(0, sinA) : 1.0;
  const cdAttached = (0.13 + 0.08 * attachL) * edgeOnScale;
  const cdStall = 1.24 * sinA * sinA * smoothstep(20.0, 46.0, deg);
  const cdLuff = 0.09 * (1.0 - smoothstep(4.0, 15.0, deg));
  const cd = cdAttached + cdStall + cdLuff;
  return { cl, cd };
}

const HULL_CIRCLES: readonly { offset: number; radius: number }[] = [
  { offset: -5.9, radius: 1.38 },
  { offset: -3.0, radius: 1.86 },
  { offset: 0.2, radius: 2.00 },
  { offset: 3.3, radius: 1.72 },
  { offset: 5.9, radius: 1.15 },
];

interface CollisionHit {
  nx: number;
  nz: number;
  pen: number;
}

function collideCircleAABB(
  cx: number,
  cz: number,
  r: number,
  minX: number,
  maxX: number,
  minZ: number,
  maxZ: number
): CollisionHit | null {
  const qx = Math.max(minX, Math.min(maxX, cx));
  const qz = Math.max(minZ, Math.min(maxZ, cz));
  const dx = cx - qx;
  const dz = cz - qz;
  const distSq = dx * dx + dz * dz;

  if (distSq > 1e-8) {
    if (distSq >= r * r) return null;
    const dist = Math.sqrt(distSq);
    return { nx: dx / dist, nz: dz / dist, pen: r - dist };
  }

  // Center lies inside the AABB: push out toward the nearest face (never snap across)
  const dLeft = cx - minX;
  const dRight = maxX - cx;
  const dTop = cz - minZ;
  const dBot = maxZ - cz;
  const minD = Math.min(dLeft, dRight, dTop, dBot);

  if (minD === dLeft) return { nx: -1, nz: 0, pen: r + dLeft };
  if (minD === dRight) return { nx: 1, nz: 0, pen: r + dRight };
  if (minD === dTop) return { nx: 0, nz: -1, pen: r + dTop };
  return { nx: 0, nz: 1, pen: r + dBot };
}

function collideCircleCapsule(
  cx: number,
  cz: number,
  r: number,
  ax: number,
  az: number,
  bx: number,
  bz: number,
  capRadius: number
): CollisionHit | null {
  const abx = bx - ax;
  const abz = bz - az;
  const abLenSq = abx * abx + abz * abz;
  let t = 0;
  if (abLenSq > 1e-8) {
    t = Math.max(0, Math.min(1, ((cx - ax) * abx + (cz - az) * abz) / abLenSq));
  }
  const qx = ax + abx * t;
  const qz = az + abz * t;
  const dx = cx - qx;
  const dz = cz - qz;
  const minDist = r + capRadius;
  const distSq = dx * dx + dz * dz;
  if (distSq >= minDist * minDist) return null;

  const dist = Math.sqrt(distSq);
  if (dist < 1e-5) {
    return { nx: 0, nz: 1, pen: minDist };
  }
  return { nx: dx / dist, nz: dz / dist, pen: minDist - dist };
}

export interface RemoteCollisionBoat {
  id: string;
  name: string;
  boatId?: BoatId;
  x: number;
  z: number;
  vx: number;
  vz: number;
  heading: number;
  sailHoist?: number;
  spinnakerHoist?: number;
  heel?: number;
}

export class SailingPhysics {
  public state!: SailingState;
  private boatId: BoatId = 'tally-ho';
  private remoteBoats: RemoteCollisionBoat[] = [];
  private collisionToastCooldown = 0;
  private overpowerToastCooldown = 0;
  private spiWarningCooldown = 0;
  private autopilotIntegral = 0;
  private pitchRate = 0;
  private heaveVel = 0;
  private lastFastnetAngle: number | null = null;
  private shadowSpeedFactor = 1.0;
  private shadowDirShiftRad = 0.0;
  private shadowTurbulence = 0.0;

  public setBoatProfile(boatId: BoatId) {
    this.boatId = boatId;
  }

  public setRemoteBoats(boats: RemoteCollisionBoat[]) {
    this.remoteBoats = boats;
  }

  constructor() {
    this.reset(true);
  }

  private resetFastnetTracker(x: number, z: number) {
    this.lastFastnetAngle = null;
    if (!this.state) return;
    const dx = FASTNET_ROCK_POS.x - x;
    const dz = FASTNET_ROCK_POS.z - z;
    this.state.fastnetDistNm = Math.hypot(dx, dz) / 1852;
    this.state.fastnetBearingDeg = ((Math.atan2(dx, -dz) * 180) / Math.PI + 360) % 360;
    this.state.fastnetRoundingState = 'IDLE';
    this.state.fastnetSweepDeg = 0;
    this.state.fastnetTimerSec = 0;
  }

  public reset(realisticTiller?: boolean) {
    const keepTillerMode = realisticTiller ?? this.state?.realisticTiller ?? true;
    const keepWindSpd = this.state?.baseWindSpeedKts ?? 15;
    const keepWindDir = this.state?.baseWindDirDeg ?? 245;
    const keepGust = this.state?.gustiness ?? 0.18;

    const cfg = getActiveMapConfig();
    const defaultLoc = cfg.startLocations.find((l) => l.id === cfg.defaultStartId) ?? cfg.startLocations[0];
    const isUnderway = defaultLoc.anchorMode === 'UNDERWAY';
    const isMoored = defaultLoc.anchorMode === 'MOORED';
    const isAnchored = defaultLoc.anchorMode === 'ANCHORED';
    this.state = {
      x: defaultLoc.x,
      z: defaultLoc.z,
      heading: defaultLoc.heading,
      vx: isUnderway ? 1.8 * Math.sin(defaultLoc.heading) : 0,
      vz: isUnderway ? -1.8 * Math.cos(defaultLoc.heading) : 0,
      yawRate: 0,
      speedForwardMs: isUnderway ? 1.8 : 0,
      speedLeewayMs: 0,
      speedKts: isUnderway ? 3.5 : 0,

      yHeave: 0,
      heel: 0.08,
      pitch: 0,

      tillerTarget: 0,
      tillerAngle: 0,
      autopilotOn: false,
      autopilotHeadingRad: 0,
      mainSheet: 0.24,
      sheetRate: 0,
      boomAngle: -0.26,
      headsailSide: -1,
      headsailTrim: 0.22,
      sailHoist: defaultLoc.sailHoist,
      sailConfigLabel: tr('Toute toile (+ Flèche & Clin-foc)', 'Full Rig (+ Topsail & Flying Jib)'),
      spinnakerTarget: 0,
      spinnakerHoist: 0,
      spinnakerPoleSide: 1,

      baseWindSpeedKts: keepWindSpd,
      baseWindDirDeg: keepWindDir,
      gustiness: keepGust,
      ambientTrueWindSpeedKts: keepWindSpd,
      trueWindSpeedKts: keepWindSpd,
      trueWindDirRad: (keepWindDir * Math.PI) / 180,
      windShadowFactor: 0,
      windShadowTurbulence: 0,
      apparentWindSpeedKts: keepWindSpd + 1,
      apparentWindAngleRad: -0.95,
      tack: 'PORT',
      luffFactor: 0,
      windPressure: 0.65,
      waveImpact: 0,

      motorOn: false,
      motorGear: 0,
      motorPower: 0.75,
      motorThrottle: 0,
      anchorState: isMoored ? 'MOORED' : isAnchored ? 'ANCHORED' : 'STOWED',
      anchorDeployed: isAnchored ? 1 : 0,
      anchorX: 0,
      anchorZ: 0,
      anchorChainLen: 0,
      depthUnderKeel: 22,
      shelter: 0.9,

      realisticTiller: keepTillerMode,
      groundingWarning: 0,
      statusToast: null,
      statusToastTimer: 0,

      fastnetDistNm: 0,
      fastnetBearingDeg: 0,
      fastnetRoundingState: 'IDLE',
      fastnetSweepDeg: 0,
      fastnetTimerSec: 0,
      fastnetBestTimeSec: this.state?.fastnetBestTimeSec ?? null,
    };
    this.pitchRate = 0;
    this.heaveVel = 0;
    this.shadowSpeedFactor = 1.0;
    this.shadowDirShiftRad = 0.0;
    this.shadowTurbulence = 0.0;
    this.resetFastnetTracker(defaultLoc.x, defaultLoc.z);
  }

  public applyStartLocation(loc: StartLocation) {
    const s = this.state;
    const windDirRad = (s.baseWindDirDeg * Math.PI) / 180;
    s.x = loc.x;
    s.z = loc.z;
    s.vx = 0;
    s.vz = 0;
    s.yawRate = 0;
    s.speedForwardMs = 0;
    s.speedLeewayMs = 0;
    s.speedKts = 0;
    s.tillerTarget = 0;
    s.tillerAngle = 0;
    s.autopilotOn = false;
    this.autopilotIntegral = 0;
    s.motorOn = false;
    s.motorGear = 0;
    s.motorThrottle = 0;
    s.sailHoist = loc.sailHoist;
    s.spinnakerTarget = 0;
    s.spinnakerHoist = 0;
    this.pitchRate = 0;
    this.heaveVel = 0;
    this.shadowSpeedFactor = 1.0;
    this.shadowDirShiftRad = 0.0;
    this.shadowTurbulence = 0.0;
    this.resetFastnetTracker(loc.x, loc.z);

    const locName = tr(loc.name, loc.nameEn);
    if (loc.anchorMode === 'MOORED') {
      s.heading = loc.heading;
      s.anchorState = 'MOORED';
      s.anchorDeployed = 0;
      s.mainSheet = 0.20;
      this.showToast(tr(`Amarré à ${locName} (Ctrl+A pour larguer les amarres)`, `Moored at ${locName} (Ctrl+A to cast off)`));
    } else if (loc.anchorMode === 'ANCHORED') {
      // Orient boat naturally head-to-wind at anchor!
      s.heading = wrapAngle(windDirRad);
      const fwdX = Math.sin(s.heading);
      const fwdZ = -Math.cos(s.heading);
      const depth = Math.max(4, -getTerrainHeight(s.x, s.z));
      s.anchorX = s.x + fwdX * 14.0;
      s.anchorZ = s.z + fwdZ * 14.0;
      s.anchorChainLen = Math.max(18, depth * 2.8);
      s.anchorState = 'ANCHORED';
      s.anchorDeployed = 1;
      s.mainSheet = 0.25;
      this.showToast(tr(`Mouillé à ${locName} par ${depth.toFixed(1)} m de fond (Ctrl+A pour relever)`, `Anchored at ${locName} in ${depth.toFixed(1)} m (Ctrl+A to weigh anchor)`));
    } else {
      s.heading = loc.heading;
      s.vx = 1.8 * Math.sin(loc.heading);
      s.vz = -1.8 * Math.cos(loc.heading);
      s.speedForwardMs = 1.8;
      s.speedKts = 3.5;
      s.anchorState = 'STOWED';
      s.anchorDeployed = 0;
      const initRelWind = wrapAngle(windDirRad - loc.heading);
      const initAwa = Math.abs(initRelWind);
      s.mainSheet = Math.max(0.08, Math.min(0.88, (initAwa - 0.34) / 1.25));
      s.headsailTrim = s.mainSheet;
      const initLee = initRelWind >= 0 ? -1 : 1;
      const initMaxBoom = 0.14 + s.mainSheet * 1.20;
      s.boomAngle = initLee * Math.min(initMaxBoom, Math.max(0.08, initAwa - 0.10));
      this.showToast(tr(`Appareillage depuis ${locName}`, `Underway from ${locName}`));
    }
  }

  public applyCustomPosition(x: number, z: number) {
    const s = this.state;
    const h = getTerrainHeight(x, z);
    const depth = -h;
    s.x = x;
    s.z = z;
    s.vx = 0;
    s.vz = 0;
    s.yawRate = 0;
    s.tillerTarget = 0;
    s.tillerAngle = 0;
    s.autopilotOn = false;
    this.autopilotIntegral = 0;
    s.motorOn = false;
    s.motorGear = 0;
    s.motorThrottle = 0;
    this.pitchRate = 0;
    this.heaveVel = 0;
    this.shadowSpeedFactor = 1.0;
    this.shadowDirShiftRad = 0.0;
    this.shadowTurbulence = 0.0;
    this.resetFastnetTracker(x, z);
    if (depth < 24) {
      s.sailHoist = 0;
      s.heading = wrapAngle((s.baseWindDirDeg * Math.PI) / 180);
      const fwdX = Math.sin(s.heading);
      const fwdZ = -Math.cos(s.heading);
      s.anchorX = x + fwdX * 14.0;
      s.anchorZ = z + fwdZ * 14.0;
      s.anchorChainLen = Math.max(18, depth * 2.8);
      s.anchorState = 'ANCHORED';
      s.anchorDeployed = 1;
      this.showToast(tr(`Positionné au mouillage (${depth.toFixed(1)} m de fond)`, `Positioned at anchor (${depth.toFixed(1)} m depth)`));
    } else {
      s.sailHoist = Math.max(s.sailHoist, 1.0);
      // Preserve current heading / point of sail when relocating on the chart in open water
      s.vx = 1.6 * Math.sin(s.heading);
      s.vz = -1.6 * Math.cos(s.heading);
      s.anchorState = 'STOWED';
      s.anchorDeployed = 0;
      this.showToast(tr('Appareillage depuis votre position sur la carte !', 'Underway from selected chart position!'));
    }
  }

  public exportSaveData(weatherPresetId?: string): SavedSession {
    const s = this.state;
    return {
      mapId: getActiveMapId(),
      x: s.x,
      z: s.z,
      heading: s.heading,
      sailHoist: s.sailHoist,
      mainSheet: s.mainSheet,
      anchorState: s.anchorState,
      anchorX: s.anchorX,
      anchorZ: s.anchorZ,
      anchorChainLen: s.anchorChainLen,
      motorOn: s.motorOn,
      baseWindSpeedKts: s.baseWindSpeedKts,
      baseWindDirDeg: s.baseWindDirDeg,
      gustiness: s.gustiness,
      realisticTiller: s.realisticTiller,
      weatherPresetId,
      savedAt: Date.now(),
    };
  }

  public importSaveData(data: SavedSession) {
    const s = this.state;
    s.x = data.x;
    s.z = data.z;
    s.heading = data.heading;
    s.vx = 0;
    s.vz = 0;
    s.yawRate = 0;
    s.sailHoist = data.sailHoist;
    s.mainSheet = data.mainSheet;
    s.anchorState = data.anchorState;
    s.anchorDeployed = data.anchorState === 'ANCHORED' ? 1 : 0;
    s.anchorX = data.anchorX;
    s.anchorZ = data.anchorZ;
    s.anchorChainLen = data.anchorChainLen;
    s.motorOn = data.motorOn;
    s.motorGear = data.motorOn ? 1 : 0;
    s.motorThrottle = data.motorOn ? 1 : 0;
    s.baseWindSpeedKts = data.baseWindSpeedKts;
    s.baseWindDirDeg = data.baseWindDirDeg;
    s.gustiness = data.gustiness;
    s.realisticTiller = data.realisticTiller;
    this.pitchRate = 0;
    this.heaveVel = 0;
    this.shadowSpeedFactor = 1.0;
    this.shadowDirShiftRad = 0.0;
    this.shadowTurbulence = 0.0;
    this.showToast(tr('Session précédente restaurée.', 'Previous voyage restored.'));
  }

  public showToast(msg: string, duration = 3.2) {
    this.state.statusToast = msg;
    this.state.statusToastTimer = duration;
  }

  private findMooringZone(x: number, z: number): MooringZone | null {
    for (const mz of getActiveMapConfig().mooringZones) {
      if (x >= mz.minX && x <= mz.maxX && z >= mz.minZ && z <= mz.maxZ) {
        return mz;
      }
    }
    return null;
  }

  public dropAnchor() {
    const s = this.state;
    if (s.anchorState === 'MOORED') {
      this.showToast(tr('Déjà amarré au ponton (Ctrl+A pour larguer les amarres).', 'Already moored to pontoon (Ctrl+A to cast off).'));
      return;
    }
    const zone = this.findMooringZone(s.x, s.z);
    if (zone && s.speedKts < 2.8) {
      s.anchorState = 'MOORED';
      s.anchorDeployed = 0;
      s.vx = 0;
      s.vz = 0;
      s.yawRate = 0;
      const zName = zone.name === 'Port de Kerrera' ? tr('Port de Kerrera', 'Kerrera Harbour') : zone.name;
      this.showToast(tr(`Amarré au ponton — ${zName} (Ctrl+A pour larguer les amarres).`, `Moored at pontoon — ${zName} (Ctrl+A to cast off).`));
      return;
    }

    const terrainH = getTerrainHeight(s.x, s.z);
    const depth = -terrainH;
    if (s.anchorState === 'ANCHORED' || s.anchorState === 'DROPPING') {
      this.showToast(tr('L’ancre est déjà mouillée (Ctrl+A pour relever).', 'Anchor is already down (Ctrl+A to weigh anchor).'));
      return;
    }
    if (depth > 28) {
      this.showToast(tr(`Fonds trop profonds (${depth.toFixed(1)} m > 28 m) — approchez d’une crique !`, `Too deep to anchor (${depth.toFixed(1)} m > 28 m) — stand closer to shore!`));
      return;
    }
    if (depth < 2.3) {
      this.showToast(tr('Hauteur d’eau insuffisante pour mouiller.', 'Insufficient water depth to drop anchor.'));
      return;
    }
    const fwdX = Math.sin(s.heading);
    const fwdZ = -Math.cos(s.heading);
    s.anchorX = s.x + fwdX * 9.0;
    s.anchorZ = s.z + fwdZ * 9.0;
    s.anchorChainLen = Math.max(18, depth * 2.8);
    s.anchorState = 'DROPPING';
    this.showToast(tr(`Mouillage de l’ancre par ${depth.toFixed(1)} m de fond…`, `Dropping anchor in ${depth.toFixed(1)} m of water…`));
  }

  public raiseAnchor() {
    const s = this.state;
    if (s.anchorState === 'MOORED') {
      s.anchorState = 'STOWED';
      const zone = this.findMooringZone(s.x, s.z);
      if (zone) {
        s.vx += zone.pushX;
        s.vz += zone.pushZ;
      } else {
        s.vz += 0.25;
      }
      this.showToast(tr('Amarres larguées — vous décollez du ponton !', 'Lines cast off — clearing the pontoon!'));
      return;
    }
    if (s.anchorState === 'STOWED' || s.anchorState === 'RAISING') {
      return;
    }
    s.anchorState = 'RAISING';
    this.showToast(tr('Relevage de l’ancre et de la chaîne…', 'Weighing anchor & chain…'));
  }

  public toggleSpinnaker() {
    const s = this.state;
    if (s.spinnakerTarget > 0.5) {
      s.spinnakerTarget = 0;
      this.showToast(tr('Affalage du spinnaker et du tangon…', 'Dousing spinnaker & pole…'), 2.4);
      return;
    }
    if (s.anchorState === 'MOORED' || s.anchorState === 'ANCHORED') {
      this.showToast(tr('Impossible d’envoyer le spi au mouillage ou au ponton.', 'Cannot set spinnaker while anchored or moored.'), 2.4);
      return;
    }
    if (s.sailHoist < 0.2) {
      this.showToast(tr('Hissez d’abord les voiles (↑) avant d’envoyer le spi.', 'Hoist sails (↑) first before setting spinnaker.'), 2.4);
      return;
    }
    const absAwaDeg = (Math.abs(s.apparentWindAngleRad) * 180) / Math.PI;
    if (absAwaDeg < 58) {
      this.showToast(
        tr('Spinnaker réservé du travers au vent arrière (> 60° du vent).', 'Spinnaker is for reaching & downwind (> 60° off wind).'),
        2.8
      );
      return;
    }
    s.spinnakerTarget = 1;
    s.spinnakerPoleSide = s.apparentWindAngleRad >= 0 ? 1 : -1;
    this.showToast(tr('Envoi du spinnaker & tangon au vent ! (S pour affaler)', 'Hoisting spinnaker & pole to windward! (S to douse)'), 2.6);
  }

  public toggleMotor() {
    const s = this.state;
    s.motorGear = s.motorGear === 1 ? 0 : 1;
    s.motorOn = s.motorGear !== 0;
    this.showToast(
      s.motorGear === 1
        ? tr('Moteur auxiliaire Beta Diesel : EN MARCHE AVANT', 'Beta Diesel Engine: AHEAD')
        : tr('Moteur auxiliaire : ARRÊTÉ', 'Auxiliary Engine: OFF')
    );
  }

  public toggleReverseMotor() {
    const s = this.state;
    s.motorGear = s.motorGear === -1 ? 0 : -1;
    s.motorOn = s.motorGear !== 0;
    this.showToast(
      s.motorGear === -1
        ? tr('Moteur auxiliaire : MARCHE ARRIÈRE (Shift+M)', 'Beta Diesel Engine: ASTERN (Shift+M)')
        : tr('Moteur auxiliaire : ARRÊTÉ', 'Auxiliary Engine: OFF')
    );
  }

  public setMotorGear(gear: -1 | 0 | 1) {
    const s = this.state;
    s.motorGear = gear;
    s.motorOn = gear !== 0;
    this.showToast(
      gear === 1
        ? tr('Moteur auxiliaire Beta Diesel : EN MARCHE AVANT', 'Beta Diesel Engine: AHEAD')
        : gear === -1
          ? tr('Moteur auxiliaire : MARCHE ARRIÈRE', 'Beta Diesel Engine: ASTERN')
          : tr('Moteur auxiliaire : ARRÊTÉ', 'Auxiliary Engine: OFF')
    );
  }

  public setMotorPower(power: number) {
    this.state.motorPower = Math.max(0.15, Math.min(1.0, power));
  }

  public toggleAutopilot() {
    const s = this.state;
    s.autopilotOn = !s.autopilotOn;
    this.autopilotIntegral = 0;
    if (s.autopilotOn) {
      s.autopilotHeadingRad = s.heading;
      const hdgDeg = ((Math.round((s.autopilotHeadingRad * 180) / Math.PI) % 360) + 360) % 360;
      const padded = hdgDeg.toString().padStart(3, '0');
      this.showToast(tr(`Pilote automatique ACTIVÉ — cap ${padded}° (P pour couper)`, `Autopilot ENGAGED — heading ${padded}° (P to disengage)`));
    } else {
      this.showToast(tr('Pilote automatique DÉSACTIVÉ — barre manuelle', 'Autopilot DISENGAGED — manual helm'));
    }
  }

  public stopMotor() {
    const s = this.state;
    if (s.motorGear !== 0 || s.motorOn) {
      s.motorGear = 0;
      s.motorOn = false;
      this.showToast(tr('Moteur auxiliaire : ARRÊTÉ', 'Auxiliary Engine: OFF'));
    }
  }

  public step(dt: number, time: number, input: SimInput) {
    const s = this.state;
    const hDt = Math.min(dt, 0.05);

    if (s.statusToastTimer > 0) {
      s.statusToastTimer -= hDt;
      if (s.statusToastTimer <= 0) {
        s.statusToast = null;
      }
    }
    if (s.groundingWarning > 0) {
      s.groundingWarning = Math.max(0, s.groundingWarning - hDt);
    }
    if (this.collisionToastCooldown > 0) {
      this.collisionToastCooldown = Math.max(0, this.collisionToastCooldown - hDt);
    }
    if (this.overpowerToastCooldown > 0) {
      this.overpowerToastCooldown = Math.max(0, this.overpowerToastCooldown - hDt);
    }
    if (this.spiWarningCooldown > 0) {
      this.spiWarningCooldown = Math.max(0, this.spiWarningCooldown - hDt);
    }

    // 1. Local depth & coastal shelter
    const terrainH = getTerrainHeight(s.x, s.z);
    s.depthUnderKeel = Math.max(0, -terrainH);
    s.shelter = getShelterFactor(s.x, s.z);

    // 2. Natural wind gusts, coastal shelter & fleet aerodynamic wind shadow ("masquage / dirty air")
    const gustWave =
      Math.sin(time * 0.23 + s.x * 0.002) * 0.55 +
      Math.sin(time * 0.51 + s.z * 0.003) * 0.45;
    const shiftDeg = s.gustiness * 9.0 * Math.sin(time * 0.14 + 1.2);
    const localWindAtten = 0.72 + 0.28 * s.shelter;
    const ambientTrueWindKts = Math.max(
      2.0,
      s.baseWindSpeedKts * (1 + s.gustiness * 0.28 * gustWave) * localWindAtten
    );
    const ambientTrueWindDirRad = ((s.baseWindDirDeg + shiftDeg) * Math.PI) / 180;
    s.ambientTrueWindSpeedKts = ambientTrueWindKts;

    const shadowSample = computeFleetWindShadow(
      s.x,
      s.z,
      ambientTrueWindKts * 0.514444,
      ambientTrueWindDirRad,
      time,
      this.remoteBoats
    );
    // Smooth air-transit lag across hull & sailplan (~0.35s entering wake, ~0.48s clearing into clean air)
    const kShadowSpd = shadowSample.speedFactor < this.shadowSpeedFactor ? 3.0 : 2.1;
    const kShadowTurb = shadowSample.turbulence > this.shadowTurbulence ? 3.2 : 1.9;
    this.shadowSpeedFactor += (shadowSample.speedFactor - this.shadowSpeedFactor) * Math.min(1, hDt * kShadowSpd);
    this.shadowDirShiftRad += (shadowSample.dirShiftRad - this.shadowDirShiftRad) * Math.min(1, hDt * 3.2);
    this.shadowTurbulence += (shadowSample.turbulence - this.shadowTurbulence) * Math.min(1, hDt * kShadowTurb);

    s.windShadowFactor = Math.max(0, Math.min(1, 1.0 - this.shadowSpeedFactor));
    s.windShadowTurbulence = Math.max(0, Math.min(1, this.shadowTurbulence));
    s.trueWindSpeedKts = Math.max(1.4, ambientTrueWindKts * this.shadowSpeedFactor);
    s.trueWindDirRad = wrapAngle(ambientTrueWindDirRad + this.shadowDirShiftRad);

    // 3. Apparent wind vector
    const twsMs = s.trueWindSpeedKts * 0.514444;
    const windVelX = -twsMs * Math.sin(s.trueWindDirRad);
    const windVelZ = twsMs * Math.cos(s.trueWindDirRad);

    const appVelX = windVelX - s.vx;
    const appVelZ = windVelZ - s.vz;
    const awsMs = Math.hypot(appVelX, appVelZ);
    s.apparentWindSpeedKts = awsMs / 0.514444;

    const appFromRad = Math.atan2(-appVelX, appVelZ);
    s.apparentWindAngleRad = wrapAngle(appFromRad - s.heading);
    s.tack = s.apparentWindAngleRad >= 0 ? 'STARBOARD' : 'PORT';

    // 4. Heavy tiller / wheel steering (or heading-hold autopilot)
    const boatSpec = getBoatSpec(this.boatId);
    const boatPolars = boatSpec.polars;
    const mass = boatPolars.massKg;
    // Physically scaled hull/sail force ratio (wetted surface & sail area scale ~ mass^0.72; 1.0 for Tally Ho 30t)
    const forceScale = Math.pow(mass / 30000, 0.72);
    const yawInertia = boatPolars.yawInertia;
    const lengthScale = boatPolars.lengthM / 14.5;
    const motionPeriodScale = 1.0 / Math.sqrt(Math.max(0.75, yawInertia));

    if (s.autopilotOn && s.anchorState !== 'MOORED' && s.anchorState !== 'ANCHORED') {
      const err = wrapAngle(s.autopilotHeadingRad - s.heading);
      const flowSign = s.speedForwardMs + s.motorThrottle * 2.2 >= -0.15 ? 1 : -1;
      const apDamp = 1.55 * Math.sqrt(Math.max(0.8, yawInertia));
      this.autopilotIntegral = Math.max(-0.20, Math.min(0.20, this.autopilotIntegral + err * hDt * 0.28));
      s.tillerTarget = Math.max(
        -0.56,
        Math.min(0.56, (err * 1.15 + this.autopilotIntegral - s.yawRate * apDamp) * flowSign)
      );
    } else if (input.centerTiller) {
      s.tillerTarget = 0;
    } else {
      const sign = boatSpec.helmType === 'wheel' ? 1 : s.realisticTiller ? -1 : 1;
      if (input.steerAbsNormX !== null) {
        s.tillerTarget = Math.max(-0.56, Math.min(0.56, input.steerAbsNormX * 0.56 * sign));
      }
      if (input.steerKeyDir !== 0) {
        s.tillerTarget = Math.max(-0.56, Math.min(0.56, s.tillerTarget + input.steerKeyDir * 0.62 * hDt * sign));
      }
    }
    s.tillerAngle += (s.tillerTarget - s.tillerAngle) * Math.min(1, hDt * boatPolars.helmRate);

    // 5. Sail Hoist (ArrowUp / ArrowDown)
    if (input.hoistDir !== 0) {
      s.sailHoist = Math.max(0, Math.min(1, s.sailHoist + input.hoistDir * 0.28 * hDt));
    }

    // 6. Tack-dependent Mainsheet + Winch Rate tracking
    const prevSheet = s.mainSheet;
    if (input.sheetDir !== 0) {
      const haulSign = s.tack === 'STARBOARD' ? -1 : 1;
      s.mainSheet = Math.max(0.0, Math.min(1.0, s.mainSheet + input.sheetDir * haulSign * 0.42 * hDt));
    }
    const instantRate = (s.mainSheet - prevSheet) / Math.max(0.001, hDt);
    s.sheetRate += (instantRate - s.sheetRate) * Math.min(1, hDt * 12.0);

    const targetHeadsailTrim = s.mainSheet;
    s.headsailTrim += (targetHeadsailTrim - s.headsailTrim) * Math.min(1, hDt * 4.5);

    const maxSheetAngle = 0.14 + s.mainSheet * 1.08; // ~8° hauled tight -> ~70° eased downwind (resting & creasing on shrouds/spreaders!)
    const absAwa = Math.abs(s.apparentWindAngleRad);
    const leewardSign = s.apparentWindAngleRad >= 0 ? -1 : 1;
    const naturalAngle = Math.min(maxSheetAngle, Math.max(0.08, absAwa - 0.10));
    const targetBoom = leewardSign * naturalAngle;
    s.boomAngle += (targetBoom - s.boomAngle) * Math.min(1, hDt * 4.6);

    const targetHeadsailSide = leewardSign;
    s.headsailSide += (targetHeadsailSide - s.headsailSide) * Math.min(1, hDt * 4.2);

    // 7. Aerodynamic Sail Forces + Bare-Poles Hull/Rigging Windage ("fardage")
    let effectiveCanvas: number;
    if (s.sailHoist < 0.03) {
      effectiveCanvas = 0;
      s.sailConfigLabel = tr('À sec de toile', 'Bare Poles');
    } else if (boatSpec.rigType === 'topsail_schooner') {
      const sStage1 = Math.min(1, s.sailHoist / 0.34);
      const sStage2 = Math.max(0, Math.min(1, (s.sailHoist - 0.34) / 0.28));
      const sStage3 = Math.max(0, Math.min(1, (s.sailHoist - 0.60) / 0.22));
      const sStage4 = Math.max(0, Math.min(1, (s.sailHoist - 0.82) / 0.16));
      // Square fore-topsail draws strongest off the wind (beam reach through dead run)
      const sqReachBoost = 1.0 + 0.16 * smoothstep((65 * Math.PI) / 180, (145 * Math.PI) / 180, absAwa) * sStage3;
      effectiveCanvas = (sStage1 * 0.46 + sStage2 * 0.29 + sStage3 * 0.17 + sStage4 * 0.10) * sqReachBoost;
      if (s.sailHoist <= 0.35) {
        s.sailConfigLabel = tr('1 ris + Misaine + Trinquette', '1 Reef + Fore + Staysail');
      } else if (s.sailHoist <= 0.61) {
        s.sailConfigLabel = tr('Misaine + GV + Focs', 'Fore & Main + Headsails');
      } else if (s.sailHoist <= 0.83) {
        s.sailConfigLabel = tr('Toute toile (+ Hunier carré)', 'Full Rig (+ Square Fore-Topsail)');
      } else {
        s.sailConfigLabel = tr('Grand pavois (+ Hunier & Voile d’étai)', 'All Plain Sail (+ Square & Fisherman)');
      }
    } else if (boatSpec.rigType === 'schooner') {
      const sStage1 = Math.min(1, s.sailHoist / 0.34);
      const sStage2 = Math.max(0, Math.min(1, (s.sailHoist - 0.34) / 0.28));
      const sStage3 = Math.max(0, Math.min(1, (s.sailHoist - 0.62) / 0.20));
      const sStage4 = Math.max(0, Math.min(1, (s.sailHoist - 0.90) / 0.10));
      effectiveCanvas = sStage1 * 0.50 + sStage2 * 0.32 + sStage3 * 0.14 + sStage4 * 0.05;
      if (s.sailHoist <= 0.35) {
        s.sailConfigLabel = tr('1 ris + Misaine + Trinquette', '1 Reef + Fore + Staysail');
      } else if (s.sailHoist <= 0.63) {
        s.sailConfigLabel = tr('Misaine + GV + Focs', 'Fore & Main + Headsails');
      } else if (s.sailHoist <= 0.89) {
        s.sailConfigLabel = tr('Toute toile (+ Flèches GV & Misaine)', 'Full Rig (+ Main & Fore Topsails)');
      } else {
        s.sailConfigLabel = tr('Toute toile (+ Flèche GV & Voile d’étai)', 'Full Rig (+ Main Topsail & Fisherman)');
      }
    } else if (boatSpec.rigType === 'frigate_3m') {
      const fStage1 = Math.min(1, s.sailHoist / 0.34);
      const fStage2 = Math.max(0, Math.min(1, (s.sailHoist - 0.34) / 0.34));
      const fStage3 = Math.max(0, Math.min(1, (s.sailHoist - 0.68) / 0.32));
      // Full-rigged square sails draw strongest from beam reach to dead run
      const sqReachBoost = 1.0 + 0.22 * smoothstep((72 * Math.PI) / 180, (150 * Math.PI) / 180, absAwa);
      effectiveCanvas = (fStage1 * 0.44 + fStage2 * 0.36 + fStage3 * 0.20) * sqReachBoost;
      if (s.sailHoist <= 0.36) {
        s.sailConfigLabel = tr('Basses voiles + Focs + Brigantine', 'Courses + Jibs + Spanker');
      } else if (s.sailHoist <= 0.70) {
        s.sailConfigLabel = tr('Basses voiles + Huniers + Étais', 'Courses + Topsails + Staysails');
      } else {
        s.sailConfigLabel = tr('Toute toile (+ Perroquets)', 'All Plain Sail (+ Topgallants)');
      }
    } else if (boatSpec.rigType === 'dutch_jacht') {
      const dStage1 = Math.min(1, s.sailHoist / 0.45);
      const dStage2 = Math.max(0, Math.min(1, (s.sailHoist - 0.45) / 0.55));
      const sqReachBoost = 1.0 + 0.20 * smoothstep((75 * Math.PI) / 180, (155 * Math.PI) / 180, absAwa);
      effectiveCanvas = (dStage1 * 0.56 + dStage2 * 0.44) * sqReachBoost;
      if (s.sailHoist <= 0.48) {
        s.sailConfigLabel = tr('Basses voiles + Civadière + Artimon', 'Courses + Spritsail + Lateen');
      } else {
        s.sailConfigLabel = tr('Toute toile (+ Huniers carrés)', 'Full Rig (+ Square Topsails)');
      }
    } else {
      const stage1 = Math.min(1, s.sailHoist / 0.38);
      const stage2 = Math.max(0, Math.min(1, (s.sailHoist - 0.38) / 0.34));
      const stage3 = Math.max(0, Math.min(1, (s.sailHoist - 0.72) / 0.28));
      effectiveCanvas = stage1 * 0.52 + stage2 * 0.33 + stage3 * 0.15;
      if (s.sailHoist <= 0.40) {
        s.sailConfigLabel = tr('1 ris + Trinquette', '1 Reef + Staysail');
      } else if (s.sailHoist <= 0.74) {
        s.sailConfigLabel = tr('GV haute + Trinquette + Foc', 'Full Main + Staysail + Jib');
      } else {
        s.sailConfigLabel = tr('Toute toile (+ Flèche & Clin-foc)', 'Full Rig (+ Topsail & Flying Jib)');
      }
    }

    // Individual sail override (direct-click sail management on tall ships & schooners)
    const customSails = input.customSails;
    if (customSails?.active) {
      const isSqRig = boatSpec.rigType === 'frigate_3m' || boatSpec.rigType === 'dutch_jacht';
      const sqReachBoost = isSqRig
        ? 1.0 + 0.21 * smoothstep((72 * Math.PI) / 180, (150 * Math.PI) / 180, absAwa)
        : 1.0;
      effectiveCanvas = customSails.canvasFactor * sqReachBoost;
      if (customSails.hoistedCount <= 0) {
        s.sailConfigLabel = tr('À sec de toile', 'Bare Poles');
      } else {
        s.sailConfigLabel = tr(
          `Voilure perso (${customSails.hoistedCount}/${customSails.totalCount})`,
          `Custom Sails (${customSails.hoistedCount}/${customSails.totalCount})`
        );
      }
    }

    // True aerodynamic angle of attack: alpha = apparent wind angle - |boom angle|
    // Peak lift-to-drag sits right off the luffing edge (alpha ≈ 18°–22°).
    // Easing slightly past optimal triggers immediate luffing; over-sheeting causes stall (décrochage):
    // lift collapses sharply while drag, heel, leeway and weather helm spike!
    const alphaRad = Math.max(0.0, absAwa - Math.abs(s.boomAngle));
    const alphaDeg = (alphaRad * 180) / Math.PI;
    const { cl: rawCl, cd: rawCd } = computeSailAeroCoeffs(alphaRad);

    const minPointRad = (boatPolars.minPointingDeg * Math.PI) / 180;
    const stallInnerRad = (Math.max(12, boatPolars.minPointingDeg - 14) * Math.PI) / 180;
    const inIrons = smoothstep(minPointRad, stallInnerRad, absAwa);
    // Turbulent dirty air reduces attached laminar lift and induces subtle sail luffing/shudder
    const dirtyAirLiftMult = 1.0 - s.windShadowTurbulence * 0.16;
    const cl = rawCl * (1.0 - inIrons * 0.88) * dirtyAirLiftMult;
    // Flagging sails head-to-wind stream cleanly like pennants instead of acting like a brake wall
    const cd = rawCd * (1.0 - inIrons * 0.48);

    // Immediate, tactile luffing as soon as angle of attack drops below ~16.5° (never on dead run)
    const reachLuffMask = 1.0 - smoothstep((118 * Math.PI) / 180, (138 * Math.PI) / 180, absAwa);
    const overEasedLuff = smoothstep(16.5, 6.0, alphaDeg) * reachLuffMask;
    const dirtyAirFlutter = s.windShadowTurbulence * 0.22;
    s.luffFactor =
      s.sailHoist > 0.05 ? Math.min(1, Math.max(inIrons * 1.15, overEasedLuff) + dirtyAirFlutter) : 0;

    // Over-sheeted stall intensity (used for extra weather helm when mainsail is choked)
    const stallFactor =
      smoothstep(26.0, 54.0, alphaDeg) * (1.0 - smoothstep((112 * Math.PI) / 180, (142 * Math.PI) / 180, absAwa));

    // Project aerodynamic Lift (perp to AWA) & Drag (parallel to AWA) onto Forward & Lateral boat axes
    const sinAwa = Math.sin(absAwa);
    const cosAwa = Math.cos(absAwa);
    const cDrive = cl * sinAwa - cd * cosAwa;
    const cHeel = Math.max(0.14 * sinAwa * cd, cl * cosAwa + cd * sinAwa);

    const wUp = 1.0 - smoothstep(0.85, 1.35, absAwa);
    const wDown = smoothstep(2.00, 2.55, absAwa);
    const wReach = Math.max(0, 1.0 - wUp - wDown);
    const polarMult = wUp * boatPolars.upwind + wReach * boatPolars.reach + wDown * boatPolars.downwind;

    const qWind = 0.5 * 1.225 * awsMs * awsMs;
    const sailAreaScale = 134.0 * boatPolars.sailAreaMult * forceScale * effectiveCanvas * polarMult;
    // As the yacht heels steeply (rail buried / knockdown), vertical sail drive collapses while
    // high upper sails keep catching enough wind to pin the mast near horizontal until eased or reefed!
    const absHeelNow = Math.abs(s.heel);
    const absHeelDeg = (absHeelNow * 180) / Math.PI;
    // Past ~30° heel, the leeward rail immerses and forward drive drops steadily so excessive heel is always slower!
    const heelOver30 = smoothstep(29.0, 62.0, absHeelDeg);
    const heelDriveProj = Math.pow(Math.max(0.14, Math.cos(absHeelNow)), 1.25) * (1.0 - heelOver30 * 0.48);
    const heelLatProj = Math.max(0.38, Math.cos(absHeelNow * 0.58));
    const fwdSailForce = qWind * sailAreaScale * cDrive * heelDriveProj;
    const lateralDir = -leewardSign;
    const latSailForce = qWind * sailAreaScale * cHeel * heelLatProj * lateralDir;

    // 7b. Symmetric Downwind Spinnaker & Animated Pole-Swap ("Tangon" gybe/tack transition)
    if (
      s.sailHoist < 0.15 ||
      s.anchorState === 'MOORED' ||
      s.anchorState === 'ANCHORED'
    ) {
      s.spinnakerTarget = 0;
    }
    if (s.spinnakerHoist < s.spinnakerTarget) {
      s.spinnakerHoist = Math.min(1, s.spinnakerHoist + 0.42 * hDt);
    } else if (s.spinnakerHoist > s.spinnakerTarget) {
      s.spinnakerHoist = Math.max(0, s.spinnakerHoist - 0.48 * hDt);
    }

    let spiFwdForce = 0;
    let spiLatForce = 0;
    if (s.spinnakerHoist > 0.01) {
      const targetPoleSide = s.apparentWindAngleRad >= 0 ? 1 : -1;
      if (Math.abs(s.spinnakerPoleSide) < 1e-4) {
        s.spinnakerPoleSide = targetPoleSide;
      } else if (Math.abs(targetPoleSide - s.spinnakerPoleSide) > 0.001) {
        const poleStep = 0.95 * hDt;
        const diff = targetPoleSide - s.spinnakerPoleSide;
        s.spinnakerPoleSide += Math.sign(diff) * Math.min(Math.abs(diff), poleStep);
      }

      const absAwaDeg = (absAwa * 180) / Math.PI;
      const poleAlign = 1.0 - 0.55 * (1.0 - Math.abs(s.spinnakerPoleSide));
      const spiFill = smoothstep(55, 82, absAwaDeg) * poleAlign * (1.0 - s.windShadowTurbulence * 0.15);
      const spiDriveCoeff = 0.74 + 0.54 * sinAwa - 0.30 * cosAwa;
      spiFwdForce =
        qWind * 142.0 * boatPolars.sailAreaMult * forceScale * s.spinnakerHoist * spiFill * spiDriveCoeff * heelDriveProj;
      spiLatForce =
        qWind * 76.0 * boatPolars.sailAreaMult * forceScale * s.spinnakerHoist * spiFill * sinAwa * heelLatProj * lateralDir;

      if (s.spinnakerTarget > 0.5 && absAwaDeg < 54 && this.spiWarningCooldown <= 0) {
        this.spiWarningCooldown = 8.0;
        this.showToast(
          tr('⚠ Trop près du vent — le spinnaker dévente (abattez ou S pour affaler).', '⚠ Too close to wind — spinnaker collapsing (bear away or S to douse).'),
          2.8
        );
      }
    }
    const totalFwdSailForce = fwdSailForce + spiFwdForce;
    const totalLatSailForce = latSailForce + spiLatForce;

    // Higher sails (topsails, flying jib, fisherman staysail) raise the center-of-effort lever arm
    const ceLever = customSails?.active
      ? 0.50 + 0.88 * customSails.ceHeightFactor
      : 0.55 + 0.35 * Math.min(1, s.sailHoist / 0.65) + 0.50 * smoothstep(0.60, 1.0, s.sailHoist);

    // Bare-poles hull & mast windage (pushes boat astern when head-to-wind, drifts leeward broadside!)
    const fwdX = Math.sin(s.heading);
    const fwdZ = -Math.cos(s.heading);
    const rightX = Math.cos(s.heading);
    const rightZ = Math.sin(s.heading);
    const windInFwd = windVelX * fwdX + windVelZ * fwdZ;
    const windInLat = windVelX * rightX + windVelZ * rightZ;
    // Realistic streamlined hull windage scaled with vessel surface area
    const bareWindageFwd = 15.5 * forceScale * windInFwd * Math.abs(windInFwd);
    const bareWindageLat = 62.0 * forceScale * windInLat * Math.abs(windInLat);

    s.windPressure = Math.min(1.5, (awsMs / 10.0) * effectiveCanvas * (1 - s.luffFactor * 0.55));

    // 8. Auxiliary Beta Diesel Motor (Forward = +1, Neutral = 0, Reverse = -0.78)
    const targetThrottle = s.motorGear === -1 ? -0.78 * s.motorPower : s.motorGear * s.motorPower;
    s.motorThrottle += (targetThrottle - s.motorThrottle) * Math.min(1, hDt * 2.0);
    const motorThrust = s.motorThrottle * 14500 * forceScale;

    // 9. Wave Sampling (spans real vessel length & beam so large ships glide over short chop!)
    const cfg = getActiveMapConfig();
    const waveScale = cfg.isFreshwater ? 0.56 : 1.0;
    const seaWindSpeedKts = s.baseWindSpeedKts;
    const seaWindDirRad = (s.baseWindDirDeg * Math.PI) / 180;
    const seaDepth = getOceanSampleDepth(s.x, s.z);
    const halfLen = boatPolars.lengthM * 0.43;
    const halfBeam = boatPolars.beamM * 0.46;
    const waveSpan = Math.max(6.0, halfLen * 2.0);
    const beamSpan = Math.max(2.0, halfBeam * 2.0);
    const wCenter = sampleOcean(s.x, s.z, time, seaWindSpeedKts, seaWindDirRad, s.shelter, waveScale, seaDepth);
    const wBow = sampleOcean(s.x + fwdX * halfLen, s.z + fwdZ * halfLen, time, seaWindSpeedKts, seaWindDirRad, s.shelter, waveScale, seaDepth);
    const wStern = sampleOcean(s.x - fwdX * halfLen, s.z - fwdZ * halfLen, time, seaWindSpeedKts, seaWindDirRad, s.shelter, waveScale, seaDepth);
    const wStbd = sampleOcean(s.x + rightX * halfBeam, s.z + rightZ * halfBeam, time, seaWindSpeedKts, seaWindDirRad, s.shelter, waveScale, seaDepth);
    const wPort = sampleOcean(s.x - rightX * halfBeam, s.z - rightZ * halfBeam, time, seaWindSpeedKts, seaWindDirRad, s.shelter, waveScale, seaDepth);

    const waveSlopeFwd = (wBow.height - wStern.height) / waveSpan;
    const travelAngle = seaWindDirRad + Math.PI;
    const waveTravelX = Math.sin(travelAngle);
    const waveTravelZ = -Math.cos(travelAngle);
    const headOnFactor = -(fwdX * waveTravelX + fwdZ * waveTravelZ);

    // 10. MOORED at pontoon (unless motor/sails explicitly overpower or Ctrl+A casts off)
    if (s.anchorState === 'MOORED') {
      s.vx *= 0.85;
      s.vz *= 0.85;
      s.yawRate *= 0.85;
      s.speedForwardMs = 0;
      s.speedLeewayMs = 0;
      s.speedKts = 0;
      s.waveImpact = 0;
      const targetHeave = (wCenter.height * 0.45) - 0.06;
      s.yHeave += (targetHeave - s.yHeave) * Math.min(1, hDt * 4.0);
      s.pitch += (Math.atan2(wBow.height - wStern.height, waveSpan) * 0.45 - s.pitch) * Math.min(1, hDt * 4.0 * motionPeriodScale);
      s.heel += (Math.atan2(wPort.height - wStbd.height, beamSpan) * 0.35 - s.heel) * Math.min(1, hDt * 4.0 * motionPeriodScale);
      return;
    }

    // 11. Hydrodynamics
    const vFwd = s.vx * fwdX + s.vz * fwdZ;
    const vLat = s.vx * rightX + s.vz * rightZ;

    const hsRaw = Math.max(0, Math.min(1, (seaWindSpeedKts - 15) / 21));
    const heavySea = hsRaw * hsRaw * (3 - 2 * hsRaw) * s.shelter;

    // Large hulls bridge short wave troughs and don't surf wildly on 12m chop
    const surfBoost = waveSlopeFwd < 0 && headOnFactor < 0 ? 1.0 + (0.35 + 0.85 * heavySea) / Math.sqrt(Math.max(1, lengthScale)) : 1.0;
    const waveGravityForce = -(mass / Math.sqrt(Math.max(1, lengthScale))) * 9.81 * Math.max(-0.36, Math.min(0.36, waveSlopeFwd)) * 0.58 * surfBoost;

    const bowPlunge = Math.max(0, wBow.height - wCenter.height);
    let slamDragForce = 0;
    let instantImpact = 0;
    if (headOnFactor > -0.15 && bowPlunge > 0.12 && vFwd > 0.9) {
      const seaEnergy = Math.min(2.1, (seaWindSpeedKts / 16.0) * s.shelter);
      const dirWeight = 0.55 + 0.45 * Math.max(0, headOnFactor);
      const slamStrength = Math.min(1.85, bowPlunge * 4.2 * dirWeight * seaEnergy);
      slamDragForce = slamStrength * 4200 * forceScale * smoothstep(0.9, 2.6, vFwd) * Math.min(1.4, vFwd / 2.5);
      instantImpact = Math.min(1.0, slamStrength * (vFwd / 3.2));
    }
    s.waveImpact += (instantImpact - s.waveImpact) * Math.min(1, hDt * 7.5);

    // Submerged leeward rail & deck drag past ~30° heel brakes forward speed sharply (reefing/easing is faster!)
    const railBuried = heelOver30;
    const knockdownDrag = railBuried * (2400 * vFwd + 2600 * vFwd * Math.abs(vFwd)) * forceScale;

    // True LWL displacement hull speed V_hull = 4.57 m/s (8.89 kts for Tally Ho) * hullSpeedMult.
    // On flat water, bow-wave making drag builds a steep displacement barrier past ~94% of V_hull.
    // When surfing downhill on a steep wave face (waveSlopeFwd < -0.025), forward wave orbital flow & downhill gravity
    // ease the wave-making wall so the vessel can genuinely break free and surf well past hull speed!
    const vHullMs = 4.57 * boatPolars.hullSpeedMult;
    const downhillSurf = smoothstep(0.025, 0.16, -waveSlopeFwd);
    const surfRelief = 1.0 - downhillSurf * 0.78;
    const excessRatio = Math.max(0, vFwd / vHullMs - 0.94);
    const displacementWall = 580000 * Math.pow(excessRatio, 2.4) * surfRelief * forceScale;
    const waveDrag =
      10 * Math.pow(Math.max(0, vFwd) / boatPolars.hullSpeedMult, 4) * (1.0 - downhillSurf * 0.35) * forceScale +
      displacementWall;
    const hullDrag = ((300 * vFwd * Math.abs(vFwd) + 320 * vFwd) / Math.max(1.0, boatPolars.hullSpeedMult * 0.92)) * forceScale + waveDrag + knockdownDrag;
    // Deep long-keel lateral grip is crisp when upright (~3°–5° leeway), then loses bite past ~30° heel -> leeward drift!
    const keelGrip = 1.0 - smoothstep(28.0, 65.0, absHeelDeg) * 0.72;
    const keelDrag = ((26000 * vLat + 48000 * vLat * Math.abs(vLat)) * keelGrip + 16500 * vLat * Math.abs(vLat)) * forceScale;

    // Sail lateral force pushes the hull LEEWARD (same downwind sign as bareWindageLat: -totalLatSailForce)
    const leewaySailForce = -totalLatSailForce;
    let aFwd = (totalFwdSailForce + bareWindageFwd + motorThrust + waveGravityForce - hullDrag - slamDragForce) / mass;
    let aLat = (leewaySailForce + bareWindageLat - keelDrag) / mass;

    // 12. Authentic Anchor Weathervaning ("évitage vent debout")
    if (s.anchorState === 'DROPPING') {
      s.anchorDeployed = Math.min(1, s.anchorDeployed + hDt * 0.45);
      if (s.anchorDeployed >= 1) {
        s.anchorState = 'ANCHORED';
        this.showToast(tr('Ancre crochée au fond — bateau à l’évitage vent debout.', 'Anchor set — swinging head to wind.'));
      }
    } else if (s.anchorState === 'RAISING') {
      s.anchorDeployed = Math.max(0, s.anchorDeployed - hDt * 0.4);
      if (s.anchorDeployed <= 0) {
        s.anchorState = 'STOWED';
        this.showToast(tr('Ancre relevée — vous dérivez librement.', 'Anchor aweigh — drifting clear.'));
      }
    }

    if (s.anchorState === 'ANCHORED' || s.anchorState === 'DROPPING') {
      const bowX = s.x + fwdX * 7.2;
      const bowZ = s.z + fwdZ * 7.2;
      const dx = s.anchorX - bowX;
      const dz = s.anchorZ - bowZ;
      const dist = Math.hypot(dx, dz);
      const maxScope = s.anchorChainLen * 0.72;
      if (dist > maxScope && dist > 0.1) {
        const stretch = dist - maxScope;
        const pull = Math.min(52000, stretch * 12000) * forceScale;
        const pullX = (dx / dist) * pull;
        const pullZ = (dz / dist) * pull;
        aFwd += (pullX * fwdX + pullZ * fwdZ) / mass;
        aLat += (pullX * rightX + pullZ * rightZ) / mass;
        // Bow rode lever arm swings bow straight toward anchor!
        const bowLatPull = pullX * rightX + pullZ * rightZ;
        s.yawRate += ((bowLatPull * 7.2) / (280000 * forceScale * yawInertia)) * hDt;
      }

      // Windage pushing on hull/rigging aft of the bow hawsepipe naturally weathervanes boat head-to-wind!
      const headingErr = wrapAngle(s.trueWindDirRad - s.heading);
      const windWeathervaneTorque = Math.sin(headingErr) * (0.06 + 0.012 * s.trueWindSpeedKts);
      s.yawRate += windWeathervaneTorque * hDt;
    }

    const newVFwd = vFwd + aFwd * hDt;
    const newVLat = vLat + aLat * hDt;
    s.speedForwardMs = newVFwd;
    s.speedLeewayMs = newVLat;
    s.vx = newVFwd * fwdX + newVLat * rightX;
    s.vz = newVFwd * fwdZ + newVLat * rightZ;
    s.speedKts = Math.hypot(s.vx, s.vz) / 0.514444;

    // 13. Vessel-Scaled Rudder Torque, Rotational Yaw Inertia & True Reversed-Rudder Sternway Steering
    // Larger vessels (schooners, Duyfken, 1160t L'Hermione) require genuine steerageway for rudder bite,
    // turn deliberately with wider turning circles, and carry angular momentum after centering the wheel.
    const signedFlow = newVFwd + s.motorThrottle * 2.2;
    const flowMag = Math.abs(signedFlow);
    const reversingHard = s.motorThrottle < -0.08 || signedFlow < -0.45;
    const minSailFlowFloor = Math.max(0.06, 0.38 / Math.max(1.0, yawInertia));
    const effectiveRudderFlow = reversingHard
      ? signedFlow
      : Math.max(effectiveCanvas > 0.1 ? minSailFlowFloor : 0.0, signedFlow);
    // Extreme heel lifts/ventilates the rudder (>42°) while broaching weather helm increases
    const rudderEff = 1.0 - smoothstep((42 * Math.PI) / 180, (74 * Math.PI) / 180, absHeelNow) * 0.62;
    // Saturating rudder hydrodynamic curve: prevents unrealistic v² snap-turning at 10-12+ kts
    // while keeping crisp low-to-medium speed helm feel (3-6 kts)
    const absEffFlow = Math.abs(effectiveRudderFlow);
    const saturatedRudderFlow = Math.sign(effectiveRudderFlow) * (1.85 * Math.tanh(absEffFlow / 3.2));
    const rudderTorque = s.tillerAngle * saturatedRudderFlow * 0.62 * rudderEff * boatPolars.agility;
    // Backed staysail/jib ("foc à contre") helps pay the bow across the eye of the wind during a tack
    const tackZone = smoothstep((36 * Math.PI) / 180, (10 * Math.PI) / 180, absAwa);
    const backedHeadsailTorque =
      !reversingHard && effectiveCanvas > 0.1
        ? s.tillerAngle * tackZone * Math.min(1.0, awsMs / 6.0) * Math.min(1.0, effectiveCanvas * 1.4) * 0.16 * motionPeriodScale
        : 0;
    const sailBalanceTorque = customSails?.active
      ? customSails.balanceBias * 0.055 * Math.min(1, awsMs / 8.0) * Math.min(1, flowMag / 2.2) * (s.apparentWindAngleRad >= 0 ? 1 : -1)
      : 0;
    const weatherHelm = -s.heel * (0.058 + 0.030 * stallFactor + 0.042 * railBuried) * Math.min(1, flowMag / 3) + sailBalanceTorque;
    // Hydrodynamic yaw resistance grows with speed & hull length so heavy ships feel planted on rails at high speed
    const yawDamping = -s.yawRate * (0.82 + 0.28 * flowMag * Math.pow(Math.max(1.0, lengthScale), 0.25));
    s.yawRate += ((rudderTorque + backedHeadsailTorque + weatherHelm + yawDamping) / yawInertia) * hDt;
    s.heading = wrapAngle(s.heading + s.yawRate * hDt);

    let nextX = s.x + s.vx * hDt;
    let nextZ = s.z + s.vz * hDt;

    // 14. Multi-Circle 14.5 m Hull Collision Solver (pontoon, quay, breakwaters, harbor boats & channel buoys)
    const cFwdX = Math.sin(s.heading);
    const cFwdZ = -Math.cos(s.heading);
    const cRightX = Math.cos(s.heading);
    const cRightZ = Math.sin(s.heading);

    const ob = cfg.obstacleBoundsCenter;
    const nearHarbor = Math.abs(nextX - ob.x) < ob.radius && Math.abs(nextZ - ob.z) < ob.radius;
    let anyCollision = false;
    let maxImpactSpeed = 0;
    let hitLabel = '';

    const applyObstacleHit = (
      hit: CollisionHit,
      offset: number,
      restitution: number,
      label: string
    ) => {
      anyCollision = true;
      nextX += hit.nx * hit.pen;
      nextZ += hit.nz * hit.pen;

      const vxC = s.vx + offset * s.yawRate * cRightX;
      const vzC = s.vz + offset * s.yawRate * cRightZ;
      const vn = vxC * hit.nx + vzC * hit.nz;
      if (vn < 0) {
        const lever = offset * (cRightX * hit.nx + cRightZ * hit.nz);
        const effInv = 1.0 + (lever * lever) / 14.0;
        const j = (-(1.0 + restitution) * vn) / effInv;
        s.vx += j * hit.nx;
        s.vz += j * hit.nz;
        s.yawRate = Math.max(-1.2, Math.min(1.2, s.yawRate + (j * lever) / 14.0));

        // Gentle tangential fender friction along planks / masonry / buoy hull
        const tx = -hit.nz;
        const tz = hit.nx;
        const vt = vxC * tx + vzC * tz;
        s.vx -= vt * 0.08 * tx;
        s.vz -= vt * 0.08 * tz;

        if (-vn > maxImpactSpeed) {
          maxImpactSpeed = -vn;
          hitLabel = label;
        }
      } else if (!hitLabel) {
        hitLabel = label;
      }
    };

    const applyMovingBoatHit = (
      hit: CollisionHit,
      offset: number,
      peerVx: number,
      peerVz: number,
      restitution: number,
      peerName: string
    ) => {
      anyCollision = true;
      nextX += hit.nx * hit.pen * 0.65;
      nextZ += hit.nz * hit.pen * 0.65;

      const vxC = s.vx + offset * s.yawRate * cRightX;
      const vzC = s.vz + offset * s.yawRate * cRightZ;
      const rvx = vxC - peerVx;
      const rvz = vzC - peerVz;
      const vn = rvx * hit.nx + rvz * hit.nz;
      if (vn < 0) {
        const lever = offset * (cRightX * hit.nx + cRightZ * hit.nz);
        const effInv = 1.0 + (lever * lever) / 14.0;
        const j = (-(1.0 + restitution) * vn) / (2.0 * effInv);
        s.vx += j * hit.nx;
        s.vz += j * hit.nz;
        s.yawRate = Math.max(-1.2, Math.min(1.2, s.yawRate + (j * lever) / 14.0));

        const tx = -hit.nz;
        const tz = hit.nx;
        const vt = rvx * tx + rvz * tz;
        s.vx -= vt * 0.08 * tx;
        s.vz -= vt * 0.08 * tz;

        if (-vn > maxImpactSpeed) {
          maxImpactSpeed = -vn;
          hitLabel = peerName;
        }
      } else if (!hitLabel) {
        hitLabel = peerName;
      }
    };

    for (let iter = 0; iter < 3; iter++) {
      for (const hc of HULL_CIRCLES) {
        if (nearHarbor) {
          for (const box of cfg.aabbs) {
            const cx = nextX + cFwdX * hc.offset;
            const cz = nextZ + cFwdZ * hc.offset;
            const hit = collideCircleAABB(cx, cz, hc.radius, box.minX, box.maxX, box.minZ, box.maxZ);
            if (hit) applyObstacleHit(hit, hc.offset, box.restitution, box.label);
          }
          for (const cap of cfg.capsules) {
            const cx = nextX + cFwdX * hc.offset;
            const cz = nextZ + cFwdZ * hc.offset;
            const hit = collideCircleCapsule(cx, cz, hc.radius, cap.ax, cap.az, cap.bx, cap.bz, cap.radius);
            if (hit) applyObstacleHit(hit, hc.offset, cap.restitution, cap.label);
          }
        }
        for (const buoy of cfg.buoys) {
          if (Math.abs(nextX - buoy.x) >= 16 || Math.abs(nextZ - buoy.z) >= 16) continue;
          const cx = nextX + cFwdX * hc.offset;
          const cz = nextZ + cFwdZ * hc.offset;
          const hit = collideCircleCapsule(cx, cz, hc.radius, buoy.x, buoy.z, buoy.x, buoy.z, buoy.radius);
          if (hit) applyObstacleHit(hit, hc.offset, 0.32, 'une bouée de chenal');
        }
        for (const rb of this.remoteBoats) {
          if (Math.abs(nextX - rb.x) > 22 || Math.abs(nextZ - rb.z) > 22) continue;
          const rFwdX = Math.sin(rb.heading);
          const rFwdZ = -Math.cos(rb.heading);
          const cx = nextX + cFwdX * hc.offset;
          const cz = nextZ + cFwdZ * hc.offset;
          const hitMain = collideCircleCapsule(
            cx,
            cz,
            hc.radius,
            rb.x - rFwdX * 5.2,
            rb.z - rFwdZ * 5.2,
            rb.x + rFwdX * 4.8,
            rb.z + rFwdZ * 4.8,
            1.88
          );
          if (hitMain) applyMovingBoatHit(hitMain, hc.offset, rb.vx, rb.vz, 0.28, rb.name);
          const hitBow = collideCircleCapsule(
            cx,
            cz,
            hc.radius,
            rb.x + rFwdX * 6.3,
            rb.z + rFwdZ * 6.3,
            rb.x + rFwdX * 6.3,
            rb.z + rFwdZ * 6.3,
            1.05
          );
          if (hitBow) applyMovingBoatHit(hitBow, hc.offset, rb.vx, rb.vz, 0.28, rb.name);
        }
      }
    }

    if (anyCollision) {
      s.speedForwardMs = s.vx * cFwdX + s.vz * cFwdZ;
      s.speedLeewayMs = s.vx * cRightX + s.vz * cRightZ;
      s.speedKts = Math.hypot(s.vx, s.vz) / 0.514444;
      if (maxImpactSpeed > 0.35 && this.collisionToastCooldown <= 0) {
        s.groundingWarning = Math.max(s.groundingWarning, 1.45);
        const obsLabel = localizeObstacleLabel(hitLabel);
        this.showToast(tr(`Contact avec ${obsLabel} !`, `Contact with ${obsLabel}!`), 2.0);
        this.collisionToastCooldown = 1.8;
      }
    }

    // 15. Soft Grounding / Coastline Protection (draft = 2.13m)
    const nextTerrainH = getTerrainHeight(nextX, nextZ);
    if (nextTerrainH > -2.1) {
      const gx = getTerrainHeight(nextX + 4, nextZ) - getTerrainHeight(nextX - 4, nextZ);
      const gz = getTerrainHeight(nextX, nextZ + 4) - getTerrainHeight(nextX, nextZ - 4);
      const gLen = Math.hypot(gx, gz) || 1;
      s.x = nextX + (-gx / gLen) * 0.6;
      s.z = nextZ + (-gz / gLen) * 0.6;
      s.vx *= 0.25;
      s.vz *= 0.25;
      s.groundingWarning = 1.5;
      if (!s.statusToast) {
        this.showToast(tr('⚠ Haut-fond / Côte proche — la quille touche le fond !', '⚠ Shoal water / Lee shore — keel touched bottom!'), 2.4);
      }
    } else {
      s.x = nextX;
      s.z = nextZ;
    }

    // 16. Dynamic Wave Heave, Spring-Damper Pitch & Aerodynamic Heel (scaled to hull dimensions & displacement)
    const targetHeave = (wCenter.height * 0.58 + (wBow.height + wStern.height) * 0.21) - 0.10;
    // Natural pitch/heave frequency scales down with hull length (~L^-0.78), keeping damping ratio constant (k ~ f^2, c ~ f)
    const pitchFreqScale = 1.0 / Math.pow(Math.max(1.0, lengthScale), 0.78);
    const pitchAmpScale = 1.0 / Math.pow(Math.max(1.0, lengthScale), 0.32);
    const wavePitch = Math.atan2(wBow.height - wStern.height, waveSpan) * pitchAmpScale;
    const waveRoll = Math.atan2(wPort.height - wStbd.height, beamSpan);

    const dynamicPitch = wavePitch * (1.0 + 0.35 * heavySea) + s.waveImpact * 0.08 * pitchFreqScale * (0.4 + 0.6 * heavySea);
    const clampedTargetPitch = Math.max(-0.38, Math.min(0.42, dynamicPitch));

    const heaveK = 28.0 * pitchFreqScale * pitchFreqScale;
    const heaveC = 5.8 * pitchFreqScale;
    const heaveAccel = (targetHeave - s.yHeave) * heaveK - this.heaveVel * heaveC;
    this.heaveVel += heaveAccel * hDt;
    s.yHeave += this.heaveVel * hDt;

    const pitchK = 18.0 * pitchFreqScale * pitchFreqScale;
    const pitchC = 4.4 * pitchFreqScale;
    const pitchAccel = (clampedTargetPitch - s.pitch) * pitchK - this.pitchRate * pitchC;
    this.pitchRate += pitchAccel * hDt;
    s.pitch = Math.max(-0.38, Math.min(0.42, s.pitch + this.pitchRate * hDt));

    // Realistic non-linear keel righting curve:
    // - Lively & stiff up to ~28.6° (0.50 rad) so well-trimmed full-rig sailing in 12–24 kts stays upright and pretty
    // - Past ~30° under heavy topsails or over-sheeted stall, righting stiffness softens and lays the yacht over up to ~78°
    // - Heavy lead keel self-rights smoothly as soon as sheets are eased or sails are reefed!
    const rawHeelMoment =
      (-totalLatSailForce * ceLever * (1.0 + 0.90 * stallFactor)) / (33500 * boatPolars.stability * forceScale);
    const heelSign = rawHeelMoment >= 0 ? 1 : -1;
    const absLoad = Math.abs(rawHeelMoment);
    const aeroTargetHeel =
      absLoad <= 0.50
        ? rawHeelMoment
        : heelSign * (0.50 + 0.88 * Math.tanh((absLoad - 0.50) * 1.15));
    const maxHeel = 1.38; // ~79° beam-ends knockdown (never inverts 180°, self-rights on easing/reefing)
    const targetHeel = Math.max(-maxHeel, Math.min(maxHeel, aeroTargetHeel + waveRoll * (0.42 + 0.38 * heavySea)));
    const heelResp = (Math.abs(targetHeel) > Math.abs(s.heel) ? 2.5 + 1.1 * heavySea : 1.9 + 0.8 * heavySea) * motionPeriodScale;
    s.heel += (targetHeel - s.heel) * Math.min(1, hDt * heelResp);

    if (Math.abs(s.heel) > 0.82 && s.sailHoist > 0.36 && this.overpowerToastCooldown <= 0) {
      this.overpowerToastCooldown = 9.0;
      const knocked = Math.abs(s.heel) > 1.05;
      this.showToast(
        knocked
          ? tr('⚠ Couché sur l’eau ! Choquez les écoutes (←/→) ou affalez (↓) !', '⚠ Knockdown! Ease sheets (←/→) or reef sails (↓)!')
          : tr('⚠ Surtoilé ! Choquez les écoutes ou prenez un ris (↓).', '⚠ Overpowered! Ease sheets or reef sails (↓).'),
        3.6
      );
    }

    // 17. Fastnet Rock Distance, Bearing & Rounding Tracker
    if (getActiveMapId() === 'fastnet') {
      const fdx = FASTNET_ROCK_POS.x - s.x;
      const fdz = FASTNET_ROCK_POS.z - s.z;
      const distM = Math.hypot(fdx, fdz);
      s.fastnetDistNm = distM / 1852;
      s.fastnetBearingDeg = ((Math.atan2(fdx, -fdz) * 180) / Math.PI + 360) % 360;

      if (distM < 4200 && s.anchorState !== 'ANCHORED' && s.anchorState !== 'DROPPING') {
        const curAng = Math.atan2(-(s.z - FASTNET_ROCK_POS.z), s.x - FASTNET_ROCK_POS.x);
        if (s.fastnetRoundingState === 'IDLE') {
          s.fastnetRoundingState = 'TRACKING';
          s.fastnetSweepDeg = 0;
          s.fastnetTimerSec = 0;
          this.lastFastnetAngle = curAng;
        } else if (s.fastnetRoundingState === 'TRACKING') {
          if (this.lastFastnetAngle !== null) {
            const dAng = wrapAngle(curAng - this.lastFastnetAngle);
            s.fastnetSweepDeg += (dAng * 180) / Math.PI;
          }
          this.lastFastnetAngle = curAng;
          s.fastnetTimerSec += hDt;

          if (Math.abs(s.fastnetSweepDeg) >= 260) {
            s.fastnetRoundingState = 'ROUNDED';
            if (s.fastnetBestTimeSec === null || s.fastnetTimerSec < s.fastnetBestTimeSec) {
              s.fastnetBestTimeSec = s.fastnetTimerSec;
            }
            const totalS = Math.round(s.fastnetTimerSec);
            const mm = Math.floor(totalS / 60).toString().padStart(2, '0');
            const ss = (totalS % 60).toString().padStart(2, '0');
            const side =
              s.fastnetSweepDeg > 0
                ? tr('bâbord', 'port')
                : tr('tribord', 'starboard');
            this.showToast(
              tr(
                `🏆 Fastnet Rock doublé à ${side} ! (${mm}:${ss})`,
                `🏆 Fastnet Rock rounded to ${side}! (${mm}:${ss})`
              ),
              5.5
            );
          }
        }
      }
    }
  }
}
