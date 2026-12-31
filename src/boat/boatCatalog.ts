export type BoatId =
  | 'tally-ho'
  | 'jolie-brise'
  | 'la-goleta'
  | 'johanna-lucretia'
  | 'la-belle-poule'
  | 'tuiga'
  | 'lady-anne'
  | 'pen-duick'
  | 'duyfken'
  | 'hermione'
  | 'victory';

export type BoatClassId = 'fastnet' | 'schooners' | 'fife15mr' | 'divers';

export interface BoatPolarProfile {
  upwind: number;
  reach: number;
  downwind: number;
  stability: number;
  sailAreaMult: number;
  hullSpeedMult: number;
  agility: number;
  massKg: number;
  /** Real waterline/hull length (m) for wave spanning & pitch period */
  lengthM: number;
  /** Real hull beam (m) for roll wave spanning */
  beamM: number;
  /** Rotational yaw inertia multiplier (1.0 = Tally Ho 30t, 3.6 = L'Hermione 1160t) */
  yawInertia: number;
  /** Rudder/wheel response speed (rad/s-like lerp factor; lower = heavier ship's wheel) */
  helmRate: number;
  /** Closest apparent wind angle (deg) before sails luff / stall in irons */
  minPointingDeg: number;
}

export interface HullWaterlineProfile {
  /** Aft waterline exit in local forward meters (negative) */
  sternFwd: number;
  /** Forward waterline stem entry in local forward meters (positive) */
  bowFwd: number;
  /** Maximum waterline half-beam (meters) */
  maxHalfBeam: number;
  /** 16 evenly spaced exact waterline half-beams (meters) from sternFwd (0) to bowFwd (15) */
  halfBeams: number[];
  /** Depth below waterline to depress ocean vertices inside the hull cavity (meters) */
  interiorDepth: number;
  /** Freeboard ceiling above waterline for interior ocean fragment discard (meters) */
  freeboardY: number;
}

export interface BoatSpec {
  id: BoatId;
  boatClass: BoatClassId;
  name: string;
  year: number;
  rigType: 'cutter' | 'schooner' | 'topsail_schooner' | 'fife15mr' | 'dutch_jacht' | 'frigate_3m';
  helmType: 'tiller' | 'wheel';
  rigLabelFr: string;
  rigLabelEn: string;
  designer: string;
  taglineFr: string;
  taglineEn: string;
  modelUrl: string;
  sailTintHex: number;
  hullAccentHex: string;
  polars: BoatPolarProfile;
  waterline: HullWaterlineProfile;
}

export const BOAT_CATALOG: Record<BoatId, BoatSpec> = {
  'tally-ho': {
    id: 'tally-ho',
    boatClass: 'fastnet',
    name: 'Tally Ho',
    year: 1910,
    rigType: 'cutter',
    helmType: 'tiller',
    rigLabelFr: 'Cotre aurique (1 mât)',
    rigLabelEn: 'Gaff Cutter (1 mast)',
    designer: 'Albert Strange',
    taglineFr: 'Coque blanche · Vainqueur Fastnet 1927 (temps compensé)',
    taglineEn: 'White hull · 1927 Fastnet winner on corrected time',
    modelUrl: './models/tally_ho.glb?v=3',
    sailTintHex: 0xfbf4e2,
    hullAccentHex: '#e8edf2',
    polars: {
      upwind: 1.04,
      reach: 1.00,
      downwind: 1.00,
      stability: 1.00,
      sailAreaMult: 1.00,
      hullSpeedMult: 1.00,
      agility: 1.00,
      massKg: 30000,
      lengthM: 14.5,
      beamM: 3.9,
      yawInertia: 1.00,
      helmRate: 5.2,
      minPointingDeg: 32,
    },
    waterline: {
      sternFwd: -7.19,
      bowFwd: 7.26,
      maxHalfBeam: 1.74,
      halfBeams: [0.59, 1.01, 1.30, 1.39, 1.62, 1.64, 1.74, 1.71, 1.73, 1.72, 1.65, 1.45, 1.26, 0.97, 0.59, 0.22],
      interiorDepth: 1.35,
      freeboardY: 1.10,
    },
  },
  'la-goleta': {
    id: 'la-goleta',
    boatClass: 'schooners',
    name: 'La Goleta',
    year: 1925,
    rigType: 'schooner',
    helmType: 'wheel',
    rigLabelFr: 'Goélette aurique (2 mâts)',
    rigLabelEn: 'Gaff Schooner (2 masts)',
    designer: 'John Alden',
    taglineFr: 'Coque bleu nuit · 1re sur la ligne Fastnet 1927 (52 min d’avance)',
    taglineEn: 'Midnight navy hull · 1927 Fastnet Line Honours (52m ahead)',
    modelUrl: './models/la_goleta.glb?v=8',
    sailTintHex: 0xf7eed6,
    hullAccentHex: '#60a5fa',
    polars: {
      upwind: 0.96,
      reach: 1.07,
      downwind: 1.05,
      stability: 1.05,
      sailAreaMult: 1.02,
      hullSpeedMult: 1.03,
      agility: 0.86,
      massKg: 31500,
      lengthM: 18.0,
      beamM: 4.5,
      yawInertia: 1.28,
      helmRate: 4.0,
      minPointingDeg: 37,
    },
    waterline: {
      sternFwd: -7.19,
      bowFwd: 7.25,
      maxHalfBeam: 1.71,
      halfBeams: [0.59, 1.01, 1.30, 1.39, 1.62, 1.64, 1.65, 1.66, 1.65, 1.65, 1.65, 1.45, 1.26, 0.97, 0.59, 0.22],
      interiorDepth: 1.35,
      freeboardY: 1.10,
    },
  },
  'johanna-lucretia': {
    id: 'johanna-lucretia',
    boatClass: 'schooners',
    name: 'Johanna Lucretia',
    year: 1945,
    rigType: 'topsail_schooner',
    helmType: 'wheel',
    rigLabelFr: 'Goélette à hunier carré (2 mâts)',
    rigLabelEn: 'Topsail Schooner (Square Topsail)',
    designer: 'Chantier Rhoose (Gand)',
    taglineFr: 'Coque noire & pavois gris · Hunier carré & voile d’étai · Mer du Nord 1945',
    taglineEn: 'Black hull & pale bulwarks · Square fore-topsail & fisherman · Ghent 1945',
    modelUrl: './models/johanna_lucretia.glb?v=9',
    sailTintHex: 0xf6ebd4,
    hullAccentHex: '#cbd5e1',
    polars: {
      upwind: 0.93,
      reach: 1.11,
      downwind: 1.15,
      stability: 1.16,
      sailAreaMult: 1.14,
      hullSpeedMult: 1.07,
      agility: 0.66,
      massKg: 42000,
      lengthM: 28.0,
      beamM: 5.6,
      yawInertia: 1.85,
      helmRate: 2.7,
      minPointingDeg: 40,
    },
    waterline: {
      sternFwd: -6.83,
      bowFwd: 7.78,
      maxHalfBeam: 1.73,
      halfBeams: [0.22, 0.82, 1.18, 1.41, 1.58, 1.65, 1.69, 1.72, 1.73, 1.72, 1.57, 1.47, 1.17, 0.83, 0.35, 0.10],
      interiorDepth: 1.40,
      freeboardY: 1.25,
    },
  },
  'la-belle-poule': {
    id: 'la-belle-poule',
    boatClass: 'schooners',
    name: 'La Belle Poule',
    year: 1932,
    rigType: 'topsail_schooner',
    helmType: 'wheel',
    rigLabelFr: 'Goélette à hunier · Marine Nationale',
    rigLabelEn: 'French Navy Topsail Schooner',
    designer: 'Chantiers de Normandie (Fécamp)',
    taglineFr: 'Coque blanche & roufs acajou · Goélette école de la Marine Nationale (1932)',
    taglineEn: 'Pure white hull & mahogany deckhouses · Iconic 1932 French Navy topsail schooner',
    modelUrl: './models/la_belle_poule.glb?v=10',
    sailTintHex: 0xfdfcf7,
    hullAccentHex: '#ffffff',
    polars: {
      upwind: 0.95,
      reach: 1.13,
      downwind: 1.16,
      stability: 1.14,
      sailAreaMult: 1.15,
      hullSpeedMult: 1.08,
      agility: 0.70,
      massKg: 39500,
      lengthM: 26.5,
      beamM: 5.4,
      yawInertia: 1.75,
      helmRate: 2.9,
      minPointingDeg: 39,
    },
    waterline: {
      sternFwd: -6.83,
      bowFwd: 7.78,
      maxHalfBeam: 1.73,
      halfBeams: [0.23, 0.81, 1.15, 1.40, 1.58, 1.65, 1.69, 1.72, 1.73, 1.72, 1.57, 1.47, 1.17, 0.83, 0.35, 0.10],
      interiorDepth: 1.40,
      freeboardY: 1.25,
    },
  },
  'jolie-brise': {
    id: 'jolie-brise',
    boatClass: 'fastnet',
    name: 'Jolie Brise',
    year: 1913,
    rigType: 'cutter',
    helmType: 'tiller',
    rigLabelFr: 'Cotre pilote du Havre · Voiles tannées',
    rigLabelEn: 'Le Havre Pilot Cutter · Tanbark Sails',
    designer: 'Alexandre Pâris',
    taglineFr: 'Coque noire · 3× vainqueur Fastnet (1925, 1929, 1930)',
    taglineEn: 'Black hull · 3× Fastnet winner (1925, 1929, 1930)',
    modelUrl: './models/jolie_brise.glb?v=7',
    sailTintHex: 0xc26537,
    hullAccentHex: '#f59e0b',
    polars: {
      upwind: 1.01,
      reach: 1.02,
      downwind: 1.04,
      stability: 1.12,
      sailAreaMult: 1.00,
      hullSpeedMult: 1.00,
      agility: 1.00,
      massKg: 30000,
      lengthM: 14.5,
      beamM: 3.9,
      yawInertia: 1.00,
      helmRate: 5.2,
      minPointingDeg: 32,
    },
    waterline: {
      sternFwd: -7.19,
      bowFwd: 7.25,
      maxHalfBeam: 1.71,
      halfBeams: [0.59, 1.01, 1.30, 1.39, 1.62, 1.64, 1.65, 1.66, 1.65, 1.65, 1.65, 1.45, 1.26, 0.97, 0.59, 0.22],
      interiorDepth: 1.35,
      freeboardY: 1.10,
    },
  },
  tuiga: {
    id: 'tuiga',
    boatClass: 'fife15mr',
    name: 'Tuiga',
    year: 1909,
    rigType: 'fife15mr',
    helmType: 'wheel',
    rigLabelFr: '15 m JI · Plan William Fife III',
    rigLabelEn: '15m JI · William Fife III',
    designer: 'William Fife III',
    taglineFr: 'Coque blanche · Amiral du Yacht Club de Monaco · 19,6 m de pure régate',
    taglineEn: 'White hull · Yacht Club de Monaco flagship · 19.6m racing cutter',
    modelUrl: './models/tuiga.glb?v=10',
    sailTintHex: 0xfcf6e8,
    hullAccentHex: '#f4efe3',
    polars: {
      upwind: 1.24,
      reach: 1.22,
      downwind: 1.20,
      stability: 0.94,
      sailAreaMult: 1.30,
      hullSpeedMult: 1.28,
      agility: 1.24,
      massKg: 26000,
      lengthM: 23.0,
      beamM: 4.1,
      yawInertia: 0.92,
      helmRate: 5.0,
      minPointingDeg: 29,
    },
    waterline: {
      sternFwd: -8.29,
      bowFwd: 8.04,
      maxHalfBeam: 1.42,
      halfBeams: [0.17, 0.56, 0.76, 0.99, 1.13, 1.32, 1.40, 1.42, 1.40, 1.35, 1.26, 1.01, 0.77, 0.51, 0.24, 0.03],
      interiorDepth: 1.05,
      freeboardY: 0.90,
    },
  },
  'lady-anne': {
    id: 'lady-anne',
    boatClass: 'fife15mr',
    name: 'The Lady Anne',
    year: 1912,
    rigType: 'fife15mr',
    helmType: 'wheel',
    rigLabelFr: '15 m JI · Acajou verni (William Fife)',
    rigLabelEn: '15m JI · Varnished Mahogany (Fife)',
    designer: 'William Fife III',
    taglineFr: 'Coque en acajou verni · Pur-sang des régates britanniques de 1912',
    taglineEn: 'Varnished mahogany hull · Iconic 1912 Scottish 15m JI racer',
    modelUrl: './models/lady_anne.glb?v=12',
    sailTintHex: 0xf8efd8,
    hullAccentHex: '#b45309',
    polars: {
      upwind: 1.22,
      reach: 1.28,
      downwind: 1.26,
      stability: 0.98,
      sailAreaMult: 1.34,
      hullSpeedMult: 1.31,
      agility: 1.22,
      massKg: 26500,
      lengthM: 23.2,
      beamM: 4.1,
      yawInertia: 0.94,
      helmRate: 4.9,
      minPointingDeg: 29,
    },
    waterline: {
      sternFwd: -8.29,
      bowFwd: 8.04,
      maxHalfBeam: 1.42,
      halfBeams: [0.17, 0.56, 0.76, 0.99, 1.13, 1.32, 1.40, 1.42, 1.40, 1.35, 1.26, 1.01, 0.77, 0.51, 0.24, 0.03],
      interiorDepth: 1.05,
      freeboardY: 0.90,
    },
  },
  'pen-duick': {
    id: 'pen-duick',
    boatClass: 'fife15mr',
    name: 'Pen Duick',
    year: 1898,
    rigType: 'fife15mr',
    helmType: 'tiller',
    rigLabelFr: 'Plan Fife (Fairlie) · Barre franche',
    rigLabelEn: 'William Fife (Fairlie) · Tiller',
    designer: 'William Fife III',
    taglineFr: 'Coque noire à liseré or · Plan Fife légendaire d’Éric Tabarly',
    taglineEn: 'Black hull & gold cove · Éric Tabarly’s legendary William Fife design',
    modelUrl: './models/pen_duick.glb?v=11',
    sailTintHex: 0xf5ecd6,
    hullAccentHex: '#d4af37',
    polars: {
      upwind: 1.26,
      reach: 1.20,
      downwind: 1.18,
      stability: 0.90,
      sailAreaMult: 1.25,
      hullSpeedMult: 1.24,
      agility: 1.30,
      massKg: 21000,
      lengthM: 15.1,
      beamM: 2.9,
      yawInertia: 0.78,
      helmRate: 6.0,
      minPointingDeg: 28,
    },
    waterline: {
      sternFwd: -8.29,
      bowFwd: 8.04,
      maxHalfBeam: 1.42,
      halfBeams: [0.17, 0.56, 0.76, 0.99, 1.13, 1.32, 1.40, 1.42, 1.40, 1.35, 1.26, 1.01, 0.77, 0.51, 0.24, 0.03],
      interiorDepth: 1.05,
      freeboardY: 0.90,
    },
  },
  duyfken: {
    id: 'duyfken',
    boatClass: 'divers',
    name: 'Duyfken',
    year: 1606,
    rigType: 'dutch_jacht',
    helmType: 'wheel',
    rigLabelFr: 'Jacht hollandais VOC · 3 mâts carrés & artimon latin',
    rigLabelEn: '1606 Dutch VOC Jacht · 3-Masted Square-Rigger',
    designer: 'VOC (Amsterdam, 1606)',
    taglineFr: 'Château arrière hollandais · 6 voiles (carrées, civadière & latine) · Explorateur 1606',
    taglineEn: '17th-century Dutch oak hull · 6 sails (square courses, topsails, spritsail & lateen)',
    modelUrl: './models/duyfken.glb?v=30',
    sailTintHex: 0xebdcb9,
    hullAccentHex: '#d4a23a',
    polars: {
      upwind: 0.72,
      reach: 1.04,
      downwind: 1.18,
      stability: 1.22,
      sailAreaMult: 1.18,
      hullSpeedMult: 0.96,
      agility: 0.44,
      massKg: 48000,
      lengthM: 20.0,
      beamM: 6.0,
      yawInertia: 2.60,
      helmRate: 1.65,
      minPointingDeg: 60,
    },
    waterline: {
      sternFwd: -9.22,
      bowFwd: 7.95,
      maxHalfBeam: 2.90,
      halfBeams: [1.21, 1.81, 2.21, 2.44, 2.60, 2.72, 2.81, 2.87, 2.90, 2.90, 2.88, 2.78, 2.60, 2.32, 1.94, 1.23],
      interiorDepth: 2.20,
      freeboardY: 2.80,
    },
  },
  hermione: {
    id: 'hermione',
    boatClass: 'divers',
    name: 'L’Hermione',
    year: 1779,
    rigType: 'frigate_3m',
    helmType: 'wheel',
    rigLabelFr: 'Frégate de 12 (Rochefort) · 3 mâts carré (1:1)',
    rigLabelEn: '1779 French 32-Gun Frigate · Full-Rigged Ship (1:1)',
    designer: 'Henri Chevillard (Rochefort, 1779)',
    taglineFr: 'Frégate de La Fayette (44,2 m · 1:1) · 3 mâts carrés, 14 voiles & 26 canons de 12',
    taglineEn: 'Lafayette’s 1779 frigate (44.2 m · 1:1) · Full 3-masted square-rigger & 26 guns',
    modelUrl: './models/hermione.glb?v=6',
    sailTintHex: 0xf2e7cd,
    hullAccentHex: '#d99b2e',
    polars: {
      upwind: 0.80,
      reach: 1.18,
      downwind: 1.32,
      stability: 1.45,
      sailAreaMult: 1.38,
      hullSpeedMult: 1.28,
      agility: 0.26,
      massKg: 1160000,
      lengthM: 44.2,
      beamM: 11.2,
      yawInertia: 5.20,
      helmRate: 0.95,
      minPointingDeg: 54,
    },
    waterline: {
      sternFwd: -23.23,
      bowFwd: 20.85,
      maxHalfBeam: 5.74,
      halfBeams: [2.55, 3.83, 4.47, 4.83, 5.03, 5.42, 5.60, 5.71, 5.74, 5.74, 5.65, 5.40, 4.99, 4.62, 3.75, 2.10],
      interiorDepth: 4.50,
      freeboardY: 5.20,
    },
  },
  victory: {
    id: 'victory',
    boatClass: 'divers',
    name: 'HMS Victory',
    year: 1765,
    rigType: 'frigate_3m',
    helmType: 'wheel',
    rigLabelFr: 'Vaisseau de ligne 1er rang · 104 canons (1:1)',
    rigLabelEn: '104-Gun First-Rate Ship of the Line (1:1)',
    designer: 'Sir Thomas Slade (Chatham, 1765)',
    taglineFr: 'Navire amiral de Nelson (69,3 m · 3 550 t) · 3 ponts Nelson Chequer & 14 voiles',
    taglineEn: 'Nelson’s 1805 Trafalgar flagship (69.3 m · 3,550 t) · 3 gun decks & 14 sails',
    modelUrl: './models/victory.glb?v=9',
    sailTintHex: 0xf4ebd6,
    hullAccentHex: '#d69b38',
    polars: {
      upwind: 0.74,
      reach: 1.12,
      downwind: 1.30,
      stability: 1.65,
      sailAreaMult: 1.48,
      hullSpeedMult: 1.18,
      agility: 0.19,
      massKg: 3550000,
      lengthM: 56.7,
      beamM: 15.8,
      yawInertia: 7.40,
      helmRate: 0.72,
      minPointingDeg: 58,
    },
    waterline: {
      sternFwd: -27.27,
      bowFwd: 28.22,
      maxHalfBeam: 7.68,
      halfBeams: [6.21, 6.60, 6.92, 7.18, 7.38, 7.57, 7.65, 7.68, 7.68, 7.66, 7.57, 7.29, 6.92, 6.35, 5.45, 3.85],
      interiorDepth: 6.20,
      freeboardY: 8.40,
    },
  },
};

export const FASTNET_BOAT_IDS: BoatId[] = ['tally-ho', 'jolie-brise'];
export const SCHOONER_BOAT_IDS: BoatId[] = ['la-goleta', 'johanna-lucretia', 'la-belle-poule'];
export const FIFE_BOAT_IDS: BoatId[] = ['tuiga', 'lady-anne', 'pen-duick'];
export const DIVERS_BOAT_IDS: BoatId[] = ['duyfken', 'hermione', 'victory'];
export const BOAT_IDS: BoatId[] = [...FASTNET_BOAT_IDS, ...SCHOONER_BOAT_IDS, ...FIFE_BOAT_IDS, ...DIVERS_BOAT_IDS];

export function isBoatId(val: unknown): val is BoatId {
  return (
    val === 'tally-ho' ||
    val === 'jolie-brise' ||
    val === 'la-goleta' ||
    val === 'johanna-lucretia' ||
    val === 'la-belle-poule' ||
    val === 'tuiga' ||
    val === 'lady-anne' ||
    val === 'pen-duick' ||
    val === 'duyfken' ||
    val === 'hermione' ||
    val === 'victory'
  );
}

export function getBoatSpec(id: BoatId): BoatSpec {
  return BOAT_CATALOG[id] ?? BOAT_CATALOG['tally-ho'];
}

const BOAT_STORAGE_KEY = 'tallyho_selected_boat_v1';

export function loadSavedBoatId(): BoatId {
  try {
    const saved = localStorage.getItem(BOAT_STORAGE_KEY);
    if (isBoatId(saved)) return saved;
  } catch {
    // Ignore storage errors
  }
  return 'tally-ho';
}

export function saveBoatId(id: BoatId): void {
  try {
    localStorage.setItem(BOAT_STORAGE_KEY, id);
  } catch {
    // Ignore storage errors
  }
}
