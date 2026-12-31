import * as THREE from 'three';
import { WORLD_HALF_SIZE } from './terrainData';
import { createOceanFoamTexture, createOceanNormalTexture } from './oceanTextures';
import { QualityProfile } from '../graphicsQuality';
import type { HullWaterlineProfile } from '../boat/boatCatalog';

export interface WaveSample {
  height: number;
  normalX: number;
  normalZ: number;
}

export interface RemoteWakeBoat {
  x: number;
  y: number;
  z: number;
  heading: number;
  speedKts: number;
  lenScale?: number;
  beamScale?: number;
}

const MAX_REMOTE_WAKES = 6;
const SPINDRIFT_COUNT = 220;

interface SpindriftPuff {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  age: number;
  life: number;
  baseSize: number;
  peakAlpha: number;
}

function createSpindriftTexture(): THREE.CanvasTexture {
  // Crisp sparkling water-droplet spray burst (ZERO blurry cloud/cotton-ball halo!)
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, size, size);

  let s = 918273;
  const rand = () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };

  // ~52 fine, crisp salt-spray water droplets clustered in a wind-sheared horizontal arc
  for (let i = 0; i < 52; i++) {
    const u = rand();
    const spreadX = (u - 0.5) * 0.84;
    const spreadY = (rand() - 0.5) * (0.38 - Math.abs(spreadX) * 0.25) + 0.06 * Math.sin(u * Math.PI);
    const cx = (0.5 + spreadX) * size;
    const cy = (0.5 + spreadY) * size;
    const r = 0.9 + Math.pow(rand(), 2.2) * 2.1; // 0.9..3.0 px crisp droplets
    const a = 0.45 + rand() * 0.50;

    // Tiny sharp white droplet core with minimal 1px anti-aliased edge
    const g = ctx.createRadialGradient(cx, cy, 0.2, cx, cy, r);
    g.addColorStop(0.0, `rgba(255, 255, 255, ${a})`);
    g.addColorStop(0.55, `rgba(240, 248, 255, ${a * 0.72})`);
    g.addColorStop(1.0, 'rgba(225, 240, 250, 0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

interface WaveComponent {
  dirX: number;
  dirZ: number;
  wavelength: number;
  ampFactor: number;
  steepness: number;
  speedMult: number;
}

// Short-crested offshore Atlantic spectrum with realistic cross-sea angular spread (±5°..±40°)
// Produces irregular, natural pyramidal wave peaks rather than uniform parallel rollers
const WAVES: WaveComponent[] = [
  { dirX: 0.996, dirZ:  0.087, wavelength: 165.0, ampFactor: 0.355, steepness: 0.28, speedMult: 1.00 }, // +5°
  { dirX: 0.982, dirZ: -0.191, wavelength: 118.0, ampFactor: 0.250, steepness: 0.27, speedMult: 1.02 }, // -11°
  { dirX: 0.951, dirZ:  0.309, wavelength:  84.0, ampFactor: 0.165, steepness: 0.26, speedMult: 1.04 }, // +18°
  { dirX: 0.914, dirZ: -0.407, wavelength:  58.0, ampFactor: 0.110, steepness: 0.25, speedMult: 1.07 }, // -24°
  { dirX: 0.857, dirZ:  0.515, wavelength:  39.0, ampFactor: 0.068, steepness: 0.24, speedMult: 1.10 }, // +31°
  { dirX: 0.819, dirZ: -0.574, wavelength:  25.5, ampFactor: 0.042, steepness: 0.22, speedMult: 1.14 }, // -35°
  { dirX: 0.766, dirZ:  0.643, wavelength:  16.8, ampFactor: 0.026, steepness: 0.20, speedMult: 1.18 }, // +40°
  { dirX: 0.788, dirZ: -0.616, wavelength:  11.2, ampFactor: 0.015, steepness: 0.18, speedMult: 1.22 }, // -38°
  { dirX: 0.848, dirZ:  0.530, wavelength:   7.4, ampFactor: 0.009, steepness: 0.16, speedMult: 1.26 }, // +32°
  { dirX: 0.891, dirZ: -0.454, wavelength:   4.8, ampFactor: 0.005, steepness: 0.14, speedMult: 1.30 }, // -27°
];

export const WAKE_POINTS = 32;

/**
 * Evaluates short-crested Gerstner wave elevation and surface slope at world (x, z) for boat hydrodynamics.
 * Uses 2-step fixed-point inversion of horizontal Gerstner displacement + coastal shoaling so Tally Ho stays
 * seated flush in steep heavy-weather crests and troughs.
 */
export function sampleOcean(
  x: number,
  z: number,
  time: number,
  windSpeedKts: number,
  windFromRad: number,
  shelter: number,
  waveScale = 1.0,
  depthM = 40.0
): WaveSample {
  const travelAngle = windFromRad + Math.PI;
  const cosT = Math.cos(travelAngle);
  const sinT = Math.sin(travelAngle);

  const windMs = windSpeedKts * 0.514444;
  const gRaw = Math.max(0, Math.min(1, (windSpeedKts - 16.0) / 22.0));
  const galeT = gRaw * gRaw * (3.0 - 2.0 * gRaw);
  const shRaw = Math.max(0, Math.min(1, (shelter - 0.22) / 0.36));
  const harborCalm = 0.22 + 0.78 * (shRaw * shRaw * (3 - 2 * shRaw));

  const dPos = Math.max(0.0, depthM);
  const shallowAtten = Math.max(0.14, Math.min(1.0, dPos / 4.2));
  const s1Raw = Math.max(0, Math.min(1, (8.5 - dPos) / 6.5));
  const s2Raw = Math.max(0, Math.min(1, (dPos - 0.15) / 1.65));
  const shoalBoost =
    1.0 +
    0.34 * (s1Raw * s1Raw * (3 - 2 * s1Raw)) * (s2Raw * s2Raw * (3 - 2 * s2Raw)) * shelter * (1.0 - (waveScale < 0.75 ? 0.7 : 0.0));
  const steepMult = 1.18 + 1.15 * galeT * shelter;
  const breakSkew = galeT * shelter * (waveScale < 0.75 ? 0.35 : 1.0);

  const baseAmp =
    (0.24 + 0.019 * windMs * windMs * (1.0 + 0.58 * galeT)) *
    shelter *
    harborCalm *
    shallowAtten *
    shoalBoost *
    waveScale;

  // 2 fixed-point iterations to invert GPU horizontal Gerstner displacement (x0, z0) -> (x, z)
  let px = x;
  let pz = z;
  for (let iter = 0; iter < 2; iter++) {
    let dispX = 0;
    let dispZ = 0;
    for (let i = 0; i < WAVES.length; i++) {
      const w = WAVES[i];
      const wx = w.dirX * sinT + w.dirZ * cosT;
      const wz = -w.dirX * cosT + w.dirZ * sinT;
      const k = (Math.PI * 2) / w.wavelength;
      const c = Math.sqrt(9.81 / k) * w.speedMult;
      const chopBoost = i >= 2 && i <= 6 ? 1.0 + 0.45 * galeT : 1.0;
      const amp = baseAmp * w.ampFactor * chopBoost;
      const q = Math.min(0.82 / (k * Math.max(amp, 0.001) * 10.0), (w.steepness * steepMult) / (k * Math.max(amp, 0.001) * 10.0));
      const phase = k * (wx * px + wz * pz) - c * k * time;
      const co = Math.cos(phase);
      const skewW = i <= 5 ? breakSkew * (i <= 2 ? 1.0 : 0.72) : 0.0;
      const skewHoriz = skewW > 0.001 ? skewW * 0.24 * Math.sin(2.0 * phase - 0.65) : 0.0;
      dispX += q * amp * wx * (co + skewHoriz);
      dispZ += q * amp * wz * (co + skewHoriz);
    }
    px = x - dispX;
    pz = z - dispZ;
  }

  let height = 0;
  let dHdx = 0;
  let dHdz = 0;

  for (let i = 0; i < WAVES.length; i++) {
    const w = WAVES[i];
    const wx = w.dirX * sinT + w.dirZ * cosT;
    const wz = -w.dirX * cosT + w.dirZ * sinT;

    const k = (Math.PI * 2) / w.wavelength;
    const c = Math.sqrt(9.81 / k) * w.speedMult;
    const chopBoost = i >= 2 && i <= 6 ? 1.0 + 0.45 * galeT : 1.0;
    const amp = baseAmp * w.ampFactor * chopBoost;
    const phase = k * (wx * px + wz * pz) - c * k * time;
    const s = Math.sin(phase);
    const co = Math.cos(phase);
    const skewW = i <= 5 ? breakSkew * (i <= 2 ? 1.0 : 0.72) : 0.0;
    const s2 = skewW > 0.001 ? Math.sin(2.0 * phase - 0.92) : 0.0;
    const c2 = skewW > 0.001 ? Math.cos(2.0 * phase - 0.92) : 0.0;

    height += amp * (s + skewW * 0.20 * s2);
    const dPhase = co + skewW * 0.40 * c2;
    dHdx += k * amp * wx * dPhase;
    dHdz += k * amp * wz * dPhase;
  }

  return {
    height,
    normalX: -dHdx,
    normalZ: -dHdz,
  };
}

export class OceanMesh {
  public readonly mesh: THREE.Mesh;
  public readonly material: THREE.ShaderMaterial;
  // Each Vector4: (worldX, worldZ, cumulativeArcDist, speedKts)
  private readonly wakeData: THREE.Vector4[];
  private readonly remoteBoatPosSpd: THREE.Vector4[];
  private readonly remoteBoatFwd: THREE.Vector2[];
  private readonly remoteBoatScale: THREE.Vector2[];
  private lastWakeX = 0;
  private lastWakeZ = 0;
  private prevSternX = 0;
  private prevSternZ = 0;
  private totalDist = 0;
  private wakeInitialized = false;
  private curRings = 210;
  private curSectors = 180;
  private rippleDrift = 0;
  private lastTime = 0;
  private hasLastTime = false;
  private smoothWindSpeed = 15;
  private isFifeBoat = false;
  private boatLenScale = 1.0;
  private boatBeamScale = 1.0;
  private hullSternFwd = -7.43;
  private isFreshwater = false;
  private mobileFast = false;
  private sunLightRef: THREE.DirectionalLight | null = null;
  private readonly spindriftPoints: THREE.Points;
  private readonly spindriftMat: THREE.ShaderMaterial;
  private readonly spindriftPuffs: SpindriftPuff[];
  private readonly spindriftPos: Float32Array;
  private readonly spindriftAlpha: Float32Array;
  private readonly spindriftSize: Float32Array;
  private readonly whiteColor = new THREE.Color(0xffffff);
  private spindriftSeed = 1337;

  constructor(
    bathymetryTex: THREE.DataTexture,
    worldHalfSize = WORLD_HALF_SIZE,
    isFreshwater = false,
    isTropical = false
  ) {
    const geom = this.createRadialOceanGeometry(26000, this.curRings, this.curSectors);
    this.wakeData = Array.from({ length: WAKE_POINTS }, () => new THREE.Vector4(99999, 99999, 0, 0));
    this.remoteBoatPosSpd = Array.from({ length: MAX_REMOTE_WAKES }, () => new THREE.Vector4(99999, 0, 99999, 0));
    this.remoteBoatFwd = Array.from({ length: MAX_REMOTE_WAKES }, () => new THREE.Vector2(0, -1));
    this.remoteBoatScale = Array.from({ length: MAX_REMOTE_WAKES }, () => new THREE.Vector2(1, 1));

    const dummyData = new Uint8Array([142, 162, 179, 255]);
    const dummyTex = new THREE.DataTexture(dummyData, 1, 1, THREE.RGBAFormat);
    dummyTex.needsUpdate = true;

    const oceanNormalMap = createOceanNormalTexture(512);
    const oceanFoamMap = createOceanFoamTexture(512);

    this.material = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uRippleDrift: { value: 0 },
        uWindSpeed: { value: 15 },
        uWindTravelDir: { value: new THREE.Vector2(0, 1) },
        uSunDir: { value: new THREE.Vector3(0.4, 0.35, -0.85).normalize() },
        uSunColor: { value: new THREE.Color(0xfff1d6) },
        uSkyHorizon: { value: new THREE.Color(0x8ea2b3) },
        uSkyZenith: { value: new THREE.Color(0x3b5875) },
        uSkyEnvMap: { value: dummyTex },
        uHasSkyEnv: { value: 0 },
        uNormalMap: { value: oceanNormalMap },
        uFoamMap: { value: oceanFoamMap },
        uReflectionMap: { value: dummyTex },
        uReflectMatrix: { value: new THREE.Matrix4() },
        uHasReflection: { value: 0 },
        uRefractionMap: { value: dummyTex },
        uRefractionDepth: { value: dummyTex },
        uHasRefraction: { value: 0 },
        uCameraNear: { value: 0.2 },
        uCameraFar: { value: 36000.0 },
        uDetailOctaves: { value: 3 },
        uMobileFast: { value: 0 },
        uEnableRefraction: { value: 1 },
        uFogColor: { value: new THREE.Color(0x8fa3b4) },
        uFogDensity: { value: 0.00022 },
        uDaylight: { value: 1.0 },
        uTwilight: { value: 0.0 },
        uCloudCover: { value: 0.38 },
        uBathymetry: { value: bathymetryTex },
        uWorldHalfSize: { value: worldHalfSize },
        uFreshwater: { value: isFreshwater ? 1.0 : 0.0 },
        uTropical: { value: isTropical ? 1.0 : 0.0 },
        uSeabedSeed: { value: new THREE.Vector2(Math.random() * 1400 - 700, Math.random() * 1400 - 700) },
        uWake: { value: this.wakeData },
        uBoatPos: { value: new THREE.Vector3() },
        uBoatFwd: { value: new THREE.Vector2(0, -1) },
        uBoatSpeedNorm: { value: 0 },
        uBoatSpeedKts: { value: 0 },
        uIsFifeBoat: { value: 0 },
        uBoatScale: { value: new THREE.Vector2(1.0, 1.0) },
        uHullBounds: { value: new THREE.Vector4(-7.43, 7.39, 1.91, 1.35) },
        uHullFreeboard: { value: 1.15 },
        uHullProf0: { value: new THREE.Vector4(1.01, 1.35, 1.53, 1.61) },
        uHullProf1: { value: new THREE.Vector4(1.74, 1.81, 1.89, 1.91) },
        uHullProf2: { value: new THREE.Vector4(1.90, 1.89, 1.83, 1.66) },
        uHullProf3: { value: new THREE.Vector4(1.47, 1.17, 0.81, 0.37) },
        uTotalDist: { value: 0 },
        uRemoteBoatCount: { value: 0 },
        uRemoteBoatsPosSpd: { value: this.remoteBoatPosSpd },
        uRemoteBoatsFwd: { value: this.remoteBoatFwd },
        uRemoteBoatsScale: { value: this.remoteBoatScale },
        uSunShadowMap: { value: dummyTex },
        uSunShadowMatrix: { value: new THREE.Matrix4() },
        uSunShadowTexel: { value: new THREE.Vector2(1 / 2048, 1 / 2048) },
        uHasSunShadow: { value: 0 },
      },
      vertexShader: /* glsl */ `
        uniform float uTime;
        uniform float uWindSpeed;
        uniform vec2 uWindTravelDir;
        uniform sampler2D uBathymetry;
        uniform float uWorldHalfSize;
        uniform float uFreshwater;
        uniform vec4 uWake[${WAKE_POINTS}];
        uniform vec3 uBoatPos;
        uniform vec2 uBoatFwd;
        uniform float uBoatSpeedNorm;
        uniform float uBoatSpeedKts;
        uniform float uIsFifeBoat;
        uniform vec2 uBoatScale;
        uniform vec4 uHullBounds;
        uniform float uHullFreeboard;
        uniform vec4 uHullProf0;
        uniform vec4 uHullProf1;
        uniform vec4 uHullProf2;
        uniform vec4 uHullProf3;
        uniform float uTotalDist;
        uniform float uRemoteBoatCount;
        uniform vec4 uRemoteBoatsPosSpd[${MAX_REMOTE_WAKES}];
        uniform vec2 uRemoteBoatsFwd[${MAX_REMOTE_WAKES}];
        uniform vec2 uRemoteBoatsScale[${MAX_REMOTE_WAKES}];
        uniform mat4 uReflectMatrix;

        varying vec3 vWorldPos;
        varying vec3 vNormal;
        varying vec4 vReflectCoord;
        varying vec4 vClipPos;
        varying float vViewDepth;
        varying float vJacobianFoam;
        varying float vBreakerFace;
        varying float vCrestHeight;
        varying float vDepth;
        varying float vShelter;
        varying float vRockSlope;
        varying float vWakeRidge;
        varying float vWakeTurbulence;

        void evalWave(
          vec2 pos,
          vec2 localDir,
          float wavelength,
          float ampFactor,
          float steepness,
          float speedMult,
          float baseAmp,
          float skewAmt,
          vec2 rotX,
          vec2 rotZ,
          inout vec3 disp,
          inout vec3 tangentX,
          inout vec3 tangentZ
        ) {
          vec2 dir = normalize(localDir.x * rotX + localDir.y * rotZ);
          float k = 6.2831853 / wavelength;
          float c = sqrt(9.81 / k) * speedMult;
          float amp = baseAmp * ampFactor;
          float q = min(0.82, steepness) / (k * max(amp, 0.001) * 10.0);
          float phase = k * dot(dir, pos) - c * k * uTime;
          float s = sin(phase);
          float co = cos(phase);

          // 2nd-harmonic Stokes / forward-pitched breaker asymmetry (sharp crests, steep downwind face)
          float hSkew = 0.0;
          float dhSkew = 0.0;
          float ySkew = 0.0;
          float dySkew = 0.0;
          if (skewAmt > 0.001) {
            float phH = 2.0 * phase - 0.65;
            hSkew = skewAmt * 0.24 * sin(phH);
            dhSkew = skewAmt * 0.48 * cos(phH);
            float phY = 2.0 * phase - 0.92;
            ySkew = skewAmt * 0.20 * sin(phY);
            dySkew = skewAmt * 0.40 * cos(phY);
          }

          disp.x += q * amp * dir.x * (co + hSkew);
          disp.z += q * amp * dir.y * (co + hSkew);
          disp.y += amp * (s + ySkew);

          float wa = k * amp;
          float dHoriz = -s + dhSkew;
          float dVert = co + dySkew;
          tangentX += vec3(q * dir.x * dir.x * wa * dHoriz, dir.x * wa * dVert, q * dir.x * dir.y * wa * dHoriz);
          tangentZ += vec3(q * dir.x * dir.y * wa * dHoriz, dir.y * wa * dVert, q * dir.y * dir.y * wa * dHoriz);
        }

        // Fast branchless analytical waterline half-beam conforming to each vessel's exact stern, bow & beam
        float evalExactHalfBeam(float fwd) {
          float sternF = uHullBounds.x;
          float bowF = uHullBounds.y;
          if (fwd <= sternF || fwd >= bowF) return 0.0;
          float u = (fwd - sternF) / max(1.0, bowF - sternF);
          float maxHb = uHullBounds.z;
          float sternHb = uHullProf0.x;
          if (u < 0.52) {
            return mix(sternHb, maxHb, pow(sin((u / 0.52) * 1.5707963), 0.78));
          }
          float uBow = (u - 0.52) / 0.48;
          return maxHb * pow(max(0.0, 1.0 - pow(uBow, 1.95)), 0.68);
        }

        // Legacy generic half-beam curve used for remote multiplayer boats
        float evalHullHalfBeam(float fwd) {
          if (fwd < -7.2 || fwd > 7.5) return 0.0;
          float bt = clamp((fwd + 7.13) / 14.53, 0.0, 1.0);
          if (bt < 0.54) {
            return 1.24 + (1.955 - 1.24) * pow(sin((bt / 0.54) * 1.5707963), 0.85);
          }
          float uBow = (bt - 0.54) / 0.46;
          return 1.955 * pow(max(0.0, 1.0 - pow(uBow, 1.82)), 0.68);
        }

        // Evaluates Froude-scaled displacement bow wave, Bernoulli trough & curved Kelvin wake
        void evalWakeHeight(vec2 p, out float wakeH, out float ridgeMask, out float turbMask) {
          wakeH = 0.0;
          ridgeMask = 0.0;
          turbMask = 0.0;

          float sternF = uHullBounds.x;
          float bowF = uHullBounds.y;
          float hullSpan = max(10.0, bowF - sternF);
          float lenScale = max(1.0, hullSpan / 14.8);
          float beamScale = max(0.85, uHullBounds.z / 1.91);
          float maxWakeR = min(145.0, max(95.0, hullSpan * 2.4));

          float dBoat = length(p - uBoatPos.xz);
          if (dBoat <= maxWakeR) {
            vec2 right = vec2(-uBoatFwd.y, uBoatFwd.x);
            vec2 rel = p - uBoatPos.xz;
            float fwd = dot(rel, uBoatFwd);
            float side = abs(dot(rel, right));

            // 1. Speed-accurate hull displacement pressure field conforming to the EXACT 3D hull waterline!
            float speedKts = uBoatSpeedKts;
            float speedMs = speedKts * 0.514444;
            float froudeE = clamp(pow(max(0.0, speedKts - 0.35) / 5.8, 1.42), 0.0, 1.85);
            float foamSpdScale = smoothstep(1.8, 5.8, speedKts);
            float dispScale = pow(max(1.0, beamScale), 0.52);

            float aftLimit = sternF - hullSpan * 0.55;
            float bowLimit = bowF + hullSpan * 0.28;
            if (froudeE > 0.004 && fwd > aftLimit && fwd < bowLimit) {
              float hullEndFade = smoothstep(aftLimit, sternF - hullSpan * 0.16, fwd)
                                * smoothstep(bowLimit, bowF + hullSpan * 0.10, fwd);
              float hbExact = evalExactHalfBeam(clamp(fwd, sternF, bowF));
              float hb = fwd < sternF ? uHullProf0.x * smoothstep(aftLimit, sternF, fwd) : hbExact;
              float hullLambda = clamp(6.2831853 * speedMs * speedMs / 9.81, 2.0, 15.5) * pow(lenScale, 0.45);
              float kHull = 6.2831853 / hullLambda;

              // Primary curved bow crest ("bone in her teeth") peeling strictly AT the cutwater stem & bow cheeks (never ahead of the bow!)
              float bowCut = bowF - 0.35 * lenScale;
              float aftFromBow = max(0.0, bowCut - fwd);
              float aftNorm = aftFromBow / lenScale;
              float crestTrack = hb + 0.10 * beamScale + pow(aftNorm, 1.14) * 0.26 * beamScale;
              float distBow = (side - crestTrack) / beamScale;
              float bowWidth = 0.62 + 0.15 * aftNorm;
              float primaryBow = exp(-(distBow * distBow) / (bowWidth * bowWidth))
                               * smoothstep(bowCut + 0.22 * lenScale, bowCut - 0.80 * lenScale, fwd) * exp(-aftNorm * 0.115);

              // Secondary bow shoulder diverging ripple outside primary crest
              float secPhase = (aftFromBow * 0.55 + max(0.0, side - crestTrack) * 0.85) * kHull;
              float secBow = cos(secPhase) * exp(-max(0.0, distBow) * 0.42)
                           * smoothstep(bowCut - 0.10 * lenScale, bowCut - 2.1 * lenScale, fwd) * smoothstep(-0.3, 1.6, distBow) * exp(-aftNorm * 0.15) * 0.32;

              // Midships Bernoulli drawdown trough hugging the EXACT beam waterline curve
              float outDist = max(0.0, side - hb) / beamScale;
              float midU = clamp((fwd - sternF) / hullSpan, 0.0, 1.0);
              float midEnv = smoothstep(0.08, 0.36, midU) * smoothstep(0.92, 0.62, midU);
              float bernoulli = exp(-outDist * outDist * 0.42) * midEnv * exp(-outDist * 0.30);

              // Stern quarter wave crest rejoining cleanly right at the EXACT stern waterline exit
              float sternHb = max(0.55, uHullProf0.x * 0.65);
              float sternDist = length(vec2((fwd - sternF) / (1.65 * lenScale), (side - sternHb) / max(0.8, beamScale)));
              float sternLift = exp(-sternDist * sternDist * 0.34);

              // Exclude interior displacement spike strictly inside the hull cavity
              float outsideHull = smoothstep(max(0.0, hb - 0.45 * beamScale), hb + 0.12 * beamScale, side)
                                + smoothstep(sternF + 0.2 * lenScale, sternF - 0.4 * lenScale, fwd)
                                + smoothstep(bowF - 0.2 * lenScale, bowF + 0.4 * lenScale, fwd);
              outsideHull = clamp(outsideHull, 0.0, 1.0);

              wakeH += (0.40 * primaryBow + 0.24 * secBow - 0.14 * bernoulli + 0.18 * sternLift) * froudeE * dispScale * hullEndFade * outsideHull;
              ridgeMask = max(ridgeMask, primaryBow * foamSpdScale * min(1.45, dispScale) * hullEndFade * outsideHull);
            }

            // 2. Continuous segment-projected Froude Kelvin V-Wake & Transverse Stern Waves along uWake[32]
            float bestDist2 = 1e9;
            float bestAlong = 0.0;
            float bestSide = 0.0;
            float bestSpdKts = 0.0;

            for (int i = 0; i < ${WAKE_POINTS - 1}; i++) {
              vec4 wa = uWake[i];
              vec4 wb = uWake[i + 1];
              if (wb.w < 0.05) continue;
              vec2 seg = wb.xy - wa.xy;
              float segLenSq = dot(seg, seg);
              if (segLenSq < 1e-4) continue;
              float t = clamp(dot(p - wa.xy, seg) / segLenSq, 0.0, 1.0);
              vec2 closest = wa.xy + seg * t;
              vec2 diff = p - closest;
              float d2 = dot(diff, diff);
              if (d2 < bestDist2) {
                bestDist2 = d2;
                bestSide = sqrt(d2);
                bestAlong = max(0.0, uTotalDist - mix(wa.z, wb.z, t));
                bestSpdKts = mix(wa.w, wb.w, t);
              }
            }

            float wakeLenS = max(1.0, uBoatScale.x);
            float wakeBeamS = max(1.0, uBoatScale.y);
            float maxWakeDist2 = 680.0 * wakeLenS * wakeLenS;
            if (bestDist2 < maxWakeDist2 && bestSpdKts > 0.8) {
              float ptE = clamp(pow(max(0.0, bestSpdKts - 0.4) / 5.8, 1.42), 0.0, 1.55);
              float ptMs = max(0.6, bestSpdKts * 0.514444);
              // Keep transverse wavelength >= 6m (kTrans <= 1.05) so vertex displacement NEVER aliases against the radial mesh!
              float kTrans = clamp(9.81 / max(ptMs * ptMs, 2.5), 0.35, 1.05);
              float alongS = bestAlong / wakeLenS;
              float sideW = bestSide / wakeBeamS;
              float sternBlend = smoothstep(0.0, 1.6, alongS);
              // Smooth radial & tail-end fadeouts eliminate any hard clipping crease or normal spike behind the stern
              float radialFade = 1.0 - smoothstep(maxWakeDist2 * 0.55, maxWakeDist2 * 0.98, bestDist2);
              float tailFade = 1.0 - smoothstep(34.0, 62.0, alongS);
              float wakeFade = radialFade * tailFade;
              float decay = (ptE / sqrt(1.0 + alongS * 0.18)) * wakeFade;

              // 19.47 deg Kelvin cusp arm starting cleanly AT the transom (smooth non-aliasing crest!)
              float vArm = 0.42 + alongS * 0.335;
              float armEnv = exp(-pow((sideW - vArm) / (0.78 + alongS * 0.065), 2.0));
              float echelon = 0.86 + 0.14 * cos(kTrans * (alongS * 0.58 + sideW * 0.82));
              float ridge1 = armEnv * echelon * (0.82 + 0.18 * sternBlend);

              float dArm2 = sideW - (vArm + 2.2);
              float ridge2 = exp(-dArm2 * dArm2 * 0.38) * (0.75 + 0.25 * cos(kTrans * (alongS * 0.52 + sideW * 0.85))) * 0.16 * sternBlend * exp(-alongS * 0.07);

              // Subtle, smooth transverse stern swell (never a high-frequency corrugated washboard!)
              float insideCone = 1.0 - smoothstep(vArm * 0.65, vArm * 1.02, sideW);
              float transWave = cos(alongS * kTrans) * insideCone * 0.075 * sternBlend * exp(-alongS * 0.085);
              float sternCore = exp(-sideW * sideW * 0.58) * exp(-alongS * 0.060);

              wakeH += (0.24 * ridge1 + 0.10 * ridge2 + transWave) * decay * pow(wakeBeamS, 0.38);
              float ptFoam = smoothstep(1.8, 5.8, bestSpdKts) * wakeFade;
              ridgeMask = max(ridgeMask, max(0.0, ridge1) * ptFoam * 0.64 * exp(-alongS * 0.062) * min(1.35, pow(wakeBeamS, 0.35)));
              turbMask = max(turbMask, sternCore * smoothstep(1.6, 5.4, bestSpdKts) * exp(-alongS * 0.044) * wakeFade);
            }
          }

          // 3. Analytical bow & Kelvin V-wakes for up to 6 nearby multiplayer fleet vessels
          for (int rb = 0; rb < ${MAX_REMOTE_WAKES}; rb++) {
            if (float(rb) >= uRemoteBoatCount) break;
            vec4 rps = uRemoteBoatsPosSpd[rb];
            float rSpd = rps.w;
            if (rSpd < 0.35) continue;
            vec2 rScale = uRemoteBoatsScale[rb];
            vec2 rRel = p - rps.xz;
            float maxR = 80.0 * rScale.x;
            if (dot(rRel, rRel) > maxR * maxR) continue;

            vec2 rFwdV = uRemoteBoatsFwd[rb];
            vec2 rRight = vec2(-rFwdV.y, rFwdV.x);
            float rFwd = dot(rRel, rFwdV) / rScale.x;
            float rSide = abs(dot(rRel, rRight)) / rScale.y;

            float rFroude = clamp(pow(max(0.0, rSpd - 0.35) / 5.8, 1.42), 0.0, 1.85);
            float rFoamSpd = smoothstep(1.8, 5.8, rSpd);

            if (rFroude > 0.004 && rFwd > -10.5 && rFwd < 9.5) {
              float rHb = evalHullHalfBeam(clamp(rFwd, -7.1, 7.35));
              float rMs = rSpd * 0.514444;
              float rK = 6.2831853 / clamp(6.2831853 * rMs * rMs / 9.81, 2.0, 15.5);

              float aftBow = max(0.0, 7.30 - rFwd);
              float crestTrack = rHb + 0.12 + pow(aftBow, 1.16) * 0.27;
              float distBow = rSide - crestTrack;
              float bowW = 0.68 + 0.14 * aftBow;
              float pBow = exp(-(distBow * distBow) / (bowW * bowW))
                         * smoothstep(8.35, 6.95, rFwd) * exp(-aftBow * 0.13);
              float sBow = cos((aftBow * 0.55 + max(0.0, distBow) * 0.85) * rK)
                         * exp(-max(0.0, distBow) * 0.42)
                         * smoothstep(7.8, 5.2, rFwd) * smoothstep(-0.3, 1.6, distBow) * exp(-aftBow * 0.16) * 0.34;
              float outDist = max(0.0, rSide - rHb);
              float bern = exp(-outDist * outDist * 0.48)
                         * smoothstep(-4.8, -1.6, rFwd) * smoothstep(4.6, 1.2, rFwd) * exp(-outDist * 0.35);
              float sternD = length(vec2((rFwd + 6.9) * 0.65, rSide - 0.75));
              float sLift = exp(-sternD * sternD * 0.32);

              wakeH += (0.40 * pBow + 0.24 * sBow - 0.15 * bern + 0.18 * sLift) * rFroude;
              ridgeMask = max(ridgeMask, pBow * rFoamSpd);
            }

            if (rSpd > 0.8 && rFwd < -5.8 && rFwd > -74.0) {
              float along = max(0.0, -6.2 - rFwd);
              float rMs = max(0.6, rSpd * 0.514444);
              float kTrans = clamp(9.81 / max(rMs * rMs, 2.5), 0.35, 1.05);
              float sternBlend = smoothstep(0.0, 1.6, along);
              float rTailFade = 1.0 - smoothstep(42.0, 72.0, along);
              float decay = (rFroude / sqrt(1.0 + along * 0.18)) * rTailFade;

              float vArm = 1.02 + along * 0.353;
              float armEnv = exp(-pow((rSide - vArm) / (0.85 + along * 0.065), 2.0));
              float echelon = 0.86 + 0.14 * cos(kTrans * (along * 0.58 + rSide * 0.82));
              float ridge1 = armEnv * echelon * (0.35 + 0.65 * sternBlend);

              float dArm2 = rSide - (vArm + 2.2);
              float ridge2 = exp(-dArm2 * dArm2 * 0.38) * (0.75 + 0.25 * cos(kTrans * (along * 0.52 + rSide * 0.85))) * 0.16 * sternBlend * exp(-along * 0.07);

              float insideCone = 1.0 - smoothstep(vArm * 0.65, vArm * 1.02, rSide);
              float transWave = cos(along * kTrans) * insideCone * 0.075 * sternBlend * exp(-along * 0.085);
              float sternCore = exp(-rSide * rSide * 0.68) * exp(-along * 0.065);

              wakeH += (0.24 * ridge1 + 0.10 * ridge2 + transWave) * decay;
              ridgeMask = max(ridgeMask, max(0.0, ridge1) * rFoamSpd * exp(-along * 0.055) * rTailFade);
              turbMask = max(turbMask, sternCore * smoothstep(1.6, 5.4, rSpd) * exp(-along * 0.042));
            }
          }
        }

        void main() {
          vec4 worldBase = modelMatrix * vec4(position, 1.0);
          vec2 p = worldBase.xz;

          vec2 bathUv = clamp((p + uWorldHalfSize) / (2.0 * uWorldHalfSize), 0.0, 1.0);
          vec4 bath = texture2D(uBathymetry, bathUv);
          float terrainH = bath.r * 90.0 - 35.0;
          float shelter = bath.g;
          vDepth = -terrainH;
          vShelter = shelter;
          vRockSlope = bath.b;

          float shallowAtten = clamp(vDepth / 4.2, 0.14, 1.0);
          float shoalBoost = 1.0 + 0.34 * smoothstep(8.5, 2.0, vDepth) * smoothstep(0.15, 1.8, vDepth) * shelter * (1.0 - uFreshwater * 0.7);
          float windMs = uWindSpeed * 0.514444;
          float galeT = smoothstep(16.0, 38.0, uWindSpeed);
          float harborCalm = mix(0.22, 1.0, smoothstep(0.22, 0.58, shelter));
          float baseAmp = (0.24 + 0.019 * windMs * windMs * (1.0 + 0.58 * galeT)) * shelter * harborCalm * shallowAtten * shoalBoost * mix(1.0, 0.56, uFreshwater);

          float camDist = length(p - cameraPosition.xz);
          float distFade = 1.0 - smoothstep(2200.0, 14000.0, camDist);
          // Distance-based wave detail LOD: full sharp breaking crests near the boat, progressively simpler far away
          float nearDetail = 1.0 - smoothstep(140.0, 520.0, camDist);
          float midDetail = 1.0 - smoothstep(420.0, 1400.0, camDist);
          baseAmp *= distFade;

          vec2 rotX = uWindTravelDir;
          vec2 rotZ = vec2(-uWindTravelDir.y, uWindTravelDir.x);

          vec3 disp = vec3(0.0);
          vec3 tx = vec3(1.0, 0.0, 0.0);
          vec3 tz = vec3(0.0, 0.0, 1.0);

          float chopBoost = 1.0 + 0.45 * galeT;
          float steepMult = mix(1.18, 2.33, galeT * shelter);
          float breakSkew = galeT * shelter * mix(1.0, 0.35, uFreshwater) * (0.25 + 0.75 * midDetail);

          evalWave(p, vec2(0.996,  0.087), 165.0, 0.355, 0.28 * steepMult, 1.00, baseAmp, breakSkew, rotX, rotZ, disp, tx, tz);
          evalWave(p, vec2(0.982, -0.191), 118.0, 0.250, 0.27 * steepMult, 1.02, baseAmp, breakSkew, rotX, rotZ, disp, tx, tz);
          evalWave(p, vec2(0.951,  0.309),  84.0, 0.165 * chopBoost, 0.26 * steepMult, 1.04, baseAmp, breakSkew, rotX, rotZ, disp, tx, tz);
          evalWave(p, vec2(0.914, -0.407),  58.0, 0.110 * chopBoost, 0.25 * steepMult, 1.07, baseAmp, breakSkew * 0.72, rotX, rotZ, disp, tx, tz);
          if (midDetail > 0.01) {
            float mAmp = baseAmp * midDetail;
            evalWave(p, vec2(0.857,  0.515),  39.0, 0.068 * chopBoost, 0.24 * steepMult, 1.10, mAmp, breakSkew * 0.72, rotX, rotZ, disp, tx, tz);
            evalWave(p, vec2(0.819, -0.574),  25.5, 0.042 * chopBoost, 0.22 * steepMult, 1.14, mAmp, breakSkew * 0.72, rotX, rotZ, disp, tx, tz);
            evalWave(p, vec2(0.766,  0.643),  16.8, 0.026 * chopBoost, 0.20 * steepMult, 1.18, mAmp, 0.0, rotX, rotZ, disp, tx, tz);
          }
          if (nearDetail > 0.01) {
            float nAmp = baseAmp * nearDetail;
            evalWave(p, vec2(0.788, -0.616),  11.2, 0.015, 0.18 * steepMult, 1.22, nAmp, 0.0, rotX, rotZ, disp, tx, tz);
            evalWave(p, vec2(0.848,  0.530),   7.4, 0.009, 0.16 * steepMult, 1.26, nAmp, 0.0, rotX, rotZ, disp, tx, tz);
            evalWave(p, vec2(0.891, -0.454),   4.8, 0.005, 0.14 * steepMult, 1.30, nAmp, 0.0, rotX, rotZ, disp, tx, tz);
          }

          // True surface Jacobian compression + forward-facing breaker slope (Beaufort Force 4-8 calibrated!)
          float jac = tx.x * tz.z - tx.z * tz.x;
          float windFactor = smoothstep(9.5, 19.5, uWindSpeed) * (0.35 + 0.65 * shelter);
          vec3 waveN = normalize(cross(tz, tx));
          float slopeSteep = 1.0 - clamp(waveN.y, 0.0, 1.0);
          float downwindFace = clamp(dot(waveN.xz, uWindTravelDir), 0.0, 1.0);
          // Normalize crest height by local sea-state amplitude so Force 4-5 (14-21 kts) pops crisp scattered white horses!
          float relCrest = disp.y / max(0.32, baseAmp * 0.62);
          float crestMask = smoothstep(0.18, 0.82, relCrest);
          float slopeBreak = smoothstep(0.004, 0.045, slopeSteep) * (0.68 + 0.32 * galeT);
          float crestComp = smoothstep(0.012, 0.19, 1.0 - jac);
          float crestSpill = smoothstep(0.24, 0.92, relCrest) * smoothstep(11.0, 21.0, uWindSpeed) * 0.85;
          vJacobianFoam = clamp((crestComp * 0.92 + slopeBreak * 0.95 + crestSpill) * crestMask, 0.0, 1.0) * windFactor;
          // Dedicated spilling-breaker front face mask (strongest on steep forward-pitched crests!)
          float frontFaceSteep = smoothstep(0.05, 0.28, downwindFace) * smoothstep(0.16, 0.78, relCrest);
          vBreakerFace = clamp((crestComp * 0.78 + frontFaceSteep * 1.05) * (0.55 + 0.45 * galeT) * windFactor, 0.0, 1.0);
          vCrestHeight = disp.y;

          // Add 3D bow wave & Kelvin V-wake displacement + slope perturbation at the ACTUAL displaced water position
          // (p + disp.xz) so Gerstner horizontal swell drift NEVER shifts the bow wave 1.5-2m ahead of the stem!
          vec2 pWake = p + disp.xz;
          float wH = 0.0, wRidge = 0.0, wTurb = 0.0;
          evalWakeHeight(pWake, wH, wRidge, wTurb);
          if (abs(wH) > 0.001) {
            float wHx, wHz, d1, d2;
            evalWakeHeight(pWake + vec2(0.35, 0.0), wHx, d1, d2);
            evalWakeHeight(pWake + vec2(0.0, 0.35), wHz, d1, d2);
            disp.y += wH;
            tx.y += (wHx - wH) / 0.35;
            tz.y += (wHz - wH) / 0.35;
          }

          vec3 finalWorld = worldBase.xyz + disp;

          // Ocean surface stays 100% continuous outside the hull (zero 2D cutout holes under lifted bows/sterns!).
          // Interior hull dryness is handled with millimeter 3D precision by the hardware depth-mask in TallyHoBoat.

          for (int rb = 0; rb < ${MAX_REMOTE_WAKES}; rb++) {
            if (float(rb) >= uRemoteBoatCount) break;
            vec4 rps = uRemoteBoatsPosSpd[rb];
            vec2 rScale = uRemoteBoatsScale[rb];
            vec2 rRel = finalWorld.xz - rps.xz;
            float maxCapR = 10.0 * rScale.x;
            if (dot(rRel, rRel) > maxCapR * maxCapR) continue;
            vec2 rFwdV = uRemoteBoatsFwd[rb];
            vec2 rRight = vec2(-rFwdV.y, rFwdV.x);
            float rFwd = dot(rRel, rFwdV) / rScale.x;
            float rSide = abs(dot(rRel, rRight)) / rScale.y;
            if (rFwd > -6.45 && rFwd < 0.95) {
              float bt = clamp((rFwd + 7.13) / 14.53, 0.0, 1.0);
              float hb = 1.24 + (1.955 - 1.24) * pow(sin(min(1.0, bt / 0.54) * 1.5707963), 0.85);
              float maxWellHalf = mix(min(0.86, hb * 0.66), min(hb - 0.24, 1.28), smoothstep(-4.15, -3.75, rFwd));
              float inInterior = 1.0 - smoothstep(maxWellHalf * 0.72, maxWellHalf, rSide);
              float endFade = smoothstep(-6.45, -6.10, rFwd) * (1.0 - smoothstep(0.60, 0.95, rFwd));
              float soleCapY = mix(rps.y - 0.15, rps.y - 1.15, smoothstep(-4.15, -3.75, rFwd));
              float cappedY = min(finalWorld.y, soleCapY);
              finalWorld.y = mix(finalWorld.y, cappedY, inInterior * endFade);
            }
          }

          vWorldPos = finalWorld;
          vNormal = normalize(cross(tz, tx));
          vReflectCoord = uReflectMatrix * vec4(finalWorld.x, 0.0, finalWorld.z, 1.0);
          vWakeRidge = wRidge;
          vWakeTurbulence = wTurb;

          vec4 mvPos = viewMatrix * vec4(finalWorld, 1.0);
          vViewDepth = -mvPos.z;
          vClipPos = projectionMatrix * mvPos;
          gl_Position = vClipPos;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform float uRippleDrift;
        uniform float uWindSpeed;
        uniform vec2 uWindTravelDir;
        uniform vec3 uSunDir;
        uniform vec3 uSunColor;
        uniform vec3 uSkyHorizon;
        uniform vec3 uSkyZenith;
        uniform sampler2D uSkyEnvMap;
        uniform float uHasSkyEnv;
        uniform sampler2D uNormalMap;
        uniform sampler2D uFoamMap;
        uniform sampler2D uReflectionMap;
        uniform float uHasReflection;
        uniform sampler2D uRefractionMap;
        uniform sampler2D uRefractionDepth;
        uniform float uHasRefraction;
        uniform float uCameraNear;
        uniform float uCameraFar;
        uniform float uDetailOctaves;
        uniform float uMobileFast;
        uniform float uEnableRefraction;
        uniform vec3 uFogColor;
        uniform float uFogDensity;
        uniform float uDaylight;
        uniform float uTwilight;
        uniform float uCloudCover;
        uniform sampler2D uBathymetry;
        uniform float uWorldHalfSize;
        uniform float uFreshwater;
        uniform float uTropical;
        uniform vec2 uSeabedSeed;
        uniform vec3 uBoatPos;
        uniform vec2 uBoatFwd;
        uniform float uBoatSpeedNorm;
        uniform float uBoatSpeedKts;
        uniform float uIsFifeBoat;
        uniform vec2 uBoatScale;
        uniform vec4 uHullBounds;
        uniform float uHullFreeboard;
        uniform vec4 uHullProf0;
        uniform vec4 uHullProf1;
        uniform vec4 uHullProf2;
        uniform vec4 uHullProf3;
        uniform float uRemoteBoatCount;
        uniform vec4 uRemoteBoatsPosSpd[${MAX_REMOTE_WAKES}];
        uniform vec2 uRemoteBoatsFwd[${MAX_REMOTE_WAKES}];
        uniform vec2 uRemoteBoatsScale[${MAX_REMOTE_WAKES}];
        uniform sampler2D uSunShadowMap;
        uniform mat4 uSunShadowMatrix;
        uniform vec2 uSunShadowTexel;
        uniform float uHasSunShadow;

        #include <packing>

        float sampleSunWaterShadow(vec3 worldPos, vec3 waveN) {
          if (uHasSunShadow < 0.5) return 0.0;
          vec4 sc = uSunShadowMatrix * vec4(worldPos + vec3(0.0, 0.08, 0.0), 1.0);
          vec3 proj = sc.xyz / max(sc.w, 0.0001);
          if (proj.x <= 0.02 || proj.x >= 0.98 || proj.y <= 0.02 || proj.y >= 0.98 || proj.z <= 0.0 || proj.z >= 1.0) {
            return 0.0;
          }
          float edge = smoothstep(0.02, 0.10, proj.x) * smoothstep(0.98, 0.90, proj.x)
                     * smoothstep(0.02, 0.10, proj.y) * smoothstep(0.98, 0.90, proj.y);
          // Tighten shadow penumbra & bias at grazing sunset angles so 1 texel doesn't stretch 20m along the water behind the stern!
          float lowSunTight = mix(0.24, 1.0, smoothstep(0.02, 0.26, uSunDir.y));
          vec2 uvBase = proj.xy + waveN.xz * (0.0020 * lowSunTight);
          float bias = mix(0.00045, 0.0012, lowSunTight);
          vec2 r1 = uSunShadowTexel * (4.5 * lowSunTight);
          vec2 r2 = uSunShadowTexel * (10.0 * lowSunTight);
          float occ = 0.0;
          // Center (weight 2.0)
          occ += ((proj.z - bias > unpackRGBAToDepth(texture2D(uSunShadowMap, uvBase))) ? 1.0 : 0.0) * 2.0;
          // Inner ring (4 taps, weight 1.35 each)
          occ += ((proj.z - bias > unpackRGBAToDepth(texture2D(uSunShadowMap, uvBase + vec2( r1.x,  r1.y)))) ? 1.0 : 0.0) * 1.35;
          occ += ((proj.z - bias > unpackRGBAToDepth(texture2D(uSunShadowMap, uvBase + vec2(-r1.x,  r1.y)))) ? 1.0 : 0.0) * 1.35;
          occ += ((proj.z - bias > unpackRGBAToDepth(texture2D(uSunShadowMap, uvBase + vec2( r1.x, -r1.y)))) ? 1.0 : 0.0) * 1.35;
          occ += ((proj.z - bias > unpackRGBAToDepth(texture2D(uSunShadowMap, uvBase + vec2(-r1.x, -r1.y)))) ? 1.0 : 0.0) * 1.35;
          // Outer soft penumbra ring (8 taps, weight 0.75 each)
          occ += ((proj.z - bias > unpackRGBAToDepth(texture2D(uSunShadowMap, uvBase + vec2( r2.x,  0.0)))) ? 1.0 : 0.0) * 0.75;
          occ += ((proj.z - bias > unpackRGBAToDepth(texture2D(uSunShadowMap, uvBase + vec2(-r2.x,  0.0)))) ? 1.0 : 0.0) * 0.75;
          occ += ((proj.z - bias > unpackRGBAToDepth(texture2D(uSunShadowMap, uvBase + vec2( 0.0,  r2.y)))) ? 1.0 : 0.0) * 0.75;
          occ += ((proj.z - bias > unpackRGBAToDepth(texture2D(uSunShadowMap, uvBase + vec2( 0.0, -r2.y)))) ? 1.0 : 0.0) * 0.75;
          occ += ((proj.z - bias > unpackRGBAToDepth(texture2D(uSunShadowMap, uvBase + vec2( r2.x * 0.71,  r2.y * 0.71)))) ? 1.0 : 0.0) * 0.75;
          occ += ((proj.z - bias > unpackRGBAToDepth(texture2D(uSunShadowMap, uvBase + vec2(-r2.x * 0.71,  r2.y * 0.71)))) ? 1.0 : 0.0) * 0.75;
          occ += ((proj.z - bias > unpackRGBAToDepth(texture2D(uSunShadowMap, uvBase + vec2( r2.x * 0.71, -r2.y * 0.71)))) ? 1.0 : 0.0) * 0.75;
          occ += ((proj.z - bias > unpackRGBAToDepth(texture2D(uSunShadowMap, uvBase + vec2(-r2.x * 0.71, -r2.y * 0.71)))) ? 1.0 : 0.0) * 0.75;
          // Smooth S-curve feathering so penumbra feels airy and natural on moving water
          float softShadow = occ / 13.4;
          return smoothstep(0.04, 0.96, softShadow) * edge;
        }

        varying vec3 vWorldPos;
        varying vec3 vNormal;
        varying vec4 vReflectCoord;
        varying vec4 vClipPos;
        varying float vViewDepth;
        varying float vJacobianFoam;
        varying float vBreakerFace;
        varying float vCrestHeight;
        varying float vDepth;
        varying float vShelter;
        varying float vRockSlope;
        varying float vWakeRidge;
        varying float vWakeTurbulence;

        // Multi-cascade rotated spectral ocean normal sampling (FFT-inspired multi-directional facets, zero tiling seams)
        vec3 sampleSpectralNormals(vec2 p, float dist, float windNorm, float shelter) {
          float detailFade = 1.0 - smoothstep(140.0, 2600.0, dist);
          if (detailFade <= 0.002) return vec3(0.0);

          vec2 windPerp = vec2(-uWindTravelDir.y, uWindTravelDir.x);
          vec2 ap = vec2(dot(p, uWindTravelDir), dot(p, windPerp));
          float drift = uRippleDrift;

          // Incommensurable rotation matrices so cascades cross naturally like a directional FFT spectrum
          const mat2 rot2 = mat2( 0.8746, -0.4848,  0.4848,  0.8746); // +29 deg
          const mat2 rot3 = mat2( 0.7547,  0.6561, -0.6561,  0.7547); // -41 deg
          const mat2 rot4 = mat2( 0.3907, -0.9205,  0.9205,  0.3907); // +67 deg
          const mat2 rot5 = mat2(-0.4540,  0.8910, -0.8910, -0.4540); // -117 deg

          // Cascade 1: ~43m broad wind-aligned swell facets
          vec2 uv1 = vec2(ap.x * 0.023 - drift * 0.38, ap.y * 0.021 + drift * 0.06);
          vec2 n1 = texture2D(uNormalMap, uv1).xy * 2.0 - 1.0;

          vec2 nSum = n1 * 0.56;
          if (uDetailOctaves > 1.5) {
            // Cascade 2: ~14m cross-swell (+29 deg rotated, subtly domain-warped by Cascade 1)
            vec2 ap2 = rot2 * ap;
            vec2 uv2 = vec2(ap2.x * 0.071 - drift * 0.82, ap2.y * 0.076 - drift * 0.19) + n1 * 0.026;
            vec2 n2Raw = texture2D(uNormalMap, uv2 + vec2(0.37, 0.71)).xy * 2.0 - 1.0;
            vec2 n2 = n2Raw * rot2;
            float fade2 = 1.0 - smoothstep(55.0, 820.0, dist);
            nSum += n2 * 0.52 * fade2;
          }
          if (uDetailOctaves > 2.5) {
            // Cascade 3: ~4.7m criss-crossing wind-chop facets (-41 deg rotated)
            vec2 ap3 = rot3 * ap;
            vec2 uv3 = vec2(ap3.x * 0.213 - drift * 1.48, ap3.y * 0.227 + drift * 0.31) + n1 * 0.020;
            vec2 n3Raw = texture2D(uNormalMap, uv3 + vec2(0.61, 0.19)).xy * 2.0 - 1.0;
            vec2 n3 = n3Raw * rot3;
            float fade3 = 1.0 - smoothstep(35.0, 520.0, dist);
            nSum += n3 * (0.44 + 0.24 * windNorm) * fade3;

            // Cascade 4: ~1.7m fine capillary ripples (+67 deg rotated)
            vec2 ap4 = rot4 * ap;
            vec2 uv4 = vec2(ap4.x * 0.587 - drift * 2.25, ap4.y * 0.613 - drift * 0.42);
            vec2 n4Raw = texture2D(uNormalMap, uv4 + vec2(0.17, 0.83)).xy * 2.0 - 1.0;
            vec2 n4 = n4Raw * rot4;
            float fade4 = 1.0 - smoothstep(22.0, 280.0, dist);
            nSum += n4 * (0.30 + 0.22 * windNorm) * fade4;

            // Cascade 5: ~0.7m crisp micro-capillary facets near camera for realistic silky sun-glitter
            float fade5 = 1.0 - smoothstep(12.0, 115.0, dist);
            if (fade5 > 0.01) {
              vec2 ap5 = rot5 * ap;
              vec2 uv5 = vec2(ap5.x * 1.37 - drift * 3.15, ap5.y * 1.41 + drift * 0.58);
              vec2 n5Raw = texture2D(uNormalMap, uv5 + vec2(0.53, 0.29)).xy * 2.0 - 1.0;
              vec2 n5 = n5Raw * rot5;
              nSum += n5 * (0.18 + 0.16 * windNorm) * fade5;
            }
          }

          // Smooth distance softening only in the far distance so mid-ground reflections stay rich & continuous
          float farSoften = mix(1.0, 0.60, smoothstep(340.0, 1500.0, dist));
          float amp = (0.46 + 0.64 * windNorm) * (0.50 + 0.50 * shelter) * detailFade * farSoften;
          vec2 worldSlope = uWindTravelDir * (nSum.x * amp) + windPerp * (nSum.y * amp);
          return vec3(worldSlope.x, 0.0, worldSlope.y);
        }

        float ggxDistribution(float NoH, float roughness) {
          float a = roughness * roughness;
          float a2 = a * a;
          float d = NoH * NoH * (a2 - 1.0) + 1.0;
          return a2 / max(3.14159265 * d * d, 1e-5);
        }

        float linearizeDepth(float d, float zNear, float zFar) {
          float z = d * 2.0 - 1.0;
          return (2.0 * zNear * zFar) / max(zFar + zNear - z * (zFar - zNear), 0.0001);
        }

        float oceanHash(vec2 p) {
          return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
        }

        float oceanNoise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          vec2 u = f * f * (3.0 - 2.0 * f);
          return mix(
            mix(oceanHash(i), oceanHash(i + vec2(1.0, 0.0)), u.x),
            mix(oceanHash(i + vec2(0.0, 1.0)), oceanHash(i + vec2(1.0, 1.0)), u.x),
            u.y
          );
        }

        vec2 oceanSnoiseGrad(vec2 p) {
          p = vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)));
          return -1.0 + 2.0 * fract(sin(p) * 43758.5453123);
        }

        float oceanSnoise(vec2 p) {
          const float K1 = 0.366025404;
          const float K2 = 0.211324865;
          vec2 i = floor(p + (p.x + p.y) * K1);
          vec2 a = p - i + (i.x + i.y) * K2;
          float m = step(a.y, a.x);
          vec2 o = vec2(m, 1.0 - m);
          vec2 b = a - o + K2;
          vec2 c = a - 1.0 + 2.0 * K2;
          vec3 h = max(0.5 - vec3(dot(a, a), dot(b, b), dot(c, c)), 0.0);
          vec3 n = h * h * h * h * vec3(
            dot(a, oceanSnoiseGrad(i + 0.0)),
            dot(b, oceanSnoiseGrad(i + o)),
            dot(c, oceanSnoiseGrad(i + 1.0))
          );
          return dot(n, vec3(70.0)) * 0.5 + 0.5;
        }

        float oceanFbm3(vec2 p) {
          const mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
          float v = 0.0;
          float a = 0.54;
          v += a * oceanSnoise(p); p = rot * p * 2.07 + vec2(19.1, -13.7); a *= 0.50;
          v += a * oceanSnoise(p); p = rot * p * 2.03 + vec2(-27.3, 11.4); a *= 0.50;
          v += a * oceanSnoise(p);
          return v / 0.945;
        }

        // Fast branchless analytical waterline half-beam for the player's vessel (zero per-pixel branch loops!)
        float evalExactFragHalfBeam(float fwd) {
          float sternF = uHullBounds.x;
          float bowF = uHullBounds.y;
          if (fwd <= sternF || fwd >= bowF) return 0.0;
          float u = (fwd - sternF) / max(1.0, bowF - sternF);
          float maxHb = uHullBounds.z;
          float sternHb = uHullProf0.x;
          if (u < 0.52) {
            return mix(sternHb, maxHb, pow(sin((u / 0.52) * 1.5707963), 0.78));
          }
          float uBow = (u - 0.52) / 0.48;
          return maxHb * pow(max(0.0, 1.0 - pow(uBow, 1.95)), 0.68);
        }

        // Legacy generic half-beam curve used for remote multiplayer boats
        float evalFragHalfBeam(float fwd) {
          if (fwd <= -7.2 || fwd >= 7.5) return 0.0;
          float bt = clamp((fwd + 7.13) / 14.53, 0.0, 1.0);
          if (bt < 0.54) {
            return 1.24 + (1.955 - 1.24) * pow(sin((bt / 0.54) * 1.5707963), 0.85);
          }
          float uBow = (bt - 0.54) / 0.46;
          return 1.955 * pow(max(0.0, 1.0 - pow(uBow, 1.82)), 0.68);
        }

        void main() {
          // Compute exact local hull waterline coordinates for ALL 11 vessels
          vec2 boatRight = vec2(-uBoatFwd.y, uBoatFwd.x);
          vec2 relBoat = vWorldPos.xz - uBoatPos.xz;
          float bFwd = dot(relBoat, uBoatFwd);
          float bSide = abs(dot(relBoat, boatRight));
          float sternF = uHullBounds.x;
          float bowF = uHullBounds.y;
          float hullSpan = max(10.0, bowF - sternF);
          float hullLenScale = max(1.0, hullSpan / 14.8);
          float hullBeamScale = max(0.85, uHullBounds.z / 1.91);
          float boatHalfBeam = evalExactFragHalfBeam(bFwd);

          // Ocean fragments remain 100% intact right up to the curved 3D hull planking (ZERO holes under pitched bows/sterns!).
          // Hardware Z-buffer masking (TallyHoBoat hullWaterMask at renderOrder=1 vs ocean at renderOrder=2) keeps
          // every cockpit, cabin, and gun deck 100% dry in exact 3D lockstep with hull heel and pitch.
          for (int rb = 0; rb < ${MAX_REMOTE_WAKES}; rb++) {
            if (float(rb) >= uRemoteBoatCount) break;
            vec4 rps = uRemoteBoatsPosSpd[rb];
            vec2 rScale = uRemoteBoatsScale[rb];
            vec2 rRel = vWorldPos.xz - rps.xz;
            float maxCapR = 10.0 * rScale.x;
            if (dot(rRel, rRel) > maxCapR * maxCapR) continue;
            vec2 rFwdV = uRemoteBoatsFwd[rb];
            vec2 rRight = vec2(-rFwdV.y, rFwdV.x);
            float rFwd = dot(rRel, rFwdV) / rScale.x;
            float rSide = abs(dot(rRel, rRight)) / rScale.y;
            if (rFwd > -6.32 && rFwd < 0.78 && vWorldPos.y > rps.y - 1.25) {
              float rHb = evalFragHalfBeam(rFwd);
              float halfLimit = rFwd < -4.02 ? min(0.84, rHb * 0.65) : min(rHb - 0.24, 1.24);
              if (rSide < halfLimit) {
                discard;
              }
            }
          }

          vec3 toCam = cameraPosition - vWorldPos;
          float camDist = length(toCam);
          vec3 V = toCam / max(camDist, 0.001);
          float windNorm = clamp(uWindSpeed / 30.0, 0.0, 1.0);

          vec3 sN = sampleSpectralNormals(vWorldPos.xz, camDist, windNorm, vShelter);
          vec3 N = normalize(vNormal + vec3(sN.x, 0.0, sN.z));

          // Analytical sub-pixel glassy bow, diverging V-ripples & continuous stern wake ripples (EXACT hull-conforming!)
          float ripCamMax = min(145.0, max(115.0, hullSpan * 2.6));
          if (uBoatSpeedKts > 0.35 && camDist < ripCamMax && bFwd > sternF - hullSpan * 1.1 && bFwd < bowF + hullSpan * 0.22 && bSide < uHullBounds.z + hullSpan * 0.55) {
            float slowRippleVis = smoothstep(0.35, 2.4, uBoatSpeedKts) * (1.0 - smoothstep(9.0, 14.0, uBoatSpeedKts) * 0.20);
            float hbRef = max(0.08, boatHalfBeam);
            float outDist = max(0.0, bSide - hbRef);
            float bowCutF = bowF - 0.35 * hullLenScale;
            float aftFromBow = max(0.0, bowCutF - bFwd);
            float aftNorm = aftFromBow / hullLenScale;
            float bowCurve = (bSide - (hbRef + 0.08 * hullBeamScale + pow(aftNorm, 1.14) * 0.28 * hullBeamScale)) / hullBeamScale;
            float ripplePhase = bowCurve * 5.2 - aftNorm * 0.55;
            float bowRipEnv = exp(-bowCurve * bowCurve * 0.85)
                            * smoothstep(bowCutF + 0.20 * hullLenScale, bowCutF - 0.80 * hullLenScale, bFwd)
                            * smoothstep(sternF - hullSpan * 0.6, sternF + hullSpan * 0.3, bFwd)
                            * smoothstep(0.0, 0.25 * hullBeamScale, outDist + 0.15 * hullBeamScale);
            float dRip = -sin(ripplePhase) * bowRipEnv * slowRippleVis * 0.46;
            float sgnSide = dot(relBoat, boatRight) >= 0.0 ? 1.0 : -1.0;
            vec2 ripGrad = (boatRight * sgnSide * 0.92 - uBoatFwd * 0.38) * dRip;

            // Smooth continuous stern transverse & diverging ripples immediately aft of the EXACT transom exit
            if (bFwd < sternF + 0.4 * hullLenScale) {
              float sternDist = max(0.0, sternF - bFwd);
              float sternDistN = sternDist / hullLenScale;
              float sVis = smoothstep(0.45, 3.4, uBoatSpeedKts) * exp(-sternDistN * 0.072);
              float kS = clamp(6.0 - uBoatSpeedKts * 0.42, 1.8, 5.2) / pow(hullLenScale, 0.45);
              float sternHalf = max(0.8, uHullProf0.x);
              float cone = 1.0 - smoothstep(sternHalf + sternDist * 0.34, sternHalf + 0.7 * hullBeamScale + sternDist * 0.42, bSide);
              float dStern = -sin(sternDist * kS) * cone * sVis * 0.30;
              ripGrad += -uBoatFwd * dStern;
            }
            N = normalize(N + vec3(ripGrad.x, 0.0, ripGrad.y));
          }

          if (uRemoteBoatCount > 0.5 && camDist < 340.0) {
            for (int rb = 0; rb < ${MAX_REMOTE_WAKES}; rb++) {
              if (float(rb) >= uRemoteBoatCount) break;
              vec4 rps = uRemoteBoatsPosSpd[rb];
              float rSpd = rps.w;
              if (rSpd <= 0.35) continue;
              vec2 rScale = uRemoteBoatsScale[rb];
              vec2 rRel = vWorldPos.xz - rps.xz;
              float maxRipR = 40.0 * rScale.x;
              if (dot(rRel, rRel) > maxRipR * maxRipR) continue;
              vec2 rFwdV = uRemoteBoatsFwd[rb];
              vec2 rRight = vec2(-rFwdV.y, rFwdV.x);
              float rFwd = dot(rRel, rFwdV) / rScale.x;
              float rSide = abs(dot(rRel, rRight)) / rScale.y;
              if (rFwd > -32.0 && rFwd < 9.5 && rSide < 14.0) {
                float rHb = evalFragHalfBeam(rFwd);
                float slowVis = smoothstep(0.35, 2.4, rSpd) * (1.0 - smoothstep(9.0, 14.0, rSpd) * 0.20);
                float hbRef = max(0.08, rHb);
                float outDist = max(0.0, rSide - hbRef);
                float bowCurve = rSide - (hbRef + 0.10 + pow(max(0.0, 7.35 - rFwd), 1.14) * 0.28);
                float ripplePhase = bowCurve * 5.2 - max(0.0, 7.35 - rFwd) * 0.55;
                float bowRipEnv = exp(-bowCurve * bowCurve * 0.85) * smoothstep(8.2, 6.8, rFwd) * smoothstep(-16.0, -2.0, rFwd) * smoothstep(0.0, 0.25, outDist + 0.15);
                float dRip = -sin(ripplePhase) * bowRipEnv * slowVis * 0.46;
                float sgnSide = dot(rRel, rRight) >= 0.0 ? 1.0 : -1.0;
                vec2 ripGrad = (rRight * sgnSide * 0.92 - rFwdV * 0.38) * dRip;
                if (rFwd < -5.8) {
                  float sternDist = max(0.0, -6.2 - rFwd);
                  float sVis = smoothstep(0.45, 3.4, rSpd) * exp(-sternDist * 0.072);
                  float kS = clamp(6.0 - rSpd * 0.42, 1.8, 5.2);
                  float cone = 1.0 - smoothstep(0.8 + sternDist * 0.34, 1.5 + sternDist * 0.42, rSide);
                  float dStern = -sin(sternDist * kS) * cone * sVis * 0.30;
                  ripGrad += -rFwdV * dStern;
                }
                N = normalize(N + vec3(ripGrad.x, 0.0, ripGrad.y));
              }
            }
          }

          float NoV = clamp(dot(N, V), 0.001, 1.0);
          float fresnel = 0.022 + 0.978 * pow(1.0 - NoV, 4.6);

          float localWindEff = uWindSpeed * (0.58 + 0.42 * vShelter);
          float calmCoherence = 1.0 - smoothstep(6.0, 20.0, localWindEff);
          calmCoherence = calmCoherence * calmCoherence;
          float chopAmt = 1.0 - calmCoherence;
          float roughSea = smoothstep(10.0, 24.0, uWindSpeed) * (0.50 + 0.50 * vShelter);

          // Procedural sky + HDRI base reflection with strong facet contrast on wind-chopped wave slopes
          float sunClear = 1.0 - smoothstep(0.20, 0.92, uCloudCover) * 0.88;
          float overcastDim = 1.0 - uCloudCover * 0.42;

          vec3 R = reflect(-V, N);
          R.y = max(R.y, 0.012);
          float skyGrad = clamp(R.y * 1.15 + 0.04, 0.0, 1.0);
          vec3 skyRefl = mix(uSkyHorizon, uSkyZenith, pow(skyGrad, 0.72));
          if (uHasSkyEnv > 0.5) {
            vec2 envUv = vec2(atan(R.z, R.x) / 6.2831853 + 0.5, asin(clamp(R.y, -1.0, 1.0)) / 3.14159265 + 0.5);
            vec3 hdrSample = texture2D(uSkyEnvMap, envUv).rgb;
            hdrSample = hdrSample / (1.0 + hdrSample * 0.48);
            hdrSample *= (0.14 + 0.72 * uDaylight) * overcastDim;
            skyRefl = mix(skyRefl, hdrSample, 0.32 * uDaylight * (0.35 + 0.65 * sunClear));
          }
          skyRefl *= mix(1.0, 0.74, roughSea);

          // Real planar water reflections: 5-tap filtered low-frequency distortion + rapid decay in wind chop
          vec3 reflColor = skyRefl;
          if (uHasReflection > 0.5 && vReflectCoord.w > 0.05) {
            vec2 rUv = vReflectCoord.xy / vReflectCoord.w;
            vec3 smoothReflN = normalize(mix(vNormal, N, 0.20));
            vec3 viewReflN = (viewMatrix * vec4(smoothReflN.x, 0.0, smoothReflN.z, 0.0)).xyz;
            float distort = 0.014 + 0.014 * chopAmt;
            vec2 rBase = clamp(rUv + viewReflN.xy * distort, vec2(0.005), vec2(0.995));
            float tapOff = mix(0.0018, 0.0090, chopAmt);
            vec3 p0 = texture2D(uReflectionMap, rBase).rgb;
            vec3 p1 = texture2D(uReflectionMap, clamp(rBase + vec2(tapOff, 0.0), vec2(0.005), vec2(0.995))).rgb;
            vec3 p2 = texture2D(uReflectionMap, clamp(rBase - vec2(tapOff, 0.0), vec2(0.005), vec2(0.995))).rgb;
            vec3 p3 = texture2D(uReflectionMap, clamp(rBase + vec2(0.0, tapOff), vec2(0.005), vec2(0.995))).rgb;
            vec3 p4 = texture2D(uReflectionMap, clamp(rBase - vec2(0.0, tapOff), vec2(0.005), vec2(0.995))).rgb;
            vec3 planarSample = p0 * 0.32 + (p1 + p2 + p3 + p4) * 0.17;
            planarSample = planarSample / (1.0 + max(planarSample - 1.25, 0.0) * 0.55);
            float reflWeight = (1.0 - smoothstep(160.0, 2200.0, camDist)) * (0.03 + 0.86 * calmCoherence);
            reflColor = mix(skyRefl, planarSample, reflWeight);
          }

          // Beer-Lambert oceanographic absorption:
          // Real open choppy sea (Beaufort 5 reference) -> deep dark midnight-indigo/navy blue; heavy storm -> dark slate
          float galeFrag = smoothstep(21.0, 36.0, uWindSpeed) * vShelter;
          float overcastSea = smoothstep(0.45, 0.94, uCloudCover);
          vec3 deepFairBlue = mix(vec3(0.004, 0.026, 0.072), vec3(0.007, 0.048, 0.105), uFreshwater);
          vec3 deepChopBlue = vec3(0.0025, 0.015, 0.046);
          vec3 deepStormSlate = vec3(0.011, 0.020, 0.030);
          vec3 deepWater = mix(deepFairBlue, deepChopBlue, roughSea * 0.88 * (1.0 - uTropical));
          deepWater = mix(deepWater, deepStormSlate, overcastSea * 0.68 * (1.0 - uTropical));
          deepWater = mix(deepWater, mix(vec3(0.006, 0.072, 0.195), vec3(0.004, 0.046, 0.145), roughSea * 0.55), uTropical);

          vec3 midWater = mix(vec3(0.012, 0.088, 0.138), vec3(0.018, 0.140, 0.180), uFreshwater);
          midWater = mix(midWater, vec3(0.005, 0.034, 0.070), roughSea * 0.78 * (1.0 - uTropical));
          midWater = mix(midWater, vec3(0.016, 0.034, 0.044), overcastSea * 0.65 * (1.0 - uTropical));
          midWater = mix(midWater, vec3(0.014, 0.285, 0.390), uTropical);

          vec3 shallowWater = mix(vec3(0.068, 0.365, 0.340), vec3(0.090, 0.395, 0.365), uFreshwater);
          shallowWater = mix(shallowWater, vec3(0.030, 0.435, 0.455), uTropical);

          float depthPos = max(vDepth, 0.0);
          float shallowT = 1.0 - smoothstep(0.3, mix(9.5, 12.5, uTropical), depthPos);
          float turquoiseMask = shallowT * (1.0 - vRockSlope * 0.36);
          vec3 waterBody = mix(deepWater, midWater, smoothstep(24.0, 4.5, depthPos));
          waterBody = mix(waterBody, shallowWater, clamp(turquoiseMask * 0.86, 0.0, 0.88));
          waterBody *= mix(0.22, 1.0, uDaylight) * mix(1.0, 0.66, uCloudCover);

          float sunVis = smoothstep(-0.08, 0.14, uSunDir.y) * sunClear;

          // Crisp dual-layer solar caustics web (high-contrast filaments, never a uniform white haze)
          vec2 caustUv = vWorldPos.xz * 0.095 + N.xz * 0.32;
          float cA = texture2D(uFoamMap, caustUv + vec2(uTime * 0.036, -uTime * 0.021)).b;
          float cB = texture2D(uFoamMap, caustUv * 1.48 - vec2(uTime * 0.026, uTime * 0.040)).b;
          float causticWeb = pow(clamp(cA * cB * 2.55, 0.0, 1.0), 1.68);

          // Analytical hull shadow projected onto shallow seabed along sun rays
          float hullBedShadow = 0.0;
          if (depthPos > 1.25 && depthPos < mix(8.0, 14.5, uTropical) && camDist < 220.0) {
            vec2 sunShift = (uSunDir.xz / max(uSunDir.y, 0.26)) * depthPos;
            vec2 shWorld = vWorldPos.xz + sunShift;
            vec2 shRel = shWorld - uBoatPos.xz;
            float shFwd = dot(shRel, uBoatFwd);
            float shSide = abs(dot(shRel, boatRight));
            float shLen = hullSpan * 0.5 + depthPos * 0.14;
            float shBeam = uHullBounds.z + depthPos * 0.12;
            float shNorm = sqrt((shFwd / shLen) * (shFwd / shLen) + (shSide / shBeam) * (shSide / shBeam));
            hullBedShadow = (1.0 - smoothstep(0.62, 1.18, shNorm)) * smoothstep(1.25, 2.2, depthPos) * smoothstep(mix(8.0, 14.5, uTropical), 3.0, depthPos);
          }

          float geomRockDepth = -1.0;
          vec2 rockScreenUv = vec2(0.5);
          if (uHasRefraction > 0.5 && camDist < 1200.0 && vClipPos.w > 0.05) {
            // True screen-space optical Snell refraction of underwater hull, keel, rudder & textured seabed
            vec2 screenUv = clamp((vClipPos.xy / max(vClipPos.w, 0.0001)) * 0.5 + 0.5, vec2(0.002), vec2(0.998));
            rockScreenUv = screenUv;
            float sceneDepth0 = linearizeDepth(texture2D(uRefractionDepth, screenUv).r, uCameraNear, uCameraFar);
            float waterThick0 = sceneDepth0 - vViewDepth;
            geomRockDepth = max(0.0, waterThick0) * clamp(V.y, 0.35, 1.0);
            float refrDistFade = 1.0 - smoothstep(260.0, 1150.0, camDist);

            vec3 viewRefrN = (viewMatrix * vec4(N.x, 0.0, N.z, 0.0)).xyz;
            float refrStrength = (0.015 + 0.018 * chopAmt) * clamp(max(waterThick0, 0.0) * 0.24, 0.0, 1.0) * refrDistFade;
            vec2 refrUv = clamp(screenUv + viewRefrN.xy * refrStrength, vec2(0.002), vec2(0.998));
            float sceneDepthR = linearizeDepth(texture2D(uRefractionDepth, refrUv).r, uCameraNear, uCameraFar);
            float waterThickR = sceneDepthR - vViewDepth;

            bool useRefrUv = waterThickR > 0.025;
            vec2 finalRefrUv = useRefrUv ? refrUv : screenUv;
            float waterThickness = max(0.0, useRefrUv ? waterThickR : waterThick0);

            float maxWaterThick = mix(16.0, 32.0, uTropical);
            if (waterThickness > 0.004 && waterThickness < maxWaterThick) {
              vec3 refrScene = texture2D(uRefractionMap, finalRefrUv).rgb;
              refrScene = refrScene / (1.0 + max(refrScene - 1.5, 0.0) * 0.45);

              // Subtle projected seabed shadow + sunlit caustics on submerged hull & bottom
              if (hullBedShadow > 0.01 && waterThickness > 1.35) {
                refrScene *= mix(1.0, 0.54, hullBedShadow * sunVis * uDaylight);
              }
              float causticFade = exp(-waterThickness * mix(0.30, 0.125, uTropical)) * smoothstep(0.02, 0.28, waterThickness);
              refrScene += uSunColor * causticWeb * causticFade * mix(0.28, 0.62, uTropical) * sunVis * uDaylight * (0.45 + 0.55 * calmCoherence);

              // Biome-specific Beer-Lambert transmittance (calm Caribbean crystal-clear vs coastal Atlantic emerald)
              vec3 extCoeff = mix(vec3(0.58, 0.25, 0.21), vec3(0.28, 0.085, 0.058), uTropical);
              extCoeff *= mix(1.0, 1.85, roughSea);
              vec3 transmittance = exp(-waterThickness * extCoeff);

              float edgeGuard = smoothstep(0.004, 0.042, waterThickness);
              // Smooth fade-out before maxWaterThick so transparency NEVER cuts off with a hard line!
              float thickFade = smoothstep(maxWaterThick, maxWaterThick * 0.52, waterThickness);
              float refrWeight = refrDistFade * edgeGuard * thickFade * mix(0.86, 0.96, uTropical) * (1.0 - roughSea * 0.78);
              waterBody = mix(waterBody, refrScene, transmittance * refrWeight);

              // Crisp hairline optical meniscus where calm water meets hull topsides / rocky shore
              float meniscus = smoothstep(0.004, 0.035, waterThickness) * (1.0 - smoothstep(0.045, 0.22, waterThickness)) * refrDistFade * calmCoherence;
              waterBody *= mix(1.0, 0.84, meniscus * 0.65);
            }
          } else if (uHasRefraction < 0.5 && uEnableRefraction > 0.5 && depthPos < mix(11.0, 16.0, uTropical) && camDist < 1100.0) {
            // Unified isotropic Simplex FBM procedural seabed fallback for all maps (LD / disabled refraction pass)
            const mat2 bedRot = mat2(0.848, -0.530, 0.530, 0.848);
            vec2 bp = bedRot * (vWorldPos.xz + uSeabedSeed);
            vec2 wv1 = vec2(oceanFbm3(bp * 0.013 + vec2(3.7, -8.2)), oceanFbm3(bp * 0.013 + vec2(-11.4, 5.9))) - 0.5;
            vec2 wp = bp + wv1 * 32.0;
            vec2 wv2 = vec2(oceanFbm3(wp * 0.036 + vec2(-5.3, 9.1)), oceanFbm3(wp * 0.036 + vec2(12.6, -4.4))) - 0.5;
            vec2 wp2 = wp + wv2 * 9.5;
            float mac = oceanFbm3(wp * 0.012);
            float mid = oceanFbm3(wp2 * 0.038 + vec2(9.2, -3.4));
            float fine = oceanFbm3(bp * 0.16 + wv2 * 2.2);
            float spk = oceanSnoise(bp * 0.85);
            float dAllow = smoothstep(mix(0.08, 0.18, uTropical), mix(0.65, 0.85, uTropical), depthPos)
                         * (1.0 - smoothstep(mix(8.5, 10.5, uTropical), mix(13.5, 16.5, uTropical), depthPos));
            vec3 sandWarm = mix(vec3(0.32, 0.29, 0.22), vec3(0.78, 0.74, 0.64), uTropical);
            vec3 sandBright = mix(vec3(0.46, 0.42, 0.31), vec3(0.91, 0.88, 0.79), uTropical);
            vec3 seabedCol = mix(sandWarm, sandBright, smoothstep(0.22, 0.78, mac * 0.50 + fine * 0.50)) * mix(0.93, 1.05, spk);
            float hab = mac * 0.56 + mid * 0.44;
            float rubM = smoothstep(mix(0.34, 0.41, uTropical), mix(0.54, 0.58, uTropical), hab + (fine - 0.5) * 0.40) * dAllow;
            vec3 rubCol = mix(mix(vec3(0.21, 0.22, 0.20), vec3(0.47, 0.46, 0.37), uTropical), mix(vec3(0.40, 0.37, 0.31), vec3(0.70, 0.67, 0.57), uTropical), spk);
            seabedCol = mix(seabedCol, rubCol, rubM * 0.62);
            float gField = hab + (fine - 0.5) * 0.34 + (spk - 0.5) * 0.18;
            float gMask = smoothstep(mix(0.47, 0.49, uTropical), mix(0.59, 0.60, uTropical), gField) * dAllow;
            vec3 weedCol = mix(
              mix(vec3(0.072, 0.096, 0.030), vec3(0.110, 0.168, 0.050), uTropical),
              mix(vec3(0.026, 0.044, 0.018), vec3(0.032, 0.064, 0.022), uTropical),
              smoothstep(0.53, 0.75, gField)
            );
            seabedCol = mix(seabedCol, weedCol, gMask * mix(0.86, 0.90, uTropical));
            float reefC = smoothstep(mix(0.40, 0.46, uTropical), mix(0.72, 0.76, uTropical), oceanFbm3(wp * 0.018 + vec2(-14.2, 9.7)));
            float rockSig = (oceanFbm3(wp2 * 0.14 + vec2(21.3, -17.5)) * 0.62 + oceanSnoise(bp * 0.36 + wv2 * 3.0) * 0.38) * (0.58 + 0.42 * reefC);
            float rockM = smoothstep(mix(0.60, 0.64, uTropical), mix(0.70, 0.73, uTropical), rockSig) * dAllow;
            vec3 rockCol = mix(vec3(0.15, 0.155, 0.145), vec3(0.16, 0.14, 0.09), uTropical);
            seabedCol = mix(seabedCol, rockCol, clamp(rockM * 0.90 + smoothstep(0.18, 0.58, vRockSlope) * 0.75, 0.0, 0.92));
            seabedCol *= mix(1.0, 0.52, hullBedShadow * sunVis * uDaylight);
            seabedCol += uSunColor * causticWeb * smoothstep(mix(10.0, 15.0, uTropical), 0.5, depthPos) * mix(0.30, 0.55, uTropical) * sunVis * uDaylight;
            vec3 extCoeff = mix(vec3(0.56, 0.24, 0.19), vec3(0.28, 0.085, 0.058), uTropical);
            vec3 transmittance = exp(-depthPos * extCoeff);
            float fbDistFade = 1.0 - smoothstep(650.0, 1100.0, camDist);
            waterBody = mix(waterBody, seabedCol * mix(0.22, 1.0, uDaylight), transmittance * 0.88 * fbDistFade);
          }

          // Aerated turquoise water: ONLY inside turbulent boat wake & localized transient breaking patches (never a permanent ribbon along every swell!)
          vec3 aeratedTurquoise = vec3(0.06, 0.34, 0.35);
          float wakeAeration = clamp(vWakeTurbulence * 0.85, 0.0, 0.72);
          waterBody = mix(waterBody, aeratedTurquoise, wakeAeration * mix(0.04, 1.0, uDaylight));

          // Multi-layer foam maps from GPU lacy foam texture with distance LOD (fast path on mobile & far field)
          vec2 windPerpF = vec2(-uWindTravelDir.y, uWindTravelDir.x);
          vec2 fCoord = vec2(dot(vWorldPos.xz, uWindTravelDir), dot(vWorldPos.xz, windPerpF));
          vec2 fSample1 = texture2D(uFoamMap, fCoord * 0.042 + vec2(-uRippleDrift * 0.16, uRippleDrift * 0.05)).rg;
          vec2 fSample2 = fSample1;
          vec2 fSample3 = fSample1;
          float fineFade = 1.0 - smoothstep(45.0, 260.0, camDist);
          float nearFoamLOD = 1.0 - smoothstep(140.0, 420.0, camDist);
          float foamLace;
          float foamCore;
          float crestPatch;
          float laceDetail;
          float langmuirStreaks = 0.0;
          float foamRelief = 0.0;
          if (uMobileFast > 0.5) {
            foamLace = clamp(fSample1.r * 1.12, 0.0, 1.0);
            foamCore = clamp(fSample1.g * 1.08, 0.0, 1.0);
            crestPatch = fSample1.r;
            laceDetail = foamLace;
          } else {
            fSample2 = texture2D(uFoamMap, fCoord * 0.135 + vec2(-uRippleDrift * 0.30, -uRippleDrift * 0.10) + fSample1 * 0.12).rg;
            if (nearFoamLOD > 0.01) {
              fSample3 = texture2D(uFoamMap, fCoord * 0.30 + vec2(-uRippleDrift * 0.44, uRippleDrift * 0.14) + fSample2 * 0.10).rg;
              // Cheap foam micro-relief gradient along wind direction for frothy 3D crest volume near boat
              float fReliefNext = texture2D(uFoamMap, fCoord * 0.135 + vec2(0.032 - uRippleDrift * 0.30, -uRippleDrift * 0.10) + fSample1 * 0.12).g;
              foamRelief = (fSample2.g - fReliefNext) * nearFoamLOD;
            }
            foamLace = clamp(fSample1.r * 0.52 + fSample2.r * 0.56 + fSample3.r * 0.34 * fineFade, 0.0, 1.0);
            foamCore = clamp(fSample1.g * 0.55 + fSample2.g * 0.58, 0.0, 1.0);
            crestPatch = texture2D(uFoamMap, fCoord * 0.020 + vec2(-uRippleDrift * 0.14, uRippleDrift * 0.04)).r;
            laceDetail = clamp(foamLace * 0.72 + fSample3.r * 0.48 * fineFade, 0.0, 1.0);
            // Ultra-fine wind-blown foam filaments ("filaments dans le lit du vent") stretched along the wind direction (> 22 kts)
            float streakBand = texture2D(uFoamMap, vec2(fCoord.x * 0.016 - uRippleDrift * 0.26, fCoord.y * 0.135 + fSample1.g * 0.22)).r;
            float streakBand2 = texture2D(uFoamMap, vec2(fCoord.x * 0.028 - uRippleDrift * 0.34, fCoord.y * 0.240 - fSample2.r * 0.18)).r;
            float fineVein = pow(laceDetail, 1.85) * smoothstep(0.38, 0.80, streakBand * 0.62 + streakBand2 * 0.48);
            float streakStrength = smoothstep(22.0, 36.0, uWindSpeed) * smoothstep(0.28, 0.65, vShelter) * mix(1.0, 0.35, uFreshwater);
            langmuirStreaks = fineVein * streakStrength * 0.34;
          }

          // Dynamic Beaufort white horses ("moutons") — pure-white leading lips with progressive lacy fade behind!
          float galeSheet = smoothstep(18.0, 34.0, uWindSpeed) * vShelter;
          float beaufortAmt = smoothstep(9.5, 22.0, uWindSpeed) * (0.35 + 0.65 * vShelter) * mix(1.0, 0.55, uFreshwater);
          float whiteHorseSpots = 0.0;
          if (beaufortAmt > 0.01) {
            // Organic domain warp so breaking lips are jagged & frothy, never smooth ovals
            vec2 warp = vec2((foamCore - 0.5) * 1.35, (foamLace - 0.5) * 1.15);
            vec2 fcW = fCoord + warp;

            // Layer 1: Larger breaking wave lips (~4-6m along crest): pure bright white front lip -> progressive lacy fade behind
            vec2 uvL = vec2((fcW.x - 6.4 * uTime) * 0.062, fcW.y * 0.072);
            vec2 cL = floor(uvL);
            vec2 fL = fract(uvL);
            float l1 = fract(sin(dot(cL, vec2(127.1, 311.7))) * 43758.5453);
            float l2 = fract(sin(dot(cL, vec2(269.5, 183.3))) * 43758.5453);
            float l3 = fract(sin(dot(cL, vec2(419.2, 371.9))) * 43758.5453);
            float lifeL = smoothstep(mix(0.76, 0.28, beaufortAmt), mix(0.96, 0.66, beaufortAmt), sin(uTime * (0.65 + l3 * 0.55) + l1 * 6.28318));
            vec2 dL = fL - vec2(0.24 + 0.52 * l1, 0.22 + 0.56 * l2);
            float szL = mix(0.24, 0.44, beaufortAmt) * (0.50 + 0.78 * l3 * l3);
            float leadL = smoothstep(szL * 0.78, szL * 0.14, length(vec2((dL.x - szL * 0.08) * 3.8, dL.y * 1.85)) - (foamCore - 0.48) * 0.18);
            float tailL = smoothstep(szL * 1.15, szL * 0.18, length(vec2((dL.x + szL * 0.16) * 2.2, dL.y * 1.70)) - (foamLace - 0.46) * 0.28) * smoothstep(-szL * 0.85, szL * 0.14, dL.x) * laceDetail * 0.68;
            float spotLarge = max(leadL, tailL) * lifeL;

            // Layer 2: Medium compact white horses (~2-3.5m wide, pure white front lip + fading lacy tail)
            vec2 uvM = vec2((fcW.x - 4.8 * uTime) * 0.120 + 13.7, fcW.y * 0.130 + 5.3);
            vec2 cM = floor(uvM);
            vec2 fM = fract(uvM);
            float m1 = fract(sin(dot(cM, vec2(113.5, 271.9))) * 43758.5453);
            float m2 = fract(sin(dot(cM, vec2(307.1, 149.7))) * 43758.5453);
            float m3 = fract(sin(dot(cM, vec2(211.3, 401.1))) * 43758.5453);
            float lifeM = smoothstep(mix(0.72, 0.22, beaufortAmt), mix(0.94, 0.58, beaufortAmt), sin(uTime * (0.95 + m3 * 0.75) + m1 * 6.28318));
            vec2 dM = fM - vec2(0.22 + 0.56 * m1, 0.20 + 0.60 * m2);
            float szM = mix(0.22, 0.38, beaufortAmt) * (0.48 + 0.80 * m2 * m2);
            float leadM = smoothstep(szM * 0.78, szM * 0.14, length(vec2((dM.x - szM * 0.08) * 3.6, dM.y * 1.95)) - (foamCore - 0.48) * 0.16);
            float tailM = smoothstep(szM * 1.12, szM * 0.18, length(vec2((dM.x + szM * 0.15) * 2.1, dM.y * 1.80)) - (foamLace - 0.46) * 0.26) * smoothstep(-szM * 0.85, szM * 0.14, dM.x) * laceDetail * 0.64;
            float spotMed = max(leadM, tailM) * lifeM;

            // Layer 3: Abundant tiny crisp white tips & flecks (~0.7-1.4m wide)
            vec2 uvS = vec2((fcW.x - 3.7 * uTime) * 0.225 + 31.1, fcW.y * 0.235 + 19.4);
            vec2 cS = floor(uvS);
            vec2 fS = fract(uvS);
            float s1 = fract(sin(dot(cS, vec2(173.3, 229.7))) * 43758.5453);
            float s2 = fract(sin(dot(cS, vec2(353.9, 107.3))) * 43758.5453);
            float s3 = fract(sin(dot(cS, vec2(277.1, 461.9))) * 43758.5453);
            float lifeS = smoothstep(mix(0.70, 0.20, beaufortAmt), mix(0.92, 0.56, beaufortAmt), sin(uTime * (1.35 + s3 * 0.95) + s1 * 6.28318));
            vec2 dS = fS - vec2(0.18 + 0.64 * s1, 0.18 + 0.64 * s2);
            float shapeS = length(vec2(dS.x * 3.8, dS.y * 2.2));
            float szS = mix(0.18, 0.32, beaufortAmt) * (0.46 + 0.80 * s3 * s3);
            float spotSmall = smoothstep(szS, szS * 0.14, shapeS - (foamLace - 0.46) * 0.22) * lifeS;

            // Normalize crest height by LOCAL sea-state amplitude (including shelter) so sheltered channels & open sea both get lively whitecaps!
            float localWaveScale = max(0.22, uWindSpeed * 0.048 * (0.30 + 0.70 * vShelter));
            float peakHeightNorm = vCrestHeight / localWaveScale;
            float nearCrestGate = smoothstep(0.12, 0.48, peakHeightNorm);
            float nearAtten = mix(0.78, 1.0, smoothstep(45.0, 180.0, camDist));
            float crestWeight = mix(nearCrestGate * nearAtten, 1.0, smoothstep(85.0, 260.0, camDist));
            float horizonFade = 1.0 - smoothstep(1000.0, 3000.0, camDist);
            whiteHorseSpots = max(spotLarge, max(spotMed * 0.94, spotSmall * 0.88)) * crestWeight * horizonFade;
          }

          // PHYSICALLY-BASED 3D SPILLING BREAKERS (active from fresh Force 5-6 >= 18 kts!)
          // 1) Forward-surging frothy cascade (V_orb > C: advects slightly faster than wave down the steep leeward front face, never flat blobs!)
          // 2) Slow-drifting lacy foam trail left behind on the crest & rear slope as bubbles dissolve
          float breakWind = smoothstep(18.0, 32.0, uWindSpeed) * (0.35 + 0.65 * vShelter) * mix(1.0, 0.5, uFreshwater);
          float activeBreak = 0.0;
          float dissolveTrail = 0.0;
          if (breakWind > 0.01) {
            // True 3D wave face orientation relative to wave propagation (+uWindTravelDir):
            // > 0 = steep forward/leeward face pitching DOWN toward trough; < 0 = windward back slope behind crest
            float leewardSlope = dot(vNormal.xz, uWindTravelDir);
            float crestNorm = vCrestHeight / max(0.22, uWindSpeed * 0.046 * (0.30 + 0.70 * vShelter));
            float onForwardFace = smoothstep(0.02, 0.56, crestNorm);
            float onCrestTop = smoothstep(0.20, 0.75, crestNorm);

            // Warp coordinates with fine foam lace so edges are ALWAYS ragged frothy bubbles (NEVER smooth snow-blobs!)
            vec2 lacyWarp = vec2((foamLace - 0.5) * 2.8, (foamCore - 0.5) * 2.4);
            vec2 fcB = fCoord + lacyWarp;

            // Forward-surging breaker cells moving slightly FASTER than the big swell (~15 m/s -> V_orb > C!)
            // Wide along crest at top, tapering into narrow forward-sliding fingers as they cascade down the front face!
            vec2 surgeUv = vec2((fcB.x - 15.2 * uTime) * 0.036, fcB.y * 0.032);
            vec2 surgeUv2 = vec2((fcB.x - 16.4 * uTime) * 0.068 + 5.7, fcB.y * 0.075 - 3.1);
            float surgeNoise = oceanSnoise(surgeUv) * 0.58 + oceanSnoise(surgeUv2) * 0.42;
            float surgeGate = smoothstep(mix(0.60, 0.42, breakWind), mix(0.84, 0.70, breakWind), surgeNoise);

            // 1. FORWARD CASCADING FOAM LIP: bright frothy whitewater surging DOWN the steep forward face!
            // Strictly multiplied by frothy foam texture so it NEVER turns into flat solid snow patches!
            float forwardFaceMask = smoothstep(0.03, 0.20, leewardSlope) * onForwardFace;
            // Taper narrower as it slides lower down the front face toward the trough
            float taperMask = smoothstep(mix(0.38, 0.12, crestNorm), 0.74, surgeNoise);
            float frothyBreak = smoothstep(0.22, 0.72, foamCore * 0.70 + foamLace * 0.55);
            activeBreak = clamp(forwardFaceMask * surgeGate * taperMask * frothyBreak * breakWind * 1.65, 0.0, 0.96);

            // 2. SLOW-DRIFTING LACY TRAIL STRETCHING BACK BEHIND THE CREST (~1.8 m/s drift -> visibly trails behind the wave!)
            vec2 trailUv = vec2((fcB.x - 1.8 * uTime) * 0.024, fcB.y * 0.065);
            float trailNoise = oceanSnoise(trailUv);
            float trailGate = smoothstep(0.42, 0.74, trailNoise);
            float behindCrest = smoothstep(0.12, -0.04, leewardSlope) * onCrestTop;
            float trailFade = behindCrest * trailGate * smoothstep(0.34, 0.80, laceDetail * 0.82 + foamLace * 0.38);

            // 3. WIND-SHEARED FILAMENTS streaming fore & aft off breaking crests
            float crestFilaments = onForwardFace * surgeGate * pow(laceDetail, 1.65)
              * smoothstep(0.34, 0.76, texture2D(uFoamMap, vec2(fCoord.x * 0.022 - uRippleDrift * 0.32, fCoord.y * 0.19 + fSample1.r * 0.24)).r);
            dissolveTrail = clamp((trailFade * 0.58 + crestFilaments * 0.60) * breakWind, 0.0, 0.82);

            // Subtle localized turquoise aeration strictly beneath the forward spilling cascade
            float localAer = clamp((activeBreak * 0.24 + trailFade * 0.08) * (1.0 - smoothstep(140.0, 420.0, camDist)), 0.0, 0.15);
            waterBody = mix(waterBody, aeratedTurquoise, localAer * mix(0.04, 1.0, uDaylight));
          }

          float crestLip = max(whiteHorseSpots, activeBreak);
          float whitecap = clamp(max(crestLip, dissolveTrail), 0.0, 0.98);

          // Per-pixel bilinear bathymetry + true 3D screen-space depth intersection against actual rock/cliff meshes!
          // Using max(fragDepth, geomRockDepth) eliminates the coarse 70m bathymetry texel square around small rocks like Fastnet
          // while preventing open-water boat hulls from triggering cliff foam!
          vec2 fragBathUv = clamp((vWorldPos.xz + uWorldHalfSize) / (2.0 * uWorldHalfSize), 0.0, 1.0);
          vec4 fragBath = texture2D(uBathymetry, fragBathUv);
          float fragDepth = -(fragBath.r * 90.0 - 35.0);
          float fragRockSlope = fragBath.b;
          float trueDepth = (geomRockDepth >= 0.0) ? max(fragDepth, geomRockDepth) : fragDepth;
          float noiseWarp = (geomRockDepth >= 0.0) ? 1.65 : 3.2;
          float organicDepth = trueDepth + (fSample1.r - 0.5) * noiseWarp + (fSample2.g - 0.5) * (noiseWarp * 0.5);

          // Miche Criterion (1944) shallow-water shoaling breakers (H / D >= 0.8) + compressed rolling beach surf & swash!
          float beachZone = (1.0 - smoothstep(-0.25, 7.2, organicDepth)) * (1.0 - smoothstep(0.18, 0.52, fragRockSlope));
          // 1) True 3D Miche shoaling trigger: real incoming swells break dynamically when wave height approaches 0.8 * depth!
          float localWaveH = max(0.0, vCrestHeight * 2.0);
          float micheRatio = localWaveH / max(0.40, trueDepth);
          float micheTrigger = smoothstep(0.42, 0.82, micheRatio) * smoothstep(0.15, 1.1, trueDepth) * (1.0 - smoothstep(4.5, 9.5, trueDepth));
          float micheCrestFoam = micheTrigger * (1.0 - smoothstep(0.25, 0.65, fragRockSlope)) * smoothstep(0.24, 0.72, foamCore * 0.72 + foamLace * 0.45) * (0.35 + 0.65 * vShelter);

          // 2) Compressed shoaling wave trains (wavelength shortens as sqrt(depth) near the beach, bright white leading lip!)
          float shoalCoord = sqrt(max(0.12, max(0.0, organicDepth))) * 3.15;
          float rollPhase = shoalCoord + uTime * (1.55 + 0.45 * windNorm) + fSample1.g * 1.65;
          float rollSin = max(0.0, sin(rollPhase));
          float rollLip = pow(rollSin, 4.2) * (0.68 + 0.32 * foamCore);
          float rollTrail = pow(max(0.0, sin(rollPhase - 0.55)), 2.2) * laceDetail * 0.58;
          // Pulsing translucent swash lace washing gently up & down the beach edge (0..2.6m depth)
          float swashPulse = 0.62 + 0.38 * sin(uTime * 1.15 + fSample2.r * 2.4);
          float swashWeb = (1.0 - smoothstep(0.0, 2.6, organicDepth)) * smoothstep(0.22, 0.78, foamLace * 0.85 + foamCore * 0.30) * swashPulse;
          float windSurfAmp = mix(0.32, 1.0, smoothstep(4.0, 22.0, uWindSpeed)) * (0.28 + 0.72 * vShelter);
          float beachSurf = max(micheCrestFoam * 1.15, beachZone * max(max(rollLip, rollTrail), swashWeb * 0.88) * windSurfAmp);

          // Energetic plunging/surging whitewater strictly hugging true 3D steep rocky cliffs, skerries & sea stacks on ALL 4 maps!
          // Because vertical cliffs & rock outcrops drop steeply into deep water, we detect 3D proximity to actual rock meshes
          // in uRefractionDepth using depth-banded neighbor taps (zero open-ocean cost: only runs where fragDepth < 22m & exposed).
          float rockZone = (1.0 - smoothstep(-0.3, 2.6, organicDepth)) * smoothstep(0.24, 0.70, fragRockSlope);
          if (uHasRefraction > 0.5 && fragDepth < 22.0 && vShelter > 0.22 && camDist < 1100.0 && vClipPos.w > 0.05) {
            // Exclude the player's own hull so sailing right beside a cliff doesn't trigger rock foam on the boat
            float notOwnHull = smoothstep(boatHalfBeam + 1.5 * hullBeamScale, boatHalfBeam + 4.5 * hullBeamScale, bSide)
                             + smoothstep(bowF + 0.6 * hullLenScale, bowF + 4.5 * hullLenScale, bFwd)
                             + smoothstep(sternF - 0.6 * hullLenScale, sternF - 4.5 * hullLenScale, bFwd);
            notOwnHull = clamp(notOwnHull, 0.0, 1.0);
            float invDist = 1.0 / max(vViewDepth * 0.92, 5.0);
            vec2 aspectScale = vec2(0.56, 1.0);
            // Expand breaker reach dramatically in heavy swell & gale conditions
            float swellReach = mix(0.90, 1.85, smoothstep(8.0, 34.0, uWindSpeed));
            // Warp tap offsets organically with foam noise so the breaker collar is ragged and alive, never geometric
            vec2 organicJit = (fSample1 - 0.5) * 0.38 + (fSample2 - 0.5) * 0.20;
            vec2 rInner = min(vec2(0.095), aspectScale * (6.8 * swellReach * invDist));
            vec2 rOuter = min(vec2(0.165), aspectScale * (15.5 * swellReach * invDist));

            float rockHit = 0.0;
            // Only count EMERGENT rock/cliff geometry (depth <= water surface + 0.55m), NEVER submerged 2..5m sandy lagoon seabeds!
            // 4 diagonal inner taps (~6.8..12.5m from rock wall -> bright surging whitewater collar)
            vec2 d0 = clamp(rockScreenUv + (vec2( 0.71,  0.71) + organicJit) * rInner, vec2(0.002), vec2(0.998));
            vec2 d1 = clamp(rockScreenUv + (vec2(-0.71,  0.71) + organicJit) * rInner, vec2(0.002), vec2(0.998));
            vec2 d2 = clamp(rockScreenUv + (vec2( 0.71, -0.71) + organicJit) * rInner, vec2(0.002), vec2(0.998));
            vec2 d3 = clamp(rockScreenUv + (vec2(-0.71, -0.71) + organicJit) * rInner, vec2(0.002), vec2(0.998));
            float t0 = linearizeDepth(texture2D(uRefractionDepth, d0).r, uCameraNear, uCameraFar) - vViewDepth;
            float t1 = linearizeDepth(texture2D(uRefractionDepth, d1).r, uCameraNear, uCameraFar) - vViewDepth;
            float t2 = linearizeDepth(texture2D(uRefractionDepth, d2).r, uCameraNear, uCameraFar) - vViewDepth;
            float t3 = linearizeDepth(texture2D(uRefractionDepth, d3).r, uCameraNear, uCameraFar) - vViewDepth;
            rockHit += (step(-16.0, t0) * (1.0 - smoothstep(-0.10, 0.55, t0))) * 0.72;
            rockHit += (step(-16.0, t1) * (1.0 - smoothstep(-0.10, 0.55, t1))) * 0.72;
            rockHit += (step(-16.0, t2) * (1.0 - smoothstep(-0.10, 0.55, t2))) * 0.72;
            rockHit += (step(-16.0, t3) * (1.0 - smoothstep(-0.10, 0.55, t3))) * 0.72;

            // 4 cardinal outer taps (~15.5..28.5m from rock wall -> lacy receding wash & swell rebound)
            vec2 c0 = clamp(rockScreenUv + (vec2( 1.0,  0.0) + organicJit) * rOuter, vec2(0.002), vec2(0.998));
            vec2 c1 = clamp(rockScreenUv + (vec2(-1.0,  0.0) + organicJit) * rOuter, vec2(0.002), vec2(0.998));
            vec2 c2 = clamp(rockScreenUv + (vec2( 0.0,  1.0) + organicJit) * rOuter, vec2(0.002), vec2(0.998));
            vec2 c3 = clamp(rockScreenUv + (vec2( 0.0, -1.0) + organicJit) * rOuter, vec2(0.002), vec2(0.998));
            float o0 = linearizeDepth(texture2D(uRefractionDepth, c0).r, uCameraNear, uCameraFar) - vViewDepth;
            float o1 = linearizeDepth(texture2D(uRefractionDepth, c1).r, uCameraNear, uCameraFar) - vViewDepth;
            float o2 = linearizeDepth(texture2D(uRefractionDepth, c2).r, uCameraNear, uCameraFar) - vViewDepth;
            float o3 = linearizeDepth(texture2D(uRefractionDepth, c3).r, uCameraNear, uCameraFar) - vViewDepth;
            rockHit += (step(-22.0, o0) * (1.0 - smoothstep(-0.10, 0.55, o0))) * 0.44;
            rockHit += (step(-22.0, o1) * (1.0 - smoothstep(-0.10, 0.55, o1))) * 0.44;
            rockHit += (step(-22.0, o2) * (1.0 - smoothstep(-0.10, 0.55, o2))) * 0.44;
            rockHit += (step(-22.0, o3) * (1.0 - smoothstep(-0.10, 0.55, o3))) * 0.44;

            // Full strength on steep cliffs/rocks, gentler near sandy beaches (where beachSurf handles rolling surf)
            float coastExposure = smoothstep(0.22, 0.55, vShelter);
            float slopeBoost = mix(0.32, 1.0, smoothstep(0.14, 0.45, fragRockSlope));
            float rockProximity = clamp(rockHit, 0.0, 1.0) * coastExposure * slopeBoost * notOwnHull;
            rockZone = max(rockZone, rockProximity);
          }
          float swellImpact = clamp(0.75 + max(0.0, vCrestHeight) * 0.55 + 0.35 * sin(uTime * 1.95 + fSample1.r * 4.2 + fSample2.g * 2.5), 0.35, 1.45);
          float rockLace = smoothstep(0.14, 0.68, foamLace * 0.88 + foamCore * 0.58);
          float cliffBreaker = rockZone * swellImpact * rockLace * (0.50 + 0.50 * vShelter) * mix(0.55, 1.38, smoothstep(4.0, 28.0, uWindSpeed));
          float shoreFoam = clamp(max(beachSurf, cliffBreaker * 1.15) * mix(1.0, 0.25, uFreshwater), 0.0, 0.98);

          // Hull-waterline contact foam collar + per-pixel bow moustache + Kelvin V-wake + stern lacy foam (EXACT hull-conforming!)
          float roughWakeBoost = 1.0 + 0.34 * galeFrag;
          float pixelBowMoustache = 0.0;
          float foamCamMax = min(195.0, max(160.0, hullSpan * 3.2));
          if (camDist < foamCamMax && bFwd > sternF - hullSpan * 0.35 && bFwd < bowF + hullSpan * 0.05 && bSide < uHullBounds.z + hullSpan * 0.72) {
            float hbM = bFwd >= sternF ? boatHalfBeam : uHullProf0.x * smoothstep(sternF - hullSpan * 0.35, sternF, bFwd);
            float bowCutM = bowF - 0.35 * hullLenScale;
            float aftBow = max(0.0, bowCutM - bFwd);
            float aftBowN = aftBow / hullLenScale;
            float bowTrack = hbM + 0.10 * hullBeamScale + pow(aftBowN, 1.15) * 0.28 * hullBeamScale;
            float bowDist = (bSide - bowTrack) / hullBeamScale;
            float bowW = 0.38 + 0.10 * aftBowN;
            float bowEnv = exp(-(bowDist * bowDist) / (bowW * bowW))
                         * smoothstep(bowCutM + 0.18 * hullLenScale, bowCutM - 0.75 * hullLenScale, bFwd)
                         * exp(-aftBowN * 0.12);
            pixelBowMoustache = bowEnv * smoothstep(1.8, 5.6, uBoatSpeedKts);
          }
          float combinedRidge = max(vWakeRidge, pixelBowMoustache * 1.15);
          float bowKelvinFoam = smoothstep(0.15, 0.62, combinedRidge * (0.65 + 0.95 * foamLace) * roughWakeBoost) * (0.50 + 0.50 * foamCore);
          float sternLaceFoam = smoothstep(0.16, 0.68, vWakeTurbulence * (0.62 + 0.95 * foamLace) * roughWakeBoost) * 0.92;
          float hullContactFoam = 0.0;
          if (boatHalfBeam > 0.1 && camDist < foamCamMax) {
            float collarW = clamp(0.32 * pow(hullBeamScale, 0.55), 0.28, 0.78);
            float hullEdgeDist = abs(bSide - boatHalfBeam) / collarW;
            float hullBand = exp(-hullEdgeDist * hullEdgeDist * 1.15)
                           * smoothstep(sternF, sternF + 0.65 * hullLenScale, bFwd)
                           * smoothstep(bowF - 0.15 * hullLenScale, bowF - 0.85 * hullLenScale, bFwd);
            float cutwaterWeight = smoothstep(bowF - hullSpan * 0.28, bowF - hullSpan * 0.03, bFwd);
            float slowBowCollar = smoothstep(1.2, 3.8, uBoatSpeedKts) * (0.42 + 0.58 * cutwaterWeight) * 0.78;
            float fastHullCollar = smoothstep(3.4, 7.2, uBoatSpeedKts) * (0.58 + 0.42 * cutwaterWeight) * 1.0;
            float waveSlapCollar = smoothstep(14.0, 28.0, uWindSpeed) * vShelter * 0.34;
            float lacyCollar = clamp(fSample2.r * 0.72 + fSample1.r * 0.45, 0.0, 1.0);
            hullContactFoam = hullBand * lacyCollar * max(max(slowBowCollar, fastHullCollar), waveSlapCollar);
          }

          if (uRemoteBoatCount > 0.5 && camDist < 480.0) {
            float remoteSternTurb = 0.0;
            for (int rb = 0; rb < ${MAX_REMOTE_WAKES}; rb++) {
              if (float(rb) >= uRemoteBoatCount) break;
              vec4 rps = uRemoteBoatsPosSpd[rb];
              vec2 rScale = uRemoteBoatsScale[rb];
              vec2 rRel = vWorldPos.xz - rps.xz;
              float maxFoamR = 92.0 * rScale.x;
              if (dot(rRel, rRel) > maxFoamR * maxFoamR) continue;
              vec2 rFwdV = uRemoteBoatsFwd[rb];
              vec2 rRight = vec2(-rFwdV.y, rFwdV.x);
              float rFwd = dot(rRel, rFwdV) / rScale.x;
              float rSide = abs(dot(rRel, rRight)) / rScale.y;
              float rSpd = rps.w;
              float rHb = evalFragHalfBeam(rFwd);
              if (rHb > 0.1) {
                if (rFwd > -9.5 && rFwd < 8.5 && rSide < 12.0) {
                  float aftBow = max(0.0, 7.35 - rFwd);
                  float bowTrack = rHb + 0.14 + pow(aftBow, 1.15) * 0.28;
                  float bowDist = rSide - bowTrack;
                  float bowW = 0.42 + 0.10 * aftBow;
                  float bowEnv = exp(-(bowDist * bowDist) / (bowW * bowW)) * smoothstep(8.1, 6.9, rFwd) * exp(-aftBow * 0.12);
                  pixelBowMoustache = max(pixelBowMoustache, bowEnv * smoothstep(1.8, 5.6, rSpd));
                }
                float hullEdgeDist = abs(rSide - rHb);
                float hullBand = exp(-hullEdgeDist * hullEdgeDist * 10.5) * smoothstep(-7.15, -6.4, rFwd) * smoothstep(7.48, 6.8, rFwd);
                float cutwaterWeight = smoothstep(3.5, 7.2, rFwd);
                float slowBowCollar = smoothstep(1.2, 3.8, rSpd) * (0.42 + 0.58 * cutwaterWeight) * 0.78;
                float fastHullCollar = smoothstep(3.4, 7.2, rSpd) * (0.58 + 0.42 * cutwaterWeight) * 1.0;
                float waveSlapCollar = smoothstep(14.0, 28.0, uWindSpeed) * vShelter * 0.34;
                float lacyCollar = clamp(fSample2.r * 0.72 + fSample1.r * 0.45, 0.0, 1.0);
                hullContactFoam = max(hullContactFoam, hullBand * lacyCollar * max(max(slowBowCollar, fastHullCollar), waveSlapCollar));
              }
              // Per-pixel Kelvin V-wake arms & trailing stern foam plume (scales properly to tall ships!)
              if (rSpd > 0.8 && rFwd < -5.2 && rFwd > -76.0) {
                float along = max(0.0, -6.2 - rFwd);
                float sternBlend = smoothstep(0.0, 1.35, along);
                float rFoamSpd = smoothstep(1.4, 5.2, rSpd);
                float vArm = 0.85 + along * 0.34;
                float armW = 0.72 + along * 0.055;
                float armEnv = exp(-pow((rSide - vArm) / armW, 2.0)) * (0.40 + 0.60 * sternBlend) * exp(-along * 0.045);
                pixelBowMoustache = max(pixelBowMoustache, armEnv * rFoamSpd * 0.92);
                float sternCore = exp(-rSide * rSide / (1.35 + along * 0.095)) * exp(-along * 0.042) * smoothstep(-5.2, -6.6, rFwd);
                remoteSternTurb = max(remoteSternTurb, sternCore * rFoamSpd * 1.12);
              }
            }
            float remoteRidge = max(vWakeRidge, pixelBowMoustache * 1.15);
            bowKelvinFoam = smoothstep(0.15, 0.62, remoteRidge * (0.65 + 0.95 * foamLace) * roughWakeBoost) * (0.50 + 0.50 * foamCore);
            sternLaceFoam = max(sternLaceFoam, smoothstep(0.16, 0.68, remoteSternTurb * (0.62 + 0.95 * foamLace) * roughWakeBoost) * 0.92);
          }

          float wakeFoam = clamp(bowKelvinFoam + sternLaceFoam + hullContactFoam, 0.0, 0.94);

          float totalFoam = clamp(max(whitecap, langmuirStreaks) + shoreFoam * 0.90 + wakeFoam, 0.0, 0.94);

          // Real directional sun/moon shadow map cast by hull, masts & sails onto the ocean surface & wake!
          // Keep full 100% shadow occlusion at ANY drone zoom distance (sampleSunWaterShadow already fast-exits outside the boat's frustum!)
          float sunWaterShadow = 0.0;
          if (uHasSunShadow > 0.5 && (uSunDir.y > -0.02 || uDaylight < 0.35)) {
            float shadowWeight = max(smoothstep(-0.02, 0.015, uSunDir.y), (1.0 - uDaylight) * 0.85);
            sunWaterShadow = sampleSunWaterShadow(vWorldPos, N) * shadowWeight;
          }

          // Directional wave-slope & trough chiaroscuro relief lighting (balanced so crests never look like light-blue bands!)
          float waveSlopeLight = clamp(dot(N, uSunDir) * 0.5 + 0.5, 0.0, 1.0);
          float troughShade = mix(0.74, 1.08, smoothstep(-0.85, 1.15, vCrestHeight));
          float facetRelief = mix(0.78, 1.20, waveSlopeLight) * troughShade;
          waterBody *= mix(1.0, facetRelief, 0.62);
          waterBody *= mix(1.0, 0.62, sunWaterShadow * 0.92);

          // Deep Emerald-Turquoise Subsurface Scattering through elevated wave crests (restrained in deep/overcast open sea!)
          float backScatter = pow(clamp(dot(V, normalize(-uSunDir + N * 0.44)), 0.0, 1.0), 3.0);
          float posCrestH = max(0.0, vCrestHeight);
          float crestThin = clamp(posCrestH * 0.55 + max(0.0, vJacobianFoam * 0.28), 0.0, 1.15);
          float topLight = waveSlopeLight * smoothstep(0.18, 1.15, posCrestH);
          vec3 sssTint = mix(
            mix(vec3(0.014, 0.24, 0.17), vec3(0.04, 0.34, 0.24), shallowT),
            mix(vec3(0.012, 0.24, 0.29), vec3(0.05, 0.46, 0.44), shallowT),
            uTropical
          );
          float sssDepthAtten = mix(0.24 + 0.76 * shallowT, 0.34 + 0.66 * shallowT, uTropical) * (0.28 + 0.72 * sunClear);
          waterBody += sssTint * (backScatter * 0.90 + topLight * 0.10) * crestThin * uSunColor * sssDepthAtten
                     * (0.25 + 0.75 * clamp(uSunDir.y * 2.0, 0.0, 1.0)) * mix(0.18, 1.0, uDaylight) * (1.0 - totalFoam * 0.70) * (1.0 - sunWaterShadow * 0.70);

          // Smooth Schlick Fresnel blending: deep cobalt troughs when looking down, silky sky/cloud reflections toward the horizon!
          float fresnelWeight = mix(0.88, 0.56, roughSea);
          vec3 color = mix(waterBody, reflColor * mix(1.0, 0.90, sunWaterShadow * 0.65), clamp(fresnel * fresnelWeight, 0.03, mix(0.88, 0.64, roughSea)));

          // Hull-waterline contact shadow (ambient occlusion beneath flared bow, counter stern & topsides)
          if (camDist < foamCamMax && bFwd > sternF - 0.8 * hullLenScale && bFwd < bowF + 1.0 * hullLenScale) {
            float hullSpanShadow = smoothstep(sternF - 0.6 * hullLenScale, sternF + 0.6 * hullLenScale, bFwd)
                                 * smoothstep(bowF + 0.8 * hullLenScale, bowF - 0.5 * hullLenScale, bFwd);
            float sideDistAO = max(0.0, bSide - boatHalfBeam) / max(1.0, pow(hullBeamScale, 0.6));
            float proxAO = exp(-sideDistAO * sideDistAO * 2.4) * hullSpanShadow;
            float overhangBoost = smoothstep(bowF - hullSpan * 0.22, bowF, bFwd)
                                + smoothstep(sternF + hullSpan * 0.22, sternF, bFwd);
            float aoAmt = clamp(proxAO * (0.20 + 0.12 * overhangBoost), 0.0, 0.34);
            color *= (1.0 - aoAmt);
          }

          // Physically-based Cox-Munk / Fresnel 3-lobe GGX Sun & Moon glitter path ("traînée du soleil sur la mer")
          vec3 hSum = uSunDir + V;
          vec3 H = dot(hSum, hSum) > 1e-5 ? normalize(hSum) : vec3(0.0, 1.0, 0.0);
          float NoH = max(dot(N, H), 0.0);
          float VoH = clamp(dot(V, H), 0.0, 1.0);
          float specFresnel = 0.04 + 0.96 * pow(1.0 - VoH, 5.0);
          float lowSunBoost = 1.0 + 2.2 * (1.0 - smoothstep(0.02, 0.32, uSunDir.y));
          float sunAboveHoriz = smoothstep(-0.015, 0.035, uSunDir.y);
          float clearSunPath = 1.0 - smoothstep(0.32, 0.92, uCloudCover) * 0.90;
          // At sunset, grazing Fresnel -> 1.0 produces a blazing molten-gold glitter road from horizon to foreground!
          float roughCore = mix(0.016, 0.044, windNorm);
          float roughPath = mix(0.055, 0.118, windNorm);
          float ggxCore = ggxDistribution(NoH, roughCore) * 0.16;
          float ggxPath = ggxDistribution(NoH, roughPath) * 0.13 * lowSunBoost;
          float ggxSheen = ggxDistribution(NoH, 0.22) * 0.055 * lowSunBoost;
          // Warm golden-amber tint on sunset glitter road, crisp diamond-white at midday
          vec3 glitterCol = mix(vec3(1.0, 0.58, 0.20), uSunColor * 1.15, smoothstep(0.02, 0.25, uSunDir.y));
          float glitterVis = mix(0.35, 1.0, sunAboveHoriz) * clearSunPath * (1.0 - totalFoam * 0.88) * (1.0 - sunWaterShadow * 0.98);
          // Also keep subtle silver moon glitter path at night
          float dayOrMoon = max(sunVis * sunAboveHoriz, (1.0 - uDaylight) * 0.42);
          color += glitterCol * (ggxCore + ggxPath + ggxSheen) * (0.28 + 0.72 * specFresnel) * glitterVis * dayOrMoon;

          // Composite natural sea foam & wake:
          // - Ambient light comes from overhead sky; direct sunlight hits ONLY wave slopes facing the sun & outside hull shadow!
          // - Night wake stays subtle dark silver-slate, with warm amber stern-lantern illumination close to the transom!
          vec3 foamColor = mix(vec3(0.84, 0.90, 0.94), vec3(1.0, 1.0, 1.0), clamp(foamCore + crestLip * 0.55, 0.0, 1.0));
          float waveFaceSun = smoothstep(0.02, 0.48, max(dot(N, uSunDir), 0.0));
          float foamShade = clamp(0.82 + foamRelief * 0.52 + (waveSlopeLight - 0.5) * 0.34, 0.62, 1.18);
          foamColor *= foamShade;
          vec3 overheadSky = mix(uSkyZenith, uSkyHorizon, 0.34);
          float sunLum = dot(uSunColor, vec3(0.299, 0.587, 0.114));
          vec3 softSunTint = mix(uSunColor, vec3(sunLum), 0.38);
          float sunLitMask = (1.0 - sunWaterShadow * 0.88) * sunClear * sunAboveHoriz * (0.18 + 0.82 * waveFaceSun);
          float sunHeightBright = mix(0.66, 1.0, smoothstep(0.01, 0.26, uSunDir.y));
          vec3 dayFoamLight = (overheadSky * 0.64 + softSunTint * 0.64 * sunLitMask) * sunHeightBright * overcastDim;
          float middayWhite = smoothstep(0.18, 0.42, uSunDir.y) * (1.0 - uCloudCover * 0.65) * (1.0 - sunWaterShadow * 0.78) * (0.25 + 0.75 * waveFaceSun);
          dayFoamLight = mix(dayFoamLight, vec3(0.94) * overcastDim, middayWhite * 0.40);
          // Subtle midnight-blue/silver wake at night + silky radial Gaussian stern-lantern halo wrapping softly around the aft quarters
          float nightAmt = 1.0 - smoothstep(0.0, 0.42, uDaylight);
          float sternGlow = 0.0;
          if (nightAmt > 0.02 && bFwd < -2.2 && bFwd > -26.0 && bSide < 13.0) {
            float dStern = length(vec2((bFwd + 7.5) * 0.30, bSide * 0.36));
            float aftWrap = smoothstep(-2.4, -7.2, bFwd);
            sternGlow = exp(-dStern * dStern * 1.05) * aftWrap * nightAmt;
          }
          vec3 sternLanternCol = vec3(0.95, 0.54, 0.18) * sternGlow * (0.45 + 0.55 * waveSlopeLight);
          vec3 nightFoamLight = (uSkyZenith * 0.42 + uSkyHorizon * 0.20 + uSunColor * 0.045 * (1.0 - sunWaterShadow * 0.80) * (0.25 + 0.75 * waveFaceSun)) + sternLanternCol * 0.65;
          foamColor *= mix(nightFoamLight, dayFoamLight, smoothstep(0.0, 0.42, uDaylight));
          // Also cast a soft warm reflection of the stern lanterns onto the dark night water ripples right behind the transom!
          color += sternLanternCol * (0.20 + 0.35 * fresnel) * (1.0 - totalFoam * 0.65);
          foamColor *= mix(1.0, 0.82, sunWaterShadow * 0.75);
          color = mix(color, foamColor, totalFoam * mix(0.72, 0.96, smoothstep(0.0, 0.36, uDaylight)));

          // Soft atmospheric horizon mist + gale sea-spray haze (blends distant simplified waves cleanly!)
          float fogFactor = 1.0 - exp(-pow(camDist * uFogDensity, 1.85));
          float horizMist = smoothstep(mix(1250.0, 820.0, galeFrag), mix(6500.0, 4800.0, galeFrag), camDist) * mix(0.24, 0.42, galeFrag);
          float sunAzScatter = pow(max(dot(-V, uSunDir), 0.0), 5.0) * uTwilight * 0.40 * (0.25 + 0.75 * sunClear);
          vec3 horizBlend = uFogColor + uSunColor * sunAzScatter;
          color = mix(color, horizBlend, clamp(max(fogFactor, horizMist), 0.0, 1.0));

          // If ever viewed from beneath a wave crest, render murky translucent underwater surface instead of an invisible backface hole!
          if (!gl_FrontFacing) {
            vec3 underDeep = mix(vec3(0.015, 0.085, 0.125), vec3(0.020, 0.165, 0.210), uTropical) * (0.28 + 0.72 * uDaylight);
            float underBright = clamp(dot(-N, uSunDir) * 0.5 + 0.5, 0.0, 1.0);
            vec3 underCol = underDeep * (0.75 + 0.55 * underBright) + uSunColor * pow(max(dot(V, -uSunDir), 0.0), 6.0) * 0.22 * sunVis;
            float underFog = 1.0 - exp(-camDist * 0.055);
            color = mix(underCol, underDeep * 0.72, underFog);
          }

          gl_FragColor = vec4(color, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }
      `,
      side: THREE.DoubleSide,
    });

    this.mesh = new THREE.Mesh(geom, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 2;
    this.isFreshwater = isFreshwater;
    this.mesh.onBeforeRender = () => {
      const sl = this.sunLightRef;
      if (sl && sl.castShadow && sl.shadow.map) {
        const map = sl.shadow.map;
        this.material.uniforms.uSunShadowMap.value = map.texture;
        this.material.uniforms.uSunShadowMatrix.value.copy(sl.shadow.matrix);
        this.material.uniforms.uSunShadowTexel.value.set(1 / Math.max(1, map.width), 1 / Math.max(1, map.height));
        this.material.uniforms.uHasSunShadow.value = 1.0;
      } else {
        this.material.uniforms.uHasSunShadow.value = 0.0;
      }
    };

    // Lightweight 3D wind-blown crest spindrift (strictly within 14..110m around boat, disabled on mobile/calm)
    this.spindriftPuffs = Array.from({ length: SPINDRIFT_COUNT }, (_, i) => ({
      x: 0,
      y: -50,
      z: 0,
      vx: 0,
      vy: 0,
      vz: 0,
      age: (i / SPINDRIFT_COUNT) * 1.6,
      life: 1.4,
      baseSize: 1.8,
      peakAlpha: 0,
    }));
    this.spindriftPos = new Float32Array(SPINDRIFT_COUNT * 3);
    this.spindriftAlpha = new Float32Array(SPINDRIFT_COUNT);
    this.spindriftSize = new Float32Array(SPINDRIFT_COUNT);

    const sdGeom = new THREE.BufferGeometry();
    sdGeom.setAttribute('position', new THREE.BufferAttribute(this.spindriftPos, 3));
    sdGeom.setAttribute('aAlpha', new THREE.BufferAttribute(this.spindriftAlpha, 1));
    sdGeom.setAttribute('aSize', new THREE.BufferAttribute(this.spindriftSize, 1));

    this.spindriftMat = new THREE.ShaderMaterial({
      uniforms: {
        uMap: { value: createSpindriftTexture() },
        uTint: { value: new THREE.Color(0xeef6fb) },
        uFogColor: { value: new THREE.Color(0x9ab0c2) },
        uFogDensity: { value: 0.00018 },
      },
      transparent: true,
      depthWrite: false,
      vertexShader: /* glsl */ `
        attribute float aAlpha;
        attribute float aSize;
        varying float vAlpha;
        varying float vCamDist;
        void main() {
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          vCamDist = max(1.0, -mv.z);
          // Fade softly when too close to lens so droplets never magnify into large blobs
          float nearGuard = smoothstep(8.0, 20.0, vCamDist);
          vAlpha = aAlpha * nearGuard;
          gl_PointSize = clamp(aSize * (175.0 / vCamDist), 0.0, 44.0);
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform sampler2D uMap;
        uniform vec3 uTint;
        uniform vec3 uFogColor;
        uniform float uFogDensity;
        varying float vAlpha;
        varying float vCamDist;
        void main() {
          if (vAlpha <= 0.004) discard;
          vec4 tex = texture2D(uMap, gl_PointCoord);
          float a = tex.a * vAlpha;
          if (a <= 0.004) discard;
          float fogF = 1.0 - exp(-pow(vCamDist * uFogDensity, 1.85));
          vec3 col = mix(tex.rgb * uTint, uFogColor, clamp(fogF, 0.0, 1.0));
          gl_FragColor = vec4(col, a);
        }
      `,
    });

    this.spindriftPoints = new THREE.Points(sdGeom, this.spindriftMat);
    this.spindriftPoints.frustumCulled = false;
    this.spindriftPoints.visible = false;
    this.mesh.add(this.spindriftPoints);
  }

  public setSunLight(light: THREE.DirectionalLight): void {
    this.sunLightRef = light;
  }

  public setQuality(profile: QualityProfile): void {
    this.mobileFast = Boolean(profile.mobileFast);
    this.material.uniforms.uDetailOctaves.value = profile.oceanDetailOctaves;
    this.material.uniforms.uMobileFast.value = profile.mobileFast ? 1.0 : 0.0;
    this.material.uniforms.uEnableRefraction.value = profile.enableRefraction ? 1.0 : 0.0;
    if (profile.oceanRings !== this.curRings || profile.oceanSectors !== this.curSectors) {
      this.curRings = profile.oceanRings;
      this.curSectors = profile.oceanSectors;
      const oldGeom = this.mesh.geometry;
      this.mesh.geometry = this.createRadialOceanGeometry(26000, this.curRings, this.curSectors);
      oldGeom.dispose();
    }
  }

  public setReflection(tex: THREE.Texture | null, matrix: THREE.Matrix4 | null, active: boolean): void {
    this.material.uniforms.uHasReflection.value = active && tex ? 1.0 : 0.0;
    if (active && tex) {
      this.material.uniforms.uReflectionMap.value = tex;
    }
    if (matrix) {
      this.material.uniforms.uReflectMatrix.value.copy(matrix);
    }
  }

  public setRefraction(
    colorTex: THREE.Texture | null,
    depthTex: THREE.Texture | null,
    near: number,
    far: number,
    active: boolean
  ): void {
    this.material.uniforms.uHasRefraction.value = active && colorTex && depthTex ? 1.0 : 0.0;
    if (active && colorTex && depthTex) {
      this.material.uniforms.uRefractionMap.value = colorTex;
      this.material.uniforms.uRefractionDepth.value = depthTex;
    }
    this.material.uniforms.uCameraNear.value = near;
    this.material.uniforms.uCameraFar.value = far;
  }

  private createRadialOceanGeometry(maxRadius: number, rings: number, sectors: number): THREE.BufferGeometry {
    const positions: number[] = [];
    const indices: number[] = [];

    positions.push(0, 0, 0);

    for (let r = 1; r <= rings; r++) {
      const t = r / rings;
      const radius = maxRadius * Math.pow(t, 3.1);
      for (let s = 0; s < sectors; s++) {
        const a = (s / sectors) * Math.PI * 2;
        positions.push(Math.cos(a) * radius, 0, Math.sin(a) * radius);
      }
    }

    for (let s = 0; s < sectors; s++) {
      const sNext = (s + 1) % sectors;
      indices.push(0, 1 + sNext, 1 + s);
    }

    for (let r = 1; r < rings; r++) {
      const row0 = 1 + (r - 1) * sectors;
      const row1 = 1 + r * sectors;
      for (let s = 0; s < sectors; s++) {
        const sNext = (s + 1) % sectors;
        const a = row0 + s;
        const b = row0 + sNext;
        const c = row1 + sNext;
        const d = row1 + s;
        indices.push(a, b, c, a, c, d);
      }
    }

    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geom.setIndex(indices);
    return geom;
  }

  public update(
    time: number,
    boatX: number,
    boatY: number,
    boatZ: number,
    boatHeading: number,
    boatSpeedKts: number,
    windSpeedKts: number,
    windFromRad: number,
    sunDir: THREE.Vector3,
    sunColor: THREE.Color,
    skyHorizon: THREE.Color,
    skyZenith: THREE.Color,
    fogColor: THREE.Color,
    fogDensity: number,
    daylight = 1.0,
    twilight = 0.0,
    cloudCover = 0.38
  ) {
    // Track Tally Ho continuously so radial near-field vertices never snap/stutter
    this.mesh.position.x = boatX;
    this.mesh.position.z = boatZ;

    const u = this.material.uniforms;
    const dt = this.hasLastTime && time >= this.lastTime ? Math.min(0.1, time - this.lastTime) : 0;
    this.lastTime = time;
    this.hasLastTime = true;

    if (!this.wakeInitialized) {
      this.smoothWindSpeed = windSpeedKts;
    } else {
      this.smoothWindSpeed += (windSpeedKts - this.smoothWindSpeed) * Math.min(1, dt * 2.5);
    }
    const windNorm = Math.max(0, Math.min(1, this.smoothWindSpeed / 30.0));
    this.rippleDrift += dt * (0.055 + 0.065 * windNorm);

    u.uTime.value = time;
    u.uRippleDrift.value = this.rippleDrift;
    u.uDaylight.value = daylight;
    u.uTwilight.value = twilight;
    u.uCloudCover.value = cloudCover;
    u.uWindSpeed.value = this.smoothWindSpeed;
    const travelAngle = windFromRad + Math.PI;
    u.uWindTravelDir.value.set(Math.sin(travelAngle), -Math.cos(travelAngle));
    u.uSunDir.value.copy(sunDir).normalize();
    u.uSunColor.value.copy(sunColor);
    u.uSkyHorizon.value.copy(skyHorizon);
    u.uSkyZenith.value.copy(skyZenith);
    u.uFogColor.value.copy(fogColor);
    u.uFogDensity.value = fogDensity;
    const spdKts = Math.abs(boatSpeedKts);
    u.uBoatPos.value.set(boatX, boatY, boatZ);
    u.uBoatFwd.value.set(Math.sin(boatHeading), -Math.cos(boatHeading));
    u.uBoatSpeedKts.value = spdKts;
    u.uBoatSpeedNorm.value = Math.min(1.45, Math.pow(Math.max(0, spdKts - 0.35) / 8.2, 2.0));

    const fwdX = Math.sin(boatHeading);
    const fwdZ = -Math.cos(boatHeading);
    const sternOffset = Math.max(2.0, -this.hullSternFwd - 0.35);
    const sternX = boatX - fwdX * sternOffset;
    const sternZ = boatZ - fwdZ * sternOffset;

    if (!this.wakeInitialized) {
      this.prevSternX = sternX;
      this.prevSternZ = sternZ;
      this.lastWakeX = sternX;
      this.lastWakeZ = sternZ;
      this.totalDist = 0;
      for (const wp of this.wakeData) wp.set(99999, 99999, 0, 0);
      this.wakeData[0].set(sternX, sternZ, 0, spdKts);
      this.wakeInitialized = true;
    } else {
      const stepDist = Math.hypot(sternX - this.prevSternX, sternZ - this.prevSternZ);
      if (stepDist > 50) {
        // Vessel was teleported/repositioned on chart
        this.smoothWindSpeed = windSpeedKts;
        u.uWindSpeed.value = this.smoothWindSpeed;
        this.totalDist = 0;
        for (const wp of this.wakeData) wp.set(99999, 99999, 0, 0);
        this.lastWakeX = sternX;
        this.lastWakeZ = sternZ;
      } else {
        this.totalDist += stepDist;
      }
      this.prevSternX = sternX;
      this.prevSternZ = sternZ;

      const moved = Math.hypot(sternX - this.lastWakeX, sternZ - this.lastWakeZ);
      if (moved >= 1.4 * this.boatLenScale) {
        for (let i = WAKE_POINTS - 1; i >= 2; i--) {
          this.wakeData[i].copy(this.wakeData[i - 1]);
        }
        this.wakeData[1].set(sternX, sternZ, this.totalDist, spdKts);
        this.lastWakeX = sternX;
        this.lastWakeZ = sternZ;
      }
      // Keep slot 0 glued live to the stern every frame for 100% stutter-free transition
      this.wakeData[0].set(sternX, sternZ, this.totalDist, spdKts);
    }
    u.uTotalDist.value = this.totalDist;

    // Update lightweight 3D wind-blown crest spindrift (visible from fresh breeze >= 15.5 kts, desktop/tablet)
    const galeSpray = Math.max(0, Math.min(1, (this.smoothWindSpeed - 15.5) / 16.5));
    if (this.mobileFast || this.isFreshwater || galeSpray <= 0.01) {
      this.spindriftPoints.visible = false;
    } else {
      this.spindriftPoints.visible = true;
      const windMs = this.smoothWindSpeed * 0.514444;
      const travelX = Math.sin(travelAngle);
      const travelZ = -Math.cos(travelAngle);
      const dayLit = 0.25 + 0.75 * daylight;
      this.spindriftMat.uniforms.uTint.value
        .copy(skyHorizon)
        .lerp(sunColor, 0.42)
        .lerp(this.whiteColor, 0.35 * dayLit)
        .multiplyScalar(0.84 + 0.28 * dayLit);
      this.spindriftMat.uniforms.uFogColor.value.copy(fogColor);
      this.spindriftMat.uniforms.uFogDensity.value = fogDensity;

      const minCrestH = 0.36 + galeSpray * 0.50;
      const nextRand = () => {
        this.spindriftSeed = (this.spindriftSeed * 1664525 + 1013904223) >>> 0;
        return this.spindriftSeed / 4294967296;
      };

      for (let i = 0; i < SPINDRIFT_COUNT; i++) {
        const p = this.spindriftPuffs[i];
        p.age += dt;
        if (p.age >= p.life) {
          p.age = 0;
          p.life = 0.62 + nextRand() * 0.58;
          const dist = 16.0 + nextRand() * 94.0;
          const ang = nextRand() * Math.PI * 2;
          const wx = boatX + Math.cos(ang) * dist;
          const wz = boatZ + Math.sin(ang) * dist;
          const samp = sampleOcean(wx, wz, time, this.smoothWindSpeed, windFromRad, 1.0, 1.0, 40.0);
          const slope = Math.hypot(samp.normalX, samp.normalZ);
          if (samp.height > minCrestH && slope > 0.095) {
            p.x = wx;
            p.y = samp.height + 0.06;
            p.z = wz;
            const driftSpd = windMs * (0.68 + nextRand() * 0.45);
            p.vx = travelX * driftSpd + (nextRand() - 0.5) * 1.4;
            p.vy = 0.90 + galeSpray * 1.35 + nextRand() * 0.65;
            p.vz = travelZ * driftSpd + (nextRand() - 0.5) * 1.4;
            p.baseSize = 1.25 + galeSpray * 1.15 + nextRand() * 0.85;
            p.peakAlpha = Math.min(0.85, (0.42 + galeSpray * 0.38) * Math.min(1.4, slope * 4.8));
          } else {
            p.peakAlpha = 0;
            p.y = -50;
          }
        }

        const idx3 = i * 3;
        if (p.peakAlpha > 0.004) {
          p.x += p.vx * dt;
          p.y += p.vy * dt;
          p.z += p.vz * dt;
          p.vy -= 3.85 * dt;
          const t = p.age / p.life;
          const env = Math.sin(Math.min(1, t) * Math.PI);
          this.spindriftPos[idx3] = p.x - boatX;
          this.spindriftPos[idx3 + 1] = p.y;
          this.spindriftPos[idx3 + 2] = p.z - boatZ;
          this.spindriftAlpha[i] = p.peakAlpha * Math.pow(env, 1.15);
          this.spindriftSize[i] = p.baseSize * (0.78 + t * 0.62);
        } else {
          this.spindriftPos[idx3] = 0;
          this.spindriftPos[idx3 + 1] = -50;
          this.spindriftPos[idx3 + 2] = 0;
          this.spindriftAlpha[i] = 0;
          this.spindriftSize[i] = 0;
        }
      }
      (this.spindriftPoints.geometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
      (this.spindriftPoints.geometry.getAttribute('aAlpha') as THREE.BufferAttribute).needsUpdate = true;
      (this.spindriftPoints.geometry.getAttribute('aSize') as THREE.BufferAttribute).needsUpdate = true;
    }
  }

  public setRemoteBoats(boats: RemoteWakeBoat[], refX: number, refZ: number): void {
    const u = this.material.uniforms;
    if (boats.length === 0) {
      u.uRemoteBoatCount.value = 0;
      return;
    }
    const sorted =
      boats.length <= MAX_REMOTE_WAKES
        ? boats
        : [...boats].sort((a, b) => {
            const da = (a.x - refX) * (a.x - refX) + (a.z - refZ) * (a.z - refZ);
            const db = (b.x - refX) * (b.x - refX) + (b.z - refZ) * (b.z - refZ);
            return da - db;
          });
    const count = Math.min(MAX_REMOTE_WAKES, sorted.length);
    for (let i = 0; i < count; i++) {
      const b = sorted[i];
      this.remoteBoatPosSpd[i].set(b.x, b.y, b.z, Math.abs(b.speedKts));
      this.remoteBoatFwd[i].set(Math.sin(b.heading), -Math.cos(b.heading));
      this.remoteBoatScale[i].set(b.lenScale ?? 1.0, b.beamScale ?? 1.0);
    }
    u.uRemoteBoatCount.value = count;
  }

  public setHullProfile(profile: HullWaterlineProfile): void {
    this.hullSternFwd = profile.sternFwd;
    const u = this.material.uniforms;
    u.uHullBounds.value.set(profile.sternFwd, profile.bowFwd, profile.maxHalfBeam, profile.interiorDepth);
    u.uHullFreeboard.value = profile.freeboardY;
    const hb = profile.halfBeams;
    u.uHullProf0.value.set(hb[0] ?? 1.0, hb[1] ?? 1.2, hb[2] ?? 1.4, hb[3] ?? 1.6);
    u.uHullProf1.value.set(hb[4] ?? 1.7, hb[5] ?? 1.8, hb[6] ?? 1.9, hb[7] ?? 1.9);
    u.uHullProf2.value.set(hb[8] ?? 1.9, hb[9] ?? 1.8, hb[10] ?? 1.7, hb[11] ?? 1.6);
    u.uHullProf3.value.set(hb[12] ?? 1.4, hb[13] ?? 1.1, hb[14] ?? 0.8, hb[15] ?? 0.35);
  }

  public setBoatClass(isFife: boolean, lenScale = 1.0, beamScale = 1.0): void {
    if (this.isFifeBoat === isFife && this.boatLenScale === lenScale && this.boatBeamScale === beamScale) return;
    this.isFifeBoat = isFife;
    this.boatLenScale = lenScale;
    this.boatBeamScale = beamScale;
    this.material.uniforms.uIsFifeBoat.value = isFife ? 1.0 : 0.0;
    this.material.uniforms.uBoatScale.value.set(lenScale, beamScale);
    this.wakeInitialized = false;
    this.totalDist = 0;
    for (const wp of this.wakeData) {
      wp.set(99999, 99999, 0, 0);
    }
  }

  public setSkyEnvTexture(tex: THREE.DataTexture | null) {
    this.material.uniforms.uHasSkyEnv.value = tex ? 1.0 : 0.0;
    if (tex) {
      this.material.uniforms.uSkyEnvMap.value = tex;
    }
  }

  public setMapSurface(
    bathymetryTex: THREE.DataTexture,
    worldHalfSize: number,
    isFreshwater: boolean,
    isTropical = false
  ) {
    this.isFreshwater = isFreshwater;
    this.material.uniforms.uBathymetry.value = bathymetryTex;
    this.material.uniforms.uWorldHalfSize.value = worldHalfSize;
    this.material.uniforms.uFreshwater.value = isFreshwater ? 1.0 : 0.0;
    this.material.uniforms.uTropical.value = isTropical ? 1.0 : 0.0;
    this.material.uniforms.uSeabedSeed.value.set(Math.random() * 1400 - 700, Math.random() * 1400 - 700);
    this.wakeInitialized = false;
    this.hasLastTime = false;
    this.totalDist = 0;
    for (const wp of this.wakeData) {
      wp.set(99999, 99999, 0, 0);
    }
  }
}
