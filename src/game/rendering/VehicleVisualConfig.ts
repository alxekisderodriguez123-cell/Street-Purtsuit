export type VehicleArchetype =
  | 'apex_gt8'
  | 'rojo_diva'
  | 'obsidian_hyper'
  | 'riley_dp'
  | 'police_toyota_interceptor'
  | 'police_sports_car'
  | 'police_heavy_suv';

export interface VehicleVisualConfig {
  id: string;
  archetype: VehicleArchetype;
  paintColor: number;
  accentColor: number;
  secondaryColor?: number;
  paintRoughness: number;
  paintMetalness: number;
  clearcoat: number;
  clearcoatRoughness: number;
  envMapIntensity: number;
  rimColor: number;
  rimAccentColor: number;
  caliperColor: number;
  headlightColor: number;
  plateText: string;
  hasRearSpoiler: boolean;
  hasLightbar: boolean;
  bodyScale: { x: number; y: number; z: number };
}

/**
 * Vehicle 1 — APEX GT-8 (Player Hero, Sheet: 1798576839561_bac4ef14.jpg)
 * Vivid metallic orange exotic coupe with gloss black canopy, carbon aero & orange calipers.
 * Calibrated paint reflections prevent whiteout blowout while keeping deep metallic orange sheen.
 */
export const PLAYER_EXOTIC_VISUAL: VehicleVisualConfig = {
  id: 'apex_gt8',
  archetype: 'apex_gt8',
  paintColor: 0xff5a08,
  accentColor: 0x0b0f16,
  paintRoughness: 0.32,
  paintMetalness: 0.28,
  clearcoat: 0.70,
  clearcoatRoughness: 0.18,
  envMapIntensity: 0.52,
  rimColor: 0x2a323e,
  rimAccentColor: 0x8e99a8,
  caliperColor: 0xff5a12,
  headlightColor: 0xfff0cc,
  plateText: 'SP-001',
  hasRearSpoiler: true,
  hasLightbar: false,
  bodyScale: { x: 1, y: 1, z: 1 },
};

/**
 * Vehicle 2 — ROJO DIVA (Sheet: 1798576842964_d2a1c1fc.jpg)
 * Angular low Italian V12 wedge supercar, metallic crimson red, dark Y-mesh rims & red calipers.
 */
export const ROJO_DIVA_VISUAL: VehicleVisualConfig = {
  id: 'rojo_diva',
  archetype: 'rojo_diva',
  paintColor: 0xc91a1a,
  accentColor: 0x0b0d12,
  paintRoughness: 0.31,
  paintMetalness: 0.30,
  clearcoat: 0.72,
  clearcoatRoughness: 0.17,
  envMapIntensity: 0.54,
  rimColor: 0x22262e,
  rimAccentColor: 0x566070,
  caliperColor: 0xe11d28,
  headlightColor: 0xf4f8ff,
  plateText: 'SP-LAMBO',
  hasRearSpoiler: true,
  hasLightbar: false,
  bodyScale: { x: 1, y: 1, z: 1 },
};

/**
 * Vehicle 3 — OBSIDIAN HYPERCAR (Sheet: 1798576930973_00058123.jpg)
 * Smooth teardrop low-drag streamliner, deep metallic obsidian graphite w/ red rim lip & ducktail.
 */
export const OBSIDIAN_HYPER_VISUAL: VehicleVisualConfig = {
  id: 'obsidian_hyper',
  archetype: 'obsidian_hyper',
  paintColor: 0x222833,
  accentColor: 0x101319,
  secondaryColor: 0xdc2626,
  paintRoughness: 0.30,
  paintMetalness: 0.34,
  clearcoat: 0.74,
  clearcoatRoughness: 0.16,
  envMapIntensity: 0.56,
  rimColor: 0x14171d,
  rimAccentColor: 0xdc2626,
  caliperColor: 0xdc2626,
  headlightColor: 0xf0f6ff,
  plateText: 'SP-004',
  hasRearSpoiler: false,
  hasLightbar: false,
  bodyScale: { x: 1, y: 1, z: 1 },
};

/**
 * Vehicle 4 — RILEY MkXXVI DAYTONA PROTOTYPE (Sheet: 1798576849514_6a4da701.jpg)
 * Endurance LMP/DP prototype racer, crisp white bodywork, sky-blue racing stripes & #01 livery.
 */
export const RILEY_DP_VISUAL: VehicleVisualConfig = {
  id: 'riley_dp',
  archetype: 'riley_dp',
  paintColor: 0xf0f5fa,
  accentColor: 0x0f172a,
  secondaryColor: 0x1a86db,
  paintRoughness: 0.33,
  paintMetalness: 0.22,
  clearcoat: 0.65,
  clearcoatRoughness: 0.20,
  envMapIntensity: 0.48,
  rimColor: 0x9aa6b5,
  rimAccentColor: 0xe2e8f0,
  caliperColor: 0x1a86db,
  headlightColor: 0xeaf4ff,
  plateText: '01',
  hasRearSpoiler: true,
  hasLightbar: false,
  bodyScale: { x: 1, y: 1, z: 1 },
};

export const OPPONENT_SPORT_TEMPLATE: VehicleVisualConfig = ROJO_DIVA_VISUAL;

/**
 * Police 1 — TOYOTA POLICE INTERCEPTOR UNIDAD 09 (Sheet: 1798579748769_e5e30727.jpg)
 */
export const POLICE_TOYOTA_VISUAL: VehicleVisualConfig = {
  id: 'police_toyota_interceptor',
  archetype: 'police_toyota_interceptor',
  paintColor: 0x12161e,
  accentColor: 0xf1f5f9,
  secondaryColor: 0xf8fafc,
  paintRoughness: 0.32,
  paintMetalness: 0.30,
  clearcoat: 0.68,
  clearcoatRoughness: 0.18,
  envMapIntensity: 0.50,
  rimColor: 0x171a21,
  rimAccentColor: 0x475569,
  caliperColor: 0xdc2626,
  headlightColor: 0xf0f7ff,
  plateText: 'POL-09',
  hasRearSpoiler: true,
  hasLightbar: true,
  bodyScale: { x: 1, y: 1, z: 1 },
};

/**
 * Police 2 — POLICE SPORTS INTERCEPTOR (Pursuit Scene Ref: 1798579753297_1b250fd9.jpg)
 */
export const POLICE_SPORTS_VISUAL: VehicleVisualConfig = {
  id: 'police_sports_car',
  archetype: 'police_sports_car',
  paintColor: 0x141923,
  accentColor: 0xf8fafc,
  secondaryColor: 0x1d4ed8,
  paintRoughness: 0.31,
  paintMetalness: 0.32,
  clearcoat: 0.72,
  clearcoatRoughness: 0.17,
  envMapIntensity: 0.52,
  rimColor: 0x1e2430,
  rimAccentColor: 0x94a3b8,
  caliperColor: 0x2563eb,
  headlightColor: 0xeef6ff,
  plateText: 'POL-14',
  hasRearSpoiler: true,
  hasLightbar: true,
  bodyScale: { x: 1, y: 1, z: 1 },
};

/**
 * Police 3 — POLICE HEAVY TACTICAL SUV (Pursuit Scene Center Roadblock: 1798579753297_1b250fd9.jpg)
 */
export const POLICE_HEAVY_SUV_VISUAL: VehicleVisualConfig = {
  id: 'police_heavy_suv',
  archetype: 'police_heavy_suv',
  paintColor: 0x151921,
  accentColor: 0x0b0e13,
  secondaryColor: 0xcbd5e1,
  paintRoughness: 0.36,
  paintMetalness: 0.24,
  clearcoat: 0.60,
  clearcoatRoughness: 0.22,
  envMapIntensity: 0.46,
  rimColor: 0x1b2028,
  rimAccentColor: 0x64748b,
  caliperColor: 0xef4444,
  headlightColor: 0xf0f6ff,
  plateText: 'TAC-07',
  hasRearSpoiler: false,
  hasLightbar: true,
  bodyScale: { x: 1, y: 1, z: 1 },
};

export const POLICE_INTERCEPTOR_TEMPLATE: VehicleVisualConfig = POLICE_TOYOTA_VISUAL;
