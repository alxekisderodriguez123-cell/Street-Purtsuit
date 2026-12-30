import { DEFAULT_VEHICLE_CONFIG, type VehicleConfig } from '../config/vehicleConfig';
import type { TrafficCategory } from '../types';

export interface TrafficArchetypeSpec {
  readonly category: TrafficCategory;
  readonly label: string;
  readonly lengthM: number;
  readonly widthM: number;
  readonly heightM: number;
  readonly cruiseSpeedRangeMs: readonly [number, number];
  readonly physics: VehicleConfig;
  readonly paintPalette: readonly number[];
  readonly spawnWeight: number;
}

const SEDAN_PHYSICS: VehicleConfig = {
  ...DEFAULT_VEHICLE_CONFIG,
  mass: 1460,
  wheelbase: 2.72,
  trackWidth: 1.62,
  cgHeight: 0.52,
  yawInertia: 2450,
  wheelRadius: 0.32,
  wheelWidth: 0.22,
  colliderHalfWidth: 0.94,
  colliderHalfLength: 2.26,
  idleRpm: 750,
  redlineRpm: 6200,
  peakTorqueNm: 265,
  shiftUpRpm: 5600,
  maxForwardSpeedMs: 42,
  brakeForceMax: 12500,
  tirePeakMu: 1.05,
};

const SUV_VAN_PHYSICS: VehicleConfig = {
  ...DEFAULT_VEHICLE_CONFIG,
  mass: 2180,
  wheelbase: 2.94,
  trackWidth: 1.76,
  cgHeight: 0.74,
  yawInertia: 3520,
  wheelRadius: 0.38,
  wheelWidth: 0.25,
  colliderHalfWidth: 1.04,
  colliderHalfLength: 2.52,
  idleRpm: 750,
  redlineRpm: 5800,
  peakTorqueNm: 340,
  shiftUpRpm: 5200,
  maxForwardSpeedMs: 38,
  brakeForceMax: 14800,
  tirePeakMu: 0.98,
};

const PICKUP_PHYSICS: VehicleConfig = {
  ...DEFAULT_VEHICLE_CONFIG,
  mass: 2350,
  wheelbase: 3.18,
  trackWidth: 1.82,
  cgHeight: 0.76,
  yawInertia: 3900,
  wheelRadius: 0.40,
  wheelWidth: 0.27,
  colliderHalfWidth: 1.06,
  colliderHalfLength: 2.68,
  idleRpm: 740,
  redlineRpm: 5600,
  peakTorqueNm: 410,
  shiftUpRpm: 5000,
  maxForwardSpeedMs: 39,
  brakeForceMax: 15500,
  tirePeakMu: 0.98,
};

const BOX_TRUCK_PHYSICS: VehicleConfig = {
  ...DEFAULT_VEHICLE_CONFIG,
  mass: 5600,
  wheelbase: 4.35,
  trackWidth: 2.08,
  cgHeight: 1.18,
  yawInertia: 12400,
  wheelRadius: 0.48,
  wheelWidth: 0.30,
  colliderHalfWidth: 1.22,
  colliderHalfLength: 3.65,
  idleRpm: 650,
  redlineRpm: 3800,
  peakTorqueNm: 880,
  shiftUpRpm: 3400,
  maxForwardSpeedMs: 28,
  brakeForceMax: 24500,
  tirePeakMu: 0.86,
};

const MOTORCYCLE_PHYSICS: VehicleConfig = {
  ...DEFAULT_VEHICLE_CONFIG,
  mass: 245,
  wheelbase: 1.46,
  trackWidth: 0.42,
  cgHeight: 0.62,
  yawInertia: 310,
  wheelRadius: 0.31,
  wheelWidth: 0.14,
  colliderHalfWidth: 0.44,
  colliderHalfLength: 1.08,
  idleRpm: 1200,
  redlineRpm: 11500,
  peakTorqueNm: 135,
  shiftUpRpm: 10500,
  maxForwardSpeedMs: 48,
  brakeForceMax: 6200,
  tirePeakMu: 1.22,
};

export const TRAFFIC_CATALOG: Record<TrafficCategory, TrafficArchetypeSpec> = {
  sedan: {
    category: 'sedan',
    label: 'Sedán Urbano',
    lengthM: 4.52,
    widthM: 1.88,
    heightM: 1.42,
    cruiseSpeedRangeMs: [19, 27], // ~68–97 km/h
    physics: SEDAN_PHYSICS,
    paintPalette: [0x94a3b8, 0x334155, 0x1e3a5f, 0xdbeafe, 0x71717a, 0x991b1b, 0x065f46, 0x78350f],
    spawnWeight: 0.36,
  },
  suv_van: {
    category: 'suv_van',
    label: 'Furgoneta / SUV',
    lengthM: 5.04,
    widthM: 2.06,
    heightM: 1.98,
    cruiseSpeedRangeMs: [17, 24], // ~61–86 km/h
    physics: SUV_VAN_PHYSICS,
    paintPalette: [0xe2e8f0, 0x475569, 0x1f2937, 0x2563eb, 0x3f6212, 0x9a3412],
    spawnWeight: 0.22,
  },
  pickup: {
    category: 'pickup',
    label: 'Camioneta Pickup',
    lengthM: 5.36,
    widthM: 2.10,
    heightM: 1.82,
    cruiseSpeedRangeMs: [18, 25], // ~65–90 km/h
    physics: PICKUP_PHYSICS,
    paintPalette: [0x1e293b, 0xb91c1c, 0x0f766e, 0xd97706, 0x64748b, 0xf1f5f9],
    spawnWeight: 0.14,
  },
  box_truck: {
    category: 'box_truck',
    label: 'Camión de Carga',
    lengthM: 7.30,
    widthM: 2.42,
    heightM: 3.16,
    cruiseSpeedRangeMs: [14, 19.5], // ~50–70 km/h
    physics: BOX_TRUCK_PHYSICS,
    paintPalette: [0xf1f5f9, 0xcbd5e1, 0x38bdf8, 0xf59e0b, 0x334155],
    spawnWeight: 0.14,
  },
  motorcycle: {
    category: 'motorcycle',
    label: 'Motocicleta',
    lengthM: 2.16,
    widthM: 0.86,
    heightM: 1.24,
    cruiseSpeedRangeMs: [23, 31], // ~83–112 km/h
    physics: MOTORCYCLE_PHYSICS,
    paintPalette: [0xef4444, 0x0284c7, 0xfacc15, 0x10b981, 0x1e293b, 0xf8fafc],
    spawnWeight: 0.14,
  },
};

export const TRAFFIC_CATEGORIES: readonly TrafficCategory[] = [
  'sedan',
  'suv_van',
  'pickup',
  'box_truck',
  'motorcycle',
];

export function pickRandomTrafficCategory(): TrafficCategory {
  const r = Math.random();
  let acc = 0;
  for (let i = 0; i < TRAFFIC_CATEGORIES.length; i++) {
    const cat = TRAFFIC_CATEGORIES[i];
    acc += TRAFFIC_CATALOG[cat].spawnWeight;
    if (r <= acc) return cat;
  }
  return 'sedan';
}
