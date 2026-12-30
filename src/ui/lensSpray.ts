/**
 * Lightweight 2D camera-lens water droplet & sea-spray overlay for First-Person Helm view.
 * Spawns realistic translucent water beads with specular glints, gravity sliding, and smooth
 * evaporation whenever the bow slams into upwind waves (or during heavy storm rain).
 * Automatically fades out cleanly when switching to Drone/Overlook camera.
 */

interface LensDroplet {
  x: number;          // normalized 0..1
  y: number;          // normalized 0..1
  r: number;          // radius in CSS px
  life: number;       // elapsed seconds
  maxLife: number;    // total lifetime seconds
  vy: number;         // downward slide speed (px/s)
  slideDelay: number; // initial cling pause before sliding
  elong: number;      // vertical tear-drop stretch 1.0..1.45
  trail: Array<{ x: number; y: number; r: number }>;
}

export interface LensSprayParams {
  dt: number;
  helmBlend: number;       // 0 = pure HELM, 1 = pure DRONE
  waveImpact: number;      // 0..1.85 bow wave slam intensity
  trueWindSpeedKts: number;
  awaRad: number;          // apparent wind angle (-PI..PI; 0 = dead ahead)
  boatSpeedKts: number;
  storminess: number;      // 0..1
  cloudCover: number;      // 0..1
  daylightFactor: number;  // 0..1
  paused: boolean;
}

export class LensSprayOverlay {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private droplets: LensDroplet[] = [];
  private splashCooldown = 0;
  private rainAccum = 0;
  private width = 0;
  private height = 0;
  private dpr = 1;
  private hasDrawn = false;
  private prevWaveImpact = 0;
  public enabled = true;

  constructor(container: HTMLElement) {
    try {
      const saved = localStorage.getItem('sailing_up_lens_spray_v1');
      if (saved === '0') this.enabled = false;
    } catch {
      // ignore storage errors
    }
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'lens-spray-canvas';
    this.canvas.style.cssText =
      'position:fixed;inset:0;width:100%;height:100%;pointer-events:none;z-index:12;';
    container.appendChild(this.canvas);
    this.ctx = this.canvas.getContext('2d')!;
    this.resize();
  }

  public resize() {
    this.dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    this.width = window.innerWidth;
    this.height = window.innerHeight;
    this.canvas.width = Math.max(1, Math.floor(this.width * this.dpr));
    this.canvas.height = Math.max(1, Math.floor(this.height * this.dpr));
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
  }

  public clear() {
    this.droplets.length = 0;
    if (this.hasDrawn) {
      this.ctx.clearRect(0, 0, this.width, this.height);
      this.hasDrawn = false;
    }
  }

  private spawnDroplet(isHeavy: boolean, windSideBias: number) {
    if (this.droplets.length >= 68) {
      this.droplets.shift();
    }
    // Concentrate slightly more toward the weather side and outer 2/3 so center horizon stays clear
    const edgeRoll = Math.random();
    let nx = Math.random();
    if (edgeRoll < 0.55) {
      nx = Math.max(0.03, Math.min(0.97, 0.5 + windSideBias * (0.12 + Math.random() * 0.36) + (Math.random() - 0.5) * 0.35));
    }
    const ny = 0.08 + Math.random() * 0.72;
    const r = isHeavy ? 4.2 + Math.random() * 7.8 : 1.8 + Math.random() * 3.8;
    const maxLife = isHeavy ? 3.2 + Math.random() * 2.2 : 1.8 + Math.random() * 1.8;
    const vy = r > 5.0 ? 18 + (r - 5.0) * 9.5 + Math.random() * 14 : 2.0 + Math.random() * 6.0;
    this.droplets.push({
      x: nx * this.width,
      y: ny * this.height,
      r,
      life: 0,
      maxLife,
      vy,
      slideDelay: 0.15 + Math.random() * 0.45,
      elong: 1.0 + Math.min(0.38, Math.max(0, (r - 3.5) * 0.045)),
      trail: [],
    });
  }

  public toggleEnabled(): boolean {
    this.enabled = !this.enabled;
    try {
      localStorage.setItem('sailing_up_lens_spray_v1', this.enabled ? '1' : '0');
    } catch {
      // ignore
    }
    if (!this.enabled) {
      this.clear();
    }
    return this.enabled;
  }

  public update(p: LensSprayParams) {
    if (!this.enabled) {
      if (this.droplets.length > 0 || this.hasDrawn) this.clear();
      this.prevWaveImpact = p.waveImpact;
      return;
    }
    if (this.width !== window.innerWidth || this.height !== window.innerHeight) {
      this.resize();
    }

    const helmVis = Math.max(0, Math.min(1, 1.0 - p.helmBlend * 4.0));
    if (helmVis <= 0.01) {
      if (this.droplets.length > 0 || this.hasDrawn) {
        this.clear();
      }
      this.prevWaveImpact = p.waveImpact;
      return;
    }

    const dt = p.paused ? 0 : Math.min(0.05, Math.max(0, p.dt));
    this.splashCooldown = Math.max(0, this.splashCooldown - dt);

    // 1. Trigger sea-spray burst onto lens when pitching into upwind waves at >= 13 kts
    const upwindFactor = Math.max(0, Math.cos(p.awaRad * 0.85)); // 1.0 close-hauled/head-to-wind, 0 dead downwind
    const windSideBias = p.awaRad >= 0 ? 1 : -1;
    const windGate = p.trueWindSpeedKts >= 13.0 && p.boatSpeedKts >= 2.2;
    const risingSlam = p.waveImpact > 0.28 && p.waveImpact >= this.prevWaveImpact - 0.04;

    if (!p.paused && windGate && upwindFactor > 0.25 && risingSlam && this.splashCooldown <= 0) {
      const strength = Math.min(1.5, (p.waveImpact - 0.22) * (0.7 + 0.6 * upwindFactor) * Math.min(1.4, p.trueWindSpeedKts / 20.0));
      const count = Math.min(16, Math.max(3, Math.round(3 + strength * 9.5)));
      for (let i = 0; i < count; i++) {
        this.spawnDroplet(Math.random() < 0.34 + strength * 0.16, windSideBias);
      }
      this.splashCooldown = Math.max(0.28, 0.72 - strength * 0.28);
    }
    this.prevWaveImpact = p.waveImpact;

    // 2. Subtle rain droplets on the lens during heavy squalls / thunderstorms
    if (!p.paused && p.storminess > 0.45 && p.cloudCover > 0.60) {
      this.rainAccum += dt * (p.storminess - 0.35) * 6.5;
      while (this.rainAccum >= 1.0) {
        this.rainAccum -= 1.0;
        this.spawnDroplet(Math.random() < 0.22, (Math.random() - 0.5) * 2);
      }
    }

    if (this.droplets.length === 0) {
      if (this.hasDrawn) {
        this.ctx.clearRect(0, 0, this.width, this.height);
        this.hasDrawn = false;
      }
      return;
    }

    const ctx = this.ctx;
    ctx.clearRect(0, 0, this.width, this.height);
    this.hasDrawn = true;

    const dl = Math.max(0, Math.min(1, p.daylightFactor));
    const hiR = Math.round(140 + 115 * dl);
    const hiG = Math.round(165 + 90 * dl);
    const hiB = Math.round(205 + 50 * dl);
    const bodyR = Math.round(65 + 150 * dl);
    const bodyG = Math.round(92 + 145 * dl);
    const bodyB = Math.round(128 + 122 * dl);

    for (let i = this.droplets.length - 1; i >= 0; i--) {
      const d = this.droplets[i];
      d.life += dt;
      if (d.life >= d.maxLife || d.y - d.r > this.height + 20) {
        this.droplets.splice(i, 1);
        continue;
      }

      if (dt > 0 && d.life > d.slideDelay && d.vy > 0) {
        // Leave occasional tiny bead trail behind sliding heavy drops
        if (d.r > 5.2 && d.trail.length < 7 && Math.random() < dt * 7.0) {
          d.trail.push({ x: d.x + (Math.random() - 0.5) * 1.4, y: d.y - d.r * 0.6, r: 1.1 + Math.random() * 1.2 });
        }
        d.y += d.vy * dt;
        d.x += Math.sin(d.life * 4.5 + i) * 3.5 * dt;
        // Slightly shrink as drop leaves trail
        d.r = Math.max(1.5, d.r - dt * 0.22);
      }

      const fadeIn = Math.min(1, d.life / 0.12);
      const fadeOut = Math.max(0, Math.min(1, (d.maxLife - d.life) / 0.95));
      const alpha = fadeIn * fadeOut * helmVis;
      if (alpha <= 0.01) continue;

      // Draw tiny clinging trail beads
      for (const tr of d.trail) {
        ctx.beginPath();
        ctx.arc(tr.x, tr.y, tr.r, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(${hiR},${hiG},${hiB},${(alpha * 0.22).toFixed(3)})`;
        ctx.fill();
      }

      // Draw realistic translucent water droplet (soft refracted rim + bright upper specular glint)
      ctx.save();
      ctx.translate(d.x, d.y);
      ctx.scale(1.0, d.elong);

      // Subtle dark refraction ring at bottom edge
      const grad = ctx.createRadialGradient(-d.r * 0.25, -d.r * 0.28, d.r * 0.08, 0, 0, d.r);
      grad.addColorStop(0.0, `rgba(${hiR},${hiG},${hiB},${(alpha * 0.34).toFixed(3)})`);
      grad.addColorStop(0.58, `rgba(${bodyR},${bodyG},${bodyB},${(alpha * 0.13).toFixed(3)})`);
      grad.addColorStop(0.86, `rgba(12,26,42,${(alpha * 0.28).toFixed(3)})`);
      grad.addColorStop(1.0, `rgba(12,26,42,0)`);

      ctx.beginPath();
      ctx.arc(0, 0, d.r, 0, Math.PI * 2);
      ctx.fillStyle = grad;
      ctx.fill();

      // Lower crescent caustic glow (light refracted through bottom of water bead)
      ctx.beginPath();
      ctx.arc(0, d.r * 0.22, d.r * 0.62, 0.2, Math.PI - 0.2);
      ctx.strokeStyle = `rgba(${hiR},${hiG},${hiB},${(alpha * 0.38).toFixed(3)})`;
      ctx.lineWidth = Math.max(0.8, d.r * 0.18);
      ctx.stroke();

      // Crisp upper-left specular pinpoint highlight
      ctx.beginPath();
      ctx.arc(-d.r * 0.30, -d.r * 0.30, Math.max(0.8, d.r * 0.22), 0, Math.PI * 2);
      ctx.fillStyle = `rgba(255,255,255,${(alpha * 0.68).toFixed(3)})`;
      ctx.fill();

      ctx.restore();
    }
  }
}
