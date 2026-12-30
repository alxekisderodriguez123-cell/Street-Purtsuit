export interface VehicleConfig {
  mass: number;
  gravity: number;
  wheelbase: number;
  trackWidth: number;
  cgHeight: number;
  frontWeightBias: number;
  yawInertia: number;
  wheelRadius: number;
  wheelWidth: number;

  colliderHalfWidth: number;
  colliderHalfLength: number;

  idleRpm: number;
  redlineRpm: number;
  peakTorqueNm: number;
  gearRatios: number[];
  reverseRatio: number;
  finalDrive: number;
  drivetrainEfficiency: number;
  shiftUpRpm: number;
  shiftDownRpm: number;
  maxForwardSpeedMs: number;
  maxReverseSpeedMs: number;

  brakeForceMax: number;
  brakeFrontBias: number;
  reverseDriveForce: number;
  handbrakeRearGripFactor: number;
  handbrakeDragForce: number;
  aeroDragCoeff: number;
  aeroDownforceCoeff: number;
  rollingResistanceCoeff: number;
  engineBrakingForce: number;

  // Steering (speed-dependent & progressive curve)
  maxSteerAngleLowSpeedRad: number;
  maxSteerAngleHighSpeedRad: number;
  steerFalloffSpeedMs: number;
  steerInputRate: number;
  steerReturnRate: number;
  steerResponseExponent: number; // >1 softens small taps while keeping full lock

  // Tire model & yaw control
  tirePeakMu: number;
  frontCorneringStiffness: number;
  rearCorneringStiffness: number;
  rearPowerOversteerFactor: number;
  driftYawAssist: number;
  countersteerAssist: number;
  selfAligningStrength: number;
  angularDampingBase: number;
  angularDampingDrift: number;
  lowSpeedTurnFactor: number;

  // Suspension & body movement
  suspensionRestTravel: number;
  suspensionStiffness: number;
  suspensionDamping: number;
  pitchSensitivity: number;
  rollSensitivity: number;
  heaveSensitivity: number;
  maxPitchRad: number;
  maxRollRad: number;
  wheelSpringRate: number;
  wheelDamperRate: number;
}

/**
 * Phase 02 Calibrated Street Coupe Specification (~1440 kg):
 * - Mild natural understeer bias (rear cornering stiffness > front) for planted straight/corner stability
 * - Progressive mobile-friendly steering curve (gentle micro-corrections, full lock smoothly reachable)
 * - Natural caster self-aligning torque & countersteer aid for predictable drift initiation & recovery
 * - Responsive acceleration and stable threshold braking
 */
export const DEFAULT_VEHICLE_CONFIG: VehicleConfig = {
  mass: 1440,
  gravity: 9.81,
  wheelbase: 2.68,
  trackWidth: 1.72,
  cgHeight: 0.45,
  frontWeightBias: 0.51,
  yawInertia: 2550,
  wheelRadius: 0.345,
  wheelWidth: 0.29,

  colliderHalfWidth: 1.02,
  colliderHalfLength: 2.30,

  idleRpm: 950,
  redlineRpm: 7800,
  peakTorqueNm: 520,
  gearRatios: [3.28, 2.18, 1.58, 1.22, 0.96, 0.78],
  reverseRatio: 3.15,
  finalDrive: 3.68,
  drivetrainEfficiency: 0.89,
  shiftUpRpm: 7100,
  shiftDownRpm: 2850,
  maxForwardSpeedMs: 78, // ~280 km/h
  maxReverseSpeedMs: 14,

  brakeForceMax: 16800,
  brakeFrontBias: 0.62,
  reverseDriveForce: 7400,
  handbrakeRearGripFactor: 0.25,
  handbrakeDragForce: 5400,
  aeroDragCoeff: 0.40,
  aeroDownforceCoeff: 0.82,
  rollingResistanceCoeff: 0.015,
  engineBrakingForce: 1450,

  maxSteerAngleLowSpeedRad: (31.0 * Math.PI) / 180,
  maxSteerAngleHighSpeedRad: (9.4 * Math.PI) / 180,
  steerFalloffSpeedMs: 58,
  steerInputRate: 4.8,
  steerReturnRate: 9.4,
  steerResponseExponent: 1.18,

  tirePeakMu: 1.38,
  frontCorneringStiffness: 11.4,
  rearCorneringStiffness: 12.2, // Slight rear stability bias without sluggish understeer
  rearPowerOversteerFactor: 0.16,
  driftYawAssist: 0.42,
  countersteerAssist: 0.58,
  selfAligningStrength: 1.25,
  angularDampingBase: 4.8,
  angularDampingDrift: 2.1,
  lowSpeedTurnFactor: 1.0,

  suspensionRestTravel: 0.11,
  suspensionStiffness: 72,
  suspensionDamping: 12.8,
  pitchSensitivity: 0.0044,
  rollSensitivity: 0.0056,
  heaveSensitivity: 0.0020,
  maxPitchRad: (4.8 * Math.PI) / 180,
  maxRollRad: (5.6 * Math.PI) / 180,
  wheelSpringRate: 36000,
  wheelDamperRate: 4400,
};
