import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { loadingTracker, onThreeProgress } from '../loadingProgress';
import { replacePlaceholderWithAnchoredBoat } from './anchoredBoats';
import { createLanternGlowSprite, createVolumetricLighthouseBeam } from './fastnetLandmarks';

interface BobbingBoat {
  node: THREE.Object3D;
  baseY: number;
  baseRotX: number;
  baseRotZ: number;
  phase: number;
}

const GUSTAVIA_LIGHT = { x: 12433.2, y: 58.3, z: 10392.9 } as const;
const FORT_AMSTERDAM_LIGHT = { x: -9712.7, y: 30.6, z: -2174.4 } as const;

// TFFJ Gustaf III runway geometry: West Col de la Tourmente end -> East St-Jean Beach end
const TFFJ_W = { x: 12810.8, y: 14.1, z: 10060.8 };
const TFFJ_E = { x: 13456.7, y: 2.3, z: 9994.4 };

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function smoothstep(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return c * c * (3 - 2 * c);
}

/**
 * Loads Saint-Barthélemy & Saint-Martin 1:1 villages, forts, airports, cruise pier,
 * moored yachts/catamarans, Gustavia lighthouse beam, and live Twin Otter flying TFFJ.
 */
export class StBarthLandmarks {
  private readonly parent: THREE.Object3D;
  private beamGroup: THREE.Group | null = null;
  private beamMat: THREE.ShaderMaterial | null = null;
  private haloMat: THREE.SpriteMaterial | null = null;
  private amstHaloMat: THREE.SpriteMaterial | null = null;
  private readonly boats: BobbingBoat[] = [];

  private twinOtter: THREE.Object3D | null = null;
  private propL: THREE.Object3D | null = null;
  private propR: THREE.Object3D | null = null;

  constructor(parent: THREE.Object3D) {
    this.parent = parent;
  }

  public async loadModels(): Promise<void> {
    const loader = new GLTFLoader();
    const sbUrl = './models/stbarth_island.glb';
    const smUrl = './models/stmartin_island.glb';
    const otterUrl = './models/twin_otter.glb';

    const [sbGltf, smGltf, otterGltf] = await Promise.all([
      loader.loadAsync(sbUrl, onThreeProgress(sbUrl)).then((r) => {
        loadingTracker.markDone(sbUrl);
        return r;
      }),
      loader.loadAsync(smUrl, onThreeProgress(smUrl)).then((r) => {
        loadingTracker.markDone(smUrl);
        return r;
      }),
      loader.loadAsync(otterUrl, onThreeProgress(otterUrl)).then((r) => {
        loadingTracker.markDone(otterUrl);
        return r;
      }),
    ]);

    const registerScene = (root: THREE.Object3D) => {
      const placeholders: THREE.Object3D[] = [];
      root.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          obj.castShadow = true;
          obj.receiveShadow = true;
        }
        if (obj.name.startsWith('BobbingBoat_')) {
          placeholders.push(obj);
        }
      });
      for (const ph of placeholders) {
        const sculpted = replacePlaceholderWithAnchoredBoat(ph, 'caribbean');
        this.boats.push({
          node: sculpted,
          baseY: sculpted.position.y,
          baseRotX: sculpted.rotation.x,
          baseRotZ: sculpted.rotation.z,
          phase: this.boats.length * 1.37,
        });
      }
      this.parent.add(root);
    };

    registerScene(sbGltf.scene);
    registerScene(smGltf.scene);

    const otter = otterGltf.scene;
    otter.scale.setScalar(0.9);
    otter.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        obj.castShadow = true;
        obj.receiveShadow = true;
      }
      if (obj.name === 'Prop_L') this.propL = obj;
      if (obj.name === 'Prop_R') this.propR = obj;
    });
    this.parent.add(otter);
    this.twinOtter = otter;

    this.buildLighthouseBeacons();
  }

  private buildLighthouseBeacons(): void {
    const g = new THREE.Group();
    g.position.set(GUSTAVIA_LIGHT.x, GUSTAVIA_LIGHT.y, GUSTAVIA_LIGHT.z);

    const optic = new THREE.Mesh(
      new THREE.SphereGeometry(0.95, 12, 8),
      new THREE.MeshBasicMaterial({ color: 0xffd2b8 })
    );
    g.add(optic);

    const halo = createLanternGlowSprite(11);
    this.haloMat = halo.material as THREE.SpriteMaterial;
    g.add(halo);

    const { group: beamPair, material } = createVolumetricLighthouseBeam(650, 1.1, 38);
    this.beamMat = material;
    g.add(beamPair);
    this.parent.add(g);
    this.beamGroup = g;

    // Warm port beacon on Fort Amsterdam headland (Great Bay, Sint Maarten)
    const amstHalo = createLanternGlowSprite(8);
    amstHalo.position.set(FORT_AMSTERDAM_LIGHT.x, FORT_AMSTERDAM_LIGHT.y, FORT_AMSTERDAM_LIGHT.z);
    this.amstHaloMat = amstHalo.material as THREE.SpriteMaterial;
    this.parent.add(amstHalo);
  }

  private sampleTwinOtterPose(t: number): { x: number; y: number; z: number; yaw: number; pitch: number; bank: number } {
    // 52s realistic St. Barth TFFJ loop: Col de la Tourmente dive approach -> touch & roll -> St-Jean beach takeoff -> wide bay circuit
    const cyc = ((t % 52.0) + 52.0) % 52.0;

    // Normalized runway unit axis W -> E
    const dxRw = TFFJ_E.x - TFFJ_W.x;
    const dzRw = TFFJ_E.z - TFFJ_W.z;
    const rwLen = Math.hypot(dxRw, dzRw);
    const ux = dxRw / rwLen;
    const uz = dzRw / rwLen;
    const baseYaw = Math.atan2(-uz, ux);

    if (cyc < 11.0) {
      // Steep final over western sea -> skimming Col de la Tourmente (s = -900 .. +180)
      const u = cyc / 11.0;
      const s = lerp(-980, 145, u);
      const px = TFFJ_W.x + ux * s;
      const pz = TFFJ_W.z + uz * s + (1 - smoothstep(u * 1.4)) * 45;
      // Skims 33m over Col (around s=-35), drops smoothly to tarmac s=145
      const groundAtS = lerp(TFFJ_W.y, TFFJ_E.y, Math.max(0, Math.min(1, s / rwLen)));
      const heightAbove = s < 145 ? Math.pow(Math.max(0, 145 - s) / 1125, 1.45) * 145 : 0;
      const py = groundAtS + heightAbove + 0.15;
      const pitch = s < 130 ? -0.17 : -0.02;
      return { x: px, y: py, z: pz, yaw: baseYaw, pitch, bank: 0 };
    }

    if (cyc < 17.0) {
      // Runway landing roll (s = 145 .. 560)
      const u = smoothstep((cyc - 11.0) / 6.0);
      const s = lerp(145, 565, u);
      const px = TFFJ_W.x + ux * s;
      const pz = TFFJ_W.z + uz * s;
      const py = lerp(TFFJ_W.y, TFFJ_E.y, s / rwLen) + 0.15;
      return { x: px, y: py, z: pz, yaw: baseYaw, pitch: -0.018, bank: 0 };
    }

    if (cyc < 22.0) {
      // Brief pause & taxi back slightly on apron/runway end before departure
      const u = smoothstep((cyc - 17.0) / 5.0);
      const s = lerp(565, 180, u);
      const px = TFFJ_W.x + ux * s;
      const pz = TFFJ_W.z + uz * s;
      const py = lerp(TFFJ_W.y, TFFJ_E.y, s / rwLen) + 0.15;
      return { x: px, y: py, z: pz, yaw: baseYaw, pitch: 0.0, bank: 0 };
    }

    if (cyc < 31.0) {
      // Runway 10 takeoff run -> low climb directly over Plage de Saint-Jean!
      const u = (cyc - 22.0) / 9.0;
      const s = u < 0.55 ? lerp(180, 625, smoothstep(u / 0.55) * 0.9 + (u / 0.55) * 0.1) : lerp(625, 1520, (u - 0.55) / 0.45);
      const px = TFFJ_W.x + ux * s;
      const pz = TFFJ_W.z + uz * s;
      const climb = s > 560 ? Math.pow((s - 560) / 960, 1.35) * 115 : 0;
      const py = lerp(TFFJ_W.y, TFFJ_E.y, Math.min(1.0, s / rwLen)) + climb + 0.15;
      const pitch = s > 560 ? 0.14 : 0.01;
      return { x: px, y: py, z: pz, yaw: baseYaw, pitch, bank: 0 };
    }

    // Scenic counterclockwise sea circuit north over St-Jean Bay -> Gustavia -> Col de la Tourmente final (31..52 s)
    const u = (cyc - 31.0) / 21.0;
    const ang = lerp(0.0, Math.PI * 1.92, u);
    const cx = 13200;
    const cz = 9050;
    const rx = 1280;
    const rz = 980;
    const px = cx + Math.cos(ang) * rx;
    const pz = cz - Math.sin(ang) * rz;
    const py = 125 + Math.sin(u * Math.PI) * 55;
    // Smoothly orient nose along elliptical path tangent
    const vx = -Math.sin(ang) * rx;
    const vz = -Math.cos(ang) * rz;
    const yaw = Math.atan2(-vz, vx);
    return { x: px, y: py, z: pz, yaw, pitch: 0.02, bank: 0.28 };
  }

  public update(time: number, dt: number, nightFactor = 0): void {
    if (this.beamGroup) {
      this.beamGroup.rotation.y += (Math.PI / 4) * dt;
    }
    if (this.beamMat) {
      this.beamMat.uniforms.uIntensity.value = 0.04 + Math.pow(Math.max(0, nightFactor), 0.72) * 0.34;
    }
    if (this.haloMat) {
      this.haloMat.opacity = 0.12 + 0.72 * Math.max(0, nightFactor);
    }
    if (this.amstHaloMat) {
      this.amstHaloMat.opacity = 0.08 + 0.65 * Math.max(0, nightFactor);
    }

    for (const b of this.boats) {
      const heave = Math.sin(time * 1.35 + b.phase) * 0.16;
      const roll = Math.sin(time * 1.05 + b.phase * 1.2) * 0.024;
      const pitch = Math.cos(time * 1.25 + b.phase * 0.8) * 0.016;
      b.node.position.y = b.baseY + heave;
      b.node.rotation.z = b.baseRotZ + roll;
      b.node.rotation.x = b.baseRotX + pitch;
    }

    if (this.twinOtter) {
      const pose = this.sampleTwinOtterPose(time);
      this.twinOtter.position.set(pose.x, pose.y, pose.z);
      this.twinOtter.rotation.set(pose.bank, pose.yaw, pose.pitch, 'YXZ');
      if (this.propL) this.propL.rotation.x += dt * 42;
      if (this.propR) this.propR.rotation.x -= dt * 42;
    }
  }
}
