import { useMemo } from 'react';
import type { MiniMapBlip, TrackPoint } from '../game/types';

interface MiniMapProps {
  points: TrackPoint[];
  playerX: number;
  playerZ: number;
  playerYawDeg: number;
  blips?: MiniMapBlip[];
}

/**
 * Circular radar-style minimap mirroring the bottom-left reference placement.
 * Renders the exact geometric Point A -> Point B spline, live player arrow,
 * and competitive rivals / red-blue police pursuit unit blips.
 */
export function MiniMap({ points, playerX, playerZ, playerYawDeg, blips = [] }: MiniMapProps) {
  const { pathD, mapCoord, startPt, finishPt } = useMemo(() => {
    if (points.length === 0) {
      return {
        pathD: '',
        mapCoord: (_x: number, _z: number) => ({ sx: 50, sy: 50 }),
        startPt: { sx: 50, sy: 50 },
        finishPt: { sx: 50, sy: 50 },
      };
    }

    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;

    for (let i = 0; i < points.length; i++) {
      const p = points[i];
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.z < minZ) minZ = p.z;
      if (p.z > maxZ) maxZ = p.z;
    }

    const pad = 12;
    const size = 100;
    const inner = size - pad * 2;
    const spanX = Math.max(1, maxX - minX);
    const spanZ = Math.max(1, maxZ - minZ);
    const scale = inner / Math.max(spanX, spanZ);
    const offsetX = (inner - spanX * scale) * 0.5 + pad;
    const offsetZ = (inner - spanZ * scale) * 0.5 + pad;

    const toSvg = (x: number, z: number) => ({
      sx: offsetX + (x - minX) * scale,
      sy: offsetZ + (z - minZ) * scale,
    });

    const sampled: string[] = [];
    for (let i = 0; i < points.length; i += 2) {
      const { sx, sy } = toSvg(points[i].x, points[i].z);
      sampled.push(`${i === 0 ? 'M' : 'L'}${sx.toFixed(1)},${sy.toFixed(1)}`);
    }

    const startRaw = points[16] ?? points[0];
    const finishRaw = points[points.length - 17] ?? points[points.length - 1];

    return {
      pathD: sampled.join(' '),
      mapCoord: toSvg,
      startPt: toSvg(startRaw.x, startRaw.z),
      finishPt: toSvg(finishRaw.x, finishRaw.z),
    };
  }, [points]);

  const playerSvg = mapCoord(playerX, playerZ);
  // In SVG, angle 0 points UP (-Y / -Z world). Positive world yaw turns LEFT (CCW = -deg in SVG rotate).
  const svgAngle = -playerYawDeg;

  return (
    <div
      className="relative h-20 w-20 sm:h-24 sm:w-24 overflow-hidden rounded-full border border-slate-500/45 bg-[#0b101b]/82 shadow-lg"
      aria-label="Minimapa del recorrido"
    >
      <svg viewBox="0 0 100 100" className="h-full w-full">
        {/* Subtle crosshairs */}
        <line x1="50" y1="0" x2="50" y2="100" stroke="rgba(148,163,184,0.12)" strokeWidth="0.7" />
        <line x1="0" y1="50" x2="100" y2="50" stroke="rgba(148,163,184,0.12)" strokeWidth="0.7" />

        {/* Road ribbon outline & fill */}
        <path
          d={pathD}
          fill="none"
          stroke="rgba(100,116,139,0.55)"
          strokeWidth="4.2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d={pathD}
          fill="none"
          stroke="rgba(226,232,240,0.85)"
          strokeWidth="1.6"
          strokeLinecap="round"
          strokeLinejoin="round"
        />

        {/* Start (A) and Finish (B) markers */}
        <circle cx={startPt.sx} cy={startPt.sy} r="2.8" fill="#38bdf8" />
        <circle cx={finishPt.sx} cy={finishPt.sy} r="3.2" fill="#f59e0b" />

        {/* Traffic, Rivals & Active Police Units */}
        {blips.map((b) => {
          const pt = mapCoord(b.x, b.z);
          if (b.kind === 'traffic') {
            return <circle key={b.id} cx={pt.sx} cy={pt.sy} r="1.35" fill="#94a3b8" opacity="0.72" />;
          }
          if (b.kind === 'police_wreck') {
            return <circle key={b.id} cx={pt.sx} cy={pt.sy} r="1.9" fill="#64748b" opacity="0.7" />;
          }
          if (b.kind === 'police_red' || b.kind === 'police_blue') {
            const fill = b.kind === 'police_red' ? '#ff2a4b' : '#3b82f6';
            return (
              <circle
                key={b.id}
                cx={pt.sx}
                cy={pt.sy}
                r="2.8"
                fill={fill}
                stroke="#0b101b"
                strokeWidth="0.7"
              />
            );
          }
          return (
            <circle
              key={b.id}
              cx={pt.sx}
              cy={pt.sy}
              r="2.2"
              fill="#38bdf8"
              stroke="#0b101b"
              strokeWidth="0.6"
            />
          );
        })}

        {/* Player heading chevron */}
        <g transform={`translate(${playerSvg.sx.toFixed(1)}, ${playerSvg.sy.toFixed(1)}) rotate(${svgAngle.toFixed(1)})`}>
          <polygon
            points="0,-5.5 4,4.2 0,2 -4,4.2"
            fill="#facc15"
            stroke="#0b101b"
            strokeWidth="1"
          />
        </g>
      </svg>
    </div>
  );
}
