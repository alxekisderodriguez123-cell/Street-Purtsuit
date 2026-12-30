/**
 * Reusable acoustic profile describing an internal combustion engine's character.
 * Designed so the player exotic coupe, future CPU street racers, commuters, and police interceptors
 * can each run an independent ProceduralEngineAudio instance with distinct sound signatures.
 *
 * All filter Q and upper-frequency ceilings are deliberately tuned to avoid narrow-band
 * whistling through built-in smartphone speakers as well as headphones.
 */
export interface EngineSoundProfile {
  readonly id: string;
  readonly label: string;
  /** Perceived vehicle acoustic class for future distance/mass balancing */
  readonly acousticCharacter: 'exotic' | 'muscle' | 'tuner' | 'cruiser';
  readonly massKg: number;
  /** Equivalent cylinder count driving primary firing frequency: (rpm/60) * (cylinders/2) */
  readonly cylinders: number;
  readonly idleRpm: number;
  readonly redlineRpm: number;

  /** Relative harmonic oscillator gains inside the engine core bank */
  readonly subGain: number;
  readonly primaryGain: number;
  readonly harmonic2Gain: number;
  readonly harmonic3Gain: number;

  /** Harmonic frequency multipliers relative to firing fundamental */
  readonly subRatio: number;
  readonly harmonic2Ratio: number;
  readonly harmonic3Ratio: number;

  /** Filter & waveshaper voicing (gentle Q prevents resonant whistling) */
  readonly coreFilterBaseHz: number;
  readonly coreFilterRpmSpanHz: number;
  readonly coreFilterMaxHz: number;
  readonly coreFilterQ: number;
  readonly exhaustBandBaseHz: number;
  readonly exhaustBandQ: number;
  readonly exhaustLowpassHz: number;
  readonly exhaustLowpassMaxHz: number;
  readonly intakeBandBaseHz: number;
  readonly intakeBandRpmSpanHz: number;
  readonly intakeBandMaxHz: number;
  readonly intakeBandQ: number;
  readonly saturationDrive: number;

  /** Warm low-mid drivetrain hum ceiling (replaces shrill high-frequency gearbox whistle) */
  readonly drivetrainHumMaxHz: number;
  readonly drivetrainHumGain: number;

  /** Gear transition character */
  readonly shiftCutDepth: number;
  readonly shiftDurationSec: number;
  readonly shiftPopGain: number;
  readonly shiftPopFreqHz: number;

  /** Controlled extra presence at top speed (0..0.30, never clips) */
  readonly speedLoudnessBoost: number;

  /** Layer mix levels (0..1) inside the engine bus */
  readonly layerGains: {
    readonly core: number;
    readonly exhaust: number;
    readonly intake: number;
    readonly mechanical: number;
  };
  /** Overall voice trim before entering engineBus */
  readonly outputGain: number;
}

/**
 * Hero player vehicle: mid-engine exotic flat-plane V8 character.
 * Warm throaty idle, aggressive mid-range bark, smooth singing upper harmonics — zero whistle.
 */
export const PLAYER_EXOTIC_PROFILE: EngineSoundProfile = {
  id: 'exotic_mid_v8',
  label: 'Exotic V8 Flat-Plane',
  acousticCharacter: 'exotic',
  massKg: 1440,
  cylinders: 8,
  idleRpm: 950,
  redlineRpm: 7800,

  subGain: 0.48,
  primaryGain: 0.50,
  harmonic2Gain: 0.24,
  harmonic3Gain: 0.14,

  subRatio: 0.5,
  harmonic2Ratio: 1.5,
  harmonic3Ratio: 2.0,

  coreFilterBaseHz: 220,
  coreFilterRpmSpanHz: 1420,
  coreFilterMaxHz: 2350,
  coreFilterQ: 0.78,

  exhaustBandBaseHz: 145,
  exhaustBandQ: 1.05,
  exhaustLowpassHz: 780,
  exhaustLowpassMaxHz: 2200,

  intakeBandBaseHz: 420,
  intakeBandRpmSpanHz: 980,
  intakeBandMaxHz: 1580,
  intakeBandQ: 0.95,

  saturationDrive: 1.62,

  drivetrainHumMaxHz: 460,
  drivetrainHumGain: 0.15,

  shiftCutDepth: 0.44,
  shiftDurationSec: 0.15,
  shiftPopGain: 0.52,
  shiftPopFreqHz: 320,

  speedLoudnessBoost: 0.18,

  layerGains: {
    core: 0.66,
    exhaust: 0.60,
    intake: 0.26,
    mechanical: 0.22,
  },
  outputGain: 0.74,
};

/**
 * Future police interceptor: heavy cross-plane V8 rumble with deep exhaust authority.
 */
export const INTERCEPTOR_V8_PROFILE: EngineSoundProfile = {
  ...PLAYER_EXOTIC_PROFILE,
  id: 'interceptor_cross_v8',
  label: 'Interceptor Cross-Plane V8',
  acousticCharacter: 'muscle',
  massKg: 1920,
  cylinders: 8,
  idleRpm: 780,
  redlineRpm: 6600,
  subGain: 0.60,
  primaryGain: 0.46,
  harmonic2Gain: 0.20,
  harmonic3Gain: 0.09,
  harmonic2Ratio: 1.25,
  coreFilterBaseHz: 170,
  coreFilterRpmSpanHz: 1080,
  coreFilterMaxHz: 1850,
  coreFilterQ: 0.72,
  exhaustBandBaseHz: 118,
  exhaustBandQ: 1.15,
  exhaustLowpassHz: 620,
  exhaustLowpassMaxHz: 1750,
  intakeBandBaseHz: 340,
  intakeBandRpmSpanHz: 780,
  intakeBandMaxHz: 1320,
  intakeBandQ: 0.90,
  saturationDrive: 1.92,
  drivetrainHumMaxHz: 380,
  drivetrainHumGain: 0.12,
  shiftCutDepth: 0.36,
  shiftDurationSec: 0.19,
  shiftPopGain: 0.40,
  shiftPopFreqHz: 240,
  speedLoudnessBoost: 0.14,
  outputGain: 0.66,
};

/**
 * Future street rival tuner: revvy inline-6 with pronounced broad intake rush and crisp shifts.
 */
export const STREET_TUNER_PROFILE: EngineSoundProfile = {
  ...PLAYER_EXOTIC_PROFILE,
  id: 'street_inline6',
  label: 'Street Inline-6',
  acousticCharacter: 'tuner',
  massKg: 1360,
  cylinders: 6,
  idleRpm: 880,
  redlineRpm: 8200,
  subGain: 0.38,
  primaryGain: 0.54,
  harmonic2Gain: 0.28,
  harmonic3Gain: 0.13,
  harmonic2Ratio: 1.5,
  harmonic3Ratio: 2.0,
  coreFilterBaseHz: 250,
  coreFilterRpmSpanHz: 1500,
  coreFilterMaxHz: 2420,
  coreFilterQ: 0.80,
  exhaustBandBaseHz: 165,
  exhaustBandQ: 1.0,
  exhaustLowpassHz: 840,
  exhaustLowpassMaxHz: 2300,
  intakeBandBaseHz: 460,
  intakeBandRpmSpanHz: 1080,
  intakeBandMaxHz: 1640,
  intakeBandQ: 0.92,
  saturationDrive: 1.5,
  drivetrainHumMaxHz: 480,
  drivetrainHumGain: 0.13,
  shiftCutDepth: 0.48,
  shiftDurationSec: 0.13,
  shiftPopGain: 0.48,
  shiftPopFreqHz: 360,
  speedLoudnessBoost: 0.17,
  outputGain: 0.64,
};

/**
 * Future traffic sedan/cruiser: muted, smooth V6 background character.
 */
export const SEDAN_COMMUTER_PROFILE: EngineSoundProfile = {
  ...PLAYER_EXOTIC_PROFILE,
  id: 'sedan_v6_cruiser',
  label: 'Sedan V6 Cruiser',
  acousticCharacter: 'cruiser',
  massKg: 1650,
  cylinders: 6,
  idleRpm: 720,
  redlineRpm: 6200,
  subGain: 0.46,
  primaryGain: 0.42,
  harmonic2Gain: 0.14,
  harmonic3Gain: 0.06,
  coreFilterBaseHz: 155,
  coreFilterRpmSpanHz: 820,
  coreFilterMaxHz: 1450,
  coreFilterQ: 0.65,
  exhaustBandBaseHz: 110,
  exhaustBandQ: 0.92,
  exhaustLowpassHz: 520,
  exhaustLowpassMaxHz: 1280,
  intakeBandBaseHz: 310,
  intakeBandRpmSpanHz: 560,
  intakeBandMaxHz: 1050,
  intakeBandQ: 0.80,
  saturationDrive: 1.25,
  drivetrainHumMaxHz: 320,
  drivetrainHumGain: 0.06,
  shiftCutDepth: 0.25,
  shiftDurationSec: 0.22,
  shiftPopGain: 0.08,
  shiftPopFreqHz: 220,
  speedLoudnessBoost: 0.08,
  layerGains: {
    core: 0.54,
    exhaust: 0.42,
    intake: 0.12,
    mechanical: 0.12,
  },
  outputGain: 0.48,
};

export type EngineAudioProfileId =
  | 'exotic_mid_v8'
  | 'interceptor_cross_v8'
  | 'street_inline6'
  | 'sedan_v6_cruiser';

export const ENGINE_AUDIO_PROFILES: Record<EngineAudioProfileId, EngineSoundProfile> = {
  exotic_mid_v8: PLAYER_EXOTIC_PROFILE,
  interceptor_cross_v8: INTERCEPTOR_V8_PROFILE,
  street_inline6: STREET_TUNER_PROFILE,
  sedan_v6_cruiser: SEDAN_COMMUTER_PROFILE,
};

export function getEngineAudioProfile(id: EngineAudioProfileId): EngineSoundProfile {
  return ENGINE_AUDIO_PROFILES[id];
}
