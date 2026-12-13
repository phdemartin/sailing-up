import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { FASTNET_ROCK_POS } from './mapConfig';
import { loadingTracker, onThreeProgress } from '../loadingProgress';
import { BaltimoreVillage } from './baltimoreVillage';
import { replacePlaceholderWithAnchoredBoat } from './anchoredBoats';

interface BobbingBoat {
  node: THREE.Object3D;
  baseY: number;
  phase: number;
}

/**
 * Builds twin opposing long-range volumetric Fresnel lighthouse beams whose alpha fades smoothly
 * both across cylindrical silhouette edges (eliminating hard cone outlines) and with distance.
 */
export function createVolumetricLighthouseBeam(
  length: number,
  rNear: number,
  rFar: number
): { group: THREE.Group; material: THREE.ShaderMaterial } {
  const geom = new THREE.CylinderGeometry(rNear, rFar, length, 64, 1, true);
  // Anchor apex (rNear, uv.y=1) at origin and extend beam outward along +X
  geom.translate(0, -length * 0.5, 0);
  geom.rotateZ(Math.PI / 2);

  const material = new THREE.ShaderMaterial({
    uniforms: {
      uIntensity: { value: 0.24 },
    },
    vertexShader: /* glsl */ `
      varying float vDist;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;

      void main() {
        vDist = 1.0 - uv.y;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uIntensity;

      varying float vDist;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;

      void main() {
        vec3 viewDir = normalize(cameraPosition - vWorldPos);
        float facing = max(0.0, dot(normalize(vWorldNormal), viewDir));
        float radial = pow(facing, 2.2);

        float nearFade = smoothstep(0.0, 0.018, vDist);
        float farDecay = exp(-vDist * 2.55) * pow(max(0.0, 1.0 - vDist), 1.45);
        float coreBoost = 1.0 + 0.9 * exp(-vDist * 12.0) * pow(facing, 3.5);

        vec3 col = mix(vec3(1.0, 0.96, 0.84), vec3(1.0, 0.80, 0.48), smoothstep(0.0, 0.75, vDist));
        float alpha = clamp(nearFade * farDecay * radial * coreBoost * uIntensity, 0.0, 0.55);
        gl_FragColor = vec4(col, alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.FrontSide,
  });

  const group = new THREE.Group();
  const beamA = new THREE.Mesh(geom, material);
  beamA.frustumCulled = false;
  const beamB = new THREE.Mesh(geom, material);
  beamB.rotation.y = Math.PI;
  beamB.frustumCulled = false;
  group.add(beamA, beamB);

  return { group, material };
}

/**
 * Generates a soft radial Gaussian flare sprite for the lighthouse lantern room.
 */
export function createLanternGlowSprite(scale: number): THREE.Sprite {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const half = size * 0.5;
  const grad = ctx.createRadialGradient(half, half, 0, half, half, half);
  grad.addColorStop(0.0, 'rgba(255, 252, 232, 1.0)');
  grad.addColorStop(0.18, 'rgba(255, 236, 178, 0.72)');
  grad.addColorStop(0.45, 'rgba(255, 210, 128, 0.24)');
  grad.addColorStop(1.0, 'rgba(255, 190, 96, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(canvas);
  const mat = new THREE.SpriteMaterial({
    map: tex,
    blending: THREE.AdditiveBlending,
    transparent: true,
    depthWrite: false,
    opacity: 0.4,
  });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(scale, scale, 1);
  return sprite;
}

function isLegacyBaltimoreNode(name: string): boolean {
  return (
    name.startsWith('Balt_') ||
    name.startsWith('DunNaSead_') ||
    name.startsWith('Merged_Balt') ||
    name === 'Merged_DunNaSeadStone'
  );
}

/**
 * Strips legacy Baltimore harbour/village nodes and any shared-mesh triangles inside
 * the Baltimore Harbour bounding box (world X > 15200, Z < -4500) so the new
 * TypeScript BaltimoreVillage renders cleanly with zero z-fighting or overlap,
 * while preserving Fastnet Rock, Baltimore Beacon, Sherkin, Cape Clear, Crookhaven & Mizen.
 */
function stripLegacyBaltimore(root: THREE.Object3D): void {
  root.updateMatrixWorld(true);

  const toRemove: THREE.Object3D[] = [];
  root.traverse((obj) => {
    if (isLegacyBaltimoreNode(obj.name)) {
      toRemove.push(obj);
    }
  });
  for (const obj of toRemove) {
    obj.removeFromParent();
  }

  const triBox = new THREE.Box3();
  const vA = new THREE.Vector3();
  const vB = new THREE.Vector3();
  const vC = new THREE.Vector3();

  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh || !mesh.geometry) return;

    const geom = mesh.geometry;
    if (!geom.boundingBox) geom.computeBoundingBox();
    if (!geom.boundingBox) return;

    triBox.copy(geom.boundingBox).applyMatrix4(mesh.matrixWorld);
    if (triBox.max.x <= 15200 || triBox.min.z >= -4500) return;

    const posAttr = geom.getAttribute('position');
    if (!posAttr) return;

    const matWorld = mesh.matrixWorld;
    const isBaltimoreTri = (i0: number, i1: number, i2: number): boolean => {
      vA.fromBufferAttribute(posAttr, i0).applyMatrix4(matWorld);
      vB.fromBufferAttribute(posAttr, i1).applyMatrix4(matWorld);
      vC.fromBufferAttribute(posAttr, i2).applyMatrix4(matWorld);
      const cx = (vA.x + vB.x + vC.x) / 3;
      const cz = (vA.z + vB.z + vC.z) / 3;
      return cx > 15200 && cz < -4500;
    };

    const index = geom.getIndex();
    if (index) {
      const keptIndices: number[] = [];
      let dropped = 0;
      for (let t = 0; t + 2 < index.count; t += 3) {
        const i0 = index.getX(t);
        const i1 = index.getX(t + 1);
        const i2 = index.getX(t + 2);
        if (isBaltimoreTri(i0, i1, i2)) {
          dropped++;
        } else {
          keptIndices.push(i0, i1, i2);
        }
      }
      if (dropped === 0) return;
      if (keptIndices.length === 0) {
        mesh.visible = false;
        return;
      }
      geom.setIndex(keptIndices);
    } else {
      const normAttr = geom.getAttribute('normal');
      const uvAttr = geom.getAttribute('uv');
      const keptPos: number[] = [];
      const keptNorm: number[] = [];
      const keptUv: number[] = [];
      let dropped = 0;

      for (let t = 0; t + 2 < posAttr.count; t += 3) {
        if (isBaltimoreTri(t, t + 1, t + 2)) {
          dropped++;
          continue;
        }
        for (let k = 0; k < 3; k++) {
          const vi = t + k;
          keptPos.push(posAttr.getX(vi), posAttr.getY(vi), posAttr.getZ(vi));
          if (normAttr) keptNorm.push(normAttr.getX(vi), normAttr.getY(vi), normAttr.getZ(vi));
          if (uvAttr) keptUv.push(uvAttr.getX(vi), uvAttr.getY(vi));
        }
      }
      if (dropped === 0) return;
      if (keptPos.length === 0) {
        mesh.visible = false;
        return;
      }
      geom.setAttribute('position', new THREE.Float32BufferAttribute(keptPos, 3));
      if (normAttr) geom.setAttribute('normal', new THREE.Float32BufferAttribute(keptNorm, 3));
      if (uvAttr) geom.setAttribute('uv', new THREE.Float32BufferAttribute(keptUv, 2));
    }

    geom.computeBoundingBox();
    geom.computeBoundingSphere();
  });
}

/**
 * Loads the sculpted Fastnet Rock lighthouse skerry and West Cork harbour landmarks,
 * plus animates the iconic Fl W 5s twin rotating volumetric beam atop Fastnet Lighthouse.
 */
export class FastnetLandmarks {
  private readonly parent: THREE.Object3D;
  private beamGroup: THREE.Group | null = null;
  private beamMat: THREE.ShaderMaterial | null = null;
  private haloMat: THREE.SpriteMaterial | null = null;
  private baltimoreVillage: BaltimoreVillage | null = null;
  private readonly boats: BobbingBoat[] = [];

  constructor(parent: THREE.Object3D) {
    this.parent = parent;
  }

  public async loadModels(): Promise<void> {
    const loader = new GLTFLoader();
    const rockUrl = './models/fastnet_rock.glb';
    const harborsUrl = './models/fastnet_harbors.glb?v=2';
    const [rockGltf, harborsGltf] = await Promise.all([
      loader.loadAsync(rockUrl, onThreeProgress(rockUrl)).then((res) => {
        loadingTracker.markDone(rockUrl);
        return res;
      }),
      loader.loadAsync(harborsUrl, onThreeProgress(harborsUrl)).then((res) => {
        loadingTracker.markDone(harborsUrl);
        return res;
      }),
    ]);

    const rockRoot = rockGltf.scene;
    rockRoot.position.set(FASTNET_ROCK_POS.x, 0, FASTNET_ROCK_POS.z);
    rockRoot.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        obj.castShadow = true;
        obj.receiveShadow = true;
      }
    });
    this.parent.add(rockRoot);

    const harborsRoot = harborsGltf.scene;
    stripLegacyBaltimore(harborsRoot);
    const ccPlaceholders: THREE.Object3D[] = [];
    harborsRoot.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        obj.castShadow = true;
        obj.receiveShadow = true;
      }
      if (obj.name.startsWith('CC_Boat_') && obj.name.endsWith('_Hull')) {
        ccPlaceholders.push(obj);
      }
    });
    for (const ph of ccPlaceholders) {
      // Hide any sibling parts (cabin/mast) of the old Cape Clear placeholder boat too
      const prefix = ph.name.replace(/_Hull$/, '');
      if (ph.parent) {
        for (const sib of ph.parent.children) {
          if (sib.name.startsWith(prefix)) sib.visible = false;
        }
      }
      const sculpted = replacePlaceholderWithAnchoredBoat(ph, 'ireland');
      this.boats.push({
        node: sculpted,
        baseY: sculpted.position.y,
        phase: this.boats.length * 1.45,
      });
    }
    this.parent.add(harborsRoot);

    this.baltimoreVillage = new BaltimoreVillage(this.parent);
    this.buildLighthouseBeam();
  }

  private buildLighthouseBeam(): void {
    const g = new THREE.Group();
    g.position.set(FASTNET_ROCK_POS.x, 49.25, FASTNET_ROCK_POS.z);

    // Compact glowing lantern optic core + additive radial halo sprite
    const optic = new THREE.Mesh(
      new THREE.SphereGeometry(1.55, 14, 10),
      new THREE.MeshBasicMaterial({ color: 0xfff8dc })
    );
    g.add(optic);

    const halo = createLanternGlowSprite(16);
    this.haloMat = halo.material as THREE.SpriteMaterial;
    g.add(halo);

    // Twin long-range (1150 m) volumetric sweeping beams (Fl W 5s => 180 deg symmetry)
    const { group: beamPair, material } = createVolumetricLighthouseBeam(1150, 1.6, 68);
    this.beamMat = material;
    g.add(beamPair);

    this.parent.add(g);
    this.beamGroup = g;
  }

  public update(
    time: number,
    dt: number,
    nightFactor = 0,
    windTravelX = 0,
    windTravelZ = 1,
    windSpeedKts = 12
  ): void {
    if (this.beamGroup) {
      // Twin-beam optical assembly revolves once every 10s -> 5s flash cadence
      this.beamGroup.rotation.y += (Math.PI / 5) * dt;
    }
    if (this.beamMat) {
      this.beamMat.uniforms.uIntensity.value = 0.05 + Math.pow(Math.max(0, nightFactor), 0.72) * 0.38;
    }
    if (this.haloMat) {
      this.haloMat.opacity = 0.28 + nightFactor * 0.52;
    }
    for (const b of this.boats) {
      b.node.position.y = b.baseY + Math.sin(time * 1.4 + b.phase) * 0.08;
      b.node.rotation.z = Math.sin(time * 1.1 + b.phase) * 0.025;
    }
    this.baltimoreVillage?.update(time, dt, windTravelX, windTravelZ, windSpeedKts);
  }

  public dispose(): void {
    this.baltimoreVillage?.dispose();
    this.baltimoreVillage = null;
    this.boats.length = 0;
  }
}
