import * as THREE from 'three';

const BIAS_MATRIX = new THREE.Matrix4().set(
  0.5, 0.0, 0.0, 0.5,
  0.0, 0.5, 0.0, 0.5,
  0.0, 0.0, 0.5, 0.5,
  0.0, 0.0, 0.0, 1.0
);

export class PlanarWaterReflection {
  public renderTarget: THREE.WebGLRenderTarget | null = null;
  public readonly textureMatrix = new THREE.Matrix4();
  public size = 0;

  private readonly reflectCamera = new THREE.PerspectiveCamera();
  private readonly clipPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0.14);
  private readonly _lookDir = new THREE.Vector3();
  private readonly _target = new THREE.Vector3();

  private readonly dummyTex: THREE.DataTexture;

  constructor(initialSize = 0) {
    const px = new Uint8Array([140, 165, 185, 255]);
    this.dummyTex = new THREE.DataTexture(px, 1, 1, THREE.RGBAFormat);
    this.dummyTex.needsUpdate = true;
    this.setSize(initialSize);
  }

  public isEnabled(): boolean {
    return this.size > 0 && this.renderTarget !== null;
  }

  public getTexture(): THREE.Texture {
    return this.renderTarget ? this.renderTarget.texture : this.dummyTex;
  }

  public setSize(size: number): void {
    const next = Math.max(0, Math.round(size));
    if (next === this.size && (next === 0 || this.renderTarget !== null)) return;

    if (this.renderTarget) {
      this.renderTarget.dispose();
      this.renderTarget = null;
    }
    this.size = next;
    if (next > 0) {
      this.renderTarget = new THREE.WebGLRenderTarget(next, next, {
        type: THREE.HalfFloatType,
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
        depthBuffer: true,
        stencilBuffer: false,
      });
      this.renderTarget.texture.generateMipmaps = false;
    }
  }

  public render(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    mainCamera: THREE.PerspectiveCamera,
    waterMesh: THREE.Object3D,
    extraHide: THREE.Object3D[] = []
  ): boolean {
    if (!this.renderTarget || this.size <= 0 || mainCamera.position.y <= 0.08) {
      return false;
    }

    mainCamera.updateMatrixWorld();
    mainCamera.getWorldDirection(this._lookDir);
    this._target.copy(mainCamera.position).addScaledVector(this._lookDir, 50.0);

    // Mirror camera position & look-target strictly across sea plane y = 0
    this.reflectCamera.fov = mainCamera.fov;
    this.reflectCamera.aspect = mainCamera.aspect;
    this.reflectCamera.near = mainCamera.near;
    this.reflectCamera.far = mainCamera.far;
    this.reflectCamera.updateProjectionMatrix();

    this.reflectCamera.position.set(mainCamera.position.x, -mainCamera.position.y, mainCamera.position.z);
    this.reflectCamera.up.set(0, 1, 0);
    this.reflectCamera.lookAt(this._target.x, -this._target.y, this._target.z);
    this.reflectCamera.updateMatrixWorld(true);

    this.textureMatrix
      .copy(BIAS_MATRIX)
      .multiply(this.reflectCamera.projectionMatrix)
      .multiply(this.reflectCamera.matrixWorldInverse);

    const prevWaterVisible = waterMesh.visible;
    const prevExtraVisible = extraHide.map((o) => o.visible);
    const prevShadowAuto = renderer.shadowMap.autoUpdate;
    const prevToneMapping = renderer.toneMapping;
    const prevRenderTarget = renderer.getRenderTarget();
    const prevClipPlanes = renderer.clippingPlanes;
    const prevXrEnabled = renderer.xr.enabled;

    try {
      waterMesh.visible = false;
      for (const o of extraHide) o.visible = false;
      renderer.shadowMap.autoUpdate = false;
      renderer.toneMapping = THREE.NoToneMapping;
      renderer.clippingPlanes = [this.clipPlane];
      renderer.xr.enabled = false;

      renderer.setRenderTarget(this.renderTarget);
      renderer.clear();
      renderer.render(scene, this.reflectCamera);
    } finally {
      renderer.setRenderTarget(prevRenderTarget);
      renderer.clippingPlanes = prevClipPlanes;
      renderer.toneMapping = prevToneMapping;
      renderer.shadowMap.autoUpdate = prevShadowAuto;
      renderer.xr.enabled = prevXrEnabled;
      waterMesh.visible = prevWaterVisible;
      for (let i = 0; i < extraHide.length; i++) {
        extraHide[i].visible = prevExtraVisible[i];
      }
    }

    return true;
  }

  public dispose(): void {
    this.renderTarget?.dispose();
    this.renderTarget = null;
    this.dummyTex.dispose();
  }
}
