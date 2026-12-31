import { Activity, AlertTriangle, Home, RotateCcw, SlidersHorizontal, Volume2, VolumeX } from 'lucide-react';
import type { GraphicsQuality, HudSnapshot, RaceDifficulty, TrackPoint } from '../game/types';
import { MiniMap } from './MiniMap';

interface GameHudProps {
  hud: HudSnapshot;
  trackPoints: TrackPoint[];
  showTelemetry: boolean;
  onToggleTelemetry: () => void;
  onReset: () => void;
  onRecover: () => void;
  onReturnToMenu: () => void;
  onToggleAudio: () => void;
  onCycleQuality: () => void;
}

const QUALITY_LABELS: Record<GraphicsQuality, string> = {
  low: 'BAJA',
  medium: 'MEDIA',
  high: 'ALTA',
};

const DIFFICULTY_LABELS: Record<RaceDifficulty, string> = {
  easy: 'FÁCIL',
  normal: 'NORMAL',
  hard: 'DIFÍCIL',
  expert: 'EXPERTO',
};

function formatTime(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  const cs = Math.floor((sec % 1) * 100);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
}

function WheelBar({ label, compMm, slip, rpm }: { label: string; compMm: number; slip: number; rpm: number }) {
  // compMm in [-110 .. 110], normalize for visual bar centered at 50%
  const pct = Math.max(4, Math.min(96, 50 + (compMm / 110) * 45));
  const slipHot = slip > 0.58;
  return (
    <div className="flex items-center gap-2 text-[11px] hud-mono">
      <span className="w-5 font-semibold text-slate-300">{label}</span>
      <div className="relative h-2 flex-1 overflow-hidden rounded-sm bg-slate-800">
        <div className="absolute left-1/2 top-0 h-full w-px bg-slate-600" />
        <div
          className={`h-full transition-colors duration-75 ${slipHot ? 'bg-amber-400' : 'bg-sky-400'}`}
          style={{ width: `${pct}%` }}
        />
      </div>
      <span className="w-10 text-right text-slate-200">{compMm >= 0 ? `+${compMm}` : compMm}mm</span>
      <span className={`w-9 text-right ${slipHot ? 'text-amber-300 font-semibold' : 'text-slate-400'}`}>
        {Math.round(slip * 100)}%
      </span>
      <span className="w-11 text-right text-slate-400">{rpm}</span>
    </div>
  );
}

export function GameHud({
  hud,
  trackPoints,
  showTelemetry,
  onToggleTelemetry,
  onReset,
  onRecover,
  onReturnToMenu,
  onToggleAudio,
  onCycleQuality,
}: GameHudProps) {
  const rpmRatio = Math.max(0, Math.min(1, hud.rpm / hud.maxRpm));
  const gearLabel = hud.reversing || hud.gear === -1 ? 'R' : String(hud.gear);
  const progressPct = Math.round(hud.progress * 100);
  const healthPct = hud.isDestroyed ? 0 : Math.max(0, Math.min(100, 100 - hud.damagePct));
  const healthBarClass =
    healthPct >= 65
      ? 'bg-emerald-400'
      : healthPct >= 30
      ? 'bg-amber-400'
      : 'bg-rose-500';
  const healthTextClass =
    healthPct >= 65
      ? 'text-emerald-300'
      : healthPct >= 30
      ? 'text-amber-300'
      : 'text-rose-400';

  // Curved RPM arc geometry (top-right speedometer)
  const arcLen = 158;
  const arcOffset = arcLen * (1 - rpmRatio);

  return (
    <div className="pointer-events-none fixed inset-0 z-10 flex flex-col justify-between safe-pad">
      {/* Top-center compact translucent Police Pursuit Alert strip (well separated from buttons, speedometer & touch areas) */}
      {hud.pursuit.active && !hud.finished && (
        <div
          className="pointer-events-none fixed left-1/2 z-20 -translate-x-1/2"
          style={{ top: 'max(12px, env(safe-area-inset-top))' }}
        >
          <div
            className={`liquid-glass-hud flex items-center gap-2 whitespace-nowrap rounded-full px-3 py-1 transition-colors duration-150 ${
              hud.pursuit.sirenPhase < 0.5
                ? '!border-[#FF2A4B]/70 shadow-[0_0_16px_rgba(255,42,75,0.22)]'
                : '!border-[#3B82F6]/70 shadow-[0_0_16px_rgba(59,130,246,0.22)]'
            }`}
          >
            <AlertTriangle
              className={`h-3.5 w-3.5 shrink-0 ${
                hud.pursuit.sirenPhase < 0.5 ? 'text-[#FF2A4B]' : 'text-[#3B82F6]'
              }`}
            />
            <span className="hud-display text-[10px] font-black italic tracking-[0.12em] text-white uppercase sm:text-[11px]">
              ALERTA N{hud.pursuit.escalationLevel}
            </span>
            <span className="hud-mono text-[10px] font-semibold text-slate-200">
              {hud.pursuit.activeUnits} patr. · {hud.pursuit.takedowns} der.
            </span>
            {hud.pursuit.underFire && (
              <span className="rounded-full bg-[#FF2A4B]/90 px-1.5 py-0.5 text-[9px] font-black tracking-wider text-white uppercase">
                FUEGO
              </span>
            )}
          </div>
        </div>
      )}

      {/* Top row: minimal title/progress left, angular speed/RPM/health/timer right */}
      <div className="flex items-start justify-between gap-4">
        {/* Top-left: position + progress + compact translucent functional buttons */}
        <div className="flex flex-col gap-1.5">
          <div className="flex flex-wrap items-center gap-2 sm:gap-2.5">
            <span className="liquid-glass-hud hud-display flex items-baseline rounded-lg !border-orange-400/50 px-2 py-0.5 text-base font-black italic text-white sm:text-lg">
              <span className="text-orange-400">{hud.race.playerPosition}</span>
              <span className="ml-0.5 text-xs font-semibold text-slate-300">/{hud.race.totalRacers}</span>
            </span>
            <span className="hud-display whitespace-nowrap text-sm font-bold italic tracking-wider text-white drop-shadow-[0_1px_4px_rgba(0,0,0,0.75)] sm:text-base">
              STREET PURSUIT
            </span>
            <span className="hud-mono whitespace-nowrap text-[11px] font-medium text-slate-200 drop-shadow-[0_1px_3px_rgba(0,0,0,0.8)]">
              {progressPct}% · {hud.distanceMeters}/{hud.totalLengthMeters}m
            </span>
            <span className="liquid-glass-hud hidden rounded px-1.5 py-0.5 text-[9px] font-bold tracking-wider text-slate-200 sm:inline">
              {DIFFICULTY_LABELS[hud.difficulty]}
            </span>
          </div>

          <div className="pointer-events-auto flex items-center gap-1.5">
            <button
              type="button"
              onClick={onReturnToMenu}
              className="liquid-glass-hud flex items-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 py-1 text-[11px] font-medium text-slate-100 transition-colors hover:!border-white/35 hover:text-white"
              title="Volver al menú principal"
            >
              <Home className="h-3.5 w-3.5" />
              Menú
            </button>
            <button
              type="button"
              onClick={onReset}
              className="liquid-glass-hud flex items-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 py-1 text-[11px] font-medium text-slate-100 transition-colors hover:!border-white/35 hover:text-white"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Reiniciar
            </button>
            <button
              type="button"
              onClick={onCycleQuality}
              className="liquid-glass-hud flex items-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 py-1 text-[11px] font-medium text-slate-100 transition-colors hover:!border-white/35 hover:text-white"
              title="Cambiar calidad gráfica"
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              {QUALITY_LABELS[hud.graphicsQuality]}
            </button>
            <button
              type="button"
              onClick={onToggleTelemetry}
              className={`liquid-glass-hud flex items-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 py-1 text-[11px] font-medium transition-colors ${
                showTelemetry
                  ? '!border-sky-400/75 !bg-sky-500/25 text-sky-100'
                  : 'text-slate-100 hover:!border-white/35 hover:text-white'
              }`}
              title="Mostrar telemetría de física (tecla T)"
            >
              <Activity className="h-3.5 w-3.5" />
              Física
            </button>
            <button
              type="button"
              onClick={onToggleAudio}
              aria-label={hud.audioMuted ? 'Activar audio' : 'Silenciar audio'}
              aria-pressed={!hud.audioMuted && hud.audioEnabled}
              className={`liquid-glass-hud flex items-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 py-1 text-[11px] font-medium transition-colors ${
                !hud.audioMuted && hud.audioEnabled
                  ? '!border-sky-400/60 !bg-sky-500/20 text-sky-100'
                  : 'text-slate-200 hover:!border-white/35 hover:text-white'
              }`}
              title="Audio (tecla M)"
            >
              {!hud.audioMuted && hud.audioEnabled ? (
                <Volume2 className="h-3.5 w-3.5" />
              ) : (
                <VolumeX className="h-3.5 w-3.5" />
              )}
              Audio
            </button>
          </div>
        </div>

        {/* Top-right: timer + angular diagonal KM/H + RPM arc + Gear + Vehicle Health Bar */}
        <div className="flex flex-col items-end">
          <div className="hud-mono text-xs font-semibold tracking-wider text-slate-100 drop-shadow-[0_1px_4px_rgba(0,0,0,0.85)] sm:text-sm">
            {formatTime(hud.elapsedTimeSec)}
          </div>
          <div className="relative mt-0.5 flex items-baseline gap-2 pr-1">
            <svg
              viewBox="0 0 120 74"
              className="pointer-events-none absolute -right-1 -top-2 h-16 w-28 sm:h-20 sm:w-32"
              aria-hidden="true"
            >
              <path
                d="M 14 66 A 56 56 0 0 1 112 22"
                fill="none"
                stroke="rgba(148,163,184,0.22)"
                strokeWidth="5"
                strokeLinecap="round"
              />
              <path
                d="M 14 66 A 56 56 0 0 1 112 22"
                fill="none"
                stroke={rpmRatio > 0.88 ? '#f59e0b' : '#38bdf8'}
                strokeWidth="5"
                strokeLinecap="round"
                strokeDasharray={arcLen}
                strokeDashoffset={arcOffset}
              />
            </svg>
            <span
              className={`hud-display text-lg font-bold leading-none ${
                hud.reversing || hud.gear === -1 ? 'text-amber-400' : 'text-sky-400'
              }`}
            >
              {gearLabel}
            </span>
            <div className="flex flex-col items-end">
              <span className="hud-display text-4xl font-bold italic leading-none tracking-tight text-white sm:text-5xl">
                {hud.speedKmh}
              </span>
              <span className="hud-display text-[10px] font-semibold tracking-[0.18em] text-slate-200 drop-shadow-[0_1px_3px_rgba(0,0,0,0.85)]">
                KM/H{hud.physics.isDrifting ? ' · DRIFT' : ''}
              </span>
            </div>
          </div>

          {/* Compact Vehicle Health Bar (reuses existing damagePct) */}
          <div
            className="liquid-glass-hud mt-1.5 w-[132px] rounded-lg px-2 py-1 sm:w-[148px]"
            aria-label={`Salud del vehículo: ${healthPct}%`}
          >
            <div className="flex items-center justify-between text-[9px] font-bold tracking-wider uppercase">
              <span className="text-slate-300">{hud.isDestroyed ? 'ESTADO' : 'SALUD'}</span>
              <span className={`hud-mono ${healthTextClass}`}>
                {hud.isDestroyed ? 'DESTRUIDO' : `${healthPct}%`}
              </span>
            </div>
            <div className="mt-0.5 h-1.5 w-full overflow-hidden rounded-full bg-white/12">
              <div
                className={`h-full rounded-full transition-[width,background-color] duration-200 ${healthBarClass}`}
                style={{ width: `${healthPct}%` }}
              />
            </div>
          </div>
        </div>
      </div>

      {/* Collapsible Physics Telemetry Panel (stays tucked top-left when open so center remains clear) */}
      {showTelemetry && (
        <div className="liquid-glass-strong pointer-events-auto absolute left-4 top-[78px] w-[268px] max-w-[calc(100vw-32px)] rounded-xl p-3 text-slate-200">
          <div className="mb-2 flex items-center justify-between border-b border-white/10 pb-1.5 text-[11px] font-semibold text-white">
            <span>Telemetría de Física</span>
            <span className="hud-mono text-slate-400">
              {hud.fps} FPS · {hud.physics.surface}
            </span>
          </div>

          <div className="grid grid-cols-2 gap-x-3 gap-y-1 hud-mono text-[11px]">
            <div className="flex justify-between">
              <span className="text-slate-400">RPM</span>
              <span>{hud.rpm}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-400">Dirección</span>
              <span>{hud.physics.steerAngleDeg}°</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-400">Deriva</span>
              <span className={hud.physics.isDrifting ? 'text-amber-300 font-semibold' : ''}>
                {hud.physics.bodySlipDeg}°
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-400">G Long/Lat</span>
              <span>
                {hud.physics.longAccelG}/{hud.physics.latAccelG}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-400">Grip F/R</span>
              <span>
                {hud.physics.frontGrip}/{hud.physics.rearGrip}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-400">Pitch/Roll</span>
              <span>
                {hud.physics.pitchDeg}°/{hud.physics.rollDeg}°
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-400">Peso F/R</span>
              <span>{hud.physics.weightLong}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-400">Colisiones</span>
              <span className={hud.physics.collisionCount > 0 ? 'text-amber-300' : ''}>
                {hud.physics.collisionCount}
              </span>
            </div>
            <div className="flex justify-between col-span-2">
              <span className="text-slate-400">Daño chasis</span>
              <span className={hud.damagePct >= 65 ? 'text-red-400 font-semibold' : hud.damagePct >= 20 ? 'text-amber-300' : ''}>
                {hud.damagePct}% ({hud.damageStage})
              </span>
            </div>
          </div>

          <div className="mt-2.5 space-y-1 border-t border-white/10 pt-2">
            <div className="flex justify-between text-[10px] text-slate-400 hud-mono">
              <span>Rueda · Suspensión</span>
              <span>Desl. · RPM</span>
            </div>
            <WheelBar
              label="FL"
              compMm={hud.physics.wheelCompression[0]}
              slip={hud.physics.wheelSlip[0]}
              rpm={hud.physics.wheelRpm[0]}
            />
            <WheelBar
              label="FR"
              compMm={hud.physics.wheelCompression[1]}
              slip={hud.physics.wheelSlip[1]}
              rpm={hud.physics.wheelRpm[1]}
            />
            <WheelBar
              label="RL"
              compMm={hud.physics.wheelCompression[2]}
              slip={hud.physics.wheelSlip[2]}
              rpm={hud.physics.wheelRpm[2]}
            />
            <WheelBar
              label="RR"
              compMm={hud.physics.wheelCompression[3]}
              slip={hud.physics.wheelSlip[3]}
              rpm={hud.physics.wheelRpm[3]}
            />
          </div>

          {hud.perf && (
            <div className="mt-2 space-y-0.5 border-t border-white/10 pt-1.5 hud-mono text-[10px] text-slate-300">
              <div className="flex justify-between">
                <span className="text-slate-400">rAF Avg / Máx</span>
                <span>{hud.perf.frameMs}ms / {hud.perf.maxFrameMs}ms</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">rAF p50/p95/p99</span>
                <span>{hud.perf.p50FrameMs} / {hud.perf.p95FrameMs} / {hud.perf.p99FrameMs}ms</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">CPU Avg / p95</span>
                <span>{hud.perf.cpuFrameMs} / {hud.perf.cpuP95FrameMs}ms</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">1% Low · &gt;16.7 / &gt;33ms</span>
                <span>
                  {hud.perf.onePercentLowFps} · {hud.perf.framesOver16_67ms}/{hud.perf.framesOver33_33ms}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Física / AI / Escena</span>
                <span>
                  {hud.perf.physicsMs}({hud.perf.physicsSubsteps}x) · {hud.perf.aiMs} · {hud.perf.sceneUpdateMs}ms
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Submit / GPU</span>
                <span>
                  {hud.perf.renderMs}ms · {hud.perf.gpuMs !== null ? `${hud.perf.gpuMs}ms` : hud.perf.gpuSupported ? '...' : 'N/D'}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Draws / Tris / Tex</span>
                <span>
                  {hud.perf.drawCalls} · {Math.round(hud.perf.triangles / 1000)}k · {hud.perf.textures}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">DPR / Scale / Shd</span>
                <span>
                  {hud.perf.effectivePixelRatio.toFixed(2)} · {Math.round(hud.perf.renderScale * 100)}% · {hud.perf.shadowMapSize > 0 ? `${hud.perf.shadowMapSize}/${hud.perf.shadowCadence}f` : 'off'}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Geo / Ent / Audio</span>
                <span>
                  {hud.perf.geometries} · {hud.perf.activeEntities} · {hud.perf.audioMs}ms
                </span>
              </div>
              {hud.perf.jsHeapUsedMb !== null && (
                <div className="flex justify-between">
                  <span className="text-slate-400">JS Heap</span>
                  <span>{hud.perf.jsHeapUsedMb} MB</span>
                </div>
              )}
            </div>
          )}

          <div className="mt-2 flex items-center justify-between border-t border-white/10 pt-1.5 text-[10px] text-slate-400">
            <span>Audio: {hud.audioMuted ? 'Mute' : hud.audioEnabled ? 'Activo' : 'Listo'}</span>
            <span>H/L · M · R · T</span>
          </div>
        </div>
      )}

      {/* Lower-left minimap positioned cleanly above the steering thumb buttons */}
      <div className="mb-20 sm:mb-24">
        <MiniMap
          points={trackPoints}
          playerX={hud.physics.x}
          playerZ={hud.physics.z}
          playerYawDeg={hud.physics.yawDeg}
          blips={hud.minimapBlips}
        />
      </div>

      {/* Overturned / Destroyed vehicle recovery prompt */}
      {(hud.isDestroyed || hud.isOverturned) && !hud.finished && (
        <div
          className={`liquid-glass-strong pointer-events-auto fixed left-1/2 top-1/2 z-30 -translate-x-1/2 -translate-y-1/2 rounded-2xl border px-7 py-5 text-center ${
            hud.isDestroyed ? '!border-red-500/80' : '!border-orange-400/70'
          }`}
        >
          <div
            className={`hud-display text-xs font-bold tracking-[0.22em] ${
              hud.isDestroyed ? 'text-red-400' : 'text-orange-400'
            }`}
          >
            {hud.isDestroyed ? 'VEHÍCULO DESTRUIDO' : 'VEHÍCULO VOLCADO'}
          </div>
          <p className="mt-1.5 text-xs text-slate-300">
            {hud.isDestroyed
              ? 'Daño crítico en el chasis. Recupera el vehículo, reinicia o vuelve al menú.'
              : 'Recupera el vehículo en la pista o reinicia el recorrido.'}
          </p>
          <div className="mt-4 flex items-center justify-center gap-2">
            <button
              type="button"
              onClick={onRecover}
              className="rounded-lg bg-orange-500 px-4 py-2 text-xs font-bold tracking-wide text-slate-950 hover:bg-orange-400"
            >
              Recuperar
            </button>
            <button
              type="button"
              onClick={onReset}
              className="rounded-lg border border-white/25 bg-white/10 px-4 py-2 text-xs font-semibold tracking-wide text-white hover:bg-white/20"
            >
              Reiniciar
            </button>
            <button
              type="button"
              onClick={onReturnToMenu}
              className="rounded-lg border border-white/20 bg-white/5 px-3.5 py-2 text-xs font-semibold tracking-wide text-slate-200 hover:bg-white/15"
            >
              Menú
            </button>
          </div>
        </div>
      )}

      {/* Synchronized 5-Second Race Start Countdown & Starting Lights */}
      {hud.gameplayMode === 'race' && hud.race.phase === 'countdown' && (
        <div className="pointer-events-none fixed left-1/2 top-[30%] z-30 flex -translate-x-1/2 -translate-y-1/2 flex-col items-center">
          <div className="mb-3 flex items-center gap-2 rounded-full border border-white/20 bg-[#0b101b]/90 px-4 py-2">
            {[5, 4, 3, 2, 1].map((n) => {
              const lit = hud.race.countdownSec <= n;
              return (
                <span
                  key={n}
                  className={`h-3.5 w-3.5 rounded-full border transition-colors ${
                    lit
                      ? 'border-red-300 bg-red-500 shadow-[0_0_12px_rgba(239,68,68,0.85)]'
                      : 'border-white/20 bg-slate-800'
                  }`}
                />
              );
            })}
          </div>
          <div className="hud-display text-7xl font-black italic leading-none text-white drop-shadow-[0_6px_18px_rgba(0,0,0,0.9)] sm:text-8xl">
            {hud.race.countdownSec}
          </div>
          <div className="hud-display mt-1 text-xs font-bold tracking-[0.28em] text-orange-400 uppercase">
            Prepárate
          </div>
        </div>
      )}

      {/* Brief GO! flash after countdown hits zero */}
      {hud.gameplayMode === 'race' && hud.race.phase === 'racing' && hud.race.goFlashTimer > 0 && (
        <div className="pointer-events-none fixed left-1/2 top-[28%] z-30 -translate-x-1/2 -translate-y-1/2 text-center">
          <div className="hud-display text-6xl font-black italic tracking-[0.12em] text-emerald-400 drop-shadow-[0_6px_22px_rgba(16,185,129,0.75)] sm:text-7xl">
            ¡YA!
          </div>
        </div>
      )}

      {/* Point B Competitive Race + Pursuit Finish Screen */}
      {hud.finished && (
        <div className="liquid-glass-strong pointer-events-auto fixed left-1/2 top-1/2 z-30 w-[92vw] max-w-md -translate-x-1/2 -translate-y-1/2 rounded-2xl !border-amber-400/60 px-6 py-5 text-center">
          <div className="hud-display text-xs font-bold tracking-[0.22em] text-amber-400">
            CARRERA FINALIZADA · P{hud.race.playerPosition} / {hud.race.totalRacers}
          </div>
          <div className="hud-display mt-1 text-3xl font-black italic text-white">
            {formatTime(hud.finishTimeSec ?? hud.elapsedTimeSec)}
          </div>
          <div className="hud-mono mt-1 text-[11px] text-slate-300">
            Vel. máxima: {hud.topSpeedKmh} km/h · Derribos policiales: {hud.pursuit.takedowns} · Alerta N{hud.pursuit.escalationLevel}
          </div>

          <div className="mt-4 space-y-1.5 text-left">
            {hud.race.standings.map((entry) => (
              <div
                key={entry.id}
                className={`flex items-center justify-between rounded-lg border px-3 py-1.5 text-xs ${
                  entry.isPlayer
                    ? 'border-orange-400/70 bg-orange-500/15 text-white'
                    : 'border-white/10 bg-white/5 text-slate-200'
                }`}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span className="hud-display w-5 font-black italic text-amber-400">
                    {entry.position}
                  </span>
                  <span
                    className="h-2.5 w-2.5 shrink-0 rounded-full border border-white/40"
                    style={{ backgroundColor: `#${entry.colorHex.toString(16).padStart(6, '0')}` }}
                  />
                  <span className="truncate font-semibold">
                    {entry.displayName} {entry.isPlayer ? '(Tú)' : `· ${entry.driverLabel}`}
                  </span>
                </div>
                <span className="hud-mono ml-2 shrink-0 text-[11px] text-slate-300">
                  {entry.finishTimeSec !== null ? formatTime(entry.finishTimeSec) : `-${entry.gapMeters} m`}
                </span>
              </div>
            ))}
          </div>

          <div className="mt-4 flex items-center justify-center gap-2.5">
            <button
              type="button"
              onClick={onReset}
              className="rounded-lg bg-orange-500 px-5 py-2 text-xs font-black italic tracking-wider text-slate-950 uppercase hover:bg-orange-400"
            >
              Revancha
            </button>
            <button
              type="button"
              onClick={onReturnToMenu}
              className="rounded-lg border border-white/25 bg-white/10 px-4 py-2 text-xs font-semibold tracking-wider text-white uppercase hover:bg-white/20"
            >
              Menú
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
