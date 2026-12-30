import type { EngineSoundProfile } from './EngineAudioProfiles';

export type EngineAudioState =
  | 'off'
  | 'starting'
  | 'idle'
  | 'low'
  | 'medium'
  | 'high'
  | 'max_accel'
  | 'shifting'
  | 'decelerating'
  | 'shutting_down';

export type DrivingSurfaceKind = 'asphalt' | 'shoulder' | 'apron';
export type CollisionSourceKind = 'barrier' | 'obstacle' | 'roof_scrape' | 'none';
export type CollisionIntensityTier = 'light' | 'medium' | 'heavy';

/**
 * Full real telemetry snapshot pulled directly from VehiclePhysicsState and TrackLayout.
 * Contains engine, speed, braking, tire slip, surface, and collision event data.
 */
export interface EngineAudioTelemetry {
  rpm: number;
  maxRpm: number;
  idleRpm: number;
  throttle: number;
  brake: number;
  handbrake: number;
  speedMs: number;
  longAccel: number;
  gear: number;
  reversing: boolean;
  shiftPopTimer: number;
  isDrifting: boolean;
  isOverturned: boolean;
}

export interface DrivingAudioTelemetry extends EngineAudioTelemetry {
  localForwardSpeed: number;
  localLateralSpeed: number;
  latAccel: number;
  frontSteerAngle: number;
  bodySlipAngleDeg: number;
  frontGrip: number;
  rearGrip: number;
  driftIntensity: number;
  wheelRadius: number;
  wheelSlipRatios: [number, number, number, number];
  wheelAngularVelocities: [number, number, number, number];
  wheelsGroundedCount: number;
  surface: DrivingSurfaceKind;
  rollAngle: number;
  activeCollision: boolean;
  collisionCount: number;
  impactSeverity: number;
  impactSpeed: number;
  impactSource: CollisionSourceKind;
}

export interface DerivedEngineFrame {
  state: EngineAudioState;
  rpmNorm: number;
  engineLoad: number;
  fundamentalHz: number;
  coreFilterHz: number;
  coreGain: number;
  harm3DynamicScale: number;
  exhaustGain: number;
  exhaustBandHz: number;
  exhaustLowpassHz: number;
  exhaustPulseDepth: number;
  intakeGain: number;
  intakeBandHz: number;
  mechVibHz: number;
  mechVibGain: number;
  transWhineHz: number;
  transWhineGain: number;
  modDepthHz: number;
  modFreqHz: number;
  speedLoudnessScale: number;
  overrunPopTrigger: boolean;
}

export interface DerivedWindRoadFrame {
  speedNorm: number;
  windGain: number;
  windLowpassHz: number;
  windRushGain: number;
  windRushBandHz: number;
  roadGain: number;
  roadLowpassHz: number;
  roadGritGain: number;
}

export interface DerivedTireBrakeDriftFrame {
  brakeFrictionGain: number;
  brakeFilterHz: number;
  brakeResonanceGain: number;
  brakeResonanceHz: number;
  brakeSquealGain: number;
  brakeSquealHz: number;
  driftScrubGain: number;
  driftScrubHz: number;
  driftHowlGain: number;
  driftHowlHz: number;
  driftIntensity: number;
  wheelLockAmount: number;
}

export interface ClassifiedCollisionEvent {
  tier: CollisionIntensityTier;
  severity: number;
  impactSpeed: number;
  source: CollisionSourceKind;
  surface: DrivingSurfaceKind;
  bodyFreqHz: number;
  bodyGain: number;
  metalFreqHz: number;
  metalGain: number;
  rattleGain: number;
  durationSec: number;
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

/**
 * Pure domain calculation translating real vehicle physics telemetry into whistle-free synthesis targets.
 * Contains zero DOM/Web Audio dependencies so it can be unit-tested directly in Node.
 */
export function deriveEngineAudioFrame(
  t: EngineAudioTelemetry,
  profile: EngineSoundProfile,
  prevThrottle: number,
  shiftActive: boolean,
  lifecycle: 'off' | 'starting' | 'running' | 'shutting_down'
): DerivedEngineFrame {
  const idleRpm = t.idleRpm > 0 ? t.idleRpm : profile.idleRpm;
  const maxRpm = t.maxRpm > idleRpm ? t.maxRpm : profile.redlineRpm;
  const safeRpm = clamp(t.rpm, idleRpm * 0.5, maxRpm * 1.04);
  const rpmNorm = clamp((safeRpm - idleRpm) / (maxRpm - idleRpm), 0, 1);

  const absSpeed = Math.abs(t.speedMs);
  const speedNorm = clamp(absSpeed / 78, 0, 1);

  // Real effective throttle includes reverse gas pedal (brake acts as gas in reverse)
  const effectiveThrottle = clamp(t.reversing ? Math.max(t.throttle, t.brake * 0.88) : t.throttle, 0, 1);
  const accelLoad = clamp(t.longAccel / 8.5, 0, 1);
  const engineLoad = clamp(effectiveThrottle * 0.72 + accelLoad * 0.28 + (t.isDrifting ? 0.12 : 0), 0, 1);

  // True 4-stroke combustion firing frequency: (RPM / 60) * (cylinders / 2)
  const fundamentalHz = clamp((safeRpm / 60) * (profile.cylinders * 0.5), 24, 560);

  let state: EngineAudioState = 'idle';
  if (lifecycle === 'off') {
    state = 'off';
  } else if (lifecycle === 'starting') {
    state = 'starting';
  } else if (lifecycle === 'shutting_down') {
    state = 'shutting_down';
  } else if (shiftActive) {
    state = 'shifting';
  } else if (effectiveThrottle < 0.08 && rpmNorm > 0.22 && (t.longAccel < -0.6 || t.brake > 0.08)) {
    state = 'decelerating';
  } else if (rpmNorm < 0.08 && effectiveThrottle < 0.08) {
    state = 'idle';
  } else if (effectiveThrottle > 0.85 && rpmNorm > 0.62) {
    state = 'max_accel';
  } else if (rpmNorm < 0.34) {
    state = 'low';
  } else if (rpmNorm < 0.70) {
    state = 'medium';
  } else {
    state = 'high';
  }

  // Trigger subtle exhaust crackle on sudden lift-off at higher RPM
  const liftOff = prevThrottle > 0.55 && effectiveThrottle < 0.15;
  const overrunPopTrigger = lifecycle === 'running' && liftOff && rpmNorm > 0.48 && !t.isOverturned;

  // Core tonal engine harmonic voicing (gentle lowpass ceiling prevents harsh aliasing/whistle)
  const coreFilterHz = clamp(
    profile.coreFilterBaseHz +
      Math.pow(rpmNorm, 0.88) * profile.coreFilterRpmSpanHz +
      engineLoad * 440,
    150,
    profile.coreFilterMaxHz
  );
  const coreGain = clamp(0.32 + rpmNorm * 0.38 + engineLoad * 0.26, 0.26, 0.96);
  // Gently taper upper 2x harmonic at redline to prevent bright metallic ringing
  const harm3DynamicScale = clamp(1.0 - Math.max(0, rpmNorm - 0.45) * 0.72, 0.52, 1.0);

  // Exhaust layer: deep pulsating idle burble fading out AM modulation at high RPM (zero audio-rate sideband fizz)
  const exhaustGain = clamp(0.24 + engineLoad * 0.50 + rpmNorm * 0.24, 0.22, 0.96);
  const exhaustBandHz = clamp(profile.exhaustBandBaseHz + fundamentalHz * 1.15 + engineLoad * 75, 85, 760);
  const exhaustLowpassHz = clamp(
    profile.exhaustLowpassHz + rpmNorm * 1050 + engineLoad * 360,
    360,
    profile.exhaustLowpassMaxHz
  );
  const pulseFade = clamp(1.0 - Math.max(0, rpmNorm - 0.20) / 0.50, 0.0, 1.0);
  const exhaustPulseDepth = clamp((0.32 + engineLoad * 0.12) * pulseFade * pulseFade + 0.02, 0.02, 0.44);

  // Intake airbox layer: broad breathing rush (capped well below piercing whistle frequencies)
  const intakeGain = clamp(Math.pow(effectiveThrottle, 1.15) * (0.24 + rpmNorm * 0.62), 0, 0.88);
  const intakeBandHz = clamp(
    profile.intakeBandBaseHz + rpmNorm * profile.intakeBandRpmSpanHz + effectiveThrottle * 180,
    300,
    profile.intakeBandMaxHz
  );

  // Mechanical layer: warm chassis rumble + heavily tamed low-mid drivetrain hum (<= 480 Hz, zero whistle!)
  const mechVibHz = clamp(fundamentalHz * 0.5, 22, 112);
  const mechVibGain = clamp(0.30 + (1 - rpmNorm) * 0.20 + engineLoad * 0.28, 0.18, 0.82);

  const gearFactor = t.reversing ? 1.18 : t.gear > 0 ? 0.72 + t.gear * 0.065 : 0.76;
  const transWhineHz = clamp(
    115 + absSpeed * 3.8 * gearFactor + rpmNorm * 65,
    115,
    profile.drivetrainHumMaxHz
  );
  const transWhineGain = clamp(
    (absSpeed / 72) * (0.22 + engineLoad * 0.35) * (profile.drivetrainHumGain / 0.15),
    0,
    profile.drivetrainHumGain
  );

  // Subtle organic combustion pitch wobble
  const modFreqHz = clamp(fundamentalHz * 0.22, 4.5, 26);
  const modDepthHz = clamp((2.0 * (1 - rpmNorm * 0.62) + engineLoad * 0.8) * (fundamentalHz / 120), 0.6, 4.2);

  // Gentle perceived speed-dependent presence boost without clipping
  const speedLoudnessScale = 1.0 + Math.pow(speedNorm, 1.35) * profile.speedLoudnessBoost;

  return {
    state,
    rpmNorm,
    engineLoad,
    fundamentalHz,
    coreFilterHz,
    coreGain,
    harm3DynamicScale,
    exhaustGain,
    exhaustBandHz,
    exhaustLowpassHz,
    exhaustPulseDepth,
    intakeGain,
    intakeBandHz,
    mechVibHz,
    mechVibGain,
    transWhineHz,
    transWhineGain,
    modDepthHz,
    modFreqHz,
    speedLoudnessScale,
    overrunPopTrigger,
  };
}

/**
 * Speed-dependent wind & road rolling noise (zero whistling tones).
 */
export function deriveWindRoadFrame(t: DrivingAudioTelemetry): DerivedWindRoadFrame {
  const absSpeed = Math.abs(t.speedMs);
  const speedNorm = clamp(absSpeed / 78, 0, 1);
  const groundContact = t.wheelsGroundedCount > 0 ? clamp(t.wheelsGroundedCount / 4, 0, 1) : 0;

  // Aerodynamic wind grows smoothly as v^1.5, filtered low enough to sound like rushing air, never a whistle
  const windCurve = Math.pow(speedNorm, 1.45);
  const windGain = clamp(windCurve * 0.56, 0, 0.56);
  const windLowpassHz = clamp(210 + speedNorm * 720, 210, 960);

  const windRushGain = clamp(Math.max(0, speedNorm - 0.12) * 0.24, 0, 0.22);
  const windRushBandHz = clamp(460 + speedNorm * 740, 460, 1280);

  // Surface-aware tire rolling rumble
  const surfMult = t.surface === 'shoulder' ? 1.42 : t.surface === 'apron' ? 1.12 : 1.0;
  const roadGain = clamp(Math.pow(speedNorm, 0.92) * 0.44 * groundContact * surfMult, 0, 0.62);
  const roadLowpassHz =
    t.surface === 'shoulder'
      ? clamp(220 + speedNorm * 420, 220, 680)
      : clamp(145 + speedNorm * 355, 145, 520);
  const roadGritGain =
    t.surface === 'shoulder' ? clamp(speedNorm * 0.34 * groundContact, 0, 0.34) : clamp(speedNorm * 0.06 * groundContact, 0, 0.06);

  return {
    speedNorm,
    windGain,
    windLowpassHz,
    windRushGain,
    windRushBandHz,
    roadGain,
    roadLowpassHz,
    roadGritGain,
  };
}

/**
 * Physics-driven braking friction, conditional brake squeal, and slip-driven drifting audio.
 */
export function deriveTireBrakeDriftFrame(t: DrivingAudioTelemetry): DerivedTireBrakeDriftFrame {
  const absSpeed = Math.abs(t.speedMs);
  const speedFactor = clamp((absSpeed - 1.2) / 14, 0, 1);
  const groundFactor = t.wheelsGroundedCount > 0 ? clamp(t.wheelsGroundedCount / 4, 0, 1) : 0;
  const notReversingForwardBrake = !t.reversing && t.localForwardSpeed > 0.6;
  const brakeInput = notReversingForwardBrake ? clamp(t.brake, 0, 1) : 0;

  // Compute real wheel lock delta from wheel angular velocities vs free-rolling speed
  const freeOmega = Math.abs(t.localForwardSpeed) / Math.max(0.2, t.wheelRadius);
  let lockSum = 0;
  let maxSlip = 0;
  for (let i = 0; i < 4; i++) {
    maxSlip = Math.max(maxSlip, t.wheelSlipRatios[i]);
    if (freeOmega > 2.0) {
      const wheelDeficit = clamp((freeOmega - Math.abs(t.wheelAngularVelocities[i])) / freeOmega, 0, 1);
      lockSum += wheelDeficit;
    }
  }
  const wheelLockAmount = clamp(lockSum * 0.25, 0, 1);

  const decelFactor = clamp((-t.longAccel - 1.2) / 11.0, 0, 1);
  const brakeIntensity = clamp(brakeInput * (0.45 + 0.55 * decelFactor) * speedFactor * groundFactor, 0, 1);

  const brakeFrictionGain = clamp(brakeIntensity * 0.52, 0, 0.52);
  const brakeFilterHz = clamp(320 + brakeIntensity * 620 + clamp(absSpeed / 70, 0, 1) * 180, 280, 1180);

  // Subtle low-mid mechanical brake rotor groan only during strong braking
  const brakeResonanceGain = clamp(Math.max(0, brakeIntensity - 0.35) * 0.26, 0, 0.18);
  const brakeResonanceHz = clamp(240 + clamp(absSpeed / 65, 0, 1) * 170, 220, 430);

  // Conditional short brake squeal ONLY under hard braking + real wheel slip/lock in mid speeds
  const midSpeedWindow = absSpeed > 4 && absSpeed < 42 ? clamp(1 - Math.abs(absSpeed - 18) / 24, 0, 1) : 0;
  const hardLockCond = brakeInput > 0.65 && (wheelLockAmount > 0.16 || maxSlip > 0.52);
  const brakeSquealGain = hardLockCond
    ? clamp((wheelLockAmount * 0.75 + decelFactor * 0.45) * midSpeedWindow * 0.14 * groundFactor, 0, 0.14)
    : 0;
  const brakeSquealHz = clamp(1080 + clamp(absSpeed / 40, 0, 1) * 280, 1020, 1380);

  // Drift & lateral slip audio strictly driven by physics slip angle / lateral velocity / handbrake
  const absBodySlip = Math.abs(t.bodySlipAngleDeg);
  const latVelNorm = clamp((Math.abs(t.localLateralSpeed) - 1.4) / 10.5, 0, 1);
  const latAccelNorm = clamp((Math.abs(t.latAccel) - 5.2) / 11.0, 0, 1);
  const slipAngleNorm = clamp((absBodySlip - 6.0) / 22.0, 0, 1);
  const handbrakeSlide = t.handbrake > 0.2 && absSpeed > 3.5 ? clamp(t.handbrake * (0.45 + slipAngleNorm * 0.55), 0, 1) : 0;

  // Normal cornering (< 6 deg slip and low lateral velocity) stays quiet!
  const rawSlipDrive = Math.max(
    t.isDrifting ? clamp(t.driftIntensity, 0, 1) : 0,
    slipAngleNorm * 0.95,
    latVelNorm * 0.85,
    latAccelNorm * 0.42,
    handbrakeSlide
  );
  const driftSpeedScale = clamp((absSpeed - 2.5) / 24, 0, 1);
  const driftIntensity = clamp(rawSlipDrive * driftSpeedScale * groundFactor, 0, 1);

  const isLooseSurface = t.surface === 'shoulder';
  const driftScrubGain = clamp(driftIntensity * (isLooseSurface ? 0.68 : 0.56), 0, 0.68);
  const driftScrubHz = clamp(
    (isLooseSurface ? 480 : 620) + driftIntensity * 420 + clamp(absSpeed / 70, 0, 1) * 180,
    460,
    1260
  );

  // Controlled rubber howl (gentle band-limited organic tone — NEVER shrill sine squeal)
  const howlOnset = clamp((driftIntensity - 0.18) / 0.72, 0, 1);
  const driftHowlGain = isLooseSurface ? howlOnset * 0.04 : howlOnset * 0.22;
  const driftHowlHz = clamp(820 + driftIntensity * 320 + clamp(absSpeed / 65, 0, 1) * 140, 780, 1280);

  return {
    brakeFrictionGain,
    brakeFilterHz,
    brakeResonanceGain,
    brakeResonanceHz,
    brakeSquealGain,
    brakeSquealHz,
    driftScrubGain,
    driftScrubHz,
    driftHowlGain,
    driftHowlHz,
    driftIntensity,
    wheelLockAmount,
  };
}

/**
 * Classifies a real collision event into light/medium/heavy physical synthesis parameters.
 */
export function classifyCollisionImpact(
  impactSpeed: number,
  severityInput: number,
  source: CollisionSourceKind,
  surface: DrivingSurfaceKind,
  variationUnit = 0.5
): ClassifiedCollisionEvent {
  const severity = clamp(Math.max(severityInput, impactSpeed / 26), 0.04, 1);
  const tier: CollisionIntensityTier =
    severity < 0.30 ? 'light' : severity < 0.65 ? 'medium' : 'heavy';

  // Controlled variation in pitch and duration so consecutive hits sound unique
  const pitchJitter = 0.88 + clamp(variationUnit, 0, 1) * 0.24;
  const durJitter = 0.86 + clamp(1 - variationUnit, 0, 1) * 0.28;

  const isObstacle = source === 'obstacle';
  const isShoulder = surface === 'shoulder';

  const baseBodyHz = tier === 'light' ? 128 : tier === 'medium' ? 88 : 60;
  const bodyFreqHz = clamp(baseBodyHz * pitchJitter * (isObstacle ? 1.12 : 1.0), 44, 180);
  const bodyGain =
    tier === 'light'
      ? clamp(0.16 + severity * 0.22, 0.14, 0.30)
      : tier === 'medium'
      ? clamp(0.38 + (severity - 0.30) * 0.52, 0.36, 0.62)
      : clamp(0.68 + (severity - 0.65) * 0.65, 0.66, 0.94);

  const baseMetalHz = tier === 'light' ? 820 : tier === 'medium' ? 620 : 480;
  const metalFreqHz = clamp(baseMetalHz * pitchJitter * (isShoulder ? 0.86 : 1.0), 360, 1380);
  const metalGain =
    tier === 'light'
      ? clamp(0.18 + severity * 0.28, 0.16, 0.34)
      : tier === 'medium'
      ? clamp(0.34 + (severity - 0.30) * 0.50, 0.32, 0.58)
      : clamp(0.56 + (severity - 0.65) * 0.55, 0.54, 0.80);

  const rattleGain =
    tier === 'light' ? 0.10 : tier === 'medium' ? 0.28 : 0.48;

  const baseDur = tier === 'light' ? 0.11 : tier === 'medium' ? 0.24 : 0.46;
  const durationSec = clamp(baseDur * durJitter, 0.08, 0.64);

  return {
    tier,
    severity,
    impactSpeed,
    source,
    surface,
    bodyFreqHz,
    bodyGain,
    metalFreqHz,
    metalGain,
    rattleGain,
    durationSec,
  };
}
