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

interface ObbHit {
  nx: number; // points from A toward B
  nz: number;
  penetration: number;
  contactX: number;
  contactZ: number;
}

// Reusable scratch struct & broad-phase radius buffer for zero-GC mobile collision checks
const _hit: ObbHit = { nx: 0, nz: 0, penetration: 0, contactX: 0, contactZ: 0 };
let _broadRadii = new Float32Array(32);

function supportRadius(axX: number, axZ: number, rx: number, rz: number, fx: number, fz: number, hw: number, hl: number): number {
  return Math.abs(axX * rx + axZ * rz) * hw + Math.abs(axX * fx + axZ * fz) * hl;
}

/**
 * Fast 2D Oriented Bounding Box (OBB) SAT test using actual vehicle width, length & heading.
 * Produces the minimum translation vector (MTV) pointing from A -> B and an estimated contact point.
 */
function testObbOverlap(
  ax: number,
  az: number,
  aYaw: number,
  aHw: number,
  aHl: number,
  bx: number,
  bz: number,
  bYaw: number,
  bHw: number,
  bHl: number,
  out: ObbHit
): boolean {
  const sinA = Math.sin(aYaw);
  const cosA = Math.cos(aYaw);
  const aFx = -sinA;
  const aFz = -cosA;
  const aRx = cosA;
  const aRz = -sinA;

  const sinB = Math.sin(bYaw);
  const cosB = Math.cos(bYaw);
  const bFx = -sinB;
  const bFz = -cosB;
  const bRx = cosB;
  const bRz = -sinB;

  const dx = bx - ax;
  const dz = bz - az;

  let minOverlap = Infinity;
  let bestNx = 0;
  let bestNz = 1;
  let axisFromA = true;

  // Test the 4 unique OBB axes: A.right, A.fwd, B.right, B.fwd
  for (let k = 0; k < 4; k++) {
    let axisX = 0;
    let axisZ = 0;
    let fromA = true;
    if (k === 0) {
      axisX = aRx;
      axisZ = aRz;
    } else if (k === 1) {
      axisX = aFx;
      axisZ = aFz;
    } else if (k === 2) {
      axisX = bRx;
      axisZ = bRz;
      fromA = false;
    } else {
      axisX = bFx;
      axisZ = bFz;
      fromA = false;
    }

    const rA = supportRadius(axisX, axisZ, aRx, aRz, aFx, aFz, aHw, aHl);
    const rB = supportRadius(axisX, axisZ, bRx, bRz, bFx, bFz, bHw, bHl);
    const distProj = dx * axisX + dz * axisZ;
    const overlap = rA + rB - Math.abs(distProj);
    if (overlap <= 0) return false;

    if (overlap < minOverlap) {
      minOverlap = overlap;
      const sign = distProj >= 0 ? 1 : -1;
      bestNx = axisX * sign;
      bestNz = axisZ * sign;
      axisFromA = fromA;
    }
  }

  // Approximate contact point on the incident face for accurate off-center PIT/T-bone torque
  let cx = 0;
  let cz = 0;
  if (axisFromA) {
    // Support vertex of B furthest toward A (-normal)
    const signBR = -(bestNx * bRx + bestNz * bRz) >= 0 ? 1 : -1;
    const signBF = -(bestNx * bFx + bestNz * bFz) >= 0 ? 1 : -1;
    cx = bx + bRx * bHw * signBR + bFx * bHl * signBF;
    cz = bz + bRz * bHw * signBR + bFz * bHl * signBF;
    // Clamp contact gently along A's body span so broadside hits land at the actual bumper overlap
    const relX = cx - ax;
    const relZ = cz - az;
    const projR = Math.max(-aHw, Math.min(aHw, relX * aRx + relZ * aRz));
    const projF = Math.max(-aHl, Math.min(aHl, relX * aFx + relZ * aFz));
    cx = ax + aRx * projR + aFx * projF;
    cz = az + aRz * projR + aFz * projF;
  } else {
    // Support vertex of A furthest toward B (+normal)
    const signAR = bestNx * aRx + bestNz * aRz >= 0 ? 1 : -1;
    const signAF = bestNx * aFx + bestNz * aFz >= 0 ? 1 : -1;
    cx = ax + aRx * aHw * signAR + aFx * aHl * signAF;
    cz = az + aRz * aHw * signAR + aFz * aHl * signAF;
    const relX = cx - bx;
    const relZ = cz - bz;
    const projR = Math.max(-bHw, Math.min(bHw, relX * bRx + relZ * bRz));
    const projF = Math.max(-bHl, Math.min(bHl, relX * bFx + relZ * bFz));
    cx = bx + bRx * projR + bFx * projF;
    cz = bz + bRz * projR + bFz * projF;
  }

  out.nx = bestNx;
  out.nz = bestNz;
  out.penetration = minOverlap;
  out.contactX = cx;
  out.contactZ = cz;
  return true;
}

/**
 * Shared bidirectional rigid-body vehicle-to-vehicle collision solver.
 * Uses 2D OBB SAT geometry, mass-weighted MTV separation, rotational inertia impulse
 * resolution, Coulomb tangential friction, and realistic off-center contact torque.
 */
export function resolveVehiclePairCollisions(
  bodies: readonly CombatVehicleBody[],
  outEvents?: PairCollisionEvent[]
): void {
  if (outEvents) outEvents.length = 0;
  const n = bodies.length;
  if (n < 2) return;

  if (_broadRadii.length < n) {
    _broadRadii = new Float32Array(Math.max(n, _broadRadii.length * 2));
  }
  for (let i = 0; i < n; i++) {
    const col = bodies[i].spec.collision;
    _broadRadii[i] = Math.hypot(col.halfWidthM, col.halfLengthM);
  }

  for (let i = 0; i < n; i++) {
    const a = bodies[i];
    const sa = a.physics.state;
    const aHw = a.spec.collision.halfWidthM;
    const aHl = a.spec.collision.halfLengthM;
    const broadA = _broadRadii[i];
    const massA = Math.max(250, a.spec.collision.massKg);
    const invMassA = 1 / massA;
    const invIA = 1 / Math.max(450, a.physics.config.yawInertia);

    for (let j = i + 1; j < n; j++) {
      const b = bodies[j];
      const sb = b.physics.state;

      // Cheap circular broad-phase reject before OBB SAT
      const dx = sb.x - sa.x;
      const dz = sb.z - sa.z;
      const maxBroad = broadA + _broadRadii[j] + 0.08;
      if (dx * dx + dz * dz >= maxBroad * maxBroad) continue;

      const bHw = b.spec.collision.halfWidthM;
      const bHl = b.spec.collision.halfLengthM;

      if (
        !testObbOverlap(
          sa.x,
          sa.z,
          sa.yaw,
          aHw,
          aHl,
          sb.x,
          sb.z,
          sb.yaw,
          bHw,
          bHl,
          _hit
        )
      ) {
        continue;
      }

      const massB = Math.max(250, b.spec.collision.massKg);
      const invMassB = 1 / massB;
      const invIB = 1 / Math.max(450, b.physics.config.yawInertia);
      const invMassSum = invMassA + invMassB;

      const nx = _hit.nx;
      const nz = _hit.nz;
      const overlap = _hit.penetration;
      const contactX = _hit.contactX;
      const contactZ = _hit.contactZ;

      // Mass-weighted positional separation (small slop prevents micro-jitter)
      const corrMag = Math.max(0, overlap - 0.01) * 0.92;
      sa.x -= nx * corrMag * (invMassA / invMassSum);
      sa.z -= nz * corrMag * (invMassA / invMassSum);
      sb.x += nx * corrMag * (invMassB / invMassSum);
      sb.z += nz * corrMag * (invMassB / invMassSum);

      // Relative velocity at actual contact point (including yaw rotation v_c = v + omega x r)
      const rAx = contactX - sa.x;
      const rAz = contactZ - sa.z;
      const rBx = contactX - sb.x;
      const rBz = contactZ - sb.z;

      const vAx = sa.vx + sa.yawRate * rAz;
      const vAz = sa.vz - sa.yawRate * rAx;
      const vBx = sb.vx + sb.yawRate * rBz;
      const vBz = sb.vz - sb.yawRate * rBx;

      const rvx = vBx - vAx;
      const rvz = vBz - vAz;
      const relVelNorm = rvx * nx + rvz * nz;
      if (relVelNorm >= 0) continue; // already separating

      const rACrossN = rAx * nz - rAz * nx;
      const rBCrossN = rBx * nz - rBz * nx;
      const denomN =
        invMassSum +
        rACrossN * rACrossN * invIA +
        rBCrossN * rBCrossN * invIB;

      const closingSpeed = -relVelNorm;
      const pairRestitution = Math.min(a.spec.collision.restitution, b.spec.collision.restitution);
      // Lower restitution on gentle bumps so cars don't rubber-bounce unnaturally
      const restitution = closingSpeed < 3.0 ? 0.06 : Math.min(0.32, pairRestitution + 0.06);
      const jn = (-(1 + restitution) * relVelNorm) / denomN;

      // Tangential Coulomb friction impulse for realistic scraping / rubbing
      const tx = -nz;
      const tz = nx;
      const relVelTan = rvx * tx + rvz * tz;
      const rACrossT = rAx * tz - rAz * tx;
      const rBCrossT = rBx * tz - rBz * tx;
      const denomT =
        invMassSum +
        rACrossT * rACrossT * invIA +
        rBCrossT * rBCrossT * invIB;
      const mu = closingSpeed < 3.5 ? 0.22 : 0.16;
      const jtRaw = -relVelTan / denomT;
      const jtMax = jn * mu;
      const jt = jtRaw < -jtMax ? -jtMax : jtRaw > jtMax ? jtMax : jtRaw;

      const ix = jn * nx + jt * tx;
      const iz = jn * nz + jt * tz;

      if (closingSpeed > 1.6) {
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
        // Gentle brush: clean momentum transfer without crash damage or rollover kick
        sa.vx -= ix * invMassA;
        sa.vz -= iz * invMassA;
        sb.vx += ix * invMassB;
        sb.vz += iz * invMassB;
      }
    }
  }
}
