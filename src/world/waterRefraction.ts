import * as THREE from 'three';

export class UnderwaterRefractionPass {
  public renderTarget: THREE.WebGLRenderTarget | null = null;
  public depthTexture: THREE.DepthTexture | null = null;
  public scale = 0;
  public width = 0;
  public height = 0;

  private readonly dummyColorTex: THREE.DataTexture;
  private readonly dummyDepthTex: THREE.DataTexture;

  constructor() {
    const colorPx = new Uint8Array([22, 95, 110, 255]);
    this.dummyColorTex = new THREE.DataTexture(colorPx, 1, 1, THREE.RGBAFormat);
    this.dummyColorTex.needsUpdate = true;

    const depthPx = new Uint8Array([255, 255, 255, 255]);
    this.dummyDepthTex = new THREE.DataTexture(depthPx, 1, 1, THREE.RGBAFormat);
    this.dummyDepthTex.needsUpdate = true;
  }

  public isEnabled(): boolean {
    return this.scale > 0 && this.renderTarget !== null && this.depthTexture !== null;
  }

  public getColorTexture(): THREE.Texture {
    return this.renderTarget ? this.renderTarget.texture : this.dummyColorTex;
  }

  public getDepthTexture(): THREE.Texture {
    return this.depthTexture ?? this.dummyDepthTex;
  }

  public setQualityScale(scale: number, viewW: number, viewH: number): void {
    const nextScale = Math.max(0, scale);
    this.scale = nextScale;
    if (nextScale <= 0) {
      this.disposeRenderTargets();
      this.width = 0;
      this.height = 0;
      return;
    }

    const maxW = nextScale >= 0.7 ? 1280 : 960;
    const maxH = nextScale >= 0.7 ? 720 : 540;
    const w = Math.max(64, Math.min(maxW, Math.round(Math.max(1, viewW) * nextScale)));
    const h = Math.max(64, Math.min(maxH, Math.round(Math.max(1, viewH) * nextScale)));
    if (w === this.width && h === this.height && this.renderTarget !== null && this.depthTexture !== null) {
      return;
    }

    this.disposeRenderTargets();
    this.width = w;
    this.height = h;

    const depthTexture = new THREE.DepthTexture(w, h, THREE.UnsignedIntType);
    depthTexture.minFilter = THREE.NearestFilter;
    depthTexture.magFilter = THREE.NearestFilter;
    depthTexture.generateMipmaps = false;
    this.depthTexture = depthTexture;

    this.renderTarget = new THREE.WebGLRenderTarget(w, h, {
      type: THREE.HalfFloatType,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: true,
      stencilBuffer: false,
      depthTexture,
    });
    this.renderTarget.texture.generateMipmaps = false;
  }

  public render(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    mainCamera: THREE.PerspectiveCamera,
    waterMesh: THREE.Object3D,
    extraHide: THREE.Object3D[] = []
  ): boolean {
    if (!this.renderTarget || !this.depthTexture || this.scale <= 0 || mainCamera.position.y <= 0.08) {
      return false;
    }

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
      renderer.clippingPlanes = [];
      renderer.xr.enabled = false;

      renderer.setRenderTarget(this.renderTarget);
      renderer.clear();
      renderer.render(scene, mainCamera);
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

  private disposeRenderTargets(): void {
    this.renderTarget?.dispose();
    this.renderTarget = null;
    this.depthTexture?.dispose();
    this.depthTexture = null;
  }

  public dispose(): void {
    this.disposeRenderTargets();
    this.dummyColorTex.dispose();
    this.dummyDepthTex.dispose();
  }
}
