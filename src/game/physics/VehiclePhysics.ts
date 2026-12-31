import { DEFAULT_VEHICLE_CONFIG, type VehicleConfig } from '../config/vehicleConfig';
import type {
  CollisionInfo,
  SurfaceProperties,
  VehicleInput,
  VehiclePhysicsState,
  WheelState,
} from '../types';

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/**
 * Refined Magic-Formula-inspired lateral tire curve with smoother peak transition.
 * Prevents abrupt snap-oversteer when tapping digital mobile steering buttons.
 */
function tireLateralCurve(slipAngleRad: number, stiffness: number, peakShape = 1.28): number {
  const B = stiffness * 0.21;
  const C = peakShape;
  const x = B * slipAngleRad;
  return Math.sin(C * Math.atan(x));
}

function createInitialWheels(cfg: VehicleConfig): [WheelState, WheelState, WheelState, WheelState] {
  const lf = cfg.wheelbase * (1 - cfg.frontWeightBias);
  const lr = cfg.wheelbase * cfg.frontWeightBias;
  const halfTrack = cfg.trackWidth * 0.5;
  const frontStatic = cfg.mass * cfg.gravity * cfg.frontWeightBias * 0.5;
  const rearStatic = cfg.mass * cfg.gravity * (1 - cfg.frontWeightBias) * 0.5;

  return [
    {
      id: 'FL',
      isFront: true,
      isLeft: true,
      localX: -halfTrack,
      localZ: -lf,
      compression: 0,
      compressionVelocity: 0,
      loadFactor: 1,
      normalForce: frontStatic,
      steerAngle: 0,
      angularVelocity: 0,
      spinAngle: 0,
      slipRatio: 0,
      slipAngle: 0,
      grounded: true,
    },
    {
      id: 'FR',
      isFront: true,
      isLeft: false,
      localX: halfTrack,
      localZ: -lf,
      compression: 0,
      compressionVelocity: 0,
      loadFactor: 1,
      normalForce: frontStatic,
      steerAngle: 0,
      angularVelocity: 0,
      spinAngle: 0,
      slipRatio: 0,
      slipAngle: 0,
      grounded: true,
    },
    {
      id: 'RL',
      isFront: false,
      isLeft: true,
      localX: -halfTrack,
      localZ: lr,
      compression: 0,
      compressionVelocity: 0,
      loadFactor: 1,
      normalForce: rearStatic,
      steerAngle: 0,
      angularVelocity: 0,
      spinAngle: 0,
      slipRatio: 0,
      slipAngle: 0,
      grounded: true,
    },
    {
      id: 'RR',
      isFront: false,
      isLeft: false,
      localX: halfTrack,
      localZ: lr,
      compression: 0,
      compressionVelocity: 0,
      loadFactor: 1,
      normalForce: rearStatic,
      steerAngle: 0,
      angularVelocity: 0,
      spinAngle: 0,
      slipRatio: 0,
      slipAngle: 0,
      grounded: true,
    },
  ];
}

export class VehiclePhysics {
  public readonly config: VehicleConfig;
  public state: VehiclePhysicsState;

  // Brief shift-pop timer for realistic exhaust backfire effect on upshift
  public shiftPopTimer = 0;

  // Reusable scratch storage (zero per-substep heap allocations at 120 Hz)
  private readonly wheelLoadsScratch = new Float64Array(4);
  private readonly wheelStaticLoadsScratch = new Float64Array(4);
  private readonly collisionOutScratch: CollisionInfo = {
    hit: false,
    normalX: 0,
    normalZ: 0,
    penetration: 0,
    restitution: 0,
    friction: 0,
    source: 'none',
  };

  constructor(config: VehicleConfig = DEFAULT_VEHICLE_CONFIG) {
    this.config = config;
    this.state = this.createState(0, 0, 0);
  }

  private createState(x: number, z: number, yaw: number): VehiclePhysicsState {
    return {
      x,
      y: 0,
      z,
      yaw,
      yawRate: 0,
      vx: 0,
      vz: 0,
      localForwardSpeed: 0,
      localLateralSpeed: 0,
      speed: 0,
      speedKmh: 0,
      longAccel: 0,
      latAccel: 0,
      pitch: 0,
      pitchVel: 0,
      roll: 0,
      rollVel: 0,
      heave: 0,
      heaveVel: 0,
      weightTransferLong: 0,
      weightTransferLat: 0,
      gear: 1,
      rpm: this.config.idleRpm,
      maxRpm: this.config.redlineRpm,
      throttleActive: 0,
      brakeActive: 0,
      handbrakeActive: 0,
      reversing: false,
      steerInputSmoothed: 0,
      frontSteerAngle: 0,
      slipAngleFront: 0,
      slipAngleRear: 0,
      bodySlipAngleDeg: 0,
      frontGrip: 1,
      rearGrip: 1,
      isDrifting: false,
      driftIntensity: 0,
      wheels: createInitialWheels(this.config),
      lastCollisionForce: 0,
      lastImpactSpeed: 0,
      lastImpactSource: 'none',
      collisionCooldown: 0,
      collisionCount: 0,
      activeCollision: false,
      impactSeverity: 0,
      impactShake: 0,
      impactPosX: x,
      impactPosZ: z,
      impactNormalX: 0,
      impactNormalZ: 0,
      stabilityLossTimer: 0,
      rollAngle: 0,
      rolloverVel: 0,
      pitchFlipAngle: 0,
      pitchFlipVel: 0,
      isOverturned: false,
      overturnedTimer: 0,
      bounceY: 0,
      bounceVelY: 0,
      damage: 0,
      damageStage: 'intact',
      isDestroyed: false,
      explosionTriggered: false,
      rollCount: 0,
    };
  }

  public reset(x: number, z: number, yaw: number): void {
    this.state = this.createState(x, z, yaw);
    this.shiftPopTimer = 0;
  }

  /**
   * Rights an overturned vehicle cleanly in place while preserving route progress.
   */
  public recoverFromRollover(safeX?: number, safeZ?: number, safeYaw?: number): void {
    const s = this.state;
    if (safeX !== undefined) s.x = safeX;
    if (safeZ !== undefined) s.z = safeZ;
    if (safeYaw !== undefined) s.yaw = safeYaw;
    s.vx = 0;
    s.vz = 0;
    s.yawRate = 0;
    s.rollAngle = 0;
    s.rolloverVel = 0;
    s.pitchFlipAngle = 0;
    s.pitchFlipVel = 0;
    s.roll = 0;
    s.rollVel = 0;
    s.pitch = 0;
    s.pitchVel = 0;
    s.isOverturned = false;
    s.overturnedTimer = 0;
    s.stabilityLossTimer = 0;
    s.impactShake = 0;
    s.impactSeverity = 0;
    s.bounceY = 0;
    s.bounceVelY = 0;
    s.damage = 0;
    s.damageStage = 'intact';
    s.isDestroyed = false;
    s.explosionTriggered = false;
    s.rollCount = 0;
  }

  private refreshDamageStage(): void {
    const s = this.state;
    s.damageStage =
      s.damage >= 100
        ? 'destroyed'
        : s.damage >= 75
        ? 'critical'
        : s.damage >= 45
        ? 'severe'
        : s.damage >= 20
        ? 'moderate'
        : s.damage >= 5
        ? 'minor'
        : 'intact';
    if (s.damage >= 100 && !s.isDestroyed) {
      s.isDestroyed = true;
      s.explosionTriggered = true;
      s.bounceVelY = Math.max(s.bounceVelY, 2.6);
      s.impactShake = 1.0;
    }
  }

  /**
   * Computes consistent chassis roll inertia from track width and CG height.
   */
  private getRollInertia(): number {
    const cfg = this.config;
    return Math.max(
      420,
      cfg.mass * (cfg.trackWidth * cfg.trackWidth * 0.25 + cfg.cgHeight * cfg.cgHeight) * 0.56
    );
  }

  /**
   * Applies bidirectional rigid-body vehicle-to-vehicle impulse, contact-arm yaw torque,
   * suspension roll/pitch excitation, progressive damage, and physically gated rollover torque.
   * Minor/low-speed collisions keep vehicles upright and drivable.
   */
  public applyCombatImpact(
    impulseWorldX: number,
    impulseWorldZ: number,
    normalFromOtherX: number,
    normalFromOtherZ: number,
    contactX: number,
    contactZ: number,
    closingSpeed: number,
    otherMassKg: number,
    isHeavyRam = false
  ): void {
    const s = this.state;
    const cfg = this.config;
    const mass = Math.max(250, cfg.mass);
    const invMass = 1 / mass;

    s.vx += impulseWorldX * invMass;
    s.vz += impulseWorldZ * invMass;

    const sinY = Math.sin(s.yaw);
    const cosY = Math.cos(s.yaw);
    const fwdX = -sinY;
    const fwdZ = -cosY;
    const rightX = cosY;
    const rightZ = -sinY;

    const rightHit = rightX * normalFromOtherX + rightZ * normalFromOtherZ;
    const fwdHit = fwdX * normalFromOtherX + fwdZ * normalFromOtherZ;

    // Impulse decomposition in vehicle local frame (frontal / rear / lateral)
    const impLat = impulseWorldX * rightX + impulseWorldZ * rightZ;
    const impLong = impulseWorldX * fwdX + impulseWorldZ * fwdZ;

    // True contact-arm torque: tau_y = -(r x J)_y around world +Y (matching yaw convention: fwd = (-sin, -cos))
    const armX = contactX - s.x;
    const armZ = contactZ - s.z;
    const rawTorqueY = armZ * impulseWorldX - armX * impulseWorldZ;
    const yawInertia = Math.max(450, cfg.yawInertia);
    const yawSpinKick = clamp((rawTorqueY / yawInertia) * 0.85, -2.4, 2.4);
    s.yawRate = clamp(s.yawRate + yawSpinKick, -3.2, 3.2);

    const massRatio = clamp(otherMassKg / mass, 0.35, 2.2);
    const severity = clamp(closingSpeed / 26, 0, 1);

    // Suspension pitch & roll respond smoothly to actual impact impulse direction
    const rollInertia = this.getRollInertia();
    const rollImpulseSuspension = clamp((impLat * cfg.cgHeight) / (rollInertia * 1.45), -1.35, 1.35);
    const pitchImpulseSuspension = clamp((impLong * cfg.cgHeight) / (yawInertia * 1.25), -0.95, 0.95);
    s.rollVel = clamp(s.rollVel + rollImpulseSuspension, -2.6, 2.6);
    s.pitchVel = clamp(s.pitchVel + pitchImpulseSuspension, -2.0, 2.0);

    s.activeCollision = true;
    s.impactPosX = contactX;
    s.impactPosZ = contactZ;
    s.impactNormalX = normalFromOtherX;
    s.impactNormalZ = normalFromOtherZ;
    s.impactSeverity = Math.max(s.impactSeverity, severity);
    s.impactShake = Math.max(s.impactShake, clamp(severity * 0.82, 0.06, 0.95));
    s.lastImpactSpeed = Math.max(s.lastImpactSpeed, closingSpeed);
    s.lastCollisionForce = Math.hypot(impulseWorldX, impulseWorldZ) * 0.05;
    s.lastImpactSource = 'obstacle';
    if (s.collisionCooldown <= 0 && closingSpeed > 2.2) {
      s.collisionCount += 1;
      s.collisionCooldown = 0.32;
    }

    // Only meaningful high-speed impacts cause temporary stability loss
    if (closingSpeed > 9.0) {
      s.stabilityLossTimer = Math.max(
        s.stabilityLossTimer,
        clamp(((closingSpeed - 8.0) / 22) * 0.58 * massRatio, 0.10, 0.62)
      );
    }

    // Progressive chassis damage: minor bumps stay light so cars remain mobile
    if (closingSpeed > 3.8) {
      const dmgNorm = clamp((closingSpeed - 3.5) / 24, 0, 1);
      const dmg = Math.pow(dmgNorm, 1.35) * 28 * massRatio * (isHeavyRam ? 1.25 : 1.0);
      s.damage = clamp(s.damage + dmg, 0, 100);
      this.refreshDamageStage();
    } else if (closingSpeed > 2.0) {
      s.damage = clamp(s.damage + 0.6 * massRatio, 0, 100);
      this.refreshDamageStage();
    }

    // Physically gated rollover torque using Static Stability Factor (SSF = trackWidth / (2 * cgHeight))
    // Low sports cars resist rolling strongly; tall SUVs/trucks & severe high-speed lateral slams can roll!
    const lateralMag = Math.abs(rightHit);
    const ssf = clamp(cfg.trackWidth / Math.max(0.6, 2 * cfg.cgHeight), 0.72, 2.2);
    const rollThresholdSpeed = (14.5 + ssf * 4.8) / Math.max(0.65, Math.min(1.55, massRatio));
    const lateralImpactSpeed = closingSpeed * (0.28 + 0.92 * lateralMag);
    const angularMomentumFactor = Math.abs(impLat * cfg.cgHeight) / rollInertia;

    if (
      (lateralImpactSpeed > rollThresholdSpeed && closingSpeed > 13.5 && lateralMag > 0.40) ||
      (angularMomentumFactor > 2.4 && lateralMag > 0.35 && closingSpeed > 12.0)
    ) {
      const rollSign = impLat !== 0 ? Math.sign(impLat) : rightHit >= 0 ? 1 : -1;
      const excess = Math.max(0, (lateralImpactSpeed - rollThresholdSpeed) / 9.5);
      const physicalRollKick = clamp(
        (angularMomentumFactor * 1.15 + excess * 2.4) * (isHeavyRam ? 1.12 : 1.0),
        2.6,
        9.4
      );
      s.rolloverVel += rollSign * physicalRollKick;
      s.pitchFlipVel += fwdHit * clamp(excess * 0.9, -1.6, 1.6);
      s.bounceVelY = Math.max(s.bounceVelY, clamp(0.85 + excess * 1.45, 0.5, 3.2));
    } else if (closingSpeed > 14.0 && lateralMag > 0.55 && Math.abs(s.rolloverVel) > 0.2) {
      // Only reinforce an existing tip if already severely destabilized
      const rollSign = impLat !== 0 ? Math.sign(impLat) : rightHit >= 0 ? 1 : -1;
      s.rolloverVel += rollSign * clamp(severity * 1.2 * massRatio, 0.2, 1.0);
    }
  }

  /**
   * Applies progressive non-instant firearm projectile damage (bullets spark, shake chassis mildly,
   * and accumulate cumulative damage without 1-shot kills).
   */
  public applyProjectileDamage(damageAmount: number, hitX: number, hitZ: number): void {
    const s = this.state;
    if (s.isDestroyed) return;
    s.damage = clamp(s.damage + Math.max(0.5, damageAmount), 0, 100);
    s.impactPosX = hitX;
    s.impactPosZ = hitZ;
    s.impactShake = Math.max(s.impactShake, 0.22);
    s.impactSeverity = Math.max(s.impactSeverity, 0.25);
    this.refreshDamageStage();
  }

  private evaluateTorqueCurve(rpm: number): number {
    const cfg = this.config;
    const norm = clamp((rpm - cfg.idleRpm) / (cfg.redlineRpm - cfg.idleRpm), 0, 1);
    if (norm < 0.52) {
      return lerp(0.68, 1.0, Math.sin((norm / 0.52) * (Math.PI * 0.5)));
    }
    const fall = (norm - 0.52) / 0.48;
    return lerp(1.0, 0.76, fall * fall);
  }

  public step(
    dt: number,
    input: VehicleInput,
    surface: SurfaceProperties,
    resolveCollision?: (
      x: number,
      z: number,
      yaw: number,
      halfWidth: number,
      halfLength: number,
      out?: CollisionInfo
    ) => CollisionInfo | null
  ): void {
    const s = this.state;
    const cfg = this.config;

    const throttle = clamp(input.throttle, 0, 1);
    const brake = clamp(input.brake, 0, 1);
    const handbrake = clamp(input.handbrake, 0, 1);
    const rawSteer = clamp(input.steer, -1, 1);

    s.throttleActive = throttle;
    s.brakeActive = brake;
    s.handbrakeActive = handbrake;
    s.collisionCooldown = Math.max(0, s.collisionCooldown - dt);
    s.stabilityLossTimer = Math.max(0, s.stabilityLossTimer - dt);
    s.impactShake = Math.max(0, s.impactShake - dt * 2.8);
    s.impactSeverity = Math.max(0, s.impactSeverity - dt * 4.5);
    this.shiftPopTimer = Math.max(0, this.shiftPopTimer - dt);
    s.activeCollision = false;

    const sinY = Math.sin(s.yaw);
    const cosY = Math.cos(s.yaw);
    const fwdX = -sinY;
    const fwdZ = -cosY;
    const rightX = cosY;
    const rightZ = -sinY;

    const vLong = s.vx * fwdX + s.vz * fwdZ;
    const vLat = s.vx * rightX + s.vz * rightZ;
    const absVLong = Math.abs(vLong);
    const speed = Math.hypot(s.vx, s.vz);

    s.localForwardSpeed = vLong;
    s.localLateralSpeed = vLat;
    s.speed = speed;

    // 1. Progressive steering input smoothing & speed-dependent angle
    const targetSteerUnit = -rawSteer;
    const isTurningIn = Math.abs(targetSteerUnit) > Math.abs(s.steerInputSmoothed);
    const isCountering =
      Math.sign(targetSteerUnit) !== 0 &&
      Math.sign(targetSteerUnit) !== Math.sign(s.steerInputSmoothed);

    // Faster turn-back when centering or countersteering for crisp mobile control
    const steerRate = isCountering
      ? cfg.steerReturnRate * 1.18
      : isTurningIn
      ? cfg.steerInputRate * lerp(0.85, 1.0, Math.abs(s.steerInputSmoothed))
      : cfg.steerReturnRate;

    const steerDelta = targetSteerUnit - s.steerInputSmoothed;
    const maxSteerStep = steerRate * dt;
    if (Math.abs(steerDelta) <= maxSteerStep) {
      s.steerInputSmoothed = targetSteerUnit;
    } else {
      s.steerInputSmoothed += Math.sign(steerDelta) * maxSteerStep;
    }

    // Apply progressive exponent curve so brief touch taps produce smooth gentle corrections
    const shapedSteer =
      Math.sign(s.steerInputSmoothed) *
      Math.pow(Math.abs(s.steerInputSmoothed), cfg.steerResponseExponent);

    // Smoother, stronger high-speed attenuation for rock-solid highway control
    const speedRatio = clamp(speed / cfg.steerFalloffSpeedMs, 0, 1);
    const curvedFalloff = Math.pow(speedRatio, 0.72);
    const maxSteerAngle = lerp(
      cfg.maxSteerAngleLowSpeedRad,
      cfg.maxSteerAngleHighSpeedRad,
      curvedFalloff
    );
    s.frontSteerAngle = shapedSteer * maxSteerAngle;

    // 2. Reverse / Forward gear & engine RPM logic
    const isStoppedOrSlow = vLong < 1.2;
    if (brake > 0.1 && throttle < 0.1 && isStoppedOrSlow && handbrake < 0.5) {
      s.reversing = true;
    } else if (throttle > 0.1 && vLong > -1.0) {
      s.reversing = false;
    }

    const wheelSpeed = Math.max(0, vLong);
    if (s.reversing && vLong <= 0.4) {
      s.gear = -1;
      const revRpm =
        cfg.idleRpm +
        (Math.abs(vLong) / cfg.maxReverseSpeedMs) * (cfg.redlineRpm * 0.72 - cfg.idleRpm);
      s.rpm = lerp(
        s.rpm,
        clamp(revRpm + brake * 900, cfg.idleRpm, cfg.redlineRpm),
        Math.min(1, dt * 10)
      );
    } else {
      if (s.gear < 1) s.gear = 1;
      const wheelAngular = wheelSpeed / cfg.wheelRadius;
      const currentRatio = cfg.gearRatios[s.gear - 1] * cfg.finalDrive;
      const coupledRpm = (wheelAngular * currentRatio * 60) / (2 * Math.PI);

      const slipFlare = s.gear === 1 && wheelSpeed < 10 ? throttle * 1550 : 0;
      const targetRpm = Math.max(
        cfg.idleRpm + throttle * 650,
        Math.min(cfg.redlineRpm, coupledRpm + slipFlare)
      );
      s.rpm = lerp(s.rpm, targetRpm, Math.min(1, dt * 14));

      if (
        s.gear < cfg.gearRatios.length &&
        s.rpm >= cfg.shiftUpRpm &&
        throttle > 0.2 &&
        !s.isDrifting
      ) {
        s.gear += 1;
        this.shiftPopTimer = 0.16; // triggers brief exhaust backfire flash
      } else if (s.gear > 1 && coupledRpm < cfg.shiftDownRpm) {
        s.gear -= 1;
      } else if (wheelSpeed < 2.2) {
        s.gear = 1;
      }
    }

    // 3. Longitudinal forces
    let Fx = 0;
    const totalWeight = cfg.mass * cfg.gravity;
    const downforce = cfg.aeroDownforceCoeff * speed * speed;
    const totalNormalLoad = totalWeight + downforce;

    // Uprightness uses cosine so a vehicle that completes a 360° roll and lands on its wheels can drive!
    const uprightnessNow = Math.cos(s.rollAngle);
    const isAirborne = s.bounceY > 0.14;
    const driveAllowed = !s.isOverturned && !s.isDestroyed && uprightnessNow > 0.62 && !isAirborne;
    if (s.isDestroyed || s.isOverturned || uprightnessNow <= 0.62) {
      // Scraping friction while tipping or resting on side/roof (only when touching road)
      if (s.bounceY < 0.08 && speed > 0.2) {
        Fx -= Math.sign(vLong || 1) * totalWeight * 0.42;
      }
    } else if (isAirborne) {
      // Mid-air: preserve linear momentum (no phantom tire drive/brake force)
      Fx = 0;
    } else if (s.reversing && vLong <= 0.5 && handbrake < 0.5) {
      if (brake > 0.01) {
        const revFactor = clamp(1 - Math.abs(vLong) / cfg.maxReverseSpeedMs, 0, 1);
        Fx -= brake * cfg.reverseDriveForce * (0.35 + 0.65 * revFactor);
      }
      if (throttle > 0.01) {
        Fx += throttle * cfg.brakeForceMax * 0.85;
      }
    } else {
      if (throttle > 0.01 && handbrake < 0.88) {
        const gearRatio = cfg.gearRatios[Math.max(0, s.gear - 1)];
        const torque = cfg.peakTorqueNm * this.evaluateTorqueCurve(s.rpm);
        const speedLimiter = clamp((cfg.maxForwardSpeedMs - vLong) / 4.5, 0, 1);
        let driveForce =
          (torque * gearRatio * cfg.finalDrive * cfg.drivetrainEfficiency) / cfg.wheelRadius;
        const maxTractionForce = totalNormalLoad * surface.gripMultiplier * 0.82;
        driveForce = Math.min(driveForce, maxTractionForce * 1.12) * throttle * speedLimiter;
        if (handbrake > 0.1) {
          driveForce *= 1 - handbrake * 0.45;
        }
        Fx += driveForce;
      }

      if (brake > 0.01) {
        if (vLong > 0.25) {
          Fx -= brake * cfg.brakeForceMax;
        } else if (vLong < -0.25) {
          Fx += brake * cfg.brakeForceMax;
        }
      }
    }

    if (driveAllowed && handbrake > 0.01 && speed > 0.2) {
      Fx -= Math.sign(vLong || 1) * handbrake * cfg.handbrakeDragForce;
    }

    const dragForce = cfg.aeroDragCoeff * vLong * absVLong;
    const rollRes = !isAirborne
      ? cfg.rollingResistanceCoeff *
        totalNormalLoad *
        surface.rollingResistanceMultiplier *
        Math.sign(vLong) *
        clamp(absVLong / 0.8, 0, 1)
      : 0;
    const engineBrake =
      driveAllowed && throttle < 0.05 && brake < 0.05 && handbrake < 0.05
        ? Math.sign(vLong) * cfg.engineBrakingForce * clamp(absVLong / 5, 0, 1)
        : 0;

    Fx -= dragForce + rollRes + engineBrake;

    if (!isAirborne && throttle < 0.02 && brake < 0.02 && speed < 0.16 && Math.abs(s.yawRate) < 0.05) {
      s.vx = 0;
      s.vz = 0;
      s.yawRate = 0;
      Fx = 0;
    }

    // 4. Weight transfer & per-wheel normal load
    const lf = cfg.wheelbase * (1 - cfg.frontWeightBias);
    const lr = cfg.wheelbase * cfg.frontWeightBias;

    const estLongAccel = clamp(Fx / cfg.mass, -16, 16);
    s.longAccel = lerp(s.longAccel, estLongAccel, Math.min(1, dt * 12));

    const longTransferForce = (cfg.mass * s.longAccel * cfg.cgHeight) / cfg.wheelbase;
    const frontAxleLoad = clamp(
      totalNormalLoad * cfg.frontWeightBias - longTransferForce,
      totalNormalLoad * 0.28,
      totalNormalLoad * 0.74
    );
    const rearAxleLoad = totalNormalLoad - frontAxleLoad;

    const latTransferForce = (cfg.mass * s.latAccel * cfg.cgHeight) / cfg.trackWidth;
    s.weightTransferLong = clamp(longTransferForce / (totalNormalLoad * 0.28), -1, 1);
    s.weightTransferLat = clamp(latTransferForce / (totalNormalLoad * 0.28), -1, 1);

    const halfFront = frontAxleLoad * 0.5;
    const halfRear = rearAxleLoad * 0.5;
    const latShiftF = latTransferForce * 0.5;
    const latShiftR = latTransferForce * 0.5;

    const flLoad = Math.max(totalNormalLoad * 0.10, halfFront - latShiftF);
    const frLoad = Math.max(totalNormalLoad * 0.10, halfFront + latShiftF);
    const rlLoad = Math.max(totalNormalLoad * 0.10, halfRear - latShiftR);
    const rrLoad = Math.max(totalNormalLoad * 0.10, halfRear + latShiftR);

    // 5. Tire lateral forces, predictable oversteer, countersteer & drift stability
    const safeVLong = Math.max(2.2, absVLong);
    const vLatFront = vLat - lf * s.yawRate;
    const vLatRear = vLat + lr * s.yawRate;

    const slipFront =
      Math.atan2(vLatFront, safeVLong) + s.frontSteerAngle * (vLong >= -0.1 ? 1 : -1);
    const slipRear = Math.atan2(vLatRear, safeVLong);

    s.slipAngleFront = slipFront;
    s.slipAngleRear = slipRear;

    // Power oversteer only engages meaningfully under heavy throttle + real steering angle
    const steerMagNorm = clamp(Math.abs(s.steerInputSmoothed), 0, 1);
    const throttleOversteer =
      throttle > 0.78 && steerMagNorm > 0.35 && vLong > 12
        ? cfg.rearPowerOversteerFactor * ((throttle - 0.78) / 0.22) * steerMagNorm
        : 0;

    // Straight-line threshold braking keeps rear planted rather than darting sideways
    const brakingStability = brake > 0.3 && vLong > 10 ? 0.08 * brake : 0;

    // Brief post-impact stability loss lowers grip realistically before recovering
    const instabilityFactor = s.stabilityLossTimer > 0 ? clamp(s.stabilityLossTimer / 0.55, 0, 1) * 0.34 : 0;
    const muBase = cfg.tirePeakMu * surface.gripMultiplier * (1 - instabilityFactor);
    const frontMu = muBase * clamp(0.98 - brakingStability * 0.35, 0.72, 1.04);
    const rearMu =
      muBase *
      clamp(
        lerp(1.06 + brakingStability * 0.5, cfg.handbrakeRearGripFactor, handbrake) -
          throttleOversteer - instabilityFactor * 0.4,
        0.26,
        1.12
      );

    const fyFrontMax = frontAxleLoad * frontMu;
    const fyRearMax = rearAxleLoad * rearMu;

    const fyFrontDynamic =
      -tireLateralCurve(slipFront, cfg.frontCorneringStiffness, 1.28) * fyFrontMax;
    const fyRearDynamic =
      -tireLateralCurve(slipRear, cfg.rearCorneringStiffness, handbrake > 0.2 ? 1.15 : 1.30) *
      fyRearMax;

    const cosSteer = Math.cos(s.frontSteerAngle);
    const tauDynamic = -fyFrontDynamic * cosSteer * lf + fyRearDynamic * lr;
    const fyDynamic = fyFrontDynamic * cosSteer + fyRearDynamic;

    const dynamicBlend = clamp((speed - 1.5) / 6.0, 0, 1);
    const targetLowSpeedYaw =
      absVLong > 0.12 ? (vLong / cfg.wheelbase) * Math.tan(s.frontSteerAngle) : 0;

    const bodySlipRad = speed > 2.5 ? Math.atan2(vLat, Math.max(2.2, absVLong)) : 0;
    s.bodySlipAngleDeg = (bodySlipRad * 180) / Math.PI;

    const isHandbrakeSlide =
      handbrake > 0.2 && speed > 5.5 && (Math.abs(vLat) > 1.0 || Math.abs(s.frontSteerAngle) > 0.03);
    const isPowerSlide = speed > 10 && Math.abs(s.bodySlipAngleDeg) > 10.5;
    s.isDrifting = isHandbrakeSlide || isPowerSlide;
    s.driftIntensity = s.isDrifting
      ? clamp((Math.abs(s.bodySlipAngleDeg) - 4.5) / 26 + handbrake * 0.35, 0, 1)
      : clamp(Math.max(0, Math.abs(s.bodySlipAngleDeg) - 7.5) / 22, 0, 0.3);

    // Scale tire lateral forces by wheel-ground contact so airborne/flipped cars preserve momentum
    const wheelGroundScale = isAirborne ? 0 : uprightnessNow <= 0.45 ? 0.1 : clamp((uprightnessNow - 0.45) / 0.4, 0.2, 1);
    const effectiveFy = fyDynamic * dynamicBlend * wheelGroundScale;
    const driftKick =
      !isAirborne && uprightnessNow > 0.6 && handbrake > 0.2 && speed > 6 && vLong > 2
        ? s.frontSteerAngle * cfg.driftYawAssist * totalNormalLoad * handbrake * 0.9
        : 0;

    // Self-aligning caster torque + countersteer stabilization:
    // Resists extreme uncontrolled spinouts while preserving natural drift arcs
    const slipSign = Math.sign(bodySlipRad);
    const isPlayerCountersteering =
      Math.abs(s.bodySlipAngleDeg) > 6 &&
      Math.sign(s.frontSteerAngle) !== 0 &&
      Math.sign(s.frontSteerAngle) === slipSign; // turning wheel into the slide

    const selfAlignTorque =
      !isAirborne && vLong > 4
        ? -bodySlipRad * cfg.selfAligningStrength * cfg.yawInertia * (handbrake > 0.3 ? 0.15 : 1.0) * wheelGroundScale
        : 0;

    const counterTorque = !isAirborne && isPlayerCountersteering
      ? -s.yawRate * cfg.countersteerAssist * cfg.yawInertia * clamp(Math.abs(s.bodySlipAngleDeg) / 20, 0.3, 1.0) * wheelGroundScale
      : 0;

    const lateralKill = (1 - dynamicBlend) * (-vLat * cfg.mass * 9.0) * wheelGroundScale;
    const Fy = effectiveFy + lateralKill;

    const axWorld = (Fx * fwdX + Fy * rightX) / cfg.mass;
    const azWorld = (Fx * fwdZ + Fy * rightZ) / cfg.mass;

    s.vx += axWorld * dt;
    s.vz += azWorld * dt;

    const newVLong = s.vx * fwdX + s.vz * fwdZ;
    if (newVLong > cfg.maxForwardSpeedMs) {
      const excess = newVLong - cfg.maxForwardSpeedMs;
      s.vx -= excess * fwdX;
      s.vz -= excess * fwdZ;
    } else if (newVLong < -cfg.maxReverseSpeedMs) {
      const excess = -cfg.maxReverseSpeedMs - newVLong;
      s.vx += excess * fwdX;
      s.vz += excess * fwdZ;
    }

    if (!s.reversing && brake > 0.2 && vLong >= 0 && newVLong < 0 && throttle < 0.05) {
      s.vx -= newVLong * fwdX;
      s.vz -= newVLong * fwdZ;
    }

    const yawDamping = isAirborne
      ? 0.28
      : lerp(
          cfg.angularDampingBase,
          cfg.angularDampingDrift,
          s.isDrifting ? 0.65 : clamp(handbrake * 0.85, 0, 1)
        );
    const dynamicYawAccel =
      (tauDynamic * wheelGroundScale + driftKick + selfAlignTorque + counterTorque) / cfg.yawInertia -
      s.yawRate * yawDamping;
    const dynamicYawRateNext = s.yawRate + dynamicYawAccel * dt;
    const blendedYawRate = isAirborne
      ? dynamicYawRateNext
      : lerp(targetLowSpeedYaw, dynamicYawRateNext, dynamicBlend);

    // Prevent excessive spin rates while keeping drifts lively
    s.yawRate = clamp(blendedYawRate, -2.6, 2.6);
    if (!isAirborne && speed < 0.15 && Math.abs(s.yawRate) < 0.1) {
      s.yawRate = 0;
    }

    const rawLatAccel = clamp(effectiveFy / cfg.mass, -18, 18);
    s.latAccel = lerp(s.latAccel, rawLatAccel, Math.min(1, dt * 10));

    s.x += s.vx * dt;
    s.z += s.vz * dt;
    s.yaw += s.yawRate * dt;

    // 6. Collision detection, momentum response, stability loss & physically grounded rollover
    if (resolveCollision) {
      const hit = resolveCollision(
        s.x,
        s.z,
        s.yaw,
        cfg.colliderHalfWidth,
        cfg.colliderHalfLength,
        this.collisionOutScratch
      );
      if (hit && hit.hit) {
        s.x += hit.normalX * hit.penetration;
        s.z += hit.normalZ * hit.penetration;

        const vDotN = s.vx * hit.normalX + s.vz * hit.normalZ;
        if (vDotN < 0) {
          const impactSpeed = -vDotN;
          const restitution = impactSpeed > 18 ? 0.24 : impactSpeed > 5 ? hit.restitution : 0.08;

          s.vx -= (1 + restitution) * vDotN * hit.normalX;
          s.vz -= (1 + restitution) * vDotN * hit.normalZ;

          const tanX = -hit.normalZ;
          const tanZ = hit.normalX;
          const vDotT = s.vx * tanX + s.vz * tanZ;
          const scrapeFactor = clamp(
            1 - hit.friction * Math.min(1, impactSpeed * 0.055 + 0.08),
            0.66,
            0.985
          );
          s.vx = s.vx - vDotT * (1 - scrapeFactor) * tanX;
          s.vz = s.vz - vDotT * (1 - scrapeFactor) * tanZ;

          const fwdHit = fwdX * hit.normalX + fwdZ * hit.normalZ;
          const rightHit = rightX * hit.normalX + rightZ * hit.normalZ;
          const isFrontalHit = Math.abs(fwdHit) > 0.65;
          const severity = clamp(impactSpeed / 28, 0, 1);

          // Store world contact coordinates for directional spark/debris particles
          s.impactPosX = s.x - hit.normalX * cfg.colliderHalfWidth * 0.92;
          s.impactPosZ = s.z - hit.normalZ * cfg.colliderHalfWidth * 0.92;
          s.impactNormalX = hit.normalX;
          s.impactNormalZ = hit.normalZ;

          if (impactSpeed > 1.5) {
            // Frontal/rear impacts compress pitch; lateral scrapes nudge yaw smoothly without sudden flips
            const deflectTorque = -rightHit * Math.sign(vLong || 1) * clamp(impactSpeed * 0.055, 0, 1.15);
            s.yawRate = clamp(s.yawRate * (isFrontalHit ? 0.55 : 0.62) + deflectTorque, -2.4, 2.4);
            s.pitchVel += fwdHit * clamp(impactSpeed * (isFrontalHit ? 0.052 : 0.03), -0.65, 0.65);
            s.rollVel += rightHit * clamp(impactSpeed * 0.068, -0.82, 0.82);
            s.impactShake = Math.max(s.impactShake, clamp(severity * 0.95, 0.06, 0.95));
            s.impactSeverity = Math.max(s.impactSeverity, severity);

            // Progressive damage accumulation (minor brushes stay light; severe crashes stack realistically)
            if (s.collisionCooldown <= 0 || impactSpeed > 12) {
              const dmgAdd =
                impactSpeed > 34
                  ? 85
                  : impactSpeed > 4.2
                  ? Math.pow(clamp((impactSpeed - 4.0) / 26, 0, 1), 1.3) * 34 + (hit.source === 'obstacle' ? 5 : 0)
                  : severity * 2.5;
              s.damage = clamp(s.damage + dmgAdd, 0, 100);
              this.refreshDamageStage();
            }

            // Temporary post-impact instability only on substantial hits
            if (impactSpeed > 8.5) {
              s.stabilityLossTimer = Math.max(
                s.stabilityLossTimer,
                clamp(((impactSpeed - 7.5) / 24) * 0.62, 0.12, 0.62)
              );
            }

            // Physically grounded barrier/obstacle rollover check using vehicle Static Stability Factor
            // Minor/moderate wall brushes keep wheels planted on asphalt!
            const lateralComponent = Math.abs(rightHit);
            const ssf = clamp(cfg.trackWidth / Math.max(0.6, 2 * cfg.cgHeight), 0.72, 2.2);
            const barrierTipThreshold = 16.5 + ssf * 5.0;
            const effectiveRollSpeed = impactSpeed * (0.32 + 0.88 * lateralComponent);
            if (
              (effectiveRollSpeed > barrierTipThreshold && lateralComponent > 0.42 && impactSpeed > 16.0) ||
              (hit.source === 'obstacle' && impactSpeed > 26.0 && lateralComponent > 0.30)
            ) {
              const rollSign = rightHit >= 0 ? 1 : -1;
              const excess = (effectiveRollSpeed - barrierTipThreshold) / 10.5;
              const rollImpulse = clamp(2.8 + excess * 4.4, 2.2, 8.6);
              s.rolloverVel += rollSign * rollImpulse;
              s.pitchFlipVel += fwdHit * clamp(excess * 1.1, -1.6, 1.6);
              s.bounceVelY = Math.max(s.bounceVelY, clamp(0.9 + excess * 1.5, 0.4, 3.0));
            }
          }

          s.lastCollisionForce = impactSpeed * cfg.mass * 0.08;
          s.lastImpactSpeed = impactSpeed;
          s.lastImpactSource = hit.source === 'obstacle' ? 'obstacle' : 'barrier';
          s.activeCollision = true;
          if (s.collisionCooldown <= 0 && impactSpeed > 1.8) {
            s.collisionCount += 1;
            s.collisionCooldown = 0.35;
          }
        }
      }
    }

    // 6b. Gravity, airborne motion & ground-contact rebound (uses real cfg.gravity = 9.81 m/s²)
    if (s.bounceY > 0 || s.bounceVelY > 0) {
      s.bounceVelY -= cfg.gravity * dt;
      s.bounceY += s.bounceVelY * dt;
      if (s.bounceY <= 0) {
        const impactVel = Math.abs(s.bounceVelY);
        s.bounceY = 0;
        const landedUpright = Math.cos(s.rollAngle) > 0.65;
        if (impactVel > 1.2) {
          const hitStr = clamp(impactVel / 9.0, 0.10, 0.9);
          // Compress suspension smoothly on landing instead of snapping
          if (landedUpright) {
            s.heaveVel -= clamp(impactVel * 0.42, 0.1, 1.8);
            s.pitchVel += clamp((Math.random() - 0.5) * 0.08, -0.1, 0.1) + s.pitchFlipVel * 0.18;
            s.rollVel += clamp(s.rolloverVel * 0.18, -0.9, 0.9);
            s.bounceVelY = impactVel > 3.2 ? impactVel * 0.18 : 0;
          } else {
            s.impactShake = Math.max(s.impactShake, hitStr * 0.52);
            s.impactSeverity = Math.max(s.impactSeverity, hitStr * 0.62);
            s.lastImpactSpeed = Math.max(s.lastImpactSpeed, impactVel * 1.8);
            s.lastImpactSource = 'roof_scrape';
            s.activeCollision = true;
            s.impactPosX = s.x;
            s.impactPosZ = s.z;
            s.bounceVelY = impactVel > 2.0 ? impactVel * 0.24 : 0;
            if (hitStr > 0.40 && !s.isDestroyed) {
              s.damage = clamp(s.damage + hitStr * 6.5, 0, 100);
              this.refreshDamageStage();
            }
          }
        } else {
          s.bounceVelY = 0;
        }
      }
    }

    if (Math.abs(s.rollAngle) > 0.001 || Math.abs(s.rolloverVel) > 0.001) {
      const prevTurns = Math.floor(Math.abs(s.rollAngle) / Math.PI);
      const isGroundContact = s.bounceY < 0.06;
      const modAngle = ((s.rollAngle + Math.PI) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2) - Math.PI;
      const absMod = Math.abs(modAngle);
      const signMod = modAngle >= 0 ? 1 : -1;

      // Gravity torque acts primarily through ground contact; airborne vehicles preserve angular momentum!
      let rollGravityAccel = 0;
      if (isGroundContact) {
        if (absMod < 0.86) {
          // Upright stability basin (wider so cars naturally settle back onto wheels)
          rollGravityAccel = -signMod * Math.sin(absMod) * 14.5;
        } else if (absMod < Math.PI - 0.62) {
          // Mid-roll tip over side shoulder
          rollGravityAccel = signMod * Math.sin(absMod) * 11.2;
        } else {
          // Inverted roof rest basin
          const fromRoof = modAngle > 0 ? Math.PI - modAngle : -Math.PI - modAngle;
          rollGravityAccel = fromRoof * 10.5;
        }
      }

      const rollDamp = isGroundContact ? 1.65 : 0.14;
      s.rolloverVel += (rollGravityAccel - s.rolloverVel * rollDamp) * dt;
      if (isGroundContact && Math.abs(s.rolloverVel) < 2.2) {
        s.rolloverVel *= 1 - Math.min(1, dt * 1.9);
      }
      s.rollAngle += s.rolloverVel * dt;

      // Ground contact slams emit sparks and dissipate rotational energy realistically
      const nextTurns = Math.floor(Math.abs(s.rollAngle) / Math.PI);
      if (nextTurns > prevTurns && Math.abs(s.rolloverVel) > 1.3) {
        s.rollCount = nextTurns;
        const slam = clamp(Math.abs(s.rolloverVel) / 10, 0.2, 0.82);
        s.impactShake = Math.max(s.impactShake, slam * 0.44);
        s.impactSeverity = Math.max(s.impactSeverity, slam * 0.50);
        s.lastImpactSpeed = Math.abs(s.rolloverVel) * 2.1;
        s.lastImpactSource = 'roof_scrape';
        s.activeCollision = true;
        s.impactPosX = s.x;
        s.impactPosZ = s.z;
        s.bounceVelY = Math.max(s.bounceVelY, slam * 1.35);
        s.rolloverVel *= 0.68;
        s.vx *= 0.86;
        s.vz *= 0.86;
      }

      // Settle smoothly onto nearest flat rest angle (upright 2πk or roof π + 2πk) once energy is spent
      const settleDist = absMod < 0.30 ? absMod : Math.abs(Math.PI - absMod);
      if (isGroundContact && settleDist < 0.035 && Math.abs(s.rolloverVel) < 0.16) {
        s.rollAngle = Math.round(s.rollAngle / Math.PI) * Math.PI;
        s.rolloverVel = 0;
      }
    }

    // Damped pitch tumble spring back toward neutral when grounded; preserve angular momentum airborne
    if (Math.abs(s.pitchFlipAngle) > 0.001 || Math.abs(s.pitchFlipVel) > 0.001) {
      const pitchGrounded = s.bounceY < 0.08;
      if (pitchGrounded) {
        s.pitchFlipVel += (-s.pitchFlipAngle * 14.0 - s.pitchFlipVel * 4.2) * dt;
      } else {
        s.pitchFlipVel *= 1 - Math.min(1, dt * 0.22);
      }
      s.pitchFlipAngle = clamp(s.pitchFlipAngle + s.pitchFlipVel * dt, -0.58, 0.58);
      if (pitchGrounded && Math.abs(s.pitchFlipAngle) < 0.004 && Math.abs(s.pitchFlipVel) < 0.02) {
        s.pitchFlipAngle = 0;
        s.pitchFlipVel = 0;
      }
    }

    // Upright recovery rule: a vehicle that lands on its wheels recovers and keeps driving!
    const uprightness = Math.cos(s.rollAngle);
    if (uprightness < 0.25 && speed < 6.8 && Math.abs(s.rolloverVel) < 1.0 && s.bounceY < 0.08) {
      s.overturnedTimer += dt;
      if (s.overturnedTimer > 0.72) {
        s.isOverturned = true;
      }
    } else if (uprightness > 0.65) {
      s.overturnedTimer = 0;
      s.isOverturned = false;
    }

    // Extra sliding friction + sparks when scraping on roof/side
    if (uprightness < 0.35 && s.bounceY < 0.08 && speed > 1.2) {
      s.vx *= 1 - Math.min(1, dt * 1.45);
      s.vz *= 1 - Math.min(1, dt * 1.45);
      s.activeCollision = true;
      s.lastImpactSource = 'roof_scrape';
      s.lastImpactSpeed = speed;
      s.impactSeverity = Math.max(s.impactSeverity, 0.26);
      s.impactPosX = s.x;
      s.impactPosZ = s.z;
    }

    const finalFwdX = -Math.sin(s.yaw);
    const finalFwdZ = -Math.cos(s.yaw);
    const finalVLong = s.vx * finalFwdX + s.vz * finalFwdZ;
    s.speed = Math.hypot(s.vx, s.vz);
    s.speedKmh = finalVLong < -0.2 ? -s.speed * 3.6 : s.speed * 3.6;

    // 7. Chassis suspension dynamics
    const targetPitch = clamp(s.longAccel * cfg.pitchSensitivity, -cfg.maxPitchRad, cfg.maxPitchRad);
    const targetRoll = clamp(-s.latAccel * cfg.rollSensitivity, -cfg.maxRollRad, cfg.maxRollRad);
    const downforceHeave = -(downforce / (cfg.wheelSpringRate * 4)) * 2.2;
    const targetHeave = clamp(
      -Math.abs(s.longAccel) * cfg.heaveSensitivity * 0.35 + downforceHeave,
      -0.055,
      0.025
    );

    const pitchAccel =
      (targetPitch - s.pitch) * cfg.suspensionStiffness - s.pitchVel * cfg.suspensionDamping;
    const rollAccel =
      (targetRoll - s.roll) * cfg.suspensionStiffness - s.rollVel * cfg.suspensionDamping;
    const heaveAccel =
      (targetHeave - s.heave) * (cfg.suspensionStiffness * 1.15) -
      s.heaveVel * (cfg.suspensionDamping * 1.1);

    s.pitchVel += pitchAccel * dt;
    s.pitch = clamp(s.pitch + s.pitchVel * dt, -cfg.maxPitchRad * 1.2, cfg.maxPitchRad * 1.2);
    s.rollVel += rollAccel * dt;
    s.roll = clamp(s.roll + s.rollVel * dt, -cfg.maxRollRad * 1.2, cfg.maxRollRad * 1.2);
    s.heaveVel += heaveAccel * dt;
    s.heave = clamp(s.heave + s.heaveVel * dt, -0.075, 0.045);

    // 8. Effective grip telemetry
    const frontSlipRatio = clamp(Math.abs(slipFront) / 0.28, 0, 1);
    const rearSlipRatio = clamp(
      Math.max(
        Math.abs(slipRear) / 0.24,
        handbrake > 0.2 && speed > 2 ? 0.62 + handbrake * 0.38 : 0,
        throttleOversteer * 2.2
      ),
      0,
      1
    );

    s.frontGrip = clamp(1 - Math.max(0, frontSlipRatio - 0.55) * 0.85, 0.35, 1);
    s.rearGrip = clamp(
      lerp(1 - Math.max(0, rearSlipRatio - 0.45) * 0.85, 0.34, handbrake),
      0.28,
      1
    );

    // 9. Update 4 wheels (zero-allocation typed scratch arrays)
    const loads = this.wheelLoadsScratch;
    loads[0] = flLoad;
    loads[1] = frLoad;
    loads[2] = rlLoad;
    loads[3] = rrLoad;
    const frontStaticLoad = totalWeight * cfg.frontWeightBias * 0.5;
    const rearStaticLoad = totalWeight * (1 - cfg.frontWeightBias) * 0.5;
    const staticLoads = this.wheelStaticLoadsScratch;
    staticLoads[0] = frontStaticLoad;
    staticLoads[1] = frontStaticLoad;
    staticLoads[2] = rearStaticLoad;
    staticLoads[3] = rearStaticLoad;

    for (let i = 0; i < 4; i++) {
      const w = s.wheels[i];
      w.normalForce = isAirborne ? 0 : loads[i];
      w.loadFactor = isAirborne ? 0 : loads[i] / staticLoads[i];
      w.grounded = !isAirborne && uprightness > 0.42 && s.bounceY < 0.10 && loads[i] > totalWeight * 0.02;

      const cornerLift =
        s.heave +
        (w.isFront ? -Math.sin(s.pitch) * lf : Math.sin(s.pitch) * lr) +
        (w.isLeft
          ? Math.sin(s.roll) * (cfg.trackWidth * 0.5)
          : -Math.sin(s.roll) * (cfg.trackWidth * 0.5));
      const targetComp = isAirborne
        ? -cfg.suspensionRestTravel * 0.75
        : clamp(-cornerLift, -cfg.suspensionRestTravel, cfg.suspensionRestTravel);
      const compDiff = targetComp - w.compression;
      w.compressionVelocity = compDiff / Math.max(dt, 0.001);
      w.compression = targetComp;

      w.steerAngle = w.isFront ? s.frontSteerAngle : 0;

      const freeOmega = finalVLong / cfg.wheelRadius;
      let targetOmega = w.grounded ? freeOmega : w.angularVelocity * (1 - Math.min(1, dt * 0.6));
      if (w.grounded) {
        if (!w.isFront && handbrake > 0.15) {
          targetOmega = lerp(freeOmega, 0, Math.min(1, handbrake * 1.25));
        } else if (brake > 0.72 && speed > 4) {
          targetOmega = freeOmega * lerp(1, 0.45, (brake - 0.72) / 0.28);
        } else if (!w.isFront && throttle > 0.8 && s.gear === 1 && speed < 14) {
          targetOmega = freeOmega + throttle * 14;
        }
      }

      w.angularVelocity = lerp(w.angularVelocity, targetOmega, Math.min(1, dt * 18));
      w.spinAngle -= w.angularVelocity * dt;

      w.slipAngle = w.grounded ? (w.isFront ? slipFront : slipRear) : 0;
      const wheelSkid = !w.grounded
        ? 0
        : !w.isFront && handbrake > 0.2 && speed > 2
        ? clamp(0.62 + handbrake * 0.38, 0, 1)
        : w.isFront
        ? frontSlipRatio
        : rearSlipRatio;
      w.slipRatio = w.grounded
        ? clamp(wheelSkid + (brake > 0.75 && speed > 5 ? 0.32 : 0), 0, 1)
        : 0;
    }
  }
}
