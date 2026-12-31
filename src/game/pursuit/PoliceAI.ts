import {
  evaluateObstacleAvoidance,
  type AvoidanceDecision,
  type ObstacleSnapshot,
} from '../ai/ObstacleAvoidance';
import type {
  OfficerWeaponState,
  PoliceAiState,
  PoliceTacticalRole,
  TrackProgressInfo,
  VehicleInput,
  VehiclePhysicsState,
} from '../types';
import { createEmptyProgressInfo, type TrackLayout } from '../world/TrackLayout';
import type { EscalationTierConfig } from './PursuitConfig';

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function wrapAngle(rad: number): number {
  let a = rad;
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

const PERCEPTION_INTERVAL_SEC = 0.05; // 20 Hz perception keeps police smart & Android-friendly

export interface PoliceAiUpdateContext {
  readonly dt: number;
  readonly policeState: VehiclePhysicsState;
  readonly policeDistAlong: number;
  readonly policeLatOffset: number;
  readonly policeHalfWidth: number;
  readonly policeHalfLength: number;
  readonly policeHalfWidthRoad?: number;
  readonly maxSpeedMs: number;
  readonly targetId: string;
  readonly targetState: VehiclePhysicsState;
  readonly targetDistAlong: number;
  readonly targetLatOffset: number;
  readonly track: TrackLayout;
  readonly trackHint: { idx: number };
  readonly tier: EscalationTierConfig;
  readonly difficultyMult: number;
  readonly flankSign: -1 | 1;
  readonly obstacles: readonly ObstacleSnapshot[];
}

export interface PoliceAiStepResult {
  readonly input: VehicleInput;
  readonly aiState: PoliceAiState;
  readonly weaponState: OfficerWeaponState;
  readonly fireShotNow: boolean;
}

/**
 * Autonomous Police Vehicle AI with predictive traffic, static obstacle, and unit-to-unit avoidance.
 * - Full State Machine: patrol -> detection -> pursuit -> interception -> aggressive_engagement -> recovery -> disengagement
 * - Distinct Tactical Roles: chase (tail & match), interceptor (overtake & cut-off), heavy (block & slam), support (flank & fire)
 * - Strictly obeys obstacle avoidance against civilian traffic, fellow police units & static barriers
 *   while permitting controlled interception against the assigned target when the path is clear.
 * - Smooth Officer Weapon Cycle: holding -> raising -> aiming -> firing -> recoil -> returning
 */
export class PoliceAI {
  public readonly id: string;
  public role: PoliceTacticalRole;
  public aiState: PoliceAiState = 'patrol';
  public weaponState: OfficerWeaponState = 'holding';

  private smoothedSteer = 0;
  private activeLaneOffsetM = 0;
  private targetLaneOffsetM = 0;
  private laneHoldTimer = 0;
  private perceptionTimer = 0;
  private smoothedTargetSpeed = 0;
  private recoveryTimer = 0;
  private stuckTimer = 0;
  private detectionTimer = 0;
  private cachedCornerLimit = 120;
  private readonly cachedAvoidance: AvoidanceDecision = {
    recommendedLaneOffsetM: 0,
    speedCapMs: 80,
    riskLevel: 0,
    blockedEscape: false,
    immediateSteerBias: 0,
    hasImmediateObstacle: false,
  };

  // Weapon state timing
  private weaponStateTimer = 0;
  private fireCooldown = 1.6;
  private roundsLeftInBurst = 0;

  private readonly outInput: VehicleInput = { steer: 0, throttle: 0, brake: 0, handbrake: 0 };
  private readonly progressScratch: TrackProgressInfo = createEmptyProgressInfo();

  constructor(id: string, role: PoliceTacticalRole) {
    this.id = id;
    this.role = role;
    let hash = 0;
    for (let i = 0; i < id.length; i++) {
      hash = (hash * 31 + id.charCodeAt(i)) | 0;
    }
    this.perceptionTimer = (Math.abs(hash) % 4) * 0.012;
  }

  public reset(role: PoliceTacticalRole): void {
    this.role = role;
    this.aiState = 'patrol';
    this.weaponState = 'holding';
    this.smoothedSteer = 0;
    this.activeLaneOffsetM = 0;
    this.targetLaneOffsetM = 0;
    this.laneHoldTimer = 0;
    this.perceptionTimer = 0;
    this.smoothedTargetSpeed = 0;
    this.recoveryTimer = 0;
    this.stuckTimer = 0;
    this.detectionTimer = 0;
    this.cachedCornerLimit = 120;
    this.weaponStateTimer = 0;
    this.fireCooldown = 1.2 + Math.random() * 0.9;
    this.roundsLeftInBurst = 0;
    this.cachedAvoidance.recommendedLaneOffsetM = 0;
    this.cachedAvoidance.speedCapMs = 80;
    this.cachedAvoidance.riskLevel = 0;
    this.cachedAvoidance.blockedEscape = false;
    this.cachedAvoidance.immediateSteerBias = 0;
    this.cachedAvoidance.hasImmediateObstacle = false;
  }

  public step(ctx: PoliceAiUpdateContext): PoliceAiStepResult {
    const {
      dt,
      policeState,
      policeDistAlong,
      policeLatOffset,
      policeHalfWidth,
      policeHalfLength,
      maxSpeedMs,
      targetId,
      targetState,
      targetDistAlong,
      targetLatOffset,
      track,
      tier,
      difficultyMult,
      flankSign,
      obstacles,
    } = ctx;

    const safeDt = Math.min(0.05, Math.max(0.001, dt));
    const dx = targetState.x - policeState.x;
    const dz = targetState.z - policeState.z;
    const distToTarget = Math.hypot(dx, dz);
    const alongDelta = targetDistAlong - policeDistAlong; // >0 means target competitor is ahead of police
    const uprightness = Math.cos(policeState.rollAngle);
    const isDisabled = policeState.isDestroyed || policeState.isOverturned || uprightness < 0.45;

    const roadHalfWidth =
      ctx.policeHalfWidthRoad !== undefined && ctx.policeHalfWidthRoad > 0
        ? ctx.policeHalfWidthRoad
        : track.getProgressInfoInto(policeState.x, policeState.z, this.progressScratch, ctx.trackHint).halfWidth;
    const maxSafeLat = Math.max(2.6, roadHalfWidth - policeHalfWidth - 1.25);

    // --- 1. AI Behavioral State Transitions ---
    if (isDisabled) {
      this.aiState = 'disengagement';
      this.weaponState = 'holding';
      this.outInput.steer = 0;
      this.outInput.throttle = 0;
      this.outInput.brake = 0.6;
      this.outInput.handbrake = 0.4;
      return {
        input: this.outInput,
        aiState: this.aiState,
        weaponState: this.weaponState,
        fireShotNow: false,
      };
    }

    if (policeState.speed < 2.2 && !targetState.isDestroyed) {
      this.stuckTimer += safeDt;
      if (this.stuckTimer > 1.25) {
        this.recoveryTimer = 0.80;
        this.stuckTimer = 0;
      }
    } else if (policeState.speed > 4.0) {
      this.stuckTimer = 0;
    }

    if (policeState.activeCollision && policeState.impactSeverity > 0.45) {
      this.recoveryTimer = Math.max(this.recoveryTimer, 0.42);
    }

    if (this.recoveryTimer > 0) {
      this.recoveryTimer = Math.max(0, this.recoveryTimer - safeDt);
      this.aiState = 'recovery';
    } else if (targetState.isDestroyed || distToTarget > 340) {
      this.aiState = distToTarget > 340 ? 'patrol' : 'disengagement';
    } else if (this.aiState === 'patrol') {
      if (distToTarget < 240) {
        this.aiState = 'detection';
        this.detectionTimer = 0.35;
      }
    } else if (this.aiState === 'detection') {
      this.detectionTimer -= safeDt;
      if (this.detectionTimer <= 0) {
        this.aiState = 'pursuit';
      }
    } else {
      if (distToTarget < 26 && Math.abs(alongDelta) < 18) {
        this.aiState = 'aggressive_engagement';
      } else if (
        (this.role === 'interceptor' || this.role === 'heavy') &&
        distToTarget < 85 &&
        alongDelta < 22 &&
        alongDelta > -36
      ) {
        this.aiState = 'interception';
      } else {
        this.aiState = 'pursuit';
      }
    }

    // --- 2. Vehicle Steering, Tactical Formation & Speed Control ---
    if (this.aiState === 'recovery') {
      const centerSteer = clamp(policeLatOffset * 0.25, -0.75, 0.75);
      this.outInput.steer = centerSteer;
      this.outInput.throttle = 0;
      this.outInput.brake = 0.78;
      this.outInput.handbrake = 0;
      this.updateWeaponMachine(safeDt, distToTarget, false, tier);
      return {
        input: this.outInput,
        aiState: this.aiState,
        weaponState: this.weaponState,
        fireShotNow: false,
      };
    }

    let tacticalLaneLat = clamp(targetLatOffset, -maxSafeLat, maxSafeLat);
    let desiredSpeedMs = maxSpeedMs * tier.paceFactor * difficultyMult;

    if (this.aiState === 'patrol') {
      tacticalLaneLat = flankSign * maxSafeLat * 0.45;
      desiredSpeedMs = 26;
    } else if (this.aiState === 'disengagement') {
      tacticalLaneLat = flankSign * maxSafeLat * 0.5;
      desiredSpeedMs = 14;
    } else if (this.role === 'heavy') {
      // Heavy SUV intercepts ahead/alongside while leaving room if traffic blocks
      if (alongDelta < -4) {
        tacticalLaneLat = clamp(targetLatOffset + flankSign * 0.8, -maxSafeLat * 0.85, maxSafeLat * 0.85);
        desiredSpeedMs = clamp(targetState.speed * 0.94, 20, maxSpeedMs * 0.96);
      } else {
        tacticalLaneLat = clamp(targetLatOffset + flankSign * 1.4, -maxSafeLat * 0.88, maxSafeLat * 0.88);
        desiredSpeedMs = maxSpeedMs * clamp(tier.paceFactor * difficultyMult * 1.03, 0.84, 1.0);
      }
    } else if (this.role === 'interceptor') {
      if (this.aiState === 'interception' || alongDelta < 12) {
        tacticalLaneLat = clamp(targetLatOffset + flankSign * 2.1, -maxSafeLat * 0.88, maxSafeLat * 0.88);
        desiredSpeedMs = Math.min(maxSpeedMs, Math.max(targetState.speed + 8, maxSpeedMs * 0.94));
      } else {
        tacticalLaneLat = clamp(targetLatOffset + flankSign * 3.1, -maxSafeLat * 0.88, maxSafeLat * 0.88);
        desiredSpeedMs = maxSpeedMs;
      }
    } else if (this.role === 'support') {
      // Flank alongside passenger window for clear line of fire without piling into target
      tacticalLaneLat = clamp(targetLatOffset - 3.6, -maxSafeLat * 0.88, maxSafeLat * 0.88);
      if (Math.abs(alongDelta) < 12) {
        desiredSpeedMs = clamp(targetState.speed + alongDelta * 1.1, 18, maxSpeedMs);
      } else {
        desiredSpeedMs = maxSpeedMs * clamp(tier.paceFactor * difficultyMult, 0.84, 1.0);
      }
    } else {
      // Primary 'chase' patrol: coordinated formation distance behind/flanking target
      if (this.aiState === 'aggressive_engagement') {
        tacticalLaneLat = clamp(targetLatOffset + flankSign * (2.2 - tier.ramAggression * 0.9), -maxSafeLat * 0.88, maxSafeLat * 0.88);
        desiredSpeedMs = Math.min(maxSpeedMs, Math.max(targetState.speed + 4.5, 28));
      } else {
        tacticalLaneLat = clamp(targetLatOffset + flankSign * 2.4, -maxSafeLat * 0.85, maxSafeLat * 0.85);
        desiredSpeedMs = maxSpeedMs * clamp(tier.paceFactor * difficultyMult * 1.01, 0.84, 1.0);
      }
    }

    // Never exceed vehicle's real physical top speed
    desiredSpeedMs = clamp(desiredSpeedMs, 10, maxSpeedMs);

    // --- 2b. Predictive Traffic, Police-Unit & Static Obstacle Avoidance (20 Hz) ---
    const speedMs = Math.max(0, policeState.speed);
    this.perceptionTimer -= safeDt;
    this.laneHoldTimer = Math.max(0, this.laneHoldTimer - safeDt);
    if (this.perceptionTimer <= 0) {
      this.perceptionTimer = PERCEPTION_INTERVAL_SEC;

      // Controlled interception only permitted during close engagement with assigned target AND low external risk
      const allowCloseTarget =
        (this.aiState === 'aggressive_engagement' || this.aiState === 'interception') &&
        (this.role === 'heavy' || this.role === 'interceptor') &&
        distToTarget < 24 &&
        this.cachedAvoidance.riskLevel < 0.55;

      evaluateObstacleAvoidance(
        {
          selfId: this.id,
          selfKind: 'police',
          x: policeState.x,
          z: policeState.z,
          yaw: policeState.yaw,
          vx: policeState.vx,
          vz: policeState.vz,
          speedMs,
          distanceAlong: policeDistAlong,
          lateralOffset: policeLatOffset,
          halfWidth: policeHalfWidth,
          halfLength: policeHalfLength,
          maxSafeLat,
          desiredLaneOffsetM: tacticalLaneLat,
          currentLaneOffsetM: this.targetLaneOffsetM,
          maxSpeedMs,
          avoidanceStrength: 0.94, // Police aggression NEVER overrides basic traffic/unit collision avoidance
          ignoreTargetId: targetId,
          allowCloseTarget,
          preferRightOnOncoming: true,
          obstacles,
          obstacleCount: obstacles.length,
        },
        this.cachedAvoidance
      );

      // Throttled 5-point corner safety scan (20 Hz instead of every 120 Hz substep)
      let maxCurvAhead = 0;
      const scanDist = clamp(24 + speedMs * 1.25, 24, 115);
      for (let s = 1; s <= 5; s++) {
        const pt = track.getPointAtDistance(policeDistAlong + (scanDist * s) / 5);
        const absC = Math.abs(pt.curvature);
        if (absC > maxCurvAhead) maxCurvAhead = absC;
      }
      this.cachedCornerLimit =
        maxCurvAhead > 0.0013
          ? Math.sqrt(9.4 / Math.max(0.0015, maxCurvAhead))
          : maxSpeedMs;

      const recLane = this.cachedAvoidance.recommendedLaneOffsetM;
      if (
        this.cachedAvoidance.riskLevel > 0.50 ||
        this.laneHoldTimer <= 0 ||
        Math.abs(recLane - this.targetLaneOffsetM) > 1.4
      ) {
        const prev = this.targetLaneOffsetM;
        this.targetLaneOffsetM = recLane;
        if (Math.abs(recLane - prev) > 1.6 && this.cachedAvoidance.riskLevel > 0.25) {
          this.laneHoldTimer = 0.45;
        }
      }
    }

    // Smooth rate-limited lane tracking (zero erratic weaving)
    const avoidBoost = this.cachedAvoidance.riskLevel > 0.45 ? 1.4 : 1.0;
    const rawLatStep = (this.targetLaneOffsetM - this.activeLaneOffsetM) * Math.min(1, 3.8 * avoidBoost * safeDt);
    const maxLatStep = (this.cachedAvoidance.riskLevel > 0.55 ? 7.2 : 5.0) * safeDt;
    this.activeLaneOffsetM += clamp(rawLatStep, -maxLatStep, maxLatStep);

    if (Math.abs(policeLatOffset) > maxSafeLat * 0.94) {
      this.activeLaneOffsetM = clamp(
        policeLatOffset > 0 ? Math.min(this.activeLaneOffsetM, maxSafeLat * 0.45) : Math.max(this.activeLaneOffsetM, -maxSafeLat * 0.45),
        -maxSafeLat * 0.65,
        maxSafeLat * 0.65
      );
    }

    const lookaheadM = clamp(10 + speedMs * 0.28, 10, 25);
    const aimPt = track.getPointAtDistance(policeDistAlong + lookaheadM);
    const targetX = aimPt.x + aimPt.nx * this.activeLaneOffsetM;
    const targetZ = aimPt.z + aimPt.nz * this.activeLaneOffsetM;

    const toTargetX = targetX - policeState.x;
    const toTargetZ = targetZ - policeState.z;
    const desiredYaw = Math.atan2(-toTargetX, -toTargetZ);
    const headingError = wrapAngle(desiredYaw - policeState.yaw);

    const steerBias = this.cachedAvoidance.immediateSteerBias * 0.55;
    const linearSteer = clamp(-headingError * 3.8 + steerBias, -1, 1);
    const rawSteer = Math.sign(linearSteer) * Math.pow(Math.abs(linearSteer), 0.76);
    const targetSteer = this.smoothedSteer + (rawSteer - this.smoothedSteer) * Math.min(1, 10.0 * safeDt);
    const maxSteerDelta = (this.cachedAvoidance.riskLevel > 0.6 ? 4.4 : 3.2) * safeDt;
    this.smoothedSteer += clamp(targetSteer - this.smoothedSteer, -maxSteerDelta, maxSteerDelta);

    // Predictive corner safety cached at 20 Hz so police take bends smoothly without wiping out
    const cornerLimit = Math.min(this.cachedCornerLimit, maxSpeedMs);

    const rawFinalTarget = Math.min(desiredSpeedMs, cornerLimit, this.cachedAvoidance.speedCapMs);
    if (this.smoothedTargetSpeed <= 1) {
      this.smoothedTargetSpeed = rawFinalTarget;
    } else {
      const speedLambda = rawFinalTarget < this.smoothedTargetSpeed ? 11.0 : 6.0;
      this.smoothedTargetSpeed +=
        (rawFinalTarget - this.smoothedTargetSpeed) * Math.min(1, speedLambda * safeDt);
    }

    const speedDiff = this.smoothedTargetSpeed - policeState.localForwardSpeed;
    let throttle = 0;
    let brake = 0;
    if (speedDiff > 1.0) {
      throttle = clamp(speedDiff / 7.5, 0.36, 1.0);
    } else if (speedDiff > -1.0) {
      throttle = this.cachedAvoidance.riskLevel > 0.5 ? 0.06 : 0.28;
    } else {
      const hardBoost = this.cachedAvoidance.blockedEscape || this.cachedAvoidance.riskLevel > 0.7 ? 1.25 : 1.0;
      brake = clamp(((-speedDiff - 0.45) / 7.8) * hardBoost, 0.16, 1.0);
    }

    if (Math.abs(policeState.bodySlipAngleDeg) > 17) {
      throttle *= 0.3;
      brake = Math.max(brake, 0.22);
    }

    this.outInput.steer = this.smoothedSteer;
    this.outInput.throttle = throttle;
    this.outInput.brake = brake;
    this.outInput.handbrake = 0;

    // --- 3. Tactical Police Officer Weapon State Machine ---
    // Require reasonable range, lateral sightline (not obscured far around sharp tunnel bends), and upright cruiser
    const hasReasonableSightline = Math.abs(policeLatOffset - targetLatOffset) < 12 && Math.abs(alongDelta) < 58;
    const canEngageWeapon =
      tier.weaponsAuthorized &&
      !targetState.isDestroyed &&
      (this.aiState === 'pursuit' || this.aiState === 'interception' || this.aiState === 'aggressive_engagement') &&
      hasReasonableSightline &&
      distToTarget < 58 &&
      distToTarget > 5.0 &&
      Math.abs(Math.sin(policeState.rollAngle)) < 0.24 &&
      !policeState.activeCollision &&
      this.cachedAvoidance.riskLevel < 0.72;

    const fireShotNow = this.updateWeaponMachine(safeDt, distToTarget, canEngageWeapon, tier);

    return {
      input: this.outInput,
      aiState: this.aiState,
      weaponState: this.weaponState,
      fireShotNow,
    };
  }

  private updateWeaponMachine(
    dt: number,
    _distToPlayer: number,
    canEngage: boolean,
    tier: EscalationTierConfig
  ): boolean {
    let fireShotNow = false;
    this.weaponStateTimer += dt;

    if (!canEngage) {
      if (this.weaponState !== 'holding' && this.weaponState !== 'returning') {
        this.weaponState = 'returning';
        this.weaponStateTimer = 0;
      } else if (this.weaponState === 'returning' && this.weaponStateTimer >= 0.35) {
        this.weaponState = 'holding';
        this.weaponStateTimer = 0;
      }
      this.roundsLeftInBurst = 0;
      return false;
    }

    switch (this.weaponState) {
      case 'holding': {
        this.fireCooldown -= dt;
        if (this.fireCooldown <= 0) {
          this.weaponState = 'raising';
          this.weaponStateTimer = 0;
          this.roundsLeftInBurst = tier.burstRounds;
        }
        break;
      }
      case 'raising': {
        if (this.weaponStateTimer >= 0.34) {
          this.weaponState = 'aiming';
          this.weaponStateTimer = 0;
        }
        break;
      }
      case 'aiming': {
        if (this.weaponStateTimer >= 0.42) {
          this.weaponState = 'firing';
          this.weaponStateTimer = 0;
          fireShotNow = true;
          this.roundsLeftInBurst = Math.max(0, this.roundsLeftInBurst - 1);
        }
        break;
      }
      case 'firing': {
        if (this.weaponStateTimer >= 0.09) {
          this.weaponState = 'recoil';
          this.weaponStateTimer = 0;
        }
        break;
      }
      case 'recoil': {
        if (this.weaponStateTimer >= 0.19) {
          if (this.roundsLeftInBurst > 0) {
            this.weaponState = 'firing';
            this.weaponStateTimer = 0;
            fireShotNow = true;
            this.roundsLeftInBurst -= 1;
          } else {
            this.weaponState = 'returning';
            this.weaponStateTimer = 0;
            this.fireCooldown = tier.fireIntervalSec * (0.85 + Math.random() * 0.35);
          }
        }
        break;
      }
      case 'returning': {
        if (this.weaponStateTimer >= 0.32) {
          this.weaponState = 'holding';
          this.weaponStateTimer = 0;
        }
        break;
      }
    }

    return fireShotNow;
  }
}
