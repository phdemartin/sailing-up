import * as THREE from 'three';
import { RGBELoader } from 'three/examples/jsm/loaders/RGBELoader.js';
import { loadingTracker, onThreeProgress } from '../loadingProgress';
import { getVolumetricCloudAtlas } from './cloudNoise';
import { BRIGHT_STARS_COUNT, BRIGHT_STARS_DATA } from './starCatalog';

/** Approximate Planckian star color from effective temperature (Kelvin, 2600..30000 K). */
function starColorFromKelvin(tempK: number): [number, number, number] {
  const t = Math.max(2600, Math.min(30000, tempK));
  let r: number;
  let g: number;
  let b: number;
  if (t <= 6600) {
    r = 1.0;
    g = Math.max(0.45, Math.min(1.0, 0.39008 * Math.log(t / 100) - 0.63184));
    b = t <= 3000 ? 0.32 : Math.max(0.32, Math.min(1.0, 0.5432 * Math.log(t / 100 - 10) - 1.19625));
  } else {
    r = Math.max(0.66, Math.min(1.0, 1.29293 * Math.pow(t / 100 - 60, -0.1332)));
    g = Math.max(0.76, Math.min(1.0, 1.12989 * Math.pow(t / 100 - 60, -0.0755)));
    b = 1.0;
  }
  // Keep subtle natural saturation (naked eye sees delicate pastel tints, not neon)
  const sat = 0.72;
  const lum = 0.299 * r + 0.587 * g + 0.114 * b;
  return [
    lum + (r - lum) * sat,
    lum + (g - lum) * sat,
    lum + (b - lum) * sat,
  ];
}

export type WeatherPresetId = 'brume' | 'nordic' | 'soleil' | 'coup_de_vent';

export type SkyCloudPresetId =
  | 'clear'
  | 'cirrus'
  | 'cirrocumulus'
  | 'cumulus'
  | 'stratocumulus'
  | 'stratus'
  | 'cumulonimbus';

export interface SkyCloudPreset {
  id: SkyCloudPresetId;
  labelFr: string;
  labelEn: string;
  icon: string;
  cloudCover: number;
  lowCoverage: number;
  lowDensity: number;
  highCoverage: number;
  /** 0 = wispy cirrus filaments, 1 = rippled cellular cirrocumulus ("moutons") */
  highStyle: number;
  /** 0 = flat-base puffy Cumulus, 1 = rolling Stratocumulus/Stratus, 2 = towering Cumulonimbus anvil */
  cloudShape: number;
  altBot: number;
  altTop: number;
  aerosol: number;
  storminess: number;
  fogMult: number;
}

/**
 * 7 distinct meteorological cloud genera rendered by the 3D Perlin-Worley volumetric raymarcher
 * + high-altitude cirrus/cirrocumulus deck.
 */
export const SKY_CLOUD_PRESETS: Record<SkyCloudPresetId, SkyCloudPreset> = {
  clear: {
    id: 'clear',
    labelFr: 'Clair',
    labelEn: 'Clear',
    icon: '☀',
    cloudCover: 0.08,
    lowCoverage: 0.05,
    lowDensity: 0.75,
    highCoverage: 0.14,
    highStyle: 0.0,
    cloudShape: 0.0,
    altBot: 1400,
    altTop: 3400,
    aerosol: 0.06,
    storminess: 0.0,
    fogMult: 0.65,
  },
  cirrus: {
    id: 'cirrus',
    labelFr: 'Cirrus',
    labelEn: 'Cirrus',
    icon: '〰',
    cloudCover: 0.34,
    lowCoverage: 0.08,
    lowDensity: 0.75,
    highCoverage: 0.84,
    highStyle: 0.0,
    cloudShape: 0.0,
    altBot: 1500,
    altTop: 3400,
    aerosol: 0.14,
    storminess: 0.0,
    fogMult: 0.75,
  },
  cirrocumulus: {
    id: 'cirrocumulus',
    labelFr: 'Moutons',
    labelEn: 'Mackerel',
    icon: '🐑',
    cloudCover: 0.56,
    lowCoverage: 0.14,
    lowDensity: 0.85,
    highCoverage: 0.94,
    highStyle: 1.0,
    cloudShape: 0.0,
    altBot: 1500,
    altTop: 3500,
    aerosol: 0.18,
    storminess: 0.02,
    fogMult: 0.82,
  },
  cumulus: {
    id: 'cumulus',
    labelFr: 'Cumulus',
    labelEn: 'Cumulus',
    icon: '⛅',
    cloudCover: 0.46,
    lowCoverage: 0.50,
    lowDensity: 1.15,
    highCoverage: 0.12,
    highStyle: 0.0,
    cloudShape: 0.0,
    altBot: 1150,
    altTop: 4200,
    aerosol: 0.12,
    storminess: 0.0,
    fogMult: 0.80,
  },
  stratocumulus: {
    id: 'stratocumulus',
    labelFr: 'Stratocum.',
    labelEn: 'Stratocum.',
    icon: '☁',
    cloudCover: 0.74,
    lowCoverage: 0.74,
    lowDensity: 1.18,
    highCoverage: 0.25,
    highStyle: 0.4,
    cloudShape: 1.0,
    altBot: 1050,
    altTop: 2900,
    aerosol: 0.34,
    storminess: 0.28,
    fogMult: 1.12,
  },
  stratus: {
    id: 'stratus',
    labelFr: 'Stratus',
    labelEn: 'Stratus',
    icon: '🌫',
    cloudCover: 0.86,
    lowCoverage: 0.86,
    lowDensity: 0.72,
    highCoverage: 0.35,
    highStyle: 0.0,
    cloudShape: 1.0,
    altBot: 750,
    altTop: 2100,
    aerosol: 0.92,
    storminess: 0.14,
    fogMult: 1.95,
  },
  cumulonimbus: {
    id: 'cumulonimbus',
    labelFr: 'Cumulonimb.',
    labelEn: 'Storm Cb',
    icon: '⛈',
    cloudCover: 0.88,
    lowCoverage: 0.84,
    lowDensity: 1.48,
    highCoverage: 0.45,
    highStyle: 0.2,
    cloudShape: 2.0,
    altBot: 950,
    altTop: 8800,
    aerosol: 0.58,
    storminess: 0.96,
    fogMult: 1.50,
  },
};

export interface WeatherPreset {
  id: WeatherPresetId;
  label: string;
  labelEn: string;
  windSpeedKts: number;
  windDirDeg: number; // Meteorological "coming FROM" (0 = N, 90 = E, 180 = S, 270 = W)
  gustiness: number;
  sunElevationDeg: number;
  sunAzimuthDeg: number;
  sunColor: number;
  sunIntensity: number;
  ambientSky: number;
  ambientGround: number;
  ambientIntensity: number;
  skyHorizon: number;
  skyZenith: number;
  cloudCover: number;
  fogColor: number;
  fogDensity: number;
}

export const WEATHER_PRESETS: Record<WeatherPresetId, WeatherPreset & { defaultTimeOfDay: number }> = {
  nordic: {
    id: 'nordic',
    label: 'Éclaircie Nordique',
    labelEn: 'Bright Clearing',
    windSpeedKts: 15,
    windDirDeg: 245, // WSW fresh breeze across the channel
    gustiness: 0.18,
    sunElevationDeg: 24,
    sunAzimuthDeg: 210,
    sunColor: 0xfff2da,
    sunIntensity: 2.65,
    ambientSky: 0xbad2e8,
    ambientGround: 0x3b4a42,
    ambientIntensity: 1.25,
    skyHorizon: 0xa2b8ca,
    skyZenith: 0x3d668f,
    cloudCover: 0.38,
    fogColor: 0xa2b8ca,
    fogDensity: 0.00018,
    defaultTimeOfDay: 14.0,
  },
  brume: {
    id: 'brume',
    label: 'Brume d’Écosse',
    labelEn: 'Sea Mist',
    windSpeedKts: 10,
    windDirDeg: 280,
    gustiness: 0.12,
    sunElevationDeg: 16,
    sunAzimuthDeg: 185,
    sunColor: 0xe6eaf0,
    sunIntensity: 1.4,
    ambientSky: 0xaab7c2,
    ambientGround: 0x2a3338,
    ambientIntensity: 1.25,
    skyHorizon: 0xaab7c2,
    skyZenith: 0x677a8a,
    cloudCover: 0.78,
    fogColor: 0xaab7c2,
    fogDensity: 0.00038,
    defaultTimeOfDay: 10.5,
  },
  soleil: {
    id: 'soleil',
    label: 'Soleil Rasant',
    labelEn: 'Low Sun',
    windSpeedKts: 12,
    windDirDeg: 225,
    gustiness: 0.14,
    sunElevationDeg: 9.5,
    sunAzimuthDeg: 245,
    sunColor: 0xffcf94,
    sunIntensity: 2.95,
    ambientSky: 0xa5b6ce,
    ambientGround: 0x3e352e,
    ambientIntensity: 1.12,
    skyHorizon: 0xc9a993,
    skyZenith: 0x324b6e,
    cloudCover: 0.28,
    fogColor: 0xbfa498,
    fogDensity: 0.00020,
    defaultTimeOfDay: 19.5,
  },
  coup_de_vent: {
    id: 'coup_de_vent',
    label: 'Coup de Vent',
    labelEn: 'Gale Force',
    windSpeedKts: 30,
    windDirDeg: 260,
    gustiness: 0.42,
    sunElevationDeg: 18,
    sunAzimuthDeg: 200,
    sunColor: 0xdce4ed,
    sunIntensity: 1.75,
    ambientSky: 0x7e92a3,
    ambientGround: 0x1e282d,
    ambientIntensity: 1.15,
    skyHorizon: 0x7c8d9b,
    skyZenith: 0x3a4c5e,
    cloudCover: 0.88,
    fogColor: 0x7c8d9b,
    fogDensity: 0.00032,
    defaultTimeOfDay: 16.5,
  },
};

export interface LightningStrikeEvent {
  id: number;
  time: number;
  azimuthRad: number;
  distanceNorm: number; // 0.15 = close strike, 0.95 = distant horizon
  intensity: number;
}

export class SkyAtmosphere {
  public readonly dome: THREE.Mesh;
  public readonly sunLight: THREE.DirectionalLight;
  public readonly hemiLight: THREE.HemisphereLight;
  public readonly fog: THREE.FogExp2;

  public readonly sunDir = new THREE.Vector3();
  public readonly moonDir = new THREE.Vector3();
  public readonly sunColor = new THREE.Color();
  public readonly skyHorizon = new THREE.Color();
  public readonly skyZenith = new THREE.Color();
  public readonly fogColor = new THREE.Color();
  public fogDensity = 0.00018;
  public timeOfDayHours = 14.0;
  private liveSunElevDeg: number | null = null;
  private liveSunAzDeg: number | null = null;
  private geoLatDeg = 51.389;
  private geoLonDeg = -9.603;
  private readonly starDome: THREE.Points;
  private readonly starMaterial: THREE.ShaderMaterial;
  private readonly celestialMatrix = new THREE.Matrix3();
  public cloudCoverValue = 0.46;
  public skyCloudPresetId: SkyCloudPresetId = 'cumulus';
  private lowCloudCoverage = 0.50;
  private lowCloudDensity = 1.15;
  private highCloudCoverage = 0.12;
  private highCloudStyle = 0.0;
  private cloudShape = 0.0;
  private cloudAltBot = 1150;
  private cloudAltTop = 4200;
  private cloudSteps = 14;
  private aerosolDensity = 0.12;
  public storminess = 0.0;
  public get storminessValue(): number {
    return this.storminess;
  }
  private baseHemiIntensity = 0.44;
  private nextLightningTime = 0;
  private lightningIdCounter = 0;
  private activeLightning: (LightningStrikeEvent & { doublePulse: boolean }) | null = null;
  public get lastLightningStrike(): LightningStrikeEvent | null {
    return this.activeLightning;
  }
  private skyFogMult = 0.80;
  public daylightFactor = 1.0;
  public nightFactor = 0.0;
  public twilightFactor = 0.0;
  private basePresetFog = 0.00018;
  private fogScale = 1.0;
  private readonly material: THREE.ShaderMaterial;
  private readonly scene: THREE.Scene;
  private readonly hdriCache = new Map<WeatherPresetId, { pmrem: THREE.Texture; equirect: THREE.DataTexture }>();
  private pmremGen: THREE.PMREMGenerator | null = null;
  private activeHdrId: WeatherPresetId | null = null;
  public currentEquirectTexture: THREE.DataTexture | null = null;
  private readonly _worldUp = new THREE.Vector3(0, 1, 0);
  private readonly _lightRight = new THREE.Vector3();
  private readonly _lightUp = new THREE.Vector3();
  private readonly _snappedTarget = new THREE.Vector3();
  private readonly _shadowFocus = new THREE.Vector3();
  private readonly _lightDir = new THREE.Vector3();
  private shadowFrustumHalf = 28;
  private shadowLightDist = 75;
  private shadowFocusHeight = 4.5;

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    this.sunLight = new THREE.DirectionalLight(0xfff0d4, 2.85);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(2048, 2048);
    this.sunLight.shadow.camera.near = 2;
    this.sunLight.shadow.camera.far = 180;
    const d = this.shadowFrustumHalf;
    this.sunLight.shadow.camera.left = -d;
    this.sunLight.shadow.camera.right = d;
    this.sunLight.shadow.camera.top = d;
    this.sunLight.shadow.camera.bottom = -d;
    this.sunLight.shadow.bias = -0.00015;
    this.sunLight.shadow.normalBias = 0.018;
    scene.add(this.sunLight);
    scene.add(this.sunLight.target);

    this.hemiLight = new THREE.HemisphereLight(0x9cb9d4, 0x111d26, 0.44);
    scene.add(this.hemiLight);

    this.fog = new THREE.FogExp2(0x9ab0c2, 0.00022);
    scene.fog = this.fog;

    this.material = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      uniforms: {
        uTime: { value: 0 },
        uCloudTex: { value: getVolumetricCloudAtlas() },
        uSunDir: { value: new THREE.Vector3(0.4, 0.35, -0.85).normalize() },
        uMoonDir: { value: new THREE.Vector3(-0.48, 0.54, 0.69).normalize() },
        uMoonPhase: { value: 0.5 },
        uMoonIllum: { value: 1.0 },
        uSunColor: { value: new THREE.Color(0xfff0d4) },
        uSkyHorizon: { value: new THREE.Color(0x9ab0c2) },
        uSkyZenith: { value: new THREE.Color(0x3b6085) },
        uCloudCover: { value: 0.46 },
        uLowCloud: { value: 0.50 },
        uCloudDensity: { value: 1.15 },
        uHighCloud: { value: 0.12 },
        uHighStyle: { value: 0.0 },
        uCloudShape: { value: 0.0 },
        uCloudAltBot: { value: 1150.0 },
        uCloudAltTop: { value: 4200.0 },
        uCloudSteps: { value: 14.0 },
        uAerosol: { value: 0.12 },
        uStorminess: { value: 0.0 },
        uLightningFlash: { value: 0.0 },
        uLightningAz: { value: 0.0 },
        uNightFactor: { value: 0.0 },
        uTwilight: { value: 0.0 },
      },
      vertexShader: /* glsl */ `
        varying vec3 vLocalDir;
        void main() {
          vLocalDir = normalize(position);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform sampler2D uCloudTex;
        uniform vec3 uSunDir;
        uniform vec3 uMoonDir;
        uniform float uMoonPhase;
        uniform float uMoonIllum;
        uniform vec3 uSunColor;
        uniform vec3 uSkyHorizon;
        uniform vec3 uSkyZenith;
        uniform float uCloudCover;
        uniform float uLowCloud;
        uniform float uCloudDensity;
        uniform float uHighCloud;
        uniform float uHighStyle;
        uniform float uCloudShape;
        uniform float uCloudAltBot;
        uniform float uCloudAltTop;
        uniform float uCloudSteps;
        uniform float uAerosol;
        uniform float uStorminess;
        uniform float uLightningFlash;
        uniform float uLightningAz;
        uniform float uNightFactor;
        uniform float uTwilight;

        varying vec3 vLocalDir;

        const float EARTH_R = 6371000.0;

        float hash(vec2 p) {
          return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
        }

        float hash3(vec3 p) {
          return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453123);
        }

        float noise2(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          vec2 u = f * f * (3.0 - 2.0 * f);
          return mix(
            mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),
            mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
            u.y
          );
        }

        float fbm3(vec2 p) {
          float v = 0.0;
          float a = 0.52;
          mat2 rot = mat2(0.80, 0.60, -0.60, 0.80);
          for (int i = 0; i < 3; i++) {
            v += a * noise2(p);
            p = rot * p * 2.08 + vec2(19.3, 7.1);
            a *= 0.48;
          }
          return v;
        }

        // Seamless 2-tap trilinear lookup into our 32x32x32 Perlin-Worley 2D-packed 3D atlas (8x4 tiles)
        vec4 sampleCloud3D(vec3 p) {
          vec3 f = fract(p);
          float zf = f.z * 32.0;
          float z0 = floor(zf);
          float z1 = mod(z0 + 1.0, 32.0);
          float fracZ = zf - z0;
          vec2 uvInTile = (f.xy * 31.0 + 0.5) / 32.0;
          vec2 tile0 = vec2(mod(z0, 8.0), floor(z0 / 8.0));
          vec2 tile1 = vec2(mod(z1, 8.0), floor(z1 / 8.0));
          vec2 uv0 = (tile0 + uvInTile) / vec2(8.0, 4.0);
          vec2 uv1 = (tile1 + uvInTile) / vec2(8.0, 4.0);
          return mix(texture2D(uCloudTex, uv0), texture2D(uCloudTex, uv1), fracZ);
        }

        float raySphereDist(float dirY, float alt) {
          float b = EARTH_R * dirY;
          return -b + sqrt(b * b + 2.0 * EARTH_R * alt + alt * alt);
        }

        // Dual-lobe Henyey-Greenstein phase function (silver lining forward + soft back-scatter)
        float hgPhase(float cosTheta, float g) {
          float g2 = g * g;
          return (1.0 - g2) / (4.0 * 3.14159265 * pow(max(1.0 + g2 - 2.0 * g * cosTheta, 0.001), 1.5));
        }

        // 3D volumetric cloud density at world position p (meters) and normalized altitude h in [0,1]
        float evalCloudDensity(vec3 p, float h, vec2 windDrift) {
          if (h <= 0.001 || h >= 0.999) return 0.0;

          // Macro non-repeating weather clusters so clouds form natural irregular groups
          vec3 macroCoord = vec3(p.xz * 0.000072 + windDrift * 0.25, 0.22);
          float macro = sampleCloud3D(macroCoord).a;
          float macro2 = sampleCloud3D(vec3(p.xz * 0.000031 - windDrift * 0.14, 0.67)).a;
          float weather = macro * 0.62 + macro2 * 0.38;

          // Height-gradient sculpting per meteorological genus (Andrew Schneider / Nubis)
          float heightGrad;
          if (uCloudShape < 0.5) {
            // CUMULUS: crisp flat horizontal base (0.0..0.14), billowy cauliflower dome tapering by 0.92
            float bot = smoothstep(0.0, 0.14, h);
            float top = 1.0 - smoothstep(0.45 + 0.35 * weather, 0.96, h);
            heightGrad = bot * top;
          } else if (uCloudShape < 1.5) {
            // STRATOCUMULUS / STRATUS: broad rolling low-to-mid sheet
            float bot = smoothstep(0.0, 0.12, h);
            float top = 1.0 - smoothstep(0.42, 0.88, h);
            heightGrad = bot * top;
          } else {
            // CUMULONIMBUS (Cb): flat pitch-dark base -> towering convective column -> spreading anvil cap!
            float bot = smoothstep(0.0, 0.09, h);
            float tower = (1.0 - smoothstep(0.58, 0.86, h)) * smoothstep(0.32, 0.66, weather);
            float anvil = smoothstep(0.66, 0.82, h) * (1.0 - smoothstep(0.86, 1.0, h)) * smoothstep(0.24, 0.58, weather);
            heightGrad = bot * max(tower, anvil * 1.15);
          }
          if (heightGrad <= 0.005) return 0.0;

          // 3D Perlin-Worley cauliflower body
          float scale = (uCloudShape > 1.5) ? 0.00014 : 0.00022;
          vec3 uvw = vec3(p.xz * scale + windDrift, h * 0.78);
          vec4 pw = sampleCloud3D(uvw);

          // Combine macro weather mask with 3D Perlin-Worley billow
          float baseShape = pw.r * 0.68 + weather * 0.52;
          float thresh = mix(0.92, 0.34, uLowCloud);
          float d = clamp((baseShape * heightGrad - thresh * 0.68) / max(0.08, 1.0 - thresh * 0.68), 0.0, 1.0);
          if (d <= 0.002) return 0.0;

          // Worley high-frequency cauliflower erosion (stronger on Cumulus & Cb, softer on Stratus)
          float erodeStrength = (uCloudShape > 0.5 && uCloudShape < 1.5) ? 0.26 : 0.44;
          float detail = pw.g * 0.65 + pw.b * 0.35;
          float eroded = clamp((d - (1.0 - detail) * erodeStrength * (1.0 - d * 0.55)) / max(0.12, 1.0 - erodeStrength * 0.4), 0.0, 1.0);
          return eroded * uCloudDensity;
        }

        void main() {
          vec3 dir = normalize(vLocalDir);
          float elev = max(dir.y, 0.0);

          // Deep atmospheric sky dome gradient
          vec3 horizCol = mix(uSkyHorizon, mix(uSkyHorizon, vec3(0.74, 0.78, 0.82), 0.35), uAerosol * (1.0 - uNightFactor));
          vec3 col = mix(horizCol, uSkyZenith, pow(elev, mix(0.54, 0.72, uAerosol)));

          // Golden-hour horizon glow + physically sized crisp solar disc + Mie aureole
          float sunDot = max(dot(dir, uSunDir), 0.0);
          float sunVis = smoothstep(-0.08, 0.14, uSunDir.y);
          float sunClear = (1.0 - smoothstep(0.32, 0.92, uCloudCover) * 0.94) * (1.0 - smoothstep(0.20, 0.65, uStorminess) * 0.95);
          // Rich golden-amber sunset/sunrise horizon belt + broad Mie scatter
          col += vec3(1.05, 0.56, 0.14) * pow(sunDot, 2.8) * uTwilight * (1.0 - elev * 0.58) * 1.05 * (0.25 + 0.75 * sunClear);
          col += uSunColor * pow(sunDot, 5.5) * (0.20 + 0.16 * uAerosol) * sunVis * (0.25 + 0.75 * sunClear);
          col += uSunColor * pow(sunDot, 32.0) * 0.38 * sunVis * sunClear;
          col += uSunColor * pow(sunDot, 320.0) * 1.15 * smoothstep(-0.02, 0.08, uSunDir.y) * sunClear;
          // Physically proportioned solar disc: small & dazzling high in sky (~0.6°), slightly enlarged by refraction & deep crimson-orange at sunset (~0.95°)
          float lowSun = 1.0 - smoothstep(0.01, 0.20, uSunDir.y);
          float sunEdgeOut = mix(0.99992, 0.99980, lowSun);
          float sunEdgeIn  = mix(0.99996, 0.99989, lowSun);
          float sunDisc = smoothstep(sunEdgeOut, sunEdgeIn, sunDot);
          float sunDiscVis = smoothstep(-0.015, 0.030, uSunDir.y)
            * (1.0 - smoothstep(0.48, 0.82, uCloudCover))
            * (1.0 - smoothstep(0.15, 0.45, uStorminess));
          vec3 sunCoreCol = mix(vec3(3.8, 0.75, 0.16), vec3(5.2, 4.8, 3.9), smoothstep(0.015, 0.22, uSunDir.y));
          col += sunCoreCol * sunDisc * sunDiscVis;

          // Real astronomical Moon phase disc (terminator, lunar maria, earthshine & silver halo)
          float moonDot = max(dot(dir, uMoonDir), 0.0);
          float moonAng = acos(clamp(dot(dir, uMoonDir), -1.0, 1.0));
          float moonRadius = 0.0135;
          float moonDiscMask = smoothstep(moonRadius * 1.08, moonRadius * 0.88, moonAng);
          float moonClear = (1.0 - smoothstep(0.32, 0.90, uCloudCover) * 0.92) * (1.0 - smoothstep(0.18, 0.55, uStorminess) * 0.95);
          float moonDiscVis = (1.0 - smoothstep(0.48, 0.84, uCloudCover)) * (1.0 - smoothstep(0.15, 0.45, uStorminess));
          // Atmospheric halo scales with real lunar illumination (0 at New Moon -> 1 at Full Moon)
          col += vec3(0.42, 0.56, 0.78) * pow(moonDot, 22.0) * uNightFactor * (0.04 + 0.22 * uMoonIllum) * moonClear;
          col += vec3(0.75, 0.84, 0.96) * pow(moonDot, 220.0) * uNightFactor * (0.04 + 0.28 * uMoonIllum) * moonClear;
          if (moonDiscMask > 0.001 && uNightFactor > 0.01 && moonDiscVis > 0.01) {
            vec3 mRight = normalize(cross(vec3(0.0, 1.0, 0.0), uMoonDir));
            vec3 mUp = cross(uMoonDir, mRight);
            vec3 dRel = dir - uMoonDir * dot(dir, uMoonDir);
            vec2 mUv = vec2(dot(dRel, mRight), dot(dRel, mUp)) / moonRadius;
            float r2 = dot(mUv, mUv);
            float mz = sqrt(max(0.0, 1.0 - r2));
            vec3 mNorm = normalize(vec3(mUv.x, mUv.y, mz));
            float phaseAng = uMoonPhase * 6.2831853;
            vec3 mSun = normalize(vec3(sin(phaseAng), 0.08, -cos(phaseAng)));
            float lit = smoothstep(-0.05, 0.16, dot(mNorm, mSun));
            float maria = 0.80 + 0.20 * fbm3(mUv * 3.1 + vec2(1.7, 2.3));
            vec3 litCol = vec3(0.95, 0.96, 1.00) * maria * 1.38;
            vec3 earthshineCol = vec3(0.10, 0.14, 0.22) * maria * (0.55 + 0.45 * (1.0 - uMoonIllum));
            vec3 moonSurf = mix(earthshineCol, litCol, lit);
            col = mix(col, moonSurf, moonDiscMask * uNightFactor * moonDiscVis);
          }

          if (dir.y > 0.012) {
            // Very faint deep-sky background dust (main recognizable constellations come from real BSC5 starDome)
            if (uNightFactor > 0.02 && moonDiscMask < 0.25) {
              vec3 starCell = floor(dir * 290.0);
              float sRnd = hash3(starCell);
              if (sRnd > 0.994) {
                vec3 cellCenter = normalize(starCell + 0.5);
                float angular = length(dir - cellCenter) * 290.0;
                float starCore = exp(-angular * angular * 11.0);
                float twinkle = 0.78 + 0.22 * sin(uTime * 2.1 + sRnd * 90.0);
                col += vec3(0.78, 0.85, 0.96) * starCore * twinkle * uNightFactor * (1.0 - moonDiscMask) * smoothstep(0.04, 0.30, dir.y) * 0.20;
              }
            }

            float horizonFade = smoothstep(0.012, 0.13, dir.y);

            // UPPER LAYER: Cirrus (curved ice filaments) OR Cirrocumulus ("moutons" rippled cellular sky)
            if (uHighCloud > 0.02) {
              vec2 hiUv = dir.xz / (dir.y + 0.21) * 1.55 + vec2(uTime * 0.004, uTime * 0.0015);
              float warp = fbm3(hiUv * 0.58);
              float hiDensity = 0.0;
              float hiShade = 0.75;

              if (uHighStyle < 0.5) {
                // CIRRUS: delicate curved mare's-tail ice filaments swept by upper jet stream
                vec2 cUv = hiUv * vec2(0.55, 2.75) + vec2(warp * 1.35, -warp * 0.45);
                float f1 = fbm3(cUv);
                float f2 = fbm3(cUv * 2.2 + vec2(warp * 0.8, 0.0));
                float streaks = smoothstep(mix(0.68, 0.30, uHighCloud), 0.86, f1 * 0.72 + f2 * 0.34);
                float patchM = smoothstep(0.24, 0.72, fbm3(hiUv * 0.38 + vec2(2.3, 4.1)));
                hiDensity = streaks * patchM;
                hiShade = 0.65 + 0.35 * f2;
              } else {
                // CIRROCUMULUS / ALTOCUMULUS ("moutons"): rippled parallel wavelets of fluffy cellular tufts
                float ripple = 0.5 + 0.5 * sin(hiUv.x * 8.2 + hiUv.y * 2.6 + warp * 5.2);
                vec4 cell = sampleCloud3D(vec3(hiUv * 0.48 + vec2(warp * 0.22, -warp * 0.15), 0.35));
                float patchM = smoothstep(mix(0.56, 0.14, uHighCloud), mix(0.80, 0.48, uHighCloud), fbm3(hiUv * 0.42 + vec2(3.1, 1.7)));
                hiDensity = smoothstep(0.30, 0.74, ripple * 0.46 + cell.g * 0.66) * patchM;
                hiShade = smoothstep(0.22, 0.86, cell.r);
              }

              float hiAlpha = clamp(hiDensity * uHighCloud * 0.88, 0.0, 0.86) * horizonFade;
              vec3 hiTop = mix(vec3(0.96, 0.98, 1.00), vec3(0.54, 0.59, 0.67), uStorminess * 0.72);
              hiTop = mix(hiTop, uSunColor * 1.06, 0.28 * pow(sunDot, 2.0) + uTwilight * 0.78);
              vec3 hiBot = mix(vec3(0.58, 0.67, 0.80), vec3(0.20, 0.24, 0.32), uStorminess * 0.82);
              vec3 hiDay = mix(hiBot, hiTop, hiShade);
              vec3 hiNight = vec3(0.13, 0.18, 0.26);
              col = mix(col, mix(hiNight, hiDay, 1.0 - uNightFactor), hiAlpha);
            }

            // LOWER/MAIN LAYER: True 3D Volumetric Perlin-Worley Raymarched Clouds!
            if (uLowCloud > 0.02) {
              float tStart = raySphereDist(dir.y, uCloudAltBot);
              float tEnd = raySphereDist(dir.y, uCloudAltTop);
              float maxDist = (uCloudShape > 1.5) ? 42000.0 : 28000.0;
              tEnd = min(tEnd, tStart + maxDist);
              float marchSpan = max(tEnd - tStart, 1.0);

              int steps = int(uCloudSteps);
              float stepLen = marchSpan / max(uCloudSteps, 1.0);

              // Interleaved Gradient Noise dithering eliminates any banding with 8-14 steps
              float ign = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
              float t = tStart + ign * stepLen;

              vec2 windDrift = vec2(uTime * 0.0028, uTime * 0.0012);
              float silverPhase = hgPhase(sunDot, 0.80) * 2.4;
              float phase = mix(hgPhase(sunDot, 0.62), hgPhase(sunDot, -0.22), 0.30) * 3.8 + 0.58 + silverPhase * (1.0 - uStorminess * 0.55);
              float altSpan = max(uCloudAltTop - uCloudAltBot, 500.0);

              // Sunlit crisp white upper domes vs deep cool slate-blue self-shadowed cloud bellies for true 3D volume!
              vec3 sunLitCol = mix(vec3(1.12, 1.10, 1.06), vec3(0.32, 0.36, 0.44), uStorminess * 0.82);
              sunLitCol = mix(sunLitCol, uSunColor * 1.28, (0.38 * sunVis + uTwilight * 0.82) * (1.0 - uStorminess * 0.52));
              vec3 ambTopCol = mix(vec3(0.76, 0.85, 0.96), vec3(0.18, 0.22, 0.29), uStorminess * 0.85);
              vec3 ambBotCol = mix(vec3(0.14, 0.20, 0.30), vec3(0.024, 0.036, 0.058), uStorminess * 0.95);
              vec3 nightLitCol = vec3(0.14, 0.19, 0.28) + vec3(0.12, 0.15, 0.22) * pow(moonDot, 4.0);
              vec3 nightAmbCol = vec3(0.025, 0.038, 0.068);

              float transmittance = 1.0;
              vec3 accumLight = vec3(0.0);
              float sunStep1 = altSpan * 0.16;
              float sunStep2 = altSpan * 0.40;
              float sigma = (uCloudShape > 1.5) ? 0.00052 : 0.00068;

              for (int i = 0; i < 16; i++) {
                if (i >= steps || transmittance < 0.025) break;
                vec3 pos = dir * t;
                float rDist = length(vec3(pos.x, pos.y + EARTH_R, pos.z)) - EARTH_R;
                float h = (rDist - uCloudAltBot) / altSpan;

                float dens = evalCloudDensity(pos, h, windDrift);
                if (dens > 0.008) {
                  // 2-tap Beer-Lambert sun self-shadowing (only evaluated inside actual clouds!)
                  vec3 pSun1 = pos + uSunDir * sunStep1;
                  float h1 = (length(vec3(pSun1.x, pSun1.y + EARTH_R, pSun1.z)) - EARTH_R - uCloudAltBot) / altSpan;
                  vec3 pSun2 = pos + uSunDir * sunStep2;
                  float h2 = (length(vec3(pSun2.x, pSun2.y + EARTH_R, pSun2.z)) - EARTH_R - uCloudAltBot) / altSpan;

                  float sunOpt = evalCloudDensity(pSun1, h1, windDrift) * 0.62 + evalCloudDensity(pSun2, h2, windDrift) * 1.10;
                  float beer = exp(-sunOpt * (2.60 + 1.45 * uStorminess));
                  float powder = 1.0 - exp(-sunOpt * 2.6);
                  // Strong height-based self-occlusion so cloud undersides sit in genuine shadow while tops shine bright white!
                  float baseOcclusion = mix(0.24, 1.0, smoothstep(0.06, 0.66, h));
                  float direct = mix(beer, beer * powder * 2.15, 0.36) * phase * sunVis * baseOcclusion;

                  // Height-dependent ambient: deep shaded cloud undersides vs bright sunlit crowns
                  vec3 ambDay = mix(ambBotCol, ambTopCol, smoothstep(0.06, 0.74, h));
                  vec3 dayScatter = ambDay * (0.50 - 0.18 * uStorminess) + sunLitCol * direct * (1.12 - 0.38 * uStorminess);
                  vec3 nightScatter = mix(nightAmbCol, nightLitCol, smoothstep(0.08, 0.80, h));
                  vec3 scatterCol = mix(nightScatter, dayScatter, 1.0 - uNightFactor);

                  // CPU-synchronized intra-cloud sheet lightning illuminating Cumulonimbus bellies
                  if (uLightningFlash > 0.005 && h < 0.62) {
                    float az = atan(dir.x, dir.z);
                    float dAz = abs(atan(sin(az - uLightningAz), cos(az - uLightningAz)));
                    float flashSpot = exp(-dAz * dAz * 6.5);
                    scatterCol += vec3(0.76, 0.88, 1.0) * uLightningFlash * flashSpot * 2.5;
                  }

                  float stepTrans = exp(-dens * stepLen * sigma);
                  accumLight += transmittance * scatterCol * (1.0 - stepTrans);
                  transmittance *= stepTrans;
                }
                t += stepLen;
              }

              // Aerial perspective fade at extreme horizon distance so distant clouds melt naturally into horizon mist
              float cloudAlpha = (1.0 - transmittance) * horizonFade;
              vec3 cloudFinal = accumLight / max(1.0 - transmittance, 0.001);
              float distAerial = smoothstep(0.012, 0.16, dir.y);
              cloudFinal = mix(horizCol, cloudFinal, 0.35 + 0.65 * distAerial);
              col = mix(col, cloudFinal, cloudAlpha);

              // Volumetric Crepuscular Rays ("God Rays") slicing diagonally ONLY through broken cloud gaps (never through solid storm/overcast!)
              float rayWindow = smoothstep(0.08, 0.28, uLowCloud)
                * (1.0 - smoothstep(0.68, 0.85, uCloudCover))
                * (1.0 - smoothstep(0.18, 0.48, uStorminess));
              if (rayWindow > 0.01 && sunVis > 0.02 && sunDot > 0.22 && uSunDir.y > 0.01) {
                // Unit vector around the sun in the sky tangent plane — ZERO atan(0,0) NaN & ZERO branch cut!
                vec3 sRef = abs(uSunDir.y) > 0.98 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 1.0, 0.0);
                vec3 sRight = normalize(cross(sRef, uSunDir));
                vec3 sUp = cross(uSunDir, sRight);
                vec3 dOff = dir - uSunDir * dot(dir, uSunDir);
                float dOffLen = length(dOff);
                vec2 rayUnitRaw = dOffLen > 1e-4 ? vec2(dot(dOff, sRight), dot(dOff, sUp)) / dOffLen : vec2(1.0, 0.0);

                // 6-tap volumetric cloud-gap march from pixel toward sun + crisp angular beam modulation
                float raySum = 0.0;
                float rayWeight = 1.0;
                for (int r = 1; r <= 6; r++) {
                  float frac = float(r) / 7.0;
                  vec3 rDir = normalize(mix(dir, uSunDir, frac * 0.86));
                  if (rDir.y > 0.012) {
                    float tBase = raySphereDist(rDir.y, uCloudAltBot + altSpan * 0.28);
                    vec3 rPos = rDir * min(tBase, 26000.0);
                    float rDens = evalCloudDensity(rPos, 0.28, windDrift);
                    // High-contrast gap vs cloud-shadow shaft
                    float gap = smoothstep(0.28, 0.02, rDens);
                    raySum += gap * rayWeight;
                  }
                  rayWeight *= 0.84;
                }
                raySum /= 3.55;

                // Fine crepuscular beam striations sampled on the periodic unit circle (ZERO NaN, ZERO seam!)
                float angDrift = uTime * 0.015;
                float ca = cos(angDrift);
                float sa = sin(angDrift);
                vec2 rayUnit = vec2(rayUnitRaw.x * ca - rayUnitRaw.y * sa, rayUnitRaw.x * sa + rayUnitRaw.y * ca);
                float beams = fbm3(rayUnit * 2.8 + vec2(1.3, 2.7)) * 0.62
                            + fbm3(rayUnit * 6.2 + vec2(-2.1, 3.7)) * 0.38;
                float crispShafts = smoothstep(0.36, 0.76, beams);

                // Radial falloff from sun cone, strongest streaming downward through real gaps in broken clouds!
                float gapStrength = smoothstep(0.10, 0.52, raySum);
                float cone = pow(clamp((sunDot - 0.22) / 0.78, 0.0, 1.0), 1.45);
                float belowCloudBoost = mix(1.25, 0.25, cloudAlpha);
                float downwardBias = 0.55 + 0.65 * smoothstep(uSunDir.y + 0.08, uSunDir.y - 0.18, dir.y);
                float shaftStr = gapStrength * crispShafts * cone * rayWindow * sunVis * belowCloudBoost * downwardBias * (0.58 + 0.55 * uTwilight);
                vec3 rayCol = mix(uSunColor, vec3(1.0, 0.92, 0.74), 0.38);
                col += rayCol * shaftStr;
              }

              // Heavy dark rain-curtain shafts (virga) hanging from Cumulonimbus base down to the sea
              if (uStorminess > 0.45) {
                float cbStr = smoothstep(0.45, 0.95, uStorminess);
                float az = atan(dir.x, dir.z);
                float virgaBand = (1.0 - smoothstep(0.012, 0.18, elev)) * smoothstep(0.0, 0.032, elev);
                float virgaNoise = fbm3(vec2(az * 5.2 + uTime * 0.014, elev * 2.0));
                float virga = smoothstep(0.36, 0.74, virgaNoise) * virgaBand * cbStr * 0.72;
                vec3 virgaCol = mix(vec3(0.03, 0.04, 0.06), vec3(0.11, 0.14, 0.18), 1.0 - uNightFactor);
                col = mix(col, virgaCol, virga);
              }
            }
          }

          // Horizon aerosol mist blend so distant sea melts smoothly into sky
          float mistHeight = mix(0.068, 0.15, uAerosol);
          float mist = 1.0 - smoothstep(0.0, mistHeight, abs(dir.y));
          col = mix(col, horizCol, mist * mix(0.70, 0.94, uAerosol));

          gl_FragColor = vec4(clamp(col, vec3(0.0), vec3(12.0)), 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }
      `,
    });

    const geom = new THREE.SphereGeometry(42000, 48, 32);
    this.dome = new THREE.Mesh(geom, this.material);
    this.dome.frustumCulled = false;
    this.dome.renderOrder = -2;
    scene.add(this.dome);

    // Real astronomical starfield (Yale Bright Star Catalog BSC5, 1,630 J2000 stars down to V <= 5.0)
    const starPositions = new Float32Array(BRIGHT_STARS_COUNT * 3);
    const starColors = new Float32Array(BRIGHT_STARS_COUNT * 3);
    const starSizes = new Float32Array(BRIGHT_STARS_COUNT);
    const starBrightness = new Float32Array(BRIGHT_STARS_COUNT);
    const starSeeds = new Float32Array(BRIGHT_STARS_COUNT);
    const DEG2RAD = Math.PI / 180;
    for (let i = 0; i < BRIGHT_STARS_COUNT; i++) {
      const raRad = (BRIGHT_STARS_DATA[i * 4] / 50.0) * DEG2RAD;
      const decRad = (BRIGHT_STARS_DATA[i * 4 + 1] / 100.0) * DEG2RAD;
      const vMag = BRIGHT_STARS_DATA[i * 4 + 2] / 100.0;
      const tempK = BRIGHT_STARS_DATA[i * 4 + 3] * 100.0;

      // J2000 equatorial unit vector: x -> Vernal Equinox (RA 0h), y -> RA 6h, z -> North Celestial Pole (Dec +90°)
      const cosDec = Math.cos(decRad);
      starPositions[i * 3] = cosDec * Math.cos(raRad);
      starPositions[i * 3 + 1] = cosDec * Math.sin(raRad);
      starPositions[i * 3 + 2] = Math.sin(decRad);

      const [cr, cg, cb] = starColorFromKelvin(tempK);
      starColors[i * 3] = cr;
      starColors[i * 3 + 1] = cg;
      starColors[i * 3 + 2] = cb;

      // Visual magnitude -> realistic apparent size & luminance (Sirius V=-1.46 brightest, Polaris/Ursa Major/Crux crisp)
      const magNorm = Math.max(0, Math.min(1, (5.1 - vMag) / 6.56));
      starSizes[i] = 1.65 + Math.pow(magNorm, 1.55) * 5.8;
      starBrightness[i] = 0.24 + Math.pow(magNorm, 1.35) * 1.45;
      starSeeds[i] = ((i * 1.6180339887) % 1.0) * 62.83;
    }

    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute('position', new THREE.BufferAttribute(starPositions, 3));
    starGeo.setAttribute('aColor', new THREE.BufferAttribute(starColors, 3));
    starGeo.setAttribute('aSize', new THREE.BufferAttribute(starSizes, 1));
    starGeo.setAttribute('aBright', new THREE.BufferAttribute(starBrightness, 1));
    starGeo.setAttribute('aSeed', new THREE.BufferAttribute(starSeeds, 1));

    this.starMaterial = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      depthTest: true,
      fog: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uCelestialMatrix: { value: this.celestialMatrix },
        uMoonDir: { value: new THREE.Vector3(-0.48, 0.54, 0.69).normalize() },
        uNightFactor: { value: 0.0 },
        uCloudCover: { value: 0.46 },
        uStorminess: { value: 0.0 },
        uTime: { value: 0.0 },
        uPixelRatio: { value: Math.min(typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1, 2.0) },
      },
      vertexShader: /* glsl */ `
        attribute vec3 aColor;
        attribute float aSize;
        attribute float aBright;
        attribute float aSeed;
        uniform mat3 uCelestialMatrix;
        uniform vec3 uMoonDir;
        uniform float uNightFactor;
        uniform float uCloudCover;
        uniform float uStorminess;
        uniform float uTime;
        uniform float uPixelRatio;
        varying vec3 vColor;
        varying float vAlpha;
        void main() {
          // Rotate J2000 equatorial unit vector into local horizontal frame (+X East, +Y Up, -Z North)
          vec3 dir = normalize(uCelestialMatrix * position);
          float elevMask = smoothstep(0.008, 0.095, dir.y);
          float moonAng = acos(clamp(dot(dir, uMoonDir), -1.0, 1.0));
          float moonOcc = smoothstep(0.0125, 0.016, moonAng);
          float cloudFade = (1.0 - smoothstep(0.26, 0.92, uCloudCover) * 0.93) * (1.0 - uStorminess * 0.88);
          // Atmospheric scintillation (stronger near the horizon)
          float scintAmt = mix(0.24, 0.08, smoothstep(0.05, 0.45, dir.y));
          float twinkle = 1.0 - scintAmt * (0.5 + 0.5 * sin(uTime * 2.6 + aSeed));
          vAlpha = aBright * uNightFactor * elevMask * moonOcc * cloudFade * twinkle;
          vColor = aColor;
          vec4 mvPos = modelViewMatrix * vec4(dir * 41000.0, 1.0);
          gl_Position = projectionMatrix * mvPos;
          gl_PointSize = (vAlpha > 0.01) ? clamp(aSize * uPixelRatio, 1.2, 14.0) : 0.0;
        }
      `,
      fragmentShader: /* glsl */ `
        varying vec3 vColor;
        varying float vAlpha;
        void main() {
          if (vAlpha <= 0.01) discard;
          vec2 p = gl_PointCoord - 0.5;
          float r2 = dot(p, p);
          if (r2 > 0.25) discard;
          // Crisp star core + delicate atmospheric Airy halo
          float core = exp(-r2 * 34.0);
          float halo = exp(-r2 * 9.5) * 0.32;
          float intensity = (core + halo) * vAlpha;
          vec3 col = mix(vColor, vec3(1.0), core * 0.45) * intensity;
          gl_FragColor = vec4(clamp(col, vec3(0.0), vec3(12.0)), 1.0);
        }
      `,
    });

    this.starDome = new THREE.Points(starGeo, this.starMaterial);
    this.starDome.frustumCulled = false;
    this.starDome.renderOrder = -1;
    this.dome.add(this.starDome);

    this.applyPreset(WEATHER_PRESETS.nordic);
  }

  public async loadPresetHDRI(renderer: THREE.WebGLRenderer, id: WeatherPresetId): Promise<THREE.DataTexture | null> {
    this.activeHdrId = id;
    let cached = this.hdriCache.get(id);
    if (!cached) {
      if (!this.pmremGen) {
        this.pmremGen = new THREE.PMREMGenerator(renderer);
        this.pmremGen.compileEquirectangularShader();
      }
      const loader = new RGBELoader();
      loader.setDataType(THREE.HalfFloatType);
      const url = `./hdri/${id}.hdr`;
      const hdrTex = await loader.loadAsync(url, onThreeProgress(url));
      loadingTracker.markDone(url);
      hdrTex.mapping = THREE.EquirectangularReflectionMapping;
      hdrTex.minFilter = THREE.LinearFilter;
      hdrTex.magFilter = THREE.LinearFilter;
      hdrTex.needsUpdate = true;

      const pmremRT = this.pmremGen.fromEquirectangular(hdrTex);
      cached = { pmrem: pmremRT.texture, equirect: hdrTex };
      this.hdriCache.set(id, cached);
    }

    if (this.activeHdrId !== id) return this.currentEquirectTexture;
    this.scene.environment = cached.pmrem;
    // Keep live procedural sky dome visible so time-of-day & cloud sliders respond immediately!
    this.scene.background = null;
    this.dome.visible = true;
    this.updateSceneEnvIntensity();
    this.currentEquirectTexture = cached.equirect;
    return cached.equirect;
  }

  private updateSceneEnvIntensity() {
    const clearMod = (1.0 - 0.62 * this.cloudCoverValue) * (1.0 - 0.58 * this.storminess);
    const twiDim = 1.0 - this.twilightFactor * 0.52;
    (this.scene as unknown as { environmentIntensity?: number }).environmentIntensity =
      (0.03 + 0.22 * this.daylightFactor * twiDim) * clearMod;
  }

  public setTimeOfDay(hours: number) {
    this.liveSunElevDeg = null;
    this.liveSunAzDeg = null;
    this.timeOfDayHours = ((hours % 24) + 24) % 24;
    this.recomputeAtmosphere();
  }

  public setLiveSolarAngles(elevationDeg: number, azimuthDeg: number, localHours: number) {
    this.liveSunElevDeg = elevationDeg;
    this.liveSunAzDeg = azimuthDeg;
    this.timeOfDayHours = ((localHours % 24) + 24) % 24;
    this.recomputeAtmosphere();
  }

  public clearLiveSolarAngles() {
    this.liveSunElevDeg = null;
    this.liveSunAzDeg = null;
  }

  public setGeoLocation(latDeg: number, lonDeg: number) {
    this.geoLatDeg = latDeg;
    this.geoLonDeg = lonDeg;
    this.recomputeAtmosphere();
  }

  public applyLiveCloudLayers(
    presetId: SkyCloudPresetId,
    cloudCover: number,
    lowCoverage: number,
    highCoverage: number,
    aerosol: number,
    storminess: number
  ) {
    const p = SKY_CLOUD_PRESETS[presetId] ?? SKY_CLOUD_PRESETS.cumulus;
    this.skyCloudPresetId = presetId;
    this.cloudCoverValue = Math.max(0, Math.min(1, cloudCover));
    this.lowCloudCoverage = Math.max(0, Math.min(1, lowCoverage));
    this.lowCloudDensity = p.lowDensity;
    this.highCloudCoverage = Math.max(0, Math.min(1, highCoverage));
    this.highCloudStyle = p.highStyle;
    this.cloudShape = p.cloudShape;
    this.cloudAltBot = p.altBot;
    this.cloudAltTop = p.altTop;
    this.aerosolDensity = Math.max(0, Math.min(1, aerosol));
    this.storminess = Math.max(0, Math.min(1, storminess));
    this.skyFogMult = p.fogMult;
    this.recomputeAtmosphere();
  }

  public setCloudCover(cover: number) {
    this.cloudCoverValue = Math.max(0, Math.min(1, cover));
    this.lowCloudCoverage = this.cloudCoverValue;
    this.highCloudCoverage = Math.min(0.85, this.cloudCoverValue * 0.52 + 0.08);
    this.recomputeAtmosphere();
  }

  public applySkyCloudPreset(id: SkyCloudPresetId) {
    const p = SKY_CLOUD_PRESETS[id];
    if (!p) return;
    this.skyCloudPresetId = id;
    this.cloudCoverValue = p.cloudCover;
    this.lowCloudCoverage = p.lowCoverage;
    this.lowCloudDensity = p.lowDensity;
    this.highCloudCoverage = p.highCoverage;
    this.highCloudStyle = p.highStyle;
    this.cloudShape = p.cloudShape;
    this.cloudAltBot = p.altBot;
    this.cloudAltTop = p.altTop;
    this.aerosolDensity = p.aerosol;
    this.storminess = p.storminess;
    this.skyFogMult = p.fogMult;
    this.recomputeAtmosphere();
  }

  public setCloudQualitySteps(steps: number) {
    this.cloudSteps = Math.max(4, Math.min(16, Math.round(steps)));
    this.material.uniforms.uCloudSteps.value = this.cloudSteps;
  }

  public applyPreset(preset: WeatherPreset & { defaultTimeOfDay?: number }, renderer?: THREE.WebGLRenderer) {
    if (renderer) {
      void this.loadPresetHDRI(renderer, preset.id);
    }
    this.basePresetFog = preset.fogDensity;
    if (typeof preset.defaultTimeOfDay === 'number') {
      this.timeOfDayHours = preset.defaultTimeOfDay;
    }
    const mapSky: Record<WeatherPresetId, SkyCloudPresetId> = {
      nordic: 'cumulus',
      brume: 'stratus',
      soleil: 'cirrus',
      coup_de_vent: 'cumulonimbus',
    };
    this.applySkyCloudPreset(mapSky[preset.id] ?? 'cumulus');
  }

  private recomputeAtmosphere() {
    const h = this.timeOfDayHours;
    const cc = this.cloudCoverValue;

    // Real astronomical NOAA sun angles when Live Weather is active; otherwise smooth seasonal solar arc
    const sunElevDeg =
      this.liveSunElevDeg !== null
        ? this.liveSunElevDeg
        : -32 + 86 * 0.5 * (1 - Math.cos(((h - 1.0) / 24) * Math.PI * 2));
    const sunAzDeg =
      this.liveSunAzDeg !== null
        ? this.liveSunAzDeg
        : 80 + ((THREE.MathUtils.clamp(h, 4, 21) - 4) / 17) * 200;

    const elRad = THREE.MathUtils.degToRad(sunElevDeg);
    const azRad = THREE.MathUtils.degToRad(sunAzDeg);
    this.sunDir.set(
      Math.cos(elRad) * Math.sin(azRad),
      Math.sin(elRad),
      -Math.cos(elRad) * Math.cos(azRad)
    ).normalize();

    const moonEl = THREE.MathUtils.degToRad(32);
    const moonAz = THREE.MathUtils.degToRad(218);
    this.moonDir.set(
      Math.cos(moonEl) * Math.sin(moonAz),
      Math.sin(moonEl),
      -Math.cos(moonEl) * Math.cos(moonAz)
    ).normalize();

    // Real-world astronomical lunar phase (synodic month 29.530588853d from New Moon 2000-01-06T18:14Z)
    const SYNODIC_MONTH = 29.530588853;
    const NEW_MOON_EPOCH_MS = Date.UTC(2000, 0, 6, 18, 14, 0);
    const daysSinceRef = (Date.now() - NEW_MOON_EPOCH_MS) / 86400000;
    const moonPhase = (((daysSinceRef % SYNODIC_MONTH) + SYNODIC_MONTH) % SYNODIC_MONTH) / SYNODIC_MONTH;
    const moonIllum = 0.5 * (1.0 - Math.cos(2.0 * Math.PI * moonPhase));

    const smoothstep = (edge0: number, edge1: number, x: number) => {
      const t = THREE.MathUtils.clamp((x - edge0) / (edge1 - edge0), 0, 1);
      return t * t * (3 - 2 * t);
    };

    const daylight = smoothstep(-7.5, 14.0, sunElevDeg);
    const night = 1.0 - daylight;
    // Tighter twilight band so true night stays 100% pure midnight-blue (zero pink bleed onto night waves!)
    const twilight = Math.exp(-Math.pow((sunElevDeg - 1.5) / 5.6, 2));
    this.daylightFactor = daylight;
    this.nightFactor = night;
    this.twilightFactor = twilight;

    // Sky horizon & zenith colors: crisp vibrant azure -> golden-amber sunset (HIGH green so blue+gold NEVER turns candy-pink!) -> pure midnight blue
    const dayClearHoriz = new THREE.Color(0x9bd0ef);
    const dayOverHoriz = new THREE.Color(0x4c5a67);
    const dayClearZen = new THREE.Color(0x1654a0);
    const dayOverZen = new THREE.Color(0x2d3a46);
    const twiHoriz = new THREE.Color(0xf29b38);
    const twiZen = new THREE.Color(0x102446);
    const nightHoriz = new THREE.Color(0x091628);
    const nightZen = new THREE.Color(0x020712);

    const storm = this.storminess;
    const dayStormHoriz = new THREE.Color(0x1f2834);
    const dayStormZen = new THREE.Color(0x101722);
    const dayHoriz = dayClearHoriz.clone().lerp(dayOverHoriz, cc).lerp(dayStormHoriz, storm * 0.88);
    const dayZen = dayClearZen.clone().lerp(dayOverZen, cc).lerp(dayStormZen, storm * 0.90);

    this.skyHorizon.copy(nightHoriz).lerp(dayHoriz, daylight).lerp(twiHoriz, twilight * (1.0 - cc * 0.60) * (1.0 - storm * 0.65) * 0.82);
    this.skyZenith.copy(nightZen).lerp(dayZen, daylight).lerp(twiZen, twilight * (1.0 - storm * 0.55) * 0.65);
    this.fogColor.copy(this.skyHorizon);

    // Solar vs lunar directional light color & intensity (golden-amber sunset, never salmon/pink!)
    const noonSunCol = new THREE.Color(0xfff4de);
    const amberSunCol = new THREE.Color(0xffb454);
    const lowSunCol = new THREE.Color(0xff8a24);
    const overcastSunCol = new THREE.Color(0x9aa8b6);
    const sunCol = (
      sunElevDeg < 12
        ? lowSunCol.clone().lerp(amberSunCol, smoothstep(-1.5, 12, sunElevDeg))
        : amberSunCol.clone().lerp(noonSunCol, smoothstep(12, 28, sunElevDeg))
    ).lerp(overcastSunCol, Math.min(1, smoothstep(0.45, 0.95, cc) * 0.65 + storm * 0.55));
    const moonCol = new THREE.Color(0xa6c4eb);

    // Strong dramatic contrast between dazzling clear sunshine (~3.45) and muted overcast (~0.55) / storm (~0.25)
    const cloudAtten = (1.0 - 0.82 * Math.pow(cc, 1.05)) * (1.0 - 0.64 * storm);
    if (sunElevDeg >= -1.8) {
      const sunStrength = (0.68 + 3.05 * smoothstep(-2.0, 24, sunElevDeg)) * cloudAtten;
      this.sunColor.copy(sunCol);
      this.sunLight.color.copy(sunCol);
      this.sunLight.intensity = sunStrength;
      this._lightDir.copy(this.sunDir);
    } else {
      const moonStrength = 0.62 * (0.24 + 0.76 * moonIllum) * (1.0 - cc * 0.62) * (1.0 - 0.55 * storm);
      this.sunColor.copy(moonCol);
      this.sunLight.color.copy(moonCol);
      this.sunLight.intensity = moonStrength;
      this._lightDir.copy(this.moonDir);
    }

    const hemiSkyDay = new THREE.Color(0xa6cef2).lerp(new THREE.Color(0x4f5d6b), cc).lerp(new THREE.Color(0x202a38), storm * 0.85);
    const hemiSkyNight = new THREE.Color(0x20324c);
    this.hemiLight.color.copy(hemiSkyNight).lerp(hemiSkyDay, daylight).lerp(new THREE.Color(0xe07040), twilight * (1.0 - cc * 0.55) * (1.0 - storm * 0.6) * 0.60);
    this.hemiLight.groundColor
      .copy(new THREE.Color(0x081018))
      .lerp(new THREE.Color(0x162b38), daylight * (1.0 - cc * 0.45) * (1.0 - storm * 0.55))
      .lerp(new THREE.Color(0x281814), twilight * 0.45);
    this.baseHemiIntensity = (0.08 + 0.28 * daylight * (1.0 - cc * 0.24)) * (1.0 - storm * 0.45);
    this.hemiLight.intensity = this.baseHemiIntensity;

    this.fogDensity = this.basePresetFog * (0.78 + cc * 0.58) * this.skyFogMult * this.fogScale;
    this.fog.color.copy(this.fogColor);
    this.fog.density = this.fogDensity;

    const u = this.material.uniforms;
    u.uSunDir.value.copy(this.sunDir);
    u.uMoonDir.value.copy(this.moonDir);
    u.uMoonPhase.value = moonPhase;
    u.uMoonIllum.value = moonIllum;
    u.uSunColor.value.copy(this.sunColor);
    u.uSkyHorizon.value.copy(this.skyHorizon);
    u.uSkyZenith.value.copy(this.skyZenith);
    u.uCloudCover.value = cc;
    u.uLowCloud.value = this.lowCloudCoverage;
    u.uCloudDensity.value = this.lowCloudDensity;
    u.uHighCloud.value = this.highCloudCoverage;
    u.uHighStyle.value = this.highCloudStyle;
    u.uCloudShape.value = this.cloudShape;
    u.uCloudAltBot.value = this.cloudAltBot;
    u.uCloudAltTop.value = this.cloudAltTop;
    u.uCloudSteps.value = this.cloudSteps;
    u.uAerosol.value = this.aerosolDensity;
    u.uStorminess.value = this.storminess;
    u.uNightFactor.value = night;
    u.uTwilight.value = twilight;

    // Update real astronomical celestial matrix (Equatorial J2000 -> Horizontal +X East, +Y Up, -Z North)
    let utcMs: number;
    if (this.liveSunElevDeg !== null) {
      utcMs = Date.now();
    } else {
      const now = new Date();
      const utcMidnight = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 0, 0, 0);
      utcMs = utcMidnight + (this.timeOfDayHours - this.geoLonDeg / 15.0) * 3600000;
    }
    const jd = utcMs / 86400000 + 2440587.5;
    const dJ2000 = jd - 2451545.0;
    const gmstDeg = ((280.46061837 + 360.98564736629 * dJ2000) % 360 + 360) % 360;
    const lstRad = THREE.MathUtils.degToRad(((gmstDeg + this.geoLonDeg) % 360 + 360) % 360);
    const latRad = THREE.MathUtils.degToRad(this.geoLatDeg);
    const cL = Math.cos(lstRad);
    const sL = Math.sin(lstRad);
    const cP = Math.cos(latRad);
    const sP = Math.sin(latRad);
    // Row 0 (X_east):  -sL*ex + cL*ey + 0*ez
    // Row 1 (Y_up):     cP*cL*ex + cP*sL*ey + sP*ez
    // Row 2 (Z_south):  sP*cL*ex + sP*sL*ey - cP*ez
    this.celestialMatrix.set(
      -sL,      cL,      0,
       cP * cL, cP * sL, sP,
       sP * cL, sP * sL, -cP
    );

    const su = this.starMaterial.uniforms;
    su.uCelestialMatrix.value.copy(this.celestialMatrix);
    su.uMoonDir.value.copy(this.moonDir);
    su.uNightFactor.value = night;
    su.uCloudCover.value = cc;
    su.uStorminess.value = this.storminess;
    this.starDome.visible = night > 0.01;

    this.updateSceneEnvIntensity();
  }

  public update(time: number, camPos: THREE.Vector3, boatPos: THREE.Vector3) {
    this.dome.position.copy(camPos);
    this.material.uniforms.uTime.value = time;
    this.starMaterial.uniforms.uTime.value = time;

    // Irregular CPU-driven storm lightning flashes (synchronized with delayed stereo thunder in SoundEngine)
    let flashVal = 0;
    if (this.storminess > 0.48) {
      if (this.nextLightningTime <= 0 || this.nextLightningTime - time > 45 || time < this.nextLightningTime - 45) {
        this.nextLightningTime = time + 4.5 + Math.random() * 11.0;
      }
      if (time >= this.nextLightningTime) {
        this.lightningIdCounter++;
        this.activeLightning = {
          id: this.lightningIdCounter,
          time,
          azimuthRad: (Math.random() - 0.5) * Math.PI * 2,
          distanceNorm: 0.18 + Math.random() * 0.78,
          intensity: 0.68 + Math.random() * 0.42,
          doublePulse: Math.random() < 0.62,
        };
        const meanGap = 25.0 - this.storminess * 11.0; // ~14s average in full storm, ~20s in squalls
        this.nextLightningTime = time + meanGap * (0.65 + Math.random() * 1.15);
      }
      if (this.activeLightning) {
        const age = time - this.activeLightning.time;
        if (age >= 0 && age < 0.42) {
          const p1 = age < 0.14 ? Math.sin((age / 0.14) * Math.PI) : 0;
          const p2 = this.activeLightning.doublePulse && age > 0.17 && age < 0.36
            ? Math.sin(((age - 0.17) / 0.19) * Math.PI) * 0.72
            : 0;
          flashVal = Math.max(p1, p2) * this.activeLightning.intensity;
          this.material.uniforms.uLightningAz.value = this.activeLightning.azimuthRad;
        }
      }
    } else {
      this.nextLightningTime = 0;
    }
    this.material.uniforms.uLightningFlash.value = flashVal;
    this.hemiLight.intensity = this.baseHemiIntensity + flashVal * 0.55;

    // Snap directional shadow target to shadow-map texel grid around mast/rig mid-height along active sun/moon vector
    const activeDir = this._lightDir.lengthSq() > 0.1 ? this._lightDir : this.sunDir;
    const texel = (this.shadowFrustumHalf * 2) / 2048;
    this._lightRight.crossVectors(this._worldUp, activeDir);
    if (this._lightRight.lengthSq() < 1e-6) {
      this._lightRight.set(1, 0, 0);
    } else {
      this._lightRight.normalize();
    }
    this._lightUp.crossVectors(activeDir, this._lightRight).normalize();

    this._shadowFocus.set(boatPos.x, boatPos.y + this.shadowFocusHeight, boatPos.z);
    const u = Math.round(this._shadowFocus.dot(this._lightRight) / texel) * texel;
    const v = Math.round(this._shadowFocus.dot(this._lightUp) / texel) * texel;
    const w = this._shadowFocus.dot(activeDir);

    this._snappedTarget
      .copy(this._lightRight)
      .multiplyScalar(u)
      .addScaledVector(this._lightUp, v)
      .addScaledVector(activeDir, w);

    this.sunLight.target.position.copy(this._snappedTarget);
    this.sunLight.position.copy(this._snappedTarget).addScaledVector(activeDir, this.shadowLightDist);
    this.sunLight.target.updateMatrixWorld();
  }

  public setShadowFrustum(halfSize: number, focusHeight = 4.5) {
    const h = Math.max(24, halfSize);
    this.shadowFrustumHalf = h;
    this.shadowFocusHeight = focusHeight;
    this.shadowLightDist = Math.max(75, h * 2.1);
    const cam = this.sunLight.shadow.camera;
    cam.left = -h;
    cam.right = h;
    cam.top = h;
    cam.bottom = -h;
    // Generous far plane so tall ships at 1°–5° sunset cast unbroken shadows hundreds of meters across the sea!
    cam.far = Math.max(420, this.shadowLightDist + h * 7.5);
    cam.updateProjectionMatrix();
  }

  public setShadowMapSize(size: number) {
    const next = Math.max(512, Math.round(size));
    if (this.sunLight.shadow.mapSize.x === next) return;
    this.sunLight.shadow.mapSize.set(next, next);
    if (this.sunLight.shadow.map) {
      this.sunLight.shadow.map.dispose();
      this.sunLight.shadow.map = null;
    }
  }

  public setFogScale(scale: number) {
    this.fogScale = scale;
    this.fogDensity = this.basePresetFog * (0.78 + this.cloudCoverValue * 0.58) * this.skyFogMult * this.fogScale;
    this.fog.density = this.fogDensity;
  }
}
