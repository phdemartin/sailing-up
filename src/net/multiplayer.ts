import * as THREE from 'three';
import { BoatId, isBoatId } from '../boat/boatCatalog';
import { MapId } from '../world/terrainData';
import type { RegattaPeerProgress, RegattaSyncConfig } from '../world/regattaSystem';
import { tr } from '../i18n';

export interface BoatSyncState {
  x: number;
  z: number;
  vx: number;
  vz: number;
  heading: number;
  yHeave: number;
  heel: number;
  pitch: number;
  speedKts: number;
  sailHoist: number;
  boomAngle: number;
  tillerAngle: number;
  tack: 'STARBOARD' | 'PORT';
  headsailSide: number;
  headsailTrim: number;
  mainTrim: number;
  luffFactor: number;
  windPressure: number;
  anchorDeployed: number;
  anchorSeabedDepth: number;
  motorOn: boolean;
  spinnakerHoist?: number;
  spinnakerPoleSide?: number;
}

export interface EnvSyncState {
  mapId: MapId;
  weatherPresetId: string;
  baseWindSpeedKts: number;
  baseWindDirDeg: number;
  gustiness: number;
  timeOfDayHours: number;
  cloudCover: number;
  simTime: number;
}

export interface RemotePeer {
  id: string;
  name: string;
  boatId: BoatId;
  isHost: boolean;
  target: BoatSyncState;
  render: BoatSyncState;
  lastRxAt: number;
  initialized: boolean;
}

export interface ChatMessage {
  id: string;
  name: string;
  boatId: BoatId;
  text: string;
  at: number;
}

export interface MultiplayerStatus {
  connected: boolean;
  connecting: boolean;
  reconnecting: boolean;
  roomCode: string | null;
  selfId: string | null;
  hostId: string | null;
  isHost: boolean;
  peers: RemotePeer[];
}

export interface MultiplayerCallbacks {
  onStatusChange: (status: MultiplayerStatus) => void;
  onEnvSync: (env: EnvSyncState) => void;
  onChat: (msg: ChatMessage) => void;
  onToast: (msg: string, durationSec?: number) => void;
  onRegattaSync?: (cfg: RegattaSyncConfig | null) => void;
  onPeerRegattaProgress?: (peerId: string, progress: RegattaPeerProgress | null) => void;
  getBoatState: () => BoatSyncState;
  getEnvState: () => EnvSyncState;
}

const NAME_STORAGE_KEY = 'tallyho_sailor_name_v1';

export function loadSavedSailorName(): string {
  try {
    const raw = localStorage.getItem(NAME_STORAGE_KEY);
    if (raw && raw.trim()) return raw.trim().slice(0, 22);
  } catch {
    // Ignore storage errors
  }
  return 'Skipper';
}

export function saveSailorName(name: string): void {
  try {
    localStorage.setItem(NAME_STORAGE_KEY, name.trim().slice(0, 22));
  } catch {
    // Ignore storage errors
  }
}

function defaultBoatSync(): BoatSyncState {
  return {
    x: 0,
    z: 0,
    vx: 0,
    vz: 0,
    heading: 0,
    yHeave: 0,
    heel: 0,
    pitch: 0,
    speedKts: 0,
    sailHoist: 0.9,
    boomAngle: -0.25,
    tillerAngle: 0,
    tack: 'PORT',
    headsailSide: -1,
    headsailTrim: 0.24,
    mainTrim: 0.24,
    luffFactor: 0,
    windPressure: 0.5,
    anchorDeployed: 0,
    anchorSeabedDepth: 15,
    motorOn: false,
    spinnakerHoist: 0,
    spinnakerPoleSide: 1,
  };
}

function lerpAngle(a: number, b: number, t: number): number {
  let diff = ((b - a + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return a + diff * t;
}

const RECONNECT_BACKOFF_MS = [1000, 2000, 3500, 5000, 7500];

function makeSessionId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `s_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

export class MultiplayerClient {
  private ws: WebSocket | null = null;
  private connected = false;
  private connecting = false;
  private reconnecting = false;
  private intentionalLeave = false;
  private roomCode: string | null = null;
  private selfId: string | null = null;
  private hostId: string | null = null;
  private isHost = false;
  private readonly sessionId = makeSessionId();
  private desiredRoom: {
    code: string;
    name: string;
    boatId: BoatId;
    wasHost: boolean;
  } | null = null;
  private pendingMeta: { name: string; boatId: BoatId } = {
    name: loadSavedSailorName(),
    boatId: 'tally-ho',
  };
  private reconnectAttempt = 0;
  private reconnectTimer: number | null = null;
  private keepaliveTimer: number | null = null;
  private lastRxMs = 0;

  private readonly peers = new Map<string, RemotePeer>();
  private readonly cb: MultiplayerCallbacks;
  private lastStateSentMs = 0;
  private lastRegattaSentMs = 0;
  private lastRegattaSig = '';

  constructor(cb: MultiplayerCallbacks) {
    this.cb = cb;

    const triggerImmediateRetry = () => {
      if (this.reconnecting && this.desiredRoom && !this.intentionalLeave) {
        this.scheduleReconnect(200, true);
      }
    };
    window.addEventListener('online', triggerImmediateRetry);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') {
        triggerImmediateRetry();
      }
    });
  }

  private getWsUrl(): string {
    const isElectron = Boolean(
      (window as unknown as { sailingUpDesktop?: { isElectron?: boolean } }).sailingUpDesktop?.isElectron
    );
    const host = window.location.hostname;
    const isExternalEmbed =
      isElectron ||
      window.location.protocol === 'file:' ||
      host.endsWith('.itch.zone') ||
      host.endsWith('.itch.io') ||
      host === 'itch.io';
    if (isExternalEmbed) {
      return 'wss://tallyho.demartinenchile.com/ws';
    }
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${proto}//${window.location.host}/ws`;
  }

  public getStatus(): MultiplayerStatus {
    return {
      connected: this.connected,
      connecting: this.connecting,
      reconnecting: this.reconnecting,
      roomCode: this.roomCode,
      selfId: this.selfId,
      hostId: this.hostId,
      isHost: this.isHost,
      peers: Array.from(this.peers.values()),
    };
  }

  private emitStatus(): void {
    this.cb.onStatusChange(this.getStatus());
  }

  private stopKeepalive(): void {
    if (this.keepaliveTimer !== null) {
      window.clearInterval(this.keepaliveTimer);
      this.keepaliveTimer = null;
    }
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private startKeepalive(ws: WebSocket): void {
    this.stopKeepalive();
    this.lastRxMs = Date.now();
    this.keepaliveTimer = window.setInterval(() => {
      if (this.ws !== ws || ws.readyState !== WebSocket.OPEN) {
        this.stopKeepalive();
        return;
      }
      if (Date.now() - this.lastRxMs > 45_000) {
        // Recover silently dropped half-open Wi-Fi / ISP / tunnel sockets
        ws.close();
        return;
      }
      this.sendRaw({ type: 'ping', t: Date.now() });
    }, 15_000);
  }

  private scheduleReconnect(explicitDelayMs?: number, resetBackoff = false): void {
    if (!this.desiredRoom || this.intentionalLeave) return;
    if (resetBackoff) {
      this.reconnectAttempt = 0;
    }
    this.clearReconnectTimer();
    const delay =
      explicitDelayMs ??
      RECONNECT_BACKOFF_MS[Math.min(this.reconnectAttempt, RECONNECT_BACKOFF_MS.length - 1)];
    this.reconnectAttempt += 1;

    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.desiredRoom || this.intentionalLeave) return;
      void this.attemptRejoin();
    }, delay);
  }

  private async attemptRejoin(): Promise<void> {
    const target = this.desiredRoom;
    if (!target || this.intentionalLeave) return;
    try {
      const ws = await this.ensureSocket();
      if (this.intentionalLeave || !this.desiredRoom || ws.readyState !== WebSocket.OPEN) return;
      this.sendRaw({
        type: 'rejoin',
        code: target.code,
        sessionId: this.sessionId,
        name: target.name,
        boatId: target.boatId,
        wasHost: target.wasHost,
        state: this.cb.getBoatState(),
        env: this.cb.getEnvState(),
      });
    } catch {
      if (this.desiredRoom && !this.intentionalLeave) {
        this.reconnecting = true;
        this.connecting = false;
        this.emitStatus();
        this.scheduleReconnect();
      }
    }
  }

  private ensureSocket(): Promise<WebSocket> {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      return Promise.resolve(this.ws);
    }
    if (this.ws && this.ws.readyState === WebSocket.CONNECTING) {
      return new Promise((resolve, reject) => {
        const ws = this.ws!;
        const onOpen = () => {
          cleanup();
          resolve(ws);
        };
        const onErr = () => {
          cleanup();
          reject(new Error('WebSocket connection failed'));
        };
        const cleanup = () => {
          ws.removeEventListener('open', onOpen);
          ws.removeEventListener('error', onErr);
        };
        ws.addEventListener('open', onOpen);
        ws.addEventListener('error', onErr);
      });
    }

    this.connecting = true;
    this.emitStatus();

    return new Promise((resolve, reject) => {
      const ws = new WebSocket(this.getWsUrl());
      this.ws = ws;
      let settled = false;

      ws.addEventListener('open', () => {
        settled = true;
        this.connected = true;
        this.connecting = false;
        this.startKeepalive(ws);
        this.emitStatus();
        resolve(ws);
      });

      ws.addEventListener('message', (ev) => {
        if (typeof ev.data === 'string') {
          this.lastRxMs = Date.now();
          this.handleMessage(ev.data);
        }
      });

      ws.addEventListener('close', () => {
        this.stopKeepalive();
        if (this.ws === ws) {
          this.ws = null;
        }
        const shouldReconnect = Boolean(!this.intentionalLeave && this.desiredRoom);
        this.connected = false;
        this.connecting = false;
        this.peers.clear();

        if (shouldReconnect && this.desiredRoom) {
          const firstDrop = !this.reconnecting;
          this.reconnecting = true;
          this.roomCode = this.desiredRoom.code;
          this.emitStatus();
          if (firstDrop) {
            this.cb.onToast(
              tr(
                `Connexion instable — reconnexion au salon ${this.desiredRoom.code}…`,
                `Connection lost — reconnecting to room ${this.desiredRoom.code}…`
              ),
              3.4
            );
          }
          this.scheduleReconnect(undefined, firstDrop);
        } else {
          this.reconnecting = false;
          this.roomCode = null;
          this.selfId = null;
          this.hostId = null;
          this.isHost = false;
          this.emitStatus();
        }
      });

      ws.addEventListener('error', () => {
        if (!settled) {
          settled = true;
          this.stopKeepalive();
          this.connected = false;
          this.connecting = false;
          if (this.ws === ws) {
            this.ws = null;
          }
          this.emitStatus();
          reject(new Error('WebSocket error'));
        }
      });
    });
  }

  private sendRaw(obj: unknown): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(obj));
    }
  }

  private handleMessage(raw: string): void {
    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }

    switch (msg.type) {
      case 'pong':
        break;

      case 'joined': {
        this.clearReconnectTimer();
        this.reconnecting = false;
        this.reconnectAttempt = 0;
        this.connected = true;
        this.roomCode = String(msg.code || '');
        this.selfId = String(msg.selfId || '');
        this.hostId = String(msg.hostId || '');
        this.isHost = Boolean(msg.isHost);
        this.desiredRoom = {
          code: this.roomCode,
          name: this.pendingMeta.name,
          boatId: this.pendingMeta.boatId,
          wasHost: this.isHost || Boolean(this.desiredRoom?.wasHost),
        };
        this.peers.clear();

        const peerList = Array.isArray(msg.peers) ? msg.peers : [];
        for (const p of peerList) {
          const added = this.upsertPeerFromSummary(p as Record<string, unknown>);
          if (added && (p as Record<string, unknown>).regattaProgress !== undefined) {
            this.cb.onPeerRegattaProgress?.(
              added.id,
              ((p as Record<string, unknown>).regattaProgress as RegattaPeerProgress | null) ?? null
            );
          }
        }
        if (!this.isHost && msg.env) {
          this.cb.onEnvSync(msg.env as EnvSyncState);
        }
        if (!this.isHost && msg.regatta !== undefined) {
          this.cb.onRegattaSync?.((msg.regatta as RegattaSyncConfig | null) ?? null);
        }
        if (msg.reconnected) {
          this.cb.onToast(
            tr(`Reconnecté au salon ${this.roomCode} !`, `Reconnected to room ${this.roomCode}!`),
            2.8
          );
        }
        this.emitStatus();
        break;
      }

      case 'left': {
        this.clearReconnectTimer();
        this.reconnecting = false;
        this.desiredRoom = null;
        this.roomCode = null;
        this.hostId = null;
        this.isHost = false;
        this.peers.clear();
        this.emitStatus();
        break;
      }

      case 'peer_joined': {
        if (msg.peer) {
          const added = this.upsertPeerFromSummary(msg.peer as Record<string, unknown>);
          if (added) {
            this.cb.onToast(
              msg.reconnected
                ? tr(`${added.name} est de retour sur le plan d’eau.`, `${added.name} reconnected to the fleet.`)
                : tr(`${added.name} vient de rejoindre le plan d’eau !`, `${added.name} joined the fleet!`),
              3.0
            );
          }
          this.emitStatus();
        }
        break;
      }

      case 'peer_left': {
        const pid = String(msg.id || '');
        const old = this.peers.get(pid);
        if (msg.hostId) {
          this.hostId = String(msg.hostId);
          this.isHost = this.hostId === this.selfId;
          if (this.desiredRoom && this.isHost) {
            this.desiredRoom.wasHost = true;
          }
        }
        this.peers.delete(pid);
        for (const peer of this.peers.values()) {
          peer.isHost = peer.id === this.hostId;
        }
        if (old) {
          this.cb.onToast(tr(`${old.name} a quitté la sortie.`, `${old.name} left the session.`), 2.6);
        }
        this.emitStatus();
        break;
      }

      case 'host_change': {
        this.hostId = String(msg.hostId || '');
        this.isHost = this.hostId === this.selfId;
        if (this.desiredRoom && this.isHost) {
          this.desiredRoom.wasHost = true;
        }
        for (const peer of this.peers.values()) {
          peer.isHost = peer.id === this.hostId;
        }
        if (this.isHost) {
          this.cb.onToast(tr('Vous êtes désormais l’hôte de la sortie.', 'You are now the session host.'), 3.2);
        }
        this.emitStatus();
        break;
      }

      case 'peer_meta': {
        const pid = String(msg.id || '');
        const peer = this.peers.get(pid);
        if (peer) {
          if (typeof msg.name === 'string') peer.name = msg.name;
          if (isBoatId(msg.boatId)) peer.boatId = msg.boatId;
          this.emitStatus();
        }
        break;
      }

      case 'peer_state': {
        const pid = String(msg.id || '');
        const st = msg.state as BoatSyncState | undefined;
        if (!st) break;
        let peer = this.peers.get(pid);
        if (!peer) {
          peer = {
            id: pid,
            name: String(msg.name || 'Marin'),
            boatId: isBoatId(msg.boatId) ? msg.boatId : 'tally-ho',
            isHost: pid === this.hostId,
            target: { ...st },
            render: { ...st },
            lastRxAt: performance.now(),
            initialized: true,
          };
          this.peers.set(pid, peer);
          this.emitStatus();
        } else {
          if (typeof msg.name === 'string') peer.name = msg.name;
          if (isBoatId(msg.boatId)) peer.boatId = msg.boatId;
          Object.assign(peer.target, st);
          if (!peer.initialized) {
            Object.assign(peer.render, st);
            peer.initialized = true;
          }
          peer.lastRxAt = performance.now();
        }
        break;
      }

      case 'env': {
        if (!this.isHost && msg.env) {
          this.cb.onEnvSync(msg.env as EnvSyncState);
        }
        break;
      }

      case 'regatta': {
        if (!this.isHost) {
          this.cb.onRegattaSync?.((msg.regatta as RegattaSyncConfig | null) ?? null);
        }
        break;
      }

      case 'peer_regatta_progress': {
        const pid = String(msg.id || '');
        if (pid && pid !== this.selfId) {
          this.cb.onPeerRegattaProgress?.(
            pid,
            (msg.progress as RegattaPeerProgress | null) ?? null
          );
        }
        break;
      }

      case 'chat': {
        this.cb.onChat({
          id: String(msg.id || ''),
          name: String(msg.name || 'Marin'),
          boatId: isBoatId(msg.boatId) ? msg.boatId : 'tally-ho',
          text: String(msg.text || ''),
          at: Date.now(),
        });
        break;
      }

      case 'error': {
        const reason = String(msg.reason || 'unknown');
        if (reason === 'room_not_found') {
          this.cb.onToast(tr('Code de salon introuvable.', 'Session code not found.'), 3.4);
        } else if (reason === 'room_full') {
          this.cb.onToast(tr('Ce salon est complet.', 'This session is full.'), 3.4);
        } else {
          this.cb.onToast(tr('Serveur multijoueur indisponible.', 'Multiplayer server unavailable.'), 3.4);
        }
        break;
      }
    }
  }

  private upsertPeerFromSummary(raw: Record<string, unknown>): RemotePeer | null {
    const pid = String(raw.id || '');
    if (!pid || pid === this.selfId) return null;
    const rawState = (raw.state as BoatSyncState | null) ?? defaultBoatSync();
    const peer: RemotePeer = {
      id: pid,
      name: String(raw.name || 'Marin'),
      boatId: isBoatId(raw.boatId) ? raw.boatId : 'tally-ho',
      isHost: Boolean(raw.isHost),
      target: { ...rawState },
      render: { ...rawState },
      lastRxAt: performance.now(),
      initialized: Boolean(raw.state),
    };
    this.peers.set(pid, peer);
    return peer;
  }

  public async createRoom(
    name: string,
    boatId: BoatId,
    state: BoatSyncState,
    env: EnvSyncState
  ): Promise<void> {
    this.intentionalLeave = false;
    this.clearReconnectTimer();
    this.reconnecting = false;
    this.pendingMeta = { name, boatId };
    await this.ensureSocket();
    this.sendRaw({ type: 'create', sessionId: this.sessionId, name, boatId, state, env });
  }

  public async joinRoom(
    code: string,
    name: string,
    boatId: BoatId,
    state: BoatSyncState
  ): Promise<void> {
    this.intentionalLeave = false;
    this.clearReconnectTimer();
    this.reconnecting = false;
    this.pendingMeta = { name, boatId };
    await this.ensureSocket();
    this.sendRaw({ type: 'join', sessionId: this.sessionId, code, name, boatId, state });
  }

  public leaveRoom(): void {
    this.intentionalLeave = true;
    this.clearReconnectTimer();
    this.reconnecting = false;
    this.desiredRoom = null;
    if (this.connected && this.roomCode) {
      this.sendRaw({ type: 'leave' });
    }
    this.roomCode = null;
    this.hostId = null;
    this.isHost = false;
    this.peers.clear();
    this.emitStatus();
  }

  public sendBoatMeta(boatId: BoatId, name: string): void {
    this.pendingMeta = { name, boatId };
    if (this.desiredRoom) {
      this.desiredRoom.boatId = boatId;
      this.desiredRoom.name = name;
    }
    if (!this.connected || !this.roomCode) return;
    this.sendRaw({ type: 'boat', boatId, name });
  }

  public sendEnv(env: EnvSyncState): void {
    if (!this.connected || !this.roomCode || !this.isHost) return;
    this.sendRaw({ type: 'env', env });
  }

  public sendRegatta(regatta: RegattaSyncConfig | null): void {
    if (!this.connected || !this.roomCode || !this.isHost) return;
    this.sendRaw({ type: 'regatta', regatta });
  }

  public sendRegattaProgress(progress: RegattaPeerProgress | null): void {
    if (!this.connected || !this.roomCode) return;
    const now = performance.now();
    const sig = progress
      ? `${progress.raceId}|${progress.status}|${progress.nextMarkIdx}|${progress.finishedAtMs ?? ''}`
      : 'null';
    if (sig === this.lastRegattaSig && now - this.lastRegattaSentMs < 950) return;
    this.lastRegattaSig = sig;
    this.lastRegattaSentMs = now;
    this.sendRaw({ type: 'regatta_progress', progress });
  }

  public sendChat(text: string): void {
    if (!this.connected || !this.roomCode || !text.trim()) return;
    this.sendRaw({ type: 'chat', text: text.trim().slice(0, 140) });
  }

  public sendState(state: BoatSyncState): void {
    if (!this.connected || !this.roomCode) return;
    const now = performance.now();
    if (now - this.lastStateSentMs < 80) return; // ~12.5 Hz
    this.lastStateSentMs = now;
    this.sendRaw({ type: 'state', state });
  }

  public stepInterpolation(dt: number): RemotePeer[] {
    const kPos = Math.min(1, dt * 8.5);
    const kSlow = Math.min(1, dt * 6.0);
    const now = performance.now();
    const out: RemotePeer[] = [];

    for (const peer of this.peers.values()) {
      const t = peer.target;
      const r = peer.render;
      const staleSec = Math.min(0.35, Math.max(0, (now - peer.lastRxAt) / 1000));
      const predX = t.x + t.vx * staleSec * 0.55;
      const predZ = t.z + t.vz * staleSec * 0.55;

      const distSq = (predX - r.x) * (predX - r.x) + (predZ - r.z) * (predZ - r.z);
      if (distSq > 2500) {
        // Snap immediately on large teleport / rendezvous jump
        Object.assign(r, t);
      } else {
        r.x = THREE.MathUtils.lerp(r.x, predX, kPos);
        r.z = THREE.MathUtils.lerp(r.z, predZ, kPos);
        r.vx = t.vx;
        r.vz = t.vz;
        r.heading = lerpAngle(r.heading, t.heading, kPos);
        r.yHeave = THREE.MathUtils.lerp(r.yHeave, t.yHeave, kPos);
        r.heel = THREE.MathUtils.lerp(r.heel, t.heel, kSlow);
        r.pitch = THREE.MathUtils.lerp(r.pitch, t.pitch, kSlow);
        r.speedKts = THREE.MathUtils.lerp(r.speedKts, t.speedKts, kSlow);
        r.sailHoist = THREE.MathUtils.lerp(r.sailHoist, t.sailHoist, kSlow);
        r.boomAngle = lerpAngle(r.boomAngle, t.boomAngle, kSlow);
        r.tillerAngle = THREE.MathUtils.lerp(r.tillerAngle, t.tillerAngle, kSlow);
        r.tack = t.tack;
        r.headsailSide = t.headsailSide;
        r.headsailTrim = THREE.MathUtils.lerp(r.headsailTrim, t.headsailTrim, kSlow);
        r.mainTrim = THREE.MathUtils.lerp(r.mainTrim, t.mainTrim, kSlow);
        r.luffFactor = THREE.MathUtils.lerp(r.luffFactor, t.luffFactor, kSlow);
        r.windPressure = THREE.MathUtils.lerp(r.windPressure, t.windPressure, kSlow);
        r.anchorDeployed = THREE.MathUtils.lerp(r.anchorDeployed, t.anchorDeployed, kSlow);
        r.anchorSeabedDepth = t.anchorSeabedDepth;
        r.motorOn = t.motorOn;
        r.spinnakerHoist = THREE.MathUtils.lerp(r.spinnakerHoist ?? 0, t.spinnakerHoist ?? 0, kSlow);
        r.spinnakerPoleSide = THREE.MathUtils.lerp(r.spinnakerPoleSide ?? 1, t.spinnakerPoleSide ?? 1, kSlow);
      }
      out.push(peer);
    }
    return out;
  }

  public getHostPeer(): RemotePeer | null {
    for (const p of this.peers.values()) {
      if (p.isHost) return p;
    }
    return null;
  }

  public getRoomCode(): string | null {
    return this.roomCode;
  }

  public getIsHost(): boolean {
    return this.isHost;
  }

  public isInRoom(): boolean {
    return this.roomCode !== null && (this.connected || this.reconnecting);
  }

  public isConnectedAndInRoom(): boolean {
    return this.connected && this.roomCode !== null;
  }
}
