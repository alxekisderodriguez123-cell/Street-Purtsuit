import type { VehicleSpec } from '../vehicles/VehicleCatalog';
import type { VehiclePhysics } from './VehiclePhysics';

export interface CombatVehicleBody {
  readonly id: string;
  readonly spec: Pick<VehicleSpec, 'collision'>;
  readonly physics: VehiclePhysics;
  readonly isHeavyUnit?: boolean;
}

export interface PairCollisionEvent {
  readonly aIndex: number;
  readonly bIndex: number;
  readonly closingSpeed: number;
  readonly contactX: number;
  readonly contactZ: number;
  readonly normalX: number;
  readonly normalZ: number;
}

/**
 * Shared bidirectional vehicle-to-vehicle collision solver used by BOTH Racing and Police Pursuit.
 * Computes exact mass-weighted positional separation, momentum impulse exchange,
 * rotational deflection, rollover torque, and damage on both colliding vehicles!
 */
export function resolveVehiclePairCollisions(
  bodies: readonly CombatVehicleBody[],
  outEvents?: PairCollisionEvent[]
): void {
  if (outEvents) outEvents.length = 0;
  const n = bodies.length;

  for (let i = 0; i < n; i++) {
    const a = bodies[i];
    const sa = a.physics.state;
    const ra = a.spec.collision.halfWidthM * 1.18 + 0.35;
    const massA = Math.max(550, a.spec.collision.massKg);
    const invMassA = 1 / massA;

    for (let j = i + 1; j < n; j++) {
      const b = bodies[j];
      const sb = b.physics.state;
      const rb = b.spec.collision.halfWidthM * 1.18 + 0.35;
      const massB = Math.max(550, b.spec.collision.massKg);
      const invMassB = 1 / massB;

      const dx = sb.x - sa.x;
      const dz = sb.z - sa.z;
      const minDist = ra + rb;
      const distSq = dx * dx + dz * dz;
      if (distSq >= minDist * minDist || distSq < 1e-6) continue;

      const dist = Math.sqrt(distSq);
      const nx = dx / dist;
      const nz = dz / dist;
      const overlap = minDist - dist;
      const invSum = invMassA + invMassB;

      // Mass-weighted separation (zero wall-clipping or teleporting)
      sa.x -= nx * overlap * (invMassA / invSum);
      sa.z -= nz * overlap * (invMassA / invSum);
      sb.x += nx * overlap * (invMassB / invSum);
      sb.z += nz * overlap * (invMassB / invSum);

      const rvx = sb.vx - sa.vx;
      const rvz = sb.vz - sa.vz;
      const relVelNorm = rvx * nx + rvz * nz;
      if (relVelNorm > 0) continue; // separating

      const restitution = 0.28;
      const impulseMag = (-(1 + restitution) * relVelNorm) / invSum;
      const ix = impulseMag * nx;
      const iz = impulseMag * nz;
      const closingSpeed = Math.abs(relVelNorm);
      const contactX = (sa.x + sb.x) * 0.5;
      const contactZ = (sa.z + sb.z) * 0.5;

      if (closingSpeed > 1.8) {
        a.physics.applyCombatImpact(
          -ix,
          -iz,
          -nx,
          -nz,
          contactX,
          contactZ,
          closingSpeed,
          massB,
          Boolean(b.isHeavyUnit)
        );
        b.physics.applyCombatImpact(
          ix,
          iz,
          nx,
          nz,
          contactX,
          contactZ,
          closingSpeed,
          massA,
          Boolean(a.isHeavyUnit)
        );
        if (outEvents) {
          outEvents.push({
            aIndex: i,
            bIndex: j,
            closingSpeed,
            contactX,
            contactZ,
            normalX: nx,
            normalZ: nz,
          });
        }
      } else {
        // Gentle rub momentum exchange
        sa.vx -= ix * invMassA;
        sa.vz -= iz * invMassA;
        sb.vx += ix * invMassB;
        sb.vz += iz * invMassB;
      }
    }
  }
}
