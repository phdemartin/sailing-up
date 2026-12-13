import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { AnchoredBoatType, createAnchoredBoat } from './anchoredBoats';
import { getTerrainHeight } from './terrainData';

export const BALTIMORE_ORIGIN_X = 15642.0;
export const BALTIMORE_ORIGIN_Z = -4820.0;
export const BALTIMORE_ROT_Y = THREE.MathUtils.degToRad(-20);

interface PbrPair {
  map: THREE.CanvasTexture;
  normalMap: THREE.CanvasTexture;
  roughnessMap?: THREE.CanvasTexture;
}

interface TownhouseOptions {
  width: number;
  depth: number;
  height: number;
  wallColor: number;
  trimColor?: number;
  groundFloorColor?: number | null;
  stories?: number;
  dormers?: number;
  twinGableFront?: boolean;
  hasBayWindow?: boolean;
  signTex?: THREE.CanvasTexture | null;
  plinthDepth?: number;
}

interface AnimatedBoatEntry {
  node: THREE.Object3D;
  baseY: number;
  phase: number;
}

function hash2(x: number, y: number): number {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

function noise2D(x: number, y: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3.0 - 2.0 * fx);
  const uy = fy * fy * (3.0 - 2.0 * fy);

  const a = hash2(ix, iy);
  const b = hash2(ix + 1, iy);
  const c = hash2(ix, iy + 1);
  const d = hash2(ix + 1, iy + 1);

  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

function fbm(x: number, y: number, octaves = 5): number {
  let val = 0;
  let amp = 0.5;
  let freq = 1.0;
  for (let i = 0; i < octaves; i++) {
    val += amp * noise2D(x * freq, y * freq);
    freq *= 2.02;
    amp *= 0.5;
  }
  return val;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const rad = Math.min(r, w * 0.5, h * 0.5);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.arcTo(x + w, y, x + w, y + rad, rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.arcTo(x + w, y + h, x + w - rad, y + h, rad);
  ctx.lineTo(x + rad, y + h);
  ctx.arcTo(x, y + h, x, y + h - rad, rad);
  ctx.lineTo(x, y + rad);
  ctx.arcTo(x, y, x + rad, y, rad);
  ctx.closePath();
}

/**
 * Photorealistic 3D Baltimore Harbour, Dún na Séad Castle & Village (West Cork)
 * grounded directly onto the Fastnet DEM shoreline.
 */
export class BaltimoreVillage {
  public readonly root: THREE.Group;

  private readonly cosR = Math.cos(BALTIMORE_ROT_Y);
  private readonly sinR = Math.sin(BALTIMORE_ROT_Y);

  private readonly textures: THREE.Texture[] = [];
  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.Material[] = [];

  private readonly animatedBoats: AnimatedBoatEntry[] = [];
  private castleFlag: THREE.Mesh | null = null;
  private flagBaseX: Float32Array | null = null;
  private flagBaseZ: Float32Array | null = null;
  private disposed = false;
  private readonly windUniforms = {
    uWindTime: { value: 0 },
    uWindDir: { value: new THREE.Vector2(0, 1) },
    uWindSpeed: { value: 12.0 },
  };

  private pbr!: {
    rubbleStone: PbrPair;
    harbourWall: PbrPair;
    slateRoof: PbrPair;
    stucco: PbrPair;
    asphalt: PbrPair;
    timber: PbrPair;
  };
  private plinthMat!: THREE.MeshStandardMaterial;

  constructor(parent: THREE.Object3D) {
    this.root = new THREE.Group();
    this.root.name = 'BaltimoreVillageRoot';
    this.root.position.set(BALTIMORE_ORIGIN_X, 0, BALTIMORE_ORIGIN_Z);
    this.root.rotation.y = BALTIMORE_ROT_Y;

    this.generateAllPBRTextures();
    this.plinthMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        map: this.pbr.rubbleStone.map,
        normalMap: this.pbr.rubbleStone.normalMap,
        color: 0x6b7280,
        roughness: 0.9,
      })
    );

    this.buildHarbourPiersAndBasin();
    this.buildDunaseadCastleOnCrag();
    this.buildTheSquareWaterfrontRow();
    this.buildWestPierCottagesAndUpperVillage();
    this.buildStreetFurnitureAndPowerLines();
    this.buildBoatsAndParkedCars();

    parent.add(this.root);
  }

  private trackTex<T extends THREE.Texture>(t: T): T {
    this.textures.push(t);
    return t;
  }

  private trackGeo<T extends THREE.BufferGeometry>(g: T): T {
    this.geometries.push(g);
    return g;
  }

  private trackMat<T extends THREE.Material>(m: T): T {
    this.materials.push(m);
    return m;
  }

  private localToWorld(lx: number, lz: number): [number, number] {
    return [
      BALTIMORE_ORIGIN_X + lx * this.cosR + lz * this.sinR,
      BALTIMORE_ORIGIN_Z - lx * this.sinR + lz * this.cosR,
    ];
  }

  private sampleLocalTerrain(lx: number, lz: number): number {
    const [wx, wz] = this.localToWorld(lx, lz);
    return getTerrainHeight(wx, wz);
  }

  private sampleMinFootprintTerrain(lx: number, lz: number, hw: number, hd: number): number {
    let minH = this.sampleLocalTerrain(lx, lz);
    const corners: [number, number][] = [
      [lx - hw, lz - hd],
      [lx + hw, lz - hd],
      [lx - hw, lz + hd],
      [lx + hw, lz + hd],
    ];
    for (const [cx, cz] of corners) {
      const h = this.sampleLocalTerrain(cx, cz);
      if (h < minH) minH = h;
    }
    return minH;
  }

  private heightToNormalTexture(
    heightData: Float32Array,
    width: number,
    height: number,
    strength = 2.6,
    repeatX = 1,
    repeatY = 1
  ): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d')!;
    const img = ctx.createImageData(width, height);
    const data = img.data;

    for (let y = 0; y < height; y++) {
      const ym = (y - 1 + height) % height;
      const yp = (y + 1) % height;
      for (let x = 0; x < width; x++) {
        const xm = (x - 1 + width) % width;
        const xp = (x + 1) % width;

        const hL = heightData[y * width + xm];
        const hR = heightData[y * width + xp];
        const hU = heightData[ym * width + x];
        const hD = heightData[yp * width + x];

        const dx = (hL - hR) * strength;
        const dy = (hU - hD) * strength;
        const dz = 1.0;
        const inv = 1.0 / Math.sqrt(dx * dx + dy * dy + dz * dz);

        const idx = (y * width + x) * 4;
        data[idx] = Math.round((dx * inv * 0.5 + 0.5) * 255);
        data[idx + 1] = Math.round((dy * inv * 0.5 + 0.5) * 255);
        data[idx + 2] = Math.round((dz * inv * 0.5 + 0.5) * 255);
        data[idx + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(repeatX, repeatY);
    return this.trackTex(tex);
  }

  private generateAllPBRTextures(): void {
    const size = 512;

    // 1. Irish Rubble Stone Masonry (512x512)
    let rubbleStone: PbrPair;
    {
      const cAlb = document.createElement('canvas');
      const cRough = document.createElement('canvas');
      cAlb.width = cRough.width = size;
      cAlb.height = cRough.height = size;
      const ctxA = cAlb.getContext('2d')!;
      const ctxR = cRough.getContext('2d')!;
      const hMap = new Float32Array(size * size);

      ctxA.fillStyle = '#757168';
      ctxA.fillRect(0, 0, size, size);
      ctxR.fillStyle = '#e8e8e8';
      ctxR.fillRect(0, 0, size, size);

      let y = 0;
      let row = 0;
      while (y < size) {
        const rowH = 14 + Math.floor(hash2(row, 3.1) * 12);
        let x = (row % 2) * -11;
        let col = 0;
        while (x < size) {
          const stoneW = 22 + Math.floor(hash2(row * 17, col * 11) * 28);
          const pad = 1.8;
          const sx = x + pad;
          const sy = y + pad;
          const sw = stoneW - pad * 2;
          const sh = rowH - pad * 2;

          if (sw > 4 && sh > 4) {
            const baseTone = 96 + Math.floor(hash2(row * 7, col * 13) * 46);
            const warmShift = Math.floor(hash2(col * 5, row * 3) * 18);
            const lichen = hash2(row * 23, col * 29);

            let r = baseTone + warmShift;
            let g = baseTone + Math.floor(warmShift * 0.72);
            let b = baseTone - 7;

            if (lichen > 0.76) {
              r += 18;
              g += 18;
              b -= 12;
            } else if (lichen < 0.18) {
              r -= 24;
              g -= 22;
              b -= 18;
            }

            ctxA.fillStyle = `rgb(${r},${g},${b})`;
            drawRoundedRect(ctxA, sx, sy, sw, sh, 2.5);
            ctxA.fill();

            const rVal = 180 + Math.floor(hash2(col * 9, row * 19) * 55);
            ctxR.fillStyle = `rgb(${rVal},${rVal},${rVal})`;
            drawRoundedRect(ctxR, sx, sy, sw, sh, 2.5);
            ctxR.fill();
          }
          x += stoneW;
          col++;
        }
        y += rowH;
        row++;
      }

      const imgA = ctxA.getImageData(0, 0, size, size);
      for (let i = 0; i < size * size; i++) {
        const px = i % size;
        const py = Math.floor(i / size);
        const grain = (noise2D(px * 0.35, py * 0.35) - 0.5) * 28;
        const idx = i * 4;
        imgA.data[idx] = Math.min(255, Math.max(0, imgA.data[idx] + grain));
        imgA.data[idx + 1] = Math.min(255, Math.max(0, imgA.data[idx + 1] + grain));
        imgA.data[idx + 2] = Math.min(255, Math.max(0, imgA.data[idx + 2] + grain));
        hMap[i] = (imgA.data[idx] / 255) * 0.82 + noise2D(px * 0.22, py * 0.22) * 0.18;
      }
      ctxA.putImageData(imgA, 0, 0);

      const albTex = this.trackTex(new THREE.CanvasTexture(cAlb));
      albTex.colorSpace = THREE.SRGBColorSpace;
      albTex.wrapS = albTex.wrapT = THREE.RepeatWrapping;

      const roughTex = this.trackTex(new THREE.CanvasTexture(cRough));
      roughTex.wrapS = roughTex.wrapT = THREE.RepeatWrapping;

      const normTex = this.heightToNormalTexture(hMap, size, size, 3.2);
      rubbleStone = { map: albTex, normalMap: normTex, roughnessMap: roughTex };
    }

    // 2. Harbour Retaining Wall with Intertidal Seaweed Zone (512x512)
    let harbourWall: PbrPair;
    {
      const cAlb = document.createElement('canvas');
      cAlb.width = cAlb.height = size;
      const ctx = cAlb.getContext('2d')!;
      const hMap = new Float32Array(size * size);

      ctx.fillStyle = '#474c52';
      ctx.fillRect(0, 0, size, size);

      const rows = 20;
      const cols = 12;
      const rh = size / rows;
      const cw = size / cols;

      for (let r = 0; r < rows; r++) {
        const off = (r % 2) * (cw * 0.5);
        for (let c = -1; c <= cols; c++) {
          const v = 86 + Math.floor(hash2(r * 11, c * 7) * 34);
          ctx.fillStyle = `rgb(${v},${v + 2},${v + 4})`;
          ctx.fillRect(c * cw + off + 1.5, r * rh + 1.5, cw - 3, rh - 3);
        }
      }

      const img = ctx.getImageData(0, 0, size, size);
      for (let y = 0; y < size; y++) {
        const tide = Math.max(0, (y - size * 0.48) / (size * 0.52));
        for (let x = 0; x < size; x++) {
          const i = y * size + x;
          const idx = i * 4;
          const g = (noise2D(x * 0.35, y * 0.35) - 0.5) * 26;
          let r = img.data[idx] + g;
          let gr = img.data[idx + 1] + g;
          let b = img.data[idx + 2] + g;

          if (tide > 0) {
            const algae = fbm(x * 0.08, y * 0.08, 4);
            r = THREE.MathUtils.lerp(r, 38 + algae * 30, tide * 0.88);
            gr = THREE.MathUtils.lerp(gr, 48 + algae * 36, tide * 0.88);
            b = THREE.MathUtils.lerp(b, 32 + algae * 14, tide * 0.88);
          }

          img.data[idx] = Math.min(255, Math.max(0, r));
          img.data[idx + 1] = Math.min(255, Math.max(0, gr));
          img.data[idx + 2] = Math.min(255, Math.max(0, b));
          hMap[i] = img.data[idx] / 255;
        }
      }
      ctx.putImageData(img, 0, 0);

      const albTex = this.trackTex(new THREE.CanvasTexture(cAlb));
      albTex.colorSpace = THREE.SRGBColorSpace;
      albTex.wrapS = albTex.wrapT = THREE.RepeatWrapping;
      const normTex = this.heightToNormalTexture(hMap, size, size, 2.8);
      harbourWall = { map: albTex, normalMap: normTex };
    }

    // 3. Natural Irish Roof Slates (512x512)
    let slateRoof: PbrPair;
    {
      const cAlb = document.createElement('canvas');
      cAlb.width = cAlb.height = size;
      const ctx = cAlb.getContext('2d')!;
      const hMap = new Float32Array(size * size);

      const rows = 24;
      const cols = 14;
      const rh = size / rows;
      const cw = size / cols;

      for (let r = 0; r < rows; r++) {
        const off = (r % 2) * (cw * 0.5);
        for (let c = -1; c <= cols; c++) {
          const sx = c * cw + off;
          const sy = r * rh;
          const v = 38 + Math.floor(hash2(r * 9, c * 13) * 18);
          ctx.fillStyle = `rgb(${v},${v + 2},${v + 6})`;
          ctx.fillRect(sx + 1, sy + 1, cw - 2, rh - 1.5);

          ctx.fillStyle = 'rgba(148, 163, 184, 0.2)';
          ctx.fillRect(sx + 1, sy + rh - 1.5, cw - 2, 1.5);
        }
      }

      const img = ctx.getImageData(0, 0, size, size);
      for (let i = 0; i < size * size; i++) {
        const px = i % size;
        const py = Math.floor(i / size);
        const rowProg = (py % rh) / rh;
        const g = (noise2D(px * 0.5, py * 0.5) - 0.5) * 14;
        const idx = i * 4;
        img.data[idx] = Math.min(255, Math.max(0, img.data[idx] + g));
        img.data[idx + 1] = Math.min(255, Math.max(0, img.data[idx + 1] + g));
        img.data[idx + 2] = Math.min(255, Math.max(0, img.data[idx + 2] + g));
        hMap[i] = (1.0 - rowProg) * 0.72 + (img.data[idx] / 255) * 0.28;
      }
      ctx.putImageData(img, 0, 0);

      const albTex = this.trackTex(new THREE.CanvasTexture(cAlb));
      albTex.colorSpace = THREE.SRGBColorSpace;
      albTex.wrapS = albTex.wrapT = THREE.RepeatWrapping;
      albTex.repeat.set(3, 3);
      const normTex = this.heightToNormalTexture(hMap, size, size, 2.6, 3, 3);
      slateRoof = { map: albTex, normalMap: normTex };
    }

    // 4. Painted Lime Render / Stucco (512x512)
    let stucco: PbrPair;
    {
      const cAlb = document.createElement('canvas');
      cAlb.width = cAlb.height = size;
      const ctx = cAlb.getContext('2d')!;
      const img = ctx.createImageData(size, size);
      const hMap = new Float32Array(size * size);

      for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
          const idx = (y * size + x) * 4;
          const n1 = fbm(x * 0.045, y * 0.045, 4);
          const n2 = noise2D(x * 0.45, y * 0.45);
          const base = 236 + (n1 - 0.5) * 22 + (n2 - 0.5) * 12;
          img.data[idx] = Math.min(255, Math.max(185, base));
          img.data[idx + 1] = Math.min(255, Math.max(185, base - 2));
          img.data[idx + 2] = Math.min(255, Math.max(180, base - 4));
          img.data[idx + 3] = 255;
          hMap[y * size + x] = n1 * 0.6 + n2 * 0.4;
        }
      }
      ctx.putImageData(img, 0, 0);

      const albTex = this.trackTex(new THREE.CanvasTexture(cAlb));
      albTex.colorSpace = THREE.SRGBColorSpace;
      albTex.wrapS = albTex.wrapT = THREE.RepeatWrapping;
      const normTex = this.heightToNormalTexture(hMap, size, size, 1.3);
      stucco = { map: albTex, normalMap: normTex };
    }

    // 5. Weathered Harbour Asphalt & Concrete Apron (512x512)
    let asphalt: PbrPair;
    {
      const cAlb = document.createElement('canvas');
      cAlb.width = cAlb.height = size;
      const ctx = cAlb.getContext('2d')!;
      const img = ctx.createImageData(size, size);
      const hMap = new Float32Array(size * size);

      for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
          const idx = (y * size + x) * 4;
          const patch = fbm(x * 0.03, y * 0.03, 4);
          const grit = noise2D(x * 0.6, y * 0.6);
          const v = 86 + (patch - 0.5) * 32 + (grit - 0.5) * 24;
          img.data[idx] = Math.min(255, Math.max(45, v));
          img.data[idx + 1] = Math.min(255, Math.max(45, v + 1));
          img.data[idx + 2] = Math.min(255, Math.max(45, v + 3));
          img.data[idx + 3] = 255;
          hMap[y * size + x] = grit * 0.7 + patch * 0.3;
        }
      }
      ctx.putImageData(img, 0, 0);

      const albTex = this.trackTex(new THREE.CanvasTexture(cAlb));
      albTex.colorSpace = THREE.SRGBColorSpace;
      albTex.wrapS = albTex.wrapT = THREE.RepeatWrapping;
      albTex.repeat.set(8, 8);
      const normTex = this.heightToNormalTexture(hMap, size, size, 1.8, 8, 8);
      asphalt = { map: albTex, normalMap: normTex };
    }

    // 6. Weathered Timber Pilings & Marina Pontoons (512x512)
    let timber: PbrPair;
    {
      const cAlb = document.createElement('canvas');
      cAlb.width = cAlb.height = size;
      const ctx = cAlb.getContext('2d')!;
      const hMap = new Float32Array(size * size);

      const planks = 14;
      const pw = size / planks;
      for (let p = 0; p < planks; p++) {
        const shade = 92 + Math.floor(hash2(p, 5) * 34);
        ctx.fillStyle = `rgb(${shade + 16},${shade + 4},${shade - 14})`;
        ctx.fillRect(p * pw + 1, 0, pw - 2, size);
      }
      const img = ctx.getImageData(0, 0, size, size);
      for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
          const i = y * size + x;
          const idx = i * 4;
          const grain = Math.sin(x * 1.3 + noise2D(x * 0.08, y * 0.02) * 5) * 11;
          img.data[idx] = Math.min(255, Math.max(0, img.data[idx] + grain));
          img.data[idx + 1] = Math.min(255, Math.max(0, img.data[idx + 1] + grain * 0.9));
          img.data[idx + 2] = Math.min(255, Math.max(0, img.data[idx + 2] + grain * 0.7));
          hMap[i] = img.data[idx] / 255;
        }
      }
      ctx.putImageData(img, 0, 0);

      const albTex = this.trackTex(new THREE.CanvasTexture(cAlb));
      albTex.colorSpace = THREE.SRGBColorSpace;
      albTex.wrapS = albTex.wrapT = THREE.RepeatWrapping;
      const normTex = this.heightToNormalTexture(hMap, size, size, 2.2);
      timber = { map: albTex, normalMap: normTex };
    }

    this.pbr = { rubbleStone, harbourWall, slateRoof, stucco, asphalt, timber };
  }

  private createFacadeSignTexture(
    text: string,
    bgColor: string,
    textColor: string,
    borderColor: string | null = null
  ): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 96;
    const ctx = canvas.getContext('2d')!;

    ctx.fillStyle = bgColor;
    ctx.fillRect(0, 0, 512, 96);

    if (borderColor) {
      ctx.strokeStyle = borderColor;
      ctx.lineWidth = 5;
      ctx.strokeRect(6, 6, 500, 84);
    }

    ctx.fillStyle = textColor;
    ctx.font = 'bold 42px Georgia, serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, 256, 50);

    const tex = this.trackTex(new THREE.CanvasTexture(canvas));
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  private buildHarbourPiersAndBasin(): void {
    const harbourGroup = new THREE.Group();

    const wallMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        map: this.pbr.harbourWall.map,
        normalMap: this.pbr.harbourWall.normalMap,
        roughness: 0.85,
      })
    );
    const asphaltMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        map: this.pbr.asphalt.map,
        normalMap: this.pbr.asphalt.normalMap,
        roughness: 0.86,
      })
    );
    const concreteMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xa8a29e,
        roughness: 0.82,
      })
    );
    const timberMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        map: this.pbr.timber.map,
        normalMap: this.pbr.timber.normalMap,
        roughness: 0.86,
      })
    );
    const whitePaintMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.55 })
    );
    const bluePhoneMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: 0x0284c7, roughness: 0.45 })
    );

    // A. WEST PIER (Main North-West Quay extending Southeast into the harbour)
    // Stone seawall foundations extend down to Y = -9.5m for true underwater refraction visibility
    const westPierBody = new THREE.Group();

    const wpStone = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(74, 12.0, 24)), wallMat);
    wpStone.position.set(0, -3.5, 0);
    wpStone.castShadow = true;
    wpStone.receiveShadow = true;
    westPierBody.add(wpStone);

    const wpDeck = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(73.6, 0.25, 23.6)), asphaltMat);
    wpDeck.position.set(0, 2.52, 0);
    wpDeck.receiveShadow = true;
    westPierBody.add(wpDeck);

    const wpLawn = new THREE.Mesh(
      this.trackGeo(new THREE.BoxGeometry(34, 0.28, 8.2)),
      this.trackMat(new THREE.MeshStandardMaterial({ color: 0x457838, roughness: 0.9 }))
    );
    wpLawn.position.set(-14, 2.55, -7.2);
    wpLawn.receiveShadow = true;
    westPierBody.add(wpLawn);

    const westSlipway = new THREE.Mesh(
      this.trackGeo(new THREE.BoxGeometry(11, 3.2, 16)),
      concreteMat
    );
    westSlipway.position.set(-41, -0.3, 3);
    westSlipway.rotation.x = 0.22;
    westSlipway.receiveShadow = true;
    westPierBody.add(westSlipway);

    westPierBody.position.set(-56, 0, 12);
    westPierBody.rotation.y = -0.34;
    harbourGroup.add(westPierBody);

    // B. INNER BOAT BASIN & TIMBER-FENDERED SEAWALL
    const innerQuayWall = new THREE.Mesh(
      this.trackGeo(new THREE.BoxGeometry(76, 12.0, 14)),
      wallMat
    );
    innerQuayWall.position.set(-2, -3.6, -10.5);
    innerQuayWall.receiveShadow = true;
    innerQuayWall.castShadow = true;
    harbourGroup.add(innerQuayWall);

    const innerQuayDeck = new THREE.Mesh(
      this.trackGeo(new THREE.BoxGeometry(76, 0.22, 14)),
      asphaltMat
    );
    innerQuayDeck.position.set(-2, 2.42, -10.5);
    innerQuayDeck.receiveShadow = true;
    harbourGroup.add(innerQuayDeck);

    // Level paved apron beneath The Square waterfront row (Z = -16.5..-30.5)
    const squareTerraceBase = new THREE.Mesh(
      this.trackGeo(new THREE.BoxGeometry(102, 8.0, 14)),
      wallMat
    );
    squareTerraceBase.position.set(10, -1.55, -23.5);
    squareTerraceBase.receiveShadow = true;
    harbourGroup.add(squareTerraceBase);

    const squareTerraceDeck = new THREE.Mesh(
      this.trackGeo(new THREE.BoxGeometry(102, 0.22, 14)),
      asphaltMat
    );
    squareTerraceDeck.position.set(10, 2.46, -23.5);
    squareTerraceDeck.receiveShadow = true;
    harbourGroup.add(squareTerraceDeck);

    // Close-set vertical weathered timber fender pilings (InstancedMesh) & capping beam
    const capBeam = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(48, 0.38, 0.42)), timberMat);
    capBeam.position.set(-12, 2.65, -3.55);
    capBeam.castShadow = true;
    harbourGroup.add(capBeam);

    const pileCoords: number[] = [];
    for (let px = -35; px <= 11; px += 0.55) {
      pileCoords.push(px);
    }
    const pileGeo = this.trackGeo(new THREE.CylinderGeometry(0.18, 0.2, 6.8, 8));
    const pileInst = new THREE.InstancedMesh(pileGeo, timberMat, pileCoords.length);
    const dummy = new THREE.Object3D();
    pileCoords.forEach((px, i) => {
      const topH = 2.75 + (hash2(px, 3) - 0.5) * 0.25;
      dummy.position.set(px, topH - 3.4, -3.45);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      pileInst.setMatrixAt(i, dummy.matrix);
    });
    pileInst.instanceMatrix.needsUpdate = true;
    harbourGroup.add(pileInst);

    // Sloped concrete harbour boat ramp descending along the inner basin wall
    const innerRamp = new THREE.Mesh(
      this.trackGeo(new THREE.BoxGeometry(18, 1.4, 5.2)),
      concreteMat
    );
    innerRamp.position.set(20, 0.75, -3.2);
    innerRamp.rotation.z = -0.14;
    innerRamp.receiveShadow = true;
    harbourGroup.add(innerRamp);

    // Low white single-storey harbour shed on the lower pier
    const shedGroup = new THREE.Group();
    const shedBody = new THREE.Mesh(
      this.trackGeo(new THREE.BoxGeometry(10.5, 2.6, 5.8)),
      this.trackMat(
        new THREE.MeshStandardMaterial({ color: 0xf8fafc, map: this.pbr.stucco.map, roughness: 0.72 })
      )
    );
    shedBody.position.y = 1.3;
    shedBody.castShadow = true;
    shedBody.receiveShadow = true;
    shedGroup.add(shedBody);

    const shedRoof = new THREE.Mesh(
      this.trackGeo(new THREE.BoxGeometry(10.9, 0.22, 6.2)),
      this.trackMat(new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.55, metalness: 0.35 }))
    );
    shedRoof.position.y = 2.68;
    shedRoof.rotation.x = 0.06;
    shedRoof.castShadow = true;
    shedGroup.add(shedRoof);

    const shedWin = new THREE.Mesh(
      this.trackGeo(new THREE.BoxGeometry(1.4, 1.0, 0.12)),
      this.trackMat(new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.2, metalness: 0.8 }))
    );
    shedWin.position.set(-2.5, 1.45, 2.92);
    shedGroup.add(shedWin);

    shedGroup.position.set(-24, 2.45, -7.2);
    harbourGroup.add(shedGroup);

    // C. UPPER RETAINING WALL WITH WHITE BOLLARDS (Instanced) & BLUE TELEPHONE BOOTH
    const squareRetainingWall = new THREE.Mesh(
      this.trackGeo(new THREE.BoxGeometry(82, 2.3, 1.4)),
      wallMat
    );
    squareRetainingWall.position.set(4, 3.0, -15.2);
    squareRetainingWall.castShadow = true;
    squareRetainingWall.receiveShadow = true;
    harbourGroup.add(squareRetainingWall);

    const bollardXs: number[] = [];
    for (let bx = -10; bx <= 26; bx += 3.2) {
      bollardXs.push(bx);
    }
    const bollardGeo = this.trackGeo(new THREE.CylinderGeometry(0.18, 0.22, 0.72, 10));
    const bollardInst = new THREE.InstancedMesh(bollardGeo, whitePaintMat, bollardXs.length);
    bollardXs.forEach((bx, i) => {
      dummy.position.set(bx, 4.45, -14.8);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      bollardInst.setMatrixAt(i, dummy.matrix);
    });
    bollardInst.instanceMatrix.needsUpdate = true;
    harbourGroup.add(bollardInst);

    const phoneBooth = new THREE.Group();
    const pbFrame = new THREE.Mesh(
      this.trackGeo(new THREE.BoxGeometry(1.05, 2.35, 1.05)),
      bluePhoneMat
    );
    pbFrame.position.y = 1.18;
    pbFrame.castShadow = true;
    phoneBooth.add(pbFrame);
    const pbGlass = new THREE.Mesh(
      this.trackGeo(new THREE.BoxGeometry(1.08, 1.45, 0.82)),
      this.trackMat(new THREE.MeshStandardMaterial({ color: 0xbae6fd, roughness: 0.15, metalness: 0.7 }))
    );
    pbGlass.position.y = 1.3;
    phoneBooth.add(pbGlass);
    phoneBooth.position.set(27.5, 3.85, -14.8);
    harbourGroup.add(phoneBooth);

    // D. EAST PIER & FLOATING WOODEN MARINA PONTOONS
    const eastPierGroup = new THREE.Group();
    const epStone = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(44, 12.0, 9.5)), wallMat);
    epStone.position.set(0, -3.5, 0);
    epStone.castShadow = true;
    epStone.receiveShadow = true;
    eastPierGroup.add(epStone);

    const epDeck = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(43.6, 0.24, 9.1)), concreteMat);
    epDeck.position.set(0, 2.52, 0);
    epDeck.receiveShadow = true;
    eastPierGroup.add(epDeck);

    eastPierGroup.position.set(42, 0, 12);
    eastPierGroup.rotation.y = 0.78;
    harbourGroup.add(eastPierGroup);

    // East Shoreline Car Park & Quay (stone seawall below, asphalt surface above)
    const eastShoreStone = new THREE.Mesh(
      this.trackGeo(new THREE.BoxGeometry(58, 12.0, 16)),
      wallMat
    );
    eastShoreStone.position.set(82, -3.55, -2);
    eastShoreStone.receiveShadow = true;
    harbourGroup.add(eastShoreStone);

    const eastShoreDeck = new THREE.Mesh(
      this.trackGeo(new THREE.BoxGeometry(58, 0.24, 16)),
      asphaltMat
    );
    eastShoreDeck.position.set(82, 2.48, -2);
    eastShoreDeck.receiveShadow = true;
    harbourGroup.add(eastShoreDeck);

    // Floating Wooden Marina Pontoons extending off East Pier
    const mainPontoon = new THREE.Mesh(
      this.trackGeo(new THREE.BoxGeometry(34, 0.38, 2.0)),
      timberMat
    );
    mainPontoon.position.set(66, 0.2, 16);
    mainPontoon.castShadow = true;
    harbourGroup.add(mainPontoon);

    const fingerGeo = this.trackGeo(new THREE.BoxGeometry(0.85, 0.34, 6.2));
    for (let fx = 52; fx <= 80; fx += 5.5) {
      const finger = new THREE.Mesh(fingerGeo, timberMat);
      finger.position.set(fx, 0.18, 19.2);
      harbourGroup.add(finger);
    }

    const marinaGangway = new THREE.Mesh(
      this.trackGeo(new THREE.BoxGeometry(1.4, 0.24, 11)),
      timberMat
    );
    marinaGangway.position.set(58, 1.35, 10.5);
    marinaGangway.rotation.x = -0.22;
    harbourGroup.add(marinaGangway);

    this.root.add(harbourGroup);
  }

  private buildDunaseadCastleOnCrag(): void {
    const cx = -50;
    const cz = -20;
    const demY = this.sampleLocalTerrain(cx, cz);
    const cragTopY = Math.max(8.2, demY + 5.2);
    const cragBottomY = Math.min(-0.5, demY - 2.0);
    const cragH = cragTopY - cragBottomY;

    const rubbleMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        map: this.pbr.rubbleStone.map,
        normalMap: this.pbr.rubbleStone.normalMap,
        roughnessMap: this.pbr.rubbleStone.roughnessMap,
        roughness: 0.88,
        metalness: 0.03,
      })
    );
    const slateMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        map: this.pbr.slateRoof.map,
        normalMap: this.pbr.slateRoof.normalMap,
        roughness: 0.66,
        metalness: 0.08,
      })
    );
    const trimStoneMat = this.trackMat(new THREE.MeshStandardMaterial({ color: 0x9ca3af, roughness: 0.8 }));
    const darkGlassMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.2, metalness: 0.85 })
    );
    const cragRockMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        map: this.pbr.rubbleStone.map,
        normalMap: this.pbr.rubbleStone.normalMap,
        color: 0x57534e,
        roughness: 0.92,
      })
    );
    const cragTurfMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: 0x3f6e34, roughness: 0.9 })
    );

    // Sculpted rocky granite crag outcrop rising directly out of the Fastnet DEM
    const cragGroup = new THREE.Group();
    const cragGeo = this.trackGeo(new THREE.CylinderGeometry(10.5, 16.5, cragH, 14, 4));
    const cPos = cragGeo.attributes.position;
    for (let i = 0; i < cPos.count; i++) {
      const vx = cPos.getX(i);
      const vy = cPos.getY(i);
      const vz = cPos.getZ(i);
      const topNorm = (vy + cragH * 0.5) / cragH;
      if (topNorm < 0.95) {
        const jag = (fbm(vx * 0.19 + 4.2, vz * 0.19 - 2.1, 3) - 0.45) * 3.2;
        cPos.setX(i, vx * (1.0 + jag * 0.08));
        cPos.setZ(i, vz * (1.0 + jag * 0.08));
      }
    }
    cragGeo.computeVertexNormals();
    const cragMesh = new THREE.Mesh(cragGeo, cragRockMat);
    cragMesh.position.set(cx, cragBottomY + cragH * 0.5, cz);
    cragMesh.castShadow = true;
    cragMesh.receiveShadow = true;
    cragGroup.add(cragMesh);

    const cragTurfCap = new THREE.Mesh(
      this.trackGeo(new THREE.CylinderGeometry(10.2, 11.4, 0.75, 14)),
      cragTurfMat
    );
    cragTurfCap.position.set(cx, cragTopY - 0.15, cz);
    cragTurfCap.receiveShadow = true;
    cragGroup.add(cragTurfCap);
    this.root.add(cragGroup);

    // Castle Keep & Bartizan
    const castleGroup = new THREE.Group();
    const keepW = 9.5;
    const keepD = 12.5;
    const wallH = 11.8;

    const mainBody = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(keepW, wallH, keepD)), rubbleMat);
    mainBody.position.set(0, wallH * 0.5, 0);
    mainBody.castShadow = true;
    mainBody.receiveShadow = true;
    castleGroup.add(mainBody);

    const gableH = 4.6;
    const hw = keepW * 0.5;
    const hd = keepD * 0.5;

    const stoneGableVerts = new Float32Array([
      -hw, wallH, hd, hw, wallH, hd, 0, wallH + gableH, hd,
      hw, wallH, -hd, -hw, wallH, -hd, 0, wallH + gableH, -hd,
    ]);
    const stoneGableGeo = this.trackGeo(new THREE.BufferGeometry());
    stoneGableGeo.setAttribute('position', new THREE.BufferAttribute(stoneGableVerts, 3));
    stoneGableGeo.computeVertexNormals();
    const stoneGables = new THREE.Mesh(stoneGableGeo, rubbleMat);
    stoneGables.castShadow = true;
    castleGroup.add(stoneGables);

    const roofSlopeVerts = new Float32Array([
      -hw - 0.15, wallH, -hd - 0.15, -hw - 0.15, wallH, hd + 0.15, 0, wallH + gableH + 0.05, hd + 0.15,
      -hw - 0.15, wallH, -hd - 0.15, 0, wallH + gableH + 0.05, hd + 0.15, 0, wallH + gableH + 0.05, -hd - 0.15,
      hw + 0.15, wallH, hd + 0.15, hw + 0.15, wallH, -hd - 0.15, 0, wallH + gableH + 0.05, -hd - 0.15,
      hw + 0.15, wallH, hd + 0.15, 0, wallH + gableH + 0.05, -hd - 0.15, 0, wallH + gableH + 0.05, hd + 0.15,
    ]);
    const roofSlopeGeo = this.trackGeo(new THREE.BufferGeometry());
    roofSlopeGeo.setAttribute('position', new THREE.BufferAttribute(roofSlopeVerts, 3));
    roofSlopeGeo.computeVertexNormals();
    const pitchedRoof = new THREE.Mesh(roofSlopeGeo, slateMat);
    pitchedRoof.castShadow = true;
    castleGroup.add(pitchedRoof);

    const bartizan = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(2.3, 2.8, 2.3)), rubbleMat);
    bartizan.position.set(-hw + 0.35, wallH - 0.3, hd - 0.35);
    bartizan.castShadow = true;
    castleGroup.add(bartizan);

    const corbel = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(1.9, 0.8, 1.9)), trimStoneMat);
    corbel.position.set(-hw + 0.35, wallH - 1.9, hd - 0.35);
    castleGroup.add(corbel);

    const pole = new THREE.Mesh(
      this.trackGeo(new THREE.CylinderGeometry(0.05, 0.07, 3.6, 8)),
      this.trackMat(new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.4 }))
    );
    pole.position.set(-hw + 0.35, wallH + 2.6, hd - 0.35);
    castleGroup.add(pole);

    const flagGeo = this.trackGeo(new THREE.PlaneGeometry(1.65, 0.95, 8, 4));
    this.castleFlag = new THREE.Mesh(
      flagGeo,
      this.trackMat(
        new THREE.MeshStandardMaterial({ color: 0x15803d, roughness: 0.6, side: THREE.DoubleSide })
      )
    );
    this.castleFlag.position.set(-hw + 1.18, wallH + 3.85, hd - 0.35);
    const fPos = flagGeo.attributes.position;
    this.flagBaseX = new Float32Array(fPos.count);
    this.flagBaseZ = new Float32Array(fPos.count);
    for (let i = 0; i < fPos.count; i++) {
      this.flagBaseX[i] = fPos.getX(i);
      this.flagBaseZ[i] = fPos.getZ(i);
    }
    castleGroup.add(this.castleFlag);

    const chimney = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(1.45, 3.8, 1.35)), rubbleMat);
    chimney.position.set(hw - 1.2, wallH + gableH - 0.4, -hd + 0.8);
    chimney.castShadow = true;
    castleGroup.add(chimney);

    const chimneyCap = new THREE.Mesh(
      this.trackGeo(new THREE.BoxGeometry(1.68, 0.26, 1.58)),
      trimStoneMat
    );
    chimneyCap.position.set(hw - 1.2, wallH + gableH + 1.55, -hd + 0.8);
    castleGroup.add(chimneyCap);

    const frontWins = [
      { x: 0.4, y: 4.5, w: 0.95, h: 1.35 },
      { x: 0.4, y: 8.6, w: 0.95, h: 1.55 },
      { x: 0.4, y: 12.6, w: 0.48, h: 1.15 },
      { x: -2.4, y: 8.2, w: 0.85, h: 1.35 },
    ];
    frontWins.forEach((w) => {
      const frame = new THREE.Mesh(
        this.trackGeo(new THREE.BoxGeometry(w.w + 0.25, w.h + 0.25, 0.22)),
        trimStoneMat
      );
      frame.position.set(w.x, w.y, hd + 0.04);
      castleGroup.add(frame);

      const pane = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(w.w, w.h, 0.26)), darkGlassMat);
      pane.position.set(w.x, w.y, hd + 0.06);
      castleGroup.add(pane);
    });

    const sideWinGeo = this.trackGeo(new THREE.BoxGeometry(0.24, 1.3, 0.85));
    [-2.5, 2.2].forEach((wz) => {
      [5.2, 9.0].forEach((wy) => {
        const wLeft = new THREE.Mesh(sideWinGeo, darkGlassMat);
        wLeft.position.set(-hw - 0.04, wy, wz);
        castleGroup.add(wLeft);

        const wRight = new THREE.Mesh(sideWinGeo, darkGlassMat);
        wRight.position.set(hw + 0.04, wy, wz);
        castleGroup.add(wRight);
      });
    });

    const timberBalcony = new THREE.Mesh(
      this.trackGeo(new THREE.BoxGeometry(1.4, 0.25, 2.6)),
      this.trackMat(new THREE.MeshStandardMaterial({ map: this.pbr.timber.map, roughness: 0.85 }))
    );
    timberBalcony.position.set(hw + 0.65, 5.2, 1.5);
    castleGroup.add(timberBalcony);

    const bawnWall = new THREE.Mesh(
      this.trackGeo(new THREE.BoxGeometry(11.5, 5.8, 1.1)),
      rubbleMat
    );
    bawnWall.position.set(hw + 5.4, 0.6, 2.2);
    bawnWall.rotation.y = -0.18;
    bawnWall.castShadow = true;
    bawnWall.receiveShadow = true;
    castleGroup.add(bawnWall);

    castleGroup.position.set(cx, cragTopY - 0.15, cz);
    castleGroup.rotation.y = 0.26;
    this.root.add(castleGroup);

    // White 2-storey house tucked directly below/beside the Castle on the right
    const castleSideHouse = this.createIrishTownhouse({
      width: 7.4,
      depth: 6.2,
      height: 5.8,
      wallColor: 0xf8fafc,
      stories: 2,
      dormers: 0,
      plinthDepth: 3.5,
    });
    const shY = Math.max(2.55, this.sampleLocalTerrain(-39.5, -21));
    castleSideHouse.position.set(-39.5, shY - 0.15, -21);
    castleSideHouse.rotation.y = 0.08;
    this.root.add(castleSideHouse);
  }

  private createIrishTownhouse(opts: TownhouseOptions): THREE.Group {
    const {
      width,
      depth,
      height,
      wallColor,
      trimColor = 0xffffff,
      groundFloorColor = null,
      stories = 2,
      dormers = 0,
      twinGableFront = false,
      hasBayWindow = false,
      signTex = null,
      plinthDepth = 3.2,
    } = opts;

    const group = new THREE.Group();

    const wallMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: wallColor,
        map: this.pbr.stucco.map,
        normalMap: this.pbr.stucco.normalMap,
        normalScale: new THREE.Vector2(0.3, 0.3),
        roughness: 0.78,
      })
    );
    const slateMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        map: this.pbr.slateRoof.map,
        normalMap: this.pbr.slateRoof.normalMap,
        roughness: 0.65,
        metalness: 0.08,
      })
    );
    const trimMat = this.trackMat(new THREE.MeshStandardMaterial({ color: trimColor, roughness: 0.5 }));
    const glassMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: 0x162232, roughness: 0.16, metalness: 0.85 })
    );

    if (plinthDepth > 0) {
      const plinth = new THREE.Mesh(
        this.trackGeo(new THREE.BoxGeometry(width + 0.12, plinthDepth, depth + 0.12)),
        this.plinthMat
      );
      plinth.position.y = -plinthDepth * 0.5 + 0.05;
      plinth.receiveShadow = true;
      group.add(plinth);
    }

    const body = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(width, height, depth)), wallMat);
    body.position.y = height * 0.5;
    body.castShadow = true;
    body.receiveShadow = true;
    group.add(body);

    if (groundFloorColor !== null) {
      const gfMat = this.trackMat(
        new THREE.MeshStandardMaterial({ color: groundFloorColor, roughness: 0.62 })
      );
      const gfBand = new THREE.Mesh(
        this.trackGeo(new THREE.BoxGeometry(width + 0.08, height * 0.44, depth + 0.08)),
        gfMat
      );
      gfBand.position.y = height * 0.22;
      group.add(gfBand);
    }

    const hw = (width + 0.28) * 0.5;
    const hd = (depth + 0.28) * 0.5;
    const roofH = depth * 0.38;

    if (twinGableFront) {
      const qw = width * 0.25;
      [-1, 1].forEach((side) => {
        const gx = side * qw;
        const gH = 2.6;
        const gVerts = new Float32Array([
          gx - qw, height, hd, gx + qw, height, hd, gx, height + gH, hd,
          gx + qw, height, -hd, gx - qw, height, -hd, gx, height + gH, -hd,
          gx - qw, height, -hd, gx - qw, height, hd, gx, height + gH, hd,
          gx - qw, height, -hd, gx, height + gH, hd, gx, height + gH, -hd,
          gx + qw, height, hd, gx + qw, height, -hd, gx, height + gH, -hd,
          gx + qw, height, hd, gx, height + gH, -hd, gx, height + gH, hd,
        ]);
        const gGeo = this.trackGeo(new THREE.BufferGeometry());
        gGeo.setAttribute('position', new THREE.BufferAttribute(gVerts, 3));
        gGeo.computeVertexNormals();
        const gMesh = new THREE.Mesh(gGeo, wallMat);
        gMesh.castShadow = true;
        group.add(gMesh);

        const slopeLen = Math.hypot(qw, gH) + 0.2;
        const ang = Math.atan2(gH, qw);
        const trimGeo = this.trackGeo(new THREE.BoxGeometry(slopeLen, 0.22, 0.25));
        const leftTrim = new THREE.Mesh(trimGeo, trimMat);
        leftTrim.position.set(gx - qw * 0.5, height + gH * 0.5 + 0.06, hd + 0.06);
        leftTrim.rotation.z = ang;
        group.add(leftTrim);

        const rightTrim = new THREE.Mesh(trimGeo, trimMat);
        rightTrim.position.set(gx + qw * 0.5, height + gH * 0.5 + 0.06, hd + 0.06);
        rightTrim.rotation.z = -ang;
        group.add(rightTrim);

        const attWin = new THREE.Mesh(
          this.trackGeo(new THREE.BoxGeometry(0.75, 0.95, 0.16)),
          glassMat
        );
        attWin.position.set(gx, height + 1.0, hd + 0.04);
        group.add(attWin);
      });
    } else {
      const rVerts = new Float32Array([
        -hw, height, hd, hw, height, hd, hw, height + roofH, 0,
        -hw, height, hd, hw, height + roofH, 0, -hw, height + roofH, 0,
        hw, height, -hd, -hw, height, -hd, -hw, height + roofH, 0,
        hw, height, -hd, -hw, height + roofH, 0, hw, height + roofH, 0,
        -hw, height, -hd, -hw, height, hd, -hw, height + roofH, 0,
        hw, height, hd, hw, height, -hd, hw, height + roofH, 0,
      ]);
      const rGeo = this.trackGeo(new THREE.BufferGeometry());
      rGeo.setAttribute('position', new THREE.BufferAttribute(rVerts, 3));
      rGeo.computeVertexNormals();
      const roof = new THREE.Mesh(rGeo, slateMat);
      roof.castShadow = true;
      roof.receiveShadow = true;
      group.add(roof);

      const chim = new THREE.Mesh(
        this.trackGeo(new THREE.BoxGeometry(0.95, roofH + 1.35, 0.85)),
        wallMat
      );
      chim.position.set(hw - 0.8, height + roofH * 0.65, 0);
      chim.castShadow = true;
      group.add(chim);

      if (dormers > 0) {
        for (let d = 0; d < dormers; d++) {
          const dx = -width * 0.32 + (d / Math.max(1, dormers - 1)) * (width * 0.64);
          const dy = height + roofH * 0.38;
          const dz = hd * 0.56;

          const dormerBox = new THREE.Mesh(
            this.trackGeo(new THREE.BoxGeometry(1.15, 1.25, 1.3)),
            trimMat
          );
          dormerBox.position.set(dx, dy, dz);
          dormerBox.castShadow = true;
          group.add(dormerBox);

          const dormerGlass = new THREE.Mesh(
            this.trackGeo(new THREE.BoxGeometry(0.82, 0.92, 0.14)),
            glassMat
          );
          dormerGlass.position.set(dx, dy, dz + 0.62);
          group.add(dormerGlass);

          const dCap = new THREE.Mesh(
            this.trackGeo(new THREE.ConeGeometry(0.92, 0.72, 4)),
            slateMat
          );
          dCap.position.set(dx, dy + 0.96, dz);
          dCap.rotation.y = Math.PI * 0.25;
          group.add(dCap);
        }
      }
    }

    const frontZ = depth * 0.5 + 0.03;
    const cols = Math.max(2, Math.floor(width / 2.4));
    const doorFrameGeo = this.trackGeo(new THREE.BoxGeometry(1.25, 2.15, 0.14));
    const doorLeafGeo = this.trackGeo(new THREE.BoxGeometry(0.98, 1.98, 0.16));
    const doorLeafMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: 0x3b2314, roughness: 0.55 })
    );
    const wFrameGeo = this.trackGeo(new THREE.BoxGeometry(0.92, 1.32, 0.12));
    const wGlassGeo = this.trackGeo(new THREE.BoxGeometry(0.74, 1.12, 0.14));

    for (let r = 0; r < stories; r++) {
      const wy = (r + 0.55) * (height / stories);
      for (let c = 0; c < cols; c++) {
        const wx = -width * 0.36 + (c / Math.max(1, cols - 1)) * (width * 0.72);
        if (hasBayWindow && r === 1 && Math.abs(wx) < width * 0.22) continue;

        if (r === 0 && c === Math.floor(cols / 2)) {
          const doorFrame = new THREE.Mesh(doorFrameGeo, trimMat);
          doorFrame.position.set(wx, 1.08, frontZ);
          group.add(doorFrame);

          const doorLeaf = new THREE.Mesh(doorLeafGeo, doorLeafMat);
          doorLeaf.position.set(wx, 1.0, frontZ + 0.01);
          group.add(doorLeaf);
        } else {
          const wFrame = new THREE.Mesh(wFrameGeo, trimMat);
          wFrame.position.set(wx, wy, frontZ);
          group.add(wFrame);

          const wGlass = new THREE.Mesh(wGlassGeo, glassMat);
          wGlass.position.set(wx, wy, frontZ + 0.01);
          group.add(wGlass);
        }
      }
    }

    if (hasBayWindow) {
      const bayGroup = new THREE.Group();
      const bayFrameMat = this.trackMat(
        new THREE.MeshStandardMaterial({ color: 0x1e3a8a, roughness: 0.4, metalness: 0.35 })
      );
      const bayGlassMat = this.trackMat(
        new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.12, metalness: 0.9 })
      );
      const bayFrame = new THREE.Mesh(
        this.trackGeo(new THREE.BoxGeometry(4.2, 1.85, 1.15)),
        bayFrameMat
      );
      bayFrame.castShadow = true;
      bayGroup.add(bayFrame);

      const bayGlass = new THREE.Mesh(
        this.trackGeo(new THREE.BoxGeometry(3.9, 1.5, 1.2)),
        bayGlassMat
      );
      bayGroup.add(bayGlass);

      bayGroup.position.set(0, height * 0.74, frontZ + 0.48);
      group.add(bayGroup);
    }

    if (signTex) {
      const signMat = this.trackMat(new THREE.MeshStandardMaterial({ map: signTex, roughness: 0.42 }));
      const signBoard = new THREE.Mesh(
        this.trackGeo(new THREE.BoxGeometry(width * 0.88, 0.58, 0.16)),
        signMat
      );
      signBoard.position.set(0, height * 0.44, frontZ + 0.06);
      group.add(signBoard);
    }

    return group;
  }

  private buildTheSquareWaterfrontRow(): void {
    const squareGroup = new THREE.Group();

    const gogginSign = this.createFacadeSignTexture('W. GOGGIN', '#7f1d1d', '#facc15');
    const jolieSign = this.createFacadeSignTexture('La Jolie Brise', '#0d9488', '#ffffff');
    const waterfrontSign = this.createFacadeSignTexture('THE WATERFRONT', '#1e3a8a', '#ffffff');

    const buildings = [
      {
        x: -31.5,
        z: -22.2,
        w: 6.4,
        d: 6.6,
        h: 5.8,
        color: 0xf8fafc,
        trim: 0xffffff,
        gf: null as number | null,
        stories: 2,
        dormers: 0,
        twinGable: false,
        bay: false,
        sign: null as THREE.CanvasTexture | null,
      },
      {
        x: -24.2,
        z: -22.0,
        w: 7.8,
        d: 7.0,
        h: 6.2,
        color: 0x991b1b,
        trim: 0xffffff,
        gf: 0x7f1d1d,
        stories: 2,
        dormers: 0,
        twinGable: false,
        bay: false,
        sign: gogginSign,
      },
      {
        x: -15.4,
        z: -22.0,
        w: 9.2,
        d: 7.2,
        h: 6.0,
        color: 0xf8fafc,
        trim: 0x14b8a6,
        gf: 0x99f6e4,
        stories: 2,
        dormers: 0,
        twinGable: true,
        bay: false,
        sign: jolieSign,
      },
      {
        x: -4.2,
        z: -22.0,
        w: 12.6,
        d: 7.8,
        h: 6.5,
        color: 0xf8fafc,
        trim: 0xffffff,
        gf: 0x1e3a8a,
        stories: 2,
        dormers: 3,
        twinGable: false,
        bay: true,
        sign: waterfrontSign,
      },
      {
        x: 6.4,
        z: -22.2,
        w: 8.2,
        d: 7.0,
        h: 6.0,
        color: 0xfbcfe8,
        trim: 0xffffff,
        gf: 0x0f766e,
        stories: 2,
        dormers: 2,
        twinGable: false,
        bay: false,
        sign: null,
      },
      {
        x: 14.6,
        z: -22.4,
        w: 7.8,
        d: 6.8,
        h: 6.0,
        color: 0xe2e8f0,
        trim: 0xffffff,
        gf: null,
        stories: 2,
        dormers: 1,
        twinGable: false,
        bay: false,
        sign: null,
      },
      {
        x: 22.4,
        z: -22.6,
        w: 7.4,
        d: 6.8,
        h: 5.9,
        color: 0xec4899,
        trim: 0xffffff,
        gf: null,
        stories: 2,
        dormers: 0,
        twinGable: false,
        bay: false,
        sign: null,
      },
      {
        x: 30.2,
        z: -22.8,
        w: 7.8,
        d: 6.8,
        h: 6.0,
        color: 0x1e3a8a,
        trim: 0xffffff,
        gf: null,
        stories: 2,
        dormers: 3,
        twinGable: false,
        bay: false,
        sign: null,
      },
    ];

    buildings.forEach((b) => {
      const house = this.createIrishTownhouse({
        width: b.w,
        depth: b.d,
        height: b.h,
        wallColor: b.color,
        trimColor: b.trim,
        groundFloorColor: b.gf,
        stories: b.stories,
        dormers: b.dormers,
        twinGableFront: b.twinGable,
        hasBayWindow: b.bay,
        signTex: b.sign,
        plinthDepth: 3.0,
      });
      const gy = Math.max(2.5, this.sampleLocalTerrain(b.x, b.z));
      house.position.set(b.x, gy - 0.1, b.z);
      squareGroup.add(house);
    });

    this.root.add(squareGroup);
  }

  private buildWestPierCottagesAndUpperVillage(): void {
    const villageGroup = new THREE.Group();

    // 1. Row of 6 Dark-Slate-Roofed Pitched Cottages behind the grassy patch on West Pier
    const pierCottageRow = new THREE.Group();
    for (let i = 0; i < 6; i++) {
      const cot = this.createIrishTownhouse({
        width: 3.4,
        depth: 6.4,
        height: 4.2,
        wallColor: i % 2 === 0 ? 0xf8fafc : 0xe2e8f0,
        trimColor: 0x1e293b,
        stories: 2,
        dormers: 0,
        twinGableFront: true,
        plinthDepth: 3.2,
      });
      cot.position.set(-16 + i * 3.55, 2.55, -13.5);
      pierCottageRow.add(cot);
    }
    pierCottageRow.position.set(-56, 0, 12);
    pierCottageRow.rotation.y = -0.34;
    villageGroup.add(pierCottageRow);

    // 2. Upper Village Tier climbing gently behind The Square on the Fastnet DEM
    const upperHouses = [
      { x: -34, z: -38, w: 9.5, d: 6.5, h: 5.6, color: 0xf8fafc },
      { x: -23, z: -39, w: 10.2, d: 6.5, h: 5.6, color: 0xf1f5f9 },
      { x: -12, z: -40, w: 9.8, d: 6.5, h: 5.6, color: 0xf8fafc },
      { x: 0, z: -41, w: 10.5, d: 6.8, h: 6.0, color: 0xfef3c7 },
      { x: 11, z: -41, w: 9.5, d: 6.6, h: 5.8, color: 0xf8fafc },
      { x: 22, z: -42, w: 9.0, d: 6.5, h: 5.6, color: 0xe2e8f0 },

      { x: -68, z: -52, w: 8.5, d: 6.4, h: 5.2, color: 0xf8fafc },
      { x: -52, z: -58, w: 9.2, d: 6.5, h: 5.4, color: 0xf8fafc },
      { x: -35, z: -64, w: 8.8, d: 6.4, h: 5.2, color: 0xfef3c7 },
      { x: -16, z: -68, w: 9.5, d: 6.6, h: 5.4, color: 0xf8fafc },
      { x: 6, z: -66, w: 9.0, d: 6.5, h: 5.2, color: 0xf8fafc },
      { x: 28, z: -62, w: 8.8, d: 6.4, h: 5.2, color: 0xf1f5f9 },
      { x: 48, z: -54, w: 9.5, d: 6.6, h: 5.4, color: 0xf8fafc },

      { x: -82, z: -86, w: 9.0, d: 6.4, h: 5.0, color: 0xf8fafc },
      { x: -58, z: -92, w: 9.5, d: 6.5, h: 5.2, color: 0xf8fafc },
      { x: -32, z: -96, w: 9.2, d: 6.4, h: 5.0, color: 0xfef3c7 },
      { x: -4, z: -95, w: 9.8, d: 6.6, h: 5.2, color: 0xf8fafc },
      { x: 24, z: -92, w: 9.0, d: 6.4, h: 5.0, color: 0xf8fafc },
      { x: 54, z: -88, w: 9.4, d: 6.5, h: 5.2, color: 0xe2e8f0 },
      { x: -44, z: -124, w: 9.5, d: 6.5, h: 5.0, color: 0xf8fafc },
      { x: -12, z: -128, w: 9.8, d: 6.6, h: 5.0, color: 0xf8fafc },
      { x: 22, z: -125, w: 9.2, d: 6.4, h: 5.0, color: 0xfef3c7 },
    ];

    upperHouses.forEach((b, idx) => {
      const house = this.createIrishTownhouse({
        width: b.w,
        depth: b.d,
        height: b.h,
        wallColor: b.color,
        stories: 2,
        dormers: idx % 3 === 0 ? 2 : 0,
        plinthDepth: 3.5,
      });
      const gy = Math.max(2.6, this.sampleMinFootprintTerrain(b.x, b.z, b.w * 0.45, b.d * 0.45));
      house.position.set(b.x, gy - 0.1, b.z);
      house.rotation.y = (hash2(idx, 4) - 0.5) * 0.16;
      villageGroup.add(house);
    });

    // 3. Dry-stone field walls & hedgerows on the gentle background hills (InstancedMesh)
    const stoneWallMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        map: this.pbr.rubbleStone.map,
        normalMap: this.pbr.rubbleStone.normalMap,
        roughness: 0.9,
      })
    );
    const hedgeMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: 0x2d5426, roughness: 0.88 })
    );

    const fieldWalls = [
      { x1: -120, z1: -65, x2: 90, z2: -62 },
      { x1: -130, z1: -105, x2: 95, z2: -98 },
      { x1: -140, z1: -150, x2: 100, z2: -145 },
      { x1: -65, z1: -36, x2: -72, z2: -165 },
      { x1: 42, z1: -34, x2: 48, z2: -165 },
      { x1: -12, z1: -62, x2: -15, z2: -165 },
    ];

    const hedgeMats: THREE.Matrix4[] = [];
    const stoneMats: THREE.Matrix4[] = [];
    const dummy = new THREE.Object3D();

    fieldWalls.forEach((fw, idx) => {
      const steps = 22;
      const segLen = Math.hypot(fw.x2 - fw.x1, fw.z2 - fw.z1) / steps + 0.15;
      const ang = Math.atan2(fw.z2 - fw.z1, fw.x2 - fw.x1);
      for (let s = 0; s < steps; s++) {
        const t = (s + 0.5) / steps;
        const wx = THREE.MathUtils.lerp(fw.x1, fw.x2, t);
        const wz = THREE.MathUtils.lerp(fw.z1, fw.z2, t);
        const wy = this.sampleLocalTerrain(wx, wz);
        if (wy < 2.4) continue;

        dummy.position.set(wx, wy + 0.4, wz);
        dummy.rotation.set(0, -ang, 0);
        dummy.scale.set(
          segLen,
          idx % 2 === 0 ? 1.15 : 0.95,
          idx % 2 === 0 ? 0.9 : 0.55
        );
        dummy.updateMatrix();
        if (idx % 2 === 0) hedgeMats.push(dummy.matrix.clone());
        else stoneMats.push(dummy.matrix.clone());
      }
    });

    const unitWallGeo = this.trackGeo(new THREE.BoxGeometry(1, 1, 1));
    if (hedgeMats.length > 0) {
      const inst = new THREE.InstancedMesh(unitWallGeo, hedgeMat, hedgeMats.length);
      hedgeMats.forEach((m, i) => inst.setMatrixAt(i, m));
      inst.instanceMatrix.needsUpdate = true;
      inst.receiveShadow = true;
      villageGroup.add(inst);
    }
    if (stoneMats.length > 0) {
      const inst = new THREE.InstancedMesh(unitWallGeo, stoneWallMat, stoneMats.length);
      stoneMats.forEach((m, i) => inst.setMatrixAt(i, m));
      inst.instanceMatrix.needsUpdate = true;
      inst.receiveShadow = true;
      villageGroup.add(inst);
    }

    // 4. Real 3D volumetric coastal trees (birch & Scots pine GLBs with GPU wind sway!)
    const treeSpots: [number, number][] = [
      [-42, -31], [-28, -32], [-10, -32], [8, -32], [24, -33], [38, -30],
      [-62, -34], [-58, -12], [-44, -46], [-18, -50], [16, -50], [42, -44],
      [-74, -68], [-25, -78], [14, -76], [56, -72], [-60, -108], [8, -110],
    ];

    const birchMats: THREE.Matrix4[] = [];
    const pineMats: THREE.Matrix4[] = [];

    treeSpots.forEach(([tx, tz], i) => {
      const count = 2 + (i % 3);
      for (let k = 0; k < count; k++) {
        const px = tx + (hash2(i, k) - 0.5) * 7.5;
        const pz = tz + (hash2(k, i) - 0.5) * 6.5;
        const py = this.sampleLocalTerrain(px, pz);
        if (py < 2.2) continue;

        const sc = 0.62 + hash2(px, pz) * 0.48;
        dummy.position.set(px, py - 0.18, pz);
        dummy.rotation.set(0, hash2(k, px) * Math.PI * 2, 0);
        dummy.scale.set(sc, sc, sc);
        dummy.updateMatrix();
        if ((i + k) % 2 === 0) birchMats.push(dummy.matrix.clone());
        else pineMats.push(dummy.matrix.clone());
      }
    });

    const attachVolumetricTreeWind = (srcMat: THREE.Material, isFoliage: boolean, key: string): THREE.Material => {
      const mat = this.trackMat(srcMat.clone());
      const windU = this.windUniforms;
      const flutterScale = isFoliage ? 0.28 : 0.05;
      mat.customProgramCacheKey = () => key;
      mat.onBeforeCompile = (shader) => {
        shader.uniforms.uWindTime = windU.uWindTime;
        shader.uniforms.uWindDir = windU.uWindDir;
        shader.uniforms.uWindSpeed = windU.uWindSpeed;
        shader.vertexShader = shader.vertexShader
          .replace(
            '#include <common>',
            `#include <common>
            uniform float uWindTime;
            uniform vec2 uWindDir;
            uniform float uWindSpeed;`
          )
          .replace(
            '#include <project_vertex>',
            `vec4 mvPosition = vec4( transformed, 1.0 );
            #ifdef USE_INSTANCING
              mvPosition = instanceMatrix * mvPosition;
              vec2 treePos = instanceMatrix[3].xz;
            #else
              vec2 treePos = vec2(0.0);
            #endif
            {
              float wMag = clamp(uWindSpeed / 26.0, 0.04, 1.55);
              float hNorm = clamp(max(0.0, transformed.y) * 0.125, 0.0, 1.35);
              float bend = hNorm * hNorm;
              float seed = fract(sin(dot(treePos, vec2(12.9898, 78.233))) * 43758.5453) * 6.283185;
              float gust = 0.62 + 0.38 * sin(uWindTime * (1.25 + 1.35 * wMag) + seed);
              vec2 lean = uWindDir * (bend * wMag * gust * 0.88);
              float radOut = clamp(length(transformed.xz) * 0.45, 0.25, 1.5);
              float flPhase = uWindTime * (3.6 + 4.4 * wMag) + seed * 3.1 + transformed.x * 1.85 + transformed.z * 2.05;
              vec2 perp = vec2(-uWindDir.y, uWindDir.x);
              vec2 flutter = (uWindDir * sin(flPhase) + perp * cos(flPhase * 1.29)) * (hNorm * radOut * ${flutterScale.toFixed(3)} * wMag);
              mvPosition.xz += lean + flutter;
              mvPosition.y -= length(lean) * 0.18;
            }
            mvPosition = modelViewMatrix * mvPosition;
            gl_Position = projectionMatrix * mvPosition;`
          );
      };
      return mat;
    };

    const spawnGlbTrees = (url: string, matrices: THREE.Matrix4[], keyPrefix: string) => {
      if (matrices.length === 0) return;
      const loader = new GLTFLoader();
      void loader.loadAsync(url).then((gltf) => {
        if (this.disposed) return;
        gltf.scene.updateMatrixWorld(true);
        let partIdx = 0;
        gltf.scene.traverse((obj) => {
          const mesh = obj as THREE.Mesh;
          if (!mesh.isMesh || !mesh.geometry || Array.isArray(mesh.material)) return;
          const mName = (mesh.material.name || '').toLowerCase();
          const isFol =
            mName.includes('leaf') ||
            mName.includes('leaves') ||
            mName.includes('needle') ||
            mName.includes('foliage') ||
            mName.includes('card') ||
            mName.includes('canopy');
          const geo = this.trackGeo(mesh.geometry.clone());
          geo.applyMatrix4(mesh.matrixWorld);
          const mat = attachVolumetricTreeWind(mesh.material, isFol, `${keyPrefix}-${partIdx++}`);
          const inst = new THREE.InstancedMesh(geo, mat, matrices.length);
          matrices.forEach((m, i) => inst.setMatrixAt(i, m));
          inst.instanceMatrix.needsUpdate = true;
          inst.castShadow = true;
          inst.receiveShadow = true;
          villageGroup.add(inst);
        });
      });
    };

    spawnGlbTrees('./models/birch_volumetric.glb', birchMats, 'balt-birch');
    spawnGlbTrees('./models/scots_pine_volumetric.glb', pineMats, 'balt-pine');

    this.root.add(villageGroup);
  }

  private buildStreetFurnitureAndPowerLines(): void {
    const propsGroup = new THREE.Group();

    const whiteTableMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.45 })
    );
    const oakBarrelMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: 0x5c3419, roughness: 0.82 })
    );
    const ironHoopMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.4, metalness: 0.8 })
    );
    const steelRailMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.35, metalness: 0.85 })
    );
    const woodPoleMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: 0x4a3728, roughness: 0.9 })
    );

    // 1. White Wooden Picnic Tables in front of W. Goggin & La Jolie Brise
    const tablePositions: [number, number][] = [
      [-25.5, -17.2], [-21.5, -17.2], [-17.5, -17.2],
      [-27.5, -15.6], [-23.2, -15.6], [-18.5, -15.6],
    ];
    const topGeo = this.trackGeo(new THREE.BoxGeometry(1.65, 0.08, 0.78));
    const benchGeo = this.trackGeo(new THREE.BoxGeometry(1.65, 0.06, 0.26));
    const legGeo = this.trackGeo(new THREE.BoxGeometry(0.08, 0.74, 1.25));

    tablePositions.forEach(([tx, tz]) => {
      const ty = Math.max(2.55, this.sampleLocalTerrain(tx, tz));
      const table = new THREE.Group();

      const top = new THREE.Mesh(topGeo, whiteTableMat);
      top.position.y = 0.74;
      table.add(top);

      [-0.55, 0.55].forEach((bz) => {
        const bench = new THREE.Mesh(benchGeo, whiteTableMat);
        bench.position.set(0, 0.44, bz);
        table.add(bench);
      });

      [-0.58, 0.58].forEach((lx) => {
        const leg = new THREE.Mesh(legGeo, whiteTableMat);
        leg.position.set(lx, 0.37, 0);
        table.add(leg);
      });

      table.position.set(tx, ty, tz);
      propsGroup.add(table);
    });

    // Oak Beer Barrels along terrace edge
    const barrelPositions: [number, number][] = [
      [-31.2, -16.8], [-29.6, -16.2], [-28.0, -15.8], [-32.5, -15.6],
    ];
    const barrelGeo = this.trackGeo(new THREE.CylinderGeometry(0.32, 0.35, 0.88, 12));
    const hoopGeo = this.trackGeo(new THREE.CylinderGeometry(0.34, 0.34, 0.06, 12));
    barrelPositions.forEach(([bx, bz]) => {
      const by = Math.max(2.55, this.sampleLocalTerrain(bx, bz));
      const barrel = new THREE.Mesh(barrelGeo, oakBarrelMat);
      barrel.position.set(bx, by + 0.44, bz);
      propsGroup.add(barrel);

      const hoop = new THREE.Mesh(hoopGeo, ironHoopMat);
      hoop.position.set(bx, by + 0.65, bz);
      propsGroup.add(hoop);
    });

    // 2. Galvanized Steel Handrails along terrace steps
    const railPostCoords: [number, number][] = [[-22, -14.2], [-18, -14.2], [-14, -14.2]];
    const postGeo = this.trackGeo(new THREE.CylinderGeometry(0.04, 0.04, 1.0, 8));
    railPostCoords.forEach(([rx, rz]) => {
      const ry = Math.max(2.45, this.sampleLocalTerrain(rx, rz));
      const post = new THREE.Mesh(postGeo, steelRailMat);
      post.position.set(rx, ry + 0.5, rz);
      propsGroup.add(post);
    });
    const topRail = new THREE.Mesh(
      this.trackGeo(new THREE.CylinderGeometry(0.04, 0.04, 8.2, 8)),
      steelRailMat
    );
    topRail.rotation.z = Math.PI * 0.5;
    topRail.position.set(-18, Math.max(2.45, this.sampleLocalTerrain(-18, -14.2)) + 0.96, -14.2);
    propsGroup.add(topRail);

    // 3. Timber Utility Poles & Sagging Overhead Power Lines
    const poleLocations: [number, number][] = [
      [-38, -14.5],
      [-12, -14.5],
      [15, -14.5],
      [-45, -26.0],
    ];
    const poleTops: THREE.Vector3[] = [];
    const poleGeo = this.trackGeo(new THREE.CylinderGeometry(0.11, 0.17, 8.8, 8));
    const crossArmGeo = this.trackGeo(new THREE.BoxGeometry(1.4, 0.12, 0.12));

    poleLocations.forEach(([px, pz]) => {
      const py = Math.max(2.45, this.sampleLocalTerrain(px, pz));
      const pole = new THREE.Mesh(poleGeo, woodPoleMat);
      pole.position.set(px, py + 4.4, pz);
      pole.castShadow = true;
      propsGroup.add(pole);

      const crossArm = new THREE.Mesh(crossArmGeo, woodPoleMat);
      crossArm.position.set(px, py + 8.3, pz);
      propsGroup.add(crossArm);

      poleTops.push(new THREE.Vector3(px, py + 8.3, pz));
    });

    const wireMat = this.trackMat(new THREE.LineBasicMaterial({ color: 0x1e293b }));
    const wirePairs: [number, number][] = [[0, 1], [1, 2], [0, 3]];
    wirePairs.forEach(([iA, iB]) => {
      [-0.45, 0.45].forEach((offset) => {
        const pA = poleTops[iA].clone().add(new THREE.Vector3(0, 0, offset));
        const pB = poleTops[iB].clone().add(new THREE.Vector3(0, 0, offset));
        const mid = pA.clone().lerp(pB, 0.5);
        mid.y -= 0.75;

        const curve = new THREE.QuadraticBezierCurve3(pA, mid, pB);
        const wireGeo = this.trackGeo(new THREE.BufferGeometry().setFromPoints(curve.getPoints(20)));
        propsGroup.add(new THREE.Line(wireGeo, wireMat));
      });
    });

    this.root.add(propsGroup);
  }

  private buildBoatsAndParkedCars(): void {
    // 1. Sculpted Irish Fishing Trawlers moored alongside West Pier faces (zero pier clipping)
    const trawlers = [
      { x: -38.0, z: 3.0, rotY: -0.34, seed: 'balt_trawler_1' },
      { x: -26.7, z: 7.0, rotY: -0.34, seed: 'balt_trawler_2' },
      { x: -62.9, z: 25.5, rotY: -0.34, seed: 'balt_trawler_3' },
    ];
    trawlers.forEach((cfg, idx) => {
      const trawler = createAnchoredBoat('fishing_boat', cfg.seed);
      trawler.scale.setScalar(0.92);
      trawler.position.set(cfg.x, 0, cfg.z);
      trawler.rotation.y = cfg.rotY;
      this.root.add(trawler);
      this.animatedBoats.push({ node: trawler, baseY: 0, phase: idx * 1.6 });
    });

    // 2. Sculpted Local Sloops, Classic Cutters, Fishing Boats & Wooden Tenders at the East Marina Pontoons
    const marinaTypes: AnchoredBoatType[] = [
      'sailboat_sloop',
      'sailboat_classic',
      'fishing_boat',
      'sailboat_sloop',
      'dinghy_barque',
      'sailboat_classic',
    ];
    for (let i = 0; i < 6; i++) {
      const bx = 54 + i * 5.2;
      const bz = 21.5;
      const bType = marinaTypes[i % marinaTypes.length];
      const yacht = createAnchoredBoat(bType, `balt_marina_${i}`);
      yacht.scale.setScalar(bType === 'dinghy_barque' ? 0.92 : 0.62);
      yacht.position.set(bx, 0, bz);
      yacht.rotation.y = Math.PI;
      this.root.add(yacht);
      this.animatedBoats.push({ node: yacht, baseY: 0, phase: i * 0.9 });
    }

    // 3. Anchored Irish sailboats & trawler outside the harbour approach fairway (gently bobbing)
    const bayBoats: { x: number; z: number; type: AnchoredBoatType; rotY: number; scale: number }[] = [
      { x: 22, z: 54, type: 'sailboat_classic', rotY: 0.4, scale: 0.95 },
      { x: 66, z: 48, type: 'sailboat_sloop', rotY: -0.6, scale: 0.92 },
      { x: -36, z: 62, type: 'fishing_boat', rotY: 0.2, scale: 0.96 },
    ];
    bayBoats.forEach((cfg, idx) => {
      const boat = createAnchoredBoat(cfg.type, `balt_bay_${idx}`);
      boat.scale.setScalar(cfg.scale);
      boat.position.set(cfg.x, 0, cfg.z);
      boat.rotation.y = cfg.rotY;
      this.root.add(boat);
      this.animatedBoats.push({ node: boat, baseY: 0, phase: idx * 2.1 });
    });

    // 4. Sculpted Wooden Dinghies / Barques near the inner slipway & harbour wall
    const dinghySpots: [number, number][] = [[14, 1.5], [18, 2.2], [-18, 1.2], [-22, 1.8], [-12, 14]];
    dinghySpots.forEach(([dx, dz], idx) => {
      const d = createAnchoredBoat('dinghy_barque', `balt_dinghy_${idx}`);
      d.scale.setScalar(0.76);
      d.position.set(dx, 0, dz);
      d.rotation.y = idx * 0.45;
      this.root.add(d);
      this.animatedBoats.push({ node: d, baseY: 0, phase: idx * 1.1 });
    });

    // 5. Parked Cars along Waterfront Road, West Pier & East Car Park
    const carColors = [0x1e293b, 0x94a3b8, 0xb91c1c, 0xf8fafc, 0x1d4ed8, 0x475569];
    const carLocations = [
      { x: -16, z: -12.6, rotY: Math.PI * 0.5, y: 2.55 },
      { x: -8, z: -12.6, rotY: Math.PI * 0.5, y: 2.55 },
      { x: 0, z: -12.6, rotY: Math.PI * 0.5, y: 2.55 },
      { x: -11, z: -9.8, rotY: Math.PI * 0.5, y: 2.55 },
      { x: -3, z: -9.8, rotY: Math.PI * 0.5, y: 2.55 },
      { x: -64, z: 12, rotY: -0.34, y: 2.65 },
      { x: -58, z: 10, rotY: -0.34, y: 2.65 },
      { x: -48, z: 7, rotY: -0.34, y: 2.65 },
      { x: 68, z: -2, rotY: 0.1, y: 2.6 },
      { x: 72, z: -2, rotY: 0.1, y: 2.6 },
      { x: 76, z: -2, rotY: 0.1, y: 2.6 },
      { x: 80, z: -2, rotY: 0.1, y: 2.6 },
    ];

    const glassMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.15, metalness: 0.9 })
    );
    const tireMat = this.trackMat(new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.9 }));
    const chassisGeo = this.trackGeo(new THREE.BoxGeometry(1.68, 0.58, 3.85));
    const cabinGeo = this.trackGeo(new THREE.BoxGeometry(1.46, 0.52, 2.05));
    const winGeo = this.trackGeo(new THREE.BoxGeometry(1.5, 0.42, 1.9));
    const wheelGeo = this.trackGeo(new THREE.CylinderGeometry(0.3, 0.3, 0.22, 10));
    wheelGeo.rotateZ(Math.PI * 0.5);

    const bodyMats = carColors.map((hex) =>
      this.trackMat(new THREE.MeshStandardMaterial({ color: hex, roughness: 0.32, metalness: 0.45 }))
    );

    const wheelInst = new THREE.InstancedMesh(wheelGeo, tireMat, carLocations.length * 4);
    const dummy = new THREE.Object3D();
    const wheelOffsets: [number, number][] = [
      [-0.82, 1.18],
      [0.82, 1.18],
      [-0.82, -1.18],
      [0.82, -1.18],
    ];

    carLocations.forEach((loc, idx) => {
      const bMat = bodyMats[idx % bodyMats.length];
      const car = new THREE.Group();

      const chassis = new THREE.Mesh(chassisGeo, bMat);
      chassis.position.y = 0.48;
      chassis.castShadow = true;
      car.add(chassis);

      const cabin = new THREE.Mesh(cabinGeo, bMat);
      cabin.position.set(0, 0.98, -0.15);
      cabin.castShadow = true;
      car.add(cabin);

      const windows = new THREE.Mesh(winGeo, glassMat);
      windows.position.set(0, 0.98, -0.15);
      car.add(windows);

      car.position.set(loc.x, loc.y, loc.z);
      car.rotation.y = loc.rotY;
      this.root.add(car);

      const cRot = Math.cos(loc.rotY);
      const sRot = Math.sin(loc.rotY);
      wheelOffsets.forEach(([ox, oz], wIdx) => {
        dummy.position.set(loc.x + ox * cRot + oz * sRot, loc.y + 0.3, loc.z - ox * sRot + oz * cRot);
        dummy.rotation.set(0, loc.rotY, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        wheelInst.setMatrixAt(idx * 4 + wIdx, dummy.matrix);
      });
    });
    wheelInst.instanceMatrix.needsUpdate = true;
    this.root.add(wheelInst);
  }

  public update(time: number, _dt: number, windTravelX = 0, windTravelZ = 1, windSpeedKts = 12): void {
    this.windUniforms.uWindTime.value = time;
    this.windUniforms.uWindDir.value.set(windTravelX, windTravelZ);
    this.windUniforms.uWindSpeed.value = windSpeedKts;
    if (this.castleFlag && this.flagBaseX && this.flagBaseZ) {
      const fPos = this.castleFlag.geometry.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < fPos.count; i++) {
        const bx = this.flagBaseX[i];
        const edge = THREE.MathUtils.clamp((bx + 0.825) / 1.65, 0, 1);
        const wave = Math.sin(bx * 4.5 - time * 6.5) * 0.14 * edge;
        fPos.setZ(i, this.flagBaseZ[i] + wave);
      }
      fPos.needsUpdate = true;
    }

    for (const b of this.animatedBoats) {
      b.node.position.y = b.baseY + Math.sin(time * 1.45 + b.phase) * 0.08;
      b.node.rotation.z = Math.sin(time * 1.15 + b.phase) * 0.025;
      b.node.rotation.x = Math.cos(time * 0.95 + b.phase) * 0.015;
    }
  }

  public dispose(): void {
    this.disposed = true;
    this.root.removeFromParent();
    for (const g of this.geometries) g.dispose();
    for (const m of this.materials) m.dispose();
    for (const t of this.textures) t.dispose();
    this.geometries.length = 0;
    this.materials.length = 0;
    this.textures.length = 0;
    this.animatedBoats.length = 0;
  }
}
