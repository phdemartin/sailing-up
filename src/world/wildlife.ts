import * as THREE from 'three';
import { FASTNET_ROCK_POS, MapId, SOLENT_LANDMARKS } from './mapConfig';
import { sampleOcean } from './ocean';
import { getTerrainHeight } from './terrainData';
import { QualityProfile } from '../graphicsQuality';

type BirdSpecies = 'gull' | 'gannet' | 'fulmar' | 'frigate' | 'pelican';

interface BirdAgent {
  species: BirdSpecies;
  instanceIdx: number;
  centerX: number;
  centerZ: number;
  baseCenterX: number;
  baseCenterZ: number;
  radius: number;
  altitude: number;
  speed: number;
  phase: number;
  flapFreq: number;
  glideBias: number;
  isEscort: boolean;
  divePeriod: number;
  divePhase: number;
}

interface BirdGroupBatch {
  species: BirdSpecies;
  mesh: THREE.InstancedMesh;
  aAnim: THREE.InstancedBufferAttribute;
  agents: BirdAgent[];
}

interface DolphinState {
  phase: number;
  lateralOffset: number;
  forwardOffset: number;
  prevRelY: number;
  ringAge: number;
  ringX: number;
  ringZ: number;
  ringActive: boolean;
}

interface FishAgent {
  angleOffset: number;
  radius: number;
  bobPhase: number;
  speedMul: number;
  scale: number;
  depthFrac: number;
}

function pushTri(
  pos: number[],
  col: number[],
  ax: number,
  ay: number,
  az: number,
  cA: [number, number, number],
  bx: number,
  by: number,
  bz: number,
  cB: [number, number, number],
  cx: number,
  cy: number,
  cz: number,
  cC: [number, number, number]
): void {
  pos.push(ax, ay, az, bx, by, bz, cx, cy, cz);
  col.push(cA[0], cA[1], cA[2], cB[0], cB[1], cB[2], cC[0], cC[1], cC[2]);
}

function finalizeColoredGeometry(pos: number[], col: number[]): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  return geo;
}

function buildBirdGeometry(species: BirdSpecies): THREE.BufferGeometry {
  const pos: number[] = [];
  const col: number[] = [];

  const isFrigate = species === 'frigate';
  const isGannet = species === 'gannet';
  const isFulmar = species === 'fulmar';
  const isPelican = species === 'pelican';

  const halfSpan = isFrigate ? 1.09 : isPelican ? 0.96 : isGannet ? 0.94 : isFulmar ? 0.57 : 0.73;
  const elbowX = halfSpan * (isFrigate ? 0.44 : 0.46);
  const bodyW = isPelican ? 0.14 : isFrigate ? 0.10 : 0.11;
  const noseZ = isPelican ? 0.64 : isGannet ? 0.48 : 0.40;
  const neckZ = isPelican ? 0.34 : 0.24;
  const chestZ = 0.14;
  const rumpZ = -0.28;
  const tailZ = isFrigate ? -0.74 : -0.52;

  const white: [number, number, number] = [0.95, 0.96, 0.98];
  const goldHead: [number, number, number] = [0.96, 0.80, 0.42];
  const yellowBill: [number, number, number] = [0.92, 0.72, 0.22];
  const mantleGrey: [number, number, number] = isFulmar ? [0.64, 0.68, 0.72] : [0.58, 0.63, 0.69];
  const charcoal: [number, number, number] = [0.14, 0.16, 0.20];
  const frigateBlk: [number, number, number] = [0.10, 0.11, 0.14];
  const pelicanBrn: [number, number, number] = [0.40, 0.33, 0.26];
  const pelicanCream: [number, number, number] = [0.88, 0.84, 0.74];
  const pelicanBill: [number, number, number] = [0.84, 0.54, 0.24];

  const cBody = isFrigate ? frigateBlk : isPelican ? pelicanBrn : isFulmar ? [0.88, 0.90, 0.92] as [number, number, number] : white;
  const cHead = isFrigate ? frigateBlk : isGannet ? goldHead : isPelican ? pelicanCream : cBody;
  const cBeak = isFrigate ? charcoal : isPelican ? pelicanBill : isGannet ? [0.42, 0.48, 0.54] as [number, number, number] : yellowBill;
  const cInner = isFrigate ? frigateBlk : isPelican ? pelicanBrn : isGannet ? white : mantleGrey;
  const cOuter = isFrigate ? frigateBlk : isPelican ? [0.24, 0.20, 0.17] as [number, number, number] : isFulmar ? [0.46, 0.50, 0.56] as [number, number, number] : charcoal;

  // Streamlined 3D body prism + head + spear beak
  const ridgeY = bodyW * 0.68;
  const bellyY = -bodyW * 0.52;
  // Upper torso (left & right ridges from neck to rump)
  pushTri(pos, col, 0, ridgeY, neckZ, cHead, -bodyW, 0, chestZ, cBody, 0, ridgeY, rumpZ, cBody);
  pushTri(pos, col, -bodyW, 0, chestZ, cBody, -bodyW * 0.5, 0, rumpZ, cBody, 0, ridgeY, rumpZ, cBody);
  pushTri(pos, col, 0, ridgeY, neckZ, cHead, 0, ridgeY, rumpZ, cBody, bodyW, 0, chestZ, cBody);
  pushTri(pos, col, bodyW, 0, chestZ, cBody, 0, ridgeY, rumpZ, cBody, bodyW * 0.5, 0, rumpZ, cBody);

  // Belly keel
  pushTri(pos, col, 0, bellyY, chestZ, white, 0, 0, neckZ, cHead, -bodyW, 0, chestZ, cBody);
  pushTri(pos, col, 0, bellyY, chestZ, white, bodyW, 0, chestZ, cBody, 0, 0, neckZ, cHead);
  pushTri(pos, col, 0, bellyY, chestZ, white, -bodyW, 0, chestZ, cBody, 0, 0, rumpZ, cBody);
  pushTri(pos, col, 0, bellyY, chestZ, white, 0, 0, rumpZ, cBody, bodyW, 0, chestZ, cBody);

  // Beak pyramid
  const beakBaseW = bodyW * 0.36;
  pushTri(pos, col, -beakBaseW, 0, neckZ, cHead, 0, 0, noseZ, cBeak, 0, ridgeY * 0.55, neckZ, cHead);
  pushTri(pos, col, 0, ridgeY * 0.55, neckZ, cHead, 0, 0, noseZ, cBeak, beakBaseW, 0, neckZ, cHead);

  // Tail (deeply forked for frigatebird, broad wedge for gulls/pelicans/gannets)
  if (isFrigate) {
    pushTri(pos, col, -bodyW * 0.45, 0, rumpZ, frigateBlk, -0.18, 0.02, tailZ, frigateBlk, 0, 0, rumpZ - 0.18, frigateBlk);
    pushTri(pos, col, bodyW * 0.45, 0, rumpZ, frigateBlk, 0, 0, rumpZ - 0.18, frigateBlk, 0.18, 0.02, tailZ, frigateBlk);
  } else {
    const tailHalfW = isPelican ? 0.18 : 0.14;
    const cTail = isGannet || !isPelican ? (isFulmar ? mantleGrey : white) : pelicanBrn;
    pushTri(pos, col, -bodyW * 0.4, 0, rumpZ, cTail, -tailHalfW, 0.02, tailZ, cTail, tailHalfW, 0.02, tailZ, cTail);
    pushTri(pos, col, -bodyW * 0.4, 0, rumpZ, cTail, tailHalfW, 0.02, tailZ, cTail, bodyW * 0.4, 0, rumpZ, cTail);
  }

  // Swept articulated wings (-X left, +X right)
  const elbowLeadZ = isFrigate ? 0.18 : 0.12;
  const elbowTrailZ = -0.14;
  const elbowY = isFrigate ? 0.08 : 0.04;
  const tipZ = isFrigate ? -0.44 : isGannet ? -0.26 : -0.18;
  const tipTrailZ = tipZ - (isPelican ? 0.16 : 0.10);
  const tipY = isFrigate ? -0.04 : 0.02;

  for (const s of [-1, 1]) {
    const shX = s * bodyW * 0.85;
    const elX = s * elbowX;
    const tX = s * halfSpan;

    // Inner arm (2 tris)
    if (s > 0) {
      pushTri(pos, col, shX, 0.01, chestZ, cInner, shX, 0.0, rumpZ * 0.55, cInner, elX, elbowY, elbowLeadZ, cInner);
      pushTri(pos, col, shX, 0.0, rumpZ * 0.55, cInner, elX, elbowY, elbowTrailZ, cInner, elX, elbowY, elbowLeadZ, cInner);
      // Outer hand + dark wingtip (2 tris)
      pushTri(pos, col, elX, elbowY, elbowLeadZ, cInner, elX, elbowY, elbowTrailZ, cInner, tX, tipY, tipZ, cOuter);
      pushTri(pos, col, elX, elbowY, elbowTrailZ, cInner, tX, tipY, tipTrailZ, cOuter, tX, tipY, tipZ, cOuter);
    } else {
      pushTri(pos, col, shX, 0.01, chestZ, cInner, elX, elbowY, elbowLeadZ, cInner, shX, 0.0, rumpZ * 0.55, cInner);
      pushTri(pos, col, shX, 0.0, rumpZ * 0.55, cInner, elX, elbowY, elbowLeadZ, cInner, elX, elbowY, elbowTrailZ, cInner);
      pushTri(pos, col, elX, elbowY, elbowLeadZ, cInner, tX, tipY, tipZ, cOuter, elX, elbowY, elbowTrailZ, cInner);
      pushTri(pos, col, elX, elbowY, elbowTrailZ, cInner, tX, tipY, tipZ, cOuter, tX, tipY, tipTrailZ, cOuter);
    }
  }

  return finalizeColoredGeometry(pos, col);
}

function buildDolphinGeometry(): THREE.BufferGeometry {
  const pos: number[] = [];
  const col: number[] = [];

  // Fusiform stations along +Z (tail -1.16 to rostrum tip +1.12)
  const sections: Array<{ z: number; rx: number; ryTop: number; ryBot: number }> = [
    { z: -1.15, rx: 0.035, ryTop: 0.035, ryBot: -0.035 },
    { z: -0.82, rx: 0.085, ryTop: 0.095, ryBot: -0.085 },
    { z: -0.40, rx: 0.165, ryTop: 0.195, ryBot: -0.155 },
    { z: 0.05, rx: 0.215, ryTop: 0.240, ryBot: -0.190 },
    { z: 0.48, rx: 0.185, ryTop: 0.215, ryBot: -0.175 },
    { z: 0.80, rx: 0.115, ryTop: 0.140, ryBot: -0.095 },
    { z: 0.96, rx: 0.060, ryTop: 0.055, ryBot: -0.055 },
    { z: 1.12, rx: 0.024, ryTop: 0.018, ryBot: -0.022 },
  ];

  const cDorsal: [number, number, number] = [0.20, 0.28, 0.37];
  const cFlank: [number, number, number] = [0.46, 0.56, 0.65];
  const cBelly: [number, number, number] = [0.88, 0.92, 0.95];

  const ringAngles = [
    { a: Math.PI * 0.5, c: cDorsal },
    { a: Math.PI * 0.22, c: cDorsal },
    { a: 0, c: cFlank },
    { a: -Math.PI * 0.25, c: cBelly },
    { a: -Math.PI * 0.5, c: cBelly },
    { a: -Math.PI * 0.75, c: cBelly },
    { a: Math.PI, c: cFlank },
    { a: Math.PI * 0.78, c: cDorsal },
  ];

  const pt = (s: (typeof sections)[number], ang: number): [number, number, number] => {
    const sx = Math.cos(ang);
    const sy = Math.sin(ang);
    return [sx * s.rx, sy >= 0 ? sy * s.ryTop : -sy * s.ryBot, s.z];
  };

  for (let i = 0; i < sections.length - 1; i++) {
    const s0 = sections[i];
    const s1 = sections[i + 1];
    for (let j = 0; j < ringAngles.length; j++) {
      const jn = (j + 1) % ringAngles.length;
      const p00 = pt(s0, ringAngles[j].a);
      const p01 = pt(s0, ringAngles[jn].a);
      const p10 = pt(s1, ringAngles[j].a);
      const p11 = pt(s1, ringAngles[jn].a);
      const c0 = ringAngles[j].c;
      const c1 = ringAngles[jn].c;
      pushTri(pos, col, p00[0], p00[1], p00[2], c0, p10[0], p10[1], p10[2], c0, p11[0], p11[1], p11[2], c1);
      pushTri(pos, col, p00[0], p00[1], p00[2], c0, p11[0], p11[1], p11[2], c1, p01[0], p01[1], p01[2], c1);
    }
  }

  // Snout cap
  const front = sections[sections.length - 1];
  for (let j = 0; j < ringAngles.length; j++) {
    const jn = (j + 1) % ringAngles.length;
    const p0 = pt(front, ringAngles[j].a);
    const p1 = pt(front, ringAngles[jn].a);
    pushTri(pos, col, p0[0], p0[1], p0[2], cFlank, 0, -0.004, front.z + 0.05, cDorsal, p1[0], p1[1], p1[2], cFlank);
  }

  // Curved Dorsal Fin
  pushTri(pos, col, -0.025, 0.21, 0.14, cDorsal, 0, 0.45, -0.14, cDorsal, -0.025, 0.17, -0.22, cDorsal);
  pushTri(pos, col, 0.025, 0.21, 0.14, cDorsal, 0.025, 0.17, -0.22, cDorsal, 0, 0.45, -0.14, cDorsal);
  pushTri(pos, col, -0.025, 0.21, 0.14, cDorsal, 0.025, 0.21, 0.14, cDorsal, 0, 0.45, -0.14, cDorsal);

  // Swept Pectoral Flippers (-X & +X)
  for (const s of [-1, 1]) {
    const rootX = s * 0.16;
    const tipX = s * 0.44;
    if (s > 0) {
      pushTri(pos, col, rootX, -0.08, 0.34, cDorsal, rootX, -0.10, 0.12, cFlank, tipX, -0.20, 0.02, cDorsal);
      pushTri(pos, col, rootX, -0.10, 0.12, cFlank, rootX, -0.08, 0.34, cDorsal, tipX, -0.20, 0.02, cDorsal);
    } else {
      pushTri(pos, col, rootX, -0.08, 0.34, cDorsal, tipX, -0.20, 0.02, cDorsal, rootX, -0.10, 0.12, cFlank);
      pushTri(pos, col, rootX, -0.10, 0.12, cFlank, tipX, -0.20, 0.02, cDorsal, rootX, -0.08, 0.34, cDorsal);
    }
  }

  // Horizontal Crescent Tail Fluke
  for (const s of [-1, 1]) {
    const tipX = s * 0.34;
    if (s > 0) {
      pushTri(pos, col, 0, 0.015, -1.12, cDorsal, 0, 0.0, -1.24, cDorsal, tipX, 0.01, -1.32, cDorsal);
      pushTri(pos, col, 0, -0.015, -1.12, cDorsal, tipX, 0.01, -1.32, cDorsal, 0, 0.0, -1.24, cDorsal);
    } else {
      pushTri(pos, col, 0, 0.015, -1.12, cDorsal, tipX, 0.01, -1.32, cDorsal, 0, 0.0, -1.24, cDorsal);
      pushTri(pos, col, 0, -0.015, -1.12, cDorsal, 0, 0.0, -1.24, cDorsal, tipX, 0.01, -1.32, cDorsal);
    }
  }

  return finalizeColoredGeometry(pos, col);
}

function buildFishGeometry(): THREE.BufferGeometry {
  const pos: number[] = [];
  const col: number[] = [];
  // Sleek 0.50m fish facing +Z, colored neutrally so instanceColor tints whole schools cleanly
  const top: [number, number, number] = [0.68, 0.80, 0.90];
  const mid: [number, number, number] = [0.92, 0.96, 1.0];
  const fin: [number, number, number] = [0.76, 0.84, 0.92];

  // Lateral diamond-fusiform body
  pushTri(pos, col, 0, 0.06, 0.08, top, 0, 0, 0.25, mid, -0.035, 0, 0.04, mid);
  pushTri(pos, col, 0, 0.06, 0.08, top, -0.035, 0, 0.04, mid, 0, 0, -0.18, top);
  pushTri(pos, col, 0, -0.055, 0.08, mid, -0.035, 0, 0.04, mid, 0, 0, 0.25, mid);
  pushTri(pos, col, 0, -0.055, 0.08, mid, 0, 0, -0.18, top, -0.035, 0, 0.04, mid);

  pushTri(pos, col, 0, 0.06, 0.08, top, 0.035, 0, 0.04, mid, 0, 0, 0.25, mid);
  pushTri(pos, col, 0, 0.06, 0.08, top, 0, 0, -0.18, top, 0.035, 0, 0.04, mid);
  pushTri(pos, col, 0, -0.055, 0.08, mid, 0, 0, 0.25, mid, 0.035, 0, 0.04, mid);
  pushTri(pos, col, 0, -0.055, 0.08, mid, 0.035, 0, 0.04, mid, 0, 0, -0.18, top);

  // Forked vertical tail fin & tiny dorsal fin
  pushTri(pos, col, 0, 0, -0.16, fin, 0, 0.07, -0.27, fin, 0, -0.07, -0.27, fin);
  pushTri(pos, col, 0, 0.05, 0.04, top, 0, 0.11, -0.04, fin, 0, 0.03, -0.08, top);

  return finalizeColoredGeometry(pos, col);
}

function buildRayGeometry(): THREE.BufferGeometry {
  const pos: number[] = [];
  const col: number[] = [];
  const back: [number, number, number] = [0.10, 0.17, 0.28];
  const spot: [number, number, number] = [0.58, 0.72, 0.85];
  const belly: [number, number, number] = [0.86, 0.88, 0.85];

  // Diamond eagle-ray disc spanning x = ±0.92, nose +0.58, rear disc -0.44, whip tail -1.35
  const wingZ = 0.06;
  const rearZ = -0.42;
  const noseZ = 0.56;
  const spanX = 0.92;

  for (const s of [-1, 1]) {
    const wx = s * spanX;
    const mx = s * 0.42;
    if (s > 0) {
      pushTri(pos, col, 0, 0.07, noseZ * 0.4, spot, 0, 0.08, 0, back, wx, 0.0, wingZ, back);
      pushTri(pos, col, 0, 0.08, 0, back, 0, 0.04, rearZ, spot, wx, 0.0, wingZ, back);
      pushTri(pos, col, 0, -0.05, noseZ * 0.4, belly, wx, 0.0, wingZ, belly, 0, -0.05, 0, belly);
      pushTri(pos, col, 0, -0.05, 0, belly, wx, 0.0, wingZ, belly, 0, -0.04, rearZ, belly);
    } else {
      pushTri(pos, col, 0, 0.07, noseZ * 0.4, spot, wx, 0.0, wingZ, back, 0, 0.08, 0, back);
      pushTri(pos, col, 0, 0.08, 0, back, wx, 0.0, wingZ, back, 0, 0.04, rearZ, spot);
      pushTri(pos, col, 0, -0.05, noseZ * 0.4, belly, 0, -0.05, 0, belly, wx, 0.0, wingZ, belly);
      pushTri(pos, col, 0, -0.05, 0, belly, 0, -0.04, rearZ, belly, wx, 0.0, wingZ, belly);
    }
    void mx;
  }
  // Head snout lobe & long whip tail
  pushTri(pos, col, -0.14, 0.02, 0.26, back, 0.14, 0.02, 0.26, back, 0, 0.02, noseZ, back);
  pushTri(pos, col, -0.04, 0.02, rearZ, back, 0.04, 0.02, rearZ, back, 0, 0.0, -1.35, back);

  return finalizeColoredGeometry(pos, col);
}

function buildTurtleGeometry(): THREE.BufferGeometry {
  const pos: number[] = [];
  const col: number[] = [];
  const shell: [number, number, number] = [0.22, 0.34, 0.20];
  const shellRim: [number, number, number] = [0.38, 0.44, 0.24];
  const skin: [number, number, number] = [0.34, 0.44, 0.26];

  // Domed octagonal carapace (0.95m long, 0.72m wide)
  const rx = 0.34;
  const rz = 0.46;
  const topY = 0.16;
  const rimY = 0.02;
  const steps = 8;
  for (let i = 0; i < steps; i++) {
    const a0 = (i / steps) * Math.PI * 2;
    const a1 = ((i + 1) / steps) * Math.PI * 2;
    pushTri(
      pos,
      col,
      0,
      topY,
      0,
      shell,
      Math.sin(a0) * rx,
      rimY,
      Math.cos(a0) * rz,
      shellRim,
      Math.sin(a1) * rx,
      rimY,
      Math.cos(a1) * rz,
      shellRim
    );
  }
  // Head (+Z)
  pushTri(pos, col, -0.09, 0.02, 0.42, skin, 0.09, 0.02, 0.42, skin, 0, 0.06, 0.64, skin);
  pushTri(pos, col, -0.09, 0.02, 0.42, skin, 0, 0.06, 0.64, skin, 0, -0.03, 0.62, skin);
  // Wide front flippers + smaller hind flippers
  for (const s of [-1, 1]) {
    if (s > 0) {
      pushTri(pos, col, s * 0.24, 0.01, 0.28, skin, s * 0.22, 0.01, 0.08, skin, s * 0.66, -0.02, 0.04, skin);
      pushTri(pos, col, s * 0.16, 0.0, -0.34, skin, s * 0.10, 0.0, -0.46, skin, s * 0.34, -0.01, -0.58, skin);
    } else {
      pushTri(pos, col, s * 0.24, 0.01, 0.28, skin, s * 0.66, -0.02, 0.04, skin, s * 0.22, 0.01, 0.08, skin);
      pushTri(pos, col, s * 0.16, 0.0, -0.34, skin, s * 0.34, -0.01, -0.58, skin, s * 0.10, 0.0, -0.46, skin);
    }
  }
  return finalizeColoredGeometry(pos, col);
}

function createSplashRingTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const half = size * 0.5;
  ctx.clearRect(0, 0, size, size);

  let seed = 3191;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };

  // Very subtle outer ripple sheen
  const outer = ctx.createRadialGradient(half, half, size * 0.14, half, half, half * 0.92);
  outer.addColorStop(0.0, 'rgba(235, 245, 255, 0.0)');
  outer.addColorStop(0.45, 'rgba(225, 240, 250, 0.18)');
  outer.addColorStop(0.70, 'rgba(215, 232, 245, 0.12)');
  outer.addColorStop(1.0, 'rgba(215, 232, 245, 0.0)');
  ctx.fillStyle = outer;
  ctx.fillRect(0, 0, size, size);

  // Broken organic crescent foam arcs (avoid uniform neon donut ring)
  ctx.lineCap = 'round';
  for (let i = 0; i < 16; i++) {
    const r = size * (0.16 + rand() * 0.24);
    const a0 = rand() * Math.PI * 2;
    const span = 0.35 + rand() * 0.75;
    ctx.strokeStyle = `rgba(245, 250, 255, ${(0.16 + rand() * 0.28).toFixed(2)})`;
    ctx.lineWidth = 1.6 + rand() * 2.8;
    ctx.beginPath();
    ctx.arc(half + (rand() - 0.5) * 4, half + (rand() - 0.5) * 4, r, a0, a0 + span);
    ctx.stroke();
  }

  // Fine scattered foam bubbles & surface droplets
  for (let i = 0; i < 65; i++) {
    const ang = rand() * Math.PI * 2;
    const rad = Math.pow(rand(), 0.7) * half * 0.85;
    const px = half + Math.cos(ang) * rad;
    const py = half + Math.sin(ang) * rad;
    const pr = 0.8 + rand() * 2.4;
    ctx.fillStyle = `rgba(245, 252, 255, ${(0.18 + rand() * 0.36).toFixed(2)})`;
    ctx.beginPath();
    ctx.arc(px, py, pr, 0, Math.PI * 2);
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Manages regional seabirds, bow-riding porpoising dolphins, and shallow-water marine life
 * across Fastnet, Kerrera and St. Barthélemy with instanced GPU animation.
 */
export class WildlifeSystem {
  private readonly mapId: MapId;
  private readonly sharedUniforms = {
    uTime: { value: 0 },
  };
  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.Material[] = [];
  private readonly textures: THREE.Texture[] = [];

  private readonly birdBatches: BirdGroupBatch[] = [];

  private dolphinMesh: THREE.InstancedMesh | null = null;
  private readonly dolphins: DolphinState[] = [];
  private readonly splashRings: THREE.Mesh[] = [];
  private dolphinGroup: THREE.Group | null = null;

  private fishMesh: THREE.InstancedMesh | null = null;
  private readonly fishAgents: FishAgent[] = [];
  private rayMesh: THREE.InstancedMesh | null = null;
  private turtleMesh: THREE.InstancedMesh | null = null;

  private readonly dummy = new THREE.Object3D();
  private readonly zeroMat = new THREE.Matrix4().makeScale(0, 0, 0);
  private qualityDensity = 1.0;

  // Irregular surprise dolphin encounter scheduler
  private dolphinPhase: 'waiting' | 'active' = 'waiting';
  private dolphinTimer: number;
  private dolphinAlpha = 0;
  private dolphinActiveCount = 3;

  // Coastal-focused & occasional open-sea bird escort scheduler
  private escortPhase: 'waiting' | 'active' = 'waiting';
  private escortTimer = 20 + Math.random() * 35;
  private escortAlpha = 0;
  private escortMaxShown = 2;

  constructor(worldGroup: THREE.Group, aboveWaterGroup: THREE.Group, mapId: MapId) {
    this.mapId = mapId;
    this.dolphinTimer =
      mapId === 'stbarth' ? 50 + Math.random() * 70 : 35 + Math.random() * 50;
    this.initBirds(aboveWaterGroup);
    this.initDolphins(worldGroup);
    this.initMarineLife(worldGroup);
  }

  private isNearLand(x: number, z: number): boolean {
    if (getTerrainHeight(x, z) > -26.0) return true;
    if (
      this.mapId === 'fastnet' &&
      Math.hypot(x - FASTNET_ROCK_POS.x, z - FASTNET_ROCK_POS.z) < 900
    ) {
      return true;
    }
    const probeDist = 650;
    for (let i = 0; i < 8; i++) {
      const ang = (i / 8) * Math.PI * 2;
      if (getTerrainHeight(x + Math.cos(ang) * probeDist, z + Math.sin(ang) * probeDist) > -18.0) {
        return true;
      }
    }
    return false;
  }

  private initBirds(aboveWaterGroup: THREE.Group): void {
    const birdMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.72,
      metalness: 0.02,
      side: THREE.DoubleSide,
    });
    birdMat.onBeforeCompile = (shader) => {
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>\nattribute vec2 aAnim;`
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          float wingSpan = abs(transformed.x);
          float wingMask = smoothstep(0.06, 0.20, wingSpan);
          float flapWave = sin(aAnim.x - wingSpan * 1.15);
          float glideArch = sin(min(wingSpan * 1.5, 1.57)) * 0.07 * (1.0 - aAnim.y);
          transformed.y += wingMask * (flapWave * aAnim.y * wingSpan * 0.48 + glideArch);`
        );
    };
    this.materials.push(birdMat);

    const specs: Array<{
      species: BirdSpecies;
      cx: number;
      cz: number;
      rMin: number;
      rMax: number;
      altMin: number;
      altMax: number;
      divePeriod?: number;
      isEscort?: boolean;
    }> = [];

    const pushColony = (
      species: BirdSpecies,
      count: number,
      cx: number,
      cz: number,
      rMin: number,
      rMax: number,
      altMin: number,
      altMax: number,
      divePeriod = 0,
      isEscort = false
    ) => {
      for (let i = 0; i < count; i++) {
        specs.push({ species, cx, cz, rMin, rMax, altMin, altMax, divePeriod, isEscort });
      }
    };

    if (this.mapId === 'fastnet') {
      // Iconic Northern Gannets swirling & diving around Fastnet Rock Lighthouse
      pushColony('gannet', 16, FASTNET_ROCK_POS.x, FASTNET_ROCK_POS.z, 22, 88, 12, 46, 26);
      // Herring gulls wheeling over Baltimore Harbour, Dunasead Castle & Square
      pushColony('gull', 11, 15642, -4820, 18, 68, 9, 28, 0);
      pushColony('gannet', 5, 14814, -3827, 20, 65, 14, 36, 32); // Baltimore Beacon
      pushColony('gull', 6, 7114, -610, 22, 75, 10, 30, 0); // Cape Clear
      pushColony('gull', 6, -8214, -3425, 25, 80, 10, 30, 0); // Crookhaven
      pushColony('gannet', 6, -14955, -1357, 28, 90, 18, 50, 28); // Mizen Head
      pushColony('gull', 3, 0, 0, 20, 56, 8, 22, 0, true);
      pushColony('gannet', 2, 0, 0, 28, 65, 14, 30, 30, true);
    } else if (this.mapId === 'solent') {
      pushColony('gull', 10, SOLENT_LANDMARKS.cowesRys.x, SOLENT_LANDMARKS.cowesRys.z - 120, 22, 95, 10, 32, 0);
      pushColony('gull', 9, SOLENT_LANDMARKS.spinnakerTower.x, SOLENT_LANDMARKS.spinnakerTower.z + 240, 25, 110, 12, 38, 0);
      pushColony('gannet', 7, SOLENT_LANDMARKS.spitbankFort.x, SOLENT_LANDMARKS.spitbankFort.z, 26, 95, 12, 38, 28);
      pushColony('gull', 7, SOLENT_LANDMARKS.nomanslandFort.x, SOLENT_LANDMARKS.nomanslandFort.z, 28, 95, 10, 30, 0);
      pushColony('gull', 6, 2393, 2836, 25, 85, 8, 26, 0); // Ryde Pier
      pushColony('gull', 3, 0, 0, 22, 60, 8, 22, 0, true);
      pushColony('gannet', 2, 0, 0, 28, 66, 14, 30, 30, true);
    } else if (this.mapId === 'kerrera') {
      // Firth of Clyde seabirds: herring gulls over harbours, fulmars & gannets over headlands & Ailsa-style sounds
      pushColony('gull', 10, 16900, 4520, 24, 95, 10, 32, 0); // Fairlie & Largs Yacht Haven
      pushColony('gull', 8, 13040, 7180, 22, 85, 10, 28, 0); // Millport (Great Cumbrae)
      pushColony('gannet', 7, 10570, 10477, 26, 95, 14, 40, 30); // Little Cumbrae Lighthouse
      pushColony('gull', 9, 5160, -2780, 22, 90, 10, 30, 0); // Rothesay Bay (Bute)
      pushColony('gull', 7, 3540, -5280, 20, 80, 9, 26, 0); // Port Bannatyne
      pushColony('fulmar', 8, 9732, -5266, 24, 90, 4, 15, 0); // Toward Point
      pushColony('gull', 9, -16350, -5700, 22, 85, 9, 28, 0); // Tarbert (Loch Fyne)
      pushColony('fulmar', 8, -2280, -12300, 22, 85, 4, 14, 0); // Kyles of Bute
      pushColony('gannet', 7, -9757, 12080, 28, 105, 15, 42, 32); // Lochranza (North Arran)
      pushColony('gull', 3, 0, 0, 22, 60, 8, 22, 0, true);
      pushColony('fulmar', 2, 0, 0, 26, 62, 4, 14, 0, true);
    } else {
      // St. Barth & St. Martin: Frigatebirds high over headlands + Brown Pelicans gliding bays
      const sbSpots: [number, number][] = [
        [12366, 10736], // Gustavia
        [13660, 9769], // Saint-Jean & Eden Rock
        [10134, 8200], // Colombier
        [7125, 4267], // Ile Fourchue
        [-12430, -8390], // Marigot
        [-8883, -11743], // Grand-Case
        [-5240, -12296], // Pinel
        [-8237, -3176], // Philipsburg
      ];
      for (const [bx, bz] of sbSpots) {
        pushColony('frigate', 3, bx, bz, 30, 95, 18, 46, 0);
        pushColony('pelican', 2, bx, bz, 20, 74, 3.5, 13, 0);
      }
      pushColony('frigate', 2, 0, 0, 28, 68, 16, 32, 0, true);
      pushColony('pelican', 2, 0, 0, 20, 52, 4, 13, 0, true);
    }

    const bySpecies = new Map<BirdSpecies, typeof specs>();
    for (const sp of specs) {
      const list = bySpecies.get(sp.species) ?? [];
      list.push(sp);
      bySpecies.set(sp.species, list);
    }

    let seed = 1093;
    const rand = () => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };

    for (const [species, items] of bySpecies.entries()) {
      const geo = buildBirdGeometry(species);
      const aAnimArray = new Float32Array(items.length * 2);
      const aAnim = new THREE.InstancedBufferAttribute(aAnimArray, 2);
      geo.setAttribute('aAnim', aAnim);
      this.geometries.push(geo);

      const mesh = new THREE.InstancedMesh(geo, birdMat, items.length);
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      mesh.frustumCulled = false;
      aboveWaterGroup.add(mesh);

      const agents: BirdAgent[] = items.map((item, idx) => {
        const dirSign = rand() > 0.5 ? 1 : -1;
        const jitterX = item.isEscort ? 0 : (rand() - 0.5) * 36;
        const jitterZ = item.isEscort ? 0 : (rand() - 0.5) * 36;
        const radius = item.rMin + rand() * (item.rMax - item.rMin);
        const speed = dirSign * ((species === 'frigate' ? 6.5 : 8.5) + rand() * 3.5) / Math.max(radius, 12);
        return {
          species,
          instanceIdx: idx,
          centerX: item.cx + jitterX,
          centerZ: item.cz + jitterZ,
          baseCenterX: item.cx + jitterX,
          baseCenterZ: item.cz + jitterZ,
          radius,
          altitude: item.altMin + rand() * (item.altMax - item.altMin),
          speed,
          phase: rand() * Math.PI * 2,
          flapFreq:
            species === 'frigate'
              ? 4.2 + rand() * 0.8
              : species === 'pelican'
                ? 4.6 + rand() * 0.8
                : species === 'fulmar'
                  ? 7.2 + rand() * 1.2
                  : 6.4 + rand() * 1.4,
          glideBias:
            species === 'frigate'
              ? 0.86
              : species === 'fulmar'
                ? 0.72
                : species === 'pelican'
                  ? 0.62
                  : 0.45,
          isEscort: !!item.isEscort,
          divePeriod: item.divePeriod ?? 0,
          divePhase: rand() * 35,
        };
      });

      this.birdBatches.push({ species, mesh, aAnim, agents });
    }
  }

  private initDolphins(worldGroup: THREE.Group): void {
    const geo = buildDolphinGeometry();
    const swimPhases = new Float32Array(5);
    for (let i = 0; i < 5; i++) swimPhases[i] = i * 1.35;
    geo.setAttribute('aSwimPhase', new THREE.InstancedBufferAttribute(swimPhases, 1));
    this.geometries.push(geo);

    const mat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.24,
      metalness: 0.08,
    });
    const uTime = this.sharedUniforms.uTime;
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = uTime;
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>\nuniform float uTime;\nattribute float aSwimPhase;`
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          float tailFactor = smoothstep(-0.08, -1.25, transformed.z);
          transformed.y += sin(uTime * 7.8 + aSwimPhase - transformed.z * 2.8) * 0.14 * tailFactor;`
        );
    };
    this.materials.push(mat);

    const podGroup = new THREE.Group();
    podGroup.name = 'DolphinPod';
    const mesh = new THREE.InstancedMesh(geo, mat, 5);
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.frustumCulled = false;
    podGroup.add(mesh);

    const ringTex = createSplashRingTexture();
    this.textures.push(ringTex);
    const ringGeo = new THREE.PlaneGeometry(2.0, 2.0);
    ringGeo.rotateX(-Math.PI / 2);
    this.geometries.push(ringGeo);

    const offsets: Array<[number, number, number]> = [
      [0.0, 7.5, 0.0],
      [-2.8, 10.2, 1.4],
      [3.1, 10.8, 2.7],
      [-5.2, 14.0, 3.9],
      [5.4, 14.8, 5.1],
    ];
    for (let i = 0; i < offsets.length; i++) {
      this.dolphins.push({
        lateralOffset: offsets[i][0],
        forwardOffset: offsets[i][1],
        phase: offsets[i][2],
        prevRelY: -0.5,
        ringAge: 99,
        ringX: 0,
        ringZ: 0,
        ringActive: false,
      });

      const rMat = new THREE.MeshBasicMaterial({
        map: ringTex,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      this.materials.push(rMat);
      const rMesh = new THREE.Mesh(ringGeo, rMat);
      rMesh.visible = false;
      podGroup.add(rMesh);
      this.splashRings.push(rMesh);
    }

    worldGroup.add(podGroup);
    this.dolphinGroup = podGroup;
    this.dolphinMesh = mesh;
  }

  private initMarineLife(worldGroup: THREE.Group): void {
    // 1. Shallow-water fish school (36 fish, 1 InstancedMesh)
    const fishCount = 36;
    const fishGeo = buildFishGeometry();
    const swimPhases = new Float32Array(fishCount);
    for (let i = 0; i < fishCount; i++) swimPhases[i] = i * 0.85;
    fishGeo.setAttribute('aSwimPhase', new THREE.InstancedBufferAttribute(swimPhases, 1));
    this.geometries.push(fishGeo);

    const fishMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.35,
      metalness: 0.22,
    });
    const uTime = this.sharedUniforms.uTime;
    fishMat.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = uTime;
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>\nuniform float uTime;\nattribute float aSwimPhase;`
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          float fMask = smoothstep(-0.02, -0.25, transformed.z);
          transformed.x += sin(uTime * 11.5 + aSwimPhase - transformed.z * 9.0) * 0.055 * fMask;`
        );
    };
    this.materials.push(fishMat);

    const fishMesh = new THREE.InstancedMesh(fishGeo, fishMat, fishCount);
    fishMesh.castShadow = false;
    fishMesh.receiveShadow = false;
    fishMesh.frustumCulled = false;

    const tropColors = [0x38bdf8, 0xfacc15, 0x2dd4bf, 0xe2e8f0];
    const tempCol = new THREE.Color();
    for (let i = 0; i < fishCount; i++) {
      this.fishAgents.push({
        angleOffset: (i / fishCount) * Math.PI * 2 + (i % 3) * 0.14,
        radius: 5.5 + (i % 6) * 2.1,
        bobPhase: i * 1.27,
        speedMul: 0.24 + (i % 5) * 0.025,
        scale: 0.78 + (i % 4) * 0.18,
        depthFrac: 0.36 + (i % 5) * 0.08,
      });
      if (this.mapId === 'stbarth') {
        tempCol.setHex(tropColors[i % tropColors.length]);
      } else {
        tempCol.setHex(i % 2 === 0 ? 0x94a3b8 : 0x7dd3fc);
      }
      fishMesh.setColorAt(i, tempCol);
    }
    if (fishMesh.instanceColor) fishMesh.instanceColor.needsUpdate = true;
    worldGroup.add(fishMesh);
    this.fishMesh = fishMesh;

    // 2. Caribbean Spotted Eagle Rays & Green Sea Turtles (stbarth sandy bays)
    if (this.mapId === 'stbarth') {
      const rayGeo = buildRayGeometry();
      rayGeo.setAttribute('aSwimPhase', new THREE.InstancedBufferAttribute(new Float32Array([0, 2.4]), 1));
      this.geometries.push(rayGeo);

      const rayMat = new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.48,
        metalness: 0.06,
        side: THREE.DoubleSide,
      });
      rayMat.onBeforeCompile = (shader) => {
        shader.uniforms.uTime = uTime;
        shader.vertexShader = shader.vertexShader
          .replace(
            '#include <common>',
            `#include <common>\nuniform float uTime;\nattribute float aSwimPhase;`
          )
          .replace(
            '#include <begin_vertex>',
            `#include <begin_vertex>
            float wx = abs(transformed.x);
            float wMask = smoothstep(0.14, 0.90, wx);
            transformed.y += sin(uTime * 2.2 + aSwimPhase - wx * 2.2 - transformed.z * 1.1) * 0.16 * wMask;`
          );
      };
      this.materials.push(rayMat);

      const rayMesh = new THREE.InstancedMesh(rayGeo, rayMat, 2);
      rayMesh.castShadow = false;
      rayMesh.receiveShadow = false;
      rayMesh.frustumCulled = false;
      worldGroup.add(rayMesh);
      this.rayMesh = rayMesh;

      const turtleGeo = buildTurtleGeometry();
      turtleGeo.setAttribute('aSwimPhase', new THREE.InstancedBufferAttribute(new Float32Array([0.6, 3.1]), 1));
      this.geometries.push(turtleGeo);

      const turtleMat = new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.62,
        side: THREE.DoubleSide,
      });
      turtleMat.onBeforeCompile = (shader) => {
        shader.uniforms.uTime = uTime;
        shader.vertexShader = shader.vertexShader
          .replace(
            '#include <common>',
            `#include <common>\nuniform float uTime;\nattribute float aSwimPhase;`
          )
          .replace(
            '#include <begin_vertex>',
            `#include <begin_vertex>
            float fSpan = abs(transformed.x);
            float fMask = smoothstep(0.24, 0.64, fSpan);
            transformed.y += sin(uTime * 1.9 + aSwimPhase - fSpan * 2.0) * 0.11 * fMask;`
          );
      };
      this.materials.push(turtleMat);

      const turtleMesh = new THREE.InstancedMesh(turtleGeo, turtleMat, 2);
      turtleMesh.castShadow = false;
      turtleMesh.receiveShadow = false;
      turtleMesh.frustumCulled = false;
      worldGroup.add(turtleMesh);
      this.turtleMesh = turtleMesh;
    }
  }

  public setQuality(profile: QualityProfile): void {
    this.qualityDensity = profile.level === 'hd' ? 1.0 : profile.level === 'med' ? 0.72 : 0.45;
  }

  public update(
    time: number,
    dt: number,
    boatX: number,
    boatZ: number,
    boatHeadingRad: number,
    boatSpeedKts: number,
    windSpeedKts: number,
    windFromRad: number,
    nightFactor = 0
  ): void {
    this.sharedUniforms.uTime.value = time;
    const dl = 1.0 - THREE.MathUtils.clamp(nightFactor, 0, 1);

    // 1. Update Regional Seabirds (fixed coastal colonies + occasional escort visits)
    const nearLand = this.isNearLand(boatX, boatZ);
    this.escortTimer -= dt;
    if (this.escortPhase === 'waiting') {
      this.escortAlpha = Math.max(0, this.escortAlpha - dt / 6.0);
      if (this.escortTimer <= 0) {
        if (nearLand || Math.random() < 0.30) {
          this.escortPhase = 'active';
          this.escortTimer = nearLand ? 28 + Math.random() * 27 : 20 + Math.random() * 15;
          this.escortMaxShown = nearLand
            ? 2 + Math.floor(Math.random() * 3)
            : 1 + Math.floor(Math.random() * 2);
        } else {
          this.escortTimer = 90 + Math.random() * 120;
        }
      }
    } else {
      this.escortAlpha = Math.min(1, this.escortAlpha + dt / 6.0);
      if (this.escortTimer <= 0) {
        this.escortPhase = 'waiting';
        this.escortTimer = nearLand ? 60 + Math.random() * 80 : 150 + Math.random() * 170;
      }
    }

    const windGlideBonus = THREE.MathUtils.clamp((windSpeedKts - 8) / 22, 0, 0.25);
    const followAlpha = Math.min(1, dt * 0.45);
    let escortCursor = 0;

    for (const batch of this.birdBatches) {
      const activeCount = Math.max(1, Math.round(batch.agents.length * this.qualityDensity));
      batch.mesh.count = activeCount;
      const arr = batch.aAnim.array as Float32Array;

      for (let i = 0; i < activeCount; i++) {
        const b = batch.agents[i];
        let orbitRadius = b.radius;
        let altOffset = 0;

        if (b.isEscort) {
          const eIdx = escortCursor++;
          if (eIdx >= this.escortMaxShown || this.escortAlpha <= 0.01) {
            batch.mesh.setMatrixAt(i, this.zeroMat);
            continue;
          }
          b.centerX += (boatX - b.centerX) * followAlpha;
          b.centerZ += (boatZ - b.centerZ) * followAlpha;
          orbitRadius += (1 - this.escortAlpha) * 145 + (nearLand ? 0 : 25);
          altOffset = (1 - this.escortAlpha) * 28;
        }

        const theta = time * b.speed + b.phase;
        const x = b.centerX + Math.cos(theta) * orbitRadius;
        const z = b.centerZ + Math.sin(theta) * orbitRadius;

        // Tangent heading matching +Z forward
        const vx = -Math.sin(theta) * b.speed;
        const vz = Math.cos(theta) * b.speed;
        const headingYaw = Math.atan2(vx, vz);

        let y = b.altitude + altOffset + Math.sin(time * 0.65 + b.phase) * 2.2;
        let pitch = Math.cos(time * 0.65 + b.phase) * 0.08;
        let flapFactor = 0.0;

        // Alternating flap-and-glide cycle
        const cycle = (Math.sin(time * 0.42 + b.phase * 1.9) + 1) * 0.5;
        const glideThreshold = Math.min(0.95, b.glideBias + windGlideBonus);
        const rawFlap =
          cycle > glideThreshold
            ? THREE.MathUtils.smoothstep(cycle, glideThreshold, Math.min(1.0, glideThreshold + 0.14))
            : 0.0;
        flapFactor = 0.06 + rawFlap * 0.94;

        // Occasional plunge-dives for gannets over the sea
        if (b.divePeriod > 0) {
          const diveT = ((time + b.divePhase) % b.divePeriod) / b.divePeriod;
          if (diveT < 0.18) {
            const p = diveT / 0.18;
            const bell = Math.sin(p * Math.PI);
            const targetDiveY = 2.2;
            y = THREE.MathUtils.lerp(y, targetDiveY, bell * bell);
            pitch = Math.cos(p * Math.PI) * 0.65;
            flapFactor *= 1.0 - bell * 0.85;
          }
        }

        // Bank inward when circling
        const bankSign = b.speed >= 0 ? -1 : 1;
        const bankAngle =
          bankSign * THREE.MathUtils.clamp((Math.abs(b.speed) * b.radius) / 28, 0.14, 0.42);

        this.dummy.position.set(x, y, z);
        this.dummy.rotation.set(pitch, headingYaw, bankAngle, 'YXZ');
        this.dummy.scale.set(1, 1, 1);
        this.dummy.updateMatrix();
        batch.mesh.setMatrixAt(i, this.dummy.matrix);

        arr[i * 2] = time * b.flapFreq + b.phase * 4.0;
        arr[i * 2 + 1] = flapFactor;
      }
      batch.mesh.instanceMatrix.needsUpdate = true;
      batch.aAnim.needsUpdate = true;
    }

    // 2. Update Irregular Surprise Dolphin Encounters & Splash Foam Rings
    const boatSeabed = getTerrainHeight(boatX, boatZ);
    if (this.dolphinMesh && this.dolphinGroup) {
      this.dolphinTimer -= dt;
      if (this.dolphinPhase === 'waiting') {
        this.dolphinAlpha = Math.max(0, this.dolphinAlpha - dt / 4.5);
        if (this.dolphinTimer <= 0) {
          const minDepth = this.mapId === 'stbarth' ? -7.0 : -5.5;
          const slowPassChance = this.mapId === 'stbarth' ? 0.20 : 0.35;
          const speedOk = boatSpeedKts > 1.4 || Math.random() < slowPassChance;
          if (boatSeabed < minDepth && this.qualityDensity >= 0.45 && speedOk) {
            this.dolphinPhase = 'active';
            this.dolphinTimer = 18 + Math.random() * 14;
            this.dolphinActiveCount = 2 + Math.floor(Math.random() * 4);
          } else {
            this.dolphinTimer = 45 + Math.random() * 45;
          }
        }
      } else {
        this.dolphinAlpha = Math.min(1, this.dolphinAlpha + dt / 4.0);
        if (this.dolphinTimer <= 0 || boatSeabed > -4.2) {
          this.dolphinPhase = 'waiting';
          this.dolphinTimer =
            this.mapId === 'stbarth'
              ? 105 + Math.random() * 135
              : 75 + Math.random() * 90;
        }
      }

      const podDiveOffset = (1 - this.dolphinAlpha) * -5.5;
      const podVisible = this.dolphinAlpha > 0.005 && boatSeabed < -4.0 && this.qualityDensity >= 0.45;

      if (!podVisible) {
        this.dolphinGroup.visible = false;
        for (const r of this.splashRings) r.visible = false;
      } else {
        this.dolphinGroup.visible = true;
        const maxDolphins = Math.min(this.dolphinActiveCount, Math.max(1, Math.round(5 * this.qualityDensity)));
        const fwdX = Math.sin(boatHeadingRad);
        const fwdZ = -Math.cos(boatHeadingRad);
        const rightX = Math.cos(boatHeadingRad);
        const rightZ = Math.sin(boatHeadingRad);
        const cruising = boatSpeedKts > 1.2;

        for (let i = 0; i < this.dolphins.length; i++) {
          const d = this.dolphins[i];
          if (i >= maxDolphins) {
            this.dolphinMesh.setMatrixAt(i, this.zeroMat);
            this.splashRings[i].visible = false;
            continue;
          }

          let dx: number;
          let dz: number;
          let yaw: number;

          if (cruising) {
            const weave = Math.sin(time * 0.85 + d.phase) * 1.1;
            const fwd = d.forwardOffset + Math.cos(time * 0.6 + d.phase) * 1.8;
            const lat = d.lateralOffset + weave;
            dx = boatX + fwdX * fwd + rightX * lat;
            dz = boatZ + fwdZ * fwd + rightZ * lat;
            yaw = Math.atan2(fwdX, fwdZ) + Math.cos(time * 0.85 + d.phase) * 0.14;
          } else {
            const orbitAng = time * 0.34 + d.phase;
            const orbR = 20 + i * 2.8;
            dx = boatX + Math.cos(orbitAng) * orbR;
            dz = boatZ + Math.sin(orbitAng) * orbR;
            yaw = Math.atan2(-Math.sin(orbitAng), Math.cos(orbitAng));
          }

          // Check local depth so no dolphin enters dry land
          const localBed = getTerrainHeight(dx, dz);
          if (localBed > -2.8) {
            this.dolphinMesh.setMatrixAt(i, this.zeroMat);
            this.splashRings[i].visible = false;
            continue;
          }

          const wave = sampleOcean(dx, dz, time, windSpeedKts, windFromRad, 0.75, 1.0);
          // Graceful porpoising cycle: submerged swim -> arc breach -> submerged glide
          const leapT = ((time * 0.42 + d.phase * 0.31) % 1.0);
          let relY: number;
          let pitch: number;
          if (leapT < 0.42) {
            const p = leapT / 0.42;
            const arc = Math.sin(p * Math.PI);
            relY = -0.7 + arc * 2.05 + podDiveOffset;
            pitch = -Math.cos(p * Math.PI) * 0.62;
          } else {
            const p = (leapT - 0.42) / 0.58;
            relY = -0.7 - Math.sin(p * Math.PI) * 0.75 + podDiveOffset;
            pitch = 0.08 * Math.cos(p * Math.PI * 2);
          }

          const wy = Math.max(localBed + 0.65, wave.height + relY);

          // Trigger surface foam splash ring when crossing wave surface during active approach
          if (
            this.dolphinAlpha > 0.85 &&
            ((d.prevRelY <= 0 && relY > 0) || (d.prevRelY > 0 && relY <= 0))
          ) {
            d.ringActive = true;
            d.ringAge = 0;
            d.ringX = dx;
            d.ringZ = dz;
          }
          d.prevRelY = relY;

          this.dummy.position.set(dx, wy, dz);
          this.dummy.rotation.set(pitch, yaw, Math.sin(time * 1.4 + d.phase) * 0.1, 'YXZ');
          this.dummy.scale.set(1, 1, 1);
          this.dummy.updateMatrix();
          this.dolphinMesh.setMatrixAt(i, this.dummy.matrix);

          const ringMesh = this.splashRings[i];
          const ringMat = ringMesh.material as THREE.MeshBasicMaterial;
          if (d.ringActive) {
            d.ringAge += dt;
            if (d.ringAge >= 1.25) {
              d.ringActive = false;
              ringMesh.visible = false;
            } else {
              const p = d.ringAge / 1.25;
              const ringWave = sampleOcean(d.ringX, d.ringZ, time, windSpeedKts, windFromRad, 0.75, 1.0);
              ringMesh.visible = true;
              ringMesh.position.set(d.ringX, ringWave.height + 0.04, d.ringZ);
              const sc = 0.40 + p * 1.25;
              ringMesh.scale.set(sc, sc, sc);
              ringMat.color.setRGB(0.07 + 0.88 * dl, 0.10 + 0.87 * dl, 0.14 + 0.84 * dl);
              ringMat.opacity = (1.0 - p) * (1.0 - p) * (0.24 + 0.28 * dl);
            }
          } else {
            ringMesh.visible = false;
          }
        }
        this.dolphinMesh.instanceMatrix.needsUpdate = true;
      }
    }

    // 3. Update Shallow-Water Fish School & Caribbean Rays/Turtles
    const shallowVisible = boatSeabed < -1.8 && boatSeabed > -19.0;

    if (this.fishMesh) {
      if (!shallowVisible) {
        this.fishMesh.visible = false;
      } else {
        this.fishMesh.visible = true;
        const count = Math.max(8, Math.round(this.fishAgents.length * this.qualityDensity));
        this.fishMesh.count = count;
        for (let i = 0; i < count; i++) {
          const f = this.fishAgents[i];
          const ang = time * f.speedMul + f.angleOffset;
          const fx = boatX + Math.cos(ang) * f.radius;
          const fz = boatZ + Math.sin(ang) * f.radius;
          const localBed = getTerrainHeight(fx, fz);
          if (localBed > -1.45) {
            this.fishMesh.setMatrixAt(i, this.zeroMat);
            continue;
          }
          const baseDepth = THREE.MathUtils.clamp(localBed * f.depthFrac, localBed + 0.65, -0.75);
          const fy = baseDepth + Math.sin(time * 1.6 + f.bobPhase) * 0.28;
          const yaw = Math.atan2(-Math.sin(ang), Math.cos(ang));
          this.dummy.position.set(fx, fy, fz);
          this.dummy.rotation.set(0, yaw, 0, 'YXZ');
          this.dummy.scale.setScalar(f.scale);
          this.dummy.updateMatrix();
          this.fishMesh.setMatrixAt(i, this.dummy.matrix);
        }
        this.fishMesh.instanceMatrix.needsUpdate = true;
      }
    }

    if (this.rayMesh) {
      if (!shallowVisible || boatSeabed < -16.0) {
        this.rayMesh.visible = false;
      } else {
        this.rayMesh.visible = true;
        for (let i = 0; i < 2; i++) {
          const ang = -time * 0.14 + i * Math.PI;
          const rad = 12 + i * 5;
          const rx = boatX + Math.cos(ang) * rad;
          const rz = boatZ + Math.sin(ang) * rad;
          const localBed = getTerrainHeight(rx, rz);
          if (localBed > -1.9) {
            this.rayMesh.setMatrixAt(i, this.zeroMat);
            continue;
          }
          const ry = Math.min(-0.9, localBed + 0.72 + Math.sin(time * 0.8 + i * 2) * 0.18);
          const yaw = Math.atan2(Math.sin(ang), -Math.cos(ang));
          this.dummy.position.set(rx, ry, rz);
          this.dummy.rotation.set(0, yaw, 0, 'YXZ');
          this.dummy.scale.setScalar(i === 0 ? 1.0 : 0.82);
          this.dummy.updateMatrix();
          this.rayMesh.setMatrixAt(i, this.dummy.matrix);
        }
        this.rayMesh.instanceMatrix.needsUpdate = true;
      }
    }

    if (this.turtleMesh) {
      if (!shallowVisible || boatSeabed < -16.0) {
        this.turtleMesh.visible = false;
      } else {
        this.turtleMesh.visible = true;
        for (let i = 0; i < 2; i++) {
          const ang = time * 0.11 + 1.2 + i * Math.PI;
          const rad = 9.5 + i * 4.5;
          const tx = boatX + Math.cos(ang) * rad;
          const tz = boatZ + Math.sin(ang) * rad;
          const localBed = getTerrainHeight(tx, tz);
          if (localBed > -1.7) {
            this.turtleMesh.setMatrixAt(i, this.zeroMat);
            continue;
          }
          const ty = THREE.MathUtils.clamp(localBed * 0.45 + Math.sin(time * 0.55 + i) * 0.45, localBed + 0.8, -0.55);
          const yaw = Math.atan2(-Math.sin(ang), Math.cos(ang));
          this.dummy.position.set(tx, ty, tz);
          this.dummy.rotation.set(0, yaw, 0, 'YXZ');
          this.dummy.scale.setScalar(i === 0 ? 1.0 : 0.85);
          this.dummy.updateMatrix();
          this.turtleMesh.setMatrixAt(i, this.dummy.matrix);
        }
        this.turtleMesh.instanceMatrix.needsUpdate = true;
      }
    }
  }

  public dispose(): void {
    for (const b of this.birdBatches) b.mesh.removeFromParent();
    this.dolphinGroup?.removeFromParent();
    this.fishMesh?.removeFromParent();
    this.rayMesh?.removeFromParent();
    this.turtleMesh?.removeFromParent();

    for (const g of this.geometries) g.dispose();
    for (const m of this.materials) m.dispose();
    for (const t of this.textures) t.dispose();

    this.birdBatches.length = 0;
    this.geometries.length = 0;
    this.materials.length = 0;
    this.textures.length = 0;
    this.dolphins.length = 0;
    this.splashRings.length = 0;
    this.fishAgents.length = 0;
  }
}
