import { VehiclePhysics } from '../physics/VehiclePhysics';
import type {
  CollisionInfo,
  MiniMapBlip,
  SurfaceProperties,
  TrackProgressInfo,
  TrafficCategory,
  VehicleInput,
} from '../types';
import { createEmptyProgressInfo, type TrackLayout } from '../world/TrackLayout';
import {
  pickRandomTrafficCategory,
  TRAFFIC_CATALOG,
  type TrafficArchetypeSpec,
} from './TrafficCatalog';

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function wrapAngle(rad: number): number {
  let a = rad;
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

export interface TrafficUnitEntity {
  readonly id: string;
  readonly category: TrafficCategory;
  readonly spec: TrafficArchetypeSpec;
  readonly combatSpec: {
    readonly collision: {
      readonly halfWidthM: number;
      readonly halfLengthM: number;
      readonly heightM: number;
      readonly restitution: number;
      readonly massKg: number;
    };
  };
  readonly paintHex: number;
  readonly direction: 1 | -1; // +1 = same direction as race, -1 = oncoming opposite direction
  readonly laneFrac: number; // +0.25/+0.58 right lanes, -0.25/-0.58 left oncoming lanes
  readonly cruiseSpeedMs: number;
  readonly physics: VehiclePhysics;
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
  distanceAlong: number;
  lateralOffset: number;
  roadY: number;
  roadSlope: number;
  halfWidth: number;
  surface: SurfaceProperties;
  crashed: boolean;
  wreckTimerSec: number;
  smoothedSteer: number;
  decisionTimer: number;
  cachedThrottle: number;
  cachedBrake: number;
}

export interface TrafficObstacleSnapshot {
  readonly id: string;
  readonly x: number;
  readonly z: number;
  readonly distanceAlong: number;
  readonly lateralOffset: number;
  readonly speed: number;
}

const TARGET_TRAFFIC_COUNT = 14;
const SPAWN_MIN_CLEARANCE_RACER_SQ = 20 * 20;
const SPAWN_MIN_CLEARANCE_TRAFFIC_SQ = 24 * 24;
const OUTGOING_LANES = [0.24, 0.58] as const;
const ONCOMING_LANES = [-0.24, -0.58] as const;

/**
 * Pure-domain Two-Way Urban Traffic Director ("cars must come and go"):
 * - Spawns & recycles trucks, sedans, SUVs/vans, pickups, and motorcycles dynamically
 * - Outgoing lanes (+tangent, right side) drive with traffic flow & get overtaken
 * - Oncoming lanes (-tangent, left side) drive head-on toward competitors and pass behind
 * - Integrates cleanly into shared VehiclePhysics & VehicleCombatSolver collision loops
 */
export class TrafficManager {
  public readonly track: TrackLayout;
  public units: TrafficUnitEntity[] = [];

  private nextUnitSeq = 1;
  private spawnCooldownSec = 0.35;
  private readonly sharedInput: VehicleInput = { steer: 0, throttle: 0, brake: 0, handbrake: 0 };

  constructor(track: TrackLayout) {
    this.track = track;
  }

  public reset(): void {
    this.units = [];
    this.nextUnitSeq = 1;
    this.spawnCooldownSec = 0.4;
  }

  /**
   * Seeds initial two-way traffic further down the boulevard (>130m ahead)
   * so starting grid launch is clean while distant traffic is already visible moving both ways!
   */
  public seedInitial(playerDist: number, occupiedPositions: ReadonlyArray<{ x: number; z: number }>): void {
    this.reset();
    for (let i = 0; i < 9; i++) {
      const incoming = i % 2 === 1;
      const dist = Math.min(
        this.track.finishDistance - 55,
        Math.max(135, playerDist + 135 + i * 24)
      );
      this.trySpawnAtDistance(dist, incoming ? -1 : 1, occupiedPositions);
    }
  }

  public step(
    dt: number,
    playerDist: number,
    raceElapsedSec: number,
    occupiedPositions: ReadonlyArray<{ x: number; z: number }>
  ): void {
    const safeDt = Math.min(0.05, Math.max(0.0001, dt));

    // 1. Recycle out-of-window or crashed traffic ("come and go" lifecycle)
    for (let i = this.units.length - 1; i >= 0; i--) {
      const u = this.units[i];
      const relDist = u.distanceAlong - playerDist;
      const outOfBounds =
        relDist < -92 ||
        relDist > 345 ||
        u.distanceAlong <= 6 ||
        u.distanceAlong >= this.track.finishDistance - 15;

      if (u.crashed) {
        u.wreckTimerSec += safeDt;
      }
      if (outOfBounds || (u.crashed && u.wreckTimerSec >= 6.5)) {
        this.units.splice(i, 1);
      }
    }

    // 2. Spawn incoming (-1) and outgoing (+1) vehicles continuously after launch
    this.spawnCooldownSec -= safeDt;
    if (raceElapsedSec >= 0.6 && this.units.length < TARGET_TRAFFIC_COUNT && this.spawnCooldownSec <= 0) {
      let incomingCount = 0;
      for (let i = 0; i < this.units.length; i++) {
        if (this.units[i].direction === -1) incomingCount += 1;
      }
      const outgoingCount = this.units.length - incomingCount;
      const spawnIncoming = incomingCount <= outgoingCount ? Math.random() < 0.7 : Math.random() < 0.35;

      let spawnDist: number;
      if (spawnIncoming) {
        // Oncoming vehicles enter far ahead and drive toward the pack
        spawnDist = playerDist + 210 + Math.random() * 115;
      } else {
        // Outgoing vehicles spawn ahead to be caught OR occasionally overtake from behind
        spawnDist =
          Math.random() < 0.82
            ? playerDist + 145 + Math.random() * 165
            : Math.max(95, playerDist - (45 + Math.random() * 35));
      }

      if (spawnDist > 110 && spawnDist < this.track.finishDistance - 45) {
        const spawned = this.trySpawnAtDistance(spawnDist, spawnIncoming ? -1 : 1, occupiedPositions);
        this.spawnCooldownSec = spawned ? 0.35 : 0.65;
      } else {
        this.spawnCooldownSec = 0.65;
      }
    }

    // 3. Step lane-following decisions (~30 Hz) + deterministic physics (120 Hz) per traffic vehicle
    for (let i = 0; i < this.units.length; i++) {
      const u = this.units[i];
      const ps = u.physics.state;

      if (
        !u.crashed &&
        (ps.isOverturned ||
          ps.isDestroyed ||
          Math.cos(ps.rollAngle) < 0.45 ||
          ps.damage >= 55)
      ) {
        u.crashed = true;
        u.wreckTimerSec = 0;
      }

      if (u.crashed) {
        this.sharedInput.steer = 0;
        this.sharedInput.throttle = 0;
        this.sharedInput.brake = ps.speed > 1.5 ? 0.85 : 0.25;
        this.sharedInput.handbrake = 0;
      } else {
        u.decisionTimer -= safeDt;
        if (u.decisionTimer <= 0) {
          const decDt = 0.033;
          u.decisionTimer = decDt;

          // Lane-following steering in vehicle's travel direction (+1 or -1)
          const targetLat = u.laneFrac * u.halfWidth;
          const lookDist = clamp(u.distanceAlong + u.direction * (14 + ps.speed * 0.35), 2, this.track.totalLength - 4);
          const aimPt = this.track.getPointAtDistance(lookDist);
          const tx = aimPt.x + aimPt.nx * targetLat;
          const tz = aimPt.z + aimPt.nz * targetLat;

          const desiredYaw = Math.atan2(-(tx - ps.x), -(tz - ps.z));
          const err = wrapAngle(desiredYaw - ps.yaw);
          const rawSteer = clamp(-err * 3.4, -0.85, 0.85);
          u.smoothedSteer += (rawSteer - u.smoothedSteer) * Math.min(1, 10 * decDt);

          // Maintain safe headway behind slower traffic in the same direction & lane
          let desiredSpeed = u.cruiseSpeedMs;
          for (let j = 0; j < this.units.length; j++) {
            if (i === j) continue;
            const other = this.units[j];
            if (other.direction !== u.direction) continue;
            if (Math.abs(other.laneFrac - u.laneFrac) > 0.18) continue;
            const gap = (other.distanceAlong - u.distanceAlong) * u.direction;
            if (gap > 0 && gap < 28) {
              desiredSpeed = Math.min(desiredSpeed, Math.max(4, other.physics.state.speed * 0.88));
            }
          }

          // Gentle curve speed moderation for tall trucks & sedans
          const aheadPt = this.track.getPointAtDistance(
            clamp(u.distanceAlong + u.direction * 35, 2, this.track.totalLength - 4)
          );
          const absCurv = Math.abs(aheadPt.curvature);
          if (absCurv > 0.0014) {
            const latCap = u.category === 'box_truck' ? 5.6 : 7.8;
            desiredSpeed = Math.min(desiredSpeed, Math.sqrt(latCap / absCurv));
          }

          const speedDiff = desiredSpeed - ps.localForwardSpeed;
          let throttle = 0;
          let brake = 0;
          if (speedDiff > 0.8) {
            throttle = clamp(speedDiff / 7.5, 0.28, 0.88);
          } else if (speedDiff > -1.0) {
            throttle = 0.22;
          } else {
            brake = clamp((-speedDiff - 0.5) / 8.0, 0.14, 0.78);
          }
          u.cachedThrottle = throttle;
          u.cachedBrake = brake;
        }

        this.sharedInput.steer = u.smoothedSteer;
        this.sharedInput.throttle = u.cachedThrottle;
        this.sharedInput.brake = u.cachedBrake;
        this.sharedInput.handbrake = 0;
      }

      u.physics.step(
        safeDt,
        this.sharedInput,
        u.surface,
        u.resolveCollisionFn
      );

      const post = this.track.getProgressInfoInto(ps.x, ps.z, u.progressScratch, u.trackHint);
      u.distanceAlong = post.distanceAlong;
      u.lateralOffset = post.lateralOffset;
      u.roadY = post.roadY;
      u.roadSlope = post.roadSlope;
      u.halfWidth = post.halfWidth;
      u.surface = post.surface;
      ps.y += (post.roadY - ps.y) * Math.min(1, 18 * safeDt);
    }
  }

  private trySpawnAtDistance(
    distAlong: number,
    direction: 1 | -1,
    occupiedPositions: ReadonlyArray<{ x: number; z: number }>
  ): boolean {
    const pt = this.track.getPointAtDistance(distAlong);
    const lanes = direction === 1 ? OUTGOING_LANES : ONCOMING_LANES;
    const laneFrac = lanes[this.nextUnitSeq % lanes.length];
    const latOffset = laneFrac * pt.halfWidth;
    const sx = pt.x + pt.nx * latOffset;
    const sz = pt.z + pt.nz * latOffset;

    for (let i = 0; i < occupiedPositions.length; i++) {
      const o = occupiedPositions[i];
      const dx = sx - o.x;
      const dz = sz - o.z;
      if (dx * dx + dz * dz < SPAWN_MIN_CLEARANCE_RACER_SQ) return false;
    }
    for (let i = 0; i < this.units.length; i++) {
      const us = this.units[i].physics.state;
      const dx = sx - us.x;
      const dz = sz - us.z;
      if (dx * dx + dz * dz < SPAWN_MIN_CLEARANCE_TRAFFIC_SQ) return false;
    }

    const category = pickRandomTrafficCategory();
    const spec = TRAFFIC_CATALOG[category];
    const paintHex = spec.paintPalette[this.nextUnitSeq % spec.paintPalette.length];
    const [minSpd, maxSpd] = spec.cruiseSpeedRangeMs;
    const cruiseSpeedMs = minSpd + Math.random() * (maxSpd - minSpd);

    const phys = new VehiclePhysics(spec.physics);
    const dirSign = direction; // +1 along tangent, -1 opposite tangent
    const yaw = Math.atan2(-(pt.tx * dirSign), -(pt.tz * dirSign));
    phys.reset(sx, sz, yaw);
    phys.state.y = pt.y;
    phys.state.vx = pt.tx * dirSign * cruiseSpeedMs;
    phys.state.vz = pt.tz * dirSign * cruiseSpeedMs;
    phys.state.speed = cruiseSpeedMs;
    phys.state.localForwardSpeed = cruiseSpeedMs;
    phys.state.speedKmh = cruiseSpeedMs * 3.6;

    const hint = { idx: 0 };
    const progressScratch = createEmptyProgressInfo();
    const info = this.track.getProgressInfoInto(sx, sz, progressScratch, hint);
    const id = `traf-${this.nextUnitSeq}`;
    this.nextUnitSeq += 1;

    this.units.push({
      id,
      category,
      spec,
      combatSpec: {
        collision: {
          halfWidthM: spec.physics.colliderHalfWidth,
          halfLengthM: spec.physics.colliderHalfLength,
          heightM: spec.heightM,
          restitution: 0.16,
          massKg: spec.physics.mass,
        },
      },
      paintHex,
      direction,
      laneFrac,
      cruiseSpeedMs,
      physics: phys,
      trackHint: hint,
      progressScratch,
      resolveCollisionFn: (x, z, yw, hw, hl, out) =>
        this.track.resolveCollision(x, z, yw, hw, hl, hint, out),
      distanceAlong: info.distanceAlong,
      lateralOffset: info.lateralOffset,
      roadY: info.roadY,
      roadSlope: info.roadSlope,
      halfWidth: info.halfWidth,
      surface: info.surface,
      crashed: false,
      wreckTimerSec: 0,
      smoothedSteer: 0,
      decisionTimer: (this.nextUnitSeq % 4) * 0.008,
      cachedThrottle: 0.35,
      cachedBrake: 0,
    });
    return true;
  }

  public appendMinimapBlips(out: MiniMapBlip[]): void {
    for (let i = 0; i < this.units.length; i++) {
      const u = this.units[i];
      out.push({
        id: u.id,
        x: u.physics.state.x,
        z: u.physics.state.z,
        kind: 'traffic',
      });
    }
  }
}
