import { getLang } from '../i18n';

interface KeyAction {
  key: string;
  label: { fr: string; en: string; es: string };
}

interface TutorialStep {
  img: string;
  /** Target pointer position in % of the 16:9 image (x, y) + optional animation style */
  pointer: { x: number; y: number; anim: 'pulse' | 'pan-x' | 'pan-y' };
  /** Show a big visual mouse icon next to the keyboard shortcuts */
  showMouse?: 'move-lr' | 'click-left' | 'click-right';
  actions: KeyAction[];
  title: { fr: string; en: string; es: string };
  desc: { fr: string; en: string; es: string };
}

const TUTORIAL_STEPS: TutorialStep[] = [
  {
    img: './assets/tutorial/01_fleet.jpg',
    pointer: { x: 86, y: 90, anim: 'pulse' },
    showMouse: 'click-left',
    actions: [
      { key: '11', label: { fr: 'Voiliers historiques', en: 'Historic vessels', es: 'Veleros históricos' } },
      { key: '4', label: { fr: 'Plans d’eau réels', en: 'Real coastal areas', es: 'Costas reales' } },
      { key: 'CLIC', label: { fr: 'Appareiller', en: 'Set Sail', es: 'Zarpar' } },
    ],
    title: {
      fr: '1. Choisir son bateau & son départ',
      en: '1. Choose Your Vessel & Starting Berth',
      es: '1. Elige tu barco y punto de salida',
    },
    desc: {
      fr: 'Sélectionnez un bateau en bas, choisissez une région à droite, cliquez sur la carte pour placer votre départ, puis cliquez sur Appareiller.',
      en: 'Pick a vessel at the bottom, choose a region on the right, click anywhere on the water map for your start, then click Set Sail.',
      es: 'Elige un velero abajo, selecciona una región a la derecha, haz clic en el mapa para situar tu salida y pulsa Zarpar.',
    },
  },
  {
    img: './assets/tutorial/02_steering.jpg',
    pointer: { x: 50, y: 58, anim: 'pan-x' },
    showMouse: 'move-lr',
    actions: [
      { key: '← 🖱 →', label: { fr: 'Lofer / Abattre', en: 'Luff / Bear away', es: 'Orzar / Arribar' } },
      { key: 'C', label: { fr: 'Centrer la barre', en: 'Center helm', es: 'Centrar timón' } },
      { key: 'P', label: { fr: 'Pilote auto', en: 'Autopilot', es: 'Piloto auto' } },
    ],
    title: {
      fr: '2. Barres : lofer, abattre & pilote automatique',
      en: '2. Helm: Luff Up, Bear Away & Autopilot',
      es: '2. Timón: orzar, arribar y piloto automático',
    },
    desc: {
      fr: 'Glissez la souris à gauche ou à droite (ou touches Q / D) pour lofer et abattre. Appuyez sur C pour remettre la barre droite et sur P pour activer le pilote automatique.',
      en: 'Move your mouse left or right (or press Q / D) to luff up or bear away. Press C to center the helm and P to lock your heading with Autopilot.',
      es: 'Mueve el ratón a izquierda o derecha (o pulsa Q / D) para orzar o arribar. Pulsa C para centrar el timón y P para activar el piloto automático.',
    },
  },
  {
    img: './assets/tutorial/03_sails.jpg',
    pointer: { x: 56, y: 38, anim: 'pulse' },
    actions: [
      { key: '↑', label: { fr: 'Hisser les voiles', en: 'Hoist sails', es: 'Izar velas' } },
      { key: '↓', label: { fr: 'Affaler / Arriser', en: 'Lower / Reef', es: 'Arriar / Rizar' } },
      { key: '←', label: { fr: 'Border', en: 'Sheet in', es: 'Cazar' } },
      { key: '→', label: { fr: 'Choquer', en: 'Ease out', es: 'Lascar' } },
      { key: 'S', label: { fr: 'Spinnaker', en: 'Spinnaker', es: 'Spinnaker' } },
    ],
    title: {
      fr: '3. Voiles : hisser, affaler, border & choquer',
      en: '3. Sails: Hoist, Lower, Sheet In & Ease Out',
      es: '3. Velas: izar, arriar, cazar y lascar',
    },
    desc: {
      fr: 'Flèche ↑ pour hisser, ↓ pour affaler, ← pour border les écoutes (près du vent), → pour choquer (portant) et S pour envoyer le spinnaker.',
      en: 'Up arrow ↑ hoists sails, Down ↓ lowers/reefs, Left ← sheets in closer to the wind, Right → eases out downwind, and S toggles the Spinnaker.',
      es: 'Flecha ↑ iza las velas, ↓ arría o riza, ← caza las escotas, → lasca las escotas y S despliega el spinnaker.',
    },
  },
  {
    img: './assets/tutorial/04_camera.jpg',
    pointer: { x: 50, y: 42, anim: 'pulse' },
    showMouse: 'click-right',
    actions: [
      { key: 'O', label: { fr: 'Vue Drone / Barre', en: 'Drone / Helm', es: 'Vista Dron / Timón' } },
      { key: 'P + CLIC', label: { fr: 'Ferler une voile', en: 'Furl a single sail', es: 'Aferrar una vela' } },
      { key: 'CLIC DROIT', label: { fr: 'Recadrer caméra', en: 'Pan camera', es: 'Desplazar cámara' } },
    ],
    title: {
      fr: '4. Voiles individuelles & caméra drone',
      en: '4. Individual Sails & Free Drone Camera',
      es: '4. Velas individuales y cámara dron',
    },
    desc: {
      fr: 'Passez en vue Drone (O) avec le pilote auto (P), puis cliquez directement sur n’importe quelle voile (ou sabord du Duyfken) pour la ferler ou la hisser. Clic droit + glisser pour recadrer.',
      en: 'Switch to Drone view (O) with Autopilot (P), then click any individual sail (or Duyfken gunport!) to furl or hoist it. Right-drag to pan the camera freely.',
      es: 'Cambia a vista Dron (O) con Piloto (P) y haz clic en cualquier vela (¡o tronera del Duyfken!) para aferrarla o izarla. Arrastra con clic derecho para encuadrar.',
    },
  },
  {
    img: './assets/tutorial/05_weather.jpg',
    pointer: { x: 85, y: 24, anim: 'pan-x' },
    showMouse: 'click-left',
    actions: [
      { key: 'VENT', label: { fr: '4 à 40 nœuds', en: '4 to 40 kts', es: '4 a 40 nudos' } },
      { key: 'ROSE', label: { fr: 'Direction du vent', en: 'Wind direction', es: 'Dirección viento' } },
      { key: 'NUAGES', label: { fr: 'Clair → Orage', en: 'Clear → Storm', es: 'Despejado → Tormenta' } },
    ],
    title: {
      fr: '5. Régler le vent, sa direction & la météo',
      en: '5. Adjust Wind Speed, Direction & Weather',
      es: '5. Ajustar viento, dirección y clima',
    },
    desc: {
      fr: 'Dans le panneau droit, faites glisser le curseur Vent, cliquez sur la rose des vents pour changer sa direction, choisissez un ciel ou chargez la météo réelle en direct.',
      en: 'In the right-hand panel, drag the Wind Speed slider, click the wind compass rose to shift direction, pick cloud types or load real-time Live Weather.',
      es: 'En el panel derecho desliza la velocidad del viento, haz clic en la rosa de los vientos para girar el viento, elige nubes o activa el clima real en directo.',
    },
  },
  {
    img: './assets/tutorial/06_time.jpg',
    pointer: { x: 85, y: 30, anim: 'pan-x' },
    showMouse: 'click-left',
    actions: [
      { key: '06:00', label: { fr: 'Aube', en: 'Dawn', es: 'Amanecer' } },
      { key: '19:45', label: { fr: 'Coucher de soleil', en: 'Golden Sunset', es: 'Atardecer' } },
      { key: '22:00', label: { fr: 'Nuit & feux', en: 'Night & Lanterns', es: 'Noche y luces' } },
    ],
    title: {
      fr: '6. Changer l’heure du jour (jour, crépuscule, nuit)',
      en: '6. Change Time of Day (Noon, Sunset, Night)',
      es: '6. Cambiar la hora del día (día, ocaso, noche)',
    },
    desc: {
      fr: 'Faites glisser le curseur Heure du jour pour naviguer de l’aube jusqu’à la nuit étoilée avec les feux de navigation, phares, cabines éclairées et fanaux de poupe.',
      en: 'Drag the Time of Day slider to sail from sunrise through golden sunset into starry night with glowing nav lights, lighthouses, cabin windows and stern lanterns.',
      es: 'Desliza la Hora del día para navegar desde el amanecer hasta la noche estrellada con luces de navegación, faros, cabinas iluminadas y fanales de popa.',
    },
  },
  {
    img: './assets/tutorial/07_anchor_engine.jpg',
    pointer: { x: 46, y: 92, anim: 'pulse' },
    actions: [
      { key: 'A', label: { fr: 'Jeter l’ancre', en: 'Drop anchor', es: 'Fondear ancla' } },
      { key: 'Ctrl + A', label: { fr: 'Remonter l’ancre', en: 'Weigh anchor', es: 'Levar ancla' } },
      { key: 'M', label: { fr: 'Moteur avant', en: 'Engine forward', es: 'Motor avante' } },
      { key: 'Shift + M', label: { fr: 'Marche arrière', en: 'Reverse', es: 'Marcha atrás' } },
      { key: 'Ctrl + M', label: { fr: 'Arrêter moteur', en: 'Stop engine', es: 'Parar motor' } },
    ],
    title: {
      fr: '7. Jeter/remonter l’ancre & gérer le moteur',
      en: '7. Drop/Weigh Anchor & Auxiliary Engine',
      es: '7. Fondear/levar el ancla y usar el motor',
    },
    desc: {
      fr: 'Appuyez sur A pour jeter l’ancre au mouillage et Ctrl+A pour appareiller. Appuyez sur M pour démarrer le moteur en avant, Shift+M en arrière et Ctrl+M pour l’arrêter.',
      en: 'Press A to drop anchor and Ctrl+A to weigh anchor. Press M to start the engine forward, Shift+M for reverse, and Ctrl+M to shut the engine off.',
      es: 'Pulsa A para fondear el ancla y Ctrl+A para levarla. Pulsa M para encender el motor avante, Shift+M atrás y Ctrl+M para apagarlo.',
    },
  },
  {
    img: './assets/tutorial/08_chart.jpg',
    pointer: { x: 50, y: 50, anim: 'pulse' },
    actions: [
      { key: 'N', label: { fr: 'Carte marine', en: 'Nautical chart', es: 'Carta náutica' } },
      { key: 'I', label: { fr: 'Masquer HUD', en: 'Hide HUD', es: 'Ocultar HUD' } },
      { key: 'SPACE', label: { fr: 'Pause', en: 'Pause', es: 'Pausa' } },
      { key: 'Esc', label: { fr: 'Menu', en: 'Menu', es: 'Menú' } },
    ],
    title: {
      fr: '8. Carte marine, pause & qualité graphique',
      en: '8. Nautical Chart, Pause & Graphics Quality',
      es: '8. Carta náutica, pausa y calidad gráfica',
    },
    desc: {
      fr: 'Ouvrez la carte marine avec N pour lire profondeurs et amers, masquez l’interface avec I pour vos photos, mettez en pause avec Espace, et choisissez LD / Std / HD en bas à droite.',
      en: 'Press N for the interactive nautical chart, I to hide the HUD for clean screenshots, Space to pause, and pick LD / Std / HD in the bottom-right panel.',
      es: 'Pulsa N para abrir la carta náutica, I para ocultar el HUD en tus capturas, Espacio para pausar y elige LD / Std / HD abajo a la derecha.',
    },
  },
];

function renderMouseSvg(mode: 'move-lr' | 'click-left' | 'click-right'): string {
  const leftFill = mode === 'click-left' ? '#f0cb78' : 'rgba(255,255,255,0.14)';
  const rightFill = mode === 'click-right' ? '#f0cb78' : 'rgba(255,255,255,0.14)';
  const arrows =
    mode === 'move-lr'
      ? `<path d="M4 22 L12 16 L12 28 Z" fill="#f0cb78"/><path d="M60 22 L52 16 L52 28 Z" fill="#f0cb78"/>`
      : '';
  return `<svg class="tut-mouse-svg" viewBox="0 0 64 46" aria-hidden="true">
    ${arrows}
    <rect x="20" y="4" width="24" height="38" rx="12" fill="rgba(16,28,44,0.92)" stroke="#f0cb78" stroke-width="2.2"/>
    <path d="M21 17 L21 15 A11 11 0 0 1 32 5 L32 17 Z" fill="${leftFill}"/>
    <path d="M43 17 L43 15 A11 11 0 0 0 32 5 L32 17 Z" fill="${rightFill}"/>
    <line x1="20" y1="18" x2="44" y2="18" stroke="#f0cb78" stroke-width="1.5"/>
    <line x1="32" y1="5" x2="32" y2="18" stroke="#f0cb78" stroke-width="1.5"/>
    <rect x="30.5" y="10" width="3" height="6" rx="1.5" fill="#0e1622"/>
  </svg>`;
}

export class TutorialModal {
  private readonly overlay: HTMLDivElement;
  private readonly imgEl: HTMLImageElement;
  private readonly pointerEl: HTMLDivElement;
  private readonly titleEl: HTMLElement;
  private readonly descEl: HTMLElement;
  private readonly keysBarEl: HTMLElement;
  private readonly counterEl: HTMLElement;
  private readonly dotsEl: HTMLElement;
  private readonly btnPrev: HTMLButtonElement;
  private readonly btnNext: HTMLButtonElement;
  private readonly btnAuto: HTMLButtonElement;
  private readonly btnClose: HTMLButtonElement;
  private readonly headingEl: HTMLElement;

  private idx = 0;
  private autoTimer: number | null = null;
  public isOpen = false;

  constructor(parent: HTMLElement) {
    this.overlay = document.createElement('div');
    this.overlay.className = 'tutorial-overlay hidden';
    this.overlay.innerHTML = `
      <div class="tutorial-card" role="dialog" aria-modal="true">
        <div class="tutorial-header">
          <div class="tutorial-heading-group">
            <span class="tutorial-heading"></span>
            <span class="tutorial-counter"></span>
          </div>
          <div class="tutorial-header-actions">
            <button type="button" class="tutorial-auto-btn"></button>
            <button type="button" class="tutorial-close-btn" aria-label="Close">✕</button>
          </div>
        </div>
        <div class="tutorial-media-wrap">
          <img class="tutorial-img" alt="Tutorial step" />
          <div class="tutorial-pointer" aria-hidden="true">
            <span class="tutorial-pointer-ring"></span>
            <svg class="tutorial-pointer-cursor" viewBox="0 0 40 40">
              <path d="M6 4 L6 33 L14 25 L20 37 L25 34 L19 23 L31 23 Z" fill="#ffffff" stroke="#0b1522" stroke-width="2.6" stroke-linejoin="round"/>
            </svg>
          </div>
        </div>
        <div class="tutorial-big-keys"></div>
        <div class="tutorial-body">
          <h3 class="tutorial-step-title"></h3>
          <p class="tutorial-step-desc"></p>
        </div>
        <div class="tutorial-footer">
          <button type="button" class="tutorial-nav-btn tutorial-prev"></button>
          <div class="tutorial-dots"></div>
          <button type="button" class="tutorial-nav-btn tutorial-next"></button>
        </div>
      </div>
    `;
    parent.appendChild(this.overlay);

    this.imgEl = this.overlay.querySelector('.tutorial-img')!;
    this.pointerEl = this.overlay.querySelector('.tutorial-pointer')!;
    this.titleEl = this.overlay.querySelector('.tutorial-step-title')!;
    this.descEl = this.overlay.querySelector('.tutorial-step-desc')!;
    this.keysBarEl = this.overlay.querySelector('.tutorial-big-keys')!;
    this.counterEl = this.overlay.querySelector('.tutorial-counter')!;
    this.dotsEl = this.overlay.querySelector('.tutorial-dots')!;
    this.btnPrev = this.overlay.querySelector('.tutorial-prev')!;
    this.btnNext = this.overlay.querySelector('.tutorial-next')!;
    this.btnAuto = this.overlay.querySelector('.tutorial-auto-btn')!;
    this.btnClose = this.overlay.querySelector('.tutorial-close-btn')!;
    this.headingEl = this.overlay.querySelector('.tutorial-heading')!;

    this.btnPrev.addEventListener('click', () => {
      this.stopAuto();
      this.go(this.idx - 1);
    });
    this.btnNext.addEventListener('click', () => {
      this.stopAuto();
      if (this.idx === TUTORIAL_STEPS.length - 1) this.close();
      else this.go(this.idx + 1);
    });
    this.btnAuto.addEventListener('click', () => {
      if (this.autoTimer !== null) this.stopAuto();
      else this.startAuto();
    });
    this.btnClose.addEventListener('click', () => this.close());
    this.overlay.addEventListener('click', (e) => {
      if (e.target === this.overlay) this.close();
    });
    window.addEventListener('keydown', (e) => {
      if (!this.isOpen) return;
      if (e.code === 'Escape') {
        e.stopPropagation();
        this.close();
      } else if (e.code === 'ArrowRight') {
        e.stopPropagation();
        this.stopAuto();
        this.go(this.idx + 1);
      } else if (e.code === 'ArrowLeft') {
        e.stopPropagation();
        this.stopAuto();
        this.go(this.idx - 1);
      }
    });

    this.render();
  }

  public open(startAuto = false) {
    this.idx = 0;
    this.isOpen = true;
    this.overlay.classList.remove('hidden');
    this.render();
    if (startAuto) this.startAuto();
  }

  public close() {
    this.isOpen = false;
    this.stopAuto();
    this.overlay.classList.add('hidden');
  }

  public refreshLang() {
    if (this.isOpen) this.render();
  }

  private startAuto() {
    this.stopAuto();
    // Calm 8.5s per step so players have plenty of time to read
    this.autoTimer = window.setInterval(() => {
      this.go((this.idx + 1) % TUTORIAL_STEPS.length);
    }, 8500);
    this.renderAutoLabel();
  }

  private stopAuto() {
    if (this.autoTimer !== null) {
      clearInterval(this.autoTimer);
      this.autoTimer = null;
    }
    this.renderAutoLabel();
  }

  private go(next: number) {
    this.idx = (next + TUTORIAL_STEPS.length) % TUTORIAL_STEPS.length;
    this.render();
  }

  private renderAutoLabel() {
    const lang = getLang();
    const playing = this.autoTimer !== null;
    if (lang === 'fr') this.btnAuto.textContent = playing ? '⏸ Pause' : '▶ Auto';
    else if (lang === 'es') this.btnAuto.textContent = playing ? '⏸ Pausa' : '▶ Auto';
    else this.btnAuto.textContent = playing ? '⏸ Pause' : '▶ Auto';
  }

  private render() {
    const lang = getLang();
    const step = TUTORIAL_STEPS[this.idx];
    this.headingEl.textContent =
      lang === 'fr' ? 'TUTORIEL ILLUSTRÉ' : lang === 'es' ? 'TUTORIAL ILUSTRADO' : 'ILLUSTRATED TUTORIAL';
    this.counterEl.textContent = `${this.idx + 1} / ${TUTORIAL_STEPS.length}`;
    this.imgEl.src = step.img;
    this.titleEl.textContent = step.title[lang];
    this.descEl.textContent = step.desc[lang];

    // Position the BIG animated pointer cursor directly over the relevant control on the screenshot
    this.pointerEl.style.left = `${step.pointer.x}%`;
    this.pointerEl.style.top = `${step.pointer.y}%`;
    this.pointerEl.dataset.anim = step.pointer.anim;

    // Render BIG visual keyboard keycaps + action labels (+ big mouse graphic when relevant)
    const mouseHtml = step.showMouse ? `<div class="tut-mouse-box">${renderMouseSvg(step.showMouse)}</div>` : '';
    const keysHtml = step.actions
      .map(
        (a) =>
          `<div class="tut-key-item"><kbd class="tut-big-kbd">${a.key}</kbd><span class="tut-key-lbl">${a.label[lang]}</span></div>`
      )
      .join('');
    this.keysBarEl.innerHTML = mouseHtml + keysHtml;

    this.btnPrev.textContent = lang === 'fr' ? '← Précédent' : lang === 'es' ? '← Anterior' : '← Previous';
    const isLast = this.idx === TUTORIAL_STEPS.length - 1;
    this.btnNext.textContent = isLast
      ? lang === 'fr'
        ? 'Terminer ✓'
        : lang === 'es'
          ? 'Finalizar ✓'
          : 'Done ✓'
      : lang === 'fr'
        ? 'Suivant →'
        : lang === 'es'
          ? 'Siguiente →'
          : 'Next →';

    this.dotsEl.innerHTML = TUTORIAL_STEPS.map(
      (_, i) => `<button type="button" class="tutorial-dot${i === this.idx ? ' active' : ''}" data-step="${i}" aria-label="Step ${i + 1}"></button>`
    ).join('');
    this.dotsEl.querySelectorAll<HTMLButtonElement>('.tutorial-dot').forEach((d) => {
      d.addEventListener('click', () => {
        this.stopAuto();
        this.go(Number(d.dataset.step ?? 0));
      });
    });
    this.renderAutoLabel();
  }
}
