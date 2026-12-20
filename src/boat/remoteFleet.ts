import * as THREE from 'three';
import { TallyHoBoat } from './tallyHo';
import { BoatId, getBoatSpec } from './boatCatalog';
import { RemotePeer } from '../net/multiplayer';
import { RemoteWakeBoat, sampleOcean } from '../world/ocean';
import { getActiveMapConfig, getOceanSampleDepth, getShelterFactor } from '../world/terrainData';

export interface ChartRemoteBoat {
  id: string;
  name: string;
  boatId: BoatId;
  x: number;
  z: number;
  heading: number;
  speedKts: number;
  accentHex: string;
}

interface RemoteBoatEntry {
  boat: TallyHoBoat;
  boatId: BoatId;
  loading: boolean;
  heave: number;
  pitch: number;
  poseInit: boolean;
}

export class RemoteFleetManager {
  private readonly scene: THREE.Scene;
  private readonly boats = new Map<string, RemoteBoatEntry>();
  private lastPeers: RemotePeer[] = [];

  constructor(scene: THREE.Scene) {
    this.scene = scene;
  }

  public syncAndUpdate(
    peers: RemotePeer[],
    simTime: number,
    dt: number,
    trueWindSpeedKts: number,
    seaWindSpeedKts: number,
    seaWindDirRad: number,
    nightFactor: number,
    daylightFactor: number,
    twilightFactor: number,
    awaApproxRad = -0.8
  ): void {
    this.lastPeers = peers;
    const activeIds = new Set<string>();
    const waveScale = getActiveMapConfig().isFreshwater ? 0.56 : 1.0;

    for (const p of peers) {
      activeIds.add(p.id);
      let entry = this.boats.get(p.id);

      if (!entry) {
        const boat = new TallyHoBoat(this.scene, p.boatId, true);
        entry = {
          boat,
          boatId: p.boatId,
          loading: true,
          heave: p.render.yHeave,
          pitch: p.render.pitch,
          poseInit: false,
        };
        this.boats.set(p.id, entry);
        boat
          .loadModel(p.boatId)
          .then(() => {
            if (entry) entry.loading = false;
          })
          .catch(() => {
            if (entry) entry.loading = false;
          });
      } else if (entry.boatId !== p.boatId && !entry.loading) {
        entry.boatId = p.boatId;
        entry.loading = true;
        entry.boat
          .switchBoat(p.boatId)
          .then(() => {
            if (entry) entry.loading = false;
          })
          .catch(() => {
            if (entry) entry.loading = false;
          });
      }

      const s = p.render;
      const fwdX = Math.sin(s.heading);
      const fwdZ = -Math.cos(s.heading);
      const shelter = getShelterFactor(s.x, s.z);
      const depthM = getOceanSampleDepth(s.x, s.z);
      const wCenter = sampleOcean(s.x, s.z, simTime, seaWindSpeedKts, seaWindDirRad, shelter, waveScale, depthM);
      const wBow = sampleOcean(
        s.x + fwdX * 6.2,
        s.z + fwdZ * 6.2,
        simTime,
        seaWindSpeedKts,
        seaWindDirRad,
        shelter,
        waveScale,
        depthM
      );
      const wStern = sampleOcean(
        s.x - fwdX * 6.2,
        s.z - fwdZ * 6.2,
        simTime,
        seaWindSpeedKts,
        seaWindDirRad,
        shelter,
        waveScale,
        depthM
      );
      const targetHeave = wCenter.height * 0.58 + (wBow.height + wStern.height) * 0.21 - 0.10;
      const targetPitch = Math.max(-0.38, Math.min(0.42, Math.atan2(wBow.height - wStern.height, 12.4)));
      if (!entry.poseInit) {
        entry.heave = targetHeave;
        entry.pitch = targetPitch;
        entry.poseInit = true;
      } else {
        const kPose = Math.min(1, Math.max(0.05, dt * 8.0));
        entry.heave += (targetHeave - entry.heave) * kPose;
        entry.pitch += (targetPitch - entry.pitch) * kPose;
      }

      const spec = getBoatSpec(p.boatId);
      entry.boat.root.position.set(s.x, entry.heave, s.z);
      entry.boat.root.rotation.y = -s.heading;
      entry.boat.root.rotation.z = -s.heel;
      entry.boat.root.rotation.x = entry.pitch;
      entry.boat.root.updateMatrixWorld(true);
      entry.boat.setNameplate(`${p.name} · ${spec.name}`, spec.hullAccentHex);

      entry.boat.update(
        {
          time: simTime,
          sailHoist: s.sailHoist,
          boomAngle: s.boomAngle,
          rudderAngle: s.tillerAngle,
          tack: s.tack,
          headsailSide: s.headsailSide,
          headsailTrim: s.headsailTrim,
          mainTrim: s.mainTrim,
          sheetRate: 0,
          luffFactor: s.luffFactor,
          windPressure: s.windPressure,
          waveImpact: 0,
          awaRad: awaApproxRad,
          boatSpeedKts: s.speedKts,
          anchorDeployed: s.anchorDeployed,
          anchorSeabedDepth: s.anchorSeabedDepth,
          motorOn: s.motorOn,
          trueWindSpeedKts,
          spinnakerHoist: s.spinnakerHoist ?? 0,
          spinnakerPoleSide: s.spinnakerPoleSide ?? 1,
          nightFactor,
          daylightFactor,
          twilightFactor,
        },
        dt
      );
    }

    for (const [id, entry] of this.boats.entries()) {
      if (!activeIds.has(id)) {
        entry.boat.dispose();
        this.boats.delete(id);
      }
    }
  }

  public getOceanWakeBoats(): RemoteWakeBoat[] {
    const out: RemoteWakeBoat[] = [];
    for (const p of this.lastPeers) {
      const entry = this.boats.get(p.id);
      const r = getBoatSpec(p.boatId).rigType;
      const lenScale = p.boatId === 'victory' ? 3.92 : r === 'frigate_3m' ? 2.95 : r === 'dutch_jacht' ? 1.26 : 1.0;
      const beamScale = p.boatId === 'victory' ? 4.02 : r === 'frigate_3m' ? 2.75 : r === 'dutch_jacht' ? 1.42 : 1.0;
      out.push({
        x: p.render.x,
        y: entry ? entry.heave : p.render.yHeave,
        z: p.render.z,
        heading: p.render.heading,
        speedKts: p.render.speedKts,
        lenScale,
        beamScale,
      });
    }
    return out;
  }

  public getChartBoats(): ChartRemoteBoat[] {
    return this.lastPeers.map((p) => ({
      id: p.id,
      name: p.name,
      boatId: p.boatId,
      x: p.render.x,
      z: p.render.z,
      heading: p.render.heading,
      speedKts: p.render.speedKts,
      accentHex: getBoatSpec(p.boatId).hullAccentHex,
    }));
  }

  public disposeAll(): void {
    for (const entry of this.boats.values()) {
      entry.boat.dispose();
    }
    this.boats.clear();
    this.lastPeers = [];
  }
}
