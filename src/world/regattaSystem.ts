import * as THREE from 'three';
import { SOLENT_LANDMARKS } from './mapConfig';
import { sampleOcean } from './ocean';
import { getOceanSampleDepth, getShelterFactor, getTerrainHeight } from './terrainData';
import { tr } from '../i18n';

export type RegattaCourseId = 'banane' | 'triangle' | 'forts';
export type RegattaLength = 'short' | 'long';
export type RegattaStartMode = 'free' | 'countdown';
export type RegattaStatus = 'IDLE' | 'COUNTDOWN' | 'READY_FREE' | 'RACING' | 'FINISHED';

export interface RegattaSyncConfig {
  raceId: string;
  courseId: RegattaCourseId;
  length: RegattaLength;
  startMode: RegattaStartMode;
  windDirDeg: number;
  countdownEndEpochMs: number;
  active: boolean;
}

export interface RegattaPeerProgress {
  raceId: string;
  status: RegattaStatus;
  nextMarkIdx: number;
  totalMarks: number;
  distToNextM: number;
  startedAtMs: number;
  elapsedSec: number;
  finishSec: number | null;
  finishedAtMs: number | null;
  ocsPenaltySec: number;
}

export interface RegattaCourseMark {
  id: string;
  labelFr: string;
  labelEn: string;
  shortLabel: string;
  x: number;
  z: number;
  roundingSide: 'port' | 'starboard';
  roundingRadiusM: number;
}

export interface RegattaLineDef {
  centerX: number;
  centerZ: number;
  portPinX: number;
  portPinZ: number;
  rcBoatX: number;
  rcBoatZ: number;
  courseDirX: number;
  courseDirZ: number;
  starboardDirX: number;
  starboardDirZ: number;
  halfWidthM: number;
}

export interface RegattaCourseLayout {
  courseId: RegattaCourseId;
  length: RegattaLength;
  titleFr: string;
  titleEn: string;
  line: RegattaLineDef;
  buoys: RegattaCourseMark[];
  sequence: number[]; // indices into `buoys` (allows multi-lap windward/leeward)
  totalDistNm: number;
}

export interface RegattaStanding {
  id: string;
  name: string;
  isSelf: boolean;
  status: RegattaStatus;
  nextMarkIdx: number;
  totalMarks: number;
  distToNextM: number;
  elapsedSec: number;
  finishSec: number | null;
  finishedAtMs: number | null;
  startedAtMs: number;
  ocsPenaltySec: number;
}

export interface RegattaHudSnapshot {
  active: boolean;
  raceId: string;
  courseId: RegattaCourseId;
  length: RegattaLength;
  startMode: RegattaStartMode;
  status: RegattaStatus;
  countdownRemainingSec: number;
  elapsedSec: number;
  finishSec: number | null;
  ocsPending: boolean;
  ocsPenaltySec: number;
  nextMarkIdx: number;
  totalMarks: number;
  nextTargetLabel: string;
  nextRoundingHint: string;
  nextDistNm: number;
  nextBearingDeg: number;
  relBearingDeg: number;
  splitsSec: number[];
  bestRecordSec: number | null;
  showLongRangeLabels: boolean;
  layout: RegattaCourseLayout | null;
  activeMarkWorld: { x: number; z: number } | null;
}

export interface RegattaStartPose {
  x: number;
  z: number;
  heading: number;
}

export interface RegattaAudioCues {
  onBeep: (high?: boolean) => void;
  onHorn: (double?: boolean) => void;
  onMarkChime: () => void;
  onToast: (msg: string, durSec?: number) => void;
}

const RECORDS_STORAGE_KEY = 'tallyho_regatta_records_v1';

function wrapDeg(d: number): number {
  return ((d % 360) + 360) % 360;
}

function recordKey(courseId: RegattaCourseId, length: RegattaLength): string {
  return `${courseId}:${length}`;
}

function loadRecords(): Record<string, number> {
  try {
    const raw = localStorage.getItem(RECORDS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, number>) : {};
  } catch {
    return {};
  }
}

function saveRecord(courseId: RegattaCourseId, length: RegattaLength, sec: number): boolean {
  const key = recordKey(courseId, length);
  const all = loadRecords();
  const prev = all[key];
  if (typeof prev !== 'number' || sec < prev) {
    all[key] = sec;
    try {
      localStorage.setItem(RECORDS_STORAGE_KEY, JSON.stringify(all));
    } catch {
      // Ignore storage quota errors
    }
    return true;
  }
  return false;
}

function ensureWaterPoint(x: number, z: number, fallbackX: number, fallbackZ: number): { x: number; z: number } {
  if (getTerrainHeight(x, z) <= -5.2) return { x, z };
  for (let i = 1; i <= 10; i++) {
    const t = i / 10;
    const nx = x + (fallbackX - x) * t;
    const nz = z + (fallbackZ - z) * t;
    if (getTerrainHeight(nx, nz) <= -5.5) {
      return { x: nx, z: nz };
    }
  }
  return { x, z };
}

function buildCourseLayout(
  courseId: RegattaCourseId,
  length: RegattaLength,
  windDirDeg: number
): RegattaCourseLayout {
  const isLong = length === 'long';
  const windRad = (windDirDeg * Math.PI) / 180;
  const upX = Math.sin(windRad);
  const upZ = -Math.cos(windRad);
  const rightX = Math.cos(windRad);
  const rightZ = Math.sin(windRad);
  const halfLine = 76;

  if (courseId === 'banane') {
    const shiftDown = isLong ? 340 : 240;
    const cx = SOLENT_LANDMARKS.arenaCenter.x - upX * shiftDown;
    const cz = SOLENT_LANDMARKS.arenaCenter.z - upZ * shiftDown;
    const wmDist = isLong ? 920 : 660;
    const wmPt = ensureWaterPoint(cx + upX * wmDist, cz + upZ * wmDist, cx, cz);

    const buoys: RegattaCourseMark[] = [
      {
        id: 'wm',
        labelFr: 'Bouée au vent',
        labelEn: 'Windward Mark',
        shortLabel: '1',
        x: wmPt.x,
        z: wmPt.z,
        roundingSide: 'port',
        roundingRadiusM: 68,
      },
    ];

    if (isLong) {
      const lmPt = ensureWaterPoint(cx - upX * 155, cz - upZ * 155, cx, cz);
      buoys.push({
        id: 'lm',
        labelFr: 'Bouée sous le vent',
        labelEn: 'Leeward Gate',
        shortLabel: '2',
        x: lmPt.x,
        z: lmPt.z,
        roundingSide: 'port',
        roundingRadiusM: 68,
      });
    }

    const sequence = isLong ? [0, 1, 0] : [0];
    const line: RegattaLineDef = {
      centerX: cx,
      centerZ: cz,
      portPinX: cx - rightX * halfLine,
      portPinZ: cz - rightZ * halfLine,
      rcBoatX: cx + rightX * halfLine,
      rcBoatZ: cz + rightZ * halfLine,
      courseDirX: upX,
      courseDirZ: upZ,
      starboardDirX: rightX,
      starboardDirZ: rightZ,
      halfWidthM: halfLine,
    };
    return {
      courseId,
      length,
      titleFr: isLong ? 'Banane · 2 tours' : 'Banane · Entraînement',
      titleEn: isLong ? 'Windward/Leeward · 2 Laps' : 'Windward/Leeward · Short',
      line,
      buoys,
      sequence,
      totalDistNm: isLong ? 2.15 : 0.85,
    };
  }

  if (courseId === 'triangle') {
    const shiftDown = isLong ? 330 : 230;
    const cx = SOLENT_LANDMARKS.arenaCenter.x - upX * shiftDown;
    const cz = SOLENT_LANDMARKS.arenaCenter.z - upZ * shiftDown;
    const wmDist = isLong ? 920 : 660;
    const wingDist = isLong ? 840 : 600;
    const wmPt = ensureWaterPoint(cx + upX * wmDist, cz + upZ * wmDist, cx, cz);
    // Wing mark 120 deg from course axis -> broad reach left across Solent arena
    const wingPt = ensureWaterPoint(
      wmPt.x + (-upX * 0.5 - rightX * 0.866) * wingDist,
      wmPt.z + (-upZ * 0.5 - rightZ * 0.866) * wingDist,
      cx,
      cz
    );

    const buoys: RegattaCourseMark[] = [
      {
        id: 'wm',
        labelFr: 'Bouée au vent',
        labelEn: 'Windward Mark',
        shortLabel: '1',
        x: wmPt.x,
        z: wmPt.z,
        roundingSide: 'port',
        roundingRadiusM: 68,
      },
      {
        id: 'wing',
        labelFr: 'Bouée de largue',
        labelEn: 'Wing Mark',
        shortLabel: '2',
        x: wingPt.x,
        z: wingPt.z,
        roundingSide: 'port',
        roundingRadiusM: 68,
      },
    ];

    if (isLong) {
      const lmPt = ensureWaterPoint(cx - upX * 155, cz - upZ * 155, cx, cz);
      buoys.push({
        id: 'lm',
        labelFr: 'Bouée sous le vent',
        labelEn: 'Leeward Mark',
        shortLabel: '3',
        x: lmPt.x,
        z: lmPt.z,
        roundingSide: 'port',
        roundingRadiusM: 68,
      });
    }

    const sequence = isLong ? [0, 1, 2, 0] : [0, 1];
    const line: RegattaLineDef = {
      centerX: cx,
      centerZ: cz,
      portPinX: cx - rightX * halfLine,
      portPinZ: cz - rightZ * halfLine,
      rcBoatX: cx + rightX * halfLine,
      rcBoatZ: cz + rightZ * halfLine,
      courseDirX: upX,
      courseDirZ: upZ,
      starboardDirX: rightX,
      starboardDirZ: rightZ,
      halfWidthM: halfLine,
    };
    return {
      courseId,
      length,
      titleFr: isLong ? 'Triangle olympique · Long' : 'Triangle olympique · Court',
      titleEn: isLong ? 'Olympic Triangle · Long' : 'Olympic Triangle · Short',
      line,
      buoys,
      sequence,
      totalDistNm: isLong ? 2.45 : 1.15,
    };
  }

  // 'forts' — Tour des Forts du Solent (Spithead -> Spitbank Fort -> No Man's Land Fort / Spithead South -> Finish)
  const sx = SOLENT_LANDMARKS.spitheadStart.x;
  const sz = SOLENT_LANDMARKS.spitheadStart.z;
  // Bouée 1 just seaward (NE) of Spitbank Fort so boats sail close around the Victorian sea fort safely
  const sbBuoy = ensureWaterPoint(
    SOLENT_LANDMARKS.spitbankFort.x + 95,
    SOLENT_LANDMARKS.spitbankFort.z - 55,
    sx,
    sz
  );

  const dirX0 = sbBuoy.x - sx;
  const dirZ0 = sbBuoy.z - sz;
  const len0 = Math.max(1, Math.hypot(dirX0, dirZ0));
  const cX = dirX0 / len0;
  const cZ = dirZ0 / len0;
  const stbdX = -cZ;
  const stbdZ = cX;

  const buoys: RegattaCourseMark[] = [
    {
      id: 'spitbank',
      labelFr: 'Bouée Spitbank Fort',
      labelEn: 'Spitbank Fort Mark',
      shortLabel: '1',
      x: sbBuoy.x,
      z: sbBuoy.z,
      roundingSide: 'starboard',
      roundingRadiusM: 88,
    },
  ];

  if (isLong) {
    const nmlBuoy = ensureWaterPoint(
      SOLENT_LANDMARKS.nomanslandFort.x + 90,
      SOLENT_LANDMARKS.nomanslandFort.z + 100,
      sx,
      sz
    );
    buoys.push({
      id: 'nomansland',
      labelFr: "Bouée No Man's Land Fort",
      labelEn: "No Man's Land Fort Mark",
      shortLabel: '2',
      x: nmlBuoy.x,
      z: nmlBuoy.z,
      roundingSide: 'starboard',
      roundingRadiusM: 92,
    });
  } else {
    const southBuoy = ensureWaterPoint(5740, 1320, sx, sz);
    buoys.push({
      id: 'spithead-south',
      labelFr: 'Bouée Spithead Sud',
      labelEn: 'Spithead South Mark',
      shortLabel: '2',
      x: southBuoy.x,
      z: southBuoy.z,
      roundingSide: 'starboard',
      roundingRadiusM: 76,
    });
  }

  const line: RegattaLineDef = {
    centerX: sx,
    centerZ: sz,
    portPinX: sx - stbdX * halfLine,
    portPinZ: sz - stbdZ * halfLine,
    rcBoatX: sx + stbdX * halfLine,
    rcBoatZ: sz + stbdZ * halfLine,
    courseDirX: cX,
    courseDirZ: cZ,
    starboardDirX: stbdX,
    starboardDirZ: stbdZ,
    halfWidthM: halfLine,
  };

  return {
    courseId,
    length,
    titleFr: isLong ? 'Tour des Deux Forts (Spitbank & NML)' : 'Boucle de Spitbank Fort',
    titleEn: isLong ? 'Two Forts Classic (Spitbank & NML)' : 'Spitbank Fort Loop',
    line,
    buoys,
    sequence: [0, 1],
    totalDistNm: isLong ? 3.85 : 2.35,
  };
}

function buildInflatableMarkMesh(
  isPin: boolean,
  numberText: string
): { group: THREE.Group; flagPivot: THREE.Group; beaconMat: THREE.MeshBasicMaterial } {
  const group = new THREE.Group();

  const mainColor = isPin ? 0xffd21f : 0xff5512;
  const collarColor = 0xffffff;

  const bodyMat = new THREE.MeshStandardMaterial({
    color: mainColor,
    roughness: 0.34,
    metalness: 0.04,
    emissive: new THREE.Color(mainColor),
    emissiveIntensity: 0.22,
  });
  const collarMat = new THREE.MeshStandardMaterial({
    color: collarColor,
    roughness: 0.4,
    metalness: 0.05,
    emissive: 0xffffff,
    emissiveIntensity: 0.14,
  });
  const baseMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.6 });

  const baseR = isPin ? 1.55 : 1.78;
  const bodyH = isPin ? 4.4 : 4.9;

  // Heavy floating skirt below & above waterline so waves never reveal bottom
  const skirt = new THREE.Mesh(new THREE.CylinderGeometry(baseR * 1.06, baseR * 1.12, 1.4, 20), baseMat);
  skirt.position.y = -0.25;
  group.add(skirt);

  // High-visibility fluorescent cylinder / tapered racing mark body
  const body = new THREE.Mesh(new THREE.CylinderGeometry(baseR * 0.72, baseR, bodyH, 20), bodyMat);
  body.position.y = bodyH * 0.5 + 0.25;
  body.castShadow = true;
  group.add(body);

  // White high-contrast reflective band
  const collar = new THREE.Mesh(
    new THREE.CylinderGeometry(baseR * 0.85, baseR * 0.90, 0.78, 20),
    collarMat
  );
  collar.position.y = bodyH * 0.52;
  group.add(collar);

  // Dome cap
  const cap = new THREE.Mesh(new THREE.SphereGeometry(baseR * 0.72, 16, 12), bodyMat);
  cap.position.y = bodyH + 0.22;
  group.add(cap);

  // Tall top mast + brightly fluttering pennant flag (total height ~7.8 m!)
  const mast = new THREE.Mesh(
    new THREE.CylinderGeometry(0.06, 0.08, 2.7, 8),
    new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.3, metalness: 0.5 })
  );
  mast.position.y = bodyH + 1.55;
  group.add(mast);

  const flagPivot = new THREE.Group();
  flagPivot.position.set(0, bodyH + 2.45, 0);
  const flagGeo = new THREE.PlaneGeometry(1.75, 0.88);
  flagGeo.translate(0.88, 0, 0);
  const flagMat = new THREE.MeshStandardMaterial({
    color: isPin ? 0xffe44d : 0xff6a1a,
    emissive: isPin ? 0xffe44d : 0xff5512,
    emissiveIntensity: 0.28,
    roughness: 0.55,
    side: THREE.DoubleSide,
  });
  const flag = new THREE.Mesh(flagGeo, flagMat);
  flagPivot.add(flag);
  group.add(flagPivot);

  // Top night strobe beacon (unlit dark during day unless nightFactor rises)
  const beaconMat = new THREE.MeshBasicMaterial({ color: isPin ? 0xfff3a8 : 0xffaa44 });
  const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.24, 10, 8), beaconMat);
  beacon.position.y = bodyH + 2.95;
  group.add(beacon);

  // Side number badge on the white collar if numbered mark
  if (numberText) {
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 128;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.fillStyle = '#0f172a';
    ctx.font = '900 84px Inter, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(`${numberText}   ${numberText}`, c.width * 0.5, c.height * 0.52);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    const ringMat = new THREE.MeshStandardMaterial({
      map: tex,
      roughness: 0.4,
      emissive: 0xffffff,
      emissiveMap: tex,
      emissiveIntensity: 0.14,
    });
    const numBand = new THREE.Mesh(
      new THREE.CylinderGeometry(baseR * 0.87, baseR * 0.91, 0.72, 20, 1, true),
      ringMat
    );
    numBand.position.y = bodyH * 0.52;
    group.add(numBand);
  }

  return { group, flagPivot, beaconMat };
}

function buildCommitteeBoatMesh(): { group: THREE.Group; flagPivot: THREE.Group } {
  const group = new THREE.Group();

  const whiteMat = new THREE.MeshStandardMaterial({ color: 0xf4f6f8, roughness: 0.42, metalness: 0.08 });
  const navyMat = new THREE.MeshStandardMaterial({ color: 0x16314c, roughness: 0.45, metalness: 0.1 });
  const glassMat = new THREE.MeshStandardMaterial({ color: 0x1d3448, roughness: 0.15, metalness: 0.65 });
  const orangeMat = new THREE.MeshStandardMaterial({
    color: 0xff5a14,
    emissive: 0xff5a14,
    emissiveIntensity: 0.35,
    roughness: 0.4,
  });

  // Main hull (~13 m classic motor launch)
  const hull = new THREE.Mesh(new THREE.BoxGeometry(3.8, 2.0, 12.6), navyMat);
  hull.position.set(0, 0.35, 0);
  hull.castShadow = true;
  group.add(hull);

  // Bow stem taper
  const bow = new THREE.Mesh(new THREE.ConeGeometry(1.9, 3.2, 4), navyMat);
  bow.rotation.x = -Math.PI / 2;
  bow.rotation.y = Math.PI / 4;
  bow.scale.set(1.0, 0.55, 1.0);
  bow.position.set(0, 0.45, -7.2);
  group.add(bow);

  // White deckhouse & wheelhouse
  const cabin = new THREE.Mesh(new THREE.BoxGeometry(3.0, 1.85, 5.8), whiteMat);
  cabin.position.set(0, 2.15, -0.4);
  cabin.castShadow = true;
  group.add(cabin);

  const windows = new THREE.Mesh(new THREE.BoxGeometry(3.08, 0.72, 5.2), glassMat);
  windows.position.set(0, 2.45, -0.6);
  group.add(windows);

  // Orange Race Committee stripe & tall signal mast
  const rcBand = new THREE.Mesh(new THREE.BoxGeometry(3.9, 0.35, 3.4), orangeMat);
  rcBand.position.set(0, 1.15, 0.4);
  group.add(rcBand);

  const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.12, 6.2, 8), whiteMat);
  mast.position.set(0, 5.8, -0.5);
  group.add(mast);

  const yard = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 2.8, 8), whiteMat);
  yard.rotation.z = Math.PI / 2;
  yard.position.set(0, 7.6, -0.5);
  group.add(yard);

  const flagPivot = new THREE.Group();
  flagPivot.position.set(0, 8.4, -0.5);
  const rcFlagGeo = new THREE.PlaneGeometry(1.9, 1.1);
  rcFlagGeo.translate(0.95, 0, 0);
  const rcFlag = new THREE.Mesh(
    rcFlagGeo,
    new THREE.MeshStandardMaterial({
      color: 0xff5a14,
      emissive: 0xff5a14,
      emissiveIntensity: 0.32,
      side: THREE.DoubleSide,
    })
  );
  flagPivot.add(rcFlag);
  group.add(flagPivot);

  return { group, flagPivot };
}

interface FloatingMarkObj {
  group: THREE.Group;
  flagPivot: THREE.Group;
  beaconMat: THREE.MeshBasicMaterial;
  x: number;
  z: number;
}

export class RegattaSystem {
  private readonly parent: THREE.Group;
  private readonly cues: RegattaAudioCues;
  private readonly group = new THREE.Group();

  private activeConfig: RegattaSyncConfig = {
    raceId: '',
    courseId: 'banane',
    length: 'short',
    startMode: 'free',
    windDirDeg: 225,
    countdownEndEpochMs: 0,
    active: false,
  };

  private layout: RegattaCourseLayout | null = null;
  private floatingMarks: FloatingMarkObj[] = [];
  private pinBuoyObj: FloatingMarkObj | null = null;
  private rcBoatGroup: { group: THREE.Group; flagPivot: THREE.Group; x: number; z: number } | null = null;
  private activeHighlightRing: THREE.Mesh | null = null;

  // Long-range camera-scaled 3D marker sprite above active buoy/line
  private readonly markerSprite: THREE.Sprite;
  private readonly markerMat: THREE.SpriteMaterial;
  private markerTex: THREE.CanvasTexture | null = null;
  private lastMarkerKey = '';
  private showLongRangeLabels = true;

  // Race state for local boat
  private status: RegattaStatus = 'IDLE';
  private nextMarkIdx = 0;
  private startedAtMs = 0;
  private elapsedSec = 0;
  private finishSec: number | null = null;
  private finishedAtMs: number | null = null;
  private splitsSec: number[] = [];
  private ocsPending = false;
  private ocsPenaltySec = 0;
  private lastLineDot = -10;
  private lastAnnouncedCountdownSec = 999;
  private finishReadyFromCourseSide = false;

  // Multiplayer peer progress keyed by peer id
  private readonly peerProgress = new Map<string, RegattaPeerProgress>();

  constructor(parent: THREE.Object3D, cues: RegattaAudioCues) {
    this.parent = parent as THREE.Group;
    this.cues = cues;
    this.group.visible = false;
    this.parent.add(this.group);

    this.markerMat = new THREE.SpriteMaterial({
      transparent: true,
      depthTest: false,
      depthWrite: false,
      fog: false,
    });
    this.markerSprite = new THREE.Sprite(this.markerMat);
    this.markerSprite.renderOrder = 60;
    this.markerSprite.visible = false;
    this.group.add(this.markerSprite);
  }

  public isActive(): boolean {
    return this.activeConfig.active && this.layout !== null;
  }

  public getConfig(): RegattaSyncConfig {
    return { ...this.activeConfig };
  }

  public setShowLongRangeLabels(show: boolean): void {
    this.showLongRangeLabels = show;
    if (!show) this.markerSprite.visible = false;
  }

  public getShowLongRangeLabels(): boolean {
    return this.showLongRangeLabels;
  }

  public clearRace(): void {
    this.activeConfig.active = false;
    this.status = 'IDLE';
    this.layout = null;
    this.group.visible = false;
    this.markerSprite.visible = false;
    this.clearMeshes();
    this.peerProgress.clear();
  }

  private clearMeshes(): void {
    const keep = new Set<THREE.Object3D>([this.markerSprite]);
    for (const child of [...this.group.children]) {
      if (keep.has(child)) continue;
      this.group.remove(child);
      child.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          const m = obj as THREE.Mesh;
          m.geometry.dispose();
          const mats = Array.isArray(m.material) ? m.material : [m.material];
          for (const mat of mats) mat.dispose();
        }
      });
    }
    this.floatingMarks = [];
    this.pinBuoyObj = null;
    this.rcBoatGroup = null;
    this.activeHighlightRing = null;
  }

  public startRace(
    courseId: RegattaCourseId,
    length: RegattaLength,
    startMode: RegattaStartMode,
    windDirDeg: number,
    explicitConfig?: RegattaSyncConfig
  ): RegattaSyncConfig {
    const cfg: RegattaSyncConfig = explicitConfig
      ? { ...explicitConfig }
      : {
          raceId: `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
          courseId,
          length,
          startMode,
          windDirDeg,
          countdownEndEpochMs: startMode === 'countdown' ? Date.now() + 30_000 : 0,
          active: true,
        };

    this.activeConfig = cfg;
    this.layout = buildCourseLayout(cfg.courseId, cfg.length, cfg.windDirDeg);
    this.rebuildMeshes();

    this.nextMarkIdx = 0;
    this.startedAtMs = 0;
    this.elapsedSec = 0;
    this.finishSec = null;
    this.finishedAtMs = null;
    this.splitsSec = [];
    this.ocsPending = false;
    this.ocsPenaltySec = 0;
    this.lastLineDot = -15;
    this.finishReadyFromCourseSide = false;
    this.lastAnnouncedCountdownSec = 999;
    this.peerProgress.clear();

    if (cfg.startMode === 'countdown') {
      this.status = 'COUNTDOWN';
      const rem = Math.max(0, Math.ceil((cfg.countdownEndEpochMs - Date.now()) / 1000));
      if (rem >= 20) {
        this.cues.onHorn(false);
        this.cues.onToast(
          tr(`Départ régate dans ${rem} s — placez-vous derrière la ligne !`, `Regatta start in ${rem} s — get behind the line!`),
          3.4
        );
      }
    } else {
      this.status = 'READY_FREE';
      this.cues.onToast(
        tr('Départ libre prêt : coupez la ligne pour lancer votre chrono !', 'Free start ready: cross the line to start your timer!'),
        3.2
      );
    }

    this.group.visible = true;
    return { ...cfg };
  }

  public applyRemoteConfig(cfg: RegattaSyncConfig | null): void {
    if (!cfg || !cfg.active) {
      if (this.activeConfig.active) {
        this.clearRace();
      }
      return;
    }
    if (this.activeConfig.active && this.activeConfig.raceId === cfg.raceId) {
      return;
    }
    this.startRace(cfg.courseId, cfg.length, cfg.startMode, cfg.windDirDeg, cfg);
  }

  public setPeerProgress(peerId: string, progress: RegattaPeerProgress | null): void {
    if (!progress) {
      this.peerProgress.delete(peerId);
      return;
    }
    this.peerProgress.set(peerId, progress);
  }

  private rebuildMeshes(): void {
    this.clearMeshes();
    if (!this.layout) return;

    const { line, buoys } = this.layout;

    // Yellow Start/Finish Pin Buoy at port end
    const pinMesh = buildInflatableMarkMesh(true, '');
    pinMesh.group.position.set(line.portPinX, 0, line.portPinZ);
    this.group.add(pinMesh.group);
    this.pinBuoyObj = {
      ...pinMesh,
      x: line.portPinX,
      z: line.portPinZ,
    };

    // Race Committee Launch at starboard end facing course direction
    const rc = buildCommitteeBoatMesh();
    rc.group.position.set(line.rcBoatX, 0, line.rcBoatZ);
    rc.group.rotation.y = -Math.atan2(line.courseDirX, -line.courseDirZ);
    this.group.add(rc.group);
    this.rcBoatGroup = {
      ...rc,
      x: line.rcBoatX,
      z: line.rcBoatZ,
    };

    // High-visibility orange inflatable buoys for all course marks
    for (const m of buoys) {
      const bm = buildInflatableMarkMesh(false, m.shortLabel);
      bm.group.position.set(m.x, 0, m.z);
      this.group.add(bm.group);
      this.floatingMarks.push({
        ...bm,
        x: m.x,
        z: m.z,
      });
    }

    // Bright surface highlight ring around currently active rounding mark
    const ringGeo = new THREE.RingGeometry(12, 16.5, 48);
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0xff9b26,
      transparent: true,
      opacity: 0.55,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.activeHighlightRing = new THREE.Mesh(ringGeo, ringMat);
    this.activeHighlightRing.visible = false;
    this.group.add(this.activeHighlightRing);
  }

  public getStartApproachPose(): RegattaStartPose | null {
    if (!this.layout) return null;
    const { line } = this.layout;
    // Place boat 185 m behind the start line (pre-start side), pointing cleanly toward the line center
    const x = line.centerX - line.courseDirX * 185;
    const z = line.centerZ - line.courseDirZ * 185;
    const safe = ensureWaterPoint(x, z, line.centerX, line.centerZ);
    const heading = Math.atan2(line.courseDirX, -line.courseDirZ);
    return { x: safe.x, z: safe.z, heading };
  }

  private signedLineMetrics(x: number, z: number): { along: number; lateral: number } {
    const line = this.layout!.line;
    const dx = x - line.centerX;
    const dz = z - line.centerZ;
    return {
      along: dx * line.courseDirX + dz * line.courseDirZ,
      lateral: dx * line.starboardDirX + dz * line.starboardDirZ,
    };
  }

  private updateLongRangeSprite(
    title: string,
    sub: string,
    accentHex: string,
    tx: number,
    tz: number,
    cameraPos: THREE.Vector3
  ): void {
    if (!this.showLongRangeLabels) {
      this.markerSprite.visible = false;
      return;
    }
    const key = `${title}|${sub}|${accentHex}`;
    if (this.lastMarkerKey !== key) {
      this.lastMarkerKey = key;
      const canvas = document.createElement('canvas');
      canvas.width = 440;
      canvas.height = 112;
      const ctx = canvas.getContext('2d')!;
      ctx.clearRect(0, 0, canvas.width, canvas.height);

      // Pill body
      const rx = 14, ry = 10, rw = 412, rh = 78, rad = 22;
      ctx.fillStyle = 'rgba(10, 17, 27, 0.84)';
      ctx.strokeStyle = accentHex;
      ctx.lineWidth = 4.5;
      ctx.beginPath();
      ctx.moveTo(rx + rad, ry);
      ctx.lineTo(rx + rw - rad, ry);
      ctx.arcTo(rx + rw, ry, rx + rw, ry + rad, rad);
      ctx.lineTo(rx + rw, ry + rh - rad);
      ctx.arcTo(rx + rw, ry + rh, rx + rw - rad, ry + rh, rad);
      ctx.lineTo(rx + rad, ry + rh);
      ctx.arcTo(rx, ry + rh, rx, ry + rh - rad, rad);
      ctx.lineTo(rx, ry + rad);
      ctx.arcTo(rx, ry, rx + rad, ry, rad);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // Downward pointer triangle
      ctx.fillStyle = accentHex;
      ctx.beginPath();
      ctx.moveTo(canvas.width * 0.5 - 12, ry + rh + 1);
      ctx.lineTo(canvas.width * 0.5 + 12, ry + rh + 1);
      ctx.lineTo(canvas.width * 0.5, ry + rh + 18);
      ctx.closePath();
      ctx.fill();

      ctx.fillStyle = '#ffffff';
      ctx.font = '800 30px Inter, system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(title, canvas.width * 0.5, 36);

      ctx.fillStyle = '#ffd584';
      ctx.font = '700 22px Inter, system-ui, sans-serif';
      ctx.fillText(sub, canvas.width * 0.5, 68);

      if (this.markerTex) this.markerTex.dispose();
      this.markerTex = new THREE.CanvasTexture(canvas);
      this.markerTex.colorSpace = THREE.SRGBColorSpace;
      this.markerMat.map = this.markerTex;
      this.markerMat.needsUpdate = true;
    }

    const dist = Math.hypot(tx - cameraPos.x, tz - cameraPos.z);
    // Scales cleanly from 7m nearby up to 220m at ~2.5 NM so it stays crisp across the Solent!
    const w = Math.max(9.5, Math.min(220, dist * 0.095));
    const h = w * (112 / 440);
    this.markerSprite.scale.set(w, h, 1);
    this.markerSprite.position.set(tx, Math.max(10.5, w * 0.34 + 8.5), tz);
    this.markerSprite.visible = true;
  }

  public update(
    simTime: number,
    dt: number,
    windSpeedKts: number,
    windFromRad: number,
    nightFactor: number,
    boatX: number,
    boatZ: number,
    boatHeadingRad: number,
    cameraPos: THREE.Vector3
  ): RegattaHudSnapshot {
    if (!this.activeConfig.active || !this.layout) {
      return this.getSnapshot(boatX, boatZ, boatHeadingRad);
    }

    // 1. Animate 3D buoys, flags, beacons & Committee Boat bobbing
    const windTravel = windFromRad + Math.PI;
    const beaconFlash = Math.sin(simTime * 3.8) > 0.35;
    const nightCol = nightFactor > 0.25 ? (beaconFlash ? 0xffd35c : 0x553311) : 0x332211;

    const animMark = (obj: FloatingMarkObj, isPin: boolean) => {
      const w = sampleOcean(
        obj.x,
        obj.z,
        simTime,
        windSpeedKts,
        windFromRad,
        getShelterFactor(obj.x, obj.z),
        1.0,
        getOceanSampleDepth(obj.x, obj.z)
      );
      obj.group.position.y = w.height;
      obj.group.rotation.z = -w.normalX * 0.42;
      obj.group.rotation.x = w.normalZ * 0.42;
      obj.flagPivot.rotation.y = -windTravel + Math.sin(simTime * (4.5 + windSpeedKts * 0.2) + obj.x) * 0.24;
      obj.beaconMat.color.setHex(
        nightFactor > 0.25 ? (beaconFlash ? (isPin ? 0xfff59d : 0xff9e33) : 0x552a0c) : isPin ? 0x8a7222 : 0x8c3a12
      );
      void nightCol;
    };

    if (this.pinBuoyObj) animMark(this.pinBuoyObj, true);
    for (const fm of this.floatingMarks) animMark(fm, false);

    if (this.rcBoatGroup) {
      const w = sampleOcean(
        this.rcBoatGroup.x,
        this.rcBoatGroup.z,
        simTime,
        windSpeedKts,
        windFromRad,
        getShelterFactor(this.rcBoatGroup.x, this.rcBoatGroup.z),
        1.0,
        getOceanSampleDepth(this.rcBoatGroup.x, this.rcBoatGroup.z)
      );
      this.rcBoatGroup.group.position.y = w.height - 0.1;
      this.rcBoatGroup.group.rotation.z = -w.normalX * 0.22;
      this.rcBoatGroup.group.rotation.x = w.normalZ * 0.22;
      this.rcBoatGroup.flagPivot.rotation.y =
        -windTravel - this.rcBoatGroup.group.rotation.y + Math.sin(simTime * 5.0) * 0.22;
    }

    // 2. Race State Progression
    const { line, buoys, sequence } = this.layout;
    const metrics = this.signedLineMetrics(boatX, boatZ);
    const onLineLat = Math.abs(metrics.lateral) <= line.halfWidthM + 26;
    const nowMs = Date.now();

    if (this.status === 'READY_FREE') {
      if (this.lastLineDot <= 0 && metrics.along > 0 && onLineLat && metrics.along < 85) {
        this.status = 'RACING';
        this.startedAtMs = nowMs;
        this.elapsedSec = 0;
        this.cues.onHorn(false);
        this.cues.onToast(tr('Top départ ! Chrono lancé 🏁', 'Started! Timer running 🏁'), 2.8);
      }
    } else if (this.status === 'COUNTDOWN') {
      const remMs = this.activeConfig.countdownEndEpochMs - nowMs;
      const remSec = Math.max(0, Math.ceil(remMs / 1000));
      if (remSec < this.lastAnnouncedCountdownSec) {
        this.lastAnnouncedCountdownSec = remSec;
        if (remSec === 10 || (remSec <= 5 && remSec >= 1)) {
          this.cues.onBeep(remSec <= 3);
        }
      }
      if (remMs > 0 && this.lastLineDot <= 0 && metrics.along > 0 && onLineLat && !this.ocsPending) {
        this.ocsPending = true;
        this.cues.onBeep(false);
        this.cues.onToast(
          tr('Départ anticipé ! Repassez derrière la ligne ou +10 s', 'Over early (OCS)! Dip back or +10 s penalty'),
          3.2
        );
      }
      if (this.ocsPending && metrics.along <= 0) {
        this.ocsPending = false;
        this.cues.onToast(tr('Ligne réparée — prêt pour le top !', 'Line cleared — ready for the horn!'), 2.2);
      }
      if (remMs <= 0) {
        this.status = 'RACING';
        this.startedAtMs = this.activeConfig.countdownEndEpochMs;
        this.elapsedSec = Math.max(0, (nowMs - this.startedAtMs) / 1000);
        this.cues.onHorn(false);
        this.cues.onToast(
          this.ocsPending
            ? tr('TOP DÉPART ! (Départ anticipé non réparé : +10 s)', 'START! (Uncleared OCS: +10 s penalty)')
            : tr('TOP DÉPART ! Bonne régate ⛵', 'START! Have a great race ⛵'),
          3.2
        );
      }
    } else if (this.status === 'RACING') {
      this.elapsedSec += Math.min(0.2, Math.max(0, dt));

      // Clear or finalize OCS penalty early on Leg 1
      if (this.ocsPending) {
        if (metrics.along <= 0) {
          this.ocsPending = false;
          this.cues.onToast(tr('Pénalité OCS effacée !', 'OCS cleared!'), 2.2);
        } else if (metrics.along > 125) {
          this.ocsPending = false;
          this.ocsPenaltySec = 10;
          this.cues.onToast(tr('Pénalité départ anticipé (+10 s)', 'Early start penalty (+10 s)'), 2.8);
        }
      }

      if (this.nextMarkIdx < sequence.length) {
        const mark = buoys[sequence[this.nextMarkIdx]];
        const dMark = Math.hypot(boatX - mark.x, boatZ - mark.z);
        if (dMark <= mark.roundingRadiusM) {
          this.splitsSec.push(this.elapsedSec + this.ocsPenaltySec);
          this.nextMarkIdx += 1;
          this.cues.onMarkChime();
          const markName = tr(mark.labelFr, mark.labelEn);
          if (this.nextMarkIdx >= sequence.length) {
            this.finishReadyFromCourseSide = metrics.along > 15;
            this.cues.onToast(
              tr(`${markName} enroulée ! Cap sur l’arrivée 🏁`, `${markName} rounded! Head for Finish 🏁`),
              3.2
            );
          } else {
            const nxt = buoys[sequence[this.nextMarkIdx]];
            this.cues.onToast(
              tr(
                `${markName} validée — cap sur ${nxt.labelFr}`,
                `${markName} rounded — next: ${nxt.labelEn}`
              ),
              3.0
            );
          }
        }
      } else {
        // Heading back across finish line (from course side along > 0 across to <= 0, OR crossing either direction within 95m if approached from course)
        if (metrics.along > 15) {
          this.finishReadyFromCourseSide = true;
        }
        const crossedFinish =
          (this.finishReadyFromCourseSide && this.lastLineDot > 0 && metrics.along <= 0 && Math.abs(metrics.lateral) <= line.halfWidthM + 35) ||
          (this.lastLineDot <= 0 && metrics.along > 0 && Math.abs(metrics.lateral) <= line.halfWidthM + 35 && Math.hypot(boatX - line.centerX, boatZ - line.centerZ) < 110);

        if (crossedFinish) {
          this.status = 'FINISHED';
          this.finishSec = this.elapsedSec + this.ocsPenaltySec;
          this.finishedAtMs = nowMs;
          this.cues.onHorn(true);
          const isNewBest = saveRecord(this.layout.courseId, this.layout.length, this.finishSec);
          const mm = Math.floor(this.finishSec / 60);
          const ss = (this.finishSec % 60).toFixed(1).padStart(4, '0');
          this.cues.onToast(
            isNewBest
              ? tr(`🏆 ARRIVÉE ! Nouveau record : ${mm}:${ss}`, `🏆 FINISH! New record: ${mm}:${ss}`)
              : tr(`🏁 ARRIVÉE ! Temps : ${mm}:${ss}`, `🏁 FINISH! Time: ${mm}:${ss}`),
            4.5
          );
        }
      }
    }

    this.lastLineDot = metrics.along;

    // 3. Position Long-Range 3D Floating Marker Pill & Surface Ring on Active Target
    const snap = this.getSnapshot(boatX, boatZ, boatHeadingRad);
    if (snap.activeMarkWorld && this.status !== 'FINISHED') {
      const tx = snap.activeMarkWorld.x;
      const tz = snap.activeMarkWorld.z;
      const isMark = this.status === 'RACING' && this.nextMarkIdx < sequence.length;
      const accent = isMark ? '#ff7b24' : '#f0c76e';
      const title = `${snap.nextTargetLabel} · ${snap.nextDistNm.toFixed(2)} NM`;
      const sub = snap.nextRoundingHint || tr('Couper la ligne', 'Cross the line');
      this.updateLongRangeSprite(title, sub, accent, tx, tz, cameraPos);

      if (this.activeHighlightRing) {
        this.activeHighlightRing.visible = true;
        this.activeHighlightRing.position.set(tx, 0.35, tz);
        const pulse = 1.0 + 0.16 * Math.sin(simTime * 3.5);
        this.activeHighlightRing.scale.setScalar(pulse);
      }
    } else {
      this.markerSprite.visible = false;
      if (this.activeHighlightRing) this.activeHighlightRing.visible = false;
    }

    return snap;
  }

  public getSnapshot(boatX: number, boatZ: number, boatHeadingRad: number): RegattaHudSnapshot {
    if (!this.activeConfig.active || !this.layout) {
      return {
        active: false,
        raceId: '',
        courseId: this.activeConfig.courseId,
        length: this.activeConfig.length,
        startMode: this.activeConfig.startMode,
        status: 'IDLE',
        countdownRemainingSec: 0,
        elapsedSec: 0,
        finishSec: null,
        ocsPending: false,
        ocsPenaltySec: 0,
        nextMarkIdx: 0,
        totalMarks: 0,
        nextTargetLabel: '',
        nextRoundingHint: '',
        nextDistNm: 0,
        nextBearingDeg: 0,
        relBearingDeg: 0,
        splitsSec: [],
        bestRecordSec: null,
        showLongRangeLabels: this.showLongRangeLabels,
        layout: null,
        activeMarkWorld: null,
      };
    }

    const { line, buoys, sequence } = this.layout;
    let tx = line.centerX;
    let tz = line.centerZ;
    let nextTargetLabel = tr('DÉPART', 'START');
    let nextRoundingHint = tr('Couper entre comité & bouée jaune', 'Cross between RC boat & yellow pin');

    if (this.status === 'RACING') {
      if (this.nextMarkIdx < sequence.length) {
        const m = buoys[sequence[this.nextMarkIdx]];
        tx = m.x;
        tz = m.z;
        nextTargetLabel = tr(`BOUÉE ${this.nextMarkIdx + 1}`, `MARK ${this.nextMarkIdx + 1}`);
        nextRoundingHint =
          m.roundingSide === 'port'
            ? tr('Laisser à BÂBORD', 'Leave to PORT')
            : tr('Laisser à TRIBORD', 'Leave to STARBOARD');
      } else {
        nextTargetLabel = tr('ARRIVÉE', 'FINISH');
        nextRoundingHint = tr('Ligne entre comité & bouée jaune', 'Finish between RC boat & yellow pin');
      }
    } else if (this.status === 'FINISHED') {
      nextTargetLabel = tr('TERMINÉ', 'FINISHED');
      nextRoundingHint = '';
    }

    const dx = tx - boatX;
    const dz = tz - boatZ;
    const distM = Math.hypot(dx, dz);
    const bearingDeg = wrapDeg((Math.atan2(dx, -dz) * 180) / Math.PI);
    const headingDeg = wrapDeg((boatHeadingRad * 180) / Math.PI);
    const relBearingDeg = wrapDeg(bearingDeg - headingDeg);

    const countdownRemainingSec =
      this.status === 'COUNTDOWN'
        ? Math.max(0, (this.activeConfig.countdownEndEpochMs - Date.now()) / 1000)
        : 0;

    const recs = loadRecords();
    const rec = recs[recordKey(this.layout.courseId, this.layout.length)];

    return {
      active: true,
      raceId: this.activeConfig.raceId,
      courseId: this.layout.courseId,
      length: this.layout.length,
      startMode: this.activeConfig.startMode,
      status: this.status,
      countdownRemainingSec,
      elapsedSec: this.elapsedSec,
      finishSec: this.finishSec,
      ocsPending: this.ocsPending,
      ocsPenaltySec: this.ocsPenaltySec,
      nextMarkIdx: this.nextMarkIdx,
      totalMarks: sequence.length,
      nextTargetLabel,
      nextRoundingHint,
      nextDistNm: distM / 1852,
      nextBearingDeg: bearingDeg,
      relBearingDeg,
      splitsSec: [...this.splitsSec],
      bestRecordSec: typeof rec === 'number' ? rec : null,
      showLongRangeLabels: this.showLongRangeLabels,
      layout: this.layout,
      activeMarkWorld: { x: tx, z: tz },
    };
  }

  public getSelfProgress(boatX: number, boatZ: number): RegattaPeerProgress | null {
    if (!this.activeConfig.active || !this.layout) return null;
    const { line, buoys, sequence } = this.layout;
    let tx = line.centerX;
    let tz = line.centerZ;
    if (this.status === 'RACING' && this.nextMarkIdx < sequence.length) {
      const m = buoys[sequence[this.nextMarkIdx]];
      tx = m.x;
      tz = m.z;
    }
    return {
      raceId: this.activeConfig.raceId,
      status: this.status,
      nextMarkIdx: this.nextMarkIdx,
      totalMarks: sequence.length,
      distToNextM: Math.round(Math.hypot(tx - boatX, tz - boatZ)),
      startedAtMs: this.startedAtMs,
      elapsedSec: Number(this.elapsedSec.toFixed(1)),
      finishSec: this.finishSec !== null ? Number(this.finishSec.toFixed(1)) : null,
      finishedAtMs: this.finishedAtMs,
      ocsPenaltySec: this.ocsPenaltySec,
    };
  }

  public getStandings(
    selfName: string,
    boatX: number,
    boatZ: number,
    peers: Array<{ id: string; name: string }>
  ): RegattaStanding[] {
    if (!this.activeConfig.active || !this.layout) return [];
    const list: RegattaStanding[] = [];
    const selfProg = this.getSelfProgress(boatX, boatZ);
    if (selfProg) {
      list.push({
        id: 'self',
        name: selfName,
        isSelf: true,
        ...selfProg,
      });
    }
    for (const p of peers) {
      const pr = this.peerProgress.get(p.id);
      if (pr && pr.raceId === this.activeConfig.raceId) {
        list.push({
          id: p.id,
          name: p.name,
          isSelf: false,
          status: pr.status,
          nextMarkIdx: pr.nextMarkIdx,
          totalMarks: pr.totalMarks,
          distToNextM: pr.distToNextM,
          elapsedSec: pr.elapsedSec,
          finishSec: pr.finishSec,
          finishedAtMs: pr.finishedAtMs,
          startedAtMs: pr.startedAtMs,
          ocsPenaltySec: pr.ocsPenaltySec,
        });
      }
    }

    list.sort((a, b) => {
      const rankGroup = (s: RegattaStatus) =>
        s === 'FINISHED' ? 0 : s === 'RACING' ? 1 : 2;
      const ga = rankGroup(a.status);
      const gb = rankGroup(b.status);
      if (ga !== gb) return ga - gb;
      if (ga === 0) {
        return (a.finishedAtMs ?? 1e15) - (b.finishedAtMs ?? 1e15);
      }
      if (ga === 1) {
        if (b.nextMarkIdx !== a.nextMarkIdx) return b.nextMarkIdx - a.nextMarkIdx;
        return a.distToNextM - b.distToNextM;
      }
      return a.distToNextM - b.distToNextM;
    });

    return list;
  }
}
