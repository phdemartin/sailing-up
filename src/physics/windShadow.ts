import { BoatId, getBoatSpec } from '../boat/boatCatalog';

/**
 * Nearby yacht state needed to compute realistic aerodynamic wind-shadow
 * (blanketing, downwash/backwind deflection, and turbulent "dirty air").
 *
 * Grounded in yacht aerodynamics literature:
 * - C.A. Marchaj, "Aero-Hydrodynamics of Sailing"
 * - F. Fossati, "Aero-Hydrodynamics and the Performance of Sailing Yachts"
 * - University of Southampton / Melbourne CFD & wind-tunnel two-yacht interaction models:
 *   wake trails along the upwind yacht's apparent wind axis (slightly aft due to core slowdown),
 *   Gaussian cross-wake velocity deficit decaying over ~8–10 boat lengths,
 *   Newtonian downwash deflection (headers in bad air), turbulent lift loss, and safe-leeward backwind.
 */
export interface WindShadowBoat {
  id: string;
  boatId?: BoatId;
  x: number;
  z: number;
  vx: number;
  vz: number;
  heading: number;
  sailHoist?: number;
  spinnakerHoist?: number;
  heel?: number;
}

export interface WindShadowSample {
  /** Multiplicative factor on local true wind speed (e.g. 0.55 = 45% wind loss in close blanket). */
  speedFactor: number;
  /** True wind direction shift in radians (+ = clockwise / veering, - = backing). */
  dirShiftRad: number;
  /** Turbulent dirty-air intensity in [0, 1] (causes unsteady gusts/shifts, lift loss & luff flutter). */
  turbulence: number;
  /** Raw un-jittered blanketing intensity in [0, 1] (0 = clean air, ~0.55 = heavy blanket). */
  blanketIntensity: number;
}

const CLEAN_AIR: WindShadowSample = {
  speedFactor: 1,
  dirShiftRad: 0,
  turbulence: 0,
  blanketIntensity: 0,
};

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function wrapAngle(a: number): number {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

function hashIdPhase(id: string): number {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 1000) * 0.0062831853;
}

/**
 * Evaluate the local wind perturbation at (selfX, selfZ) caused by all nearby competitor yachts.
 *
 * World coordinate convention (matches sailingPhysics.ts):
 * - +X = East, -Z = North, +Z = South
 * - heading = 0 -> North (fwd = [0, -1]), +PI/2 -> East (fwd = [1, 0])
 * - trueWindDirRad = direction wind comes FROM (0 = North wind blowing South -> vel = [0, +W])
 */
export function computeFleetWindShadow(
  selfX: number,
  selfZ: number,
  ambientWindSpeedMs: number,
  ambientWindDirRad: number,
  time: number,
  otherBoats: readonly WindShadowBoat[]
): WindShadowSample {
  if (otherBoats.length === 0 || ambientWindSpeedMs < 0.35) {
    return CLEAN_AIR;
  }

  // Ambient true wind velocity vector (direction air travels toward)
  const ambWx = -ambientWindSpeedMs * Math.sin(ambientWindDirRad);
  const ambWz = ambientWindSpeedMs * Math.cos(ambientWindDirRad);
  const ambUx = ambWx / ambientWindSpeedMs;
  const ambUz = ambWz / ambientWindSpeedMs;

  let retainedSpeed = 1.0;
  let cleanAirProb = 1.0;
  let deflectWx = 0.0;
  let deflectWz = 0.0;
  let eddyPhaseAccum = 0.0;
  let eddyWeightSum = 0.0;

  for (let i = 0; i < otherBoats.length; i++) {
    const b = otherBoats[i];
    const rx = selfX - b.x;
    const rz = selfZ - b.z;
    const distSq = rx * rx + rz * rz;

    const spec = getBoatSpec(b.boatId ?? 'tally-ho');
    const isFife = spec.rigType === 'fife15mr';
    const isTopsailSchooner = spec.rigType === 'topsail_schooner';
    const isSchooner = spec.rigType === 'schooner';
    const lengthM = isFife ? 19.6 : isTopsailSchooner ? 18.2 : isSchooner ? 17.5 : 15.0;
    const maxRange = lengthM * 10.5;

    if (distSq > maxRange * maxRange || distSq < 0.25) {
      continue;
    }

    const hoist = clamp(b.sailHoist ?? 0.9, 0, 1);
    const spi = clamp(b.spinnakerHoist ?? 0, 0, 1);
    const heelAtten = Math.max(0.58, Math.cos(Math.abs(b.heel ?? 0) * 0.85));
    const rigScale = Math.sqrt(spec.polars.sailAreaMult);

    // Apparent wind vector seen by competitor B: air parcels shed from B's sails
    // drift downwind with the slightly slowed core wind (~0.92 * W0) while B advances at vB.
    const appWx = ambWx - b.vx;
    const appWz = ambWz - b.vz;
    const appSpeed = Math.hypot(appWx, appWz);

    let trailWx = 0.92 * ambWx - b.vx;
    let trailWz = 0.92 * ambWz - b.vz;
    // Guard against displacement yachts briefly surfing near wind speed on dead runs:
    // ensure wake trail always advects cleanly downwind rather than reversing behind the stern.
    const trailDotAmb = trailWx * ambUx + trailWz * ambUz;
    if (trailDotAmb < ambientWindSpeedMs * 0.18) {
      const blend = clamp((ambientWindSpeedMs * 0.18 - trailDotAmb) / Math.max(0.5, ambientWindSpeedMs * 0.35), 0, 1);
      trailWx = trailWx * (1 - blend) + ambWx * blend;
      trailWz = trailWz * (1 - blend) + ambWz * blend;
    }
    const trailMag = Math.hypot(trailWx, trailWz);
    const wakeUx = trailMag > 0.25 ? trailWx / trailMag : ambUx;
    const wakeUz = trailMag > 0.25 ? trailWz / trailMag : ambUz;
    // Unit vector perpendicular to wake centerline
    const wakePerpX = -wakeUz;
    const wakePerpZ = wakeUx;

    // Project our relative position onto competitor B's wake coordinates
    const sDown = rx * wakeUx + rz * wakeUz; // meters downstream along wake
    const nCross = rx * wakePerpX + rz * wakePerpZ; // meters lateral to wake centerline
    const dL = sDown / lengthM; // downstream distance in boat lengths

    // Competitor B's heading & apparent wind angle (determines lift vs bluff-body drag regime)
    const fwdBx = Math.sin(b.heading);
    const fwdBz = -Math.cos(b.heading);
    const appFromB = appSpeed > 0.25 ? Math.atan2(-appWx, appWz) : ambientWindDirRad;
    const awaB = wrapAngle(appFromB - b.heading);
    const absAwaB = Math.abs(awaB);
    const absAwaBDeg = (absAwaB * 180) / Math.PI;

    // Effective sail blockage: bare rig casts only a small wake; full rig + spinnaker casts a wide wall
    const workingBlock = 0.12 + 0.88 * (0.28 * Math.min(1, hoist / 0.25) + 0.72 * hoist);
    const broadReachFactor = smoothstep(85, 145, absAwaBDeg);
    const liftRegime = smoothstep(20, 36, absAwaBDeg) * (1 - smoothstep(105, 138, absAwaBDeg));

    // Peak velocity deficit at ~0.5-1.0L downstream:
    // - Close-hauled / beam reach working sails: ~0.39 (Fastnet) to ~0.45 (Fife 15m JI)
    // - Broad reach / dead run working sails: ~0.45 to ~0.50
    // - Full spinnaker downwind: up to ~0.56 (dynamic pressure q ~ v^2 drops ~75-80%, classic blanket pass!)
    const rawPeak =
      (0.39 * workingBlock * (1 + 0.14 * broadReachFactor) + 0.22 * spi) * rigScale * heelAtten;
    const peakDeficit = clamp(rawPeak, 0.04, 0.57);

    // -----------------------------------------------------------------------
    // 1. Primary Wind Shadow / Blanketing Cone (downstream of competitor B)
    // -----------------------------------------------------------------------
    if (dL > -0.15 && dL < 10.2) {
      const rampIn = smoothstep(-0.1, 0.42, dL);
      const longDecay =
        (1.0 / (1.0 + 0.24 * Math.pow(Math.max(0, dL), 1.45))) *
        (1.0 - smoothstep(7.0, 9.6, dL));

      // Wake half-width (1-sigma): starts at projected sail width and spreads linearly downstream
      const sigma0 = lengthM * (0.26 + 0.17 * spi + 0.06 * broadReachFactor) * (0.75 + 0.25 * workingBlock);
      const spreadSlope = 0.175 + 0.055 * spi + 0.025 * broadReachFactor;
      const sigma = sigma0 + spreadSlope * Math.max(0, sDown);
      const gauss = Math.exp(-0.5 * (nCross * nCross) / (sigma * sigma));

      const deficit = peakDeficit * rampIn * longDecay * gauss;
      if (deficit > 0.001) {
        retainedSpeed *= 1.0 - deficit;

        // Newton's 3rd Law aerodynamic downwash:
        // Lifting sails generate forward drive along fwdB, so they deflect downstream air
        // in the opposite cross-wake direction (-fwdPerp), creating a realistic header ("refus")
        // for any same-tack yacht caught in the bad-air lane.
        const fwdPerp = fwdBx * wakePerpX + fwdBz * wakePerpZ;
        const deflectStrength = ambientWindSpeedMs * 0.24 * deficit * liftRegime * hoist;
        deflectWx -= wakePerpX * fwdPerp * deflectStrength;
        deflectWz -= wakePerpZ * fwdPerp * deflectStrength;
      }

      // Dirty-air vortex turbulence extends slightly wider (shear edges) & slightly further than core deficit
      const turbSigma = sigma * 1.28;
      const turbGauss = Math.exp(-0.5 * (nCross * nCross) / (turbSigma * turbSigma));
      const turbLong =
        (1.0 / (1.0 + 0.18 * Math.pow(Math.max(0, dL), 1.35))) *
        (1.0 - smoothstep(7.5, 10.2, dL));
      const turb = clamp(peakDeficit * 1.65 * rampIn * turbLong * turbGauss, 0, 1);
      if (turb > 0.002) {
        cleanAirProb *= 1.0 - turb;
        eddyPhaseAccum += hashIdPhase(b.id) * turb;
        eddyWeightSum += turb;
      }
    }

    // -----------------------------------------------------------------------
    // 2. Safe Leeward / Backwind Upwash (Marchaj & Bethwaite)
    //    When competitor B is close-hauled / close-reaching and we sit on B's
    //    weather hip (to windward and slightly aft of B's mainsail leech),
    //    air bent over B's curved sails creates a mild header & backwind flutter.
    // -----------------------------------------------------------------------
    if (liftRegime > 0.2 && hoist > 0.35 && spi < 0.25) {
      const rightBx = Math.cos(b.heading);
      const rightBz = Math.sin(b.heading);
      // Windward unit vector relative to B's hull (+1 if wind from starboard, -1 if from port)
      const windwardSignB = awaB >= 0 ? 1 : -1;
      const fwdRelL = (rx * fwdBx + rz * fwdBz) / lengthM;
      const windwardRelL = ((rx * rightBx + rz * rightBz) * windwardSignB) / lengthM;

      if (fwdRelL > -2.3 && fwdRelL < 0.15 && windwardRelL > 0.25 && windwardRelL < 2.1) {
        const aftBand = Math.exp(-Math.pow((fwdRelL + 0.95) / 0.72, 2));
        const latBand = Math.exp(-Math.pow((windwardRelL - 0.85) / 0.62, 2));
        const backwind = 0.22 * liftRegime * hoist * rigScale * heelAtten * aftBand * latBand;
        if (backwind > 0.005) {
          // Mild velocity loss + noticeable header deflection (forces windward boat to tack or fall off)
          retainedSpeed *= 1.0 - backwind * 0.45;
          const fwdPerp = fwdBx * wakePerpX + fwdBz * wakePerpZ;
          const headerMag = ambientWindSpeedMs * 0.34 * backwind;
          deflectWx -= wakePerpX * fwdPerp * headerMag;
          deflectWz -= wakePerpZ * fwdPerp * headerMag;

          const bwTurb = clamp(backwind * 1.25, 0, 0.55);
          cleanAirProb *= 1.0 - bwTurb;
          eddyPhaseAccum += hashIdPhase(b.id) * bwTurb;
          eddyWeightSum += bwTurb;
        }
      }
    }
  }

  const clampedRetained = clamp(retainedSpeed, 0.34, 1.0);
  const blanketIntensity = 1.0 - clampedRetained;
  const turbulence = clamp(1.0 - cleanAirProb, 0, 1);

  if (blanketIntensity < 0.001 && turbulence < 0.001) {
    return CLEAN_AIR;
  }

  // Compute steady wind direction shift from accumulated downwash/backwind deflection
  const shiftedWx = ambWx * clampedRetained + deflectWx;
  const shiftedWz = ambWz * clampedRetained + deflectWz;
  const shiftedDirRad = Math.atan2(-shiftedWx, shiftedWz);
  const steadyDirShiftRad = clamp(wrapAngle(shiftedDirRad - ambientWindDirRad), -0.24, 0.24);

  // Unsteady vortex-shedding eddies in dirty air (irregular speed lulls/puffs & rapid directional wobble)
  const phase = eddyWeightSum > 1e-4 ? eddyPhaseAccum / eddyWeightSum : 0;
  const spNoise =
    Math.sin(time * 2.15 + phase + selfX * 0.045) * 0.52 +
    Math.sin(time * 4.35 - phase * 1.7 + selfZ * 0.062) * 0.31 +
    Math.cos(time * 6.8 + selfX * 0.03 - selfZ * 0.04) * 0.17;
  const dirNoise =
    Math.cos(time * 1.75 + phase * 1.3 + selfZ * 0.05) * 0.55 +
    Math.sin(time * 3.65 + phase * 0.7 - selfX * 0.055) * 0.30 +
    Math.sin(time * 5.9 + phase * 2.1) * 0.15;

  // ±14% turbulent speed jitter & ±8.5° (0.148 rad) rapid directional flutter in heavy dirty air
  const jitterSpeedFactor = clamp(clampedRetained * (1.0 + turbulence * 0.14 * spNoise), 0.30, 1.04);
  const totalDirShiftRad = clamp(steadyDirShiftRad + turbulence * 0.148 * dirNoise, -0.30, 0.30);

  return {
    speedFactor: jitterSpeedFactor,
    dirShiftRad: totalDirShiftRad,
    turbulence,
    blanketIntensity,
  };
}
