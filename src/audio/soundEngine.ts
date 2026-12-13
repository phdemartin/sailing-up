const AUDIO_PREFS_KEY = 'tally_ho_audio_v1';
const DEFAULT_VOLUME = 0.45;

export interface AudioUpdateParams {
  time: number;
  apparentWindKts: number;
  trueWindKts: number;
  speedKts: number;
  shelter: number; // 0.18 sheltered harbor .. 1.0 open sea
  isMooredOrAnchored: boolean;
  luffFactor: number;
  heelRad: number;
  motorThrottle: number;
  anchorMoving: boolean;
  sheetRate: number;
  waveImpact: number;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

export class SoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;

  private pinkBuf: AudioBuffer | null = null;
  private brightBuf: AudioBuffer | null = null;

  private windBedFilter: BiquadFilterNode | null = null;
  private windBedGain: GainNode | null = null;

  private shroudLowFilter: BiquadFilterNode | null = null;
  private shroudLowGain: GainNode | null = null;
  private shroudHighFilter: BiquadFilterNode | null = null;
  private shroudHighGain: GainNode | null = null;

  private swellFilter: BiquadFilterNode | null = null;
  private swellGain: GainNode | null = null;

  private hullWashFilter: BiquadFilterNode | null = null;
  private hullWashGain: GainNode | null = null;

  private bowSprayFilter: BiquadFilterNode | null = null;
  private bowSprayGain: GainNode | null = null;

  private luffFilter: BiquadFilterNode | null = null;
  private luffGain: GainNode | null = null;

  private ropeSlipGain: GainNode | null = null;

  private engineGain: GainNode | null = null;
  private engineOsc1: OscillatorNode | null = null;
  private engineOsc2: OscillatorNode | null = null;

  public volume = DEFAULT_VOLUME;
  public muted = false;
  private paused = false;
  private lastNonZeroVolume = DEFAULT_VOLUME;
  private initialized = false;

  private lastAnchorClick = 0;
  private lastWinchClick = 0;
  private lastSlamSound = 0;
  private nextLapTime = 0;
  private nextWaveBurstTime = 0;
  private nextCreakTime = 0;

  constructor() {
    this.loadPrefs();
  }

  private loadPrefs() {
    try {
      const raw = localStorage.getItem(AUDIO_PREFS_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as Partial<{ volume: number; muted: boolean }>;
      if (typeof parsed.volume === 'number' && Number.isFinite(parsed.volume)) {
        this.volume = clamp(parsed.volume, 0, 1);
        if (this.volume > 0.001) {
          this.lastNonZeroVolume = this.volume;
        }
      }
      if (typeof parsed.muted === 'boolean') {
        this.muted = parsed.muted;
      }
    } catch {
      // Ignore unavailable or malformed localStorage
    }
  }

  private savePrefs() {
    try {
      localStorage.setItem(
        AUDIO_PREFS_KEY,
        JSON.stringify({ volume: this.volume, muted: this.muted })
      );
    } catch {
      // Ignore storage errors
    }
  }

  private computeMasterGain(): number {
    if (this.muted || this.volume <= 0.001) return 0;
    const shaped = Math.pow(this.volume, 1.5) * 0.90;
    return this.paused ? shaped * 0.08 : shaped;
  }

  private applyMasterGain(timeConstant = 0.06) {
    if (!this.masterGain || !this.ctx) return;
    this.masterGain.gain.setTargetAtTime(
      this.computeMasterGain(),
      this.ctx.currentTime,
      timeConstant
    );
  }

  private createSeamlessNoiseBuffer(ctx: AudioContext, bright: boolean): AudioBuffer {
    const durationSec = 8;
    const bufLen = ctx.sampleRate * durationSec;
    const fadeLen = Math.min(Math.floor(ctx.sampleRate * 0.25), Math.floor(bufLen / 8));
    const buf = ctx.createBuffer(2, bufLen, ctx.sampleRate);

    for (let ch = 0; ch < 2; ch++) {
      const raw = new Float32Array(bufLen + fadeLen);
      let b0 = 0, b1 = 0, b2 = 0, b3 = 0;
      for (let i = 0; i < raw.length; i++) {
        const white = Math.random() * 2 - 1;
        b0 = 0.997 * b0 + white * 0.029;
        b1 = 0.985 * b1 + white * 0.032;
        b2 = 0.950 * b2 + white * 0.048;
        b3 = 0.860 * b3 + white * 0.065;
        raw[i] = bright
          ? (b0 * 0.55 + b1 * 0.65 + b2 * 0.85 + b3 * 0.75 + white * 0.24) * 0.95
          : (b0 * 1.15 + b1 * 0.95 + b2 * 0.70 + b3 * 0.35 + white * 0.08) * 1.25;
      }
      const data = buf.getChannelData(ch);
      for (let i = 0; i < bufLen; i++) {
        data[i] = raw[i];
      }
      // Crossfade the end into the start so looping has zero click or discontinuity
      for (let i = 0; i < fadeLen; i++) {
        const t = i / fadeLen;
        const wTail = Math.cos(t * Math.PI * 0.5);
        const wHead = Math.sin(t * Math.PI * 0.5);
        data[i] = raw[i] * wHead + raw[bufLen + i] * wTail;
      }
    }
    return buf;
  }

  private connectWithPan(src: AudioNode, dest: AudioNode, pan: number) {
    if (this.ctx && typeof this.ctx.createStereoPanner === 'function') {
      const panner = this.ctx.createStereoPanner();
      panner.pan.value = clamp(pan, -1, 1);
      src.connect(panner).connect(dest);
    } else {
      src.connect(dest);
    }
  }

  public unlock() {
    if (this.initialized) {
      if (this.ctx && this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
      return;
    }

    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    const ctx = new AudioCtx();
    this.ctx = ctx;

    const master = ctx.createGain();
    master.gain.value = this.computeMasterGain();
    master.connect(ctx.destination);
    this.masterGain = master;

    this.pinkBuf = this.createSeamlessNoiseBuffer(ctx, false);
    this.brightBuf = this.createSeamlessNoiseBuffer(ctx, true);

    // 1. Soft ambient wind bed
    const windSrc = ctx.createBufferSource();
    windSrc.buffer = this.pinkBuf;
    windSrc.loop = true;
    const windFilter = ctx.createBiquadFilter();
    windFilter.type = 'bandpass';
    windFilter.frequency.value = 220;
    windFilter.Q.value = 0.9;
    const windGain = ctx.createGain();
    windGain.gain.value = 0;
    windSrc.connect(windFilter).connect(windGain).connect(master);
    windSrc.start(0, 0.2);
    this.windBedFilter = windFilter;
    this.windBedGain = windGain;

    // 2. Shroud & rigging Aeolian singing/howling (stereo high-Q resonators)
    const shroudLowSrc = ctx.createBufferSource();
    shroudLowSrc.buffer = this.brightBuf;
    shroudLowSrc.loop = true;
    const shroudLowFilter = ctx.createBiquadFilter();
    shroudLowFilter.type = 'bandpass';
    shroudLowFilter.frequency.value = 460;
    shroudLowFilter.Q.value = 8.5;
    const shroudLowGain = ctx.createGain();
    shroudLowGain.gain.value = 0;
    shroudLowSrc.connect(shroudLowFilter).connect(shroudLowGain);
    this.connectWithPan(shroudLowGain, master, -0.34);
    shroudLowSrc.start(0, 1.3);
    this.shroudLowFilter = shroudLowFilter;
    this.shroudLowGain = shroudLowGain;

    const shroudHighSrc = ctx.createBufferSource();
    shroudHighSrc.buffer = this.brightBuf;
    shroudHighSrc.loop = true;
    const shroudHighFilter = ctx.createBiquadFilter();
    shroudHighFilter.type = 'bandpass';
    shroudHighFilter.frequency.value = 920;
    shroudHighFilter.Q.value = 10.0;
    const shroudHighGain = ctx.createGain();
    shroudHighGain.gain.value = 0;
    shroudHighSrc.connect(shroudHighFilter).connect(shroudHighGain);
    this.connectWithPan(shroudHighGain, master, 0.34);
    shroudHighSrc.start(0, 3.7);
    this.shroudHighFilter = shroudHighFilter;
    this.shroudHighGain = shroudHighGain;

    // 3. Open-sea rolling swell bed
    const swellSrc = ctx.createBufferSource();
    swellSrc.buffer = this.pinkBuf;
    swellSrc.loop = true;
    const swellFilter = ctx.createBiquadFilter();
    swellFilter.type = 'lowpass';
    swellFilter.frequency.value = 150;
    swellFilter.Q.value = 0.8;
    const swellGain = ctx.createGain();
    swellGain.gain.value = 0;
    swellSrc.connect(swellFilter).connect(swellGain).connect(master);
    swellSrc.start(0, 2.5);
    this.swellFilter = swellFilter;
    this.swellGain = swellGain;

    // 4. Hull water wash & crisp bow cutwater hiss (strictly speed-gated)
    const hullSrc = ctx.createBufferSource();
    hullSrc.buffer = this.pinkBuf;
    hullSrc.loop = true;
    const hullFilter = ctx.createBiquadFilter();
    hullFilter.type = 'lowpass';
    hullFilter.frequency.value = 340;
    const hullGain = ctx.createGain();
    hullGain.gain.value = 0;
    hullSrc.connect(hullFilter).connect(hullGain).connect(master);
    hullSrc.start(0, 4.1);
    this.hullWashFilter = hullFilter;
    this.hullWashGain = hullGain;

    const bowSrc = ctx.createBufferSource();
    bowSrc.buffer = this.brightBuf;
    bowSrc.loop = true;
    const bowFilter = ctx.createBiquadFilter();
    bowFilter.type = 'bandpass';
    bowFilter.frequency.value = 1400;
    bowFilter.Q.value = 1.1;
    const bowGain = ctx.createGain();
    bowGain.gain.value = 0;
    bowSrc.connect(bowFilter).connect(bowGain).connect(master);
    bowSrc.start(0, 5.4);
    this.bowSprayFilter = bowFilter;
    this.bowSprayGain = bowGain;

    // 5. Sail luffing flutter
    const luffSrc = ctx.createBufferSource();
    luffSrc.buffer = this.pinkBuf;
    luffSrc.loop = true;
    const luffFilter = ctx.createBiquadFilter();
    luffFilter.type = 'bandpass';
    luffFilter.frequency.value = 150;
    luffFilter.Q.value = 0.85;
    const luffGain = ctx.createGain();
    luffGain.gain.value = 0;
    luffSrc.connect(luffFilter).connect(luffGain).connect(master);
    luffSrc.start(0, 6.2);
    this.luffFilter = luffFilter;
    this.luffGain = luffGain;

    // 6. Sheet rope rushing through blocks/winch when easing out
    const ropeSrc = ctx.createBufferSource();
    ropeSrc.buffer = this.brightBuf;
    ropeSrc.loop = true;
    const ropeFilter = ctx.createBiquadFilter();
    ropeFilter.type = 'bandpass';
    ropeFilter.frequency.value = 1350;
    ropeFilter.Q.value = 1.4;
    const ropeGain = ctx.createGain();
    ropeGain.gain.value = 0;
    ropeSrc.connect(ropeFilter).connect(ropeGain).connect(master);
    ropeSrc.start(0, 0.9);
    this.ropeSlipGain = ropeGain;

    // 7. Beta Marine 4-cyl diesel engine (warm muffled low-pass)
    const engGain = ctx.createGain();
    engGain.gain.value = 0;
    const engFilter = ctx.createBiquadFilter();
    engFilter.type = 'lowpass';
    engFilter.frequency.value = 195;

    const osc1 = ctx.createOscillator();
    osc1.type = 'sawtooth';
    osc1.frequency.value = 50;
    const osc2 = ctx.createOscillator();
    osc2.type = 'triangle';
    osc2.frequency.value = 100;

    osc1.connect(engFilter);
    osc2.connect(engFilter);
    engFilter.connect(engGain).connect(master);
    osc1.start();
    osc2.start();

    this.engineGain = engGain;
    this.engineOsc1 = osc1;
    this.engineOsc2 = osc2;

    this.initialized = true;
  }

  public setVolume(vol: number) {
    const v = clamp(vol, 0, 1);
    this.volume = v;
    if (v > 0.001) {
      this.lastNonZeroVolume = v;
      this.muted = false;
    } else {
      this.muted = true;
    }
    this.savePrefs();
    this.applyMasterGain(0.05);
  }

  public setMuted(muted: boolean) {
    this.muted = muted;
    if (!muted && this.volume <= 0.001) {
      this.volume = Math.max(0.25, this.lastNonZeroVolume);
    }
    this.savePrefs();
    this.applyMasterGain(0.06);
  }

  public setPaused(paused: boolean) {
    this.paused = paused;
    this.applyMasterGain(0.1);
  }

  private canPlayOneShot(): boolean {
    return Boolean(
      this.initialized &&
        this.ctx &&
        this.masterGain &&
        !this.muted &&
        !this.paused &&
        this.volume > 0.001
    );
  }

  public playGroundingThud() {
    if (!this.canPlayOneShot() || !this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(95, now);
    osc.frequency.exponentialRampToValueAtTime(32, now + 0.35);
    g.gain.setValueAtTime(0.45, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.4);
    osc.connect(g).connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.42);
  }

  public playRegattaBeep(high = false) {
    if (!this.canPlayOneShot() || !this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(high ? 880 : 520, now);
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.18, now + 0.012);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.15);
    osc.connect(g).connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.17);
  }

  public playRegattaHorn(double = false) {
    if (!this.canPlayOneShot() || !this.ctx || !this.masterGain) return;
    const ctx = this.ctx;
    const master = this.masterGain;
    const triggerBlast = (t0: number, dur: number) => {
      const filt = ctx.createBiquadFilter();
      filt.type = 'lowpass';
      filt.frequency.setValueAtTime(920, t0);
      filt.Q.value = 1.6;

      const g = ctx.createGain();
      g.gain.setValueAtTime(0.001, t0);
      g.gain.linearRampToValueAtTime(0.24, t0 + 0.045);
      g.gain.setValueAtTime(0.22, t0 + Math.max(0.08, dur - 0.12));
      g.gain.exponentialRampToValueAtTime(0.001, t0 + dur);

      filt.connect(g).connect(master);

      for (const [type, freq, gainScale] of [
        ['sawtooth', 214, 0.7],
        ['triangle', 321, 0.45],
      ] as const) {
        const osc = ctx.createOscillator();
        const og = ctx.createGain();
        osc.type = type;
        osc.frequency.setValueAtTime(freq, t0);
        osc.frequency.exponentialRampToValueAtTime(freq * 0.97, t0 + dur);
        og.gain.value = gainScale;
        osc.connect(og).connect(filt);
        osc.start(t0);
        osc.stop(t0 + dur + 0.03);
      }
    };

    const now = ctx.currentTime;
    if (double) {
      triggerBlast(now, 0.36);
      triggerBlast(now + 0.52, 0.58);
    } else {
      triggerBlast(now, 0.64);
    }
  }

  public playMarkChime() {
    if (!this.canPlayOneShot() || !this.ctx || !this.masterGain) return;
    const ctx = this.ctx;
    const master = this.masterGain;
    const now = ctx.currentTime;
    for (const [idx, freq] of [660, 990].entries()) {
      const t0 = now + idx * 0.11;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, t0);
      g.gain.setValueAtTime(0.001, t0);
      g.gain.linearRampToValueAtTime(0.18, t0 + 0.015);
      g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.34);
      osc.connect(g).connect(master);
      osc.start(t0);
      osc.stop(t0 + 0.36);
    }
  }

  private playWinchRatchet() {
    if (!this.canPlayOneShot() || !this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'square';
    osc.frequency.setValueAtTime(1650 + Math.random() * 250, now);
    osc.frequency.exponentialRampToValueAtTime(850, now + 0.028);
    g.gain.setValueAtTime(0.055, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.03);
    osc.connect(g).connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.032);
  }

  private playWaveSlam(intensity: number) {
    if (!this.canPlayOneShot() || !this.ctx || !this.masterGain) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const amp = clamp(intensity, 0, 1.2);

    // Hull bottom thud
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(78, now);
    osc.frequency.exponentialRampToValueAtTime(28, now + 0.24);
    g.gain.setValueAtTime(0.24 * Math.min(1, amp), now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.26);
    osc.connect(g).connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.28);

    // Wet bow splash burst
    if (this.brightBuf) {
      const dur = 0.55;
      const src = ctx.createBufferSource();
      src.buffer = this.brightBuf;
      src.loop = true;
      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.Q.value = 1.1;
      filter.frequency.setValueAtTime(1200, now);
      filter.frequency.exponentialRampToValueAtTime(450, now + dur);

      const sg = ctx.createGain();
      sg.gain.setValueAtTime(0.0001, now);
      sg.gain.linearRampToValueAtTime(0.15 * amp, now + 0.045);
      sg.gain.exponentialRampToValueAtTime(0.0001, now + dur);

      src.connect(filter).connect(sg);
      this.connectWithPan(sg, this.masterGain, (Math.random() - 0.5) * 0.45);
      src.start(now, Math.random() * 6.5);
      src.stop(now + dur + 0.03);
    }
  }

  private playChainClink() {
    if (!this.canPlayOneShot() || !this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(1100 + Math.random() * 500, now);
    g.gain.setValueAtTime(0.09, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.08);
    osc.connect(g).connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.09);
  }

  private playHullLap(intensity: number) {
    if (!this.canPlayOneShot() || !this.ctx || !this.masterGain || !this.pinkBuf) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const dur = 0.18 + Math.random() * 0.16;
    const pan = (Math.random() - 0.5) * 0.85;
    const peak = (0.14 + Math.random() * 0.16) * clamp(intensity, 0.25, 1.3);

    const src = ctx.createBufferSource();
    src.buffer = this.pinkBuf;
    src.loop = true;

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.Q.value = 2.8;
    filter.frequency.setValueAtTime(420 + Math.random() * 140, now);
    filter.frequency.exponentialRampToValueAtTime(220 + Math.random() * 60, now + dur);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(peak, now + 0.04);
    g.gain.exponentialRampToValueAtTime(0.0001, now + dur);

    src.connect(filter).connect(g);
    this.connectWithPan(g, this.masterGain, pan);
    src.start(now, Math.random() * 7.0);
    src.stop(now + dur + 0.02);

    // Subtle hollow wooden water "plop" resonance on some laps
    if (Math.random() < 0.55) {
      const osc = ctx.createOscillator();
      const og = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(155 + Math.random() * 30, now + 0.01);
      osc.frequency.exponentialRampToValueAtTime(98, now + 0.14);
      og.gain.setValueAtTime(0.0001, now);
      og.gain.linearRampToValueAtTime(0.045 * clamp(intensity, 0.3, 1.2), now + 0.025);
      og.gain.exponentialRampToValueAtTime(0.0001, now + 0.145);
      osc.connect(og);
      this.connectWithPan(og, this.masterGain, pan * 0.8);
      osc.start(now);
      osc.stop(now + 0.16);
    }
  }

  private playBreakingWave(intensity: number) {
    if (
      !this.canPlayOneShot() ||
      !this.ctx ||
      !this.masterGain ||
      !this.brightBuf ||
      !this.pinkBuf
    ) {
      return;
    }
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const amp = clamp(intensity, 0.15, 1.35);
    const totalDur = 1.8 + Math.random() * 1.35;
    const attackDur = 0.35 + Math.random() * 0.25;
    const pan = (Math.random() - 0.5) * 1.4; // -0.7..+0.7 port/starboard

    // 1. Whitewater breaking crest hiss
    const foamSrc = ctx.createBufferSource();
    foamSrc.buffer = this.brightBuf;
    foamSrc.loop = true;

    const foamFilter = ctx.createBiquadFilter();
    foamFilter.type = 'bandpass';
    foamFilter.Q.value = 0.95;
    foamFilter.frequency.setValueAtTime(1450 + Math.random() * 650, now);
    foamFilter.frequency.exponentialRampToValueAtTime(340 + Math.random() * 180, now + totalDur);

    const foamGain = ctx.createGain();
    foamGain.gain.setValueAtTime(0.0001, now);
    foamGain.gain.linearRampToValueAtTime(0.16 + 0.26 * amp, now + attackDur);
    foamGain.gain.exponentialRampToValueAtTime(0.0001, now + totalDur);

    foamSrc.connect(foamFilter).connect(foamGain);
    this.connectWithPan(foamGain, this.masterGain, pan);
    foamSrc.start(now, Math.random() * 6.5);
    foamSrc.stop(now + totalDur + 0.04);

    // 2. Breaking curl low-mid rumble
    const bodyDur = totalDur * 0.82;
    const bodySrc = ctx.createBufferSource();
    bodySrc.buffer = this.pinkBuf;
    bodySrc.loop = true;

    const bodyFilter = ctx.createBiquadFilter();
    bodyFilter.type = 'lowpass';
    bodyFilter.frequency.setValueAtTime(260, now);
    bodyFilter.frequency.exponentialRampToValueAtTime(110, now + bodyDur);

    const bodyGain = ctx.createGain();
    bodyGain.gain.setValueAtTime(0.0001, now);
    bodyGain.gain.linearRampToValueAtTime(0.14 + 0.20 * amp, now + Math.min(0.25, attackDur));
    bodyGain.gain.exponentialRampToValueAtTime(0.0001, now + bodyDur);

    bodySrc.connect(bodyFilter).connect(bodyGain);
    this.connectWithPan(bodyGain, this.masterGain, pan * 0.7);
    bodySrc.start(now, Math.random() * 6.5);
    bodySrc.stop(now + bodyDur + 0.04);
  }

  private playRigCreak(intensity: number) {
    if (!this.canPlayOneShot() || !this.ctx || !this.masterGain) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const dur = 0.28;
    const amp = clamp(intensity, 0.2, 1.2);

    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(185 + Math.random() * 25, now);
    osc.frequency.exponentialRampToValueAtTime(145 + Math.random() * 15, now + dur);

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 320;
    filter.Q.value = 3.2;

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(0.025 * amp, now + 0.06);
    g.gain.exponentialRampToValueAtTime(0.0001, now + dur);

    osc.connect(filter).connect(g);
    this.connectWithPan(g, this.masterGain, (Math.random() - 0.5) * 0.5);
    osc.start(now);
    osc.stop(now + dur + 0.03);
  }

  public update(p: AudioUpdateParams) {
    if (!this.initialized || !this.ctx) return;
    const now = this.ctx.currentTime;
    const t = p.time;

    // 0 in sheltered harbor, 1 in exposed open Atlantic
    const exposure = smoothstep(0.32, 0.82, p.shelter);
    const harborQuiet = (1 - exposure) * (p.isMooredOrAnchored ? 1.0 : 0.82);

    // 1. Soft ambient wind bed (gentle in light wind, very quiet in harbor)
    const windCurve = Math.pow(clamp((p.apparentWindKts - 2.5) / 26, 0, 1.4), 1.65);
    const windHarborScale = 1 - 0.85 * harborQuiet;
    const gustMod = 0.88 + 0.12 * Math.sin(t * 0.55 + Math.sin(t * 0.19) * 1.4);
    const windBedLevel = windCurve * 0.24 * windHarborScale * gustMod;
    this.windBedGain?.gain.setTargetAtTime(windBedLevel, now, 0.16);
    this.windBedFilter?.frequency.setTargetAtTime(
      165 + clamp(p.apparentWindKts / 34, 0, 1.2) * 380,
      now,
      0.18
    );

    // 2. Shroud & rigging Aeolian singing/howling ("bruit dans les haubans")
    const shroudGate = smoothstep(11.5, 29.0, p.apparentWindKts);
    const shroudScale = shroudGate * (1 - 0.88 * harborQuiet);
    const howlWaveLow = 0.65 + 0.35 * Math.sin(t * 0.72 + Math.sin(t * 0.27) * 1.8);
    const howlWaveHigh = 0.62 + 0.38 * Math.sin(t * 0.94 + 1.1 + Math.sin(t * 0.31) * 1.6);
    const shroudWindNorm = clamp((p.apparentWindKts - 11.5) / 26, 0, 1.15);

    this.shroudLowGain?.gain.setTargetAtTime(shroudScale * 0.32 * howlWaveLow, now, 0.14);
    this.shroudLowFilter?.frequency.setTargetAtTime(
      380 + shroudWindNorm * 490 + 28 * Math.sin(t * 0.85),
      now,
      0.15
    );
    this.shroudHighGain?.gain.setTargetAtTime(shroudScale * 0.24 * howlWaveHigh, now, 0.14);
    this.shroudHighFilter?.frequency.setTargetAtTime(
      760 + shroudWindNorm * 820 + 45 * Math.sin(t * 1.15 + 0.8),
      now,
      0.15
    );

    // 3. Open-sea rolling swell bed (exposed water & >11 kts true wind)
    const seaWindGate = smoothstep(10.5, 30.0, p.trueWindKts);
    const swellWave = 0.62 + 0.38 * Math.sin(t * 0.88 + Math.sin(t * 0.23) * 1.1);
    const swellLevel = seaWindGate * exposure * 0.20 * swellWave;
    this.swellGain?.gain.setTargetAtTime(swellLevel, now, 0.22);
    this.swellFilter?.frequency.setTargetAtTime(115 + seaWindGate * exposure * 140, now, 0.25);

    // 4. Hull water wash & bow cutwater hiss (strictly 0 when stopped/moored!)
    const speedFactor = clamp((p.speedKts - 0.35) / 7.2, 0, 1.45);
    const hullLevel = Math.pow(speedFactor, 1.35) * 0.26 + p.waveImpact * 0.10 * exposure;
    this.hullWashGain?.gain.setTargetAtTime(hullLevel, now, 0.1);
    this.hullWashFilter?.frequency.setTargetAtTime(
      210 + speedFactor * 680 + p.waveImpact * 360 * exposure,
      now,
      0.12
    );

    const bowFactor = clamp((p.speedKts - 3.0) / 6.5, 0, 1.3);
    const bowLevel = Math.pow(bowFactor, 1.6) * 0.16;
    this.bowSprayGain?.gain.setTargetAtTime(bowLevel, now, 0.1);
    this.bowSprayFilter?.frequency.setTargetAtTime(1150 + bowFactor * 1100, now, 0.12);

    // 5. Sail luffing flutter (irregular multi-frequency canvas flapping)
    const flutter = Math.max(
      0,
      0.5 + 0.5 * Math.sin(t * 11.7 + Math.sin(t * 3.4) * 2.2) * Math.sin(t * 17.3)
    );
    const luffWindScale = clamp(p.apparentWindKts / 14, 0, 1.25);
    const luffVol = p.luffFactor * (0.025 + 0.15 * flutter) * luffWindScale * (1 - 0.5 * harborQuiet);
    this.luffGain?.gain.setTargetAtTime(luffVol, now, 0.04);
    this.luffFilter?.frequency.setTargetAtTime(115 + flutter * 110, now, 0.04);

    // 6. Bronze winch ratchet vs sheet slip
    if (p.sheetRate < -0.05 && t - this.lastWinchClick > 0.075 && this.canPlayOneShot()) {
      this.lastWinchClick = t;
      this.playWinchRatchet();
    }
    const slipVol = p.sheetRate > 0.05 ? Math.min(0.14, p.sheetRate * 0.28) : 0.0;
    this.ropeSlipGain?.gain.setTargetAtTime(slipVol, now, 0.04);

    // 7. Beta Marine diesel (scales smoothly with throttle RPM in both ahead & astern)
    const absMotor = Math.abs(p.motorThrottle);
    this.engineGain?.gain.setTargetAtTime(absMotor * 0.10, now, 0.1);
    this.engineOsc1?.frequency.setTargetAtTime(42 + absMotor * 24, now, 0.1);
    this.engineOsc2?.frequency.setTargetAtTime(84 + absMotor * 48, now, 0.1);

    // 8. Anchor / mooring line chain clink
    if (p.anchorMoving && t - this.lastAnchorClick > 0.16 && this.canPlayOneShot()) {
      this.lastAnchorClick = t;
      this.playChainClink();
    }

    // 9. One-shot maritime dynamics (skip scheduling while muted/paused)
    if (!this.canPlayOneShot()) return;

    // Reset stale future timers if simulation time jumped backward (e.g., reset)
    if (this.nextLapTime - t > 6) this.nextLapTime = t + 0.5;
    if (this.nextWaveBurstTime - t > 8) this.nextWaveBurstTime = t + 1.0;
    if (this.nextCreakTime - t > 10) this.nextCreakTime = t + 2.0;

    // Harbour / calm-water soft hull lapping ("clapot")
    if ((p.shelter < 0.55 || p.speedKts < 2.2) && t >= this.nextLapTime) {
      const slowness = 1 - smoothstep(0.6, 2.3, p.speedKts);
      const lapIntensity =
        (0.55 + 0.45 * clamp(p.trueWindKts / 14, 0, 1)) * Math.max(0.35, slowness);
      this.playHullLap(lapIntensity);
      this.nextLapTime = t + 0.9 + Math.random() * 1.65;
    }

    // Breaking-wave surf bursts ("vagues déferlantes") in exposed sea
    const waveBurstReady = exposure > 0.25 && p.trueWindKts > 11.5;
    if (waveBurstReady && (t >= this.nextWaveBurstTime || (p.waveImpact > 0.42 && t >= this.nextWaveBurstTime - 1.1))) {
      const intensity = smoothstep(11.5, 30.0, p.trueWindKts) * exposure + p.waveImpact * 0.35;
      this.playBreakingWave(intensity);
      const period = clamp(4.8 - (p.trueWindKts - 11.5) * 0.13, 1.9, 4.8);
      this.nextWaveBurstTime = t + period * (0.72 + Math.random() * 0.58);
    }

    // Bow wave slam thud + wet splash on steep head-sea impacts
    if (p.waveImpact > 0.52 && exposure > 0.25 && t - this.lastSlamSound > 1.25) {
      this.lastSlamSound = t;
      this.playWaveSlam(p.waveImpact * exposure);
    }

    // Occasional subtle wooden spar/block creak under strong heel & wave load
    if (
      !p.isMooredOrAnchored &&
      Math.abs(p.heelRad) > 0.21 &&
      (p.apparentWindKts > 15 || p.waveImpact > 0.28) &&
      t >= this.nextCreakTime
    ) {
      const creakAmp = clamp((Math.abs(p.heelRad) - 0.18) / 0.35, 0.3, 1.1);
      this.playRigCreak(creakAmp);
      this.nextCreakTime = t + 3.5 + Math.random() * 4.0;
    }
  }
}
