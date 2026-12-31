import type { VehiclePhysics } from '../physics/VehiclePhysics';

export interface ProjectileSlot {
  active: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  age: number;
  maxAge: number;
  damage: number;
}

export interface ProjectileHitEvent {
  readonly targetId: string;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly normalX: number;
  readonly normalZ: number;
}

export interface ProjectileTargetBody {
  readonly id: string;
  readonly physics: VehiclePhysics;
  readonly halfW: number;
  readonly halfL: number;
}

export const MAX_PROJECTILES = 64;

/**
 * Pure-domain pooled projectile & hit solver (runs identically in Node headless sims & browser).
 * Uses zero per-frame allocations and sweeps each bullet against all active competitor OBBs
 * (player + CPU rivals) for non-instant, progressive damage with spark impact coordinates.
 */
export class ProjectileSystem {
  public readonly slots: ProjectileSlot[] = [];
  private cursor = 0;
  private readonly targetCooldowns = new Map<string, number>();
  public totalShotsFired = 0;
  public totalHits = 0;
  public readonly recentHits: ProjectileHitEvent[] = [];

  constructor() {
    for (let i = 0; i < MAX_PROJECTILES; i++) {
      this.slots.push({
        active: false,
        x: 0,
        y: -50,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        age: 0,
        maxAge: 1.0,
        damage: 3.5,
      });
    }
  }

  public clear(): void {
    for (let i = 0; i < MAX_PROJECTILES; i++) {
      this.slots[i].active = false;
    }
    this.targetCooldowns.clear();
    this.totalShotsFired = 0;
    this.totalHits = 0;
    this.recentHits.length = 0;
  }

  public spawnShot(
    originX: number,
    originY: number,
    originZ: number,
    targetX: number,
    targetY: number,
    targetZ: number,
    hitProbability: number,
    damage: number,
    accuracyFactor = 1.0,
    instabilityPenalty = 0.0
  ): void {
    const slot = this.slots[this.cursor];
    this.cursor = (this.cursor + 1) % MAX_PROJECTILES;

    const dx = targetX - originX;
    const dy = targetY - originY;
    const dz = targetZ - originZ;
    const horizLen = Math.max(0.5, Math.hypot(dx, dz));

    // Distance falloff: close engagement (<16m) stays dangerous, long range (>45m) degrades naturally
    const distFactor = Math.max(0.32, Math.min(1.0, 1.0 - (horizLen - 14) / 68));
    const effectiveHitProb = Math.max(
      0.04,
      Math.min(0.42, hitProbability * distFactor * Math.max(0.25, Math.min(1.0, accuracyFactor)) * (1 - Math.min(0.75, instabilityPenalty)))
    );

    // Realistic dynamic dispersion: even intended hits carry angular spread (no laser locks)
    const isIntentionalHit = Math.random() < effectiveHitProb;
    const baseSpread = isIntentionalHit
      ? 0.036 + instabilityPenalty * 0.055 + (horizLen / 64) * 0.018
      : 0.095 + Math.random() * 0.095 + instabilityPenalty * 0.07;
    const dirSign = Math.random() < 0.5 ? -1 : 1;
    const baseAngle =
      Math.atan2(dx, dz) +
      (isIntentionalHit ? (Math.random() - 0.5) * 2 * baseSpread : dirSign * baseSpread);
    const elevAngle = Math.atan2(dy, horizLen) + (Math.random() - 0.5) * (isIntentionalHit ? 0.032 : 0.055);

    const speed = 110; // crisp visible tracer bolt speed (m/s)
    const cosE = Math.cos(elevAngle);

    slot.active = true;
    slot.x = originX;
    slot.y = originY;
    slot.z = originZ;
    slot.vx = Math.sin(baseAngle) * cosE * speed;
    slot.vy = Math.sin(elevAngle) * speed;
    slot.vz = Math.cos(baseAngle) * cosE * speed;
    slot.age = 0;
    slot.maxAge = 0.85;
    slot.damage = damage;
    this.totalShotsFired += 1;
  }

  public step(dt: number, targets: readonly ProjectileTargetBody[]): void {
    const safeDt = Math.min(0.05, Math.max(0.0001, dt));
    this.recentHits.length = 0;

    for (const [tid, cd] of this.targetCooldowns.entries()) {
      const next = cd - safeDt;
      if (next <= 0) {
        this.targetCooldowns.delete(tid);
      } else {
        this.targetCooldowns.set(tid, next);
      }
    }

    const minGroundY = targets.length > 0 ? targets[0].physics.state.y - 4.0 : -10;

    for (let i = 0; i < MAX_PROJECTILES; i++) {
      const p = this.slots[i];
      if (!p.active) continue;

      p.age += safeDt;
      if (p.age >= p.maxAge) {
        p.active = false;
        continue;
      }

      p.x += p.vx * safeDt;
      p.y += p.vy * safeDt;
      p.z += p.vz * safeDt;

      // Ground miss cull
      if (p.y < minGroundY) {
        p.active = false;
        continue;
      }

      // Sweep projectile against all active race competitors' OBBs (player & CPU rivals)
      for (let t = 0; t < targets.length; t++) {
        const tgt = targets[t];
        const ts = tgt.physics.state;
        if (ts.isDestroyed) continue;
        if (p.y < ts.y + 0.08 || p.y > ts.y + 1.62) continue;

        const relX = p.x - ts.x;
        const relZ = p.z - ts.z;
        if (relX * relX + relZ * relZ > 16) continue;

        const sinY = Math.sin(ts.yaw);
        const cosY = Math.cos(ts.yaw);
        const localRight = relX * cosY - relZ * sinY;
        const localFwd = -relX * sinY - relZ * cosY;

        if (Math.abs(localRight) <= tgt.halfW + 0.14 && Math.abs(localFwd) <= tgt.halfL + 0.16) {
          p.active = false;
          this.totalHits += 1;
          const bSpeed = Math.max(1, Math.hypot(p.vx, p.vz));
          const nx = -p.vx / bSpeed;
          const nz = -p.vz / bSpeed;

          if ((this.targetCooldowns.get(tgt.id) ?? 0) <= 0) {
            tgt.physics.applyProjectileDamage(p.damage, p.x, p.z);
            this.targetCooldowns.set(tgt.id, 0.14);
          }
          this.recentHits.push({
            targetId: tgt.id,
            x: p.x,
            y: p.y,
            z: p.z,
            normalX: nx,
            normalZ: nz,
          });
          break;
        }
      }
    }
  }
}
