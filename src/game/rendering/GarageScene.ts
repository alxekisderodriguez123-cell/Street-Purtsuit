import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

const MIN_ORBIT_PITCH = 0.14;
const MAX_ORBIT_PITCH = 0.50;
const MIN_ORBIT_RADIUS = 5.05;
const MAX_ORBIT_RADIUS = 6.55;
const DEFAULT_ORBIT_YAW = 0.64;
const DEFAULT_ORBIT_PITCH = 0.24;
const DEFAULT_ORBIT_RADIUS = 5.95;

/**
 * Phase 09 — Modern Industrial Automotive Workshop / Showroom Garage.
 * Hosts the EXACT real player VehicleMesh on an illuminated rotating turntable.
 * Zero duplicated car geometry, zero WebGL context duplication, bounded camera orbit.
 */
export class GarageScene {
  public readonly scene: THREE.Scene;
  public readonly camera: THREE.PerspectiveCamera;
  public readonly turntable = new THREE.Group();
  public pmremEnv: THREE.WebGLRenderTarget | null = null;
  private pmremReady = false;

  private orbitYaw = DEFAULT_ORBIT_YAW;
  private orbitPitch = DEFAULT_ORBIT_PITCH;
  private orbitRadius = DEFAULT_ORBIT_RADIUS;
  private targetYaw = DEFAULT_ORBIT_YAW;
  private targetPitch = DEFAULT_ORBIT_PITCH;
  private targetRadius = DEFAULT_ORBIT_RADIUS;
  private isDragging = false;
  private idleTimer = 0;

  private readonly keyLight: THREE.DirectionalLight;
  private readonly disposables: Array<THREE.BufferGeometry | THREE.Material | THREE.Texture> = [];
  private readonly targetLook = new THREE.Vector3(0, 0.44, 0);

  constructor(renderer: THREE.WebGLRenderer, aspect: number, isSoftwareGl: boolean) {
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x0c1118);
    this.scene.fog = new THREE.FogExp2(0x0c1118, 0.028);
    this.scene.environmentIntensity = 0.78;

    this.camera = new THREE.PerspectiveCamera(44, Math.max(0.5, aspect), 0.2, 60);
    this.updateCameraTransform(true);

    // --- Lighting Rig (warm-neutral overhead softboxes + cool industrial edge rim) ---
    const hemi = new THREE.HemisphereLight(0xd4e2f7, 0x1c2028, 0.65);
    this.scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xfff1dc, 1.85);
    this.keyLight = keyLight;
    keyLight.position.set(5.8, 9.2, 6.5);
    if (!isSoftwareGl) {
      keyLight.castShadow = true;
      keyLight.shadow.mapSize.set(512, 512);
      keyLight.shadow.camera.near = 2;
      keyLight.shadow.camera.far = 28;
      const d = 6.5;
      keyLight.shadow.camera.left = -d;
      keyLight.shadow.camera.right = d;
      keyLight.shadow.camera.top = d;
      keyLight.shadow.camera.bottom = -d;
      keyLight.shadow.bias = -0.0004;
      keyLight.shadow.normalBias = 0.02;
    }
    this.scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x7ca7e8, 0.95);
    rimLight.position.set(-7.5, 4.4, -7.2);
    this.scene.add(rimLight);

    const warmBounce = new THREE.PointLight(0xffcb8c, 16, 16, 1.6);
    warmBounce.position.set(0, 4.6, 0);
    this.scene.add(warmBounce);

    const frontFill = new THREE.PointLight(0xdcebff, 9, 14, 1.5);
    frontFill.position.set(4.5, 2.2, 5.8);
    this.scene.add(frontFill);

    // --- Workshop Floor (sealed industrial polished concrete) ---
    const concreteTex = this.createIndustrialConcreteTexture();
    this.disposables.push(concreteTex);

    const floorGeo = new THREE.CircleGeometry(18, 48);
    const floorMat = new THREE.MeshStandardMaterial({
      map: concreteTex,
      color: 0x3b424d,
      roughness: 0.42,
      metalness: 0.16,
      envMapIntensity: 0.48,
    });
    const floor = new THREE.Mesh(floorGeo, floorMat);
    floor.rotation.x = -Math.PI * 0.5;
    floor.receiveShadow = true;
    this.scene.add(floor);
    this.disposables.push(floorGeo, floorMat);

    // --- Illuminated Rotating Display Turntable (flush & clean) ---
    this.turntable.position.set(0, 0.08, 0);
    this.scene.add(this.turntable);

    const plinthGeo = new THREE.CylinderGeometry(3.48, 3.68, 0.08, 64);
    const plinthMat = new THREE.MeshStandardMaterial({
      color: 0x1b212a,
      roughness: 0.28,
      metalness: 0.55,
      envMapIntensity: 0.72,
    });
    const plinth = new THREE.Mesh(plinthGeo, plinthMat);
    plinth.position.y = -0.04;
    plinth.receiveShadow = true;
    this.turntable.add(plinth);
    this.disposables.push(plinthGeo, plinthMat);

    // Subtle crisp amber-orange ring accent around the turntable perimeter
    const ringGeo = new THREE.RingGeometry(3.48, 3.55, 64);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0xff7b29,
      transparent: true,
      opacity: 0.62,
      side: THREE.DoubleSide,
    });
    const ring = new THREE.Mesh(ringGeo, ringMat);
    ring.rotation.x = -Math.PI * 0.5;
    ring.position.y = 0.002;
    this.turntable.add(ring);
    this.disposables.push(ringGeo, ringMat);

    // Subtle outer guide ring flush on concrete floor
    const outerRingGeo = new THREE.RingGeometry(4.18, 4.21, 64);
    const outerRingMat = new THREE.MeshBasicMaterial({
      color: 0x64748b,
      transparent: true,
      opacity: 0.28,
      side: THREE.DoubleSide,
    });
    const outerRing = new THREE.Mesh(outerRingGeo, outerRingMat);
    outerRing.rotation.x = -Math.PI * 0.5;
    outerRing.position.y = 0.004;
    this.scene.add(outerRing);
    this.disposables.push(outerRingGeo, outerRingMat);

    // --- Architectural Workshop Bay Enclosure ---
    const wallMat = new THREE.MeshStandardMaterial({
      color: 0x1e2530,
      roughness: 0.86,
      metalness: 0.14,
    });
    const steelMat = new THREE.MeshStandardMaterial({
      color: 0x141820,
      roughness: 0.44,
      metalness: 0.72,
    });
    const panelMat = new THREE.MeshStandardMaterial({
      color: 0x262f3d,
      roughness: 0.65,
      metalness: 0.35,
    });
    const ledSoftboxMat = new THREE.MeshStandardMaterial({
      color: 0xf4f8ff,
      emissive: 0xeaf2ff,
      emissiveIntensity: 1.55,
      roughness: 0.25,
    });
    const warmAccentStripMat = new THREE.MeshStandardMaterial({
      color: 0xffb36b,
      emissive: 0xff7b29,
      emissiveIntensity: 1.1,
      roughness: 0.3,
    });
    this.disposables.push(wallMat, steelMat, panelMat, ledSoftboxMat, warmAccentStripMat);

    // Cylindrical curved architectural back wall bay (prevents hard black void at any orbit angle)
    const bayWallGeo = new THREE.CylinderGeometry(12.2, 12.2, 7.6, 40, 1, true);
    const bayWallMat = new THREE.MeshStandardMaterial({
      color: 0x1b212b,
      roughness: 0.9,
      metalness: 0.12,
      side: THREE.BackSide,
    });
    const bayWall = new THREE.Mesh(bayWallGeo, bayWallMat);
    bayWall.position.y = 3.8;
    this.scene.add(bayWall);
    this.disposables.push(bayWallGeo, bayWallMat);

    // Perimeter steel columns
    const colGeo = new THREE.BoxGeometry(0.44, 7.6, 0.44);
    const colCount = 12;
    for (let i = 0; i < colCount; i++) {
      const a = (i / colCount) * Math.PI * 2;
      const col = new THREE.Mesh(colGeo, steelMat);
      col.position.set(Math.sin(a) * 11.75, 3.8, Math.cos(a) * 11.75);
      col.rotation.y = a;
      this.scene.add(col);
    }
    this.disposables.push(colGeo);

    // Horizontal workshop wall dado band (subtle architectural grounding)
    const dadoGeo = new THREE.CylinderGeometry(12.02, 12.02, 1.35, 40, 1, true);
    const dadoMat = new THREE.MeshStandardMaterial({
      color: 0x131820,
      roughness: 0.72,
      metalness: 0.28,
      side: THREE.BackSide,
    });
    const dado = new THREE.Mesh(dadoGeo, dadoMat);
    dado.position.y = 0.675;
    this.scene.add(dado);
    this.disposables.push(dadoGeo, dadoMat);

    // Subtle horizontal orange workshop trim strip at dado top
    const trimGeo = new THREE.TorusGeometry(11.98, 0.024, 6, 48);
    const trim = new THREE.Mesh(trimGeo, warmAccentStripMat);
    trim.rotation.x = Math.PI * 0.5;
    trim.position.y = 1.36;
    this.scene.add(trim);
    this.disposables.push(trimGeo);

    // Workshop tool cabinets / bays recessed cleanly along back arc
    const cabinetGeo = new THREE.BoxGeometry(2.6, 1.9, 0.65);
    const bayAngles = [-Math.PI * 0.85, -Math.PI * 0.62, Math.PI * 0.62, Math.PI * 0.85];
    for (const a of bayAngles) {
      const cab = new THREE.Mesh(cabinetGeo, panelMat);
      cab.position.set(Math.sin(a) * 11.4, 0.95, Math.cos(a) * 11.4);
      cab.rotation.y = a + Math.PI;
      this.scene.add(cab);
    }
    this.disposables.push(cabinetGeo);

    // Overhead dark ceiling truss ring + 3 automotive detailing LED lightbars
    const ceilingGeo = new THREE.CircleGeometry(12.4, 40);
    const ceiling = new THREE.Mesh(ceilingGeo, wallMat);
    ceiling.rotation.x = Math.PI * 0.5;
    ceiling.position.y = 7.5;
    this.scene.add(ceiling);
    this.disposables.push(ceilingGeo);

    const beamGeo = new THREE.BoxGeometry(10.8, 0.22, 0.26);
    const softboxGeo = new THREE.BoxGeometry(6.8, 0.08, 0.52);
    const lightZOffsets = [-2.6, 0, 2.6];
    for (const zOff of lightZOffsets) {
      const beam = new THREE.Mesh(beamGeo, steelMat);
      beam.position.set(0, 6.2, zOff);
      this.scene.add(beam);

      const softbox = new THREE.Mesh(softboxGeo, ledSoftboxMat);
      softbox.position.set(0, 6.04, zOff);
      this.scene.add(softbox);
    }
    this.disposables.push(beamGeo, softboxGeo);
  }

  private createIndustrialConcreteTexture(): THREE.CanvasTexture {
    const size = 256;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d')!;

    ctx.fillStyle = '#505866';
    ctx.fillRect(0, 0, size, size);

    // Subtle concrete aggregate speckling
    let seed = 1337;
    const rand = () => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };
    for (let i = 0; i < 2400; i++) {
      const x = rand() * size;
      const y = rand() * size;
      const s = 1 + rand() * 2.4;
      const v = Math.floor(68 + rand() * 34);
      ctx.fillStyle = `rgba(${v},${v + 4},${v + 10},0.22)`;
      ctx.fillRect(x, y, s, s);
    }

    // Crisp floor expansion joints
    ctx.strokeStyle = 'rgba(20,25,34,0.38)';
    ctx.lineWidth = 2;
    ctx.strokeRect(0, 0, size, size);
    ctx.beginPath();
    ctx.moveTo(size * 0.5, 0);
    ctx.lineTo(size * 0.5, size);
    ctx.moveTo(0, size * 0.5);
    ctx.lineTo(size, size * 0.5);
    ctx.stroke();

    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(6, 6);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  public setDragging(dragging: boolean): void {
    this.isDragging = dragging;
    if (dragging) {
      this.idleTimer = 0;
    }
  }

  public orbit(deltaX: number, deltaY: number): void {
    this.targetYaw -= deltaX * 0.0068;
    this.targetPitch = THREE.MathUtils.clamp(
      this.targetPitch + deltaY * 0.0042,
      MIN_ORBIT_PITCH,
      MAX_ORBIT_PITCH
    );
    this.idleTimer = 0;
  }

  public zoom(delta: number): void {
    this.targetRadius = THREE.MathUtils.clamp(
      this.targetRadius + delta * 0.004,
      MIN_ORBIT_RADIUS,
      MAX_ORBIT_RADIUS
    );
  }

  public resetCamera(): void {
    this.targetYaw = DEFAULT_ORBIT_YAW;
    this.targetPitch = DEFAULT_ORBIT_PITCH;
    this.targetRadius = DEFAULT_ORBIT_RADIUS;
    this.idleTimer = 0;
    this.updateCameraTransform(true);
  }

  public setAspect(aspect: number): void {
    this.camera.aspect = Math.max(0.5, aspect);
    this.camera.updateProjectionMatrix();
  }

  private updateCameraTransform(snap: boolean): void {
    if (snap) {
      this.orbitYaw = this.targetYaw;
      this.orbitPitch = this.targetPitch;
      this.orbitRadius = this.targetRadius;
    }
    const cosP = Math.cos(this.orbitPitch);
    const x = Math.sin(this.orbitYaw) * cosP * this.orbitRadius;
    const y = Math.max(1.05, 0.78 + Math.sin(this.orbitPitch) * this.orbitRadius);
    const z = Math.cos(this.orbitYaw) * cosP * this.orbitRadius;
    this.camera.position.set(x, y, z);
    this.camera.lookAt(this.targetLook);
  }

  public update(dt: number, autoRotate: boolean): void {
    const safeDt = Math.min(0.05, Math.max(0.001, dt));

    if (!this.isDragging) {
      this.idleTimer += safeDt;
      if (autoRotate && this.idleTimer > 1.8) {
        this.turntable.rotation.y += safeDt * 0.22;
      }
    }

    const damp = 8.5;
    this.orbitYaw = THREE.MathUtils.damp(this.orbitYaw, this.targetYaw, damp, safeDt);
    this.orbitPitch = THREE.MathUtils.damp(this.orbitPitch, this.targetPitch, damp, safeDt);
    this.orbitRadius = THREE.MathUtils.damp(this.orbitRadius, this.targetRadius, damp, safeDt);
    this.updateCameraTransform(false);
  }

  public isEnvironmentReady(): boolean {
    return this.pmremReady;
  }

  /**
   * Lazily generates the studio-industrial PMREM reflection map after first paint
   * so app startup never blocks on RoomEnvironment cubemap baking.
   */
  public ensureEnvironment(renderer: THREE.WebGLRenderer): boolean {
    if (this.pmremReady) return false;
    this.pmremReady = true;
    const pmremGen = new THREE.PMREMGenerator(renderer);
    const roomEnv = new RoomEnvironment();
    this.pmremEnv = pmremGen.fromScene(roomEnv, 0.04);
    roomEnv.dispose();
    pmremGen.dispose();
    this.scene.environment = this.pmremEnv.texture;
    return true;
  }

  public setQualityShadows(enabled: boolean, mapSize: number): void {
    this.keyLight.castShadow = enabled;
    if (enabled && (this.keyLight.shadow.mapSize.width !== mapSize || this.keyLight.shadow.mapSize.height !== mapSize)) {
      this.keyLight.shadow.mapSize.set(mapSize, mapSize);
      this.keyLight.shadow.map?.dispose();
      this.keyLight.shadow.map = null;
    }
  }

  public dispose(): void {
    this.keyLight.shadow.map?.dispose();
    this.keyLight.shadow.map = null;
    this.pmremEnv?.dispose();
    this.pmremEnv = null;
    this.disposables.forEach((d) => d.dispose());
  }
}
