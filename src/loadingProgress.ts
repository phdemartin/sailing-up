import * as THREE from 'three';
import { tr } from './i18n';

const ASSET_SIZE_ESTIMATES: Record<string, number> = {
  'textures/archipelago_dem.png': 1_330_000,
  'textures/clyde_dem.png': 5_732_440,
  'textures/clyde_ortho.jpg': 8_158_460,
  'textures/fastnet_dem.png': 3_750_000,
  'textures/fastnet_ortho.jpg': 4_500_000,
  'textures/stbarth_dem.png': 2_600_000,
  'textures/stbarth_ortho.jpg': 1_860_000,
  'textures/solent_dem.png': 5_070_000,
  'textures/solent_ortho.jpg': 8_000_000,
  'models/solent_landmarks.glb': 370_000,
  'models/tally_ho.glb': 5_030_000,
  'models/jolie_brise.glb': 4_600_000,
  'models/la_goleta.glb': 5_450_000,
  'models/johanna_lucretia.glb': 4_439_384,
  'models/la_belle_poule.glb': 4_477_536,
  'models/tuiga.glb': 3_721_612,
  'models/lady_anne.glb': 3_627_580,
  'models/pen_duick.glb': 3_637_292,
  'models/port_kerrera.glb': 7_650_000,
  'models/fastnet_harbors.glb': 6_710_000,
  'models/fastnet_rock.glb': 840_000,
  'models/stbarth_island.glb': 3_910_000,
  'models/stmartin_island.glb': 3_600_000,
  'models/twin_otter.glb': 42_000,
  'models/coconut_palm.glb': 325_152,
  'models/royal_palm.glb': 328_156,
  'models/tropical_tree.glb': 174_040,
  'models/tropical_grove.glb': 179_616,
  'models/flamboyant_tree.glb': 158_584,
  'models/rock_outcrop_01.glb': 2_200_000,
  'models/rock_outcrop_02.glb': 220_000,
  'models/rock_outcrop_03.glb': 210_000,
  'models/rock_outcrop_04.glb': 210_000,
  'models/spruce_volumetric.glb': 680_000,
  'models/scots_pine_volumetric.glb': 650_000,
  'models/birch_volumetric.glb': 550_000,
  'hdri/nordic.hdr': 1_450_000,
  'hdri/brume.hdr': 1_260_000,
  'hdri/soleil.hdr': 1_260_000,
  'hdri/coup_de_vent.hdr': 1_450_000,
  'textures/terrain/cliff_diff.jpg': 860_000,
  'textures/terrain/cliff_nor.jpg': 1_010_000,
  'textures/terrain/grass_diff.jpg': 670_000,
  'textures/terrain/grass_nor.jpg': 905_000,
  'textures/terrain/sand_diff.jpg': 1_230_000,
  'textures/terrain/sand_nor.jpg': 1_540_000,
  'textures/terrain/pebble_diff.jpg': 785_000,
  'textures/terrain/pebble_nor.jpg': 1_230_000,
};

interface AssetEntry {
  loaded: number;
  total: number;
  done: boolean;
}

export interface LoadingProgressInfo {
  pct: number;
  loadedBytes: number;
  totalBytes: number;
  stage: string;
}

export function normalizeAssetKey(url: string): string {
  let clean = url.trim().split('?')[0].split('#')[0];
  try {
    if (/^https?:\/\//i.test(clean)) {
      clean = new URL(clean).pathname;
    }
  } catch {
    // Keep original string if URL parsing fails
  }
  return clean.replace(/^\.\//, '').replace(/^\/+/, '');
}

function getEstimate(key: string): number {
  return ASSET_SIZE_ESTIMATES[key] ?? 500_000;
}

function stageLabelForKey(key: string): string {
  if (key.includes('dem.png') || key.includes('_ortho.')) {
    return tr('Chargement du relief et des vues satellites…', 'Loading seabed, relief & satellite imagery…');
  }
  if (
    key.includes('tally_ho.glb') ||
    key.includes('jolie_brise.glb') ||
    key.includes('la_goleta.glb') ||
    key.includes('johanna_lucretia.glb') ||
    key.includes('la_belle_poule.glb') ||
    key.includes('tuiga.glb') ||
    key.includes('lady_anne.glb') ||
    key.includes('pen_duick.glb')
  ) {
    return tr('Chargement du voilier et du gréement…', 'Loading yacht hull & rigging…');
  }
  if (
    key.includes('port_kerrera') ||
    key.includes('fastnet_harbors') ||
    key.includes('fastnet_rock') ||
    key.includes('stbarth_island') ||
    key.includes('stmartin_island') ||
    key.includes('solent_landmarks') ||
    key.includes('twin_otter')
  ) {
    return tr('Chargement des ports, villages et aéroports…', 'Loading harbors, villages & airports…');
  }
  if (key.includes('.hdr')) {
    return tr('Préparation du ciel et de la lumière…', 'Preparing sky & atmospheric lighting…');
  }
  if (
    key.includes('textures/terrain') ||
    key.includes('rock_outcrop') ||
    key.includes('volumetric') ||
    key.includes('palm') ||
    key.includes('tropical_tree') ||
    key.includes('tropical_grove') ||
    key.includes('flamboyant')
  ) {
    return tr('Chargement des côtes, rochers et végétation…', 'Loading coastlines, rocks & trees…');
  }
  return tr('Chargement de la scène 3D…', 'Loading 3D world…');
}

export class LoadingProgressTracker {
  private active = false;
  private entries = new Map<string, AssetEntry>();
  private basePct = 0;
  private maxPct = 100;
  private maxEmittedPct = 0;
  private lastEmitMs = 0;
  private onUpdateCb: ((info: LoadingProgressInfo) => void) | null = null;
  private currentStage = '';
  private prevManagerOnProgress:
    | ((url: string, itemsLoaded: number, itemsTotal: number) => void)
    | undefined;

  public beginBatch(
    expectedUrls: string[],
    basePct: number,
    maxPct: number,
    onUpdate: (info: LoadingProgressInfo) => void
  ) {
    this.endBatch();
    this.active = true;
    this.entries.clear();
    this.basePct = basePct;
    this.maxPct = maxPct;
    this.maxEmittedPct = basePct;
    this.lastEmitMs = 0;
    this.onUpdateCb = onUpdate;
    this.currentStage = tr('Initialisation du chargement…', 'Starting asset download…');

    for (const url of expectedUrls) {
      const key = normalizeAssetKey(url);
      this.entries.set(key, {
        loaded: 0,
        total: getEstimate(key),
        done: false,
      });
    }

    this.prevManagerOnProgress = THREE.DefaultLoadingManager.onProgress;
    THREE.DefaultLoadingManager.onProgress = (url, itemsLoaded, itemsTotal) => {
      if (this.prevManagerOnProgress) {
        this.prevManagerOnProgress(url, itemsLoaded, itemsTotal);
      }
      const key = normalizeAssetKey(url);
      const existing = this.entries.get(key);
      if (existing && !existing.done && url.includes('textures/terrain/')) {
        this.markDone(url);
      }
    };

    this.emit(true);
  }

  public reportProgress(url: string, loaded: number, total?: number) {
    if (!this.active) return;
    const key = normalizeAssetKey(url);
    let entry = this.entries.get(key);
    if (!entry) {
      entry = {
        loaded: 0,
        total: total && total > 0 ? total : getEstimate(key),
        done: false,
      };
      this.entries.set(key, entry);
    }
    if (total && total > 0 && Number.isFinite(total)) {
      entry.total = total;
    }
    if (Number.isFinite(loaded) && loaded >= 0) {
      entry.loaded = entry.done ? entry.total : Math.min(entry.total, Math.max(entry.loaded, loaded));
    }
    if (!entry.done) {
      this.currentStage = stageLabelForKey(key);
    }
    this.emit(false);
  }

  public markDone(url: string) {
    if (!this.active) return;
    const key = normalizeAssetKey(url);
    let entry = this.entries.get(key);
    if (!entry) {
      entry = { loaded: getEstimate(key), total: getEstimate(key), done: true };
      this.entries.set(key, entry);
    } else {
      entry.done = true;
      entry.loaded = entry.total;
    }
    this.emit(true);
  }

  public endBatch() {
    if (!this.active && !this.onUpdateCb) return;
    this.active = false;
    this.onUpdateCb = null;
    if (THREE.DefaultLoadingManager.onProgress !== this.prevManagerOnProgress) {
      THREE.DefaultLoadingManager.onProgress = this.prevManagerOnProgress ?? (() => {});
    }
    this.prevManagerOnProgress = undefined;
  }

  private emit(force: boolean) {
    if (!this.active || !this.onUpdateCb) return;
    let loadedBytes = 0;
    let totalBytes = 0;
    let allDone = this.entries.size > 0;
    for (const e of this.entries.values()) {
      loadedBytes += e.loaded;
      totalBytes += e.total;
      if (!e.done) allDone = false;
    }
    const ratio = totalBytes > 0 ? Math.max(0, Math.min(1, loadedBytes / totalBytes)) : 0;
    const rawPct = allDone
      ? this.maxPct
      : this.basePct + ratio * (this.maxPct - this.basePct);
    const pct = Math.max(this.maxEmittedPct, Math.min(this.maxPct, rawPct));
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    if (!force && pct - this.maxEmittedPct < 1.0 && now - this.lastEmitMs < 60) {
      return;
    }
    this.maxEmittedPct = pct;
    this.lastEmitMs = now;
    this.onUpdateCb({
      pct,
      loadedBytes,
      totalBytes,
      stage: allDone ? tr('Finalisation de la scène…', 'Finalizing 3D scene…') : this.currentStage,
    });
  }
}

export const loadingTracker = new LoadingProgressTracker();

export function onThreeProgress(url: string): (ev: ProgressEvent) => void {
  return (ev: ProgressEvent) => {
    loadingTracker.reportProgress(
      url,
      ev.loaded,
      ev.lengthComputable && ev.total > 0 ? ev.total : undefined
    );
  };
}
