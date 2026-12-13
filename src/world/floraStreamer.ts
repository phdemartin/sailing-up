import * as THREE from 'three';
import { QualityLevel, QualityProfile } from '../graphicsQuality';
import { HARBOR, MapId, fbm2, getBeachMask, getTerrainHeight } from './terrainData';

export interface StreamMeshPartTemplate {
  geometry: THREE.BufferGeometry;
  material: THREE.Material | THREE.Material[];
}

export interface StreamLayerSpec {
  id: string;
  parts: StreamMeshPartTemplate[];
  targetGroup: THREE.Group;
  maxCount: number;
  radius: number;
  shadowCaster: boolean;
}

interface PooledMesh {
  mesh: THREE.InstancedMesh;
  hasColor: boolean;
}

interface ActivePool {
  spec: StreamLayerSpec;
  radiusSqMax: number;
  meshes: PooledMesh[];
  written: number;
}

interface CellLayerData {
  count: number;
  matrices: Float32Array;
  colors: Float32Array;
}

type CellCacheEntry = Map<string, CellLayerData>;

const CELL_SIZE = 160;
const MAX_CACHED_CELLS = 720;

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function cellSeed(mapSeed: number, cx: number, cz: number): number {
  let h = (Math.imul(cx, 374761393) + Math.imul(cz, 668265263) + Math.imul(mapSeed, 1442695041)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return (h ^ (h >>> 16)) >>> 0;
}

export class FloraStreamer {
  private readonly mapId: MapId;
  private readonly worldHalfSize: number;
  private readonly isClearZoneFn: (x: number, z: number) => boolean;
  private readonly pools: ActivePool[] = [];
  private readonly cellCache = new Map<string, CellCacheEntry>();

  private qualityLevel: QualityLevel = 'hd';
  private radiusMult = 1.0;
  private countMult = 1.0;
  private lastFocusX = Number.NaN;
  private lastFocusZ = Number.NaN;

  private readonly dummyObj = new THREE.Object3D();
  private readonly tmpCol = new THREE.Color();
  private readonly windUniforms = {
    uWindTime: { value: 0 },
    uWindDir: { value: new THREE.Vector2(0, 1) },
    uWindSpeed: { value: 12.0 },
  };
  private readonly clonedWindMats: THREE.Material[] = [];

  constructor(
    mapId: MapId,
    worldHalfSize: number,
    isClearZoneFn: (x: number, z: number) => boolean,
    layers: StreamLayerSpec[],
    initialQuality: QualityProfile | null
  ) {
    this.mapId = mapId;
    this.worldHalfSize = worldHalfSize;
    this.isClearZoneFn = isClearZoneFn;

    if (initialQuality) {
      this.applyQualityValues(initialQuality);
    }

    for (const spec of layers) {
      const meshes: PooledMesh[] = [];
      for (const tpl of spec.parts) {
        const mName = (!Array.isArray(tpl.material) ? tpl.material.name : '').toLowerCase();
        const hasColor =
          spec.id === 'bush' ||
          mName.includes('frond') ||
          mName.includes('leaves') ||
          mName.includes('leaf') ||
          mName.includes('card') ||
          mName.includes('needle') ||
          mName.includes('blossom') ||
          mName.includes('grove') ||
          mName.includes('foliage');
        const matForInst = this.applyWindSway(tpl.material, spec.id, hasColor);
        const inst = new THREE.InstancedMesh(tpl.geometry, matForInst, spec.maxCount);
        if (hasColor) {
          inst.setColorAt(0, new THREE.Color(1, 1, 1));
        }
        inst.count = 0;
        inst.frustumCulled = false;
        inst.receiveShadow = true;
        inst.castShadow = spec.shadowCaster && this.qualityLevel !== 'ld';
        spec.targetGroup.add(inst);
        meshes.push({ mesh: inst, hasColor: hasColor && inst.instanceColor !== null });
      }
      this.pools.push({
        spec,
        radiusSqMax: spec.radius * spec.radius,
        meshes,
        written: 0,
      });
    }
  }

  /**
   * Injects ultra-lightweight GPU vertex-shader wind sway & palm-frond flutter into instanced flora.
   * Zero CPU cost, zero extra draw calls; rocks remain completely static.
   */
  private applyWindSway(
    srcMat: THREE.Material | THREE.Material[],
    specId: string,
    isFoliage: boolean
  ): THREE.Material | THREE.Material[] {
    const idLow = specId.toLowerCase();
    if (idLow.includes('rock') || Array.isArray(srcMat)) return srcMat;

    const isPalm = idLow.includes('palm') || idLow.includes('royal') || idLow.includes('coconut');
    const isBush = idLow.includes('bush') || idLow.includes('undergrowth');
    const invH = isPalm ? 0.11 : isBush ? 0.42 : 0.125;
    const leanScale = isPalm ? 1.65 : isBush ? 0.34 : 0.88;
    const flutterScale = isPalm
      ? isFoliage
        ? 0.52
        : 0.08
      : isBush
        ? 0.18
        : isFoliage
          ? 0.28
          : 0.05;

    const mat = srcMat.clone();
    this.clonedWindMats.push(mat);
    const windU = this.windUniforms;
    const cacheKey = `flora-wind-v1-${isPalm ? 'p' : isBush ? 'b' : 't'}-${isFoliage ? 'f' : 'w'}`;
    mat.customProgramCacheKey = () => cacheKey;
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
            vec2 treeWorldXZ = instanceMatrix[3].xz;
          #else
            vec2 treeWorldXZ = vec2(0.0);
          #endif
          {
            float wMag = clamp(uWindSpeed / 26.0, 0.04, 1.55);
            float hNorm = clamp(max(0.0, transformed.y) * ${invH.toFixed(4)}, 0.0, 1.35);
            float bend = hNorm * hNorm;
            float seed = fract(sin(dot(treeWorldXZ, vec2(12.9898, 78.233))) * 43758.5453) * 6.283185;
            // Rolling gust waves sweeping across the hillside/beach in the wind direction
            float wavePos = dot(treeWorldXZ, uWindDir) * 0.042;
            float gust = 0.62 + 0.38 * sin(uWindTime * (1.25 + 1.35 * wMag) - wavePos + seed)
                       + 0.16 * sin(uWindTime * (2.6 + 2.2 * wMag) - wavePos * 1.9 + seed * 2.3);
            vec2 leanXZ = uWindDir * (bend * wMag * gust * ${leanScale.toFixed(3)});
            // Frond / leaf high-frequency ruffle & whipping in stronger wind
            float radOut = clamp(length(transformed.xz) * 0.45, 0.25, 1.5);
            float fPhase = uWindTime * (3.6 + 4.4 * wMag) + seed * 3.1 + transformed.x * 1.85 + transformed.z * 2.05;
            vec2 perpDir = vec2(-uWindDir.y, uWindDir.x);
            vec2 flutterXZ = (uWindDir * sin(fPhase) + perpDir * cos(fPhase * 1.29))
                           * (hNorm * radOut * ${flutterScale.toFixed(3)} * wMag * (0.35 + 0.65 * max(0.0, gust)));
            float flutterY = sin(fPhase * 1.17) * (hNorm * radOut * ${(flutterScale * 0.48).toFixed(3)} * wMag);
            mvPosition.xz += leanXZ + flutterXZ;
            mvPosition.y += flutterY - length(leanXZ) * 0.18;
          }
          mvPosition = modelViewMatrix * mvPosition;
          gl_Position = projectionMatrix * mvPosition;`
        );
    };
    return mat;
  }

  public updateWind(time: number, windTravelX: number, windTravelZ: number, windSpeedKts: number): void {
    this.windUniforms.uWindTime.value = time;
    this.windUniforms.uWindDir.value.set(windTravelX, windTravelZ);
    this.windUniforms.uWindSpeed.value = windSpeedKts;
  }

  private applyQualityValues(profile: QualityProfile): void {
    this.qualityLevel = profile.level;
    this.radiusMult = profile.level === 'hd' ? 1.0 : profile.level === 'med' ? 0.82 : 0.68;
    this.countMult = profile.level === 'hd' ? 1.0 : profile.level === 'med' ? 0.68 : 0.42;
  }

  public setQuality(profile: QualityProfile): void {
    this.applyQualityValues(profile);
    for (const pool of this.pools) {
      const cast = pool.spec.shadowCaster && profile.level !== 'ld';
      for (const pm of pool.meshes) {
        pm.mesh.castShadow = cast;
      }
    }
    if (Number.isFinite(this.lastFocusX) && Number.isFinite(this.lastFocusZ)) {
      this.update(this.lastFocusX, this.lastFocusZ, true);
    }
  }

  public update(focusX: number, focusZ: number, force = false): void {
    if (!force && Number.isFinite(this.lastFocusX) && Math.hypot(focusX - this.lastFocusX, focusZ - this.lastFocusZ) < 100) {
      return;
    }
    this.lastFocusX = focusX;
    this.lastFocusZ = focusZ;

    let maxStreamR = 0;
    for (const pool of this.pools) {
      pool.written = 0;
      const r = pool.spec.radius * this.radiusMult;
      pool.radiusSqMax = (r + CELL_SIZE * 0.72) * (r + CELL_SIZE * 0.72);
      if (r > maxStreamR) maxStreamR = r;
    }

    const rCells = Math.ceil((maxStreamR + CELL_SIZE * 0.5) / CELL_SIZE);
    const centerCx = Math.floor(focusX / CELL_SIZE);
    const centerCz = Math.floor(focusZ / CELL_SIZE);
    const maxRBoundSq = (maxStreamR + CELL_SIZE * 0.72) * (maxStreamR + CELL_SIZE * 0.72);

    const candidates: Array<{ cx: number; cz: number; distSq: number }> = [];
    for (let dz = -rCells; dz <= rCells; dz++) {
      const cz = centerCz + dz;
      const cellMidZ = (cz + 0.5) * CELL_SIZE;
      if (Math.abs(cellMidZ) > this.worldHalfSize + CELL_SIZE) continue;
      for (let dx = -rCells; dx <= rCells; dx++) {
        const cx = centerCx + dx;
        const cellMidX = (cx + 0.5) * CELL_SIZE;
        if (Math.abs(cellMidX) > this.worldHalfSize + CELL_SIZE) continue;
        const ddx = cellMidX - focusX;
        const ddz = cellMidZ - focusZ;
        const distSq = ddx * ddx + ddz * ddz;
        if (distSq <= maxRBoundSq) {
          candidates.push({ cx, cz, distSq });
        }
      }
    }

    // Fill nearest cells first so nearby bays and shorelines never run out of pool budget
    candidates.sort((a, b) => a.distSq - b.distSq);

    const caps = this.pools.map((p) => Math.max(0, Math.floor(p.spec.maxCount * this.countMult)));

    for (let i = 0; i < candidates.length; i++) {
      const { cx, cz, distSq } = candidates[i];
      let allFull = true;
      for (let p = 0; p < this.pools.length; p++) {
        if (this.pools[p].written < caps[p] && distSq <= this.pools[p].radiusSqMax) {
          allFull = false;
          break;
        }
      }
      if (allFull) break;

      const cell = this.getOrBuildCell(cx, cz);
      if (cell.size === 0) continue;

      for (let p = 0; p < this.pools.length; p++) {
        const pool = this.pools[p];
        const cap = caps[p];
        if (pool.written >= cap || distSq > pool.radiusSqMax) continue;

        const data = cell.get(pool.spec.id);
        if (!data || data.count === 0) continue;

        const take = Math.min(data.count, cap - pool.written);
        const matSlice = take === data.count ? data.matrices : data.matrices.subarray(0, take * 16);
        const colSlice = take === data.count ? data.colors : data.colors.subarray(0, take * 3);

        for (let m = 0; m < pool.meshes.length; m++) {
          const pm = pool.meshes[m];
          (pm.mesh.instanceMatrix.array as Float32Array).set(matSlice, pool.written * 16);
          if (pm.hasColor && pm.mesh.instanceColor) {
            (pm.mesh.instanceColor.array as Float32Array).set(colSlice, pool.written * 3);
          }
        }
        pool.written += take;
      }
    }

    for (let p = 0; p < this.pools.length; p++) {
      const pool = this.pools[p];
      for (let m = 0; m < pool.meshes.length; m++) {
        const pm = pool.meshes[m];
        pm.mesh.count = pool.written;
        pm.mesh.instanceMatrix.needsUpdate = true;
        if (pm.hasColor && pm.mesh.instanceColor) {
          pm.mesh.instanceColor.needsUpdate = true;
        }
      }
    }
  }

  private getOrBuildCell(cx: number, cz: number): CellCacheEntry {
    const key = `${cx},${cz}`;
    const cached = this.cellCache.get(key);
    if (cached) {
      // LRU touch
      this.cellCache.delete(key);
      this.cellCache.set(key, cached);
      return cached;
    }

    const built = this.buildCell(cx, cz);
    this.cellCache.set(key, built);
    if (this.cellCache.size > MAX_CACHED_CELLS) {
      const oldest = this.cellCache.keys().next().value;
      if (oldest !== undefined) {
        this.cellCache.delete(oldest);
      }
    }
    return built;
  }

  private buildCell(cx: number, cz: number): CellCacheEntry {
    const x0 = cx * CELL_SIZE;
    const z0 = cz * CELL_SIZE;

    // Fast 5-point ocean rejection so pure-water cells return instantaneously
    const hMax = Math.max(
      getTerrainHeight(x0 + CELL_SIZE * 0.5, z0 + CELL_SIZE * 0.5),
      getTerrainHeight(x0 + CELL_SIZE * 0.18, z0 + CELL_SIZE * 0.18),
      getTerrainHeight(x0 + CELL_SIZE * 0.82, z0 + CELL_SIZE * 0.18),
      getTerrainHeight(x0 + CELL_SIZE * 0.18, z0 + CELL_SIZE * 0.82),
      getTerrainHeight(x0 + CELL_SIZE * 0.82, z0 + CELL_SIZE * 0.82)
    );
    const out: CellCacheEntry = new Map();
    if (hMax < 0.45) {
      return out;
    }

    if (this.mapId === 'stbarth') {
      this.buildTropicalCell(cx, cz, x0, z0, out);
    } else {
      this.buildTemperateCell(cx, cz, x0, z0, out);
    }
    return out;
  }

  private buildTropicalCell(
    cx: number,
    cz: number,
    x0: number,
    z0: number,
    out: CellCacheEntry
  ): void {
    const rand = mulberry32(cellSeed(4207, cx, cz));
    const maxWorld = this.worldHalfSize - 80;
    const dummy = this.dummyObj;
    const col = this.tmpCol;

    const pushLayer = (
      id: string,
      maxSamples: number,
      maxItems: number,
      sampleFn: (x: number, z: number, h: number, gx: number, gz: number, slope: number, beach: number) => boolean
    ) => {
      const mats = new Float32Array(maxItems * 16);
      const cols = new Float32Array(maxItems * 3);
      let count = 0;

      for (let i = 0; i < maxSamples && count < maxItems; i++) {
        const x = x0 + rand() * CELL_SIZE;
        const z = z0 + rand() * CELL_SIZE;
        if (Math.abs(x) > maxWorld || Math.abs(z) > maxWorld) continue;
        if (this.isClearZoneFn(x, z)) continue;

        const h = getTerrainHeight(x, z);
        if (h < 1.15 || h > 370.0) continue;

        const hx = getTerrainHeight(x + 5, z);
        const hz = getTerrainHeight(x, z + 5);
        const gx = hx - h;
        const gz = hz - h;
        const slope = Math.hypot(gx, gz) / 5.0;
        const beach = getBeachMask(x, z);

        if (!sampleFn(x, z, h, gx, gz, slope, beach)) continue;

        dummy.updateMatrix();
        mats.set(dummy.matrix.elements, count * 16);
        cols[count * 3] = col.r;
        cols[count * 3 + 1] = col.g;
        cols[count * 3 + 2] = col.b;
        count++;
      }

      if (count > 0) {
        out.set(id, {
          count,
          matrices: mats.subarray(0, count * 16),
          colors: cols.subarray(0, count * 3),
        });
      }
    };

    // 1. Dense wide overlapping hillside thickets (keep exposed rocky headlands open for craggy stone visibility)
    pushLayer('grove', 52, 38, (_x, _z, h, _gx, _gz, slope, beach) => {
      if (h < 4.0 || h > 360.0 || slope > 0.44 || beach > 0.12) return false;
      const geoReg = fbm2(_x * 0.00045 + 1.1, _z * 0.00045 - 0.8, 2);
      const sc = 1.05 + rand() * 1.10;
      dummy.position.set(_x, h - 0.24, _z);
      dummy.rotation.set((rand() - 0.5) * 0.14, rand() * Math.PI * 2, (rand() - 0.5) * 0.14);
      dummy.scale.set(sc * (0.9 + rand() * 0.28), sc * (0.82 + rand() * 0.38), sc * (0.9 + rand() * 0.28));
      col.setHSL(0.26 + geoReg * 0.035 + (rand() - 0.5) * 0.04, 0.20 + rand() * 0.15, 0.72 + rand() * 0.24);
      return true;
    });

    // 2. Taller umbrella coastal broadleaf trees rising from valleys and hillsides behind the beach
    pushLayer('tropical', 26, 18, (x, z, h, _gx, _gz, slope, beach) => {
      if (h < 4.2 || h > 290.0 || slope > 0.44 || beach > 0.12) return false;
      const geoReg = fbm2(x * 0.00045 + 1.1, z * 0.00045 - 0.8, 2);
      const sc = 0.92 + rand() * 0.90;
      dummy.position.set(x, h - 0.35, z);
      dummy.rotation.set((rand() - 0.5) * 0.08, rand() * Math.PI * 2, (rand() - 0.5) * 0.08);
      dummy.scale.set(sc * (0.9 + rand() * 0.24), sc * (0.84 + rand() * 0.34), sc * (0.9 + rand() * 0.24));
      col.setHSL(0.255 + geoReg * 0.035 + (rand() - 0.5) * 0.05, 0.20 + rand() * 0.16, 0.76 + rand() * 0.22);
      return true;
    });

    // 3. Leaning coconut palms along the back berm of white-sand beaches & low coastal valleys
    pushLayer('coconut', 44, 30, (x, z, h, gx, gz, slope, beach) => {
      if (h < 2.25 || h > 24.0 || slope > 0.48) return false;
      if (h < 3.0 && beach > 0.42) return false;
      if (beach <= 0.05 && h >= 20.0) return false;
      const downhillYaw = slope > 0.04 ? Math.atan2(-gx, -gz) + (rand() - 0.5) * 0.85 : rand() * Math.PI * 2;
      const sc = 0.76 + rand() * 0.60;
      dummy.position.set(x, h - 0.25, z);
      dummy.rotation.set((rand() - 0.5) * 0.11, downhillYaw, (rand() - 0.5) * 0.11);
      dummy.scale.set(sc * (0.9 + rand() * 0.2), sc * (0.85 + rand() * 0.35), sc * (0.9 + rand() * 0.2));
      col.setHSL(0.25 + (rand() - 0.5) * 0.05, 0.22 + rand() * 0.14, 0.82 + rand() * 0.18);
      return true;
    });

    // 4. Stately Royal Palms around lower valleys & gardens
    pushLayer('royal', 10, 7, (x, z, h, _gx, _gz, slope, beach) => {
      if (h < 4.5 || h > 85.0 || slope > 0.48 || beach > 0.12) return false;
      const sc = 0.80 + rand() * 0.46;
      dummy.position.set(x, h - 0.30, z);
      dummy.rotation.set((rand() - 0.5) * 0.05, rand() * Math.PI * 2, (rand() - 0.5) * 0.05);
      dummy.scale.set(sc, sc * (0.88 + rand() * 0.26), sc);
      col.setHSL(0.26 + (rand() - 0.5) * 0.04, 0.18 + rand() * 0.12, 0.84 + rand() * 0.16);
      return true;
    });

    // 5. Scarlet-red Flamboyant flowering accents in sunlit lower slopes & villages
    pushLayer('flamboyant', 4, 2, (x, z, h, _gx, _gz, slope, beach) => {
      if (h < 4.5 || h > 95.0 || slope > 0.46 || beach > 0.12) return false;
      if (rand() > 0.42) return false;
      const sc = 0.86 + rand() * 0.48;
      dummy.position.set(x, h - 0.25, z);
      dummy.rotation.set((rand() - 0.5) * 0.06, rand() * Math.PI * 2, (rand() - 0.5) * 0.06);
      dummy.scale.set(sc * (0.94 + rand() * 0.18), sc * (0.88 + rand() * 0.22), sc * (0.94 + rand() * 0.18));
      col.setHSL(0.0, 0.0, 0.88 + rand() * 0.14);
      return true;
    });

    // 6. Close-range lush green undergrowth cards behind the beach treeline
    pushLayer('bush', 38, 28, (x, z, h, _gx, _gz, slope, beach) => {
      if (h < 3.6 || h > 220.0 || slope > 0.56 || beach > 0.14) return false;
      const sc = 1.15 + rand() * 1.20;
      dummy.position.set(x, h - 0.14, z);
      dummy.rotation.set((rand() - 0.5) * 0.14, rand() * Math.PI * 2, (rand() - 0.5) * 0.14);
      dummy.scale.set(sc, sc * (0.78 + rand() * 0.46), sc);
      col.setHSL(0.28 + (rand() - 0.5) * 0.05, 0.26 + rand() * 0.18, 0.62 + rand() * 0.22);
      return true;
    });
  }

  private buildTemperateCell(
    cx: number,
    cz: number,
    x0: number,
    z0: number,
    out: CellCacheEntry
  ): void {
    const isFastnet = this.mapId === 'fastnet';
    const rand = mulberry32(cellSeed(isFastnet ? 7319 : 1337, cx, cz));
    const maxWorld = this.worldHalfSize - 80;
    const dummy = this.dummyObj;
    const col = this.tmpCol;

    const minTreeH = isFastnet ? 5.0 : 4.2;
    const maxTreeH = isFastnet ? 135.0 : 125.0;
    const maxSlope = isFastnet ? 0.44 : 0.54;

    const spruceMats: number[] = [];
    const spruceCols: number[] = [];
    const pineMats: number[] = [];
    const pineCols: number[] = [];
    const birchMats: number[] = [];
    const birchCols: number[] = [];
    const bushMats: number[] = [];
    const bushCols: number[] = [];

    const treeAttempts = 56;
    const maxTrees = 34;
    let totalTrees = 0;

    for (let i = 0; i < treeAttempts && totalTrees < maxTrees; i++) {
      const x = x0 + rand() * CELL_SIZE;
      const z = z0 + rand() * CELL_SIZE;
      if (Math.abs(x) > maxWorld || Math.abs(z) > maxWorld) continue;
      if (this.isClearZoneFn(x, z)) continue;

      const h = getTerrainHeight(x, z);
      if (h < minTreeH || h > maxTreeH) continue;
      if (getBeachMask(x, z) > 0.24) continue;

      const hx = getTerrainHeight(x + 5, z);
      const hz = getTerrainHeight(x, z + 5);
      const slope = Math.hypot(hx - h, hz - h) / 5.0;
      if (slope > maxSlope) continue;

      const grove = fbm2(x * 0.0028 + 2.4, z * 0.0028 - 1.9, 2);
      if (isFastnet) {
        if (grove < -0.14) continue;
      } else {
        const nearHarborHill = x > 540 && x < 880 && Math.abs(z - HARBOR.quayZ) < 280;
        if (!nearHarborHill && grove < -0.12) continue;
      }

      const coastalStunt = 0.76 + 0.32 * Math.min(1, Math.max(0, (h - 4.5) / 28.0));
      const baseScale = (0.72 + rand() * 0.86) * coastalStunt;
      dummy.position.set(x, h - 0.48, z);
      dummy.rotation.set((rand() - 0.5) * 0.09, rand() * Math.PI * 2, (rand() - 0.5) * 0.09);
      dummy.scale.set(
        baseScale * (0.88 + rand() * 0.25),
        baseScale * (0.84 + rand() * 0.42),
        baseScale * (0.88 + rand() * 0.25)
      );
      dummy.updateMatrix();

      const roll = rand();
      if (roll < 0.38 || (h < 28.0 && roll < 0.54)) {
        for (let k = 0; k < 16; k++) birchMats.push(dummy.matrix.elements[k]);
        col.setHSL(0.24 + (rand() - 0.5) * 0.07, 0.16 + rand() * 0.16, 0.82 + rand() * 0.18);
        birchCols.push(col.r, col.g, col.b);
      } else if (roll < 0.72) {
        for (let k = 0; k < 16; k++) spruceMats.push(dummy.matrix.elements[k]);
        col.setHSL(0.30 + (rand() - 0.5) * 0.06, 0.12 + rand() * 0.14, 0.80 + rand() * 0.20);
        spruceCols.push(col.r, col.g, col.b);
      } else {
        for (let k = 0; k < 16; k++) pineMats.push(dummy.matrix.elements[k]);
        col.setHSL(0.22 + (rand() - 0.5) * 0.06, 0.14 + rand() * 0.14, 0.80 + rand() * 0.20);
        pineCols.push(col.r, col.g, col.b);
      }
      totalTrees++;
    }

    for (let i = 0; i < 40 && bushMats.length < 28 * 16; i++) {
      const x = x0 + rand() * CELL_SIZE;
      const z = z0 + rand() * CELL_SIZE;
      if (Math.abs(x) > maxWorld || Math.abs(z) > maxWorld) continue;
      if (this.isClearZoneFn(x, z)) continue;

      const h = getTerrainHeight(x, z);
      if (h < 2.8 || h > 110.0) continue;
      if (getBeachMask(x, z) > 0.24) continue;

      const hx = getTerrainHeight(x + 4, z);
      const hz = getTerrainHeight(x, z + 4);
      if (Math.hypot(hx - h, hz - h) / 4.0 > 0.48) continue;

      const s = 0.90 + rand() * 1.25;
      dummy.position.set(x, h - 0.14, z);
      dummy.rotation.set((rand() - 0.5) * 0.14, rand() * Math.PI * 2, (rand() - 0.5) * 0.14);
      dummy.scale.set(s, s * (0.78 + rand() * 0.48), s);
      dummy.updateMatrix();
      for (let k = 0; k < 16; k++) bushMats.push(dummy.matrix.elements[k]);
      col.setHSL(0.24 + (rand() - 0.5) * 0.08, 0.18 + rand() * 0.15, 0.78 + rand() * 0.22);
      bushCols.push(col.r, col.g, col.b);
    }

    const store = (id: string, m: number[], c: number[]) => {
      if (m.length === 0) return;
      out.set(id, {
        count: m.length / 16,
        matrices: new Float32Array(m),
        colors: new Float32Array(c),
      });
    };
    store('spruce', spruceMats, spruceCols);
    store('pine', pineMats, pineCols);
    store('birch', birchMats, birchCols);
    store('bush', bushMats, bushCols);
  }

  public dispose(): void {
    for (const pool of this.pools) {
      for (const pm of pool.meshes) {
        pm.mesh.parent?.remove(pm.mesh);
        pm.mesh.dispose();
      }
    }
    for (const mat of this.clonedWindMats) {
      mat.dispose();
    }
    this.clonedWindMats.length = 0;
    this.pools.length = 0;
    this.cellCache.clear();
  }
}
