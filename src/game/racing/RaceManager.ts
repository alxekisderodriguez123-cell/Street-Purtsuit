import { resolveVehiclePairCollisions, type CombatVehicleBody } from '../physics/VehicleCombatSolver';
import { VehiclePhysics } from '../physics/VehiclePhysics';
import { PursuitManager } from '../pursuit/PursuitManager';
import { TrafficManager } from '../traffic/TrafficManager';
import type {
  MiniMapBlip,
  RaceHudState,
  RacePhase,
  RaceStandingEntry,
  VehicleInput,
} from '../types';
import { getVehicleSpec, PLAYER_EXOTIC_SPEC, type VehicleSpec } from '../vehicles/VehicleCatalog';
import type { TrackLayout } from '../world/TrackLayout';
import { CpuDriver, type RacerNeighborSnapshot } from './CpuDriver';
import { buildDefaultRaceConfig, type RaceConfig } from './RaceConfig';

export interface RacerEntity {
  readonly id: string;
  readonly isPlayer: boolean;
  readonly driverLabel: string;
  readonly spec: VehicleSpec;
  readonly physics: VehiclePhysics;
  readonly cpu: CpuDriver | null;
  readonly trackHint: { idx: number };
  distanceAlong: number;
  progress: number;
  lateralOffset: number;
  roadY: number;
  roadSlope: number;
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

  private readonly neighborSnapshots: RacerNeighborSnapshot[] = [];
  private readonly occupiedPositions: Array<{ x: number; z: number }> = [];
  private readonly allCombatBodies: CombatVehicleBody[] = [];
  private readonly cpuOverturnTimers = new Map<string, number>();
  private standingsCache: RaceStandingEntry[] = [];

  constructor(track: TrackLayout, initialConfig?: RaceConfig) {
    this.track = track;
    this.config = initialConfig ?? buildDefaultRaceConfig(PLAYER_EXOTIC_SPEC.id, 3, 'normal');
    this.pursuit = new PursuitManager(this.track, this.config.difficulty);
    this.traffic = new TrafficManager(this.track);
    this.setupRace(this.config);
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
    const pInfo = this.track.getProgressInfo(playerPose.x, playerPose.z, playerHint);

    this.racers.push({
      id: 'player',
      isPlayer: true,
      driverLabel: 'Tú',
      spec: playerSpec,
      physics: playerPhysics,
      cpu: null,
      trackHint: playerHint,
      distanceAlong: pInfo.distanceAlong,
      progress: pInfo.progress,
      lateralOffset: pInfo.lateralOffset,
      roadY: pInfo.roadY,
      roadSlope: pInfo.roadSlope,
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
      const info = this.track.getProgressInfo(pose.x, pose.z, hint);
      const cpu = new CpuDriver(op.id, op.personality, config.difficulty, op.preferredLaneFrac);

      this.racers.push({
        id: op.id,
        isPlayer: false,
        driverLabel: op.driverLabel,
        spec,
        physics: phys,
        cpu,
        trackHint: hint,
        distanceAlong: info.distanceAlong,
        progress: info.progress,
        lateralOffset: info.lateralOffset,
        roadY: info.roadY,
        roadSlope: info.roadSlope,
        position: idx + 1,
        finished: false,
        finishTimeSec: null,
        topSpeedKmh: 0,
      });
    });

    // Reset police pursuit (dormant until GO!) and seed two-way traffic further ahead down the avenue
    this.pursuit.reset(config.difficulty);
    this.occupiedPositions.length = 0;
    for (let i = 0; i < this.racers.length; i++) {
      this.occupiedPositions.push({
        x: this.racers[i].physics.state.x,
        z: this.racers[i].physics.state.z,
      });
    }
    this.traffic.seedInitial(this.player.distanceAlong, this.occupiedPositions);

    this.recomputeStandings();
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

    // 1. Build shared obstacle/neighbor snapshots (rivals + police + active two-way traffic)
    this.neighborSnapshots.length = 0;
    this.occupiedPositions.length = 0;
    for (let i = 0; i < this.racers.length; i++) {
      const r = this.racers[i];
      this.neighborSnapshots.push({
        id: r.id,
        x: r.physics.state.x,
        z: r.physics.state.z,
        distanceAlong: r.distanceAlong,
        lateralOffset: r.lateralOffset,
        speed: r.physics.state.speed,
        isOncoming: false,
      });
      this.occupiedPositions.push({ x: r.physics.state.x, z: r.physics.state.z });
    }
    for (let i = 0; i < this.pursuit.units.length; i++) {
      const u = this.pursuit.units[i];
      this.neighborSnapshots.push({
        id: u.id,
        x: u.physics.state.x,
        z: u.physics.state.z,
        distanceAlong: u.distanceAlong,
        lateralOffset: u.lateralOffset,
        speed: u.physics.state.speed,
        isOncoming: false,
      });
      if (!u.wrecked) {
        this.occupiedPositions.push({ x: u.physics.state.x, z: u.physics.state.z });
      }
    }
    for (let i = 0; i < this.traffic.units.length; i++) {
      const t = this.traffic.units[i];
      this.neighborSnapshots.push({
        id: t.id,
        x: t.physics.state.x,
        z: t.physics.state.z,
        distanceAlong: t.distanceAlong,
        lateralOffset: t.lateralOffset,
        speed: t.physics.state.speed,
        isOncoming: t.direction === -1,
      });
    }

    // 2. Step all 4 race competitors (Player + 3 CPU opponents)
    for (let i = 0; i < this.racers.length; i++) {
      const r = this.racers[i];
      const info = this.track.getProgressInfo(r.physics.state.x, r.physics.state.z, r.trackHint);

      // Auto-recover overturned/wrecked CPU competitors after 3.2s so racing pack stays active
      if (!r.isPlayer && !r.finished) {
        const rs = r.physics.state;
        if (rs.isOverturned || rs.isDestroyed || Math.abs(rs.rollAngle) > 0.9) {
          const timer = (this.cpuOverturnTimers.get(r.id) ?? 0) + safeDt;
          if (timer >= CPU_RECOVERY_DELAY_SEC) {
            this.cpuOverturnTimers.delete(r.id);
            const safePt = this.track.getPointAtDistance(r.distanceAlong);
            const safeInfo = this.track.getProgressInfo(safePt.x, safePt.z, r.trackHint);
            r.physics.recoverFromRollover(safePt.x, safePt.z, safeInfo.tangentYaw);
            r.physics.state.damage = Math.min(60, r.physics.state.damage * 0.45);
            r.physics.state.isDestroyed = false;
            r.physics.state.y = safeInfo.roadY;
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
            this.neighborSnapshots,
            r.distanceAlong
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
            this.neighborSnapshots,
            r.distanceAlong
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
        info.surface,
        (x, z, yaw, hw, hl) => this.track.resolveCollision(x, z, yaw, hw, hl, r.trackHint)
      );

      const postInfo = this.track.getProgressInfo(r.physics.state.x, r.physics.state.z, r.trackHint);
      r.distanceAlong = postInfo.distanceAlong;
      r.progress = postInfo.progress;
      r.lateralOffset = postInfo.lateralOffset;
      r.roadY = postInfo.roadY;
      r.roadSlope = postInfo.roadSlope;

      const absKmh = Math.abs(r.physics.state.speedKmh);
      if (absKmh > r.topSpeedKmh) r.topSpeedKmh = absKmh;

      if (!r.finished && postInfo.finished && this.phase === 'racing') {
        r.finished = true;
        r.finishTimeSec = this.elapsedRaceSec;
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

    // 4. Step integrated Police Pursuit targeting ALL competitors (player + CPU rivals)
    this.pursuit.stepUnits(
      safeDt,
      this.racers,
      this.elapsedRaceSec,
      this.occupiedPositions,
      muzzleWorldResolver
    );

    // 5. Unified VehicleCombatSolver across racers + police + two-way traffic
    this.allCombatBodies.length = 0;
    for (let i = 0; i < this.racers.length; i++) {
      const r = this.racers[i];
      this.allCombatBodies.push({
        id: r.id,
        spec: r.spec,
        physics: r.physics,
        isHeavyUnit: false,
      });
    }
    for (let i = 0; i < this.pursuit.units.length; i++) {
      const u = this.pursuit.units[i];
      this.allCombatBodies.push({
        id: u.id,
        spec: u.spec,
        physics: u.physics,
        isHeavyUnit: u.category === 'heavy_suv',
      });
    }
    for (let i = 0; i < this.traffic.units.length; i++) {
      const t = this.traffic.units[i];
      this.allCombatBodies.push({
        id: t.id,
        spec: t.combatSpec,
        physics: t.physics,
        isHeavyUnit: t.category === 'box_truck',
      });
    }
    resolveVehiclePairCollisions(this.allCombatBodies);

    // 6. Post-collision pursuit takedowns, explosions, wreck cleanup & multi-target projectile sweep
    this.pursuit.stepPostCollision(safeDt, this.racers);

    // 7. Update live route-relative standings
    this.recomputeStandings();
  }

  private recomputeStandings(): void {
    const sorted = [...this.racers].sort((a, b) => {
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

    const leaderDist = sorted.length > 0 ? sorted[0].distanceAlong : 0;
    this.standingsCache = sorted.map((r, idx) => {
      r.position = idx + 1;
      return {
        id: r.id,
        vehicleId: r.spec.id,
        displayName: r.spec.displayName,
        driverLabel: r.driverLabel,
        isPlayer: r.isPlayer,
        colorHex: r.spec.visual.paintColor,
        position: idx + 1,
        progress: r.progress,
        distanceMeters: Math.round(r.distanceAlong),
        speedKmh: Math.abs(Math.round(r.physics.state.speedKmh)),
        finished: r.finished,
        finishTimeSec: r.finishTimeSec,
        gapMeters: Math.max(0, Math.round(leaderDist - r.distanceAlong)),
      };
    });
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
    const blips: MiniMapBlip[] = [];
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
