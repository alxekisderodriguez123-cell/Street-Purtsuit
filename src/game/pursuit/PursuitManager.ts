import type { ObstacleSnapshot } from '../ai/ObstacleAvoidance';
import { VehiclePhysics } from '../physics/VehiclePhysics';
import type { RacerEntity } from '../racing/RaceManager';
import type {
  CollisionInfo,
  MiniMapBlip,
  OfficerWeaponState,
  PoliceAiState,
  PoliceTacticalRole,
  PoliceVehicleCategory,
  PursuitHudState,
  RaceDifficulty,
  SurfaceProperties,
  TrackProgressInfo,
} from '../types';
import { getPoliceSpecByCategory, type VehicleSpec } from '../vehicles/VehicleCatalog';
import { createEmptyProgressInfo, type TrackLayout } from '../world/TrackLayout';
import { PoliceAI } from './PoliceAI';
import {
  ProjectileSystem,
  type ProjectileHitEvent,
  type ProjectileTargetBody,
} from './ProjectileSystem';
import { ESCALATION_TIERS, PURSUIT_DIFFICULTY_MULT } from './PursuitConfig';

export interface PoliceUnitEntity {
  readonly id: string;
  readonly category: PoliceVehicleCategory;
  readonly spec: VehicleSpec;
  readonly physics: VehiclePhysics;
  readonly ai: PoliceAI;
  readonly trackHint: { idx: number };
  readonly progressScratch: TrackProgressInfo;
  readonly resolveCollisionFn: (
    x: number,
    z: number,
    yaw: number,
    hw: number,
    hl: number,
    out?: CollisionInfo
  ) => CollisionInfo | null;
  readonly flankSign: -1 | 1;
  targetId: string;
  distanceAlong: number;
  lateralOffset: number;
  halfWidth: number;
  roadY: number;
  roadSlope: number;
  surface: SurfaceProperties;
  aiState: PoliceAiState;
  weaponState: OfficerWeaponState;
  wrecked: boolean;
  wreckTimerSec: number;
  countedAsTakedown: boolean;
  explosionEmitPending: boolean;
  aimWorldX: number;
  aimWorldY: number;
  aimWorldZ: number;
  aimInitialized: boolean;
}

export interface PoliceShotEvent {
  readonly unitId: string;
  readonly targetId: string;
  readonly originX: number;
  readonly originY: number;
  readonly originZ: number;
  readonly distanceToPlayer: number;
}

const WRECK_PERSIST_SEC = 10.0;
const PURSUIT_ACTIVATION_SEC = 2.5;

/**
 * Pure-domain Multi-Competitor Police Pursuit Director (runs inside RaceManager & Node tests).
 * Coordinates:
 * - Automatic pursuit activation during competitive races (~2.5s after GO!)
 * - Dynamic multi-target interception across ALL race competitors (Player + 3 CPU rivals)
 * - Escalation Levels 1 -> 4 unlocking Toyota Interceptor -> Police Sports -> Heavy SUV
 * - Collision-safe ahead/behind road spawning outside every racer, police & traffic safety bubble
 * - Articulated officer weapon cycle + pooled projectile damage against any active competitor
 */
export class PursuitManager {
  public readonly track: TrackLayout;
  public readonly projectiles = new ProjectileSystem();
  public units: PoliceUnitEntity[] = [];

  public active = false;
  public difficulty: RaceDifficulty = 'normal';
  public escalationLevel: 1 | 2 | 3 | 4 = 1;
  public elapsedSec = 0;
  public heatTimerSec = 0;
  public spawnCooldownSec = 1.2;
  public takedowns = 0;
  public sirenPhase = 0;
  public underFireTimer = 0;

  public readonly frameShots: PoliceShotEvent[] = [];
  public readonly frameBulletHits: ProjectileHitEvent[] = [];
  public readonly frameUnitExplosions: Array<{ x: number; y: number; z: number }> = [];

  private nextUnitSeq = 1;
  private seededInitialWave = false;
  private readonly targetBodies: ProjectileTargetBody[] = [];
  private readonly targetBodyPool: Array<{
    id: string;
    physics: VehiclePhysics;
    halfW: number;
    halfL: number;
  }> = [];
  private readonly targetCountsMap = new Map<string, number>();

  private findPlayer(racers: readonly RacerEntity[]): RacerEntity {
    for (let i = 0; i < racers.length; i++) {
      if (racers[i].isPlayer) return racers[i];
    }
    return racers[0];
  }

  constructor(track: TrackLayout, difficulty: RaceDifficulty = 'normal') {
    this.track = track;
    this.difficulty = difficulty;
    this.reset(difficulty);
  }

  public reset(difficulty: RaceDifficulty = this.difficulty): void {
    this.difficulty = difficulty;
    this.units = [];
    this.projectiles.clear();
    this.active = false;
    this.seededInitialWave = false;
    this.escalationLevel = 1;
    this.elapsedSec = 0;
    this.heatTimerSec = 0;
    this.spawnCooldownSec = 1.0;
    this.takedowns = 0;
    this.sirenPhase = 0;
    this.underFireTimer = 0;
    this.nextUnitSeq = 1;
    this.frameShots.length = 0;
    this.frameBulletHits.length = 0;
    this.frameUnitExplosions.length = 0;
  }

  /**
   * Advances police escalation, spawning, multi-competitor targeting, AI kinematics, and gunfire.
   * Vehicle-to-vehicle collisions across racers + police + traffic run right after in RaceManager.
   */
  public stepUnits(
    dt: number,
    racers: readonly RacerEntity[],
    raceElapsedSec: number,
    occupiedPositions: ReadonlyArray<{ x: number; z: number }>,
    obstacles: readonly ObstacleSnapshot[] = [],
    muzzleWorldResolver?: (unitId: string) => { x: number; y: number; z: number } | null
  ): void {
    const safeDt = Math.min(0.05, Math.max(0.0001, dt));
    this.frameShots.length = 0;
    this.frameBulletHits.length = 0;
    this.frameUnitExplosions.length = 0;
    this.underFireTimer = Math.max(0, this.underFireTimer - safeDt);

    if (racers.length === 0) return;
    const player = this.findPlayer(racers);

    // Hold pursuit dormant during start countdown & initial launch sprint
    if (!this.active) {
      if (raceElapsedSec < PURSUIT_ACTIVATION_SEC || player.finished) {
        return;
      }
      this.active = true;
    }

    this.elapsedSec += safeDt;
    this.heatTimerSec += safeDt;
    this.sirenPhase = (this.sirenPhase + safeDt * 1.4) % 1;

    // Seed initial Nivel 1 pursuit pair targeting BOTH a CPU front-runner and the player
    if (!this.seededInitialWave) {
      this.seededInitialWave = true;
      const cpuLeader = this.pickLeadingCpu(racers) ?? player;
      this.spawnPoliceUnitForTarget('toyota_interceptor', 'interceptor', cpuLeader, true, occupiedPositions);
      this.spawnPoliceUnitForTarget('toyota_interceptor', 'chase', player, false, occupiedPositions);
    }

    // 1. Escalation progression 1 -> 2 -> 3 -> 4
    const currentTier = ESCALATION_TIERS[this.escalationLevel];
    const effectiveHeatScore = this.heatTimerSec + this.takedowns * 14;
    if (this.escalationLevel < 4 && effectiveHeatScore >= currentTier.escalateAfterSec) {
      this.escalationLevel = (this.escalationLevel + 1) as 1 | 2 | 3 | 4;
      this.spawnCooldownSec = Math.min(this.spawnCooldownSec, 0.4);
    }

    const tier = ESCALATION_TIERS[this.escalationLevel];
    const diffMult = PURSUIT_DIFFICULTY_MULT[this.difficulty] ?? 0.96;

    // 2. Spawn police reinforcements targeting varied competitors (player + CPU rivals)
    let activeLiveCount = 0;
    for (let i = 0; i < this.units.length; i++) {
      if (!this.units[i].wrecked) activeLiveCount += 1;
    }
    this.spawnCooldownSec -= safeDt;
    if (activeLiveCount < tier.maxActiveUnits && this.spawnCooldownSec <= 0 && !player.finished) {
      const cat = this.pickCategoryForTier(tier.allowedCategories);
      const role = this.pickRoleForNewUnit(cat);
      const targetRacer = this.pickLeastPressuredTarget(racers, player);
      const spawnAhead = role === 'heavy' || role === 'interceptor' || Math.random() < 0.55;
      if (this.spawnPoliceUnitForTarget(cat, role, targetRacer, spawnAhead, occupiedPositions)) {
        this.spawnCooldownSec = tier.spawnCooldownSec;
      } else {
        this.spawnCooldownSec = 0.85;
      }
    }

    const ps = player.physics.state;

    // 3. Step each police unit AI -> target competitor -> VehiclePhysics -> weapon fire
    for (let i = 0; i < this.units.length; i++) {
      const u = this.units[i];
      const target = this.resolveTargetForUnit(u, racers, player);
      u.targetId = target.id;

      const ts = target.physics.state;
      const desiredAimX = ts.x + ts.vx * 0.08;
      const desiredAimY = ts.y + 0.72 + (ts.bounceY ?? 0);
      const desiredAimZ = ts.z + ts.vz * 0.08;
      // Imperfect lagged aim tracking (player sharp swerves & braking outrun cruiser aim cleanly)
      if (!u.aimInitialized) {
        u.aimWorldX = desiredAimX;
        u.aimWorldY = desiredAimY;
        u.aimWorldZ = desiredAimZ;
        u.aimInitialized = true;
      } else {
        const aimAlpha = Math.min(1, safeDt * 4.8);
        u.aimWorldX += (desiredAimX - u.aimWorldX) * aimAlpha;
        u.aimWorldY += (desiredAimY - u.aimWorldY) * aimAlpha;
        u.aimWorldZ += (desiredAimZ - u.aimWorldZ) * aimAlpha;
      }

      const stepRes = u.ai.step({
        dt: safeDt,
        policeState: u.physics.state,
        policeDistAlong: u.distanceAlong,
        policeLatOffset: u.lateralOffset,
        policeHalfWidth: u.spec.collision.halfWidthM,
        policeHalfLength: u.spec.collision.halfLengthM,
        policeHalfWidthRoad: u.halfWidth,
        maxSpeedMs: u.spec.physics.maxForwardSpeedMs,
        targetId: target.id,
        targetState: ts,
        targetDistAlong: target.distanceAlong,
        targetLatOffset: target.lateralOffset,
        track: this.track,
        trackHint: u.trackHint,
        tier,
        difficultyMult: diffMult,
        flankSign: u.flankSign,
        obstacles,
      });

      u.aiState = stepRes.aiState;
      u.weaponState = stepRes.weaponState;

      u.physics.step(
        safeDt,
        stepRes.input,
        u.surface,
        u.resolveCollisionFn
      );

      const uPost = this.track.getProgressInfoInto(
        u.physics.state.x,
        u.physics.state.z,
        u.progressScratch,
        u.trackHint
      );
      u.distanceAlong = uPost.distanceAlong;
      u.lateralOffset = uPost.lateralOffset;
      u.halfWidth = uPost.halfWidth;
      u.roadY = uPost.roadY;
      u.roadSlope = uPost.roadSlope;
      u.surface = uPost.surface;
      u.physics.state.y += (uPost.roadY - u.physics.state.y) * Math.min(1, 18 * safeDt);

      // Weapon fire -> projectile toward lagged aim point with LOS & evasion scaling
      if (stepRes.fireShotNow && !u.wrecked) {
        const resolved = muzzleWorldResolver ? muzzleWorldResolver(u.id) : null;
        const us = u.physics.state;
        const cosY = Math.cos(us.yaw);
        const sinY = Math.sin(us.yaw);
        const fallbackX = us.x + cosY * 0.72 - sinY * 0.15;
        const fallbackY = us.y + 0.92 + (u.category === 'heavy_suv' ? 0.34 : 0);
        const fallbackZ = us.z - sinY * 0.72 - cosY * 0.15;

        const ox = resolved ? resolved.x : fallbackX;
        const oy = resolved ? resolved.y : fallbackY;
        const oz = resolved ? resolved.z : fallbackZ;

        // Check simple 2D segment line-of-sight against traffic/barriers between police and target
        const segX = u.aimWorldX - ox;
        const segZ = u.aimWorldZ - oz;
        const segLenSq = Math.max(1, segX * segX + segZ * segZ);
        let hasClearLos = Math.abs(u.physics.state.y - ts.y) < 3.5;
        if (hasClearLos) {
          for (let obIdx = 0; obIdx < obstacles.length; obIdx++) {
            const ob = obstacles[obIdx];
            if (ob.id === u.id || ob.id === target.id) continue;
            if (ob.kind !== 'traffic' && ob.kind !== 'obstacle') continue;
            const px = ob.x - ox;
            const pz = ob.z - oz;
            const proj = (px * segX + pz * segZ) / segLenSq;
            if (proj <= 0.08 || proj >= 0.94) continue;
            const perpSq = (px - segX * proj) * (px - segX * proj) + (pz - segZ * proj) * (pz - segZ * proj);
            const blockR = ob.halfWidth + 0.45;
            if (perpSq < blockR * blockR) {
              hasClearLos = false;
              break;
            }
          }
        }

        if (hasClearLos) {
          const speedPenalty = Math.min(0.45, ts.speed / 120);
          const lateralEvasion = Math.min(0.48, Math.abs(ts.localLateralSpeed) / 14 + Math.abs(ts.yawRate) * 0.35);
          const accuracyFactor = Math.max(0.28, 1.0 - speedPenalty - lateralEvasion);
          const instabilityPenalty = Math.min(
            0.72,
            Math.abs(us.rollAngle) * 1.4 +
              Math.abs(us.bodySlipAngleDeg) / 40 +
              (us.activeCollision ? 0.35 : 0) +
              Math.min(0.25, Math.abs(us.speed - ts.speed) / 40)
          );

          this.projectiles.spawnShot(
            ox,
            oy,
            oz,
            u.aimWorldX,
            u.aimWorldY,
            u.aimWorldZ,
            tier.hitProbability,
            tier.bulletDamage,
            accuracyFactor,
            instabilityPenalty
          );

          const distToPlayer = Math.hypot(ps.x - ox, ps.z - oz);
          if (target.isPlayer || distToPlayer < 45) {
            this.underFireTimer = 0.65;
          }
          this.frameShots.push({
            unitId: u.id,
            targetId: target.id,
            originX: ox,
            originY: oy,
            originZ: oz,
            distanceToPlayer: distToPlayer,
          });
        }
      }
    }
  }

  /**
   * Runs right after unified VehicleCombatSolver collisions:
   * detects overturned/wrecked police takedowns, removes expired/far units,
   * and steps bullets against ALL active race competitors.
   */
  public stepPostCollision(dt: number, racers: readonly RacerEntity[]): void {
    if (!this.active || racers.length === 0) return;

    const safeDt = Math.min(0.05, Math.max(0.0001, dt));
    const player = this.findPlayer(racers);
    const ps = player.physics.state;

    // 1. Check overturned/destroyed police vehicles -> award takedown + explosion + persist wreck 10s
    for (let i = this.units.length - 1; i >= 0; i--) {
      const u = this.units[i];
      const us = u.physics.state;
      const isDown =
        us.isDestroyed ||
        us.isOverturned ||
        (Math.cos(us.rollAngle) < 0.25 && us.speed < 4.5 && us.bounceY < 0.08);

      if (isDown && !u.wrecked) {
        u.wrecked = true;
        u.wreckTimerSec = 0;
        u.aiState = 'disengagement';
        u.weaponState = 'holding';
        if (!u.countedAsTakedown) {
          u.countedAsTakedown = true;
          this.takedowns += 1;
        }
        if (us.explosionTriggered || !u.explosionEmitPending) {
          us.explosionTriggered = false;
          u.explosionEmitPending = true;
          this.frameUnitExplosions.push({ x: us.x, y: us.y, z: us.z });
        }
      }

      if (u.wrecked) {
        u.wreckTimerSec += safeDt;
        const distSq = (us.x - ps.x) * (us.x - ps.x) + (us.z - ps.z) * (us.z - ps.z);
        if (u.wreckTimerSec >= WRECK_PERSIST_SEC || distSq > 260 * 260) {
          this.units.splice(i, 1);
        }
      } else {
        // Keep patrol window anchored near active pack so stale units don't linger far behind
        const gapBehind = player.distanceAlong - u.distanceAlong;
        if (gapBehind > 260 || u.distanceAlong - player.distanceAlong > 340) {
          this.units.splice(i, 1);
        }
      }
    }

    // 2. Step pooled projectiles against ALL active race competitors (player + CPUs, zero GC alloc)
    for (let i = 0; i < racers.length; i++) {
      const r = racers[i];
      let slot = this.targetBodyPool[i];
      if (!slot) {
        slot = {
          id: r.id,
          physics: r.physics,
          halfW: r.spec.collision.halfWidthM,
          halfL: r.spec.collision.halfLengthM,
        };
        this.targetBodyPool.push(slot);
      } else {
        slot.id = r.id;
        slot.physics = r.physics;
        slot.halfW = r.spec.collision.halfWidthM;
        slot.halfL = r.spec.collision.halfLengthM;
      }
      this.targetBodies[i] = slot;
    }
    this.targetBodies.length = racers.length;
    this.projectiles.step(safeDt, this.targetBodies);
    for (let i = 0; i < this.projectiles.recentHits.length; i++) {
      this.frameBulletHits.push(this.projectiles.recentHits[i]);
    }
  }

  private pickLeadingCpu(racers: readonly RacerEntity[]): RacerEntity | null {
    let best: RacerEntity | null = null;
    for (let i = 0; i < racers.length; i++) {
      const r = racers[i];
      if (r.isPlayer || r.finished || r.physics.state.isDestroyed) continue;
      if (!best || r.distanceAlong > best.distanceAlong) {
        best = r;
      }
    }
    return best;
  }

  private pickLeastPressuredTarget(racers: readonly RacerEntity[], fallback: RacerEntity): RacerEntity {
    const targetCounts = this.targetCountsMap;
    targetCounts.clear();
    for (let i = 0; i < this.units.length; i++) {
      if (this.units[i].wrecked) continue;
      const tid = this.units[i].targetId;
      targetCounts.set(tid, (targetCounts.get(tid) ?? 0) + 1);
    }

    let chosen: RacerEntity = fallback;
    let bestScore = Infinity;

    for (let i = 0; i < racers.length; i++) {
      const r = racers[i];
      if (r.finished || r.physics.state.isDestroyed) continue;
      // Keep spawns & pursuit action reasonably close to player pack (within 220m ahead / 120m behind)
      const relToPlayer = r.distanceAlong - fallback.distanceAlong;
      if (!r.isPlayer && (relToPlayer > 220 || relToPlayer < -120)) continue;

      const count = targetCounts.get(r.id) ?? 0;
      // Slightly weight front-runners & least-assigned competitors so police visibly attack CPU rivals AND player
      const score = count * 10 - (r.isPlayer ? 1.5 : r.distanceAlong * 0.002);
      if (score < bestScore) {
        bestScore = score;
        chosen = r;
      }
    }
    return chosen;
  }

  private resolveTargetForUnit(
    unit: PoliceUnitEntity,
    racers: readonly RacerEntity[],
    player: RacerEntity
  ): RacerEntity {
    let currentTarget: RacerEntity | null = null;
    for (let i = 0; i < racers.length; i++) {
      if (racers[i].id === unit.targetId) {
        currentTarget = racers[i];
        break;
      }
    }

    // Reassign if current target is disabled, finished, or drifted >190m away while another racer is closer
    const us = unit.physics.state;
    if (currentTarget && !currentTarget.finished && !currentTarget.physics.state.isDestroyed) {
      const cdx = currentTarget.physics.state.x - us.x;
      const cdz = currentTarget.physics.state.z - us.z;
      if (cdx * cdx + cdz * cdz < 190 * 190) {
        return currentTarget;
      }
    }

    // Pick closest active unfinished competitor within visual/tactical window
    let best = player;
    let bestScore = Infinity;
    for (let i = 0; i < racers.length; i++) {
      const r = racers[i];
      if (r.finished || r.physics.state.isDestroyed) continue;
      const dist = Math.hypot(r.physics.state.x - us.x, r.physics.state.z - us.z);
      // Slight de-clustering penalty if already 2+ cruisers on the same racer
      let assigned = 0;
      for (let k = 0; k < this.units.length; k++) {
        const other = this.units[k];
        if (other !== unit && !other.wrecked && other.targetId === r.id) assigned++;
      }
      const score = dist + assigned * 38;
      if (score < bestScore) {
        bestScore = score;
        best = r;
      }
    }
    return best;
  }

  private pickCategoryForTier(allowed: readonly PoliceVehicleCategory[]): PoliceVehicleCategory {
    for (let i = allowed.length - 1; i >= 0; i--) {
      const candidate = allowed[i];
      let present = false;
      for (let j = 0; j < this.units.length; j++) {
        if (!this.units[j].wrecked && this.units[j].category === candidate) {
          present = true;
          break;
        }
      }
      if (!present) return candidate;
    }
    return allowed[Math.floor(Math.random() * allowed.length)];
  }

  private pickRoleForNewUnit(cat: PoliceVehicleCategory): PoliceTacticalRole {
    if (cat === 'heavy_suv') return 'heavy';
    if (cat === 'police_sports') return 'interceptor';
    for (let i = 0; i < this.units.length; i++) {
      if (!this.units[i].wrecked && this.units[i].ai.role === 'support') return 'chase';
    }
    return 'support';
  }

  public spawnPoliceUnitForTarget(
    category: PoliceVehicleCategory,
    role: PoliceTacticalRole,
    target: RacerEntity,
    aheadOfTarget: boolean,
    occupiedPositions: ReadonlyArray<{ x: number; z: number }>
  ): PoliceUnitEntity | null {
    const offsetM = aheadOfTarget ? 78 + Math.random() * 28 : -(32 + Math.random() * 18);
    const targetDist = Math.max(
      14,
      Math.min(this.track.finishDistance - 45, target.distanceAlong + offsetM)
    );
    const pt = this.track.getPointAtDistance(targetDist);
    const safeLat = (this.nextUnitSeq % 2 === 0 ? 1 : -1) * Math.min(3.5, pt.halfWidth - 2.6);
    const sx = pt.x + pt.nx * safeLat;
    const sz = pt.z + pt.nz * safeLat;

    // Never spawn inside any racer, traffic vehicle, or existing police unit bubble
    for (let i = 0; i < occupiedPositions.length; i++) {
      const o = occupiedPositions[i];
      if ((sx - o.x) * (sx - o.x) + (sz - o.z) * (sz - o.z) < 12 * 12) {
        return null;
      }
    }
    for (let i = 0; i < this.units.length; i++) {
      const us = this.units[i].physics.state;
      if ((sx - us.x) * (sx - us.x) + (sz - us.z) * (sz - us.z) < 9 * 9) {
        return null;
      }
    }

    const spec = getPoliceSpecByCategory(category);
    const phys = new VehiclePhysics(spec.physics);
    const yaw = Math.atan2(-pt.tx, -pt.tz);
    phys.reset(sx, sz, yaw);
    phys.state.y = pt.y;

    const ts = target.physics.state;
    const initSpeed = Math.max(20, Math.min(spec.physics.maxForwardSpeedMs * 0.80, ts.speed * 0.94 + 12));
    phys.state.vx = pt.tx * initSpeed;
    phys.state.vz = pt.tz * initSpeed;
    phys.state.speed = initSpeed;
    phys.state.localForwardSpeed = initSpeed;
    phys.state.speedKmh = initSpeed * 3.6;

    const hint = { idx: 0 };
    const progressScratch = createEmptyProgressInfo();
    const info = this.track.getProgressInfoInto(sx, sz, progressScratch, hint);
    const id = `pol-${this.nextUnitSeq}`;
    const flankSign: -1 | 1 = this.nextUnitSeq % 2 === 0 ? 1 : -1;
    this.nextUnitSeq += 1;

    const ai = new PoliceAI(id, role);
    const unit: PoliceUnitEntity = {
      id,
      category,
      spec,
      physics: phys,
      ai,
      trackHint: hint,
      progressScratch,
      resolveCollisionFn: (x, z, yw, hw, hl, out) =>
        this.track.resolveCollision(x, z, yw, hw, hl, hint, out),
      flankSign,
      targetId: target.id,
      distanceAlong: info.distanceAlong,
      lateralOffset: info.lateralOffset,
      halfWidth: info.halfWidth,
      roadY: info.roadY,
      roadSlope: info.roadSlope,
      surface: info.surface,
      aiState: 'pursuit',
      weaponState: 'holding',
      wrecked: false,
      wreckTimerSec: 0,
      countedAsTakedown: false,
      explosionEmitPending: false,
      aimWorldX: ts.x,
      aimWorldY: ts.y + 0.72,
      aimWorldZ: ts.z,
      aimInitialized: false,
    };

    this.units.push(unit);
    return unit;
  }

  public getHudState(): PursuitHudState {
    let activeCount = 0;
    let dominantState: PoliceAiState = 'patrol';
    for (let i = 0; i < this.units.length; i++) {
      const u = this.units[i];
      if (u.wrecked) continue;
      activeCount += 1;
      const st = u.aiState;
      if (st === 'aggressive_engagement') {
        dominantState = st;
      } else if (dominantState !== 'aggressive_engagement' && (st === 'interception' || st === 'pursuit')) {
        dominantState = st;
      }
    }

    return {
      active: this.active,
      escalationLevel: this.escalationLevel,
      activeUnits: activeCount,
      takedowns: this.takedowns,
      dominantState,
      underFire: this.underFireTimer > 0,
      sirenPhase: this.sirenPhase,
    };
  }

  public appendMinimapBlips(out: MiniMapBlip[]): void {
    const sirenBlue = this.sirenPhase >= 0.5;
    for (let idx = 0; idx < this.units.length; idx++) {
      const u = this.units[idx];
      out.push({
        id: u.id,
        x: u.physics.state.x,
        z: u.physics.state.z,
        kind: u.wrecked
          ? 'police_wreck'
          : (idx % 2 === 0 ? sirenBlue : !sirenBlue)
          ? 'police_blue'
          : 'police_red',
      });
    }
  }
}
