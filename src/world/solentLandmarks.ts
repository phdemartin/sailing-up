import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { loadingTracker, onThreeProgress } from '../loadingProgress';
import { replacePlaceholderWithAnchoredBoat } from './anchoredBoats';
import { createLanternGlowSprite, createVolumetricLighthouseBeam } from './fastnetLandmarks';
import { SOLENT_LANDMARKS } from './mapConfig';

interface BobbingBoat {
  node: THREE.Object3D;
  baseY: number;
  baseRotX: number;
  baseRotZ: number;
  phase: number;
}

interface BeaconEntry {
  sprite: THREE.Sprite;
  mat: THREE.SpriteMaterial;
  baseOpacity: number;
  pulseSpeed: number;
  pulsePhase: number;
}

/**
 * Loads 1:1 Solent landmarks (Spitbank, No Man's Land & Horse Sand Sea Forts,
 * Portsmouth Spinnaker Tower, Southsea Castle, Cowes Royal Yacht Squadron, Ryde Pier)
 * and dusk/night navigation beacons.
 */
export class SolentLandmarks {
  private readonly parent: THREE.Object3D;
  private readonly boats: BobbingBoat[] = [];
  private readonly beacons: BeaconEntry[] = [];
  private southseaBeam: THREE.Group | null = null;
  private southseaBeamMat: THREE.ShaderMaterial | null = null;

  constructor(parent: THREE.Object3D) {
    this.parent = parent;
  }

  public async loadModels(): Promise<void> {
    const loader = new GLTFLoader();
    const url = './models/solent_landmarks.glb?v=1';

    const gltf = await loader.loadAsync(url, onThreeProgress(url)).then((r) => {
      loadingTracker.markDone(url);
      return r;
    });

    const placeholders: THREE.Object3D[] = [];
    gltf.scene.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        obj.castShadow = true;
        obj.receiveShadow = true;
      }
      if (obj.name.startsWith('BobbingBoat_')) {
        placeholders.push(obj);
      }
    });
    for (const ph of placeholders) {
      const sculpted = replacePlaceholderWithAnchoredBoat(ph, 'solent');
      this.boats.push({
        node: sculpted,
        baseY: sculpted.position.y,
        baseRotX: sculpted.rotation.x,
        baseRotZ: sculpted.rotation.z,
        phase: this.boats.length * 1.41,
      });
    }
    this.parent.add(gltf.scene);

    this.buildBeacons();
  }

  private addBeacon(
    x: number,
    y: number,
    z: number,
    scale: number,
    colorHex: number,
    pulseSpeed = 0,
    pulsePhase = 0
  ): void {
    const sprite = createLanternGlowSprite(scale);
    sprite.position.set(x, y, z);
    const mat = sprite.material as THREE.SpriteMaterial;
    mat.color.setHex(colorHex);
    mat.opacity = 0;
    sprite.visible = false;
    this.parent.add(sprite);
    this.beacons.push({ sprite, mat, baseOpacity: 0.78, pulseSpeed, pulsePhase });
  }

  private buildBeacons(): void {
    // Sea Fort navigation lights (Strictly off during day, glowing at dusk/night)
    this.addBeacon(SOLENT_LANDMARKS.spitbankFort.x + 4.1, 20.5, SOLENT_LANDMARKS.spitbankFort.z, 11, 0x99ffcc, 2.1, 0.2);
    this.addBeacon(SOLENT_LANDMARKS.nomanslandFort.x + 5.4, 26.0, SOLENT_LANDMARKS.nomanslandFort.z, 12, 0xffd288, 1.7, 1.4);
    this.addBeacon(SOLENT_LANDMARKS.horseSandFort.x + 5.0, 26.0, SOLENT_LANDMARKS.horseSandFort.z, 12, 0xffd288, 1.9, 2.8);

    // Spinnaker Tower top red aviation/maritime landmark beacon
    this.addBeacon(SOLENT_LANDMARKS.spinnakerTower.x, SOLENT_LANDMARKS.spinnakerTower.h + 172.0, SOLENT_LANDMARKS.spinnakerTower.z, 14, 0xff4433, 2.5, 0.0);

    // Southsea Castle green/warm coastal lighthouse + night sweeping beam
    const ssc = SOLENT_LANDMARKS.southseaCastle;
    const beamPos = new THREE.Group();
    beamPos.position.set(ssc.x - 6.0, ssc.h + 19.0, ssc.z - 5.0);
    const halo = createLanternGlowSprite(11);
    const haloMat = halo.material as THREE.SpriteMaterial;
    haloMat.color.setHex(0xffe09a);
    haloMat.opacity = 0;
    halo.visible = false;
    this.beacons.push({ sprite: halo, mat: haloMat, baseOpacity: 0.85, pulseSpeed: 0, pulsePhase: 0 });
    beamPos.add(halo);

    const { group: beamPair, material } = createVolumetricLighthouseBeam(750, 1.1, 40);
    material.uniforms.uIntensity.value = 0;
    this.southseaBeamMat = material;
    beamPos.add(beamPair);
    this.parent.add(beamPos);
    this.southseaBeam = beamPos;
  }

  public update(time: number, dt: number, nightFactor = 0): void {
    const nf = Math.max(0, Math.min(1, nightFactor));
    const visFactor = Math.max(0, (nf - 0.18) / 0.62);

    if (this.southseaBeam && this.southseaBeamMat) {
      this.southseaBeam.rotation.y += (Math.PI / 5) * dt;
      this.southseaBeamMat.uniforms.uIntensity.value = visFactor > 0.01 ? Math.pow(visFactor, 0.8) * 0.32 : 0.0;
    }

    for (const b of this.beacons) {
      const pulse = b.pulseSpeed > 0 ? 0.45 + 0.55 * Math.max(0, Math.sin(time * b.pulseSpeed + b.pulsePhase)) : 1.0;
      const op = visFactor * b.baseOpacity * pulse;
      b.mat.opacity = op;
      b.sprite.visible = op > 0.01;
    }

    for (const boat of this.boats) {
      const heave = Math.sin(time * 1.35 + boat.phase) * 0.14;
      const roll = Math.sin(time * 1.05 + boat.phase * 1.2) * 0.022;
      const pitch = Math.cos(time * 1.25 + boat.phase * 0.8) * 0.014;
      boat.node.position.y = boat.baseY + heave;
      boat.node.rotation.z = boat.baseRotZ + roll;
      boat.node.rotation.x = boat.baseRotX + pitch;
    }
  }
}
