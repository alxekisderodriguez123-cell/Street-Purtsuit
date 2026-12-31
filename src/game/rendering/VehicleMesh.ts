import * as THREE from 'three';
import type { VehicleConfig } from '../config/vehicleConfig';
import type { VehiclePhysicsState } from '../types';
import {
  buildPoliceHeavySuvModel,
  buildPoliceSportsCarModel,
  buildToyotaPoliceInterceptorModel,
} from './PoliceModels';
import type { PoliceOfficerRig } from './PoliceOfficerRig';
import type { VehicleTextureSet } from './ProceduralTextures';
import {
  buildObsidianHyperModel,
  buildRileyDpModel,
  buildRojoDivaModel,
  type FleetModelMats,
  type PoliceLightbarRig,
} from './VehicleFleetModels';
import {
  addDetailedCockpitInterior,
  addWheelArchFlares,
  buildBeveledAeroShape,
  buildHighDetailWheels,
  createHoneycombGrilleTexture,
} from './VehicleGeoHelpers';
import { PLAYER_EXOTIC_VISUAL, type VehicleVisualConfig } from './VehicleVisualConfig';
import type { OfficerWeaponState } from '../types';

interface WheelRig {
  hubPivot: THREE.Group;
  spinGroup: THREE.Group;
}

export interface RenderPoseOverride {
  x: number;
  y: number;
  z: number;
  yaw: number;
  rollAngle: number;
  pitchFlipAngle: number;
  heave: number;
  pitch: number;
  roll: number;
  bounceY: number;
}

const _skidDummy = new THREE.Object3D();
const _skidWorldPos = new THREE.Vector3();

interface BodyStation {
  z: number;
  halfWidthLow: number;
  halfWidthMid: number;
  halfWidthTop: number;
  yBottom: number;
  yShoulder: number;
  yCenterTop: number;
}

/**
 * Generates a smooth, continuously curved automotive bodywork shell by lofting
 * sculpted cross-sections along the Z axis (front nose -> waist tuck -> rear haunches -> Kammback).
 */
function buildLoftedShellGeometry(
  stations: BodyStation[],
  uSteps = 22,
  hoodSculpt = false
): THREE.BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let s = 0; s < stations.length; s++) {
    const st = stations[s];
    const vCoord = s / (stations.length - 1);

    for (let u = 0; u <= uSteps; u++) {
      // Angle around full cross-section starting at bottom-center (theta = -PI/2)
      const frac = u / uSteps;
      const theta = -Math.PI * 0.5 + frac * Math.PI * 2;
      const side = Math.cos(theta); // -1..+1 left-right
      const vert = Math.sin(theta); // -1 bottom .. +1 top

      let x = 0;
      let y = 0;

      if (vert < 0) {
        // Underbody to lower rocker sill curve
        const t = 1 + vert; // 0 bottom .. 1 midline
        const w = THREE.MathUtils.lerp(st.halfWidthLow * 0.92, st.halfWidthMid, Math.pow(t, 0.55));
        x = Math.sign(side) * Math.pow(Math.abs(side), 0.72) * w;
        y = THREE.MathUtils.lerp(st.yBottom, st.yShoulder * 0.58 + st.yBottom * 0.42, Math.pow(t, 0.7));
      } else {
        // Side panel haunch flare sweeping smoothly into curved hood/deck crest
        const t = vert; // 0 midline .. 1 top crown
        const bulge = Math.sin(t * Math.PI) * 0.055;
        const w = THREE.MathUtils.lerp(st.halfWidthMid, st.halfWidthTop, Math.pow(t, 1.35)) + bulge;
        x = Math.sign(side) * Math.pow(Math.abs(side), 0.78) * w;

        // Slight dip between outer fender crests and center deck/hood valley
        const absSide = Math.abs(side);
        let crestLift = Math.sin(absSide * Math.PI) * 0.032 * Math.pow(t, 0.8);

        // Apex GT-8 continuous hood aero sculpting: V-shaped central valley, raised fender shoulders, crisp prow
        if (hoodSculpt && st.z < -0.94 && st.z > -2.32) {
          const hoodZone = Math.sin(
            THREE.MathUtils.clamp((st.z + 2.28) / 1.32, 0, 1) * Math.PI
          );
          const topWeight = Math.pow(t, 0.75);
          // Raised outer fender shoulders framing the recessed extractor hood
          const fenderRidge = Math.exp(-Math.pow((absSide - 0.68) / 0.22, 2)) * 0.038 * hoodZone;
          // Recessed twin extractor channel valley inside hood
          const ventValley = -Math.exp(-Math.pow((absSide - 0.34) / 0.16, 2)) * 0.026 * hoodZone;
          // Subtle crisp center nose spine leading toward V-emblem
          const centerSpine = Math.exp(-Math.pow(absSide / 0.11, 2)) * 0.016 * hoodZone;
          crestLift += (fenderRidge + ventValley + centerSpine) * topWeight;
        }

        const yMid = st.yShoulder * 0.58 + st.yBottom * 0.42;
        y = THREE.MathUtils.lerp(yMid, st.yCenterTop + crestLift, Math.pow(t, 0.82));
      }

      positions.push(x, y, st.z);
      uvs.push(frac * 2, vCoord * 2);
    }
  }

  const ring = uSteps + 1;
  for (let s = 0; s < stations.length - 1; s++) {
    for (let u = 0; u < uSteps; u++) {
      const a = s * ring + u;
      const b = (s + 1) * ring + u;
      const c = (s + 1) * ring + (u + 1);
      const d = s * ring + (u + 1);
      indices.push(a, d, b, b, d, c);
    }
  }

  // Cap front and rear ends cleanly so no open backfaces show through vents
  const frontCenterIdx = positions.length / 3;
  const st0 = stations[0];
  positions.push(0, (st0.yBottom + st0.yCenterTop) * 0.5, st0.z);
  uvs.push(0.5, 0.5);
  for (let u = 0; u < uSteps; u++) {
    indices.push(frontCenterIdx, u, u + 1);
  }

  const rearCenterIdx = positions.length / 3;
  const stLast = stations[stations.length - 1];
  const lastBase = (stations.length - 1) * ring;
  positions.push(0, (stLast.yBottom + stLast.yCenterTop) * 0.5, stLast.z);
  uvs.push(0.5, 0.5);
  for (let u = 0; u < uSteps; u++) {
    indices.push(rearCenterIdx, lastBase + u + 1, lastBase + u);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Generates a realistic rounded pneumatic tire profile via LatheGeometry.
 */
function buildRoundedTireGeometry(outerRadius: number, width: number): THREE.BufferGeometry {
  const hw = width * 0.5;
  const innerR = outerRadius * 0.66;
  const shoulderR = outerRadius * 0.96;
  const pts: THREE.Vector2[] = [
    new THREE.Vector2(innerR, -hw * 0.88),
    new THREE.Vector2(innerR + 0.04, -hw * 0.98),
    new THREE.Vector2(shoulderR, -hw),
    new THREE.Vector2(outerRadius, -hw * 0.82),
    new THREE.Vector2(outerRadius, hw * 0.82),
    new THREE.Vector2(shoulderR, hw),
    new THREE.Vector2(innerR + 0.04, hw * 0.98),
    new THREE.Vector2(innerR, hw * 0.88),
  ];
  const geo = new THREE.LatheGeometry(pts, 28);
  geo.rotateZ(Math.PI * 0.5);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Generates a beveled trapezoidal hollow exhaust outlet tip matching modern exotic supercars.
 */
function buildExhaustBezelGeometry(scale = 1): THREE.ExtrudeGeometry {
  const outer = new THREE.Shape();
  const w = 0.14 * scale;
  const h = 0.078 * scale;
  outer.moveTo(-w * 0.88, -h);
  outer.lineTo(w * 0.72, -h);
  outer.lineTo(w, h * 0.55);
  outer.lineTo(w * 0.72, h);
  outer.lineTo(-w * 0.78, h);
  outer.lineTo(-w, -h * 0.45);
  outer.closePath();

  const hole = new THREE.Path();
  const iw = w * 0.76;
  const ih = h * 0.68;
  hole.moveTo(-iw * 0.85, -ih);
  hole.lineTo(iw * 0.72, -ih);
  hole.lineTo(iw, ih * 0.52);
  hole.lineTo(iw * 0.72, ih);
  hole.lineTo(-iw * 0.78, ih);
  hole.lineTo(-iw, -ih * 0.42);
  hole.closePath();
  outer.holes.push(hole);

  const geo = new THREE.ExtrudeGeometry(outer, {
    depth: 0.18,
    bevelEnabled: true,
    bevelThickness: 0.015,
    bevelSize: 0.012,
    bevelSegments: 2,
  });
  geo.center();
  return geo;
}

/**
 * Generates an angular swept sports-car headlight recess housing (mirrored per side).
 */
function buildAngularHeadlightGeometry(scale = 1, depth = 0.14): THREE.ExtrudeGeometry {
  const s = new THREE.Shape();
  s.moveTo(-0.22 * scale, -0.042 * scale); // lower inner sharp nose corner
  s.lineTo(0.24 * scale, -0.008 * scale);  // lower outer swept edge
  s.lineTo(0.18 * scale, 0.062 * scale);   // upper outer fender corner
  s.lineTo(-0.14 * scale, 0.032 * scale);  // upper inner hood sweep
  s.closePath();

  const geo = new THREE.ExtrudeGeometry(s, {
    depth,
    bevelEnabled: true,
    bevelThickness: 0.008 * scale,
    bevelSize: 0.006 * scale,
    bevelSegments: 2,
  });
  geo.center();
  return geo;
}

function createBeamHazeTexture(): THREE.Texture {
  if (typeof document === 'undefined') {
    const dt = new THREE.DataTexture(new Uint8Array([255, 224, 158, 128]), 1, 1);
    dt.needsUpdate = true;
    return dt;
  }
  const beamCanvas = document.createElement('canvas');
  beamCanvas.width = 128;
  beamCanvas.height = 128;
  const bctx = beamCanvas.getContext('2d')!;
  const bg = bctx.createLinearGradient(0, 128, 0, 0);
  bg.addColorStop(0, 'rgba(255, 224, 158, 0.46)');
  bg.addColorStop(0.45, 'rgba(255, 212, 134, 0.16)');
  bg.addColorStop(1, 'rgba(255, 200, 118, 0.0)');
  bctx.fillStyle = bg;
  bctx.fillRect(0, 0, 128, 128);
  bctx.globalCompositeOperation = 'destination-in';
  const bl = bctx.createLinearGradient(0, 0, 128, 0);
  bl.addColorStop(0.0, 'rgba(0,0,0,0)');
  bl.addColorStop(0.28, 'rgba(0,0,0,0.8)');
  bl.addColorStop(0.5, 'rgba(0,0,0,1)');
  bl.addColorStop(0.72, 'rgba(0,0,0,0.8)');
  bl.addColorStop(1.0, 'rgba(0,0,0,0)');
  bctx.fillStyle = bl;
  bctx.fillRect(0, 0, 128, 128);
  bctx.globalCompositeOperation = 'source-over';
  const beamTex = new THREE.CanvasTexture(beamCanvas);
  beamTex.colorSpace = THREE.SRGBColorSpace;
  return beamTex;
}

function createTailStreakTexture(): THREE.Texture {
  if (typeof document === 'undefined') {
    const dt = new THREE.DataTexture(new Uint8Array([255, 36, 26, 180]), 1, 1);
    dt.needsUpdate = true;
    return dt;
  }
  const tgCanvas = document.createElement('canvas');
  tgCanvas.width = 128;
  tgCanvas.height = 128;
  const tgCtx = tgCanvas.getContext('2d')!;
  const tgLong = tgCtx.createLinearGradient(0, 0, 0, 128);
  tgLong.addColorStop(0.0, 'rgba(255, 36, 26, 0.90)');
  tgLong.addColorStop(0.28, 'rgba(235, 32, 24, 0.52)');
  tgLong.addColorStop(0.68, 'rgba(180, 24, 24, 0.18)');
  tgLong.addColorStop(1.0, 'rgba(160, 20, 20, 0.0)');
  tgCtx.fillStyle = tgLong;
  tgCtx.fillRect(0, 0, 128, 128);
  tgCtx.globalCompositeOperation = 'destination-in';
  const tgLat = tgCtx.createLinearGradient(0, 0, 128, 0);
  tgLat.addColorStop(0.0, 'rgba(0,0,0,0)');
  tgLat.addColorStop(0.24, 'rgba(0,0,0,0.85)');
  tgLat.addColorStop(0.50, 'rgba(0,0,0,1)');
  tgLat.addColorStop(0.76, 'rgba(0,0,0,0.85)');
  tgLat.addColorStop(1.0, 'rgba(0,0,0,0)');
  tgCtx.fillStyle = tgLat;
  tgCtx.fillRect(0, 0, 128, 128);
  tgCtx.globalCompositeOperation = 'source-over';
  const tgTex = new THREE.CanvasTexture(tgCanvas);
  tgTex.colorSpace = THREE.SRGBColorSpace;
  return tgTex;
}

/**
 * Phase 03 Original High-Performance Exotic Sports Coupe.
 * Inspired by mid-engine Italian supercar proportions & the attached rear-view reference:
 * - Smooth parametrically lofted curved bodywork (NO boxy flat slabs)
 * - Deep metallic rosso crimson clearcoat catching cool cyan sky & warm amber city lights
 * - Teardrop tinted glass canopy with visible interior cockpit (bucket seats, dash, mirror)
 * - Flying buttresses framing a deep vented mid-engine bay
 * - Recessed rear taillight cavities with swept TubeGeometry LED blades + micro-LED elements
 * - Sculpted 6-fin carbon rear diffuser + dual hollow trapezoidal brushed-titanium exhausts
 * - Rounded pneumatic LatheGeometry tires + forged Y-spoke concave alloy rims + 6-piston calipers
 */
export class VehicleMesh {
  public readonly root = new THREE.Group();
  private readonly chassisPivot = new THREE.Group();
  public readonly bodyGroup = new THREE.Group();
  private readonly wheels: WheelRig[] = [];

  private readonly headlightLedMat: THREE.MeshStandardMaterial;
  private readonly tailBladeMat: THREE.MeshStandardMaterial;
  private readonly tailDotMat: THREE.MeshStandardMaterial;
  private readonly brakeBarMat: THREE.MeshStandardMaterial;
  private readonly reverseLightMat: THREE.MeshStandardMaterial;
  private readonly tailBounceMat: THREE.MeshBasicMaterial;
  private readonly tailPointLight: THREE.PointLight;
  private readonly beamMat: THREE.MeshBasicMaterial;
  private readonly beamMesh: THREE.Mesh;
  private readonly tailGlowLeft: THREE.Mesh;
  private readonly tailGlowRight: THREE.Mesh;
  private readonly flameMeshes: THREE.Mesh[] = [];
  private readonly flameMat: THREE.MeshBasicMaterial;
  private readonly contactShadow: THREE.Mesh;
  private readonly headlightLeft: THREE.SpotLight;
  private readonly headlightRight: THREE.SpotLight;
  private readonly headlightTargetLeft: THREE.Object3D;
  private readonly headlightTargetRight: THREE.Object3D;
  private readonly headlightColorHex: number;
  private readonly headlightMountPos: { x: number; y: number; z: number };
  private readonly hullHeight: number;
  private bodyPaintMatRef: THREE.MeshPhysicalMaterial | null = null;
  private baseClearcoat = 0.7;
  private lastCharFactor = -1;
  private readonly basePaintColor = new THREE.Color();
  private readonly charredPaintColor = new THREE.Color(0x1f1916);
  private readonly tmpPaintColor = new THREE.Color();
  private envHeadlightsOn = true;
  private envHeadlightScale = 1.0;
  private envTailGlowScale = 1.0;
  private beamMode: 'low' | 'high' = 'low';
  private dualHeadlights = true;
  private dynamicLightMode: 'dual' | 'single' | 'off' = 'dual';
  public readonly lightbarMount: THREE.Group | null;
  private policeLightbar: PoliceLightbarRig | null = null;
  private officerRig: PoliceOfficerRig | null = null;

  // Functional skid mark pool
  public readonly skidMarks: THREE.InstancedMesh;
  private readonly maxSkidMarks: number;
  private skidCursor = 0;
  private skidCount = 0;
  private readonly lastSkidPos: THREE.Vector3[] = [
    new THREE.Vector3(9999, 0, 9999),
    new THREE.Vector3(9999, 0, 9999),
    new THREE.Vector3(9999, 0, 9999),
    new THREE.Vector3(9999, 0, 9999),
  ];

  // World-space exhaust tip coordinates matching our sculpted dual bezels
  public readonly exhaustLocalOffsets: THREE.Vector3[] = [
    new THREE.Vector3(-0.62, 0.34, 2.26),
    new THREE.Vector3(0.62, 0.34, 2.26),
  ];

  private readonly disposables: Array<THREE.BufferGeometry | THREE.Material | THREE.Texture> = [];
  private flamePhase = 0;
  private shakePhase = 0;

  constructor(
    cfg: VehicleConfig,
    textures: VehicleTextureSet,
    maxSkidMarks = 240,
    visualConfig: VehicleVisualConfig = PLAYER_EXOTIC_VISUAL,
    isCpu = false
  ) {
    this.maxSkidMarks = maxSkidMarks;
    this.headlightColorHex = visualConfig.headlightColor;
    this.dualHeadlights = !isCpu;
    this.hullHeight =
      visualConfig.archetype === 'rojo_diva'
        ? 1.18
        : visualConfig.archetype === 'obsidian_hyper'
        ? 1.14
        : visualConfig.archetype === 'riley_dp'
        ? 1.10
        : visualConfig.archetype === 'police_toyota_interceptor'
        ? 1.34
        : visualConfig.archetype === 'police_heavy_suv'
        ? 1.84
        : 1.24;

    // 1. Calibrated automotive PBR materials driven by reusable VehicleVisualConfig
    this.baseClearcoat = visualConfig.clearcoat;
    const bodyPaintMat = new THREE.MeshPhysicalMaterial({
      color: visualConfig.paintColor,
      roughness: visualConfig.paintRoughness,
      metalness: visualConfig.paintMetalness,
      clearcoat: visualConfig.clearcoat,
      clearcoatRoughness: visualConfig.clearcoatRoughness,
      reflectivity: 0.62,
      envMapIntensity: visualConfig.envMapIntensity,
    });
    this.bodyPaintMatRef = bodyPaintMat;
    this.basePaintColor.copy(bodyPaintMat.color);
    const glossBlackMat = new THREE.MeshPhysicalMaterial({
      color: visualConfig.accentColor,
      roughness: 0.16,
      metalness: 0.42,
      clearcoat: 0.88,
      clearcoatRoughness: 0.08,
      envMapIntensity: 1.15,
    });
    const carbonMat = new THREE.MeshPhysicalMaterial({
      map: textures.carbonMap,
      color: 0x9aa4b4,
      roughness: 0.28,
      metalness: 0.38,
      clearcoat: 0.72,
      clearcoatRoughness: 0.14,
      envMapIntensity: 1.15,
    });
    const trimMat = new THREE.MeshStandardMaterial({
      color: 0x0e1218,
      roughness: 0.84,
      metalness: 0.12,
    });
    const interiorMat = new THREE.MeshStandardMaterial({
      color: 0x161920,
      roughness: 0.9,
      metalness: 0.05,
    });
    const seatAccentMat = new THREE.MeshStandardMaterial({
      color: 0xc2410c,
      roughness: 0.80,
      metalness: 0.08,
    });
    const glassMat = new THREE.MeshPhysicalMaterial({
      color: 0x091624,
      roughness: 0.04,
      metalness: 0.22,
      transparent: true,
      opacity: 0.56,
      clearcoat: 1.0,
      clearcoatRoughness: 0.03,
      envMapIntensity: 1.9,
      side: THREE.DoubleSide,
    });
    const lensGlassMat = new THREE.MeshPhysicalMaterial({
      color: 0x0f172a,
      roughness: 0.05,
      metalness: 0.1,
      transparent: true,
      opacity: 0.35,
      clearcoat: 1.0,
      clearcoatRoughness: 0.04,
    });
    const brushedTitaniumMat = new THREE.MeshStandardMaterial({
      color: 0xdbe4ee,
      roughness: 0.24,
      metalness: 0.95,
      envMapIntensity: 1.5,
    });
    const heatTintMat = new THREE.MeshStandardMaterial({
      color: 0x60a5fa,
      roughness: 0.22,
      metalness: 0.95,
      emissive: 0x0c4a6e,
      emissiveIntensity: 0.25,
    });
    this.headlightLedMat = new THREE.MeshStandardMaterial({
      color: 0xfff3cf,
      emissive: 0xffcb66,
      emissiveIntensity: 3.0,
      roughness: 0.08,
    });
    const headlightLedMat = this.headlightLedMat;
    // High-dynamic-range emissive LEDs (work cleanly with selective bloom on ALTA preset)
    this.tailBladeMat = new THREE.MeshStandardMaterial({
      color: 0xff2a2a,
      emissive: 0xff1e1e,
      emissiveIntensity: 2.3,
      roughness: 0.12,
    });
    this.tailDotMat = new THREE.MeshStandardMaterial({
      color: 0xff6b57,
      emissive: 0xff2d20,
      emissiveIntensity: 2.6,
      roughness: 0.1,
    });
    this.brakeBarMat = new THREE.MeshStandardMaterial({
      color: 0xff2222,
      emissive: 0xef4444,
      emissiveIntensity: 1.4,
      roughness: 0.12,
    });
    this.reverseLightMat = new THREE.MeshStandardMaterial({
      color: 0xf8fafc,
      emissive: 0xe0f2fe,
      emissiveIntensity: 0.0,
      roughness: 0.15,
    });
    const tireMat = new THREE.MeshStandardMaterial({
      map: textures.tireSidewallMap,
      color: 0x9ca3af,
      roughness: 0.9,
      metalness: 0.05,
    });
    const rimMat = new THREE.MeshStandardMaterial({
      color: visualConfig.rimColor,
      roughness: 0.24,
      metalness: 0.90,
      envMapIntensity: 1.25,
    });
    const rimBrightMat = new THREE.MeshStandardMaterial({
      color: visualConfig.rimAccentColor,
      roughness: 0.20,
      metalness: 0.94,
      envMapIntensity: 1.35,
    });
    const discMat = new THREE.MeshStandardMaterial({
      map: textures.brakeDiscMap,
      roughness: 0.34,
      metalness: 0.82,
    });
    const caliperMat = new THREE.MeshStandardMaterial({
      color: visualConfig.caliperColor,
      roughness: 0.28,
      metalness: 0.45,
      envMapIntensity: 1.1,
    });
    const plateMat = new THREE.MeshStandardMaterial({
      map: textures.plateMap,
      emissive: 0xbae6fd,
      emissiveMap: textures.plateMap,
      emissiveIntensity: 0.24,
      roughness: 0.42,
    });
    const contactShadowMat = new THREE.MeshBasicMaterial({
      map: textures.contactShadowMap,
      transparent: true,
      depthWrite: false,
      opacity: 0.86,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });

    this.disposables.push(
      bodyPaintMat,
      glossBlackMat,
      carbonMat,
      trimMat,
      interiorMat,
      seatAccentMat,
      glassMat,
      lensGlassMat,
      brushedTitaniumMat,
      heatTintMat,
      headlightLedMat,
      this.tailBladeMat,
      this.tailDotMat,
      this.brakeBarMat,
      this.reverseLightMat,
      tireMat,
      rimMat,
      rimBrightMat,
      discMat,
      caliperMat,
      plateMat,
      contactShadowMat
    );

    // Chassis pivot rotates body + wheels together during physically grounded rollovers
    this.root.add(this.chassisPivot);

    // Sprung chassis assembly (heaves, pitches & rolls independently from wheels)
    this.bodyGroup.position.set(0, 0.43, 0);
    this.bodyGroup.scale.set(
      visualConfig.bodyScale.x,
      visualConfig.bodyScale.y,
      visualConfig.bodyScale.z
    );
    this.chassisPivot.add(this.bodyGroup);

    // Optional roof lightbar mounting hook for future police interceptors
    if (visualConfig.hasLightbar) {
      this.lightbarMount = new THREE.Group();
      this.lightbarMount.name = 'lightbarMount';
      this.lightbarMount.position.set(0, 0.84, -0.05);
      this.bodyGroup.add(this.lightbarMount);
    } else {
      this.lightbarMount = null;
    }

    // Branch cleanly to bespoke reference-accurate builders for the other 3 fleet vehicles
    if (visualConfig.archetype !== 'apex_gt8') {
      const chromeReflectorMat = new THREE.MeshStandardMaterial({
        color: 0xd1dae6,
        roughness: 0.14,
        metalness: 0.96,
        envMapIntensity: 1.4,
      });
      const headGlassLensMat = new THREE.MeshPhysicalMaterial({
        color: 0xdce8f8,
        roughness: 0.04,
        metalness: 0.08,
        transparent: true,
        opacity: 0.28,
        clearcoat: 1.0,
        clearcoatRoughness: 0.03,
        depthWrite: false,
      });
      this.disposables.push(chromeReflectorMat, headGlassLensMat);

      const mats: FleetModelMats = {
        bodyPaintMat,
        glossBlackMat,
        carbonMat,
        trimMat,
        interiorMat,
        glassMat,
        brushedTitaniumMat,
        chromeReflectorMat,
        headGlassLensMat,
        headlightLedMat,
        tailBladeMat: this.tailBladeMat,
        tailDotMat: this.tailDotMat,
        brakeBarMat: this.brakeBarMat,
        reverseLightMat: this.reverseLightMat,
        tireMat,
        rimMat,
        rimBrightMat,
        discMat,
        caliperMat,
      };

      const built =
        visualConfig.archetype === 'rojo_diva'
          ? buildRojoDivaModel(this.chassisPivot, this.bodyGroup, cfg, mats, visualConfig)
          : visualConfig.archetype === 'obsidian_hyper'
          ? buildObsidianHyperModel(this.chassisPivot, this.bodyGroup, cfg, mats, visualConfig)
          : visualConfig.archetype === 'riley_dp'
          ? buildRileyDpModel(this.chassisPivot, this.bodyGroup, cfg, mats, visualConfig)
          : visualConfig.archetype === 'police_toyota_interceptor'
          ? buildToyotaPoliceInterceptorModel(this.chassisPivot, this.bodyGroup, cfg, mats, visualConfig)
          : visualConfig.archetype === 'police_sports_car'
          ? buildPoliceSportsCarModel(this.chassisPivot, this.bodyGroup, cfg, mats, visualConfig)
          : buildPoliceHeavySuvModel(this.chassisPivot, this.bodyGroup, cfg, mats, visualConfig);

      this.wheels.push(...built.wheels);
      this.exhaustLocalOffsets.splice(0, this.exhaustLocalOffsets.length, ...built.exhaustLocalOffsets);
      this.disposables.push(...built.disposables);
      this.headlightMountPos = { ...built.headlightPos };
      this.policeLightbar = built.policeLightbar ?? null;
      this.officerRig = built.officerRig ?? null;

      // Shared functional light rig (player gets stereo beams + rear point light; CPU gets lightweight 1-beam)
      this.headlightLeft = new THREE.SpotLight(visualConfig.headlightColor, isCpu ? 95 : 135, isCpu ? 58 : 78, 0.58, 0.72, 1.32);
      this.headlightLeft.position.set(isCpu ? 0 : -built.headlightPos.x, built.headlightPos.y, built.headlightPos.z);
      this.headlightTargetLeft = new THREE.Object3D();
      this.headlightTargetLeft.position.set(isCpu ? 0 : -0.55, -0.78, -28);
      this.headlightLeft.target = this.headlightTargetLeft;

      this.headlightRight = new THREE.SpotLight(visualConfig.headlightColor, isCpu ? 0 : 135, 78, 0.58, 0.72, 1.32);
      this.headlightRight.position.set(built.headlightPos.x, built.headlightPos.y, built.headlightPos.z);
      this.headlightRight.visible = !isCpu;
      this.headlightTargetRight = new THREE.Object3D();
      this.headlightTargetRight.position.set(0.55, -0.78, -28);
      this.headlightRight.target = this.headlightTargetRight;

      this.tailPointLight = new THREE.PointLight(0xff2418, isCpu ? 0 : 3.2, 7.5, 2.0);
      this.tailPointLight.position.set(0, 0.34, built.exhaustTipLocalZ + 0.25);
      this.tailPointLight.visible = !isCpu;

      this.bodyGroup.add(
        this.headlightLeft,
        this.headlightTargetLeft,
        this.headlightRight,
        this.headlightTargetRight,
        this.tailPointLight
      );

      const flameGeo = new THREE.ConeGeometry(0.056, 0.62, 8, 1, true);
      flameGeo.rotateX(Math.PI * 0.5);
      flameGeo.translate(0, 0, 0.31);
      this.flameMat = new THREE.MeshBasicMaterial({
        map: textures.flameStreakMap,
        color: 0x7dd3fc,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
      });
      built.exhaustLocalOffsets.forEach((eo) => {
        const cone = new THREE.Mesh(flameGeo, this.flameMat);
        cone.position.set(eo.x, eo.y - 0.43, eo.z);
        cone.visible = false;
        this.bodyGroup.add(cone);
        this.flameMeshes.push(cone);
      });
      this.disposables.push(flameGeo, this.flameMat);

      const beamGeo = new THREE.PlaneGeometry(4.4, 12.0);
      beamGeo.rotateX(-Math.PI * 0.5);
      const beamTex = createBeamHazeTexture();
      this.beamMat = new THREE.MeshBasicMaterial({
        map: beamTex,
        color: visualConfig.headlightColor,
        transparent: true,
        opacity: 0.018,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        polygonOffset: true,
        polygonOffsetFactor: -2,
      });
      this.beamMesh = new THREE.Mesh(beamGeo, this.beamMat);
      this.beamMesh.position.set(0, 0.048, -7.8);
      this.beamMesh.visible = false;
      this.root.add(this.beamMesh);

      const tailStreakGeo = new THREE.PlaneGeometry(1.12, 3.6);
      tailStreakGeo.rotateX(-Math.PI * 0.5);
      const tgTex = createTailStreakTexture();
      this.tailBounceMat = new THREE.MeshBasicMaterial({
        map: tgTex,
        color: 0xff261b,
        transparent: true,
        opacity: 0.16,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        polygonOffset: true,
        polygonOffsetFactor: -2,
      });
      this.tailGlowLeft = new THREE.Mesh(tailStreakGeo, this.tailBounceMat);
      this.tailGlowLeft.position.set(-0.66, 0.046, 4.12);
      this.tailGlowRight = new THREE.Mesh(tailStreakGeo, this.tailBounceMat);
      this.tailGlowRight.position.set(0.66, 0.046, 4.12);
      this.root.add(this.tailGlowLeft, this.tailGlowRight);
      this.disposables.push(beamGeo, beamTex, this.beamMat, tailStreakGeo, tgTex, this.tailBounceMat);

      const shadowGeo = new THREE.PlaneGeometry(3.12, 5.5);
      shadowGeo.rotateX(-Math.PI * 0.5);
      this.contactShadow = new THREE.Mesh(shadowGeo, contactShadowMat);
      this.contactShadow.position.set(0, 0.036, 0);
      this.root.add(this.contactShadow);
      this.disposables.push(shadowGeo);

      const skidGeo = new THREE.PlaneGeometry(0.30, 0.96);
      skidGeo.rotateX(-Math.PI * 0.5);
      const skidMat = new THREE.MeshBasicMaterial({
        color: 0x05070a,
        transparent: true,
        opacity: 0.48,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      });
      this.skidMarks = new THREE.InstancedMesh(skidGeo, skidMat, this.maxSkidMarks);
      this.skidMarks.count = 0;
      this.skidMarks.frustumCulled = false;
      this.disposables.push(skidGeo, skidMat);
      return;
    }

    // --- 2. Smooth Lofted Exotic Bodywork (Apex GT-8 sculpted hood + raised fender crests) ---
    const stations: BodyStation[] = [
      { z: -2.30, halfWidthLow: 0.74, halfWidthMid: 0.81, halfWidthTop: 0.60, yBottom: -0.17, yShoulder: 0.015, yCenterTop: 0.055 },
      { z: -2.14, halfWidthLow: 0.87, halfWidthMid: 0.94, halfWidthTop: 0.76, yBottom: -0.19, yShoulder: 0.135, yCenterTop: 0.132 },
      { z: -1.86, halfWidthLow: 0.95, halfWidthMid: 1.02, halfWidthTop: 0.87, yBottom: -0.20, yShoulder: 0.25, yCenterTop: 0.225 },
      { z: -1.42, halfWidthLow: 0.97, halfWidthMid: 1.06, halfWidthTop: 0.92, yBottom: -0.20, yShoulder: 0.345, yCenterTop: 0.295 }, // Front wheel peak
      { z: -1.04, halfWidthLow: 0.94, halfWidthMid: 1.02, halfWidthTop: 0.88, yBottom: -0.20, yShoulder: 0.365, yCenterTop: 0.355 },
      { z: -0.68, halfWidthLow: 0.92, halfWidthMid: 0.98, halfWidthTop: 0.84, yBottom: -0.20, yShoulder: 0.37, yCenterTop: 0.38 },
      { z: -0.20, halfWidthLow: 0.90, halfWidthMid: 0.95, halfWidthTop: 0.81, yBottom: -0.20, yShoulder: 0.38, yCenterTop: 0.39 }, // Waist tuck
      { z: 0.28,  halfWidthLow: 0.92, halfWidthMid: 0.98, halfWidthTop: 0.84, yBottom: -0.20, yShoulder: 0.42, yCenterTop: 0.42 },
      { z: 0.76,  halfWidthLow: 0.96, halfWidthMid: 1.05, halfWidthTop: 0.90, yBottom: -0.20, yShoulder: 0.48, yCenterTop: 0.47 },
      { z: 1.24,  halfWidthLow: 0.99, halfWidthMid: 1.11, halfWidthTop: 0.96, yBottom: -0.20, yShoulder: 0.54, yCenterTop: 0.50 }, // Muscular rear haunch
      { z: 1.62,  halfWidthLow: 0.98, halfWidthMid: 1.10, halfWidthTop: 0.95, yBottom: -0.19, yShoulder: 0.54, yCenterTop: 0.50 },
      { z: 1.96,  halfWidthLow: 0.95, halfWidthMid: 1.05, halfWidthTop: 0.88, yBottom: -0.16, yShoulder: 0.51, yCenterTop: 0.49 },
      { z: 2.18,  halfWidthLow: 0.90, halfWidthMid: 0.99, halfWidthTop: 0.84, yBottom: -0.11, yShoulder: 0.48, yCenterTop: 0.47 },
      { z: 2.26,  halfWidthLow: 0.84, halfWidthMid: 0.94, halfWidthTop: 0.80, yBottom: -0.07, yShoulder: 0.45, yCenterTop: 0.44 }, // Kammback lip
    ];

    const bodyGeo = buildLoftedShellGeometry(stations, 30, true);
    const bodyMesh = new THREE.Mesh(bodyGeo, bodyPaintMat);
    bodyMesh.castShadow = true;
    bodyMesh.receiveShadow = true;
    this.bodyGroup.add(bodyMesh);
    this.disposables.push(bodyGeo);

    // Sculpted beveled wheel arch flares & dark recessed wheel well liners
    addWheelArchFlares(this.bodyGroup, cfg, bodyPaintMat, trimMat, this.disposables, {
      flareRadiusScale: 1.17,
      archThickness: 0.042,
    });

    // --- 3. Sculpted Teardrop Greenhouse Canopy + Visible Interior Cockpit ---
    const canopyStations: BodyStation[] = [
      { z: -0.96, halfWidthLow: 0.72, halfWidthMid: 0.70, halfWidthTop: 0.56, yBottom: 0.34, yShoulder: 0.40, yCenterTop: 0.42 },
      { z: -0.64, halfWidthLow: 0.74, halfWidthMid: 0.71, halfWidthTop: 0.56, yBottom: 0.36, yShoulder: 0.58, yCenterTop: 0.69 },
      { z: -0.22, halfWidthLow: 0.72, halfWidthMid: 0.68, halfWidthTop: 0.52, yBottom: 0.38, yShoulder: 0.68, yCenterTop: 0.81 }, // Roof apex
      { z: 0.24,  halfWidthLow: 0.68, halfWidthMid: 0.63, halfWidthTop: 0.48, yBottom: 0.40, yShoulder: 0.67, yCenterTop: 0.79 },
      { z: 0.66,  halfWidthLow: 0.62, halfWidthMid: 0.56, halfWidthTop: 0.42, yBottom: 0.42, yShoulder: 0.61, yCenterTop: 0.69 },
      { z: 1.02,  halfWidthLow: 0.52, halfWidthMid: 0.48, halfWidthTop: 0.36, yBottom: 0.44, yShoulder: 0.52, yCenterTop: 0.55 },
    ];
    const canopyGeo = buildLoftedShellGeometry(canopyStations, 20);
    const canopyMesh = new THREE.Mesh(canopyGeo, glassMat);
    this.bodyGroup.add(canopyMesh);
    this.disposables.push(canopyGeo);

    // Gloss black / carbon roof cap crown curving cleanly over the teardrop glass
    const roofCapGeo = new THREE.SphereGeometry(0.56, 20, 10, 0, Math.PI * 2, 0, Math.PI * 0.42);
    roofCapGeo.scale(1.06, 0.28, 1.38);
    const roofCap = new THREE.Mesh(roofCapGeo, glossBlackMat);
    roofCap.position.set(0, 0.665, -0.02);
    this.bodyGroup.add(roofCap);
    this.disposables.push(roofCapGeo);

    // Detailed visible interior cockpit (sport seats w/ bolsters, dash cowl, steering wheel, console)
    addDetailedCockpitInterior(this.bodyGroup, interiorMat, seatAccentMat, trimMat, this.disposables, {
      baseY: 0.34,
      seatZ: 0.14,
    });

    // Twin sculpted flying buttresses framing the mid-engine rear deck
    const buttressCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0.46, 0.72, 0.38),
      new THREE.Vector3(0.56, 0.64, 0.96),
      new THREE.Vector3(0.60, 0.51, 1.54),
      new THREE.Vector3(0.58, 0.49, 1.98),
    ]);
    const buttressGeoR = new THREE.TubeGeometry(buttressCurve, 14, 0.088, 8, false);
    buttressGeoR.scale(1.25, 0.72, 1.0);
    const buttressR = new THREE.Mesh(buttressGeoR, bodyPaintMat);
    buttressR.castShadow = true;

    const buttressCurveL = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-0.46, 0.72, 0.38),
      new THREE.Vector3(-0.56, 0.64, 0.96),
      new THREE.Vector3(-0.60, 0.51, 1.54),
      new THREE.Vector3(-0.58, 0.49, 1.98),
    ]);
    const buttressGeoL = new THREE.TubeGeometry(buttressCurveL, 14, 0.088, 8, false);
    buttressGeoL.scale(1.25, 0.72, 1.0);
    const buttressL = new THREE.Mesh(buttressGeoL, bodyPaintMat);
    buttressL.castShadow = true;
    this.bodyGroup.add(buttressL, buttressR);
    this.disposables.push(buttressGeoL, buttressGeoR);

    // Framed vented mid-engine decklid between the buttresses w/ painted surround & intake plenum
    const engineWellGeo = buildBeveledAeroShape(
      [
        [-0.48, -0.52],
        [0.48, -0.52],
        [0.40, 0.52],
        [-0.40, 0.52],
      ],
      0.04,
      0.008,
      0.008
    );
    engineWellGeo.rotateX(Math.PI * 0.5);
    const engineWell = new THREE.Mesh(engineWellGeo, glossBlackMat);
    engineWell.position.set(0, 0.495, 1.32);
    this.bodyGroup.add(engineWell);

    const plenumGeo = new THREE.BoxGeometry(0.18, 0.036, 0.72);
    const plenum = new THREE.Mesh(plenumGeo, carbonMat);
    plenum.position.set(0, 0.518, 1.24);
    this.bodyGroup.add(plenum);

    const railGeo = new THREE.CylinderGeometry(0.024, 0.024, 0.84, 8);
    railGeo.rotateX(Math.PI * 0.5);
    [-0.16, 0.16].forEach((rx) => {
      const intake = new THREE.Mesh(railGeo, brushedTitaniumMat);
      intake.position.set(rx, 0.52, 1.25);
      this.bodyGroup.add(intake);
    });
    const ventSlatGeo = buildBeveledAeroShape(
      [
        [-0.15, -0.024],
        [0.15, -0.024],
        [0.14, 0.024],
        [-0.14, 0.024],
      ],
      0.016,
      0.003,
      0.003
    );
    ventSlatGeo.rotateX(Math.PI * 0.5);
    [-0.31, 0.31].forEach((vx) => {
      for (let k = 0; k < 5; k++) {
        const slat = new THREE.Mesh(ventSlatGeo, carbonMat);
        slat.position.set(vx, 0.528, 0.96 + k * 0.16);
        slat.rotation.x = -0.24;
        this.bodyGroup.add(slat);
      }
    });
    this.disposables.push(engineWellGeo, plenumGeo, railGeo, ventSlatGeo);

    // --- 4. Aerodynamic Carbon Underbody, Side Skirts, Intakes & Beveled Splitter ---
    const hexTex = createHoneycombGrilleTexture(7, 2);
    const hexMeshMat = new THREE.MeshStandardMaterial({
      map: hexTex,
      roughness: 0.50,
      metalness: 0.38,
    });
    this.disposables.push(hexTex, hexMeshMat);

    const underGeo = new THREE.BoxGeometry(1.88, 0.09, 4.34);
    const underMesh = new THREE.Mesh(underGeo, trimMat);
    underMesh.position.set(0, -0.22, -0.02);
    underMesh.castShadow = true;
    this.bodyGroup.add(underMesh);

    const splitterGeo = buildBeveledAeroShape(
      [
        [-1.01, 0.22],
        [-0.90, -0.18],
        [-0.58, -0.28],
        [0.0, -0.31],
        [0.58, -0.28],
        [0.90, -0.18],
        [1.01, 0.22],
      ],
      0.038,
      0.010,
      0.008
    );
    splitterGeo.rotateX(Math.PI * 0.5);
    const splitter = new THREE.Mesh(splitterGeo, carbonMat);
    splitter.position.set(0, -0.205, -2.19);
    splitter.castShadow = true;
    this.bodyGroup.add(splitter);

    // Sculpted upturned carbon splitter corner endplates flanking the front bumper
    const frontEndplateGeo = buildBeveledAeroShape(
      [
        [-0.18, -0.02],
        [0.16, -0.02],
        [0.11, 0.14],
        [-0.08, 0.08],
      ],
      0.022,
      0.005,
      0.005
    );
    frontEndplateGeo.rotateY(Math.PI * 0.5);
    [-1, 1].forEach((side) => {
      const ep = new THREE.Mesh(frontEndplateGeo, carbonMat);
      ep.position.set(side * 0.985, -0.155, -2.14);
      ep.rotation.y = side * -0.14;
      ep.rotation.z = side * -0.12;
      this.bodyGroup.add(ep);
    });
    this.disposables.push(frontEndplateGeo);

    const skirtGeo = buildBeveledAeroShape(
      [
        [-1.12, -0.032],
        [1.12, -0.032],
        [1.06, 0.038],
        [-1.06, 0.038],
      ],
      0.12,
      0.008,
      0.008
    );
    skirtGeo.rotateY(Math.PI * 0.5);
    [-0.96, 0.96].forEach((sx) => {
      const sk = new THREE.Mesh(skirtGeo, carbonMat);
      sk.position.set(sx, -0.20, 0.02);
      this.bodyGroup.add(sk);
    });

    // Sculpted recessed side intercooler air ducts ahead of rear wheels + carbon triangular framing & door handles (Apex GT-8 sheet)
    const sideCavityGeo = buildBeveledAeroShape(
      [
        [-0.34, -0.14],
        [0.28, -0.17],
        [0.36, 0.17],
        [-0.18, 0.15],
      ],
      0.08,
      0.01,
      0.008
    );
    sideCavityGeo.rotateY(Math.PI * 0.5);
    const sideBladeGeo = new THREE.BoxGeometry(0.06, 0.42, 0.14);
    const doorHandleGeo = new THREE.BoxGeometry(0.045, 0.025, 0.18);
    const sideCreaseGeo = new THREE.BoxGeometry(0.04, 0.055, 1.48);
    [-1, 1].forEach((side) => {
      const cav = new THREE.Mesh(sideCavityGeo, hexMeshMat);
      cav.position.set(side * 0.99, 0.14, 0.56);
      cav.rotation.set(-0.22, side * 0.08, side * 0.08);
      const blade = new THREE.Mesh(sideBladeGeo, carbonMat);
      blade.position.set(side * 1.01, 0.12, 0.28);
      blade.rotation.set(-0.34, 0, side * 0.12);
      const handle = new THREE.Mesh(doorHandleGeo, glossBlackMat);
      handle.position.set(side * 0.985, 0.30, 0.04);
      const crease = new THREE.Mesh(sideCreaseGeo, carbonMat);
      crease.position.set(side * 0.96, -0.11, -0.24);
      crease.rotation.z = side * -0.06;
      this.bodyGroup.add(cav, blade, handle, crease);
    });

    // --- Sculpted Apex GT-8 Hood Air-Extraction Vents, Cowl Trim & Fender Louvers ---
    // Seamless dark windshield cowl bridging hood into canopy glass base (z = -0.96)
    const cowlGeo = buildBeveledAeroShape(
      [
        [-0.78, -0.09],
        [0.78, -0.09],
        [0.72, 0.08],
        [-0.72, 0.08],
      ],
      0.028,
      0.006,
      0.006
    );
    cowlGeo.rotateX(Math.PI * 0.5);
    const cowlTrim = new THREE.Mesh(cowlGeo, glossBlackMat);
    cowlTrim.position.set(0, 0.365, -0.99);
    cowlTrim.rotation.x = 0.22;
    this.bodyGroup.add(cowlTrim);

    // Subtle twin windshield wipers tucked cleanly on the cowl
    const wiperGeo = new THREE.BoxGeometry(0.46, 0.012, 0.018);
    const wiperL = new THREE.Mesh(wiperGeo, trimMat);
    wiperL.position.set(-0.24, 0.39, -0.94);
    wiperL.rotation.set(0.24, -0.18, 0.05);
    const wiperR = new THREE.Mesh(wiperGeo, trimMat);
    wiperR.position.set(0.26, 0.39, -0.94);
    wiperR.rotation.set(0.24, -0.26, 0.05);
    this.bodyGroup.add(wiperL, wiperR);

    // Twin recessed trapezoidal carbon hood air-extraction ducts w/ inner slats
    const hoodDuctOuterGeo = buildBeveledAeroShape(
      [
        [-0.14, -0.24],
        [0.14, -0.24],
        [0.21, 0.24],
        [-0.11, 0.24],
      ],
      0.026,
      0.007,
      0.007
    );
    hoodDuctOuterGeo.rotateX(Math.PI * 0.5);
    const hoodDuctCoreGeo = buildBeveledAeroShape(
      [
        [-0.105, -0.195],
        [0.105, -0.195],
        [0.165, 0.195],
        [-0.08, 0.195],
      ],
      0.018,
      0.003,
      0.003
    );
    hoodDuctCoreGeo.rotateX(Math.PI * 0.5);
    const hoodSlatGeo = new THREE.BoxGeometry(0.23, 0.014, 0.028);

    // Sculpted central painted hood crease spine leading to nose prow
    const hoodSpineGeo = new THREE.BoxGeometry(0.055, 0.016, 0.92);
    const hoodSpine = new THREE.Mesh(hoodSpineGeo, bodyPaintMat);
    hoodSpine.position.set(0, 0.246, -1.62);
    hoodSpine.rotation.x = 0.22;
    this.bodyGroup.add(hoodSpine);

    [-1, 1].forEach((side) => {
      const ventGrp = new THREE.Group();
      ventGrp.position.set(side * 0.34, 0.258, -1.56);
      ventGrp.rotation.set(0.225, side * -0.14, side * -0.05);
      if (side < 0) ventGrp.scale.x = -1;

      const surround = new THREE.Mesh(hoodDuctOuterGeo, carbonMat);
      const cavity = new THREE.Mesh(hoodDuctCoreGeo, trimMat);
      cavity.position.y = -0.004;
      ventGrp.add(surround, cavity);

      // 3 crisp angled extraction slats per vent
      for (let s = 0; s < 3; s++) {
        const slat = new THREE.Mesh(hoodSlatGeo, carbonMat);
        slat.position.set(0.015, 0.009, -0.10 + s * 0.10);
        slat.rotation.x = -0.28;
        ventGrp.add(slat);
      }
      this.bodyGroup.add(ventGrp);

      // Outer carbon fender aero louvers perched above front wheel arches (Apex GT-8 reference)
      for (let l = 0; l < 3; l++) {
        const fLouver = new THREE.Mesh(hoodSlatGeo, carbonMat);
        fLouver.scale.set(0.62, 1.0, 0.9);
        fLouver.position.set(side * 0.80, 0.328 + l * 0.006, -1.48 + l * 0.075);
        fLouver.rotation.set(0.18, side * 0.14, side * 0.18);
        this.bodyGroup.add(fLouver);
      }
    });

    // --- Coherent Recessed Front Fascia, Central Trapezoidal Intake, Bridge Prow & Side Brake Ducts ---
    // Deep recessed dark-carbon fascia backing box (eliminates flat pasted-box look)
    const frontBackingGeo = new THREE.BoxGeometry(1.70, 0.22, 0.16);
    const frontBacking = new THREE.Mesh(frontBackingGeo, trimMat);
    frontBacking.position.set(0, -0.095, -2.205);
    this.bodyGroup.add(frontBacking);

    // Central trapezoidal recessed honeycomb radiator grille
    const centerGrilleGeo = buildBeveledAeroShape(
      [
        [-0.46, -0.09],
        [0.46, -0.09],
        [0.37, 0.082],
        [-0.37, 0.082],
      ],
      0.04,
      0.006,
      0.006
    );
    const centerGrille = new THREE.Mesh(centerGrilleGeo, hexMeshMat);
    centerGrille.position.set(0, -0.095, -2.262);
    this.bodyGroup.add(centerGrille);

    // Subtle horizontal inner radiator support crossbar behind splitter prow
    const grilleBarGeo = new THREE.BoxGeometry(0.84, 0.024, 0.055);
    const grilleBar = new THREE.Mesh(grilleBarGeo, carbonMat);
    grilleBar.position.set(0, -0.042, -2.285);
    this.bodyGroup.add(grilleBar);

    // Sculpted painted central nose prow lip arching seamlessly above the central trapezoidal intake
    const noseBridgeGeo = buildBeveledAeroShape(
      [
        [-0.56, -0.022],
        [0.56, -0.022],
        [0.48, 0.036],
        [-0.48, 0.036],
      ],
      0.09,
      0.012,
      0.010
    );
    const noseBridge = new THREE.Mesh(noseBridgeGeo, bodyPaintMat);
    noseBridge.position.set(0, 0.008, -2.282);
    noseBridge.rotation.x = 0.24;
    this.bodyGroup.add(noseBridge);

    // Crisp V-shaped dark metallic nose emblem mounted flush on the sloped orange prow
    const emblemGeo = new THREE.OctahedronGeometry(0.038, 0);
    const emblem = new THREE.Mesh(emblemGeo, glossBlackMat);
    emblem.scale.set(1.25, 0.28, 1.35);
    emblem.position.set(0, 0.068, -2.282);
    emblem.rotation.x = 0.36;
    this.bodyGroup.add(emblem);

    // Two angled carbon vertical intake divider struts framing the central trapezoid
    const chinStrakeGeo = new THREE.BoxGeometry(0.044, 0.19, 0.19);
    const sideIntakeFrameGeo = buildBeveledAeroShape(
      [
        [-0.24, -0.088],
        [0.24, -0.088],
        [0.20, 0.092],
        [-0.14, 0.086],
      ],
      0.095,
      0.010,
      0.008
    );
    const sideIntakeMeshGeo = buildBeveledAeroShape(
      [
        [-0.195, -0.064],
        [0.195, -0.064],
        [0.16, 0.066],
        [-0.11, 0.062],
      ],
      0.035,
      0.004,
      0.004
    );
    const sideVaneGeo = new THREE.BoxGeometry(0.32, 0.018, 0.08);

    [-1, 1].forEach((side) => {
      // Angled structural divider separating center intake from outer brake duct
      const strut = new THREE.Mesh(chinStrakeGeo, carbonMat);
      strut.position.set(side * 0.435, -0.095, -2.275);
      strut.rotation.z = side * -0.28;
      strut.rotation.y = side * -0.18;
      this.bodyGroup.add(strut);

      // Painted cheek pillar tying bumper nose smoothly into lower outer fender corner
      const cheek = new THREE.Mesh(chinStrakeGeo, bodyPaintMat);
      cheek.scale.set(1.15, 0.92, 0.85);
      cheek.position.set(side * 0.495, -0.088, -2.265);
      cheek.rotation.z = side * -0.34;
      cheek.rotation.y = side * -0.24;
      this.bodyGroup.add(cheek);

      // Recessed triangular carbon side brake-cooling duct w/ inner honeycomb & aero vane
      const ductGrp = new THREE.Group();
      ductGrp.position.set(side * 0.72, -0.092, -2.22);
      ductGrp.rotation.y = side * -0.29;
      if (side < 0) ductGrp.scale.x = -1;

      const frame = new THREE.Mesh(sideIntakeFrameGeo, carbonMat);
      const meshBack = new THREE.Mesh(sideIntakeMeshGeo, hexMeshMat);
      meshBack.position.set(0.0, 0.0, -0.018);
      const vane = new THREE.Mesh(sideVaneGeo, carbonMat);
      vane.position.set(0.01, -0.005, -0.035);
      ductGrp.add(frame, meshBack, vane);
      this.bodyGroup.add(ductGrp);
    });

    // Twin high central hexagonal exhaust bezels above SP-001 (Apex GT-8 sheet rear accuracy)
    const hexExhaustGeo = new THREE.CylinderGeometry(0.072, 0.072, 0.16, 6);
    hexExhaustGeo.rotateX(Math.PI * 0.5);
    [-0.14, 0.14].forEach((hx) => {
      const hOuter = new THREE.Mesh(hexExhaustGeo, carbonMat);
      hOuter.position.set(hx, 0.31, 2.24);
      const hInner = new THREE.Mesh(hexExhaustGeo, trimMat);
      hInner.scale.set(0.76, 0.76, 1.12);
      hInner.position.set(hx, 0.31, 2.25);
      this.bodyGroup.add(hOuter, hInner);
    });

    this.disposables.push(
      underGeo, splitterGeo, skirtGeo, sideCavityGeo, sideBladeGeo,
      doorHandleGeo, sideCreaseGeo, cowlGeo, wiperGeo, hoodDuctOuterGeo,
      hoodDuctCoreGeo, hoodSlatGeo, hoodSpineGeo, frontBackingGeo,
      centerGrilleGeo, grilleBarGeo, noseBridgeGeo, chinStrakeGeo,
      sideIntakeFrameGeo, sideIntakeMeshGeo, sideVaneGeo, emblemGeo, hexExhaustGeo
    );

    // --- 5. Sculpted Side Mirrors on Aerodynamic Stalks ---
    const stalkGeo = new THREE.BoxGeometry(0.18, 0.04, 0.07);
    const mirrorCapGeo = new THREE.SphereGeometry(0.085, 12, 8);
    mirrorCapGeo.scale(1.45, 0.65, 0.9);
    [-1, 1].forEach((side) => {
      const stalk = new THREE.Mesh(stalkGeo, glossBlackMat);
      stalk.position.set(side * 0.86, 0.43, -0.56);
      stalk.rotation.z = side * 0.32;
      const cap = new THREE.Mesh(mirrorCapGeo, bodyPaintMat);
      cap.position.set(side * 0.99, 0.49, -0.54);
      this.bodyGroup.add(stalk, cap);
    });
    this.disposables.push(stalkGeo, mirrorCapGeo);

    // --- 6. HERO REAR FASCIA (Contoured Recessed Mesh + Crescent LED Taillights + Swept 6-Fin Diffuser) ---
    // Contoured beveled dark rear honeycomb recess band sweeping edge to edge (Apex GT-8 sheet)
    const fasciaBandGeo = buildBeveledAeroShape(
      [
        [-0.90, -0.115],
        [0.90, -0.115],
        [0.84, 0.125],
        [-0.84, 0.125],
      ],
      0.11,
      0.010,
      0.008
    );
    const fasciaBand = new THREE.Mesh(fasciaBandGeo, hexMeshMat);
    fasciaBand.position.set(0, 0.305, 2.215);
    this.bodyGroup.add(fasciaBand);

    // Sculpted upper rear bumper painted bridge capping the rear recess cleanly
    const rearBridgeGeo = buildBeveledAeroShape(
      [
        [-0.88, -0.022],
        [0.88, -0.022],
        [0.80, 0.036],
        [-0.80, 0.036],
      ],
      0.09,
      0.010,
      0.008
    );
    const rearBridge = new THREE.Mesh(rearBridgeGeo, bodyPaintMat);
    rearBridge.position.set(0, 0.435, 2.22);
    this.bodyGroup.add(rearBridge);

    // Framed beveled license plate pocket
    const platePocketGeo = buildBeveledAeroShape(
      [
        [-0.34, -0.095],
        [0.34, -0.095],
        [0.31, 0.095],
        [-0.31, 0.095],
      ],
      0.08,
      0.008,
      0.008
    );
    const platePocket = new THREE.Mesh(platePocketGeo, glossBlackMat);
    platePocket.position.set(0, 0.16, 2.235);
    const plateGeo = new THREE.PlaneGeometry(0.50, 0.13);
    const plateMesh = new THREE.Mesh(plateGeo, plateMat);
    plateMesh.position.set(0, 0.16, 2.286);
    this.bodyGroup.add(platePocket, plateMesh);
    this.disposables.push(fasciaBandGeo, rearBridgeGeo, platePocketGeo, plateGeo);

    // Signature curved-blade LED taillight assemblies + translucent red outer optical lenses
    const ledDotGeo = new THREE.SphereGeometry(0.015, 8, 8);
    const tailOuterLensMat = new THREE.MeshPhysicalMaterial({
      color: 0xb91c1c,
      roughness: 0.08,
      metalness: 0.06,
      transparent: true,
      opacity: 0.42,
      clearcoat: 1.0,
      clearcoatRoughness: 0.04,
      depthWrite: false,
    });
    this.disposables.push(ledDotGeo, tailOuterLensMat);

    [-1, 1].forEach((side) => {
      // Dark concave bezel housing
      const housingCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(side * 0.34, 0.31, 2.255),
        new THREE.Vector3(side * 0.62, 0.38, 2.245),
        new THREE.Vector3(side * 0.87, 0.34, 2.185),
        new THREE.Vector3(side * 0.72, 0.26, 2.22),
      ]);
      const housingGeo = new THREE.TubeGeometry(housingCurve, 16, 0.044, 8, false);
      const housing = new THREE.Mesh(housingGeo, trimMat);
      this.bodyGroup.add(housing);
      this.disposables.push(housingGeo);

      // Swept outer boomerang LED blade (defined crisp optical edge)
      const bladeCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(side * 0.35, 0.31, 2.29),
        new THREE.Vector3(side * 0.60, 0.385, 2.275),
        new THREE.Vector3(side * 0.84, 0.345, 2.22),
        new THREE.Vector3(side * 0.68, 0.285, 2.255),
      ]);
      const bladeGeo = new THREE.TubeGeometry(bladeCurve, 18, 0.013, 8, false);
      const blade = new THREE.Mesh(bladeGeo, this.tailBladeMat);
      this.bodyGroup.add(blade);
      this.disposables.push(bladeGeo);

      // Secondary inner LED accent line
      const innerCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(side * 0.42, 0.29, 2.288),
        new THREE.Vector3(side * 0.64, 0.305, 2.268),
        new THREE.Vector3(side * 0.79, 0.32, 2.238),
      ]);
      const innerGeo = new THREE.TubeGeometry(innerCurve, 12, 0.008, 6, false);
      const inner = new THREE.Mesh(innerGeo, this.tailDotMat);
      this.bodyGroup.add(inner);
      this.disposables.push(innerGeo);

      // 6 individual micro-LED dot elements tucked cleanly inside the dark reflector cavity
      for (let d = 0; d < 6; d++) {
        const u = d / 5;
        const pos = bladeCurve.getPoint(0.08 + u * 0.62);
        const dot = new THREE.Mesh(ledDotGeo, this.tailDotMat);
        dot.position.set(pos.x, pos.y - 0.028, pos.z - 0.005);
        this.bodyGroup.add(dot);
      }

      // Translucent crimson outer optical lens shell wrapping each taillight cavity
      const lensCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(side * 0.34, 0.31, 2.295),
        new THREE.Vector3(side * 0.61, 0.382, 2.283),
        new THREE.Vector3(side * 0.86, 0.342, 2.226),
        new THREE.Vector3(side * 0.70, 0.275, 2.262),
      ]);
      const outerLensGeo = new THREE.TubeGeometry(lensCurve, 16, 0.036, 8, false);
      const outerLens = new THREE.Mesh(outerLensGeo, tailOuterLensMat);
      this.bodyGroup.add(outerLens);
      this.disposables.push(outerLensGeo);
    });

    // Tight localized rear crimson PointLight illuminating bumper/diffuser/near asphalt (no big halo!)
    this.tailPointLight = new THREE.PointLight(0xff2418, 3.2, 7.5, 2.0);
    this.tailPointLight.position.set(0, 0.34, 2.55);
    this.bodyGroup.add(this.tailPointLight);

    // Center high-mount slim LED brake blade beneath decklid lip
    const centerBrakeGeo = new THREE.BoxGeometry(0.54, 0.020, 0.04);
    const centerBrake = new THREE.Mesh(centerBrakeGeo, this.brakeBarMat);
    centerBrake.position.set(0, 0.445, 2.24);
    this.bodyGroup.add(centerBrake);

    // Subtle reverse light slits
    const revGeo = new THREE.BoxGeometry(0.14, 0.022, 0.04);
    [-0.38, 0.38].forEach((rx) => {
      const rl = new THREE.Mesh(revGeo, this.reverseLightMat);
      rl.position.set(rx, 0.21, 2.26);
      this.bodyGroup.add(rl);
    });
    this.disposables.push(centerBrakeGeo, revGeo);

    // Aggressive multi-channel sculpted carbon rear diffuser + 6 swept beveled vertical aero fins
    const diffBackGeo = buildBeveledAeroShape(
      [
        [-0.86, -0.14],
        [0.86, -0.14],
        [0.80, 0.13],
        [-0.80, 0.13],
      ],
      0.20,
      0.012,
      0.010
    );
    const diffBack = new THREE.Mesh(diffBackGeo, trimMat);
    diffBack.position.set(0, -0.045, 2.155);
    this.bodyGroup.add(diffBack);

    const diffBaseGeo = buildBeveledAeroShape(
      [
        [-0.85, -0.16],
        [0.85, -0.16],
        [0.78, 0.14],
        [-0.78, 0.14],
      ],
      0.045,
      0.008,
      0.008
    );
    diffBaseGeo.rotateX(Math.PI * 0.5);
    const diffBase = new THREE.Mesh(diffBaseGeo, carbonMat);
    diffBase.position.set(0, -0.19, 2.145);
    diffBase.rotation.x = -0.14;
    this.bodyGroup.add(diffBase);

    const finGeo = buildBeveledAeroShape(
      [
        [-0.17, -0.12],
        [0.16, -0.14],
        [0.12, 0.12],
        [-0.13, 0.11],
      ],
      0.028,
      0.005,
      0.005
    );
    finGeo.rotateY(Math.PI * 0.5);
    [-0.70, -0.44, -0.16, 0.16, 0.44, 0.70].forEach((fx) => {
      const fin = new THREE.Mesh(finGeo, carbonMat);
      fin.position.set(fx, -0.08, 2.17);
      fin.rotation.x = -0.14;
      this.bodyGroup.add(fin);
    });

    // Dual sculpted hollow trapezoidal brushed-titanium exhaust outlets
    const exhaustBezelGeo = buildExhaustBezelGeometry(1.0);
    const exhaustInnerGeo = new THREE.BoxGeometry(0.19, 0.085, 0.20);
    [-0.62, 0.62].forEach((ex) => {
      const bezel = new THREE.Mesh(exhaustBezelGeo, brushedTitaniumMat);
      bezel.position.set(ex, 0.03, 2.21);
      if (ex > 0) bezel.scale.x = -1; // mirror trapezoid inward
      const inner = new THREE.Mesh(exhaustInnerGeo, trimMat);
      inner.position.set(ex, 0.03, 2.17);
      const lip = new THREE.Mesh(exhaustBezelGeo, heatTintMat);
      lip.scale.set(ex > 0 ? -0.92 : 0.92, 0.92, 0.18);
      lip.position.set(ex, 0.03, 2.29);
      this.bodyGroup.add(bezel, inner, lip);
    });
    this.disposables.push(diffBackGeo, diffBaseGeo, finGeo, exhaustBezelGeo, exhaustInnerGeo);

    // Refined low-slung swan-neck carbon airfoil rear spoiler (configurable per vehicle template)
    if (visualConfig.hasRearSpoiler) {
      const wingCurve = new THREE.Shape();
      wingCurve.moveTo(-0.18, 0.01);
      wingCurve.quadraticCurveTo(0, 0.038, 0.18, 0.015);
      wingCurve.lineTo(0.16, -0.008);
      wingCurve.quadraticCurveTo(0, 0.005, -0.18, -0.01);
      wingCurve.closePath();
      const wingGeo = new THREE.ExtrudeGeometry(wingCurve, {
        depth: 1.98,
        bevelEnabled: true,
        bevelThickness: 0.012,
        bevelSize: 0.008,
        bevelSegments: 2,
      });
      wingGeo.translate(0, 0, -0.99);
      wingGeo.rotateY(-Math.PI * 0.5);
      const wingMesh = new THREE.Mesh(wingGeo, carbonMat);
      wingMesh.position.set(0, 0.78, 2.08);
      wingMesh.rotation.x = 0.08;
      wingMesh.castShadow = true;
      this.bodyGroup.add(wingMesh);

      const endplateGeo = buildBeveledAeroShape(
        [
          [-0.20, -0.085],
          [0.18, -0.075],
          [0.15, 0.095],
          [-0.14, 0.095],
        ],
        0.024,
        0.006,
        0.005
      );
      endplateGeo.rotateY(Math.PI * 0.5);
      [-1.0, 1.0].forEach((sx) => {
        const ep = new THREE.Mesh(endplateGeo, bodyPaintMat);
        ep.position.set(sx, 0.76, 2.10);
        this.bodyGroup.add(ep);
      });
      // Sculpted swept swan-neck wing pylons (Apex GT-8 reference)
      const pylonShapeGeo = buildBeveledAeroShape(
        [
          [-0.08, -0.16],
          [0.04, -0.16],
          [0.10, 0.16],
          [0.0, 0.17],
        ],
        0.026,
        0.005,
        0.005
      );
      pylonShapeGeo.rotateY(Math.PI * 0.5);
      [-0.42, 0.42].forEach((sx) => {
        const strut = new THREE.Mesh(pylonShapeGeo, glossBlackMat);
        strut.position.set(sx, 0.63, 2.04);
        this.bodyGroup.add(strut);
      });
      this.disposables.push(wingGeo, endplateGeo, pylonShapeGeo);
    }

    // --- 7. Angular/Triangular Integrated Sports-Car Headlight Assemblies ---
    const headHousingGeo = buildAngularHeadlightGeometry(1.0, 0.14);
    const headTrimGeo = buildAngularHeadlightGeometry(1.05, 0.03);
    const headReflectorGeo = buildAngularHeadlightGeometry(0.84, 0.05);
    const headLensGeo = buildAngularHeadlightGeometry(1.02, 0.02);
    const projectorLensGeo = new THREE.SphereGeometry(0.024, 10, 10);
    const projectorBezelGeo = new THREE.TorusGeometry(0.027, 0.005, 6, 14);
    const chromeReflectorMat = new THREE.MeshStandardMaterial({
      color: 0xd1dae6,
      roughness: 0.14,
      metalness: 0.96,
      envMapIntensity: 1.4,
    });
    const headGlassLensMat = new THREE.MeshPhysicalMaterial({
      color: 0xdce8f8,
      roughness: 0.04,
      metalness: 0.08,
      transparent: true,
      opacity: 0.26,
      clearcoat: 1.0,
      clearcoatRoughness: 0.03,
      depthWrite: false,
    });
    this.disposables.push(
      headHousingGeo,
      headTrimGeo,
      headReflectorGeo,
      headLensGeo,
      projectorLensGeo,
      projectorBezelGeo,
      chromeReflectorMat,
      headGlassLensMat
    );

    [-1, 1].forEach((side) => {
      const assembly = new THREE.Group();
      // Properly seated flush along the sculpted fender/hood line (no burying into the nose shell)
      assembly.position.set(side * 0.68, 0.158, -2.145);
      assembly.rotation.set(-0.29, side * -0.32, side * 0.10);
      if (side < 0) assembly.scale.x = -1;

      const housing = new THREE.Mesh(headHousingGeo, trimMat);
      const outerRim = new THREE.Mesh(headTrimGeo, glossBlackMat);
      outerRim.position.set(0, 0, -0.056);
      const reflector = new THREE.Mesh(headReflectorGeo, chromeReflectorMat);
      reflector.position.set(0.01, 0, -0.025);
      assembly.add(housing, outerRim, reflector);

      // 3 individual white LED projector elements framed by dark optical bezel rings
      const ledCoords: Array<[number, number, number]> = [
        [-0.085, -0.004, -0.056],
        [0.012, 0.008, -0.054],
        [0.108, 0.020, -0.050],
      ];
      ledCoords.forEach(([lx, ly, lz]) => {
        const bezel = new THREE.Mesh(projectorBezelGeo, trimMat);
        bezel.position.set(lx, ly, lz - 0.002);
        const led = new THREE.Mesh(projectorLensGeo, headlightLedMat);
        led.scale.set(1.14, 0.86, 0.72);
        led.position.set(lx, ly, lz);
        assembly.add(bezel, led);
      });

      // Swept angular LED DRL blade hugging the lower contour inside the dark housing
      const drlCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(-0.21, -0.036, -0.070),
        new THREE.Vector3(-0.02, -0.022, -0.074),
        new THREE.Vector3(0.215, 0.002, -0.066),
      ]);
      const drlGeo = new THREE.TubeGeometry(drlCurve, 12, 0.0085, 6, false);
      const drl = new THREE.Mesh(drlGeo, headlightLedMat);
      assembly.add(drl);
      this.disposables.push(drlGeo);

      // Flush clearcoat transparent outer lens
      const lens = new THREE.Mesh(headLensGeo, headGlassLensMat);
      lens.position.set(0, 0.002, -0.080);
      assembly.add(lens);

      this.bodyGroup.add(assembly);

      // Iconic Apex GT-8 Y-branch white LED DRL fangs framed cleanly inside the carbon intake surround
      const upperFangCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(side * 0.56, 0.018, -2.268),
        new THREE.Vector3(side * 0.75, 0.002, -2.248),
        new THREE.Vector3(side * 0.89, 0.032, -2.172),
      ]);
      const lowerFangCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(side * 0.85, 0.014, -2.192),
        new THREE.Vector3(side * 0.78, -0.068, -2.242),
        new THREE.Vector3(side * 0.61, -0.155, -2.275),
      ]);
      const upperFangGeo = new THREE.TubeGeometry(upperFangCurve, 10, 0.012, 6, false);
      const lowerFangGeo = new THREE.TubeGeometry(lowerFangCurve, 10, 0.012, 6, false);
      const upperFang = new THREE.Mesh(upperFangGeo, headlightLedMat);
      const lowerFang = new THREE.Mesh(lowerFangGeo, headlightLedMat);
      this.bodyGroup.add(upperFang, lowerFang);

      // Sculpted beveled carbon outer chin flick / dive plane wrapping into splitter endplate
      const canardGeo = buildBeveledAeroShape(
        [
          [-0.06, -0.12],
          [0.06, -0.09],
          [0.04, 0.12],
          [-0.05, 0.10],
        ],
        0.018,
        0.004,
        0.004
      );
      canardGeo.rotateX(Math.PI * 0.5);
      const canard = new THREE.Mesh(canardGeo, carbonMat);
      canard.position.set(side * 0.945, -0.075, -2.155);
      canard.rotation.set(0.14, side * -0.18, side * -0.22);
      this.bodyGroup.add(canard);
      this.disposables.push(upperFangGeo, lowerFangGeo, canardGeo);
    });

    // Real forward-facing warm yellow halogen (~3200K) SpotLight headlight beams
    this.headlightMountPos = { x: 0.68, y: 0.14, z: -2.22 };
    this.headlightLeft = new THREE.SpotLight(visualConfig.headlightColor, 135, 78, 0.58, 0.72, 1.32);
    this.headlightLeft.position.set(-0.68, 0.14, -2.22);
    this.headlightTargetLeft = new THREE.Object3D();
    this.headlightTargetLeft.position.set(-0.55, -0.78, -28);
    this.headlightLeft.target = this.headlightTargetLeft;

    this.headlightRight = new THREE.SpotLight(visualConfig.headlightColor, 135, 78, 0.58, 0.72, 1.32);
    this.headlightRight.position.set(0.68, 0.14, -2.22);
    this.headlightTargetRight = new THREE.Object3D();
    this.headlightTargetRight.position.set(0.55, -0.78, -28);
    this.headlightRight.target = this.headlightTargetRight;

    this.bodyGroup.add(
      this.headlightLeft,
      this.headlightTargetLeft,
      this.headlightRight,
      this.headlightTargetRight
    );

    // --- 8. Dual Flickering Blue Exhaust Flame Cones Originating Inside Bezels ---
    const flameGeo = new THREE.ConeGeometry(0.062, 0.68, 8, 1, true);
    flameGeo.rotateX(Math.PI * 0.5);
    flameGeo.translate(0, 0, 0.34);
    this.flameMat = new THREE.MeshBasicMaterial({
      map: textures.flameStreakMap,
      color: 0x7dd3fc,
      transparent: true,
      opacity: 0.0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });
    [-0.62, 0.62].forEach((ex) => {
      const cone = new THREE.Mesh(flameGeo, this.flameMat);
      cone.position.set(ex, 0.03, 2.24);
      cone.visible = false;
      this.bodyGroup.add(cone);
      this.flameMeshes.push(cone);
    });
    this.disposables.push(flameGeo, this.flameMat);

    // --- 9. Subtle Laterally Feathered Warm Halogen Haze & Twin Elongated Directional Rear Road Reflections ---
    const beamGeo = new THREE.PlaneGeometry(4.4, 12.0);
    beamGeo.rotateX(-Math.PI * 0.5);
    const beamTex = createBeamHazeTexture();
    this.beamMat = new THREE.MeshBasicMaterial({
      map: beamTex,
      transparent: true,
      opacity: 0.018,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      polygonOffset: true,
      polygonOffsetFactor: -2,
    });
    this.beamMesh = new THREE.Mesh(beamGeo, this.beamMat);
    this.beamMesh.position.set(0, 0.048, -7.8);
    this.root.add(this.beamMesh);
    this.disposables.push(beamGeo, this.beamMat, beamTex);

    // Twin narrow elongated directional taillight bounce on dry asphalt
    const tailStreakGeo = new THREE.PlaneGeometry(1.15, 3.8);
    tailStreakGeo.rotateX(-Math.PI * 0.5);
    const tgTex = createTailStreakTexture();
    this.tailBounceMat = new THREE.MeshBasicMaterial({
      map: tgTex,
      transparent: true,
      opacity: 0.09,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    this.tailGlowLeft = new THREE.Mesh(tailStreakGeo, this.tailBounceMat);
    this.tailGlowLeft.position.set(-0.66, 0.046, 4.15);
    this.tailGlowRight = new THREE.Mesh(tailStreakGeo, this.tailBounceMat);
    this.tailGlowRight.position.set(0.66, 0.046, 4.15);
    this.root.add(this.tailGlowLeft, this.tailGlowRight);
    this.disposables.push(tailStreakGeo, this.tailBounceMat, tgTex);

    // --- 10. Ground Contact Shadow ---
    const shadowGeo = new THREE.PlaneGeometry(3.12, 5.5);
    shadowGeo.rotateX(-Math.PI * 0.5);
    this.contactShadow = new THREE.Mesh(shadowGeo, contactShadowMat);
    this.contactShadow.position.set(0, 0.036, 0);
    this.root.add(this.contactShadow);
    this.disposables.push(shadowGeo);

    // --- 11. Four High-Detail Concave Alloy Wheels & Rounded Pneumatic Tires ---
    const builtWheels = buildHighDetailWheels(
      this.chassisPivot,
      cfg,
      {
        bodyPaintMat,
        glossBlackMat,
        carbonMat,
        trimMat,
        interiorMat,
        tireMat,
        rimMat,
        rimBrightMat,
        discMat,
        caliperMat,
      },
      'apex_5spoke',
      this.disposables
    );
    this.wheels.push(...builtWheels);

    // --- 12. Skid Mark Pool ---
    const skidGeo = new THREE.PlaneGeometry(0.30, 0.96);
    skidGeo.rotateX(-Math.PI * 0.5);
    const skidMat = new THREE.MeshBasicMaterial({
      color: 0x05070a,
      transparent: true,
      opacity: 0.48,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    this.skidMarks = new THREE.InstancedMesh(skidGeo, skidMat, this.maxSkidMarks);
    this.skidMarks.count = 0;
    this.skidMarks.frustumCulled = false;
    this.disposables.push(skidGeo, skidMat);
  }

  public clearSkidMarks(): void {
    this.skidCursor = 0;
    this.skidCount = 0;
    this.skidMarks.count = 0;
    for (let i = 0; i < 4; i++) {
      this.lastSkidPos[i].set(9999, 0, 9999);
    }
  }

  /**
   * Scales real headlight SpotLights and rear bounce PointLight for Android GPU budgets:
   * - 'dual': twin stereo left/right beams + tight localized rear red PointLight (player on MEDIA/ALTA)
   * - 'single': single centered wider beam halving fragment light cost (player LOW / nearest rival or police)
   * - 'off': keeps emissive lenses & volumetric cone visible with 0 real-time dynamic lights (distant CPU/police)
   */
  public setDynamicLightMode(mode: 'dual' | 'single' | 'off'): void {
    if (this.dynamicLightMode === mode) return;
    this.dynamicLightMode = mode;
    this.dualHeadlights = mode === 'dual';
    const hp = this.headlightMountPos;
    if (mode === 'dual') {
      this.headlightLeft.position.set(-hp.x, hp.y, hp.z);
      this.headlightLeft.color.setHex(this.headlightColorHex);
      this.headlightLeft.visible = true;
      this.headlightRight.position.set(hp.x, hp.y, hp.z);
      this.headlightRight.color.setHex(this.headlightColorHex);
      this.headlightRight.visible = true;
      this.tailPointLight.visible = true;
    } else if (mode === 'single') {
      this.headlightLeft.position.set(0, hp.y + 0.02, hp.z);
      this.headlightLeft.color.setHex(this.headlightColorHex);
      this.headlightLeft.visible = true;
      this.headlightRight.visible = false;
      this.tailPointLight.visible = false;
    } else {
      this.headlightLeft.visible = false;
      this.headlightRight.visible = false;
      this.tailPointLight.visible = false;
    }
  }

  public setHeadlightMode(dual: boolean): void {
    this.setDynamicLightMode(dual ? 'dual' : 'single');
  }

  /**
   * Switches between functional automotive Low Beam and High Beam modes.
   * Transitions smoothly via damping inside syncFromPhysics().
   */
  public setBeamMode(mode: 'low' | 'high'): void {
    this.beamMode = mode;
  }

  public setEnvironmentLighting(headlightsOn: boolean, headlightScale: number, tailGlowScale: number): void {
    this.envHeadlightsOn = headlightsOn;
    this.envHeadlightScale = headlightScale;
    this.envTailGlowScale = tailGlowScale;
  }

  /**
   * Computes exact vertical lift so the lowest point of the car's rotated hull
   * rests flush on/above y = 0 at ANY roll or pitch angle (mathematically zero ground penetration!).
   */
  public static computeRolloverLift(rollAngle: number, pitchAngle: number, halfWidth = 1.02, halfLength = 2.30, height = 1.24): number {
    const cosR = Math.cos(rollAngle);
    const sinR = Math.sin(rollAngle);
    const cosP = Math.cos(pitchAngle);
    const sinP = Math.sin(pitchAngle);
    let minY = Infinity;
    for (let sx = -1; sx <= 1; sx += 2) {
      for (let sy = 0; sy <= 1; sy++) {
        for (let sz = -1; sz <= 1; sz += 2) {
          const lx = sx * halfWidth;
          const ly = sy * height;
          const lz = sz * halfLength;
          // Rotate by Z (roll), then X (pitch) matching YXZ order (local Y transform)
          const ry1 = lx * sinR + ly * cosR;
          const yRot = ry1 * cosP - lz * sinP;
          if (yRot < minY) minY = yRot;
        }
      }
    }
    return Math.max(0, -minY);
  }

  public syncFromPhysics(
    state: VehiclePhysicsState,
    cfg: VehicleConfig,
    dt: number,
    shiftPopTimer: number,
    roadSlope = 0,
    pose?: RenderPoseOverride
  ): void {
    const safeDt = Math.max(0.001, Math.min(dt, 0.05));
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
    // Align root cleanly with overpass/tunnel road pitch slope and yaw
    const slopePitch = Math.atan(roadSlope) * 0.9;
    this.root.rotation.order = 'YXZ';
    this.root.rotation.set(slopePitch, pyaw, 0);

    // Exact 8-corner rotated contact lift keeps BOTH chassis & wheels strictly above the asphalt
    const rollLift = VehicleMesh.computeRolloverLift(
      prollAngle,
      ppitchFlip,
      cfg.colliderHalfWidth,
      cfg.colliderHalfLength,
      this.hullHeight
    );
    this.chassisPivot.position.y = rollLift;
    this.chassisPivot.rotation.order = 'YXZ';
    this.chassisPivot.rotation.set(ppitchFlip, 0, prollAngle);

    // Subtle body vibration strictly on impacts (zero jitter during smooth driving)
    let shakeX = 0;
    let shakeY = 0;
    let shakeRoll = 0;
    if (state.impactShake > 0.02) {
      this.shakePhase += safeDt * 68;
      const amp = Math.min(1, state.impactShake);
      shakeX = Math.sin(this.shakePhase * 1.1) * 0.028 * amp;
      shakeY = Math.cos(this.shakePhase * 1.7) * 0.022 * amp;
      shakeRoll = Math.sin(this.shakePhase * 1.4) * 0.026 * amp;
    }

    // Progressive visual damage: subtle body panel tilt & paint charring/scuffing (wreck stays visible!)
    const dmgNorm = THREE.MathUtils.clamp((state.damage ?? 0) / 100, 0, 1);
    const dmgTiltX = dmgNorm > 0.2 ? (dmgNorm - 0.2) * 0.055 : 0;
    const dmgTiltZ = dmgNorm > 0.35 ? (dmgNorm - 0.35) * -0.068 : 0;
    this.bodyGroup.position.set(shakeX, 0.43 + pheave + shakeY, 0);
    this.bodyGroup.rotation.set(ppitch + dmgTiltX, 0, -proll + shakeRoll + dmgTiltZ);

    if (this.bodyPaintMatRef) {
      const charFactor = state.isDestroyed ? 0.72 : Math.pow(dmgNorm, 1.45) * 0.42;
      if (Math.abs(charFactor - this.lastCharFactor) > 0.004) {
        this.lastCharFactor = charFactor;
        this.tmpPaintColor.copy(this.basePaintColor).lerp(this.charredPaintColor, charFactor);
        this.bodyPaintMatRef.color.copy(this.tmpPaintColor);
        this.bodyPaintMatRef.clearcoat = THREE.MathUtils.lerp(this.baseClearcoat, 0.14, charFactor);
      }
    }

    const uprightFactor = THREE.MathUtils.clamp(Math.abs(Math.cos(state.rollAngle)), 0.18, 1.0);
    const shadowScale = 1 + state.heave * 1.4 - Math.min(0.28, (state.bounceY ?? 0) * 0.16);
    this.contactShadow.scale.set(
      shadowScale * (0.72 + 0.28 * uprightFactor),
      1,
      shadowScale
    );

    // Smooth Low / High beam warm halogen optic transitions (~3200K) + damage & environment state
    const isHigh = this.beamMode === 'high';
    const lightDamageLeft = state.isDestroyed ? 0 : dmgNorm > 0.78 ? 0.35 : 1.0;
    const lightDamageRight = state.isDestroyed ? 0 : dmgNorm > 0.56 ? 0.12 : 1.0;
    const envOn = this.envHeadlightsOn && !state.isDestroyed;
    const envMult = envOn ? this.envHeadlightScale : 0;

    const targetAngle = (isHigh ? 0.44 : 0.58) + (this.dualHeadlights ? 0 : 0.08);
    const targetPenumbra = isHigh ? 0.58 : 0.72;
    const targetDist = isHigh ? 145 : 78;
    const targetDecay = isHigh ? 1.22 : 1.32;
    const baseIntensity = (isHigh ? 220 : 135) * (this.dualHeadlights ? 1.0 : 1.15) * envMult;
    const targetY = isHigh ? -0.15 : -0.78;
    const targetZ = isHigh ? -56 : -28;
    const targetLed = envOn ? (isHigh ? 4.2 : 3.0) * lightDamageLeft : 0.15 * lightDamageLeft;
    const targetHaze = envOn ? (isHigh ? 0.032 : 0.018) * uprightFactor * envMult * lightDamageLeft : 0;

    const beamLambda = 9.5;
    if (this.dynamicLightMode !== 'off') {
      this.headlightLeft.angle = THREE.MathUtils.damp(this.headlightLeft.angle, targetAngle, beamLambda, safeDt);
      this.headlightLeft.penumbra = THREE.MathUtils.damp(this.headlightLeft.penumbra, targetPenumbra, beamLambda, safeDt);
      this.headlightLeft.distance = THREE.MathUtils.damp(this.headlightLeft.distance, targetDist, beamLambda, safeDt);
      this.headlightLeft.decay = THREE.MathUtils.damp(this.headlightLeft.decay, targetDecay, beamLambda, safeDt);
      this.headlightLeft.intensity = THREE.MathUtils.damp(this.headlightLeft.intensity, baseIntensity * lightDamageLeft, beamLambda, safeDt);
      this.headlightTargetLeft.position.x = THREE.MathUtils.damp(
        this.headlightTargetLeft.position.x,
        this.dualHeadlights ? -0.55 : 0,
        beamLambda,
        safeDt
      );
      this.headlightTargetLeft.position.y = THREE.MathUtils.damp(this.headlightTargetLeft.position.y, targetY, beamLambda, safeDt);
      this.headlightTargetLeft.position.z = THREE.MathUtils.damp(this.headlightTargetLeft.position.z, targetZ, beamLambda, safeDt);

      if (this.dualHeadlights) {
        this.headlightRight.angle = this.headlightLeft.angle;
        this.headlightRight.penumbra = this.headlightLeft.penumbra;
        this.headlightRight.distance = this.headlightLeft.distance;
        this.headlightRight.decay = this.headlightLeft.decay;
        this.headlightRight.intensity = THREE.MathUtils.damp(this.headlightRight.intensity, baseIntensity * lightDamageRight, beamLambda, safeDt);
        this.headlightTargetRight.position.y = this.headlightTargetLeft.position.y;
        this.headlightTargetRight.position.z = this.headlightTargetLeft.position.z;
      }
    }

    this.headlightLedMat.emissiveIntensity = THREE.MathUtils.damp(
      this.headlightLedMat.emissiveIntensity,
      targetLed,
      beamLambda,
      safeDt
    );
    this.beamMat.opacity = THREE.MathUtils.damp(this.beamMat.opacity, targetHaze, beamLambda, safeDt);
    this.beamMesh.visible = this.beamMat.opacity > 0.002 && Math.cos(state.rollAngle) > 0.65;

    // Coherent reactive LED blades, brake strip, localized PointLight & twin elongated road reflections
    const braking = state.brakeActive > 0.08 && !state.reversing && !state.isDestroyed;
    const handbraking = state.handbrakeActive > 0.1 && !state.isDestroyed;
    const tailDmgScale = state.isDestroyed ? 0.0 : dmgNorm > 0.72 ? 0.55 : 1.0;
    const bladeIntensity =
      (braking ? 5.8 : handbraking ? 4.2 : state.isDrifting ? 2.6 : 1.55) * tailDmgScale;
    this.tailBladeMat.emissiveIntensity = bladeIntensity;
    this.tailDotMat.emissiveIntensity = bladeIntensity * 1.08;
    this.brakeBarMat.emissiveIntensity = (braking ? 6.8 : handbraking ? 4.8 : 0.35) * tailDmgScale;
    this.reverseLightMat.emissiveIntensity =
      state.reversing && state.brakeActive > 0.05 && !state.isDestroyed ? 4.5 : 0.0;

    const tailStreakOpacity =
      (braking ? 0.26 : handbraking ? 0.20 : 0.08) * uprightFactor * this.envTailGlowScale * tailDmgScale;
    this.tailBounceMat.opacity = tailStreakOpacity;
    const showTailStreaks = tailStreakOpacity > 0.01 && Math.cos(state.rollAngle) > 0.65;
    this.tailGlowLeft.visible = showTailStreaks;
    this.tailGlowRight.visible = showTailStreaks;

    if (this.dualHeadlights) {
      const targetRearLight = (braking ? 10.5 : handbraking ? 7.5 : 3.2) * this.envTailGlowScale * tailDmgScale;
      this.tailPointLight.intensity = THREE.MathUtils.damp(
        this.tailPointLight.intensity,
        targetRearLight,
        14,
        safeDt
      );
    }

    // Reactive blue exhaust flames originating inside the dual titanium outlets
    this.flamePhase += dt * 44;
    const hardAccel = state.throttleActive > 0.78 && !state.reversing && state.rpm > 4200;
    const showFlames = hardAccel || shiftPopTimer > 0;
    if (showFlames) {
      const popBoost = shiftPopTimer > 0 ? 1.55 : 0.65;
      const flicker = 0.72 + 0.28 * Math.sin(this.flamePhase * 1.8) * Math.cos(this.flamePhase * 0.9);
      this.flameMat.opacity = Math.min(0.95, (shiftPopTimer > 0 ? 0.95 : 0.6) * flicker);
      this.flameMeshes.forEach((cone, idx) => {
        cone.visible = true;
        const len = (0.7 + idx * 0.12) * popBoost * (0.82 + 0.28 * Math.sin(this.flamePhase + idx * 2.1));
        cone.scale.set(shiftPopTimer > 0 ? 1.25 : 0.95, shiftPopTimer > 0 ? 1.25 : 0.95, len);
      });
    } else if (this.flameMat.opacity > 0.001) {
      this.flameMat.opacity = 0;
      this.flameMeshes.forEach((cone) => {
        cone.visible = false;
      });
    }

    // 4 independent functional wheels
    for (let i = 0; i < 4; i++) {
      const ws = state.wheels[i];
      const rig = this.wheels[i];
      const hubY = THREE.MathUtils.clamp(
        cfg.wheelRadius + ws.compression * 0.28,
        cfg.wheelRadius - 0.04,
        cfg.wheelRadius + 0.06
      );
      rig.hubPivot.position.set(ws.localX, hubY, ws.localZ);
      rig.hubPivot.rotation.y = ws.steerAngle;
      rig.spinGroup.rotation.x = ws.spinAngle;

      if (state.speed > 4.2 && ws.slipRatio > 0.55) {
        _skidWorldPos.set(ws.localX, 0.040, ws.localZ);
        _skidWorldPos.applyAxisAngle(THREE.Object3D.DEFAULT_UP, state.yaw);
        _skidWorldPos.x += state.x;
        _skidWorldPos.y = state.y + 0.040;
        _skidWorldPos.z += state.z;

        const dist = _skidWorldPos.distanceTo(this.lastSkidPos[i]);
        if (dist > 0.65) {
          this.lastSkidPos[i].copy(_skidWorldPos);
          _skidDummy.position.copy(_skidWorldPos);
          const heading = Math.atan2(-state.vx, -state.vz);
          _skidDummy.rotation.set(slopePitch, heading, 0);
          _skidDummy.scale.set(1, 1, Math.min(1.65, Math.max(0.8, dist * 1.15)));
          _skidDummy.updateMatrix();
          this.skidMarks.setMatrixAt(this.skidCursor, _skidDummy.matrix);
          this.skidCursor = (this.skidCursor + 1) % this.maxSkidMarks;
          if (this.skidCount < this.maxSkidMarks) {
            this.skidCount += 1;
            this.skidMarks.count = this.skidCount;
          }
          this.skidMarks.instanceMatrix.needsUpdate = true;
        }
      }
    }
  }

  public resetForShowcase(cfg: VehicleConfig): void {
    this.root.position.set(0, 0, 0);
    this.root.rotation.order = 'YXZ';
    this.root.rotation.set(0, 0, 0);
    this.chassisPivot.position.set(0, 0, 0);
    this.chassisPivot.rotation.set(0, 0, 0);
    this.bodyGroup.position.set(0, 0.43, 0);
    this.bodyGroup.rotation.set(0, 0, 0);
    if (this.bodyPaintMatRef) {
      this.bodyPaintMatRef.color.copy(this.basePaintColor);
      this.bodyPaintMatRef.clearcoat = this.baseClearcoat;
      this.lastCharFactor = 0;
    }
    this.contactShadow.scale.set(1, 1, 1);
    this.headlightLeft.intensity = 0;
    this.headlightRight.intensity = 0;
    this.headlightLedMat.emissiveIntensity = 2.4;
    this.beamMat.opacity = 0;
    this.beamMesh.visible = false;
    this.tailBladeMat.emissiveIntensity = 1.8;
    this.tailDotMat.emissiveIntensity = 2.0;
    this.brakeBarMat.emissiveIntensity = 0.25;
    this.reverseLightMat.emissiveIntensity = 0;
    this.tailBounceMat.opacity = 0;
    this.tailGlowLeft.visible = false;
    this.tailGlowRight.visible = false;
    this.tailPointLight.intensity = 0;
    this.flameMat.opacity = 0;
    this.flameMeshes.forEach((cone) => {
      cone.visible = false;
    });
    const lf = cfg.wheelbase * (1 - cfg.frontWeightBias);
    const lr = cfg.wheelbase * cfg.frontWeightBias;
    const halfTrack = cfg.trackWidth * 0.5;
    const offsets: Array<[number, number]> = [
      [-halfTrack, -lf],
      [halfTrack, -lf],
      [-halfTrack - 0.05, lr],
      [halfTrack + 0.05, lr],
    ];
    for (let i = 0; i < 4; i++) {
      const rig = this.wheels[i];
      rig.hubPivot.position.set(offsets[i][0], cfg.wheelRadius, offsets[i][1]);
      rig.hubPivot.rotation.y = i < 2 ? 0.14 : 0; // slight stylish showroom wheel turn
      rig.spinGroup.rotation.x = 0;
    }
  }

  public updatePoliceVisuals(
    timeSec: number,
    sirenActive: boolean,
    isDestroyed: boolean,
    playerDistSq: number,
    weaponState: OfficerWeaponState,
    aimX: number,
    aimY: number,
    aimZ: number,
    dt: number,
    isDisabled: boolean
  ): void {
    this.policeLightbar?.update(timeSec, sirenActive, isDestroyed, playerDistSq);
    if (this.officerRig) {
      this.bodyGroup.updateWorldMatrix(true, false);
      this.officerRig.update(
        dt,
        weaponState,
        aimX,
        aimY,
        aimZ,
        this.bodyGroup.matrixWorld,
        isDisabled
      );
    }
  }

  public getMuzzleWorldPosition(out: THREE.Vector3): THREE.Vector3 | null {
    if (!this.officerRig) return null;
    return this.officerRig.getMuzzleWorldPosition(out);
  }

  public dispose(): void {
    this.officerRig?.dispose();
    this.disposables.forEach((d) => d.dispose());
  }
}
