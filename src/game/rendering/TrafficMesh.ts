import * as THREE from 'three';
import type { TrafficCategory, VehiclePhysicsState } from '../types';
import { TRAFFIC_CATALOG, type TrafficArchetypeSpec } from '../traffic/TrafficCatalog';
import { VehicleMesh, type RenderPoseOverride } from './VehicleMesh';

interface TrafficWheelRig {
  pivot: THREE.Group;
  spin: THREE.Group;
  baseX: number;
  baseY: number;
  baseZ: number;
}

let sharedTrafficMats: {
  darkTrimMat: THREE.MeshStandardMaterial;
  glassMat: THREE.MeshPhysicalMaterial;
  chromeMat: THREE.MeshStandardMaterial;
  tireMat: THREE.MeshStandardMaterial;
  rimMat: THREE.MeshStandardMaterial;
  amberMat: THREE.MeshStandardMaterial;
  shadowMat: THREE.MeshBasicMaterial;
  helmetMat: THREE.MeshPhysicalMaterial;
  jacketMat: THREE.MeshStandardMaterial;
} | null = null;

function getSharedTrafficMaterials() {
  if (!sharedTrafficMats) {
    sharedTrafficMats = {
      darkTrimMat: new THREE.MeshStandardMaterial({
        color: 0x11161f,
        roughness: 0.82,
        metalness: 0.15,
      }),
      glassMat: new THREE.MeshPhysicalMaterial({
        color: 0x0b1624,
        roughness: 0.10,
        metalness: 0.20,
        clearcoat: 0.72,
        clearcoatRoughness: 0.14,
        envMapIntensity: 0.72,
        transparent: true,
        opacity: 0.86,
      }),
      chromeMat: new THREE.MeshStandardMaterial({
        color: 0xcbd5e1,
        roughness: 0.26,
        metalness: 0.82,
        envMapIntensity: 0.78,
      }),
      tireMat: new THREE.MeshStandardMaterial({
        color: 0x15181e,
        roughness: 0.88,
        metalness: 0.08,
      }),
      rimMat: new THREE.MeshStandardMaterial({
        color: 0x94a3b8,
        roughness: 0.34,
        metalness: 0.78,
        envMapIntensity: 0.75,
      }),
      amberMat: new THREE.MeshStandardMaterial({
        color: 0xf59e0b,
        emissive: 0xf59e0b,
        emissiveIntensity: 1.8,
        roughness: 0.2,
      }),
      shadowMat: new THREE.MeshBasicMaterial({
        color: 0x000000,
        transparent: true,
        opacity: 0.48,
        depthWrite: false,
      }),
      jacketMat: new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.72 }),
      helmetMat: new THREE.MeshPhysicalMaterial({
        color: 0xf1f5f9,
        roughness: 0.28,
        metalness: 0.22,
        clearcoat: 0.65,
        clearcoatRoughness: 0.18,
        envMapIntensity: 0.50,
      }),
    };
  }
  return sharedTrafficMats;
}

/**
 * Lightweight, high-detail pooled 3D meshes for urban traffic vehicles:
 * - sedan (4-door notchback with cabin, lights & 4 wheels)
 * - suv_van (tall delivery van / SUV with side panels & roof line)
 * - pickup (work pickup truck with open cargo bed)
 * - box_truck (cab-over cargo truck with tall freight box & marker lights)
 * - motorcycle (sport street bike with twin spoked wheels, fairing, rider & helmet)
 */
export class TrafficMesh {
  public readonly category: TrafficCategory;
  public readonly spec: TrafficArchetypeSpec;
  public readonly root = new THREE.Group();
  private readonly chassisPivot = new THREE.Group();
  private readonly bodyGroup = new THREE.Group();
  private readonly wheels: TrafficWheelRig[] = [];

  private readonly paintMat: THREE.MeshPhysicalMaterial;
  private readonly headlightMat: THREE.MeshStandardMaterial;
  private readonly taillightMat: THREE.MeshStandardMaterial;
  private readonly disposables: Array<THREE.BufferGeometry | THREE.Material> = [];
  private envHeadlightsOn = true;
  private envHeadlightScale = 1.0;
  private envTailGlowScale = 1.0;

  constructor(category: TrafficCategory, paintHex: number) {
    this.category = category;
    this.spec = TRAFFIC_CATALOG[category];
    this.root.add(this.chassisPivot);
    this.chassisPivot.add(this.bodyGroup);

    const shared = getSharedTrafficMaterials();
    const { darkTrimMat, glassMat, chromeMat, tireMat, rimMat, amberMat, shadowMat } = shared;

    this.paintMat = new THREE.MeshPhysicalMaterial({
      color: paintHex,
      roughness: category === 'box_truck' ? 0.44 : 0.34,
      metalness: category === 'box_truck' ? 0.20 : 0.26,
      clearcoat: category === 'box_truck' ? 0.35 : 0.64,
      clearcoatRoughness: category === 'box_truck' ? 0.22 : 0.20,
      reflectivity: 0.58,
      envMapIntensity: category === 'box_truck' ? 0.45 : 0.50,
    });
    const cargoMat = new THREE.MeshStandardMaterial({
      color: category === 'box_truck' ? paintHex : 0xe2e8f0,
      roughness: 0.62,
      metalness: 0.12,
    });
    this.headlightMat = new THREE.MeshStandardMaterial({
      color: 0xfff8e7,
      emissive: 0xffe9b5,
      emissiveIntensity: 3.4,
      roughness: 0.15,
    });
    this.taillightMat = new THREE.MeshStandardMaterial({
      color: 0xff2b2b,
      emissive: 0xff1e1e,
      emissiveIntensity: 2.2,
      roughness: 0.18,
    });

    this.disposables.push(this.paintMat, cargoMat, this.headlightMat, this.taillightMat);

    const addBox = (
      w: number,
      h: number,
      l: number,
      x: number,
      y: number,
      z: number,
      mat: THREE.Material,
      rx = 0
    ) => {
      const g = new THREE.BoxGeometry(w, h, l);
      this.disposables.push(g);
      const m = new THREE.Mesh(g, mat);
      m.position.set(x, y, z);
      if (rx !== 0) m.rotation.x = rx;
      this.bodyGroup.add(m);
      return m;
    };

    const shadowGeo = new THREE.PlaneGeometry(this.spec.widthM * 1.02, this.spec.lengthM * 1.02);
    shadowGeo.rotateX(-Math.PI * 0.5);
    this.disposables.push(shadowGeo);
    const shadow = new THREE.Mesh(shadowGeo, shadowMat);
    shadow.position.y = 0.03;
    this.root.add(shadow);

    const cfg = this.spec.physics;
    const addWheel = (x: number, y: number, z: number, radius: number, width: number) => {
      const pivot = new THREE.Group();
      pivot.position.set(x, y, z);
      const spin = new THREE.Group();
      pivot.add(spin);

      const tg = new THREE.CylinderGeometry(radius, radius, width, 16);
      tg.rotateZ(Math.PI * 0.5);
      const rg = new THREE.CylinderGeometry(radius * 0.58, radius * 0.58, width + 0.015, 12);
      rg.rotateZ(Math.PI * 0.5);
      this.disposables.push(tg, rg);

      spin.add(new THREE.Mesh(tg, tireMat));
      spin.add(new THREE.Mesh(rg, rimMat));
      this.chassisPivot.add(pivot);
      this.wheels.push({ pivot, spin, baseX: x, baseY: y, baseZ: z });
    };

    if (category === 'motorcycle') {
      // Twin centered wheels + streamlined motorcycle fairing + rider
      const wr = cfg.wheelRadius;
      addWheel(0, wr, -cfg.wheelbase * 0.5, wr, cfg.wheelWidth);
      addWheel(0, wr, cfg.wheelbase * 0.5, wr, cfg.wheelWidth);

      // Chassis / engine block / fuel tank / tail cowl
      addBox(0.28, 0.36, 1.18, 0, 0.56, 0.04, darkTrimMat);
      addBox(0.36, 0.24, 0.62, 0, 0.80, -0.20, this.paintMat);
      addBox(0.34, 0.26, 0.52, 0, 0.78, -0.58, this.paintMat, 0.26); // nose cowl
      addBox(0.28, 0.22, 0.20, 0, 0.94, -0.56, glassMat, -0.45); // windscreen
      addBox(0.24, 0.14, 0.52, 0, 0.74, 0.42, darkTrimMat); // seat
      addBox(0.18, 0.14, 0.42, 0, 0.80, 0.62, this.paintMat, -0.18); // tail cowl
      // Twin front forks + handlebar
      addBox(0.06, 0.62, 0.07, -0.12, 0.58, -0.62, chromeMat, 0.32);
      addBox(0.06, 0.62, 0.07, 0.12, 0.58, -0.62, chromeMat, 0.32);
      addBox(0.68, 0.045, 0.05, 0, 0.92, -0.42, chromeMat);
      // Exhaust pipe
      addBox(0.08, 0.09, 0.72, 0.18, 0.40, 0.44, chromeMat, -0.12);
      // Headlight + taillight
      addBox(0.18, 0.11, 0.06, 0, 0.78, -0.84, this.headlightMat);
      addBox(0.16, 0.07, 0.06, 0, 0.82, 0.84, this.taillightMat);

      // Rider torso & glossy helmet (shared materials)
      const helmetGeo = new THREE.SphereGeometry(0.165, 14, 12);
      this.disposables.push(helmetGeo);
      addBox(0.38, 0.46, 0.26, 0, 1.04, 0.12, shared.jacketMat, 0.42);
      const helmet = new THREE.Mesh(helmetGeo, shared.helmetMat);
      helmet.position.set(0, 1.32, -0.02);
      this.bodyGroup.add(helmet);
    } else if (category === 'box_truck') {
      const wr = cfg.wheelRadius;
      const halfT = cfg.trackWidth * 0.5;
      addWheel(-halfT, wr, -2.28, wr, cfg.wheelWidth);
      addWheel(halfT, wr, -2.28, wr, cfg.wheelWidth);
      addWheel(-halfT, wr, 2.05, wr, cfg.wheelWidth * 1.25);
      addWheel(halfT, wr, 2.05, wr, cfg.wheelWidth * 1.25);

      // Heavy steel chassis frame rails & rear bumper
      addBox(1.88, 0.30, 7.05, 0, 0.58, 0, darkTrimMat);
      addBox(2.36, 0.20, 0.22, 0, 0.50, 3.56, chromeMat);
      addBox(2.26, 0.28, 0.22, 0, 0.54, -3.52, darkTrimMat);

      // Cab-over truck cab (front)
      addBox(2.24, 1.85, 1.82, 0, 1.56, -2.56, this.paintMat);
      addBox(2.08, 0.80, 0.12, 0, 1.98, -3.44, glassMat, -0.08);
      addBox(1.42, 0.52, 0.10, 0, 1.04, -3.48, chromeMat);
      // Tall cargo freight container (rear)
      addBox(2.38, 2.28, 4.98, 0, 1.96, 0.96, cargoMat);
      addBox(2.40, 0.10, 5.00, 0, 3.12, 0.96, chromeMat);
      // Side mirrors
      addBox(0.10, 0.36, 0.14, -1.24, 1.92, -3.02, darkTrimMat);
      addBox(0.10, 0.36, 0.14, 1.24, 1.92, -3.02, darkTrimMat);
      // Amber roof clearance markers
      addBox(0.14, 0.08, 0.08, -0.82, 3.14, -1.52, amberMat);
      addBox(0.14, 0.08, 0.08, 0, 3.14, -1.52, amberMat);
      addBox(0.14, 0.08, 0.08, 0.82, 3.14, -1.52, amberMat);
      // Headlights & Taillights
      addBox(0.36, 0.18, 0.08, -0.84, 0.86, -3.48, this.headlightMat);
      addBox(0.36, 0.18, 0.08, 0.84, 0.86, -3.48, this.headlightMat);
      addBox(0.38, 0.16, 0.08, -0.88, 0.72, 3.56, this.taillightMat);
      addBox(0.38, 0.16, 0.08, 0.88, 0.72, 3.56, this.taillightMat);
    } else if (category === 'suv_van') {
      const wr = cfg.wheelRadius;
      const halfT = cfg.trackWidth * 0.5;
      const lf = cfg.wheelbase * 0.5;
      addWheel(-halfT, wr, -lf, wr, cfg.wheelWidth);
      addWheel(halfT, wr, -lf, wr, cfg.wheelWidth);
      addWheel(-halfT, wr, lf, wr, cfg.wheelWidth);
      addWheel(halfT, wr, lf, wr, cfg.wheelWidth);

      addBox(1.98, 0.74, 4.88, 0, 0.68, 0, this.paintMat);
      addBox(1.92, 0.30, 4.96, 0, 0.34, 0, darkTrimMat);
      addBox(1.80, 0.78, 3.15, 0, 1.42, 0.42, this.paintMat);
      addBox(1.76, 0.58, 0.14, 0, 1.38, -1.26, glassMat, -0.34);
      addBox(1.84, 0.52, 2.75, 0, 1.40, 0.52, glassMat);
      addBox(1.24, 0.30, 0.08, 0, 0.62, -2.46, darkTrimMat);
      addBox(0.32, 0.16, 0.08, -0.74, 0.74, -2.46, this.headlightMat);
      addBox(0.32, 0.16, 0.08, 0.74, 0.74, -2.46, this.headlightMat);
      addBox(0.24, 0.34, 0.08, -0.84, 0.92, 2.46, this.taillightMat);
      addBox(0.24, 0.34, 0.08, 0.84, 0.92, 2.46, this.taillightMat);
    } else if (category === 'pickup') {
      const wr = cfg.wheelRadius;
      const halfT = cfg.trackWidth * 0.5;
      const lf = cfg.wheelbase * 0.5;
      addWheel(-halfT, wr, -lf, wr, cfg.wheelWidth);
      addWheel(halfT, wr, -lf, wr, cfg.wheelWidth);
      addWheel(-halfT, wr, lf, wr, cfg.wheelWidth);
      addWheel(halfT, wr, lf, wr, cfg.wheelWidth);

      // Lower chassis + front hood
      addBox(2.02, 0.62, 5.20, 0, 0.66, 0, this.paintMat);
      addBox(1.98, 0.24, 5.26, 0, 0.36, 0, darkTrimMat);
      // Crew cab
      addBox(1.88, 0.74, 1.95, 0, 1.32, -0.35, this.paintMat);
      addBox(1.78, 0.56, 0.12, 0, 1.28, -1.36, glassMat, -0.28);
      addBox(1.90, 0.50, 1.55, 0, 1.30, -0.32, glassMat);
      // Open bed rails + dark interior liner
      addBox(1.66, 0.12, 1.90, 0, 0.92, 1.55, darkTrimMat);
      addBox(0.14, 0.42, 1.95, -0.92, 1.12, 1.55, this.paintMat);
      addBox(0.14, 0.42, 1.95, 0.92, 1.12, 1.55, this.paintMat);
      addBox(1.98, 0.46, 0.12, 0, 1.08, 2.54, this.paintMat);
      // Grille + Lights
      addBox(1.28, 0.34, 0.10, 0, 0.68, -2.62, chromeMat);
      addBox(0.32, 0.18, 0.08, -0.78, 0.74, -2.62, this.headlightMat);
      addBox(0.32, 0.18, 0.08, 0.78, 0.74, -2.62, this.headlightMat);
      addBox(0.22, 0.32, 0.08, -0.88, 0.90, 2.62, this.taillightMat);
      addBox(0.22, 0.32, 0.08, 0.88, 0.90, 2.62, this.taillightMat);
    } else {
      // 'sedan'
      const wr = cfg.wheelRadius;
      const halfT = cfg.trackWidth * 0.5;
      const lf = cfg.wheelbase * 0.5;
      addWheel(-halfT, wr, -lf, wr, cfg.wheelWidth);
      addWheel(halfT, wr, -lf, wr, cfg.wheelWidth);
      addWheel(-halfT, wr, lf, wr, cfg.wheelWidth);
      addWheel(halfT, wr, lf, wr, cfg.wheelWidth);

      addBox(1.84, 0.54, 4.44, 0, 0.52, 0, this.paintMat);
      addBox(1.78, 0.22, 4.48, 0, 0.25, 0, darkTrimMat);
      addBox(1.58, 0.56, 2.08, 0, 1.04, 0.14, this.paintMat);
      addBox(1.52, 0.44, 0.12, 0, 1.00, -0.96, glassMat, -0.48);
      addBox(1.62, 0.42, 1.72, 0, 1.02, 0.16, glassMat);
      addBox(1.05, 0.22, 0.08, 0, 0.44, -2.23, darkTrimMat);
      addBox(0.32, 0.14, 0.08, -0.68, 0.56, -2.22, this.headlightMat);
      addBox(0.32, 0.14, 0.08, 0.68, 0.56, -2.22, this.headlightMat);
      addBox(0.38, 0.14, 0.08, -0.68, 0.62, 2.23, this.taillightMat);
      addBox(0.38, 0.14, 0.08, 0.68, 0.62, 2.23, this.taillightMat);
    }
  }

  public setPaintColor(paintHex: number): void {
    this.paintMat.color.setHex(paintHex);
  }

  public setEnvironmentLighting(
    headlightsOn: boolean,
    headlightScale: number,
    tailGlowScale: number
  ): void {
    this.envHeadlightsOn = headlightsOn;
    this.envHeadlightScale = headlightScale;
    this.envTailGlowScale = tailGlowScale;
  }

  public syncFromPhysics(state: VehiclePhysicsState, roadSlope = 0, pose?: RenderPoseOverride): void {
    const px = pose ? pose.x : state.x;
    const py = pose ? pose.y : state.y;
    const pz = pose ? pose.z : state.z;
    const pyaw = pose ? pose.yaw : state.yaw;
    const prollAngle = pose ? pose.rollAngle : state.rollAngle;
    const ppitchFlip = pose ? pose.pitchFlipAngle : state.pitchFlipAngle;
    const pheave = pose ? pose.heave : state.heave;
    const ppitch = pose ? pose.pitch : state.pitch;
    const proll = pose ? pose.roll : state.roll;
    const pbounceY = pose ? pose.bounceY : state.bounceY;

    this.root.position.set(px, py + Math.max(0, pbounceY), pz);
    const slopePitch = Math.atan(roadSlope) * 0.9;
    this.root.rotation.order = 'YXZ';
    this.root.rotation.set(slopePitch, pyaw, 0);

    const cfg = this.spec.physics;
    const rollLift = VehicleMesh.computeRolloverLift(
      prollAngle,
      ppitchFlip,
      cfg.colliderHalfWidth,
      cfg.colliderHalfLength,
      this.spec.heightM
    );
    this.chassisPivot.position.y = rollLift;
    this.chassisPivot.rotation.order = 'YXZ';
    this.chassisPivot.rotation.set(ppitchFlip, 0, prollAngle);

    this.bodyGroup.position.set(0, pheave, 0);
    this.bodyGroup.rotation.set(ppitch, 0, -proll);

    const isDead = state.isDestroyed;
    this.headlightMat.emissiveIntensity = isDead
      ? 0
      : this.envHeadlightsOn
      ? 3.4 * this.envHeadlightScale
      : 0.35;
    const braking = state.brakeActive > 0.15 && !isDead;
    this.taillightMat.emissiveIntensity = isDead
      ? 0
      : (braking ? 4.8 : 2.1) * Math.max(0.55, this.envTailGlowScale);

    const steer = state.frontSteerAngle;
    const spin = state.wheels[0].spinAngle;
    for (let i = 0; i < this.wheels.length; i++) {
      const w = this.wheels[i];
      w.pivot.position.set(w.baseX, w.baseY, w.baseZ);
      const isFront = w.baseZ < 0;
      w.pivot.rotation.y = isFront ? steer : 0;
      w.spin.rotation.x = spin;
    }
  }

  public dispose(): void {
    for (let i = 0; i < this.disposables.length; i++) {
      this.disposables[i].dispose();
    }
  }
}
