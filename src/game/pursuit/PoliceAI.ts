import type {
  OfficerWeaponState,
  PoliceAiState,
  PoliceTacticalRole,
  VehicleInput,
  VehiclePhysicsState,
} from '../types';
import type { TrackLayout } from '../world/TrackLayout';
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

export interface PoliceAiUpdateContext {
  readonly dt: number;
  readonly policeState: VehiclePhysicsState;
  readonly policeDistAlong: number;
  readonly policeLatOffset: number;
  readonly maxSpeedMs: number;
  readonly targetState: VehiclePhysicsState;
  readonly targetDistAlong: number;
  readonly targetLatOffset: number;
  readonly track: TrackLayout;
  readonly trackHint: { idx: number };
  readonly tier: EscalationTierConfig;
  readonly difficultyMult: number;
  readonly flankSign: -1 | 1;
}

export interface PoliceAiStepResult {
  readonly input: VehicleInput;
  readonly aiState: PoliceAiState;
  readonly weaponState: OfficerWeaponState;
  readonly fireShotNow: boolean;
}

/**
 * Phase 11 Autonomous Police Vehicle AI + Tactical Officer Weapon State Machine.
 * - Full State Machine: patrol -> detection -> pursuit -> interception -> aggressive_engagement -> recovery -> disengagement
 * - Distinct Tactical Roles: chase (tail & match), interceptor (overtake & cut-off), heavy (block & slam), support (flank & fire)
 * - Smooth Officer Weapon Cycle: holding -> raising -> aiming -> firing -> recoil -> returning
 */
export class PoliceAI {
  public readonly id: string;
  public role: PoliceTacticalRole;
  public aiState: PoliceAiState = 'patrol';
  public weaponState: OfficerWeaponState = 'holding';

  private smoothedSteer = 0;
  private activeLaneOffsetM = 0;
  private recoveryTimer = 0;
  private stuckTimer = 0;
  private detectionTimer = 0;

  // Weapon state timing
  private weaponStateTimer = 0;
  private fireCooldown = 1.6;
  private roundsLeftInBurst = 0;

  private readonly outInput: VehicleInput = { steer: 0, throttle: 0, brake: 0, handbrake: 0 };

  constructor(id: string, role: PoliceTacticalRole) {
    this.id = id;
    this.role = role;
  }

  public reset(role: PoliceTacticalRole): void {
    this.role = role;
    this.aiState = 'patrol';
    this.weaponState = 'holding';
    this.smoothedSteer = 0;
    this.activeLaneOffsetM = 0;
    this.recoveryTimer = 0;
    this.stuckTimer = 0;
    this.detectionTimer = 0;
    this.weaponStateTimer = 0;
    this.fireCooldown = 1.2 + Math.random() * 0.9;
    this.roundsLeftInBurst = 0;
  }

  public step(ctx: PoliceAiUpdateContext): PoliceAiStepResult {
    const {
      dt,
      policeState,
      policeDistAlong,
      policeLatOffset,
      maxSpeedMs,
      targetState,
      targetDistAlong,
      targetLatOffset,
      track,
      tier,
      difficultyMult,
      flankSign,
    } = ctx;

    const safeDt = Math.min(0.05, Math.max(0.001, dt));
    const dx = targetState.x - policeState.x;
    const dz = targetState.z - policeState.z;
    const distToTarget = Math.hypot(dx, dz);
    const alongDelta = targetDistAlong - policeDistAlong; // >0 means target competitor is ahead of police
    const isDisabled = policeState.isDestroyed || policeState.isOverturned || Math.abs(policeState.rollAngle) > 0.78;

    const progress = track.getProgressInfo(policeState.x, policeState.z, ctx.trackHint);
    const maxSafeLat = Math.max(2.6, progress.halfWidth - 2.2);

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
        this.recoveryTimer = 0.85;
        this.stuckTimer = 0;
      }
    } else if (policeState.speed > 4.0) {
      this.stuckTimer = 0;
    }

    if (policeState.activeCollision && policeState.impactSeverity > 0.42) {
      this.recoveryTimer = Math.max(this.recoveryTimer, 0.45);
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
      // Engaged in active chase -> select between pursuit, interception & aggressive engagement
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

    // --- 2. Vehicle Steering, Lane Strategy & Speed Control per State/Role ---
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

    let targetLaneLat = clamp(targetLatOffset, -maxSafeLat, maxSafeLat);
    let desiredSpeedMs = maxSpeedMs * tier.paceFactor * difficultyMult;

    if (this.aiState === 'patrol') {
      targetLaneLat = flankSign * maxSafeLat * 0.45;
      desiredSpeedMs = 26;
    } else if (this.aiState === 'disengagement') {
      targetLaneLat = flankSign * maxSafeLat * 0.5;
      desiredSpeedMs = 14;
    } else if (this.role === 'heavy') {
      // Heavy SUV drives aggressively into target's lane ahead or pins side-by-side
      if (alongDelta < -4) {
        targetLaneLat = clamp(targetLatOffset, -maxSafeLat * 0.85, maxSafeLat * 0.85);
        desiredSpeedMs = clamp(targetState.speed * 0.92, 22, maxSpeedMs * 0.96);
      } else {
        targetLaneLat = clamp(targetLatOffset, -maxSafeLat * 0.9, maxSafeLat * 0.9);
        desiredSpeedMs = maxSpeedMs * clamp(tier.paceFactor * difficultyMult * 1.04, 0.85, 1.05);
      }
    } else if (this.role === 'interceptor') {
      if (this.aiState === 'interception' || alongDelta < 12) {
        targetLaneLat = clamp(targetLatOffset + flankSign * 0.7, -maxSafeLat * 0.9, maxSafeLat * 0.9);
        desiredSpeedMs = Math.min(maxSpeedMs, Math.max(targetState.speed + 9, maxSpeedMs * 0.96));
      } else {
        targetLaneLat = clamp(targetLatOffset + flankSign * 2.6, -maxSafeLat * 0.88, maxSafeLat * 0.88);
        desiredSpeedMs = maxSpeedMs;
      }
    } else if (this.role === 'support') {
      // Flank alongside passenger window for clear line of fire without blocking own driver
      targetLaneLat = clamp(targetLatOffset - 3.2, -maxSafeLat * 0.88, maxSafeLat * 0.88);
      if (Math.abs(alongDelta) < 10) {
        desiredSpeedMs = clamp(targetState.speed + alongDelta * 1.2, 20, maxSpeedMs);
      } else {
        desiredSpeedMs = maxSpeedMs * clamp(tier.paceFactor * difficultyMult, 0.85, 1.02);
      }
    } else {
      // Primary 'chase' patrol: close rapidly and pressure rear/flank
      if (this.aiState === 'aggressive_engagement') {
        targetLaneLat = clamp(targetLatOffset + flankSign * (1.2 - tier.ramAggression * 0.8), -maxSafeLat * 0.88, maxSafeLat * 0.88);
        desiredSpeedMs = Math.min(maxSpeedMs, Math.max(targetState.speed + 6, 30));
      } else {
        targetLaneLat = clamp(targetLatOffset + flankSign * 1.4, -maxSafeLat * 0.85, maxSafeLat * 0.85);
        desiredSpeedMs = maxSpeedMs * clamp(tier.paceFactor * difficultyMult * 1.02, 0.85, 1.04);
      }
    }

    // Rubber-free physical speed boost limiter: never exceed own vehicle maxForwardSpeedMs!
    desiredSpeedMs = clamp(desiredSpeedMs, 10, maxSpeedMs);

    // Keep safely clear of track barriers
    const safeTargetLat = clamp(targetLaneLat, -maxSafeLat * 0.9, maxSafeLat * 0.9);
    this.activeLaneOffsetM += (safeTargetLat - this.activeLaneOffsetM) * Math.min(1, 3.8 * safeDt);
    if (Math.abs(policeLatOffset) > maxSafeLat * 0.9) {
      this.activeLaneOffsetM = -Math.sign(policeLatOffset) * 1.4;
    }

    const speedMs = Math.max(0, policeState.speed);
    const lookaheadM = clamp(10 + speedMs * 0.30, 10, 26);
    const aimPt = track.getPointAtDistance(policeDistAlong + lookaheadM);
    const targetX = aimPt.x + aimPt.nx * this.activeLaneOffsetM;
    const targetZ = aimPt.z + aimPt.nz * this.activeLaneOffsetM;

    const toTargetX = targetX - policeState.x;
    const toTargetZ = targetZ - policeState.z;
    const desiredYaw = Math.atan2(-toTargetX, -toTargetZ);
    const headingError = wrapAngle(desiredYaw - policeState.yaw);

    const linearSteer = clamp(-headingError * 3.8, -1, 1);
    const rawSteer = Math.sign(linearSteer) * Math.pow(Math.abs(linearSteer), 0.75);
    this.smoothedSteer += (rawSteer - this.smoothedSteer) * Math.min(1, 11.0 * safeDt);

    // Predictive corner safety so police take bends smoothly without wiping out every turn
    let maxCurvAhead = 0;
    const scanDist = clamp(24 + speedMs * 1.25, 24, 115);
    for (let s = 1; s <= 5; s++) {
      const pt = track.getPointAtDistance(policeDistAlong + (scanDist * s) / 5);
      const absC = Math.abs(pt.curvature);
      if (absC > maxCurvAhead) maxCurvAhead = absC;
    }
    const cornerLimit =
      maxCurvAhead > 0.0013
        ? Math.sqrt(9.6 / Math.max(0.0015, maxCurvAhead))
        : maxSpeedMs;

    const finalTargetSpeed = Math.min(desiredSpeedMs, cornerLimit);
    const speedDiff = finalTargetSpeed - policeState.localForwardSpeed;
    let throttle = 0;
    let brake = 0;
    if (speedDiff > 1.0) {
      throttle = clamp(speedDiff / 7.5, 0.36, 1.0);
    } else if (speedDiff > -1.0) {
      throttle = 0.28;
    } else {
      brake = clamp((-speedDiff - 0.5) / 8.0, 0.16, 0.94);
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
    const canEngageWeapon =
      tier.weaponsAuthorized &&
      !targetState.isDestroyed &&
      (this.aiState === 'pursuit' || this.aiState === 'interception' || this.aiState === 'aggressive_engagement') &&
      distToTarget < 64 &&
      distToTarget > 4.2 &&
      Math.abs(policeState.rollAngle) < 0.32;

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
        if (this.weaponStateTimer >= 0.28) {
          this.weaponState = 'aiming';
          this.weaponStateTimer = 0;
        }
        break;
      }
      case 'aiming': {
        if (this.weaponStateTimer >= 0.24) {
          this.weaponState = 'firing';
          this.weaponStateTimer = 0;
          fireShotNow = true;
          this.roundsLeftInBurst = Math.max(0, this.roundsLeftInBurst - 1);
        }
        break;
      }
      case 'firing': {
        if (this.weaponStateTimer >= 0.08) {
          this.weaponState = 'recoil';
          this.weaponStateTimer = 0;
        }
        break;
      }
      case 'recoil': {
        if (this.weaponStateTimer >= 0.14) {
          if (this.roundsLeftInBurst > 0) {
            this.weaponState = 'firing';
            this.weaponStateTimer = 0;
            fireShotNow = true;
            this.roundsLeftInBurst -= 1;
          } else {
            this.weaponState = 'returning';
            this.weaponStateTimer = 0;
            this.fireCooldown = tier.fireIntervalSec * (0.85 + Math.random() * 0.3);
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
