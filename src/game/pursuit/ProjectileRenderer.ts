import * as THREE from 'three';
import { MAX_PROJECTILES, type ProjectileSystem } from './ProjectileSystem';

const _dummy = new THREE.Object3D();
const _dir = new THREE.Vector3();

/**
 * Lightweight 1-draw-call InstancedMesh renderer for pooled police weapon tracer bolts.
 */
export class ProjectileRenderer {
  public readonly mesh: THREE.InstancedMesh;
  private readonly disposables: Array<THREE.BufferGeometry | THREE.Material> = [];

  constructor() {
    const geo = new THREE.CylinderGeometry(0.035, 0.022, 1.45, 6);
    geo.rotateX(Math.PI * 0.5);
    const mat = new THREE.MeshBasicMaterial({
      color: 0xffc857,
      transparent: true,
      opacity: 0.92,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.mesh = new THREE.InstancedMesh(geo, mat, MAX_PROJECTILES);
    this.mesh.frustumCulled = false;
    this.mesh.count = 0;
    this.disposables.push(geo, mat);
  }

  public sync(system: ProjectileSystem): void {
    let activeCount = 0;
    for (let i = 0; i < MAX_PROJECTILES; i++) {
      const slot = system.slots[i];
      if (!slot.active) continue;

      _dummy.position.set(slot.x, slot.y, slot.z);
      _dir.set(slot.vx, slot.vy, slot.vz);
      const len = _dir.length();
      if (len > 0.01) {
        _dir.divideScalar(len);
        _dummy.lookAt(slot.x + _dir.x, slot.y + _dir.y, slot.z + _dir.z);
      } else {
        _dummy.quaternion.identity();
      }
      _dummy.scale.set(1, 1, 1);
      _dummy.updateMatrix();
      this.mesh.setMatrixAt(activeCount, _dummy.matrix);
      activeCount += 1;
    }

    this.mesh.count = activeCount;
    this.mesh.visible = activeCount > 0;
    if (activeCount > 0) {
      this.mesh.instanceMatrix.needsUpdate = true;
    }
  }

  public dispose(): void {
    this.disposables.forEach((d) => d.dispose());
  }
}
