import type { LightningStrikeEvent } from '../world/sky';

const AUDIO_PREFS_KEY = 'tally_ho_audio_v1';
const DEFAULT_VOLUME = 0.45;

export interface AudioUpdateParams {
  time: number;
  apparentWindKts: number;
  trueWindKts: number;
  baseWindKts?: number;
  gustiness?: number;
  storminess?: number;
  cloudCover?: number;
  lightningStrike?: LightningStrikeEvent | null;
  headingRad?: number;
  speedKts: number;
  shelter: number; // 0.18 sheltered harbor .. 1.0 open sea
  isMooredOrAnchored: boolean;
  anchorState?: 'STOWED' | 'DROPPING' | 'ANCHORED' | 'RAISING' | 'MOORED';
  luffFactor: number;
  heelRad: number;
  yHeave?: number;
  pitchRad?: number;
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

  private rainFilter: BiquadFilterNode | null = null;
  private rainGain: GainNode | null = null;

  // Real field-recorded audio beds (Opus .webm with automatic AAC .m4a fallback for 100% browser & mobile compatibility)
  private realOceanGain: GainNode | null = null;
  private realOceanFilter: BiquadFilterNode | null = null;
  private realWindGain: GainNode | null = null;
  private realWindFilter: BiquadFilterNode | null = null;
  private realRainGain: GainNode | null = null;
  private realLapGain: GainNode | null = null;
  private realChainSrc: AudioBufferSourceNode | null = null;
  private realChainGain: GainNode | null = null;

  private thunderBuffers: AudioBuffer[] = [];
  private anchorSplashBuf: AudioBuffer | null = null;
  private boatCreakBuf: AudioBuffer | null = null;
  private hasRealOcean = false;
  private hasRealWind = false;
  private hasRealRain = false;
  private hasRealLap = false;
  private hasRealChain = false;
  private samplesLoading = false;

  public volume = DEFAULT_VOLUME;
  public muted = false;
  private paused = false;
  private lastNonZeroVolume = DEFAULT_VOLUME;
  private initialized = false;

  private lastAnchorClick = 0;
  private lastWinchClick = 0;
  private lastSlamSound = 0;
  private lastHeavyCreakTime = -10;
  private nextLapTime = 0;
  private nextWaveBurstTime = 0;
  private nextCreakTime = 0;
  private nextGustTime = 0;
  private nextSailSnapTime = 0;
  private smoothApparentWind = 10;
  private prevAnchorState: string = 'STOWED';
  private prevHeave = 0;
  private prevHeelRad = 0;
  private prevTime = 0;
  private lastLightningId = 0;
  private lastThunderIdx = -1;
  private pendingThunders: Array<{
    triggerAt: number;
    intensity: number;
    distanceNorm: number;
    pan: number;
  }> = [];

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

    // 8. Storm squall rain & wind-driven spray patter bed
    const rainSrc = ctx.createBufferSource();
    rainSrc.buffer = this.brightBuf;
    rainSrc.loop = true;
    const rainFilter = ctx.createBiquadFilter();
    rainFilter.type = 'bandpass';
    rainFilter.frequency.value = 2400;
    rainFilter.Q.value = 0.75;
    const rainGain = ctx.createGain();
    rainGain.gain.value = 0;
    rainSrc.connect(rainFilter).connect(rainGain).connect(master);
    rainSrc.start(0, 3.1);
    this.rainFilter = rainFilter;
    this.rainGain = rainGain;

    this.initialized = true;
    void this.loadRealSamples();
  }

  /**
   * Detects Opus/WebM support once and loads lightweight real field recordings asynchronously
   * (~343 KB total in Opus .webm, with automatic ~520 KB AAC .m4a fallback for older iOS/Safari).
   * Synthetic beds remain active as seamless fallback until each real buffer finishes decoding.
   */
  private async loadRealSamples(): Promise<void> {
    if (this.samplesLoading || !this.ctx || !this.masterGain) return;
    this.samplesLoading = true;
    const ctx = this.ctx;
    const master = this.masterGain;

    let preferWebm = false;
    try {
      const testAudio = document.createElement('audio');
      preferWebm = testAudio.canPlayType('audio/webm; codecs="opus"') !== '';
    } catch {
      preferWebm = false;
    }
    const exts = preferWebm ? (['webm', 'm4a'] as const) : (['m4a', 'webm'] as const);

    const fetchDecode = async (name: string): Promise<AudioBuffer | null> => {
      for (const ext of exts) {
        try {
          const resp = await fetch(`./audio/${name}.${ext}`);
          if (!resp.ok) continue;
          const arr = await resp.arrayBuffer();
          return await ctx.decodeAudioData(arr);
        } catch {
          // Try fallback codec transparently
        }
      }
      return null;
    };

    const startLoopBed = (
      buf: AudioBuffer,
      filterType: BiquadFilterType,
      freq: number,
      q: number
    ): { filter: BiquadFilterNode; gain: GainNode } => {
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.loop = true;
      const filter = ctx.createBiquadFilter();
      filter.type = filterType;
      filter.frequency.value = freq;
      filter.Q.value = q;
      const gain = ctx.createGain();
      gain.gain.value = 0;
      src.connect(filter).connect(gain).connect(master);
      src.start(0, Math.random() * Math.max(0.1, buf.duration * 0.5));
      return { filter, gain };
    };

    await Promise.all([
      fetchDecode('ocean_waves').then((buf) => {
        if (!buf) return;
        const bed = startLoopBed(buf, 'lowpass', 950, 0.7);
        this.realOceanFilter = bed.filter;
        this.realOceanGain = bed.gain;
        this.hasRealOcean = true;
      }),
      fetchDecode('wind_howl').then((buf) => {
        if (!buf) return;
        const bed = startLoopBed(buf, 'bandpass', 480, 0.85);
        this.realWindFilter = bed.filter;
        this.realWindGain = bed.gain;
        this.hasRealWind = true;
      }),
      fetchDecode('storm_rain').then((buf) => {
        if (!buf) return;
        const bed = startLoopBed(buf, 'bandpass', 2400, 0.65);
        this.realRainGain = bed.gain;
        this.hasRealRain = true;
      }),
      fetchDecode('hull_lap').then((buf) => {
        if (!buf) return;
        const bed = startLoopBed(buf, 'bandpass', 850, 0.7);
        this.realLapGain = bed.gain;
        this.hasRealLap = true;
      }),
      fetchDecode('anchor_splash').then((buf) => {
        if (buf) this.anchorSplashBuf = buf;
      }),
      fetchDecode('anchor_chain').then((buf) => {
        if (!buf) return;
        const src = ctx.createBufferSource();
        src.buffer = buf;
        src.loop = true;
        const gain = ctx.createGain();
        gain.gain.value = 0;
        src.connect(gain).connect(master);
        src.start(0);
        this.realChainSrc = src;
        this.realChainGain = gain;
        this.hasRealChain = true;
      }),
      fetchDecode('boat_creak').then((buf) => {
        if (buf) this.boatCreakBuf = buf;
      }),
      Promise.all([
        fetchDecode('thunder_1'),
        fetchDecode('thunder_2'),
        fetchDecode('thunder_3'),
        fetchDecode('thunder_4'),
      ]).then((list) => {
        this.thunderBuffers = list.filter((b): b is AudioBuffer => b !== null);
      }),
    ]);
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

  /**
   * Realistic heavy iron anchor chain running through bow roller / windlass ("chaîne d'ancre").
   * Distinct cadence & weight for dropping (fast rattle) vs raising (heavy rhythmic haul-up pawl).
   */
  private playChainClink(raising = false) {
    if (!this.canPlayOneShot() || !this.ctx || !this.masterGain) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const links = raising ? 2 : 3;
    for (let i = 0; i < links; i++) {
      const t0 = now + i * (raising ? 0.055 : 0.032) + Math.random() * 0.014;
      // Metallic inharmonic iron link ring
      for (const ratio of [1.0, 1.63, 2.41]) {
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = ratio > 2 ? 'square' : 'triangle';
        const baseHz = (raising ? 540 : 720) + Math.random() * 340;
        osc.frequency.setValueAtTime(baseHz * ratio, t0);
        osc.frequency.exponentialRampToValueAtTime(baseHz * ratio * 0.88, t0 + 0.075);
        const amp = (raising ? 0.055 : 0.045) / ratio;
        g.gain.setValueAtTime(amp, t0);
        g.gain.exponentialRampToValueAtTime(0.0005, t0 + (raising ? 0.095 : 0.065));
        osc.connect(g);
        this.connectWithPan(g, this.masterGain, (Math.random() - 0.5) * 0.25);
        osc.start(t0);
        osc.stop(t0 + 0.11);
      }
    }
    // Mechanical windlass pawl clank & hawsepipe rumble when hauling up
    if (this.brightBuf) {
      const src = ctx.createBufferSource();
      src.buffer = this.brightBuf;
      const filt = ctx.createBiquadFilter();
      filt.type = 'bandpass';
      filt.frequency.value = raising ? 1450 : 2100;
      filt.Q.value = 2.8;
      const g = ctx.createGain();
      g.gain.setValueAtTime(raising ? 0.09 : 0.07, now);
      g.gain.exponentialRampToValueAtTime(0.0008, now + 0.11);
      src.connect(filt).connect(g).connect(this.masterGain);
      src.start(now, Math.random() * 5.0);
      src.stop(now + 0.12);
    }
  }

  /**
   * Heavy iron anchor plunging into the water ("plouf" quand l'ancre tombe à l'eau):
   * uses the real recorded water-splash sample + deep sub-surface plunge thump.
   */
  private playAnchorSplash(delaySec = 0.28) {
    if (!this.canPlayOneShot() || !this.ctx || !this.masterGain) return;
    const ctx = this.ctx;
    const t0 = ctx.currentTime + Math.max(0, delaySec);

    if (this.anchorSplashBuf) {
      const src = ctx.createBufferSource();
      src.buffer = this.anchorSplashBuf;
      src.playbackRate.value = 0.90 + Math.random() * 0.12;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.001, t0);
      g.gain.linearRampToValueAtTime(0.72, t0 + 0.025);
      g.gain.setValueAtTime(0.68, t0 + Math.max(0.2, this.anchorSplashBuf.duration - 0.5));
      g.gain.exponentialRampToValueAtTime(0.001, t0 + this.anchorSplashBuf.duration);
      src.connect(g).connect(this.masterGain);
      src.start(t0);
      return;
    }

    if (this.brightBuf) {
      const src = ctx.createBufferSource();
      src.buffer = this.brightBuf;
      const filt = ctx.createBiquadFilter();
      filt.type = 'bandpass';
      filt.frequency.setValueAtTime(1100, t0);
      filt.frequency.exponentialRampToValueAtTime(280, t0 + 0.85);
      filt.Q.value = 0.8;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.001, t0);
      g.gain.linearRampToValueAtTime(0.38, t0 + 0.03);
      g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.95);
      src.connect(filt).connect(g).connect(this.masterGain);
      src.start(t0, Math.random() * 4.0);
      src.stop(t0 + 1.0);
    }
  }

  /**
   * Crisp canvas whip-crack when sails luff hard into the wind ("faseiements qui claquent").
   */
  private playSailSnap(intensity: number) {
    if (!this.canPlayOneShot() || !this.ctx || !this.masterGain || !this.pinkBuf || !this.brightBuf) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const amp = clamp(intensity, 0.15, 1.15);
    const pan = (Math.random() - 0.5) * 0.5;

    // Low cloth "whump"
    const lo = ctx.createBufferSource();
    lo.buffer = this.pinkBuf;
    const lf = ctx.createBiquadFilter();
    lf.type = 'bandpass';
    lf.frequency.setValueAtTime(185 + Math.random() * 65, now);
    lf.Q.value = 1.2;
    const lg = ctx.createGain();
    lg.gain.setValueAtTime(0.001, now);
    lg.gain.linearRampToValueAtTime(0.24 * amp, now + 0.012);
    lg.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
    lo.connect(lf).connect(lg);
    this.connectWithPan(lg, this.masterGain, pan);
    lo.start(now, Math.random() * 5.0);
    lo.stop(now + 0.18);

    // Sharp canvas crack transient
    const hi = ctx.createBufferSource();
    hi.buffer = this.brightBuf;
    const hf = ctx.createBiquadFilter();
    hf.type = 'bandpass';
    hf.frequency.setValueAtTime(980 + Math.random() * 520, now);
    hf.Q.value = 1.6;
    const hg = ctx.createGain();
    hg.gain.setValueAtTime(0.001, now);
    hg.gain.linearRampToValueAtTime(0.18 * amp, now + 0.006);
    hg.gain.exponentialRampToValueAtTime(0.001, now + 0.075);
    hi.connect(hf).connect(hg);
    this.connectWithPan(hg, this.masterGain, pan);
    hi.start(now, Math.random() * 5.0);
    hi.stop(now + 0.09);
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

  /**
   * Major wooden hull/rig groan — triggered ONLY on sudden heel surges (over-sheeting, gust knockdown)
   * or violent wave impacts while heeled, never on a repetitive loop.
   */
  private playRigCreak(intensity: number, heelStrain = 0.4, heelSign = 0) {
    if (!this.canPlayOneShot() || !this.ctx || !this.masterGain) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const amp = clamp(intensity, 0.25, 1.15);
    const strain = clamp(heelStrain, 0, 1);
    const pan = clamp(heelSign * 0.35 + (Math.random() - 0.5) * 0.35, -0.75, 0.75);

    if (this.boatCreakBuf) {
      const src = ctx.createBufferSource();
      src.buffer = this.boatCreakBuf;
      src.playbackRate.value = 0.88 + strain * 0.22 + (Math.random() - 0.5) * 0.14;
      const filt = ctx.createBiquadFilter();
      filt.type = 'lowpass';
      filt.frequency.value = 1500 + strain * 2200;
      const g = ctx.createGain();
      // Start at a small random offset so even rare surges never sound identical
      const startOff = Math.random() * 0.45;
      const cDur = Math.max(0.6, (this.boatCreakBuf.duration - startOff) / src.playbackRate.value);
      const peakGain = Math.min(0.75, 0.56 * amp);
      g.gain.setValueAtTime(0.001, now);
      g.gain.linearRampToValueAtTime(peakGain, now + 0.09);
      g.gain.setValueAtTime(peakGain * 0.85, now + Math.max(0.16, cDur - 0.55));
      g.gain.exponentialRampToValueAtTime(0.001, now + cDur);
      src.connect(filt).connect(g);
      this.connectWithPan(g, this.masterGain, pan);
      src.start(now, startOff);
      return;
    }

    this.playSubtleWoodCreak(amp * 0.7, heelSign);
  }

  /**
   * Very light, brief, organic timber micro-creak when holding steady heel (never intrusive or repetitive).
   */
  private playSubtleWoodCreak(intensity: number, heelSign = 0) {
    if (!this.canPlayOneShot() || !this.ctx || !this.masterGain) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const dur = 0.18 + Math.random() * 0.16;
    const amp = clamp(intensity, 0.15, 0.7);
    const pan = clamp(heelSign * 0.28 + (Math.random() - 0.5) * 0.5, -0.7, 0.7);

    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    const baseHz = 115 + Math.random() * 95;
    osc.frequency.setValueAtTime(baseHz, now);
    osc.frequency.linearRampToValueAtTime(baseHz * (0.76 + Math.random() * 0.14), now + dur);

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 340 + Math.random() * 240;
    filter.Q.value = 3.2;

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(0.032 * amp, now + 0.045);
    g.gain.exponentialRampToValueAtTime(0.0001, now + dur);

    osc.connect(filter).connect(g);
    this.connectWithPan(g, this.masterGain, pan);
    osc.start(now);
    osc.stop(now + dur + 0.03);
  }

  /**
   * Sweeping stereo wind-gust whoosh ("rafale"):
   * low chest-rumble air rush + whistling rigging sweep panning smoothly across the boat.
   */
  private playWindGust(strength: number, allowHowl = false) {
    if (!this.ctx || !this.masterGain || !this.pinkBuf || !this.brightBuf) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const amp = clamp(strength, 0.15, 1.35);
    const attack = 0.55 + Math.random() * 0.55;
    const hold = 0.45 + Math.random() * 0.65;
    const release = 1.9 + Math.random() * 1.5;
    const dur = attack + hold + release;
    const startPan = (Math.random() < 0.5 ? -1 : 1) * (0.35 + Math.random() * 0.45);
    const endPan = -startPan * (0.45 + Math.random() * 0.4);

    // Layer A: Deep turbulent air-pressure rush
    const bodySrc = ctx.createBufferSource();
    bodySrc.buffer = this.pinkBuf;
    bodySrc.loop = true;
    const bodyFilter = ctx.createBiquadFilter();
    bodyFilter.type = 'bandpass';
    bodyFilter.Q.value = 1.35;
    bodyFilter.frequency.setValueAtTime(115 + Math.random() * 35, now);
    bodyFilter.frequency.exponentialRampToValueAtTime(280 + amp * 220, now + attack + hold * 0.4);
    bodyFilter.frequency.exponentialRampToValueAtTime(125, now + dur);

    const bodyGain = ctx.createGain();
    bodyGain.gain.setValueAtTime(0.0001, now);
    bodyGain.gain.linearRampToValueAtTime(0.24 * amp, now + attack);
    bodyGain.gain.linearRampToValueAtTime(0.19 * amp, now + attack + hold);
    bodyGain.gain.exponentialRampToValueAtTime(0.0001, now + dur);

    if (typeof ctx.createStereoPanner === 'function') {
      const panner = ctx.createStereoPanner();
      panner.pan.setValueAtTime(clamp(startPan, -1, 1), now);
      panner.pan.linearRampToValueAtTime(clamp(endPan, -1, 1), now + dur);
      bodySrc.connect(bodyFilter).connect(bodyGain).connect(panner).connect(this.masterGain);
    } else {
      bodySrc.connect(bodyFilter).connect(bodyGain).connect(this.masterGain);
    }
    bodySrc.start(now, Math.random() * 5.0);
    bodySrc.stop(now + dur + 0.05);

    // Layer B: High whistling shroud/sail gust sweep (ONLY in storm-force winds >= 39 kts!)
    if (!allowHowl) return;
    const howlSrc = ctx.createBufferSource();
    howlSrc.buffer = this.brightBuf;
    howlSrc.loop = true;
    const howlFilter = ctx.createBiquadFilter();
    howlFilter.type = 'bandpass';
    howlFilter.Q.value = 4.2 + Math.random() * 2.5;
    const peakHz = 560 + amp * 680 + Math.random() * 220;
    howlFilter.frequency.setValueAtTime(340, now);
    howlFilter.frequency.exponentialRampToValueAtTime(peakHz, now + attack + hold * 0.3);
    howlFilter.frequency.exponentialRampToValueAtTime(310, now + dur);

    const howlGain = ctx.createGain();
    howlGain.gain.setValueAtTime(0.0001, now);
    howlGain.gain.linearRampToValueAtTime(0.13 * amp, now + attack * 0.9);
    howlGain.gain.exponentialRampToValueAtTime(0.0001, now + dur * 0.92);

    this.connectWithPan(howlGain, this.masterGain, startPan * 0.7);
    howlSrc.connect(howlFilter).connect(howlGain);
    howlSrc.start(now, Math.random() * 5.0);
    howlSrc.stop(now + dur + 0.05);
  }

  /**
   * Plays a real recorded thunderclap (thunder_1..4, never repeating twice in a row)
   * spatialized to the lightning flash's stereo bearing, with automatic synthetic fallback.
   */
  private playThunder(intensity: number, distance: number, panOverride?: number) {
    if (!this.ctx || !this.masterGain) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const dist = clamp(distance, 0.12, 1.0);
    const amp = clamp(intensity, 0.25, 1.25) * (1.0 - dist * 0.45);
    const pan = panOverride !== undefined ? clamp(panOverride, -0.92, 0.92) : (Math.random() - 0.5) * 1.1;

    if (this.thunderBuffers.length > 0) {
      let idx = Math.floor(Math.random() * this.thunderBuffers.length);
      if (this.thunderBuffers.length > 1 && idx === this.lastThunderIdx) {
        idx = (idx + 1 + Math.floor(Math.random() * (this.thunderBuffers.length - 1))) % this.thunderBuffers.length;
      }
      this.lastThunderIdx = idx;
      const buf = this.thunderBuffers[idx];

      const src = ctx.createBufferSource();
      src.buffer = buf;
      // Subtle random pitch/speed variation (±9%) so every strike sounds unique
      src.playbackRate.value = 0.91 + Math.random() * 0.18;

      // Distance air-absorption lowpass (close = crisp crack + rumble, distant = deep muffled horizon roll)
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 4200 - dist * 3400;
      lp.Q.value = 0.7;

      const g = ctx.createGain();
      const dur = buf.duration / src.playbackRate.value;
      g.gain.setValueAtTime(0.001, now);
      g.gain.linearRampToValueAtTime(0.92 * amp, now + 0.04 + dist * 0.12);
      g.gain.setValueAtTime(0.85 * amp, now + Math.max(0.2, dur - 1.0));
      g.gain.exponentialRampToValueAtTime(0.001, now + dur);

      src.connect(lp).connect(g);
      this.connectWithPan(g, this.masterGain, pan);
      src.start(now);
      return;
    }

    if (!this.pinkBuf || !this.brightBuf) return;
    // Synthetic fallback if samples haven't finished downloading yet
    const boomDur = 3.8 + dist * 2.6;
    const boomSrc = ctx.createBufferSource();
    boomSrc.buffer = this.pinkBuf;
    boomSrc.loop = true;
    const boomFilter = ctx.createBiquadFilter();
    boomFilter.type = 'lowpass';
    boomFilter.Q.value = 1.2;
    boomFilter.frequency.setValueAtTime(240 - dist * 100, now);
    boomFilter.frequency.exponentialRampToValueAtTime(48, now + boomDur);
    const boomGain = ctx.createGain();
    boomGain.gain.setValueAtTime(0.0001, now);
    boomGain.gain.linearRampToValueAtTime(0.52 * amp, now + 0.18 + dist * 0.2);
    boomGain.gain.exponentialRampToValueAtTime(0.0001, now + boomDur);
    boomSrc.connect(boomFilter).connect(boomGain);
    this.connectWithPan(boomGain, this.masterGain, pan);
    boomSrc.start(now, Math.random() * 5.0);
    boomSrc.stop(now + boomDur + 0.08);
  }

  public update(p: AudioUpdateParams) {
    if (!this.initialized || !this.ctx) return;
    const now = this.ctx.currentTime;
    const t = p.time;

    // 0 in sheltered harbor, 1 in exposed open Atlantic
    const exposure = smoothstep(0.32, 0.82, p.shelter);
    const harborQuiet = (1 - exposure) * (p.isMooredOrAnchored ? 1.0 : 0.82);

    const storminess = clamp(p.storminess ?? 0, 0, 1);
    const cloudCover = clamp(p.cloudCover ?? 0, 0, 1);
    const gustiness = clamp(p.gustiness ?? 0.15, 0, 1);
    const baseWind = p.baseWindKts ?? p.trueWindKts;
    this.smoothApparentWind += (p.apparentWindKts - this.smoothApparentWind) * 0.04;
    const gustExcess = Math.max(0, p.trueWindKts - baseWind);
    const windSurge = Math.max(0, p.apparentWindKts - this.smoothApparentWind);
    const liveGustFactor = clamp((gustExcess * 0.14 + windSurge * 0.18) * (0.65 + gustiness * 0.65), 0, 1.2);
    // Effective storm intensity combines preset storminess + heavy squall conditions (dark clouds + strong wind)
    const squallFactor = smoothstep(0.66, 0.92, cloudCover) * smoothstep(17.0, 29.0, p.trueWindKts);
    const effectiveStorm = Math.max(storminess, squallFactor * 0.85);

    // 1. Soft airy ambient breeze (gentle below 38 kts — ZERO howling until >= 39 kts!)
    const windCurve = Math.pow(clamp((p.apparentWindKts - 4.0) / 30, 0, 1.45), 1.6);
    const windHarborScale = 1 - 0.84 * harborQuiet;
    const gustMod = 0.88 + 0.12 * Math.sin(t * 0.55 + Math.sin(t * 0.19) * 1.4) + liveGustFactor * 0.36;
    const windBedLevel = windCurve * 0.18 * windHarborScale * gustMod;
    this.windBedGain?.gain.setTargetAtTime(windBedLevel, now, 0.16);
    this.windBedFilter?.frequency.setTargetAtTime(
      140 + clamp(p.apparentWindKts / 38, 0, 1.2) * 320 + liveGustFactor * 160,
      now,
      0.16
    );

    // 2. Storm wind howling & shroud Aeolian screaming ("hurlement dans les haubans"):
    // Strictly silent below 39 knots apparent wind; kicks in progressively from 39+ knots!
    const howlGate = smoothstep(38.5, 48.0, p.apparentWindKts);
    if (this.hasRealWind && this.realWindGain && this.realWindFilter) {
      this.realWindGain.gain.setTargetAtTime(howlGate * 0.36 * windHarborScale * gustMod, now, 0.18);
      this.realWindFilter.frequency.setTargetAtTime(
        520 + howlGate * 680 + liveGustFactor * 320,
        now,
        0.16
      );
    }

    const shroudScale = howlGate * (1 - 0.85 * harborQuiet) * (1.0 + liveGustFactor * 0.40);
    const howlWaveLow = 0.65 + 0.35 * Math.sin(t * 0.72 + Math.sin(t * 0.27) * 1.8);
    const howlWaveHigh = 0.62 + 0.38 * Math.sin(t * 0.94 + 1.1 + Math.sin(t * 0.31) * 1.6);
    const shroudWindNorm = clamp((p.apparentWindKts - 38.5) / 18, 0, 1.2);

    this.shroudLowGain?.gain.setTargetAtTime(shroudScale * 0.30 * howlWaveLow, now, 0.14);
    this.shroudLowFilter?.frequency.setTargetAtTime(
      420 + shroudWindNorm * 420 + liveGustFactor * 130 + 28 * Math.sin(t * 0.85),
      now,
      0.14
    );
    this.shroudHighGain?.gain.setTargetAtTime(shroudScale * 0.22 * howlWaveHigh, now, 0.14);
    this.shroudHighFilter?.frequency.setTargetAtTime(
      820 + shroudWindNorm * 720 + liveGustFactor * 200 + 45 * Math.sin(t * 1.15 + 0.8),
      now,
      0.14
    );

    // 3. Swell-synchronized ocean wave passage ("passage des vagues synchronisé avec la houle")
    const dtEst = clamp(t - this.prevTime, 0.008, 0.12);
    const curHeave = p.yHeave ?? 0;
    const heaveVel = (curHeave - this.prevHeave) / dtEst;
    this.prevHeave = curHeave;
    this.prevTime = t;
    const swellCrest = clamp(
      0.42 + curHeave * 0.42 + Math.max(0, heaveVel) * 0.28 + Math.abs(p.pitchRad ?? 0) * 1.6 + p.waveImpact * 0.55,
      0.18,
      1.65
    );
    const seaWindGate = smoothstep(8.0, 28.0, p.trueWindKts);
    const swellLevel = seaWindGate * exposure * 0.20 * swellCrest;
    this.swellGain?.gain.setTargetAtTime(this.hasRealOcean ? swellLevel * 0.35 : swellLevel, now, 0.14);
    this.swellFilter?.frequency.setTargetAtTime(115 + seaWindGate * exposure * 120 * swellCrest, now, 0.16);
    if (this.hasRealOcean && this.realOceanGain && this.realOceanFilter) {
      const realOceanLevel = (0.04 + seaWindGate * 0.28) * exposure * swellCrest;
      this.realOceanGain.gain.setTargetAtTime(realOceanLevel, now, 0.14);
      this.realOceanFilter.frequency.setTargetAtTime(
        380 + seaWindGate * 850 + clamp(swellCrest - 0.5, 0, 1.2) * 900,
        now,
        0.14
      );
    }

    // Gentle real water lapping bed in calm harbors & anchorages
    if (this.hasRealLap && this.realLapGain) {
      const calmFactor = (1 - smoothstep(1.2, 4.2, p.speedKts)) * (0.45 + 0.55 * (1 - exposure));
      const lapMod = 0.72 + 0.28 * swellCrest;
      this.realLapGain.gain.setTargetAtTime(calmFactor * 0.11 * lapMod, now, 0.22);
    }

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

    // 8. Anchor splash ("plouf") on drop + real recorded heavy iron anchor chain loop (dropping / raising)
    const curAnchorState = p.anchorState ?? (p.anchorMoving ? 'RAISING' : 'STOWED');
    if (curAnchorState === 'DROPPING' && this.prevAnchorState !== 'DROPPING' && this.canPlayOneShot()) {
      this.playAnchorSplash(0.28);
    }
    this.prevAnchorState = curAnchorState;

    if (this.hasRealChain && this.realChainGain && this.realChainSrc) {
      const chainActive = p.anchorMoving && this.canPlayOneShot();
      const targetGain = chainActive ? (curAnchorState === 'DROPPING' ? 0.52 : 0.42) : 0.0;
      const targetRate = curAnchorState === 'DROPPING' ? 1.06 : 0.78;
      this.realChainGain.gain.setTargetAtTime(targetGain, now, chainActive ? 0.06 : 0.12);
      this.realChainSrc.playbackRate.setTargetAtTime(targetRate, now, 0.08);
    } else {
      const chainInterval = curAnchorState === 'DROPPING' ? 0.11 : 0.19;
      if (p.anchorMoving && t - this.lastAnchorClick > chainInterval && this.canPlayOneShot()) {
        this.lastAnchorClick = t;
        this.playChainClink(curAnchorState === 'RAISING');
      }
    }

    // 8b. Storm squall rain & driving spray patter (real recorded rain sample with synthetic fallback)
    const rainGate = smoothstep(0.24, 0.88, effectiveStorm);
    const rainMod = 0.82 + 0.18 * Math.sin(t * 0.41 + Math.sin(t * 0.17) * 1.5) + liveGustFactor * 0.25;
    if (this.hasRealRain && this.realRainGain) {
      this.realRainGain.gain.setTargetAtTime(rainGate * 0.22 * rainMod, now, 0.35);
      this.rainGain?.gain.setTargetAtTime(0, now, 0.35);
    } else {
      this.rainGain?.gain.setTargetAtTime(rainGate * 0.16 * rainMod, now, 0.35);
      this.rainFilter?.frequency.setTargetAtTime(1950 + rainGate * 1100 + liveGustFactor * 600, now, 0.28);
    }

    // 9. One-shot maritime dynamics (skip scheduling while muted/paused)
    if (!this.canPlayOneShot()) return;

    // Reset stale future timers if simulation time jumped backward (e.g., reset)
    if (this.nextLapTime - t > 6) this.nextLapTime = t + 0.5;
    if (this.nextWaveBurstTime - t > 8) this.nextWaveBurstTime = t + 1.0;
    if (this.nextCreakTime - t > 10) this.nextCreakTime = t + 2.0;
    if (this.nextGustTime - t > 14) this.nextGustTime = t + 1.5;
    if (this.nextSailSnapTime - t > 4) this.nextSailSnapTime = t + 0.3;

    // Crisp sail luffing snaps ("faseiements qui claquent")
    if (p.luffFactor > 0.22 && p.apparentWindKts > 7.5 && t >= this.nextSailSnapTime) {
      const snapAmp = p.luffFactor * clamp(p.apparentWindKts / 18, 0.35, 1.15) * (1 - 0.45 * harborQuiet);
      this.playSailSnap(snapAmp);
      const snapGap = clamp(0.62 - p.luffFactor * 0.32 - clamp(p.apparentWindKts / 45, 0, 0.22), 0.14, 0.65);
      this.nextSailSnapTime = t + snapGap * (0.65 + Math.random() * 0.85);
    }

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

    // Event-driven wooden hull & rig creaking:
    // 1. Real groan ONLY on sudden heel surges (over-sheeting, gust knockdown) or hard wave impacts while heeled (min 6.5s cooldown)
    const absHeelDeg = Math.abs(p.heelRad) * (180 / Math.PI);
    const heelRateDegPerSec = ((Math.abs(p.heelRad) - Math.abs(this.prevHeelRad)) / dtEst) * (180 / Math.PI);
    this.prevHeelRad = p.heelRad;
    const heelStrain = clamp((absHeelDeg - 12.0) / 22.0, 0, 1.0);
    const suddenHeelJolt = heelRateDegPerSec > 5.5 && absHeelDeg > 13.5;
    const heavyWaveHeel = p.waveImpact > 0.48 && absHeelDeg > 14.0;
    const overSheetJolt = p.sheetRate < -0.12 && absHeelDeg > 15.0 && heelRateDegPerSec > 2.2;

    if (
      !p.isMooredOrAnchored &&
      (suddenHeelJolt || heavyWaveHeel || overSheetJolt) &&
      t - this.lastHeavyCreakTime > 6.5
    ) {
      this.lastHeavyCreakTime = t;
      const creakAmp = clamp(0.45 + heelStrain * 0.65 + (heavyWaveHeel ? 0.2 : 0), 0.4, 1.15);
      this.playRigCreak(creakAmp, heelStrain, Math.sign(p.heelRad));
    }

    // 2. When holding steady heel (>15°), only very rare, very quiet subtle wood micro-creaks (10–20s apart, never repetitive!)
    if (!p.isMooredOrAnchored && absHeelDeg > 15.0 && t >= this.nextCreakTime) {
      this.playSubtleWoodCreak(0.25 + heelStrain * 0.40, Math.sign(p.heelRad));
      this.nextCreakTime = t + 10.0 + Math.random() * 11.0;
    }

    // Sweeping stereo wind gusts ("rafales") during gusty winds, squalls, or storms
    const gustReady = (p.apparentWindKts > 11.5 && (gustiness > 0.18 || effectiveStorm > 0.2 || liveGustFactor > 0.28));
    if (gustReady && (t >= this.nextGustTime || (liveGustFactor > 0.45 && t >= this.nextGustTime - 2.4))) {
      const gustStrength =
        clamp((p.apparentWindKts - 9.0) / 24.0, 0.25, 1.15) *
        (0.55 + 0.45 * Math.max(gustiness, effectiveStorm, liveGustFactor)) *
        (1.0 - 0.65 * harborQuiet);
      if (gustStrength > 0.18) {
        this.playWindGust(gustStrength, p.apparentWindKts >= 39.0);
      }
      const baseGap = clamp(9.5 - effectiveStorm * 4.5 - gustiness * 3.0, 3.2, 9.5);
      this.nextGustTime = t + baseGap * (0.68 + Math.random() * 0.72);
    }

    // Lightning-synchronized stereo thunder: fires ONLY 1.0–3.6 s after a real visible lightning flash!
    if (p.lightningStrike && p.lightningStrike.id !== this.lastLightningId) {
      this.lastLightningId = p.lightningStrike.id;
      const delay = 1.0 + p.lightningStrike.distanceNorm * 2.6;
      const relAz = p.lightningStrike.azimuthRad - (p.headingRad ?? 0);
      this.pendingThunders.push({
        triggerAt: t + delay,
        intensity: p.lightningStrike.intensity,
        distanceNorm: p.lightningStrike.distanceNorm,
        pan: Math.sin(relAz) * 0.88,
      });
    }
    for (let i = this.pendingThunders.length - 1; i >= 0; i--) {
      const pt = this.pendingThunders[i];
      if (t >= pt.triggerAt) {
        this.playThunder(pt.intensity, pt.distanceNorm, pt.pan);
        this.pendingThunders.splice(i, 1);
      } else if (pt.triggerAt - t > 10) {
        this.pendingThunders.splice(i, 1);
      }
    }
  }
}
