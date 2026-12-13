import * as THREE from 'three';
import { MapId, getTerrainHeight } from './terrainData';

interface MapGeoProjection {
  lat0: number;
  lon0: number;
  mPerLat: number;
  mPerLon: number;
  zoom: number;
}

const STBARTH_LAT0 = 17.995;
const CLYDE_LAT0 = 55.815;
const FASTNET_LAT0 = 51.44;
const SOLENT_LAT0 = 50.765;

const MAP_GEO: Record<MapId, MapGeoProjection> = {
  stbarth: {
    lat0: STBARTH_LAT0,
    lon0: -62.968,
    mPerLat: 110680.0,
    mPerLon: 111320.0 * Math.cos((STBARTH_LAT0 * Math.PI) / 180.0),
    zoom: 17, // Esri World Imagery Z17 (~1.13 m/px at 18°N)
  },
  kerrera: {
    lat0: CLYDE_LAT0,
    lon0: -5.135,
    mPerLat: 111340.0,
    mPerLon: 111320.0 * Math.cos((CLYDE_LAT0 * Math.PI) / 180.0),
    zoom: 17, // Esri World Imagery Z17 (~0.67 m/px at 56°N)
  },
  fastnet: {
    lat0: FASTNET_LAT0,
    lon0: -9.6,
    mPerLat: 111258.0,
    mPerLon: 111320.0 * Math.cos((FASTNET_LAT0 * Math.PI) / 180.0),
    zoom: 17, // Esri World Imagery Z17 (~0.74 m/px at 51.4°N)
  },
  solent: {
    lat0: SOLENT_LAT0,
    lon0: -1.195,
    mPerLat: 111245.0,
    mPerLon: 111320.0 * Math.cos((SOLENT_LAT0 * Math.PI) / 180.0),
    zoom: 17, // Esri World Imagery Z17 (~0.75 m/px at 50.8°N)
  },
};

const TILE_PX = 256;
const GRID = 8; // 8x8 tiles = 2048x2048 exact power-of-two texture (~2.33 km x 2.33 km around the boat/camera)
const HALF = Math.floor(GRID / 2);
const MAX_CONCURRENT = 6;
const MAX_CACHE = 160;

function tileKey(z: number, tx: number, ty: number): string {
  return `${z}/${tx}/${ty}`;
}

function latLonToTileFloat(latDeg: number, lonDeg: number, zoomN: number): { fx: number; fy: number } {
  const latRad = (latDeg * Math.PI) / 180.0;
  const fx = ((lonDeg + 180.0) / 360.0) * zoomN;
  const fy = (1.0 - Math.asinh(Math.tan(latRad)) / Math.PI) * 0.5 * zoomN;
  return { fx, fy };
}

function tileToLatLon(fx: number, fy: number, zoomN: number): { lat: number; lon: number } {
  const lon = (fx / zoomN) * 360.0 - 180.0;
  const latRad = Math.atan(Math.sinh(Math.PI * (1.0 - (2.0 * fy) / zoomN)));
  const lat = (latRad * 180.0) / Math.PI;
  return { lat, lon };
}

/**
 * Streams high-resolution satellite orthophoto tiles (Esri World Imagery Z17) around the boat/camera
 * into a local 7x7 clipmap CanvasTexture (~2 km x 2 km). Tiles outside the patch or not yet loaded
 * remain transparent (alpha = 0) so the terrain shader blends seamlessly back into the local 8K ortho.
 */
export class HdOrthoStreamer {
  public readonly texture: THREE.CanvasTexture;
  public readonly enabledUniform = { value: 0.0 };
  /** Exact 64-bit-computed world-space patch bounds: (minX, minZ, invSpanX, invSpanZ) */
  public readonly boundsUniform = { value: new THREE.Vector4(0, 0, 1, 1) };

  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private geo: MapGeoProjection | null = null;
  private zoomN = 1 << 17;
  private curCenterX = Number.NaN;
  private curCenterY = Number.NaN;
  private txMin = 0;
  private tyMin = 0;
  private generation = 0;

  private readonly cache = new Map<string, HTMLImageElement>();
  private readonly failed = new Set<string>();
  private readonly inflight = new Set<string>();
  private queue: Array<{ z: number; tx: number; ty: number; distSq: number }> = [];

  constructor() {
    this.canvas = document.createElement('canvas');
    this.canvas.width = GRID * TILE_PX;
    this.canvas.height = GRID * TILE_PX;
    this.ctx = this.canvas.getContext('2d')!;
    this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);

    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.flipY = false;
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.wrapS = THREE.ClampToEdgeWrapping;
    this.texture.wrapT = THREE.ClampToEdgeWrapping;
    this.texture.minFilter = THREE.LinearMipmapLinearFilter;
    this.texture.magFilter = THREE.LinearFilter;
    this.texture.anisotropy = 8;
    this.texture.generateMipmaps = true;
    this.texture.needsUpdate = true;
  }

  public setMap(mapId: MapId): void {
    this.generation++;
    this.queue = [];
    this.curCenterX = Number.NaN;
    this.curCenterY = Number.NaN;
    this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    this.texture.needsUpdate = true;

    const spec = MAP_GEO[mapId] ?? null;
    this.geo = spec;
    if (!spec) {
      this.enabledUniform.value = 0.0;
      return;
    }

    this.zoomN = 1 << spec.zoom;
    this.boundsUniform.value.set(0, 0, 1, 1);
    this.enabledUniform.value = 1.0;
  }

  private tileHasLand(tx: number, ty: number): boolean {
    if (!this.geo) return false;
    const { lat0, lon0, mPerLat, mPerLon } = this.geo;
    // Quick 4x4 elevation probe across the tile (including a slight margin) so open-ocean tiles are skipped
    for (let j = 0; j < 4; j++) {
      const fy = ty + (j + 0.5) * 0.25;
      for (let i = 0; i < 4; i++) {
        const fx = tx + (i + 0.5) * 0.25;
        const { lat, lon } = tileToLatLon(fx, fy, this.zoomN);
        const wx = (lon - lon0) * mPerLon;
        const wz = -(lat - lat0) * mPerLat;
        if (getTerrainHeight(wx, wz) > -3.5) {
          return true;
        }
      }
    }
    return false;
  }

  public update(focusX: number, focusZ: number): void {
    if (!this.geo) return;

    const lat = this.geo.lat0 - focusZ / this.geo.mPerLat;
    const lon = this.geo.lon0 + focusX / this.geo.mPerLon;
    const { fx, fy } = latLonToTileFloat(lat, lon, this.zoomN);
    const cx = Math.floor(fx);
    const cy = Math.floor(fy);

    if (
      Number.isFinite(this.curCenterX) &&
      Math.abs(cx - this.curCenterX) < 1 &&
      Math.abs(cy - this.curCenterY) < 1
    ) {
      return;
    }

    this.curCenterX = cx;
    this.curCenterY = cy;
    this.txMin = cx - HALF;
    this.tyMin = cy - HALF;

    // Compute exact 64-bit world-space bounding box of the 8x8 tile patch (zero 32-bit GLSL float cancellation!)
    const nw = tileToLatLon(this.txMin, this.tyMin, this.zoomN);
    const se = tileToLatLon(this.txMin + GRID, this.tyMin + GRID, this.zoomN);
    const minX = (nw.lon - this.geo.lon0) * this.geo.mPerLon;
    const maxX = (se.lon - this.geo.lon0) * this.geo.mPerLon;
    const minZ = -(nw.lat - this.geo.lat0) * this.geo.mPerLat;
    const maxZ = -(se.lat - this.geo.lat0) * this.geo.mPerLat;
    this.boundsUniform.value.set(
      minX,
      minZ,
      1.0 / Math.max(1.0, maxX - minX),
      1.0 / Math.max(1.0, maxZ - minZ)
    );

    this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    const nextQueue: Array<{ z: number; tx: number; ty: number; distSq: number }> = [];
    const z = this.geo.zoom;

    for (let dy = 0; dy < GRID; dy++) {
      const ty = this.tyMin + dy;
      for (let dx = 0; dx < GRID; dx++) {
        const tx = this.txMin + dx;
        const key = tileKey(z, tx, ty);
        const cached = this.cache.get(key);
        if (cached) {
          // Refresh LRU order & draw immediately
          this.cache.delete(key);
          this.cache.set(key, cached);
          this.ctx.drawImage(cached, dx * TILE_PX, dy * TILE_PX, TILE_PX, TILE_PX);
          continue;
        }
        if (this.failed.has(key) || this.inflight.has(key)) continue;
        if (!this.tileHasLand(tx, ty)) continue;

        const ddx = tx - cx;
        const ddy = ty - cy;
        nextQueue.push({ z, tx, ty, distSq: ddx * ddx + ddy * ddy });
      }
    }

    this.texture.needsUpdate = true;
    nextQueue.sort((a, b) => a.distSq - b.distSq);
    this.queue = nextQueue;
    this.pumpQueue();
  }

  private pumpQueue(): void {
    const gen = this.generation;
    while (this.inflight.size < MAX_CONCURRENT && this.queue.length > 0) {
      const item = this.queue.shift()!;
      const key = tileKey(item.z, item.tx, item.ty);
      if (this.cache.has(key) || this.inflight.has(key) || this.failed.has(key)) continue;

      this.inflight.add(key);
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.decoding = 'async';

      img.onload = () => {
        this.inflight.delete(key);
        if (img.naturalWidth !== TILE_PX || img.naturalHeight !== TILE_PX) {
          this.failed.add(key);
          this.pumpQueue();
          return;
        }
        this.cache.set(key, img);
        if (this.cache.size > MAX_CACHE) {
          const oldest = this.cache.keys().next().value;
          if (oldest !== undefined) this.cache.delete(oldest);
        }

        if (gen === this.generation) {
          const dx = item.tx - this.txMin;
          const dy = item.ty - this.tyMin;
          if (dx >= 0 && dx < GRID && dy >= 0 && dy < GRID) {
            this.ctx.drawImage(img, dx * TILE_PX, dy * TILE_PX, TILE_PX, TILE_PX);
            this.texture.needsUpdate = true;
          }
        }
        this.pumpQueue();
      };

      img.onerror = () => {
        this.inflight.delete(key);
        this.failed.add(key);
        this.pumpQueue();
      };

      // ArcGIS World Imagery tile order is {z}/{y}/{x}
      img.src = `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${item.z}/${item.ty}/${item.tx}`;
    }
  }

  public dispose(): void {
    this.generation++;
    this.queue = [];
    this.cache.clear();
    this.texture.dispose();
  }
}
