import * as THREE from 'three';
import { MAP_CONFIGS, MapConfig, MapId } from './mapConfig';
import { loadingTracker } from '../loadingProgress';

export * from './mapConfig';

export const BATHYMETRY_RES = 512;
export const WORLD_HALF_SIZE = 3200; // Legacy default for Kerrera imports

interface LoadedDEM {
  res: number;
  halfSize: number;
  heights: Float32Array;
  mask1: Float32Array; // beachMask
  mask2: Float32Array; // cliffMask (slope-derived on Fastnet)
}

const demCache = new Map<MapId, LoadedDEM>();
const bathShelterCache = new Map<MapId, Float32Array>();
const bathDepthCache = new Map<MapId, Float32Array>();
let activeMapId: MapId = 'fastnet';

export function getActiveMapId(): MapId {
  return activeMapId;
}

export function getActiveMapConfig(): MapConfig {
  return MAP_CONFIGS[activeMapId];
}

export function getWorldHalfSize(): number {
  return MAP_CONFIGS[activeMapId].worldHalfSize;
}

export function setActiveMap(id: MapId): MapConfig {
  activeMapId = id;
  return MAP_CONFIGS[id];
}

function hash2(ix: number, iz: number): number {
  const n = Math.sin(ix * 127.1 + iz * 311.7) * 43758.5453123;
  return n - Math.floor(n);
}

function noise2D(x: number, z: number): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uz = fz * fz * (3 - 2 * fz);
  const a = hash2(ix, iz);
  const b = hash2(ix + 1, iz);
  const c = hash2(ix, iz + 1);
  const d = hash2(ix + 1, iz + 1);
  return a + (b - a) * ux + (c - a) * uz + (a - b - c + d) * ux * uz;
}

export function fbm2(x: number, z: number, octaves = 4): number {
  let val = 0;
  let amp = 0.5;
  let freq = 1;
  for (let i = 0; i < octaves; i++) {
    val += amp * (noise2D(x * freq, z * freq) * 2 - 1);
    freq *= 2.04;
    amp *= 0.5;
  }
  return val;
}

/**
 * Loads and caches the pre-baked RGBA DEM PNG for the chosen map (`kerrera` 1024x1024 or `fastnet` 2048x2048).
 */
export async function loadTerrainDEM(mapId: MapId = activeMapId): Promise<void> {
  activeMapId = mapId;
  if (demCache.has(mapId)) return;

  const cfg = MAP_CONFIGS[mapId];
  const resp = await fetch(cfg.demUrl);
  if (!resp.ok) {
    throw new Error(`Impossible de charger ${cfg.demUrl}`);
  }
  const contentLen = Number(resp.headers.get('Content-Length') || 0);
  const totalBytes = Number.isFinite(contentLen) && contentLen > 0 ? contentLen : undefined;

  let blob: Blob;
  if (resp.body) {
    const reader = resp.body.getReader();
    const chunks: Uint8Array[] = [];
    let loaded = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        chunks.push(value);
        loaded += value.byteLength;
        loadingTracker.reportProgress(cfg.demUrl, loaded, totalBytes);
      }
    }
    blob = new Blob(chunks as BlobPart[], { type: resp.headers.get('Content-Type') || 'image/png' });
  } else {
    blob = await resp.blob();
  }
  loadingTracker.markDone(cfg.demUrl);

  const objectUrl = URL.createObjectURL(blob);
  const img = new Image();
  try {
    img.src = objectUrl;
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error(`Impossible de charger ${cfg.demUrl}`));
    });
  } finally {
    URL.revokeObjectURL(objectUrl);
  }

  const res = cfg.demRes;
  const canvas = document.createElement('canvas');
  canvas.width = res;
  canvas.height = res;
  const ctx = canvas.getContext('2d')!;
  ctx.drawImage(img, 0, 0, res, res);
  const pixels = ctx.getImageData(0, 0, res, res).data;

  const count = res * res;
  const heights = new Float32Array(count);
  const mask1 = new Float32Array(count);
  const mask2 = new Float32Array(count);

  const range = cfg.demMaxH - cfg.demMinH;
  for (let i = 0; i < count; i++) {
    const p = i * 4;
    const raw16 = (pixels[p] << 8) | pixels[p + 1];
    heights[i] = cfg.demMinH + (raw16 / 65535) * range;
    mask1[i] = pixels[p + 2] / 255;
    mask2[i] = pixels[p + 3] / 255;
  }

  // Both DEM PNGs keep A=255 opaque to avoid Canvas 2D premultiplied-alpha corruption; derive cliff mask from DEM slope
  const cellM = (cfg.worldHalfSize * 2) / (res - 1);
  const invTwoCell = 1 / (2 * cellM);
  for (let iz = 1; iz < res - 1; iz++) {
    const row = iz * res;
    for (let ix = 1; ix < res - 1; ix++) {
      const idx = row + ix;
      const gx = (heights[idx + 1] - heights[idx - 1]) * invTwoCell;
      const gz = (heights[idx + res] - heights[idx - res]) * invTwoCell;
      const slope = Math.hypot(gx, gz);
      mask2[idx] = Math.min(1, slope * 1.45);
    }
  }

  demCache.set(mapId, { res, halfSize: cfg.worldHalfSize, heights, mask1, mask2 });
}

function sampleDEMArray(dem: LoadedDEM, arr: Float32Array, x: number, z: number): number {
  const { res, halfSize } = dem;
  const fx = Math.max(0, Math.min(res - 1.001, ((x + halfSize) / (halfSize * 2)) * (res - 1)));
  const fz = Math.max(0, Math.min(res - 1.001, ((z + halfSize) / (halfSize * 2)) * (res - 1)));
  const ix0 = Math.floor(fx);
  const iz0 = Math.floor(fz);
  const tx = fx - ix0;
  const tz = fz - iz0;
  const idx00 = iz0 * res + ix0;
  const idx10 = idx00 + 1;
  const idx01 = idx00 + res;
  const idx11 = idx01 + 1;
  return (
    arr[idx00] * (1 - tx) * (1 - tz) +
    arr[idx10] * tx * (1 - tz) +
    arr[idx01] * (1 - tx) * tz +
    arr[idx11] * tx * tz
  );
}

export function getTerrainHeight(x: number, z: number): number {
  const dem = demCache.get(activeMapId);
  if (dem) return sampleDEMArray(dem, dem.heights, x, z);
  return -24.0;
}

export function getBeachMask(x: number, z: number): number {
  const dem = demCache.get(activeMapId);
  return dem ? sampleDEMArray(dem, dem.mask1, x, z) : 0;
}

export function getCliffMask(x: number, z: number): number {
  const dem = demCache.get(activeMapId);
  return dem ? sampleDEMArray(dem, dem.mask2, x, z) : 0;
}

const SHELTER_RADII = [350, 950, 2200];
const SHELTER_WEIGHTS = [1.35, 1.0, 0.7];
const SHELTER_DIRS = 8;
const SHELTER_MAX_HITS = SHELTER_DIRS * (1.35 + 1.0 + 0.7);
const SHELTER_COS = Array.from({ length: SHELTER_DIRS }, (_, d) => Math.cos((d / SHELTER_DIRS) * Math.PI * 2));
const SHELTER_SIN = Array.from({ length: SHELTER_DIRS }, (_, d) => Math.sin((d / SHELTER_DIRS) * Math.PI * 2));

function computeRawShelter(dem: LoadedDEM, x: number, z: number): number {
  const res = dem.res;
  const invSpan = 1.0 / (dem.halfSize * 2);
  const resM1 = res - 1;
  const heights = dem.heights;
  let landHits = 0;

  for (let rIdx = 0; rIdx < SHELTER_RADII.length; rIdx++) {
    const r = SHELTER_RADII[rIdx];
    const weight = SHELTER_WEIGHTS[rIdx];
    for (let d = 0; d < SHELTER_DIRS; d++) {
      const sx = x + SHELTER_COS[d] * r;
      const sz = z + SHELTER_SIN[d] * r;
      const u = (sx + dem.halfSize) * invSpan;
      const v = (sz + dem.halfSize) * invSpan;
      if (u <= 0 || u >= 1 || v <= 0 || v >= 1) continue;
      const ix = Math.round(u * resM1);
      const iz = Math.round(v * resM1);
      if (heights[iz * res + ix] > 0.5) {
        landHits += weight;
      }
    }
  }
  const shelter = 1.0 - Math.min(1.0, (landHits / SHELTER_MAX_HITS) * 1.55);
  return Math.max(0.18, Math.min(1.0, shelter));
}

function sampleBathGrid(grid: Float32Array, half: number, x: number, z: number): number {
  const res = BATHYMETRY_RES;
  const u = Math.max(0, Math.min(1, (x + half) / (half * 2)));
  const v = Math.max(0, Math.min(1, (z + half) / (half * 2)));
  // Match WebGL GL_LINEAR + GL_CLAMP_TO_EDGE texel-center sampling bit-for-bit
  const fx = Math.max(0, Math.min(res - 1, u * res - 0.5));
  const fz = Math.max(0, Math.min(res - 1, v * res - 0.5));
  const ix0 = Math.floor(fx);
  const iz0 = Math.floor(fz);
  const ix1 = Math.min(res - 1, ix0 + 1);
  const iz1 = Math.min(res - 1, iz0 + 1);
  const tx = fx - ix0;
  const tz = fz - iz0;
  const row0 = iz0 * res;
  const row1 = iz1 * res;
  return (
    grid[row0 + ix0] * (1 - tx) * (1 - tz) +
    grid[row0 + ix1] * tx * (1 - tz) +
    grid[row1 + ix0] * (1 - tx) * tz +
    grid[row1 + ix1] * tx * tz
  );
}

export function getShelterFactor(x: number, z: number): number {
  const cached = bathShelterCache.get(activeMapId);
  if (cached) {
    return sampleBathGrid(cached, MAP_CONFIGS[activeMapId].worldHalfSize, x, z);
  }
  const dem = demCache.get(activeMapId);
  return dem ? computeRawShelter(dem, x, z) : 1.0;
}

export function getOceanSampleDepth(x: number, z: number): number {
  const cached = bathDepthCache.get(activeMapId);
  if (cached) {
    return Math.max(0, sampleBathGrid(cached, MAP_CONFIGS[activeMapId].worldHalfSize, x, z));
  }
  return Math.max(0, -getTerrainHeight(x, z));
}

export function createBathymetryTexture(mapId: MapId = activeMapId): THREE.DataTexture {
  const cfg = MAP_CONFIGS[mapId];
  const dem = demCache.get(mapId);
  const res = BATHYMETRY_RES;
  const data = new Uint8Array(res * res * 4);
  const shelterGrid = new Float32Array(res * res);
  const depthGrid = new Float32Array(res * res);
  const half = cfg.worldHalfSize;

  for (let iz = 0; iz < res; iz++) {
    const z = -half + ((iz + 0.5) / res) * (half * 2);
    for (let ix = 0; ix < res; ix++) {
      const x = -half + ((ix + 0.5) / res) * (half * 2);
      const h = dem ? sampleDEMArray(dem, dem.heights, x, z) : -24;
      const cell = iz * res + ix;
      const idx = cell * 4;
      const clampedH = Math.max(-35, Math.min(55, h));
      const hU8 = Math.round(((clampedH + 35) / 90) * 255);
      data[idx] = hU8;
      depthGrid[cell] = -((hU8 / 255) * 90 - 35);

      const gx = (dem ? sampleDEMArray(dem, dem.heights, x + 12, z) - sampleDEMArray(dem, dem.heights, x - 12, z) : 0);
      const gz = (dem ? sampleDEMArray(dem, dem.heights, x, z + 12) - sampleDEMArray(dem, dem.heights, x, z - 12) : 0);
      const slope = Math.hypot(gx, gz) / 24.0;
      const mask2 = dem ? sampleDEMArray(dem, dem.mask2, x, z) : 0;

      // Exact 3-ring shelter shared identically between GPU ocean shader (bath.g) and CPU hull physics
      const shelter = dem ? computeRawShelter(dem, x, z) : 1.0;
      const shU8 = Math.round(shelter * 255);
      data[idx + 1] = shU8;
      shelterGrid[cell] = shU8 / 255;

      data[idx + 2] = Math.min(255, Math.round(Math.max(mask2, Math.min(1, slope * 1.3)) * 255));
      data[idx + 3] = 255;
    }
  }

  bathShelterCache.set(mapId, shelterGrid);
  bathDepthCache.set(mapId, depthGrid);

  const tex = new THREE.DataTexture(data, res, res, THREE.RGBAFormat);
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}

export function getDEMMaskTexture(mapId: MapId = activeMapId): THREE.DataTexture {
  const dem = demCache.get(mapId);
  const res = dem ? Math.min(512, dem.res) : 512;
  const data = new Uint8Array(res * res * 4);
  if (dem) {
    const step = dem.res / res;
    for (let iz = 0; iz < res; iz++) {
      const srcZ = Math.min(dem.res - 1, Math.floor(iz * step));
      for (let ix = 0; ix < res; ix++) {
        const srcX = Math.min(dem.res - 1, Math.floor(ix * step));
        const sIdx = srcZ * dem.res + srcX;
        const dIdx = (iz * res + ix) * 4;
        data[dIdx] = Math.round(dem.mask1[sIdx] * 255);
        data[dIdx + 1] = Math.round(dem.mask2[sIdx] * 255);
        data[dIdx + 2] = 0;
        data[dIdx + 3] = 255;
      }
    }
  }
  const tex = new THREE.DataTexture(data, res, res, THREE.RGBAFormat);
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}
