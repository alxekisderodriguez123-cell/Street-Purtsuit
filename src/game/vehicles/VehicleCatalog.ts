import type { EngineAudioProfileId } from '../audio/EngineAudioProfiles';
import { DEFAULT_VEHICLE_CONFIG, type VehicleConfig } from '../config/vehicleConfig';
import {
  OBSIDIAN_HYPER_VISUAL,
  PLAYER_EXOTIC_VISUAL,
  POLICE_HEAVY_SUV_VISUAL,
  POLICE_SPORTS_VISUAL,
  POLICE_TOYOTA_VISUAL,
  RILEY_DP_VISUAL,
  ROJO_DIVA_VISUAL,
  type VehicleVisualConfig,
} from '../rendering/VehicleVisualConfig';
import type { PoliceVehicleCategory, WheelId } from '../types';

export type VehicleRole = 'player' | 'traffic' | 'rival' | 'police';

export interface VehicleDimensions {
  readonly lengthM: number;
  readonly widthM: number;
  readonly heightM: number;
  readonly groundClearanceM: number;
}

export interface WheelMountSpec {
  readonly id: WheelId;
  readonly isFront: boolean;
  readonly isLeft: boolean;
  readonly localX: number;
  readonly localY: number;
  readonly localZ: number;
  readonly radiusM: number;
  readonly widthM: number;
}

export interface VehicleCollisionSpec {
  readonly halfWidthM: number;
  readonly halfLengthM: number;
  readonly heightM: number;
  readonly restitution: number;
  readonly massKg: number;
}

export interface VehicleVisualMaterialSpec {
  readonly primaryPaintHex: number;
  readonly roughness: number;
  readonly metalness: number;
  readonly clearcoat: number;
  readonly rimColorHex: number;
  readonly accentColorHex: number;
  readonly lightbarEnabled?: boolean;
}

export interface VehicleModelRef {
  readonly modelKey:
    | 'apex_gt8_v1'
    | 'rojo_diva_v1'
    | 'obsidian_hyper_v1'
    | 'riley_dp_v1'
    | 'police_toyota_v1'
    | 'police_sports_v1'
    | 'police_suv_v1';
  readonly assetType: 'procedural_mesh';
}

export interface VehicleSpec {
  readonly id: string;
  readonly displayName: string;
  readonly categoryLabel: string;
  readonly role: VehicleRole;
  readonly policeCategory?: PoliceVehicleCategory;
  readonly playable: boolean;
  readonly modelRef: VehicleModelRef;
  readonly visual: VehicleVisualConfig;
  readonly dimensions: VehicleDimensions;
  readonly wheels: readonly [WheelMountSpec, WheelMountSpec, WheelMountSpec, WheelMountSpec];
  readonly physics: VehicleConfig;
  readonly collision: VehicleCollisionSpec;
  readonly material: VehicleVisualMaterialSpec;
  readonly audioProfileId: EngineAudioProfileId;
}

function buildFourWheelMounts(cfg: VehicleConfig): readonly [WheelMountSpec, WheelMountSpec, WheelMountSpec, WheelMountSpec] {
  const lf = cfg.wheelbase * (1 - cfg.frontWeightBias);
  const lr = cfg.wheelbase * cfg.frontWeightBias;
  const halfTrack = cfg.trackWidth * 0.5;
  return [
    { id: 'FL', isFront: true, isLeft: true, localX: -halfTrack, localY: cfg.wheelRadius, localZ: -lf, radiusM: cfg.wheelRadius, widthM: cfg.wheelWidth },
    { id: 'FR', isFront: true, isLeft: false, localX: halfTrack, localY: cfg.wheelRadius, localZ: -lf, radiusM: cfg.wheelRadius, widthM: cfg.wheelWidth },
    { id: 'RL', isFront: false, isLeft: true, localX: -halfTrack, localY: cfg.wheelRadius, localZ: lr, radiusM: cfg.wheelRadius, widthM: cfg.wheelWidth },
    { id: 'RR', isFront: false, isLeft: false, localX: halfTrack, localY: cfg.wheelRadius, localZ: lr, radiusM: cfg.wheelRadius, widthM: cfg.wheelWidth },
  ];
}

function matFromVisual(v: VehicleVisualConfig): VehicleVisualMaterialSpec {
  return {
    primaryPaintHex: v.paintColor,
    roughness: v.paintRoughness,
    metalness: v.paintMetalness,
    clearcoat: v.clearcoat,
    rimColorHex: v.rimColor,
    accentColorHex: v.rimAccentColor,
    lightbarEnabled: v.hasLightbar,
  };
}

/** Vehicle 1 — APEX GT-8 (Hero Metallic Orange Exotic Coupe) */
export const PLAYER_EXOTIC_SPEC: VehicleSpec = {
  id: 'player_exotic_coupe',
  displayName: 'Apex GT-8',
  categoryLabel: 'Coupé Exótico',
  role: 'player',
  playable: true,
  modelRef: { modelKey: 'apex_gt8_v1', assetType: 'procedural_mesh' },
  visual: PLAYER_EXOTIC_VISUAL,
  dimensions: { lengthM: 4.62, widthM: 2.04, heightM: 1.24, groundClearanceM: 0.14 },
  wheels: buildFourWheelMounts(DEFAULT_VEHICLE_CONFIG),
  physics: DEFAULT_VEHICLE_CONFIG,
  collision: {
    halfWidthM: DEFAULT_VEHICLE_CONFIG.colliderHalfWidth,
    halfLengthM: DEFAULT_VEHICLE_CONFIG.colliderHalfLength,
    heightM: 1.24,
    restitution: 0.16,
    massKg: DEFAULT_VEHICLE_CONFIG.mass,
  },
  material: matFromVisual(PLAYER_EXOTIC_VISUAL),
  audioProfileId: 'exotic_mid_v8',
};

/** Vehicle 2 — ROJO DIVA (Angular Italian V12 Wedge Supercar) */
const ROJO_DIVA_PHYSICS: VehicleConfig = {
  ...DEFAULT_VEHICLE_CONFIG,
  mass: 1525,
  wheelbase: 2.70,
  trackWidth: 1.84,
  colliderHalfWidth: 1.04,
  colliderHalfLength: 2.38,
  peakTorqueNm: 575,
  redlineRpm: 8200,
  shiftUpRpm: 7750,
  maxForwardSpeedMs: 82,
  brakeForceMax: 17400,
  tirePeakMu: 1.36,
};

export const ROJO_DIVA_SPEC: VehicleSpec = {
  id: 'rojo_diva_v12',
  displayName: 'Rojo Diva V12',
  categoryLabel: 'Superdeportivo V12',
  role: 'rival',
  playable: true,
  modelRef: { modelKey: 'rojo_diva_v1', assetType: 'procedural_mesh' },
  visual: ROJO_DIVA_VISUAL,
  dimensions: { lengthM: 4.78, widthM: 2.10, heightM: 1.18, groundClearanceM: 0.12 },
  wheels: buildFourWheelMounts(ROJO_DIVA_PHYSICS),
  physics: ROJO_DIVA_PHYSICS,
  collision: {
    halfWidthM: ROJO_DIVA_PHYSICS.colliderHalfWidth,
    halfLengthM: ROJO_DIVA_PHYSICS.colliderHalfLength,
    heightM: 1.18,
    restitution: 0.16,
    massKg: ROJO_DIVA_PHYSICS.mass,
  },
  material: matFromVisual(ROJO_DIVA_VISUAL),
  audioProfileId: 'exotic_mid_v8',
};

/** Vehicle 3 — OBSIDIAN HYPERCAR (Smooth Teardrop Low-Drag Streamliner) */
const OBSIDIAN_PHYSICS: VehicleConfig = {
  ...DEFAULT_VEHICLE_CONFIG,
  mass: 1380,
  wheelbase: 2.66,
  trackWidth: 1.78,
  colliderHalfWidth: 1.01,
  colliderHalfLength: 2.32,
  peakTorqueNm: 540,
  redlineRpm: 7800,
  shiftUpRpm: 7350,
  maxForwardSpeedMs: 80.5,
  brakeForceMax: 16900,
  tirePeakMu: 1.40,
};

export const OBSIDIAN_HYPER_SPEC: VehicleSpec = {
  id: 'obsidian_hypercar',
  displayName: 'Obsidian GT',
  categoryLabel: 'Hypercar Aero',
  role: 'rival',
  playable: true,
  modelRef: { modelKey: 'obsidian_hyper_v1', assetType: 'procedural_mesh' },
  visual: OBSIDIAN_HYPER_VISUAL,
  dimensions: { lengthM: 4.66, widthM: 2.02, heightM: 1.14, groundClearanceM: 0.12 },
  wheels: buildFourWheelMounts(OBSIDIAN_PHYSICS),
  physics: OBSIDIAN_PHYSICS,
  collision: {
    halfWidthM: OBSIDIAN_PHYSICS.colliderHalfWidth,
    halfLengthM: OBSIDIAN_PHYSICS.colliderHalfLength,
    heightM: 1.14,
    restitution: 0.16,
    massKg: OBSIDIAN_PHYSICS.mass,
  },
  material: matFromVisual(OBSIDIAN_HYPER_VISUAL),
  audioProfileId: 'exotic_mid_v8',
};

/** Vehicle 4 — RILEY MkXXVI DAYTONA PROTOTYPE (Endurance LMP/DP Race Prototype) */
const RILEY_DP_PHYSICS: VehicleConfig = {
  ...DEFAULT_VEHICLE_CONFIG,
  mass: 1090,
  wheelbase: 2.80,
  trackWidth: 1.80,
  wheelRadius: 0.34,
  colliderHalfWidth: 1.02,
  colliderHalfLength: 2.40,
  peakTorqueNm: 505,
  redlineRpm: 7400,
  shiftUpRpm: 6950,
  maxForwardSpeedMs: 79.0,
  brakeForceMax: 19200,
  tirePeakMu: 1.48,
};

export const RILEY_DP_SPEC: VehicleSpec = {
  id: 'riley_mkxxvi_dp',
  displayName: 'Riley MkXXVI DP',
  categoryLabel: 'Prototipo Daytona',
  role: 'rival',
  playable: true,
  modelRef: { modelKey: 'riley_dp_v1', assetType: 'procedural_mesh' },
  visual: RILEY_DP_VISUAL,
  dimensions: { lengthM: 4.82, widthM: 2.04, heightM: 1.10, groundClearanceM: 0.08 },
  wheels: buildFourWheelMounts(RILEY_DP_PHYSICS),
  physics: RILEY_DP_PHYSICS,
  collision: {
    halfWidthM: RILEY_DP_PHYSICS.colliderHalfWidth,
    halfLengthM: RILEY_DP_PHYSICS.colliderHalfLength,
    heightM: 1.10,
    restitution: 0.15,
    massKg: RILEY_DP_PHYSICS.mass,
  },
  material: matFromVisual(RILEY_DP_VISUAL),
  audioProfileId: 'exotic_mid_v8',
};

/**
 * Police Category 1 — TOYOTA POLICE INTERCEPTOR UNIDAD 09 (GR Supra Coupe Interceptor)
 */
const POLICE_TOYOTA_PHYSICS: VehicleConfig = {
  ...DEFAULT_VEHICLE_CONFIG,
  mass: 1640,
  wheelbase: 2.66,
  trackWidth: 1.78,
  cgHeight: 0.49,
  yawInertia: 2780,
  wheelRadius: 0.35,
  colliderHalfWidth: 1.03,
  colliderHalfLength: 2.34,
  peakTorqueNm: 585,
  redlineRpm: 7600,
  shiftUpRpm: 7100,
  maxForwardSpeedMs: 79.5, // ~286 km/h pursuit interceptor
  brakeForceMax: 18400,
  tirePeakMu: 1.38,
};

export const POLICE_TOYOTA_INTERCEPTOR_SPEC: VehicleSpec = {
  id: 'police_toyota_interceptor',
  displayName: 'Toyota Interceptor 09',
  categoryLabel: 'Patrulla Interceptor',
  role: 'police',
  policeCategory: 'toyota_interceptor',
  playable: false,
  modelRef: { modelKey: 'police_toyota_v1', assetType: 'procedural_mesh' },
  visual: POLICE_TOYOTA_VISUAL,
  dimensions: { lengthM: 4.68, widthM: 2.06, heightM: 1.34, groundClearanceM: 0.14 },
  wheels: buildFourWheelMounts(POLICE_TOYOTA_PHYSICS),
  physics: POLICE_TOYOTA_PHYSICS,
  collision: {
    halfWidthM: POLICE_TOYOTA_PHYSICS.colliderHalfWidth,
    halfLengthM: POLICE_TOYOTA_PHYSICS.colliderHalfLength,
    heightM: 1.34,
    restitution: 0.18,
    massKg: POLICE_TOYOTA_PHYSICS.mass,
  },
  material: matFromVisual(POLICE_TOYOTA_VISUAL),
  audioProfileId: 'interceptor_cross_v8',
};

/**
 * Police Category 2 — POLICE SPORTS INTERCEPTOR (High-Speed Pursuit Exotic)
 */
const POLICE_SPORTS_PHYSICS: VehicleConfig = {
  ...DEFAULT_VEHICLE_CONFIG,
  mass: 1510,
  wheelbase: 2.68,
  trackWidth: 1.82,
  cgHeight: 0.46,
  yawInertia: 2560,
  wheelRadius: 0.345,
  colliderHalfWidth: 1.02,
  colliderHalfLength: 2.32,
  peakTorqueNm: 615,
  redlineRpm: 8100,
  shiftUpRpm: 7600,
  maxForwardSpeedMs: 84.0, // ~302 km/h high-speed interceptor
  brakeForceMax: 18800,
  tirePeakMu: 1.44,
};

export const POLICE_SPORTS_CAR_SPEC: VehicleSpec = {
  id: 'police_sports_car',
  displayName: 'Police Sports 14',
  categoryLabel: 'Deportivo Policial',
  role: 'police',
  policeCategory: 'police_sports',
  playable: false,
  modelRef: { modelKey: 'police_sports_v1', assetType: 'procedural_mesh' },
  visual: POLICE_SPORTS_VISUAL,
  dimensions: { lengthM: 4.64, widthM: 2.04, heightM: 1.24, groundClearanceM: 0.13 },
  wheels: buildFourWheelMounts(POLICE_SPORTS_PHYSICS),
  physics: POLICE_SPORTS_PHYSICS,
  collision: {
    halfWidthM: POLICE_SPORTS_PHYSICS.colliderHalfWidth,
    halfLengthM: POLICE_SPORTS_PHYSICS.colliderHalfLength,
    heightM: 1.24,
    restitution: 0.17,
    massKg: POLICE_SPORTS_PHYSICS.mass,
  },
  material: matFromVisual(POLICE_SPORTS_VISUAL),
  audioProfileId: 'exotic_mid_v8',
};

/**
 * Police Category 3 — POLICE HEAVY TACTICAL SUV (High-Mass Roadblock & Ramming Unit)
 */
const POLICE_SUV_PHYSICS: VehicleConfig = {
  ...DEFAULT_VEHICLE_CONFIG,
  mass: 2620,
  wheelbase: 3.04,
  trackWidth: 1.94,
  cgHeight: 0.78, // higher center of gravity -> realistic heavy push AND physically overturnable on strong side/T-bone rams!
  yawInertia: 4450,
  wheelRadius: 0.43,
  wheelWidth: 0.31,
  colliderHalfWidth: 1.12,
  colliderHalfLength: 2.62,
  idleRpm: 760,
  redlineRpm: 6200,
  peakTorqueNm: 760,
  shiftUpRpm: 5800,
  maxForwardSpeedMs: 68.5, // ~246 km/h heavy SUV pursuit unit
  brakeForceMax: 22400,
  tirePeakMu: 1.16,
  frontCorneringStiffness: 9.8,
  rearCorneringStiffness: 10.6,
  angularDampingBase: 4.2,
  maxRollRad: (7.5 * Math.PI) / 180,
};

export const POLICE_HEAVY_SUV_SPEC: VehicleSpec = {
  id: 'police_heavy_suv',
  displayName: 'SUV Táctico 07',
  categoryLabel: 'SUV Pesado Policial',
  role: 'police',
  policeCategory: 'heavy_suv',
  playable: false,
  modelRef: { modelKey: 'police_suv_v1', assetType: 'procedural_mesh' },
  visual: POLICE_HEAVY_SUV_VISUAL,
  dimensions: { lengthM: 5.24, widthM: 2.24, heightM: 1.84, groundClearanceM: 0.25 },
  wheels: buildFourWheelMounts(POLICE_SUV_PHYSICS),
  physics: POLICE_SUV_PHYSICS,
  collision: {
    halfWidthM: POLICE_SUV_PHYSICS.colliderHalfWidth,
    halfLengthM: POLICE_SUV_PHYSICS.colliderHalfLength,
    heightM: 1.84,
    restitution: 0.14,
    massKg: POLICE_SUV_PHYSICS.mass,
  },
  material: matFromVisual(POLICE_HEAVY_SUV_VISUAL),
  audioProfileId: 'interceptor_cross_v8',
};

// Backward-compatible export alias
export const POLICE_INTERCEPTOR_SPEC: VehicleSpec = POLICE_TOYOTA_INTERCEPTOR_SPEC;

export const PLAYABLE_VEHICLES: readonly VehicleSpec[] = [
  PLAYER_EXOTIC_SPEC,
  ROJO_DIVA_SPEC,
  OBSIDIAN_HYPER_SPEC,
  RILEY_DP_SPEC,
];

export const POLICE_FLEET_SPECS: Record<PoliceVehicleCategory, VehicleSpec> = {
  toyota_interceptor: POLICE_TOYOTA_INTERCEPTOR_SPEC,
  police_sports: POLICE_SPORTS_CAR_SPEC,
  heavy_suv: POLICE_HEAVY_SUV_SPEC,
};

export const VEHICLE_CATALOG: Record<string, VehicleSpec> = {
  [PLAYER_EXOTIC_SPEC.id]: PLAYER_EXOTIC_SPEC,
  [ROJO_DIVA_SPEC.id]: ROJO_DIVA_SPEC,
  [OBSIDIAN_HYPER_SPEC.id]: OBSIDIAN_HYPER_SPEC,
  [RILEY_DP_SPEC.id]: RILEY_DP_SPEC,
  [POLICE_TOYOTA_INTERCEPTOR_SPEC.id]: POLICE_TOYOTA_INTERCEPTOR_SPEC,
  [POLICE_SPORTS_CAR_SPEC.id]: POLICE_SPORTS_CAR_SPEC,
  [POLICE_HEAVY_SUV_SPEC.id]: POLICE_HEAVY_SUV_SPEC,
  police_interceptor_v8: POLICE_TOYOTA_INTERCEPTOR_SPEC,
};

export function getVehicleSpec(id: string): VehicleSpec | undefined {
  return VEHICLE_CATALOG[id];
}

export function getPoliceSpecByCategory(category: PoliceVehicleCategory): VehicleSpec {
  return POLICE_FLEET_SPECS[category];
}
