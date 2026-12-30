import { CameraMode } from '../camera/cameraController';
import { TutorialModal } from './tutorialModal';
import { GamepadModal } from './gamepadModal';
import { GamepadFamily, GamepadSettings, InputMode, getGamepadLabels } from '../input/gamepad';
import { SailingState, SavedSession } from '../physics/sailingPhysics';
import { BoatId, getBoatSpec } from '../boat/boatCatalog';
import { ChartRemoteBoat } from '../boat/remoteFleet';
import {
  ChatMessage,
  MultiplayerStatus,
  loadSavedSailorName,
  saveSailorName,
} from '../net/multiplayer';
import { SKY_CLOUD_PRESETS, SkyCloudPresetId, WEATHER_PRESETS, WeatherPreset, WeatherPresetId } from '../world/sky';
import {
  RegattaCourseId,
  RegattaHudSnapshot,
  RegattaLength,
  RegattaStanding,
  RegattaStartMode,
} from '../world/regattaSystem';
import { QUALITY_ORDER, QUALITY_PROFILES, QualityLevel } from '../graphicsQuality';
import {
  FASTNET_ROCK_POS,
  MapId,
  SOLENT_LANDMARKS,
  StartLocation,
  getActiveMapConfig,
  getTerrainHeight,
} from '../world/terrainData';
import {
  formatTimeOfDay as formatClock,
  formatWindCardinal,
  getLang,
  onLangChange,
  setLang,
  tr,
} from '../i18n';

export type StartSelection =
  | { kind: 'saved'; session: SavedSession }
  | { kind: 'location'; location: StartLocation }
  | { kind: 'custom'; x: number; z: number }
  | { kind: 'resume_current' };

export interface HudCallbacks {
  onSelectMap: (mapId: MapId) => Promise<void>;
  onQualityChange: (level: QualityLevel) => void;
  onLaunch: (sel: StartSelection) => void;
  onReposition: (sel: StartSelection) => void;
  onSelectWeather: (preset: WeatherPreset) => void;
  onWindChange: (speedKts: number, dirDeg: number, gustiness: number) => void;
  onTimeOfDayChange: (hours: number) => void;
  onCloudCoverChange: (cover: number) => void;
  onSkyCloudPresetChange: (presetId: SkyCloudPresetId) => void;
  onToggleLiveWeather: () => void;
  onToggleTillerMode: (realistic: boolean) => void;
  onToggleCamera: () => void;
  onToggleMotor: () => void;
  onSetMotorGear: (gear: -1 | 0 | 1) => void;
  onSetMotorPower: (power: number) => void;
  onToggleSpinnaker: () => void;
  onToggleAnchorSmart: () => void;
  onCenterTiller: () => void;
  onToggleAutopilot: () => void;
  onTogglePause: () => boolean;
  onOpenMenu: () => void;
  onToggleMute: () => { volume: number; muted: boolean };
  onVolumeChange: (volume: number) => void;
  onSelectBoat: (boatId: BoatId) => Promise<void>;
  onMultiCreate: (name: string) => void;
  onMultiJoin: (code: string, name: string) => void;
  onMultiLeave: () => void;
  onMultiSendChat: (text: string) => void;
  onMultiJoinHostPos: () => void;
  onToggleFullscreen: () => void;
  onInstallApp: () => void;
  onRegattaLaunch?: (courseId: RegattaCourseId, length: RegattaLength, startMode: RegattaStartMode) => void;
  onRegattaStop?: () => void;
  onRegattaGoToStart?: () => void;
  onRegattaToggleLabels?: (show: boolean) => void;
  getGamepadSettings?: () => GamepadSettings;
  onUpdateGamepadSettings?: (patch: Partial<GamepadSettings>) => void;
  onTestGamepadRumble?: () => void;
  onCalibrateGamepadNeutral?: () => [number, number, number, number];
  onResetGamepadCalibration?: () => [number, number, number, number];
}

function formatTimeWithPeriod(hours: number): string {
  const hNorm = ((hours % 24) + 24) % 24;
  const clock = formatClock(hours);
  if (hNorm < 5.0 || hNorm >= 21.5) return `${clock} · ${tr('Nuit', 'Night')}`;
  if (hNorm < 7.2) return `${clock} · ${tr('Aube', 'Dawn')}`;
  if (hNorm >= 18.8) return `${clock} · ${tr('Crépuscule', 'Dusk')}`;
  return clock;
}

const PRESET_LABELS: Record<MapId, Record<WeatherPresetId, { fr: string; en: string }>> = {
  kerrera: {
    nordic: { fr: 'Brise du Clyde', en: 'Clyde Breeze' },
    brume: { fr: 'Brume d’Écosse', en: 'Scottish Mist' },
    soleil: { fr: 'Soir sur Arran', en: 'Evening over Arran' },
    coup_de_vent: { fr: 'Coup de Vent', en: 'Gale Force' },
  },
  fastnet: {
    nordic: { fr: 'Brise Atlantique', en: 'Atlantic Breeze' },
    brume: { fr: 'Brume d’Irlande', en: 'Irish Sea Mist' },
    soleil: { fr: 'Soir sur le Fastnet', en: 'Evening Fastnet' },
    coup_de_vent: { fr: 'Fastnet 1927 (30 nds)', en: 'Fastnet 1927 (30 kts)' },
  },
  stbarth: {
    nordic: { fr: 'Alizés Caraïbes', en: 'Caribbean Trade Winds' },
    brume: { fr: 'Grain Tropical', en: 'Tropical Squall' },
    soleil: { fr: 'Coucher sur St-Barth', en: 'St. Barts Sunset' },
    coup_de_vent: { fr: 'Tempête Tropicale (30 nds)', en: 'Tropical Storm (30 kts)' },
  },
  solent: {
    nordic: { fr: 'Brise du Solent', en: 'Solent Breeze' },
    brume: { fr: 'Brume de la Manche', en: 'Channel Mist' },
    soleil: { fr: 'Soleil sur Cowes', en: 'Cowes Golden Hour' },
    coup_de_vent: { fr: 'Coup de vent Solent', en: 'Solent Gale' },
  },
};

export class NauticalHud {
  private readonly root: HTMLElement;
  private readonly welcomeEl: HTMLElement;
  private readonly pauseBadgeEl: HTMLElement;
  private readonly tutorialModal: TutorialModal;
  private readonly gamepadModal: GamepadModal;
  private readonly btnGamepadHud: HTMLButtonElement;
  private readonly btnTutorialHud: HTMLButtonElement;
  private inputMode: InputMode = 'kbm';
  private gamepadFamily: GamepadFamily = 'xbox';
  private readonly btnWcTutorial: HTMLButtonElement;
  private readonly btnStartEl: HTMLButtonElement;
  private readonly btnApplySpotEl: HTMLButtonElement;
  private readonly btnPauseEl: HTMLButtonElement;
  private readonly toastEl: HTMLElement;
  private readonly chartModal: HTMLElement;
  private readonly chartCanvas: HTMLCanvasElement;
  private readonly startMapCanvas: HTMLCanvasElement;
  private readonly elChartTitle: HTMLElement;
  private readonly elChartZoomVal: HTMLElement;
  private readonly elChartStatus: HTMLElement;
  private readonly btnChartMove: HTMLButtonElement;
  private readonly elStartZoomVal: HTMLElement;
  private readonly elWelcomeSub: HTMLElement;
  private readonly elLocBtnList: HTMLElement;
  private chartBaseCanvas: HTMLCanvasElement | null = null;
  private readonly track: { x: number; z: number }[] = [];
  private lastTrackSample = 0;

  // Start map zoom & pan state
  private startZoom = 1;
  private startCenterX = 0;
  private startCenterZ = 0;
  private startDragging = false;
  private startDragMoved = false;
  private startDragStartX = 0;
  private startDragStartY = 0;
  private startDragLastX = 0;
  private startDragLastY = 0;
  private startHoverWorld: { x: number; z: number } | null = null;

  // Chart zoom, pan & reposition target state
  private chartZoom = 1;
  private chartCenterX = 0;
  private chartCenterZ = 0;
  private chartDragging = false;
  private chartDragMoved = false;
  private chartDragStartX = 0;
  private chartDragStartY = 0;
  private chartDragLastX = 0;
  private chartDragLastY = 0;
  private chartHoverWorld: { x: number; z: number } | null = null;
  private chartPendingTarget: StartSelection | null = null;
  private chartStatusWarning: string | null = null;
  private lastStateForChart: SailingState | null = null;

  // Start menu state
  private hasStartedOnce = false;
  private savedSession: SavedSession | null;
  private selectedBoatId: BoatId = 'tally-ho';
  private chartRemoteBoats: ChartRemoteBoat[] = [];
  private multiStatus: MultiplayerStatus | null = null;
  private multiSelfX = 0;
  private multiSelfZ = 0;
  private multiGuestLocked = false;
  private readonly multiChatMessages: ChatMessage[] = [];

  public multiOpen = false;
  private readonly btnMultiEl: HTMLButtonElement;
  private readonly elMultiBadge: HTMLElement;
  private readonly multiModal: HTMLElement;
  private readonly inpMultiName: HTMLInputElement;
  private readonly inpMultiCode: HTMLInputElement;
  private readonly elMultiRoomPill: HTMLElement;
  private readonly elMultiCodeHeroVal: HTMLElement;
  private readonly btnMultiCopyCode: HTMLButtonElement;
  private readonly elMultiDisconnected: HTMLElement;
  private readonly elMultiConnected: HTMLElement;
  private readonly elMultiFleetList: HTMLElement;
  private readonly elMultiChatList: HTMLElement;
  private readonly inpMultiChat: HTMLInputElement;
  private readonly btnMultiCreate: HTMLButtonElement;
  private readonly btnMultiJoin: HTMLButtonElement;
  private readonly btnMultiCopy: HTMLButtonElement;
  private readonly btnMultiFollow: HTMLButtonElement;
  private readonly btnMultiLeave: HTMLButtonElement;
  private readonly btnMultiSend: HTMLButtonElement;
  private readonly btnMultiClose: HTMLButtonElement;
  private readonly supportModalEl: HTMLElement;
  private readonly btnWelcomeSupport: HTMLButtonElement;
  private selection: StartSelection;

  // Live DOM fields
  private readonly elHeading: HTMLElement;
  private readonly elWindInfo: HTMLElement;
  private readonly elTack: HTMLElement;
  private readonly elSheetHint: HTMLElement;
  private readonly elSpeed: HTMLElement;
  private readonly elDepth: HTMLElement;
  private readonly elHeel: HTMLElement;
  private readonly elHoist: HTMLElement;
  private readonly elSailCfg: HTMLElement;
  private readonly elSheet: HTMLElement;
  private readonly elTillerBar: HTMLElement;
  private readonly elAnchor: HTMLElement;
  private readonly elAnchorCell: HTMLElement;
  private readonly elSpi: HTMLElement;
  private readonly elSpiCell: HTMLElement;
  private readonly elMotor: HTMLElement;
  private readonly elMotorCell: HTMLElement;
  private readonly motorMenuEl: HTMLElement;
  private readonly motorThrottleWrapEl: HTMLElement;
  private readonly motorThrottleInputEl: HTMLInputElement;
  private readonly touchMotorThrottleEl: HTMLElement;
  private readonly touchMotorThrottleInputEl: HTMLInputElement;
  private readonly touchMotorThrottleValEl: HTMLElement;
  private readonly btnMotorFwdEl: HTMLButtonElement;
  private readonly btnMotorRevEl: HTMLButtonElement;
  private motorGearState: -1 | 0 | 1 = 0;
  private readonly elCamBadge: HTMLElement;
  private readonly elApBadge: HTMLButtonElement;
  private readonly elFastnetBadge: HTMLElement;
  private readonly elWindSpdReadout: HTMLElement;
  private readonly elTimeDayReadout: HTMLElement;
  private readonly elCloudsReadout: HTMLElement;
  private readonly elWindRoseVal: HTMLElement;
  private readonly windRoseCanvas: HTMLCanvasElement;
  private readonly elMuteBtn: HTMLButtonElement;
  private readonly elVolBtn: HTMLButtonElement;
  private readonly inpVolume: HTMLInputElement;
  private readonly elVolVal: HTMLElement;
  private readonly elHudContent: HTMLElement;
  private readonly elWeatherCard: HTMLElement;
  private readonly elGuestWeatherLock: HTMLElement;
  private readonly btnLiveWeather: HTMLButtonElement;
  private readonly elLiveWeatherStatus: HTMLElement;
  private readonly elOptionsBody: HTMLElement;
  private readonly btnTouchAnchor: HTMLButtonElement;
  private readonly btnTouchMotor: HTMLButtonElement;
  private readonly btnTouchAp: HTMLButtonElement;
  private readonly inpQualityStart: HTMLInputElement;
  private readonly elQualityBadge: HTMLElement;
  private readonly elQualityDesc: HTMLElement;
  private readonly elFpsBadge: HTMLElement;
  private readonly compassRing: SVGElement;
  private readonly compassNeedleTrue: SVGElement;
  private readonly compassNeedleApp: SVGElement;
  private readonly compassNeedleMark: SVGElement;
  private readonly elCompassW: SVGElement;
  private readonly btnAwaToggle: HTMLButtonElement;
  private readonly awaDrawerEl: HTMLElement;
  private readonly awaDialCanvas: HTMLCanvasElement;
  private readonly elAwaHeroDeg: HTMLElement;
  private readonly elAwaHeroSpd: HTMLElement;
  private readonly elAwaTwaVal: HTMLElement;
  private readonly elAwaLeewayVal: HTMLElement;
  private readonly elAwaTrimVal: HTMLElement;
  private awaDrawerOpen = false;

  // Regatta HUD & panel
  private readonly btnRegattaEl: HTMLButtonElement;
  private readonly regattaStripEl: HTMLElement;
  private readonly elRegStripTitle: HTMLElement;
  private readonly elRegStripTimer: HTMLElement;
  private readonly elRegStripTarget: HTMLElement;
  private readonly elRegStripRank: HTMLElement;
  private readonly regattaPanelEl: HTMLElement;
  private readonly btnRegClose: HTMLButtonElement;
  private readonly btnRegLaunch: HTMLButtonElement;
  private readonly btnRegGoStart: HTMLButtonElement;
  private readonly btnRegLabels: HTMLButtonElement;
  private readonly btnRegStop: HTMLButtonElement;
  private readonly elRegGuestLock: HTMLElement;
  private readonly elRegRecord: HTMLElement;
  private readonly elRegStandings: HTMLElement;
  private readonly regMiniCardEl: HTMLElement;
  private readonly regMiniBodyEl: HTMLElement;
  private readonly btnRegMiniToggle: HTMLButtonElement;
  private readonly regMiniCanvas: HTMLCanvasElement;
  private regMiniCollapsed = window.innerWidth <= 768;
  private regMiniBgCanvas: HTMLCanvasElement | null = null;
  private regMiniBgKey = '';
  public regattaOpen = false;
  private regCourseId: RegattaCourseId = 'banane';
  private regLength: RegattaLength = 'short';
  private regStartMode: RegattaStartMode = 'free';
  private lastRegattaSnap: RegattaHudSnapshot | null = null;
  private lastRegStandingsSig = '';
  private readonly elLangBtn: HTMLButtonElement;
  private readonly btnFullscreenEl: HTMLButtonElement;
  private readonly btnHudHideEl: HTMLButtonElement;
  private readonly btnHudRestoreEl: HTMLButtonElement;
  private readonly btnInstallAppEl: HTMLButtonElement;
  private readonly btnQuitDesktopEl: HTMLButtonElement;
  private readonly elStartSpotSubtitle: HTMLElement;
  private fullscreenActive = false;
  private qualityLevel: QualityLevel;
  private audioVolume: number;
  private audioMuted: boolean;
  private windDirDeg = 245;
  private windRoseDragging = false;
  private lastCamMode: CameraMode = 'HELM';
  private paused = false;

  public chartOpen = false;
  public hudVisible = true;
  public welcomeOpen = true;
  private heroBackdropBoatId: BoatId | null = null;
  private heroBackdropFront: 'a' | 'b' = 'a';
  public touchHoistDir = 0;
  public touchSheetDir = 0;
  private hoveredPinId: string | null = null;

  constructor(
    container: HTMLElement,
    savedSession: SavedSession | null,
    initialQuality: QualityLevel,
    initialAudio: { volume: number; muted: boolean },
    private readonly cb: HudCallbacks,
    initialBoatId: BoatId = 'tally-ho'
  ) {
    this.savedSession = savedSession;
    this.qualityLevel = initialQuality;
    this.audioVolume = initialAudio.volume;
    this.audioMuted = initialAudio.muted;
    this.selectedBoatId = initialBoatId;
    const cfg = getActiveMapConfig();
    const defaultLoc = cfg.startLocations.find((l) => l.id === cfg.defaultStartId) ?? cfg.startLocations[0];
    this.selection =
      savedSession && (savedSession.mapId ?? 'kerrera') === cfg.id
        ? { kind: 'saved', session: savedSession }
        : { kind: 'location', location: defaultLoc };

    this.root = document.createElement('div');
    this.root.className = 'hud-root welcome-open';
    this.root.innerHTML = `
      <div class="hud-content">
        <div class="top-bar">
          <div class="top-left-stack">
            <div class="compass-card glass">
            <div class="compass-rose" role="button" tabindex="0">
              <svg viewBox="0 0 96 96" class="compass-svg">
                <circle cx="48" cy="48" r="42" fill="rgba(7,15,22,0.45)" stroke="rgba(217,181,107,0.34)" stroke-width="1.4"/>
                <!-- Close-hauled port (-60..-30) & starboard (+30..+60) tactical sectors relative to bow -->
                <path d="M 19.6 31.6 A 33 33 0 0 1 31.5 19.4" fill="none" stroke="rgba(232,78,78,0.48)" stroke-width="3.2" stroke-linecap="round"/>
                <path d="M 64.5 19.4 A 33 33 0 0 1 76.4 31.6" fill="none" stroke="rgba(68,204,126,0.48)" stroke-width="3.2" stroke-linecap="round"/>
                <line x1="48" y1="48" x2="31.5" y2="19.4" stroke="rgba(255,255,255,0.16)" stroke-width="1" stroke-dasharray="2,2"/>
                <line x1="48" y1="48" x2="64.5" y2="19.4" stroke="rgba(255,255,255,0.16)" stroke-width="1" stroke-dasharray="2,2"/>
                <!-- Rotating outer compass ring so TOP = bow ahead -->
                <g class="compass-ring" transform="translate(48,48)">
                  <text x="0" y="-34.5" text-anchor="middle" fill="#ffd978" font-size="7.8" font-weight="800">N</text>
                  <text x="36.5" y="2.8" text-anchor="middle" fill="#8ea3b0" font-size="6.8">E</text>
                  <text x="0" y="40" text-anchor="middle" fill="#8ea3b0" font-size="6.8">S</text>
                  <text class="compass-w" x="-36.5" y="2.8" text-anchor="middle" fill="#8ea3b0" font-size="6.8">O</text>
                </g>
                <!-- Boat silhouette fixed pointing UP (bow ahead) -->
                <path d="M 48 31 C 53 38 54 51 52.2 61 L 43.8 61 C 42 51 43 38 48 31 Z" fill="rgba(238,244,247,0.9)" stroke="#d9b56b" stroke-width="1"/>
                <line x1="48" y1="36" x2="48" y2="57" stroke="#182a38" stroke-width="1.1"/>
                <!-- Boat-relative True Wind rim pointer (cyan) -->
                <g class="needle-true" transform="translate(48,48)">
                  <polygon points="0,-42 4,-31 -4,-31" fill="#5ec2e6"/>
                </g>
                <!-- Boat-relative Apparent Wind arrow pointing INTO the boat (gold) -->
                <g class="needle-app" transform="translate(48,48)">
                  <line x1="0" y1="-39" x2="0" y2="-15" stroke="#f0c76e" stroke-width="2.4" stroke-linecap="round"/>
                  <polygon points="0,-10 5,-20 -5,-20" fill="#f0c76e"/>
                </g>
                <!-- Next Regatta Mark rim pointer (orange) -->
                <g class="needle-mark hidden" transform="translate(48,48)">
                  <polygon points="0,-46 5,-35 -5,-35" fill="#ff7b24" stroke="#0b161e" stroke-width="0.9"/>
                </g>
              </svg>
            </div>
            <div class="compass-readouts">
              <div class="cap-row">
                <span class="label lbl-hdg">CAP</span>
                <span class="val-heading">350°</span>
                <span class="cam-badge">BARRE (O)</span>
                <button class="ap-badge hidden" title="">PILOTE 000°</button>
                <span class="fastnet-badge hidden">FASTNET 1.3 NM</span>
                <button type="button" class="icon-btn btn-awa-toggle" title="">▾</button>
              </div>
              <div class="wind-row">
                <span class="wind-info"></span>
              </div>
            <div class="tack-row">
                <span class="tack-pill"></span>
                <span class="sheet-hint"></span>
              </div>
            </div>
            </div>

            <div class="awa-drawer glass hidden">
              <div class="awa-drawer-head">
                <span class="lbl-awa-drawer-title">VENT APPARENT</span>
                <button type="button" class="icon-btn btn-awa-close">▴</button>
              </div>
              <canvas class="awa-dial-canvas" width="448" height="448"></canvas>
              <div class="awa-hero-row">
                <div class="awa-hero-main">
                  <span class="awa-hero-lbl">AWA</span>
                  <span class="awa-hero-deg">0°</span>
                </div>
                <div class="awa-hero-spd">0.0 nds</div>
              </div>
              <div class="awa-sub-grid">
                <div class="awa-sub-cell">
                  <span class="awa-sub-lbl lbl-awa-twa">RÉEL</span>
                  <span class="awa-sub-val val-awa-twa">0°</span>
                </div>
                <div class="awa-sub-cell">
                  <span class="awa-sub-lbl lbl-awa-leeway">DÉRIVE</span>
                  <span class="awa-sub-val val-awa-leeway">0°</span>
                </div>
                <div class="awa-sub-cell">
                  <span class="awa-sub-lbl lbl-awa-trim">VOILE α</span>
                  <span class="awa-sub-val val-awa-trim">—</span>
                </div>
              </div>
            </div>

            <div class="regatta-minimap-card glass hidden">
              <div class="reg-mini-head" role="button" tabindex="0">
                <span class="lbl-reg-mini-title"></span>
                <button type="button" class="icon-btn btn-reg-mini-toggle">▾</button>
              </div>
              <div class="reg-mini-body">
                <canvas class="reg-mini-canvas" width="196" height="196"></canvas>
                <div class="reg-mini-legend"></div>
              </div>
            </div>
          </div>

          <div class="top-center-stack">
            <div class="regatta-hud-strip glass hidden" role="button" tabindex="0">
              <span class="reg-strip-title"></span>
              <strong class="reg-strip-timer">00:00</strong>
              <span class="reg-strip-target"></span>
              <span class="reg-strip-rank hidden"></span>
            </div>
            <div class="pause-banner hidden"></div>
            <div class="toast-banner hidden"></div>
          </div>

          <div class="weather-card glass">
            <div class="weather-header">
              <span class="weather-title">MÉTÉO &amp; RÉGLAGES</span>
              <div class="header-btns">
                <button class="icon-btn btn-lang" title="Language: EN / FR / ES">EN</button>
                <button class="icon-btn btn-pause"></button>
                <button class="icon-btn btn-chart"></button>
                <button type="button" class="icon-btn btn-regatta hidden"></button>
                <button class="icon-btn btn-multi">
                  <span class="lbl-multi-btn">Multi</span>
                  <span class="multi-badge hidden">1</span>
                </button>
                <button class="icon-btn btn-cam"></button>
                <button class="icon-btn btn-mute" title="Audio">🔊</button>
                <button type="button" class="icon-btn btn-fullscreen" title="Plein écran">⛶</button>
                <button type="button" class="icon-btn btn-hud-hide" title="Masquer le HUD (I)">👁</button>
                <button type="button" class="icon-btn btn-gamepad-hud" title="Controller">🎮</button>
                <button type="button" class="icon-btn btn-tutorial-hud" title="Tutorial">?</button>
                <button class="icon-btn btn-help"></button>
                <button class="icon-btn btn-collapse">▾</button>
              </div>
            </div>
            <div class="weather-body">
              <div class="guest-weather-lock hidden"></div>
              <div class="weather-env-controls">
              <div class="live-weather-row">
                <button type="button" class="btn-live-weather">📡 Météo réelle</button>
                <span class="live-weather-status hidden"></span>
              </div>
              <div class="preset-grid">
                <button class="preset-btn active" data-preset="nordic"></button>
                <button class="preset-btn" data-preset="brume"></button>
                <button class="preset-btn" data-preset="soleil"></button>
                <button class="preset-btn" data-preset="coup_de_vent"></button>
              </div>
              <label class="slider-row">
                <span><span class="lbl-wind-spd">Force du vent</span> <strong class="wind-spd-val">15 nds</strong></span>
                <input type="range" class="inp-wind-spd" min="4" max="40" step="1" value="15"/>
              </label>
              <label class="slider-row">
                <span><span class="lbl-time-day">Heure du jour</span> <strong class="time-day-val">14h00</strong></span>
                <input type="range" class="inp-time-of-day" min="0" max="24" step="0.05" value="14"/>
              </label>
              <label class="slider-row">
                <span><span class="lbl-clouds">Nuages</span> <strong class="clouds-val">36%</strong></span>
                <input type="range" class="inp-clouds" min="0" max="100" step="1" value="36"/>
              </label>
              <div class="sky-preset-row" role="group" aria-label="Ciel">
                ${(Object.values(SKY_CLOUD_PRESETS)).map(
                  (sp) =>
                    `<button type="button" class="sky-preset-btn${sp.id === 'cumulus' ? ' active' : ''}" data-sky="${sp.id}" title="${sp.labelFr}"><span class="sky-preset-ico">${sp.icon}</span><span class="sky-preset-lbl">${sp.labelFr}</span></button>`
                ).join('')}
              </div>
              <div class="wind-minimap-row">
                <canvas class="wind-rose-canvas" width="132" height="132"></canvas>
                <div class="wind-minimap-meta">
                  <span class="wind-minimap-title">Direction du vent</span>
                  <strong class="wind-rose-val">245° · OSO</strong>
                  <span class="wind-rose-hint"></span>
                </div>
              </div>
              <div class="toggle-row">
                <label><input type="checkbox" class="chk-gusts" checked/> <span class="lbl-gusts"></span></label>
                <label><input type="checkbox" class="chk-tiller" checked/> <span class="lbl-tiller-chk"></span></label>
              </div>
              </div>
              <div class="volume-row">
                <button type="button" class="vol-icon-btn" title="Son">🔉</button>
                <input type="range" class="inp-volume" min="0" max="100" step="1" value="45" aria-label="Volume"/>
                <span class="vol-val">45%</span>
              </div>
              <div class="quality-live-row">
                <div class="quality-pills" role="group" aria-label="Quality">
                  <button type="button" class="qual-pill" data-quality="ld">LD</button>
                  <button type="button" class="qual-pill" data-quality="med">Std</button>
                  <button type="button" class="qual-pill" data-quality="hd">HD</button>
                </div>
                <span class="fps-badge">-- FPS</span>
              </div>
            </div>
          </div>
        </div>

        <div class="regatta-panel glass hidden">
          <div class="regatta-panel-head">
            <h4 class="lbl-reg-panel-title"></h4>
            <button type="button" class="icon-btn btn-reg-close">✕</button>
          </div>
          <div class="reg-guest-lock hidden"></div>
          <div class="reg-section">
            <span class="reg-lbl lbl-reg-course"></span>
            <div class="reg-pill-row reg-course-row">
              <button type="button" class="reg-pill active" data-course="banane"></button>
              <button type="button" class="reg-pill" data-course="triangle"></button>
              <button type="button" class="reg-pill" data-course="forts"></button>
            </div>
          </div>
          <div class="reg-section">
            <span class="reg-lbl lbl-reg-length"></span>
            <div class="reg-pill-row reg-length-row">
              <button type="button" class="reg-pill active" data-len="short"></button>
              <button type="button" class="reg-pill" data-len="long"></button>
            </div>
          </div>
          <div class="reg-section">
            <span class="reg-lbl lbl-reg-startmode"></span>
            <div class="reg-pill-row reg-start-row">
              <button type="button" class="reg-pill active" data-startmode="free"></button>
              <button type="button" class="reg-pill" data-startmode="countdown"></button>
            </div>
          </div>
          <div class="reg-actions-row">
            <button type="button" class="btn-gold-action btn-reg-launch"></button>
            <button type="button" class="icon-btn btn-reg-gostart"></button>
            <button type="button" class="icon-btn btn-reg-labels"></button>
            <button type="button" class="icon-btn btn-reg-stop hidden"></button>
          </div>
          <div class="reg-record-line"></div>
          <div class="reg-standings-list"></div>
        </div>

        <div class="bottom-bar">
          <div class="instruments-card glass">
            <div class="inst-cell">
              <span class="inst-lbl lbl-speed">VITESSE</span>
              <span class="inst-val val-speed">4.8 <small>nds</small></span>
            </div>
            <div class="inst-cell">
              <span class="inst-lbl lbl-depth">SONDEUR</span>
              <span class="inst-val val-depth">22.0 <small>m</small></span>
            </div>
            <div class="inst-cell">
              <span class="inst-lbl lbl-heel">GÎTE</span>
              <span class="inst-val val-heel">5°</span>
            </div>
            <div class="inst-cell">
              <span class="inst-lbl lbl-sails">VOILES (↑/↓)</span>
              <span class="inst-val val-hoist">90%</span>
              <span class="inst-sub val-sail-cfg"></span>
            </div>
            <div class="inst-cell">
              <span class="inst-lbl lbl-sheet">ÉCOUTE (←/→)</span>
              <span class="inst-val val-sheet">24%</span>
            </div>
            <div class="inst-cell spi-cell" role="button" tabindex="0">
              <span class="inst-lbl lbl-spi">SPI (S)</span>
              <span class="inst-val val-spi">Off</span>
            </div>
            <div class="inst-cell tiller-cell">
              <span class="inst-lbl lbl-helm">BARRE (Souris · C)</span>
              <div class="tiller-track">
                <div class="tiller-center"></div>
                <div class="tiller-thumb"></div>
              </div>
            </div>
            <div class="inst-cell anchor-cell" role="button" tabindex="0">
              <span class="inst-lbl lbl-anchor">ANCRE / AMARRE (A / Ctrl+A)</span>
              <span class="inst-val val-anchor"></span>
            </div>
            <div class="inst-cell motor-cell">
              <div class="motor-popover glass hidden" role="menu">
                <button type="button" class="motor-opt btn-motor-fwd" role="menuitem"></button>
                <button type="button" class="motor-opt btn-motor-rev" role="menuitem"></button>
              </div>
              <span class="inst-lbl lbl-motor">MOTEUR (M · Shift+M)</span>
              <span class="inst-val val-motor" role="button" tabindex="0"></span>
              <div class="motor-throttle-wrap hidden">
                <input type="range" class="motor-throttle-slider" min="15" max="100" step="5" value="75" aria-label="Régime moteur" />
              </div>
            </div>
          </div>

          <div class="touch-motor-throttle glass hidden">
            <span class="touch-throttle-lbl">⚙</span>
            <input type="range" class="touch-throttle-slider" min="15" max="100" step="5" value="75" aria-label="Régime moteur" />
            <span class="touch-throttle-val">75%</span>
          </div>

          <div class="touch-controls">
            <div class="touch-group">
              <button type="button" class="touch-btn btn-touch-hoist" aria-label="Hoist sails">⛵↑</button>
              <button type="button" class="touch-btn btn-touch-lower" aria-label="Lower sails">⛵↓</button>
              <button type="button" class="touch-btn btn-touch-sheet-in" aria-label="Trim sheets">◀</button>
              <button type="button" class="touch-btn btn-touch-sheet-out" aria-label="Ease sheets">▶</button>
            </div>
            <div class="touch-group">
              <button type="button" class="touch-btn btn-touch-anchor" aria-label="Anchor or cast off">⚓</button>
              <button type="button" class="touch-btn btn-touch-motor" aria-label="Engine">⚙</button>
              <button type="button" class="touch-btn btn-touch-ap" aria-label="Autopilot">🧭</button>
              <button type="button" class="touch-btn btn-touch-center" aria-label="Center helm">⌖</button>
            </div>
          </div>

          <div class="controls-legend glass"></div>
        </div>
      </div>

      <button type="button" class="icon-btn btn-hud-restore hidden" title="Afficher le HUD (I)">👁 HUD</button>

      <div class="chart-modal hidden">
        <div class="chart-panel glass">
          <div class="chart-header">
            <h3 class="chart-title"></h3>
            <div class="chart-tools">
              <span class="chart-zoom-val">1.0×</span>
              <button class="icon-btn btn-chart-out">−</button>
              <button class="icon-btn btn-chart-in">+</button>
              <button class="icon-btn btn-chart-center">⌖ Tally Ho</button>
              <button class="icon-btn btn-chart-reset">1×</button>
              <button class="icon-btn btn-close-chart"></button>
            </div>
          </div>
          <canvas class="chart-canvas" width="640" height="640"></canvas>
          <div class="chart-footer">
            <div class="chart-legend"></div>
            <div class="chart-actions">
              <span class="chart-status-bar"></span>
              <button type="button" class="icon-btn btn-chart-move hidden"></button>
            </div>
          </div>
        </div>
      </div>

      <div class="multi-modal hidden">
        <div class="multi-panel glass">
          <div class="chart-header">
            <h3 class="multi-title">FLOTTE &amp; MULTIJOUEUR</h3>
            <div class="chart-tools">
              <span class="multi-room-pill hidden"></span>
              <button type="button" class="icon-btn btn-close-multi"></button>
            </div>
          </div>

          <div class="multi-section">
            <div class="multi-field-row">
              <label class="multi-label lbl-multi-name"></label>
              <input type="text" class="multi-input inp-multi-name" maxlength="18" placeholder="Skipper" />
            </div>
            <div class="multi-boat-wrap">
              <span class="multi-label lbl-multi-boat"></span>
              <div class="boat-classes-stack">
                <div class="boat-class-group">
                  <div class="boat-class-head">
                    <span class="boat-class-title lbl-boat-class-fastnet"></span>
                  </div>
                  <div class="boat-switch-row boat-switch-2col boat-switch-multi">
                    <button type="button" class="boat-choice" data-boat="tally-ho"></button>
                    <button type="button" class="boat-choice" data-boat="jolie-brise"></button>
                  </div>
                </div>
                <div class="boat-class-group boat-class-schooner">
                  <div class="boat-class-head">
                    <span class="boat-class-title lbl-boat-class-schooners"></span>
                  </div>
                  <div class="boat-switch-row boat-switch-multi">
                    <button type="button" class="boat-choice" data-boat="la-goleta"></button>
                    <button type="button" class="boat-choice" data-boat="johanna-lucretia"></button>
                    <button type="button" class="boat-choice" data-boat="la-belle-poule"></button>
                  </div>
                </div>
                <div class="boat-class-group boat-class-fife">
                  <div class="boat-class-head">
                    <span class="boat-class-title lbl-boat-class-fife"></span>
                    <span class="boat-class-badge lbl-boat-class-badge"></span>
                  </div>
                  <div class="boat-switch-row boat-switch-multi">
                    <button type="button" class="boat-choice" data-boat="tuiga"></button>
                    <button type="button" class="boat-choice" data-boat="lady-anne"></button>
                    <button type="button" class="boat-choice" data-boat="pen-duick"></button>
                  </div>
                </div>
                <div class="boat-class-group boat-class-divers">
                  <div class="boat-class-head">
                    <span class="boat-class-title lbl-boat-class-divers"></span>
                  </div>
                  <div class="boat-switch-row boat-switch-3col boat-switch-multi">
                    <button type="button" class="boat-choice" data-boat="duyfken"></button>
                    <button type="button" class="boat-choice" data-boat="hermione"></button>
                    <button type="button" class="boat-choice" data-boat="victory"></button>
                  </div>
                </div>
              </div>
            </div>
          </div>

          <div class="multi-disconnected">
            <p class="multi-hint lbl-multi-desc"></p>
            <div class="multi-actions-row">
              <button type="button" class="btn-gold-action btn-multi-create"></button>
              <div class="multi-join-group">
                <input type="text" class="multi-input multi-code-inp inp-multi-code" maxlength="6" placeholder="CODE" />
                <button type="button" class="icon-btn btn-multi-join"></button>
              </div>
            </div>
          </div>

          <div class="multi-connected hidden">
            <div class="multi-code-hero">
              <span class="multi-code-hero-lbl lbl-multi-code-hero"></span>
              <div class="multi-code-hero-row">
                <strong class="multi-code-hero-val">----</strong>
                <button type="button" class="icon-btn btn-multi-copy-code"></button>
              </div>
            </div>
            <div class="multi-room-bar">
              <button type="button" class="icon-btn btn-multi-copy"></button>
              <button type="button" class="icon-btn btn-multi-follow"></button>
              <button type="button" class="icon-btn btn-multi-leave"></button>
            </div>
            <div class="multi-fleet-box">
              <div class="multi-label lbl-multi-fleet"></div>
              <div class="multi-fleet-list"></div>
            </div>
            <div class="multi-chat-box">
              <div class="multi-label lbl-multi-chat"></div>
              <div class="multi-chat-list"></div>
              <form class="multi-chat-form">
                <input type="text" class="multi-input inp-multi-chat" maxlength="140" />
                <button type="submit" class="icon-btn btn-multi-send"></button>
              </form>
            </div>
          </div>
        </div>
      </div>

      <div class="welcome-overlay welcome-cinematic">
        <div class="wc-stage-wrap">
          <div class="wc-hero-backdrop">
            <div class="wc-hero-layer wc-hero-layer-a active" aria-hidden="true"></div>
            <div class="wc-hero-layer wc-hero-layer-b" aria-hidden="true"></div>
            <div class="wc-hero-vignette" aria-hidden="true"></div>
            <div class="wc-topbar">
              <div class="wc-hero-title">
                <div class="welcome-badge"></div>
                <h1 class="welcome-boat-title">TALLY HO</h1>
                <p class="welcome-sub">${tr(cfg.subtitle, cfg.subtitleEn)}</p>
              </div>
              <div class="wc-top-actions">
                <div class="welcome-lang-switch" role="group" aria-label="Language">
                  <button type="button" data-lang="en">EN</button>
                  <button type="button" data-lang="fr">FR</button>
                  <button type="button" data-lang="es">ES</button>
                </div>
                <button type="button" class="wc-top-btn wc-top-btn-accent btn-wc-tutorial"></button>
                <button type="button" class="wc-top-btn wc-top-btn-accent btn-wc-controls" aria-expanded="false"></button>
                <button type="button" class="wc-top-btn wc-top-btn-accent btn-wc-gamepad"></button>
                <button type="button" class="wc-top-btn btn-wc-settings" aria-expanded="false"></button>
                <button type="button" class="wc-top-btn btn-welcome-multi"></button>
                <button type="button" class="wc-top-btn btn-welcome-support"></button>
                <button type="button" class="wc-top-btn btn-install-app hidden"></button>
                <button type="button" class="wc-top-btn btn-quit-desktop hidden"></button>
              </div>
            </div>
          </div>
          <aside class="wc-info-panel" aria-label="Boat dossier and controls">
            <div class="wc-info-tabs" role="tablist">
              <button type="button" class="wc-info-tab active" data-info-tab="specs" role="tab" aria-selected="true"></button>
              <button type="button" class="wc-info-tab" data-info-tab="keys" role="tab" aria-selected="false"></button>
            </div>
            <div class="wc-info-pane wc-info-pane-specs"></div>
            <div class="wc-info-pane wc-info-pane-keys hidden"></div>
          </aside>
        </div>

        <div class="wc-controls-popover glass hidden" role="dialog" aria-label="Controls">
          <div class="wc-popover-head">
            <span class="wc-popover-title lbl-wc-controls-title"></span>
            <button type="button" class="icon-btn btn-wc-close-controls" aria-label="Close">✕</button>
          </div>
          <p class="wc-popover-sub lbl-wc-controls-sub"></p>
          <div class="wc-ctrl-grid"></div>
        </div>

        <div class="wc-settings-popover glass hidden" role="dialog" aria-label="Settings">
          <div class="wc-popover-head">
            <span class="wc-popover-title lbl-wc-settings-title"></span>
            <button type="button" class="icon-btn btn-wc-close-settings" aria-label="Close">✕</button>
          </div>
          <div class="steer-mode-box">
            <span class="steer-mode-title lbl-steer-title"></span>
            <div class="steer-mode-btns">
              <button class="steer-choice active" data-tiller="true"></button>
              <button class="steer-choice" data-tiller="false"></button>
            </div>
          </div>
          <div class="quality-box">
            <div class="quality-header">
              <span class="steer-mode-title lbl-quality-title"></span>
              <span class="quality-badge">HD</span>
            </div>
            <input type="range" class="inp-quality-start" min="0" max="2" step="1" value="2"/>
            <div class="quality-ticks">
              <button type="button" class="q-tick" data-quality="ld"></button>
              <button type="button" class="q-tick" data-quality="med"></button>
              <button type="button" class="q-tick" data-quality="hd"></button>
            </div>
            <small class="quality-desc"></small>
          </div>
        </div>

        <aside class="wc-right-panel glass">
          <div class="map-switch-row">
            <button class="map-choice" data-map="fastnet"></button>
            <button class="map-choice" data-map="kerrera"></button>
            <button class="map-choice" data-map="stbarth"></button>
            <button class="map-choice map-choice-regatta" data-map="solent"></button>
          </div>
          <div class="start-map-header">
            <div class="start-map-top">
              <span class="steer-mode-title lbl-start-map-title"></span>
              <div class="start-map-tools">
                <span class="start-zoom-val">1.0×</span>
                <button type="button" class="icon-btn btn-start-out">−</button>
                <button type="button" class="icon-btn btn-start-in">+</button>
                <button type="button" class="icon-btn btn-start-reset">1×</button>
              </div>
            </div>
            <small class="start-spot-sub"></small>
          </div>
          <canvas class="start-map-canvas" width="420" height="420"></canvas>
          <div class="loc-btn-list"></div>
          <div class="welcome-actions wc-launch-actions">
            <button class="btn-start"></button>
            <button class="btn-restart btn-apply-spot hidden"></button>
          </div>
          <div class="welcome-disclaimer">
            <span class="lbl-welcome-indep"></span>
            <button type="button" class="link-btn btn-welcome-contact"></button>
          </div>
        </aside>

        <section class="wc-fleet-dock glass">
          <div class="wc-dock-head">
            <div class="wc-class-tabs" role="tablist">
              <button type="button" class="wc-class-tab active" data-class="fastnet" role="tab"></button>
              <button type="button" class="wc-class-tab" data-class="schooners" role="tab"></button>
              <button type="button" class="wc-class-tab wc-class-tab-fife" data-class="fife" role="tab"></button>
              <button type="button" class="wc-class-tab wc-class-tab-divers" data-class="divers" role="tab"></button>
            </div>
            <button type="button" class="wc-dock-controls-hint btn-wc-controls-hint"></button>
          </div>
          <div class="boat-classes-stack boat-classes-welcome">
            <div class="boat-class-group active-class" data-class="fastnet">
              <div class="boat-class-head">
                <span class="boat-class-title lbl-boat-class-fastnet"></span>
              </div>
              <div class="boat-switch-row boat-switch-2col boat-switch-welcome">
                <button type="button" class="boat-choice" data-boat="tally-ho"></button>
                <button type="button" class="boat-choice" data-boat="jolie-brise"></button>
              </div>
            </div>
            <div class="boat-class-group boat-class-schooner" data-class="schooners">
              <div class="boat-class-head">
                <span class="boat-class-title lbl-boat-class-schooners"></span>
              </div>
              <div class="boat-switch-row boat-switch-welcome">
                <button type="button" class="boat-choice" data-boat="la-goleta"></button>
                <button type="button" class="boat-choice" data-boat="johanna-lucretia"></button>
                <button type="button" class="boat-choice" data-boat="la-belle-poule"></button>
              </div>
            </div>
            <div class="boat-class-group boat-class-fife" data-class="fife">
              <div class="boat-class-head">
                <span class="boat-class-title lbl-boat-class-fife"></span>
                <span class="boat-class-badge lbl-boat-class-badge"></span>
              </div>
              <div class="boat-switch-row boat-switch-welcome">
                <button type="button" class="boat-choice" data-boat="tuiga"></button>
                <button type="button" class="boat-choice" data-boat="lady-anne"></button>
                <button type="button" class="boat-choice" data-boat="pen-duick"></button>
              </div>
            </div>
            <div class="boat-class-group boat-class-divers" data-class="divers">
              <div class="boat-class-head">
                <span class="boat-class-title lbl-boat-class-divers"></span>
              </div>
              <div class="boat-switch-row boat-switch-3col boat-switch-welcome">
                <button type="button" class="boat-choice" data-boat="duyfken"></button>
                <button type="button" class="boat-choice" data-boat="hermione"></button>
                <button type="button" class="boat-choice" data-boat="victory"></button>
              </div>
            </div>
          </div>
        </section>
      </div>

      <div class="support-modal hidden" role="dialog" aria-modal="true">
        <div class="support-panel glass">
          <div class="support-header">
            <h3 class="support-title">♥ TALLY HO &amp; CONTACT</h3>
            <button type="button" class="icon-btn btn-close-support" aria-label="Close">✕</button>
          </div>
          <div class="support-tabs" role="tablist">
            <button type="button" class="support-tab active" data-sup-tab="leo" role="tab"></button>
            <button type="button" class="support-tab" data-sup-tab="contact" role="tab"></button>
          </div>

          <div class="support-pane support-pane-leo">
            <div class="support-indep-callout">
              <p class="support-indep-text"></p>
              <button type="button" class="link-btn btn-switch-contact"></button>
            </div>
            <div class="support-links">
              <a class="support-link-card primary" href="https://sampsonboat.co.uk/support/" target="_blank" rel="noopener noreferrer">
                <span class="support-link-icon">♥</span>
                <span class="support-link-text">
                  <strong class="lbl-sup-donate">Faire un don (Page officielle)</strong>
                  <small>sampsonboat.co.uk/support</small>
                </span>
                <span class="support-link-arrow">↗</span>
              </a>
              <a class="support-link-card yt" href="https://www.youtube.com/@SampsonBoatCo" target="_blank" rel="noopener noreferrer">
                <span class="support-link-icon">▶</span>
                <span class="support-link-text">
                  <strong class="lbl-sup-yt">Chaîne YouTube · Sampson Boat Co.</strong>
                  <small>youtube.com/@SampsonBoatCo</small>
                </span>
                <span class="support-link-arrow">↗</span>
              </a>
              <a class="support-link-card web" href="https://sampsonboat.co.uk/" target="_blank" rel="noopener noreferrer">
                <span class="support-link-icon">⚓</span>
                <span class="support-link-text">
                  <strong class="lbl-sup-site">Site officiel · Sampson Boat Co.</strong>
                  <small>sampsonboat.co.uk</small>
                </span>
                <span class="support-link-arrow">↗</span>
              </a>
            </div>
            <div class="support-footer-note">
              <span class="lbl-sup-patreon-pre">Soutien mensuel :</span>
              <a href="https://www.patreon.com/sampsonboatco" target="_blank" rel="noopener noreferrer">patreon.com/sampsonboatco ↗</a>
            </div>
          </div>

          <div class="support-pane support-pane-contact hidden">
            <p class="contact-desc"></p>
            <form class="feedback-form">
              <div class="fb-cat-row" role="group">
                <button type="button" class="fb-cat-btn active" data-fb-cat="suggestion"></button>
                <button type="button" class="fb-cat-btn" data-fb-cat="question"></button>
                <button type="button" class="fb-cat-btn" data-fb-cat="bug"></button>
              </div>
              <div class="fb-row-2">
                <input type="text" class="multi-input inp-fb-name" maxlength="60" autocomplete="off" data-lpignore="true" />
                <input type="email" class="multi-input inp-fb-contact" maxlength="100" autocomplete="off" data-lpignore="true" />
              </div>
              <input type="text" class="inp-fb-hp" name="hp_unused_9x" tabindex="-1" autocomplete="off" data-lpignore="true" aria-hidden="true" />
              <textarea class="multi-input inp-fb-msg" rows="4" maxlength="1200" required></textarea>
              <div class="fb-submit-row">
                <span class="fb-status"></span>
                <button type="submit" class="btn-gold-action btn-fb-submit"></button>
              </div>
            </form>
          </div>
        </div>
      </div>
    `;

    container.appendChild(this.root);

    this.elHudContent = this.root.querySelector('.hud-content')!;
    this.welcomeEl = this.root.querySelector('.welcome-overlay')!;
    this.pauseBadgeEl = this.root.querySelector('.pause-banner')!;
    this.btnStartEl = this.welcomeEl.querySelector('.btn-start')!;
    this.tutorialModal = new TutorialModal(this.root);
    this.gamepadModal = new GamepadModal(this.root, {
      getSettings: () =>
        this.cb.getGamepadSettings?.() ?? {
          enabled: false,
          deadzone: 0.14,
          cameraSensitivity: 1.0,
          invertSteer: false,
          rumbleEnabled: true,
          axisOffsets: [0, 0, 0, 0],
        },
      onUpdateSettings: (patch) => this.cb.onUpdateGamepadSettings?.(patch),
      onTestRumble: () => this.cb.onTestGamepadRumble?.(),
      onCalibrateNeutral: () => this.cb.onCalibrateGamepadNeutral?.() ?? [0, 0, 0, 0],
      onResetCalibration: () => this.cb.onResetGamepadCalibration?.() ?? [0, 0, 0, 0],
    });
    this.btnGamepadHud = this.root.querySelector('.btn-gamepad-hud')!;
    this.btnGamepadHud.addEventListener('click', () => this.gamepadModal.toggle());
    this.welcomeEl.querySelector('.btn-wc-gamepad')?.addEventListener('click', () => this.gamepadModal.open());
    this.btnTutorialHud = this.root.querySelector('.btn-tutorial-hud')!;
    this.btnWcTutorial = this.welcomeEl.querySelector('.btn-wc-tutorial')!;
    this.btnTutorialHud.addEventListener('click', () => this.tutorialModal.open(true));
    this.btnWcTutorial.addEventListener('click', () => this.tutorialModal.open(true));
    this.btnApplySpotEl = this.welcomeEl.querySelector('.btn-apply-spot')!;
    this.btnPauseEl = this.root.querySelector('.btn-pause')!;
    this.toastEl = this.root.querySelector('.toast-banner')!;
    this.chartModal = this.root.querySelector('.chart-modal')!;
    this.chartCanvas = this.root.querySelector('.chart-canvas')!;
    this.startMapCanvas = this.root.querySelector('.start-map-canvas')!;
    this.elChartTitle = this.root.querySelector('.chart-title')!;
    this.elChartZoomVal = this.root.querySelector('.chart-zoom-val')!;
    this.elChartStatus = this.root.querySelector('.chart-status-bar')!;
    this.btnChartMove = this.root.querySelector('.btn-chart-move')!;
    this.elStartZoomVal = this.root.querySelector('.start-zoom-val')!;
    this.elWelcomeSub = this.root.querySelector('.welcome-sub')!;
    this.elLocBtnList = this.root.querySelector('.loc-btn-list')!;
    this.elStartSpotSubtitle = this.root.querySelector('.start-spot-sub')!;

    this.elHeading = this.root.querySelector('.val-heading')!;
    this.elWindInfo = this.root.querySelector('.wind-info')!;
    this.elTack = this.root.querySelector('.tack-pill')!;
    this.elSheetHint = this.root.querySelector('.sheet-hint')!;
    this.elSpeed = this.root.querySelector('.val-speed')!;
    this.elDepth = this.root.querySelector('.val-depth')!;
    this.elHeel = this.root.querySelector('.val-heel')!;
    this.elHoist = this.root.querySelector('.val-hoist')!;
    this.elSailCfg = this.root.querySelector('.val-sail-cfg')!;
    this.elSheet = this.root.querySelector('.val-sheet')!;
    this.elTillerBar = this.root.querySelector('.tiller-thumb')!;
    this.elAnchor = this.root.querySelector('.val-anchor')!;
    this.elAnchorCell = this.root.querySelector('.anchor-cell')!;
    this.elSpi = this.root.querySelector('.val-spi')!;
    this.elSpiCell = this.root.querySelector('.spi-cell')!;
    this.elMotor = this.root.querySelector('.val-motor')!;
    this.elMotorCell = this.root.querySelector('.motor-cell')!;
    this.motorMenuEl = this.root.querySelector('.motor-popover')!;
    this.motorThrottleWrapEl = this.root.querySelector('.motor-throttle-wrap')!;
    this.motorThrottleInputEl = this.root.querySelector('.motor-throttle-slider')!;
    this.touchMotorThrottleEl = this.root.querySelector('.touch-motor-throttle')!;
    this.touchMotorThrottleInputEl = this.root.querySelector('.touch-throttle-slider')!;
    this.touchMotorThrottleValEl = this.root.querySelector('.touch-throttle-val')!;
    this.btnMotorFwdEl = this.root.querySelector('.btn-motor-fwd')!;
    this.btnMotorRevEl = this.root.querySelector('.btn-motor-rev')!;
    this.elCamBadge = this.root.querySelector('.cam-badge')!;
    this.elApBadge = this.root.querySelector('.ap-badge')!;
    this.elFastnetBadge = this.root.querySelector('.fastnet-badge')!;
    this.elWindSpdReadout = this.root.querySelector('.wind-spd-val')!;
    this.elTimeDayReadout = this.root.querySelector('.time-day-val')!;
    this.elCloudsReadout = this.root.querySelector('.clouds-val')!;
    this.elWindRoseVal = this.root.querySelector('.wind-rose-val')!;
    this.windRoseCanvas = this.root.querySelector('.wind-rose-canvas')!;
    this.elMuteBtn = this.root.querySelector('.btn-mute')!;
    this.elVolBtn = this.root.querySelector('.vol-icon-btn')!;
    this.inpVolume = this.root.querySelector('.inp-volume')!;
    this.elVolVal = this.root.querySelector('.vol-val')!;
    this.elWeatherCard = this.root.querySelector('.weather-card')!;
    this.elGuestWeatherLock = this.root.querySelector('.guest-weather-lock')!;
    this.btnLiveWeather = this.root.querySelector('.btn-live-weather')!;
    this.elLiveWeatherStatus = this.root.querySelector('.live-weather-status')!;
    this.elOptionsBody = this.root.querySelector('.weather-body')!;
    this.btnTouchAnchor = this.root.querySelector('.btn-touch-anchor')!;
    this.btnTouchMotor = this.root.querySelector('.btn-touch-motor')!;
    this.btnTouchAp = this.root.querySelector('.btn-touch-ap')!;
    this.inpQualityStart = this.root.querySelector('.inp-quality-start')!;
    this.elQualityBadge = this.root.querySelector('.quality-badge')!;
    this.elQualityDesc = this.root.querySelector('.quality-desc')!;
    this.elFpsBadge = this.root.querySelector('.fps-badge')!;
    this.compassRing = this.root.querySelector('.compass-ring')!;
    this.compassNeedleTrue = this.root.querySelector('.needle-true')!;
    this.compassNeedleApp = this.root.querySelector('.needle-app')!;
    this.compassNeedleMark = this.root.querySelector('.needle-mark')!;
    this.elCompassW = this.root.querySelector('.compass-w')!;
    this.btnAwaToggle = this.root.querySelector('.btn-awa-toggle')!;
    this.awaDrawerEl = this.root.querySelector('.awa-drawer')!;
    this.awaDialCanvas = this.root.querySelector('.awa-dial-canvas')!;
    this.elAwaHeroDeg = this.root.querySelector('.awa-hero-deg')!;
    this.elAwaHeroSpd = this.root.querySelector('.awa-hero-spd')!;
    this.elAwaTwaVal = this.root.querySelector('.val-awa-twa')!;
    this.elAwaLeewayVal = this.root.querySelector('.val-awa-leeway')!;
    this.elAwaTrimVal = this.root.querySelector('.val-awa-trim')!;

    this.btnRegattaEl = this.root.querySelector('.btn-regatta')!;
    this.regattaStripEl = this.root.querySelector('.regatta-hud-strip')!;
    this.elRegStripTitle = this.root.querySelector('.reg-strip-title')!;
    this.elRegStripTimer = this.root.querySelector('.reg-strip-timer')!;
    this.elRegStripTarget = this.root.querySelector('.reg-strip-target')!;
    this.elRegStripRank = this.root.querySelector('.reg-strip-rank')!;
    this.regattaPanelEl = this.root.querySelector('.regatta-panel')!;
    this.btnRegClose = this.root.querySelector('.btn-reg-close')!;
    this.btnRegLaunch = this.root.querySelector('.btn-reg-launch')!;
    this.btnRegGoStart = this.root.querySelector('.btn-reg-gostart')!;
    this.btnRegLabels = this.root.querySelector('.btn-reg-labels')!;
    this.btnRegStop = this.root.querySelector('.btn-reg-stop')!;
    this.elRegGuestLock = this.root.querySelector('.reg-guest-lock')!;
    this.elRegRecord = this.root.querySelector('.reg-record-line')!;
    this.elRegStandings = this.root.querySelector('.reg-standings-list')!;
    this.regMiniCardEl = this.root.querySelector('.regatta-minimap-card')!;
    this.regMiniBodyEl = this.root.querySelector('.reg-mini-body')!;
    this.btnRegMiniToggle = this.root.querySelector('.btn-reg-mini-toggle')!;
    this.regMiniCanvas = this.root.querySelector('.reg-mini-canvas')!;
    if (this.regMiniCollapsed) {
      this.regMiniBodyEl.classList.add('collapsed');
      this.btnRegMiniToggle.textContent = '▸';
    }
    this.elLangBtn = this.root.querySelector('.btn-lang')!;
    this.btnFullscreenEl = this.root.querySelector('.btn-fullscreen')!;
    this.btnHudHideEl = this.root.querySelector('.btn-hud-hide')!;
    this.btnHudRestoreEl = this.root.querySelector('.btn-hud-restore')!;
    this.btnInstallAppEl = this.welcomeEl.querySelector('.btn-install-app')!;
    this.btnQuitDesktopEl = this.welcomeEl.querySelector('.btn-quit-desktop')!;
    const desktopApi = (window as unknown as { sailingUpDesktop?: { isElectron?: boolean; quit?: () => void } }).sailingUpDesktop;
    if (desktopApi?.isElectron && typeof desktopApi.quit === 'function') {
      this.btnQuitDesktopEl.classList.remove('hidden');
      this.btnQuitDesktopEl.addEventListener('click', () => desktopApi.quit?.());
    }
    this.supportModalEl = this.root.querySelector('.support-modal')!;
    this.btnWelcomeSupport = this.welcomeEl.querySelector('.btn-welcome-support')!;

    this.btnMultiEl = this.root.querySelector('.btn-multi')!;
    this.elMultiBadge = this.root.querySelector('.multi-badge')!;
    this.multiModal = this.root.querySelector('.multi-modal')!;
    this.inpMultiName = this.root.querySelector('.inp-multi-name')!;
    this.inpMultiCode = this.root.querySelector('.inp-multi-code')!;
    this.elMultiRoomPill = this.root.querySelector('.multi-room-pill')!;
    this.elMultiCodeHeroVal = this.root.querySelector('.multi-code-hero-val')!;
    this.btnMultiCopyCode = this.root.querySelector('.btn-multi-copy-code')!;
    this.elMultiDisconnected = this.root.querySelector('.multi-disconnected')!;
    this.elMultiConnected = this.root.querySelector('.multi-connected')!;
    this.elMultiFleetList = this.root.querySelector('.multi-fleet-list')!;
    this.elMultiChatList = this.root.querySelector('.multi-chat-list')!;
    this.inpMultiChat = this.root.querySelector('.inp-multi-chat')!;
    this.btnMultiCreate = this.root.querySelector('.btn-multi-create')!;
    this.btnMultiJoin = this.root.querySelector('.btn-multi-join')!;
    this.btnMultiCopy = this.root.querySelector('.btn-multi-copy')!;
    this.btnMultiFollow = this.root.querySelector('.btn-multi-follow')!;
    this.btnMultiLeave = this.root.querySelector('.btn-multi-leave')!;
    this.btnMultiSend = this.root.querySelector('.btn-multi-send')!;
    this.btnMultiClose = this.root.querySelector('.btn-close-multi')!;
    this.inpMultiName.value = loadSavedSailorName();

    if (window.innerWidth <= 900 || window.innerHeight <= 600) {
      this.elOptionsBody.classList.add('collapsed');
      const collapseBtn = this.root.querySelector<HTMLButtonElement>('.btn-collapse');
      if (collapseBtn) collapseBtn.textContent = '▸';
    }

    this.bindEvents();
    this.syncAudioUi(this.audioVolume, this.audioMuted);
    this.applyLanguage();
    onLangChange(() => this.applyLanguage());
  }

  private setChildPairs(
    container: Element,
    items: Array<{ strong: string; text: string; code?: string; suffix?: string }>,
    tag: 'span' | 'div' = 'span'
  ) {
    const els: HTMLElement[] = [];
    for (const item of items) {
      const wrap = document.createElement(tag);
      const strongEl = document.createElement('strong');
      strongEl.textContent = item.strong;
      wrap.appendChild(strongEl);
      if (tag === 'div') {
        const spanEl = document.createElement('span');
        spanEl.appendChild(document.createTextNode(item.text));
        if (item.code) {
          const codeEl = document.createElement('code');
          codeEl.textContent = item.code;
          spanEl.appendChild(codeEl);
        }
        if (item.suffix) {
          spanEl.appendChild(document.createTextNode(item.suffix));
        }
        wrap.appendChild(spanEl);
      } else {
        wrap.appendChild(document.createTextNode(` ${item.text}`));
      }
      els.push(wrap);
    }
    container.replaceChildren(...els);
  }

  public applyLanguage() {
    const lang = getLang();

    // Language switchers
    this.root.querySelectorAll<HTMLButtonElement>('.welcome-lang-switch button').forEach((b) => {
      b.classList.toggle('active', b.dataset.lang === lang);
    });
    this.elLangBtn.textContent = lang.toUpperCase();
    this.elLangBtn.title = tr(
      'Langue : EN / FR / ES (cliquer pour changer)',
      'Language: EN / FR / ES (click to switch)',
      'Idioma: EN / FR / ES (clic para cambiar)'
    );

    // Compass card labels
    this.elCompassW.textContent = tr('O', 'W');
    this.root.querySelector('.lbl-hdg')!.textContent = tr('CAP', 'HDG');
    this.elApBadge.title = tr('Couper / activer le pilote automatique (P)', 'Toggle autopilot (P)');
    const awaTip = tr(
      'Ouvrir / fermer le grand cadran de vent apparent',
      'Expand / collapse large Apparent Wind dial'
    );
    this.btnAwaToggle.title = awaTip;
    this.root.querySelector<HTMLElement>('.compass-rose')!.title = awaTip;
    this.root.querySelector('.lbl-awa-drawer-title')!.textContent = tr('VENT APPARENT', 'APPARENT WIND');
    this.root.querySelector('.lbl-awa-twa')!.textContent = tr('RÉEL', 'TRUE');
    this.root.querySelector('.lbl-awa-leeway')!.textContent = tr('DÉRIVE', 'LEEWAY');
    this.root.querySelector('.lbl-awa-trim')!.textContent = tr('VOILE α', 'TRIM α');

    // Top-right weather panel headers, controls, sliders & checkboxes
    this.applyGuestLockUI();
    this.btnPauseEl.title = tr('Pause / Reprendre (Espace)', 'Pause / Resume (Space)');
    this.setPaused(this.paused);

    const btnChart = this.root.querySelector<HTMLButtonElement>('.btn-chart')!;
    btnChart.textContent = tr('Carte', 'Chart');
    btnChart.title = tr('Carte marine (N)', 'Nautical chart (N)');

    const btnCam = this.root.querySelector<HTMLButtonElement>('.btn-cam')!;
    btnCam.textContent = tr('Vue', 'View');
    btnCam.title = tr('Changer de vue (O)', 'Switch camera (O)');

    this.root.querySelector('.lbl-multi-btn')!.textContent = tr('Multi', 'Multi');
    this.btnMultiEl.title = tr('Multijoueur · Naviguer à plusieurs (U)', 'Multiplayer · Sail together (U)');
    this.root.querySelector('.multi-title')!.textContent = tr('FLOTTE & MULTIJOUEUR', 'FLEET & MULTIPLAYER');
    this.btnMultiClose.textContent = tr('Fermer (U)', 'Close (U)');
    this.root.querySelector('.lbl-multi-name')!.textContent = tr('Nom du skipper', 'Skipper name');
    this.root.querySelector('.lbl-multi-boat')!.textContent = tr('Votre voilier', 'Your yacht');
    this.root.querySelector('.lbl-multi-desc')!.textContent = tr(
      'Créez un salon pour inviter jusqu’à 11 autres navigateurs (météo, vent et heure synchronisés), ou entrez un code d’invitation.',
      'Host a session to invite up to 11 sailors (weather, wind & time synced), or enter an invite code.'
    );
    this.btnMultiCreate.textContent = tr('⛵ Créer un salon', '⛵ Host Session');
    this.inpMultiCode.placeholder = tr('CODE', 'CODE');
    this.btnMultiJoin.textContent = tr('Rejoindre', 'Join');
    this.root.querySelector('.lbl-multi-code-hero')!.textContent = tr(
      'CODE DU SALON À PARTAGER',
      'SESSION CODE TO SHARE'
    );
    this.btnMultiCopyCode.textContent = tr('📋 Copier le code', '📋 Copy Code');
    this.btnMultiCopy.textContent = tr('🔗 Copier le lien d’invitation', '🔗 Copy Invite Link');
    this.btnMultiFollow.textContent = tr('🧭 Rejoindre l’hôte', '🧭 Sail Near Host');
    this.btnMultiLeave.textContent = tr('Quitter le salon', 'Leave Session');
    this.root.querySelector('.lbl-multi-fleet')!.textContent = tr('Navires dans le secteur (jusqu’à 12)', 'Vessels in area (up to 12)');
    this.root.querySelector('.lbl-multi-chat')!.textContent = tr('Radio VHF (Canal 16)', 'VHF Radio (Ch 16)');
    this.inpMultiChat.placeholder = tr('Message radio…', 'Radio message…');
    this.btnMultiSend.textContent = tr('Envoyer', 'Send');
    this.root.querySelector<HTMLButtonElement>('.btn-welcome-multi')!.textContent = tr('⛵ Multijoueur', '⛵ Multiplayer');
    this.btnWelcomeSupport.textContent = tr('♥ Soutenir Tally Ho', '♥ Support Tally Ho');
    this.btnWelcomeSupport.title = tr(
      'Soutenir Léo Goolden & Sampson Boat Co. ou contacter le développeur',
      'Support Leo Goolden & Sampson Boat Co. or contact the developer'
    );
    this.root.querySelector('.lbl-welcome-indep')!.textContent = tr(
      'Simulateur indépendant non affilié à Sampson Boat Co. (Léo Goolden) · ',
      'Independent fan simulator, not affiliated with Sampson Boat Co. (Leo Goolden) · '
    );
    this.root.querySelector('.btn-welcome-contact')!.textContent = tr(
      'Questions / Suggestions (Contacter Philippe)',
      'Questions / Suggestions (Contact Philippe)'
    );
    this.root.querySelector('.support-title')!.textContent = tr('♥ SOUTENIR TALLY HO & CONTACT', '♥ SUPPORT TALLY HO & CONTACT');
    this.root.querySelector<HTMLButtonElement>('[data-sup-tab="leo"]')!.textContent = tr(
      '♥ Soutenir Léo / Tally Ho',
      '♥ Support Leo / Tally Ho'
    );
    this.root.querySelector<HTMLButtonElement>('[data-sup-tab="contact"]')!.textContent = tr(
      '✉ Contacter le développeur',
      '✉ Contact Developer'
    );
    this.root.querySelector('.support-indep-text')!.textContent = tr(
      'Hommage indépendant : Léo Goolden (Sampson Boat Co.) n’est pas le développeur de ce simulateur. Merci de ne pas le solliciter pour le jeu — pour toute question, bug ou suggestion, écrivez directement au développeur.',
      'Independent tribute: Leo Goolden (Sampson Boat Co.) is not the developer of this simulator. Please do not contact Leo about the game — send any questions, bugs, or suggestions directly to the developer.'
    );
    this.root.querySelector('.btn-switch-contact')!.textContent = tr(
      '✉ Écrire à Philippe (développeur) →',
      '✉ Message Philippe (developer) →'
    );
    this.root.querySelector('.lbl-sup-donate')!.textContent = tr(
      'Faire un don · Page de soutien',
      'Donate · Official Support Page'
    );
    this.root.querySelector('.lbl-sup-yt')!.textContent = tr(
      'Chaîne YouTube · Sampson Boat Co.',
      'YouTube Channel · Sampson Boat Co.'
    );
    this.root.querySelector('.lbl-sup-site')!.textContent = tr(
      'Site officiel · Sampson Boat Co.',
      'Official Website · Sampson Boat Co.'
    );
    this.root.querySelector('.lbl-sup-patreon-pre')!.textContent = tr(
      'Ou via Patreon :',
      'Or via Patreon:'
    );

    this.root.querySelector('.contact-desc')!.textContent = tr(
      'Une question, une idée d’amélioration ou un bug sur le simulateur ? Votre message est transmis directement à Philippe (le développeur), jamais à Léo Goolden.',
      'Have a question, feature idea, or bug report about the simulator? Your message goes directly to Philippe (the developer), never to Leo Goolden.'
    );
    this.root.querySelector<HTMLButtonElement>('[data-fb-cat="suggestion"]')!.textContent = tr('💡 Suggestion', '💡 Suggestion');
    this.root.querySelector<HTMLButtonElement>('[data-fb-cat="question"]')!.textContent = tr('❓ Question', '❓ Question');
    this.root.querySelector<HTMLButtonElement>('[data-fb-cat="bug"]')!.textContent = tr('🐞 Bug', '🐞 Bug');
    this.root.querySelector<HTMLInputElement>('.inp-fb-name')!.placeholder = tr('Votre nom / pseudo (optionnel)', 'Your name / nickname (optional)');
    this.root.querySelector<HTMLInputElement>('.inp-fb-contact')!.placeholder = tr('Votre e-mail (optionnel)', 'Your email (optional, for reply)');
    this.root.querySelector<HTMLTextAreaElement>('.inp-fb-msg')!.placeholder = tr(
      'Écrivez votre question ou suggestion pour le simulateur…',
      'Write your question or suggestion for the simulator…'
    );
    this.root.querySelector<HTMLButtonElement>('.btn-fb-submit')!.textContent = tr('Envoyer à Philippe', 'Send to Philippe');

    const muteLabel = tr('Couper / activer le son', 'Mute / Unmute audio');
    this.elMuteBtn.title = muteLabel;
    this.elVolBtn.title = muteLabel;
    this.inpVolume.setAttribute('aria-label', tr('Volume sonore', 'Audio volume'));

    this.btnFullscreenEl.title = this.fullscreenActive
      ? tr('Quitter le plein écran', 'Exit Fullscreen')
      : tr('Plein écran', 'Fullscreen');
    this.btnFullscreenEl.setAttribute('aria-label', this.btnFullscreenEl.title);
    this.btnHudHideEl.title = tr('Masquer les instruments (I)', 'Hide HUD (I)');
    this.btnHudHideEl.setAttribute('aria-label', this.btnHudHideEl.title);
    this.btnHudRestoreEl.textContent = tr('👁 HUD', '👁 HUD');
    this.btnHudRestoreEl.title = tr('Afficher les instruments (I)', 'Show HUD (I)');
    this.btnInstallAppEl.textContent = tr('📲 Installer l’app', '📲 Install App');
    this.btnQuitDesktopEl.textContent = tr('⏻ Quitter', '⏻ Quit');
    this.btnQuitDesktopEl.title = tr('Quitter vers le bureau', 'Quit to Desktop');

    const btnHelp = this.root.querySelector<HTMLButtonElement>('.btn-help')!;
    btnHelp.textContent = tr('Menu', 'Menu');
    btnHelp.title = tr('Sortir de la vue 3D / Retourner au menu (Échap)', 'Return to menu (Esc)');

    const btnCollapse = this.root.querySelector<HTMLButtonElement>('.btn-collapse')!;
    btnCollapse.title = tr('Réduire', 'Collapse');

    this.root.querySelector('.lbl-wind-spd')!.textContent = tr('Force du vent', 'Wind Speed');
    this.btnLiveWeather.textContent = tr('📡 Météo réelle', '📡 Live Weather');
    this.root.querySelector('.lbl-time-day')!.textContent = tr('Heure du jour', 'Time of Day');
    this.root.querySelector('.lbl-clouds')!.textContent = tr('Nuages', 'Cloud Cover');
    this.root.querySelectorAll<HTMLButtonElement>('.sky-preset-btn').forEach((btn) => {
      const sp = SKY_CLOUD_PRESETS[btn.dataset.sky as SkyCloudPresetId];
      if (!sp) return;
      const lbl = btn.querySelector('.sky-preset-lbl');
      const txt = tr(sp.labelFr, sp.labelEn);
      if (lbl) lbl.textContent = txt;
      btn.title = txt;
    });
    this.root.querySelector('.wind-minimap-title')!.textContent = tr('Direction du vent', 'Wind Direction');
    this.root.querySelector('.wind-rose-hint')!.textContent = tr(
      'Cliquer ou glisser sur la mini-carte pour orienter le vent',
      'Click or drag on mini-map to set wind direction'
    );
    this.root.querySelector('.lbl-gusts')!.textContent = tr('Rafales & risées', 'Gusts & squalls');
    this.root.querySelector('.lbl-tiller-chk')!.textContent = tr('Barre franche réaliste', 'Realistic helm (tiller)');

    // Sync slider readouts in current language
    const spdVal = Number(this.root.querySelector<HTMLInputElement>('.inp-wind-spd')!.value);
    this.elWindSpdReadout.textContent = `${spdVal} ${tr('nds', 'kts')}`;
    const timeVal = Number(this.root.querySelector<HTMLInputElement>('.inp-time-of-day')!.value);
    this.elTimeDayReadout.textContent = formatTimeWithPeriod(timeVal);
    this.elWindRoseVal.textContent = `${Math.round(this.windDirDeg).toString().padStart(3, '0')}° · ${formatWindCardinal(this.windDirDeg)}`;

    // Pause banner
    this.pauseBadgeEl.replaceChildren();
    this.pauseBadgeEl.appendChild(
      document.createTextNode(tr('⏸ EN PAUSE — Appuyez sur ', '⏸ PAUSED — Press '))
    );
    const pauseKey = document.createElement('strong');
    pauseKey.textContent = tr('Espace', 'Space');
    this.pauseBadgeEl.appendChild(pauseKey);
    this.pauseBadgeEl.appendChild(
      document.createTextNode(
        tr(' pour reprendre (réglages météo actifs)', ' to resume (weather controls live)')
      )
    );

    // Bottom instrument titles
    this.root.querySelector('.lbl-speed')!.textContent = tr('VITESSE', 'SPEED');
    this.root.querySelector('.lbl-depth')!.textContent = tr('SONDEUR', 'DEPTH');
    this.root.querySelector('.lbl-heel')!.textContent = tr('GÎTE', 'HEEL');
    this.root.querySelector('.lbl-sails')!.textContent = tr('VOILES (↑/↓)', 'SAILS (↑/↓)');
    this.root.querySelector('.lbl-sheet')!.textContent = tr('ÉCOUTE (←/→)', 'SHEET (←/→)');
    this.root.querySelector('.lbl-spi')!.textContent = 'SPI (S)';
    this.elSpiCell.title = tr(
      'Cliquer ou appuyer sur S pour envoyer / affaler le spinnaker',
      'Click or press S to hoist / douse spinnaker'
    );
    this.root.querySelector('.lbl-helm')!.textContent =
      getBoatSpec(this.selectedBoatId).helmType === 'wheel'
        ? tr('BARRE À ROUE (C)', 'WHEEL (C)')
        : tr('BARRE (C)', 'HELM (C)');
    this.root.querySelector('.lbl-anchor')!.textContent = tr('ANCRE / AMARRE (A)', 'ANCHOR (A)');
    this.elAnchorCell.title = tr(
      'Cliquer pour mouiller / relever l’ancre ou larguer l’amarre',
      'Click to drop / weigh anchor or cast off'
    );
    this.root.querySelector('.lbl-motor')!.textContent = tr('MOTEUR (M)', 'ENGINE (M)');
    this.elMotor.title = tr(
      'Cliquer : Avant / Arrière · Recliquer en marche : Arrêter',
      'Click: Forward / Reverse · Click while running: Stop'
    );
    this.btnMotorFwdEl.textContent = tr('▲ Marche avant', '▲ Forward');
    this.btnMotorRevEl.textContent = tr('▼ Marche arrière', '▼ Reverse');

    // Touch button accessibility labels
    this.root.querySelector<HTMLButtonElement>('.btn-touch-hoist')!.title = tr('Hisser les voiles', 'Hoist sails');
    this.root.querySelector<HTMLButtonElement>('.btn-touch-lower')!.title = tr('Affaler les voiles', 'Lower sails');
    this.root.querySelector<HTMLButtonElement>('.btn-touch-sheet-in')!.title = tr('Border écoute', 'Sheet in');
    this.root.querySelector<HTMLButtonElement>('.btn-touch-sheet-out')!.title = tr('Choquer écoute', 'Ease sheet');
    this.btnTouchAnchor.title = tr('Mouiller / larguer amarres', 'Anchor / Cast off');
    this.btnTouchMotor.title = tr('Moteur', 'Engine');
    this.btnTouchAp.title = tr('Pilote automatique', 'Autopilot');
    this.root.querySelector<HTMLButtonElement>('.btn-touch-center')!.title = tr('Centrer la barre', 'Center tiller');

    // Bottom controls legend (auto-switches between Keyboard/Mouse and Gamepad)
    this.refreshControlsLegend();

    const activeSpec = getBoatSpec(this.selectedBoatId);

    // Chart & start-map modal chrome
    this.root.querySelector<HTMLButtonElement>('.btn-chart-out')!.title = tr('Dézoomer (−)', 'Zoom out (−)');
    this.root.querySelector<HTMLButtonElement>('.btn-chart-in')!.title = tr('Zoomer (+)', 'Zoom in (+)');
    this.root.querySelector<HTMLButtonElement>('.btn-chart-center')!.title = tr(`Centrer sur ${activeSpec.name}`, `Center on ${activeSpec.name}`);
    this.root.querySelector<HTMLButtonElement>('.btn-chart-center')!.textContent = `⌖ ${activeSpec.name}`;
    this.root.querySelector<HTMLButtonElement>('.btn-chart-reset')!.title = tr('Vue d’ensemble (1×)', 'Overview (1×)');
    this.root.querySelector<HTMLButtonElement>('.btn-close-chart')!.textContent = tr('Fermer (N)', 'Close (N)');
    this.root.querySelector<HTMLButtonElement>('.btn-start-out')!.title = tr('Dézoomer la carte (−)', 'Zoom out map (−)');
    this.root.querySelector<HTMLButtonElement>('.btn-start-in')!.title = tr('Zoomer la carte (+)', 'Zoom in map (+)');
    this.root.querySelector<HTMLButtonElement>('.btn-start-reset')!.title = tr('Réinitialiser le zoom (1×)', 'Reset zoom (1×)');
    this.updateChartMoveButton();

    const legendItems = [
      `▲ ${activeSpec.name}`,
      tr('■ Port / Ponton', '■ Harbour / Pontoon'),
      tr('● Mouillage', '● Anchorage'),
      tr('★ Phare / Amer', '★ Lighthouse / Beacon'),
      tr('✕ Bouée / Cap', '✕ Buoy / Headland'),
    ];
    this.root.querySelector('.chart-legend')!.replaceChildren(
      ...legendItems.map((txt) => {
        const s = document.createElement('span');
        s.textContent = txt;
        return s;
      })
    );

    // Welcome screen
    this.refreshBoatChoices();

    const fastnetBtn = this.root.querySelector<HTMLButtonElement>('.map-choice[data-map="fastnet"]')!;
    const fStrong = document.createElement('strong');
    fStrong.textContent = tr('Irlande · Fastnet', 'Ireland · Fastnet');
    const fSmall = document.createElement('small');
    fSmall.textContent = 'Fastnet Rock (54 m), Cape Clear, Mizen Head & Baltimore';
    fastnetBtn.replaceChildren(fStrong, fSmall);

    const kerreraBtn = this.root.querySelector<HTMLButtonElement>('.map-choice[data-map="kerrera"]')!;
    const kStrong = document.createElement('strong');
    kStrong.textContent = tr('Écosse · Firth of Clyde', 'Scotland · Firth of Clyde');
    const kSmall = document.createElement('small');
    kSmall.textContent = tr('Fairlie (Fife), Largs, Bute, Kyles, Tarbert & Arran', 'Fairlie (Fife), Largs, Bute, Kyles, Tarbert & Arran');
    kerreraBtn.replaceChildren(kStrong, kSmall);

    const stbarthBtn = this.root.querySelector<HTMLButtonElement>('.map-choice[data-map="stbarth"]')!;
    const sbStrong = document.createElement('strong');
    sbStrong.textContent = tr('Caraïbes · St-Barth', 'Caribbean · St. Barts');
    const sbSmall = document.createElement('small');
    sbSmall.textContent = tr('Gustavia, aéroport TFFJ, Colombier & St-Martin', 'Gustavia, TFFJ Airport, Colombier & St. Martin');
    stbarthBtn.replaceChildren(sbStrong, sbSmall);

    const solentBtn = this.root.querySelector<HTMLButtonElement>('.map-choice[data-map="solent"]')!;
    const solHead = document.createElement('span');
    solHead.className = 'map-choice-head';
    const solStrong = document.createElement('strong');
    solStrong.textContent = tr('Angleterre · Solent', 'England · Solent');
    const solBadge = document.createElement('span');
    solBadge.className = 'map-regatta-pill';
    solBadge.textContent = tr('🏁 RÉGATE', '🏁 REGATTA');
    solHead.append(solStrong, solBadge);
    const solSmall = document.createElement('small');
    solSmall.textContent = tr('Cowes, Portsmouth, Forts & Parcours de régate', 'Cowes, Portsmouth, Sea Forts & Race Courses');
    solentBtn.replaceChildren(solHead, solSmall);

    // Regatta labels
    this.btnRegattaEl.textContent = tr('🏁 Régate', '🏁 Regatta');
    this.btnRegattaEl.title = tr('Mode Régate du Solent', 'Solent Regatta Mode');
    this.root.querySelector('.lbl-reg-panel-title')!.textContent = tr('🏁 RÉGATES DU SOLENT', '🏁 SOLENT REGATTAS');
    this.root.querySelector('.lbl-reg-course')!.textContent = tr('Parcours', 'Course');
    this.root.querySelector<HTMLButtonElement>('.reg-pill[data-course="banane"]')!.textContent = tr('Banane (Vent)', 'Windward/Leeward');
    this.root.querySelector<HTMLButtonElement>('.reg-pill[data-course="triangle"]')!.textContent = tr('Triangle', 'Triangle');
    this.root.querySelector<HTMLButtonElement>('.reg-pill[data-course="forts"]')!.textContent = tr('Tour des Forts', 'Solent Forts');
    this.root.querySelector('.lbl-reg-length')!.textContent = tr('Format', 'Length');
    this.root.querySelector<HTMLButtonElement>('.reg-pill[data-len="short"]')!.textContent = tr('Court (~7 min)', 'Short (~7 min)');
    this.root.querySelector<HTMLButtonElement>('.reg-pill[data-len="long"]')!.textContent = tr('Long (~18 min)', 'Long (~18 min)');
    this.root.querySelector('.lbl-reg-startmode')!.textContent = tr('Départ', 'Start Mode');
    this.root.querySelector<HTMLButtonElement>('.reg-pill[data-startmode="free"]')!.textContent = tr('Départ libre', 'Free Start');
    this.root.querySelector<HTMLButtonElement>('.reg-pill[data-startmode="countdown"]')!.textContent = tr('Compte à rebours 30s', '30s Countdown');
    this.btnRegLaunch.textContent = this.lastRegattaSnap?.active
      ? tr('↻ Relancer', '↻ Restart Race')
      : tr('🏁 Lancer la régate', '🏁 Start Regatta');
    this.btnRegGoStart.textContent = tr('⛵ Aller au départ', '⛵ Go to Start');
    this.btnRegLabels.textContent =
      this.lastRegattaSnap?.showLongRangeLabels !== false
        ? tr('🏷 Repères 3D : ON', '🏷 3D Markers: ON')
        : tr('🏷 Repères 3D : OFF', '🏷 3D Markers: OFF');
    this.btnRegStop.textContent = tr('✕ Arrêter', '✕ End Race');
    this.root.querySelector('.lbl-reg-mini-title')!.textContent = tr('🗺 PARCOURS', '🗺 COURSE MAP');
    this.root.querySelector('.reg-mini-legend')!.textContent = tr(
      'Blanc : validé · Gris : à faire · ▲ Vous',
      'White: done · Grey: next · ▲ You'
    );
    this.btnRegMiniToggle.title = tr('Replier / afficher la mini-carte', 'Collapse / expand mini-map');

    const btnWcControls = this.welcomeEl.querySelector<HTMLButtonElement>('.btn-wc-controls');
    if (btnWcControls) btnWcControls.textContent = tr('⌨ Commandes', '⌨ Controls');
    const langNow = getLang();
    this.btnWcTutorial.textContent =
      langNow === 'fr' ? '▶ Tutoriel' : langNow === 'es' ? '▶ Tutorial' : '▶ Tutorial';
    this.btnTutorialHud.title =
      langNow === 'fr' ? 'Tutoriel illustré' : langNow === 'es' ? 'Tutorial ilustrado' : 'Illustrated Tutorial';
    this.tutorialModal.refreshLang();
    this.gamepadModal.refreshLang();
    this.btnGamepadHud.title = tr('Contrôles Manette', 'Controller Controls');
    const btnWcGp = this.welcomeEl.querySelector<HTMLButtonElement>('.btn-wc-gamepad');
    if (btnWcGp) btnWcGp.textContent = tr('🎮 Manette', '🎮 Controller');
    const btnWcSettings = this.welcomeEl.querySelector<HTMLButtonElement>('.btn-wc-settings');
    if (btnWcSettings) btnWcSettings.textContent = tr('⚙ Réglages', '⚙ Settings');
    const btnWcHint = this.welcomeEl.querySelector<HTMLButtonElement>('.btn-wc-controls-hint');
    if (btnWcHint) btnWcHint.textContent = tr('⌨ Aide clavier & souris', '⌨ Keyboard & mouse guide');
    const lblCtrlTitle = this.welcomeEl.querySelector('.lbl-wc-controls-title');
    if (lblCtrlTitle) lblCtrlTitle.textContent = tr('⌨ COMMANDES CLAVIER & SOURIS', '⌨ KEYBOARD & MOUSE CONTROLS');
    const lblCtrlSub = this.welcomeEl.querySelector('.lbl-wc-controls-sub');
    if (lblCtrlSub) {
      lblCtrlSub.textContent = tr(
        'Toutes les manœuvres se pilotent au clavier et à la souris pour garder les yeux sur les voiles et le plan d’eau.',
        'All helm, sail trim, and camera actions use quick keyboard and mouse controls.'
      );
    }
    const lblSetTitle = this.welcomeEl.querySelector('.lbl-wc-settings-title');
    if (lblSetTitle) lblSetTitle.textContent = tr('⚙ RÉGLAGES DE NAVIGATION', '⚙ SAILING SETTINGS');

    const tabFastnet = this.welcomeEl.querySelector<HTMLButtonElement>('.wc-class-tab[data-class="fastnet"]');
    if (tabFastnet) tabFastnet.textContent = tr('Cotres Auriques (2)', 'Classic Cutters (2)');
    const tabSchooners = this.welcomeEl.querySelector<HTMLButtonElement>('.wc-class-tab[data-class="schooners"]');
    if (tabSchooners) tabSchooners.textContent = tr('Goélettes · 2 mâts (3)', 'Schooners · 2 Masts (3)');
    const tabFife = this.welcomeEl.querySelector<HTMLButtonElement>('.wc-class-tab[data-class="fife"]');
    if (tabFife) tabFife.textContent = tr('⚡ Classe Fife · 15m JI (3)', '⚡ Fife 15m JI Class (3)');
    const tabDivers = this.welcomeEl.querySelector<HTMLButtonElement>('.wc-class-tab[data-class="divers"]');
    if (tabDivers) tabDivers.textContent = tr('⚓ Divers · Tall Ships (3)', '⚓ Misc · Tall Ships (3)');

    const ctrlGrid = this.welcomeEl.querySelector('.wc-ctrl-grid');
    if (ctrlGrid) {
      const sections: Array<{
        title: string;
        rows: Array<{ keys: string[]; desc: string }>;
      }> = [
        {
          title: tr('Barre & Cap', 'Helm & Steering'),
          rows: [
            { keys: [tr('Souris G / D', 'Mouse L / R')], desc: tr('Barrer sur toute la course', 'Full helm travel') },
            { keys: ['C'], desc: tr('Centrer la barre / le safran', 'Center tiller / wheel') },
            { keys: ['P'], desc: tr('Activer / couper le pilote auto', 'Toggle heading autopilot') },
            { keys: [tr('Espace', 'Space')], desc: tr('Mettre en pause (météo active)', 'Pause (weather stays live)') },
          ],
        },
        {
          title: tr('Voiles & Réglages', 'Sails & Trim'),
          rows: [
            { keys: ['↑', '↓'], desc: tr('Hisser / affaler / prendre un ris', 'Hoist / lower / reef sails') },
            { keys: ['←', '→'], desc: tr('Border / choquer les écoutes', 'Sheet in / ease sails') },
            { keys: ['S'], desc: tr('Spinnaker / Voile carrée & tangon', 'Spinnaker / Square sail & pole') },
          ],
        },
        {
          title: tr('Caméra & Carte', 'Camera & Chart'),
          rows: [
            { keys: ['O'], desc: tr('Basculer Vue Barre / Drone', 'Switch Helm / Overlook view') },
            { keys: [tr('Clic + Glisser', 'Click + Drag')], desc: tr('Regarder librement autour', 'Look freely around the deck') },
            { keys: [tr('Molette', 'Wheel'), 'Z'], desc: tr('Zoomer / dézoomer', 'Zoom in / out') },
            { keys: ['N'], desc: tr('Ouvrir la carte marine', 'Open nautical chart') },
          ],
        },
        {
          title: tr('Mouillage, Moteur & Menu', 'Anchor, Engine & Menu'),
          rows: [
            { keys: ['A', 'Ctrl+A'], desc: tr('Mouiller / larguer les amarres', 'Drop anchor / cast off') },
            { keys: ['M', 'Shift+M'], desc: tr('Moteur Avant / Marche arrière', 'Engine Forward / Reverse') },
            { keys: [tr('Échap', 'Esc')], desc: tr('Revenir à cet écran d’accueil', 'Return to main menu') },
          ],
        },
      ];

      const secEls: HTMLElement[] = [];
      for (const sec of sections) {
        const card = document.createElement('div');
        card.className = 'wc-ctrl-section';
        const heading = document.createElement('h4');
        heading.textContent = sec.title;
        card.appendChild(heading);

        const list = document.createElement('div');
        list.className = 'wc-ctrl-list';
        for (const row of sec.rows) {
          const item = document.createElement('div');
          item.className = 'wc-ctrl-row';
          const keysWrap = document.createElement('div');
          keysWrap.className = 'wc-ctrl-keys';
          for (const k of row.keys) {
            const kbd = document.createElement('kbd');
            kbd.textContent = k;
            keysWrap.appendChild(kbd);
          }
          const descEl = document.createElement('span');
          descEl.className = 'wc-ctrl-desc';
          descEl.textContent = row.desc;
          item.append(keysWrap, descEl);
          list.appendChild(item);
        }
        card.appendChild(list);
        secEls.push(card);
      }
      ctrlGrid.replaceChildren(...secEls);
    }

    this.root.querySelector('.lbl-steer-title')!.textContent = tr(
      'Sens de la barre à la souris',
      'Mouse Helm Direction'
    );
    const tillerTrue = this.root.querySelector<HTMLButtonElement>('.steer-choice[data-tiller="true"]')!;
    const ttStrong = document.createElement('strong');
    ttStrong.textContent = tr('Barre franche réaliste', 'Realistic Tiller');
    const ttSmall = document.createElement('small');
    ttSmall.textContent = tr(
      'Souris à gauche → barre à gauche → cap à droite',
      'Mouse left → tiller to port → bow turns starboard'
    );
    tillerTrue.replaceChildren(ttStrong, ttSmall);

    const tillerFalse = this.root.querySelector<HTMLButtonElement>('.steer-choice[data-tiller="false"]')!;
    const tfStrong = document.createElement('strong');
    tfStrong.textContent = tr('Souris inversée (intuitive)', 'Intuitive Steering');
    const tfSmall = document.createElement('small');
    tfSmall.textContent = tr('Souris à gauche → vire à gauche', 'Mouse left → bow turns port');
    tillerFalse.replaceChildren(tfStrong, tfSmall);

    this.root.querySelector('.lbl-quality-title')!.textContent = tr(
      'Qualité graphique (LD / Standard / HD)',
      'Graphics Quality (LD / Standard / HD)'
    );
    this.setQuality(this.qualityLevel);

    this.btnStartEl.textContent = this.hasStartedOnce
      ? tr('Reprendre la navigation', 'Resume Sailing')
      : tr('Appareiller', 'Set Sail');
    this.btnApplySpotEl.textContent = tr('Aller au point choisi', 'Sail from Selected Spot');
    this.root.querySelector('.lbl-start-map-title')!.textContent = tr(
      'Lieu de départ (molette zoom · clic eau)',
      'Starting Berth (scroll zoom · click water)'
    );

    this.refreshMapUI(true);
    if (this.lastStateForChart) {
      this.update(this.lastStateForChart, this.lastCamMode, this.lastTrackSample);
    }
  }

  public refreshMapUI(keepExistingSelection = false) {
    const cfg = getActiveMapConfig();

    this.root.querySelectorAll<HTMLButtonElement>('.map-choice').forEach((b) => {
      b.classList.toggle('active', b.dataset.map === cfg.id);
    });

    this.elWelcomeSub.textContent = tr(cfg.subtitle, cfg.subtitleEn);
    this.elChartTitle.textContent =
      cfg.id === 'solent'
        ? tr('CARTE MARINE — ANGLETERRE · LE SOLENT (COWES · PORTSMOUTH · 1:1)', 'NAUTICAL CHART — ENGLAND · THE SOLENT (COWES · PORTSMOUTH · 1:1)')
        : cfg.id === 'stbarth'
          ? tr('CARTE MARINE — ANTILLES · SAINT-BARTHÉLEMY & SAINT-MARTIN (1:1)', 'NAUTICAL CHART — CARIBBEAN · ST. BARTS & ST. MARTIN (1:1)')
          : cfg.id === 'fastnet'
            ? tr('CARTE MARINE — IRLANDE · FASTNET ROCK & WEST CORK (1:1)', 'NAUTICAL CHART — IRELAND · FASTNET ROCK & WEST CORK (1:1)')
            : tr('CARTE MARINE — FIRTH OF CLYDE (FAIRLIE, LARGS & TARBERT)', 'NAUTICAL CHART — FIRTH OF CLYDE (FAIRLIE, LARGS & TARBERT)');
    this.elFastnetBadge.classList.toggle('hidden', cfg.id !== 'fastnet');
    this.btnRegattaEl.classList.toggle('hidden', cfg.id !== 'solent');
    if (cfg.id !== 'solent') {
      this.regattaOpen = false;
      this.regattaPanelEl.classList.add('hidden');
      this.regattaStripEl.classList.add('hidden');
      this.regMiniCardEl.classList.add('hidden');
      this.compassNeedleMark.classList.add('hidden');
    }

    this.root.querySelectorAll<HTMLButtonElement>('.preset-btn').forEach((btn) => {
      const pid = btn.dataset.preset as WeatherPresetId;
      if (PRESET_LABELS[cfg.id][pid]) {
        btn.textContent = tr(PRESET_LABELS[cfg.id][pid].fr, PRESET_LABELS[cfg.id][pid].en);
      }
    });

    const savedMatchesMap = this.savedSession && (this.savedSession.mapId ?? 'kerrera') === cfg.id;
    const locNodes: HTMLButtonElement[] = [];
    if (savedMatchesMap) {
      const savedBtn = document.createElement('button');
      savedBtn.className = 'loc-btn loc-saved';
      savedBtn.dataset.saved = '1';
      savedBtn.textContent = tr('⏮ Reprendre dernière session', '⏮ Resume Last Voyage');
      locNodes.push(savedBtn);
    }
    for (const loc of cfg.startLocations) {
      const btn = document.createElement('button');
      btn.className = 'loc-btn';
      btn.dataset.locId = loc.id;
      btn.textContent = tr(loc.shortLabel, loc.shortLabelEn);
      locNodes.push(btn);
    }
    this.elLocBtnList.replaceChildren(...locNodes);

    this.elLocBtnList.querySelectorAll<HTMLButtonElement>('.loc-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (btn.dataset.saved === '1' && this.savedSession) {
          this.selection = { kind: 'saved', session: this.savedSession };
          if (this.startZoom > 1.01) {
            [this.startCenterX, this.startCenterZ] = this.clampViewCenter(this.startZoom, this.savedSession.x, this.savedSession.z);
          }
        } else {
          const loc = getActiveMapConfig().startLocations.find((l) => l.id === btn.dataset.locId);
          if (loc) {
            this.selection = { kind: 'location', location: loc };
            if (this.startZoom > 1.01) {
              [this.startCenterX, this.startCenterZ] = this.clampViewCenter(this.startZoom, loc.x, loc.z);
            }
          }
        }
        this.syncStartSelectionUI();
      });
    });

    if (!keepExistingSelection) {
      const def = cfg.startLocations.find((l) => l.id === cfg.defaultStartId) ?? cfg.startLocations[0];
      this.selection = { kind: 'location', location: def };
      this.track.length = 0;
    }

    this.chartBaseCanvas = null;
    this.startZoom = 1;
    this.startCenterX = 0;
    this.startCenterZ = 0;
    this.startHoverWorld = null;
    this.chartZoom = 1;
    this.chartCenterX = 0;
    this.chartCenterZ = 0;
    this.chartHoverWorld = null;
    this.chartPendingTarget = null;
    this.chartStatusWarning = null;
    this.updateChartMoveButton();

    this.syncStartSelectionUI();
  }

  private syncStartSelectionUI() {
    this.elLocBtnList.querySelectorAll<HTMLButtonElement>('.loc-btn').forEach((btn) => {
      const isSaved = btn.dataset.saved === '1';
      const locId = btn.dataset.locId;
      const active =
        (this.selection.kind === 'saved' && isSaved) ||
        (this.selection.kind === 'location' && locId === this.selection.location.id);
      btn.classList.toggle('active', active);
    });

    if (this.selection.kind === 'saved') {
      const st = this.selection.session.anchorState;
      const lbl =
        st === 'MOORED'
          ? tr('Amarré au ponton', 'Moored at pontoon')
          : st === 'ANCHORED'
            ? tr('À l’ancre', 'At anchor')
            : tr('En mer', 'Underway');
      this.elStartSpotSubtitle.textContent = tr(`Dernière session (${lbl})`, `Last voyage (${lbl})`);
    } else if (this.selection.kind === 'location') {
      this.elStartSpotSubtitle.textContent = tr(this.selection.location.subtitle, this.selection.location.subtitleEn);
    } else if (this.selection.kind === 'custom') {
      const depth = Math.max(0, -getTerrainHeight(this.selection.x, this.selection.z));
      this.elStartSpotSubtitle.textContent = tr(
        `Point libre sur la carte (${depth.toFixed(1)} m)`,
        `Custom chart spot (${depth.toFixed(1)} m depth)`
      );
    }
    this.drawStartMap();
  }

  private bindEvents() {
    this.elLangBtn.addEventListener('click', () => {
      const cur = getLang();
      setLang(cur === 'en' ? 'fr' : cur === 'fr' ? 'es' : 'en');
    });

    this.root.querySelectorAll<HTMLButtonElement>('.welcome-lang-switch button').forEach((btn) => {
      btn.addEventListener('click', () => {
        const next = btn.dataset.lang;
        if (next === 'en' || next === 'fr' || next === 'es') {
          setLang(next);
        }
      });
    });

    this.root.querySelectorAll<HTMLButtonElement>('.map-choice').forEach((btn) => {
      btn.addEventListener('click', async () => {
        if (this.multiGuestLocked) return;
        const nextMap = btn.dataset.map as MapId;
        if (!nextMap || nextMap === getActiveMapConfig().id) return;
        const buttons = this.root.querySelectorAll<HTMLButtonElement>('.map-choice');
        buttons.forEach((b) => (b.disabled = true));
        this.elStartSpotSubtitle.textContent = tr('Chargement de la carte…', 'Loading chart & terrain…');
        try {
          await this.cb.onSelectMap(nextMap);
          this.hasStartedOnce = false;
          this.btnStartEl.textContent = tr('Appareiller', 'Set Sail');
          this.btnApplySpotEl.classList.add('hidden');
          this.refreshMapUI(false);
        } finally {
          if (!this.multiGuestLocked) {
            buttons.forEach((b) => (b.disabled = false));
          }
        }
      });
    });

    this.btnStartEl.addEventListener('click', () => {
      this.setWelcomeOpen(false);
      const sel = this.hasStartedOnce ? ({ kind: 'resume_current' } as StartSelection) : this.selection;
      this.hasStartedOnce = true;
      this.btnStartEl.textContent = tr('Reprendre la navigation', 'Resume Sailing');
      this.btnApplySpotEl.classList.remove('hidden');
      this.cb.onLaunch(sel);
    });

    this.btnApplySpotEl.addEventListener('click', () => {
      this.setWelcomeOpen(false);
      this.track.length = 0;
      this.cb.onLaunch(this.selection);
    });

    // Welcome Cinematic: Class tabs & Controls/Settings popovers
    const ctrlPop = this.welcomeEl.querySelector<HTMLElement>('.wc-controls-popover');
    const setPop = this.welcomeEl.querySelector<HTMLElement>('.wc-settings-popover');
    const btnCtrl = this.welcomeEl.querySelector<HTMLButtonElement>('.btn-wc-controls');
    const btnCtrlHint = this.welcomeEl.querySelector<HTMLButtonElement>('.btn-wc-controls-hint');
    const btnSet = this.welcomeEl.querySelector<HTMLButtonElement>('.btn-wc-settings');

    const toggleWelcomePopover = (which: 'controls' | 'settings' | 'none') => {
      const openCtrl = which === 'controls' && Boolean(ctrlPop?.classList.contains('hidden'));
      const openSet = which === 'settings' && Boolean(setPop?.classList.contains('hidden'));
      ctrlPop?.classList.toggle('hidden', !openCtrl);
      setPop?.classList.toggle('hidden', !openSet);
      btnCtrl?.classList.toggle('active', openCtrl);
      btnCtrl?.setAttribute('aria-expanded', String(openCtrl));
      btnSet?.classList.toggle('active', openSet);
      btnSet?.setAttribute('aria-expanded', String(openSet));
    };

    btnCtrl?.addEventListener('click', (e) => {
      e.stopPropagation();
      toggleWelcomePopover('controls');
    });
    btnCtrlHint?.addEventListener('click', (e) => {
      e.stopPropagation();
      toggleWelcomePopover('controls');
    });
    btnSet?.addEventListener('click', (e) => {
      e.stopPropagation();
      toggleWelcomePopover('settings');
    });
    this.welcomeEl.querySelector('.btn-wc-close-controls')?.addEventListener('click', () => toggleWelcomePopover('none'));
    this.welcomeEl.querySelector('.btn-wc-close-settings')?.addEventListener('click', () => toggleWelcomePopover('none'));

    this.welcomeEl.addEventListener('click', (e) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (ctrlPop && !ctrlPop.classList.contains('hidden') && !ctrlPop.contains(target) && !btnCtrl?.contains(target) && !btnCtrlHint?.contains(target)) {
        toggleWelcomePopover('none');
      }
      if (setPop && !setPop.classList.contains('hidden') && !setPop.contains(target) && !btnSet?.contains(target)) {
        toggleWelcomePopover('none');
      }
    });

    this.welcomeEl.querySelectorAll<HTMLButtonElement>('.wc-class-tab').forEach((tab) => {
      tab.addEventListener('click', () => {
        const cls = tab.dataset.class as 'fastnet' | 'schooners' | 'fife' | 'divers' | undefined;
        if (!cls) return;
        this.setWelcomeClassTab(cls);
        const firstBoat: BoatId =
          cls === 'schooners'
            ? 'la-goleta'
            : cls === 'fife'
              ? 'tuiga'
              : cls === 'divers'
                ? 'duyfken'
                : 'tally-ho';
        if (this.boatIdToWelcomeClass(this.selectedBoatId) !== cls) {
          void this.selectBoatFromUI(firstBoat);
        }
      });
    });

    this.welcomeEl.querySelectorAll<HTMLButtonElement>('.wc-info-tab').forEach((tab) => {
      tab.addEventListener('click', () => {
        const which = tab.dataset.infoTab as 'specs' | 'keys' | undefined;
        if (!which) return;
        this.welcomeEl.querySelectorAll<HTMLButtonElement>('.wc-info-tab').forEach((b) => {
          const act = b.dataset.infoTab === which;
          b.classList.toggle('active', act);
          b.setAttribute('aria-selected', String(act));
        });
        this.welcomeEl.querySelector('.wc-info-pane-specs')?.classList.toggle('hidden', which !== 'specs');
        this.welcomeEl.querySelector('.wc-info-pane-keys')?.classList.toggle('hidden', which !== 'keys');
      });
    });

    const startHitTest = (clientX: number, clientY: number) => {
      const cfg = getActiveMapConfig();
      const half = cfg.worldHalfSize;
      const fullSpan = half * 2;
      const viewSpan = fullSpan / this.startZoom;
      const viewMinX = this.startCenterX - viewSpan * 0.5;
      const viewMinZ = this.startCenterZ - viewSpan * 0.5;
      const rect = this.startMapCanvas.getBoundingClientRect();
      const nx = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
      const nz = Math.max(0, Math.min(1, (clientY - rect.top) / Math.max(1, rect.height)));
      const cx = nx * this.startMapCanvas.width;
      const cy = nz * this.startMapCanvas.height;
      const wx = viewMinX + nx * viewSpan;
      const wz = viewMinZ + nz * viewSpan;

      const toPx = (x: number, z: number): [number, number] => [
        ((x - viewMinX) / viewSpan) * this.startMapCanvas.width,
        ((z - viewMinZ) / viewSpan) * this.startMapCanvas.height,
      ];

      if (this.savedSession && (this.savedSession.mapId ?? 'kerrera') === cfg.id) {
        const [sx, sy] = toPx(this.savedSession.x, this.savedSession.z);
        if (Math.hypot(cx - sx, cy - sy) <= 18) {
          return { pinId: 'saved' as string | null, wx, wz };
        }
      }

      for (const loc of cfg.startLocations) {
        const [px, py] = toPx(loc.x, loc.z);
        const onCircle = Math.hypot(cx - px, cy - py) <= 18;
        const onLabel = cx >= px - 80 && cx <= px + 95 && Math.abs(cy - py) <= 13;
        if (onCircle || (onLabel && Math.hypot(cx - px, cy - py) <= 72)) {
          return { pinId: loc.id as string | null, wx, wz };
        }
      }

      return { pinId: null as string | null, wx, wz };
    };

    const zoomStartAt = (nextZoom: number, normX = 0.5, normY = 0.5) => {
      [this.startZoom, this.startCenterX, this.startCenterZ] = this.zoomViewAt(
        this.startZoom,
        this.startCenterX,
        this.startCenterZ,
        nextZoom,
        normX,
        normY
      );
      this.drawStartMap();
    };

    this.root.querySelector('.btn-start-in')!.addEventListener('click', () => zoomStartAt(this.startZoom * 1.5));
    this.root.querySelector('.btn-start-out')!.addEventListener('click', () => zoomStartAt(this.startZoom / 1.5));
    this.root.querySelector('.btn-start-reset')!.addEventListener('click', () => {
      this.startZoom = 1;
      this.startCenterX = 0;
      this.startCenterZ = 0;
      this.drawStartMap();
    });

    this.startMapCanvas.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        e.stopPropagation();
        const rect = this.startMapCanvas.getBoundingClientRect();
        const nx = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
        const ny = Math.max(0, Math.min(1, (e.clientY - rect.top) / Math.max(1, rect.height)));
        const factor = e.deltaY < 0 ? 1.28 : 1 / 1.28;
        zoomStartAt(this.startZoom * factor, nx, ny);
      },
      { passive: false }
    );

    this.startMapCanvas.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return;
      this.startDragging = true;
      this.startDragMoved = false;
      this.startDragStartX = e.clientX;
      this.startDragStartY = e.clientY;
      this.startDragLastX = e.clientX;
      this.startDragLastY = e.clientY;
    });

    window.addEventListener('mousemove', (e) => {
      if (!this.welcomeOpen) return;
      if (this.startDragging) {
        const dxTotal = e.clientX - this.startDragStartX;
        const dyTotal = e.clientY - this.startDragStartY;
        if (!this.startDragMoved && Math.hypot(dxTotal, dyTotal) >= 5) {
          this.startDragMoved = true;
          this.startMapCanvas.classList.add('dragging');
        }
        if (this.startDragMoved) {
          const rect = this.startMapCanvas.getBoundingClientRect();
          const cfg = getActiveMapConfig();
          const viewSpan = (cfg.worldHalfSize * 2) / this.startZoom;
          const dx = e.clientX - this.startDragLastX;
          const dy = e.clientY - this.startDragLastY;
          this.startDragLastX = e.clientX;
          this.startDragLastY = e.clientY;
          [this.startCenterX, this.startCenterZ] = this.clampViewCenter(
            this.startZoom,
            this.startCenterX - (dx / Math.max(1, rect.width)) * viewSpan,
            this.startCenterZ - (dy / Math.max(1, rect.height)) * viewSpan
          );
          this.drawStartMap();
        }
      } else if (e.target === this.startMapCanvas) {
        const hit = startHitTest(e.clientX, e.clientY);
        this.startHoverWorld = { x: hit.wx, z: hit.wz };
        if (hit.pinId) {
          this.startMapCanvas.style.cursor = 'pointer';
        } else {
          const elev = getTerrainHeight(hit.wx, hit.wz);
          this.startMapCanvas.style.cursor = elev > -2.8 ? 'not-allowed' : 'crosshair';
          this.elStartSpotSubtitle.textContent =
            elev > -2.8
              ? tr(`Terre / haut-fond (+${Math.max(0, elev).toFixed(0)} m)`, `Land / shoal (+${Math.max(0, elev).toFixed(0)} m)`)
              : tr(`Sonde ${(-elev).toFixed(1)} m · Cliquer pour partir ici`, `Depth ${(-elev).toFixed(1)} m · Click to start here`);
        }
        this.hoveredPinId = hit.pinId;
        this.drawStartMap();
      }
    });

    const selectStartPoint = (clientX: number, clientY: number) => {
      const cfg = getActiveMapConfig();
      const hit = startHitTest(clientX, clientY);
      if (hit.pinId === 'saved' && this.savedSession && (this.savedSession.mapId ?? 'kerrera') === cfg.id) {
        this.selection = { kind: 'saved', session: this.savedSession };
        this.syncStartSelectionUI();
        return;
      }
      if (hit.pinId) {
        const loc = cfg.startLocations.find((l) => l.id === hit.pinId);
        if (loc) {
          this.selection = { kind: 'location', location: loc };
          this.syncStartSelectionUI();
          return;
        }
      }
      const elev = getTerrainHeight(hit.wx, hit.wz);
      if (elev > -2.8) {
        this.elStartSpotSubtitle.textContent = tr(
          '⚠ Trop peu profond ici — pointez un lieu ou touchez l’eau !',
          '⚠ Too shallow here — tap a mark or deeper water!'
        );
        return;
      }
      this.selection = { kind: 'custom', x: hit.wx, z: hit.wz };
      this.syncStartSelectionUI();
    };

    window.addEventListener('mouseup', (e) => {
      if (!this.startDragging) return;
      const wasMoved = this.startDragMoved;
      this.startDragging = false;
      this.startDragMoved = false;
      this.startMapCanvas.classList.remove('dragging');
      if (wasMoved || e.target !== this.startMapCanvas) return;
      selectStartPoint(e.clientX, e.clientY);
    });

    this.startMapCanvas.addEventListener('mouseleave', () => {
      this.startMapCanvas.style.cursor = 'crosshair';
      this.startHoverWorld = null;
      this.hoveredPinId = null;
      this.syncStartSelectionUI();
    });

    const attachMapTouch = (
      canvas: HTMLCanvasElement,
      getView: () => { zoom: number; cx: number; cz: number },
      setCenter: (cx: number, cz: number) => void,
      zoomAt: (nextZoom: number, nx: number, ny: number) => void,
      onTap: (clientX: number, clientY: number, isDoubleTap: boolean) => void
    ) => {
      let mode: 'none' | 'pan' | 'pinch' = 'none';
      let startX = 0;
      let startY = 0;
      let lastX = 0;
      let lastY = 0;
      let moved = false;
      let lastDist = 0;
      let lastTapTime = 0;

      canvas.addEventListener(
        'touchstart',
        (e) => {
          e.preventDefault();
          if (e.touches.length === 1) {
            mode = 'pan';
            moved = false;
            startX = lastX = e.touches[0].clientX;
            startY = lastY = e.touches[0].clientY;
          } else if (e.touches.length >= 2) {
            mode = 'pinch';
            moved = true;
            lastDist = Math.hypot(
              e.touches[1].clientX - e.touches[0].clientX,
              e.touches[1].clientY - e.touches[0].clientY
            );
          }
        },
        { passive: false }
      );

      canvas.addEventListener(
        'touchmove',
        (e) => {
          e.preventDefault();
          const rect = canvas.getBoundingClientRect();
          if (mode === 'pan' && e.touches.length === 1) {
            const t = e.touches[0];
            if (!moved && Math.hypot(t.clientX - startX, t.clientY - startY) >= 8) {
              moved = true;
            }
            if (moved) {
              const { zoom, cx, cz } = getView();
              const viewSpan = (getActiveMapConfig().worldHalfSize * 2) / zoom;
              const dx = t.clientX - lastX;
              const dy = t.clientY - lastY;
              lastX = t.clientX;
              lastY = t.clientY;
              const [ncx, ncz] = this.clampViewCenter(
                zoom,
                cx - (dx / Math.max(1, rect.width)) * viewSpan,
                cz - (dy / Math.max(1, rect.height)) * viewSpan
              );
              setCenter(ncx, ncz);
            }
          } else if (e.touches.length >= 2) {
            const d = Math.hypot(
              e.touches[1].clientX - e.touches[0].clientX,
              e.touches[1].clientY - e.touches[0].clientY
            );
            if (mode === 'pinch' && lastDist > 8) {
              const midX = (e.touches[0].clientX + e.touches[1].clientX) * 0.5;
              const midY = (e.touches[0].clientY + e.touches[1].clientY) * 0.5;
              const nx = Math.max(0, Math.min(1, (midX - rect.left) / Math.max(1, rect.width)));
              const ny = Math.max(0, Math.min(1, (midY - rect.top) / Math.max(1, rect.height)));
              zoomAt(getView().zoom * (d / lastDist), nx, ny);
            }
            mode = 'pinch';
            lastDist = d;
          }
        },
        { passive: false }
      );

      canvas.addEventListener(
        'touchend',
        (e) => {
          e.preventDefault();
          if (e.touches.length === 0) {
            if (mode === 'pan' && !moved && e.changedTouches.length > 0) {
              const t = e.changedTouches[0];
              const now = performance.now();
              const isDbl = now - lastTapTime < 320;
              lastTapTime = isDbl ? 0 : now;
              onTap(t.clientX, t.clientY, isDbl);
            }
            mode = 'none';
            lastDist = 0;
          } else if (e.touches.length === 1) {
            mode = 'pan';
            moved = true;
            lastX = e.touches[0].clientX;
            lastY = e.touches[0].clientY;
          }
        },
        { passive: false }
      );
    };

    attachMapTouch(
      this.startMapCanvas,
      () => ({ zoom: this.startZoom, cx: this.startCenterX, cz: this.startCenterZ }),
      (cx, cz) => {
        this.startCenterX = cx;
        this.startCenterZ = cz;
        this.drawStartMap();
      },
      zoomStartAt,
      (cx, cy) => selectStartPoint(cx, cy)
    );

    this.root.querySelector('.btn-help')!.addEventListener('click', () => {
      this.openMenu();
      this.cb.onOpenMenu();
    });
    this.btnFullscreenEl.addEventListener('click', () => this.cb.onToggleFullscreen());
    this.btnHudHideEl.addEventListener('click', () => this.toggleHud());
    this.btnHudRestoreEl.addEventListener('click', () => this.toggleHud());
    this.btnInstallAppEl.addEventListener('click', () => this.cb.onInstallApp());

    this.btnPauseEl.addEventListener('click', () => {
      const paused = this.cb.onTogglePause();
      this.setPaused(paused);
    });

    this.root.querySelector('.btn-cam')!.addEventListener('click', () => this.cb.onToggleCamera());
    this.root.querySelector('.btn-chart')!.addEventListener('click', () => this.toggleChart());
    this.root.querySelector('.btn-close-chart')!.addEventListener('click', () => this.toggleChart(false));
    this.btnChartMove.addEventListener('click', () => {
      if (this.chartPendingTarget) {
        this.commitChartReposition(this.chartPendingTarget);
      }
    });

    const redrawChartNow = () => {
      if (this.chartOpen && this.lastStateForChart) {
        this.drawNauticalChart(this.lastStateForChart);
      }
    };

    const chartHitTest = (clientX: number, clientY: number) => {
      const cfg = getActiveMapConfig();
      const half = cfg.worldHalfSize;
      const fullSpan = half * 2;
      const viewSpan = fullSpan / this.chartZoom;
      const viewMinX = this.chartCenterX - viewSpan * 0.5;
      const viewMinZ = this.chartCenterZ - viewSpan * 0.5;
      const rect = this.chartCanvas.getBoundingClientRect();
      const nx = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
      const ny = Math.max(0, Math.min(1, (clientY - rect.top) / Math.max(1, rect.height)));
      const cx = nx * this.chartCanvas.width;
      const cy = ny * this.chartCanvas.height;
      const wx = viewMinX + nx * viewSpan;
      const wz = viewMinZ + ny * viewSpan;

      const toPx = (x: number, z: number): [number, number] => [
        ((x - viewMinX) / viewSpan) * this.chartCanvas.width,
        ((z - viewMinZ) / viewSpan) * this.chartCanvas.height,
      ];

      for (const loc of cfg.startLocations) {
        const [px, py] = toPx(loc.x, loc.z);
        if (Math.hypot(cx - px, cy - py) <= 15) {
          return { loc, wx, wz };
        }
      }
      return { loc: null, wx, wz };
    };

    const zoomChartAt = (nextZoom: number, normX = 0.5, normY = 0.5) => {
      [this.chartZoom, this.chartCenterX, this.chartCenterZ] = this.zoomViewAt(
        this.chartZoom,
        this.chartCenterX,
        this.chartCenterZ,
        nextZoom,
        normX,
        normY
      );
      redrawChartNow();
    };

    this.root.querySelector('.btn-chart-in')!.addEventListener('click', () => zoomChartAt(this.chartZoom * 1.45));
    this.root.querySelector('.btn-chart-out')!.addEventListener('click', () => zoomChartAt(this.chartZoom / 1.45));
    this.root.querySelector('.btn-chart-reset')!.addEventListener('click', () => {
      this.chartZoom = 1;
      this.chartCenterX = 0;
      this.chartCenterZ = 0;
      redrawChartNow();
    });
    this.root.querySelector('.btn-chart-center')!.addEventListener('click', () => {
      const cfg = getActiveMapConfig();
      this.chartZoom = cfg.id === 'solent' ? 2.8 : cfg.id === 'stbarth' ? 4.2 : 4.5;
      if (this.lastStateForChart) {
        [this.chartCenterX, this.chartCenterZ] = this.clampViewCenter(
          this.chartZoom,
          this.lastStateForChart.x,
          this.lastStateForChart.z
        );
      }
      redrawChartNow();
    });

    this.chartCanvas.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        e.stopPropagation();
        const rect = this.chartCanvas.getBoundingClientRect();
        const nx = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
        const ny = Math.max(0, Math.min(1, (e.clientY - rect.top) / Math.max(1, rect.height)));
        const factor = e.deltaY < 0 ? 1.28 : 1 / 1.28;
        zoomChartAt(this.chartZoom * factor, nx, ny);
      },
      { passive: false }
    );

    this.chartCanvas.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return;
      this.chartDragging = true;
      this.chartDragMoved = false;
      this.chartDragStartX = e.clientX;
      this.chartDragStartY = e.clientY;
      this.chartDragLastX = e.clientX;
      this.chartDragLastY = e.clientY;
    });

    window.addEventListener('mousemove', (e) => {
      if (!this.chartOpen) return;
      if (this.chartDragging) {
        const dxTotal = e.clientX - this.chartDragStartX;
        const dyTotal = e.clientY - this.chartDragStartY;
        if (!this.chartDragMoved && Math.hypot(dxTotal, dyTotal) >= 5) {
          this.chartDragMoved = true;
          this.chartCanvas.classList.add('dragging');
        }
        if (this.chartDragMoved) {
          const rect = this.chartCanvas.getBoundingClientRect();
          const cfg = getActiveMapConfig();
          const viewSpan = (cfg.worldHalfSize * 2) / this.chartZoom;
          const dx = e.clientX - this.chartDragLastX;
          const dy = e.clientY - this.chartDragLastY;
          this.chartDragLastX = e.clientX;
          this.chartDragLastY = e.clientY;
          [this.chartCenterX, this.chartCenterZ] = this.clampViewCenter(
            this.chartZoom,
            this.chartCenterX - (dx / Math.max(1, rect.width)) * viewSpan,
            this.chartCenterZ - (dy / Math.max(1, rect.height)) * viewSpan
          );
          redrawChartNow();
        }
      } else if (e.target === this.chartCanvas) {
        const hit = chartHitTest(e.clientX, e.clientY);
        this.chartHoverWorld = { x: hit.wx, z: hit.wz };
        this.chartStatusWarning = null;
        if (hit.loc) {
          this.chartCanvas.style.cursor = 'pointer';
        } else {
          const elev = getTerrainHeight(hit.wx, hit.wz);
          this.chartCanvas.style.cursor = elev > -2.8 ? 'not-allowed' : 'crosshair';
        }
        redrawChartNow();
      }
    });

    window.addEventListener('mouseup', (e) => {
      if (!this.chartDragging) return;
      const wasMoved = this.chartDragMoved;
      this.chartDragging = false;
      this.chartDragMoved = false;
      this.chartCanvas.classList.remove('dragging');
      if (wasMoved || e.target !== this.chartCanvas) return;

      const hit = chartHitTest(e.clientX, e.clientY);
      if (hit.loc) {
        this.chartPendingTarget = { kind: 'location', location: hit.loc };
        this.chartStatusWarning = null;
        this.updateChartMoveButton();
        redrawChartNow();
        return;
      }
      const elev = getTerrainHeight(hit.wx, hit.wz);
      if (elev > -2.8) {
        this.chartStatusWarning = tr(
          '⚠ Trop peu profond ici — cliquez en eau navigable (> 2.8 m)',
          '⚠ Too shallow here — click navigable water (> 2.8 m)'
        );
        redrawChartNow();
        return;
      }
      this.chartPendingTarget = { kind: 'custom', x: hit.wx, z: hit.wz };
      this.chartStatusWarning = null;
      this.updateChartMoveButton();
      redrawChartNow();
    });

    this.chartCanvas.addEventListener('dblclick', (e) => {
      const hit = chartHitTest(e.clientX, e.clientY);
      if (hit.loc) {
        this.commitChartReposition({ kind: 'location', location: hit.loc });
        return;
      }
      if (getTerrainHeight(hit.wx, hit.wz) <= -2.8) {
        this.commitChartReposition({ kind: 'custom', x: hit.wx, z: hit.wz });
      }
    });

    this.chartCanvas.addEventListener('mouseleave', () => {
      this.chartHoverWorld = null;
      this.chartCanvas.style.cursor = 'crosshair';
      redrawChartNow();
    });

    attachMapTouch(
      this.chartCanvas,
      () => ({ zoom: this.chartZoom, cx: this.chartCenterX, cz: this.chartCenterZ }),
      (cx, cz) => {
        this.chartCenterX = cx;
        this.chartCenterZ = cz;
        redrawChartNow();
      },
      zoomChartAt,
      (cx, cy, isDbl) => {
        const hit = chartHitTest(cx, cy);
        if (hit.loc) {
          if (isDbl) this.commitChartReposition({ kind: 'location', location: hit.loc });
          else {
            this.chartPendingTarget = { kind: 'location', location: hit.loc };
            this.chartStatusWarning = null;
            this.updateChartMoveButton();
            redrawChartNow();
          }
          return;
        }
        const elev = getTerrainHeight(hit.wx, hit.wz);
        if (elev > -2.8) {
          this.chartStatusWarning = tr(
            '⚠ Trop peu profond ici — touchez en eau navigable (> 2.8 m)',
            '⚠ Too shallow here — tap navigable water (> 2.8 m)'
          );
          redrawChartNow();
          return;
        }
        if (isDbl) {
          this.commitChartReposition({ kind: 'custom', x: hit.wx, z: hit.wz });
        } else {
          this.chartPendingTarget = { kind: 'custom', x: hit.wx, z: hit.wz };
          this.chartStatusWarning = null;
          this.updateChartMoveButton();
          redrawChartNow();
        }
      }
    );

    const touchControlsEl = this.root.querySelector<HTMLElement>('.touch-controls');
    touchControlsEl?.addEventListener('contextmenu', (e) => e.preventDefault());

    const bindHoldBtn = (selector: string, onHold: (active: boolean) => void) => {
      const btn = this.root.querySelector<HTMLButtonElement>(selector)!;
      const startHold = (e: PointerEvent) => {
        e.preventDefault();
        e.stopPropagation();
        try {
          btn.setPointerCapture(e.pointerId);
        } catch {
          // Ignore pointer capture errors
        }
        btn.classList.add('active-pill');
        onHold(true);
      };
      const endHold = (e: Event) => {
        e.preventDefault();
        btn.classList.remove('active-pill');
        onHold(false);
      };
      btn.addEventListener('contextmenu', (e) => e.preventDefault());
      btn.addEventListener('touchstart', (e) => e.preventDefault(), { passive: false });
      btn.addEventListener('pointerdown', startHold);
      btn.addEventListener('pointerup', endHold);
      btn.addEventListener('pointercancel', endHold);
      btn.addEventListener('lostpointercapture', endHold);
    };
    bindHoldBtn('.btn-touch-hoist', (down) => {
      this.touchHoistDir = down ? 1 : 0;
    });
    bindHoldBtn('.btn-touch-lower', (down) => {
      this.touchHoistDir = down ? -1 : 0;
    });
    bindHoldBtn('.btn-touch-sheet-in', (down) => {
      this.touchSheetDir = down ? -1 : 0;
    });
    bindHoldBtn('.btn-touch-sheet-out', (down) => {
      this.touchSheetDir = down ? 1 : 0;
    });

    this.btnTouchAnchor.addEventListener('click', () => this.cb.onToggleAnchorSmart());
    this.btnTouchMotor.addEventListener('click', () => this.cb.onToggleMotor());
    this.btnTouchAp.addEventListener('click', () => this.cb.onToggleAutopilot());
    this.root.querySelector('.btn-touch-center')!.addEventListener('click', () => this.cb.onCenterTiller());
    const handleToggleMute = () => {
      const next = this.cb.onToggleMute();
      this.syncAudioUi(next.volume, next.muted);
    };
    this.elMuteBtn.addEventListener('click', handleToggleMute);
    this.elVolBtn.addEventListener('click', handleToggleMute);
    this.inpVolume.addEventListener('input', () => {
      const v = Math.max(0, Math.min(1, Number(this.inpVolume.value) / 100));
      this.cb.onVolumeChange(v);
      this.syncAudioUi(v, v <= 0.001);
    });

    const collapseBtn = this.root.querySelector('.btn-collapse')!;
    const toggleWeatherBody = () => {
      const collapsed = this.elOptionsBody.classList.toggle('collapsed');
      collapseBtn.textContent = collapsed ? '▸' : '▾';
    };
    collapseBtn.addEventListener('click', toggleWeatherBody);
    this.root.querySelector('.weather-title')!.addEventListener('click', toggleWeatherBody);

    this.elAnchorCell.addEventListener('click', () => this.cb.onToggleAnchorSmart());
    this.elSpiCell.addEventListener('click', () => this.cb.onToggleSpinnaker());
    this.elMotor.addEventListener('click', (e) => {
      e.stopPropagation();
      if (this.motorGearState !== 0) {
        this.cb.onSetMotorGear(0);
        this.motorMenuEl.classList.add('hidden');
      } else {
        this.motorMenuEl.classList.toggle('hidden');
      }
    });
    this.btnMotorFwdEl.addEventListener('click', (e) => {
      e.stopPropagation();
      this.motorMenuEl.classList.add('hidden');
      this.cb.onSetMotorGear(1);
    });
    this.btnMotorRevEl.addEventListener('click', (e) => {
      e.stopPropagation();
      this.motorMenuEl.classList.add('hidden');
      this.cb.onSetMotorGear(-1);
    });
    const onThrottleInput = (inputEl: HTMLInputElement) => {
      const pct = Math.max(15, Math.min(100, Number(inputEl.value) || 75));
      this.motorThrottleInputEl.value = String(pct);
      this.touchMotorThrottleInputEl.value = String(pct);
      this.touchMotorThrottleValEl.textContent = `${pct}%`;
      this.cb.onSetMotorPower(pct / 100);
    };
    this.motorThrottleInputEl.addEventListener('click', (e) => e.stopPropagation());
    this.motorThrottleInputEl.addEventListener('pointerdown', (e) => e.stopPropagation());
    this.motorThrottleInputEl.addEventListener('input', () => onThrottleInput(this.motorThrottleInputEl));
    this.touchMotorThrottleInputEl.addEventListener('click', (e) => e.stopPropagation());
    this.touchMotorThrottleInputEl.addEventListener('pointerdown', (e) => e.stopPropagation());
    this.touchMotorThrottleInputEl.addEventListener('input', () => onThrottleInput(this.touchMotorThrottleInputEl));
    document.addEventListener('click', (e) => {
      if (!this.elMotorCell.contains(e.target as Node)) {
        this.motorMenuEl.classList.add('hidden');
      }
    });
    this.elApBadge.addEventListener('click', () => this.cb.onToggleAutopilot());

    // Regatta UI wiring
    const toggleRegPanel = (force?: boolean) => {
      this.regattaOpen = force !== undefined ? force : !this.regattaOpen;
      this.regattaPanelEl.classList.toggle('hidden', !this.regattaOpen);
      this.btnRegattaEl.classList.toggle('active-pill', this.regattaOpen || Boolean(this.lastRegattaSnap?.active));
    };
    this.btnRegattaEl.addEventListener('click', () => toggleRegPanel());
    this.btnRegClose.addEventListener('click', () => toggleRegPanel(false));
    this.regattaStripEl.addEventListener('click', () => toggleRegPanel());
    this.root.querySelectorAll<HTMLButtonElement>('.reg-pill[data-course]').forEach((b) => {
      b.addEventListener('click', () => {
        if (this.multiGuestLocked) return;
        this.regCourseId = (b.dataset.course as RegattaCourseId) || 'banane';
        this.root.querySelectorAll<HTMLButtonElement>('.reg-pill[data-course]').forEach((x) =>
          x.classList.toggle('active', x.dataset.course === this.regCourseId)
        );
      });
    });
    this.root.querySelectorAll<HTMLButtonElement>('.reg-pill[data-len]').forEach((b) => {
      b.addEventListener('click', () => {
        if (this.multiGuestLocked) return;
        this.regLength = (b.dataset.len as RegattaLength) || 'short';
        this.root.querySelectorAll<HTMLButtonElement>('.reg-pill[data-len]').forEach((x) =>
          x.classList.toggle('active', x.dataset.len === this.regLength)
        );
      });
    });
    this.root.querySelectorAll<HTMLButtonElement>('.reg-pill[data-startmode]').forEach((b) => {
      b.addEventListener('click', () => {
        if (this.multiGuestLocked) return;
        this.regStartMode = (b.dataset.startmode as RegattaStartMode) || 'free';
        this.root.querySelectorAll<HTMLButtonElement>('.reg-pill[data-startmode]').forEach((x) =>
          x.classList.toggle('active', x.dataset.startmode === this.regStartMode)
        );
      });
    });
    this.btnRegLaunch.addEventListener('click', () => {
      if (this.multiGuestLocked) return;
      this.cb.onRegattaLaunch?.(this.regCourseId, this.regLength, this.regStartMode);
    });
    this.btnRegGoStart.addEventListener('click', () => {
      this.cb.onRegattaGoToStart?.();
    });
    this.btnRegLabels.addEventListener('click', () => {
      const next = this.lastRegattaSnap ? !this.lastRegattaSnap.showLongRangeLabels : false;
      this.cb.onRegattaToggleLabels?.(next);
    });
    this.btnRegStop.addEventListener('click', () => {
      if (this.multiGuestLocked) return;
      this.cb.onRegattaStop?.();
    });

    const toggleAwaDrawer = () => {
      this.awaDrawerOpen = !this.awaDrawerOpen;
      this.awaDrawerEl.classList.toggle('hidden', !this.awaDrawerOpen);
      this.btnAwaToggle.textContent = this.awaDrawerOpen ? '▴' : '▾';
      this.btnAwaToggle.classList.toggle('active-pill', this.awaDrawerOpen);
    };
    this.btnAwaToggle.addEventListener('click', (e) => {
      e.stopPropagation();
      toggleAwaDrawer();
    });
    this.root.querySelector('.compass-rose')!.addEventListener('click', (e) => {
      e.stopPropagation();
      toggleAwaDrawer();
    });
    this.root.querySelector('.btn-awa-close')!.addEventListener('click', (e) => {
      e.stopPropagation();
      toggleAwaDrawer();
    });

    const toggleMiniMap = () => {
      this.regMiniCollapsed = !this.regMiniCollapsed;
      this.regMiniBodyEl.classList.toggle('collapsed', this.regMiniCollapsed);
      this.btnRegMiniToggle.textContent = this.regMiniCollapsed ? '▸' : '▾';
    };
    this.root.querySelector('.reg-mini-head')!.addEventListener('click', (e) => {
      e.stopPropagation();
      toggleMiniMap();
    });

    const spdInput = this.root.querySelector<HTMLInputElement>('.inp-wind-spd')!;
    const timeInput = this.root.querySelector<HTMLInputElement>('.inp-time-of-day')!;
    const cloudsInput = this.root.querySelector<HTMLInputElement>('.inp-clouds')!;
    const gustsChk = this.root.querySelector<HTMLInputElement>('.chk-gusts')!;
    const tillerChk = this.root.querySelector<HTMLInputElement>('.chk-tiller')!;

    if (this.savedSession) {
      spdInput.value = String(this.savedSession.baseWindSpeedKts);
      this.windDirDeg = this.savedSession.baseWindDirDeg;
      this.elWindSpdReadout.textContent = `${this.savedSession.baseWindSpeedKts} ${tr('nds', 'kts')}`;
      if (typeof this.savedSession.timeOfDayHours === 'number') {
        timeInput.value = String(this.savedSession.timeOfDayHours);
        this.elTimeDayReadout.textContent = formatTimeWithPeriod(this.savedSession.timeOfDayHours);
      }
      if (typeof this.savedSession.cloudCover === 'number') {
        const pct = Math.round(this.savedSession.cloudCover * 100);
        cloudsInput.value = String(pct);
        this.elCloudsReadout.textContent = `${pct}%`;
      }
    }
    this.elWindRoseVal.textContent = `${Math.round(this.windDirDeg).toString().padStart(3, '0')}° · ${formatWindCardinal(this.windDirDeg)}`;

    const emitWind = () => {
      const spd = Number(spdInput.value);
      const dir = Math.round(this.windDirDeg);
      const gust = gustsChk.checked ? 0.2 : 0.0;
      this.elWindSpdReadout.textContent = `${spd} ${tr('nds', 'kts')}`;
      this.elWindRoseVal.textContent = `${dir.toString().padStart(3, '0')}° · ${formatWindCardinal(dir)}`;
      this.cb.onWindChange(spd, dir, gust);
      if (this.lastStateForChart) this.drawWindMiniMap(this.lastStateForChart);
    };

    spdInput.addEventListener('input', emitWind);
    gustsChk.addEventListener('change', emitWind);

    timeInput.addEventListener('input', () => {
      const hrs = Number(timeInput.value);
      this.elTimeDayReadout.textContent = formatTimeWithPeriod(hrs);
      this.cb.onTimeOfDayChange(hrs);
    });

    cloudsInput.addEventListener('input', () => {
      const pct = Number(cloudsInput.value);
      this.elCloudsReadout.textContent = `${pct}%`;
      this.cb.onCloudCoverChange(pct / 100);
    });

    const skyPresetBtns = Array.from(this.root.querySelectorAll<HTMLButtonElement>('.sky-preset-btn'));
    this.btnLiveWeather.addEventListener('click', () => {
      this.cb.onToggleLiveWeather();
    });
    skyPresetBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.sky as SkyCloudPresetId;
        const sp = SKY_CLOUD_PRESETS[id];
        if (!sp) return;
        skyPresetBtns.forEach((b) => b.classList.toggle('active', b === btn));
        const pct = Math.round(sp.cloudCover * 100);
        cloudsInput.value = String(pct);
        this.elCloudsReadout.textContent = `${pct}%`;
        this.cb.onSkyCloudPresetChange(id);
      });
    });

    const pickWindFromPointer = (clientX: number, clientY: number) => {
      const rect = this.windRoseCanvas.getBoundingClientRect();
      const dx = clientX - (rect.left + rect.width * 0.5);
      const dy = clientY - (rect.top + rect.height * 0.5);
      if (dx * dx + dy * dy < 16) return;
      const deg = ((Math.atan2(dx, -dy) * 180) / Math.PI + 360) % 360;
      this.windDirDeg = Math.round(deg / 5) * 5;
      if (this.windDirDeg >= 360) this.windDirDeg = 0;
      emitWind();
    };

    this.windRoseCanvas.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return;
      this.windRoseDragging = true;
      pickWindFromPointer(e.clientX, e.clientY);
    });

    window.addEventListener('mousemove', (e) => {
      if (this.windRoseDragging) {
        pickWindFromPointer(e.clientX, e.clientY);
      }
    });

    window.addEventListener('mouseup', () => {
      this.windRoseDragging = false;
    });

    this.windRoseCanvas.addEventListener(
      'touchstart',
      (e) => {
        e.preventDefault();
        if (e.touches.length > 0) {
          pickWindFromPointer(e.touches[0].clientX, e.touches[0].clientY);
        }
      },
      { passive: false }
    );
    this.windRoseCanvas.addEventListener(
      'touchmove',
      (e) => {
        e.preventDefault();
        if (e.touches.length > 0) {
          pickWindFromPointer(e.touches[0].clientX, e.touches[0].clientY);
        }
      },
      { passive: false }
    );

    const steerChoices = this.root.querySelectorAll<HTMLButtonElement>('.steer-choice');
    const updateTillerButtonsUI = (realistic: boolean) => {
      tillerChk.checked = realistic;
      steerChoices.forEach((b) => b.classList.toggle('active', (b.dataset.tiller === 'true') === realistic));
    };
    const syncTillerChoice = (realistic: boolean) => {
      updateTillerButtonsUI(realistic);
      this.cb.onToggleTillerMode(realistic);
    };
    if (this.savedSession) {
      updateTillerButtonsUI(this.savedSession.realisticTiller);
    }
    tillerChk.addEventListener('change', () => syncTillerChoice(tillerChk.checked));
    steerChoices.forEach((btn) => {
      btn.addEventListener('click', () => syncTillerChoice(btn.dataset.tiller === 'true'));
    });

    const selectQuality = (level: QualityLevel) => {
      this.setQuality(level);
      this.cb.onQualityChange(level);
    };
    this.inpQualityStart.addEventListener('input', () => {
      const idx = Math.max(0, Math.min(2, Math.round(Number(this.inpQualityStart.value))));
      selectQuality(QUALITY_ORDER[idx]);
    });
    this.root.querySelectorAll<HTMLButtonElement>('.q-tick, .qual-pill').forEach((btn) => {
      btn.addEventListener('click', () => {
        const lvl = btn.dataset.quality as QualityLevel;
        if (lvl === 'ld' || lvl === 'med' || lvl === 'hd') {
          selectQuality(lvl);
        }
      });
    });

    this.root.querySelectorAll<HTMLButtonElement>('.preset-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.preset as WeatherPresetId;
        const preset = WEATHER_PRESETS[id];
        if (!preset) return;
        this.root.querySelectorAll('.preset-btn').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        spdInput.value = String(preset.windSpeedKts);
        this.windDirDeg = preset.windDirDeg;
        this.elWindSpdReadout.textContent = `${preset.windSpeedKts} ${tr('nds', 'kts')}`;
        this.elWindRoseVal.textContent = `${preset.windDirDeg.toString().padStart(3, '0')}° · ${formatWindCardinal(preset.windDirDeg)}`;
        timeInput.value = String(preset.defaultTimeOfDay);
        this.elTimeDayReadout.textContent = formatTimeWithPeriod(preset.defaultTimeOfDay);
        const pct = Math.round(preset.cloudCover * 100);
        cloudsInput.value = String(pct);
        this.elCloudsReadout.textContent = `${pct}%`;
        this.cb.onSelectWeather(preset);
        if (this.lastStateForChart) this.drawWindMiniMap(this.lastStateForChart);
      });
    });

    this.root.querySelectorAll<HTMLButtonElement>('.boat-choice').forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextBoat = btn.dataset.boat as BoatId;
        if (nextBoat) void this.selectBoatFromUI(nextBoat);
      });
    });

    this.btnMultiEl.addEventListener('click', () => this.toggleMultiplayer());
    this.root.querySelector('.btn-welcome-multi')!.addEventListener('click', () => this.toggleMultiplayer(true));
    this.btnMultiClose.addEventListener('click', () => this.toggleMultiplayer(false));

    const openSupportModal = (tab: 'leo' | 'contact') => {
      this.supportModalEl.classList.remove('hidden');
      this.root.querySelectorAll<HTMLButtonElement>('.support-tab').forEach((b) => {
        b.classList.toggle('active', b.dataset.supTab === tab);
      });
      this.root.querySelector('.support-pane-leo')!.classList.toggle('hidden', tab !== 'leo');
      this.root.querySelector('.support-pane-contact')!.classList.toggle('hidden', tab !== 'contact');
    };

    this.btnWelcomeSupport.addEventListener('click', (e) => {
      e.stopPropagation();
      openSupportModal('leo');
    });
    this.root.querySelector('.btn-welcome-contact')!.addEventListener('click', (e) => {
      e.stopPropagation();
      openSupportModal('contact');
    });
    this.root.querySelector('.btn-switch-contact')!.addEventListener('click', (e) => {
      e.stopPropagation();
      openSupportModal('contact');
    });
    this.root.querySelectorAll<HTMLButtonElement>('.support-tab').forEach((btn) => {
      btn.addEventListener('click', () => {
        const tab = btn.dataset.supTab === 'contact' ? 'contact' : 'leo';
        openSupportModal(tab);
      });
    });
    this.root.querySelector('.btn-close-support')!.addEventListener('click', (e) => {
      e.stopPropagation();
      this.supportModalEl.classList.add('hidden');
    });
    this.supportModalEl.addEventListener('click', (e) => {
      if (e.target === this.supportModalEl) {
        this.supportModalEl.classList.add('hidden');
      }
    });

    let selectedFbCat: 'suggestion' | 'question' | 'bug' = 'suggestion';
    this.root.querySelectorAll<HTMLButtonElement>('.fb-cat-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const c = btn.dataset.fbCat;
        if (c === 'suggestion' || c === 'question' || c === 'bug') {
          selectedFbCat = c;
          this.root.querySelectorAll<HTMLButtonElement>('.fb-cat-btn').forEach((b) => {
            b.classList.toggle('active', b.dataset.fbCat === c);
          });
        }
      });
    });

    const fbForm = this.root.querySelector<HTMLFormElement>('.feedback-form')!;
    const inpFbName = this.root.querySelector<HTMLInputElement>('.inp-fb-name')!;
    const inpFbContact = this.root.querySelector<HTMLInputElement>('.inp-fb-contact')!;
    const inpFbHp = this.root.querySelector<HTMLInputElement>('.inp-fb-hp')!;
    const inpFbMsg = this.root.querySelector<HTMLTextAreaElement>('.inp-fb-msg')!;
    const elFbStatus = this.root.querySelector<HTMLElement>('.fb-status')!;
    const btnFbSubmit = this.root.querySelector<HTMLButtonElement>('.btn-fb-submit')!;

    fbForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const message = inpFbMsg.value.trim();
      if (message.length < 5) {
        elFbStatus.textContent = tr('Message trop court (5 caractères min.).', 'Message too short (min 5 chars).');
        elFbStatus.className = 'fb-status err';
        return;
      }
      btnFbSubmit.disabled = true;
      elFbStatus.textContent = tr('Envoi en cours…', 'Sending…');
      elFbStatus.className = 'fb-status';
      try {
        const isElectronApp = Boolean(
          (window as unknown as { sailingUpDesktop?: { isElectron?: boolean } }).sailingUpDesktop?.isElectron
        );
        const h = window.location.hostname;
        const feedbackUrl =
          isElectronApp ||
          window.location.protocol === 'file:' ||
          h.endsWith('.itch.zone') ||
          h.endsWith('.itch.io') ||
          h === 'itch.io'
            ? 'https://tallyho.demartinenchile.com/api/feedback'
            : './api/feedback';
        const res = await fetch(feedbackUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            category: selectedFbCat,
            name: inpFbName.value.trim(),
            contact: inpFbContact.value.trim(),
            message,
            website: inpFbHp.value,
            lang: getLang(),
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (res.ok && data.ok) {
          inpFbMsg.value = '';
          elFbStatus.textContent = tr('✓ Merci ! Message transmis à Philippe.', '✓ Thank you! Message sent to Philippe.');
          elFbStatus.className = 'fb-status ok';
        } else if (res.status === 429) {
          elFbStatus.textContent = tr('Trop d’envois récents — réessayez dans 15 min.', 'Too many messages — please wait 15 min.');
          elFbStatus.className = 'fb-status err';
        } else {
          elFbStatus.textContent = tr('Erreur lors de l’envoi. Réessayez plus tard.', 'Could not send message. Please try later.');
          elFbStatus.className = 'fb-status err';
        }
      } catch {
        elFbStatus.textContent = tr('Serveur indisponible pour le moment.', 'Server unavailable right now.');
        elFbStatus.className = 'fb-status err';
      } finally {
        btnFbSubmit.disabled = false;
      }
    });

    const saveNameInput = () => {
      const clean = this.inpMultiName.value.trim() || 'Skipper';
      saveSailorName(clean);
      return clean;
    };
    this.inpMultiName.addEventListener('change', saveNameInput);
    this.inpMultiName.addEventListener('blur', saveNameInput);

    this.btnMultiCreate.addEventListener('click', () => {
      this.cb.onMultiCreate(saveNameInput());
    });

    const triggerJoin = () => {
      const code = this.inpMultiCode.value.trim().toUpperCase();
      if (!code) return;
      this.inpMultiCode.value = code;
      this.cb.onMultiJoin(code, saveNameInput());
    };
    this.btnMultiJoin.addEventListener('click', triggerJoin);
    this.inpMultiCode.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        triggerJoin();
      }
    });

    this.btnMultiCopyCode.addEventListener('click', async () => {
      const code = this.multiStatus?.roomCode;
      if (!code) return;
      try {
        await navigator.clipboard.writeText(code);
        this.btnMultiCopyCode.textContent = tr('✓ Code copié !', '✓ Code copied!');
        window.setTimeout(() => {
          this.btnMultiCopyCode.textContent = tr('📋 Copier le code', '📋 Copy Code');
        }, 1800);
      } catch {
        window.prompt(tr('Copiez le code du salon :', 'Copy session code:'), code);
      }
    });

    this.btnMultiCopy.addEventListener('click', async () => {
      const code = this.multiStatus?.roomCode;
      if (!code) return;
      const url = `${window.location.origin}${window.location.pathname}?room=${encodeURIComponent(code)}`;
      try {
        await navigator.clipboard.writeText(url);
        this.btnMultiCopy.textContent = tr('✓ Lien copié !', '✓ Link copied!');
        window.setTimeout(() => {
          this.btnMultiCopy.textContent = tr('🔗 Copier le lien d’invitation', '🔗 Copy Invite Link');
        }, 1800);
      } catch {
        window.prompt(tr('Copiez ce lien d’invitation :', 'Copy this invite link:'), url);
      }
    });

    this.btnMultiFollow.addEventListener('click', () => {
      this.dismissWelcomeIfOpen();
      this.cb.onMultiJoinHostPos();
      this.toggleMultiplayer(false);
    });

    this.btnMultiLeave.addEventListener('click', () => {
      this.cb.onMultiLeave();
    });

    this.root.querySelector<HTMLFormElement>('.multi-chat-form')!.addEventListener('submit', (e) => {
      e.preventDefault();
      const text = this.inpMultiChat.value.trim();
      if (!text) return;
      this.inpMultiChat.value = '';
      this.cb.onMultiSendChat(text);
    });

    // Keep all HUD sliders, checkboxes & buttons strictly mouse/touch-driven so keyboard sailing
    // controls (Arrow keys, Space, S, P, etc.) never accidentally move Wind Speed / Time / Volume sliders.
    // Also support smooth mouse-wheel fine-tuning on every HUD slider (and its label row)!
    this.root.querySelectorAll<HTMLInputElement>('input[type="range"]').forEach((slider) => {
      slider.tabIndex = -1;
      slider.addEventListener('keydown', (e) => {
        e.preventDefault();
        slider.blur();
      });
      slider.addEventListener('pointerup', () => slider.blur());
      slider.addEventListener('mouseup', () => slider.blur());
      slider.addEventListener('change', () => slider.blur());

      const wheelTarget: HTMLElement = slider.closest('.slider-row, .volume-row, .motor-throttle-wrap') ?? slider;
      wheelTarget.addEventListener(
        'wheel',
        (e: WheelEvent) => {
          if (slider.disabled) return;
          e.preventDefault();
          e.stopPropagation();
          const dir = e.deltaY < 0 ? 1 : -1;
          const min = parseFloat(slider.min || '0');
          const max = parseFloat(slider.max || '100');
          const fineStep = slider.classList.contains('inp-time-of-day')
            ? 1 / 12 // 5 minutes per notch for ultra-precise sunset/sunrise framing!
            : slider.classList.contains('inp-wind-spd')
              ? 1
              : slider.classList.contains('inp-clouds')
                ? 1
                : slider.classList.contains('inp-volume')
                  ? 2
                  : parseFloat(slider.step || '1') || 1;
          const cur = parseFloat(slider.value || '0');
          const next = Math.max(min, Math.min(max, cur + dir * fineStep));
          const decimals = fineStep < 1 ? 4 : 0;
          slider.value = decimals ? next.toFixed(decimals) : String(Math.round(next));
          slider.dispatchEvent(new Event('input', { bubbles: true }));
        },
        { passive: false }
      );
    });
    this.root.querySelectorAll<HTMLInputElement>('input[type="checkbox"]').forEach((chk) => {
      chk.tabIndex = -1;
      chk.addEventListener('change', () => chk.blur());
    });
    this.root.querySelectorAll<HTMLButtonElement>('button').forEach((btn) => {
      btn.addEventListener('click', () => btn.blur());
    });
  }

  private syncAudioUi(volume: number, muted: boolean) {
    this.audioVolume = volume;
    this.audioMuted = muted;
    const effectivePct = muted ? 0 : Math.round(volume * 100);
    const icon =
      effectivePct === 0 ? '🔇' : effectivePct <= 30 ? '🔈' : effectivePct <= 68 ? '🔉' : '🔊';
    this.elMuteBtn.textContent = icon;
    this.elVolBtn.textContent = icon;
    this.inpVolume.value = String(effectivePct);
    this.elVolVal.textContent = `${effectivePct}%`;
  }

  public toggleHud() {
    this.hudVisible = !this.hudVisible;
    this.elHudContent.classList.toggle('hidden', !this.hudVisible);
    this.btnHudRestoreEl.classList.toggle('hidden', this.hudVisible);
  }

  public setFullscreenState(active: boolean) {
    this.fullscreenActive = active;
    this.btnFullscreenEl.classList.toggle('active-pill', active);
    this.btnFullscreenEl.title = active
      ? tr('Quitter le plein écran', 'Exit Fullscreen')
      : tr('Plein écran', 'Fullscreen');
    this.btnFullscreenEl.setAttribute('aria-label', this.btnFullscreenEl.title);
  }

  public setInstallAvailable(show: boolean) {
    this.btnInstallAppEl.classList.toggle('hidden', !show);
  }

  public setQuality(level: QualityLevel) {
    this.qualityLevel = level;
    const prof = QUALITY_PROFILES[level];
    this.inpQualityStart.value = String(prof.index);
    this.elQualityBadge.textContent = tr(prof.shortFr, prof.shortEn).toUpperCase();
    this.elQualityDesc.textContent = tr(prof.descFr, prof.descEn);
    this.root.querySelectorAll<HTMLButtonElement>('.q-tick').forEach((btn) => {
      const l = btn.dataset.quality as QualityLevel;
      const p = QUALITY_PROFILES[l];
      if (p) {
        btn.textContent = tr(p.labelFr, p.labelEn);
        btn.classList.toggle('active', l === level);
      }
    });
    this.root.querySelectorAll<HTMLButtonElement>('.qual-pill').forEach((btn) => {
      const l = btn.dataset.quality as QualityLevel;
      const p = QUALITY_PROFILES[l];
      if (p) {
        btn.textContent = tr(p.shortFr, p.shortEn);
        btn.classList.toggle('active', l === level);
      }
    });
  }

  public setFps(fps: number) {
    this.elFpsBadge.textContent = `${fps} FPS`;
  }

  public canResume(): boolean {
    return this.hasStartedOnce;
  }

  private setWelcomeOpen(open: boolean) {
    this.welcomeOpen = open;
    this.welcomeEl.classList.toggle('hidden', !open);
    this.root.classList.toggle('welcome-open', open);
    if (!open) {
      this.welcomeEl.querySelector('.wc-controls-popover')?.classList.add('hidden');
      this.welcomeEl.querySelector('.wc-settings-popover')?.classList.add('hidden');
      this.welcomeEl.querySelector('.btn-wc-controls')?.classList.remove('active');
      this.welcomeEl.querySelector('.btn-wc-settings')?.classList.remove('active');
    }
  }

  private async selectBoatFromUI(nextBoat: BoatId) {
    if (!nextBoat || nextBoat === this.selectedBoatId) return;
    const buttons = this.root.querySelectorAll<HTMLButtonElement>('.boat-choice');
    buttons.forEach((b) => (b.disabled = true));
    try {
      await this.cb.onSelectBoat(nextBoat);
      this.setBoatSelection(nextBoat);
    } finally {
      buttons.forEach((b) => (b.disabled = false));
    }
  }

  private boatIdToWelcomeClass(boatId: BoatId): 'fastnet' | 'schooners' | 'fife' | 'divers' {
    if (boatId === 'la-goleta' || boatId === 'johanna-lucretia' || boatId === 'la-belle-poule') {
      return 'schooners';
    }
    if (boatId === 'tuiga' || boatId === 'lady-anne' || boatId === 'pen-duick') {
      return 'fife';
    }
    if (boatId === 'duyfken' || boatId === 'hermione' || boatId === 'victory') {
      return 'divers';
    }
    return 'fastnet';
  }

  private setWelcomeClassTab(cls: 'fastnet' | 'schooners' | 'fife' | 'divers') {
    this.welcomeEl.querySelectorAll<HTMLButtonElement>('.wc-class-tab').forEach((tab) => {
      const isAct = tab.dataset.class === cls;
      tab.classList.toggle('active', isAct);
      tab.setAttribute('aria-selected', String(isAct));
    });
    this.welcomeEl.querySelectorAll<HTMLElement>('.boat-classes-welcome .boat-class-group').forEach((grp) => {
      grp.classList.toggle('active-class', grp.dataset.class === cls);
    });
  }

  private getBoatRigSvg(boatId: BoatId): string {
    // Nautically proportioned sail-plan schematics (tall viewBox 0 0 116 104 for full mast height, complete topsails & true overhangs)
    switch (boatId) {
      case 'tally-ho':
        // 1910 Albert Strange Gaff Cutter: classic hull, cabin trunk, long bowsprit, tall gaff main + FULL gaff topsail to gaff peak + staysail + jib
        return `<svg class="boat-rig-svg" viewBox="0 0 116 104" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M23 95 L80 95 C85 95 88 91.5 90 87 L27 87 C25 90 24 92.5 23 95 Z"/>
          <path d="M89 87 L109 82"/>
          <path d="M40 87 L40 83 L57 83 L57 87"/>
          <line x1="62" y1="87" x2="61" y2="8"/>
          <path d="M61.6 36 L26 22 L18 84 L62 84 Z"/>
          <path d="M61 8 L26 22 L61.6 36 Z"/>
          <path d="M61.6 33 L88 86 L64 86 Z"/>
          <path d="M61.1 13 L108 82 L90 85.5 Z"/>
        </svg>`;
      case 'jolie-brise':
        // 1913 Le Havre Pilot Cutter: plumb stem, deep pilot hull, pilot house, long bowsprit, tall gaff main + FULL topsail to gaff peak + 3 headsails
        return `<svg class="boat-rig-svg" viewBox="0 0 116 104" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M24 96 L82 96 C85 96 86 92 86 87 L25 87 C24.5 91 24.5 93.5 24 96 Z"/>
          <path d="M86 87 L110 82"/>
          <path d="M40 87 L40 82.5 L55 82.5 L55 87"/>
          <line x1="61" y1="87" x2="60" y2="8"/>
          <path d="M60.6 37 L27 23 L19 84 L61 84 Z"/>
          <path d="M60 8 L27 23 L60.6 37 Z"/>
          <path d="M60.6 36 L85 86 L63 86 Z"/>
          <path d="M60.3 22 L97 84 L86 86 Z"/>
          <path d="M60 10 L109 82 L98 84 Z"/>
        </svg>`;
      case 'la-goleta':
        // 1925 John Alden 2-masted Gaff Schooner: sleek overhangs, 2 tall raked masts, gaff main + FULL main topsail + gaff fore + FULL fore topsail + jibs (NO square sail)
        return `<svg class="boat-rig-svg" viewBox="0 0 116 104" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M16 89 L86 89 C88 92 83 95 74 95 L29 95 C22 95 18 92 16 89 Z"/>
          <path d="M86 89 L110 83"/>
          <path d="M32 89 L32 85.5 L50 85.5 L50 89"/>
          <line x1="47" y1="89" x2="43" y2="7"/>
          <line x1="73" y1="89" x2="70" y2="15"/>
          <path d="M44.7 36 L18 22 L11 85 L47 85 Z"/>
          <path d="M43 7 L18 22 L44.7 36 Z"/>
          <path d="M71.2 40 L51 29 L48.5 85 L73 85 Z"/>
          <path d="M70 15 L51 29 L71.2 40 Z"/>
          <path d="M71 33 L94 86 L75 86 Z"/>
          <path d="M70 17 L109 83 L95 86 Z"/>
        </svg>`;
      case 'johanna-lucretia':
        // 1945 2-masted Topsail Schooner: 2 tall masts, STRICTLY 1 single square topsail on foremast, gaff fore + gaff main + FULL main topsail + jibs
        return `<svg class="boat-rig-svg" viewBox="0 0 116 104" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M18 96 L83 96 C88 96 90 92 92 88 L19 88 C18.5 91.5 18.5 94 18 96 Z"/>
          <path d="M90 88 L111 82"/>
          <path d="M31 88 L31 84 L46 84 L46 88"/>
          <line x1="47" y1="88" x2="44" y2="8"/>
          <line x1="73" y1="88" x2="71" y2="10"/>
          <path d="M45.2 36 L19 23 L14 84 L47 84 Z"/>
          <path d="M44 8 L19 23 L45.2 36 Z"/>
          <path d="M72 43 L52 34 L49 84 L73 84 Z"/>
          <path d="M63 18 L80 18 L82 36 L61 36 Z"/>
          <line x1="60" y1="18" x2="83" y2="18"/>
          <line x1="59" y1="36" x2="84" y2="36"/>
          <path d="M71.5 30 L94 86 L75 86 Z"/>
          <path d="M71 13 L110 82 L96 85.5 Z"/>
        </svg>`;
      case 'la-belle-poule':
        // 1932 French Navy 2-masted Topsail Schooner: twin deckhouses, 2 tall masts, STRICTLY 1 single square topsail on foremast + gaff sails + FULL main topsail + jibs
        return `<svg class="boat-rig-svg" viewBox="0 0 116 104" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M17 96 L83 96 C88 96 90 92 92 88 L19 88 C18 91.5 17.5 94 17 96 Z"/>
          <path d="M90 88 L111 82.5"/>
          <path d="M29 88 L29 84 L42 84 L42 88 M53 88 L53 84 L66 84 L66 88"/>
          <line x1="47" y1="88" x2="44" y2="7"/>
          <line x1="73" y1="88" x2="71" y2="10"/>
          <path d="M45.2 35 L18 22 L14 84 L47 84 Z"/>
          <path d="M44 7 L18 22 L45.2 35 Z"/>
          <path d="M72 43 L52 34 L49 84 L73 84 Z"/>
          <path d="M63 18 L80 18 L82 36 L61 36 Z"/>
          <line x1="60" y1="18" x2="83" y2="18"/>
          <line x1="59" y1="36" x2="84" y2="36"/>
          <path d="M71.5 30 L94 86 L75 86 Z"/>
          <path d="M71 13 L110 82.5 L96 85.5 Z"/>
        </svg>`;
      case 'tuiga':
        // 1909 William Fife III 15m JI Racing Cutter: dramatic long counter stern & spoon bow overhangs, soaring mast, huge gaff + COMPLETE jackyard topsail to gaff peak
        return `<svg class="boat-rig-svg" viewBox="0 0 116 104" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M8 89 L96 89 C89 94.5 81 97 69 97 L35 97 C23 97 15 94 8 89 Z"/>
          <path d="M96 89 L111 85"/>
          <line x1="61" y1="89" x2="59" y2="7"/>
          <path d="M59.7 36 L20 18 L8 85 L61 85 Z"/>
          <path d="M56 3 L20 18 L59.7 36 Z"/>
          <path d="M59.8 30 L93 87 L64 87 Z"/>
          <path d="M59.1 10 L110 85 L95 87 Z"/>
        </svg>`;
      case 'lady-anne':
        // 1912 William Fife III 15m JI Racing Cutter: dramatic long Fife overhangs, low varnished coachroof, soaring mast & COMPLETE jackyard topsail to gaff peak
        return `<svg class="boat-rig-svg" viewBox="0 0 116 104" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M8 89 L96 89 C89 94.5 81 97 69 97 L35 97 C23 97 15 94 8 89 Z"/>
          <path d="M96 89 L111 85"/>
          <path d="M35 89 L35 86 L54 86 L54 89"/>
          <line x1="61" y1="89" x2="59" y2="7"/>
          <path d="M59.7 36 L20 18 L8 85 L61 85 Z"/>
          <path d="M56 3 L20 18 L59.7 36 Z"/>
          <path d="M59.8 30 L93 87 L64 87 Z"/>
          <path d="M59.1 10 L110 85 L95 87 Z"/>
        </svg>`;
      case 'pen-duick':
        // 1898 William Fife III Gaff Cutter / Sloop (1 SINGLE mast — NOT a yawl!): sweeping Fife overhangs, compact doghouse, tall gaff + COMPLETE jackyard topsail to gaff peak
        return `<svg class="boat-rig-svg" viewBox="0 0 116 104" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M12 89 L94 89 C87 94.5 79 97 67 97 L38 97 C27 97 19 94 12 89 Z"/>
          <path d="M94 89 L109 85"/>
          <path d="M38 89 L38 85.5 L52 85.5 L52 89"/>
          <line x1="60" y1="89" x2="58" y2="8"/>
          <path d="M58.8 37 L23 21 L13 85 L60 85 Z"/>
          <path d="M56.5 4 L23 21 L58.8 37 Z"/>
          <path d="M58.8 32 L91 87 L63 87 Z"/>
          <path d="M58.2 11 L108 85 L93 87 Z"/>
        </svg>`;
      case 'duyfken':
        // 1606 Dutch VOC Jacht (3-masted square-rigger): high poop deck, steep bowsprit + spritsail, fore & main courses + topsails, mizzen lateen
        return `<svg class="boat-rig-svg" viewBox="0 0 116 104" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M18 94 L83 94 C89 94 92 89 94 83 L76 85 L44 85 L22 76 L16 78 C17 85 17.5 90 18 94 Z"/>
          <path d="M90 83 L112 64"/>
          <line x1="29" y1="81" x2="27" y2="38"/>
          <line x1="56" y1="85" x2="55" y2="10"/>
          <line x1="80" y1="84" x2="79" y2="18"/>
          <path d="M94 74 L108 74 L106 85 L92 85 Z"/>
          <path d="M68 48 L90 48 L91 71 L67 71 Z"/>
          <path d="M71 25 L87 25 L88 43 L70 43 Z"/>
          <path d="M41 44 L69 44 L70 72 L40 72 Z"/>
          <path d="M45 18 L65 18 L66 38 L44 38 Z"/>
          <path d="M36 42 L13 69 L28 73 Z"/>
        </svg>`;
      case 'hermione':
        // 1779 French 32-gun Frigate L'Hermione: 3 tall square-rigged masts (courses + topsails + topgallants), long bowsprit + jibs, aft spanker
        return `<svg class="boat-rig-svg" viewBox="0 0 116 104" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M10 93 L84 93 C90 93 93 88 95 83 L12 83 C10.5 87 10 90 10 93 Z"/>
          <path d="M92 83 L113 71"/>
          <line x1="28" y1="83" x2="27" y2="24"/>
          <line x1="56" y1="83" x2="55" y2="8"/>
          <line x1="81" y1="83" x2="80" y2="15"/>
          <path d="M70 50 L91 50 L92 73 L69 73 Z"/>
          <path d="M72 30 L89 30 L90 47 L71 47 Z"/>
          <path d="M75 18 L86 18 L87 28 L74 28 Z"/>
          <path d="M43 47 L67 47 L68 74 L42 74 Z"/>
          <path d="M46 25 L64 25 L65 44 L45 44 Z"/>
          <path d="M49 12 L61 12 L62 23 L48 23 Z"/>
          <path d="M21 38 L34 38 L35 53 L20 53 Z"/>
          <path d="M23 26 L32 26 L33 36 L22 36 Z"/>
          <path d="M27 56 L10 50 L8 77 L27 77 Z"/>
          <path d="M80 28 L108 74 L94 79 Z"/>
        </svg>`;
      case 'victory':
        // 1765 HMS Victory 104-gun First-Rate 3-Decker: towering 3-deck hull with Nelson Chequer bands, 3 full square-rigged masts, spritsail, jibs & spanker
        return `<svg class="boat-rig-svg" viewBox="0 0 116 104" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M9 94 L83 94 C89 94 93 88 95 79 L12 77 C10 83 9.5 89 9 94 Z"/>
          <line x1="12" y1="83" x2="92" y2="84" stroke-dasharray="2.5 2"/>
          <line x1="11" y1="88" x2="90" y2="89" stroke-dasharray="2.5 2"/>
          <path d="M92 80 L114 66"/>
          <line x1="27" y1="78" x2="26" y2="21"/>
          <line x1="55" y1="79" x2="54" y2="6"/>
          <line x1="80" y1="79" x2="79" y2="12"/>
          <path d="M69 47 L90 47 L91 71 L68 71 Z"/>
          <path d="M71 27 L88 27 L89 44 L70 44 Z"/>
          <path d="M74 15 L85 15 L86 25 L73 25 Z"/>
          <path d="M42 44 L66 44 L67 72 L41 72 Z"/>
          <path d="M45 22 L63 22 L64 41 L44 41 Z"/>
          <path d="M48 10 L60 10 L61 20 L47 20 Z"/>
          <path d="M20 35 L33 35 L34 50 L19 50 Z"/>
          <path d="M22 23 L31 23 L32 33 L21 33 Z"/>
          <path d="M26 53 L8 47 L6 74 L26 74 Z"/>
          <path d="M79 25 L110 70 L95 76 Z"/>
          <path d="M95 73 L107 73 L105 84 L93 84 Z"/>
        </svg>`;
    }
  }

  private updateWelcomeHeroBackdrop(boatId: BoatId) {
    if (this.heroBackdropBoatId === boatId) return;
    this.heroBackdropBoatId = boatId;
    const url = `./assets/hero/${boatId}.jpg?v=6`;
    const layerA = this.welcomeEl.querySelector<HTMLElement>('.wc-hero-layer-a');
    const layerB = this.welcomeEl.querySelector<HTMLElement>('.wc-hero-layer-b');
    if (!layerA || !layerB) return;

    const nextKey: 'a' | 'b' = this.heroBackdropFront === 'a' ? 'b' : 'a';
    const nextLayer = nextKey === 'a' ? layerA : layerB;
    const prevLayer = nextKey === 'a' ? layerB : layerA;

    const applySwap = () => {
      if (this.heroBackdropBoatId !== boatId) return;
      nextLayer.style.backgroundImage = `url("${url}")`;
      nextLayer.classList.add('active');
      prevLayer.classList.remove('active');
      this.heroBackdropFront = nextKey;
    };

    if (!prevLayer.style.backgroundImage) {
      prevLayer.style.backgroundImage = `url("${url}")`;
      prevLayer.classList.add('active');
      nextLayer.classList.remove('active');
      return;
    }

    const preload = new Image();
    preload.onload = applySwap;
    preload.onerror = applySwap;
    preload.src = url;
  }

  public openMenu() {
    this.setWelcomeOpen(true);
    this.drawStartMap();
  }

  public resumeFromMenu() {
    this.setWelcomeOpen(false);
    this.cb.onLaunch({ kind: 'resume_current' });
  }

  public setPaused(paused: boolean) {
    this.paused = paused;
    this.pauseBadgeEl.classList.toggle('hidden', !paused || this.welcomeOpen);
    this.btnPauseEl.textContent = paused ? '▶' : '⏸';
    this.btnPauseEl.title = paused
      ? tr('Reprendre la navigation (Espace)', 'Resume sailing (Space)')
      : tr('Mettre en pause (Espace)', 'Pause (Space)');
    this.btnPauseEl.classList.toggle('active-pill', paused);
  }

  private clampViewCenter(zoom: number, cx: number, cz: number): [number, number] {
    const half = getActiveMapConfig().worldHalfSize;
    const viewHalf = half / zoom;
    const maxOffset = Math.max(0, half - viewHalf);
    return [
      Math.max(-maxOffset, Math.min(maxOffset, cx)),
      Math.max(-maxOffset, Math.min(maxOffset, cz)),
    ];
  }

  private zoomViewAt(
    zoom: number,
    cx: number,
    cz: number,
    nextZoom: number,
    normX = 0.5,
    normY = 0.5
  ): [number, number, number] {
    const span = getActiveMapConfig().worldHalfSize * 2;
    const oldSpan = span / zoom;
    const anchorWx = cx - oldSpan * 0.5 + normX * oldSpan;
    const anchorWz = cz - oldSpan * 0.5 + normY * oldSpan;
    const clampedZoom = Math.max(1, Math.min(16, nextZoom));
    const newSpan = span / clampedZoom;
    const [ncx, ncz] = this.clampViewCenter(
      clampedZoom,
      anchorWx - (normX - 0.5) * newSpan,
      anchorWz - (normY - 0.5) * newSpan
    );
    return [clampedZoom, ncx, ncz];
  }

  private updateChartMoveButton() {
    if (!this.chartPendingTarget) {
      this.btnChartMove.classList.add('hidden');
      return;
    }
    this.btnChartMove.classList.remove('hidden');
    if (this.chartPendingTarget.kind === 'location') {
      const lbl = tr(
        this.chartPendingTarget.location.shortLabel,
        this.chartPendingTarget.location.shortLabelEn
      );
      this.btnChartMove.textContent = tr(`⛵ Replacer à ${lbl}`, `⛵ Move to ${lbl}`);
    } else {
      this.btnChartMove.textContent = tr('⛵ Replacer Tally Ho ici', '⛵ Move Tally Ho Here');
    }
  }

  private commitChartReposition(target: StartSelection) {
    this.chartPendingTarget = null;
    this.chartStatusWarning = null;
    this.updateChartMoveButton();
    this.track.length = 0;
    this.toggleChart(false);
    this.cb.onReposition(target);
  }

  private refreshBoatChoices() {
    const spec = getBoatSpec(this.selectedBoatId);
    const badgeEl = this.root.querySelector('.welcome-badge');
    if (badgeEl) {
      badgeEl.textContent = `${tr(spec.rigLabelFr, spec.rigLabelEn).toUpperCase()} ${spec.year} · ${spec.designer.toUpperCase()}`;
    }
    const titleEl = this.root.querySelector('.welcome-boat-title');
    if (titleEl) {
      titleEl.textContent = spec.name.toUpperCase();
    }

    this.root.querySelectorAll('.lbl-boat-class-fastnet').forEach((el) => {
      el.textContent = tr('Cotres Classiques · Fastnet 1927', 'Classic Cutters · Fastnet 1927');
    });
    this.root.querySelectorAll('.lbl-boat-class-schooners').forEach((el) => {
      el.textContent = tr('Goélettes Classiques · 2 mâts', 'Classic Schooners · 2 Masts');
    });
    this.root.querySelectorAll('.lbl-boat-class-fife').forEach((el) => {
      el.textContent = tr('Classe 15 m JI & Plans Fife · Pur-sang de régate', '15m JI & Fife Class · Racing Cutters');
    });
    this.root.querySelectorAll('.lbl-boat-class-divers').forEach((el) => {
      el.textContent = tr('Divers · Tall Ships & Insolites', 'Misc · Tall Ships & Curiosities');
    });
    this.root.querySelectorAll('.lbl-boat-class-badge').forEach((el) => {
      el.textContent = tr('⚡ RÉGATE / PERF', '⚡ RACING CLASS');
    });

    this.root.querySelectorAll<HTMLButtonElement>('.boat-choice').forEach((btn) => {
      const id = btn.dataset.boat as BoatId | undefined;
      if (!id) return;
      const bSpec = getBoatSpec(id);
      btn.classList.toggle('active', id === this.selectedBoatId);
      btn.title = tr(bSpec.taglineFr, bSpec.taglineEn);

      const topRow = document.createElement('span');
      topRow.className = 'boat-choice-top';
      const swatch = document.createElement('span');
      swatch.className = 'boat-swatch';
      swatch.style.backgroundColor = bSpec.hullAccentHex;
      const strong = document.createElement('strong');
      strong.textContent = `${bSpec.name} · ${bSpec.year}`;
      topRow.append(swatch, strong);

      const small = document.createElement('small');
      small.textContent = tr(bSpec.rigLabelFr, bSpec.rigLabelEn);

      if (btn.closest('.boat-classes-welcome')) {
        const rigWrap = document.createElement('span');
        rigWrap.className = 'boat-rig-wrap';
        rigWrap.innerHTML = this.getBoatRigSvg(id);
        btn.replaceChildren(rigWrap, topRow, small);
      } else {
        btn.replaceChildren(topRow, small);
      }
    });
    this.setWelcomeClassTab(this.boatIdToWelcomeClass(this.selectedBoatId));
    this.updateWelcomeHeroBackdrop(this.selectedBoatId);
    this.refreshWelcomeInfoPanel(this.selectedBoatId);
  }

  private refreshWelcomeInfoPanel(boatId: BoatId) {
    const tabSpecs = this.welcomeEl.querySelector<HTMLButtonElement>('.wc-info-tab[data-info-tab="specs"]');
    const tabKeys = this.welcomeEl.querySelector<HTMLButtonElement>('.wc-info-tab[data-info-tab="keys"]');
    if (tabSpecs) tabSpecs.textContent = tr('Fiche', 'Dossier');
    if (tabKeys) tabKeys.textContent = tr('Raccourcis', 'Shortcuts');

    const spec = getBoatSpec(boatId);
    const metaByBoat: Record<
      BoatId,
      { loa: string; sailArea: string; historyFr: string; historyEn: string }
    > = {
      'tally-ho': {
        loa: '14,6 m (48 ft)',
        sailArea: '135 m²',
        historyFr:
          'Dessiné par Albert Strange en 1910, Tally Ho remporta le Fastnet 1927 en temps compensé dans la tempête. Entièrement restauré par Leo Goolden (Sampson Boat Co.) entre 2017 et 2024.',
        historyEn:
          'Designed by Albert Strange in 1910, Tally Ho won the stormy 1927 Fastnet Race on corrected time. Restored from the keel up by Leo Goolden (Sampson Boat Co.) between 2017 and 2024.',
      },
      'jolie-brise': {
        loa: '17,1 m (56 ft)',
        sailArea: '205 m²',
        historyFr:
          'Dernier cotre pilote du Havre construit par Alexandre Pâris en 1913. Triple vainqueur du Fastnet (1925, 1929, 1930) et voilier fondateur du Royal Ocean Racing Club.',
        historyEn:
          'The last Le Havre pilot cutter built by Alexandre Pâris in 1913. Three-time Fastnet Race winner (1925, 1929, 1930) and founding yacht of the Royal Ocean Racing Club.',
      },
      'la-goleta': {
        loa: '16,5 m (54 ft)',
        sailArea: '175 m²',
        historyFr:
          'Goélette aurique dessinée par John Alden en 1925. Elle franchit la ligne d’arrivée du Fastnet 1927 en tête avec 52 minutes d’avance sur Tally Ho.',
        historyEn:
          'Gaff schooner designed by John Alden in 1925. She took Line Honours in the 1927 Fastnet Race, finishing 52 minutes ahead of Tally Ho.',
      },
      'johanna-lucretia': {
        loa: '24,7 m (81 ft)',
        sailArea: '290 m²',
        historyFr:
          'Goélette à hunier carré construite à Gand en 1945 comme harenguier de mer du Nord, puis convertie en voilier école hauturier. Puissante au portant sous hunier.',
        historyEn:
          'Topsail schooner built in Ghent in 1945 as a North Sea herring drifter and later rigged as an ocean sail-training vessel. Powerful off the wind under her square topsail.',
      },
      'la-belle-poule': {
        loa: '37,5 m (123 ft)',
        sailArea: '450 m²',
        historyFr:
          'Goélette à hunier de la Marine Nationale lancée à Fécamp en 1932, inspirée des morutiers d’Islande. Navire-école mythique de l’École navale, rallié aux FNFL dès 1940.',
        historyEn:
          'French Navy topsail schooner launched in Fécamp in 1932, modelled on Icelandic cod-fishing schooners. Iconic sail-training ship of the École navale that joined the Free French Naval Forces in 1940.',
      },
      tuiga: {
        loa: '23,1 m (15m JI)',
        sailArea: '340 m²',
        historyFr:
          'Cotre aurique de la jauge 15 m JI dessiné par William Fife III à Fairlie en 1909 pour le duc de Medinaceli. Aujourd’hui vaisseau amiral du Yacht Club de Monaco.',
        historyEn:
          '15-Metre International Rule gaff cutter designed by William Fife III in Fairlie in 1909 for the Duke of Medinaceli. Flagship of the Yacht Club de Monaco.',
      },
      'lady-anne': {
        loa: '23,2 m (15m JI)',
        sailArea: '345 m²',
        historyFr:
          'Pur-sang en acajou verni lancé en 1912 par William Fife III. L’un des quatre seuls 15 m JI encore en navigation au monde, redoutable au près comme au travers.',
        historyEn:
          'Varnished mahogany thoroughbred launched in 1912 by William Fife III. One of only four 15m JI yachts still sailing worldwide, formidable both upwind and reaching.',
      },
      'pen-duick': {
        loa: '15,1 m (50 ft)',
        sailArea: '160 m²',
        historyFr:
          'Cotre à barre franche dessiné par William Fife III en 1898. Sauvé et restauré par Éric Tabarly, il incarne la légende de la voile française et brille par sa vivacité au près.',
        historyEn:
          'Tiller-steered cutter designed by William Fife III in 1898. Saved and restored by Éric Tabarly, this French sailing icon excels with razor-sharp upwind agility.',
      },
      duyfken: {
        loa: '20,0 m (66 ft)',
        sailArea: '220 m²',
        historyFr:
          'Jacht néerlandais à 3 mâts et voiles carrées de la VOC (1606), premier navire européen à atteindre les côtes de l’Australie sous le commandement de Willem Janszoon. Puissant au portant sous ses 6 voiles.',
        historyEn:
          '1606 Dutch VOC 3-masted square-rigged jacht, the first European vessel to chart the coast of Australia under Willem Janszoon. A commanding offwind tall ship with 6 working sails.',
      },
      hermione: {
        loa: '65,0 m (44,2 m coque · 1:1)',
        sailArea: '2 200 m²',
        historyFr:
          'Frégate de 12 (32 canons) construite à l’arsenal de Rochefort en 1779 sur plans d’Henri Chevillard. Célèbre pour avoir conduit le marquis de La Fayette en Amérique en 1780. Modélisée à l’échelle réelle 1:1.',
        historyEn:
          '1779 French 32-gun Concorde-class frigate built in Rochefort to Henri Chevillard’s plans, famous for carrying the Marquis de Lafayette to America in 1780. Modeled at true 1:1 full scale.',
      },
      victory: {
        loa: '69,3 m (56,7 m coque · 1:1)',
        sailArea: '5 440 m²',
        historyFr:
          'Vaisseau de ligne de 1er rang à trois ponts et 104 canons (Chatham, 1765, plans Sir Thomas Slade). Navire amiral de Lord Nelson à Trafalgar (1805), livrée Nelson Chequer, grand mât de 62,5 m et 3 550 tonnes à l’échelle 1:1.',
        historyEn:
          '104-gun First-Rate three-decker ship of the line launched at Chatham in 1765 (Sir Thomas Slade). Lord Nelson’s flagship at Trafalgar (1805), featuring her iconic Nelson Chequer livery, 62.5 m mainmast, and 3,550-tonne displacement at true 1:1 scale.',
      },
    };
    const meta = metaByBoat[boatId];
    const clampPct = (v: number) => Math.max(22, Math.min(100, Math.round(v)));
    const p = spec.polars;
    const gauges = [
      { label: tr('Vitesse', 'Speed'), pct: clampPct(((p.hullSpeedMult - 0.85) / 0.48) * 100) },
      { label: tr('Cap au près', 'Upwind'), pct: clampPct(((p.upwind - 0.82) / 0.46) * 100) },
      { label: tr('Portant', 'Offwind'), pct: clampPct(((p.downwind - 0.85) / 0.42) * 100) },
      { label: tr('Stabilité', 'Stability'), pct: clampPct(((p.stability - 0.78) / 0.42) * 100) },
      { label: tr('Maniabilité', 'Agility'), pct: clampPct(((p.agility - 0.78) / 0.54) * 100) },
    ];

    const specsPane = this.welcomeEl.querySelector<HTMLElement>('.wc-info-pane-specs');
    if (specsPane) {
      const massTons = `${(p.massKg / 1000).toFixed(p.massKg % 1000 === 0 ? 0 : 1)} t`;
      const helmStr = spec.helmType === 'wheel' ? tr('Barre à roue', 'Wheel') : tr('Barre franche', 'Tiller');
      specsPane.innerHTML = `
        <div class="wc-dossier-head">
          <div class="wc-dossier-name">${spec.name}</div>
          <div class="wc-dossier-sub">${spec.designer} · ${spec.year}</div>
        </div>
        <div class="wc-dossier-grid">
          <div class="wc-dossier-stat"><span>${tr('Longueur', 'LOA')}</span><strong>${meta.loa}</strong></div>
          <div class="wc-dossier-stat"><span>${tr('Voilure', 'Sail area')}</span><strong>${meta.sailArea}</strong></div>
          <div class="wc-dossier-stat"><span>${tr('Déplacement', 'Displ.')}</span><strong>${massTons}</strong></div>
          <div class="wc-dossier-stat"><span>${tr('Barre', 'Helm')}</span><strong>${helmStr}</strong></div>
        </div>
        <div class="wc-dossier-gauges">
          ${gauges
            .map(
              (g) => `
            <div class="wc-gauge-row">
              <span class="wc-gauge-lbl">${g.label}</span>
              <div class="wc-gauge-track"><div class="wc-gauge-fill" style="width:${g.pct}%"></div></div>
            </div>`
            )
            .join('')}
        </div>
        <p class="wc-dossier-history">${tr(meta.historyFr, meta.historyEn)}</p>
      `;
    }

    const keysPane = this.welcomeEl.querySelector<HTMLElement>('.wc-info-pane-keys');
    if (keysPane) {
      const groups: Array<{ title: string; rows: Array<[string, string]> }> = [
        {
          title: tr('Barre & Caméra', 'Helm & Camera'),
          rows: [
            [tr('Souris', 'Mouse'), tr('Barrer', 'Steer')],
            [tr('Clic glisser', 'Drag'), tr('Regarder', 'Look')],
            [tr('Molette / Z', 'Wheel / Z'), 'Zoom'],
            ['O', tr('Barre / Drone', 'Helm / Drone')],
            ['C', tr('Centrer barre', 'Center helm')],
          ],
        },
        {
          title: tr('Voiles', 'Sails'),
          rows: [
            ['↑ / ↓', tr('Hisser / Affaler', 'Hoist / Lower')],
            ['← / →', tr('Border / Choquer', 'Sheet In / Out')],
            ['S', 'Spinnaker'],
          ],
        },
        {
          title: tr('Manœuvres', 'Ship & Nav'),
          rows: [
            ['A / Ctrl+A', tr('Ancre / Ponton', 'Anchor / Moor')],
            ['M / Shift+M', tr('Moteur Av / Ar', 'Engine Fwd/Rev')],
            ['P', tr('Pilote auto', 'Autopilot')],
            ['N', tr('Carte marine', 'Nautical chart')],
            [tr('Espace', 'Space'), tr('Pause', 'Pause')],
          ],
        },
      ];
      keysPane.innerHTML = groups
        .map(
          (grp) => `
          <div class="wc-quick-keys-sec">
            <h5>${grp.title}</h5>
            ${grp.rows
              .map(
                ([k, d]) =>
                  `<div class="wc-qk-row"><kbd>${k}</kbd><span>${d}</span></div>`
              )
              .join('')}
          </div>`
        )
        .join('');
    }
  }

  public setBoatSelection(boatId: BoatId) {
    this.selectedBoatId = boatId;
    this.refreshBoatChoices();
    const helmLbl = this.root.querySelector('.lbl-helm');
    if (helmLbl) {
      helmLbl.textContent =
        getBoatSpec(boatId).helmType === 'wheel'
          ? tr('BARRE À ROUE (C)', 'WHEEL (C)')
          : tr('BARRE (C)', 'HELM (C)');
    }
    const spec = getBoatSpec(boatId);
    const btnCenter = this.root.querySelector<HTMLButtonElement>('.btn-chart-center');
    if (btnCenter) {
      btnCenter.textContent = `⌖ ${spec.name}`;
      btnCenter.title = tr(`Centrer sur ${spec.name}`, `Center on ${spec.name}`);
    }
    const legendItems = [
      `▲ ${spec.name}`,
      tr('■ Port / Ponton', '■ Harbour / Pontoon'),
      tr('● Mouillage', '● Anchorage'),
      tr('★ Phare / Amer', '★ Lighthouse / Beacon'),
      tr('✕ Bouée / Cap', '✕ Buoy / Headland'),
    ];
    this.root.querySelector('.chart-legend')?.replaceChildren(
      ...legendItems.map((txt) => {
        const s = document.createElement('span');
        s.textContent = txt;
        return s;
      })
    );
    if (this.chartOpen && this.lastStateForChart) {
      this.drawNauticalChart(this.lastStateForChart);
    }
  }

  public setChartRemoteBoats(boats: ChartRemoteBoat[]) {
    this.chartRemoteBoats = boats;
  }

  public setMultiplayerStatus(status: MultiplayerStatus, selfX: number, selfZ: number) {
    this.multiStatus = status;
    this.multiSelfX = selfX;
    this.multiSelfZ = selfZ;
    this.renderMultiplayerState();
  }

  private formatRaceClock(totalSec: number, withTenths = false): string {
    const safe = Math.max(0, totalSec);
    const mm = Math.floor(safe / 60).toString().padStart(2, '0');
    const rem = safe % 60;
    const ss = withTenths ? rem.toFixed(1).padStart(4, '0') : Math.floor(rem).toString().padStart(2, '0');
    return `${mm}:${ss}`;
  }

  public syncRegattaSelection(
    courseId: RegattaCourseId,
    length: RegattaLength,
    startMode: RegattaStartMode
  ) {
    this.regCourseId = courseId;
    this.regLength = length;
    this.regStartMode = startMode;
    this.root.querySelectorAll<HTMLButtonElement>('.reg-pill[data-course]').forEach((x) =>
      x.classList.toggle('active', x.dataset.course === courseId)
    );
    this.root.querySelectorAll<HTMLButtonElement>('.reg-pill[data-len]').forEach((x) =>
      x.classList.toggle('active', x.dataset.len === length)
    );
    this.root.querySelectorAll<HTMLButtonElement>('.reg-pill[data-startmode]').forEach((x) =>
      x.classList.toggle('active', x.dataset.startmode === startMode)
    );
  }

  private updateRegattaHud(
    snap?: RegattaHudSnapshot,
    standings?: RegattaStanding[]
  ) {
    if (!snap || !snap.active || getActiveMapConfig().id !== 'solent') {
      this.regattaStripEl.classList.add('hidden');
      this.regMiniCardEl.classList.add('hidden');
      this.btnRegStop.classList.add('hidden');
      this.btnRegGoStart.classList.add('hidden');
      this.btnRegLaunch.textContent = tr('🏁 Lancer la régate', '🏁 Start Regatta');
      this.btnRegattaEl.classList.toggle('active-pill', this.regattaOpen);
      this.elRegRecord.textContent = '';
      this.elRegStandings.replaceChildren();
      this.lastRegStandingsSig = '';
      return;
    }

    this.regMiniCardEl.classList.remove('hidden');
    if (!this.regMiniCollapsed && this.lastStateForChart) {
      this.drawRegattaMiniMap(this.lastStateForChart, snap);
    }

    this.btnRegattaEl.classList.add('active-pill');
    this.regattaStripEl.classList.remove('hidden');
    this.btnRegStop.classList.remove('hidden');
    this.btnRegGoStart.classList.remove('hidden');
    this.btnRegLaunch.textContent = tr('↻ Relancer', '↻ Restart Race');
    this.btnRegLabels.textContent = snap.showLongRangeLabels
      ? tr('🏷 Repères 3D : ON', '🏷 3D Markers: ON')
      : tr('🏷 Repères 3D : OFF', '🏷 3D Markers: OFF');

    const titleShort =
      snap.courseId === 'banane'
        ? tr('BANANE', 'W/L')
        : snap.courseId === 'triangle'
          ? tr('TRIANGLE', 'TRIANGLE')
          : tr('FORTS', 'FORTS');

    this.elRegStripTitle.textContent =
      snap.status === 'READY_FREE'
        ? `${titleShort} · ${tr('DÉPART LIBRE', 'FREE START')}`
        : snap.status === 'COUNTDOWN'
          ? `${titleShort} · ${snap.ocsPending ? tr('OCS!', 'OCS!') : tr('TOP DÉPART', 'START IN')}`
          : snap.status === 'FINISHED'
            ? `${titleShort} · 🏆`
            : `${titleShort} · ${snap.nextMarkIdx + 1}/${snap.totalMarks + 1}`;

    if (snap.status === 'COUNTDOWN') {
      this.elRegStripTimer.textContent = `-${this.formatRaceClock(Math.ceil(snap.countdownRemainingSec))}`;
      this.elRegStripTimer.className = `reg-strip-timer ${snap.ocsPending ? 'warn' : 'countdown'}`;
    } else if (snap.status === 'READY_FREE') {
      this.elRegStripTimer.textContent = '00:00';
      this.elRegStripTimer.className = 'reg-strip-timer';
    } else if (snap.status === 'FINISHED' && snap.finishSec !== null) {
      this.elRegStripTimer.textContent = this.formatRaceClock(snap.finishSec, true);
      this.elRegStripTimer.className = 'reg-strip-timer finished';
    } else {
      this.elRegStripTimer.textContent = this.formatRaceClock(snap.elapsedSec + snap.ocsPenaltySec);
      this.elRegStripTimer.className = `reg-strip-timer ${snap.ocsPending ? 'warn' : 'racing'}`;
    }

    const brgStr = Math.round(snap.nextBearingDeg).toString().padStart(3, '0');
    this.elRegStripTarget.textContent =
      snap.status === 'FINISHED'
        ? tr('Arrivée validée', 'Race finished')
        : `${snap.nextTargetLabel} · ${snap.nextDistNm.toFixed(2)} NM · ${brgStr}°`;

    if (standings && standings.length > 1) {
      const idx = standings.findIndex((r) => r.isSelf);
      if (idx >= 0) {
        const posLabel = idx === 0 ? tr('1er', '1st') : tr(`${idx + 1}e`, `${idx + 1}th`);
        this.elRegStripRank.textContent = `${posLabel}/${standings.length}`;
        this.elRegStripRank.classList.remove('hidden');
      } else {
        this.elRegStripRank.classList.add('hidden');
      }
    } else {
      this.elRegStripRank.classList.add('hidden');
    }

    if (!this.regattaOpen) return;

    this.elRegRecord.textContent =
      snap.bestRecordSec !== null
        ? tr(
            `Record perso : ${this.formatRaceClock(snap.bestRecordSec, true)}`,
            `Personal best: ${this.formatRaceClock(snap.bestRecordSec, true)}`
          )
        : tr('Aucun record enregistré sur ce parcours', 'No personal record yet on this course');

    const rows = standings && standings.length > 0 ? standings : [];
    const sig = rows
      .map(
        (r) =>
          `${r.id}:${r.status}:${r.nextMarkIdx}:${Math.round(r.distToNextM / 20)}:${r.finishSec ?? ''}`
      )
      .join('|');
    if (sig !== this.lastRegStandingsSig) {
      this.lastRegStandingsSig = sig;
      const nodes: HTMLElement[] = [];
      rows.forEach((r, idx) => {
        const row = document.createElement('div');
        row.className = `reg-standing-row${r.isSelf ? ' self' : ''}`;

        const left = document.createElement('span');
        left.className = 'reg-standing-name';
        left.textContent = `${idx + 1}. ${r.name}`;

        const right = document.createElement('span');
        right.className = 'reg-standing-stat';
        if (r.status === 'FINISHED' && r.finishSec !== null) {
          right.textContent = `🏁 ${this.formatRaceClock(r.finishSec, true)}`;
        } else if (r.status === 'RACING') {
          const legLbl =
            r.nextMarkIdx >= r.totalMarks
              ? tr('Arrivée', 'Finish')
              : `${tr('B', 'M')}${r.nextMarkIdx + 1}/${r.totalMarks}`;
          right.textContent = `${legLbl} · ${(r.distToNextM / 1852).toFixed(2)} NM`;
        } else {
          right.textContent = tr('Au départ', 'Pre-start');
        }

        row.append(left, right);
        nodes.push(row);
      });
      this.elRegStandings.replaceChildren(...nodes);
    }
  }

  private applyGuestLockUI() {
    const status = this.multiStatus;
    const inRoom = Boolean((status?.connected || status?.reconnecting) && status.roomCode);
    const isGuest = inRoom && !status!.isHost;
    this.multiGuestLocked = isGuest;

    this.elWeatherCard.classList.toggle('guest-mode', isGuest);
    this.elGuestWeatherLock.classList.toggle('hidden', !isGuest);
    this.root.querySelector('.weather-title')!.textContent = isGuest
      ? tr('AUDIO & RÉGLAGES', 'AUDIO & SETTINGS')
      : tr('MÉTÉO & RÉGLAGES', 'WEATHER & TRIM');

    if (isGuest && status) {
      const hostName = status.peers.find((p) => p.isHost)?.name;
      this.elGuestWeatherLock.textContent = hostName
        ? tr(`👑 Météo gérée par l’hôte (${hostName})`, `👑 Weather synced by host (${hostName})`)
        : tr('👑 Météo synchronisée par l’hôte', '👑 Weather synced by host');
    }

    this.root.querySelectorAll<HTMLButtonElement>('.map-choice').forEach((b) => {
      b.disabled = isGuest;
      b.title = isGuest
        ? tr('Bassin verrouillé par l’hôte du salon', 'Sea area locked by session host')
        : '';
    });

    this.elRegGuestLock.classList.toggle('hidden', !isGuest);
    if (isGuest && status) {
      const hostName = status.peers.find((p) => p.isHost)?.name;
      this.elRegGuestLock.textContent = hostName
        ? tr(`👑 Parcours choisi par l’hôte (${hostName})`, `👑 Course set by host (${hostName})`)
        : tr('👑 Parcours géré par l’hôte', '👑 Course managed by host');
    }
    this.root.querySelectorAll<HTMLButtonElement>('.reg-pill').forEach((b) => {
      b.disabled = isGuest;
    });
    this.btnRegLaunch.disabled = isGuest;
    this.btnRegStop.disabled = isGuest;
  }

  private renderMultiplayerState() {
    this.applyGuestLockUI();
    const status = this.multiStatus;
    const inRoom = Boolean((status?.connected || status?.reconnecting) && status.roomCode);
    this.btnMultiEl.classList.toggle('active-pill', inRoom);
    this.elMultiDisconnected.classList.toggle('hidden', inRoom);
    this.elMultiConnected.classList.toggle('hidden', !inRoom);

    if (!inRoom || !status) {
      this.elMultiBadge.classList.add('hidden');
      this.elMultiRoomPill.classList.add('hidden');
      this.elMultiCodeHeroVal.textContent = '----';
      this.btnMultiCreate.disabled = Boolean(status?.connecting);
      this.btnMultiJoin.disabled = Boolean(status?.connecting);
      return;
    }

    this.btnMultiCreate.disabled = false;
    this.btnMultiJoin.disabled = false;

    const total = status.peers.length + 1;
    this.elMultiBadge.textContent = status.reconnecting ? '↻' : String(total);
    this.elMultiBadge.classList.remove('hidden');

    this.elMultiRoomPill.textContent = status.reconnecting
      ? `${tr('SALON', 'ROOM')} ${status.roomCode} · ↻`
      : `${tr('SALON', 'ROOM')} ${status.roomCode}`;
    this.elMultiRoomPill.classList.remove('hidden');
    this.elMultiCodeHeroVal.textContent = status.roomCode;

    this.btnMultiFollow.disabled = status.isHost || !status.hostId;

    const selfName = this.inpMultiName.value.trim() || loadSavedSailorName();
    const selfSpec = getBoatSpec(this.selectedBoatId);
    const items: HTMLElement[] = [];

    const makeFleetRow = (
      name: string,
      isHost: boolean,
      isSelf: boolean,
      boatName: string,
      accentHex: string,
      speedKts: number,
      distLabel: string
    ) => {
      const row = document.createElement('div');
      row.className = 'multi-fleet-item';
      const left = document.createElement('div');
      left.className = 'multi-fleet-left';
      const dot = document.createElement('span');
      dot.className = 'boat-swatch';
      dot.style.backgroundColor = accentHex;
      const nameSpan = document.createElement('strong');
      nameSpan.textContent = `${isHost ? '👑 ' : ''}${name}${isSelf ? ` (${tr('vous', 'you')})` : ''}`;
      const boatSpan = document.createElement('small');
      boatSpan.textContent = boatName;
      left.append(dot, nameSpan, boatSpan);

      const right = document.createElement('div');
      right.className = 'multi-fleet-right';
      right.textContent = `${speedKts.toFixed(1)} ${tr('nds', 'kts')}${distLabel ? ` · ${distLabel}` : ''}`;

      row.append(left, right);
      return row;
    };

    const selfSpeed = this.lastStateForChart?.speedKts ?? 0;
    items.push(
      makeFleetRow(selfName, status.isHost, true, selfSpec.name, selfSpec.hullAccentHex, selfSpeed, '')
    );

    const isNm = true;
    for (const p of status.peers) {
      const spec = getBoatSpec(p.boatId);
      const distM = Math.hypot(p.render.x - this.multiSelfX, p.render.z - this.multiSelfZ);
      const distStr = isNm && distM >= 450 ? `${(distM / 1852).toFixed(2)} NM` : `${Math.round(distM)} m`;
      items.push(
        makeFleetRow(p.name, p.isHost, false, spec.name, spec.hullAccentHex, p.render.speedKts, distStr)
      );
    }

    this.elMultiFleetList.replaceChildren(...items);
  }

  public appendMultiChat(msg: ChatMessage) {
    this.multiChatMessages.push(msg);
    if (this.multiChatMessages.length > 40) {
      this.multiChatMessages.shift();
    }
    this.renderMultiChat();
  }

  private renderMultiChat() {
    const els = this.multiChatMessages.map((m) => {
      const row = document.createElement('div');
      row.className = 'multi-chat-msg';
      const strong = document.createElement('strong');
      strong.style.color = getBoatSpec(m.boatId).hullAccentHex;
      strong.textContent = `${m.name}: `;
      const span = document.createElement('span');
      span.textContent = m.text;
      row.append(strong, span);
      return row;
    });
    this.elMultiChatList.replaceChildren(...els);
    this.elMultiChatList.scrollTop = this.elMultiChatList.scrollHeight;
  }

  public openMultiplayerModal(prefillCode?: string) {
    if (prefillCode) {
      this.inpMultiCode.value = prefillCode.trim().toUpperCase().slice(0, 6);
    }
    this.toggleMultiplayer(true);
  }

  public dismissWelcomeIfOpen() {
    if (!this.welcomeOpen) return;
    this.setWelcomeOpen(false);
    this.hasStartedOnce = true;
    this.btnStartEl.textContent = tr('Reprendre la navigation', 'Resume Sailing');
    this.btnApplySpotEl.classList.remove('hidden');
  }

  public toggleMultiplayer(force?: boolean) {
    this.multiOpen = force ?? !this.multiOpen;
    if (this.multiOpen && this.chartOpen) {
      this.toggleChart(false);
    }
    this.multiModal.classList.toggle('hidden', !this.multiOpen);
    if (this.multiOpen) {
      this.renderMultiplayerState();
    }
  }

  public setLiveWeatherState(
    active: boolean,
    loading: boolean,
    statusText = '',
    activeSkyPreset?: SkyCloudPresetId
  ): void {
    this.btnLiveWeather.classList.toggle('active', active);
    this.btnLiveWeather.disabled = loading;
    this.btnLiveWeather.textContent = loading
      ? tr('📡 Chargement…', '📡 Loading…')
      : active
        ? tr('📡 Météo réelle · ON', '📡 Live Weather · ON')
        : tr('📡 Météo réelle', '📡 Live Weather');
    if (statusText) {
      this.elLiveWeatherStatus.textContent = statusText;
      this.elLiveWeatherStatus.classList.remove('hidden');
    } else {
      this.elLiveWeatherStatus.textContent = '';
      this.elLiveWeatherStatus.classList.add('hidden');
    }
    if (activeSkyPreset) {
      this.root.querySelectorAll<HTMLButtonElement>('.sky-preset-btn').forEach((b) => {
        b.classList.toggle('active', b.dataset.sky === activeSkyPreset);
      });
    }
  }

  public syncEnvironmentControls(
    windSpeedKts: number,
    windDirDeg: number,
    timeOfDayHours: number,
    cloudCover: number,
    gustiness: number
  ) {
    const spdInput = this.root.querySelector<HTMLInputElement>('.inp-wind-spd');
    const timeInput = this.root.querySelector<HTMLInputElement>('.inp-time-of-day');
    const cloudsInput = this.root.querySelector<HTMLInputElement>('.inp-clouds');
    const gustsChk = this.root.querySelector<HTMLInputElement>('.chk-gusts');

    if (spdInput) spdInput.value = String(Math.round(windSpeedKts));
    this.elWindSpdReadout.textContent = `${Math.round(windSpeedKts)} ${tr('nds', 'kts')}`;
    this.windDirDeg = ((windDirDeg % 360) + 360) % 360;
    this.elWindRoseVal.textContent = `${Math.round(this.windDirDeg).toString().padStart(3, '0')}° · ${formatWindCardinal(this.windDirDeg)}`;

    if (timeInput) timeInput.value = String(timeOfDayHours);
    this.elTimeDayReadout.textContent = formatTimeWithPeriod(timeOfDayHours);

    const pct = Math.round(cloudCover * 100);
    if (cloudsInput) cloudsInput.value = String(pct);
    this.elCloudsReadout.textContent = `${pct}%`;

    if (gustsChk) gustsChk.checked = gustiness > 0.01;
    if (this.lastStateForChart) this.drawWindMiniMap(this.lastStateForChart);
  }

  public toggleChart(force?: boolean) {
    this.chartOpen = force ?? !this.chartOpen;
    this.chartDragging = false;
    this.chartDragMoved = false;
    this.chartCanvas.classList.remove('dragging');
    if (!this.chartOpen) {
      this.chartPendingTarget = null;
      this.chartStatusWarning = null;
      this.updateChartMoveButton();
    }
    this.chartModal.classList.toggle('hidden', !this.chartOpen);
    if (this.chartOpen && this.lastStateForChart) {
      this.drawNauticalChart(this.lastStateForChart);
    }
  }

  public update(
    s: SailingState,
    camMode: CameraMode,
    time: number,
    regattaSnap?: RegattaHudSnapshot,
    regattaStandings?: RegattaStanding[]
  ) {
    this.lastStateForChart = s;
    this.lastCamMode = camMode;
    if (regattaSnap) this.lastRegattaSnap = regattaSnap;
    if (time - this.lastTrackSample > 3.0) {
      this.lastTrackSample = time;
      this.track.push({ x: s.x, z: s.z });
      if (this.track.length > 350) this.track.shift();
    }

    const hdgDeg = ((Math.round((s.heading * 180) / Math.PI) % 360) + 360) % 360;
    this.elHeading.textContent = `${hdgDeg.toString().padStart(3, '0')}°`;
    this.elCamBadge.textContent =
      camMode === 'HELM' ? tr('BARRE (O)', 'HELM (O)') : 'DRONE (O)';
    if (s.autopilotOn) {
      const apDeg = ((Math.round((s.autopilotHeadingRad * 180) / Math.PI) % 360) + 360) % 360;
      this.elApBadge.textContent = `${tr('PILOTE', 'AP')} ${apDeg.toString().padStart(3, '0')}°`;
      this.elApBadge.classList.remove('hidden');
    } else {
      this.elApBadge.classList.add('hidden');
    }

    const cfg = getActiveMapConfig();
    if (cfg.id === 'fastnet') {
      this.elFastnetBadge.classList.remove('hidden');
      if (s.fastnetRoundingState === 'ROUNDED') {
        const bestSec = Math.round(s.fastnetBestTimeSec ?? s.fastnetTimerSec);
        const mm = Math.floor(bestSec / 60).toString().padStart(2, '0');
        const ss = (bestSec % 60).toString().padStart(2, '0');
        this.elFastnetBadge.textContent = `🏆 ${tr('FASTNET DOUBLÉ', 'FASTNET ROUNDED')} · ${mm}:${ss}`;
        this.elFastnetBadge.classList.add('rounded');
      } else {
        const brg = Math.round(s.fastnetBearingDeg).toString().padStart(3, '0');
        this.elFastnetBadge.textContent = `FASTNET ${s.fastnetDistNm.toFixed(1)} NM · ${brg}°`;
        this.elFastnetBadge.classList.remove('rounded');
      }
    } else {
      this.elFastnetBadge.classList.add('hidden');
    }

    const twdDeg = ((Math.round((s.trueWindDirRad * 180) / Math.PI) % 360) + 360) % 360;
    const awaDeg = (s.apparentWindAngleRad * 180) / Math.PI;
    const absAwa = Math.round(Math.abs(awaDeg));
    const stbdShort = tr('TD', 'STBD');
    const portShort = tr('BD', 'PORT');
    const appLbl =
      absAwa < 8
        ? tr('Debout', 'Head')
        : absAwa > 172
          ? tr('Arrière', 'Astern')
          : `${absAwa}° ${awaDeg >= 0 ? stbdShort : portShort}`;
    const ktsUnit = tr('nds', 'kts');
    this.elWindInfo.textContent = `${tr('Réel', 'True')} ${twdDeg}° · ${s.trueWindSpeedKts.toFixed(0)} ${ktsUnit} | App. ${appLbl} · ${s.apparentWindSpeedKts.toFixed(0)} ${ktsUnit}`;

    // Compass ring rotates -hdgDeg so TOP = boat bow ahead; needles sit directly at boat-relative TWA / AWA!
    const twaDeg = twdDeg - hdgDeg;
    this.compassRing.setAttribute('transform', `translate(48,48) rotate(${-hdgDeg})`);
    this.compassNeedleTrue.setAttribute('transform', `translate(48,48) rotate(${twaDeg.toFixed(1)})`);
    this.compassNeedleApp.setAttribute('transform', `translate(48,48) rotate(${awaDeg.toFixed(1)})`);
    if (this.awaDrawerOpen) {
      this.updateAwaDrawer(s, twaDeg, awaDeg, stbdShort, portShort, ktsUnit);
    }
    if (regattaSnap?.active) {
      this.compassNeedleMark.classList.remove('hidden');
      this.compassNeedleMark.setAttribute(
        'transform',
        `translate(48,48) rotate(${regattaSnap.relBearingDeg.toFixed(1)})`
      );
    } else {
      this.compassNeedleMark.classList.add('hidden');
    }
    this.updateRegattaHud(regattaSnap, regattaStandings);

    if (s.tack === 'STARBOARD') {
      this.elTack.textContent = tr('TRIBORD AMURE', 'STARBOARD TACK');
      this.elTack.className = 'tack-pill stbd';
      this.elSheetHint.textContent = tr('← Choquer | Border →', '← Ease | Sheet In →');
    } else {
      this.elTack.textContent = tr('BÂBORD AMURE', 'PORT TACK');
      this.elTack.className = 'tack-pill port';
      this.elSheetHint.textContent = tr('← Border | Choquer →', '← Sheet In | Ease →');
    }

    const speedSmall = document.createElement('small');
    speedSmall.textContent = ktsUnit;
    this.elSpeed.replaceChildren(document.createTextNode(`${s.speedKts.toFixed(1)} `), speedSmall);

    const depthSmall = document.createElement('small');
    depthSmall.textContent = 'm';
    this.elDepth.replaceChildren(document.createTextNode(`${s.depthUnderKeel.toFixed(1)} `), depthSmall);
    this.elDepth.className =
      s.depthUnderKeel < 3.2
        ? 'inst-val val-depth danger'
        : s.depthUnderKeel <= 28
          ? 'inst-val val-depth good-anchor'
          : 'inst-val val-depth';

    const heelDeg = Math.round((s.heel * 180) / Math.PI);
    const absHeelDeg = Math.abs(heelDeg);
    this.elHeel.textContent = `${absHeelDeg}° ${heelDeg > 1 ? stbdShort : heelDeg < -1 ? portShort : ''}`;
    this.elHeel.style.color =
      absHeelDeg >= 48 ? '#f87171' : absHeelDeg >= 32 ? '#f59e0b' : '';
    this.elHoist.textContent = `${Math.round(s.sailHoist * 100)}%`;
    const boatRigType = getBoatSpec(this.selectedBoatId).rigType;
    const isSchoonerSail = boatRigType === 'schooner';
    const isTopsailSchoonerSail = boatRigType === 'topsail_schooner';
    const isWheelBoat = getBoatSpec(this.selectedBoatId).helmType === 'wheel';
    this.elSailCfg.textContent =
      s.sailHoist < 0.03
        ? tr('À sec de toile', 'Bare Poles')
        : isTopsailSchoonerSail
          ? s.sailHoist <= 0.35
            ? tr('1 ris + Misaine + Trinquette', '1 Reef + Fore + Staysail')
            : s.sailHoist <= 0.61
              ? tr('Misaine + GV + Focs', 'Fore & Main + Headsails')
              : s.sailHoist <= 0.83
                ? tr('Toute toile (+ Hunier carré)', 'Full Rig (+ Square Fore-Topsail)')
                : tr('Grand pavois (+ Hunier & Voile d’étai)', 'All Plain Sail (+ Square & Fisherman)')
          : isSchoonerSail
            ? s.sailHoist <= 0.35
              ? tr('1 ris + Misaine + Trinquette', '1 Reef + Fore + Staysail')
              : s.sailHoist <= 0.63
                ? tr('Misaine + GV + Focs', 'Fore & Main + Headsails')
                : s.sailHoist <= 0.89
                  ? tr('Toute toile (+ Flèches GV & Misaine)', 'Full Rig (+ Main & Fore Topsails)')
                  : tr('Toute toile (+ Flèche GV & Voile d’étai)', 'Full Rig (+ Main Topsail & Fisherman)')
            : s.sailHoist <= 0.40
              ? tr('1 ris + Trinquette', '1 Reef + Staysail')
              : s.sailHoist <= 0.74
                ? tr('GV haute + Trinquette + Foc', 'Full Main + Staysail + Jib')
              : tr('Toute toile (+ Flèche & Clin-foc)', 'Full Rig (+ Topsail & Flying Jib)');
    this.elSheet.textContent = `${Math.round(s.mainSheet * 100)}%`;

    if (s.spinnakerTarget > 0.5) {
      if (s.spinnakerHoist > 0.92) {
        const poleTag = s.spinnakerPoleSide >= 0 ? stbdShort : portShort;
        this.elSpi.textContent = `${tr('À poste', 'Set')} (${poleTag})`;
      } else {
        this.elSpi.textContent = `${tr('Envoi', 'Hoisting')} ${Math.round(s.spinnakerHoist * 100)}%`;
      }
      this.elSpi.className = 'inst-val val-spi active';
    } else if (s.spinnakerHoist > 0.02) {
      this.elSpi.textContent = `${tr('Affale', 'Dousing')} ${Math.round(s.spinnakerHoist * 100)}%`;
      this.elSpi.className = 'inst-val val-spi active';
    } else {
      this.elSpi.textContent = tr('Off', 'Off');
      this.elSpi.className = 'inst-val val-spi';
    }

    const tillerNorm =
      isWheelBoat ? s.tillerAngle / 0.58 : -s.tillerAngle / 0.58;
    this.elTillerBar.style.left = `${50 + tillerNorm * 42}%`;

    const anchorLabels: Record<string, string> = {
      STOWED: tr('À poste', 'Stowed'),
      DROPPING: tr('Mouillage…', 'Dropping…'),
      ANCHORED: tr('Mouillée ✓', 'Anchored ✓'),
      RAISING: tr('Relevage…', 'Weighing…'),
      MOORED: tr('Au ponton ✓', 'Moored ✓'),
    };
    this.elAnchor.textContent = anchorLabels[s.anchorState];
    this.elAnchor.className =
      s.anchorState === 'ANCHORED' || s.anchorState === 'MOORED'
        ? 'inst-val val-anchor active'
        : 'inst-val val-anchor';

    this.motorGearState = s.motorGear;
    const motorActive = s.motorGear !== 0;
    const motorPct = Math.round(s.motorPower * 100);
    if (motorActive) {
      this.motorMenuEl.classList.add('hidden');
    }
    this.elMotor.textContent =
      s.motorGear === -1
        ? tr(`AR · ${motorPct}%`, `REV · ${motorPct}%`)
        : s.motorGear === 1
          ? tr(`AV · ${motorPct}%`, `FWD · ${motorPct}%`)
          : tr('Arrêté', 'Off');
    this.elMotor.className = motorActive ? 'inst-val val-motor active' : 'inst-val val-motor';
    this.motorThrottleWrapEl.classList.toggle('hidden', !motorActive);
    this.touchMotorThrottleEl.classList.toggle('hidden', !motorActive);
    if (motorActive && document.activeElement !== this.motorThrottleInputEl && document.activeElement !== this.touchMotorThrottleInputEl) {
      this.motorThrottleInputEl.value = String(motorPct);
      this.touchMotorThrottleInputEl.value = String(motorPct);
      this.touchMotorThrottleValEl.textContent = `${motorPct}%`;
    }

    this.btnTouchAnchor.classList.toggle('active-pill', s.anchorState === 'ANCHORED' || s.anchorState === 'MOORED');
    this.btnTouchMotor.classList.toggle('active-pill', s.motorGear !== 0);
    this.btnTouchAp.classList.toggle('active-pill', s.autopilotOn);

    if (s.statusToast) {
      this.toastEl.textContent = s.statusToast;
      this.toastEl.classList.remove('hidden');
    } else {
      this.toastEl.classList.add('hidden');
    }

    if (this.chartOpen) {
      this.drawNauticalChart(s);
    }
    this.drawWindMiniMap(s);
  }

  private drawWindMiniMap(s: SailingState) {
    const canvas = this.windRoseCanvas;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const w = canvas.width;
    const h = canvas.height;
    const r = w * 0.5;
    const cfg = getActiveMapConfig();
    const half = cfg.worldHalfSize;
    const fullSpan = half * 2;
    const zoom = cfg.id === 'solent' ? 3.2 : 4.2;
    const viewSpan = fullSpan / zoom;

    const base = this.ensureChartBaseCanvas();
    const srcRes = base.width;
    const sx = ((s.x - viewSpan * 0.5 + half) / fullSpan) * srcRes;
    const sy = ((s.z - viewSpan * 0.5 + half) / fullSpan) * srcRes;
    const sw = (viewSpan / fullSpan) * srcRes;

    ctx.clearRect(0, 0, w, h);
    ctx.save();
    ctx.beginPath();
    ctx.arc(r, r, r - 2, 0, Math.PI * 2);
    ctx.clip();

    ctx.drawImage(base, sx, sy, sw, sw, 0, 0, w, h);
    ctx.fillStyle = 'rgba(6, 16, 24, 0.25)';
    ctx.fillRect(0, 0, w, h);

    // Draw Fastnet lighthouse gold star on mini-map if nearby
    if (cfg.id === 'fastnet') {
      const fx = ((FASTNET_ROCK_POS.x - (s.x - viewSpan * 0.5)) / viewSpan) * w;
      const fy = ((FASTNET_ROCK_POS.z - (s.z - viewSpan * 0.5)) / viewSpan) * h;
      if (fx >= 0 && fx <= w && fy >= 0 && fy <= h) {
        ctx.fillStyle = '#ffd76e';
        ctx.beginPath();
        ctx.arc(fx, fy, 3.2, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Draw 3 crisp wind arrows blowing FROM windDirDeg across the mini-map toward downwind
    const fromRad = (this.windDirDeg * Math.PI) / 180;
    const flowDirX = -Math.sin(fromRad);
    const flowDirY = Math.cos(fromRad);
    const perpX = flowDirY;
    const perpY = -flowDirX;
    for (const offset of [-26, 0, 26]) {
      const cx = r + perpX * offset;
      const cy = r + perpY * offset;
      const x0 = cx - flowDirX * (offset === 0 ? 44 : 32);
      const y0 = cy - flowDirY * (offset === 0 ? 44 : 32);
      const x1 = cx + flowDirX * (offset === 0 ? 44 : 32);
      const y1 = cy + flowDirY * (offset === 0 ? 44 : 32);

      ctx.strokeStyle = offset === 0 ? 'rgba(94, 194, 230, 0.92)' : 'rgba(94, 194, 230, 0.45)';
      ctx.lineWidth = offset === 0 ? 2.2 : 1.4;
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.lineTo(x1, y1);
      ctx.stroke();

      // Arrowhead pointing downwind
      const tipX = x1;
      const tipY = y1;
      const backX = tipX - flowDirX * 7;
      const backY = tipY - flowDirY * 7;
      ctx.fillStyle = offset === 0 ? '#5ec2e6' : 'rgba(94, 194, 230, 0.6)';
      ctx.beginPath();
      ctx.moveTo(tipX, tipY);
      ctx.lineTo(backX + perpX * 4, backY + perpY * 4);
      ctx.lineTo(backX - perpX * 4, backY - perpY * 4);
      ctx.closePath();
      ctx.fill();
    }

    // Center boat silhouette pointing along live heading
    ctx.save();
    ctx.translate(r, r);
    ctx.rotate(s.heading);
    ctx.fillStyle = '#ffffff';
    ctx.strokeStyle = '#d9b56b';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(0, -11);
    ctx.lineTo(5, 6);
    ctx.lineTo(0, 3.5);
    ctx.lineTo(-5, 6);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();

    // Cardinal labels inside rim
    ctx.font = '700 9px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#ffd978';
    ctx.fillText('N', r, 10);
    ctx.fillStyle = '#bfd0da';
    ctx.fillText('S', r, h - 10);
    ctx.fillText('E', w - 10, r);
    ctx.fillText(tr('O', 'W'), 10, r);
    ctx.restore();

    // Draggable gold handle marking wind ORIGIN direction on the rim
    const handleX = r + Math.sin(fromRad) * (r - 6);
    const handleY = r - Math.cos(fromRad) * (r - 6);
    ctx.fillStyle = '#ffd978';
    ctx.strokeStyle = '#0c1821';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(handleX, handleY, 5.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }

  private renderBathymetryImage(w: number, h: number): ImageData {
    const cfg = getActiveMapConfig();
    const half = cfg.worldHalfSize;
    const tmpCanvas = document.createElement('canvas');
    tmpCanvas.width = w;
    tmpCanvas.height = h;
    const ctx = tmpCanvas.getContext('2d')!;

    // Always render 2D nautical charts & mini-maps with crisp schematic bathymetry & coastline outlines
    // (satellite orthophotos stay strictly on the 3D terrain so harbors & coves remain razor-clear to click).
    const img = ctx.createImageData(w, h);
    const span = half * 2;
    const maxLandElev = cfg.id === 'stbarth' ? 320 : cfg.id === 'fastnet' ? 240 : 140;
    const landFlags = new Uint8Array(w * h);

    for (let py = 0; py < h; py++) {
      const z = (py / (h - 1)) * span - half;
      for (let px = 0; px < w; px++) {
        const x = (px / (w - 1)) * span - half;
        const elev = getTerrainHeight(x, z);
        const idx = (py * w + px) * 4;
        if (elev > 0) {
          landFlags[py * w + px] = 1;
          const shade = Math.min(1, elev / maxLandElev);
          img.data[idx] = Math.round(74 + shade * 48);
          img.data[idx + 1] = Math.round(92 + shade * 42);
          img.data[idx + 2] = Math.round(64 + shade * 28);
        } else if (elev > -6) {
          img.data[idx] = 44;
          img.data[idx + 1] = 108;
          img.data[idx + 2] = 112;
        } else if (elev > -18) {
          img.data[idx] = 24;
          img.data[idx + 1] = 68;
          img.data[idx + 2] = 86;
        } else if (elev > -36) {
          img.data[idx] = 16;
          img.data[idx + 1] = 48;
          img.data[idx + 2] = 69;
        } else {
          img.data[idx] = 11;
          img.data[idx + 1] = 33;
          img.data[idx + 2] = 52;
        }
        img.data[idx + 3] = 255;
      }
    }

    // Crisp coastline contour outline for readability at all zoom levels
    for (let py = 1; py < h - 1; py++) {
      for (let px = 1; px < w - 1; px++) {
        const i = py * w + px;
        if (
          landFlags[i] === 1 &&
          (landFlags[i - 1] === 0 || landFlags[i + 1] === 0 || landFlags[i - w] === 0 || landFlags[i + w] === 0)
        ) {
          const p = i * 4;
          img.data[p] = 152;
          img.data[p + 1] = 166;
          img.data[p + 2] = 128;
        }
      }
    }
    return img;
  }

  private ensureChartBaseCanvas(): HTMLCanvasElement {
    if (this.chartBaseCanvas) return this.chartBaseCanvas;
    const res = 1408;
    const off = document.createElement('canvas');
    off.width = res;
    off.height = res;
    const octx = off.getContext('2d')!;
    octx.putImageData(this.renderBathymetryImage(res, res), 0, 0);
    this.chartBaseCanvas = off;
    return off;
  }

  private drawStartMap() {
    const cfg = getActiveMapConfig();
    const half = cfg.worldHalfSize;
    const baseCanvas = this.ensureChartBaseCanvas();
    const w = this.startMapCanvas.width;
    const h = this.startMapCanvas.height;
    const ctx = this.startMapCanvas.getContext('2d')!;

    const fullSpan = half * 2;
    const viewSpan = fullSpan / this.startZoom;
    const viewMinX = this.startCenterX - viewSpan * 0.5;
    const viewMinZ = this.startCenterZ - viewSpan * 0.5;

    const srcRes = baseCanvas.width;
    const sx = ((viewMinX + half) / fullSpan) * srcRes;
    const sy = ((viewMinZ + half) / fullSpan) * srcRes;
    const sw = (viewSpan / fullSpan) * srcRes;
    ctx.clearRect(0, 0, w, h);
    ctx.drawImage(baseCanvas, sx, sy, sw, sw, 0, 0, w, h);

    this.elStartZoomVal.textContent = `${this.startZoom.toFixed(1)}×`;

    const toPx = (wx: number, wz: number): [number, number] => [
      ((wx - viewMinX) / viewSpan) * w,
      ((wz - viewMinZ) / viewSpan) * h,
    ];

    // Show subtle landmark POIs when zoomed into the start map
    if (this.startZoom >= 2.0) {
      ctx.font = '600 10.5px system-ui, sans-serif';
      for (const poi of cfg.pois) {
        const [px, py] = toPx(poi.x, poi.z);
        if (px < -30 || px > w + 30 || py < -15 || py > h + 15) continue;
        ctx.fillStyle = poi.kind === 'lighthouse' ? 'rgba(255, 215, 110, 0.78)' : 'rgba(190, 224, 240, 0.65)';
        ctx.beginPath();
        ctx.arc(px, py, 3.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = 'rgba(224, 238, 246, 0.78)';
        ctx.fillText(tr(poi.name, poi.nameEn), px + 6, py + 3);
      }
    }

    for (const loc of cfg.startLocations) {
      const [px, py] = toPx(loc.x, loc.z);
      if (px < -60 || px > w + 60 || py < -20 || py > h + 20) continue;
      const isSelected = this.selection.kind === 'location' && this.selection.location.id === loc.id;
      const isHovered = this.hoveredPinId === loc.id;
      if (isHovered) {
        ctx.strokeStyle = 'rgba(255, 224, 140, 0.9)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(px, py, 13, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.fillStyle = isSelected ? '#ffd978' : loc.anchorMode === 'MOORED' ? '#70c4ff' : '#7ef2c8';
      ctx.beginPath();
      ctx.arc(px, py, isSelected || isHovered ? 8 : 5.5, 0, Math.PI * 2);
      ctx.fill();
      if (isSelected || isHovered) {
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.8;
        ctx.stroke();
      }
      ctx.font = isSelected || isHovered ? '700 13px system-ui, sans-serif' : '600 12px system-ui, sans-serif';
      ctx.fillStyle = isHovered ? '#ffe7a6' : '#eef5f8';
      const alignRight = loc.id === 'baltimore' || loc.id === 'crookhaven' || loc.id === 'cape-clear-north';
      const yOff = loc.id === 'cape-clear-north' ? -10 : loc.id === 'cape-clear-south' ? 15 : 4;
      const locLbl = tr(loc.shortLabel, loc.shortLabelEn);
      if (alignRight) {
        ctx.textAlign = 'right';
        ctx.fillText(locLbl, px - 10, py + yOff);
      } else {
        ctx.textAlign = 'left';
        ctx.fillText(locLbl, px + 10, py + yOff);
      }
    }
    ctx.textAlign = 'left';

    if (this.savedSession && (this.savedSession.mapId ?? 'kerrera') === cfg.id) {
      const [sxPx, syPx] = toPx(this.savedSession.x, this.savedSession.z);
      const isSelected = this.selection.kind === 'saved';
      const isHovered = this.hoveredPinId === 'saved';
      if (isHovered || isSelected) {
        ctx.strokeStyle = isSelected ? '#ffffff' : 'rgba(255, 224, 140, 0.9)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(sxPx, syPx, 13, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.fillStyle = isSelected ? '#ffd978' : '#70c4ff';
      ctx.beginPath();
      ctx.arc(sxPx, syPx, isSelected || isHovered ? 8 : 5.5, 0, Math.PI * 2);
      ctx.fill();
    }

    if (this.startHoverWorld && !this.hoveredPinId && getTerrainHeight(this.startHoverWorld.x, this.startHoverWorld.z) <= -2.8) {
      const [hx, hy] = toPx(this.startHoverWorld.x, this.startHoverWorld.z);
      ctx.strokeStyle = 'rgba(130, 235, 183, 0.72)';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(hx, hy, 8, 0, Math.PI * 2);
      ctx.stroke();
    }

    if (this.selection.kind === 'custom') {
      const [px, py] = toPx(this.selection.x, this.selection.z);
      ctx.strokeStyle = '#ffd978';
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.moveTo(px - 8, py - 8);
      ctx.lineTo(px + 8, py + 8);
      ctx.moveTo(px + 8, py - 8);
      ctx.lineTo(px - 8, py + 8);
      ctx.stroke();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(px, py, 10, 0, Math.PI * 2);
      ctx.stroke();
    }
  }

  private drawNauticalChart(s: SailingState) {
    const cfg = getActiveMapConfig();
    const half = cfg.worldHalfSize;
    const baseCanvas = this.ensureChartBaseCanvas();
    const w = this.chartCanvas.width;
    const h = this.chartCanvas.height;
    const ctx = this.chartCanvas.getContext('2d')!;

    const fullSpan = half * 2;
    const viewSpan = fullSpan / this.chartZoom;
    const viewMinX = this.chartCenterX - viewSpan * 0.5;
    const viewMinZ = this.chartCenterZ - viewSpan * 0.5;

    // Blit zoomed viewport sub-rectangle from crisp offscreen bathymetry canvas
    const srcRes = baseCanvas.width;
    const sx = ((viewMinX + half) / fullSpan) * srcRes;
    const sy = ((viewMinZ + half) / fullSpan) * srcRes;
    const sw = (viewSpan / fullSpan) * srcRes;
    ctx.clearRect(0, 0, w, h);
    ctx.drawImage(baseCanvas, sx, sy, sw, sw, 0, 0, w, h);

    const toPx = (wx: number, wz: number): [number, number] => [
      ((wx - viewMinX) / viewSpan) * w,
      ((wz - viewMinZ) / viewSpan) * h,
    ];

    // Adaptive nautical grid (NM steps across all 1:1 charts)
    const step =
      viewSpan > 22000
        ? 9260 // 5 NM
        : viewSpan > 11000
          ? 3704 // 2 NM
          : viewSpan > 5000
            ? 1852 // 1 NM
            : 926; // 0.5 NM
    const minG = Math.ceil(viewMinX / step) * step;
    const maxG = viewMinX + viewSpan;
    const minGz = Math.ceil(viewMinZ / step) * step;
    const maxGz = viewMinZ + viewSpan;

    ctx.strokeStyle = 'rgba(255,255,255,0.09)';
    ctx.lineWidth = 1;
    for (let gxW = minG; gxW <= maxG; gxW += step) {
      const [px] = toPx(gxW, 0);
      ctx.beginPath();
      ctx.moveTo(px, 0);
      ctx.lineTo(px, h);
      ctx.stroke();
    }
    for (let gzW = minGz; gzW <= maxGz; gzW += step) {
      const [, py] = toPx(0, gzW);
      ctx.beginPath();
      ctx.moveTo(0, py);
      ctx.lineTo(w, py);
      ctx.stroke();
    }

    // Fastnet 1 NM & 2 NM subtle tactical rounding rings
    if (cfg.id === 'fastnet') {
      const [fx, fy] = toPx(FASTNET_ROCK_POS.x, FASTNET_ROCK_POS.z);
      ctx.save();
      ctx.setLineDash([4, 4]);
      ctx.strokeStyle = 'rgba(240, 199, 110, 0.24)';
      ctx.lineWidth = 1;
      for (const nm of [1, 2]) {
        const rPx = ((nm * 1852) / viewSpan) * w;
        ctx.beginPath();
        ctx.arc(fx, fy, rPx, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.restore();
    }

    // Channel / Pantaenius buoys when zoomed in
    if (this.chartZoom >= 2.2) {
      for (const buoy of cfg.buoys) {
        const [px, py] = toPx(buoy.x, buoy.z);
        if (px < -10 || px > w + 10 || py < -10 || py > h + 10) continue;
        ctx.fillStyle = `#${buoy.color.toString(16).padStart(6, '0')}`;
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(px, py, 3, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
    }

    ctx.font = '600 11px system-ui, sans-serif';
    for (const poi of cfg.pois) {
      const [px, py] = toPx(poi.x, poi.z);
      if (px < -40 || px > w + 40 || py < -20 || py > h + 20) continue;
      if (poi.kind === 'harbor') {
        ctx.fillStyle = '#70c4ff';
        ctx.fillRect(px - 4.5, py - 4.5, 9, 9);
      } else {
        ctx.fillStyle =
          poi.kind === 'hazard' ? '#ff6b6b' : poi.kind === 'lighthouse' ? '#ffd76e' : poi.kind === 'headland' ? '#cbd5e1' : '#7ef2c8';
        ctx.beginPath();
        ctx.arc(px, py, 4.2, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = '#eef5f8';
      const rightLabel =
        poi.id === 'anse-cormoran' ||
        poi.id === 'mizen-head' ||
        poi.id === 'crookhaven' ||
        poi.id === 'baltimore-beacon' ||
        poi.id === 'spinnaker-tower' ||
        poi.id === 'spitbank-fort' ||
        poi.id === 'nomansland-fort' ||
        poi.id === 'horse-sand-fort';
      const poiLbl = tr(poi.name, poi.nameEn);
      if (rightLabel) {
        ctx.textAlign = 'right';
        ctx.fillText(poiLbl, px - 7, py + 4);
      } else if (poi.id === 'cap-phare' || poi.id === 'pantaenius-mark' || poi.id === 'cape-clear-south') {
        ctx.textAlign = 'left';
        ctx.fillText(poiLbl, px + 7, py + 12);
      } else {
        ctx.textAlign = 'left';
        ctx.fillText(poiLbl, px + 7, py + 4);
      }
    }
    ctx.textAlign = 'left';

    if (this.track.length > 1) {
      ctx.strokeStyle = 'rgba(240, 199, 110, 0.72)';
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      this.track.forEach((pt, idx) => {
        const [tx, ty] = toPx(pt.x, pt.z);
        if (idx === 0) ctx.moveTo(tx, ty);
        else ctx.lineTo(tx, ty);
      });
      ctx.stroke();
    }

    const [bx, by] = toPx(s.x, s.z);

    // Clickable preset start/anchorage rings on nautical chart
    for (const loc of cfg.startLocations) {
      const [lx, ly] = toPx(loc.x, loc.z);
      if (lx < -20 || lx > w + 20 || ly < -20 || ly > h + 20) continue;
      const isSel =
        this.chartPendingTarget?.kind === 'location' && this.chartPendingTarget.location.id === loc.id;
      ctx.strokeStyle = isSel ? '#ffd978' : 'rgba(130, 235, 183, 0.48)';
      ctx.lineWidth = isSel ? 2 : 1.2;
      ctx.beginPath();
      ctx.arc(lx, ly, isSel ? 9 : 6.5, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Selected reposition target & bearing line on chart
    if (this.chartPendingTarget && (this.chartPendingTarget.kind === 'custom' || this.chartPendingTarget.kind === 'location')) {
      const txW =
        this.chartPendingTarget.kind === 'location'
          ? this.chartPendingTarget.location.x
          : this.chartPendingTarget.x;
      const tzW =
        this.chartPendingTarget.kind === 'location'
          ? this.chartPendingTarget.location.z
          : this.chartPendingTarget.z;
      const [txPx, tyPx] = toPx(txW, tzW);

      ctx.save();
      ctx.setLineDash([5, 5]);
      ctx.strokeStyle = 'rgba(255, 217, 120, 0.85)';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(bx, by);
      ctx.lineTo(txPx, tyPx);
      ctx.stroke();
      ctx.restore();

      ctx.strokeStyle = '#ffd978';
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.moveTo(txPx - 7, tyPx - 7);
      ctx.lineTo(txPx + 7, tyPx + 7);
      ctx.moveTo(txPx + 7, tyPx - 7);
      ctx.lineTo(txPx - 7, tyPx + 7);
      ctx.stroke();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.arc(txPx, tyPx, 10, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Regatta course overlay on Nautical Chart (N) — shared progressive leg rendering
    if (this.lastRegattaSnap?.active && this.lastRegattaSnap.layout) {
      this.drawProgressiveRegattaCourse(ctx, s, this.lastRegattaSnap, toPx, false);
    }

    for (const rb of this.chartRemoteBoats) {
      const [rx, ry] = toPx(rb.x, rb.z);
      if (rx < -24 || rx > w + 24 || ry < -24 || ry > h + 24) continue;
      ctx.save();
      ctx.translate(rx, ry);
      ctx.rotate(rb.heading);
      ctx.fillStyle = rb.accentHex;
      ctx.strokeStyle = '#0b141c';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(0, -9);
      ctx.lineTo(5.5, 6.5);
      ctx.lineTo(0, 3.8);
      ctx.lineTo(-5.5, 6.5);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.restore();

      const lbl = `${rb.name} · ${rb.speedKts.toFixed(1)}`;
      ctx.font = '700 10px system-ui, sans-serif';
      const tw = ctx.measureText(lbl).width;
      ctx.fillStyle = 'rgba(8, 17, 25, 0.82)';
      ctx.fillRect(rx + 8, ry - 15, tw + 8, 15);
      ctx.strokeStyle = rb.accentHex;
      ctx.lineWidth = 1;
      ctx.strokeRect(rx + 8, ry - 15, tw + 8, 15);
      ctx.fillStyle = '#f4efe3';
      ctx.fillText(lbl, rx + 12, ry - 4);
    }

    ctx.save();
    ctx.translate(bx, by);
    ctx.rotate(s.heading);
    ctx.fillStyle = '#ffffff';
    ctx.strokeStyle = '#d9b56b';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(0, -10);
    ctx.lineTo(6, 7);
    ctx.lineTo(0, 4);
    ctx.lineTo(-6, 7);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();

    // Dynamic nautical scale bar (bottom-left)
    const targetScaleM = viewSpan * 0.22;
    const scaleCandidates = [
      { m: 9260, lbl: '5 NM' },
      { m: 3704, lbl: '2 NM' },
      { m: 1852, lbl: '1 NM' },
      { m: 926, lbl: '0.5 NM' },
      { m: 370.4, lbl: '0.2 NM' },
      { m: 185.2, lbl: '0.1 NM' },
    ];
    let chosenScale = scaleCandidates[scaleCandidates.length - 1];
    for (const c of scaleCandidates) {
      if (c.m <= targetScaleM * 1.35) {
        chosenScale = c;
        break;
      }
    }
    const barPx = (chosenScale.m / viewSpan) * w;
    const sbX = 16;
    const sbY = h - 18;
    ctx.fillStyle = 'rgba(8, 17, 25, 0.72)';
    ctx.fillRect(sbX - 6, sbY - 18, barPx + 12, 26);
    ctx.strokeStyle = '#f0c76e';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(sbX, sbY - 4);
    ctx.lineTo(sbX, sbY);
    ctx.lineTo(sbX + barPx, sbY);
    ctx.lineTo(sbX + barPx, sbY - 4);
    ctx.stroke();
    ctx.font = '700 10.5px system-ui, sans-serif';
    ctx.fillStyle = '#f6efe0';
    ctx.fillText(chosenScale.lbl, sbX + 2, sbY - 6);

    // Toolbar zoom readout & live cursor / pending target status
    this.elChartZoomVal.textContent = `${this.chartZoom.toFixed(1)}×`;
    if (this.chartStatusWarning) {
      this.elChartStatus.textContent = this.chartStatusWarning;
    } else if (this.chartHoverWorld) {
      const hHover = getTerrainHeight(this.chartHoverWorld.x, this.chartHoverWorld.z);
      const posDesc =
        hHover > 0
          ? `${tr('Terre', 'Land')} +${hHover.toFixed(0)} m`
          : `${tr('Sonde', 'Depth')} ${(-hHover).toFixed(1)} m`;
      if (cfg.id === 'fastnet') {
        const dxF = FASTNET_ROCK_POS.x - this.chartHoverWorld.x;
        const dzF = FASTNET_ROCK_POS.z - this.chartHoverWorld.z;
        const dNm = Math.hypot(dxF, dzF) / 1852;
        this.elChartStatus.textContent = tr(
          `${posDesc} · ${dNm.toFixed(2)} NM du Fastnet · Clic viser / Double-clic replacer`,
          `${posDesc} · ${dNm.toFixed(2)} NM from Fastnet · Click target / Double-click move`
        );
      } else {
        this.elChartStatus.textContent = tr(
          `${posDesc} · Clic viser / Double-clic replacer`,
          `${posDesc} · Click to target / Double-click to move`
        );
      }
    } else if (
      this.chartPendingTarget &&
      (this.chartPendingTarget.kind === 'custom' || this.chartPendingTarget.kind === 'location')
    ) {
      const txW =
        this.chartPendingTarget.kind === 'location'
          ? this.chartPendingTarget.location.x
          : this.chartPendingTarget.x;
      const tzW =
        this.chartPendingTarget.kind === 'location'
          ? this.chartPendingTarget.location.z
          : this.chartPendingTarget.z;
      const distM = Math.hypot(txW - s.x, tzW - s.z);
      const brg = ((Math.round((Math.atan2(txW - s.x, -(tzW - s.z)) * 180) / Math.PI) % 360) + 360) % 360;
      const distStr = `${(distM / 1852).toFixed(2)} NM`;
      const dTarget = Math.max(0, -getTerrainHeight(txW, tzW));
      this.elChartStatus.textContent = tr(
        `Cible : ${distStr} au ${brg.toString().padStart(3, '0')}° · Sonde ${dTarget.toFixed(1)} m`,
        `Target: ${distStr} brg ${brg.toString().padStart(3, '0')}° · Depth ${dTarget.toFixed(1)} m`
      );
    } else if (cfg.id === 'fastnet') {
      const brg = Math.round(s.fastnetBearingDeg).toString().padStart(3, '0');
      this.elChartStatus.textContent = tr(
        `Fastnet Rock : ${s.fastnetDistNm.toFixed(2)} NM au ${brg}° · Clic viser / Double-clic replacer`,
        `Fastnet Rock: ${s.fastnetDistNm.toFixed(2)} NM brg ${brg}° · Click target / Double-click move`
      );
    } else {
      this.elChartStatus.textContent = tr(
        'Molette zoomer · Glisser déplacer · Clic viser / Double-clic replacer',
        'Scroll to zoom · Drag to pan · Click to target / Double-click to move'
      );
    }
  }

  private drawProgressiveRegattaCourse(
    ctx: CanvasRenderingContext2D,
    s: SailingState,
    snap: RegattaHudSnapshot,
    toPx: (wx: number, wz: number) => [number, number],
    compact: boolean
  ) {
    const lay = snap.layout;
    if (!lay) return;
    const line = lay.line;
    const [bx, by] = toPx(s.x, s.z);
    const [scx, scy] = toPx(line.centerX, line.centerZ);
    const [p1x, p1y] = toPx(line.portPinX, line.portPinZ);
    const [p2x, p2y] = toPx(line.rcBoatX, line.rcBoatZ);

    // Ordered leg vertices: [StartCenter, Buoy(seq[0]), Buoy(seq[1]), ..., FinishCenter]
    const pts: [number, number][] = [[scx, scy]];
    for (const bIdx of lay.sequence) {
      const b = lay.buoys[bIdx];
      pts.push(toPx(b.x, b.z));
    }
    pts.push([scx, scy]);

    // Draw each leg progressively: solid white if validated, bright orange if active, grey dashed if upcoming
    for (let i = 0; i < pts.length - 1; i++) {
      const [ax, ay] = pts[i];
      const [cx, cy] = pts[i + 1];
      const isDone =
        snap.status === 'FINISHED' || (snap.status === 'RACING' && i < snap.nextMarkIdx);
      const isCurrent = snap.status === 'RACING' && i === snap.nextMarkIdx;

      ctx.save();
      if (isDone) {
        ctx.setLineDash([]);
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = compact ? 2.6 : 2.6;
      } else if (isCurrent) {
        ctx.setLineDash([6, 4]);
        ctx.strokeStyle = '#ff9234';
        ctx.lineWidth = compact ? 2.1 : 2.2;
      } else {
        ctx.setLineDash([4, 4]);
        ctx.strokeStyle = 'rgba(155, 174, 190, 0.56)';
        ctx.lineWidth = compact ? 1.5 : 1.8;
      }
      ctx.beginPath();
      ctx.moveTo(ax, ay);
      ctx.lineTo(cx, cy);
      ctx.stroke();
      ctx.restore();
    }

    // Start / Finish line + subtle directional crossing chevron showing start direction
    ctx.save();
    ctx.strokeStyle = '#ffd978';
    ctx.lineWidth = compact ? 2.4 : 2.4;
    ctx.beginPath();
    ctx.moveTo(p1x, p1y);
    ctx.lineTo(p2x, p2y);
    ctx.stroke();

    const dirLen = compact ? 14 : 18;
    const [adx, ady] = toPx(
      line.centerX + line.courseDirX * 90,
      line.centerZ + line.courseDirZ * 90
    );
    const vx = adx - scx;
    const vy = ady - scy;
    const vNorm = Math.max(1e-4, Math.hypot(vx, vy));
    const ux = vx / vNorm;
    const uy = vy / vNorm;
    const tipX = scx + ux * dirLen;
    const tipY = scy + uy * dirLen;
    const backX = scx - ux * (dirLen * 0.45);
    const backY = scy - uy * (dirLen * 0.45);
    ctx.strokeStyle = 'rgba(255, 224, 130, 0.9)';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(backX, backY);
    ctx.lineTo(tipX, tipY);
    ctx.lineTo(tipX - ux * 5 - uy * 3.8, tipY - uy * 5 + ux * 3.8);
    ctx.moveTo(tipX, tipY);
    ctx.lineTo(tipX - ux * 5 + uy * 3.8, tipY - uy * 5 - ux * 3.8);
    ctx.stroke();
    ctx.restore();

    // Yellow pin buoy (port) & Navy/Cyan RC Boat (starboard)
    ctx.fillStyle = '#ffd21f';
    ctx.strokeStyle = '#0b141c';
    ctx.lineWidth = 1.3;
    ctx.beginPath();
    ctx.arc(p1x, p1y, compact ? 4 : 5, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    const rcSize = compact ? 3.5 : 4.5;
    ctx.fillStyle = '#38bdf8';
    ctx.fillRect(p2x - rcSize, p2y - rcSize, rcSize * 2, rcSize * 2);
    ctx.strokeRect(p2x - rcSize, p2y - rcSize, rcSize * 2, rcSize * 2);

    // Course buoys: white/green validated if all visits done, glowing orange if next active target, muted if upcoming
    const activeMarkWorld = snap.activeMarkWorld;
    lay.buoys.forEach((b, bIdx) => {
      const [mx, my] = toPx(b.x, b.z);
      const visits = lay.sequence
        .map((seqVal, pos) => (seqVal === bIdx ? pos : -1))
        .filter((pos) => pos >= 0);
      const isActive =
        snap.status === 'RACING' &&
        activeMarkWorld &&
        Math.hypot(b.x - activeMarkWorld.x, b.z - activeMarkWorld.z) < 5;
      const allVisitsDone =
        snap.status === 'FINISHED' ||
        (snap.status === 'RACING' && visits.length > 0 && visits.every((v) => v < snap.nextMarkIdx));
      const someVisitDone =
        snap.status === 'RACING' && visits.some((v) => v < snap.nextMarkIdx);

      if (isActive) {
        ctx.save();
        ctx.strokeStyle = 'rgba(255, 146, 52, 0.95)';
        ctx.lineWidth = 2.0;
        ctx.beginPath();
        ctx.arc(mx, my, compact ? 9.5 : 12.5, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }

      ctx.fillStyle = allVisitsDone ? '#ffffff' : isActive ? '#ff5a14' : someVisitDone ? '#f08a38' : '#7b8fa1';
      ctx.strokeStyle = allVisitsDone ? '#34d399' : '#ffffff';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(mx, my, compact ? 5.6 : 6.4, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = allVisitsDone ? '#0b141c' : '#ffffff';
      ctx.font = `800 ${compact ? 8 : 9}px system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.fillText(allVisitsDone ? '✓' : b.shortLabel, mx, my + 2.8);
    });
    ctx.textAlign = 'left';

    // Dotted bearing helper from boat to active target (start line, buoy, or finish line)
    if (activeMarkWorld && snap.status !== 'FINISHED') {
      const [ax, ay] = toPx(activeMarkWorld.x, activeMarkWorld.z);
      ctx.save();
      ctx.setLineDash([3, 4]);
      ctx.strokeStyle = 'rgba(255, 166, 77, 0.72)';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(bx, by);
      ctx.lineTo(ax, ay);
      ctx.stroke();
      ctx.restore();
    }
  }

  private drawRegattaMiniMap(s: SailingState, snap: RegattaHudSnapshot) {
    const lay = snap.layout;
    if (!lay) return;
    const w = this.regMiniCanvas.width;
    const h = this.regMiniCanvas.height;
    const ctx = this.regMiniCanvas.getContext('2d')!;

    // Compute square world bounding box containing the entire course + line + player boat + padding
    let minX = Math.min(lay.line.portPinX, lay.line.rcBoatX, s.x);
    let maxX = Math.max(lay.line.portPinX, lay.line.rcBoatX, s.x);
    let minZ = Math.min(lay.line.portPinZ, lay.line.rcBoatZ, s.z);
    let maxZ = Math.max(lay.line.portPinZ, lay.line.rcBoatZ, s.z);
    for (const b of lay.buoys) {
      minX = Math.min(minX, b.x);
      maxX = Math.max(maxX, b.x);
      minZ = Math.min(minZ, b.z);
      maxZ = Math.max(maxZ, b.z);
    }
    if (lay.courseId === 'forts') {
      minX = Math.min(minX, SOLENT_LANDMARKS.spitbankFort.x);
      maxX = Math.max(maxX, SOLENT_LANDMARKS.spitbankFort.x);
      minZ = Math.min(minZ, SOLENT_LANDMARKS.spitbankFort.z);
      maxZ = Math.max(maxZ, SOLENT_LANDMARKS.spitbankFort.z);
      if (lay.length === 'long') {
        minX = Math.min(minX, SOLENT_LANDMARKS.nomanslandFort.x);
        maxX = Math.max(maxX, SOLENT_LANDMARKS.nomanslandFort.x);
        minZ = Math.min(minZ, SOLENT_LANDMARKS.nomanslandFort.z);
        maxZ = Math.max(maxZ, SOLENT_LANDMARKS.nomanslandFort.z);
      }
    }

    const cxW = (minX + maxX) * 0.5;
    const czW = (minZ + maxZ) * 0.5;
    // Quantize bounds mildly to stabilize coastline cache while expanding if player sails wide
    const rawSpan = Math.max(1300, maxX - minX, maxZ - minZ) * 1.38;
    const qSpan = Math.ceil(rawSpan / 250) * 250;
    const qCx = Math.round(cxW / 120) * 120;
    const qCz = Math.round(czW / 120) * 120;
    const vMinX = qCx - qSpan * 0.5;
    const vMinZ = qCz - qSpan * 0.5;

    const bgKey = `${snap.raceId}:${qCx}:${qCz}:${qSpan}`;
    if (!this.regMiniBgCanvas || this.regMiniBgKey !== bgKey) {
      this.regMiniBgKey = bgKey;
      const off = this.regMiniBgCanvas ?? document.createElement('canvas');
      off.width = 98;
      off.height = 98;
      const octx = off.getContext('2d')!;
      const img = octx.createImageData(off.width, off.height);
      for (let py = 0; py < off.height; py++) {
        const wz = vMinZ + ((py + 0.5) / off.height) * qSpan;
        for (let px = 0; px < off.width; px++) {
          const wx = vMinX + ((px + 0.5) / off.width) * qSpan;
          const elev = getTerrainHeight(wx, wz);
          const idx = (py * off.width + px) * 4;
          if (elev > 0) {
            img.data[idx] = 52;
            img.data[idx + 1] = 74;
            img.data[idx + 2] = 56;
          } else if (elev > -6) {
            img.data[idx] = 28;
            img.data[idx + 1] = 72;
            img.data[idx + 2] = 86;
          } else {
            img.data[idx] = 12;
            img.data[idx + 1] = 36;
            img.data[idx + 2] = 56;
          }
          img.data[idx + 3] = 255;
        }
      }
      octx.putImageData(img, 0, 0);
      this.regMiniBgCanvas = off;
    }

    ctx.clearRect(0, 0, w, h);
    ctx.drawImage(this.regMiniBgCanvas, 0, 0, w, h);

    const toPx = (wx: number, wz: number): [number, number] => [
      ((wx - vMinX) / qSpan) * w,
      ((wz - vMinZ) / qSpan) * h,
    ];

    // Draw sea forts on Forts course so skippers see them in context
    if (lay.courseId === 'forts') {
      const forts = [
        SOLENT_LANDMARKS.spitbankFort,
        SOLENT_LANDMARKS.nomanslandFort,
        SOLENT_LANDMARKS.horseSandFort,
      ];
      for (const f of forts) {
        const [fx, fy] = toPx(f.x, f.z);
        if (fx < -12 || fx > w + 12 || fy < -12 || fy > h + 12) continue;
        ctx.fillStyle = '#94a3b8';
        ctx.strokeStyle = '#1e293b';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.arc(fx, fy, 4.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
    }

    // Progressive white (validated) / orange (current) / grey (remaining) course lines + buoys + start line
    this.drawProgressiveRegattaCourse(ctx, s, snap, toPx, true);

    // Remote multiplayer boats on mini-map
    for (const rb of this.chartRemoteBoats) {
      const [rx, ry] = toPx(rb.x, rb.z);
      if (rx < -10 || rx > w + 10 || ry < -10 || ry > h + 10) continue;
      ctx.save();
      ctx.translate(rx, ry);
      ctx.rotate(rb.heading);
      ctx.fillStyle = rb.accentHex;
      ctx.strokeStyle = '#0b141c';
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.moveTo(0, -6);
      ctx.lineTo(4, 4.5);
      ctx.lineTo(-4, 4.5);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }

    // Player's own boat arrow (crisp white + gold outline, rotated to bow heading)
    const [bx, by] = toPx(s.x, s.z);
    ctx.save();
    ctx.translate(bx, by);
    ctx.rotate(s.heading);
    ctx.fillStyle = '#ffffff';
    ctx.strokeStyle = '#f0c76e';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(0, -8.5);
    ctx.lineTo(5.2, 6);
    ctx.lineTo(0, 3.2);
    ctx.lineTo(-5.2, 6);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();

    // Subtle North indicator + true wind arrow in top-left / top-right corners
    ctx.fillStyle = 'rgba(255, 217, 120, 0.85)';
    ctx.font = '800 9px system-ui, sans-serif';
    ctx.fillText('N', 6, 12);

    ctx.save();
    ctx.translate(w - 14, 14);
    ctx.rotate(s.trueWindDirRad);
    ctx.strokeStyle = '#5ec2e6';
    ctx.fillStyle = '#5ec2e6';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(0, -7);
    ctx.lineTo(0, 6);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, 8);
    ctx.lineTo(-3, 3);
    ctx.lineTo(3, 3);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  private updateAwaDrawer(
    s: SailingState,
    twaDegRaw: number,
    awaDeg: number,
    stbdShort: string,
    portShort: string,
    ktsUnit: string
  ) {
    const absAwaDeg = Math.abs(awaDeg);
    const roundedAwa = Math.round(absAwaDeg);
    const twaWrapped = ((((twaDegRaw + 180) % 360) + 360) % 360) - 180;
    const absTwa = Math.round(Math.abs(twaWrapped));

    // Hero AWA + AWS digital readouts
    if (roundedAwa < 5) {
      this.elAwaHeroDeg.textContent = `0° ${tr('Debout', 'Head')}`;
      this.elAwaHeroDeg.className = 'awa-hero-deg neutral';
    } else if (roundedAwa > 175) {
      this.elAwaHeroDeg.textContent = `180° ${tr('Arrière', 'Astern')}`;
      this.elAwaHeroDeg.className = 'awa-hero-deg neutral';
    } else {
      this.elAwaHeroDeg.textContent = `${roundedAwa}° ${awaDeg >= 0 ? stbdShort : portShort}`;
      this.elAwaHeroDeg.className = awaDeg >= 0 ? 'awa-hero-deg stbd' : 'awa-hero-deg port';
    }
    this.elAwaHeroSpd.textContent = `${s.apparentWindSpeedKts.toFixed(1)} ${ktsUnit}`;

    // Secondary telemetry: True Wind, Leeward Drift (Dérive), Sail Angle of Attack (α)
    this.elAwaTwaVal.textContent = `${absTwa}° · ${s.trueWindSpeedKts.toFixed(0)}`;

    const moving = s.speedKts > 0.35 && s.speedForwardMs > 0.1;
    const leewayRad = moving ? Math.atan2(s.speedLeewayMs, Math.max(0.15, s.speedForwardMs)) : 0;
    const leewayDeg = Math.min(89, Math.round(Math.abs((leewayRad * 180) / Math.PI)));
    const driftKts = Math.abs(s.speedLeewayMs) / 0.514444;
    if (moving && (leewayDeg >= 1 || driftKts >= 0.15)) {
      this.elAwaLeewayVal.textContent = `${leewayDeg}° · ${driftKts.toFixed(1)}`;
      this.elAwaLeewayVal.style.color =
        leewayDeg >= 16 ? '#f87171' : leewayDeg >= 9 ? '#f59e0b' : '#9ed4e8';
    } else {
      this.elAwaLeewayVal.textContent = '0°';
      this.elAwaLeewayVal.style.color = '#9ed4e8';
    }

    const alphaDeg = Math.max(0, (Math.abs(s.apparentWindAngleRad) - Math.abs(s.boomAngle)) * (180 / Math.PI));
    const isRunning = absAwaDeg > 132;
    if (s.sailHoist < 0.04) {
      this.elAwaTrimVal.textContent = '—';
      this.elAwaTrimVal.style.color = '#8fa4b3';
    } else if (isRunning) {
      this.elAwaTrimVal.textContent = tr('Portant', 'Run');
      this.elAwaTrimVal.style.color = '#d9b56b';
    } else if (s.luffFactor > 0.18) {
      this.elAwaTrimVal.textContent = `${Math.round(alphaDeg)}° ${tr('Fas.', 'Luff')}`;
      this.elAwaTrimVal.style.color = '#7dd3fc';
    } else if (alphaDeg >= 16.5 && alphaDeg <= 25.0) {
      this.elAwaTrimVal.textContent = `${Math.round(alphaDeg)}° ✓`;
      this.elAwaTrimVal.style.color = '#5be09d';
    } else if (alphaDeg > 28.0) {
      this.elAwaTrimVal.textContent = `${Math.round(alphaDeg)}° !`;
      this.elAwaTrimVal.style.color = '#fb923c';
    } else {
      this.elAwaTrimVal.textContent = `${Math.round(alphaDeg)}°`;
      this.elAwaTrimVal.style.color = '#e6eef3';
    }

    // High-DPI 224x224 tactical Apparent Wind dial
    const ctx = this.awaDialCanvas.getContext('2d');
    if (!ctx) return;
    const size = 224;
    const cx = size * 0.5;
    const cy = size * 0.5;
    const rOuter = 96;
    ctx.setTransform(2, 0, 0, 2, 0, 0);
    ctx.clearRect(0, 0, size, size);

    // Dial background & brass bezel
    const bgGrad = ctx.createRadialGradient(cx, cy - 12, 10, cx, cy, rOuter + 6);
    bgGrad.addColorStop(0, '#0f2536');
    bgGrad.addColorStop(1, '#07121c');
    ctx.fillStyle = bgGrad;
    ctx.beginPath();
    ctx.arc(cx, cy, rOuter + 4, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(217, 181, 107, 0.45)';
    ctx.lineWidth = 1.6;
    ctx.stroke();

    // No-Go zone (±32° ahead)
    ctx.fillStyle = 'rgba(232, 78, 78, 0.10)';
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.arc(cx, cy, rOuter - 2, -Math.PI * 0.5 - (32 * Math.PI) / 180, -Math.PI * 0.5 + (32 * Math.PI) / 180);
    ctx.closePath();
    ctx.fill();

    // Close-hauled tactical sectors: Port (-60..-30 red) & Starboard (+30..+60 green)
    ctx.lineCap = 'round';
    ctx.lineWidth = 5;
    ctx.strokeStyle = 'rgba(232, 78, 78, 0.58)';
    ctx.beginPath();
    ctx.arc(cx, cy, rOuter - 7, -Math.PI * 0.5 - (60 * Math.PI) / 180, -Math.PI * 0.5 - (30 * Math.PI) / 180);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(68, 204, 126, 0.58)';
    ctx.beginPath();
    ctx.arc(cx, cy, rOuter - 7, -Math.PI * 0.5 + (30 * Math.PI) / 180, -Math.PI * 0.5 + (60 * Math.PI) / 180);
    ctx.stroke();

    // Concentric guide rings & axes
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
    ctx.lineWidth = 1;
    for (const r of [60, 34]) {
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    ctx.moveTo(cx, cy - rOuter + 14);
    ctx.lineTo(cx, cy + rOuter - 14);
    ctx.moveTo(cx - rOuter + 14, cy);
    ctx.lineTo(cx + rOuter - 14, cy);
    ctx.stroke();
    ctx.setLineDash([]);

    // Graduated 10° / 30° tick marks & boat-relative degree labels
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (let deg = 0; deg < 360; deg += 10) {
      const rad = (deg * Math.PI) / 180;
      const isMajor = deg % 30 === 0;
      const rIn = isMajor ? rOuter - 9 : rOuter - 5;
      ctx.strokeStyle = deg === 0 ? '#ffd978' : isMajor ? 'rgba(220, 232, 240, 0.55)' : 'rgba(160, 182, 198, 0.25)';
      ctx.lineWidth = deg === 0 ? 2 : isMajor ? 1.3 : 0.9;
      ctx.beginPath();
      ctx.moveTo(cx + Math.sin(rad) * rIn, cy - Math.cos(rad) * rIn);
      ctx.lineTo(cx + Math.sin(rad) * rOuter, cy - Math.cos(rad) * rOuter);
      ctx.stroke();

      if (isMajor) {
        const relDeg = deg <= 180 ? deg : 360 - deg;
        const rLbl = rOuter - 19;
        ctx.font = deg === 0 ? '800 10px system-ui, sans-serif' : '700 9.5px system-ui, sans-serif';
        ctx.fillStyle =
          deg === 0
            ? '#ffd978'
            : deg > 0 && deg < 180
              ? 'rgba(130, 232, 178, 0.82)'
              : deg > 180
                ? 'rgba(244, 146, 146, 0.82)'
                : 'rgba(180, 198, 210, 0.78)';
        ctx.fillText(deg === 0 ? '0°' : String(relDeg), cx + Math.sin(rad) * rLbl, cy - Math.cos(rad) * rLbl);
      }
    }

    // Highlighted AWA sweep arc from bow (0°) to current AWA
    const awaRad = s.apparentWindAngleRad;
    if (Math.abs(awaRad) > 0.03) {
      const a0 = -Math.PI * 0.5;
      const a1 = a0 + awaRad;
      const ccw = awaRad < 0;
      ctx.fillStyle = awaRad >= 0 ? 'rgba(68, 204, 126, 0.12)' : 'rgba(232, 78, 78, 0.12)';
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.arc(cx, cy, 58, a0, a1, ccw);
      ctx.closePath();
      ctx.fill();

      ctx.strokeStyle = 'rgba(240, 199, 110, 0.78)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(cx, cy, 58, a0, a1, ccw);
      ctx.stroke();
    }

    // Leeward Drift (Course Over Ground) dashed vector when drifting >= 2°
    if (moving && leewayDeg >= 2) {
      const len = 64;
      ctx.save();
      ctx.strokeStyle = leewayDeg >= 12 ? 'rgba(245, 158, 11, 0.88)' : 'rgba(125, 211, 252, 0.78)';
      ctx.lineWidth = 1.8;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx + Math.sin(leewayRad) * len, cy - Math.cos(leewayRad) * len);
      ctx.stroke();
      ctx.setLineDash([]);
      // Small arrow tip on COG vector
      const tipX = cx + Math.sin(leewayRad) * len;
      const tipY = cy - Math.cos(leewayRad) * len;
      ctx.translate(tipX, tipY);
      ctx.rotate(leewayRad);
      ctx.fillStyle = leewayDeg >= 12 ? '#f59e0b' : '#7dd3fc';
      ctx.beginPath();
      ctx.moveTo(0, -5);
      ctx.lineTo(-3.5, 3);
      ctx.lineTo(3.5, 3);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }

    // Enlarged Top-Down Boat Silhouette (bow UP)
    ctx.save();
    ctx.translate(cx, cy);
    // Bowsprit
    ctx.strokeStyle = '#d9b56b';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(0, -34);
    ctx.lineTo(0, -47);
    ctx.stroke();

    // Hull outline & warm teak deck
    ctx.beginPath();
    ctx.moveTo(0, -37);
    ctx.bezierCurveTo(10, -24, 13.5, -4, 11.5, 24);
    ctx.lineTo(8.5, 35);
    ctx.lineTo(-8.5, 35);
    ctx.lineTo(-11.5, 24);
    ctx.bezierCurveTo(-13.5, -4, -10, -24, 0, -37);
    ctx.closePath();
    ctx.fillStyle = '#3b2c1f';
    ctx.fill();
    ctx.strokeStyle = '#e2c07a';
    ctx.lineWidth = 1.7;
    ctx.stroke();

    // Subtle deck center plank & cockpit recess
    ctx.strokeStyle = 'rgba(240, 214, 162, 0.25)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, -32);
    ctx.lineTo(0, 31);
    ctx.stroke();

    ctx.fillStyle = 'rgba(10, 22, 32, 0.65)';
    ctx.strokeStyle = 'rgba(217, 181, 107, 0.45)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(-5.5, 11, 11, 17, 3);
    ctx.fill();
    ctx.stroke();

    // Mast position(s) + Live Animated Boom & Sail Camber
    const trimRigType = getBoatSpec(this.selectedBoatId).rigType;
    const isSchooner = trimRigType === 'schooner' || trimRigType === 'topsail_schooner';
    const mainMastY = isSchooner ? -4 : -13;
    const boomLen = isSchooner ? 35 : 42;
    const leewardSign = s.apparentWindAngleRad >= 0 ? -1 : 1;

    if (s.sailHoist > 0.03) {
      const sailColor =
        s.luffFactor > 0.18
          ? '#7dd3fc'
          : !isRunning && alphaDeg >= 16.5 && alphaDeg <= 25.0
            ? '#6ee7b7'
            : !isRunning && alphaDeg > 28.0
              ? '#fb923c'
              : '#f6efe0';

      const drawSail = (my: number, len: number) => {
        const bx = Math.sin(s.boomAngle) * len;
        const by = my + Math.cos(s.boomAngle) * len;
        const camber = (4.5 + Math.min(5.5, s.windPressure * 4.5)) * (1 - s.luffFactor * 0.55);
        const nx = leewardSign * Math.cos(s.boomAngle);
        const ny = -leewardSign * Math.sin(s.boomAngle);
        const ctrlX = bx * 0.48 + nx * camber;
        const ctrlY = my + (by - my) * 0.48 + ny * camber;

        // Curved sail foil
        ctx.strokeStyle = sailColor;
        ctx.lineWidth = 3.2;
        ctx.lineCap = 'round';
        if (s.luffFactor > 0.22) ctx.setLineDash([4, 3]);
        ctx.beginPath();
        ctx.moveTo(0, my);
        ctx.quadraticCurveTo(ctrlX, ctrlY, bx, by);
        ctx.stroke();
        ctx.setLineDash([]);

        // Spar / boom chord
        ctx.strokeStyle = '#c99b52';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(0, my);
        ctx.lineTo(bx, by);
        ctx.stroke();
      };

      drawSail(mainMastY, boomLen);
      if (isSchooner) {
        drawSail(-20, 22);
      }
      if (trimRigType === 'topsail_schooner' && s.sailHoist > 0.60) {
        const tackSign = s.apparentWindAngleRad >= 0 ? 1 : -1;
        const braceMag = Math.min(0.94, Math.max(0, (Math.PI - Math.abs(s.apparentWindAngleRad)) * 0.44));
        const yYaw = tackSign * braceMag * (1.06 - 0.28 * s.mainSheet);
        const yx = Math.cos(yYaw) * 14;
        const yy = -Math.sin(yYaw) * 14;
        ctx.strokeStyle = '#e8c47a';
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.moveTo(-yx, -20 - yy);
        ctx.lineTo(yx, -20 + yy);
        ctx.stroke();
      }
    }

    // Mast dot(s)
    ctx.fillStyle = '#f6efe0';
    ctx.beginPath();
    ctx.arc(0, mainMastY, 2.6, 0, Math.PI * 2);
    ctx.fill();
    if (isSchooner) {
      ctx.beginPath();
      ctx.arc(0, -20, 2.3, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();

    // True Wind rim pointer (cyan triangle on outer bezel)
    const twaRad = (twaWrapped * Math.PI) / 180;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(twaRad);
    ctx.fillStyle = '#5ec2e6';
    ctx.strokeStyle = '#07121c';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, -(rOuter + 3));
    ctx.lineTo(5.5, -(rOuter - 8));
    ctx.lineTo(-5.5, -(rOuter - 8));
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();

    // Bold Apparent Wind Arrow pointing INTO the boat (gold)
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(awaRad);
    ctx.strokeStyle = '#ffd166';
    ctx.fillStyle = '#ffd166';
    ctx.shadowColor = 'rgba(255, 209, 102, 0.55)';
    ctx.shadowBlur = 8;
    ctx.lineWidth = 3.6;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(0, -(rOuter + 1));
    ctx.lineTo(0, -56);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, -45);
    ctx.lineTo(7, -59);
    ctx.lineTo(-7, -59);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  public get gamepadOpen(): boolean {
    return this.gamepadModal.isOpen;
  }

  public closeGamepadModal() {
    this.gamepadModal.close();
  }

  public triggerStartOrResume() {
    if (this.welcomeOpen) {
      this.btnStartEl.click();
    }
  }

  public setGamepadUiState(mode: InputMode, family: GamepadFamily, connected: boolean, id: string) {
    this.gamepadModal.setStatus(connected, family, id);
    this.btnGamepadHud.style.borderColor = connected ? 'rgba(126, 242, 169, 0.72)' : '';
    this.btnGamepadHud.style.color = connected ? '#7ef2a9' : '';
    if (this.inputMode !== mode || this.gamepadFamily !== family) {
      this.inputMode = mode;
      this.gamepadFamily = family;
      this.refreshControlsLegend();
    }
  }

  private refreshControlsLegend() {
    const legend = this.root.querySelector('.controls-legend');
    if (!legend) return;
    if (this.inputMode === 'gamepad') {
      const g = getGamepadLabels(this.gamepadFamily);
      this.setChildPairs(
        legend,
        [
          { strong: g.ls, text: tr('Barrer', 'Steer') },
          { strong: g.rs, text: tr('Regarder', 'Look around') },
          { strong: `${g.lt}/${g.rt}`, text: tr('Choquer / Border', 'Ease / Sheet') },
          { strong: `${g.dpad} ↑/↓`, text: tr('Hisser / Affaler', 'Hoist / Lower') },
          { strong: g.x, text: 'Spinnaker' },
          { strong: g.y, text: tr('Drone / Barre', 'Drone / Helm') },
          { strong: `${g.dpad} ←/→`, text: 'Zoom' },
          { strong: g.a, text: tr('Ancre / Ponton', 'Anchor / Cast off') },
          { strong: `${g.lb}/${g.rb}`, text: tr('Moteur Ar / Av', 'Engine Rev / Fwd') },
          { strong: g.b, text: tr('Pilote auto', 'Autopilot') },
          { strong: g.view, text: tr('Carte', 'Chart') },
          { strong: g.menu, text: 'Menu' },
        ],
        'span'
      );
      return;
    }

    this.setChildPairs(
      legend,
      [
        { strong: tr('Souris G/D', 'Mouse L/R'), text: tr('Barrer', 'Steer') },
        { strong: tr('Clic G/D', 'Drag'), text: tr('Regarder', 'Look around') },
        { strong: '← / →', text: tr('Border / Choquer', 'Sheet In / Ease') },
        { strong: '↑ / ↓', text: tr('Hisser / Affaler', 'Hoist / Lower') },
        { strong: 'S', text: 'Spinnaker' },
        { strong: tr('Espace', 'Space'), text: tr('Pause', 'Pause') },
        { strong: 'O', text: tr('Drone / Barre', 'Drone / Helm') },
        { strong: tr('Molette / Z', 'Wheel / Z'), text: 'Zoom' },
        { strong: 'A / Ctrl+A', text: tr('Ancre / Ponton', 'Anchor / Cast off') },
        { strong: 'M / Shift+M', text: tr('Moteur Av / Ar', 'Engine Fwd / Rev') },
        { strong: 'P', text: tr('Pilote auto', 'Autopilot') },
        { strong: 'W', text: tr('Essuie-glace', 'Wiper') },
        { strong: 'N', text: tr('Carte', 'Chart') },
        { strong: tr('Échap', 'Esc'), text: 'Menu' },
      ],
      'span'
    );
  }
}
