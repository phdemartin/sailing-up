export type GamepadFamily = 'xbox' | 'playstation' | 'nintendo';
export type InputMode = 'kbm' | 'gamepad';

export interface GamepadSettings {
  enabled: boolean;                             // Disabled by default so uncalibrated flight sticks / HOTAS never spin the camera
  deadzone: number;                             // 0.05..0.35
  cameraSensitivity: number;                    // 0.4..2.2
  invertSteer: boolean;
  rumbleEnabled: boolean;
  axisOffsets: [number, number, number, number]; // Neutral rest offsets for axes[0..3]
}

export interface GamepadButtonLabels {
  family: GamepadFamily;
  familyLabel: string;
  a: string;
  b: string;
  x: string;
  y: string;
  lb: string;
  rb: string;
  lt: string;
  rt: string;
  view: string;
  menu: string;
  l3: string;
  r3: string;
  ls: string;
  rs: string;
  dpad: string;
}

export interface GamepadFrame {
  connected: boolean;
  active: boolean;
  family: GamepadFamily;
  id: string;
  steerAxis: number;  // -1..+1 (port..stbd)
  sheetAxis: number;  // -1..+1 (ease..sheet in)
  hoistDir: number;   // -1..+1 (lower..hoist)
  zoomAxis: number;   // -1..+1 (out..in)
  camDx: number;      // pixel-equivalent look delta X
  camDy: number;      // pixel-equivalent look delta Y
  // Edge-triggered presses
  pressAnchor: boolean;
  pressAutopilot: boolean;
  pressSpinnaker: boolean;
  pressViewMode: boolean;
  pressEngineFwd: boolean;
  pressEngineRev: boolean;
  pressChart: boolean;
  pressMenu: boolean;
  pressCenterTiller: boolean;
  pressResetCamera: boolean;
  pressConfirm: boolean;
  pressBack: boolean;
}

export interface VirtualGamepadState {
  id?: string;
  axes: number[];
  buttons: Array<number | { pressed: boolean; value: number }>;
}

const STORAGE_KEY = 'sailing_up_gamepad_v1';

const DEFAULT_SETTINGS: GamepadSettings = {
  enabled: false,
  deadzone: 0.14,
  cameraSensitivity: 1.0,
  invertSteer: false,
  rumbleEnabled: true,
  axisOffsets: [0, 0, 0, 0],
};

export function detectGamepadFamily(id: string): GamepadFamily {
  const s = (id || '').toLowerCase();
  if (
    s.includes('playstation') ||
    s.includes('dualshock') ||
    s.includes('dualsense') ||
    s.includes('sony') ||
    s.includes('054c')
  ) {
    return 'playstation';
  }
  if (
    s.includes('nintendo') ||
    s.includes('pro controller') ||
    s.includes('joy-con') ||
    s.includes('057e')
  ) {
    return 'nintendo';
  }
  return 'xbox';
}

export function getGamepadLabels(family: GamepadFamily): GamepadButtonLabels {
  if (family === 'playstation') {
    return {
      family,
      familyLabel: 'PlayStation',
      a: '✕',
      b: '○',
      x: '□',
      y: '△',
      lb: 'L1',
      rb: 'R1',
      lt: 'L2',
      rt: 'R2',
      view: 'Share',
      menu: 'Options',
      l3: 'L3',
      r3: 'R3',
      ls: 'L-Stick',
      rs: 'R-Stick',
      dpad: 'D-Pad',
    };
  }
  if (family === 'nintendo') {
    return {
      family,
      familyLabel: 'Nintendo',
      a: 'B',
      b: 'A',
      x: 'Y',
      y: 'X',
      lb: 'L',
      rb: 'R',
      lt: 'ZL',
      rt: 'ZR',
      view: '−',
      menu: '+',
      l3: 'L3',
      r3: 'R3',
      ls: 'L-Stick',
      rs: 'R-Stick',
      dpad: 'D-Pad',
    };
  }
  return {
    family: 'xbox',
    familyLabel: 'Xbox / Steam Deck',
    a: 'A',
    b: 'B',
    x: 'X',
    y: 'Y',
    lb: 'LB',
    rb: 'RB',
    lt: 'LT',
    rt: 'RT',
    view: 'View',
    menu: 'Menu',
    l3: 'LS',
    r3: 'RS',
    ls: 'L-Stick',
    rs: 'R-Stick',
    dpad: 'D-Pad',
  };
}

function loadSettings(): GamepadSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS, axisOffsets: [0, 0, 0, 0] };
    const p = JSON.parse(raw) as Partial<GamepadSettings>;
    const rawOff = Array.isArray(p.axisOffsets) ? p.axisOffsets : [0, 0, 0, 0];
    const axisOffsets: [number, number, number, number] = [
      typeof rawOff[0] === 'number' && Number.isFinite(rawOff[0]) ? Math.max(-1, Math.min(1, rawOff[0])) : 0,
      typeof rawOff[1] === 'number' && Number.isFinite(rawOff[1]) ? Math.max(-1, Math.min(1, rawOff[1])) : 0,
      typeof rawOff[2] === 'number' && Number.isFinite(rawOff[2]) ? Math.max(-1, Math.min(1, rawOff[2])) : 0,
      typeof rawOff[3] === 'number' && Number.isFinite(rawOff[3]) ? Math.max(-1, Math.min(1, rawOff[3])) : 0,
    ];
    return {
      enabled: Boolean(p.enabled),
      deadzone: typeof p.deadzone === 'number' ? Math.max(0.05, Math.min(0.35, p.deadzone)) : DEFAULT_SETTINGS.deadzone,
      cameraSensitivity:
        typeof p.cameraSensitivity === 'number'
          ? Math.max(0.4, Math.min(2.2, p.cameraSensitivity))
          : DEFAULT_SETTINGS.cameraSensitivity,
      invertSteer: Boolean(p.invertSteer),
      rumbleEnabled: p.rumbleEnabled !== false,
      axisOffsets,
    };
  } catch {
    return { ...DEFAULT_SETTINGS, axisOffsets: [0, 0, 0, 0] };
  }
}

function saveSettings(s: GamepadSettings) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(s));
  } catch {
    // ignore storage quota errors
  }
}

export class GamepadController {
  public settings: GamepadSettings = loadSettings();
  public inputMode: InputMode = 'kbm';
  public connected = false;
  public family: GamepadFamily = 'xbox';
  public controllerId = '';
  public lastRawAxes: [number, number, number, number] = [0, 0, 0, 0];

  private prevButtons: boolean[] = new Array(18).fill(false);
  private lastRumbleMs = 0;
  private virtualState: VirtualGamepadState | null = null;

  private readonly onConnectionChange?: (connected: boolean, family: GamepadFamily, id: string) => void;
  private readonly onInputModeChange?: (mode: InputMode, family: GamepadFamily) => void;

  constructor(opts?: {
    onConnectionChange?: (connected: boolean, family: GamepadFamily, id: string) => void;
    onInputModeChange?: (mode: InputMode, family: GamepadFamily) => void;
  }) {
    this.onConnectionChange = opts?.onConnectionChange;
    this.onInputModeChange = opts?.onInputModeChange;

    window.addEventListener('gamepadconnected', (e) => {
      const gp = (e as GamepadEvent).gamepad;
      this.connected = true;
      this.controllerId = gp?.id || 'Standard Gamepad';
      this.family = detectGamepadFamily(this.controllerId);
      if (this.settings.enabled) {
        this.setInputMode('gamepad');
      }
      this.onConnectionChange?.(true, this.family, this.controllerId);
    });

    window.addEventListener('gamepaddisconnected', () => {
      const remaining = this.findActiveGamepad();
      if (!remaining) {
        this.connected = false;
        this.controllerId = '';
        this.prevButtons.fill(false);
        this.setInputMode('kbm');
        this.onConnectionChange?.(false, this.family, '');
      }
    });

    // Expose virtual gamepad hook for testing without physical hardware
    (window as unknown as Record<string, unknown>).__setVirtualGamepad = (state: VirtualGamepadState | null) => {
      const wasConnected = this.connected;
      this.virtualState = state;
      if (state) {
        this.connected = true;
        this.controllerId = state.id || 'Virtual Xbox 360 Controller';
        this.family = detectGamepadFamily(this.controllerId);
        this.setInputMode('gamepad');
        if (!wasConnected) {
          this.onConnectionChange?.(true, this.family, this.controllerId);
        }
      } else {
        this.connected = false;
        this.controllerId = '';
        this.prevButtons.fill(false);
        this.setInputMode('kbm');
        if (wasConnected) {
          this.onConnectionChange?.(false, this.family, '');
        }
      }
    };
  }

  public updateSettings(patch: Partial<GamepadSettings>) {
    const nextEnabled = typeof patch.enabled === 'boolean' ? patch.enabled : this.settings.enabled;
    const nextOffsets: [number, number, number, number] = patch.axisOffsets
      ? [
          Math.max(-1, Math.min(1, patch.axisOffsets[0] ?? 0)),
          Math.max(-1, Math.min(1, patch.axisOffsets[1] ?? 0)),
          Math.max(-1, Math.min(1, patch.axisOffsets[2] ?? 0)),
          Math.max(-1, Math.min(1, patch.axisOffsets[3] ?? 0)),
        ]
      : this.settings.axisOffsets;
    this.settings = {
      enabled: nextEnabled,
      deadzone:
        typeof patch.deadzone === 'number'
          ? Math.max(0.05, Math.min(0.35, patch.deadzone))
          : this.settings.deadzone,
      cameraSensitivity:
        typeof patch.cameraSensitivity === 'number'
          ? Math.max(0.4, Math.min(2.2, patch.cameraSensitivity))
          : this.settings.cameraSensitivity,
      invertSteer: typeof patch.invertSteer === 'boolean' ? patch.invertSteer : this.settings.invertSteer,
      rumbleEnabled: typeof patch.rumbleEnabled === 'boolean' ? patch.rumbleEnabled : this.settings.rumbleEnabled,
      axisOffsets: nextOffsets,
    };
    saveSettings(this.settings);
    if (!this.settings.enabled) {
      this.prevButtons.fill(false);
      this.setInputMode('kbm');
    } else if (this.connected) {
      this.setInputMode('gamepad');
    }
  }

  public calibrateNeutral(): [number, number, number, number] {
    // Read live raw axes immediately so the untouched rest position becomes exact neutral (0, 0, 0, 0)
    let axes: readonly number[] = this.lastRawAxes;
    if (this.virtualState) {
      axes = this.virtualState.axes;
    } else {
      const gp = this.findActiveGamepad();
      if (gp) axes = gp.axes;
    }
    const offsets: [number, number, number, number] = [
      Math.max(-1, Math.min(1, axes[0] ?? 0)),
      Math.max(-1, Math.min(1, axes[1] ?? 0)),
      Math.max(-1, Math.min(1, axes[2] ?? 0)),
      Math.max(-1, Math.min(1, axes[3] ?? 0)),
    ];
    this.updateSettings({ axisOffsets: offsets });
    return offsets;
  }

  public resetCalibration(): [number, number, number, number] {
    const zero: [number, number, number, number] = [0, 0, 0, 0];
    this.updateSettings({ axisOffsets: zero });
    return zero;
  }

  public notifyKeyboardOrMouseActivity() {
    if (this.inputMode !== 'kbm') {
      this.setInputMode('kbm');
    }
  }

  private setInputMode(next: InputMode) {
    if (this.inputMode === next) return;
    this.inputMode = next;
    this.onInputModeChange?.(next, this.family);
  }

  private findActiveGamepad(): Gamepad | null {
    if (typeof navigator === 'undefined' || typeof navigator.getGamepads !== 'function') return null;
    const pads = navigator.getGamepads();
    for (let i = 0; i < pads.length; i++) {
      const gp = pads[i];
      if (gp && gp.connected) return gp;
    }
    return null;
  }

  private applyDeadzone(raw: number, dz: number): number {
    const abs = Math.abs(raw);
    if (abs <= dz) return 0;
    const norm = (abs - dz) / Math.max(0.001, 1 - dz);
    return Math.sign(raw) * Math.min(1, norm);
  }

  public rumble(strongMagnitude: number, weakMagnitude: number, durationMs = 120) {
    if (!this.settings.rumbleEnabled || !this.connected) return;
    const now = performance.now();
    if (now - this.lastRumbleMs < 90) return;
    const gp = this.findActiveGamepad();
    if (!gp) return;
    const actuator = (gp as unknown as {
      vibrationActuator?: {
        playEffect?: (
          type: string,
          params: { startDelay: number; duration: number; weakMagnitude: number; strongMagnitude: number }
        ) => Promise<void>;
      };
    }).vibrationActuator;
    if (!actuator?.playEffect) return;
    this.lastRumbleMs = now;
    try {
      void actuator.playEffect('dual-rumble', {
        startDelay: 0,
        duration: Math.max(30, Math.min(450, durationMs)),
        weakMagnitude: Math.max(0, Math.min(1, weakMagnitude)),
        strongMagnitude: Math.max(0, Math.min(1, strongMagnitude)),
      });
    } catch {
      // ignore browsers without dual-rumble support
    }
  }

  public poll(dt: number): GamepadFrame {
    const empty: GamepadFrame = {
      connected: this.connected,
      active: false,
      family: this.family,
      id: this.controllerId,
      steerAxis: 0,
      sheetAxis: 0,
      hoistDir: 0,
      zoomAxis: 0,
      camDx: 0,
      camDy: 0,
      pressAnchor: false,
      pressAutopilot: false,
      pressSpinnaker: false,
      pressViewMode: false,
      pressEngineFwd: false,
      pressEngineRev: false,
      pressChart: false,
      pressMenu: false,
      pressCenterTiller: false,
      pressResetCamera: false,
      pressConfirm: false,
      pressBack: false,
    };

    let axes: readonly number[];
    let btnVals: number[];
    let btnPressed: boolean[];

    if (this.virtualState) {
      axes = this.virtualState.axes;
      btnVals = [];
      btnPressed = [];
      for (let i = 0; i < 18; i++) {
        const b = this.virtualState.buttons[i];
        if (typeof b === 'number') {
          btnVals.push(b);
          btnPressed.push(b > 0.5);
        } else if (b) {
          btnVals.push(b.value);
          btnPressed.push(b.pressed || b.value > 0.5);
        } else {
          btnVals.push(0);
          btnPressed.push(false);
        }
      }
    } else {
      const gp = this.findActiveGamepad();
      if (!gp) {
        if (this.connected) {
          this.connected = false;
          this.controllerId = '';
          this.prevButtons.fill(false);
          this.setInputMode('kbm');
          this.onConnectionChange?.(false, this.family, '');
        }
        return empty;
      }
      if (!this.connected) {
        this.connected = true;
        this.controllerId = gp.id || 'Standard Gamepad';
        this.family = detectGamepadFamily(this.controllerId);
        this.onConnectionChange?.(true, this.family, this.controllerId);
      }
      axes = gp.axes;
      btnVals = [];
      btnPressed = [];
      for (let i = 0; i < 18; i++) {
        const b = gp.buttons[i];
        btnVals.push(b ? b.value : 0);
        btnPressed.push(b ? b.pressed || b.value > 0.5 : false);
      }
    }

    this.lastRawAxes = [axes[0] ?? 0, axes[1] ?? 0, axes[2] ?? 0, axes[3] ?? 0];

    // If controller input is disabled (default), ignore all axes & buttons so uncalibrated joysticks/throttles never hijack steering or camera!
    if (!this.settings.enabled) {
      this.prevButtons.fill(false);
      return empty;
    }

    const dz = this.settings.deadzone;
    const off = this.settings.axisOffsets;
    const rawLx = this.applyDeadzone(Math.max(-1, Math.min(1, (axes[0] ?? 0) - off[0])), dz);
    const rawRx = this.applyDeadzone(Math.max(-1, Math.min(1, (axes[2] ?? 0) - off[2])), dz);
    const rawRy = this.applyDeadzone(Math.max(-1, Math.min(1, (axes[3] ?? 0) - off[3])), dz);

    // Quadratic response curve on left stick for fine course adjustments + full helm authority
    let steerAxis = Math.sign(rawLx) * Math.pow(Math.abs(rawLx), 1.45);
    if (this.settings.invertSteer) steerAxis = -steerAxis;

    // Triggers (LT = ease out [-1], RT = sheet in [+1])
    const lt = btnVals[6] > 0.08 ? btnVals[6] : 0;
    const rt = btnVals[7] > 0.08 ? btnVals[7] : 0;
    const sheetAxis = Math.max(-1, Math.min(1, rt - lt));

    // D-Pad Up/Down = Hoist/Lower sails, Left/Right = Zoom Out/In
    const hoistDir = (btnPressed[12] ? 1 : 0) - (btnPressed[13] ? 1 : 0);
    const zoomAxis = (btnPressed[15] ? 1 : 0) - (btnPressed[14] ? 1 : 0);

    // Right stick smooth 360° camera look/orbit
    const camSpeed = 300 * this.settings.cameraSensitivity * dt;
    const camDx = Math.sign(rawRx) * Math.pow(Math.abs(rawRx), 1.35) * camSpeed;
    const camDy = Math.sign(rawRy) * Math.pow(Math.abs(rawRy), 1.35) * camSpeed;

    const justPressed = (idx: number) => btnPressed[idx] && !this.prevButtons[idx];

    const anyActivity =
      Math.abs(rawLx) > 0 ||
      Math.abs(rawRx) > 0 ||
      Math.abs(rawRy) > 0 ||
      lt > 0 ||
      rt > 0 ||
      btnPressed.some(Boolean);

    if (anyActivity) {
      this.setInputMode('gamepad');
    }

    const frame: GamepadFrame = {
      connected: true,
      active: anyActivity,
      family: this.family,
      id: this.controllerId,
      steerAxis,
      sheetAxis,
      hoistDir,
      zoomAxis,
      camDx,
      camDy,
      pressAnchor: justPressed(0),
      pressAutopilot: justPressed(1),
      pressSpinnaker: justPressed(2),
      pressViewMode: justPressed(3),
      pressEngineRev: justPressed(4),
      pressEngineFwd: justPressed(5),
      pressChart: justPressed(8),
      pressMenu: justPressed(9),
      pressCenterTiller: justPressed(10),
      pressResetCamera: justPressed(11),
      pressConfirm: justPressed(0),
      pressBack: justPressed(1),
    };

    for (let i = 0; i < 18; i++) {
      this.prevButtons[i] = btnPressed[i];
    }

    return frame;
  }
}
