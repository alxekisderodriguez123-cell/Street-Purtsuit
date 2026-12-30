import * as THREE from 'three';
import type { VehiclePhysicsState } from '../types';

const _fwd = new THREE.Vector3();
const _right = new THREE.Vector3();
const _desiredPos = new THREE.Vector3();
const _desiredLook = new THREE.Vector3();
const _currentLook = new THREE.Vector3();
const _velDir = new THREE.Vector3();

function shortestAngleDiff(current: number, target: number): number {
  let diff = ((target - current + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return diff;
}

const FIXED_HERO_DIST = 5.45;
const FIXED_HERO_HEIGHT = 1.94;

export class ChaseCamera {
  private followYaw = 0;
  private smoothedPos = new THREE.Vector3(0, FIXED_HERO_HEIGHT, FIXED_HERO_DIST);
  private smoothedLook = new THREE.Vector3(0, 1.02, -9.0);
  private smoothedFov = 58;
  private smoothedRoll = 0;
  private smoothedSideOffset = 0;
  private smoothedHeave = 0;
  private smoothedOverturnLift = 0;
  private smoothedReversePull = 0;
  private shakePhase = 0;
  private initialized = false;

  public reset(state: VehiclePhysicsState, camera: THREE.PerspectiveCamera): void {
    this.followYaw = state.yaw;
    this.smoothedRoll = 0;
    this.smoothedSideOffset = 0;
    this.smoothedHeave = 0;
    this.smoothedOverturnLift = 0;
    this.smoothedReversePull = 0;
    this.smoothedFov = 58;
    this.shakePhase = 0;

    const sinY = Math.sin(state.yaw);
    const cosY = Math.cos(state.yaw);
    this.smoothedPos.set(
      state.x + sinY * FIXED_HERO_DIST,
      state.y + FIXED_HERO_HEIGHT,
      state.z + cosY * FIXED_HERO_DIST
    );
    this.smoothedLook.set(state.x - sinY * 9.0, state.y + 1.02, state.z - cosY * 9.0);

    camera.position.copy(this.smoothedPos);
    camera.fov = this.smoothedFov;
    camera.updateProjectionMatrix();
    camera.lookAt(this.smoothedLook);
    this.initialized = true;
  }

  public update(
    dt: number,
    state: VehiclePhysicsState,
    camera: THREE.PerspectiveCamera
  ): void {
    if (!this.initialized) {
      this.reset(state, camera);
      return;
    }

    const safeDt = Math.min(dt, 0.05);
    const speedRatio = THREE.MathUtils.clamp(state.speed / 62, 0, 1);

    let targetYaw = state.yaw;
    if (state.speed > 6 && state.localForwardSpeed > 2) {
      const velYaw = Math.atan2(-state.vx, -state.vz);
      const driftBlend = state.isDrifting ? 0.38 : 0.16;
      targetYaw = state.yaw + shortestAngleDiff(state.yaw, velYaw) * driftBlend;
    }

    const yawLambda = state.reversing
      ? 3.2
      : state.isDrifting
      ? 5.2
      : THREE.MathUtils.lerp(6.8, 8.8, speedRatio);
    const yawDiff = shortestAngleDiff(this.followYaw, targetYaw);
    this.followYaw += yawDiff * (1 - Math.exp(-yawLambda * safeDt));

    const sinY = Math.sin(this.followYaw);
    const cosY = Math.cos(this.followYaw);
    _fwd.set(-sinY, 0, -cosY);
    _right.set(cosY, 0, -sinY);

    const targetSideOffset = THREE.MathUtils.clamp(
      -state.frontSteerAngle * 1.45 - state.bodySlipAngleDeg * 0.025,
      -0.85,
      0.85
    );
    this.smoothedSideOffset = THREE.MathUtils.damp(
      this.smoothedSideOffset,
      targetSideOffset,
      4.5,
      safeDt
    );

    const targetOverturnLift = state.isOverturned || Math.abs(state.rollAngle) > 1.0 ? 0.92 : 0;
    this.smoothedOverturnLift = THREE.MathUtils.damp(
      this.smoothedOverturnLift,
      targetOverturnLift,
      6.0,
      safeDt
    );

    const targetReversePull = state.reversing && state.localForwardSpeed < -0.5 ? 0.85 : 0;
    this.smoothedReversePull = THREE.MathUtils.damp(
      this.smoothedReversePull,
      targetReversePull,
      6.0,
      safeDt
    );

    this.smoothedHeave = THREE.MathUtils.damp(this.smoothedHeave, state.heave * 0.22, 11.0, safeDt);

    // FIXED hero chase-camera distance anchored to car position so high speed NEVER causes lag zoom-out
    const baseDist = FIXED_HERO_DIST + this.smoothedOverturnLift * 0.55 + this.smoothedReversePull;
    const baseHeight = FIXED_HERO_HEIGHT + this.smoothedOverturnLift;

    _desiredPos.set(
      state.x - _fwd.x * baseDist + _right.x * this.smoothedSideOffset * 0.68,
      state.y + baseHeight + this.smoothedHeave,
      state.z - _fwd.z * baseDist + _right.z * this.smoothedSideOffset * 0.68
    );
    this.smoothedPos.copy(_desiredPos);

    const lookAhead = THREE.MathUtils.lerp(9.0, 12.2, speedRatio);
    _velDir.set(_fwd.x, 0, _fwd.z);
    _desiredLook.set(
      state.x + _velDir.x * lookAhead - _right.x * (state.frontSteerAngle * 1.65),
      state.y + 1.02 + (state.isOverturned ? 0.2 : 0),
      state.z + _velDir.z * lookAhead - _right.z * (state.frontSteerAngle * 1.65)
    );
    this.smoothedLook.copy(_desiredLook);

    // Restrained FOV expansion (58 -> 65 deg) preserves hero vehicle scale while adding speed feel
    const targetFov = THREE.MathUtils.lerp(58, 65, Math.pow(speedRatio, 1.05));
    if (Math.abs(targetFov - this.smoothedFov) > 0.02) {
      this.smoothedFov = THREE.MathUtils.damp(this.smoothedFov, targetFov, 5.2, safeDt);
      camera.fov = this.smoothedFov;
      camera.updateProjectionMatrix();
    }

    const targetRoll = THREE.MathUtils.clamp(state.latAccel * 0.0020, -0.036, 0.036);
    this.smoothedRoll = THREE.MathUtils.damp(this.smoothedRoll, targetRoll, 5.5, safeDt);

    // Subtle high-speed road vibration + crisp decaying collision shake
    let shakeX = 0;
    let shakeY = 0;
    let shakeZ = 0;
    let shakeRoll = 0;
    if (state.speed > 36 && !state.isOverturned) {
      this.shakePhase += safeDt * 46;
      const roadVib = THREE.MathUtils.clamp((state.speed - 36) / 38, 0, 1) * 0.014;
      shakeX += Math.sin(this.shakePhase * 1.3) * roadVib;
      shakeY += Math.cos(this.shakePhase * 1.9) * roadVib * 0.75;
    }
    if (state.impactShake > 0.015) {
      this.shakePhase += safeDt * 64;
      const amp = Math.min(1, state.impactShake);
      shakeX += Math.sin(this.shakePhase * 1.13) * 0.22 * amp;
      shakeY += Math.cos(this.shakePhase * 1.67) * 0.16 * amp;
      shakeZ += Math.sin(this.shakePhase * 0.89) * 0.14 * amp;
      shakeRoll += Math.sin(this.shakePhase * 1.37) * 0.036 * amp;
    }

    camera.position.set(
      this.smoothedPos.x + shakeX,
      this.smoothedPos.y + shakeY,
      this.smoothedPos.z + shakeZ
    );
    _currentLook.copy(this.smoothedLook);
    camera.up.set(0, 1, 0);
    camera.lookAt(_currentLook);
    camera.rotateZ(this.smoothedRoll + shakeRoll);
  }
}
