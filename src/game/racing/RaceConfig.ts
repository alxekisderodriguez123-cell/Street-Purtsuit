import type { DriverPersonality, RaceDifficulty } from '../types';
import { PLAYABLE_VEHICLES, PLAYER_EXOTIC_SPEC, type VehicleSpec } from '../vehicles/VehicleCatalog';

export interface CpuDriverParams {
  readonly targetSpeed: number;             // 0.80 .. 1.00 pace fraction of vehicle maxForwardSpeedMs
  readonly acceleration: number;            // 0.72 .. 1.00 throttle ramp & exit aggression
  readonly brakingResponse: number;         // 0.75 .. 1.08 late-braking confidence & modulator
  readonly corneringSpeed: number;          // 0.82 .. 1.14 corner speed lateral G utilization
  readonly steeringResponse: number;        // 6.5 .. 12.0 steering turn-in responsiveness
  readonly reactionTime: number;            // 0.04 .. 0.24s decision filter lag
  readonly overtakingAggressiveness: number;// 0.25 .. 0.96 pass commitment
  readonly racingLinePrecision: number;     // 0.20 .. 0.95 apex/outside racing line weighting
  readonly collisionAvoidance: number;      // 0.45 .. 0.96 barrier & neighbor clearance weighting
  readonly recoveryBehavior: number;        // 0.45 .. 1.00 countersteer/spin recovery vigor
}

export const DIFFICULTY_PROFILES: Record<RaceDifficulty, CpuDriverParams> = {
  easy: {
    targetSpeed: 0.72,
    acceleration: 0.68,
    brakingResponse: 0.78,
    corneringSpeed: 0.78,
    steeringResponse: 7.4,
    reactionTime: 0.22,
    overtakingAggressiveness: 0.34,
    racingLinePrecision: 0.28,
    collisionAvoidance: 0.78,
    recoveryBehavior: 0.62,
  },
  normal: {
    targetSpeed: 0.85,
    acceleration: 0.84,
    brakingResponse: 0.92,
    corneringSpeed: 0.90,
    steeringResponse: 9.4,
    reactionTime: 0.14,
    overtakingAggressiveness: 0.62,
    racingLinePrecision: 0.58,
    collisionAvoidance: 0.86,
    recoveryBehavior: 0.78,
  },
  hard: {
    targetSpeed: 0.94,
    acceleration: 0.95,
    brakingResponse: 1.02,
    corneringSpeed: 1.01,
    steeringResponse: 11.0,
    reactionTime: 0.08,
    overtakingAggressiveness: 0.84,
    racingLinePrecision: 0.82,
    collisionAvoidance: 0.92,
    recoveryBehavior: 0.90,
  },
  expert: {
    targetSpeed: 1.00,
    acceleration: 1.00,
    brakingResponse: 1.08,
    corneringSpeed: 1.10,
    steeringResponse: 12.4,
    reactionTime: 0.04,
    overtakingAggressiveness: 0.95,
    racingLinePrecision: 0.95,
    collisionAvoidance: 0.96,
    recoveryBehavior: 0.98,
  },
};

export interface PersonalityParams {
  readonly id: DriverPersonality;
  readonly label: string;
  readonly paceMultiplier: number;
  readonly cornerSpeedFactor: number;
  readonly brakeDistanceMult: number;
  readonly steerSmooth: number;
  readonly overtakeAggression: number;
  readonly minGapM: number;
  readonly defensiveShift: number;
}

export const PERSONALITY_PRESETS: Record<DriverPersonality, PersonalityParams> = {
  balanced: {
    id: 'balanced',
    label: 'Equilibrado',
    paceMultiplier: 0.98,
    cornerSpeedFactor: 1.00,
    brakeDistanceMult: 1.00,
    steerSmooth: 1.00,
    overtakeAggression: 0.95,
    minGapM: 13.5,
    defensiveShift: 0.22,
  },
  aggressive: {
    id: 'aggressive',
    label: 'Agresivo',
    paceMultiplier: 1.01,
    cornerSpeedFactor: 1.04,
    brakeDistanceMult: 0.91,
    steerSmooth: 1.08,
    overtakeAggressivenessBoost: 1.15,
    overtakeAggression: 1.14,
    minGapM: 10.0,
    defensiveShift: 0.16,
  } as PersonalityParams,
  defensive: {
    id: 'defensive',
    label: 'Defensivo',
    paceMultiplier: 0.96,
    cornerSpeedFactor: 0.97,
    brakeDistanceMult: 1.06,
    steerSmooth: 0.94,
    overtakeAggression: 0.78,
    minGapM: 15.5,
    defensiveShift: 0.52,
  },
  technical: {
    id: 'technical',
    label: 'Técnico',
    paceMultiplier: 1.00,
    cornerSpeedFactor: 1.06,
    brakeDistanceMult: 0.95,
    steerSmooth: 1.06,
    overtakeAggression: 1.02,
    minGapM: 12.0,
    defensiveShift: 0.30,
  },
};

export interface OpponentSlotConfig {
  readonly id: string;
  readonly driverLabel: string;
  readonly vehicleId: string;
  readonly personality: DriverPersonality;
  readonly preferredLaneFrac: number; // -0.45 .. +0.45 fraction of halfWidth
}

export interface RaceConfig {
  readonly playerVehicleId: string;
  readonly opponentCount: number;
  readonly difficulty: RaceDifficulty;
  readonly countdownSeconds: number;
  readonly gridRowSpacingM: number;
  readonly gridLaneOffsetM: number;
  readonly opponents: readonly OpponentSlotConfig[];
}

export const DIFFICULTY_SCALE: Record<RaceDifficulty, number> = {
  easy: DIFFICULTY_PROFILES.easy.targetSpeed,
  normal: DIFFICULTY_PROFILES.normal.targetSpeed,
  hard: DIFFICULTY_PROFILES.hard.targetSpeed,
  expert: DIFFICULTY_PROFILES.expert.targetSpeed,
};

const DEFAULT_AI_PERSONALITIES: readonly DriverPersonality[] = ['aggressive', 'technical', 'defensive'];
const DEFAULT_AI_NAMES: readonly string[] = ['Vega', 'Kors', 'Niro', 'Solis'];
const DEFAULT_LANES: readonly number[] = [-0.28, 0.26, -0.16, 0.32];

export function buildDefaultRaceConfig(
  playerVehicleId: string = PLAYER_EXOTIC_SPEC.id,
  opponentCount = 3,
  difficulty: RaceDifficulty = 'normal'
): RaceConfig {
  const safePlayerId = PLAYABLE_VEHICLES.some((v) => v.id === playerVehicleId)
    ? playerVehicleId
    : PLAYER_EXOTIC_SPEC.id;

  const remaining: VehicleSpec[] = PLAYABLE_VEHICLES.filter((v) => v.id !== safePlayerId);
  const clampedCount = Math.max(0, Math.min(3, Math.round(opponentCount)));
  const opponents: OpponentSlotConfig[] = [];

  for (let i = 0; i < clampedCount; i++) {
    const spec = remaining[i % remaining.length];
    opponents.push({
      id: `cpu-${i + 1}`,
      driverLabel: DEFAULT_AI_NAMES[i % DEFAULT_AI_NAMES.length],
      vehicleId: spec.id,
      personality: DEFAULT_AI_PERSONALITIES[i % DEFAULT_AI_PERSONALITIES.length],
      preferredLaneFrac: DEFAULT_LANES[i % DEFAULT_LANES.length],
    });
  }

  return {
    playerVehicleId: safePlayerId,
    opponentCount: clampedCount,
    difficulty,
    countdownSeconds: 5,
    gridRowSpacingM: 9.2,
    gridLaneOffsetM: 3.1,
    opponents,
  };
}
