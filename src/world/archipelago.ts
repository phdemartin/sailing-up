import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import {
  MapId,
  getActiveMapConfig,
  getBeachMask,
  getDEMMaskTexture,
  getOceanSampleDepth,
  getShelterFactor,
  getTerrainHeight,
} from './terrainData';
import { FloraStreamer, StreamLayerSpec } from './floraStreamer';
import { HdOrthoStreamer } from './hdOrthoStreamer';
import { sampleOcean } from './ocean';
import { HarborHandle } from './harbor';
import { CLYDE_LANDMARKS, FASTNET_ROCK_POS, SOLENT_LANDMARKS } from './mapConfig';
import { loadingTracker, onThreeProgress } from '../loadingProgress';
import { SurfEffects, SurfSite } from './surfEffects';
import {
  FastnetLandmarks,
  createLanternGlowSprite,
  createVolumetricLighthouseBeam,
} from './fastnetLandmarks';
import { StBarthLandmarks } from './stbarthLandmarks';
import { SolentLandmarks } from './solentLandmarks';
import { QualityProfile } from '../graphicsQuality';
import { WildlifeSystem } from './wildlife';

interface ChannelBuoy {
  group: THREE.Group;
  x: number;
  z: number;
}

interface MeshPartTemplate {
  geometry: THREE.BufferGeometry;
  material: THREE.Material | THREE.Material[];
}

interface SharedWorldAssets {
  cliffDiff: THREE.Texture;
  cliffNor: THREE.Texture;
  grassDiff: THREE.Texture;
  grassNor: THREE.Texture;
  sandDiff: THREE.Texture;
  sandNor: THREE.Texture;
  pebbleDiff: THREE.Texture;
  pebbleNor: THREE.Texture;
  rockVariants: MeshPartTemplate[][];
  spruceParts: MeshPartTemplate[];
  pineParts: MeshPartTemplate[];
  birchParts: MeshPartTemplate[];
}

interface TropicalWorldAssets {
  coconutParts: MeshPartTemplate[];
  royalParts: MeshPartTemplate[];
  tropicalParts: MeshPartTemplate[];
  groveParts: MeshPartTemplate[];
  flamboyantParts: MeshPartTemplate[];
}

function makeDummyTex(r: number, g: number, b: number): THREE.DataTexture {
  const data = new Uint8Array([r, g, b, 255]);
  const tex = new THREE.DataTexture(data, 1, 1, THREE.RGBAFormat);
  tex.needsUpdate = true;
  return tex;
}

function createCoastalHeatherTexture(): THREE.CanvasTexture {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, size, size);

  let seed = 4271;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };

  ctx.lineCap = 'round';
  // Woody heath stems + green fern/bracken fronds
  for (let i = 0; i < 46; i++) {
    const x0 = size * (0.28 + rand() * 0.44);
    const y0 = size * 0.96;
    const spread = (x0 / size - 0.5) * 240 + (rand() - 0.5) * 90;
    const topY = size * (0.16 + rand() * 0.46);
    const tipX = Math.max(18, Math.min(size - 18, x0 + spread));
    const ctrlX = (x0 + tipX) * 0.5 + (rand() - 0.5) * 32;
    const ctrlY = (y0 + topY) * 0.48;

    const grad = ctx.createLinearGradient(x0, y0, tipX, topY);
    grad.addColorStop(0, '#2a2216');
    grad.addColorStop(0.5, rand() > 0.35 ? '#354f22' : '#4a5625');
    grad.addColorStop(1, '#5d7330');
    ctx.strokeStyle = grad;
    ctx.lineWidth = 2.6 + rand() * 1.8;
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.quadraticCurveTo(ctrlX, ctrlY, tipX, topY);
    ctx.stroke();

    // Small lateral heather leaflets & blossoms along upper 60% of each stem
    const hasBlossom = rand() > 0.38;
    const isGorse = rand() > 0.72;
    const steps = 10;
    for (let s = 3; s <= steps; s++) {
      const t = s / steps;
      const omt = 1 - t;
      const px = omt * omt * x0 + 2 * omt * t * ctrlX + t * t * tipX;
      const py = omt * omt * y0 + 2 * omt * t * ctrlY + t * t * topY;
      ctx.fillStyle = hasBlossom
        ? isGorse
          ? '#e8b628'
          : s % 2 === 0
            ? '#7c4876'
            : '#945a8c'
        : '#4b6829';
      ctx.beginPath();
      ctx.ellipse(
        px + (rand() - 0.5) * 14,
        py + (rand() - 0.5) * 10,
        4.5 + rand() * 4.5,
        2.8 + rand() * 2.5,
        rand() * Math.PI,
        0,
        Math.PI * 2
      );
      ctx.fill();
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function extractTemplates(root: THREE.Object3D): MeshPartTemplate[] {
  const parts: MeshPartTemplate[] = [];
  root.updateMatrixWorld(true);
  root.traverse((obj) => {
    if ((obj as THREE.Mesh).isMesh) {
      const m = obj as THREE.Mesh;
      const geom = m.geometry.clone();
      geom.applyMatrix4(m.matrixWorld);
      parts.push({ geometry: geom, material: m.material });
    }
  });
  return parts;
}

export class ArchipelagoWorld {
  private readonly scene: THREE.Scene;
  private readonly worldGroup = new THREE.Group();
  private readonly aboveWaterGroup = new THREE.Group();
  private readonly denseBushGroup = new THREE.Group();
  private sharedAssetsPromise: Promise<SharedWorldAssets> | null = null;
  private sharedAssets: SharedWorldAssets | null = null;
  private tropicalAssetsPromise: Promise<TropicalWorldAssets> | null = null;
  private tropicalAssets: TropicalWorldAssets | null = null;
  private heatherTex: THREE.CanvasTexture | null = null;
  private foliageWindPhase = 0;
  private lastQuality: QualityProfile | null = null;
  private floraStreamer: FloraStreamer | null = null;
  private readonly hdOrthoStreamer = new HdOrthoStreamer();
  private readonly scalableVeg: Array<{ mesh: THREE.InstancedMesh; maxCount: number; shadowCaster: boolean }> = [];

  private readonly foliageUniforms = {
    uWindPhase: { value: 0 },
    uWindStrength: { value: 0.35 },
    uWindDir: { value: new THREE.Vector2(0, 1) },
    uSunDir: { value: new THREE.Vector3(0.4, 0.35, -0.85).normalize() },
    uFocusXZ: { value: new THREE.Vector2(0, 0) },
    uFadeMult: { value: 1.0 },
  };

  private terrainMesh: THREE.Mesh | null = null;
  private readonly lighthouseBeams: Array<{
    beam: THREE.Group;
    mat: THREE.ShaderMaterial;
    halo: THREE.SpriteMaterial;
    speed: number;
    phase: number;
  }> = [];
  private harbor: HarborHandle | null = null;
  private surfEffects: SurfEffects | null = null;
  private fastnetLandmarks: FastnetLandmarks | null = null;
  private stbarthLandmarks: StBarthLandmarks | null = null;
  private solentLandmarks: SolentLandmarks | null = null;
  private wildlife: WildlifeSystem | null = null;
  private readonly buoys: ChannelBuoy[] = [];

  private readonly terrainUniforms = {
    uWorldHalfSize: { value: 3200 },
    uTropical: { value: 0.0 },
    uSeabedSeed: { value: new THREE.Vector2(Math.random() * 1400 - 700, Math.random() * 1400 - 700) },
    uUseOrtho: { value: 0.0 },
    uOrthoTex: { value: makeDummyTex(128, 128, 128) as THREE.Texture },
    uUseHdOrtho: { value: 0.0 },
    uHdOrthoTex: { value: makeDummyTex(0, 0, 0) as THREE.Texture },
    uHdBounds: { value: new THREE.Vector4(0, 0, 1, 1) },
    uDemMask: { value: makeDummyTex(0, 0, 0) as THREE.Texture },
    uCliffDiff: { value: makeDummyTex(120, 114, 108) as THREE.Texture },
    uCliffNor: { value: makeDummyTex(128, 128, 255) as THREE.Texture },
    uGrassDiff: { value: makeDummyTex(92, 118, 64) as THREE.Texture },
    uGrassNor: { value: makeDummyTex(128, 128, 255) as THREE.Texture },
    uSandDiff: { value: makeDummyTex(198, 178, 140) as THREE.Texture },
    uSandNor: { value: makeDummyTex(128, 128, 255) as THREE.Texture },
    uPebbleDiff: { value: makeDummyTex(128, 120, 108) as THREE.Texture },
    uPebbleNor: { value: makeDummyTex(128, 128, 255) as THREE.Texture },
  };
  private readonly orthoCache = new Map<string, THREE.Texture>();
  private readonly dummyOrthoTex = makeDummyTex(128, 128, 128);

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    this.terrainUniforms.uUseHdOrtho = this.hdOrthoStreamer.enabledUniform;
    this.terrainUniforms.uHdOrthoTex.value = this.hdOrthoStreamer.texture;
    this.terrainUniforms.uHdBounds = this.hdOrthoStreamer.boundsUniform;
    this.worldGroup.name = 'ActiveWorldGroup';
    this.aboveWaterGroup.name = 'AboveWaterVegGroup';
    this.denseBushGroup.name = 'DenseBushGroup';
    this.aboveWaterGroup.add(this.denseBushGroup);
    this.worldGroup.add(this.aboveWaterGroup);
    this.scene.add(this.worldGroup);
  }

  public getRefractionHideObjects(): THREE.Object3D[] {
    return [this.aboveWaterGroup];
  }

  public getReflectionHideObjects(): THREE.Object3D[] {
    return [this.denseBushGroup];
  }

  private ensureSharedAssets(): Promise<SharedWorldAssets> {
    if (this.sharedAssetsPromise) return this.sharedAssetsPromise;
    const texLoader = new THREE.TextureLoader();
    const gltfLoader = new GLTFLoader();
    const loadTex = async (url: string, isColor: boolean): Promise<THREE.Texture> => {
      const t = await texLoader.loadAsync(url);
      loadingTracker.markDone(url);
      t.wrapS = THREE.RepeatWrapping;
      t.wrapT = THREE.RepeatWrapping;
      t.anisotropy = 8;
      if (isColor) t.colorSpace = THREE.SRGBColorSpace;
      return t;
    };
    const loadGltf = async (url: string) => {
      const gltf = await gltfLoader.loadAsync(url, onThreeProgress(url));
      loadingTracker.markDone(url);
      return gltf;
    };

    this.sharedAssetsPromise = Promise.all([
      loadTex('./textures/terrain/cliff_diff.jpg', true),
      loadTex('./textures/terrain/cliff_nor.jpg', false),
      loadTex('./textures/terrain/grass_diff.jpg', true),
      loadTex('./textures/terrain/grass_nor.jpg', false),
      loadTex('./textures/terrain/sand_diff.jpg', true),
      loadTex('./textures/terrain/sand_nor.jpg', false),
      loadTex('./textures/terrain/pebble_diff.jpg', true),
      loadTex('./textures/terrain/pebble_nor.jpg', false),
      loadGltf('./models/rock_outcrop_01.glb'),
      loadGltf('./models/rock_outcrop_02.glb'),
      loadGltf('./models/rock_outcrop_03.glb'),
      loadGltf('./models/rock_outcrop_04.glb'),
      loadGltf('./models/spruce_volumetric.glb'),
      loadGltf('./models/scots_pine_volumetric.glb'),
      loadGltf('./models/birch_volumetric.glb'),
    ]).then(
      ([
        cliffDiff,
        cliffNor,
        grassDiff,
        grassNor,
        sandDiff,
        sandNor,
        pebbleDiff,
        pebbleNor,
        rock1,
        rock2,
        rock3,
        rock4,
        spruceModel,
        pineModel,
        birchModel,
      ]) => {
        this.terrainUniforms.uCliffDiff.value = cliffDiff;
        this.terrainUniforms.uCliffNor.value = cliffNor;
        this.terrainUniforms.uGrassDiff.value = grassDiff;
        this.terrainUniforms.uGrassNor.value = grassNor;
        this.terrainUniforms.uSandDiff.value = sandDiff;
        this.terrainUniforms.uSandNor.value = sandNor;
        this.terrainUniforms.uPebbleDiff.value = pebbleDiff;
        this.terrainUniforms.uPebbleNor.value = pebbleNor;

        this.sharedAssets = {
          cliffDiff,
          cliffNor,
          grassDiff,
          grassNor,
          sandDiff,
          sandNor,
          pebbleDiff,
          pebbleNor,
          rockVariants: [
            extractTemplates(rock1.scene),
            extractTemplates(rock2.scene),
            extractTemplates(rock3.scene),
            extractTemplates(rock4.scene),
          ],
          spruceParts: extractTemplates(spruceModel.scene),
          pineParts: extractTemplates(pineModel.scene),
          birchParts: extractTemplates(birchModel.scene),
        };
        this.patchRockMaterials(this.sharedAssets.rockVariants);
        this.patchTreeTemplateMaterials(this.sharedAssets.spruceParts, 12.0, 0.36, 1850, 2400);
        this.patchTreeTemplateMaterials(this.sharedAssets.pineParts, 13.0, 0.42, 1850, 2400);
        this.patchTreeTemplateMaterials(this.sharedAssets.birchParts, 10.5, 0.48, 1750, 2300);
        return this.sharedAssets;
      }
    );
    return this.sharedAssetsPromise;
  }

  private ensureTropicalAssets(): Promise<TropicalWorldAssets> {
    if (this.tropicalAssetsPromise) return this.tropicalAssetsPromise;
    const gltfLoader = new GLTFLoader();
    const loadGltf = async (url: string) => {
      const gltf = await gltfLoader.loadAsync(url, onThreeProgress(url));
      loadingTracker.markDone(url);
      return gltf;
    };
    this.tropicalAssetsPromise = Promise.all([
      loadGltf('./models/coconut_palm.glb'),
      loadGltf('./models/royal_palm.glb'),
      loadGltf('./models/tropical_tree.glb'),
      loadGltf('./models/tropical_grove.glb'),
      loadGltf('./models/flamboyant_tree.glb'),
    ]).then(([coco, royal, trop, grove, flamboyant]) => {
      this.tropicalAssets = {
        coconutParts: extractTemplates(coco.scene),
        royalParts: extractTemplates(royal.scene),
        tropicalParts: extractTemplates(trop.scene),
        groveParts: extractTemplates(grove.scene),
        flamboyantParts: extractTemplates(flamboyant.scene),
      };
      this.patchTreeTemplateMaterials(this.tropicalAssets.coconutParts, 11.5, 0.56, 1700, 2200);
      this.patchTreeTemplateMaterials(this.tropicalAssets.royalParts, 14.5, 0.46, 1450, 1900);
      this.patchTreeTemplateMaterials(this.tropicalAssets.tropicalParts, 8.5, 0.42, 1600, 2100);
      this.patchTreeTemplateMaterials(this.tropicalAssets.groveParts, 5.5, 0.28, 2050, 2600);
      this.patchTreeTemplateMaterials(this.tropicalAssets.flamboyantParts, 8.8, 0.36, 1450, 1900);
      return this.tropicalAssets;
    });
    return this.tropicalAssetsPromise;
  }

  private patchRockMaterials(rockVariants: MeshPartTemplate[][]) {
    for (const templates of rockVariants) {
      for (const tpl of templates) {
        const mats = Array.isArray(tpl.material) ? tpl.material : [tpl.material];
        for (const m of mats) {
          if (!(m instanceof THREE.MeshStandardMaterial) || m.userData.rockPatched) continue;
          m.userData.rockPatched = true;
          m.customProgramCacheKey = () => 'coastal-wet-rock-v1';
          m.onBeforeCompile = (shader) => {
            shader.vertexShader = shader.vertexShader
              .replace(
                '#include <common>',
                /* glsl */ `
                #include <common>
                varying float vRockWorldY;
                `
              )
              .replace(
                '#include <worldpos_vertex>',
                /* glsl */ `
                #include <worldpos_vertex>
                #ifdef USE_INSTANCING
                  vRockWorldY = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).y;
                #else
                  vRockWorldY = (modelMatrix * vec4(transformed, 1.0)).y;
                #endif
                `
              );
            shader.fragmentShader = shader.fragmentShader
              .replace(
                '#include <common>',
                /* glsl */ `
                #include <common>
                varying float vRockWorldY;
                `
              )
              .replace(
                '#include <map_fragment>',
                /* glsl */ `
                #include <map_fragment>
                float rockIntertidalWet = smoothstep(-0.65, -0.05, vRockWorldY) * (1.0 - smoothstep(0.15, 2.20, vRockWorldY));
                float rockSubmergedFade = 1.0 - smoothstep(-0.75, 0.0, vRockWorldY);
                diffuseColor.rgb *= mix(mix(1.0, 0.48, rockIntertidalWet), 0.84, rockSubmergedFade * 0.75);
                `
              )
              .replace(
                '#include <roughnessmap_fragment>',
                /* glsl */ `
                #include <roughnessmap_fragment>
                float rockWetR = smoothstep(-0.55, -0.05, vRockWorldY) * (1.0 - smoothstep(0.15, 2.05, vRockWorldY));
                roughnessFactor = mix(roughnessFactor, 0.20, rockWetR);
                `
              );
          };
        }
      }
    }
  }

  private patchFoliageMaterial(
    mat: THREE.Material,
    heightRef: number,
    swayAmp: number,
    isAlphaCard: boolean,
    fadeStart = 0,
    fadeEnd = 0
  ) {
    if (!(mat instanceof THREE.MeshStandardMaterial) || mat.userData.foliagePatched) return;
    mat.userData.foliagePatched = true;
    if (isAlphaCard) {
      mat.alphaTest = 0.32;
      mat.transparent = false;
      mat.depthWrite = true;
      mat.side = THREE.DoubleSide;
      mat.roughness = Math.min(0.84, mat.roughness || 0.78);
      mat.needsUpdate = true;
    }

    const u = this.foliageUniforms;
    const tag = `${heightRef.toFixed(1)}_${swayAmp.toFixed(2)}_${isAlphaCard ? 1 : 0}_${fadeStart}_${fadeEnd}`;
    mat.customProgramCacheKey = () => `foliage-sway-${tag}`;
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uWindPhase = u.uWindPhase;
      shader.uniforms.uWindStrength = u.uWindStrength;
      shader.uniforms.uWindDir = u.uWindDir;
      shader.uniforms.uSunDir = u.uSunDir;
      shader.uniforms.uFocusXZ = u.uFocusXZ;
      shader.uniforms.uFadeMult = u.uFadeMult;

      const distanceFadeBlock =
        fadeEnd > fadeStart
          ? `
          #ifdef USE_INSTANCING
            float fDist = length(instanceMatrix[3].xz - uFocusXZ);
            float fScale = 1.0 - smoothstep(${fadeStart.toFixed(1)} * uFadeMult, ${fadeEnd.toFixed(1)} * uFadeMult, fDist);
            transformed *= fScale;
          #endif
          `
          : '';

      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          /* glsl */ `
          #include <common>
          uniform float uWindPhase;
          uniform float uWindStrength;
          uniform vec2 uWindDir;
          uniform vec2 uFocusXZ;
          uniform float uFadeMult;
          varying vec3 vFolWorldPos;
          `
        )
        .replace(
          '#include <begin_vertex>',
          /* glsl */ `
          #include <begin_vertex>
          float instSeed = 0.0;
          #ifdef USE_INSTANCING
            instSeed = instanceMatrix[3].x * 0.11 + instanceMatrix[3].z * 0.17;
          #endif
          float hFrac = clamp(position.y / ${heightRef.toFixed(2)}, 0.0, 1.0);
          float gust = sin(uWindPhase + instSeed) * 0.65 + sin(uWindPhase * 1.9 + instSeed * 1.7 + position.x * 0.5) * 0.35;
          vec2 windVec = uWindDir * (0.28 + 0.72 * uWindStrength);
          transformed.xz += windVec * ((0.35 + gust) * pow(hFrac, 1.55) * ${swayAmp.toFixed(3)} * (0.25 + 0.95 * uWindStrength));
          ${distanceFadeBlock}
          `
        )
        .replace(
          '#include <worldpos_vertex>',
          /* glsl */ `
          #include <worldpos_vertex>
          #ifdef USE_INSTANCING
            vFolWorldPos = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;
          #else
            vFolWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
          #endif
          `
        );

      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          /* glsl */ `
          #include <common>
          uniform vec3 uSunDir;
          varying vec3 vFolWorldPos;
          `
        )
        .replace(
          '#include <map_fragment>',
          /* glsl */ `
          #include <map_fragment>
          ${
            isAlphaCard
              ? `
          vec3 folV = normalize(cameraPosition - vFolWorldPos);
          float sssRim = pow(max(0.0, dot(folV, -uSunDir)), 3.0);
          diffuseColor.rgb += diffuseColor.rgb * sssRim * 0.45 * clamp(uSunDir.y * 3.0, 0.15, 1.0);
          `
              : ''
          }
          `
        );
    };
  }

  private patchTreeTemplateMaterials(
    parts: MeshPartTemplate[],
    heightRef: number,
    swayAmp: number,
    fadeStart = 0,
    fadeEnd = 0
  ) {
    for (const tpl of parts) {
      const mats = Array.isArray(tpl.material) ? tpl.material : [tpl.material];
      for (const m of mats) {
        const lower = (m.name || '').toLowerCase();
        const isFoliage =
          lower.includes('needle') ||
          lower.includes('leaf') ||
          lower.includes('leaves') ||
          lower.includes('card') ||
          lower.includes('frond') ||
          lower.includes('blossom') ||
          lower.includes('grove') ||
          lower.includes('foliage');
        this.patchFoliageMaterial(m, heightRef, swayAmp, isFoliage, fadeStart, fadeEnd);
      }
    }
  }

  private clearMap() {
    this.floraStreamer?.dispose();
    this.floraStreamer = null;
    this.denseBushGroup.clear();
    this.aboveWaterGroup.clear();
    this.worldGroup.clear();
    this.aboveWaterGroup.add(this.denseBushGroup);
    this.worldGroup.add(this.aboveWaterGroup);
    if (this.terrainMesh) {
      this.terrainMesh.geometry.dispose();
      (this.terrainMesh.material as THREE.Material).dispose();
      this.terrainMesh = null;
    }
    this.lighthouseBeams.length = 0;
    this.harbor = null;
    this.surfEffects = null;
    this.fastnetLandmarks?.dispose();
    this.fastnetLandmarks = null;
    this.stbarthLandmarks = null;
    this.solentLandmarks = null;
    this.wildlife?.dispose();
    this.wildlife = null;
    this.buoys.length = 0;
    this.scalableVeg.length = 0;
  }

  public setQuality(profile: QualityProfile) {
    this.lastQuality = profile;
    this.foliageUniforms.uFadeMult.value = profile.level === 'hd' ? 1.0 : profile.level === 'med' ? 0.82 : 0.68;
    for (const item of this.scalableVeg) {
      item.mesh.count = Math.max(1, Math.round(item.maxCount * profile.treeDensityScale));
      item.mesh.castShadow = item.shadowCaster && profile.level !== 'ld';
    }
    this.floraStreamer?.setQuality(profile);
    this.wildlife?.setQuality(profile);
  }

  private async ensureOrthoTexture(url: string): Promise<THREE.Texture> {
    const cached = this.orthoCache.get(url);
    if (cached) return cached;
    const loader = new THREE.TextureLoader();
    const tex = await loader.loadAsync(url);
    loadingTracker.markDone(url);
    tex.flipY = false; // Row 0 = North (-worldHalf), matching uDemMask & maskUv
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.anisotropy = 16;
    tex.needsUpdate = true;
    this.orthoCache.set(url, tex);
    return tex;
  }

  public async loadMap(mapId: MapId): Promise<void> {
    this.clearMap();
    const cfg = getActiveMapConfig();
    const [assets, orthoTex] = await Promise.all([
      this.ensureSharedAssets(),
      cfg.orthoUrl ? this.ensureOrthoTexture(cfg.orthoUrl).catch(() => null) : Promise.resolve(null),
    ]);

    this.terrainUniforms.uWorldHalfSize.value = cfg.worldHalfSize;
    this.terrainUniforms.uTropical.value = cfg.isTropical ? 1.0 : 0.0;
    this.terrainUniforms.uSeabedSeed.value.set(Math.random() * 1400 - 700, Math.random() * 1400 - 700);
    this.terrainUniforms.uDemMask.value = getDEMMaskTexture(mapId);
    this.terrainUniforms.uUseOrtho.value = orthoTex ? 1.0 : 0.0;
    this.terrainUniforms.uOrthoTex.value = orthoTex ?? this.dummyOrthoTex;
    this.hdOrthoStreamer.setMap(mapId);

    // On 1:1 real-world maps (St-Barth, Fastnet, Solent), deep open ocean covers 30-88% of the grid.
    // Trimming deep-water quads (< -14 m) lets us multiply coastal & hillside mesh resolution
    // (22.9 m St-Barth, 37.1 m Fastnet, 26.0 m Solent) while staying lean (~780-810k tris) for mid-range GPUs!
    const segs =
      mapId === 'stbarth'
        ? 1920
        : mapId === 'fastnet' || mapId === 'kerrera'
          ? 1024
          : 768;
    const { mesh } = this.buildCelticTerrainMesh(cfg.worldHalfSize, segs, mapId);
    this.terrainMesh = mesh;
    this.worldGroup.add(mesh);

    this.buildChannelBuoys();
    this.wildlife = new WildlifeSystem(this.worldGroup, this.aboveWaterGroup, mapId);

    const defaultStart =
      cfg.startLocations.find((s) => s.id === cfg.defaultStartId) ?? cfg.startLocations[0];
    this.foliageUniforms.uFocusXZ.value.set(defaultStart.x, defaultStart.z);

    if (mapId === 'kerrera') {
      // Écosse · Firth of Clyde 1:1 — Little Cumbrae & Toward Point lighthouses + coastal rocks/surf + Highland pines
      this.buildScottishLighthouse(CLYDE_LANDMARKS.littleCumbraeLight.x, CLYDE_LANDMARKS.littleCumbraeLight.z, 19.0, 0.55, 0.0);
      this.buildScottishLighthouse(CLYDE_LANDMARKS.towardPointLight.x, CLYDE_LANDMARKS.towardPointLight.z, 21.0, 0.42, 1.8);
      const surfSites = this.placeClydeSurfAndRocks(assets.rockVariants);
      this.placeUnderwaterSeabedRocks('kerrera', assets.rockVariants);
      this.surfEffects = new SurfEffects(this.aboveWaterGroup, surfSites);
      this.floraStreamer = this.createFloraStreamer(mapId, cfg.worldHalfSize, assets, null);
      this.floraStreamer.update(defaultStart.x, defaultStart.z, true);
      if (this.lastQuality) this.setQuality(this.lastQuality);
      return;
    }

    if (mapId === 'stbarth') {
      this.stbarthLandmarks = new StBarthLandmarks(this.worldGroup);
      const [tropicalAssets] = await Promise.all([
        this.ensureTropicalAssets(),
        this.stbarthLandmarks.loadModels(),
      ]);
      const surfSites = this.placeStBarthSurfAndRocks(assets.rockVariants);
      this.placeUnderwaterSeabedRocks('stbarth', assets.rockVariants);
      this.buildCreoleHillsideVillas();
      this.surfEffects = new SurfEffects(this.aboveWaterGroup, surfSites);
      this.floraStreamer = this.createFloraStreamer(mapId, cfg.worldHalfSize, assets, tropicalAssets);
      this.floraStreamer.update(defaultStart.x, defaultStart.z, true);
      if (this.lastQuality) this.setQuality(this.lastQuality);
      return;
    }

    if (mapId === 'solent') {
      this.solentLandmarks = new SolentLandmarks(this.worldGroup);
      const [, surfSites] = await Promise.all([
        this.solentLandmarks.loadModels(),
        Promise.resolve(this.placeSolentSurfAndRocks(assets.rockVariants)),
      ]);
      this.placeUnderwaterSeabedRocks('solent', assets.rockVariants);
      this.surfEffects = new SurfEffects(this.aboveWaterGroup, surfSites);
      this.floraStreamer = this.createFloraStreamer(mapId, cfg.worldHalfSize, assets, null);
      this.floraStreamer.update(defaultStart.x, defaultStart.z, true);
      if (this.lastQuality) this.setQuality(this.lastQuality);
      return;
    }

    // Irlande · Fastnet Rock & West Cork 1:1
    this.fastnetLandmarks = new FastnetLandmarks(this.worldGroup);
    const [, surfSites] = await Promise.all([
      this.fastnetLandmarks.loadModels(),
      Promise.resolve(this.placeFastnetSurfAndRocks(assets.rockVariants)),
    ]);
    this.placeUnderwaterSeabedRocks('fastnet', assets.rockVariants);
    this.surfEffects = new SurfEffects(this.aboveWaterGroup, surfSites);
    this.floraStreamer = this.createFloraStreamer(mapId, cfg.worldHalfSize, assets, null);
    this.floraStreamer.update(defaultStart.x, defaultStart.z, true);
    if (this.lastQuality) this.setQuality(this.lastQuality);
  }

  /**
   * Builds a high-resolution terrain geometry that skips deep open-ocean quads (all 4 corners < minKeepH)
   * and appends a coarse deep-seabed backing skirt underneath so water refraction never sees a gap.
   * Gives 2.5-3x finer coastlines and hills on large 1:1 maps with LOWER total triangle count.
   */
  private buildTrimmedTerrainGeometry(
    worldHalf: number,
    segs: number,
    mapId: MapId,
    minKeepH = -14.0
  ): THREE.BufferGeometry {
    const size = worldHalf * 2;
    const cell = size / segs;
    const stride = segs + 1;
    const isStBarth = mapId === 'stbarth';

    const sampleH = (x: number, z: number): number => {
      let h = getTerrainHeight(x, z);
      if (isStBarth) {
        const bm = getBeachMask(x, z);
        if (h > 3.2 && bm < 0.08 && !this.isClearZone('stbarth', x, z)) {
          const elevGain = Math.min(1.0, (h - 3.2) / 28.0);
          const r1 = 1.0 - Math.abs(Math.sin(x * 0.0042 + z * 0.0029) * Math.cos(x * 0.0019 - z * 0.0047));
          const r2 = 1.0 - Math.abs(Math.sin(x * 0.0095 - z * 0.0073 + 1.4));
          const asym = Math.sin(x * 0.00065 - z * 0.00055);
          h += ((r1 * 0.65 + r2 * 0.35 - 0.42) * 7.2 + asym * 2.5) * elevGain;
        } else if (h > -1.8 && h < 3.2 && bm > 0.06) {
          // Subtle organic micro-curve along sandy beach waterlines to eliminate any straight DEM grid lines
          const shoreBlend = 1.0 - Math.abs((h - 0.4) / 2.6);
          const wave =
            Math.sin(x * 0.042 + z * 0.029) * 0.14 +
            Math.cos(x * 0.021 - z * 0.051 + 1.1) * 0.10;
          h += wave * Math.max(0, shoreBlend) * Math.min(1, bm * 2.2);
        }
      }
      return h;
    };

    // Fast block culling (16x16 quads): skip pure deep-ocean tiles without evaluating interior vertices
    const block = 16;
    const bxCount = Math.ceil(segs / block);
    const bzCount = Math.ceil(segs / block);
    const activeBlocks = new Uint8Array(bxCount * bzCount);

    for (let bz = 0; bz < bzCount; bz++) {
      const z0 = bz * block;
      const z1 = Math.min(segs, z0 + block);
      for (let bx = 0; bx < bxCount; bx++) {
        const x0 = bx * block;
        const x1 = Math.min(segs, x0 + block);
        let keep = false;
        // Sample a 5x5 coarse grid across the block (step=4 cells ~ 90m) so no small islet is ever missed
        for (let gz = z0; gz <= z1 && !keep; gz += 4) {
          const wz = -worldHalf + gz * cell;
          for (let gx = x0; gx <= x1; gx += 4) {
            const wx = -worldHalf + gx * cell;
            if (getTerrainHeight(wx, wz) > minKeepH - 6.0) {
              keep = true;
              break;
            }
          }
        }
        if (keep) {
          // Mark this block and its 1-block ring for clean border normals
          for (let dz = -1; dz <= 1; dz++) {
            const nbz = bz + dz;
            if (nbz < 0 || nbz >= bzCount) continue;
            for (let dx = -1; dx <= 1; dx++) {
              const nbx = bx + dx;
              if (nbx < 0 || nbx >= bxCount) continue;
              activeBlocks[nbz * bxCount + nbx] = 1;
            }
          }
        }
      }
    }

    // Evaluate heights only for vertices inside active blocks
    const hGrid = new Float32Array(stride * stride);
    hGrid.fill(-35.0);
    const evalMask = new Uint8Array(stride * stride);
    for (let bz = 0; bz < bzCount; bz++) {
      const z0 = bz * block;
      const z1 = Math.min(segs, z0 + block);
      for (let bx = 0; bx < bxCount; bx++) {
        if (!activeBlocks[bz * bxCount + bx]) continue;
        const x0 = bx * block;
        const x1 = Math.min(segs, x0 + block);
        for (let gz = z0; gz <= z1; gz++) {
          const row = gz * stride;
          const wz = -worldHalf + gz * cell;
          for (let gx = x0; gx <= x1; gx++) {
            const idx = row + gx;
            if (evalMask[idx]) continue;
            evalMask[idx] = 1;
            hGrid[idx] = sampleH(-worldHalf + gx * cell, wz);
          }
        }
      }
    }

    // Collect kept quads & compact vertex table
    const vertMap = new Int32Array(stride * stride);
    vertMap.fill(-1);
    const posList: number[] = [];
    const normList: number[] = [];
    const uvList: number[] = [];
    const idxList: number[] = [];
    let vertCount = 0;

    const getOrAddVert = (gx: number, gz: number): number => {
      const gIdx = gz * stride + gx;
      const existing = vertMap[gIdx];
      if (existing !== -1) return existing;
      const id = vertCount++;
      vertMap[gIdx] = id;

      const wx = -worldHalf + gx * cell;
      const wz = -worldHalf + gz * cell;
      const wy = hGrid[gIdx];
      posList.push(wx, wy, wz);
      uvList.push(gx / segs, 1 - gz / segs);

      // Analytical central-difference normal directly from height field (ultra smooth, zero edge seams)
      const hL = gx > 0 ? hGrid[gIdx - 1] : wy;
      const hR = gx < segs ? hGrid[gIdx + 1] : wy;
      const hU = gz > 0 ? hGrid[gIdx - stride] : wy;
      const hD = gz < segs ? hGrid[gIdx + stride] : wy;
      const nx = hL - hR;
      const ny = 2.0 * cell;
      const nz = hU - hD;
      const invLen = 1.0 / Math.hypot(nx, ny, nz);
      normList.push(nx * invLen, ny * invLen, nz * invLen);
      return id;
    };

    for (let bz = 0; bz < bzCount; bz++) {
      const z0 = bz * block;
      const z1 = Math.min(segs, z0 + block);
      for (let bx = 0; bx < bxCount; bx++) {
        if (!activeBlocks[bz * bxCount + bx]) continue;
        const x0 = bx * block;
        const x1 = Math.min(segs, x0 + block);
        for (let gz = z0; gz < z1; gz++) {
          const row0 = gz * stride;
          const row1 = row0 + stride;
          for (let gx = x0; gx < x1; gx++) {
            const h00 = hGrid[row0 + gx];
            const h10 = hGrid[row0 + gx + 1];
            const h01 = hGrid[row1 + gx];
            const h11 = hGrid[row1 + gx + 1];
            if (h00 < minKeepH && h10 < minKeepH && h01 < minKeepH && h11 < minKeepH) continue;

            const v00 = getOrAddVert(gx, gz);
            const v10 = getOrAddVert(gx + 1, gz);
            const v01 = getOrAddVert(gx, gz + 1);
            const v11 = getOrAddVert(gx + 1, gz + 1);
            // Match PlaneGeometry (rotated -PI/2 around X) CCW winding facing +Y
            idxList.push(v00, v01, v10, v10, v01, v11);
          }
        }
      }
    }

    // Append a lightweight 16x16 deep-seabed floor at y = -34 m so ocean refraction never hits void
    const bgSegs = 16;
    const bgBase = vertCount;
    const bgCell = size / bgSegs;
    for (let gz = 0; gz <= bgSegs; gz++) {
      for (let gx = 0; gx <= bgSegs; gx++) {
        posList.push(-worldHalf + gx * bgCell, -34.0, -worldHalf + gz * bgCell);
        normList.push(0, 1, 0);
        uvList.push(gx / bgSegs, 1 - gz / bgSegs);
        vertCount++;
      }
    }
    const bgStride = bgSegs + 1;
    for (let gz = 0; gz < bgSegs; gz++) {
      for (let gx = 0; gx < bgSegs; gx++) {
        const a = bgBase + gz * bgStride + gx;
        const b = a + 1;
        const c = a + bgStride;
        const d = c + 1;
        idxList.push(a, c, b, b, c, d);
      }
    }

    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.Float32BufferAttribute(posList, 3));
    geom.setAttribute('normal', new THREE.Float32BufferAttribute(normList, 3));
    geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvList, 2));
    geom.setIndex(idxList);
    geom.computeBoundingSphere();
    return geom;
  }

  private buildCelticTerrainMesh(
    worldHalf: number,
    segs: number,
    mapId: MapId
  ): { mesh: THREE.Mesh; material: THREE.MeshStandardMaterial } {
    const geom = this.buildTrimmedTerrainGeometry(worldHalf, segs, mapId, -14.0);

    const material = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.88,
      metalness: 0.02,
      envMapIntensity: 0.92,
    });

    const u = this.terrainUniforms;
    material.onBeforeCompile = (shader) => {
      shader.uniforms.uWorldHalfSize = u.uWorldHalfSize;
      shader.uniforms.uTropical = u.uTropical;
      shader.uniforms.uSeabedSeed = u.uSeabedSeed;
      shader.uniforms.uUseOrtho = u.uUseOrtho;
      shader.uniforms.uOrthoTex = u.uOrthoTex;
      shader.uniforms.uUseHdOrtho = u.uUseHdOrtho;
      shader.uniforms.uHdOrthoTex = u.uHdOrthoTex;
      shader.uniforms.uHdBounds = u.uHdBounds;
      shader.uniforms.uDemMask = u.uDemMask;
      shader.uniforms.uCliffDiff = u.uCliffDiff;
      shader.uniforms.uCliffNor = u.uCliffNor;
      shader.uniforms.uGrassDiff = u.uGrassDiff;
      shader.uniforms.uGrassNor = u.uGrassNor;
      shader.uniforms.uSandDiff = u.uSandDiff;
      shader.uniforms.uSandNor = u.uSandNor;
      shader.uniforms.uPebbleDiff = u.uPebbleDiff;
      shader.uniforms.uPebbleNor = u.uPebbleNor;

      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          /* glsl */ `
          #include <common>
          varying vec3 vTerrPos;
          varying vec3 vTerrNormal;
          `
        )
        .replace(
          '#include <worldpos_vertex>',
          /* glsl */ `
          #include <worldpos_vertex>
          vTerrPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
          vTerrNormal = normalize(mat3(modelMatrix) * objectNormal);
          `
        );

      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          /* glsl */ `
          #include <common>
          uniform float uWorldHalfSize;
          uniform float uTropical;
          uniform vec2 uSeabedSeed;
          uniform float uUseOrtho;
          uniform sampler2D uOrthoTex;
          uniform float uUseHdOrtho;
          uniform sampler2D uHdOrthoTex;
          uniform vec4 uHdBounds;
          uniform sampler2D uDemMask;
          uniform sampler2D uCliffDiff;
          uniform sampler2D uCliffNor;
          uniform sampler2D uGrassDiff;
          uniform sampler2D uGrassNor;
          uniform sampler2D uSandDiff;
          uniform sampler2D uSandNor;
          uniform sampler2D uPebbleDiff;
          uniform sampler2D uPebbleNor;

          varying vec3 vTerrPos;
          varying vec3 vTerrNormal;

          float terrHash(vec2 p) {
            return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
          }
          vec4 terrHash4(vec2 p) {
            return fract(sin(vec4(
              1.0 + dot(p, vec2(37.0, 17.0)),
              2.0 + dot(p, vec2(11.0, 47.0)),
              3.0 + dot(p, vec2(41.0, 29.0)),
              4.0 + dot(p, vec2(23.0, 31.0))
            )) * 1031.17);
          }
          float terrNoise(vec2 p) {
            vec2 i = floor(p);
            vec2 f = fract(p);
            vec2 u = f * f * (3.0 - 2.0 * f);
            return mix(
              mix(terrHash(i), terrHash(i + vec2(1.0, 0.0)), u.x),
              mix(terrHash(i + vec2(0.0, 1.0)), terrHash(i + vec2(1.0, 1.0)), u.x),
              u.y
            );
          }
          // Isotropic 2D Simplex Noise (triangular lattice — zero horizontal/vertical square-grid artifacts!)
          vec2 terrSnoiseGrad(vec2 p) {
            p = vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)));
            return -1.0 + 2.0 * fract(sin(p) * 43758.5453123);
          }
          float terrSnoise(vec2 p) {
            const float K1 = 0.366025404; // (sqrt(3)-1)/2
            const float K2 = 0.211324865; // (3-sqrt(3))/6
            vec2 i = floor(p + (p.x + p.y) * K1);
            vec2 a = p - i + (i.x + i.y) * K2;
            float m = step(a.y, a.x);
            vec2 o = vec2(m, 1.0 - m);
            vec2 b = a - o + K2;
            vec2 c = a - 1.0 + 2.0 * K2;
            vec3 h = max(0.5 - vec3(dot(a, a), dot(b, b), dot(c, c)), 0.0);
            vec3 n = h * h * h * h * vec3(
              dot(a, terrSnoiseGrad(i + 0.0)),
              dot(b, terrSnoiseGrad(i + o)),
              dot(c, terrSnoiseGrad(i + 1.0))
            );
            return dot(n, vec3(70.0)) * 0.5 + 0.5;
          }
          float terrSimplexFbm(vec2 p) {
            const mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
            float v = 0.0;
            float a = 0.52;
            v += a * terrSnoise(p); p = rot * p * 2.07 + vec2(19.1, -13.7); a *= 0.50;
            v += a * terrSnoise(p); p = rot * p * 2.03 + vec2(-27.3, 11.4); a *= 0.50;
            v += a * terrSnoise(p); p = rot * p * 2.11 + vec2(7.9, 31.2); a *= 0.50;
            v += a * terrSnoise(p);
            return v / 0.975;
          }
          vec4 sampleNoTile(sampler2D tex, vec2 uv) {
            vec2 i = floor(uv);
            vec2 f = fract(uv);
            vec2 ddx = dFdx(uv);
            vec2 ddy = dFdy(uv);
            vec4 ofa = terrHash4(i + vec2(0.0, 0.0));
            vec4 ofb = terrHash4(i + vec2(1.0, 0.0));
            vec4 ofc = terrHash4(i + vec2(0.0, 1.0));
            vec4 ofd = terrHash4(i + vec2(1.0, 1.0));
            ofa.zw = sign(ofa.zw - 0.5);
            ofb.zw = sign(ofb.zw - 0.5);
            ofc.zw = sign(ofc.zw - 0.5);
            ofd.zw = sign(ofd.zw - 0.5);
            vec2 b = smoothstep(0.36, 0.64, f);
            return mix(
              mix(textureGrad(tex, uv * ofa.zw + ofa.xy, ddx * ofa.zw, ddy * ofa.zw), textureGrad(tex, uv * ofb.zw + ofb.xy, ddx * ofb.zw, ddy * ofb.zw), b.x),
              mix(textureGrad(tex, uv * ofc.zw + ofc.xy, ddx * ofc.zw, ddy * ofc.zw), textureGrad(tex, uv * ofd.zw + ofd.xy, ddx * ofd.zw, ddy * ofd.zw), b.x),
              b.y
            );
          }
          vec3 triplanarColor(sampler2D tex, vec3 wp, vec3 w, float scale) {
            float warp = (terrNoise(wp.xz * 0.018) - 0.5) * 0.25;
            vec3 p = wp + vec3(warp, 0.0, -warp);
            return sampleNoTile(tex, p.zy * scale).rgb * w.x + sampleNoTile(tex, p.xz * scale).rgb * w.y + sampleNoTile(tex, p.xy * scale).rgb * w.z;
          }
          vec2 triplanarNormalXY(sampler2D tex, vec3 wp, vec3 w, float scale) {
            float warp = (terrNoise(wp.xz * 0.018) - 0.5) * 0.25;
            vec3 p = wp + vec3(warp, 0.0, -warp);
            return (sampleNoTile(tex, p.zy * scale).xy * 2.0 - 1.0) * w.x + (sampleNoTile(tex, p.xz * scale).xy * 2.0 - 1.0) * w.y + (sampleNoTile(tex, p.xy * scale).xy * 2.0 - 1.0) * w.z;
          }
          `
        )
        .replace(
          '#include <map_fragment>',
          /* glsl */ `
          #include <map_fragment>
          vec3 baseN = normalize(vTerrNormal);
          float h = vTerrPos.y;
          float macroSlope = 1.0 - clamp(baseN.y, 0.0, 1.0);
          vec3 blendW = pow(abs(baseN), vec3(4.0));
          blendW /= max(blendW.x + blendW.y + blendW.z, 0.001);

          vec2 maskUv = clamp((vTerrPos.xz + uWorldHalfSize) / (2.0 * uWorldHalfSize), 0.0, 1.0);
          vec4 demMask = texture2D(uDemMask, maskUv);
          float beachDem = demMask.r;
          float cliffDem = demMask.g;

          float macroPatch = terrNoise(vTerrPos.xz * 0.014);
          float detailPatch = terrNoise(vTerrPos.xz * 0.072);
          float cliffVar = terrNoise(vTerrPos.xz * 0.022 + vec2(h * 0.03));
          // Dual-scale anti-tiling Scottish/Irish grey granite & fractured basalt/slate strata
          vec3 strataPos = vec3(vTerrPos.x, vTerrPos.y * 2.15, vTerrPos.z);
          vec3 rawMacro = triplanarColor(uCliffDiff, strataPos, blendW, 0.055);
          vec3 rawFine = triplanarColor(uCliffDiff, vTerrPos, blendW, 0.19);
          float macroLuma = dot(rawMacro, vec3(0.299, 0.587, 0.114));
          float fineLuma = dot(rawFine, vec3(0.299, 0.587, 0.114));
          vec3 coolMacro = mix(vec3(macroLuma) * vec3(0.70, 0.74, 0.80), rawMacro * vec3(0.62, 0.66, 0.70), 0.18);
          vec3 coolFine = mix(vec3(fineLuma) * vec3(0.72, 0.76, 0.82), rawFine * vec3(0.64, 0.68, 0.72), 0.16);
          float strataBand = 0.78 + 0.40 * terrNoise(vec2(vTerrPos.y * 0.36, (vTerrPos.x + vTerrPos.z) * 0.028));
          float fractureLine = smoothstep(0.08, 0.28, abs(terrNoise(vTerrPos.xz * 0.18 + vec2(h * 0.42)) - 0.5) * 2.0);
          vec3 cliffAlb = mix(coolMacro, coolFine, 0.58) * mix(0.82, 1.18, cliffVar) * strataBand;
          float cliffCavityAO = smoothstep(0.10, 0.40, fineLuma) * mix(0.62, 1.0, fractureLine);
          cliffAlb *= mix(0.48, 1.12, cliffCavityAO);

          vec3 grassAlb = triplanarColor(uGrassDiff, vTerrPos, blendW, 0.048);
          vec3 rawSand = triplanarColor(uSandDiff, vTerrPos, blendW, 0.085);
          vec3 tropSandAlb = clamp(rawSand * vec3(1.15, 1.12, 1.04) + vec3(0.46, 0.44, 0.39), 0.0, 0.96);
          vec3 sandAlb = mix(rawSand * vec3(1.18, 1.06, 0.90), tropSandAlb, uTropical);
          vec3 pebbleAlb = triplanarColor(uPebbleDiff, vTerrPos, blendW, 0.075);

          float geoVar = terrNoise(vTerrPos.xz * 0.00055 + vec2(4.2, -2.1));
          float ridgeVar = terrNoise(vTerrPos.xz * 0.0028 + vec2(-1.7, 5.3));
          float rockPaletteT = smoothstep(0.32, 0.72, geoVar * 0.65 + ridgeVar * 0.35);
          vec3 volcanicCliff = cliffAlb * vec3(0.86, 0.85, 0.84);
          vec3 ochreLimestone = cliffAlb * vec3(1.52, 1.24, 0.88) + vec3(0.09, 0.06, 0.02);
          cliffAlb = mix(cliffAlb, mix(volcanicCliff, ochreLimestone, rockPaletteT), uTropical);

          vec2 cliffNxy = triplanarNormalXY(uCliffNor, strataPos, blendW, 0.060) * 0.55 + triplanarNormalXY(uCliffNor, vTerrPos, blendW, 0.20) * 0.82;
          vec2 grassNxy = triplanarNormalXY(uGrassNor, vTerrPos, blendW, 0.048);
          vec2 sandNxy = triplanarNormalXY(uSandNor, vTerrPos, blendW, 0.085);
          vec2 pebbleNxy = triplanarNormalXY(uPebbleNor, vTerrPos, blendW, 0.075);

          vec3 lushTurf = mix(grassAlb * vec3(1.25, 1.65, 0.85), vec3(0.14, 0.22, 0.055), 0.34);
          vec3 goldTurf = mix(grassAlb * vec3(1.50, 1.48, 0.72), vec3(0.24, 0.23, 0.075), 0.38);
          vec3 highland = mix(lushTurf, goldTurf, smoothstep(0.32, 0.76, macroPatch * 0.7 + detailPatch * 0.3));
          highland = mix(highland, vec3(0.20, 0.11, 0.16), smoothstep(0.60, 0.86, macroPatch) * smoothstep(12.0, 48.0, h) * 0.52 * (1.0 - uTropical));

          // Dense multi-scale tropical forest canopy vs sun-baked arid scrub on exposed headlands & islets
          float canopyMacro = terrNoise(vTerrPos.xz * 0.024);
          float canopyMid = terrNoise(vTerrPos.xz * 0.095);
          float canopyLeaf = terrNoise(vTerrPos.xz * 0.28);
          vec3 tropDeepForest = mix(grassAlb * vec3(0.55, 1.25, 0.42), vec3(0.050, 0.160, 0.038), 0.55);
          vec3 tropVibrantBush = mix(grassAlb * vec3(0.82, 1.45, 0.52), vec3(0.105, 0.245, 0.052), 0.46);
          vec3 tropSunSlope = mix(grassAlb * vec3(1.05, 1.48, 0.58), vec3(0.160, 0.265, 0.068), 0.38);
          float canopyMix = clamp(canopyMacro * 0.50 + canopyMid * 0.32 + canopyLeaf * 0.18, 0.0, 1.0);
          vec3 tropHill = mix(tropDeepForest, tropVibrantBush, smoothstep(0.24, 0.68, canopyMix));
          tropHill = mix(tropHill, tropSunSlope, smoothstep(0.68, 0.92, canopyMid * 0.6 + canopyLeaf * 0.4) * 0.65);
          float aridMask = clamp(
            smoothstep(0.42, 0.80, geoVar * 0.55 + ridgeVar * 0.45) * smoothstep(0.07, 0.24, macroSlope) +
            smoothstep(0.18, 0.34, macroSlope) * 0.45,
            0.0,
            1.0
          );
          vec3 tropAridScrub = mix(vec3(0.24, 0.23, 0.11), vec3(0.32, 0.25, 0.14), canopyMid);
          tropHill = mix(tropHill, tropAridScrub, aridMask * 0.72);
          highland = mix(highland, tropHill, uTropical);

          vec3 dryShore = mix(sandAlb, pebbleAlb, smoothstep(0.32, 0.72, detailPatch) * 0.28 * (1.0 - uTropical * 0.78));
          vec3 wetShore = dryShore * mix(0.58, 0.78, uTropical);
          vec3 shoreCol = mix(wetShore, dryShore, smoothstep(-0.08, mix(2.0, 0.55, uTropical), h));
          vec2 shoreNxy = mix(sandNxy, pebbleNxy, 0.25);

          float beachMaskSharp = mix(beachDem, smoothstep(0.06, 0.30, beachDem), uTropical);
          float slopeShore = (1.0 - smoothstep(0.08, mix(0.22, 0.25, uTropical), macroSlope))
                           * (1.0 - smoothstep(mix(0.8, 2.4, uTropical), mix(4.2, 5.4, uTropical), h));
          float beachSlopeFade = 1.0 - smoothstep(0.14, mix(0.26, 0.30, uTropical), macroSlope);
          float sandyZone = clamp(
            max(
              beachMaskSharp * (1.0 - smoothstep(mix(2.5, 3.8, uTropical), mix(6.2, 7.2, uTropical), h)) * beachSlopeFade,
              slopeShore * mix(0.85, 0.95, uTropical)
            ),
            0.0,
            1.0
          );

          vec3 wetKelpBase = mix(cliffAlb * vec3(0.46, 0.54, 0.42), vec3(0.12, 0.16, 0.08), smoothstep(-0.35, 0.55, h) * (1.0 - smoothstep(0.8, 1.45, h)) * 0.55);
          vec3 terrAlb = mix(wetKelpBase, shoreCol, sandyZone);
          vec2 terrNxy = mix(cliffNxy, shoreNxy, sandyZone);
          float terrRough = mix(0.26, mix(0.24, mix(0.88, 0.92, uTropical), smoothstep(0.0, mix(1.8, 0.65, uTropical), h)), sandyZone);

          float vegH = smoothstep(mix(2.2, 2.4, uTropical), mix(5.8, 4.2, uTropical), h)
                     * (1.0 - smoothstep(mix(130.0, 360.0, uTropical), mix(195.0, 460.0, uTropical), h));
          float vegSlope = 1.0 - smoothstep(mix(0.18, 0.26, uTropical), mix(0.38, 0.56, uTropical), macroSlope);
          float tempSandSuppress = beachDem * smoothstep(5.5, 1.5, h) * beachSlopeFade;
          float tropSandSuppress = smoothstep(0.25, 0.62, sandyZone) * (1.0 - smoothstep(3.2, 4.6, h));
          float vegBlend = vegH * vegSlope * (1.0 - mix(tempSandSuppress, max(tempSandSuppress, tropSandSuppress), uTropical));
          terrAlb = mix(terrAlb, highland, clamp(vegBlend, 0.0, 1.0));
          terrNxy = mix(terrNxy, grassNxy * mix(1.0, 1.45, uTropical), clamp(vegBlend, 0.0, 1.0));
          terrRough = mix(terrRough, 0.90, clamp(vegBlend, 0.0, 1.0));

          float steepRock = smoothstep(mix(0.16, 0.16, uTropical), mix(0.34, 0.34, uTropical), macroSlope);
          float cliffMask = clamp(max(steepRock, cliffDem * 0.85 * (1.0 - sandyZone)) + smoothstep(135.0, 185.0, h) * 0.55 * (1.0 - uTropical * 0.88), 0.0, 1.0);
          cliffMask *= (1.0 - sandyZone * 0.85);
          terrAlb = mix(terrAlb, cliffAlb, cliffMask);
          terrNxy = mix(terrNxy, cliffNxy, cliffMask);
          terrRough = mix(terrRough, 0.86, cliffMask);

          // Glossy wet intertidal splash rock + pale salt/lichen crust just above spray zone (skip coral beaches on uTropical)
          float saltCrust = smoothstep(2.0, 3.0, h) * (1.0 - smoothstep(3.8, 6.0, h)) * cliffMask * (0.4 + 0.6 * detailPatch);
          terrAlb = mix(terrAlb, vec3(0.56, 0.55, 0.50), saltCrust * 0.32);
          float wetSplash = smoothstep(-0.65, -0.05, h) * (1.0 - smoothstep(0.05, 2.05, h)) * (1.0 - sandyZone * uTropical * 0.90);

          // Real satellite/aerial orthophoto draping (when enabled for the map):
          // Combines real-world geography/colors from uOrthoTex with dual-scale triplanar PBR micro-detail,
          // rock strata on steep cliffs (avoiding top-down ortho stretch), and coral sand grain on true beaches.
          if (uUseOrtho > 0.5) {
            // Negative LOD bias (-0.55) keeps the 8K satellite photo razor-sharp at grazing boat-eye angles
            vec3 orthoCol = texture2D(uOrthoTex, maskUv, -0.55).rgb;
            float camDist = length(cameraPosition - vTerrPos);
            float hdOrthoWeight = 0.0;

            // Local Z17 HD satellite tile clipmap (~1.13 m/px, 2048x2048 POT) around the boat/harbour,
            // fading seamlessly into the global 8K orthophoto with distance & haze.
            if (uUseHdOrtho > 0.5 && camDist < 1350.0 && h > -0.25) {
              vec2 hdUv = (vTerrPos.xz - uHdBounds.xy) * uHdBounds.zw;
              if (hdUv.x > 0.01 && hdUv.x < 0.99 && hdUv.y > 0.01 && hdUv.y < 0.99) {
                vec4 hdSample = texture2D(uHdOrthoTex, hdUv, -0.35);
                if (hdSample.a > 0.05) {
                  float edgeD = min(min(hdUv.x, 1.0 - hdUv.x), min(hdUv.y, 1.0 - hdUv.y));
                  float hdEdgeFade = smoothstep(0.01, 0.14, edgeD);
                  float hdDistFade = 1.0 - smoothstep(750.0, 1280.0, camDist);
                  // Match Caribbean albedo calibration of global 8K ortho in linear space (seamless color transition)
                  vec3 hdCal = pow(max(hdSample.rgb, vec3(0.0001)), vec3(0.94));
                  float hdLuma = dot(hdCal, vec3(0.299, 0.587, 0.114));
                  hdCal = clamp(mix(vec3(hdLuma), hdCal, 1.14), 0.0, 1.0);
                  // Guard against raw blue/turquoise sea-water bleed on low shoreline margins
                  float hdWaterBleed = smoothstep(0.03, 0.11, hdSample.b - hdSample.r) * (1.0 - smoothstep(2.0, 7.5, h));
                  hdOrthoWeight = hdSample.a * hdEdgeFade * hdDistFade * (1.0 - hdWaterBleed) * smoothstep(0.0, 0.85, h);
                  orthoCol = mix(orthoCol, hdCal, hdOrthoWeight);
                }
              }
            }

            // Soft triplanar weights (exp 1.8 instead of 4.0) eliminate vertical texture streaking on 20-38 deg slopes
            vec3 softW = pow(abs(baseN), vec3(1.8));
            softW /= max(softW.x + softW.y + softW.z, 0.001);

            // Distance-based PBR detail splatting (Flight Simulator technique):
            // Far away (>650m): crisp 8K satellite geography; Up close (<550m, e.g. anchored in Colombier):
            // full-resolution triplanar Poly Haven grass/foliage/rock color-matched to the real satellite hue!
            float closeFade = 1.0 - smoothstep(140.0, 680.0, camDist);
            float fineFade = 1.0 - smoothstep(420.0, 2200.0, camDist);
            float midFade = 1.0 - smoothstep(1400.0, 5200.0, camDist);

            vec3 closeGrassFine = triplanarColor(uGrassDiff, vTerrPos, softW, 0.20);
            vec3 closeGrassMid = triplanarColor(uGrassDiff, vTerrPos, softW, 0.062);
            vec3 closeCliffFine = triplanarColor(uCliffDiff, vTerrPos, softW, 0.22);
            vec2 closeGrassNor = triplanarNormalXY(uGrassNor, vTerrPos, softW, 0.20) * 0.72 + triplanarNormalXY(uGrassNor, vTerrPos, softW, 0.062) * 0.45;
            vec2 closeCliffNor = triplanarNormalXY(uCliffNor, vTerrPos, softW, 0.22) * 0.90 + triplanarNormalXY(uCliffNor, strataPos, softW, 0.065) * 0.55;

            float trueBeach = beachMaskSharp * (1.0 - smoothstep(2.8, 5.8, h)) * beachSlopeFade;
            float sandyShoreBlend = clamp(
              mix(trueBeach * 0.92, max(trueBeach * 1.15, sandyZone * 0.88), uTropical),
              0.0,
              1.0
            );
            float sheerStretch = smoothstep(0.075, 0.22, macroSlope) * (1.0 - sandyShoreBlend * 0.90);

            // Far/mid-range luminance detail modulation
            float grassFine = clamp(dot(closeGrassMid, vec3(0.299, 0.587, 0.114)) / 0.175, 0.70, 1.38);
            float cliffFine = clamp(dot(closeCliffFine, vec3(0.299, 0.587, 0.114)) / 0.185, 0.56, 1.46);
            float sandFine = clamp(dot(rawSand, vec3(0.299, 0.587, 0.114)) / 0.36, 0.84, 1.20);
            float fineMod = mix(grassFine, cliffFine, max(cliffMask, sheerStretch));
            fineMod = mix(fineMod, sandFine, sandyShoreBlend);
            float midGrain = mix(0.84, 1.20, clamp(canopyMid * 0.60 + canopyLeaf * 0.40, 0.0, 1.0));
            vec3 orthoDetailed = orthoCol * mix(1.0, fineMod, 0.62 * fineFade) * mix(1.0, midGrain, 0.42 * midFade * (1.0 - sandyShoreBlend * 0.85));

            // Close-range full PBR color-matched detail splat (eliminates close-up ortho blur completely!)
            // On temperate maps, preserve true brick/stone/quay hues in coastal towns while keeping lush grass splats on hills.
            vec3 pbrCloseVeg = closeGrassMid * 0.42 + closeGrassFine * 0.58;
            float pbrVegLuma = max(dot(pbrCloseVeg, vec3(0.299, 0.587, 0.114)), 0.04);
            vec3 pbrVegSplat = clamp(orthoCol * (pbrCloseVeg / max(pbrVegLuma, 0.08)) * clamp(pbrVegLuma / 0.175, 0.55, 1.50), 0.0, 1.0);
            vec3 pbrNeutralSplat = clamp(orthoCol * clamp(pbrVegLuma / 0.175, 0.72, 1.32), 0.0, 1.0);
            float isGreenVeg = smoothstep(-0.015, 0.055, orthoCol.g - max(orthoCol.r, orthoCol.b) * 0.88);
            vec3 closeSplat = mix(pbrNeutralSplat, pbrVegSplat, max(uTropical, isGreenVeg));
            // When crisp Z17 HD satellite tiles are active, keep them much cleaner (don't blur real roofs/roads/rocks with generic grass)
            float splatStrength = closeFade * mix(0.58, 0.78, max(uTropical, isGreenVeg)) * (1.0 - sandyShoreBlend * 0.92) * mix(1.0, 0.32, hdOrthoWeight);
            orthoDetailed = mix(orthoDetailed, closeSplat, splatStrength);

            // Steep coastal bluffs & cliffs (>22 deg): crisp triplanar rock tinted by local satellite hue
            float orthoLuma = max(dot(orthoCol, vec3(0.299, 0.587, 0.114)), 0.06);
            vec3 orthoHue = clamp(orthoCol / orthoLuma, 0.65, 1.38);
            vec3 tintedCliff = mix(cliffAlb, closeCliffFine * vec3(0.76, 0.74, 0.70), closeFade * 0.55) * mix(vec3(1.0), orthoHue, 0.45);
            float cliffReplace = clamp(sheerStretch * mix(0.68, 0.92, closeFade), 0.0, 0.94);
            orthoDetailed = mix(orthoDetailed, tintedCliff, cliffReplace);

            // Crisp micro-normals on close hills & steep bluffs
            terrNxy = mix(terrNxy, closeGrassNor * 1.35, closeFade * (1.0 - sheerStretch) * (1.0 - sandyShoreBlend));
            terrNxy = mix(terrNxy, closeCliffNor, sheerStretch * 0.88);

            // Bright Caribbean white coral sand beaches (tropical) & natural golden sand/shingle ONLY on true beaches (temperate)
            vec3 brightCoralBeach = mix(shoreCol, orthoDetailed * 0.28 + shoreCol * 0.74, 0.24);
            vec3 tempBeachCol = mix(orthoDetailed, shoreCol, 0.52);
            vec3 beachTarget = mix(tempBeachCol, brightCoralBeach, uTropical);
            orthoDetailed = mix(orthoDetailed, beachTarget, sandyShoreBlend * mix(0.72, 0.88, uTropical));
            orthoDetailed = mix(orthoDetailed, vec3(0.56, 0.55, 0.50), saltCrust * 0.24);

            // Lightweight procedural Simplex FBM close-up land micro-detail (zero extra textures / VRAM):
            // Subtle, anti-aliased organic foliage clumps, soft soil/rock variation & fine beach sand grain
            // tinted by the real satellite photo (no harsh ridges, no screen-space normal aliasing!)
            if (closeFade > 0.01 && h > -0.65) {
              const mat2 landRot = mat2(0.848, -0.530, 0.530, 0.848);
              vec2 lp = landRot * vTerrPos.xz;
              float nearGrainFade = 1.0 - smoothstep(35.0, 220.0, camDist);

              vec2 lWarp = vec2(
                terrSnoise(lp * 0.032 + vec2(4.1, -6.3)),
                terrSnoise(lp * 0.032 + vec2(-7.8, 2.9))
              ) - 0.5;
              vec2 lwp = lp + lWarp * 10.0;

              float landClump = terrSimplexFbm(lwp * 0.055);
              float landFine = terrSnoise(lp * 0.18 + lWarp * 1.8);
              float landGrain = terrSnoise(lp * 0.72);

              // Protect bright man-made roofs/walls/quays on temperate maps
              float orthoSat = max(orthoCol.r, max(orthoCol.g, orthoCol.b)) - min(orthoCol.r, min(orthoCol.g, orthoCol.b));
              float manMadeGuard = (1.0 - uTropical) * smoothstep(0.46, 0.72, orthoLuma) * smoothstep(0.10, 0.24, orthoSat) * (1.0 - smoothstep(0.06, 0.16, macroSlope));
              float naturalMask = (1.0 - manMadeGuard) * (1.0 - sandyShoreBlend * 0.90);

              // 1. Soft, natural organic turf / canopy / dry-earth tonal variation (zero bright white lines!)
              float clumpContrast = mix(0.84, 1.14, smoothstep(0.22, 0.80, landClump * 0.65 + landFine * 0.35));
              float grainContrast = mix(1.0, mix(0.92, 1.07, landGrain), nearGrainFade);
              vec3 clumpTint = mix(vec3(0.92, 0.96, 0.88), vec3(1.05, 1.02, 0.95), landFine);
              vec3 procLand = orthoDetailed * clumpContrast * grainContrast * mix(vec3(1.0), clumpTint, 0.22 * naturalMask);

              // 2. Subtle wet dark pebbles/stones right along non-beach shorelines (breaks up straight shore edge)
              float shoreRockBand = (1.0 - smoothstep(0.3, 2.2, h)) * (1.0 - sandyShoreBlend * 0.94);
              float tideStoneMask = smoothstep(0.46, 0.72, landFine * 0.65 + landGrain * 0.35) * shoreRockBand * naturalMask;
              vec3 tideStoneCol = orthoDetailed * mix(0.62, 0.95, landGrain);
              procLand = mix(procLand, tideStoneCol, tideStoneMask * 0.55);

              // 3. Fine isotropic sand grain on close-up beaches
              float beachGrain = mix(1.0, mix(0.94, 1.05, landGrain), nearGrainFade);
              procLand = mix(procLand, orthoDetailed * beachGrain, sandyShoreBlend);

              orthoDetailed = mix(orthoDetailed, procLand, closeFade * 0.78);

              // Gentle true world-space finite-difference normal (properly anti-aliased with distance, zero shimmer!)
              float nScale = 0.22;
              float eps = 0.06;
              float nC = terrSnoise(lwp * nScale);
              vec2 smoothLandN = vec2(
                terrSnoise(lwp * nScale + vec2(eps, 0.0)) - nC,
                terrSnoise(lwp * nScale + vec2(0.0, eps)) - nC
              ) / eps;
              terrNxy = mix(terrNxy, terrNxy * 0.78 + smoothLandN * mix(0.24, 0.08, sandyShoreBlend), nearGrainFade * (1.0 - manMadeGuard * 0.80));
            }

            terrAlb = mix(terrAlb, orthoDetailed, uUseOrtho);
            terrRough = mix(terrRough, mix(mix(0.90, 0.82, sheerStretch), mix(0.28, 0.92, smoothstep(0.0, 0.65, h)), sandyShoreBlend), uUseOrtho);
          }

          terrAlb *= mix(1.0, 0.54, wetSplash);
          terrRough = mix(terrRough, 0.18, wetSplash);

          // Unified procedural underwater seabed (h < 0) for ALL maps (tropical Caribbean & temperate Celtic/Solent):
          // 100% isotropic Simplex FBM (zero square grid / zero geometric alignments, lightweight single pass):
          // sand channels, pebbles/rubble aprons, organic seagrass/kelp beds & natural coral/rock outcrops
          float submergedT = smoothstep(0.18, -0.52, h);
          if (submergedT > 0.005) {
            vec2 bedPos = vTerrPos.xz + uSeabedSeed;
            float bedCamDist = length(cameraPosition - vTerrPos);
            float reefRockSlope = smoothstep(0.14, 0.36, macroSlope);

            // Rotate base coordinates by an irrational angle so nothing aligns with world X/Z axes
            const mat2 bedRot = mat2(0.848, -0.530, 0.530, 0.848);
            vec2 bp = bedRot * bedPos;

            // 1. Two-stage isotropic domain warping for sweeping, natural organic seaweed/seagrass beds & sandy channels
            vec2 warp1 = vec2(
              terrSimplexFbm(bp * 0.013 + vec2(3.7, -8.2)),
              terrSimplexFbm(bp * 0.013 + vec2(-11.4, 5.9))
            ) - 0.5;
            vec2 warpedPos = bp + warp1 * 32.0;
            vec2 warp2 = vec2(
              terrSimplexFbm(warpedPos * 0.036 + vec2(-5.3, 9.1)),
              terrSimplexFbm(warpedPos * 0.036 + vec2(12.6, -4.4))
            ) - 0.5;
            vec2 detailPos = warpedPos + warp2 * 9.5;

            float macroHabitat = terrSimplexFbm(warpedPos * 0.012);
            float midHabitat = terrSimplexFbm(detailPos * 0.038 + vec2(9.2, -3.4));
            float fineMottle = terrSimplexFbm(bp * 0.16 + warp2 * 2.2);
            float microGrain = terrSnoise(bp * 0.85) * 0.60 + terrSnoise(bp * 2.15 + vec2(4.7, -3.1)) * 0.40;

            // 2. Coastal sand (bright Caribbean coral sand vs temperate Atlantic golden-ochre wet sand) + localized meandering ripples
            float rippleFade = 1.0 - smoothstep(28.0, 125.0, bedCamDist);
            vec2 ripWarp = vec2(
              terrSnoise(bp * 0.065 + vec2(1.4, -2.8)),
              terrSnoise(bp * 0.065 + vec2(-5.2, 3.6))
            ) - 0.5;
            vec2 ripP = bp + ripWarp * 7.5;
            float ripLocalPatch = smoothstep(0.32, 0.72, terrSnoise(bp * 0.042 + vec2(6.1, 2.3)));
            float ripPhase = dot(ripP, vec2(0.82, 0.57)) * 7.2 + terrSnoise(bp * 0.28) * 3.6;
            float ripWave = 0.5 + 0.5 * sin(ripPhase);
            vec2 ripGrad = vec2(0.82, 0.57) * cos(ripPhase) * 0.22 * rippleFade * ripLocalPatch;

            float sandTone = smoothstep(0.22, 0.78, macroHabitat * 0.50 + fineMottle * 0.50);
            vec3 brightSand = mix(vec3(0.46, 0.42, 0.31), vec3(0.92, 0.89, 0.80), uTropical) * mix(0.93, 1.05, microGrain);
            vec3 warmSand = mix(vec3(0.32, 0.29, 0.22), vec3(0.81, 0.77, 0.67), uTropical) * mix(0.91, 1.06, microGrain);
            vec3 bedCol = mix(warmSand, brightSand, sandTone);
            bedCol *= mix(1.0, mix(0.95, 1.04, ripWave), rippleFade * ripLocalPatch);

            // 3. Mottled pebbles / shingle (temperate) or coral rubble apron (tropical)
            float habitatField = macroHabitat * 0.56 + midHabitat * 0.44;
            float depthAllow = smoothstep(mix(-0.08, -0.18, uTropical), mix(-0.65, -0.85, uTropical), h)
                             * (1.0 - smoothstep(mix(-8.5, -10.5, uTropical), mix(-13.5, -16.5, uTropical), h));
            float rubbleField = clamp(habitatField + (fineMottle - 0.5) * 0.40 + (microGrain - 0.5) * 0.14, 0.0, 1.0);
            float rubbleMask = smoothstep(mix(0.34, 0.41, uTropical), mix(0.54, 0.58, uTropical), rubbleField) * depthAllow;
            vec3 rubbleDark = mix(vec3(0.21, 0.22, 0.20), vec3(0.47, 0.46, 0.37), uTropical);
            vec3 rubbleLight = mix(vec3(0.40, 0.37, 0.31), vec3(0.71, 0.68, 0.58), uTropical);
            vec3 rubbleCol = mix(rubbleDark, rubbleLight, microGrain) * mix(0.82, 1.18, fineMottle);
            bedCol = mix(bedCol, rubbleCol, rubbleMask * mix(0.46, 0.76, fineMottle));

            // 4. Sweeping organic ragged kelp/wrack (temperate) or seagrass/turf-algae beds (tropical)
            float grassField = habitatField + (fineMottle - 0.5) * 0.34 + (microGrain - 0.5) * 0.18;
            float seagrassMask = smoothstep(mix(0.47, 0.49, uTropical), mix(0.59, 0.60, uTropical), grassField) * depthAllow;
            vec3 deepWeed = mix(vec3(0.026, 0.044, 0.018), vec3(0.032, 0.064, 0.022), uTropical) * mix(0.75, 1.25, microGrain);
            vec3 oliveWeed = mix(vec3(0.072, 0.096, 0.030), vec3(0.110, 0.168, 0.050), uTropical) * mix(0.75, 1.25, microGrain);
            vec3 amberKelp = mix(vec3(0.108, 0.072, 0.022), vec3(0.135, 0.120, 0.046), uTropical) * mix(0.78, 1.22, microGrain);
            vec3 weedCol = mix(oliveWeed, deepWeed, smoothstep(0.53, 0.75, grassField));
            weedCol = mix(weedCol, amberKelp, smoothstep(0.44, 0.76, fineMottle) * mix(0.52, 0.44, uTropical));
            bedCol = mix(bedCol, weedCol, seagrassMask * mix(0.86, 0.92, uTropical));

            // 5. Pure Simplex-FBM organic submerged stones/boulders (temperate) or coral heads (tropical)
            float reefCluster = smoothstep(mix(0.40, 0.46, uTropical), mix(0.72, 0.76, uTropical), terrSimplexFbm(warpedPos * 0.018 + vec2(-14.2, 9.7)));
            float rockHeight = terrSimplexFbm(detailPos * 0.14 + vec2(21.3, -17.5)) * 0.62
                             + terrSnoise(bp * 0.36 + warp2 * 3.0) * 0.38;
            float rockSignal = rockHeight * (0.58 + 0.42 * reefCluster);
            float rockMask = smoothstep(mix(0.60, 0.64, uTropical), mix(0.70, 0.73, uTropical), rockSignal) * depthAllow;
            float rockAo = smoothstep(mix(0.52, 0.56, uTropical), mix(0.62, 0.66, uTropical), rockSignal) * (1.0 - rockMask) * depthAllow;

            // Subtle dark ambient occlusion around submerged stones & coral heads
            bedCol *= mix(1.0, 0.66, rockAo * 0.62);
            vec3 stoneDark = mix(vec3(0.10, 0.11, 0.115), vec3(0.14, 0.13, 0.085), uTropical);
            vec3 stoneLight = mix(vec3(0.24, 0.23, 0.205), vec3(0.32, 0.28, 0.19), uTropical);
            vec3 rockCol = mix(stoneDark, stoneLight, microGrain) * mix(0.78, 1.22, fineMottle);
            bedCol = mix(bedCol, rockCol, rockMask * 0.92);

            // Steep rocky underwater shelves
            bedCol = mix(bedCol, cliffAlb * mix(vec3(0.74, 0.76, 0.74), vec3(0.82, 0.78, 0.68), uTropical), reefRockSlope * 0.80);

            // Purely isotropic procedural normal relief (zero square-grid triplanar artifacts!)
            vec2 grainN = vec2(
              terrSnoise(bp * 1.10 + vec2(3.1, 0.0)) - terrSnoise(bp * 1.10 - vec2(3.1, 0.0)),
              terrSnoise(bp * 1.10 + vec2(0.0, 3.1)) - terrSnoise(bp * 1.10 - vec2(0.0, 3.1))
            );
            vec2 rockN = vec2(dFdx(rockSignal), dFdy(rockSignal)) * 22.0;
            vec2 bedNxy = grainN * 0.35 + ripGrad * (1.0 - seagrassMask * 0.85) * (1.0 - rockMask);
            bedNxy = mix(bedNxy, grainN * 0.90, rubbleMask * 0.68);
            bedNxy = mix(bedNxy, grainN * 1.15, seagrassMask * 0.85);
            bedNxy = mix(bedNxy, clamp(rockN, vec2(-1.2), vec2(1.2)) + grainN * 0.9, clamp(max(rockMask, reefRockSlope), 0.0, 1.0));
            float bedRough = mix(mix(0.86, 0.94, seagrassMask), 0.72, max(rockMask, reefRockSlope));

            terrAlb = mix(terrAlb, bedCol, submergedT);
            terrNxy = mix(terrNxy, bedNxy, submergedT * 0.94);
            terrRough = mix(terrRough, bedRough, submergedT);
          }

          diffuseColor.rgb = terrAlb;
          `
        )
        .replace(
          '#include <roughnessmap_fragment>',
          /* glsl */ `
          #include <roughnessmap_fragment>
          roughnessFactor = clamp(terrRough, 0.18, 0.96);
          `
        )
        .replace(
          '#include <normal_fragment_maps>',
          /* glsl */ `
          #include <normal_fragment_maps>
          float terrBumpStr = mix(mix(0.32, mix(0.62, 1.05, uUseOrtho), clamp(vegBlend * uTropical, 0.0, 1.0)), mix(1.05, 1.38, uTropical), max(cliffMask, smoothstep(0.11, 0.28, macroSlope) * uUseOrtho));
          terrBumpStr = mix(terrBumpStr, mix(0.80, 0.92, uTropical), submergedT);
          float verticalRelief = (1.0 - abs(baseN.y)) * 0.48 * cliffMask * (terrNxy.x + terrNxy.y);
          vec3 worldBump = vec3(terrNxy.x * terrBumpStr, verticalRelief, terrNxy.y * terrBumpStr);
          normal = normalize(normal + (viewMatrix * vec4(worldBump, 0.0)).xyz);
          `
        );
    };

    const mesh = new THREE.Mesh(geom, material);
    mesh.receiveShadow = true;
    return { mesh, material };
  }

  private isClearZone(mapId: MapId, x: number, z: number): boolean {
    if (mapId === 'kerrera') {
      // Firth of Clyde towns, harbours & lighthouse clearings (keeps streamed pines off piers & roofs)
      const clydeClear: [number, number, number][] = [
        [CLYDE_LANDMARKS.littleCumbraeLight.x, CLYDE_LANDMARKS.littleCumbraeLight.z, 130],
        [CLYDE_LANDMARKS.towardPointLight.x, CLYDE_LANDMARKS.towardPointLight.z, 130],
        [CLYDE_LANDMARKS.fairlieFife.x, CLYDE_LANDMARKS.fairlieFife.z, 340],
        [CLYDE_LANDMARKS.largsHaven.x, CLYDE_LANDMARKS.largsHaven.z, 380],
        [16750, 2560, 520],    // Largs town seafront
        [13040, 7180, 380],    // Millport (Great Cumbrae)
        [5160, -2450, 520],    // Rothesay town & harbour
        [3300, -5350, 320],    // Port Bannatyne
        [-17600, -5450, 340],  // Tarbert (East Loch Tarbert)
        [-5480, -10250, 280],  // Tighnabruaich
        [-9750, 12250, 280],   // Lochranza village & castle
      ];
      for (const [cx, cz, rad] of clydeClear) {
        if (Math.hypot(x - cx, z - cz) < rad) return true;
      }
      return false;
    }
    if (mapId === 'stbarth') {
      // Runway & town clearings across St. Barth & St. Martin
      if (x > 12770 && x < 13500 && z > 9945 && z < 10115) return true; // TFFJ Gustaf III runway + terminal
      if (x > -16000 && x < -13740 && z > -5340 && z < -4840) return true; // TNCM Princess Juliana runway
      if (x > -8990 && x < -7790 && z > -11960 && z < -11400) return true; // TFFG Grand-Case runway
      const caribClear = [
        [12550, 10890, 210],   // Gustavia core & quays
        [12433, 10393, 60],    // Fort Gustav Lighthouse
        [12808, 11082, 48],    // Fort Karl
        [-12300, -8260, 175],  // Marigot town & Fort Louis
        [-8840, -11720, 140],  // Grand-Case beachfront
        [-8230, -3060, 210],   // Philipsburg Front Street
        [-9708, -2180, 70],    // Fort Amsterdam
      ];
      for (const [cx, cz, rad] of caribClear) {
        if (Math.hypot(x - cx, z - cz) < rad) return true;
      }
      return false;
    }
    if (mapId === 'solent') {
      const solentClear: [number, number, number][] = [
        [SOLENT_LANDMARKS.cowesRys.x, SOLENT_LANDMARKS.cowesRys.z, 210],
        [SOLENT_LANDMARKS.spinnakerTower.x, SOLENT_LANDMARKS.spinnakerTower.z, 175],
        [SOLENT_LANDMARKS.southseaCastle.x, SOLENT_LANDMARKS.southseaCastle.z, 95],
        [SOLENT_LANDMARKS.spitbankFort.x, SOLENT_LANDMARKS.spitbankFort.z, 95],
        [SOLENT_LANDMARKS.nomanslandFort.x, SOLENT_LANDMARKS.nomanslandFort.z, 110],
        [SOLENT_LANDMARKS.horseSandFort.x, SOLENT_LANDMARKS.horseSandFort.z, 105],
        [2310, 2990, 240], // Ryde Pier corridor
      ];
      for (const [cx, cz, rad] of solentClear) {
        if (Math.hypot(x - cx, z - cz) < rad) return true;
      }
      return false;
    }
    const harborClearZones = [
      [FASTNET_ROCK_POS.x, FASTNET_ROCK_POS.z, 190], // Fastnet Rock & Little Fastnet reef
      [7114, -610, 145],                            // Cape Clear North Harbour pier & cottages
      [14814, -3827, 90],                           // Baltimore Beacon
      [15650, -4880, 185],                          // Baltimore Harbour, Square, Marina & Dún na Séad Castle
      [14190, -3955, 65],                           // Sherkin Abbey & pier
      [14295, -3650, 55],                           // Barrack Point Lighthouse (Sherkin)
      [-8214, -3425, 195],                          // Crookhaven pier & cottages
      [-14955, -1357, 130],                         // Mizen Head signal station & bridge
    ];
    for (const [cx, cz, rad] of harborClearZones) {
      if (Math.hypot(x - cx, z - cz) < rad) return true;
    }
    return false;
  }

  private placeFastnetSurfAndRocks(rockVariants: MeshPartTemplate[][]): SurfSite[] {
    const rockMats: THREE.Matrix4[][] = rockVariants.map(() => []);
    const surfSites: SurfSite[] = [];
    const dummy = new THREE.Object3D();
    let seed = 7741;
    const rand = () => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };

    // Dramatic exposed Atlantic breaking spray plumes hugging Fastnet Rock & Little Fastnet
    const fastnetSurfAngles = [0.2, 0.9, 1.65, 2.35, 3.05, 3.75, 4.45, 5.15, 5.75];
    for (let i = 0; i < fastnetSurfAngles.length; i++) {
      const a = fastnetSurfAngles[i];
      const rx = 30 + (i % 3) * 6;
      const rz = 22 + (i % 2) * 6;
      surfSites.push({
        x: FASTNET_ROCK_POS.x + Math.cos(a) * rx - (i === 4 || i === 5 ? 18 : 0),
        z: FASTNET_ROCK_POS.z + Math.sin(a) * rz + (i === 4 || i === 5 ? 12 : 0),
        radius: 6.5 + (i % 3) * 1.5,
        exposure: 1.0,
      });
    }

    // Coastal West Cork & Cape Clear rocky skerry outcrops + surf sites
    const TARGET_CLUSTERS = 145;
    let placedClusters = 0;
    for (let i = 0; i < 95000 && placedClusters < TARGET_CLUSTERS; i++) {
      const x = -16500 + rand() * 33000;
      const z = -9500 + rand() * 14500;
      if (this.isClearZone('fastnet', x, z)) continue;

      const h = getTerrainHeight(x, z);
      const beach = getBeachMask(x, z);
      if (h < -2.6 || h > 4.8 || beach > 0.20) continue;

      const gx = getTerrainHeight(x + 12, z) - getTerrainHeight(x - 12, z);
      const gz = getTerrainHeight(x, z + 12) - getTerrainHeight(x, z - 12);
      const slope = Math.hypot(gx, gz) / 24.0;
      if (slope < 0.14 && h > -0.4) continue;

      const clusterSize = 2 + Math.floor(rand() * 2);
      for (let k = 0; k < clusterSize; k++) {
        const ox = x + (k === 0 ? 0 : (rand() - 0.5) * 18.0);
        const oz = z + (k === 0 ? 0 : (rand() - 0.5) * 18.0);
        const oh = getTerrainHeight(ox, oz);
        if (oh < -3.0 || oh > 5.5) continue;

        const vIdx = Math.floor(rand() * rockVariants.length);
        const scale = (k === 0 ? 1.1 : 0.65 + rand() * 0.55) * (0.95 + rand() * 0.65);
        dummy.position.set(ox, oh - 0.5 * scale, oz);
        dummy.rotation.set((rand() - 0.5) * 0.22, rand() * Math.PI * 2, (rand() - 0.5) * 0.22);
        dummy.scale.set(scale, scale * (0.95 + rand() * 0.55), scale);
        dummy.updateMatrix();
        rockMats[vIdx].push(dummy.matrix.clone());
      }

      const exposure = getShelterFactor(x, z);
      if (exposure > 0.42 && h < 1.8 && surfSites.length < 48) {
        surfSites.push({ x, z, radius: 9.0 + rand() * 4.5, exposure });
      }
      placedClusters++;
    }

    for (let v = 0; v < rockVariants.length; v++) {
      const matrices = rockMats[v];
      if (matrices.length === 0) continue;
      for (const tpl of rockVariants[v]) {
        const inst = new THREE.InstancedMesh(tpl.geometry, tpl.material, matrices.length);
        for (let i = 0; i < matrices.length; i++) {
          inst.setMatrixAt(i, matrices[i]);
        }
        inst.instanceMatrix.needsUpdate = true;
        inst.castShadow = true;
        inst.receiveShadow = true;
        this.worldGroup.add(inst);
      }
    }

    return surfSites;
  }

  private placeSolentSurfAndRocks(rockVariants: MeshPartTemplate[][]): SurfSite[] {
    const rockMats: THREE.Matrix4[][] = rockVariants.map(() => []);
    const surfSites: SurfSite[] = [];
    const dummy = new THREE.Object3D();
    let seed = 4199;
    const rand = () => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };

    // Subtle sea wash around Spitbank, No Man's Land & Horse Sand Sea Forts
    const forts = [
      { pos: SOLENT_LANDMARKS.spitbankFort, rad: 31 },
      { pos: SOLENT_LANDMARKS.nomanslandFort, rad: 38 },
      { pos: SOLENT_LANDMARKS.horseSandFort, rad: 36 },
    ];
    for (const f of forts) {
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2;
        surfSites.push({
          x: f.pos.x + Math.cos(a) * f.rad,
          z: f.pos.z + Math.sin(a) * f.rad,
          radius: 9.5,
          exposure: 0.72,
        });
      }
    }

    // Coastal Solent shore pebbles/rocks and gentle wave surf
    const TARGET_CLUSTERS = 110;
    let placed = 0;
    for (let i = 0; i < 75000 && placed < TARGET_CLUSTERS; i++) {
      const x = -9400 + rand() * 18800;
      const z = -6400 + rand() * 12800;
      if (this.isClearZone('solent', x, z)) continue;

      const h = getTerrainHeight(x, z);
      const beach = getBeachMask(x, z);
      if (h < -2.2 || h > 4.2 || beach > 0.25) continue;

      const hE = getTerrainHeight(x + 9, z);
      const hW = getTerrainHeight(x - 9, z);
      const hS = getTerrainHeight(x, z + 9);
      const hN = getTerrainHeight(x, z - 9);
      const low = Math.min(hE, hW, hS, hN);
      const high = Math.max(hE, hW, hS, hN);
      if (low > -0.45 || high < 0.35) continue;

      placed++;
      if (placed % 2 === 0 && h < 0.8) {
        surfSites.push({ x, z, radius: 10 + rand() * 6, exposure: 0.65 });
      }
      const n = 2 + Math.floor(rand() * 3);
      for (let k = 0; k < n; k++) {
        const rx = x + (rand() - 0.5) * 14;
        const rz = z + (rand() - 0.5) * 14;
        const rh = getTerrainHeight(rx, rz);
        if (rh < -2.0 || rh > 6.5) continue;
        const vIdx = Math.floor(rand() * rockVariants.length);
        const s = 0.6 + rand() * 0.9;
        dummy.position.set(rx, Math.max(-1.6, rh) - 0.45 * s, rz);
        dummy.rotation.set((rand() - 0.5) * 0.25, rand() * Math.PI * 2, (rand() - 0.5) * 0.25);
        dummy.scale.set(s * (0.9 + rand() * 0.4), s * (0.45 + rand() * 0.35), s * (0.9 + rand() * 0.4));
        dummy.updateMatrix();
        rockMats[vIdx].push(dummy.matrix.clone());
      }
    }

    for (let v = 0; v < rockVariants.length; v++) {
      const matrices = rockMats[v];
      if (!matrices.length) continue;
      for (const tpl of rockVariants[v]) {
        const inst = new THREE.InstancedMesh(tpl.geometry, tpl.material, matrices.length);
        for (let i = 0; i < matrices.length; i++) {
          inst.setMatrixAt(i, matrices[i]);
        }
        inst.instanceMatrix.needsUpdate = true;
        inst.castShadow = true;
        inst.receiveShadow = true;
        this.worldGroup.add(inst);
      }
    }

    return surfSites;
  }

  private placeClydeSurfAndRocks(rockVariants: MeshPartTemplate[][]): SurfSite[] {
    const rockMats: THREE.Matrix4[][] = rockVariants.map(() => []);
    const surfSites: SurfSite[] = [];
    const dummy = new THREE.Object3D();
    let seed = 8831;
    const rand = () => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };

    // Exposed Firth of Clyde headlands with coastal surf
    const headlands: Array<[number, number, number, number]> = [
      [CLYDE_LANDMARKS.littleCumbraeLight.x - 140, CLYDE_LANDMARKS.littleCumbraeLight.z, 130, 0.85],
      [5879, 10132, 160, 0.82],   // Garroch Head (South Bute)
      [-9800, 11400, 180, 0.80],  // North Arran / Lochranza headland
      [CLYDE_LANDMARKS.towardPointLight.x + 120, CLYDE_LANDMARKS.towardPointLight.z + 120, 110, 0.72],
    ];
    for (const [hx, hz, rad, exp] of headlands) {
      for (let i = 0; i < 4; i++) {
        const a = (i / 4) * Math.PI * 2 + 0.4;
        surfSites.push({
          x: hx + Math.cos(a) * rad,
          z: hz + Math.sin(a) * rad,
          radius: 11,
          exposure: exp,
        });
      }
    }

    const TARGET_CLUSTERS = 180;
    let placed = 0;
    for (let i = 0; i < 110000 && placed < TARGET_CLUSTERS; i++) {
      const x = -19600 + rand() * 39200;
      const z = -19600 + rand() * 39200;
      if (this.isClearZone('kerrera', x, z)) continue;

      const h = getTerrainHeight(x, z);
      const beach = getBeachMask(x, z);
      if (h < -2.2 || h > 5.2 || beach > 0.22) continue;

      const hE = getTerrainHeight(x + 14, z);
      const hW = getTerrainHeight(x - 14, z);
      const hS = getTerrainHeight(x, z + 14);
      const hN = getTerrainHeight(x, z - 14);
      if (Math.min(hE, hW, hS, hN) > -0.5 || Math.max(hE, hW, hS, hN) < 0.45) continue;

      placed++;
      if (placed % 3 === 0 && h < 0.9) {
        surfSites.push({ x, z, radius: 10 + rand() * 6, exposure: 0.68 });
      }
      const n = 2 + Math.floor(rand() * 3);
      for (let k = 0; k < n; k++) {
        const rx = x + (rand() - 0.5) * 16;
        const rz = z + (rand() - 0.5) * 16;
        const rh = getTerrainHeight(rx, rz);
        if (rh < -2.2 || rh > 7.5) continue;
        const vIdx = Math.floor(rand() * rockVariants.length);
        const s = 0.7 + rand() * 1.1;
        dummy.position.set(rx, Math.max(-1.6, rh) - 0.45 * s, rz);
        dummy.rotation.set((rand() - 0.5) * 0.25, rand() * Math.PI * 2, (rand() - 0.5) * 0.25);
        dummy.scale.set(s * (0.9 + rand() * 0.45), s * (0.55 + rand() * 0.4), s * (0.9 + rand() * 0.45));
        dummy.updateMatrix();
        rockMats[vIdx].push(dummy.matrix.clone());
      }
    }

    for (let v = 0; v < rockVariants.length; v++) {
      const matrices = rockMats[v];
      if (!matrices.length) continue;
      for (const tpl of rockVariants[v]) {
        const inst = new THREE.InstancedMesh(tpl.geometry, tpl.material, matrices.length);
        for (let i = 0; i < matrices.length; i++) {
          inst.setMatrixAt(i, matrices[i]);
        }
        inst.instanceMatrix.needsUpdate = true;
        inst.castShadow = true;
        inst.receiveShadow = true;
        this.worldGroup.add(inst);
      }
    }

    return surfSites;
  }

  private createFloraStreamer(
    mapId: MapId,
    worldHalfSize: number,
    sharedAssets: SharedWorldAssets,
    tropicalAssets: TropicalWorldAssets | null
  ): FloraStreamer {
    const isTropical = mapId === 'stbarth' && tropicalAssets !== null;
    if (!this.heatherTex) this.heatherTex = createCoastalHeatherTexture();
    const bushGeom = this.createCrossedCardGeometry(2.1, 1.35);
    const bushMat = new THREE.MeshStandardMaterial({
      map: this.heatherTex,
      alphaTest: 0.40,
      side: THREE.DoubleSide,
      roughness: 0.88,
      color: 0xffffff,
    });
    const bushFadeStart = isTropical ? 580 : 620;
    const bushFadeEnd = isTropical ? 820 : 880;
    this.patchFoliageMaterial(bushMat, 1.4, 0.24, true, bushFadeStart, bushFadeEnd);
    const bushParts = [{ geometry: bushGeom, material: bushMat }];

    const layers: StreamLayerSpec[] = isTropical
      ? [
          {
            id: 'grove',
            parts: tropicalAssets.groveParts,
            targetGroup: this.denseBushGroup,
            maxCount: 5400,
            radius: 2600,
            shadowCaster: false,
          },
          {
            id: 'coconut',
            parts: tropicalAssets.coconutParts,
            targetGroup: this.aboveWaterGroup,
            maxCount: 2400,
            radius: 2200,
            shadowCaster: true,
          },
          {
            id: 'tropical',
            parts: tropicalAssets.tropicalParts,
            targetGroup: this.aboveWaterGroup,
            maxCount: 2500,
            radius: 2100,
            shadowCaster: true,
          },
          {
            id: 'royal',
            parts: tropicalAssets.royalParts,
            targetGroup: this.aboveWaterGroup,
            maxCount: 750,
            radius: 1900,
            shadowCaster: true,
          },
          {
            id: 'flamboyant',
            parts: tropicalAssets.flamboyantParts,
            targetGroup: this.aboveWaterGroup,
            maxCount: 280,
            radius: 1900,
            shadowCaster: true,
          },
          {
            id: 'bush',
            parts: bushParts,
            targetGroup: this.denseBushGroup,
            maxCount: 2800,
            radius: 820,
            shadowCaster: false,
          },
        ]
      : [
          {
            id: 'spruce',
            parts: sharedAssets.spruceParts,
            targetGroup: this.aboveWaterGroup,
            maxCount: 2200,
            radius: 2400,
            shadowCaster: true,
          },
          {
            id: 'pine',
            parts: sharedAssets.pineParts,
            targetGroup: this.aboveWaterGroup,
            maxCount: 1400,
            radius: 2400,
            shadowCaster: true,
          },
          {
            id: 'birch',
            parts: sharedAssets.birchParts,
            targetGroup: this.aboveWaterGroup,
            maxCount: 2400,
            radius: 2300,
            shadowCaster: true,
          },
          {
            id: 'bush',
            parts: bushParts,
            targetGroup: this.denseBushGroup,
            maxCount: 2800,
            radius: 880,
            shadowCaster: false,
          },
        ];

    return new FloraStreamer(
      mapId,
      worldHalfSize,
      (x, z) => this.isClearZone(mapId, x, z),
      layers,
      this.lastQuality
    );
  }

  private buildCreoleHillsideVillas(): void {
    // Clusters matching white-walled, red-roofed Caribbean hillside cottages seen around Saint-Jean, Gustavia & St. Martin
    const clusters: Array<[number, number, number]> = [
      [13680, 10280, 520],  // Baie de Saint-Jean hillside
      [14280, 10380, 420],  // Saint-Jean east / Eden Rock slopes
      [12850, 10360, 380],  // Saint-Jean west / Col de la Tourmente
      [12550, 10960, 420],  // Gustavia hillsides
      [11920, 9760, 360],   // Public & Corossol
      [11480, 8680, 380],   // Flamands slopes
      [15580, 9950, 460],   // Lorient
      [17050, 9820, 420],   // Grand Cul-de-Sac
      [-12100, -8180, 520], // Marigot hills
      [-8850, -11450, 460], // Grand-Case
      [-5750, -10100, 520], // Orient Bay slopes
      [-7450, -12850, 340], // Anse Marcel
      [-8250, -3200, 560],  // Philipsburg hillsides
    ];

    const TARGET_VILLAS = 380;
    const placedPos: Array<[number, number]> = [];
    const mats: THREE.Matrix4[] = [];
    const wallCols: THREE.Color[] = [];
    const roofCols: THREE.Color[] = [];
    const dummy = new THREE.Object3D();

    let seed = 6491;
    const rand = () => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };

    for (let i = 0; i < 45000 && mats.length < TARGET_VILLAS; i++) {
      const c = clusters[Math.floor(rand() * clusters.length)];
      const ang = rand() * Math.PI * 2;
      const rad = Math.sqrt(rand()) * c[2];
      const x = c[0] + Math.cos(ang) * rad;
      const z = c[1] + Math.sin(ang) * rad;
      if (this.isClearZone('stbarth', x, z)) continue;

      const h = getTerrainHeight(x, z);
      if (h < 4.2 || h > 88.0) continue;
      if (getBeachMask(x, z) > 0.14) continue;

      const hx = getTerrainHeight(x + 5, z);
      const hz = getTerrainHeight(x, z + 5);
      const gx = hx - h;
      const gz = hz - h;
      const slope = Math.hypot(gx, gz) / 5.0;
      if (slope > 0.36) continue;

      let tooClose = false;
      for (let p = 0; p < placedPos.length; p++) {
        if (Math.hypot(x - placedPos[p][0], z - placedPos[p][1]) < 22) {
          tooClose = true;
          break;
        }
      }
      if (tooClose) continue;
      placedPos.push([x, z]);

      const yaw = slope > 0.04 ? Math.atan2(-gx, -gz) + (rand() - 0.5) * 0.5 : rand() * Math.PI * 2;
      const sc = 0.78 + rand() * 0.52;
      dummy.position.set(x, h - 0.18, z);
      dummy.rotation.set(0, yaw, 0);
      dummy.scale.set(sc * (0.92 + rand() * 0.24), sc * (0.88 + rand() * 0.24), sc * (0.90 + rand() * 0.24));
      dummy.updateMatrix();
      mats.push(dummy.matrix.clone());

      wallCols.push(new THREE.Color().setHSL(0.10 + (rand() - 0.5) * 0.03, 0.06 + rand() * 0.08, 0.88 + rand() * 0.10));

      const rRoll = rand();
      if (rRoll < 0.76) {
        // Signature St. Barth terracotta / crimson tin roof
        roofCols.push(new THREE.Color().setHSL(0.015 + (rand() - 0.5) * 0.025, 0.68 + rand() * 0.18, 0.42 + rand() * 0.12));
      } else if (rRoll < 0.90) {
        // Warm rust-coral roof
        roofCols.push(new THREE.Color().setHSL(0.045 + (rand() - 0.5) * 0.02, 0.58 + rand() * 0.16, 0.48 + rand() * 0.10));
      } else {
        // Traditional Caribbean sage-green / slate roof
        roofCols.push(new THREE.Color().setHSL(0.36 + (rand() - 0.5) * 0.06, 0.26 + rand() * 0.14, 0.34 + rand() * 0.12));
      }
    }

    if (mats.length === 0) return;

    const wallGeom = new THREE.BoxGeometry(10.5, 4.6, 7.6);
    wallGeom.translate(0, 1.4, 0);
    const wallMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85, metalness: 0.02 });
    const wallMesh = new THREE.InstancedMesh(wallGeom, wallMat, mats.length);

    const roofGeom = new THREE.ConeGeometry(8.0, 2.75, 4);
    roofGeom.rotateY(Math.PI / 4);
    roofGeom.scale(1.22, 1.0, 0.90);
    roofGeom.translate(0, 4.95, 0);
    const roofMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.52, metalness: 0.16 });
    const roofMesh = new THREE.InstancedMesh(roofGeom, roofMat, mats.length);

    for (let i = 0; i < mats.length; i++) {
      wallMesh.setMatrixAt(i, mats[i]);
      wallMesh.setColorAt(i, wallCols[i]);
      roofMesh.setMatrixAt(i, mats[i]);
      roofMesh.setColorAt(i, roofCols[i]);
    }
    wallMesh.instanceMatrix.needsUpdate = true;
    roofMesh.instanceMatrix.needsUpdate = true;
    if (wallMesh.instanceColor) wallMesh.instanceColor.needsUpdate = true;
    if (roofMesh.instanceColor) roofMesh.instanceColor.needsUpdate = true;
    wallMesh.castShadow = false;
    wallMesh.receiveShadow = true;
    roofMesh.castShadow = false;
    roofMesh.receiveShadow = true;

    this.aboveWaterGroup.add(wallMesh, roofMesh);
    this.scalableVeg.push({ mesh: wallMesh, maxCount: mats.length, shadowCaster: false });
    this.scalableVeg.push({ mesh: roofMesh, maxCount: mats.length, shadowCaster: false });
  }

  private placeStBarthSurfAndRocks(rockVariants: MeshPartTemplate[][]): SurfSite[] {
    const rockMats: THREE.Matrix4[][] = rockVariants.map(() => []);
    const rockCols: THREE.Color[][] = rockVariants.map(() => []);
    const surfSites: SurfSite[] = [];
    const dummy = new THREE.Object3D();
    let seed = 9183;
    const rand = () => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };

    const pushPointRock = (rx: number, rz: number, scaleBase: number, ochreBias: number) => {
      const rh = getTerrainHeight(rx, rz);
      if (rh < -2.6 || rh > 16.5) return;
      if (this.isClearZone('stbarth', rx, rz)) return;
      if (getBeachMask(rx, rz) > 0.14) return;

      const vIdx = Math.floor(rand() * rockVariants.length);
      const s = scaleBase * (0.78 + rand() * 0.56);
      dummy.position.set(rx, Math.max(-1.8, rh) - 0.52 * s, rz);
      dummy.rotation.set((rand() - 0.5) * 0.28, rand() * Math.PI * 2, (rand() - 0.5) * 0.28);
      dummy.scale.set(s * (0.95 + rand() * 0.55), s * (0.72 + rand() * 0.48), s * (0.95 + rand() * 0.55));
      dummy.updateMatrix();
      rockMats[vIdx].push(dummy.matrix.clone());

      // Blend dark weathered volcanic basalt with warm ochre-limestone outcrops
      if (rand() < ochreBias) {
        rockCols[vIdx].push(new THREE.Color().setHSL(0.095 + (rand() - 0.5) * 0.03, 0.24 + rand() * 0.16, 0.58 + rand() * 0.22));
      } else {
        rockCols[vIdx].push(new THREE.Color().setHSL(0.07 + (rand() - 0.5) * 0.04, 0.08 + rand() * 0.10, 0.42 + rand() * 0.18));
      }
    };

    const reefTargets = [
      [9698, 10858, 52, 0.95],   // Pain de Sucre
      [11371, 10559, 44, 0.85],  // Gros Îlets
      [16453, 13426, 65, 1.00],  // Île Coco
      [17850, 10780, 95, 0.95],  // Toiny Atlantic surf
      [18158, 8168, 60, 0.90],   // La Tortue
      [7199, 4062, 68, 0.85],    // Île Fourchue outer cliffs
      [-9243, -14045, 50, 0.90], // Rocher Créole
      [-1150, -13820, 80, 0.90], // Tintamarre windward shore
      [-8004, -1129, 65, 0.88],  // Pointe Blanche
    ];
    for (const [cx, cz, r, exp] of reefTargets) {
      for (let k = 0; k < 5; k++) {
        const a = (k / 5) * Math.PI * 2 + 0.3;
        surfSites.push({
          x: cx + Math.cos(a) * r,
          z: cz + Math.sin(a) * r,
          radius: 12 + (k % 3) * 3,
          exposure: exp,
        });
      }
    }

    // Pre-pass: dramatic sculpted 3D headland outcrops ("enrochements dans les pointes")
    // [centerX, centerZ, radiusM, count, minScale, ochreBias]
    const rockyPoints: Array<[number, number, number, number, number, number]> = [
      [13965, 10149, 75, 14, 2.2, 0.85],  // Eden Rock promontory (Saint-Jean)
      [12980, 9620, 110, 16, 2.5, 0.65],  // Pointe Ouest de Saint-Jean
      [14450, 9620, 130, 18, 2.6, 0.85],  // Pointe Est de Saint-Jean bluff
      [14750, 9380, 140, 18, 2.8, 0.80],  // Pointe Milou
      [10080, 7950, 150, 18, 2.7, 0.25],  // Colombier North headland
      [10480, 7420, 140, 16, 2.6, 0.30],  // Colombier South headland
      [11180, 8180, 110, 14, 2.4, 0.50],  // Flamands rocky point
      [11780, 9540, 105, 14, 2.3, 0.45],  // Corossol point
      [12240, 10360, 95, 12, 2.4, 0.45],  // Fort Gustav headland
      [12760, 11180, 95, 12, 2.3, 0.45],  // Fort Karl / Shell Beach headland
      [14560, 12360, 120, 16, 2.6, 0.35], // Gouverneur West point
      [15160, 12340, 120, 16, 2.6, 0.35], // Gouverneur East point
      [16080, 12950, 140, 16, 2.7, 0.35], // Saline coastal rocks
      [17780, 10820, 180, 22, 3.0, 0.20], // Toiny Atlantic volcanic cliffs
      [17450, 11850, 160, 18, 2.8, 0.20], // Grand Fond / Toiny South rocks
      [7199, 4062, 160, 20, 2.8, 0.20],   // Île Fourchue caldera rim
      [9698, 10858, 95, 16, 2.5, 0.25],   // Pain de Sucre islet
      [11371, 10559, 85, 14, 2.4, 0.30],  // Gros Îlets
      [12345, 6729, 130, 18, 2.8, 0.25],  // Île Chevreau
      [14166, 6121, 130, 18, 2.8, 0.35],  // Île Frégate
      [16453, 13426, 110, 16, 2.6, 0.25], // Île Coco
      [18158, 8168, 110, 16, 2.6, 0.25],  // La Tortue
      [-1150, -13820, 180, 22, 3.0, 0.90], // Tintamarre ochre cliffs
      [-1580, -14100, 140, 16, 2.7, 0.88], // Tintamarre North point
      [-9243, -14045, 95, 16, 2.6, 0.20],  // Rocher Créole
      [-8004, -1129, 160, 20, 2.9, 0.40],  // Pointe Blanche cliffs
      [-9708, -2180, 120, 16, 2.5, 0.45],  // Fort Amsterdam promontory
      [-7680, -12980, 120, 14, 2.4, 0.50], // Anse Marcel point
      [-5082, -10349, 95, 12, 2.4, 0.55],  // Green Cay
      [-4912, -12296, 110, 14, 2.3, 0.55], // Îlet Pinel rocky outer shore
    ];

    for (const [cx, cz, rad, count, minS, ochreBias] of rockyPoints) {
      for (let i = 0; i < count * 5; i++) {
        const a = rand() * Math.PI * 2;
        const d = (0.25 + Math.sqrt(rand()) * 0.75) * rad;
        const rx = cx + Math.cos(a) * d;
        const rz = cz + Math.sin(a) * d;
        const rh = getTerrainHeight(rx, rz);
        if (rh < -2.4 || rh > 15.0) continue;
        pushPointRock(rx, rz, minS + rand() * 2.2, ochreBias);
      }
    }

    const TARGET_CLUSTERS = 380;
    let placed = 0;
    for (let i = 0; i < 160000 && placed < TARGET_CLUSTERS; i++) {
      const inSb = rand() < 0.55;
      const x = inSb ? 6500 + rand() * 12800 : -19800 + rand() * 19500;
      const z = inSb ? 3400 + rand() * 10800 : -15200 + rand() * 14500;
      if (this.isClearZone('stbarth', x, z)) continue;

      const h = getTerrainHeight(x, z);
      const beach = getBeachMask(x, z);
      if (h < -2.4 || h > 13.5 || beach > 0.10) continue;

      const hx = getTerrainHeight(x + 6, z);
      const hz = getTerrainHeight(x, z + 6);
      const slope = Math.hypot(hx - h, hz - h) / 6.0;
      if (slope < 0.13) continue;

      const clusterSize = 2 + Math.floor(rand() * 3);
      for (let k = 0; k < clusterSize; k++) {
        const rx = x + (rand() - 0.5) * 20;
        const rz = z + (rand() - 0.5) * 20;
        pushPointRock(rx, rz, 1.8 + rand() * 2.6, inSb ? 0.55 : 0.45);
      }
      placed++;
    }

    for (let v = 0; v < rockVariants.length; v++) {
      const mats = rockMats[v];
      if (mats.length === 0) continue;
      for (const tpl of rockVariants[v]) {
        const inst = new THREE.InstancedMesh(tpl.geometry, tpl.material, mats.length);
        for (let i = 0; i < mats.length; i++) {
          inst.setMatrixAt(i, mats[i]);
          inst.setColorAt(i, rockCols[v][i]);
        }
        inst.instanceMatrix.needsUpdate = true;
        if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
        inst.castShadow = false;
        inst.receiveShadow = true;
        this.worldGroup.add(inst);
      }
    }
    return surfSites;
  }

  private placeUnderwaterSeabedRocks(mapId: MapId, rockVariants: MeshPartTemplate[][]): void {
    const rockMats: THREE.Matrix4[][] = rockVariants.map(() => []);
    const rockCols: THREE.Color[][] = rockVariants.map(() => []);
    const dummy = new THREE.Object3D();
    const cfg = getActiveMapConfig();
    let seed = mapId === 'stbarth' ? 5519 : mapId === 'fastnet' ? 7723 : 3347;
    const rand = () => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };

    const nearStart = (x: number, z: number) => {
      for (const st of cfg.startLocations) {
        if (Math.hypot(x - st.x, z - st.z) < 35) return true;
      }
      return false;
    };

    // Anchor hotspot anchors around shallow clear Caribbean coves so swimmers/boaters see rich coral heads & boulders
    const caribHotspots: [number, number, number][] = [
      [10180, 7720, 420],   // Colombier Bay
      [13180, 9620, 480],   // Saint-Jean
      [10920, 10180, 420],  // Flamands
      [11880, 10540, 320],  // Corossol
      [12340, 11380, 320],  // Shell Beach / outer Gustavia cove
      [13720, 13160, 380],  // Gouverneur
      [16250, 9650, 450],   // Grand Cul-de-Sac
      [7350, 4350, 380],    // Île Fourchue
      [-4350, -10850, 450], // Îlet Pinel & Orient Bay
      [-8620, -11650, 380], // Grand-Case
      [-1550, -13550, 420], // Tintamarre
    ];

    const TARGET_CLUSTERS = mapId === 'stbarth' ? 240 : mapId === 'fastnet' ? 170 : 140;
    const maxAttempts = mapId === 'stbarth' ? 150000 : 100000;
    let placed = 0;

    for (let i = 0; i < maxAttempts && placed < TARGET_CLUSTERS; i++) {
      let x: number;
      let z: number;
      if (mapId === 'stbarth') {
        if (i < TARGET_CLUSTERS * 180 && rand() < 0.65) {
          const hs = caribHotspots[Math.floor(rand() * caribHotspots.length)];
          const ang = rand() * Math.PI * 2;
          const dist = Math.sqrt(rand()) * hs[2];
          x = hs[0] + Math.cos(ang) * dist;
          z = hs[1] + Math.sin(ang) * dist;
        } else {
          const inSb = rand() < 0.58;
          x = inSb ? 6500 + rand() * 12800 : -19800 + rand() * 19500;
          z = inSb ? 3400 + rand() * 10800 : -15200 + rand() * 14500;
        }
      } else if (mapId === 'fastnet') {
        x = -16500 + rand() * 33000;
        z = -15500 + rand() * 18500;
      } else if (mapId === 'solent') {
        x = -9200 + rand() * 18400;
        z = -6200 + rand() * 12400;
      } else {
        x = -19500 + rand() * 39000;
        z = -19500 + rand() * 39000;
      }

      if (this.isClearZone(mapId, x, z) || nearStart(x, z)) continue;

      const h = getTerrainHeight(x, z);
      const minH = mapId === 'stbarth' ? -6.5 : -5.0;
      if (h > -0.75 || h < minH) continue;

      const count = 2 + Math.floor(rand() * 3);
      for (let k = 0; k < count; k++) {
        const rx = x + (rand() - 0.5) * 10.5;
        const rz = z + (rand() - 0.5) * 10.5;
        const rh = getTerrainHeight(rx, rz);
        if (rh > -0.55 || rh < minH - 1.2) continue;

        const vIdx = Math.floor(rand() * rockVariants.length);
        const s = 0.48 + rand() * 0.78;
        dummy.position.set(rx, rh - 0.16 * s, rz);
        dummy.rotation.set((rand() - 0.5) * 0.25, rand() * Math.PI * 2, (rand() - 0.5) * 0.25);
        dummy.scale.set(s * (0.9 + rand() * 0.5), s * (0.35 + rand() * 0.35), s * (0.9 + rand() * 0.5));
        dummy.updateMatrix();
        rockMats[vIdx].push(dummy.matrix.clone());

        if (mapId === 'stbarth') {
          rockCols[vIdx].push(new THREE.Color().setHSL(0.11 + (rand() - 0.5) * 0.05, 0.14 + rand() * 0.14, 0.62 + rand() * 0.22));
        } else {
          rockCols[vIdx].push(new THREE.Color().setHSL(0.24 + (rand() - 0.5) * 0.08, 0.08 + rand() * 0.08, 0.42 + rand() * 0.18));
        }
      }
      placed++;
    }

    for (let v = 0; v < rockVariants.length; v++) {
      const mats = rockMats[v];
      if (mats.length === 0) continue;
      for (const tpl of rockVariants[v]) {
        const inst = new THREE.InstancedMesh(tpl.geometry, tpl.material, mats.length);
        for (let i = 0; i < mats.length; i++) {
          inst.setMatrixAt(i, mats[i]);
          inst.setColorAt(i, rockCols[v][i]);
        }
        inst.instanceMatrix.needsUpdate = true;
        if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
        inst.castShadow = false;
        inst.receiveShadow = true;
        this.worldGroup.add(inst);
        this.scalableVeg.push({ mesh: inst, maxCount: mats.length, shadowCaster: false });
      }
    }
  }

  private createCrossedCardGeometry(width: number, height: number): THREE.BufferGeometry {
    const positions: number[] = [];
    const normals: number[] = [];
    const uvs: number[] = [];
    for (const a of [0, Math.PI / 3, (2 * Math.PI) / 3]) {
      const plane = new THREE.PlaneGeometry(width, height);
      plane.translate(0, height * 0.46, 0);
      plane.rotateY(a);
      const nonIdx = plane.toNonIndexed();
      const p = nonIdx.attributes.position as THREE.BufferAttribute;
      const n = nonIdx.attributes.normal as THREE.BufferAttribute;
      const u = nonIdx.attributes.uv as THREE.BufferAttribute;
      for (let i = 0; i < p.count; i++) {
        positions.push(p.getX(i), p.getY(i), p.getZ(i));
        normals.push(n.getX(i), n.getY(i), n.getZ(i));
        uvs.push(u.getX(i), u.getY(i));
      }
      plane.dispose();
      nonIdx.dispose();
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    return g;
  }

  private buildScottishLighthouse(x: number, z: number, towerHeight = 20.0, rotSpeed = 0.52, phase = 0): void {
    const h = getTerrainHeight(x, z);

    const group = new THREE.Group();
    group.position.set(x, Math.max(2.0, h - 0.8), z);

    const whiteStone = new THREE.MeshStandardMaterial({ color: 0xefede6, roughness: 0.78 });
    const darkTrim = new THREE.MeshStandardMaterial({ color: 0x20252b, roughness: 0.48 });
    const slateRoof = new THREE.MeshStandardMaterial({ color: 0x353b42, roughness: 0.65 });
    const lanternGlass = new THREE.MeshStandardMaterial({
      color: 0xffefc2,
      emissive: 0xffd278,
      emissiveIntensity: 2.3,
      roughness: 0.2,
    });

    const base = new THREE.Mesh(new THREE.CylinderGeometry(4.2, 5.0, 3.6, 14), whiteStone);
    base.position.y = 1.8;
    group.add(base);

    const tower = new THREE.Mesh(new THREE.CylinderGeometry(2.1, 3.5, towerHeight, 16), whiteStone);
    tower.position.y = 3.2 + towerHeight * 0.5;
    group.add(tower);

    // Classic Scottish Stevenson whitewashed keeper's cottage beside the tower
    const cottage = new THREE.Mesh(new THREE.BoxGeometry(11.5, 4.4, 7.2), whiteStone);
    cottage.position.set(7.4, 2.2, 0.8);
    group.add(cottage);
    const roof = new THREE.Mesh(new THREE.ConeGeometry(7.2, 2.4, 4), slateRoof);
    roof.rotation.y = Math.PI / 4;
    roof.scale.set(1.25, 1.0, 0.82);
    roof.position.set(7.4, 5.5, 0.8);
    group.add(roof);

    const topY = 3.2 + towerHeight;
    const gallery = new THREE.Mesh(new THREE.CylinderGeometry(2.9, 2.5, 0.9, 16), darkTrim);
    gallery.position.y = topY + 0.4;
    group.add(gallery);

    const lantern = new THREE.Mesh(new THREE.CylinderGeometry(1.8, 1.8, 3.0, 12), lanternGlass);
    lantern.position.y = topY + 2.3;
    group.add(lantern);

    const cupola = new THREE.Mesh(new THREE.ConeGeometry(2.2, 2.3, 12), darkTrim);
    cupola.position.y = topY + 4.8;
    group.add(cupola);

    const beamGroup = new THREE.Group();
    beamGroup.position.y = topY + 2.3;
    const halo = createLanternGlowSprite(12);
    const haloMat = halo.material as THREE.SpriteMaterial;
    beamGroup.add(halo);

    const { group: beamPair, material } = createVolumetricLighthouseBeam(920, 1.35, 52);
    beamGroup.add(beamPair);
    group.add(beamGroup);

    this.worldGroup.add(group);
    this.lighthouseBeams.push({ beam: beamGroup, mat: material, halo: haloMat, speed: rotSpeed, phase });
  }

  private buildChannelBuoys() {
    const cfg = getActiveMapConfig();
    for (const b of cfg.buoys) {
      const g = new THREE.Group();
      const mat = new THREE.MeshStandardMaterial({ color: b.color, roughness: 0.45 });
      const metal = new THREE.MeshStandardMaterial({ color: 0x26292c, roughness: 0.5, metalness: 0.6 });
      const body = new THREE.Mesh(new THREE.CylinderGeometry(0.95, 1.15, 1.4, 12), mat);
      body.position.y = 0.25;
      const cage = new THREE.Mesh(new THREE.ConeGeometry(0.65, 2.2, 6, 1, true), metal);
      cage.position.y = 1.9;
      const topMark = new THREE.Mesh(new THREE.SphereGeometry(0.28, 8, 8), mat);
      topMark.position.y = 3.1;
      g.add(body, cage, topMark);
      g.position.set(b.x, 0, b.z);
      this.aboveWaterGroup.add(g);
      this.buoys.push({ group: g, x: b.x, z: b.z });
    }
  }

  public update(
    time: number,
    windSpeedKts: number,
    windFromRad: number,
    sunDir: THREE.Vector3,
    _sunColor: THREE.Color,
    fogColor: THREE.Color,
    fogDensity: number,
    dt = 0.016,
    nightFactor = 0,
    focusX?: number,
    focusZ?: number,
    boatHeading = 0,
    boatSpeedKts = 0
  ) {
    const safeDt = Math.max(0, Math.min(0.08, dt));
    this.foliageWindPhase += safeDt * (1.35 + 0.085 * windSpeedKts);
    this.foliageUniforms.uWindPhase.value = this.foliageWindPhase;
    this.foliageUniforms.uWindStrength.value = Math.min(1.0, Math.max(0.05, windSpeedKts / 30.0));
    const windTravel = windFromRad + Math.PI;
    const windTravelX = Math.sin(windTravel);
    const windTravelZ = -Math.cos(windTravel);
    this.foliageUniforms.uWindDir.value.set(windTravelX, windTravelZ);
    this.floraStreamer?.updateWind(time, windTravelX, windTravelZ, windSpeedKts);
    this.foliageUniforms.uSunDir.value.copy(sunDir).normalize();
    if (focusX !== undefined && focusZ !== undefined && Number.isFinite(focusX) && Number.isFinite(focusZ)) {
      this.foliageUniforms.uFocusXZ.value.set(focusX, focusZ);
      this.floraStreamer?.update(focusX, focusZ);
      this.hdOrthoStreamer.update(focusX, focusZ);
    }
    for (const lh of this.lighthouseBeams) {
      lh.beam.rotation.y = time * lh.speed + lh.phase;
      lh.mat.uniforms.uIntensity.value =
        0.05 + Math.pow(Math.max(0, nightFactor), 0.72) * 0.40;
      lh.halo.opacity = 0.28 + nightFactor * 0.54;
    }
    this.harbor?.update(time, windSpeedKts, windFromRad);
    this.surfEffects?.update(time, windSpeedKts, windFromRad, fogColor, fogDensity, nightFactor);
    this.fastnetLandmarks?.update(time, dt, nightFactor, windTravelX, windTravelZ, windSpeedKts);
    this.stbarthLandmarks?.update(time, dt, nightFactor);
    this.solentLandmarks?.update(time, dt, nightFactor);

    const buoyWaveScale = getActiveMapConfig().isFreshwater ? 0.56 : 1.0;
    for (const b of this.buoys) {
      const w = sampleOcean(
        b.x,
        b.z,
        time,
        windSpeedKts,
        windFromRad,
        getShelterFactor(b.x, b.z),
        buoyWaveScale,
        getOceanSampleDepth(b.x, b.z)
      );
      b.group.position.y = w.height;
      b.group.rotation.z = -w.normalX * 0.45;
      b.group.rotation.x = w.normalZ * 0.45;
    }

    if (this.wildlife && focusX !== undefined && focusZ !== undefined && Number.isFinite(focusX) && Number.isFinite(focusZ)) {
      this.wildlife.update(
        time,
        safeDt,
        focusX,
        focusZ,
        boatHeading,
        boatSpeedKts,
        windSpeedKts,
        windFromRad,
        nightFactor
      );
    }
  }
}
