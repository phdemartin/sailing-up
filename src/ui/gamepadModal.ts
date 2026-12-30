import { getLang } from '../i18n';
import { GamepadFamily, GamepadSettings, getGamepadLabels } from '../input/gamepad';

export interface GamepadModalCallbacks {
  getSettings: () => GamepadSettings;
  onUpdateSettings: (patch: Partial<GamepadSettings>) => void;
  onTestRumble: () => void;
  onCalibrateNeutral: () => [number, number, number, number];
  onResetCalibration: () => [number, number, number, number];
}

const I18N = {
  fr: {
    title: 'Contrôles Manette / Joystick',
    connected: 'Connectée et active',
    connectedDisabled: 'Détectée (désactivée)',
    notConnected: 'Aucune manette détectée — branchez une manette Xbox, PlayStation ou Steam Deck',
    enableLabel: 'Activer la manette / joystick',
    enableHint: 'Désactivé par défaut pour éviter qu’un joystick ou throttle de vol non calibré ne fasse tourner la caméra.',
    calibTitle: 'Calibration du point neutre',
    calibDesc: 'Ne touchez à rien : laissez tous les sticks, manettes et gaz au repos, puis cliquez sur Calibrer.',
    calibBtn: '🎯 Calibrer le neutre (OK)',
    calibReset: '↺ Réinitialiser',
    calibDone: 'Point neutre calibré',
    calibOffsets: 'Décalage neutre',
    mappingTitle: 'Raccourcis en navigation',
    settingsTitle: 'Réglages manette',
    steer: 'Barrer (lofer / abattre)',
    camera: 'Caméra 360° (barre / drone)',
    sheet: 'Choquer / Border les écoutes',
    hoist: 'Hisser / Affaler les voiles',
    zoom: 'Zoomer / Dézoomer',
    anchor: 'Mouiller / Remonter l’ancre',
    autopilot: 'Pilote automatique',
    spinnaker: 'Spinnaker ON / OFF',
    view: 'Basculer Vue Barre / Drone',
    engine: 'Moteur Arrière / Avant',
    chart: 'Carte marine',
    menu: 'Menu / Pause',
    center: 'Centrer la barre / Recentrer vue',
    deadzone: 'Zone morte des sticks',
    sensitivity: 'Sensibilité caméra',
    invertSteer: 'Inverser la barre (stick gauche)',
    rumble: 'Vibrations (vagues, ancre, échouage)',
    testRumble: 'Tester vibration',
    virtualPadOpen: '🕹 Manette virtuelle (test)',
    virtualPadClose: '✕ Fermer manette virtuelle',
    close: 'Fermer',
    autoSwitch: 'La barre de raccourcis en bas bascule automatiquement entre Clavier/Souris et Manette dès que vous utilisez l’un ou l’autre.',
  },
  en: {
    title: 'Controller / Joystick Controls',
    connected: 'Connected & active',
    connectedDisabled: 'Detected (disabled)',
    notConnected: 'No controller detected — connect an Xbox, PlayStation, or Steam Deck gamepad',
    enableLabel: 'Enable controller / joystick',
    enableHint: 'Disabled by default so an uncalibrated flight stick or HOTAS throttle never spins the camera.',
    calibTitle: 'Neutral Center Calibration',
    calibDesc: 'Do not touch anything: leave all sticks, throttles, and levers at rest, then click Calibrate.',
    calibBtn: '🎯 Calibrate Neutral (OK)',
    calibReset: '↺ Reset',
    calibDone: 'Neutral position calibrated',
    calibOffsets: 'Neutral offset',
    mappingTitle: 'Sailing Controls',
    settingsTitle: 'Controller Settings',
    steer: 'Steer (luff / bear away)',
    camera: '360° Camera look / orbit',
    sheet: 'Ease / Sheet in sails',
    hoist: 'Hoist / Lower sails',
    zoom: 'Zoom out / in',
    anchor: 'Drop / Raise anchor',
    autopilot: 'Autopilot toggle',
    spinnaker: 'Spinnaker ON / OFF',
    view: 'Switch Helm / Drone view',
    engine: 'Engine Reverse / Forward',
    chart: 'Nautical chart',
    menu: 'Menu / Pause',
    center: 'Center helm / Reset camera',
    deadzone: 'Stick deadzone',
    sensitivity: 'Camera sensitivity',
    invertSteer: 'Invert steering (left stick)',
    rumble: 'Haptic rumble (waves, anchor, grounding)',
    testRumble: 'Test rumble',
    virtualPadOpen: '🕹 Virtual Gamepad (test)',
    virtualPadClose: '✕ Close Virtual Gamepad',
    close: 'Close',
    autoSwitch: 'The bottom shortcut bar automatically switches between Keyboard/Mouse and Controller whenever you touch either.',
  },
  es: {
    title: 'Controles de Mando / Joystick',
    connected: 'Conectado y activo',
    connectedDisabled: 'Detectado (desactivado)',
    notConnected: 'Ningún mando detectado — conecta un mando Xbox, PlayStation o Steam Deck',
    enableLabel: 'Activar mando / joystick',
    enableHint: 'Desactivado por defecto para evitar que un joystick o acelerador sin calibrar gire la cámara.',
    calibTitle: 'Calibración de punto neutro',
    calibDesc: 'No toques nada: deja todos los sticks, palancas y mandos en reposo y pulsa Calibrar.',
    calibBtn: '🎯 Calibrar neutro (OK)',
    calibReset: '↺ Restablecer',
    calibDone: 'Punto neutro calibrado',
    calibOffsets: 'Desplazamiento neutro',
    mappingTitle: 'Controles de navegación',
    settingsTitle: 'Ajustes del mando',
    steer: 'Timón (orzar / arribar)',
    camera: 'Cámara 360° (timón / dron)',
    sheet: 'Lascar / Cazar escotas',
    hoist: 'Izar / Arriar velas',
    zoom: 'Alejar / Acercar zoom',
    anchor: 'Fondear / Levar ancla',
    autopilot: 'Piloto automático',
    spinnaker: 'Spinnaker ON / OFF',
    view: 'Cambiar vista Timón / Dron',
    engine: 'Motor Atrás / Avante',
    chart: 'Carta náutica',
    menu: 'Menú / Pausa',
    center: 'Centrar timón / Centrar cámara',
    deadzone: 'Zona muerta de joysticks',
    sensitivity: 'Sensibilidad de cámara',
    invertSteer: 'Invertir timón (stick izquierdo)',
    rumble: 'Vibración (olas, ancla, varada)',
    testRumble: 'Probar vibración',
    virtualPadOpen: '🕹 Mando virtual (prueba)',
    virtualPadClose: '✕ Cerrar mando virtual',
    close: 'Cerrar',
    autoSwitch: 'La barra de atajos inferior cambia automáticamente entre Teclado/Ratón y Mando en cuanto usas uno u otro.',
  },
} as const;

export class GamepadModal {
  public isOpen = false;
  private readonly overlay: HTMLElement;
  private readonly card: HTMLElement;
  private readonly cb: GamepadModalCallbacks;
  private connected = false;
  private family: GamepadFamily = 'xbox';
  private controllerId = '';
  private virtualPadEl: HTMLElement | null = null;
  private virtualFamily: GamepadFamily = 'xbox';
  private virtualAxes = [0, 0, 0, 0];
  private virtualButtons = new Array<number>(18).fill(0);
  private readonly parentEl: HTMLElement;

  constructor(parent: HTMLElement, cb: GamepadModalCallbacks) {
    this.parentEl = parent;
    this.cb = cb;
    this.overlay = document.createElement('div');
    this.overlay.className = 'gp-modal-overlay hidden';
    this.overlay.style.cssText =
      'position:fixed;inset:0;z-index:920;pointer-events:auto;display:flex;align-items:center;justify-content:center;background:rgba(5,10,18,0.72);backdrop-filter:blur(6px);padding:16px;';

    this.card = document.createElement('div');
    this.card.className = 'glass gp-modal-card';
    this.card.style.cssText =
      'width:min(680px,96vw);max-height:90vh;overflow-y:auto;padding:18px 22px;border-radius:14px;color:#edf2f7;border:1px solid rgba(226,184,87,0.38);';

    this.overlay.appendChild(this.card);
    parent.appendChild(this.overlay);

    this.overlay.addEventListener('click', (e) => {
      if (e.target === this.overlay) this.close();
    });
    this.render();
  }

  public setStatus(connected: boolean, family: GamepadFamily, id: string) {
    this.connected = connected;
    this.family = family;
    this.controllerId = id;
    if (this.isOpen) this.render();
  }

  public open() {
    this.isOpen = true;
    this.render();
    this.overlay.classList.remove('hidden');
  }

  public close() {
    this.isOpen = false;
    this.overlay.classList.add('hidden');
  }

  public toggle() {
    if (this.isOpen) this.close();
    else this.open();
  }

  public refreshLang() {
    if (this.isOpen) this.render();
  }

  private render() {
    const lang = getLang();
    const t = I18N[lang] ?? I18N.en;
    const lbl = getGamepadLabels(this.family);
    const s = this.cb.getSettings();

    const rows: Array<[string, string]> = [
      [lbl.ls, t.steer],
      [lbl.rs, t.camera],
      [`${lbl.lt} / ${lbl.rt}`, t.sheet],
      [`${lbl.dpad} ↑ / ↓`, t.hoist],
      [`${lbl.dpad} ← / →`, t.zoom],
      [lbl.a, t.anchor],
      [lbl.b, t.autopilot],
      [lbl.x, t.spinnaker],
      [lbl.y, t.view],
      [`${lbl.lb} / ${lbl.rb}`, t.engine],
      [lbl.view, t.chart],
      [lbl.menu, t.menu],
      [`${lbl.l3} / ${lbl.r3}`, t.center],
    ];

    const statusBadge = this.connected
      ? s.enabled
        ? `<span style="display:inline-flex;align-items:center;gap:6px;padding:3px 10px;border-radius:999px;background:rgba(46,204,113,0.18);border:1px solid rgba(46,204,113,0.5);color:#7ef2a9;font-size:12px;">● ${t.connected} · ${lbl.familyLabel}</span>`
        : `<span style="display:inline-flex;align-items:center;gap:6px;padding:3px 10px;border-radius:999px;background:rgba(244,211,126,0.15);border:1px solid rgba(244,211,126,0.48);color:#f4d37e;font-size:12px;">◐ ${t.connectedDisabled} · ${lbl.familyLabel}</span>`
      : `<span style="display:inline-flex;align-items:center;gap:6px;padding:3px 10px;border-radius:999px;background:rgba(255,255,255,0.07);border:1px solid rgba(255,255,255,0.18);color:#b8c7d9;font-size:12px;">○ ${t.notConnected}</span>`;

    const idLine =
      this.connected && this.controllerId
        ? `<div style="font-size:11px;color:#9ab0c7;margin-top:4px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${this.controllerId.replace(/</g, '&lt;')}</div>`
        : '';

    const fmtOff = (v: number) => `${v >= 0 ? '+' : ''}${v.toFixed(2)}`;
    const offStr = `LX ${fmtOff(s.axisOffsets[0])} · RX ${fmtOff(s.axisOffsets[2])} · RY ${fmtOff(s.axisOffsets[3])}`;

    this.card.innerHTML = `
      <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:10px;">
        <h3 style="margin:0;font-size:17px;color:#f4d37e;letter-spacing:0.03em;">🎮 ${t.title}</h3>
        <button type="button" class="icon-btn gp-btn-close" title="${t.close}">✕</button>
      </div>
      <div style="margin-bottom:10px;">${statusBadge}${idLine}</div>

      <div style="padding:10px 12px;border-radius:9px;background:${s.enabled ? 'rgba(46,204,113,0.10)' : 'rgba(244,211,126,0.08)'};border:1px solid ${s.enabled ? 'rgba(46,204,113,0.40)' : 'rgba(244,211,126,0.35)'};margin-bottom:12px;">
        <label style="display:flex;align-items:center;gap:9px;font-size:13px;font-weight:600;color:#fff;cursor:pointer;">
          <input type="checkbox" class="gp-chk-enable" ${s.enabled ? 'checked' : ''} style="width:16px;height:16px;" />
          <span>${t.enableLabel}</span>
        </label>
        <div style="font-size:11.5px;color:#b8c7d9;margin-top:4px;line-height:1.4;">${t.enableHint}</div>
      </div>

      <div style="padding:10px 12px;border-radius:9px;background:rgba(255,255,255,0.04);border:1px solid rgba(255,255,255,0.11);margin-bottom:14px;">
        <div style="font-size:11px;text-transform:uppercase;letter-spacing:0.08em;color:#e2b857;margin-bottom:4px;">${t.calibTitle}</div>
        <div style="font-size:12px;color:#cbd7e6;margin-bottom:8px;line-height:1.4;">${t.calibDesc}</div>
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button type="button" class="icon-btn gp-btn-calibrate" style="font-size:12px;padding:5px 12px;border-color:rgba(126,242,169,0.55);color:#7ef2a9;">${t.calibBtn}</button>
            <button type="button" class="icon-btn gp-btn-calib-reset" style="font-size:11.5px;padding:5px 10px;">${t.calibReset}</button>
          </div>
          <span class="gp-calib-status" style="font-size:11px;color:#9ab0c7;">${t.calibOffsets}: ${offStr}</span>
        </div>
      </div>

      <div style="font-size:12px;color:#b8c7d9;margin-bottom:12px;line-height:1.45;">${t.autoSwitch}</div>

      <div style="font-size:11px;text-transform:uppercase;letter-spacing:0.08em;color:#e2b857;margin-bottom:8px;">${t.mappingTitle} (${lbl.familyLabel})</div>
      <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(275px,1fr));gap:6px 14px;margin-bottom:16px;">
        ${rows
          .map(
            ([btn, desc]) => `
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:5px 8px;border-radius:7px;background:rgba(255,255,255,0.05);font-size:12px;">
            <strong style="color:#f4d37e;white-space:nowrap;">${btn}</strong>
            <span style="color:#dce6f2;text-align:right;">${desc}</span>
          </div>`
          )
          .join('')}
      </div>

      <div style="font-size:11px;text-transform:uppercase;letter-spacing:0.08em;color:#e2b857;margin-bottom:8px;">${t.settingsTitle}</div>
      <div style="display:grid;gap:10px;padding:10px 12px;border-radius:9px;background:rgba(255,255,255,0.04);border:1px solid rgba(255,255,255,0.09);">
        <label style="display:flex;align-items:center;justify-content:space-between;gap:12px;font-size:12.5px;">
          <span>${t.deadzone} (<strong class="gp-dz-val">${Math.round(s.deadzone * 100)}%</strong>)</span>
          <input type="range" class="gp-inp-dz" min="5" max="35" step="1" value="${Math.round(s.deadzone * 100)}" style="width:170px;" />
        </label>
        <label style="display:flex;align-items:center;justify-content:space-between;gap:12px;font-size:12.5px;">
          <span>${t.sensitivity} (<strong class="gp-sens-val">${Math.round(s.cameraSensitivity * 100)}%</strong>)</span>
          <input type="range" class="gp-inp-sens" min="40" max="220" step="5" value="${Math.round(s.cameraSensitivity * 100)}" style="width:170px;" />
        </label>
        <label style="display:flex;align-items:center;gap:8px;font-size:12.5px;cursor:pointer;">
          <input type="checkbox" class="gp-chk-invert" ${s.invertSteer ? 'checked' : ''} />
          <span>${t.invertSteer}</span>
        </label>
        <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;">
          <label style="display:flex;align-items:center;gap:8px;font-size:12.5px;cursor:pointer;">
            <input type="checkbox" class="gp-chk-rumble" ${s.rumbleEnabled ? 'checked' : ''} />
            <span>${t.rumble}</span>
          </label>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button type="button" class="icon-btn gp-btn-rumble" style="font-size:11.5px;padding:4px 10px;">${t.testRumble}</button>
            <button type="button" class="icon-btn gp-btn-vpad" style="font-size:11.5px;padding:4px 10px;border-color:rgba(244,211,126,0.55);color:#f4d37e;">${this.virtualPadEl ? t.virtualPadClose : t.virtualPadOpen}</button>
          </div>
        </div>
      </div>
    `;

    this.card.querySelector('.gp-btn-close')?.addEventListener('click', () => this.close());
    const enableChk = this.card.querySelector<HTMLInputElement>('.gp-chk-enable');
    enableChk?.addEventListener('change', () => {
      this.cb.onUpdateSettings({ enabled: enableChk.checked });
      this.render();
    });

    const calibStatus = this.card.querySelector<HTMLElement>('.gp-calib-status');
    this.card.querySelector('.gp-btn-calibrate')?.addEventListener('click', () => {
      const off = this.cb.onCalibrateNeutral();
      if (calibStatus) {
        calibStatus.style.color = '#7ef2a9';
        calibStatus.textContent = `✓ ${t.calibDone} (LX ${fmtOff(off[0])} · RX ${fmtOff(off[2])} · RY ${fmtOff(off[3])})`;
      }
    });
    this.card.querySelector('.gp-btn-calib-reset')?.addEventListener('click', () => {
      this.cb.onResetCalibration();
      if (calibStatus) {
        calibStatus.style.color = '#9ab0c7';
        calibStatus.textContent = `${t.calibOffsets}: LX +0.00 · RX +0.00 · RY +0.00`;
      }
    });
    const dzInput = this.card.querySelector<HTMLInputElement>('.gp-inp-dz');
    const dzVal = this.card.querySelector<HTMLElement>('.gp-dz-val');
    dzInput?.addEventListener('input', () => {
      const v = Number(dzInput.value);
      if (dzVal) dzVal.textContent = `${v}%`;
      this.cb.onUpdateSettings({ deadzone: v / 100 });
    });

    const sensInput = this.card.querySelector<HTMLInputElement>('.gp-inp-sens');
    const sensVal = this.card.querySelector<HTMLElement>('.gp-sens-val');
    sensInput?.addEventListener('input', () => {
      const v = Number(sensInput.value);
      if (sensVal) sensVal.textContent = `${v}%`;
      this.cb.onUpdateSettings({ cameraSensitivity: v / 100 });
    });

    const invertChk = this.card.querySelector<HTMLInputElement>('.gp-chk-invert');
    invertChk?.addEventListener('change', () => {
      this.cb.onUpdateSettings({ invertSteer: invertChk.checked });
    });

    const rumbleChk = this.card.querySelector<HTMLInputElement>('.gp-chk-rumble');
    rumbleChk?.addEventListener('change', () => {
      this.cb.onUpdateSettings({ rumbleEnabled: rumbleChk.checked });
    });

    this.card.querySelector('.gp-btn-rumble')?.addEventListener('click', () => {
      this.cb.onTestRumble();
    });

    this.card.querySelector('.gp-btn-vpad')?.addEventListener('click', () => {
      if (!this.virtualPadEl) {
        this.cb.onUpdateSettings({ enabled: true });
      }
      this.toggleVirtualPad();
      if (this.virtualPadEl) this.close();
    });
  }

  private pushVirtualState() {
    const setter = (window as unknown as {
      __setVirtualGamepad?: (s: { id: string; axes: number[]; buttons: number[] } | null) => void;
    }).__setVirtualGamepad;
    if (!setter) return;
    if (!this.virtualPadEl) {
      setter(null);
      return;
    }
    const id =
      this.virtualFamily === 'playstation'
        ? 'Sony DualSense Virtual Controller'
        : this.virtualFamily === 'nintendo'
          ? 'Nintendo Pro Virtual Controller'
          : 'Xbox Wireless Virtual Controller';
    setter({ id, axes: [...this.virtualAxes], buttons: [...this.virtualButtons] });
  }

  private toggleVirtualPad() {
    if (this.virtualPadEl) {
      this.virtualPadEl.remove();
      this.virtualPadEl = null;
      this.virtualAxes = [0, 0, 0, 0];
      this.virtualButtons.fill(0);
      this.pushVirtualState();
      return;
    }

    const pad = document.createElement('div');
    pad.className = 'glass gp-virtual-pad';
    pad.style.cssText =
      'position:fixed;right:18px;bottom:56px;z-index:880;pointer-events:auto;width:332px;padding:10px 12px;border-radius:14px;border:1px solid rgba(244,211,126,0.45);color:#edf2f7;user-select:none;touch-action:none;';

    const buildPadDom = () => {
      const lbl = getGamepadLabels(this.virtualFamily);
      pad.innerHTML = `
        <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:8px;font-size:11.5px;">
          <strong style="color:#f4d37e;">🕹 ${lbl.familyLabel}</strong>
          <div style="display:flex;gap:4px;">
            <button type="button" class="icon-btn vp-fam" data-fam="xbox" style="font-size:10px;padding:2px 6px;${this.virtualFamily === 'xbox' ? 'border-color:#f4d37e;color:#f4d37e;' : ''}">Xbox</button>
            <button type="button" class="icon-btn vp-fam" data-fam="playstation" style="font-size:10px;padding:2px 6px;${this.virtualFamily === 'playstation' ? 'border-color:#f4d37e;color:#f4d37e;' : ''}">PS</button>
            <button type="button" class="icon-btn vp-close" style="font-size:10px;padding:2px 6px;">✕</button>
          </div>
        </div>
        <div style="display:flex;justify-content:space-between;gap:6px;margin-bottom:8px;">
          <button type="button" class="icon-btn vp-btn" data-b="6" style="flex:1;font-size:11px;padding:4px 0;">${lbl.lt} Ease</button>
          <button type="button" class="icon-btn vp-btn" data-b="4" style="flex:1;font-size:11px;padding:4px 0;">${lbl.lb} Rev</button>
          <button type="button" class="icon-btn vp-btn" data-b="5" style="flex:1;font-size:11px;padding:4px 0;">${lbl.rb} Fwd</button>
          <button type="button" class="icon-btn vp-btn" data-b="7" style="flex:1;font-size:11px;padding:4px 0;">${lbl.rt} Sheet</button>
        </div>
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
          <div style="text-align:center;">
            <div class="vp-stick" data-stick="left" style="width:74px;height:74px;border-radius:50%;background:rgba(255,255,255,0.07);border:1px solid rgba(244,211,126,0.4);position:relative;cursor:grab;">
              <div class="vp-knob" style="width:28px;height:28px;border-radius:50%;background:#f4d37e;position:absolute;left:23px;top:23px;pointer-events:none;box-shadow:0 0 8px rgba(244,211,126,0.5);"></div>
            </div>
            <div style="font-size:10px;color:#9ab0c7;margin-top:3px;">${lbl.ls} (Steer)</div>
          </div>
          <div style="display:grid;grid-template-columns:repeat(3,26px);gap:3px;align-items:center;justify-items:center;">
            <span></span><button type="button" class="icon-btn vp-btn" data-b="12" style="width:26px;height:24px;padding:0;font-size:11px;">↑</button><span></span>
            <button type="button" class="icon-btn vp-btn" data-b="14" style="width:26px;height:24px;padding:0;font-size:11px;">−</button>
            <button type="button" class="icon-btn vp-btn" data-b="8" style="width:26px;height:24px;padding:0;font-size:9px;" title="Chart">🗺</button>
            <button type="button" class="icon-btn vp-btn" data-b="15" style="width:26px;height:24px;padding:0;font-size:11px;">+</button>
            <span></span><button type="button" class="icon-btn vp-btn" data-b="13" style="width:26px;height:24px;padding:0;font-size:11px;">↓</button><span></span>
          </div>
          <div style="display:grid;grid-template-columns:repeat(3,26px);gap:3px;align-items:center;justify-items:center;">
            <span></span><button type="button" class="icon-btn vp-btn" data-b="3" style="width:26px;height:24px;padding:0;font-size:11px;color:#ffd166;" title="View">${lbl.y}</button><span></span>
            <button type="button" class="icon-btn vp-btn" data-b="2" style="width:26px;height:24px;padding:0;font-size:11px;color:#6ec6ff;" title="Spinnaker">${lbl.x}</button>
            <span></span>
            <button type="button" class="icon-btn vp-btn" data-b="1" style="width:26px;height:24px;padding:0;font-size:11px;color:#ff7b7b;" title="Autopilot">${lbl.b}</button>
            <span></span><button type="button" class="icon-btn vp-btn" data-b="0" style="width:26px;height:24px;padding:0;font-size:11px;color:#7ef2a9;" title="Anchor">${lbl.a}</button><span></span>
          </div>
          <div style="text-align:center;">
            <div class="vp-stick" data-stick="right" style="width:74px;height:74px;border-radius:50%;background:rgba(255,255,255,0.07);border:1px solid rgba(244,211,126,0.4);position:relative;cursor:grab;">
              <div class="vp-knob" style="width:28px;height:28px;border-radius:50%;background:#7ec8f2;position:absolute;left:23px;top:23px;pointer-events:none;box-shadow:0 0 8px rgba(126,200,242,0.5);"></div>
            </div>
            <div style="font-size:10px;color:#9ab0c7;margin-top:3px;">${lbl.rs} (Cam)</div>
          </div>
        </div>
      `;

      pad.querySelector('.vp-close')?.addEventListener('click', () => this.toggleVirtualPad());
      pad.querySelectorAll<HTMLButtonElement>('.vp-fam').forEach((btn) => {
        btn.addEventListener('click', () => {
          this.virtualFamily = (btn.dataset.fam as GamepadFamily) || 'xbox';
          buildPadDom();
          this.pushVirtualState();
        });
      });

      pad.querySelectorAll<HTMLButtonElement>('.vp-btn').forEach((btn) => {
        const idx = Number(btn.dataset.b);
        const down = (e: Event) => {
          e.preventDefault();
          e.stopPropagation();
          this.virtualButtons[idx] = 1;
          btn.style.background = 'rgba(244,211,126,0.35)';
          this.pushVirtualState();
        };
        const up = () => {
          if (this.virtualButtons[idx] === 0) return;
          this.virtualButtons[idx] = 0;
          btn.style.background = '';
          this.pushVirtualState();
        };
        btn.addEventListener('pointerdown', down);
        btn.addEventListener('pointerup', up);
        btn.addEventListener('pointerleave', up);
        btn.addEventListener('pointercancel', up);
      });

      pad.querySelectorAll<HTMLElement>('.vp-stick').forEach((stick) => {
        const isLeft = stick.dataset.stick === 'left';
        const knob = stick.querySelector<HTMLElement>('.vp-knob')!;
        let dragging = false;

        const updateStick = (clientX: number, clientY: number) => {
          const rect = stick.getBoundingClientRect();
          const cx = rect.left + rect.width * 0.5;
          const cy = rect.top + rect.height * 0.5;
          const maxR = rect.width * 0.34;
          let dx = clientX - cx;
          let dy = clientY - cy;
          const dist = Math.hypot(dx, dy);
          if (dist > maxR) {
            dx = (dx / dist) * maxR;
            dy = (dy / dist) * maxR;
          }
          knob.style.left = `${23 + dx}px`;
          knob.style.top = `${23 + dy}px`;
          const nx = dx / maxR;
          const ny = dy / maxR;
          if (isLeft) {
            this.virtualAxes[0] = nx;
            this.virtualAxes[1] = ny;
          } else {
            this.virtualAxes[2] = nx;
            this.virtualAxes[3] = ny;
          }
          this.pushVirtualState();
        };

        const resetStick = () => {
          if (!dragging) return;
          dragging = false;
          knob.style.left = '23px';
          knob.style.top = '23px';
          if (isLeft) {
            this.virtualAxes[0] = 0;
            this.virtualAxes[1] = 0;
          } else {
            this.virtualAxes[2] = 0;
            this.virtualAxes[3] = 0;
          }
          this.pushVirtualState();
        };

        stick.addEventListener('pointerdown', (e) => {
          e.preventDefault();
          e.stopPropagation();
          dragging = true;
          stick.setPointerCapture(e.pointerId);
          updateStick(e.clientX, e.clientY);
        });
        stick.addEventListener('pointermove', (e) => {
          if (!dragging) return;
          e.preventDefault();
          updateStick(e.clientX, e.clientY);
        });
        stick.addEventListener('pointerup', resetStick);
        stick.addEventListener('pointercancel', resetStick);
      });
    };

    this.virtualPadEl = pad;
    buildPadDom();
    this.parentEl.appendChild(pad);
    this.pushVirtualState();
  }
}
