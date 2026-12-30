import type { DriverPersonality, RaceDifficulty, VehicleInput, VehiclePhysicsState } from '../types';
import type { TrackLayout } from '../world/TrackLayout';
import {
  DIFFICULTY_PROFILES,
  PERSONALITY_PRESETS,
  type CpuDriverParams,
  type PersonalityParams,
} from './RaceConfig';

export interface RacerNeighborSnapshot {
  readonly id: string;
  readonly x: number;
  readonly z: number;
  readonly distanceAlong: number;
  readonly lateralOffset: number;
  readonly speed: number;
  readonly isOncoming?: boolean;
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function wrapAngle(rad: number): number {
  let a = rad;
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

/**
 * Phase 11 Competitive Autonomous CPU Racing Driver.
 * Driven strictly by real TrackLayout spline geometry, curvature, and VehiclePhysics:
 * - Outside -> Apex -> Outside racing line optimization weighted by `racingLinePrecision`
 * - Predictive multi-point corner braking & trail-braking tuned by `brakingResponse` & `corneringSpeed`
 * - Reaction-time filtered steering/throttle decisions (`reactionTime`, `steeringResponse`, `acceleration`)
 * - Active overtaking, slipstream closing & defensive inside-line coverage (`overtakingAggressiveness`)
 * - Two-way traffic & police avoidance (`collisionAvoidance`) & spin/stuck recovery (`recoveryBehavior`)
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
  private laneCommitTimer = 0;
  private smoothedSteer = 0;
  private smoothedTargetSpeed = 0;
  private recoveryTimer = 0;
  private stuckTimer = 0;
  private reverseEscapeTimer = 0;
  private variationPhase = 0;

  // Reusable output object (zero per-frame GC allocation)
  private readonly outInput: VehicleInput = { steer: 0, throttle: 0, brake: 0, handbrake: 0 };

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
  }

  public reset(): void {
    this.activeLaneOffsetM = 0;
    this.targetLaneOffsetM = 0;
    this.laneCommitTimer = 0;
    this.smoothedSteer = 0;
    this.smoothedTargetSpeed = 0;
    this.recoveryTimer = 0;
    this.stuckTimer = 0;
    this.reverseEscapeTimer = 0;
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
    neighbors: readonly RacerNeighborSnapshot[],
    myDistanceAlong: number
  ): VehicleInput {
    const safeDt = Math.min(0.05, Math.max(0.001, dt));
    const p = this.personality;
    const prm = this.params;
    this.variationPhase += safeDt * 0.55;

    const progress = track.getProgressInfo(state.x, state.z, trackHint);
    const maxSafeLat = Math.max(2.6, progress.halfWidth - 2.15);

    // 0. Spin / barrier stuck detection & active unstick recovery (no teleport!)
    if (state.speed < 2.2 && this.recoveryTimer <= 0 && this.reverseEscapeTimer <= 0) {
      this.stuckTimer += safeDt;
      if (this.stuckTimer > 1.35) {
        this.reverseEscapeTimer = 0.75;
        this.stuckTimer = 0;
      }
    } else if (state.speed >= 3.5) {
      this.stuckTimer = 0;
    }

    if (this.reverseEscapeTimer > 0) {
      this.reverseEscapeTimer = Math.max(0, this.reverseEscapeTimer - safeDt);
      const centerTurn = clamp(progress.lateralOffset * 0.25, -0.8, 0.8);
      this.outInput.steer = centerTurn;
      this.outInput.throttle = 0;
      this.outInput.brake = 0.75;
      this.outInput.handbrake = 0;
      return this.outInput;
    }

    if (state.activeCollision && state.impactSeverity > 0.28) {
      this.recoveryTimer = Math.max(this.recoveryTimer, 0.38 * (1.25 - prm.recoveryBehavior * 0.4));
    }
    if (this.recoveryTimer > 0) {
      this.recoveryTimer = Math.max(0, this.recoveryTimer - safeDt);
    }

    // 1. Optimal geometric racing line from upcoming spline curvature (safe outside -> apex -> exit)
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

    // 2. Active overtaking, oncoming traffic dodging, side-by-side clearance & inside blocking
    this.laneCommitTimer = Math.max(0, this.laneCommitTimer - safeDt);
    let desiredLane = blendedBaseLine;
    let speedLimitFactor = 1.0;
    const effOvertakeAggro = clamp(prm.overtakingAggressiveness * p.overtakeAggression, 0.2, 1.0);

    if (this.laneCommitTimer <= 0) {
      let blocker: RacerNeighborSnapshot | null = null;
      let blockerGap = Infinity;
      let sideDangerPush = 0;

      for (let i = 0; i < neighbors.length; i++) {
        const n = neighbors[i];
        if (n.id === this.id) continue;
        const alongGap = n.distanceAlong - myDistanceAlong;
        const latDiff = n.lateralOffset - progress.lateralOffset;

        // Maintain safe lateral breathing room alongside nearby vehicles
        if (Math.abs(alongGap) < 7.5 && Math.abs(latDiff) < 3.6) {
          const pushSign = latDiff >= 0 ? -1 : 1;
          sideDangerPush += pushSign * (3.6 - Math.abs(latDiff)) * 0.85 * prm.collisionAvoidance;
        }

        // Look further ahead for oncoming traffic approaching at combined closing speed
        const lookAhead = n.isOncoming ? 76 : p.minGapM + 24;
        if (alongGap > 1.0 && alongGap < lookAhead) {
          if (Math.abs(latDiff) < 3.5 && alongGap < blockerGap) {
            blockerGap = alongGap;
            blocker = n;
          }
        }
      }

      if (blocker) {
        const leftSpace = maxSafeLat + blocker.lateralOffset;
        const rightSpace = maxSafeLat - blocker.lateralOffset;
        // Prefer passing oncoming traffic on the right outgoing side when safe
        const pickRight = blocker.isOncoming
          ? rightSpace >= 3.2 || rightSpace >= leftSpace
          : rightSpace >= leftSpace;
        const passMargin = blocker.isOncoming ? 4.4 : 4.1;
        const overtakeLat = pickRight
          ? Math.min(maxSafeLat * 0.82, blocker.lateralOffset + passMargin)
          : Math.max(-maxSafeLat * 0.82, blocker.lateralOffset - passMargin);

        if (blocker.isOncoming || (Math.abs(overtakeLat - blocker.lateralOffset) > 2.55 && effOvertakeAggro > 0.28)) {
          desiredLane = overtakeLat;
          this.targetLaneOffsetM = desiredLane;
          this.laneCommitTimer = blocker.isOncoming ? 0.65 : 0.95 + (1 - effOvertakeAggro) * 0.55;
        } else if (blockerGap < p.minGapM * 0.82) {
          speedLimitFactor = Math.min(
            speedLimitFactor,
            clamp((blocker.speed + 1.2) / Math.max(10, maxForwardSpeedMs), 0.35, 0.94)
          );
        }
      } else {
        // Cover inside racing line defensively if rival is right behind & faster
        let rearThreat = false;
        for (let i = 0; i < neighbors.length; i++) {
          const n = neighbors[i];
          if (n.id === this.id) continue;
          const behindGap = myDistanceAlong - n.distanceAlong;
          if (behindGap > 1.5 && behindGap < 18 && n.speed > state.speed + 0.8) {
            rearThreat = true;
            break;
          }
        }
        if (rearThreat) {
          desiredLane = clamp(
            desiredLane * (1 - p.defensiveShift * 0.4) + apexOffset * p.defensiveShift * 0.4,
            -maxSafeLat * 0.72,
            maxSafeLat * 0.72
          );
        }
        this.targetLaneOffsetM = clamp(desiredLane + sideDangerPush, -maxSafeLat * 0.78, maxSafeLat * 0.78);
      }
    }

    const reactionLambda = clamp(1 / Math.max(0.04, prm.reactionTime), 4.0, 22.0);
    const laneLambda = Math.min(reactionLambda * 0.45, this.recoveryTimer > 0 ? 5.2 : 3.6);
    const clampedTargetLat = clamp(this.targetLaneOffsetM, -maxSafeLat * 0.78, maxSafeLat * 0.78);
    this.activeLaneOffsetM +=
      (clampedTargetLat - this.activeLaneOffsetM) * Math.min(1, laneLambda * safeDt);

    // Barrier safety pull-in weighted by collisionAvoidance
    const wallThreshold = maxSafeLat * (0.88 - (1 - prm.collisionAvoidance) * 0.08);
    if (Math.abs(progress.lateralOffset) > wallThreshold) {
      this.activeLaneOffsetM = clamp(
        -Math.sign(progress.lateralOffset) * 1.4,
        -maxSafeLat * 0.55,
        maxSafeLat * 0.55
      );
    }

    // 3. Lookahead pure-pursuit steering compensated for high-speed VehiclePhysics response curve
    const lookaheadM = clamp(7.5 + speedMs * 0.22, 7.5, 20.5);
    const aimPt = track.getPointAtDistance(myDistanceAlong + lookaheadM);
    const targetX = aimPt.x + aimPt.nx * this.activeLaneOffsetM;
    const targetZ = aimPt.z + aimPt.nz * this.activeLaneOffsetM;

    const toTargetX = targetX - state.x;
    const toTargetZ = targetZ - state.z;
    const desiredYaw = Math.atan2(-toTargetX, -toTargetZ);
    const headingError = wrapAngle(desiredYaw - state.yaw);

    // Countersteer ONLY during genuine heavy oversteer slides (>14 deg) so corner turn-in stays crisp
    const slipCompRad = (state.bodySlipAngleDeg * Math.PI) / 180;
    const counterSteer =
      Math.abs(state.bodySlipAngleDeg) > 14
        ? clamp(slipCompRad * 0.55 * prm.recoveryBehavior, -0.40, 0.40)
        : 0;

    const linearSteer = clamp(-headingError * 4.6 + counterSteer, -1, 1);
    const rawSteer = Math.sign(linearSteer) * Math.pow(Math.abs(linearSteer), 0.72);
    const steerGain = prm.steeringResponse * p.steerSmooth;
    this.smoothedSteer += (rawSteer - this.smoothedSteer) * Math.min(1, steerGain * safeDt);

    // 4. Predictive multi-point braking & cornering speed profile calibrated to actual tire lateral G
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

    // Decelerate progressively earlier so high-speed entries hit apex cleanly without understeering
    const brakeMargin = clamp(peakCurvDist / Math.max(22, brakeLookDist), 0.18, 1.0);
    const safeCornerSpeed =
      rawCornerLimit < maxForwardSpeedMs
        ? rawCornerLimit + (maxForwardSpeedMs - rawCornerLimit) * Math.max(0, brakeMargin - 0.72) * 0.38
        : maxForwardSpeedMs;

    // Subtle organic variation (+/- 1.5%) without rubberbanding or speed cheating
    const dynamicVariation = 1 + this.paceSeedOffset + Math.sin(this.variationPhase) * 0.012;
    const topPaceSpeed = clamp(
      maxForwardSpeedMs * prm.targetSpeed * p.paceMultiplier * dynamicVariation * speedLimitFactor,
      14,
      maxForwardSpeedMs
    );

    const rawTargetSpeed = Math.min(topPaceSpeed, safeCornerSpeed);
    if (this.smoothedTargetSpeed <= 1) {
      this.smoothedTargetSpeed = rawTargetSpeed;
    } else {
      this.smoothedTargetSpeed +=
        (rawTargetSpeed - this.smoothedTargetSpeed) * Math.min(1, reactionLambda * 0.7 * safeDt);
    }

    let targetSpeedMs = this.smoothedTargetSpeed;
    if (Math.abs(progress.lateralOffset) > progress.halfWidth - 1.5) {
      targetSpeedMs *= 0.76;
    }
    if (this.recoveryTimer > 0) {
      targetSpeedMs *= 0.65 + prm.recoveryBehavior * 0.18;
    }
    if (Math.abs(headingError) > 0.38) {
      targetSpeedMs = Math.min(targetSpeedMs, 22);
    }

    const speedDiff = targetSpeedMs - state.localForwardSpeed;
    let throttle = 0;
    let brake = 0;
    if (speedDiff > 0.9) {
      throttle = clamp((speedDiff / 7.0) * prm.acceleration, 0.38, 1.0);
    } else if (speedDiff > -1.0) {
      throttle = 0.28 * prm.acceleration;
    } else {
      brake = clamp((-speedDiff - 0.4) / (7.5 / prm.brakingResponse), 0.18, 0.98);
    }

    // Controlled slide modulation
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
