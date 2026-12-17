import { translateDynamicToEs } from './i18nEs';

export type Lang = 'en' | 'fr' | 'es';

const LANG_STORAGE_KEY = 'tally_ho_lang';

function normalizeLang(val: string | null | undefined): Lang | null {
  if (!val) return null;
  const lower = val.trim().toLowerCase();
  if (lower === 'fr' || lower.startsWith('fr-')) return 'fr';
  if (lower === 'es' || lower.startsWith('es-')) return 'es';
  if (lower === 'en' || lower.startsWith('en-')) return 'en';
  return null;
}

function detectInitialLang(): Lang {
  if (typeof window !== 'undefined') {
    try {
      const param = new URLSearchParams(window.location.search).get('lang');
      const fromUrl = normalizeLang(param);
      if (fromUrl) return fromUrl;
    } catch {
      // Ignore malformed URLSearchParams
    }
    try {
      const fromStore = normalizeLang(localStorage.getItem(LANG_STORAGE_KEY));
      if (fromStore) return fromStore;
    } catch {
      // Ignore restricted storage
    }
  }
  if (typeof navigator !== 'undefined') {
    const candidates = navigator.languages?.length ? navigator.languages : [navigator.language];
    for (const raw of candidates) {
      const detected = normalizeLang(raw);
      if (detected) return detected;
    }
  }
  // Fallback to English for all other system languages
  return 'en';
}

let currentLang: Lang = detectInitialLang();
const listeners = new Set<(lang: Lang) => void>();

function syncDocumentLang(lang: Lang): void {
  if (typeof document !== 'undefined') {
    document.documentElement.lang = lang;
    document.title =
      lang === 'fr'
        ? 'Sailing Up — Simulation de Voile Historique'
        : lang === 'es'
          ? 'Sailing Up — Simulador de Vela Histórica'
          : 'Sailing Up — Historic Sailing Simulator';
  }
}

syncDocumentLang(currentLang);

export function getLang(): Lang {
  return currentLang;
}

export function setLang(lang: Lang): void {
  if (lang !== 'fr' && lang !== 'en' && lang !== 'es') return;
  if (currentLang === lang) {
    syncDocumentLang(lang);
    return;
  }
  currentLang = lang;
  try {
    localStorage.setItem(LANG_STORAGE_KEY, lang);
  } catch {
    // Ignore restricted storage
  }
  syncDocumentLang(lang);
  for (const cb of listeners) {
    try {
      cb(lang);
    } catch {
      // Keep notifying remaining listeners
    }
  }
}

export function onLangChange(cb: (lang: Lang) => void): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

export function tr(fr: string, en: string, es?: string): string {
  if (currentLang === 'fr') return fr;
  if (currentLang === 'es') return es ?? translateDynamicToEs(en);
  return en;
}

const WIND_CARDINALS_FR = [
  'N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE',
  'S', 'SSO', 'SO', 'OSO', 'O', 'ONO', 'NO', 'NNO',
];

const WIND_CARDINALS_EN = [
  'N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE',
  'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW',
];

const WIND_CARDINALS_ES = [
  'N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE',
  'S', 'SSO', 'SO', 'OSO', 'O', 'ONO', 'NO', 'NNO',
];

export function formatWindCardinal(deg: number): string {
  const norm = ((deg % 360) + 360) % 360;
  const idx = Math.round(norm / 22.5) % 16;
  const table =
    currentLang === 'fr'
      ? WIND_CARDINALS_FR
      : currentLang === 'es'
        ? WIND_CARDINALS_ES
        : WIND_CARDINALS_EN;
  return table[idx];
}

export function formatTimeOfDay(hours: number): string {
  const wrapped = ((hours % 24) + 24) % 24;
  let hh = Math.floor(wrapped);
  let mm = Math.round((wrapped - hh) * 60);
  if (mm >= 60) {
    mm = 0;
    hh = (hh + 1) % 24;
  }
  const hhStr = String(hh).padStart(2, '0');
  const mmStr = String(mm).padStart(2, '0');
  return currentLang === 'fr' ? `${hhStr}h${mmStr}` : `${hhStr}:${mmStr}`;
}

const OBSTACLE_EN_MAP: Record<string, string> = {
  'le ponton': 'the pontoon',
  'le quai': 'the quay',
  'la digue': 'the breakwater',
  'le musoir': 'the pierhead',
  'un bateau au port': 'a moored boat',
  'le quai de Cape Clear': 'Cape Clear quay',
  'le ponton de Cape Clear': 'Cape Clear pontoon',
  'le Fastnet Rock': 'Fastnet Rock',
  'Little Fastnet': 'Little Fastnet',
  'l’épi de Cape Clear': 'Cape Clear groyne',
  'le quai de Crookhaven': 'Crookhaven quay',
  'le phare de Crookhaven': 'Crookhaven Lighthouse',
  'le quai de Baltimore': 'Baltimore quay',
  'le ponton en bois de Baltimore': 'Baltimore wooden pontoon',
  'le vieux quai de Baltimore': 'Baltimore Old Pier',
  'la cale RNLI de Baltimore': 'Baltimore RNLI slipway',
  'le quai de Sherkin': 'Sherkin Island pier',
  'un récif côtier': 'a coastal reef',
  'le quai de Gustavia': 'Gustavia quay',
  'le ponton de Gustavia': 'Gustavia pontoon',
  'un yacht à Gustavia': 'a yacht in Gustavia Harbour',
  'un catamaran au port': 'a harbour catamaran',
  'le ponton de Corossol': 'Corossol jetty',
  'la digue de Marigot': 'Marigot breakwater',
  'le quai de Marigot': 'Marigot quay',
  'le ponton de Grand-Case': 'Grand-Case pier',
  'le ponton d’Îlet Pinel': 'Pinel Island jetty',
  'le quai de Philipsburg': 'Philipsburg town pier',
  'le quai des paquebots de Pointe Blanche': 'Pointe Blanche Cruise Pier',
  'le paquebot de croisière': 'the cruise liner',
  'la bouée d’amarrage': 'the mooring buoy',
  'une bouée de chenal': 'a channel buoy',
  'une bouée': 'a buoy',
};

const OBSTACLE_ES_MAP: Record<string, string> = {
  'le ponton': 'el pantalán',
  'le quai': 'el muelle',
  'la digue': 'el espigón',
  'le musoir': 'el morro del muelle',
  'un bateau au port': 'un barco amarrado',
  'le quai de Cape Clear': 'el muelle de Cape Clear',
  'le ponton de Cape Clear': 'el pantalán de Cape Clear',
  'le Fastnet Rock': 'Fastnet Rock',
  'Little Fastnet': 'Little Fastnet',
  'l’épi de Cape Clear': 'el espigón de Cape Clear',
  'le quai de Crookhaven': 'el muelle de Crookhaven',
  'le phare de Crookhaven': 'el faro de Crookhaven',
  'le quai de Baltimore': 'el muelle de Baltimore',
  'le ponton en bois de Baltimore': 'el pantalán de madera de Baltimore',
  'le vieux quai de Baltimore': 'el viejo muelle de Baltimore',
  'la cale RNLI de Baltimore': 'la rampa RNLI de Baltimore',
  'le quai de Sherkin': 'el muelle de la isla Sherkin',
  'un récif côtier': 'un arrecife costero',
  'le quai de Gustavia': 'el muelle de Gustavia',
  'le ponton de Gustavia': 'el pantalán de Gustavia',
  'un yacht à Gustavia': 'un yate en el puerto de Gustavia',
  'un catamaran au port': 'un catamarán en puerto',
  'le ponton de Corossol': 'el embarcadero de Corossol',
  'la digue de Marigot': 'el espigón de Marigot',
  'le quai de Marigot': 'el muelle de Marigot',
  'le ponton de Grand-Case': 'el muelle de Grand-Case',
  'le ponton d’Îlet Pinel': 'el embarcadero de Isla Pinel',
  'le quai de Philipsburg': 'el muelle de Philipsburg',
  'le quai des paquebots de Pointe Blanche': 'el muelle de cruceros de Pointe Blanche',
  'le paquebot de croisière': 'el crucero',
  'la bouée d’amarrage': 'la boya de amarre',
  'une bouée de chenal': 'una boya de canal',
  'une bouée': 'una boya',
};

export function localizeObstacleLabel(label: string): string {
  if (currentLang === 'fr') return label;
  if (currentLang === 'es') return OBSTACLE_ES_MAP[label] ?? OBSTACLE_EN_MAP[label] ?? label;
  return OBSTACLE_EN_MAP[label] ?? label;
}
