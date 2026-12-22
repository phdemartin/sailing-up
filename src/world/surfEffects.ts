import * as THREE from 'three';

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
    { x: 0.42, y: 0.46, r: 0.36, a: 0.14 },
    { x: 0.60, y: 0.42, r: 0.32, a: 0.12 },
    { x: 0.46, y: 0.62, r: 0.34, a: 0.13 },
    { x: 0.58, y: 0.58, r: 0.30, a: 0.11 },
    { x: 0.34, y: 0.56, r: 0.28, a: 0.10 },
    { x: 0.50, y: 0.36, r: 0.26, a: 0.10 },
  ];
  for (const p of puffs) {
    const cx = p.x * size;
    const cy = p.y * size;
    const rad = p.r * size;
    const grad = ctx.createRadialGradient(cx, cy, 1, cx, cy, rad);
    grad.addColorStop(0.0, `rgba(232, 242, 248, ${p.a})`);
    grad.addColorStop(0.42, `rgba(222, 236, 244, ${p.a * 0.42})`);
    grad.addColorStop(1.0, 'rgba(210, 228, 238, 0)');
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
  private readonly sprayPoints: THREE.Points | null = null;
  private readonly sprayMat: THREE.ShaderMaterial | null = null;
  private readonly sprayParticles: SprayParticle[] = [];
  private readonly sprayPositions: Float32Array = new Float32Array(0);
  private readonly sprayAlphas: Float32Array = new Float32Array(0);
  private readonly spraySizes: Float32Array = new Float32Array(0);

  constructor(parent: THREE.Object3D, sites: SurfSite[]) {
    this.sites = sites.slice(0, 130);
    if (this.sites.length === 0) return;

    const n = this.sites.length;

    // Dynamic Breaking-Wave Sea-Spray Plumes hugging breaking rock skirts
    // (Waterline foam itself is rendered per-pixel on the 3D wave surface in Ocean's fragment shader)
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
          gl_PointSize = clamp((aSize * 1150.0 * uPixelRatio) / dist, 12.0, 128.0);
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

        float hash21(vec2 p) {
          return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
        }
        float vNoise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          vec2 u = f * f * (3.0 - 2.0 * f);
          return mix(
            mix(hash21(i), hash21(i + vec2(1.0, 0.0)), u.x),
            mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x),
            u.y
          );
        }

        void main() {
          if (vAlpha < 0.01) discard;
          vec2 uv = gl_PointCoord;
          vec2 c = uv * 2.0 - 1.0;
          float r2 = dot(c, c);
          if (r2 > 1.0) discard;
          // Wispy irregular mist breakup so spray plumes read as translucent sea-mist clouds, never round snowballs
          float radialSoft = pow(1.0 - r2, 1.85);
          float wisp = vNoise(uv * 5.2 + vWorldPos.xz * 0.08) * 0.65 + vNoise(uv * 11.5 - vWorldPos.xz * 0.14) * 0.35;
          vec4 tex = texture2D(uMap, uv);
          float alpha = tex.a * radialSoft * smoothstep(0.18, 0.85, wisp) * vAlpha;
          if (alpha < 0.008) discard;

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
    if (this.sprayPoints && this.sprayMat) {
      const travelAngle = windFromRad + Math.PI;
      const windX = Math.sin(travelAngle);
      const windZ = -Math.cos(travelAngle);
      const windIntensity = Math.max(0.38, Math.min(1.45, windSpeedKts / 14.0));

      this.sprayMat.uniforms.uFogColor.value.copy(fogColor);
      this.sprayMat.uniforms.uFogDensity.value = fogDensity;
      this.sprayMat.uniforms.uNightFactor.value = nightFactor;

      const baseSize = 7.5 + windIntensity * 4.5;
      const nightFade = 1.0 - 0.72 * nightFactor;

      for (let i = 0; i < this.sprayParticles.length; i++) {
        const p = this.sprayParticles[i];
        const localT = ((time + p.phaseOffset) % p.cycleDur) / p.cycleDur;
        // Parabolic upward wave splash arc + downwind mist billow expanding as it dissolves
        const arc = Math.sin(localT * Math.PI);
        const maxH = Math.min(7.5, (1.8 + p.radius * 0.30) * windIntensity * p.exposure * p.heightScale);
        const spreadR = p.radius * (0.45 + localT * 0.85);
        const driftDist = localT * (2.5 + windSpeedKts * 0.32);

        const px = p.siteX + Math.cos(p.angle) * spreadR + windX * driftDist;
        const py = arc * maxH - 0.15;
        const pz = p.siteZ + Math.sin(p.angle) * spreadR + windZ * driftDist;

        this.sprayPositions[i * 3] = px;
        this.sprayPositions[i * 3 + 1] = py;
        this.sprayPositions[i * 3 + 2] = pz;
        this.sprayAlphas[i] = Math.pow(Math.max(0, arc), 1.45) * Math.min(0.42, (0.18 + windIntensity * 0.14) * nightFade);
        this.spraySizes[i] = baseSize * (0.65 + localT * 1.15);
      }
      (this.sprayPoints.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;
      (this.sprayPoints.geometry.attributes.aAlpha as THREE.BufferAttribute).needsUpdate = true;
      (this.sprayPoints.geometry.attributes.aSize as THREE.BufferAttribute).needsUpdate = true;
    }
  }
}
