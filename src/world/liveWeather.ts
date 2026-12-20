import { MapId } from './mapConfig';
import { SkyCloudPresetId } from './sky';

export interface MapGeoCoords {
  lat: number;
  lon: number;
  labelFr: string;
  labelEn: string;
}

export const MAP_GEO_COORDS: Record<MapId, MapGeoCoords> = {
  fastnet: { lat: 51.389, lon: -9.603, labelFr: 'Fastnet', labelEn: 'Fastnet' },
  solent: { lat: 50.764, lon: -1.298, labelFr: 'Solent', labelEn: 'Solent' },
  kerrera: { lat: 56.412, lon: -5.512, labelFr: 'Kerrera', labelEn: 'Kerrera' },
  stbarth: { lat: 17.896, lon: -62.85, labelFr: 'St-Barth', labelEn: 'St Barths' },
};

export interface SolarPosition {
  elevationDeg: number;
  azimuthDeg: number; // 0 = N, 90 = E, 180 = S, 270 = W
  localHours: number; // approximate local solar/civil hour 0..24
}

/**
 * Pure astronomical NOAA solar position calculator for a given latitude, longitude & UTC Date.
 * Zero external API needed; accurate to ~0.3° year-round.
 */
export function computeSolarPosition(latDeg: number, lonDeg: number, date = new Date()): SolarPosition {
  const rad = Math.PI / 180;
  const deg = 180 / Math.PI;

  const startOfYear = Date.UTC(date.getUTCFullYear(), 0, 1);
  const dayOfYear = Math.floor((date.getTime() - startOfYear) / 86400000) + 1;
  const utcHours = date.getUTCHours() + date.getUTCMinutes() / 60 + date.getUTCSeconds() / 3600;

  // Fractional year gamma (radians)
  const gamma = ((2 * Math.PI) / 365) * (dayOfYear - 1 + (utcHours - 12) / 24);

  // Equation of time (minutes) & solar declination (radians)
  const eqTime =
    229.18 *
    (0.000075 +
      0.001868 * Math.cos(gamma) -
      0.032077 * Math.sin(gamma) -
      0.014615 * Math.cos(2 * gamma) -
      0.040849 * Math.sin(2 * gamma));
  const decl =
    0.006918 -
    0.399912 * Math.cos(gamma) +
    0.070257 * Math.sin(gamma) -
    0.006758 * Math.cos(2 * gamma) +
    0.000907 * Math.sin(2 * gamma) -
    0.002697 * Math.cos(3 * gamma) +
    0.00148 * Math.sin(3 * gamma);

  const trueSolarMin = ((utcHours * 60 + eqTime + 4 * lonDeg) % 1440 + 1440) % 1440;
  const hourAngleDeg = trueSolarMin / 4 - 180;
  const ha = hourAngleDeg * rad;
  const lat = latDeg * rad;

  const sinElev = Math.sin(lat) * Math.sin(decl) + Math.cos(lat) * Math.cos(decl) * Math.cos(ha);
  const elevRad = Math.asin(Math.max(-1, Math.min(1, sinElev)));
  const cosAz = (Math.sin(decl) - Math.sin(lat) * sinElev) / Math.max(1e-6, Math.cos(lat) * Math.cos(elevRad));
  let azDeg = Math.acos(Math.max(-1, Math.min(1, cosAz))) * deg;
  if (Math.sin(ha) > 0) {
    azDeg = 360 - azDeg;
  }

  return {
    elevationDeg: elevRad * deg,
    azimuthDeg: (azDeg + 360) % 360,
    localHours: trueSolarMin / 60,
  };
}

export interface LiveWeatherData {
  mapId: MapId;
  fetchedAt: number;
  locationLabelFr: string;
  locationLabelEn: string;
  localTimeStr: string;
  localHours: number;
  solar: SolarPosition;
  temperatureC: number;
  windSpeedKts: number;
  windSpeedSimKts: number;
  windDirDeg: number;
  gustKts: number;
  gustiness: number;
  cloudCover: number; // 0..1
  lowCloud: number; // 0..1
  midCloud: number; // 0..1
  highCloud: number; // 0..1
  aerosol: number; // 0..1
  storminess: number; // 0..1
  skyPresetId: SkyCloudPresetId;
  wmoCode: number;
  summaryFr: string;
  summaryEn: string;
}

function classifyWmoAndClouds(
  wmo: number,
  total: number,
  low: number,
  mid: number,
  high: number,
  precipMm: number
): {
  skyPresetId: SkyCloudPresetId;
  aerosol: number;
  storminess: number;
  summaryFr: string;
  summaryEn: string;
} {
  if (wmo >= 95) {
    return {
      skyPresetId: 'cumulonimbus',
      aerosol: 0.62,
      storminess: 0.95,
      summaryFr: 'Orage',
      summaryEn: 'Thunderstorm',
    };
  }
  if (wmo === 45 || wmo === 48) {
    return {
      skyPresetId: 'stratus',
      aerosol: 0.94,
      storminess: 0.14,
      summaryFr: 'Brouillard',
      summaryEn: 'Fog',
    };
  }
  if ((wmo >= 80 && wmo <= 82) || precipMm >= 1.5) {
    return {
      skyPresetId: 'cumulonimbus',
      aerosol: 0.56,
      storminess: 0.72,
      summaryFr: 'Grains',
      summaryEn: 'Showers',
    };
  }
  if ((wmo >= 51 && wmo <= 67) || precipMm > 0.1) {
    return {
      skyPresetId: 'stratocumulus',
      aerosol: 0.58,
      storminess: 0.45,
      summaryFr: 'Pluie',
      summaryEn: 'Rain',
    };
  }
  if (total < 0.16) {
    return {
      skyPresetId: 'clear',
      aerosol: 0.08,
      storminess: 0.0,
      summaryFr: 'Ciel clair',
      summaryEn: 'Clear sky',
    };
  }
  if (low < 0.18 && high >= 0.35) {
    if (mid > 0.25) {
      return {
        skyPresetId: 'cirrocumulus',
        aerosol: 0.20,
        storminess: 0.02,
        summaryFr: 'Ciel pommelé',
        summaryEn: 'Mackerel sky',
      };
    }
    return {
      skyPresetId: 'cirrus',
      aerosol: 0.15,
      storminess: 0.0,
      summaryFr: 'Cirrus',
      summaryEn: 'Cirrus',
    };
  }
  if (total >= 0.80 && low >= 0.55) {
    return {
      skyPresetId: 'stratus',
      aerosol: 0.55,
      storminess: 0.18,
      summaryFr: 'Couvert',
      summaryEn: 'Overcast',
    };
  }
  if (total >= 0.62) {
    return {
      skyPresetId: 'stratocumulus',
      aerosol: 0.32,
      storminess: 0.20,
      summaryFr: 'Très nuageux',
      summaryEn: 'Broken clouds',
    };
  }
  return {
    skyPresetId: 'cumulus',
    aerosol: 0.16,
    storminess: 0.0,
    summaryFr: 'Cumulus',
    summaryEn: 'Cumulus',
  };
}

/**
 * Fetches live meteorological observations from Open-Meteo (free, open CORS, zero API key)
 * for the active sailing map's exact real-world GPS coordinates, combined with real-time NOAA solar position.
 */
export async function fetchLiveWeather(mapId: MapId): Promise<LiveWeatherData> {
  const geo = MAP_GEO_COORDS[mapId];
  const url =
    `https://api.open-meteo.com/v1/forecast?latitude=${geo.lat}&longitude=${geo.lon}` +
    `&current=temperature_2m,precipitation,weather_code,cloud_cover,cloud_cover_low,cloud_cover_mid,cloud_cover_high,wind_speed_10m,wind_direction_10m,wind_gusts_10m` +
    `&wind_speed_unit=kn&timezone=auto`;

  // Simple CORS GET (no { cache: 'no-store' } which triggers a preflight rejected by Open-Meteo's allow-headers!)
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`Open-Meteo HTTP ${res.status}`);
  }
  const json = await res.json();
  const c = json.current ?? {};

  const tempC = typeof c.temperature_2m === 'number' ? c.temperature_2m : 18;
  const precip = typeof c.precipitation === 'number' ? c.precipitation : 0;
  const wmo = typeof c.weather_code === 'number' ? c.weather_code : 1;
  const totalCloud = Math.max(0, Math.min(1, (Number(c.cloud_cover) || 0) / 100));
  const lowCloud = Math.max(0, Math.min(1, (Number(c.cloud_cover_low) || 0) / 100));
  const midCloud = Math.max(0, Math.min(1, (Number(c.cloud_cover_mid) || 0) / 100));
  const highCloud = Math.max(0, Math.min(1, (Number(c.cloud_cover_high) || 0) / 100));
  const windKts = Math.max(0, Number(c.wind_speed_10m) || 10);
  const gustKts = Math.max(windKts, Number(c.wind_gusts_10m) || windKts);
  const windDirDeg = ((Number(c.wind_direction_10m) || 225) % 360 + 360) % 360;

  // Parse local wall-clock time from Open-Meteo's ISO string (e.g. "2026-12-13T11:00")
  const now = new Date();
  const solar = computeSolarPosition(geo.lat, geo.lon, now);
  let localHours = solar.localHours;
  let localTimeStr = `${String(Math.floor(localHours)).padStart(2, '0')}h${String(Math.floor((localHours % 1) * 60)).padStart(2, '0')}`;
  if (typeof json.utc_offset_seconds === 'number') {
    const localMs = now.getTime() + json.utc_offset_seconds * 1000;
    const ld = new Date(localMs);
    const lh = ld.getUTCHours();
    const lm = ld.getUTCMinutes();
    localHours = lh + lm / 60;
    localTimeStr = `${String(lh).padStart(2, '0')}h${String(lm).padStart(2, '0')}`;
  }

  const classified = classifyWmoAndClouds(wmo, totalCloud, lowCloud, midCloud, highCloud, precip);
  const gustSpread = Math.max(0, (gustKts - windKts) / Math.max(windKts, 6));
  const gustiness = Math.max(0.05, Math.min(0.45, gustSpread * 0.45 + classified.storminess * 0.15));

  return {
    mapId,
    fetchedAt: Date.now(),
    locationLabelFr: geo.labelFr,
    locationLabelEn: geo.labelEn,
    localTimeStr,
    localHours,
    solar,
    temperatureC: Math.round(tempC),
    windSpeedKts: Math.round(windKts),
    windSpeedSimKts: Math.max(4, Math.min(40, Math.round(windKts))),
    windDirDeg: Math.round(windDirDeg),
    gustKts: Math.round(gustKts),
    gustiness,
    cloudCover: totalCloud,
    lowCloud: Math.max(lowCloud, midCloud * 0.65),
    midCloud,
    highCloud: Math.max(highCloud, midCloud * 0.45),
    aerosol: classified.aerosol,
    storminess: classified.storminess,
    skyPresetId: classified.skyPresetId,
    wmoCode: wmo,
    summaryFr: classified.summaryFr,
    summaryEn: classified.summaryEn,
  };
}
