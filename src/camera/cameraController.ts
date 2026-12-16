import * as THREE from 'three';
import { RIG } from '../boat/rigConstants';
import { BoatId } from '../boat/boatCatalog';
import { SailingState } from '../physics/sailingPhysics';
import { getTerrainHeight } from '../world/terrainData';

export type CameraMode = 'HELM' | 'OVERLOOK';

export class CameraController {
  public mode: CameraMode = 'HELM';

  // Helm look offsets (right-drag to glance around without steering)
  public helmYawOffset = 0;
  public helmPitchOffset = -0.23;
  public helmFov = 74;

  // Overlook drone spherical orbit around boat
  public droneAzimuth = 0.72; // rad relative to world
  public droneElevation = 0.36; // rad above horizon
  public droneDistance = 36; // meters

  private blend = 0; // 0 = HELM, 1 = OVERLOOK
  private helmSideX = 0.44;
  private helmSideInitialized = false;
  private helmSideMax = 0.44;
  private helmEyeY: number = RIG.helmEyePos[1];
  private helmEyeZ: number = RIG.helmEyePos[2];

  public setBoatId(boatId: BoatId) {
    if (boatId === 'duyfken') {
      // Stand directly behind Duyfken's spoked ship's wheel & brass compass binnacle on the quarterdeck
      this.helmEyeY = 4.22;
      this.helmEyeZ = 5.32;
      this.helmSideMax = 0.16;
    } else if (boatId === 'hermione') {
      // Stand directly behind L'Hermione's 1:1 double ship's wheel & compass binnacle on the quarterdeck!
      this.helmEyeY = 6.95;
      this.helmEyeZ = 12.65;
      this.helmSideMax = 0.24;
      this.droneDistance = Math.max(this.droneDistance, 64);
    } else {
      this.helmEyeY = RIG.helmEyePos[1];
      this.helmEyeZ = RIG.helmEyePos[2];
      this.helmSideMax = 0.44;
    }
  }
  private readonly currentPos = new THREE.Vector3();
  private readonly currentLook = new THREE.Vector3();
  private initialized = false;

  public getBlend(): number {
    return this.blend;
  }

  public toggleMode(): CameraMode {
    this.mode = this.mode === 'HELM' ? 'OVERLOOK' : 'HELM';
    return this.mode;
  }

  public setMode(m: CameraMode) {
    this.mode = m;
  }

  public zoom(delta: number) {
    // delta > 0 means zoom IN (closer / narrower FOV); delta < 0 means zoom OUT
    if (this.mode === 'HELM') {
      this.helmFov = THREE.MathUtils.clamp(this.helmFov - delta * 4.5, 28, 86);
    } else {
      const stepBase = this.droneDistance > 160 ? 0.82 : 0.88;
      const factor = Math.pow(stepBase, delta);
      this.droneDistance = THREE.MathUtils.clamp(this.droneDistance * factor, 13, 3800);
    }
  }

  public lookOrbit(dx: number, dy: number) {
    if (this.mode === 'HELM') {
      this.helmYawOffset = THREE.MathUtils.clamp(this.helmYawOffset - dx * 0.004, -2.5, 2.5);
      this.helmPitchOffset = THREE.MathUtils.clamp(this.helmPitchOffset - dy * 0.0035, -0.65, 1.05);
    } else {
      this.droneAzimuth -= dx * 0.0055;
      this.droneElevation = THREE.MathUtils.clamp(this.droneElevation + dy * 0.0045, 0.05, 1.48);
    }
  }

  public resetHelmLook() {
    this.helmYawOffset = 0;
    this.helmPitchOffset = -0.23;
  }

  public update(
    camera: THREE.PerspectiveCamera,
    boatRoot: THREE.Object3D,
    s: SailingState,
    dt: number
  ) {
    const targetBlend = this.mode === 'OVERLOOK' ? 1 : 0;
    this.blend += (targetBlend - this.blend) * Math.min(1, dt * 5.2);

    // 1. Compute Helm camera world position & look target
    // Shift smoothly in boat-local space to windward side of cockpit for better forward sightlines
    const windwardSign = s.tack === 'STARBOARD' ? 1 : -1;
    const targetSideX = windwardSign * this.helmSideMax;
    if (!this.helmSideInitialized) {
      this.helmSideX = targetSideX;
      this.helmSideInitialized = true;
    } else {
      this.helmSideX += (targetSideX - this.helmSideX) * Math.min(1, dt * 4.2);
    }
    const helmLocalPos = new THREE.Vector3(
      this.helmSideX,
      this.helmEyeY,
      this.helmEyeZ
    );
    const helmWorldPos = helmLocalPos.clone().applyMatrix4(boatRoot.matrixWorld);
    // Keep windward helmsman eye safely above the sea even during a 75° knockdown in steep waves
    helmWorldPos.y = Math.max(helmWorldPos.y, s.yHeave + 0.75);

    // Look ahead along boat heading + helm look offsets (with gentle horizon stabilization)
    const lookYaw = s.heading + this.helmYawOffset;
    const lookPitch = this.helmPitchOffset + s.pitch * 0.35;
    const cosP = Math.cos(lookPitch);
    const helmLookDir = new THREE.Vector3(
      Math.sin(lookYaw) * cosP,
      Math.sin(lookPitch),
      -Math.cos(lookYaw) * cosP
    );
    const helmWorldLook = helmWorldPos.clone().addScaledVector(helmLookDir, 30);

    // 2. Compute Overlook Drone world position & look target
    const cosE = Math.cos(this.droneElevation);
    const droneOffset = new THREE.Vector3(
      Math.sin(this.droneAzimuth) * cosE * this.droneDistance,
      Math.sin(this.droneElevation) * this.droneDistance + 2.5,
      Math.cos(this.droneAzimuth) * cosE * this.droneDistance
    );
    const droneWorldPos = new THREE.Vector3(s.x, s.yHeave + 1.5, s.z).add(droneOffset);

    // Keep drone above water & island terrain
    const groundHere = getTerrainHeight(droneWorldPos.x, droneWorldPos.z);
    droneWorldPos.y = Math.max(droneWorldPos.y, Math.max(2.0, groundHere + 3.5));
    const droneWorldLook = new THREE.Vector3(s.x, s.yHeave + 3.2, s.z);

    // 3. Rigidly lock camera to boat in HELM steady state (zero exponential follow jitter!)
    const t = this.blend * this.blend * (3 - 2 * this.blend);
    const targetPos = helmWorldPos.lerp(droneWorldPos, t);
    const targetLook = helmWorldLook.lerp(droneWorldLook, t);

    if (!this.initialized || t < 0.004) {
      this.currentPos.copy(targetPos);
      this.currentLook.copy(targetLook);
      this.initialized = true;
    } else {
      const followRate = 9;
      this.currentPos.lerp(targetPos, Math.min(1, dt * followRate));
      this.currentLook.lerp(targetLook, Math.min(1, dt * followRate));
    }

    const targetFov = THREE.MathUtils.lerp(this.helmFov, 48, t);
    if (Math.abs(camera.fov - targetFov) > 0.05) {
      camera.fov += (targetFov - camera.fov) * Math.min(1, dt * 8);
      camera.updateProjectionMatrix();
    }

    camera.position.copy(this.currentPos);
    camera.lookAt(this.currentLook);
  }
}
