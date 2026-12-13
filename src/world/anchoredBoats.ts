import * as THREE from 'three';

export type AnchoredBoatType =
  | 'catamaran_cruiser'
  | 'catamaran_flybridge'
  | 'sailboat_sloop'
  | 'sailboat_classic'
  | 'fishing_boat'
  | 'dinghy_barque';

interface SharedBoatMats {
  hullWhite: THREE.MeshStandardMaterial;
  hullNavy: THREE.MeshStandardMaterial;
  hullTeal: THREE.MeshStandardMaterial;
  hullRed: THREE.MeshStandardMaterial;
  hullGreen: THREE.MeshStandardMaterial;
  hullMahogany: THREE.MeshStandardMaterial;
  antifoulRed: THREE.MeshStandardMaterial;
  antifoulDark: THREE.MeshStandardMaterial;
  teak: THREE.MeshStandardMaterial;
  woodLight: THREE.MeshStandardMaterial;
  glassDark: THREE.MeshStandardMaterial;
  metalMast: THREE.MeshStandardMaterial;
  woodMast: THREE.MeshStandardMaterial;
  rigging: THREE.MeshStandardMaterial;
  sailCoverCream: THREE.MeshStandardMaterial;
  sailCoverNavy: THREE.MeshStandardMaterial;
  sailCoverTan: THREE.MeshStandardMaterial;
  trampoline: THREE.MeshStandardMaterial;
  orangeBuoy: THREE.MeshStandardMaterial;
  brass: THREE.MeshStandardMaterial;
  rubberBlack: THREE.MeshStandardMaterial;
}

let cachedMats: SharedBoatMats | null = null;

function getSharedMats(): SharedBoatMats {
  if (cachedMats) return cachedMats;
  cachedMats = {
    hullWhite: new THREE.MeshStandardMaterial({ color: 0xf2f4f6, roughness: 0.28, metalness: 0.05 }),
    hullNavy: new THREE.MeshStandardMaterial({ color: 0x162b4c, roughness: 0.30, metalness: 0.08 }),
    hullTeal: new THREE.MeshStandardMaterial({ color: 0x195e66, roughness: 0.30, metalness: 0.08 }),
    hullRed: new THREE.MeshStandardMaterial({ color: 0x9c2620, roughness: 0.34, metalness: 0.06 }),
    hullGreen: new THREE.MeshStandardMaterial({ color: 0x184231, roughness: 0.32, metalness: 0.07 }),
    hullMahogany: new THREE.MeshStandardMaterial({ color: 0x522512, roughness: 0.30, metalness: 0.08 }),
    antifoulRed: new THREE.MeshStandardMaterial({ color: 0x6e1f19, roughness: 0.65, metalness: 0.04 }),
    antifoulDark: new THREE.MeshStandardMaterial({ color: 0x172430, roughness: 0.68, metalness: 0.05 }),
    teak: new THREE.MeshStandardMaterial({ color: 0x9e784c, roughness: 0.62, metalness: 0.04 }),
    woodLight: new THREE.MeshStandardMaterial({ color: 0xc29864, roughness: 0.56, metalness: 0.04 }),
    glassDark: new THREE.MeshStandardMaterial({ color: 0x0e1a24, roughness: 0.12, metalness: 0.65 }),
    metalMast: new THREE.MeshStandardMaterial({ color: 0xd0d6dc, roughness: 0.32, metalness: 0.68 }),
    woodMast: new THREE.MeshStandardMaterial({ color: 0xb68144, roughness: 0.48, metalness: 0.05 }),
    rigging: new THREE.MeshStandardMaterial({ color: 0x353b42, roughness: 0.5, metalness: 0.5 }),
    sailCoverCream: new THREE.MeshStandardMaterial({ color: 0xe9e1cf, roughness: 0.80 }),
    sailCoverNavy: new THREE.MeshStandardMaterial({ color: 0x1d3458, roughness: 0.82 }),
    sailCoverTan: new THREE.MeshStandardMaterial({ color: 0x8e4222, roughness: 0.82 }),
    trampoline: new THREE.MeshStandardMaterial({ color: 0xd8dce0, roughness: 0.88, side: THREE.DoubleSide }),
    orangeBuoy: new THREE.MeshStandardMaterial({ color: 0xe85a20, roughness: 0.45 }),
    brass: new THREE.MeshStandardMaterial({ color: 0xc8a040, roughness: 0.30, metalness: 0.80 }),
    rubberBlack: new THREE.MeshStandardMaterial({ color: 0x1d2024, roughness: 0.85 }),
  };
  return cachedMats;
}

function hashSeed(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) / 4294967296;
}

/**
 * Builds a smoothly lofted 3D boat hull geometry (pointed bow at -Z, transom at +Z, Y up).
 * Closed at deck, keel, and transom so it looks authentic from every angle including top-down!
 */
function createLoftedHullGeometry(
  length: number,
  halfBeam: number,
  draft: number,
  freeboardMid: number,
  bowSheerLift: number,
  sternSheerLift: number,
  sternWidthFrac: number,
  bowRake = 0.08,
  nStations = 12
): THREE.BufferGeometry {
  // Profile cross-section: 5 points from keel(0) -> bilge(1) -> chine(2) -> sheer(3) -> deck center(4)
  // Mirrored left (-X) and right (+X) -> 8 perimeter vertices per station
  const ringVerts = 8;
  const positions: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i <= nStations; i++) {
    const t = i / nStations; // 0 = stern (+Z), 1 = bow (-Z)
    const zBase = (0.5 - t) * length;

    // Beam envelope: broad aft/midships, tapering smoothly to a knife-edge bow
    let bFrac: number;
    if (t < 0.52) {
      const u = t / 0.52;
      bFrac = sternWidthFrac + (1.0 - sternWidthFrac) * Math.sin(u * Math.PI * 0.5);
    } else {
      const u = (t - 0.52) / 0.48;
      bFrac = Math.pow(Math.max(0, 1.0 - u), 0.72) * (1.0 + 0.25 * u);
    }
    if (i === nStations) bFrac = 0.0;

    const w = halfBeam * bFrac;
    const sheerY = freeboardMid + bowSheerLift * Math.pow(t, 2.2) + sternSheerLift * Math.pow(1 - t, 2.0);
    const keelY = -draft * Math.sin(Math.min(1, Math.max(0.06, t)) * Math.PI * 0.92);
    const zBowShift = t > 0.82 ? -bowRake * length * Math.pow((t - 0.82) / 0.18, 1.4) : 0;

    // 8 points around cross-section (CCW looking from +Z toward -Z):
    // 0: keel bottom (0, keelY)
    // 1: stbd bilge (w*0.62, keelY*0.42)
    // 2: stbd waterline/mid (w*0.96, sheerY*0.30)
    // 3: stbd sheer (w, sheerY)
    // 4: deck crown (0, sheerY + 0.06)
    // 5: port sheer (-w, sheerY)
    // 6: port waterline/mid (-w*0.96, sheerY*0.30)
    // 7: port bilge (-w*0.62, keelY*0.42)
    const pts: [number, number, number][] = [
      [0, keelY, zBase],
      [w * 0.62, keelY * 0.42, zBase + zBowShift * 0.25],
      [w * 0.96, sheerY * 0.30, zBase + zBowShift * 0.65],
      [w, sheerY, zBase + zBowShift],
      [0, sheerY + 0.05, zBase + zBowShift],
      [-w, sheerY, zBase + zBowShift],
      [-w * 0.96, sheerY * 0.30, zBase + zBowShift * 0.65],
      [-w * 0.62, keelY * 0.42, zBase + zBowShift * 0.25],
    ];
    for (const p of pts) {
      positions.push(p[0], p[1], p[2]);
    }
  }

  for (let i = 0; i < nStations; i++) {
    const r0 = i * ringVerts;
    const r1 = (i + 1) * ringVerts;
    for (let j = 0; j < ringVerts; j++) {
      const jn = (j + 1) % ringVerts;
      const a = r0 + j;
      const b = r0 + jn;
      const c = r1 + jn;
      const d = r1 + j;
      indices.push(a, c, b);
      indices.push(a, d, c);
    }
  }

  // Close transom cap at station 0
  const centerIdx = positions.length / 3;
  positions.push(0, freeboardMid * 0.35, length * 0.5);
  for (let j = 0; j < ringVerts; j++) {
    const jn = (j + 1) % ringVerts;
    indices.push(centerIdx, j, jn);
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setIndex(indices);
  geom.computeVertexNormals();
  return geom;
}

function addSpar(
  parent: THREE.Object3D,
  p0: THREE.Vector3,
  p1: THREE.Vector3,
  rBot: number,
  rTop: number,
  mat: THREE.Material,
  segs = 6
): THREE.Mesh {
  const dir = new THREE.Vector3().subVectors(p1, p0);
  const len = dir.length();
  const geom = new THREE.CylinderGeometry(rTop, rBot, len, segs);
  const mesh = new THREE.Mesh(geom, mat);
  mesh.position.copy(p0).addScaledVector(dir, 0.5);
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
  mesh.castShadow = rBot > 0.03;
  parent.add(mesh);
  return mesh;
}

function addBox(
  parent: THREE.Object3D,
  sx: number,
  sy: number,
  sz: number,
  x: number,
  y: number,
  z: number,
  mat: THREE.Material,
  rx = 0,
  ry = 0,
  rz = 0
): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.BoxGeometry(sx, sy, sz), mat);
  m.position.set(x, y, z);
  m.rotation.set(rx, ry, rz);
  m.castShadow = true;
  m.receiveShadow = true;
  parent.add(m);
  return m;
}

/** 1 & 2. Cruising or Flybridge Caribbean Catamaran */
function buildCatamaran(flybridge: boolean, seed: number): THREE.Group {
  const m = getSharedMats();
  const g = new THREE.Group();
  const len = flybridge ? 15.2 : 13.8;
  const halfSpacing = flybridge ? 3.05 : 2.75;
  const hullMat = seed > 0.72 ? m.hullNavy : m.hullWhite;
  const sailCoverMat = seed > 0.5 ? m.sailCoverNavy : m.sailCoverCream;

  const amaGeom = createLoftedHullGeometry(len, 0.92, 0.65, 1.18, 0.28, 0.08, 0.72, 0.04, 10);
  for (const sx of [-1, 1]) {
    const ama = new THREE.Mesh(amaGeom, hullMat);
    ama.position.set(sx * halfSpacing, 0, 0);
    ama.castShadow = true;
    ama.receiveShadow = true;
    g.add(ama);

    // Tinted hull window strip along outer flank
    addBox(g, 0.06, 0.26, len * 0.42, sx * (halfSpacing + 0.90), 0.72, 0.2, m.glassDark);
  }

  // Bridgedeck floor + teak aft cockpit
  const deckW = halfSpacing * 2.0 + 0.4;
  addBox(g, deckW, 0.26, len * 0.56, 0, 1.15, 0.55, m.hullWhite);
  addBox(g, deckW * 0.84, 0.06, len * 0.22, 0, 1.30, len * 0.24, m.teak);

  // Forward crossbeam & white trampoline net between the bows
  addBox(g, halfSpacing * 1.95, 0.18, 0.34, 0, 1.24, -len * 0.38, m.metalMast);
  addBox(g, halfSpacing * 1.65, 0.03, len * 0.24, 0, 1.18, -len * 0.24, m.trampoline);

  // Panoramic saloon cabin + wrap-around dark glass + overhanging hardtop roof
  const cabW = deckW * 0.78;
  const cabL = len * 0.34;
  addBox(g, cabW, 1.12, cabL, 0, 1.82, 0.25, m.hullWhite);
  addBox(g, cabW + 0.06, 0.64, cabL * 0.86, 0, 1.90, 0.15, m.glassDark);
  addBox(g, cabW * 0.92, 0.62, cabL + 0.06, 0, 1.90, 0.25, m.glassDark);
  // Overhanging coachroof / bimini hardtop
  addBox(g, cabW + 0.45, 0.12, cabL + 1.45, 0, 2.44, 0.62, m.hullWhite);
  // Solar panels on roof
  addBox(g, cabW * 0.68, 0.04, 1.35, 0, 2.52, 1.25, m.glassDark);

  if (flybridge) {
    // Upper flybridge helm console + canvas bimini shade
    addBox(g, cabW * 0.55, 0.55, 1.4, 0, 2.75, 0.2, m.hullWhite);
    addBox(g, cabW * 0.72, 0.07, 2.35, 0, 3.88, 0.4, sailCoverMat);
    for (const sx of [-1, 1]) {
      for (const sz of [-0.6, 1.35]) {
        addSpar(
          g,
          new THREE.Vector3(sx * cabW * 0.34, 2.48, sz),
          new THREE.Vector3(sx * cabW * 0.34, 3.86, sz),
          0.028,
          0.028,
          m.metalMast,
          5
        );
      }
    }
  }

  // Tall tapered aluminum mast + spreaders + boom with lazy-bag + standing rigging
  const mastH = len * 1.18;
  const mastZ = -len * 0.12;
  const mastBase = new THREE.Vector3(0, 1.28, mastZ);
  const mastTop = new THREE.Vector3(0, 1.28 + mastH, mastZ + 0.22);
  addSpar(g, mastBase, mastTop, 0.12, 0.075, m.metalMast, 8);

  // Spreaders
  const spY = 1.28 + mastH * 0.56;
  addSpar(g, new THREE.Vector3(-1.85, spY, mastZ + 0.25), new THREE.Vector3(1.85, spY, mastZ + 0.25), 0.032, 0.032, m.metalMast, 6);

  // Boom + furled lazy-bag sail cover
  const boomY = flybridge ? 4.10 : 3.20;
  addSpar(g, new THREE.Vector3(0, boomY, mastZ), new THREE.Vector3(0, boomY + 0.15, mastZ + len * 0.42), 0.08, 0.07, m.metalMast, 7);
  addBox(g, 0.26, 0.34, len * 0.38, 0, boomY + 0.24, mastZ + len * 0.21, sailCoverMat);

  // Shrouds & forestay
  addSpar(g, new THREE.Vector3(-halfSpacing, 1.22, mastZ + 0.65), mastTop, 0.016, 0.014, m.rigging, 4);
  addSpar(g, new THREE.Vector3(halfSpacing, 1.22, mastZ + 0.65), mastTop, 0.016, 0.014, m.rigging, 4);
  addSpar(g, new THREE.Vector3(0, 1.28, -len * 0.40), mastTop, 0.022, 0.018, m.sailCoverCream, 5); // furled genoa

  return g;
}

/** 3. Modern Cruising Sloop */
function buildCruisingSloop(seed: number): THREE.Group {
  const m = getSharedMats();
  const g = new THREE.Group();
  const len = 12.8 + seed * 3.6;
  const hb = len * 0.145;
  const hullMat = seed < 0.45 ? m.hullWhite : seed < 0.78 ? m.hullNavy : m.hullTeal;
  const coverMat = hullMat === m.hullWhite ? m.sailCoverNavy : m.sailCoverCream;

  const hullGeom = createLoftedHullGeometry(len, hb, 0.78, 1.12, 0.36, 0.14, 0.66, 0.08, 12);
  const hull = new THREE.Mesh(hullGeom, hullMat);
  hull.castShadow = true;
  hull.receiveShadow = true;
  g.add(hull);

  // Teak deck inlay + coachroof with dark windows
  addBox(g, hb * 1.42, 0.08, len * 0.62, 0, 1.18, 0.35, m.teak);
  addBox(g, hb * 1.12, 0.56, len * 0.34, 0, 1.48, -0.35, m.hullWhite);
  addBox(g, hb * 1.16, 0.24, len * 0.26, 0, 1.54, -0.35, m.glassDark);
  // Sprayhood / dodger ahead of cockpit
  addBox(g, hb * 1.04, 0.48, 0.95, 0, 1.72, len * 0.13, coverMat, -0.18);
  // Cockpit coamings + helm pedestal
  addBox(g, 0.14, 0.32, len * 0.24, -hb * 0.62, 1.36, len * 0.28, m.hullWhite);
  addBox(g, 0.14, 0.32, len * 0.24, hb * 0.62, 1.36, len * 0.28, m.hullWhite);
  addSpar(g, new THREE.Vector3(0, 1.15, len * 0.34), new THREE.Vector3(0, 1.92, len * 0.34), 0.06, 0.05, m.hullWhite, 6);

  // Mast, double spreaders, boom + lazy bag, forestay, backstay & shrouds
  const mastH = len * 1.24;
  const mastZ = -len * 0.08;
  const mastBase = new THREE.Vector3(0, 1.35, mastZ);
  const mastTop = new THREE.Vector3(0, 1.35 + mastH, mastZ + 0.25);
  addSpar(g, mastBase, mastTop, 0.105, 0.065, m.metalMast, 8);

  const sp1Y = 1.35 + mastH * 0.44;
  const sp2Y = 1.35 + mastH * 0.72;
  addSpar(g, new THREE.Vector3(-1.35, sp1Y, mastZ + 0.16), new THREE.Vector3(1.35, sp1Y, mastZ + 0.16), 0.026, 0.026, m.metalMast, 5);
  addSpar(g, new THREE.Vector3(-0.95, sp2Y, mastZ + 0.20), new THREE.Vector3(0.95, sp2Y, mastZ + 0.20), 0.022, 0.022, m.metalMast, 5);

  const boomY = 2.45;
  addSpar(g, new THREE.Vector3(0, boomY, mastZ), new THREE.Vector3(0, boomY + 0.12, mastZ + len * 0.36), 0.07, 0.06, m.metalMast, 7);
  addBox(g, 0.22, 0.28, len * 0.33, 0, boomY + 0.18, mastZ + len * 0.18, coverMat);

  addSpar(g, new THREE.Vector3(-hb * 0.90, 1.20, mastZ + 0.35), mastTop, 0.014, 0.012, m.rigging, 4);
  addSpar(g, new THREE.Vector3(hb * 0.90, 1.20, mastZ + 0.35), mastTop, 0.014, 0.012, m.rigging, 4);
  addSpar(g, new THREE.Vector3(0, 1.48, -len * 0.50), mastTop, 0.020, 0.016, m.sailCoverCream, 5);
  addSpar(g, new THREE.Vector3(0, 1.26, len * 0.48), mastTop, 0.012, 0.012, m.rigging, 4);

  return g;
}

/** 4. Classic Wooden Cutter */
function buildClassicCutter(seed: number): THREE.Group {
  const m = getSharedMats();
  const g = new THREE.Group();
  const len = 13.4 + seed * 2.8;
  const hb = len * 0.132;
  const hullMat = seed < 0.35 ? m.hullMahogany : seed < 0.70 ? m.hullGreen : m.hullNavy;

  const hullGeom = createLoftedHullGeometry(len, hb, 0.85, 0.98, 0.44, 0.22, 0.42, 0.14, 12);
  const hull = new THREE.Mesh(hullGeom, hullMat);
  hull.castShadow = true;
  hull.receiveShadow = true;
  g.add(hull);

  // Teak deck + mahogany cabin trunk with brass portholes
  addBox(g, hb * 1.45, 0.07, len * 0.66, 0, 1.04, 0.2, m.teak);
  addBox(g, hb * 0.98, 0.48, len * 0.30, 0, 1.30, 0.15, m.hullMahogany);
  addBox(g, hb * 1.02, 0.08, len * 0.31, 0, 1.56, 0.15, m.sailCoverCream);
  for (let i = -1; i <= 1; i++) {
    for (const sx of [-1, 1]) {
      const port = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.085, 0.06, 8), m.brass);
      port.rotation.z = Math.PI * 0.5;
      port.position.set(sx * hb * 0.50, 1.32, 0.15 + i * 0.95);
      g.add(port);
    }
  }

  // Bowsprit + spruce mast + boom + tanbark furled sail
  const bowTip = new THREE.Vector3(0, 1.72, -len * 0.52 - 2.6);
  addSpar(g, new THREE.Vector3(0, 1.32, -len * 0.38), bowTip, 0.095, 0.055, m.woodMast, 8);

  const mastH = len * 1.15;
  const mastZ = -len * 0.14;
  const mastTop = new THREE.Vector3(0, 1.05 + mastH, mastZ + 0.35);
  addSpar(g, new THREE.Vector3(0, 1.05, mastZ), mastTop, 0.115, 0.065, m.woodMast, 8);
  addSpar(g, new THREE.Vector3(0, 2.05, mastZ), new THREE.Vector3(0, 2.15, mastZ + len * 0.46), 0.075, 0.06, m.woodMast, 7);
  addBox(g, 0.24, 0.26, len * 0.42, 0, 2.22, mastZ + len * 0.23, m.sailCoverTan);

  addSpar(g, new THREE.Vector3(-hb * 0.92, 1.08, mastZ + 0.30), mastTop, 0.015, 0.013, m.rigging, 4);
  addSpar(g, new THREE.Vector3(hb * 0.92, 1.08, mastZ + 0.30), mastTop, 0.015, 0.013, m.rigging, 4);
  addSpar(g, bowTip, mastTop, 0.015, 0.013, m.rigging, 4);

  return g;
}

/** 5. Traditional Coastal Fishing Boat / Trawler */
function buildFishingBoat(seed: number): THREE.Group {
  const m = getSharedMats();
  const g = new THREE.Group();
  const len = 10.6 + seed * 2.4;
  const hb = len * 0.185;
  const hullMat = seed < 0.34 ? m.hullNavy : seed < 0.67 ? m.hullRed : m.hullTeal;

  const hullGeom = createLoftedHullGeometry(len, hb, 0.72, 1.24, 0.52, 0.18, 0.78, 0.06, 10);
  const hull = new THREE.Mesh(hullGeom, hullMat);
  hull.castShadow = true;
  hull.receiveShadow = true;
  g.add(hull);

  // Heavy black rubber rub-rail along sheer + working aft deck
  addBox(g, hb * 1.98, 0.12, len * 0.68, 0, 1.26, 0.65, m.rubberBlack);
  addBox(g, hb * 1.65, 0.08, len * 0.74, 0, 1.20, 0.55, m.teak);

  // Forward wheelhouse with 3-sided bridge windows + roof brow
  const whW = hb * 1.18;
  const whL = len * 0.26;
  const whZ = -len * 0.12;
  addBox(g, whW, 1.65, whL, 0, 2.02, whZ, m.hullWhite);
  addBox(g, whW + 0.06, 0.58, whL * 0.80, 0, 2.28, whZ - 0.10, m.glassDark);
  addBox(g, whW * 0.86, 0.58, whL + 0.06, 0, 2.28, whZ, m.glassDark);
  addBox(g, whW + 0.28, 0.12, whL + 0.36, 0, 2.90, whZ - 0.08, m.hullWhite);

  // Radar mast + aft fishing A-frame gantry & boom derrick
  const mastBase = new THREE.Vector3(0, 2.94, whZ);
  addSpar(g, mastBase, new THREE.Vector3(0, 5.25, whZ + 0.18), 0.065, 0.045, m.metalMast, 6);
  addBox(g, 0.68, 0.16, 0.28, 0, 4.35, whZ + 0.10, m.hullWhite); // radar scanner

  const gZ = len * 0.34;
  addSpar(g, new THREE.Vector3(-hb * 0.72, 1.25, gZ), new THREE.Vector3(-hb * 0.52, 4.25, gZ + 0.25), 0.055, 0.045, m.metalMast, 6);
  addSpar(g, new THREE.Vector3(hb * 0.72, 1.25, gZ), new THREE.Vector3(hb * 0.52, 4.25, gZ + 0.25), 0.055, 0.045, m.metalMast, 6);
  addSpar(g, new THREE.Vector3(-hb * 0.56, 4.22, gZ + 0.25), new THREE.Vector3(hb * 0.56, 4.22, gZ + 0.25), 0.05, 0.05, m.metalMast, 6);

  // Fish crates & orange lifebuoy on deck
  addBox(g, 0.65, 0.42, 0.92, -hb * 0.35, 1.44, len * 0.16, m.hullTeal);
  addBox(g, 0.62, 0.38, 0.86, hb * 0.32, 1.42, len * 0.20, m.orangeBuoy);
  const buoy = new THREE.Mesh(new THREE.TorusGeometry(0.28, 0.07, 8, 14), m.orangeBuoy);
  buoy.position.set(whW * 0.53, 1.95, whZ + 0.25);
  buoy.rotation.y = Math.PI * 0.5;
  g.add(buoy);

  return g;
}

/** 6. Wooden Open Tender / Barque */
function buildWoodenDinghy(seed: number): THREE.Group {
  const m = getSharedMats();
  const g = new THREE.Group();
  const len = 4.6 + seed * 1.4;
  const hb = len * 0.20;
  const hullMat = seed < 0.4 ? m.hullWhite : seed < 0.72 ? m.hullTeal : m.hullRed;

  const hullGeom = createLoftedHullGeometry(len, hb, 0.28, 0.52, 0.22, 0.10, 0.62, 0.06, 9);
  const hull = new THREE.Mesh(hullGeom, hullMat);
  hull.castShadow = true;
  hull.receiveShadow = true;
  g.add(hull);

  // Interior sole + 3 wooden rowing thwarts (benches) + wooden gunwale trim
  addBox(g, hb * 1.25, 0.06, len * 0.64, 0, 0.22, 0.15, m.teak);
  for (const tz of [-len * 0.22, 0.05, len * 0.28]) {
    const bw = tz < -0.5 ? hb * 1.35 : hb * 1.65;
    addBox(g, bw, 0.06, 0.30, 0, 0.48, tz, m.woodLight);
  }
  // Pair of wooden oars resting neatly across the thwarts
  addSpar(g, new THREE.Vector3(-hb * 0.38, 0.54, -len * 0.30), new THREE.Vector3(hb * 0.25, 0.54, len * 0.36), 0.024, 0.020, m.woodLight, 6);
  addSpar(g, new THREE.Vector3(hb * 0.35, 0.54, -len * 0.28), new THREE.Vector3(-hb * 0.22, 0.54, len * 0.35), 0.024, 0.020, m.woodLight, 6);

  return g;
}

const ALL_TYPES: AnchoredBoatType[] = [
  'catamaran_cruiser',
  'catamaran_flybridge',
  'sailboat_sloop',
  'sailboat_classic',
  'fishing_boat',
  'dinghy_barque',
];

export type BoatRegion = 'caribbean' | 'ireland' | 'solent' | 'scotland';

let replacementCounter = 0;

/**
 * Picks one of the 6 sculpted boat models tailored to each sailing region with guaranteed rich variety:
 * - Caribbean (St Barths / St Martin): cruising & flybridge catamarans, sloops, classic cutters, fishing boats & wooden barques
 * - Ireland (Fastnet / Cape Clear): Irish fishing trawlers, West Cork classic wooden cutters, Atlantic sloops & wooden rowing barques
 * - Solent (Cowes / Osborne Bay): British classic cutters, racing/cruising sloops, cruising catamaran, fishing boat & wooden tenders
 * - Scotland (Kerrera / Oban): Scottish fishing boats, classic wooden cutters, sloops & wooden dinghies
 */
export function pickAnchoredBoatType(
  placeholderName: string,
  slotIndex = 0,
  region: BoatRegion = 'caribbean'
): AnchoredBoatType {
  const lower = placeholderName.toLowerCase();

  if (region === 'ireland' || region === 'scotland') {
    const atlanticMix: AnchoredBoatType[] = [
      'fishing_boat',
      'sailboat_classic',
      'dinghy_barque',
      'sailboat_sloop',
      'fishing_boat',
      'sailboat_classic',
    ];
    return atlanticMix[slotIndex % atlanticMix.length];
  }

  if (region === 'solent') {
    const solentMix: AnchoredBoatType[] = [
      'sailboat_classic',
      'sailboat_sloop',
      'fishing_boat',
      'sailboat_sloop',
      'catamaran_cruiser',
      'dinghy_barque',
    ];
    return solentMix[slotIndex % solentMix.length];
  }

  // Caribbean region: preserve catamarans on Cat slots, cycle all non-cat types on Super/Sail/bay slots
  if (lower.includes('cat')) {
    return slotIndex % 2 === 0 ? 'catamaran_cruiser' : 'catamaran_flybridge';
  }
  if (lower.includes('corossol')) {
    const corossolMix: AnchoredBoatType[] = ['fishing_boat', 'dinghy_barque', 'sailboat_classic'];
    return corossolMix[slotIndex % corossolMix.length];
  }
  if (lower.includes('super')) {
    const superMix: AnchoredBoatType[] = ['sailboat_classic', 'sailboat_sloop'];
    return superMix[slotIndex % superMix.length];
  }
  if (lower.includes('sail')) {
    const sailMix: AnchoredBoatType[] = ['fishing_boat', 'dinghy_barque', 'sailboat_sloop', 'sailboat_classic'];
    return sailMix[slotIndex % sailMix.length];
  }
  return ALL_TYPES[slotIndex % ALL_TYPES.length];
}

export function createAnchoredBoat(type: AnchoredBoatType, seedKey: string): THREE.Group {
  const seed = hashSeed(`${type}:${seedKey}`);
  switch (type) {
    case 'catamaran_cruiser':
      return buildCatamaran(false, seed);
    case 'catamaran_flybridge':
      return buildCatamaran(true, seed);
    case 'sailboat_sloop':
      return buildCruisingSloop(seed);
    case 'sailboat_classic':
      return buildClassicCutter(seed);
    case 'fishing_boat':
      return buildFishingBoat(seed);
    case 'dinghy_barque':
      return buildWoodenDinghy(seed);
  }
}

/**
 * Replaces a boxy GLB placeholder `BobbingBoat_*` (or `CC_Boat_*`) with a region-authentic sculpted 3D vessel
 * at the exact same world position & heading, hiding the placeholder mesh cleanly.
 */
export function replacePlaceholderWithAnchoredBoat(
  placeholder: THREE.Object3D,
  region: BoatRegion = 'caribbean'
): THREE.Group {
  placeholder.visible = false;
  const slot = replacementCounter++;
  const type = pickAnchoredBoatType(placeholder.name, slot, region);
  const boat = createAnchoredBoat(type, `${region}_${placeholder.name}_${slot}`);
  boat.name = `Sculpted_${placeholder.name}`;
  boat.position.copy(placeholder.position);
  boat.position.y = 0;
  boat.rotation.copy(placeholder.rotation);
  if (placeholder.parent) {
    placeholder.parent.add(boat);
  }
  return boat;
}
