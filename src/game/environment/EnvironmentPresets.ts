import * as THREE from 'three';

export type EnvironmentPresetId = 'night' | 'foggy_morning' | 'midday' | 'sunset';

export interface EnvironmentPreset {
  readonly id: EnvironmentPresetId;
  readonly label: string;
  readonly shortLabel: string;
  readonly description: string;
  readonly swatchGradient: string;

  // Sky dome shader colors & sun/moon disc
  readonly skyZenithHex: number;
  readonly skyMidHex: number;
  readonly skyHorizonHex: number;
  readonly skySubHorizonHex: number;
  readonly sunDirection: readonly [number, number, number];
  readonly sunColorHex: number;
  readonly sunDiscHex: number;
  readonly sunHaloStrength: number;
  readonly sunDiscThreshold: number;
  readonly starOpacity: number;
  readonly cityGlowStrength: number;
  readonly cloudBellyHex: number;
  readonly cloudMidHex: number;
  readonly cloudRimHex: number;

  // Scene atmosphere / fog
  readonly backgroundHex: number;
  readonly fogColorHex: number;
  readonly fogDensityMultiplier: number; // multiplied by quality preset base fog OR overridden by baseFogDensity
  readonly baseFogDensity: number;
  readonly exposure: number;
  readonly bloomStrength: number;
  readonly bloomThreshold: number;

  // Directional sun/moon + ambient hemisphere + rim lighting
  readonly keyLightHex: number;
  readonly keyLightIntensity: number;
  readonly hemiSkyHex: number;
  readonly hemiGroundHex: number;
  readonly hemiIntensity: number;
  readonly rimLightHex: number;
  readonly rimLightIntensity: number;
  readonly heroFillIntensityScale: number;
  readonly environmentIntensity: number;

  // World surface & urban fixture response
  readonly buildingEmissiveScale: number;
  readonly buildingEnvIntensity: number;
  readonly buildingRoughnessShift: number;
  readonly roadEnvIntensityScale: number;
  readonly roadMetalness: number;
  readonly streetLightsActive: boolean;
  readonly lampPoolOpacityScale: number;
  readonly dynamicStreetLightScale: number;
  readonly headlightsActive: boolean;
  readonly headlightIntensityScale: number;
  readonly tailLightGlowScale: number;

  // Ocean / waterfront shader colors
  readonly waterDeepHex: number;
  readonly waterShallowHex: number;
  readonly waterSkyReflectHex: number;
  readonly waterSunGlintHex: number;
  readonly waterWarmBounceScale: number;
}

/**
 * Centralized Phase 09 Environment Presets.
 * All four presets share the exact same 6,491 m route and scene geometry — zero world duplication.
 */
export const ENVIRONMENT_PRESETS: Record<EnvironmentPresetId, EnvironmentPreset> = {
  night: {
    id: 'night',
    label: 'Noche',
    shortLabel: 'Noche',
    description: 'Ciudad iluminada bajo luna controlada y faros halógenos.',
    swatchGradient: 'linear-gradient(135deg, #071022 0%, #152b54 55%, #f59e0b 100%)',

    skyZenithHex: 0x030816,
    skyMidHex: 0x091632,
    skyHorizonHex: 0x162d52,
    skySubHorizonHex: 0x0a1324,
    sunDirection: [-0.34, 0.34, -0.88],
    sunColorHex: 0x7ea6de,
    sunDiscHex: 0xe3ecf9,
    sunHaloStrength: 0.28,
    sunDiscThreshold: 0.9986,
    starOpacity: 1.0,
    cityGlowStrength: 0.72,
    cloudBellyHex: 0x070d1c,
    cloudMidHex: 0x1f3152,
    cloudRimHex: 0x5c7ea8,

    backgroundHex: 0x0a1324,
    fogColorHex: 0x0a1324,
    fogDensityMultiplier: 1.0,
    baseFogDensity: 0.0021,
    exposure: 1.12,
    bloomStrength: 0.14, // tamed slightly to avoid moonlit facade glare
    bloomThreshold: 1.02,

    keyLightHex: 0xb0c9eb,
    keyLightIntensity: 1.28, // lowered vs 1.65 to prevent harsh moon glare on buildings
    hemiSkyHex: 0x527cb8,
    hemiGroundHex: 0x1e222e,
    hemiIntensity: 0.62,
    rimLightHex: 0x6284b8,
    rimLightIntensity: 0.56,
    heroFillIntensityScale: 1.1,
    environmentIntensity: 0.72, // keeps orange hero crisp while softening building reflections

    buildingEmissiveScale: 1.0,
    buildingEnvIntensity: 0.42, // eliminates uncomfortable bright moonlit building reflections!
    buildingRoughnessShift: 0.18,
    roadEnvIntensityScale: 0.36,
    roadMetalness: 0.03,
    streetLightsActive: true,
    lampPoolOpacityScale: 0.78,
    dynamicStreetLightScale: 1.0,
    headlightsActive: true,
    headlightIntensityScale: 1.12, // slightly stronger presence now that glare is lower
    tailLightGlowScale: 1.0,

    waterDeepHex: 0x050e20,
    waterShallowHex: 0x0b203e,
    waterSkyReflectHex: 0x162f59,
    waterSunGlintHex: 0xb7d6ff,
    waterWarmBounceScale: 1.0,
  },

  foggy_morning: {
    id: 'foggy_morning',
    label: 'Mañana con niebla',
    shortLabel: 'Niebla',
    description: 'Luz fría y húmeda con niebla densa progresiva.',
    swatchGradient: 'linear-gradient(135deg, #64748b 0%, #94a3b8 55%, #dbeafe 100%)',

    skyZenithHex: 0x6e839a,
    skyMidHex: 0x93a6b8,
    skyHorizonHex: 0xb7c6d4,
    skySubHorizonHex: 0x9fb0c0,
    sunDirection: [0.42, 0.28, -0.86],
    sunColorHex: 0xe6eff8,
    sunDiscHex: 0xf4f8fc,
    sunHaloStrength: 0.48,
    sunDiscThreshold: 0.9965,
    starOpacity: 0.0,
    cityGlowStrength: 0.0,
    cloudBellyHex: 0x7a8ca0,
    cloudMidHex: 0xaab9c8,
    cloudRimHex: 0xdce6f0,

    backgroundHex: 0x9eb0c0,
    fogColorHex: 0x9eb0c0,
    fogDensityMultiplier: 1.0,
    baseFogDensity: 0.0086, // dense morning mist dissolving distant towers while keeping road safe
    exposure: 1.02,
    bloomStrength: 0.08,
    bloomThreshold: 1.18,

    keyLightHex: 0xe4edf5,
    keyLightIntensity: 1.38,
    hemiSkyHex: 0xb8cadb,
    hemiGroundHex: 0x5c6670,
    hemiIntensity: 1.12,
    rimLightHex: 0xc8d8e6,
    rimLightIntensity: 0.48,
    heroFillIntensityScale: 0.35,
    environmentIntensity: 0.78,

    buildingEmissiveScale: 0.14,
    buildingEnvIntensity: 0.36,
    buildingRoughnessShift: 0.14,
    roadEnvIntensityScale: 0.28,
    roadMetalness: 0.02,
    streetLightsActive: false,
    lampPoolOpacityScale: 0.0,
    dynamicStreetLightScale: 0.0,
    headlightsActive: true,
    headlightIntensityScale: 0.58,
    tailLightGlowScale: 0.55,

    waterDeepHex: 0x45586c,
    waterShallowHex: 0x62778c,
    waterSkyReflectHex: 0x9bb0c4,
    waterSunGlintHex: 0xedf4fb,
    waterWarmBounceScale: 0.1,
  },

  midday: {
    id: 'midday',
    label: 'Mediodía',
    shortLabel: 'Mediodía',
    description: 'Sol natural, cielo azul claro y sombras definidas.',
    swatchGradient: 'linear-gradient(135deg, #1d4ed8 0%, #60a5fa 55%, #e0f2fe 100%)',

    skyZenithHex: 0x2a6bbf,
    skyMidHex: 0x5ea0e0,
    skyHorizonHex: 0xb8d8f5,
    skySubHorizonHex: 0x8fb0cc,
    sunDirection: [0.32, 0.80, -0.51],
    sunColorHex: 0xfff5e4,
    sunDiscHex: 0xfffdf5,
    sunHaloStrength: 0.32,
    sunDiscThreshold: 0.9980,
    starOpacity: 0.0,
    cityGlowStrength: 0.0,
    cloudBellyHex: 0xb8c8d8,
    cloudMidHex: 0xe2eaf2,
    cloudRimHex: 0xf8fafc,

    backgroundHex: 0xaad0f0,
    fogColorHex: 0xb6d6f0,
    fogDensityMultiplier: 1.0,
    baseFogDensity: 0.0009,
    exposure: 0.92,
    bloomStrength: 0.06,
    bloomThreshold: 1.25,

    keyLightHex: 0xfff4df,
    keyLightIntensity: 2.55,
    hemiSkyHex: 0x94c2f2,
    hemiGroundHex: 0x5c646e,
    hemiIntensity: 1.08,
    rimLightHex: 0xd8e8f8,
    rimLightIntensity: 0.42,
    heroFillIntensityScale: 0.0,
    environmentIntensity: 0.86,

    buildingEmissiveScale: 0.0,
    buildingEnvIntensity: 0.56,
    buildingRoughnessShift: 0.10,
    roadEnvIntensityScale: 0.24,
    roadMetalness: 0.02,
    streetLightsActive: false,
    lampPoolOpacityScale: 0.0,
    dynamicStreetLightScale: 0.0,
    headlightsActive: false,
    headlightIntensityScale: 0.0,
    tailLightGlowScale: 0.15,

    waterDeepHex: 0x103c68,
    waterShallowHex: 0x1d6296,
    waterSkyReflectHex: 0x7cb4e6,
    waterSunGlintHex: 0xfff6e0,
    waterWarmBounceScale: 0.0,
  },

  sunset: {
    id: 'sunset',
    label: 'Atardecer',
    shortLabel: 'Atardecer',
    description: 'Luz cálida dorada con cielo degradado y contraste fresco.',
    swatchGradient: 'linear-gradient(135deg, #273c75 0%, #c2410c 55%, #fbbf24 100%)',

    skyZenithHex: 0x243866,
    skyMidHex: 0x7f4e6d,
    skyHorizonHex: 0xe38c52,
    skySubHorizonHex: 0x6b4540,
    sunDirection: [-0.46, 0.17, -0.87],
    sunColorHex: 0xffa65e,
    sunDiscHex: 0xffdfad,
    sunHaloStrength: 0.65,
    sunDiscThreshold: 0.9974,
    starOpacity: 0.12,
    cityGlowStrength: 0.25,
    cloudBellyHex: 0x4b354d,
    cloudMidHex: 0xb06856,
    cloudRimHex: 0xf7be7d,

    backgroundHex: 0xb56d54,
    fogColorHex: 0xc27c5f,
    fogDensityMultiplier: 1.0,
    baseFogDensity: 0.00175,
    exposure: 0.98,
    bloomStrength: 0.12,
    bloomThreshold: 1.08,

    keyLightHex: 0xffa45b,
    keyLightIntensity: 2.25,
    hemiSkyHex: 0x6d8bc2, // cool blue sky fill keeps orange car separated from warm sunset!
    hemiGroundHex: 0x423533,
    hemiIntensity: 0.88,
    rimLightHex: 0x80a4dc,
    rimLightIntensity: 0.68,
    heroFillIntensityScale: 0.38,
    environmentIntensity: 0.78,

    buildingEmissiveScale: 0.36,
    buildingEnvIntensity: 0.52,
    buildingRoughnessShift: 0.12,
    roadEnvIntensityScale: 0.34,
    roadMetalness: 0.03,
    streetLightsActive: true,
    lampPoolOpacityScale: 0.42,
    dynamicStreetLightScale: 0.52,
    headlightsActive: true,
    headlightIntensityScale: 0.68,
    tailLightGlowScale: 0.72,

    waterDeepHex: 0x16243f,
    waterShallowHex: 0x3b3d59,
    waterSkyReflectHex: 0xd4865b,
    waterSunGlintHex: 0xffca80,
    waterWarmBounceScale: 0.45,
  },
};

export const ENVIRONMENT_PRESET_ORDER: EnvironmentPresetId[] = [
  'night',
  'foggy_morning',
  'midday',
  'sunset',
];

export function getEnvironmentPreset(id: EnvironmentPresetId): EnvironmentPreset {
  return ENVIRONMENT_PRESETS[id] ?? ENVIRONMENT_PRESETS.night;
}

export function createEnvironmentLightHelper(preset: EnvironmentPreset): THREE.Vector3 {
  return new THREE.Vector3(
    preset.sunDirection[0],
    preset.sunDirection[1],
    preset.sunDirection[2]
  ).normalize();
}
