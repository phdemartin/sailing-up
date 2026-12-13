import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { HARBOR } from './terrainData';
import { sampleOcean } from './ocean';
import { loadingTracker, onThreeProgress } from '../loadingProgress';

export interface HarborHandle {
  update: (time: number, windSpeedKts: number, windFromRad: number) => void;
}

interface AnimatedHarborBoat {
  obj: THREE.Object3D;
  baseLocalY: number;
  baseRotX: number;
  baseRotY: number;
  baseRotZ: number;
  worldX: number;
  worldZ: number;
  phase: number;
}

/**
 * Loads the Blender-sculpted PBR Port de Kerrera harbor village (/models/port_kerrera.glb),
 * attaches the pierhead lighthouse beacon glow, and animates the 4 working harbor boats.
 */
export async function loadPortDeKerrera(parent: THREE.Object3D): Promise<HarborHandle> {
  const loader = new GLTFLoader();
  const url = './models/port_kerrera.glb';
  const gltf = await loader.loadAsync(url, onThreeProgress(url));
  loadingTracker.markDone(url);
  const root = gltf.scene;
  root.name = 'PortDeKerrera';
  root.position.set(HARBOR.quayX, 0, HARBOR.quayZ);

  root.traverse((child) => {
    if ((child as THREE.Mesh).isMesh) {
      const m = child as THREE.Mesh;
      m.castShadow = true;
      m.receiveShadow = true;
    }
  });

  // Warm beacon PointLight on pierhead lighthouse lantern (Blender (-171, +58, 11.4) -> Three (-171, 11.4, -58))
  const lhLight = new THREE.PointLight(0xffb85c, 16, 85, 1.5);
  lhLight.position.set(-171, 11.4, -58);
  root.add(lhLight);

  parent.add(root);

  const boatNames: { name: string; phase: number }[] = [
    { name: 'Boat_CreelBlue', phase: 0.4 },
    { name: 'Boat_TrawlerRed', phase: 1.7 },
    { name: 'Boat_LifeboatOrange', phase: 2.5 },
    { name: 'Boat_LuggerGreen', phase: 3.2 },
  ];

  const boats: AnimatedHarborBoat[] = [];
  for (const b of boatNames) {
    const obj = root.getObjectByName(b.name);
    if (!obj) continue;
    boats.push({
      obj,
      baseLocalY: obj.position.y,
      baseRotX: obj.rotation.x,
      baseRotY: obj.rotation.y,
      baseRotZ: obj.rotation.z,
      worldX: HARBOR.quayX + obj.position.x,
      worldZ: HARBOR.quayZ + obj.position.z,
      phase: b.phase,
    });
  }

  return {
    update(time: number, windSpeedKts: number, windFromRad: number) {
      for (const b of boats) {
        const w = sampleOcean(b.worldX, b.worldZ, time, windSpeedKts, windFromRad, 0.25);
        b.obj.position.y = b.baseLocalY + w.height + Math.sin(time * 1.15 + b.phase) * 0.03;
        b.obj.rotation.x = b.baseRotX + Math.sin(time * 0.95 + b.phase) * 0.018;
        b.obj.rotation.y = b.baseRotY + Math.sin(time * 0.42 + b.phase) * 0.015;
        b.obj.rotation.z = b.baseRotZ + Math.cos(time * 1.25 + b.phase) * 0.024;
      }
    },
  };
}
