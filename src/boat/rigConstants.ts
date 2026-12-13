/**
 * Exact geometric constants for Tally Ho (Albert Strange 1910 gaff cutter).
 * Three.js boat local coordinates:
 *   +X = Starboard, -X = Port
 *   +Y = Up (Waterline = 0)
 *   -Z = Forward (Bow), +Z = Aft (Stern/Transom)
 *
 * Blender modeling coordinates map via export_yup=True:
 *   blender_x =  three_x
 *   blender_y = -three_z
 *   blender_z =  three_y
 */
export const RIG = {
  // Hull principal dimensions (meters)
  lod: 14.48,
  lwl: 13.43,
  beam: 3.91,
  draft: 2.13,

  // Key hull stations (Three.js local coords)
  bowStem: [0, 1.68, -7.40] as const,
  bowspritHeel: [0, 1.52, -5.15] as const,
  bowspritTip: [0, 2.30, -11.55] as const,
  bowspritJibAttach: [0, 2.02, -9.80] as const,
  transomTopCenter: [0, 1.32, 7.13] as const,
  anchorHawse: [-0.28, 1.52, -6.92] as const,

  // Mast axis (raked ~2.3 deg aft)
  mastDeck: [0, 1.18, -2.10] as const,
  mastGooseneck: [0, 2.05, -2.06] as const,
  mastHounds: [0, 12.60, -1.62] as const,
  mastCap: [0, 13.85, -1.56] as const,
  topmastTruck: [0, 18.20, -1.36] as const,

  // Pivots (must match Blender object origins exactly)
  rudderPivot: [0, 0.45, 7.10] as const,
  boomPivot: [0, 2.05, -1.94] as const,
  gaffLoweredY: 2.55,
  gaffReefedY: 7.90,
  gaffHoistedY: 11.55,

  // Spar lengths
  boomLength: 9.45,
  gaffLength: 6.75,

  // Mainsail luff & leech proportions
  mainFootLength: 8.95,
  mainHeadLength: 6.45,
  gaffPeakAngleHoisted: 0.72, // ~41.2 deg upward from horizontal
  gaffPeakAngleReefed: 0.62,  // ~35.5 deg
  gaffPeakAngleLowered: 0.08, // ~4.6 deg resting on boom

  // Headsail tack & head positions (Three.js local coords, matching Tally Ho photos)
  staysailTack: [0, 1.72, -7.10] as const,
  staysailHead: [0, 11.85, -1.66] as const,
  staysailClewZ: -2.65,
  staysailClewY: 1.95,

  jibTack: [0, 2.02, -9.80] as const,
  jibHead: [0, 13.45, -1.58] as const,
  jibClewZ: -3.40,
  jibClewY: 2.55,

  flyingJibTack: [0, 2.30, -11.45] as const,
  flyingJibHead: [0, 17.85, -1.38] as const,
  flyingJibClewZ: -4.90,
  flyingJibClewY: 6.10, // High-cut jib topsail leaving clear air beneath!

  // Helm camera position (inside aft cockpit looking forward over tiller, hand, & cabin companionway)
  helmEyePos: [0.48, 2.28, 6.28] as const,
} as const;

/**
 * Exact geometric constants for Class 2 William Fife 15m JI / Fife Racing Cutters
 * (Tuiga 1909, The Lady Anne 1912, Pen Duick 1898).
 * Waterline entry/exit ~ (-7.35 .. +6.70) with long sweeping overhangs (-9.60 .. +10.00).
 */
export const FIFE_RIG = {
  lod: 19.60,
  lwl: 14.05,
  beam: 3.66,
  draft: 2.55,

  bowspritTip: [0, 2.25, -14.10] as const,
  bowspritJibAttach: [0, 1.98, -11.90] as const,
  anchorHawse: [-0.24, 1.24, -7.25] as const,

  mastDeck: [0, 1.05, -2.45] as const,
  mastGooseneck: [0, 2.10, -2.40] as const,
  mastHounds: [0, 15.80, -1.78] as const,
  mastCap: [0, 17.30, -1.70] as const,
  topmastTruck: [0, 23.20, -1.42] as const,

  boomPivot: [0, 2.10, -2.28] as const,
  gaffLoweredY: 2.65,
  gaffReefedY: 10.10,
  gaffHoistedY: 14.65,

  boomLength: 11.80,
  gaffLength: 8.10,
  mainFootLength: 11.25,
  mainHeadLength: 7.75,
  gaffPeakAngleHoisted: 0.76,
  gaffPeakAngleReefed: 0.65,
  gaffPeakAngleLowered: 0.08,

  staysailTack: [0, 1.42, -9.30] as const,
  staysailHead: [0, 15.05, -1.82] as const,
  staysailClewZ: -3.20,
  staysailClewY: 1.72,

  jibTack: [0, 1.98, -11.90] as const,
  jibHead: [0, 16.90, -1.72] as const,
  jibClewZ: -4.10,
  jibClewY: 2.30,

  flyingJibTack: [0, 2.23, -14.00] as const,
  flyingJibHead: [0, 22.85, -1.44] as const,
  flyingJibClewZ: -5.80,
  flyingJibClewY: 6.80,
} as const;

/**
 * Exact geometric constants for Johanna Lucretia (1945 Ghent-built 2-masted Topsail Schooner).
 * Matches scripts/build_johanna_lucretia.py (Three.js z = -blender_y, y = blender_z).
 */
export const JOHANNA_RIG = {
  lod: 16.00,
  lwl: 14.35,
  beam: 4.16,
  draft: 2.35,

  bowspritTip: [0, 2.86, -12.60] as const,
  bowspritJibAttach: [0, 2.52, -10.45] as const,
  anchorHawse: [-0.36, 1.88, -7.80] as const,

  // Mainmast (aft mast, taller)
  mainDeck: [0, 1.00, -0.45] as const,
  mainCap: [0, 15.65, 0.05] as const,
  mainTopmastTruck: [0, 20.10, 0.28] as const,
  boomPivot: [0, 2.42, -0.33] as const,
  boomLength: 7.35,
  mainFootLength: 7.05,
  gaffLength: 5.60,
  mainHeadLength: 5.35,
  gaffLoweredY: 3.00,
  gaffReefedY: 9.20,
  gaffHoistedY: 13.10,

  // Foremast (carries boomed gaff foresail + square fore-topsail on two articulated yards)
  foreDeck: [0, 1.00, -4.65] as const,
  foreCap: [0, 13.45, -4.22] as const,
  foreTopmastTruck: [0, 17.85, -3.98] as const,
  foreBoomPivot: [0, 2.38, -4.53] as const,
  foreBoomLength: 3.72,
  foreFootLength: 3.45,
  foreGaffLength: 3.35,
  foreHeadLength: 3.15,
  foreGaffLoweredY: 2.95,
  foreGaffReefedY: 7.20,
  foreGaffHoistedY: 10.40,

  // Square Fore-Topsail ("Hunier carré") articulated horizontal yards
  lowerYardY: 12.60,
  lowerYardZ: -4.26,
  lowerYardHalfWidth: 3.18,
  lowerYardFwdOffset: -0.22,
  upperYardLoweredY: 13.30,
  upperYardHoistedY: 16.55,
  upperYardHalfWidth: 2.40,
  upperYardFwdOffset: -0.18,

  // Headsails (Staysail, Inner Jib, Flying Jib)
  staysailTack: [0, 2.18, -8.28] as const,
  staysailHead: [0, 12.15, -4.26] as const,
  staysailClewZ: -5.15,
  staysailClewY: 2.35,

  jibTack: [0, 2.52, -10.45] as const,
  jibHead: [0, 13.45, -4.21] as const,
  jibClewZ: -5.85,
  jibClewY: 2.80,

  flyingJibTack: [0, 2.84, -12.50] as const,
  flyingJibHead: [0, 17.35, -4.02] as const,
  flyingJibClewZ: -7.10,
  flyingJibClewY: 5.85,

  // Angled stern flagstaff for animated waving Red Ensign (classic 2:1 British ensign proportions)
  ensignStaffTop: [0, 2.98, 9.24] as const,
  ensignStaffBot: [0, 2.04, 7.95] as const,
} as const;
