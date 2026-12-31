import * as THREE from 'three';
import type { VehiclePhysicsState } from '../types';
import type { ProceduralTextureSet } from './ProceduralTextures';

interface ParticleSlot {
  active: boolean;
  age: number;
  maxAge: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  sizeStart: number;
  sizeEnd: number;
  kind: 'smoke' | 'exhaust' | 'mist' | 'spark' | 'debris' | 'fire' | 'dark_smoke';
}

const _dummy = new THREE.Object3D();
const _color = new THREE.Color();
const _tmpPos = new THREE.Vector3();

/**
 * Zero-GC reactive particle pool (`InstancedMesh` billboard planes):
 * - Tire drift smoke emitted directly from slipping/locked wheels ONLY during slip
 * - Subtle exhaust vapor smoke emitted from rear pipes under throttle/idle
 * - Subtle night-air velocity mist motes at high speeds (> 100 km/h)
 */
export class VehicleEffects {
  public readonly mesh: THREE.InstancedMesh;
  private readonly slots: ParticleSlot[] = [];
  private readonly maxParticles: number;
  private activeBudget: number;
  private cursor = 0;

  private tireSpawnAccum = 0;
  private exhaustSpawnAccum = 0;
  private mistSpawnAccum = 0;
  private scrapeSpawnAccum = 0;
  private damageSmokeAccum = 0;
  private lastCollisionCount = 0;
  private explosionPlayed = false;

  private readonly disposables: Array<THREE.BufferGeometry | THREE.Material> = [];
  private slotWasVisible: Uint8Array;
  private activeCount = 0;
  private buffersDirty = false;
  private highWaterSlot = 0;

  constructor(textures: ProceduralTextureSet, maxParticles = 150, initialBudget = 96) {
    this.maxParticles = maxParticles;
    this.activeBudget = Math.min(maxParticles, initialBudget);
    this.slotWasVisible = new Uint8Array(maxParticles);

    const geo = new THREE.PlaneGeometry(1, 1);
    const mat = new THREE.MeshBasicMaterial({
      map: textures.smokePuffMap,
      transparent: true,
      opacity: 0.56,
      depthWrite: false,
      color: 0xffffff,
    });

    this.mesh = new THREE.InstancedMesh(geo, mat, maxParticles);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 4;

    for (let i = 0; i < maxParticles; i++) {
      this.slots.push({
        active: false,
        age: 0,
        maxAge: 1,
        x: 0,
        y: -100,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        sizeStart: 0.3,
        sizeEnd: 1.0,
        kind: 'smoke',
      });
      _dummy.position.set(0, -100, 0);
      _dummy.scale.set(0, 0, 0);
      _dummy.updateMatrix();
      this.mesh.setMatrixAt(i, _dummy.matrix);
      _color.setHex(0xcbd5e1);
      this.mesh.setColorAt(i, _color);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;

    this.disposables.push(geo, mat);
  }

  public setBudget(budget: number): void {
    this.activeBudget = Math.max(24, Math.min(this.maxParticles, budget));
    if (this.cursor >= this.activeBudget) {
      this.cursor = 0;
    }
  }

  public clear(): void {
    let anyHidden = false;
    for (let i = 0; i < this.maxParticles; i++) {
      this.slots[i].active = false;
      if (this.slotWasVisible[i]) {
        this.slotWasVisible[i] = 0;
        _dummy.position.set(0, -100, 0);
        _dummy.scale.set(0, 0, 0);
        _dummy.updateMatrix();
        this.mesh.setMatrixAt(i, _dummy.matrix);
        anyHidden = true;
      }
    }
    if (anyHidden) {
      this.mesh.instanceMatrix.needsUpdate = true;
    }
    this.activeCount = 0;
    this.highWaterSlot = 0;
    this.buffersDirty = false;
    this.lastCollisionCount = 0;
    this.explosionPlayed = false;
    this.damageSmokeAccum = 0;
  }

  private spawn(
    kind: ParticleSlot['kind'],
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    sizeStart: number,
    sizeEnd: number,
    maxAge: number
  ): void {
    const idx = this.cursor;
    const slot = this.slots[idx];
    this.cursor = (idx + 1) % this.activeBudget;
    if (!slot.active) {
      this.activeCount += 1;
    }
    if (idx + 1 > this.highWaterSlot) {
      this.highWaterSlot = idx + 1;
    }
    slot.active = true;
    slot.kind = kind;
    slot.age = 0;
    slot.maxAge = maxAge;
    slot.x = x;
    slot.y = y;
    slot.z = z;
    slot.vx = vx;
    slot.vy = vy;
    slot.vz = vz;
    slot.sizeStart = sizeStart;
    slot.sizeEnd = sizeEnd;
    this.buffersDirty = true;
  }

  /**
   * Emits directional impact sparks or dark smoke bursts from secondary police combat / bullet hits
   * inside the existing shared InstancedMesh pool (zero extra draw calls).
   */
  public emitBurst(
    kind: ParticleSlot['kind'],
    x: number,
    y: number,
    z: number,
    nx: number,
    nz: number,
    count: number,
    speedScale = 1.0
  ): void {
    for (let i = 0; i < count; i++) {
      const spd = (3.5 + Math.random() * 7.5) * speedScale;
      this.spawn(
        kind,
        x + (Math.random() - 0.5) * 0.35,
        y + (Math.random() - 0.5) * 0.25,
        z + (Math.random() - 0.5) * 0.35,
        nx * spd + (Math.random() - 0.5) * 5.2,
        1.8 + Math.random() * 4.0 * speedScale,
        nz * spd + (Math.random() - 0.5) * 5.2,
        kind === 'spark' ? 0.18 : 0.34,
        kind === 'spark' ? 0.05 : 1.05,
        kind === 'spark' ? 0.20 + Math.random() * 0.20 : 0.45 + Math.random() * 0.35
      );
    }
  }

  public emitExplosion(x: number, y: number, z: number): void {
    for (let i = 0; i < 14; i++) {
      const ang = Math.random() * Math.PI * 2;
      const spd = 2.0 + Math.random() * 6.5;
      this.spawn(
        'fire',
        x + (Math.random() - 0.5) * 1.1,
        y + 0.55 + Math.random() * 0.5,
        z + (Math.random() - 0.5) * 1.4,
        Math.cos(ang) * spd * 0.65,
        2.4 + Math.random() * 4.8,
        Math.sin(ang) * spd * 0.65,
        0.85 + Math.random() * 0.5,
        2.4 + Math.random() * 1.2,
        0.38 + Math.random() * 0.32
      );
    }
    for (let i = 0; i < 10; i++) {
      const ang = Math.random() * Math.PI * 2;
      const spd = 1.4 + Math.random() * 4.5;
      this.spawn(
        'dark_smoke',
        x + (Math.random() - 0.5) * 1.3,
        y + 0.7 + Math.random() * 0.5,
        z + (Math.random() - 0.5) * 1.5,
        Math.cos(ang) * spd * 0.45,
        2.0 + Math.random() * 3.4,
        Math.sin(ang) * spd * 0.45,
        0.95 + Math.random() * 0.4,
        3.2 + Math.random() * 1.3,
        1.15 + Math.random() * 0.85
      );
    }
    this.emitBurst('spark', x, y + 0.75, z, 0, 0, 12, 1.25);
  }

  public emitDamageSmoke(x: number, y: number, z: number, isDestroyed: boolean): void {
    this.spawn(
      'dark_smoke',
      x + (Math.random() - 0.5) * 0.4,
      y + 0.95,
      z + (Math.random() - 0.5) * 0.4,
      (Math.random() - 0.5) * 0.9,
      1.3 + Math.random() * 1.4,
      (Math.random() - 0.5) * 0.9,
      0.46,
      1.95,
      0.9 + Math.random() * 0.6
    );
    if (isDestroyed && Math.random() < 0.65) {
      this.spawn(
        'fire',
        x + (Math.random() - 0.5) * 0.35,
        y + 0.8,
        z + (Math.random() - 0.5) * 0.35,
        (Math.random() - 0.5) * 0.6,
        1.1 + Math.random() * 1.3,
        (Math.random() - 0.5) * 0.6,
        0.38,
        0.92,
        0.28 + Math.random() * 0.18
      );
    }
  }

  public update(
    dt: number,
    state: VehiclePhysicsState,
    camera: THREE.PerspectiveCamera
  ): void {
    const safeDt = Math.min(dt, 0.05);
    const sinY = Math.sin(state.yaw);
    const cosY = Math.cos(state.yaw);
    const fwdX = -sinY;
    const fwdZ = -cosY;
    const rightX = cosY;
    const rightZ = -sinY;

    // 1. Tire drift / lockup smoke (strictly tied to real wheel slipRatio)
    this.tireSpawnAccum += safeDt;
    const isSlipping =
      state.speed > 4.5 &&
      (state.wheels[2].slipRatio > 0.54 ||
        state.wheels[3].slipRatio > 0.54 ||
        state.isDrifting);

    if (isSlipping && this.tireSpawnAccum >= 0.032) {
      this.tireSpawnAccum = 0;
      for (let i = 2; i < 4; i++) {
        const w = state.wheels[i];
        if (w.slipRatio <= 0.48 && !state.isDrifting) continue;
        _tmpPos.set(w.localX, 0.14, w.localZ);
        _tmpPos.applyAxisAngle(THREE.Object3D.DEFAULT_UP, state.yaw);
        const wx = state.x + _tmpPos.x + (Math.random() - 0.5) * 0.25;
        const wz = state.z + _tmpPos.z + (Math.random() - 0.5) * 0.25;
        const intensity = Math.min(1, w.slipRatio);
        this.spawn(
          'smoke',
          wx,
          state.y + 0.16,
          wz,
          state.vx * 0.12 + (Math.random() - 0.5) * 1.4,
          0.65 + Math.random() * 0.7,
          state.vz * 0.12 + (Math.random() - 0.5) * 1.4,
          0.38 + intensity * 0.22,
          1.45 + intensity * 1.1,
          0.65 + Math.random() * 0.4
        );
      }
    }

    // 2. Subtle exhaust vapor/smoke during acceleration (aligned with dual trapezoidal outlets)
    this.exhaustSpawnAccum += safeDt;
    if (state.throttleActive > 0.35 && !state.reversing && this.exhaustSpawnAccum >= 0.065) {
      this.exhaustSpawnAccum = 0;
      const side = Math.random() < 0.5 ? -0.62 : 0.62;
      const ex = state.x + rightX * side - fwdX * 2.34;
      const ez = state.z + rightZ * side - fwdZ * 2.34;
      this.spawn(
        'exhaust',
        ex,
        state.y + 0.46 + state.heave,
        ez,
        state.vx * 0.25 - fwdX * 2.4 + (Math.random() - 0.5) * 0.45,
        0.25 + Math.random() * 0.3,
        state.vz * 0.25 - fwdZ * 2.4 + (Math.random() - 0.5) * 0.45,
        0.16,
        0.65 + state.throttleActive * 0.25,
        0.38 + Math.random() * 0.22
      );
    }

    // 3. Subtle night-air speed motes when flying > 100 km/h
    this.mistSpawnAccum += safeDt;
    if (state.speed > 28 && this.mistSpawnAccum >= 0.055) {
      this.mistSpawnAccum = 0;
      const sideSpread = (Math.random() - 0.5) * 18;
      const height = 0.8 + Math.random() * 5.2;
      const ahead = 24 + Math.random() * 14;
      this.spawn(
        'mist',
        state.x + fwdX * ahead + rightX * sideSpread,
        height,
        state.z + fwdZ * ahead + rightZ * sideSpread,
        0,
        0.05,
        0,
        0.18,
        0.28,
        0.75
      );
    }

    // 4. Collision metallic sparks & concrete dust/debris bursts (zero extra draw calls)
    const newHit = state.collisionCount > this.lastCollisionCount;
    if (newHit || (state.activeCollision && state.impactSeverity > 0.08)) {
      this.lastCollisionCount = state.collisionCount;
      const sev = Math.max(0.18, Math.min(1, state.impactSeverity || 0.35));
      const sparkCount = newHit ? Math.round(7 + sev * 10) : 2;
      const debrisCount = newHit ? Math.round(4 + sev * 6) : 1;
      const px = state.impactPosX;
      const py = state.y + 0.45;
      const pz = state.impactPosZ;
      const nx = state.impactNormalX;
      const nz = state.impactNormalZ;

      for (let s = 0; s < sparkCount; s++) {
        const spread = (Math.random() - 0.5) * 8.5;
        const speedBoost = 4 + Math.random() * 9 * sev;
        this.spawn(
          'spark',
          px + (Math.random() - 0.5) * 0.25,
          py + (Math.random() - 0.5) * 0.2,
          pz + (Math.random() - 0.5) * 0.25,
          state.vx * 0.35 + nx * speedBoost + spread,
          2.2 + Math.random() * 4.8 * sev,
          state.vz * 0.35 + nz * speedBoost + (Math.random() - 0.5) * 8.5,
          0.19,
          0.05,
          0.22 + Math.random() * 0.23
        );
      }

      for (let d = 0; d < debrisCount; d++) {
        this.spawn(
          'debris',
          px + (Math.random() - 0.5) * 0.45,
          py + (Math.random() - 0.5) * 0.25,
          pz + (Math.random() - 0.5) * 0.45,
          state.vx * 0.22 + nx * (2 + Math.random() * 4) + (Math.random() - 0.5) * 3.5,
          1.4 + Math.random() * 2.5,
          state.vz * 0.22 + nz * (2 + Math.random() * 4) + (Math.random() - 0.5) * 3.5,
          0.32 + sev * 0.22,
          1.15 + sev * 0.75,
          0.45 + Math.random() * 0.35
        );
      }
    }

    // 5. Continuous scraping sparks while body/roof slides overturned on asphalt
    this.scrapeSpawnAccum += safeDt;
    if (Math.abs(state.rollAngle) > 1.1 && state.speed > 1.5 && this.scrapeSpawnAccum >= 0.04) {
      this.scrapeSpawnAccum = 0;
      const sx = state.x + (Math.random() - 0.5) * 1.1;
      const sz = state.z + (Math.random() - 0.5) * 1.8;
      this.spawn(
        'spark',
        sx,
        state.y + 0.16,
        sz,
        state.vx * 0.18 + (Math.random() - 0.5) * 3.5,
        1.4 + Math.random() * 2.2,
        state.vz * 0.18 + (Math.random() - 0.5) * 3.5,
        0.16,
        0.04,
        0.22 + Math.random() * 0.18
      );
    }

    // 6. Controlled one-shot explosion burst on vehicle destruction (zero extra draw calls!)
    if (state.isDestroyed && !this.explosionPlayed) {
      this.explosionPlayed = true;
      const ex = state.x;
      const ey = state.y + 0.95 + (state.bounceY ?? 0);
      const ez = state.z;
      for (let i = 0; i < 20; i++) {
        const ang = Math.random() * Math.PI * 2;
        const spd = 2.0 + Math.random() * 7.5;
        this.spawn(
          'fire',
          ex + (Math.random() - 0.5) * 1.4,
          ey + (Math.random() - 0.5) * 0.5,
          ez + (Math.random() - 0.5) * 2.0,
          Math.cos(ang) * spd * 0.7,
          2.6 + Math.random() * 5.2,
          Math.sin(ang) * spd * 0.7,
          0.95 + Math.random() * 0.6,
          2.6 + Math.random() * 1.4,
          0.42 + Math.random() * 0.36
        );
      }
      for (let i = 0; i < 16; i++) {
        const ang = Math.random() * Math.PI * 2;
        const spd = 1.5 + Math.random() * 5.5;
        this.spawn(
          'dark_smoke',
          ex + (Math.random() - 0.5) * 1.6,
          ey + 0.3 + Math.random() * 0.6,
          ez + (Math.random() - 0.5) * 2.2,
          Math.cos(ang) * spd * 0.5,
          2.2 + Math.random() * 3.8,
          Math.sin(ang) * spd * 0.5,
          1.1 + Math.random() * 0.5,
          3.8 + Math.random() * 1.5,
          1.4 + Math.random() * 1.0
        );
      }
      for (let i = 0; i < 22; i++) {
        const ang = Math.random() * Math.PI * 2;
        const spd = 5.0 + Math.random() * 12.0;
        this.spawn(
          'spark',
          ex + (Math.random() - 0.5) * 1.0,
          ey,
          ez + (Math.random() - 0.5) * 1.5,
          Math.cos(ang) * spd,
          4.5 + Math.random() * 7.5,
          Math.sin(ang) * spd,
          0.24,
          0.06,
          0.45 + Math.random() * 0.45
        );
      }
    }
    if (!state.isDestroyed && this.explosionPlayed) {
      this.explosionPlayed = false;
    }

    // 7. Continuous engine smoke (severe/critical damage) & smoldering wreck flames (destroyed)
    this.damageSmokeAccum += safeDt;
    const dmg = state.damage ?? 0;
    const smokeInterval = state.isDestroyed ? 0.055 : dmg >= 75 ? 0.075 : dmg >= 45 ? 0.14 : 999;
    if (this.damageSmokeAccum >= smokeInterval) {
      this.damageSmokeAccum = 0;
      const hx = state.x + fwdX * 0.9 + (Math.random() - 0.5) * 0.5;
      const hz = state.z + fwdZ * 0.9 + (Math.random() - 0.5) * 0.5;
      this.spawn(
        'dark_smoke',
        hx,
        state.y + 0.95 + (state.bounceY ?? 0),
        hz,
        state.vx * 0.15 + (Math.random() - 0.5) * 1.0,
        1.4 + Math.random() * 1.6,
        state.vz * 0.15 + (Math.random() - 0.5) * 1.0,
        0.48 + (dmg / 100) * 0.35,
        2.1 + (dmg / 100) * 1.2,
        1.0 + Math.random() * 0.7
      );
      if (state.isDestroyed) {
        this.spawn(
          'fire',
          hx + (Math.random() - 0.5) * 0.4,
          state.y + 0.85 + (state.bounceY ?? 0),
          hz + (Math.random() - 0.5) * 0.4,
          (Math.random() - 0.5) * 0.8,
          1.2 + Math.random() * 1.6,
          (Math.random() - 0.5) * 0.8,
          0.42,
          1.05,
          0.32 + Math.random() * 0.22
        );
      }
    }

    // Integrate & billboard ONLY active particles (zero wasted CPU/GPU uploads on idle frames)
    if (this.activeCount <= 0 && !this.buffersDirty) {
      return;
    }

    const camQuat = camera.quaternion;
    const scanLimit = this.buffersDirty
      ? Math.min(this.maxParticles, Math.max(this.highWaterSlot, this.activeBudget))
      : Math.min(this.maxParticles, Math.max(this.highWaterSlot, 1));
    let matrixDirty = false;
    let colorDirty = false;
    let nextHighWater = 0;

    for (let i = 0; i < scanLimit; i++) {
      const slot = this.slots[i];
      if (!slot.active) {
        if (this.slotWasVisible[i]) {
          this.slotWasVisible[i] = 0;
          _dummy.position.set(0, -100, 0);
          _dummy.scale.set(0, 0, 0);
          _dummy.updateMatrix();
          this.mesh.setMatrixAt(i, _dummy.matrix);
          matrixDirty = true;
        }
        continue;
      }

      slot.age += safeDt;
      if (slot.age >= slot.maxAge) {
        slot.active = false;
        this.activeCount = Math.max(0, this.activeCount - 1);
        if (this.slotWasVisible[i]) {
          this.slotWasVisible[i] = 0;
          _dummy.position.set(0, -100, 0);
          _dummy.scale.set(0, 0, 0);
          _dummy.updateMatrix();
          this.mesh.setMatrixAt(i, _dummy.matrix);
          matrixDirty = true;
        }
        continue;
      }

      nextHighWater = i + 1;
      this.slotWasVisible[i] = 1;

      if (slot.kind === 'spark') {
        slot.vy -= 14.5 * safeDt;
      } else if (slot.kind === 'debris') {
        slot.vy -= 3.8 * safeDt;
      }
      slot.x += slot.vx * safeDt;
      slot.y += slot.vy * safeDt;
      slot.z += slot.vz * safeDt;
      if ((slot.kind === 'spark' || slot.kind === 'debris') && slot.y < state.y + 0.06) {
        slot.y = state.y + 0.06;
        slot.vy *= -0.32;
      }
      const drag = slot.kind === 'spark' ? 1.1 : 2.2;
      slot.vx *= 1 - Math.min(1, safeDt * drag);
      slot.vz *= 1 - Math.min(1, safeDt * drag);

      const t = slot.age / slot.maxAge;
      const fade = slot.kind === 'spark' ? Math.max(0, 1 - t * t) : Math.sin(Math.min(1, t) * Math.PI);
      const scale = THREE.MathUtils.lerp(slot.sizeStart, slot.sizeEnd, Math.pow(t, 0.72));

      _dummy.position.set(slot.x, slot.y, slot.z);
      _dummy.quaternion.copy(camQuat);
      _dummy.scale.set(scale * fade + 0.01, scale * fade + 0.01, 1);
      _dummy.updateMatrix();
      this.mesh.setMatrixAt(i, _dummy.matrix);
      matrixDirty = true;

      if (slot.kind === 'smoke') {
        _color.setRGB(0.76 * (1 - t * 0.25), 0.84 * (1 - t * 0.22), 0.94 * (1 - t * 0.18));
      } else if (slot.kind === 'exhaust') {
        _color.setRGB(0.45, 0.62, 0.84);
      } else if (slot.kind === 'spark') {
        _color.setRGB(1.0, Math.max(0.28, 0.86 - t * 0.56), Math.max(0.05, 0.28 - t * 0.25));
      } else if (slot.kind === 'debris') {
        const g = 0.52 * (1 - t * 0.35);
        _color.setRGB(g * 1.02, g, g * 0.96);
      } else if (slot.kind === 'fire') {
        _color.setRGB(1.0, Math.max(0.18, 0.82 - t * 0.68), Math.max(0.02, 0.22 - t * 0.20));
      } else if (slot.kind === 'dark_smoke') {
        const s = 0.14 + t * 0.10;
        _color.setRGB(s, s * 0.96, s * 0.94);
      } else {
        _color.setRGB(0.55, 0.78, 0.98);
      }
      this.mesh.setColorAt(i, _color);
      colorDirty = true;
    }

    this.highWaterSlot = nextHighWater;
    this.buffersDirty = false;
    if (matrixDirty) this.mesh.instanceMatrix.needsUpdate = true;
    if (colorDirty && this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }

  public dispose(): void {
    this.disposables.forEach((d) => d.dispose());
  }
}
