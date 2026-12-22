import * as THREE from 'three';
import { RIG } from '../boat/rigConstants';
import { BoatId } from '../boat/boatCatalog';
import { SailingState } from '../physics/sailingPhysics';
import { getShelterFactor, getTerrainHeight } from '../world/terrainData';
import { sampleOcean } from '../world/ocean';

export type CameraMode = 'HELM' | 'OVERLOOK';

export class CameraController {
  public mode: CameraMode = 'HELM';

  // Helm look offsets (right-drag to glance around without steering)
  public helmYawOffset = 0;
  public helmPitchOffset = -0.23;
  private helmDefaultPitch = -0.23;
  public helmFov = 74;

  // Overlook drone spherical orbit around boat + free pan offset for photo framing
  public droneAzimuth = 0.72; // rad relative to world
  public droneElevation = 0.36; // rad above horizon
  public droneDistance = 36; // meters
  public readonly dronePanOffset = new THREE.Vector3();

  private blend = 0; // 0 = HELM, 1 = OVERLOOK
  private helmSideX = 0.44;
  private helmSideInitialized = false;
  private helmSideMax = 0.44;
  private helmEyeY: number = RIG.helmEyePos[1];
  private helmEyeZ: number = RIG.helmEyePos[2];

  public setBoatId(boatId: BoatId) {
    if (boatId === 'duyfken') {
      // Authentic 1606 helmsman position INSIDE Duyfken's 5-arched whipstaff hood, looking forward through the central open arch!
      this.helmEyeY = 3.45;
      this.helmEyeZ = 4.76;
      this.helmSideMax = 0.0;
      this.helmDefaultPitch = -0.04;
      this.helmPitchOffset = -0.04;
    } else if (boatId === 'hermione') {
      // Stand directly behind L'Hermione's 1:1 double ship's wheel & compass binnacle on the quarterdeck!
      this.helmEyeY = 6.95;
      this.helmEyeZ = 12.65;
      this.helmSideMax = 0.24;
      this.helmDefaultPitch = -0.23;
      this.helmPitchOffset = -0.23;
      this.droneDistance = Math.max(this.droneDistance, 64);
    } else if (boatId === 'victory') {
      // Stand directly behind HMS Victory's 1:1 Royal Navy double wheel & brass binnacle on the quarterdeck!
      this.helmEyeY = 10.72;
      this.helmEyeZ = 15.10;
      this.helmSideMax = 0.28;
      this.helmDefaultPitch = -0.23;
      this.helmPitchOffset = -0.23;
      this.droneDistance = Math.max(this.droneDistance, 88);
    } else {
      this.helmEyeY = RIG.helmEyePos[1];
      this.helmEyeZ = RIG.helmEyePos[2];
      this.helmSideMax = 0.44;
      this.helmDefaultPitch = -0.23;
      this.helmPitchOffset = -0.23;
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
    if (this.mode === 'HELM') this.resetDronePan();
    return this.mode;
  }

  public setMode(m: CameraMode) {
    this.mode = m;
    if (m === 'HELM') this.resetDronePan();
  }

  public resetDronePan() {
    this.dronePanOffset.set(0, 0, 0);
  }

  public panDrone(dx: number, dy: number) {
    if (this.mode !== 'OVERLOOK') return;
    // Scale pan speed proportionally to current zoom distance for effortless close-up & wide framing
    const scale = Math.max(0.025, this.droneDistance * 0.0016);
    // Camera screen-right vector on XZ plane (perpendicular to drone view direction)
    const rightX = Math.cos(this.droneAzimuth);
    const rightZ = -Math.sin(this.droneAzimuth);
    this.dronePanOffset.x -= rightX * dx * scale;
    this.dronePanOffset.z -= rightZ * dx * scale;
    this.dronePanOffset.y += dy * scale;
    // Generous framing bounds (enough to frame Victory's 62.5m masthead or close-up bow/stern)
    const maxHoriz = Math.max(120, this.droneDistance * 1.2);
    this.dronePanOffset.x = THREE.MathUtils.clamp(this.dronePanOffset.x, -maxHoriz, maxHoriz);
    this.dronePanOffset.z = THREE.MathUtils.clamp(this.dronePanOffset.z, -maxHoriz, maxHoriz);
    this.dronePanOffset.y = THREE.MathUtils.clamp(this.dronePanOffset.y, -4, Math.max(85, this.droneDistance * 0.85));
  }

  public zoom(delta: number) {
    // delta > 0 means zoom IN (closer / narrower FOV); delta < 0 means zoom OUT
    if (this.mode === 'HELM') {
      this.helmFov = THREE.MathUtils.clamp(this.helmFov - delta * 4.5, 28, 86);
    } else {
      const stepBase = this.droneDistance > 160 ? 0.82 : 0.88;
      const factor = Math.pow(stepBase, delta);
      this.droneDistance = THREE.MathUtils.clamp(this.droneDistance * factor, 8, 3800);
    }
  }

  public lookOrbit(dx: number, dy: number) {
    if (this.mode === 'HELM') {
      // Allow free continuous 360° look-around from the helm (press C or H to recenter forward)
      this.helmYawOffset -= dx * 0.004;
      this.helmPitchOffset = THREE.MathUtils.clamp(this.helmPitchOffset - dy * 0.0035, -0.65, 1.15);
    } else {
      this.droneAzimuth -= dx * 0.0055;
      // Allow dramatic upward sky-gazing ("contre-plongée") down to -66 deg while keeping drone safely above waves!
      this.droneElevation = THREE.MathUtils.clamp(this.droneElevation + dy * 0.0045, -1.15, 1.48);
    }
  }

  public resetHelmLook() {
    this.helmYawOffset = 0;
    this.helmPitchOffset = this.helmDefaultPitch;
  }

  public update(
    camera: THREE.PerspectiveCamera,
    boatRoot: THREE.Object3D,
    s: SailingState,
    dt: number,
    simTime = 0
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

    // 2. Compute Overlook Drone world position & look target (including user pan offset!)
    const cosE = Math.cos(this.droneElevation);
    const droneOffset = new THREE.Vector3(
      Math.sin(this.droneAzimuth) * cosE * this.droneDistance,
      Math.sin(this.droneElevation) * this.droneDistance + 2.5,
      Math.cos(this.droneAzimuth) * cosE * this.droneDistance
    );
    const droneWorldPos = new THREE.Vector3(s.x, s.yHeave + 1.5, s.z)
      .add(this.dronePanOffset)
      .add(droneOffset);

    // Keep drone safely above the ACTUAL local wave crest under the camera (so big swells never submerge the drone!) & terrain
    const groundHere = getTerrainHeight(droneWorldPos.x, droneWorldPos.z);
    const camShelter = getShelterFactor(droneWorldPos.x, droneWorldPos.z);
    const windRad = (s.baseWindDirDeg * Math.PI) / 180;
    const camWaveH = sampleOcean(
      droneWorldPos.x,
      droneWorldPos.z,
      simTime,
      s.baseWindSpeedKts,
      windRad,
      camShelter,
      1.0,
      Math.max(0.5, -groundHere)
    ).height;
    droneWorldPos.y = Math.max(droneWorldPos.y, Math.max(camWaveH + 0.90, s.yHeave + 1.15, groundHere + 2.5));
    // When dragging below horizon (droneElevation < 0), tilt look target smoothly UP into the sky so the user can view clouds, sun & god rays!
    const skyLookLift = this.droneElevation < 0 ? Math.tan(Math.min(1.05, -this.droneElevation)) * Math.max(this.droneDistance, 18) * 0.85 : 0;
    const droneWorldLook = new THREE.Vector3(s.x, s.yHeave + 3.2 + skyLookLift, s.z).add(this.dronePanOffset);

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
      // Hard safety floor after lerp so a fast-moving swell crest never slices through the drone camera!
      if (t > 0.5) {
        const curGround = getTerrainHeight(this.currentPos.x, this.currentPos.z);
        const curWaveH = sampleOcean(
          this.currentPos.x,
          this.currentPos.z,
          simTime,
          s.baseWindSpeedKts,
          windRad,
          getShelterFactor(this.currentPos.x, this.currentPos.z),
          1.0,
          Math.max(0.5, -curGround)
        ).height;
        this.currentPos.y = Math.max(this.currentPos.y, curWaveH + 0.72, curGround + 2.0);
      }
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
