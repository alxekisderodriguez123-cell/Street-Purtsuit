import type {
  CollisionInfo,
  ObstacleBox,
  SurfaceProperties,
  TrackDistrict,
  TrackPoint,
  TrackProgressInfo,
} from '../types';

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

interface RawControlPoint {
  x: number;
  y: number;
  z: number;
  halfWidth: number;
  district: TrackDistrict;
}

function catmullRom(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const t2 = t * t;
  const t3 = t2 * t;
  return (
    0.5 *
    (2 * p1 +
      (-p0 + p2) * t +
      (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 +
      (-p0 + 3 * p1 - 3 * p2 + p3) * t3)
  );
}

/**
 * Phase 03 Extended Urban Route (~5.5 km continuous Point A -> Point B).
 * Districts flow organically without repeating identical segments:
 * 1. Downtown Neon Corridor (0 .. ~1150 m) — wide opening straight & fast S-bends
 * 2. Palm Boulevard (~1150 .. ~2350 m) — sweeping palm-lined avenue with warm lighting
 * 3. Elevated Skyway Overpass (~2350 .. ~3350 m) — climbs to +11 m with panoramic skyline view
 * 4. Harbor Tunnel (~3350 .. ~4150 m) — descends to -1.5 m enclosed arched concrete tunnel
 * 5. Financial District Sprint (~4150 .. ~5500 m) — technical bend into fast Point B finish
 */
export class TrackLayout {
  public readonly points: TrackPoint[];
  public readonly totalLength: number;
  public readonly finishDistance: number;
  public readonly obstacles: ObstacleBox[];
  public readonly startPose: { x: number; y: number; z: number; yaw: number };
  public readonly finishPose: { x: number; y: number; z: number; yaw: number };

  private readonly shoulderExtra = 2.6;
  private readonly wallMargin = 0.35;
  private readonly startOffsetDist = 40;
  private lastSearchIdx = 0;

  constructor() {
    const ctrl: RawControlPoint[] = [
      // Start Apron & Downtown Neon Corridor
      { x: 0, y: 0, z: 40, halfWidth: 13.8, district: 'downtown' },
      { x: 0, y: 0, z: 0, halfWidth: 13.8, district: 'downtown' },
      { x: 0, y: 0, z: -120, halfWidth: 12.6, district: 'downtown' },
      { x: 0, y: 0, z: -340, halfWidth: 11.2, district: 'downtown' },
      { x: 28, y: 0, z: -560, halfWidth: 10.8, district: 'downtown' },
      { x: 145, y: 0, z: -760, halfWidth: 11.0, district: 'downtown' },
      { x: 245, y: 0, z: -980, halfWidth: 11.2, district: 'downtown' },

      // Palm Boulevard (sweeping wide coastal avenue)
      { x: 225, y: 0, z: -1220, halfWidth: 12.4, district: 'boulevard' },
      { x: 110, y: 0, z: -1460, halfWidth: 13.0, district: 'boulevard' },
      { x: -70, y: 0, z: -1680, halfWidth: 12.8, district: 'boulevard' },
      { x: -245, y: 0, z: -1860, halfWidth: 12.2, district: 'boulevard' },
      { x: -390, y: 0, z: -2060, halfWidth: 12.4, district: 'boulevard' },
      { x: -455, y: 0, z: -2300, halfWidth: 12.0, district: 'boulevard' },

      // Elevated Skyway Overpass (smooth climb to +11 m and sweeping bend)
      { x: -435, y: 3.0, z: -2520, halfWidth: 10.6, district: 'overpass' },
      { x: -345, y: 8.2, z: -2720, halfWidth: 10.4, district: 'overpass' },
      { x: -190, y: 11.2, z: -2880, halfWidth: 10.6, district: 'overpass' },
      { x: 10, y: 11.2, z: -3010, halfWidth: 10.8, district: 'overpass' },
      { x: 225, y: 9.6, z: -3130, halfWidth: 10.6, district: 'overpass' },
      { x: 400, y: 4.2, z: -3280, halfWidth: 10.8, district: 'overpass' },

      // Harbor Tunnel Approach & Covered Tunnel (kept >= 0.0 so city ground plane never clips road)
      { x: 475, y: 0.4, z: -3480, halfWidth: 10.2, district: 'tunnel' },
      { x: 470, y: 0.1, z: -3720, halfWidth: 10.0, district: 'tunnel' },
      { x: 410, y: 0.1, z: -3960, halfWidth: 10.0, district: 'tunnel' },
      { x: 300, y: 0.1, z: -4180, halfWidth: 10.6, district: 'tunnel' },

      // Financial District Final Technical Bend & Sprint to Point B
      { x: 155, y: 0, z: -4380, halfWidth: 11.4, district: 'downtown' },
      { x: -20, y: 0, z: -4540, halfWidth: 12.2, district: 'downtown' },
      { x: -175, y: 0, z: -4710, halfWidth: 11.6, district: 'downtown' },
      { x: -215, y: 0, z: -4920, halfWidth: 11.8, district: 'boulevard' },
      { x: -165, y: 0, z: -5140, halfWidth: 12.6, district: 'downtown' },
      { x: -105, y: 0, z: -5360, halfWidth: 13.0, district: 'downtown' },
      { x: -95, y: 0, z: -5560, halfWidth: 13.4, district: 'downtown' },
      { x: -95, y: 0, z: -5660, halfWidth: 13.8, district: 'downtown' },
    ];

    this.points = this.buildSplinePoints(ctrl, 20);
    this.totalLength = Math.max(100, this.points[this.points.length - 1].dist - this.startOffsetDist);
    this.finishDistance = this.totalLength - 110;

    const startPt = this.points[this.findClosestIndex(0, 0, true)];
    this.startPose = {
      x: startPt.x,
      y: startPt.y,
      z: startPt.z,
      yaw: Math.atan2(-startPt.tx, -startPt.tz),
    };

    const finishPt = this.points[this.findClosestIndex(-95, -5560, true)];
    this.finishPose = {
      x: finishPt.x,
      y: finishPt.y,
      z: finishPt.z,
      yaw: Math.atan2(-finishPt.tx, -finishPt.tz),
    };

    // Place test hazard blocks along the route shoulders using spline coordinates
    this.obstacles = this.buildObstacles([
      { ratio: 0.012, side: -0.78, hw: 1.15, hd: 1.15, h: 1.25, label: 'Apron L1' },
      { ratio: 0.012, side: 0.78, hw: 1.15, hd: 1.15, h: 1.25, label: 'Apron R1' },
      { ratio: 0.055, side: 0.76, hw: 1.2, hd: 1.8, h: 1.15, label: 'Chicane Guide' },
      { ratio: 0.25, side: -0.78, hw: 1.1, hd: 1.6, h: 1.2, label: 'Boulevard Cone' },
      { ratio: 0.48, side: 0.75, hw: 1.0, hd: 1.4, h: 1.15, label: 'Skyway Divider' },
      { ratio: 0.82, side: -0.74, hw: 1.15, hd: 1.6, h: 1.2, label: 'Apex Marker' },
    ]);
  }

  private buildObstacles(
    defs: Array<{ ratio: number; side: number; hw: number; hd: number; h: number; label: string }>
  ): ObstacleBox[] {
    const out: ObstacleBox[] = [];
    defs.forEach((d, idx) => {
      const pt = this.points[Math.min(this.points.length - 1, Math.floor(d.ratio * this.points.length))];
      const offset = d.side * pt.halfWidth;
      out.push({
        id: `obstacle-${idx}`,
        x: pt.x + pt.nx * offset,
        y: pt.y,
        z: pt.z + pt.nz * offset,
        halfWidth: d.hw,
        halfDepth: d.hd,
        height: d.h,
        yaw: Math.atan2(-pt.tx, -pt.tz),
        label: d.label,
      });
    });
    return out;
  }

  public getBarrierHalfWidth(point: TrackPoint): number {
    return point.halfWidth + this.shoulderExtra;
  }

  private buildSplinePoints(ctrl: RawControlPoint[], samplesPerSeg: number): TrackPoint[] {
    const raw: Array<{ x: number; y: number; z: number; halfWidth: number; district: TrackDistrict }> = [];
    for (let i = 0; i < ctrl.length - 1; i++) {
      const p0 = ctrl[Math.max(0, i - 1)];
      const p1 = ctrl[i];
      const p2 = ctrl[i + 1];
      const p3 = ctrl[Math.min(ctrl.length - 1, i + 2)];
      const steps = i === ctrl.length - 2 ? samplesPerSeg + 1 : samplesPerSeg;
      for (let s = 0; s < steps; s++) {
        const t = s / samplesPerSeg;
        raw.push({
          x: catmullRom(p0.x, p1.x, p2.x, p3.x, t),
          y: Math.max(0, catmullRom(p0.y, p1.y, p2.y, p3.y, t)),
          z: catmullRom(p0.z, p1.z, p2.z, p3.z, t),
          halfWidth: catmullRom(p0.halfWidth, p1.halfWidth, p2.halfWidth, p3.halfWidth, t),
          district: t < 0.5 ? p1.district : p2.district,
        });
      }
    }

    const out: TrackPoint[] = [];
    let dist = 0;

    for (let i = 0; i < raw.length; i++) {
      const prev = raw[Math.max(0, i - 1)];
      const curr = raw[i];
      const next = raw[Math.min(raw.length - 1, i + 1)];

      if (i > 0) {
        dist += Math.hypot(curr.x - prev.x, curr.z - prev.z);
      }

      const dx = next.x - prev.x;
      const dy = next.y - prev.y;
      const dz = next.z - prev.z;
      const lenXZ = Math.hypot(dx, dz) || 1;
      const tx = dx / lenXZ;
      const tz = dz / lenXZ;
      const ty = dy / lenXZ;
      const nx = -tz;
      const nz = tx;

      out.push({
        x: curr.x,
        y: curr.y,
        z: curr.z,
        tx,
        ty,
        tz,
        nx,
        nz,
        dist,
        halfWidth: Math.max(9.2, curr.halfWidth),
        curvature: 0,
        district: curr.district,
        inTunnel: curr.district === 'tunnel',
      });
    }

    for (let i = 3; i < out.length - 3; i++) {
      const a = out[i - 3];
      const b = out[i + 3];
      const cross = a.tx * b.tz - a.tz * b.tx;
      const segDist = Math.max(1, b.dist - a.dist);
      out[i].curvature = cross / segDist;
    }

    return out;
  }

  private findClosestIndex(x: number, z: number, fullScan = false, hint?: { idx: number }): number {
    const pts = this.points;
    let currentIdx = hint ? hint.idx : this.lastSearchIdx;
    if (currentIdx < 0 || currentIdx >= pts.length) currentIdx = 0;
    let bestIdx = currentIdx;
    let bestDistSq = Infinity;

    if (!fullScan && pts.length > 60) {
      const window = 42;
      const start = Math.max(0, currentIdx - window);
      const end = Math.min(pts.length - 1, currentIdx + window);
      for (let i = start; i <= end; i++) {
        const dx = x - pts[i].x;
        const dz = z - pts[i].z;
        const dSq = dx * dx + dz * dz;
        if (dSq < bestDistSq) {
          bestDistSq = dSq;
          bestIdx = i;
        }
      }
      // Fallback full scan if vehicle teleported / reset far away
      if (bestDistSq < 1800) {
        if (hint) hint.idx = bestIdx;
        else this.lastSearchIdx = bestIdx;
        return bestIdx;
      }
    }

    for (let i = 0; i < pts.length; i++) {
      const dx = x - pts[i].x;
      const dz = z - pts[i].z;
      const dSq = dx * dx + dz * dz;
      if (dSq < bestDistSq) {
        bestDistSq = dSq;
        bestIdx = i;
      }
    }
    if (hint) hint.idx = bestIdx;
    else this.lastSearchIdx = bestIdx;
    return bestIdx;
  }

  public getPointAtDistance(distanceFromStart: number): TrackPoint {
    const targetDist = clamp(distanceFromStart + this.startOffsetDist, 0, this.points[this.points.length - 1].dist);
    const pts = this.points;
    let lo = 0;
    let hi = pts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (pts[mid].dist < targetDist) lo = mid + 1;
      else hi = mid;
    }
    return pts[clamp(lo, 0, pts.length - 1)];
  }

  public getProgressInfo(
    x: number,
    z: number,
    hint?: { idx: number },
    out?: TrackProgressInfo
  ): TrackProgressInfo {
    const target = out ?? createEmptyProgressInfo();
    return this.getProgressInfoInto(x, z, target, hint);
  }

  public getProgressInfoInto(
    x: number,
    z: number,
    out: TrackProgressInfo,
    hint?: { idx: number }
  ): TrackProgressInfo {
    const pts = this.points;
    const idx = this.findClosestIndex(x, z, false, hint);
    const p = pts[idx];

    const dx = x - p.x;
    const dz = z - p.z;
    const lateralOffset = dx * p.nx + dz * p.nz;
    const alongOffset = dx * p.tx + dz * p.tz;

    // Smoothly interpolate elevation & slope between neighboring samples
    const nextIdx = clamp(alongOffset >= 0 ? idx + 1 : idx - 1, 0, pts.length - 1);
    const segLen = Math.max(0.01, Math.abs(pts[nextIdx].dist - p.dist));
    const t = clamp(Math.abs(alongOffset) / segLen, 0, 1);
    const roadY = p.y + (pts[nextIdx].y - p.y) * t;
    const roadSlope = p.ty + (pts[nextIdx].ty - p.ty) * t;

    const distanceFromStart = p.dist + alongOffset - this.startOffsetDist;
    const progress = clamp(distanceFromStart / this.finishDistance, 0, 1);

    const onShoulder = Math.abs(lateralOffset) > p.halfWidth - 0.5;
    const isApron = distanceFromStart < 70 && Math.abs(lateralOffset) <= p.halfWidth;
    const surface: SurfaceProperties = onShoulder
      ? SURFACE_SHOULDER
      : isApron
      ? SURFACE_APRON
      : SURFACE_ASPHALT;

    out.lateralOffset = lateralOffset;
    out.distanceAlong = clamp(distanceFromStart, 0, this.totalLength);
    out.progress = progress;
    out.halfWidth = p.halfWidth;
    out.roadY = roadY;
    out.roadSlope = roadSlope;
    out.district = p.district;
    out.inTunnel = p.inTunnel;
    out.tangentYaw = Math.atan2(-p.tx, -p.tz);
    out.surface = surface;
    out.finished = distanceFromStart >= this.finishDistance;
    return out;
  }

  public resetSearchHint(): void {
    this.lastSearchIdx = 0;
  }

  public resolveCollision(
    x: number,
    z: number,
    yaw: number,
    halfWidth: number,
    halfLength: number,
    hint?: { idx: number },
    out?: CollisionInfo
  ): CollisionInfo | null {
    const target = out ?? createEmptyCollisionInfo();
    return this.resolveCollisionInto(x, z, yaw, halfWidth, halfLength, target, hint)
      ? target
      : null;
  }

  public resolveCollisionInto(
    x: number,
    z: number,
    yaw: number,
    halfWidth: number,
    halfLength: number,
    out: CollisionInfo,
    hint?: { idx: number }
  ): boolean {
    const pts = this.points;
    const idx = this.findClosestIndex(x, z, false, hint);
    const p = pts[idx];

    const fwdX = -Math.sin(yaw);
    const fwdZ = -Math.cos(yaw);
    const rightX = Math.cos(yaw);
    const rightZ = -Math.sin(yaw);

    out.hit = false;
    out.normalX = 0;
    out.normalZ = 0;
    out.penetration = 0;
    out.restitution = 0;
    out.friction = 0;
    out.source = 'none';

    const barrierHalf = this.getBarrierHalfWidth(p) - this.wallMargin;
    const dx = x - p.x;
    const dz = z - p.z;
    const lateral = dx * p.nx + dz * p.nz;
    const extLat = supportAlongAxes(p.nx, p.nz, rightX, rightZ, fwdX, fwdZ, halfWidth, halfLength);

    if (lateral + extLat > barrierHalf) {
      out.hit = true;
      out.normalX = -p.nx;
      out.normalZ = -p.nz;
      out.penetration = lateral + extLat - barrierHalf;
      out.restitution = 0.24;
      out.friction = 0.16;
      out.source = 'barrier';
    } else if (lateral - extLat < -barrierHalf) {
      out.hit = true;
      out.normalX = p.nx;
      out.normalZ = p.nz;
      out.penetration = -(lateral - extLat + barrierHalf);
      out.restitution = 0.24;
      out.friction = 0.16;
      out.source = 'barrier';
    }

    const first = pts[0];
    const dStart = (x - first.x) * first.tx + (z - first.z) * first.tz;
    const extStart = supportAlongAxes(first.tx, first.tz, rightX, rightZ, fwdX, fwdZ, halfWidth, halfLength);
    if (dStart - extStart < 1.0) {
      const pen = 1.0 - (dStart - extStart);
      if (!out.hit || pen > out.penetration) {
        out.hit = true;
        out.normalX = first.tx;
        out.normalZ = first.tz;
        out.penetration = pen;
        out.restitution = 0.25;
        out.friction = 0.22;
        out.source = 'barrier';
      }
    }

    const last = pts[pts.length - 1];
    const dEnd = (x - last.x) * last.tx + (z - last.z) * last.tz;
    const extEnd = supportAlongAxes(last.tx, last.tz, rightX, rightZ, fwdX, fwdZ, halfWidth, halfLength);
    if (dEnd + extEnd > -1.0) {
      const pen = dEnd + extEnd + 1.0;
      if (!out.hit || pen > out.penetration) {
        out.hit = true;
        out.normalX = -last.tx;
        out.normalZ = -last.tz;
        out.penetration = pen;
        out.restitution = 0.25;
        out.friction = 0.22;
        out.source = 'barrier';
      }
    }

    const carRadius = halfWidth * 0.92 + 0.25;
    for (let i = 0; i < this.obstacles.length; i++) {
      const ob = this.obstacles[i];
      const ox = x - ob.x;
      const oz = z - ob.z;
      const c = Math.cos(-ob.yaw);
      const s = Math.sin(-ob.yaw);
      const lx = ox * c - oz * s;
      const lz = ox * s + oz * c;

      const closestX = clamp(lx, -ob.halfWidth, ob.halfWidth);
      const closestZ = clamp(lz, -ob.halfDepth, ob.halfDepth);

      const diffX = lx - closestX;
      const diffZ = lz - closestZ;
      const distSq = diffX * diffX + diffZ * diffZ;

      if (distSq < carRadius * carRadius) {
        const dist = Math.sqrt(distSq);
        let nlx = 0;
        let nlz = 1;
        let pen = 0;

        if (dist > 0.0001) {
          nlx = diffX / dist;
          nlz = diffZ / dist;
          pen = carRadius - dist;
        } else {
          const px = ob.halfWidth - Math.abs(lx);
          const pz = ob.halfDepth - Math.abs(lz);
          if (px < pz) {
            nlx = lx >= 0 ? 1 : -1;
            nlz = 0;
            pen = px + carRadius;
          } else {
            nlx = 0;
            nlz = lz >= 0 ? 1 : -1;
            pen = pz + carRadius;
          }
        }

        const wc = Math.cos(ob.yaw);
        const ws = Math.sin(ob.yaw);
        const nwx = nlx * wc - nlz * ws;
        const nwz = nlx * ws + nlz * wc;

        if (!out.hit || pen > out.penetration) {
          out.hit = true;
          out.normalX = nwx;
          out.normalZ = nwz;
          out.penetration = pen;
          out.restitution = 0.30;
          out.friction = 0.20;
          out.source = 'obstacle';
        }
      }
    }

    return out.hit;
  }
}

export const SURFACE_ASPHALT: SurfaceProperties = Object.freeze({
  gripMultiplier: 0.96,
  rollingResistanceMultiplier: 1.0,
  kind: 'asphalt',
});

export const SURFACE_SHOULDER: SurfaceProperties = Object.freeze({
  gripMultiplier: 0.78,
  rollingResistanceMultiplier: 2.1,
  kind: 'shoulder',
});

export const SURFACE_APRON: SurfaceProperties = Object.freeze({
  gripMultiplier: 1.0,
  rollingResistanceMultiplier: 1.0,
  kind: 'apron',
});

function supportAlongAxes(
  nx: number,
  nz: number,
  rightX: number,
  rightZ: number,
  fwdX: number,
  fwdZ: number,
  halfWidth: number,
  halfLength: number
): number {
  return (
    Math.abs(nx * rightX + nz * rightZ) * halfWidth +
    Math.abs(nx * fwdX + nz * fwdZ) * halfLength
  );
}

export function createEmptyProgressInfo(): TrackProgressInfo {
  return {
    lateralOffset: 0,
    distanceAlong: 0,
    progress: 0,
    halfWidth: 11.5,
    roadY: 0,
    roadSlope: 0,
    district: 'downtown',
    inTunnel: false,
    tangentYaw: 0,
    surface: SURFACE_APRON,
    finished: false,
  };
}

export function createEmptyCollisionInfo(): CollisionInfo {
  return {
    hit: false,
    normalX: 0,
    normalZ: 0,
    penetration: 0,
    restitution: 0,
    friction: 0,
    source: 'none',
  };
}

