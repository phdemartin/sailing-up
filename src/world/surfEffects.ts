import * as THREE from 'three';
import { sampleOcean } from './ocean';

export interface SurfSite {
  x: number;
  z: number;
  radius: number;
  exposure: number;
}

interface SprayParticle {
  siteX: number;
  siteZ: number;
  radius: number;
  exposure: number;
  angle: number;
  phaseOffset: number;
  cycleDur: number;
  heightScale: number;
}

/**
 * Generates an irregular, multi-lobe wispy sea-mist puff texture with soft peak alpha
 * and feathered boundaries so spray plumes read as translucent mist rather than round orbs.
 */
function createSoftSprayTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, size, size);

  const puffs = [
    { x: 0.44, y: 0.46, r: 0.30, a: 0.22 },
    { x: 0.58, y: 0.44, r: 0.27, a: 0.19 },
    { x: 0.48, y: 0.59, r: 0.28, a: 0.20 },
    { x: 0.55, y: 0.55, r: 0.23, a: 0.16 },
    { x: 0.37, y: 0.56, r: 0.22, a: 0.14 },
  ];
  for (const p of puffs) {
    const cx = p.x * size;
    const cy = p.y * size;
    const rad = p.r * size;
    const grad = ctx.createRadialGradient(cx, cy, 1, cx, cy, rad);
    grad.addColorStop(0.0, `rgba(240, 247, 252, ${p.a})`);
    grad.addColorStop(0.45, `rgba(230, 242, 249, ${p.a * 0.48})`);
    grad.addColorStop(1.0, 'rgba(220, 236, 244, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Renders animated 3D whitewater collars and wind-driven breaking-wave spray plumes
 * around wave-exposed shoreline reefs, rocks, and sea stacks.
 */
export class SurfEffects {
  private readonly sites: SurfSite[];
  private readonly ringMesh: THREE.InstancedMesh | null = null;
  private readonly ringMat: THREE.ShaderMaterial | null = null;
  private readonly sprayPoints: THREE.Points | null = null;
  private readonly sprayMat: THREE.ShaderMaterial | null = null;
  private readonly sprayParticles: SprayParticle[] = [];
  private readonly sprayPositions: Float32Array = new Float32Array(0);
  private readonly sprayAlphas: Float32Array = new Float32Array(0);
  private readonly spraySizes: Float32Array = new Float32Array(0);

  constructor(parent: THREE.Object3D, sites: SurfSite[]) {
    this.sites = sites.slice(0, 130);
    if (this.sites.length === 0) return;

    // 1. Animated Instanced Surf Foam Collars hugging exposed rocks
    const ringGeom = new THREE.PlaneGeometry(2.0, 2.0, 1, 1);
    ringGeom.rotateX(-Math.PI / 2);

    const n = this.sites.length;
    const phaseArr = new Float32Array(n);
    const expArr = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      phaseArr[i] = i * 1.37;
      expArr[i] = this.sites[i].exposure;
    }
    ringGeom.setAttribute('aPhase', new THREE.InstancedBufferAttribute(phaseArr, 1));
    ringGeom.setAttribute('aExposure', new THREE.InstancedBufferAttribute(expArr, 1));

    this.ringMat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uWindSpeed: { value: 15 },
        uFogColor: { value: new THREE.Color(0x9ab0c2) },
        uFogDensity: { value: 0.00018 },
        uNightFactor: { value: 0.0 },
      },
      transparent: true,
      depthWrite: false,
      vertexShader: /* glsl */ `
        attribute float aPhase;
        attribute float aExposure;
        uniform float uTime;
        uniform float uWindSpeed;

        varying vec2 vUv;
        varying float vPhase;
        varying float vExposure;
        varying vec3 vWorldPos;

        void main() {
          vUv = uv;
          vPhase = aPhase;
          vExposure = aExposure;

          // Cyclic surge expansion synced with incoming wave impacts
          float cycle = fract(uTime * 0.24 + aPhase * 0.17);
          float expand = 0.78 + cycle * 0.62;
          vec3 scaledPos = vec3(position.x * expand, position.y, position.z * expand);

          vec4 wp = instanceMatrix * vec4(scaledPos, 1.0);
          vWorldPos = wp.xyz;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform float uWindSpeed;
        uniform vec3 uFogColor;
        uniform float uFogDensity;
        uniform float uNightFactor;

        varying vec2 vUv;
        varying float vPhase;
        varying float vExposure;
        varying vec3 vWorldPos;

        float hash(vec2 p) {
          return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
        }
        float noise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          vec2 u = f * f * (3.0 - 2.0 * f);
          return mix(
            mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),
            mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
            u.y
          );
        }

        void main() {
          vec2 c = vUv * 2.0 - 1.0;
          float r = length(c);
          if (r > 1.0) discard;

          float ang = atan(c.y, c.x);
          float n1 = noise(vec2(cos(ang) * 3.5 + vPhase, sin(ang) * 3.5) + r * 4.5 - uTime * 0.45);
          float n2 = noise(vWorldPos.xz * 0.85 + vec2(uTime * 0.22));

          float cycle = fract(uTime * 0.24 + vPhase * 0.17);
          float lifeAlpha = sin(cycle * 3.14159265);
          float ringMask = smoothstep(0.18, 0.48, r) * (1.0 - smoothstep(0.54, 0.98, r + (n1 - 0.5) * 0.28));
          float coreCollar = (1.0 - smoothstep(0.25, 0.52, r)) * 0.55;
          float foam = (ringMask + coreCollar) * smoothstep(0.22, 0.72, n1 * 0.6 + n2 * 0.5);

          float windBoost = clamp(0.45 + uWindSpeed / 22.0, 0.45, 1.2);
          float alpha = clamp(foam * lifeAlpha * vExposure * windBoost * mix(0.84, 0.52, uNightFactor), 0.0, 0.85);
          if (alpha < 0.02) discard;

          vec3 col = mix(vec3(0.84, 0.92, 0.95), vec3(0.96, 0.98, 0.99), n2);
          col = mix(col, col * vec3(0.22, 0.27, 0.34), uNightFactor);
          float dist = length(cameraPosition - vWorldPos);
          float fogFactor = 1.0 - exp(-pow(dist * uFogDensity, 2.0));
          col = mix(col, uFogColor, clamp(fogFactor, 0.0, 1.0));

          gl_FragColor = vec4(col, alpha);
        }
      `,
    });

    this.ringMesh = new THREE.InstancedMesh(ringGeom, this.ringMat, n);
    this.ringMesh.frustumCulled = false;
    this.ringMesh.renderOrder = 2;

    const dummy = new THREE.Object3D();
    for (let i = 0; i < n; i++) {
      const s = this.sites[i];
      dummy.position.set(s.x, 0.16, s.z);
      dummy.rotation.set(0, i * 0.7, 0);
      const scale = Math.max(4.5, s.radius * 2.5);
      dummy.scale.set(scale, 1, scale);
      dummy.updateMatrix();
      this.ringMesh.setMatrixAt(i, dummy.matrix);
    }
    this.ringMesh.instanceMatrix.needsUpdate = true;
    parent.add(this.ringMesh);

    // 2. Dynamic Breaking-Wave Sea-Spray Plumes hugging breaking rock skirts
    const particlesPerSite = 7;
    const totalParticles = Math.min(910, n * particlesPerSite);
    this.sprayPositions = new Float32Array(totalParticles * 3);
    this.sprayAlphas = new Float32Array(totalParticles);
    this.spraySizes = new Float32Array(totalParticles);

    let seed = 4242;
    const rand = () => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };

    for (let i = 0; i < totalParticles; i++) {
      const site = this.sites[i % n];
      this.sprayParticles.push({
        siteX: site.x,
        siteZ: site.z,
        radius: site.radius,
        exposure: site.exposure,
        angle: rand() * Math.PI * 2,
        phaseOffset: rand() * 5.0,
        cycleDur: 2.2 + rand() * 1.9,
        heightScale: 0.75 + rand() * 0.85,
      });
      this.sprayPositions[i * 3] = site.x;
      this.sprayPositions[i * 3 + 1] = -10;
      this.sprayPositions[i * 3 + 2] = site.z;
      this.sprayAlphas[i] = 0.0;
      this.spraySizes[i] = 3.6;
    }

    const pGeom = new THREE.BufferGeometry();
    pGeom.setAttribute('position', new THREE.BufferAttribute(this.sprayPositions, 3));
    pGeom.setAttribute('aAlpha', new THREE.BufferAttribute(this.sprayAlphas, 1));
    pGeom.setAttribute('aSize', new THREE.BufferAttribute(this.spraySizes, 1));

    const sprayMap = createSoftSprayTexture();
    this.sprayMat = new THREE.ShaderMaterial({
      uniforms: {
        uMap: { value: sprayMap },
        uColor: { value: new THREE.Color(0xedf5f9) },
        uFogColor: { value: new THREE.Color(0x9ab0c2) },
        uFogDensity: { value: 0.00018 },
        uNightFactor: { value: 0.0 },
        uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 2) },
      },
      transparent: true,
      depthWrite: false,
      blending: THREE.NormalBlending,
      vertexShader: /* glsl */ `
        attribute float aAlpha;
        attribute float aSize;
        uniform float uPixelRatio;

        varying float vAlpha;
        varying vec3 vWorldPos;

        void main() {
          vAlpha = aAlpha;
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldPos = wp.xyz;
          vec4 mvPos = viewMatrix * wp;
          gl_Position = projectionMatrix * mvPos;
          float dist = max(8.0, -mvPos.z);
          gl_PointSize = clamp((aSize * 460.0 * uPixelRatio) / dist, 1.5, 42.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform sampler2D uMap;
        uniform vec3 uColor;
        uniform vec3 uFogColor;
        uniform float uFogDensity;
        uniform float uNightFactor;

        varying float vAlpha;
        varying vec3 vWorldPos;

        void main() {
          if (vAlpha < 0.01) discard;
          vec4 tex = texture2D(uMap, gl_PointCoord);
          float alpha = tex.a * vAlpha;
          if (alpha < 0.012) discard;

          vec3 dayCol = uColor * tex.rgb;
          vec3 nightCol = (uFogColor * 0.55 + vec3(0.05, 0.07, 0.10)) * tex.rgb;
          vec3 col = mix(dayCol, nightCol, uNightFactor);

          float dist = length(cameraPosition - vWorldPos);
          float fogFactor = 1.0 - exp(-pow(dist * uFogDensity, 2.0));
          col = mix(col, uFogColor, clamp(fogFactor, 0.0, 1.0));

          gl_FragColor = vec4(col, alpha);
        }
      `,
    });

    this.sprayPoints = new THREE.Points(pGeom, this.sprayMat);
    this.sprayPoints.frustumCulled = false;
    this.sprayPoints.renderOrder = 3;
    parent.add(this.sprayPoints);
  }

  public update(
    time: number,
    windSpeedKts: number,
    windFromRad: number,
    fogColor: THREE.Color,
    fogDensity: number,
    nightFactor = 0
  ) {
    if (this.ringMat && this.ringMesh) {
      this.ringMat.uniforms.uTime.value = time;
      this.ringMat.uniforms.uWindSpeed.value = windSpeedKts;
      this.ringMat.uniforms.uFogColor.value.copy(fogColor);
      this.ringMat.uniforms.uFogDensity.value = fogDensity;
      this.ringMat.uniforms.uNightFactor.value = nightFactor;

      // Subtle ocean heave sync on foam collars
      const dummy = new THREE.Object3D();
      const mat = new THREE.Matrix4();
      const pos = new THREE.Vector3();
      const quat = new THREE.Quaternion();
      const scl = new THREE.Vector3();
      for (let i = 0; i < this.sites.length; i++) {
        const s = this.sites[i];
        const w = sampleOcean(s.x, s.z, time, windSpeedKts, windFromRad, s.exposure);
        this.ringMesh.getMatrixAt(i, mat);
        mat.decompose(pos, quat, scl);
        dummy.position.set(s.x, Math.max(0.06, w.height + 0.08), s.z);
        dummy.quaternion.copy(quat);
        dummy.scale.copy(scl);
        dummy.updateMatrix();
        this.ringMesh.setMatrixAt(i, dummy.matrix);
      }
      this.ringMesh.instanceMatrix.needsUpdate = true;
    }

    if (this.sprayPoints && this.sprayMat) {
      const travelAngle = windFromRad + Math.PI;
      const windX = Math.sin(travelAngle);
      const windZ = -Math.cos(travelAngle);
      const windIntensity = Math.max(0.38, Math.min(1.45, windSpeedKts / 14.0));

      this.sprayMat.uniforms.uFogColor.value.copy(fogColor);
      this.sprayMat.uniforms.uFogDensity.value = fogDensity;
      this.sprayMat.uniforms.uNightFactor.value = nightFactor;

      const baseSize = 3.2 + windIntensity * 1.9;
      const nightFade = 1.0 - 0.72 * nightFactor;

      for (let i = 0; i < this.sprayParticles.length; i++) {
        const p = this.sprayParticles[i];
        const localT = ((time + p.phaseOffset) % p.cycleDur) / p.cycleDur;
        // Parabolic upward wave splash arc + downwind spray drift hugging the breaking skirt
        const arc = Math.sin(localT * Math.PI);
        const maxH = Math.min(4.6, (1.1 + p.radius * 0.18) * windIntensity * p.exposure * p.heightScale);
        const spreadR = p.radius * (0.55 + localT * 0.65);
        const driftDist = localT * (1.2 + windSpeedKts * 0.14);

        const px = p.siteX + Math.cos(p.angle) * spreadR + windX * driftDist;
        const py = arc * maxH - 0.25;
        const pz = p.siteZ + Math.sin(p.angle) * spreadR + windZ * driftDist;

        this.sprayPositions[i * 3] = px;
        this.sprayPositions[i * 3 + 1] = py;
        this.sprayPositions[i * 3 + 2] = pz;
        this.sprayAlphas[i] = Math.pow(Math.max(0, arc), 1.8) * Math.min(0.68, (0.34 + windIntensity * 0.20) * nightFade);
        this.spraySizes[i] = baseSize * (0.75 + localT * 0.65);
      }
      (this.sprayPoints.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;
      (this.sprayPoints.geometry.attributes.aAlpha as THREE.BufferAttribute).needsUpdate = true;
      (this.sprayPoints.geometry.attributes.aSize as THREE.BufferAttribute).needsUpdate = true;
    }
  }
}
