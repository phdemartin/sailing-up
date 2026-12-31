export type QualityLevel = 'ld' | 'med' | 'hd';

export interface QualityProfile {
  level: QualityLevel;
  index: 0 | 1 | 2;
  labelFr: string;
  labelEn: string;
  shortFr: string;
  shortEn: string;
  descFr: string;
  descEn: string;
  pixelRatioCap: number;
  shadowMapSize: number;
  oceanRings: number;
  oceanSectors: number;
  planarReflectionSize: number;
  enableRefraction: boolean;
  enableBloom: boolean;
  msaaSamples: number;
  oceanDetailOctaves: 1 | 2 | 3;
  treeDensityScale: number;
  mobileFast?: boolean;
}

export function isMobileTouchDevice(): boolean {
  if (typeof window === 'undefined') return false;
  const coarse =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(hover: none) and (pointer: coarse)').matches;
  const uaMobile =
    typeof navigator !== 'undefined' &&
    /Android|iPhone|iPad|iPod|Mobile|Tablet/i.test(navigator.userAgent || '');
  const smallTouch =
    typeof navigator !== 'undefined' &&
    (navigator.maxTouchPoints || 0) > 0 &&
    Math.min(window.innerWidth, window.innerHeight) <= 900;
  return coarse || uaMobile || smallTouch;
}

export function getEffectiveQualityProfile(level: QualityLevel, isMobile = isMobileTouchDevice()): QualityProfile {
  const base = QUALITY_PROFILES[level];
  if (!isMobile) return base;
  if (level === 'ld') {
    return {
      ...base,
      pixelRatioCap: 0.85,
      shadowMapSize: 0,
      oceanRings: 64,
      oceanSectors: 56,
      planarReflectionSize: 0,
      enableRefraction: false,
      enableBloom: false,
      msaaSamples: 0,
      oceanDetailOctaves: 1,
      treeDensityScale: 0.22,
      mobileFast: true,
    };
  }
  if (level === 'med') {
    return {
      ...base,
      pixelRatioCap: 1.15,
      shadowMapSize: 512,
      oceanRings: 92,
      oceanSectors: 80,
      planarReflectionSize: 0,
      enableRefraction: false,
      enableBloom: false,
      msaaSamples: 0,
      oceanDetailOctaves: 2,
      treeDensityScale: 0.45,
      mobileFast: false,
    };
  }
  return {
    ...base,
    pixelRatioCap: 1.4,
    shadowMapSize: 1024,
    oceanRings: 120,
    oceanSectors: 100,
    planarReflectionSize: 384,
    enableRefraction: false,
    enableBloom: false,
    msaaSamples: 0,
    oceanDetailOctaves: 2,
    treeDensityScale: 0.65,
    mobileFast: false,
  };
}

export const QUALITY_ORDER: QualityLevel[] = ['ld', 'med', 'hd'];

export const QUALITY_PROFILES: Record<QualityLevel, QualityProfile> = {
  ld: {
    level: 'ld',
    index: 0,
    labelFr: 'LD · Portable / GPU léger',
    labelEn: 'LD · Laptop / Light GPU',
    shortFr: 'LD',
    shortEn: 'LD',
    descFr: 'Sans reflets planaires ni bloom — fluide sur portable ou sans carte graphique dédiée.',
    descEn: 'No planar reflections or bloom — smooth on laptops and integrated GPUs.',
    pixelRatioCap: 1.0,
    shadowMapSize: 1024,
    oceanRings: 120,
    oceanSectors: 100,
    planarReflectionSize: 0,
    enableRefraction: false,
    enableBloom: false,
    msaaSamples: 0,
    oceanDetailOctaves: 1,
    treeDensityScale: 0.45,
  },
  med: {
    level: 'med',
    index: 1,
    labelFr: 'Standard · Équilibré',
    labelEn: 'Standard · Balanced',
    shortFr: 'Std',
    shortEn: 'Std',
    descFr: 'Reflets sur l’eau 512p, réfraction côtière, caustiques et bloom doux.',
    descEn: '512p water reflections, coastal refraction, caustics & soft HDR bloom.',
    pixelRatioCap: 1.5,
    shadowMapSize: 2048,
    oceanRings: 165,
    oceanSectors: 140,
    planarReflectionSize: 512,
    enableRefraction: true,
    enableBloom: true,
    msaaSamples: 2,
    oceanDetailOctaves: 2,
    treeDensityScale: 0.75,
  },
  hd: {
    level: 'hd',
    index: 2,
    labelFr: 'HD · Haute Qualité GPU',
    labelEn: 'HD · High Quality GPU',
    shortFr: 'HD',
    shortEn: 'HD',
    descFr: 'Reflets planaires 512p, houle dense, SSS émeraude, réfraction, bloom HDR & MSAA 2×.',
    descEn: '512p planar reflections, dense ocean mesh, emerald SSS, refraction, HDR bloom & 2× MSAA.',
    pixelRatioCap: 1.25,
    shadowMapSize: 2048,
    oceanRings: 155,
    oceanSectors: 132,
    planarReflectionSize: 512,
    enableRefraction: true,
    enableBloom: true,
    msaaSamples: 2,
    oceanDetailOctaves: 3,
    treeDensityScale: 0.9,
  },
};

const QUALITY_SAVE_KEY = 'tallyho_quality_v1';

export function loadSavedQuality(): QualityLevel {
  try {
    const raw = localStorage.getItem(QUALITY_SAVE_KEY);
    if (raw === 'ld' || raw === 'med' || raw === 'hd') {
      return raw;
    }
  } catch {
    // Ignore storage access errors
  }
  return isMobileTouchDevice() ? 'ld' : 'hd';
}

export function saveQuality(level: QualityLevel): void {
  try {
    localStorage.setItem(QUALITY_SAVE_KEY, level);
  } catch {
    // Ignore storage access errors
  }
}
