import * as THREE from 'three';

function fract(x: number): number {
  return x - Math.floor(x);
}

/** Deterministic integer-grid 2D hash for seamless periodic Worley/value noise. */
function hash2i(ix: number, iy: number, period: number, seed: number): [number, number] {
  const px = ((ix % period) + period) % period;
  const py = ((iy % period) + period) % period;
  const n = px * 374761393 + py * 668265263 + seed * 1442695041;
  const hx = fract(Math.sin(n * 0.000173) * 43758.5453123);
  const hy = fract(Math.sin((n + 911) * 0.000271) * 29713.918273);
  return [hx, hy];
}

function periodicWorley(u: number, v: number, cells: number, seed: number): { f1: number; edge: number } {
  const gu = u * cells;
  const gv = v * cells;
  const ix = Math.floor(gu);
  const iy = Math.floor(gv);
  const fx = gu - ix;
  const fy = gv - iy;

  let d1 = 9e9;
  let d2 = 9e9;

  for (let oy = -1; oy <= 1; oy++) {
    for (let ox = -1; ox <= 1; ox++) {
      const [rx, ry] = hash2i(ix + ox, iy + oy, cells, seed);
      const dx = ox + rx - fx;
      const dy = oy + ry - fy;
      const d = Math.hypot(dx, dy);
      if (d < d1) {
        d2 = d1;
        d1 = d;
      } else if (d < d2) {
        d2 = d;
      }
    }
  }
  return { f1: d1, edge: d2 - d1 };
}

/**
 * Synthesizes a seamless 512x512 spectral ocean normal map (RGB = tangent normal, A = normalized height).
 */
export function createOceanNormalTexture(size = 512): THREE.DataTexture {
  // Deterministic periodic spectral harmonics (integer wavenumbers guarantee 100% tileable wrap)
  const harmonics: Array<{ kx: number; ky: number; amp: number; phase: number }> = [];
  let s = 1337;
  const rnd = () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };

  for (let i = 0; i < 64; i++) {
    const ring = 1 + Math.floor((i / 64) * 28);
    const angle = (rnd() - 0.5) * Math.PI * 0.92 + (i % 3 === 0 ? (rnd() - 0.5) * 2.4 : 0);
    let kx = Math.round(Math.cos(angle) * ring * 1.18);
    let ky = Math.round(Math.sin(angle) * ring * 0.88);
    if (kx === 0 && ky === 0) kx = 2;
    const kMag = Math.hypot(kx, ky);
    const dirBias = 0.62 + 0.38 * Math.abs(kx / kMag);
    const amp = (1.0 / Math.pow(kMag, 1.12)) * dirBias * (0.72 + 0.56 * rnd());
    harmonics.push({ kx, ky, amp, phase: rnd() * Math.PI * 2 });
  }

  const heights = new Float32Array(size * size);
  const twoPi = Math.PI * 2;
  let minH = Infinity;
  let maxH = -Infinity;

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      let h = 0;
      for (let i = 0; i < harmonics.length; i++) {
        const w = harmonics[i];
        h += w.amp * Math.cos(twoPi * (w.kx * u + w.ky * v) + w.phase);
      }
      heights[y * size + x] = h;
      if (h < minH) minH = h;
      if (h > maxH) maxH = h;
    }
  }

  const data = new Uint8Array(size * size * 4);
  const hSpan = Math.max(1e-5, maxH - minH);
  const strength = 4.15;

  for (let y = 0; y < size; y++) {
    const yPrev = (y - 1 + size) % size;
    const yNext = (y + 1) % size;
    for (let x = 0; x < size; x++) {
      const xPrev = (x - 1 + size) % size;
      const xNext = (x + 1) % size;

      const dX = (heights[y * size + xNext] - heights[y * size + xPrev]) * strength;
      const dY = (heights[yNext * size + x] - heights[yPrev * size + x]) * strength;

      // Tangent normal in tangent-plane (R=X, G=Z, B=Up)
      let nx = -dX;
      let ny = -dY;
      let nz = 1.0;
      const invLen = 1.0 / Math.hypot(nx, ny, nz);
      nx *= invLen;
      ny *= invLen;
      nz *= invLen;

      const idx = (y * size + x) * 4;
      data[idx] = Math.round((nx * 0.5 + 0.5) * 255);
      data[idx + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      data[idx + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      data[idx + 3] = Math.round(((heights[y * size + x] - minH) / hSpan) * 255);
    }
  }

  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Synthesizes a seamless 512x512 multi-channel sea foam & caustics texture:
 * R = delicate frothy lacy foam veins, G = creamy core foam, B = sharp shallow-water Voronoi caustics.
 */
export function createOceanFoamTexture(size = 512): THREE.DataTexture {
  const data = new Uint8Array(size * size * 4);
  const twoPi = Math.PI * 2;

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;

      // Gentle periodic domain warp so cellular foam never looks rigid or geometric
      const wu = u + 0.028 * Math.sin(twoPi * (u * 2 + v * 3)) + 0.014 * Math.cos(twoPi * (v * 5 - u * 2));
      const wv = v + 0.028 * Math.cos(twoPi * (u * 3 - v * 2)) + 0.014 * Math.sin(twoPi * (u * 5 + v * 3));

      const wLarge = periodicWorley(wu, wv, 8, 17);
      const wMid = periodicWorley(wu, wv, 18, 53);
      const wFine = periodicWorley(u, v, 36, 97);

      // R: crisp lacy tendrils along cell walls + delicate bubble web + pinholes
      const edgeLace = Math.max(0, 1.0 - wLarge.edge / 0.16);
      const midLace = Math.max(0, 1.0 - wMid.edge / 0.21);
      const fineLace = Math.max(0, 1.0 - wFine.edge / 0.26);
      const bubbleHoles = Math.min(1.0, Math.max(0.0, (wFine.f1 - 0.20) / 0.42));
      const lace = Math.min(
        1.0,
        Math.pow(edgeLace * 0.68 + midLace * 0.54 + fineLace * 0.45, 1.20) * (0.42 + 0.58 * bubbleHoles)
      );

      // G: fuller creamy froth for breaking wave cores
      const coreFroth = Math.min(1.0, Math.max(0.0, (1.0 - wMid.f1 * 0.88) * 0.52 + lace * 0.72));

      // B: crisp bright Voronoi caustic filaments for shallow coastal seabed light focus
      const c1 = Math.pow(Math.max(0.0, 1.0 - wLarge.edge / 0.14), 2.4);
      const c2 = Math.pow(Math.max(0.0, 1.0 - wMid.edge / 0.17), 2.8);
      const caustics = Math.min(1.0, c1 * 0.85 + c2 * 0.65);

      const idx = (y * size + x) * 4;
      data[idx] = Math.round(lace * 255);
      data[idx + 1] = Math.round(coreFroth * 255);
      data[idx + 2] = Math.round(caustics * 255);
      data[idx + 3] = 255;
    }
  }

  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return tex;
}
