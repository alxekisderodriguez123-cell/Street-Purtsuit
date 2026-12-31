export type ObstacleKind = 'racer' | 'police' | 'traffic' | 'obstacle';

/**
 * Mutable pooled snapshot describing any dynamic vehicle or static road obstacle
 * for zero-GC predictive perception shared by CPU racers and Police AI.
 */
export interface ObstacleSnapshot {
  id: string;
  x: number;
  z: number;
  vx: number;
  vz: number;
  distanceAlong: number;
  lateralOffset: number;
  speed: number;
  halfWidth: number;
  halfLength: number;
  kind: ObstacleKind;
  isOncoming: boolean;
}

export interface AvoidanceQuery {
  readonly selfId: string;
  readonly selfKind: 'racer' | 'police';
  readonly x: number;
  readonly z: number;
  readonly yaw: number;
  readonly vx: number;
  readonly vz: number;
  readonly speedMs: number;
  readonly distanceAlong: number;
  readonly lateralOffset: number;
  readonly halfWidth: number;
  readonly halfLength: number;
  readonly maxSafeLat: number;
  readonly desiredLaneOffsetM: number;
  readonly currentLaneOffsetM: number;
  readonly maxSpeedMs: number;
  /** Weight 0.5..1.0 scaling how conservatively the AI pads around obstacles */
  readonly avoidanceStrength: number;
  /** Police interception may intentionally close on its targetId while still avoiding all else */
  readonly ignoreTargetId?: string;
  /** True when the unit is actively attempting a safe controlled side/intercept against ignoreTargetId */
  readonly allowCloseTarget?: boolean;
  /** Prefer passing oncoming vehicles on right outgoing side (+lateral) */
  readonly preferRightOnOncoming?: boolean;
  readonly obstacles: readonly ObstacleSnapshot[];
  readonly obstacleCount: number;
}

export interface AvoidanceDecision {
  recommendedLaneOffsetM: number;
  speedCapMs: number;
  riskLevel: number; // 0 (clear) .. 1 (imminent impact)
  blockedEscape: boolean;
  immediateSteerBias: number; // -1..+1 emergency lateral nudge (rate-limited by caller)
  hasImmediateObstacle: boolean;
}

const LANE_CANDIDATES = 7;
// Pre-allocated candidate lane buffer & cost arrays (zero per-frame allocations)
const _laneOffsets = new Float32Array(LANE_CANDIDATES);
const _laneBlocked = new Uint8Array(LANE_CANDIDATES);
const _laneRisk = new Float32Array(LANE_CANDIDATES);
const _laneSpeedCap = new Float32Array(LANE_CANDIDATES);

// 5 forward-angled probe rays relative to vehicle heading (radians)
const RAY_ANGLES = [-0.46, -0.22, 0, 0.22, 0.46] as const;
const RAY_COUNT = RAY_ANGLES.length;

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

/**
 * Evaluates forward swept-corridor Time-to-Collision (TTC), lateral clearance,
 * relative velocity, vehicle dimensions, and 5-ray short-range obstacle proximity
 * in pure scalar math suitable for high-frequency Android mobile gameplay.
 */
export function evaluateObstacleAvoidance(
  q: AvoidanceQuery,
  out: AvoidanceDecision
): AvoidanceDecision {
  const maxSafeLat = Math.max(1.8, q.maxSafeLat);
  const strength = clamp(q.avoidanceStrength, 0.4, 1.0);
  const selfSpeed = Math.max(0, q.speedMs);
  const desiredLat = clamp(q.desiredLaneOffsetM, -maxSafeLat, maxSafeLat);
  const currentLat = clamp(q.currentLaneOffsetM, -maxSafeLat, maxSafeLat);
  const obsCount = Math.min(q.obstacleCount, q.obstacles.length);

  // Horizon scales with speed so high-speed highway passes spot trucks & oncoming cars early
  const horizonSec = clamp(1.75 + (selfSpeed / 70) * 1.15, 1.75, 2.95);
  const lookAheadMaxM = clamp(42 + selfSpeed * horizonSec, 48, 190);
  const lateralPad = 0.78 + strength * 0.68;
  const longPad = 2.4 + strength * 2.5;

  // Build candidate lanes evenly spanning drivable width [-maxSafeLat, +maxSafeLat]
  const usableHalf = Math.max(1.6, maxSafeLat * 0.94);
  for (let l = 0; l < LANE_CANDIDATES; l++) {
    const frac = (l / (LANE_CANDIDATES - 1)) * 2 - 1;
    _laneOffsets[l] = frac * usableHalf;
    _laneBlocked[l] = 0;
    _laneRisk[l] = 0;
    _laneSpeedCap[l] = q.maxSpeedMs;
  }

  // Track obstacle directly in ego vehicle's current path (for braking & risk telemetry)
  let currentPathRisk = 0;
  let currentPathSpeedCap = q.maxSpeedMs;
  let hasOncomingThreat = false;
  let immediateObstacle = false;

  // 5-ray short-range bumper proximity check in vehicle local frame
  const sinY = Math.sin(q.yaw);
  const cosY = Math.cos(q.yaw);
  const fwdX = -sinY;
  const fwdZ = -cosY;
  const rightX = cosY;
  const rightZ = -sinY;
  const shortRayLen = clamp(9.0 + selfSpeed * 0.42, 9.0, 28.0);
  let leftRayThreat = 0;
  let rightRayThreat = 0;
  let centerRayThreat = 0;

  for (let i = 0; i < obsCount; i++) {
    const ob = q.obstacles[i];
    if (ob.id === q.selfId) continue;

    // Allow police to intentionally close on their assigned target, NEVER on traffic/police/obstacles
    const isPermittedTarget =
      q.allowCloseTarget && q.ignoreTargetId !== undefined && ob.id === q.ignoreTargetId;
    if (isPermittedTarget) continue;

    const alongGap = ob.distanceAlong - q.distanceAlong;
    // Quick longitudinal cull (also keep side-by-side neighbors within -9m for lane change safety)
    const minBehind = -9.5;
    const maxAhead = ob.isOncoming ? lookAheadMaxM + 35 : lookAheadMaxM;
    if (alongGap < minBehind || alongGap > maxAhead) continue;

    const obForwardSpeed = ob.isOncoming ? -ob.speed : ob.speed;
    const closingSpeed = selfSpeed - obForwardSpeed; // >0 means we are catching or meeting head-on
    const combinedHalfW = q.halfWidth + ob.halfWidth + lateralPad;
    const combinedHalfL = q.halfLength + ob.halfLength + longPad;

    // Predict time-to-collision window for this obstacle
    let ttc = Infinity;
    if (alongGap > combinedHalfL * 0.65 && closingSpeed > 0.5) {
      ttc = (alongGap - combinedHalfL * 0.65) / closingSpeed;
    } else if (Math.abs(alongGap) <= combinedHalfL * 1.15) {
      // Currently overlapping longitudinally (side-by-side or very close ahead)
      ttc = 0;
    }

    // Extra caution for static obstacles, trucks, oncoming cars & fellow police units
    const extraPriority =
      ob.kind === 'obstacle'
        ? 1.30
        : ob.isOncoming
        ? 1.35
        : ob.kind === 'police' && q.selfKind === 'police'
        ? 1.22
        : ob.kind === 'traffic'
        ? 1.12
        : 1.0;

    // Evaluate each candidate lane offset against this obstacle's swept footprint
    if (ttc <= horizonSec * 1.25 || Math.abs(alongGap) <= combinedHalfL * 1.25) {
      const urgency =
        ttc <= 0
          ? 1.0
          : clamp(1 - ttc / (horizonSec * 1.25), 0.08, 1.0);
      const effectiveRiskBase = urgency * extraPriority;

      // Account for obstacle's slight lateral drift along the lane over near horizon
      const obFutureLat = clamp(ob.lateralOffset, -maxSafeLat * 1.1, maxSafeLat * 1.1);

      for (let l = 0; l < LANE_CANDIDATES; l++) {
        const candLat = _laneOffsets[l];
        const latDist = Math.abs(candLat - obFutureLat);
        // Penalize candidate lane strongly if vehicle body + safety margin overlaps obstacle
        const safeWidth = combinedHalfW + (ob.isOncoming ? 0.65 : 0.25);
        if (latDist < safeWidth) {
          const latOverlapNorm = 1 - latDist / safeWidth;
          // Immediate side-by-side or tight oncoming lane is marked blocked
          if (
            (Math.abs(alongGap) <= combinedHalfL * 1.10 && latDist < q.halfWidth + ob.halfWidth + 0.72) ||
            (ttc < horizonSec * 0.85 && latDist < q.halfWidth + ob.halfWidth + 0.68)
          ) {
            _laneBlocked[l] = 1;
          }
          const addedRisk = effectiveRiskBase * (0.45 + 0.85 * latOverlapNorm);
          if (addedRisk > _laneRisk[l]) {
            _laneRisk[l] = addedRisk;
          }

          // Safe speed cap inside this lane (avoid slowing unnecessarily for distant cars)
          if (alongGap > 0) {
            const safeDist = Math.max(0.5, alongGap - (q.halfLength + ob.halfLength + 3.2));
            if (ob.isOncoming) {
              // Oncoming vehicle in same lane: brake urgently if lane cannot be vacated
              if (ttc < horizonSec * 0.85) {
                const targetCap = clamp(safeDist * 0.35, 6, q.maxSpeedMs * 0.55);
                if (targetCap < _laneSpeedCap[l]) _laneSpeedCap[l] = targetCap;
              }
            } else if (ob.kind === 'obstacle' || ob.speed < 2.0) {
              // Stopped car / static road barrier
              const stopCap = Math.sqrt(Math.max(0, 2 * 7.5 * safeDist));
              if (stopCap < _laneSpeedCap[l]) _laneSpeedCap[l] = stopCap;
            } else if (closingSpeed > 0) {
              // Smooth following speed proportional to gap vs desired headway
              const desiredGap = 8.5 + selfSpeed * 0.38;
              if (safeDist < desiredGap) {
                const gapRatio = clamp(safeDist / desiredGap, 0, 1);
                const matchSpeed = Math.max(4, ob.speed * lerpFactor(0.72, 1.0, gapRatio));
                if (matchSpeed < _laneSpeedCap[l]) _laneSpeedCap[l] = matchSpeed;
              }
            }
          }
        }
      }
    }

    // Track risk directly along ego's actual current lateral position
    const currentLatDist = Math.abs(q.lateralOffset - ob.lateralOffset);
    if (alongGap > -2.0 && currentLatDist < combinedHalfW * 0.96 && ttc <= horizonSec * 1.15) {
      const urg = ttc <= 0 ? 1.0 : clamp(1 - ttc / (horizonSec * 1.15), 0.1, 1.0);
      const r = urg * extraPriority;
      if (r > currentPathRisk) currentPathRisk = r;
      if (ob.isOncoming) hasOncomingThreat = true;
      if (alongGap > 0) {
        const safeDist = Math.max(0.5, alongGap - (q.halfLength + ob.halfLength + 3.0));
        if (ob.isOncoming) {
          if (ttc < horizonSec * 0.80) {
            currentPathSpeedCap = Math.min(currentPathSpeedCap, clamp(safeDist * 0.45, 7, q.maxSpeedMs * 0.65));
          }
        } else if (ob.kind === 'obstacle' || ob.speed < 2.0) {
          currentPathSpeedCap = Math.min(currentPathSpeedCap, Math.sqrt(Math.max(0, 2 * 7.8 * safeDist)));
        } else if (closingSpeed > 0) {
          const desiredGap = 9.0 + selfSpeed * 0.40;
          if (safeDist < desiredGap) {
            const gapRatio = clamp(safeDist / desiredGap, 0, 1);
            currentPathSpeedCap = Math.min(
              currentPathSpeedCap,
              Math.max(4, ob.speed * lerpFactor(0.74, 1.02, gapRatio))
            );
          }
        }
      }
    }

    // 5-angle short-range world-space raycast check for sudden cut-ins or oblique obstacles
    const dx = ob.x - q.x;
    const dz = ob.z - q.z;
    const distSq = dx * dx + dz * dz;
    const rayBound = shortRayLen + ob.halfLength + ob.halfWidth;
    if (distSq < rayBound * rayBound && distSq > 0.1) {
      const localF = dx * fwdX + dz * fwdZ;
      const localR = dx * rightX + dz * rightZ;
      if (localF > -1.0 && localF < shortRayLen + ob.halfLength) {
        const obRadius = ob.halfWidth + q.halfWidth + 0.45;
        for (let r = 0; r < RAY_COUNT; r++) {
          const ang = RAY_ANGLES[r];
          // Check distance from obstacle center to ray line segment (local origin -> shortRayLen)
          const rDirF = Math.cos(ang);
          const rDirR = Math.sin(ang);
          const proj = clamp(localF * rDirF + localR * rDirR, 0, shortRayLen);
          const perpF = localF - rDirF * proj;
          const perpR = localR - rDirR * proj;
          const perpDist = Math.hypot(perpF, perpR);
          if (perpDist < obRadius + ob.halfLength * 0.25) {
            const hitScore = clamp(1 - proj / shortRayLen, 0, 1) * extraPriority;
            if (r < 2) {
              if (hitScore > leftRayThreat) leftRayThreat = hitScore;
            } else if (r > 2) {
              if (hitScore > rightRayThreat) rightRayThreat = hitScore;
            } else {
              if (hitScore > centerRayThreat) centerRayThreat = hitScore;
            }
            if (proj < Math.max(10, q.halfLength * 2.5 + 4)) {
              immediateObstacle = true;
            }
          }
        }
      }
    }
  }

  // Pick lowest-cost candidate lane balancing:
  // (a) obstacle avoidance risk, (b) distance from desired racing/pursuit line,
  // (c) hysteresis bonus for staying near current committed lane (eliminates zigzag oscillation!),
  // (d) subtle right-hand bias on oncoming traffic when symmetric.
  let bestIdx = -1;
  let bestCost = Infinity;
  let unblockedCount = 0;

  for (let l = 0; l < LANE_CANDIDATES; l++) {
    const candLat = _laneOffsets[l];
    const blocked = _laneBlocked[l] === 1;
    if (!blocked) unblockedCount++;

    const devFromDesired = Math.abs(candLat - desiredLat);
    const devFromCurrent = Math.abs(candLat - currentLat);
    const edgePenalty = Math.abs(candLat) > maxSafeLat * 0.86 ? 0.55 : 0;
    const oncomingRightBonus =
      q.preferRightOnOncoming && hasOncomingThreat && currentPathRisk > 0.25 && candLat > q.lateralOffset
        ? -0.35
        : 0;

    let cost =
      _laneRisk[l] * (4.6 * strength) +
      (blocked ? 10.0 : 0) +
      devFromDesired * 0.22 +
      devFromCurrent * 0.18 + // hysteresis prevents rapid left-right flipping
      edgePenalty +
      oncomingRightBonus;

    // Penalize sweeping across ANY blocked or high-risk lane between ego and candidate lane
    const spanMin = Math.min(q.lateralOffset, candLat) + 0.35;
    const spanMax = Math.max(q.lateralOffset, candLat) - 0.35;
    if (spanMax > spanMin) {
      for (let m = 0; m < LANE_CANDIDATES; m++) {
        const ml = _laneOffsets[m];
        if (ml > spanMin && ml < spanMax) {
          if (_laneBlocked[m] === 1) {
            cost += 4.5;
          } else if (_laneRisk[m] > 0.35) {
            cost += _laneRisk[m] * 2.0;
          }
        }
      }
    }

    if (cost < bestCost) {
      bestCost = cost;
      bestIdx = l;
    }
  }

  const blockedEscape = unblockedCount === 0;
  let chosenLane = bestIdx >= 0 ? _laneOffsets[bestIdx] : desiredLat;
  let speedCap = q.maxSpeedMs;

  if (blockedEscape) {
    // No completely clear corridor: hold safest least-risk lane & slow down decisively!
    chosenLane = bestIdx >= 0 ? _laneOffsets[bestIdx] : q.lateralOffset;
    speedCap = Math.min(currentPathSpeedCap, bestIdx >= 0 ? _laneSpeedCap[bestIdx] : q.maxSpeedMs * 0.45);
  } else {
    // Transitioning out of a risky current lane: cap speed safely until lateral clearance opens
    if (currentPathRisk > 0.40 && Math.abs(chosenLane - q.lateralOffset) > 1.5) {
      speedCap = Math.min(speedCap, currentPathSpeedCap + 3.5);
    }
    if (bestIdx >= 0) {
      speedCap = Math.min(speedCap, _laneSpeedCap[bestIdx]);
    }
    if (currentPathRisk > 0.65 && Math.abs(chosenLane - q.lateralOffset) < 2.2) {
      speedCap = Math.min(speedCap, currentPathSpeedCap);
    }
  }

  // Last-resort short-range steer nudge (positive steer = right, negative = left in VehicleInput)
  let steerBias = 0;
  if (centerRayThreat > 0.25 || leftRayThreat > 0.35 || rightRayThreat > 0.35) {
    const pushRight = leftRayThreat - rightRayThreat;
    if (Math.abs(pushRight) > 0.12) {
      steerBias = clamp(pushRight * 0.42 * strength, -0.35, 0.35);
    } else if (centerRayThreat > 0.35) {
      // Pick side with more room to road barrier
      steerBias = q.lateralOffset >= 0 ? -0.28 : 0.28;
    }
  }

  out.recommendedLaneOffsetM = clamp(chosenLane, -maxSafeLat, maxSafeLat);
  out.speedCapMs = clamp(speedCap, 4, q.maxSpeedMs);
  out.riskLevel = clamp(Math.max(currentPathRisk, centerRayThreat), 0, 1);
  out.blockedEscape = blockedEscape;
  out.immediateSteerBias = steerBias;
  out.hasImmediateObstacle = immediateObstacle;
  return out;
}

function lerpFactor(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}
