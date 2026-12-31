import type { ObstacleKind, ObstacleSnapshot } from '../ai/ObstacleAvoidance';
import { resolveVehiclePairCollisions, type CombatVehicleBody } from '../physics/VehicleCombatSolver';
import { VehiclePhysics } from '../physics/VehiclePhysics';
import { PursuitManager } from '../pursuit/PursuitManager';
import { TrafficManager } from '../traffic/TrafficManager';
import type {
  CollisionInfo,
  MiniMapBlip,
  RaceHudState,
  RacePhase,
  RaceStandingEntry,
  SurfaceProperties,
  TrackProgressInfo,
  VehicleInput,
} from '../types';
import { getVehicleSpec, PLAYER_EXOTIC_SPEC, type VehicleSpec } from '../vehicles/VehicleCatalog';
import { createEmptyProgressInfo, type TrackLayout } from '../world/TrackLayout';
import { CpuDriver } from './CpuDriver';
import { buildDefaultRaceConfig, type RaceConfig } from './RaceConfig';

export interface RacerEntity {
  readonly id: string;
  readonly isPlayer: boolean;
  readonly driverLabel: string;
  readonly spec: VehicleSpec;
  readonly physics: VehiclePhysics;
  readonly cpu: CpuDriver | null;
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
  progress: number;
  lateralOffset: number;
  halfWidth: number;
  roadY: number;
  roadSlope: number;
  surface: SurfaceProperties;
  position: number;
  finished: boolean;
  finishTimeSec: number | null;
  topSpeedKmh: number;
}

const NEUTRAL_INPUT: VehicleInput = { steer: 0, throttle: 0, brake: 1, handbrake: 1 };
const CPU_RECOVERY_DELAY_SEC = 3.2;

/**
 * Unified Competitive Race + Two-Way Traffic + Multi-Competitor Police Pursuit Manager.
 * Runs 100% in pure TypeScript domain (identical execution in browser 120 Hz loop & headless Node sims):
 * - Collision-safe staggered 2x2 starting grid with all 4 distinct fleet vehicles
 * - Synchronized 5-second countdown (5..4..3..2..1..GO!) holding traffic & police clear at launch
 * - Dynamic two-way urban traffic (cargo trucks, sedans, SUVs/vans, pickups, motorcycles)
 * - Active police pursuit intercepting ALL competitors (player AND CPU rivals)
 * - Unified VehicleCombatSolver collisions across racers, police units & traffic vehicles
 * - Live standings, CPU crash auto-recovery & finish line results
 */
export class RaceManager {
  public readonly track: TrackLayout;
  public readonly pursuit: PursuitManager;
  public readonly traffic: TrafficManager;
  public config: RaceConfig;
  public racers: RacerEntity[] = [];

  public phase: RacePhase = 'countdown';
  public countdownRemainingSec = 5.0;
  public goFlashTimer = 0;
  public elapsedRaceSec = 0;
  private countdownLocked = true;
  private raceStartedOnce = false;

  private readonly obstacleSnapshots: ObstacleSnapshot[] = [];
  private readonly obstaclePool: ObstacleSnapshot[] = [];
  private readonly staticObstacleSnapshots: ObstacleSnapshot[] = [];
  private readonly occupiedPositions: Array<{ x: number; z: number }> = [];
  private readonly occupiedPool: Array<{ x: number; z: number }> = [];
  private readonly allCombatBodies: CombatVehicleBody[] = [];
  private readonly combatBodyPool: Array<{
    id: string;
    spec: CombatVehicleBody['spec'];
    physics: VehiclePhysics;
    isHeavyUnit: boolean;
  }> = [];
  private readonly cpuOverturnTimers = new Map<string, number>();
  private readonly standingsOrder: RacerEntity[] = [];
  private standingsCache: RaceStandingEntry[] = [];
  private readonly minimapBlipsCache: MiniMapBlip[] = [];
  private obstacleRefreshTimer = 0;
  private standingsRefreshTimer = 0;
  public lastAiMs = 0;

  constructor(track: TrackLayout, initialConfig?: RaceConfig) {
    this.track = track;
    this.config = initialConfig ?? buildDefaultRaceConfig(PLAYER_EXOTIC_SPEC.id, 3, 'normal');
    this.pursuit = new PursuitManager(this.track, this.config.difficulty);
    this.traffic = new TrafficManager(this.track);
    this.cacheStaticObstacles();
    this.setupRace(this.config);
  }

  private cacheStaticObstacles(): void {
    this.staticObstacleSnapshots.length = 0;
    const hint = { idx: 0 };
    for (let i = 0; i < this.track.obstacles.length; i++) {
      const ob = this.track.obstacles[i];
      const info = this.track.getProgressInfo(ob.x, ob.z, hint);
      this.staticObstacleSnapshots.push({
        id: ob.id,
        x: ob.x,
        z: ob.z,
        vx: 0,
        vz: 0,
        distanceAlong: info.distanceAlong,
        lateralOffset: info.lateralOffset,
        speed: 0,
        halfWidth: ob.halfWidth,
        halfLength: ob.halfDepth,
        kind: 'obstacle',
        isOncoming: false,
      });
    }
  }

  private pushObstacleSnapshot(
    writeIdx: number,
    id: string,
    x: number,
    z: number,
    vx: number,
    vz: number,
    distanceAlong: number,
    lateralOffset: number,
    speed: number,
    halfWidth: number,
    halfLength: number,
    kind: ObstacleKind,
    isOncoming: boolean
  ): number {
    let slot = this.obstaclePool[writeIdx];
    if (!slot) {
      slot = {
        id,
        x,
        z,
        vx,
        vz,
        distanceAlong,
        lateralOffset,
        speed,
        halfWidth,
        halfLength,
        kind,
        isOncoming,
      };
      this.obstaclePool.push(slot);
    } else {
      slot.id = id;
      slot.x = x;
      slot.z = z;
      slot.vx = vx;
      slot.vz = vz;
      slot.distanceAlong = distanceAlong;
      slot.lateralOffset = lateralOffset;
      slot.speed = speed;
      slot.halfWidth = halfWidth;
      slot.halfLength = halfLength;
      slot.kind = kind;
      slot.isOncoming = isOncoming;
    }
    this.obstacleSnapshots[writeIdx] = slot;
    return writeIdx + 1;
  }

  public get player(): RacerEntity {
    return this.racers[0];
  }

  public setupRace(config: RaceConfig): void {
    this.config = config;
    this.racers = [];
    this.phase = 'countdown';
    this.countdownRemainingSec = Math.max(1, config.countdownSeconds);
    this.goFlashTimer = 0;
    this.elapsedRaceSec = 0;
    this.countdownLocked = true;
    this.raceStartedOnce = false;
    this.cpuOverturnTimers.clear();
    this.obstacleRefreshTimer = 0;
    this.standingsRefreshTimer = 0;
    this.lastAiMs = 0;

    const total = 1 + config.opponents.length;
    const playerSpec = getVehicleSpec(config.playerVehicleId) ?? PLAYER_EXOTIC_SPEC;

    const buildGridPose = (slotIdx: number) => {
      const row = Math.floor(slotIdx / 2);
      const col = slotIdx % 2 === 0 ? -1 : 1;
      const distFromStart = 18 - row * config.gridRowSpacingM;
      const pt = this.track.getPointAtDistance(distFromStart);
      const lat = col * config.gridLaneOffsetM;
      return {
        x: pt.x + pt.nx * lat,
        y: pt.y,
        z: pt.z + pt.nz * lat,
        yaw: Math.atan2(-pt.tx, -pt.tz),
      };
    };

    const playerSlot = Math.max(0, total - 1);
    const playerPose = buildGridPose(playerSlot);
    const playerPhysics = new VehiclePhysics(playerSpec.physics);
    playerPhysics.reset(playerPose.x, playerPose.z, playerPose.yaw);
    playerPhysics.state.y = playerPose.y;
    const playerHint = { idx: 0 };
    const playerProgress = createEmptyProgressInfo();
    const pInfo = this.track.getProgressInfoInto(
      playerPose.x,
      playerPose.z,
      playerProgress,
      playerHint
    );

    this.racers.push({
      id: 'player',
      isPlayer: true,
      driverLabel: 'Tú',
      spec: playerSpec,
      physics: playerPhysics,
      cpu: null,
      trackHint: playerHint,
      progressScratch: playerProgress,
      resolveCollisionFn: (x, z, yaw, hw, hl, out) =>
        this.track.resolveCollision(x, z, yaw, hw, hl, playerHint, out),
      distanceAlong: pInfo.distanceAlong,
      progress: pInfo.progress,
      lateralOffset: pInfo.lateralOffset,
      halfWidth: pInfo.halfWidth,
      roadY: pInfo.roadY,
      roadSlope: pInfo.roadSlope,
      surface: pInfo.surface,
      position: playerSlot + 1,
      finished: false,
      finishTimeSec: null,
      topSpeedKmh: 0,
    });

    config.opponents.forEach((op, idx) => {
      const spec = getVehicleSpec(op.vehicleId) ?? PLAYER_EXOTIC_SPEC;
      const pose = buildGridPose(idx);
      const phys = new VehiclePhysics(spec.physics);
      phys.reset(pose.x, pose.z, pose.yaw);
      phys.state.y = pose.y;
      const hint = { idx: 0 };
      const progressScratch = createEmptyProgressInfo();
      const info = this.track.getProgressInfoInto(pose.x, pose.z, progressScratch, hint);
      const cpu = new CpuDriver(op.id, op.personality, config.difficulty, op.preferredLaneFrac);

      this.racers.push({
        id: op.id,
        isPlayer: false,
        driverLabel: op.driverLabel,
        spec,
        physics: phys,
        cpu,
        trackHint: hint,
        progressScratch,
        resolveCollisionFn: (x, z, yaw, hw, hl, out) =>
          this.track.resolveCollision(x, z, yaw, hw, hl, hint, out),
        distanceAlong: info.distanceAlong,
        progress: info.progress,
        lateralOffset: info.lateralOffset,
        halfWidth: info.halfWidth,
        roadY: info.roadY,
        roadSlope: info.roadSlope,
        surface: info.surface,
        position: idx + 1,
        finished: false,
        finishTimeSec: null,
        topSpeedKmh: 0,
      });
    });

    // Reset police pursuit (dormant until GO!) and seed two-way traffic further ahead down the avenue
    this.pursuit.reset(config.difficulty);
    let occWrite = 0;
    for (let i = 0; i < this.racers.length; i++) {
      occWrite = this.pushOccupied(occWrite, this.racers[i].physics.state.x, this.racers[i].physics.state.z);
    }
    this.occupiedPositions.length = occWrite;
    this.traffic.seedInitial(this.player.distanceAlong, this.occupiedPositions);

    this.standingsOrder.length = 0;
    this.standingsCache.length = 0;
    for (let i = 0; i < this.racers.length; i++) {
      this.standingsOrder.push(this.racers[i]);
    }
    this.recomputeStandings();
  }

  private pushOccupied(writeIdx: number, x: number, z: number): number {
    let slot = this.occupiedPool[writeIdx];
    if (!slot) {
      slot = { x, z };
      this.occupiedPool.push(slot);
    } else {
      slot.x = x;
      slot.z = z;
    }
    this.occupiedPositions[writeIdx] = slot;
    return writeIdx + 1;
  }

  private pushCombatBody(
    writeIdx: number,
    id: string,
    spec: CombatVehicleBody['spec'],
    physics: VehiclePhysics,
    isHeavyUnit: boolean
  ): number {
    let slot = this.combatBodyPool[writeIdx];
    if (!slot) {
      slot = { id, spec, physics, isHeavyUnit };
      this.combatBodyPool.push(slot);
    } else {
      slot.id = id;
      slot.spec = spec;
      slot.physics = physics;
      slot.isHeavyUnit = isHeavyUnit;
    }
    this.allCombatBodies[writeIdx] = slot;
    return writeIdx + 1;
  }

  public startCountdown(): void {
    if (this.raceStartedOnce) return;
    this.phase = 'countdown';
    this.countdownRemainingSec = Math.max(1, this.config.countdownSeconds);
    this.goFlashTimer = 0;
    this.elapsedRaceSec = 0;
    this.countdownLocked = true;
    this.raceStartedOnce = true;
  }

  public step(
    dt: number,
    playerInput: VehicleInput,
    muzzleWorldResolver?: (unitId: string) => { x: number; y: number; z: number } | null
  ): void {
    const safeDt = Math.min(0.05, Math.max(0.0001, dt));

    // Synchronized 5-second countdown: zero vehicle motion, zero timer advance before GO!
    if (this.phase === 'countdown') {
      this.countdownRemainingSec -= safeDt;
      for (let i = 0; i < this.racers.length; i++) {
        const r = this.racers[i];
        r.physics.state.vx = 0;
        r.physics.state.vz = 0;
        r.physics.state.speed = 0;
        r.physics.state.speedKmh = 0;
        r.physics.state.localForwardSpeed = 0;
        r.physics.state.localLateralSpeed = 0;
        r.physics.state.yawRate = 0;
        r.physics.state.throttleActive = r.isPlayer ? Math.min(0.25, playerInput.throttle * 0.25) : 0;
      }
      if (this.countdownRemainingSec <= 0) {
        this.countdownRemainingSec = 0;
        this.phase = 'racing';
        this.countdownLocked = false;
        this.goFlashTimer = 1.15;
      }
      this.recomputeStandings();
      return;
    }

    if (this.goFlashTimer > 0) {
      this.goFlashTimer = Math.max(0, this.goFlashTimer - safeDt);
    }

    if (this.phase === 'racing') {
      this.elapsedRaceSec += safeDt;
    }

    // 1. Rebuild shared pooled obstacle snapshots at ~40 Hz (or when empty) — saves CPU across 120 Hz substeps
    this.obstacleRefreshTimer -= safeDt;
    if (this.obstacleRefreshTimer <= 0 || this.obstacleSnapshots.length === 0) {
      this.obstacleRefreshTimer = 0.025;
      const playerDist = this.player.distanceAlong;
      let obWrite = 0;
      let occWrite = 0;
      for (let i = 0; i < this.racers.length; i++) {
        const r = this.racers[i];
        const rs = r.physics.state;
        obWrite = this.pushObstacleSnapshot(
          obWrite,
          r.id,
          rs.x,
          rs.z,
          rs.vx,
          rs.vz,
          r.distanceAlong,
          r.lateralOffset,
          rs.speed,
          r.spec.collision.halfWidthM,
          r.spec.collision.halfLengthM,
          'racer',
          false
        );
        occWrite = this.pushOccupied(occWrite, rs.x, rs.z);
      }
      for (let i = 0; i < this.pursuit.units.length; i++) {
        const u = this.pursuit.units[i];
        const us = u.physics.state;
        obWrite = this.pushObstacleSnapshot(
          obWrite,
          u.id,
          us.x,
          us.z,
          us.vx,
          us.vz,
          u.distanceAlong,
          u.lateralOffset,
          us.speed,
          u.spec.collision.halfWidthM,
          u.spec.collision.halfLengthM,
          'police',
          false
        );
        if (!u.wrecked) {
          occWrite = this.pushOccupied(occWrite, us.x, us.z);
        }
      }
      for (let i = 0; i < this.traffic.units.length; i++) {
        const t = this.traffic.units[i];
        const ts = t.physics.state;
        obWrite = this.pushObstacleSnapshot(
          obWrite,
          t.id,
          ts.x,
          ts.z,
          ts.vx,
          ts.vz,
          t.distanceAlong,
          t.lateralOffset,
          ts.speed,
          t.combatSpec.collision.halfWidthM,
          t.combatSpec.collision.halfLengthM,
          'traffic',
          t.direction === -1
        );
      }
      for (let i = 0; i < this.staticObstacleSnapshots.length; i++) {
        const so = this.staticObstacleSnapshots[i];
        const rel = so.distanceAlong - playerDist;
        if (rel < -120 || rel > 280) continue;
        obWrite = this.pushObstacleSnapshot(
          obWrite,
          so.id,
          so.x,
          so.z,
          0,
          0,
          so.distanceAlong,
          so.lateralOffset,
          0,
          so.halfWidth,
          so.halfLength,
          'obstacle',
          false
        );
      }
      this.obstacleSnapshots.length = obWrite;
      this.occupiedPositions.length = occWrite;
    }

    const aiStart = typeof performance !== 'undefined' ? performance.now() : 0;
    let standingsDirty = false;

    // 2. Step all 4 race competitors (Player + 3 CPU opponents)
    for (let i = 0; i < this.racers.length; i++) {
      const r = this.racers[i];

      // Auto-recover overturned/wrecked CPU competitors after 3.2s (upright 360° landings stay active!)
      if (!r.isPlayer && !r.finished) {
        const rs = r.physics.state;
        if (rs.isOverturned || rs.isDestroyed || Math.cos(rs.rollAngle) < 0.35) {
          const timer = (this.cpuOverturnTimers.get(r.id) ?? 0) + safeDt;
          if (timer >= CPU_RECOVERY_DELAY_SEC) {
            this.cpuOverturnTimers.delete(r.id);
            const safePt = this.track.getPointAtDistance(r.distanceAlong);
            const safeInfo = this.track.getProgressInfoInto(safePt.x, safePt.z, r.progressScratch, r.trackHint);
            r.physics.recoverFromRollover(safePt.x, safePt.z, safeInfo.tangentYaw);
            r.physics.state.damage = Math.min(60, r.physics.state.damage * 0.45);
            r.physics.state.isDestroyed = false;
            r.physics.state.y = safeInfo.roadY;
            r.surface = safeInfo.surface;
          } else {
            this.cpuOverturnTimers.set(r.id, timer);
          }
        } else {
          this.cpuOverturnTimers.delete(r.id);
        }
      }

      let input: VehicleInput = NEUTRAL_INPUT;
      if (!r.finished && !this.countdownLocked) {
        if (r.isPlayer) {
          input = this.phase === 'finished' ? NEUTRAL_INPUT : playerInput;
        } else if (r.cpu) {
          input = r.cpu.computeInput(
            safeDt,
            r.physics.state,
            this.track,
            r.trackHint,
            r.spec.physics.maxForwardSpeedMs,
            this.obstacleSnapshots,
            r.distanceAlong,
            r.spec.collision.halfWidthM,
            r.spec.collision.halfLengthM,
            r.lateralOffset,
            r.halfWidth
          );
        }
      } else if (r.finished) {
        if (r.cpu) {
          const cpuOut = r.cpu.computeInput(
            safeDt,
            r.physics.state,
            this.track,
            r.trackHint,
            10,
            this.obstacleSnapshots,
            r.distanceAlong,
            r.spec.collision.halfWidthM,
            r.spec.collision.halfLengthM,
            r.lateralOffset,
            r.halfWidth
          );
          input = {
            steer: cpuOut.steer,
            throttle: 0,
            brake: r.physics.state.localForwardSpeed > 2.5 ? 0.92 : 0.2,
            handbrake: 0,
          };
        } else {
          input = {
            steer: 0,
            throttle: 0,
            brake: r.physics.state.localForwardSpeed > 2.5 ? 0.92 : 0.2,
            handbrake: 0,
          };
        }
      }

      r.physics.step(
        safeDt,
        input,
        r.surface,
        r.resolveCollisionFn
      );

      const postInfo = this.track.getProgressInfoInto(
        r.physics.state.x,
        r.physics.state.z,
        r.progressScratch,
        r.trackHint
      );
      r.distanceAlong = postInfo.distanceAlong;
      r.progress = postInfo.progress;
      r.lateralOffset = postInfo.lateralOffset;
      r.halfWidth = postInfo.halfWidth;
      r.roadY = postInfo.roadY;
      r.roadSlope = postInfo.roadSlope;
      r.surface = postInfo.surface;
      r.physics.state.y += (postInfo.roadY - r.physics.state.y) * Math.min(1, 18 * safeDt);

      const absKmh = Math.abs(r.physics.state.speedKmh);
      if (absKmh > r.topSpeedKmh) r.topSpeedKmh = absKmh;

      if (!r.finished && postInfo.finished && this.phase === 'racing') {
        r.finished = true;
        r.finishTimeSec = this.elapsedRaceSec;
        standingsDirty = true;
        if (r.isPlayer) {
          this.phase = 'finished';
          for (let j = 0; j < this.racers.length; j++) {
            const other = this.racers[j];
            if (!other.finished && !other.isPlayer) {
              const remM = Math.max(0, this.track.finishDistance - other.distanceAlong);
              const avgSpd = Math.max(24, Math.min(68, other.physics.state.speed * 0.92 + 12));
              other.finishTimeSec = Number((this.elapsedRaceSec + remM / avgSpd).toFixed(2));
            }
          }
        }
      }
    }

    // 3. Step two-way urban traffic ("cars come and go")
    this.traffic.step(safeDt, this.player.distanceAlong, this.elapsedRaceSec, this.occupiedPositions);

    // 4. Step integrated Police Pursuit targeting ALL competitors with shared obstacle awareness
    this.pursuit.stepUnits(
      safeDt,
      this.racers,
      this.elapsedRaceSec,
      this.occupiedPositions,
      this.obstacleSnapshots,
      muzzleWorldResolver
    );

    if (aiStart > 0) {
      this.lastAiMs = performance.now() - aiStart;
    }

    // 5. Unified VehicleCombatSolver across racers + police + two-way traffic (zero-GC pooled array)
    let cbWrite = 0;
    for (let i = 0; i < this.racers.length; i++) {
      const r = this.racers[i];
      cbWrite = this.pushCombatBody(cbWrite, r.id, r.spec, r.physics, false);
    }
    for (let i = 0; i < this.pursuit.units.length; i++) {
      const u = this.pursuit.units[i];
      cbWrite = this.pushCombatBody(cbWrite, u.id, u.spec, u.physics, u.category === 'heavy_suv');
    }
    for (let i = 0; i < this.traffic.units.length; i++) {
      const t = this.traffic.units[i];
      cbWrite = this.pushCombatBody(cbWrite, t.id, t.combatSpec, t.physics, t.category === 'box_truck');
    }
    this.allCombatBodies.length = cbWrite;
    resolveVehiclePairCollisions(this.allCombatBodies);

    // 6. Post-collision pursuit takedowns, explosions, wreck cleanup & multi-target projectile sweep
    this.pursuit.stepPostCollision(safeDt, this.racers);

    // 7. Update live route-relative standings at ~10 Hz (or immediately on finish/phase transition)
    this.standingsRefreshTimer -= safeDt;
    if (standingsDirty || this.standingsRefreshTimer <= 0) {
      this.standingsRefreshTimer = 0.1;
      this.recomputeStandings();
    }
  }

  private recomputeStandings(): void {
    const order = this.standingsOrder;
    order.length = this.racers.length;
    for (let i = 0; i < this.racers.length; i++) {
      order[i] = this.racers[i];
    }
    order.sort((a, b) => {
      if (a.finished && b.finished) {
        return (a.finishTimeSec ?? 1e9) - (b.finishTimeSec ?? 1e9);
      }
      if (a.finished !== b.finished) {
        return a.finished ? -1 : 1;
      }
      if (a.finishTimeSec !== null && b.finishTimeSec !== null && this.phase === 'finished') {
        return a.finishTimeSec - b.finishTimeSec;
      }
      return b.distanceAlong - a.distanceAlong;
    });

    const leaderDist = order.length > 0 ? order[0].distanceAlong : 0;
    const cache = this.standingsCache;
    cache.length = order.length;
    for (let idx = 0; idx < order.length; idx++) {
      const r = order[idx];
      r.position = idx + 1;
      const prev = cache[idx];
      const nextDist = Math.round(r.distanceAlong);
      const nextSpd = Math.abs(Math.round(r.physics.state.speedKmh));
      const nextGap = Math.max(0, Math.round(leaderDist - r.distanceAlong));
      if (
        prev &&
        prev.id === r.id &&
        prev.position === idx + 1 &&
        prev.distanceMeters === nextDist &&
        prev.speedKmh === nextSpd &&
        prev.gapMeters === nextGap &&
        prev.finished === r.finished &&
        prev.finishTimeSec === r.finishTimeSec
      ) {
        continue;
      }
      cache[idx] = {
        id: r.id,
        vehicleId: r.spec.id,
        displayName: r.spec.displayName,
        driverLabel: r.driverLabel,
        isPlayer: r.isPlayer,
        colorHex: r.spec.visual.paintColor,
        position: idx + 1,
        progress: r.progress,
        distanceMeters: nextDist,
        speedKmh: nextSpd,
        finished: r.finished,
        finishTimeSec: r.finishTimeSec,
        gapMeters: nextGap,
      };
    }
  }

  public getHudState(): RaceHudState {
    return {
      phase: this.phase,
      countdownSec: Math.ceil(Math.max(0, this.countdownRemainingSec)),
      goFlashTimer: this.goFlashTimer,
      playerPosition: this.player?.position ?? 1,
      totalRacers: this.racers.length,
      standings: this.standingsCache,
    };
  }

  public getMinimapBlips(): MiniMapBlip[] {
    const blips = this.minimapBlipsCache;
    blips.length = 0;
    this.traffic.appendMinimapBlips(blips);
    for (let i = 0; i < this.racers.length; i++) {
      const r = this.racers[i];
      if (r.isPlayer) continue;
      blips.push({
        id: r.id,
        x: r.physics.state.x,
        z: r.physics.state.z,
        kind: 'rival',
        colorHex: r.spec.visual.paintColor,
      });
    }
    this.pursuit.appendMinimapBlips(blips);
    return blips;
  }
}
