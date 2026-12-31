import {
  evaluateObstacleAvoidance,
  type AvoidanceDecision,
  type ObstacleSnapshot,
} from '../ai/ObstacleAvoidance';
import type {
  DriverPersonality,
  RaceDifficulty,
  TrackProgressInfo,
  VehicleInput,
  VehiclePhysicsState,
} from '../types';
import { createEmptyProgressInfo, type TrackLayout } from '../world/TrackLayout';
import {
  DIFFICULTY_PROFILES,
  PERSONALITY_PRESETS,
  type CpuDriverParams,
  type PersonalityParams,
} from './RaceConfig';

export interface RacerNeighborSnapshot extends ObstacleSnapshot {}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function wrapAngle(rad: number): number {
  let a = rad;
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

const PERCEPTION_INTERVAL_SEC = 0.045; // ~22 Hz perception for smooth mobile performance

/**
 * Competitive Autonomous CPU Racing Driver with predictive obstacle avoidance.
 * Driven strictly by real TrackLayout spline geometry, VehiclePhysics & local corridor planning:
 * - Outside -> Apex -> Outside racing line optimization weighted by `racingLinePrecision`
 * - Predictive multi-point corner braking & trail-braking
 * - Dimension- & velocity-aware multi-lane corridor avoidance (zero blind zigzagging)
 * - Smooth braking when boxed in, safe overtaking & smooth line recovery
 * - Zero speed hacks, zero rail snapping, zero teleportation.
 */
export class CpuDriver {
  public readonly id: string;
  public readonly personality: PersonalityParams;
  public readonly params: CpuDriverParams;
  private readonly baseLaneFrac: number;
  private readonly paceSeedOffset: number;

  private activeLaneOffsetM = 0;
  private targetLaneOffsetM = 0;
  private laneHoldTimer = 0;
  private perceptionTimer = 0;
  private smoothedSteer = 0;
  private smoothedTargetSpeed = 0;
  private recoveryTimer = 0;
  private stuckTimer = 0;
  private reverseEscapeTimer = 0;
  private variationPhase = 0;
  private cachedSafeCornerSpeed = 120;
  private readonly cachedAvoidance: AvoidanceDecision = {
    recommendedLaneOffsetM: 0,
    speedCapMs: 80,
    riskLevel: 0,
    blockedEscape: false,
    immediateSteerBias: 0,
    hasImmediateObstacle: false,
  };

  // Reusable output object (zero per-frame GC allocation)
  private readonly outInput: VehicleInput = { steer: 0, throttle: 0, brake: 0, handbrake: 0 };
  private readonly progressScratch: TrackProgressInfo = createEmptyProgressInfo();

  constructor(
    id: string,
    personalityId: DriverPersonality,
    difficulty: RaceDifficulty,
    preferredLaneFrac: number
  ) {
    this.id = id;
    this.personality = PERSONALITY_PRESETS[personalityId] ?? PERSONALITY_PRESETS.balanced;
    this.params = DIFFICULTY_PROFILES[difficulty] ?? DIFFICULTY_PROFILES.normal;
    this.baseLaneFrac = clamp(preferredLaneFrac, -0.45, 0.45);
    let hash = 0;
    for (let i = 0; i < id.length; i++) {
      hash = (hash * 31 + id.charCodeAt(i)) | 0;
    }
    this.paceSeedOffset = ((Math.abs(hash) % 100) / 100 - 0.5) * 0.025;
    this.variationPhase = (Math.abs(hash) % 62) * 0.1;
    // Stagger initial perception frames across rivals so AI spikes never land on the same tick
    this.perceptionTimer = (Math.abs(hash) % 4) * 0.011;
  }

  public reset(): void {
    this.activeLaneOffsetM = 0;
    this.targetLaneOffsetM = 0;
    this.laneHoldTimer = 0;
    this.perceptionTimer = 0;
    this.smoothedSteer = 0;
    this.smoothedTargetSpeed = 0;
    this.recoveryTimer = 0;
    this.stuckTimer = 0;
    this.reverseEscapeTimer = 0;
    this.cachedSafeCornerSpeed = 120;
    this.cachedAvoidance.recommendedLaneOffsetM = 0;
    this.cachedAvoidance.speedCapMs = 80;
    this.cachedAvoidance.riskLevel = 0;
    this.cachedAvoidance.blockedEscape = false;
    this.cachedAvoidance.immediateSteerBias = 0;
    this.cachedAvoidance.hasImmediateObstacle = false;
    this.outInput.steer = 0;
    this.outInput.throttle = 0;
    this.outInput.brake = 0;
    this.outInput.handbrake = 0;
  }

  public computeInput(
    dt: number,
    state: VehiclePhysicsState,
    track: TrackLayout,
    trackHint: { idx: number },
    maxForwardSpeedMs: number,
    obstacles: readonly ObstacleSnapshot[],
    myDistanceAlong: number,
    myHalfWidth = 1.02,
    myHalfLength = 2.30,
    cachedLateralOffset?: number,
    cachedRoadHalfWidth?: number
  ): VehicleInput {
    const safeDt = Math.min(0.05, Math.max(0.001, dt));
    const p = this.personality;
    const prm = this.params;
    this.variationPhase += safeDt * 0.55;

    let myLatOffset: number;
    let roadHalfWidth: number;
    if (cachedLateralOffset !== undefined && cachedRoadHalfWidth !== undefined && cachedRoadHalfWidth > 0) {
      myLatOffset = cachedLateralOffset;
      roadHalfWidth = cachedRoadHalfWidth;
    } else {
      const progress = track.getProgressInfoInto(state.x, state.z, this.progressScratch, trackHint);
      myLatOffset = progress.lateralOffset;
      roadHalfWidth = progress.halfWidth;
    }
    const maxSafeLat = Math.max(2.6, roadHalfWidth - myHalfWidth - 1.25);

    // 0. Spin / barrier stuck detection & active unstick recovery (no teleport!)
    if (state.speed < 2.2 && this.recoveryTimer <= 0 && this.reverseEscapeTimer <= 0) {
      this.stuckTimer += safeDt;
      if (this.stuckTimer > 1.35) {
        this.reverseEscapeTimer = 0.72;
        this.stuckTimer = 0;
      }
    } else if (state.speed >= 3.5) {
      this.stuckTimer = 0;
    }

    if (this.reverseEscapeTimer > 0) {
      this.reverseEscapeTimer = Math.max(0, this.reverseEscapeTimer - safeDt);
      const centerTurn = clamp(myLatOffset * 0.25, -0.8, 0.8);
      this.outInput.steer = centerTurn;
      this.outInput.throttle = 0;
      this.outInput.brake = 0.72;
      this.outInput.handbrake = 0;
      return this.outInput;
    }

    if (state.activeCollision && state.impactSeverity > 0.34) {
      this.recoveryTimer = Math.max(this.recoveryTimer, 0.36 * (1.2 - prm.recoveryBehavior * 0.35));
    }
    if (this.recoveryTimer > 0) {
      this.recoveryTimer = Math.max(0, this.recoveryTimer - safeDt);
    }

    // 1. Optimal geometric racing line from upcoming spline curvature (outside -> apex -> exit)
    const speedMs = Math.max(0, state.speed);
    const nearCurvPt = track.getPointAtDistance(myDistanceAlong + clamp(18 + speedMs * 0.36, 18, 42));
    const farCurvPt = track.getPointAtDistance(myDistanceAlong + clamp(54 + speedMs * 0.9, 54, 105));

    const immediateCurv = clamp(nearCurvPt.curvature * 140, -1, 1);
    const entryCurv = clamp(farCurvPt.curvature * 140, -1, 1);
    const apexOffset = immediateCurv * (maxSafeLat * 0.56);
    const entryOffset = -entryCurv * (maxSafeLat * 0.24);
    const idealLine = clamp(
      apexOffset * 0.80 + entryOffset * 0.20,
      -maxSafeLat * 0.62,
      maxSafeLat * 0.62
    );
    const blendedBaseLine =
      this.baseLaneFrac * maxSafeLat * (1 - prm.racingLinePrecision) +
      idealLine * prm.racingLinePrecision;

    // 2. Predictive multi-lane obstacle perception (throttled ~22 Hz for Android efficiency)
    this.perceptionTimer -= safeDt;
    this.laneHoldTimer = Math.max(0, this.laneHoldTimer - safeDt);
    if (this.perceptionTimer <= 0) {
      this.perceptionTimer = PERCEPTION_INTERVAL_SEC;

      // Defensive shift when rival is close behind and road ahead is open
      let desiredLine = blendedBaseLine;
      let rearThreat = false;
      for (let i = 0; i < obstacles.length; i++) {
        const ob = obstacles[i];
        if (ob.id === this.id || ob.kind !== 'racer') continue;
        const behindGap = myDistanceAlong - ob.distanceAlong;
        if (behindGap > 2.0 && behindGap < 18 && ob.speed > state.speed + 1.0) {
          rearThreat = true;
          break;
        }
      }
      if (rearThreat) {
        desiredLine = clamp(
          desiredLine * (1 - p.defensiveShift * 0.38) + apexOffset * p.defensiveShift * 0.38,
          -maxSafeLat * 0.74,
          maxSafeLat * 0.74
        );
      }

      evaluateObstacleAvoidance(
        {
          selfId: this.id,
          selfKind: 'racer',
          x: state.x,
          z: state.z,
          yaw: state.yaw,
          vx: state.vx,
          vz: state.vz,
          speedMs,
          distanceAlong: myDistanceAlong,
          lateralOffset: myLatOffset,
          halfWidth: myHalfWidth,
          halfLength: myHalfLength,
          maxSafeLat,
          desiredLaneOffsetM: desiredLine,
          currentLaneOffsetM: this.targetLaneOffsetM,
          maxSpeedMs: maxForwardSpeedMs,
          avoidanceStrength: clamp(prm.collisionAvoidance, 0.65, 1.0),
          preferRightOnOncoming: true,
          obstacles,
          obstacleCount: obstacles.length,
        },
        this.cachedAvoidance
      );

      // Throttled 7-sample predictive corner braking scan (~22 Hz instead of every 120 Hz substep)
      let maxCurvAhead = 0;
      let peakCurvDist = 100;
      const brakeLookDist = clamp(24 + (speedMs * speedMs) / (17.5 * prm.brakingResponse), 24, 145);
      for (let s = 1; s <= 7; s++) {
        const sampleDist = (brakeLookDist * s) / 7;
        const samplePt = track.getPointAtDistance(myDistanceAlong + sampleDist);
        const absC = Math.abs(samplePt.curvature);
        if (absC > maxCurvAhead) {
          maxCurvAhead = absC;
          peakCurvDist = sampleDist;
        }
      }
      const effectiveCornerG = 7.4 * prm.corneringSpeed * p.cornerSpeedFactor;
      const rawCornerLimit =
        maxCurvAhead > 0.0012
          ? Math.sqrt(effectiveCornerG / Math.max(0.0013, maxCurvAhead))
          : maxForwardSpeedMs;
      const brakeMargin = clamp(peakCurvDist / Math.max(22, brakeLookDist), 0.18, 1.0);
      this.cachedSafeCornerSpeed =
        rawCornerLimit < maxForwardSpeedMs
          ? rawCornerLimit + (maxForwardSpeedMs - rawCornerLimit) * Math.max(0, brakeMargin - 0.72) * 0.38
          : maxForwardSpeedMs;

      const recLane = this.cachedAvoidance.recommendedLaneOffsetM;
      // Commit to lane shift smoothly to prevent zigzag oscillation
      if (
        this.cachedAvoidance.riskLevel > 0.55 ||
        this.laneHoldTimer <= 0 ||
        Math.abs(recLane - this.targetLaneOffsetM) > 1.35
      ) {
        const prev = this.targetLaneOffsetM;
        this.targetLaneOffsetM = recLane;
        if (Math.abs(recLane - prev) > 1.5 && this.cachedAvoidance.riskLevel > 0.25) {
          this.laneHoldTimer = 0.42;
        }
      }
    }

    // Rate-limit lateral lane tracking (prevents harsh snaps & oscillation on mobile high speeds)
    const reactionLambda = clamp(1 / Math.max(0.04, prm.reactionTime), 4.5, 20.0);
    const avoidBoost = this.cachedAvoidance.riskLevel > 0.45 ? 1.45 : 1.0;
    const laneLambda = Math.min(reactionLambda * 0.45, 3.8 * avoidBoost);
    const maxLatRateMs = this.cachedAvoidance.riskLevel > 0.55 ? 7.8 : 5.4;
    const rawLatStep = (this.targetLaneOffsetM - this.activeLaneOffsetM) * Math.min(1, laneLambda * safeDt);
    const maxLatStep = maxLatRateMs * safeDt;
    this.activeLaneOffsetM += clamp(rawLatStep, -maxLatStep, maxLatStep);

    // Barrier safety pull-in weighted by collisionAvoidance
    const wallThreshold = maxSafeLat * 0.92;
    if (Math.abs(myLatOffset) > wallThreshold) {
      this.activeLaneOffsetM = clamp(
        myLatOffset > 0 ? Math.min(this.activeLaneOffsetM, maxSafeLat * 0.45) : Math.max(this.activeLaneOffsetM, -maxSafeLat * 0.45),
        -maxSafeLat * 0.65,
        maxSafeLat * 0.65
      );
    }

    // 3. Lookahead pure-pursuit steering compensated for high-speed VehiclePhysics response
    const lookaheadM = clamp(8.5 + speedMs * 0.24, 8.5, 22.0);
    const aimPt = track.getPointAtDistance(myDistanceAlong + lookaheadM);
    const targetX = aimPt.x + aimPt.nx * this.activeLaneOffsetM;
    const targetZ = aimPt.z + aimPt.nz * this.activeLaneOffsetM;

    const toTargetX = targetX - state.x;
    const toTargetZ = targetZ - state.z;
    const desiredYaw = Math.atan2(-toTargetX, -toTargetZ);
    const headingError = wrapAngle(desiredYaw - state.yaw);

    const slipCompRad = (state.bodySlipAngleDeg * Math.PI) / 180;
    const counterSteer =
      Math.abs(state.bodySlipAngleDeg) > 13
        ? clamp(slipCompRad * 0.55 * prm.recoveryBehavior, -0.42, 0.42)
        : 0;

    const steerBias = this.cachedAvoidance.immediateSteerBias * 0.55;
    const linearSteer = clamp(-headingError * 4.4 + counterSteer + steerBias, -1, 1);
    const rawSteer = Math.sign(linearSteer) * Math.pow(Math.abs(linearSteer), 0.74);

    // Smooth steering with explicit rate limit to prevent jitter / zigzagging
    const steerGain = prm.steeringResponse * p.steerSmooth;
    const desiredSteer = this.smoothedSteer + (rawSteer - this.smoothedSteer) * Math.min(1, steerGain * safeDt);
    const maxSteerDelta = (this.cachedAvoidance.riskLevel > 0.6 ? 4.8 : 3.4) * safeDt;
    this.smoothedSteer += clamp(desiredSteer - this.smoothedSteer, -maxSteerDelta, maxSteerDelta);

    // 4. Predictive multi-point braking & cornering speed profile (cached at ~22 Hz)
    const safeCornerSpeed = Math.min(this.cachedSafeCornerSpeed, maxForwardSpeedMs);

    // Subtle organic variation (+/- 1.5%) without rubberbanding or speed cheating
    const dynamicVariation = 1 + this.paceSeedOffset + Math.sin(this.variationPhase) * 0.012;
    const topPaceSpeed = clamp(
      maxForwardSpeedMs * prm.targetSpeed * p.paceMultiplier * dynamicVariation,
      14,
      maxForwardSpeedMs
    );

    const avoidanceSpeedCap = this.cachedAvoidance.speedCapMs;
    const rawTargetSpeed = Math.min(topPaceSpeed, safeCornerSpeed, avoidanceSpeedCap);
    if (this.smoothedTargetSpeed <= 1) {
      this.smoothedTargetSpeed = rawTargetSpeed;
    } else {
      // React faster when decelerating for an obstacle than when accelerating back up
      const speedLambda = rawTargetSpeed < this.smoothedTargetSpeed
        ? Math.max(reactionLambda, 10.5)
        : reactionLambda * 0.7;
      this.smoothedTargetSpeed +=
        (rawTargetSpeed - this.smoothedTargetSpeed) * Math.min(1, speedLambda * safeDt);
    }

    let targetSpeedMs = this.smoothedTargetSpeed;
    if (Math.abs(myLatOffset) > roadHalfWidth - 1.5) {
      targetSpeedMs *= 0.76;
    }
    if (this.recoveryTimer > 0) {
      targetSpeedMs *= 0.65 + prm.recoveryBehavior * 0.18;
    }
    if (Math.abs(headingError) > 0.40) {
      targetSpeedMs = Math.min(targetSpeedMs, 22);
    }

    const speedDiff = targetSpeedMs - state.localForwardSpeed;
    let throttle = 0;
    let brake = 0;
    if (speedDiff > 0.9) {
      throttle = clamp((speedDiff / 7.0) * prm.acceleration, 0.38, 1.0);
    } else if (speedDiff > -1.0) {
      throttle = this.cachedAvoidance.riskLevel > 0.5 ? 0.05 : 0.28 * prm.acceleration;
    } else {
      const hardBrakeBoost = this.cachedAvoidance.blockedEscape || this.cachedAvoidance.riskLevel > 0.7 ? 1.25 : 1.0;
      brake = clamp(((-speedDiff - 0.35) / (7.2 / prm.brakingResponse)) * hardBrakeBoost, 0.18, 1.0);
    }

    if (Math.abs(state.bodySlipAngleDeg) > 15) {
      throttle *= 0.28 + prm.recoveryBehavior * 0.25;
      brake = Math.max(brake, 0.22);
    }

    this.outInput.steer = this.smoothedSteer;
    this.outInput.throttle = throttle;
    this.outInput.brake = brake;
    this.outInput.handbrake = 0;
    return this.outInput;
  }
}
