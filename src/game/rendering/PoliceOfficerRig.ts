import * as THREE from 'three';
import type { OfficerWeaponState } from '../types';

const _targetLocal = new THREE.Vector3();
const _invMatrix = new THREE.Matrix4();
const _tmpWorldPos = new THREE.Vector3();

export interface OfficerRigOptions {
  driverPos: { x: number; y: number; z: number };
  gunnerPos: { x: number; y: number; z: number };
  windowOutX: number; // +X passenger side lean distance
  windowSillY: number;
}

/**
 * Modular articulated 3D Police Officer pair mounted inside a police vehicle cabin:
 * - Driver seated firmly behind steering wheel (dark navy uniform, tactical vest, helmet/visor)
 * - Passenger tactical gunner whose waist, torso, head, shoulder, elbow, carbine, and muzzle flash
 *   smoothly transition across holding -> raising -> aiming -> firing -> recoil -> returning.
 */
export class PoliceOfficerRig {
  public readonly group = new THREE.Group();
  private readonly gunnerWaist = new THREE.Group();
  private readonly gunnerTorso = new THREE.Group();
  private readonly gunnerHead = new THREE.Group();
  private readonly rightShoulder = new THREE.Group();
  private readonly rightForearm = new THREE.Group();
  private readonly leftShoulder = new THREE.Group();
  private readonly weaponGroup = new THREE.Group();
  private readonly muzzlePoint = new THREE.Object3D();
  private readonly muzzleFlashMesh: THREE.Mesh;
  private readonly muzzleFlashMat: THREE.MeshBasicMaterial;

  private readonly baseGunnerPos: THREE.Vector3;
  private readonly windowOutX: number;
  private readonly windowSillY: number;

  private leanBlend = 0;
  private raiseBlend = 0;
  private recoilAmt = 0;
  private currentAimYaw = 0;
  private currentAimPitch = 0;

  private readonly disposables: Array<THREE.BufferGeometry | THREE.Material> = [];

  constructor(options: OfficerRigOptions) {
    this.baseGunnerPos = new THREE.Vector3(options.gunnerPos.x, options.gunnerPos.y, options.gunnerPos.z);
    this.windowOutX = options.windowOutX;
    this.windowSillY = options.windowSillY;

    const uniformMat = new THREE.MeshStandardMaterial({
      color: 0x162238,
      roughness: 0.78,
      metalness: 0.12,
    });
    const vestMat = new THREE.MeshStandardMaterial({
      color: 0x0b1018,
      roughness: 0.85,
      metalness: 0.18,
    });
    const skinMat = new THREE.MeshStandardMaterial({
      color: 0xc69374,
      roughness: 0.65,
      metalness: 0.04,
    });
    const helmetMat = new THREE.MeshPhysicalMaterial({
      color: 0x111827,
      roughness: 0.25,
      metalness: 0.35,
      clearcoat: 0.6,
    });
    const visorMat = new THREE.MeshStandardMaterial({
      color: 0x1e293b,
      roughness: 0.12,
      metalness: 0.85,
    });
    const gunMat = new THREE.MeshStandardMaterial({
      color: 0x1a1e24,
      roughness: 0.38,
      metalness: 0.82,
    });
    this.muzzleFlashMat = new THREE.MeshBasicMaterial({
      color: 0xffd27a,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });

    this.disposables.push(uniformMat, vestMat, skinMat, helmetMat, visorMat, gunMat, this.muzzleFlashMat);

    // --- Shared geometries ---
    const torsoGeo = new THREE.BoxGeometry(0.24, 0.30, 0.15);
    const vestGeo = new THREE.BoxGeometry(0.255, 0.23, 0.165);
    const headGeo = new THREE.SphereGeometry(0.088, 12, 10);
    const helmetGeo = new THREE.SphereGeometry(0.098, 12, 10, 0, Math.PI * 2, 0, Math.PI * 0.62);
    const visorGeo = new THREE.BoxGeometry(0.145, 0.048, 0.06);
    const upperArmGeo = new THREE.BoxGeometry(0.072, 0.19, 0.072);
    const forearmGeo = new THREE.BoxGeometry(0.062, 0.18, 0.062);

    // --- 1. Police Driver (seated left side gripping steering wheel) ---
    const driver = new THREE.Group();
    driver.position.set(options.driverPos.x, options.driverPos.y, options.driverPos.z);

    const dTorso = new THREE.Mesh(torsoGeo, uniformMat);
    dTorso.position.set(0, 0.16, 0);
    const dVest = new THREE.Mesh(vestGeo, vestMat);
    dVest.position.set(0, 0.17, 0);

    const dHead = new THREE.Mesh(headGeo, skinMat);
    dHead.position.set(0, 0.38, -0.01);
    const dHelmet = new THREE.Mesh(helmetGeo, helmetMat);
    dHelmet.position.set(0, 0.39, -0.01);
    const dVisor = new THREE.Mesh(visorGeo, visorMat);
    dVisor.position.set(0, 0.39, -0.075);

    const dArmL = new THREE.Mesh(upperArmGeo, uniformMat);
    dArmL.position.set(-0.14, 0.21, -0.10);
    dArmL.rotation.set(0.95, 0, -0.18);
    const dArmR = new THREE.Mesh(upperArmGeo, uniformMat);
    dArmR.position.set(0.14, 0.21, -0.10);
    dArmR.rotation.set(0.95, 0, 0.18);

    driver.add(dTorso, dVest, dHead, dHelmet, dVisor, dArmL, dArmR);
    this.group.add(driver);

    // --- 2. Articulated Tactical Passenger Gunner ---
    this.gunnerWaist.position.copy(this.baseGunnerPos);
    this.gunnerWaist.add(this.gunnerTorso);

    const gTorsoMesh = new THREE.Mesh(torsoGeo, uniformMat);
    gTorsoMesh.position.set(0, 0.16, 0);
    const gVestMesh = new THREE.Mesh(vestGeo, vestMat);
    gVestMesh.position.set(0, 0.17, 0);
    this.gunnerTorso.add(gTorsoMesh, gVestMesh);

    this.gunnerHead.position.set(0, 0.38, -0.01);
    const gHeadMesh = new THREE.Mesh(headGeo, skinMat);
    const gHelmetMesh = new THREE.Mesh(helmetGeo, helmetMat);
    gHelmetMesh.position.set(0, 0.01, 0);
    const gVisorMesh = new THREE.Mesh(visorGeo, visorMat);
    gVisorMesh.position.set(0, 0.01, -0.068);
    this.gunnerHead.add(gHeadMesh, gHelmetMesh, gVisorMesh);
    this.gunnerTorso.add(this.gunnerHead);

    // Right shoulder -> upper arm -> forearm -> carbine weapon -> muzzle flash
    this.rightShoulder.position.set(0.15, 0.27, -0.02);
    const rUpperMesh = new THREE.Mesh(upperArmGeo, uniformMat);
    rUpperMesh.position.set(0, -0.085, 0);
    this.rightShoulder.add(rUpperMesh);

    this.rightForearm.position.set(0, -0.165, 0);
    const rForeMesh = new THREE.Mesh(forearmGeo, uniformMat);
    rForeMesh.position.set(0, -0.075, 0);
    this.rightForearm.add(rForeMesh);
    this.rightShoulder.add(this.rightForearm);

    // Left support arm
    this.leftShoulder.position.set(-0.14, 0.26, -0.03);
    const lUpperMesh = new THREE.Mesh(upperArmGeo, uniformMat);
    lUpperMesh.position.set(0, -0.08, -0.04);
    lUpperMesh.rotation.set(0.75, 0, 0.28);
    this.leftShoulder.add(lUpperMesh);

    // Tactical Carbine Rifle
    const receiverGeo = new THREE.BoxGeometry(0.055, 0.085, 0.36);
    const barrelGeo = new THREE.CylinderGeometry(0.014, 0.016, 0.34, 8);
    barrelGeo.rotateX(Math.PI * 0.5);
    const stockGeo = new THREE.BoxGeometry(0.045, 0.095, 0.17);
    const magGeo = new THREE.BoxGeometry(0.032, 0.13, 0.055);
    const flashGeo = new THREE.ConeGeometry(0.075, 0.26, 6);
    flashGeo.rotateX(-Math.PI * 0.5);

    const receiver = new THREE.Mesh(receiverGeo, gunMat);
    const barrel = new THREE.Mesh(barrelGeo, gunMat);
    barrel.position.set(0, 0.02, -0.32);
    const stock = new THREE.Mesh(stockGeo, vestMat);
    stock.position.set(0, -0.01, 0.23);
    const mag = new THREE.Mesh(magGeo, vestMat);
    mag.position.set(0, -0.08, -0.05);
    mag.rotation.x = 0.2;

    this.muzzlePoint.position.set(0, 0.02, -0.49);
    this.muzzleFlashMesh = new THREE.Mesh(flashGeo, this.muzzleFlashMat);
    this.muzzleFlashMesh.position.set(0, 0.02, -0.58);
    this.muzzleFlashMesh.visible = false;

    this.weaponGroup.position.set(0.01, -0.14, -0.12);
    this.weaponGroup.add(receiver, barrel, stock, mag, this.muzzlePoint, this.muzzleFlashMesh);
    this.rightForearm.add(this.weaponGroup);

    this.gunnerTorso.add(this.rightShoulder, this.leftShoulder);
    this.group.add(this.gunnerWaist);

    this.disposables.push(
      torsoGeo,
      vestGeo,
      headGeo,
      helmetGeo,
      visorGeo,
      upperArmGeo,
      forearmGeo,
      receiverGeo,
      barrelGeo,
      stockGeo,
      magGeo,
      flashGeo
    );
  }

  public update(
    dt: number,
    weaponState: OfficerWeaponState,
    aimWorldX: number,
    aimWorldY: number,
    aimWorldZ: number,
    bodyWorldMatrix: THREE.Matrix4,
    isDisabled: boolean
  ): void {
    const safeDt = Math.min(0.05, Math.max(0.001, dt));

    const targetLean =
      isDisabled || weaponState === 'holding'
        ? 0
        : weaponState === 'returning'
        ? 0.15
        : weaponState === 'raising'
        ? 0.65
        : 1.0;

    const targetRaise =
      isDisabled || weaponState === 'holding'
        ? 0
        : weaponState === 'returning'
        ? 0.1
        : weaponState === 'raising'
        ? 0.55
        : 1.0;

    const targetRecoil = weaponState === 'firing' || weaponState === 'recoil' ? 1.0 : 0.0;

    this.leanBlend = THREE.MathUtils.damp(this.leanBlend, targetLean, 9.5, safeDt);
    this.raiseBlend = THREE.MathUtils.damp(this.raiseBlend, targetRaise, 11.5, safeDt);
    this.recoilAmt = THREE.MathUtils.damp(this.recoilAmt, targetRecoil, weaponState === 'firing' ? 28 : 14, safeDt);

    // Compute aim vector in bodyGroup local space so gunner leans cleanly toward player direction
    _invMatrix.copy(bodyWorldMatrix).invert();
    _targetLocal.set(aimWorldX, aimWorldY, aimWorldZ).applyMatrix4(_invMatrix);

    const dx = _targetLocal.x - (this.baseGunnerPos.x + this.windowOutX * this.leanBlend);
    const dy = _targetLocal.y - (this.baseGunnerPos.y + 0.30);
    const dz = _targetLocal.z - this.baseGunnerPos.z;
    const horiz = Math.max(0.4, Math.hypot(dx, dz));

    // Yaw 0 points along -Z (forward)
    const desiredAimYaw = THREE.MathUtils.clamp(Math.atan2(-dx, -dz), -1.85, 1.85);
    const desiredAimPitch = THREE.MathUtils.clamp(Math.atan2(dy, horiz), -0.45, 0.52);

    this.currentAimYaw = THREE.MathUtils.damp(
      this.currentAimYaw,
      desiredAimYaw * this.leanBlend,
      10,
      safeDt
    );
    this.currentAimPitch = THREE.MathUtils.damp(
      this.currentAimPitch,
      desiredAimPitch * this.raiseBlend,
      10,
      safeDt
    );

    // Lean out slightly through passenger side window & brace upper body above sill
    this.gunnerWaist.position.set(
      this.baseGunnerPos.x + this.windowOutX * this.leanBlend,
      this.baseGunnerPos.y + (this.windowSillY - this.baseGunnerPos.y) * 0.18 * this.leanBlend,
      this.baseGunnerPos.z
    );
    this.gunnerWaist.rotation.set(0, this.currentAimYaw * 0.55, -0.22 * this.leanBlend);

    this.gunnerTorso.rotation.set(
      -0.12 * this.leanBlend,
      this.currentAimYaw * 0.35,
      -0.10 * this.leanBlend
    );
    this.gunnerHead.rotation.set(-this.currentAimPitch * 0.5, this.currentAimYaw * 0.2, 0.12 * this.leanBlend);

    // Arm raising + carbine aiming + recoil kickback
    const recoilPitch = this.recoilAmt * 0.16;
    this.rightShoulder.rotation.set(
      THREE.MathUtils.lerp(0.32, 1.48 + this.currentAimPitch + recoilPitch, this.raiseBlend),
      this.currentAimYaw * 0.2,
      THREE.MathUtils.lerp(0.14, 0.04, this.raiseBlend)
    );
    this.rightForearm.rotation.set(
      THREE.MathUtils.lerp(-1.15, -0.06, this.raiseBlend),
      0,
      0
    );
    this.leftShoulder.rotation.set(
      THREE.MathUtils.lerp(0.15, 0.95 + this.currentAimPitch * 0.6, this.raiseBlend),
      0,
      THREE.MathUtils.lerp(-0.1, 0.35, this.raiseBlend)
    );

    this.weaponGroup.position.z = -0.12 + this.recoilAmt * 0.055;

    const firingNow = !isDisabled && weaponState === 'firing';
    this.muzzleFlashMesh.visible = firingNow;
    if (firingNow) {
      this.muzzleFlashMat.opacity = 0.85 + Math.random() * 0.15;
      const s = 0.85 + Math.random() * 0.55;
      this.muzzleFlashMesh.scale.set(s, s, s * (0.9 + Math.random() * 0.4));
      this.muzzleFlashMesh.rotation.z = Math.random() * Math.PI;
    } else {
      this.muzzleFlashMat.opacity = 0;
    }
  }

  public getMuzzleWorldPosition(out: THREE.Vector3): THREE.Vector3 {
    this.muzzlePoint.getWorldPosition(_tmpWorldPos);
    return out.copy(_tmpWorldPos);
  }

  public dispose(): void {
    this.disposables.forEach((d) => d.dispose());
  }
}
