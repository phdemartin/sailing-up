import * as THREE from 'three';

/**
 * Generates a seamless, tileable 3D Perlin-Worley volume packed into a 2D slice atlas
 * (64x64x64 stored as an 8x8 grid of 64x64 tiles = 512x512 RGBA8 DataTexture, 1 MB VRAM).
 *
 * Works identically in WebGL1 and WebGL2 with hardware bilinear filtering per slice
 * and 2-tap trilinear interpolation in GLSL.
 *
 * Channels:
 * - R: Perlin-Worley base shape (billowy cauliflower cumulus body)
 * - G: Medium 3D Worley cellular lobes (edge erosion)
 * - B: Fine 3D Worley cauliflower detail
 * - A: Smooth low-frequency 3D FBM (macro cloud clustering & cirrus wisps)
 */

const SIZE = 32; // 32x32x32 volume -> 8x4 grid = 256x128 atlas (128 KB VRAM, ~6 ms startup!)
const TILES_X = 8;
const TILES_Y = 4; // 8 * 4 = 32 slices

function hash3(ix: number, iy: number, iz: number, seed: number): number {
  let n = Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(iz, 2147483647) + Math.imul(seed, 1274126177);
  n = (n ^ (n >>> 13)) >>> 0;
  n = Math.imul(n, 1274126177) >>> 0;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

function tileValueNoise3D(x: number, y: number, z: number, period: number, seed: number): number {
  const px = ((x % period) + period) % period;
  const py = ((y % period) + period) % period;
  const pz = ((z % period) + period) % period;

  const ix0 = Math.floor(px);
  const iy0 = Math.floor(py);
  const iz0 = Math.floor(pz);
  const ix1 = (ix0 + 1) % period;
  const iy1 = (iy0 + 1) % period;
  const iz1 = (iz0 + 1) % period;

  const fx = px - ix0;
  const fy = py - iy0;
  const fz = pz - iz0;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const uz = fz * fz * (3 - 2 * fz);

  const c000 = hash3(ix0, iy0, iz0, seed);
  const c100 = hash3(ix1, iy0, iz0, seed);
  const c010 = hash3(ix0, iy1, iz0, seed);
  const c110 = hash3(ix1, iy1, iz0, seed);
  const c001 = hash3(ix0, iy0, iz1, seed);
  const c101 = hash3(ix1, iy0, iz1, seed);
  const c011 = hash3(ix0, iy1, iz1, seed);
  const c111 = hash3(ix1, iy1, iz1, seed);

  const x00 = c000 + (c100 - c000) * ux;
  const x10 = c010 + (c110 - c010) * ux;
  const x01 = c001 + (c101 - c001) * ux;
  const x11 = c011 + (c111 - c011) * ux;
  const y0 = x00 + (x10 - x00) * uy;
  const y1 = x01 + (x11 - x01) * uy;
  return y0 + (y1 - y0) * uz;
}

function tileFbm3D(u: number, v: number, w: number, basePeriod: number, octaves: number, seed: number): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let p = basePeriod;
  for (let i = 0; i < octaves; i++) {
    sum += amp * tileValueNoise3D(u * p, v * p, w * p, p, seed + i * 31);
    norm += amp;
    amp *= 0.5;
    p *= 2;
  }
  return sum / norm;
}

/** Seamless inverted 3D Worley noise (1.0 at cell centers = puffy cauliflower lobes, 0.0 at cell seams). */
function tileWorley3D(u: number, v: number, w: number, cells: number, seed: number): number {
  const gx = u * cells;
  const gy = v * cells;
  const gz = w * cells;
  const ix = Math.floor(gx);
  const iy = Math.floor(gy);
  const iz = Math.floor(gz);

  let minDistSq = 1e9;
  for (let dz = -1; dz <= 1; dz++) {
    const cz = ((iz + dz) % cells + cells) % cells;
    for (let dy = -1; dy <= 1; dy++) {
      const cy = ((iy + dy) % cells + cells) % cells;
      for (let dx = -1; dx <= 1; dx++) {
        const cx = ((ix + dx) % cells + cells) % cells;
        const jx = hash3(cx, cy, cz, seed + 1);
        const jy = hash3(cx, cy, cz, seed + 7);
        const jz = hash3(cx, cy, cz, seed + 19);
        const px = ix + dx + jx - gx;
        const py = iy + dy + jy - gy;
        const pz = iz + dz + jz - gz;
        const d2 = px * px + py * py + pz * pz;
        if (d2 < minDistSq) minDistSq = d2;
      }
    }
  }
  return Math.max(0, 1.0 - Math.min(1.0, Math.sqrt(minDistSq)));
}

function remap(val: number, lo: number, hi: number): number {
  return Math.max(0, Math.min(1, (val - lo) / Math.max(1e-5, hi - lo)));
}

let cachedCloudAtlas: THREE.DataTexture | null = null;

export function getVolumetricCloudAtlas(): THREE.DataTexture {
  if (cachedCloudAtlas) return cachedCloudAtlas;

  const width = SIZE * TILES_X;  // 256
  const height = SIZE * TILES_Y; // 128
  const data = new Uint8Array(width * height * 4);

  for (let z = 0; z < SIZE; z++) {
    const tileX = z % TILES_X;
    const tileY = Math.floor(z / TILES_X);
    const w = (z + 0.5) / SIZE;

    for (let y = 0; y < SIZE; y++) {
      const v = (y + 0.5) / SIZE;
      const py = tileY * SIZE + y;
      for (let x = 0; x < SIZE; x++) {
        const u = (x + 0.5) / SIZE;
        const px = tileX * SIZE + x;

        const perlin = tileFbm3D(u, v, w, 4, 3, 11);
        const w1 = tileWorley3D(u, v, w, 4, 53);
        const w2 = tileWorley3D(u, v, w, 8, 97);
        const w3 = tileWorley3D(u, v, w, 14, 151);

        // Andrew Schneider's Perlin-Worley remap: billowy cauliflower cumulus density
        const worleyFbm = w1 * 0.625 + w2 * 0.25 + w3 * 0.125;
        const perlinWorley = remap(perlin, (1.0 - worleyFbm) * 0.52, 1.0);
        const macroFbm = tileFbm3D(u, v, w, 2, 3, 211);

        const idx = (py * width + px) * 4;
        data[idx] = Math.round(perlinWorley * 255);
        data[idx + 1] = Math.round(w2 * 255);
        data[idx + 2] = Math.round(w3 * 255);
        data[idx + 3] = Math.round(macroFbm * 255);
      }
    }
  }

  const tex = new THREE.DataTexture(data, width, height, THREE.RGBAFormat);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;

  cachedCloudAtlas = tex;
  return tex;
}
