import {
  Car,
  Check,
  ChevronLeft,
  ChevronRight,
  Flag,
  Gauge,
  Lightbulb,
  Play,
  Sliders,
  Sun,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ENVIRONMENT_PRESETS,
  ENVIRONMENT_PRESET_ORDER,
  type EnvironmentPresetId,
} from '../game/environment/EnvironmentPresets';
import type { GameScreenMode, GraphicsQuality, RaceDifficulty } from '../game/types';
import { PLAYABLE_VEHICLES, getVehicleSpec } from '../game/vehicles/VehicleCatalog';

interface MainMenuProps {
  mode: GameScreenMode;
  environmentId: EnvironmentPresetId;
  selectedVehicleId: string;
  graphicsQuality: GraphicsQuality;
  difficulty: RaceDifficulty;
  totalLengthMeters: number;
  audioMuted: boolean;
  headlightMode: 'low' | 'high';
  onChangeMode: (mode: GameScreenMode) => void;
  onStartRace: () => void;
  onSelectDifficulty: (difficulty: RaceDifficulty) => void;
  onSelectEnvironment: (id: EnvironmentPresetId) => void;
  onSelectVehicle: (id: string) => void;
  onCycleQuality: () => void;
  onSelectQuality: (quality: GraphicsQuality) => void;
  onToggleAudio: () => void;
  onToggleHeadlights: () => void;
  onOrbitGarage: (dx: number, dy: number) => void;
  onZoomGarage: (delta: number) => void;
  onGarageDragging: (dragging: boolean) => void;
}

const QUALITY_LABELS: Record<GraphicsQuality, string> = {
  low: 'BAJA',
  medium: 'MEDIA',
  high: 'ALTA',
};

const QUALITY_OPTIONS: readonly GraphicsQuality[] = ['low', 'medium', 'high'];

const DIFFICULTY_OPTIONS: ReadonlyArray<{ id: RaceDifficulty; label: string }> = [
  { id: 'easy', label: 'FÁCIL' },
  { id: 'normal', label: 'NORMAL' },
  { id: 'hard', label: 'DIFÍCIL' },
  { id: 'expert', label: 'EXPERTO' },
];

const DIFFICULTY_LABELS: Record<RaceDifficulty, string> = {
  easy: 'FÁCIL',
  normal: 'NORMAL',
  hard: 'DIFÍCIL',
  expert: 'EXPERTO',
};

function hexToCss(hex: number): string {
  return `#${hex.toString(16).padStart(6, '0')}`;
}

export function MainMenu({
  mode,
  environmentId,
  selectedVehicleId,
  graphicsQuality,
  difficulty,
  totalLengthMeters,
  audioMuted,
  headlightMode,
  onChangeMode,
  onStartRace,
  onSelectDifficulty,
  onSelectEnvironment,
  onSelectVehicle,
  onCycleQuality,
  onSelectQuality,
  onToggleAudio,
  onToggleHeadlights,
  onOrbitGarage,
  onZoomGarage,
  onGarageDragging,
}: MainMenuProps) {
  const dragPointerRef = useRef<number | null>(null);
  const lastPosRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const dockRef = useRef<HTMLDivElement | null>(null);
  const dockDragRef = useRef<{ active: boolean; startX: number; scrollStart: number; moved: boolean }>({
    active: false,
    startX: 0,
    scrollStart: 0,
    moved: false,
  });
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);
  const [activeSheet, setActiveSheet] = useState<'none' | 'options'>('none');

  const updateDockScrollState = useCallback(() => {
    const el = dockRef.current;
    if (!el) return;
    setCanScrollLeft(el.scrollLeft > 4);
    setCanScrollRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 4);
  }, []);

  useEffect(() => {
    if (mode !== 'menu') return;
    updateDockScrollState();
    const timer = window.setTimeout(updateDockScrollState, 60);
    window.addEventListener('resize', updateDockScrollState);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('resize', updateDockScrollState);
    };
  }, [mode, updateDockScrollState]);

  const scrollDockBy = useCallback((dir: -1 | 1) => {
    const el = dockRef.current;
    if (!el) return;
    const step = Math.max(220, Math.round(el.clientWidth * 0.65));
    el.scrollBy({ left: dir * step, behavior: 'smooth' });
  }, []);

  const cycleDifficulty = useCallback(() => {
    const idx = DIFFICULTY_OPTIONS.findIndex((o) => o.id === difficulty);
    const next = DIFFICULTY_OPTIONS[(idx + 1) % DIFFICULTY_OPTIONS.length];
    onSelectDifficulty(next.id);
  }, [difficulty, onSelectDifficulty]);

  if (mode === 'race') return null;

  const currentEnv = ENVIRONMENT_PRESETS[environmentId] ?? ENVIRONMENT_PRESETS.night;
  const spec = getVehicleSpec(selectedVehicleId) ?? PLAYABLE_VEHICLES[0];
  const currentIdx = Math.max(0, PLAYABLE_VEHICLES.findIndex((v) => v.id === spec.id));
  const maxSpeedKmh = Math.round(spec.physics.maxForwardSpeedMs * 3.6);
  const brakeKn = (spec.physics.brakeForceMax / 1000).toFixed(1);
  const gripG = spec.physics.tirePeakMu.toFixed(2);
  const routeKm = (totalLengthMeters / 1000).toFixed(2);

  const cycleVehicle = (dir: -1 | 1) => {
    const nextIdx = (currentIdx + dir + PLAYABLE_VEHICLES.length) % PLAYABLE_VEHICLES.length;
    onSelectVehicle(PLAYABLE_VEHICLES[nextIdx].id);
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    dragPointerRef.current = e.pointerId;
    lastPosRef.current = { x: e.clientX, y: e.clientY };
    e.currentTarget.setPointerCapture(e.pointerId);
    onGarageDragging(true);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (dragPointerRef.current !== e.pointerId) return;
    const dx = e.clientX - lastPosRef.current.x;
    const dy = e.clientY - lastPosRef.current.y;
    lastPosRef.current = { x: e.clientX, y: e.clientY };
    onOrbitGarage(dx, dy);
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (dragPointerRef.current !== e.pointerId) return;
    dragPointerRef.current = null;
    onGarageDragging(false);
  };

  // --- MAIN MENU OVERLAY (Aggressive Street-Racing UI with Clear Center 3D Car) ---
  if (mode === 'menu') {
    return (
      <div className="fixed inset-0 z-20 flex flex-col justify-between">
        {/* Interactive 3D orbit backdrop behind HUD and bottom dock */}
        <div
          className="absolute inset-0 cursor-grab touch-none active:cursor-grabbing"
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          onWheel={(e) => onZoomGarage(e.deltaY)}
          aria-label="Arrastrar para inspeccionar el vehículo 3D"
        />

        {/* 1. CABECERA SUPERIOR */}
        <header className="pointer-events-none relative z-10 flex items-start justify-between gap-4 px-4 pt-3 sm:px-6 sm:pt-4">
          {/* Top-Left Title Plaque + Active Summary Badge */}
          <div className="flex flex-col items-start gap-1.5">
            <div className="relative flex items-center gap-2.5 rounded-r-md bg-[rgba(10,12,18,0.82)] py-1.5 pl-3.5 pr-4 shadow-[0_8px_24px_rgba(0,0,0,0.65)] backdrop-blur-sm">
              {/* Lateral orange racing accent bar */}
              <span
                aria-hidden="true"
                className="absolute bottom-0 left-0 top-0 w-1 bg-gradient-to-b from-[#FF6A00] via-[#FF5E00] to-[#D92600]"
              />
              <h1 className="hud-display flex items-center gap-2 text-xl font-black italic tracking-[0.08em] text-white sm:text-3xl">
                <span className="drop-shadow-[0_2px_6px_rgba(0,0,0,0.85)]">STREET</span>
                <span className="bg-gradient-to-r from-[#FF7A1A] via-[#FF5E00] to-[#D92600] bg-clip-text text-transparent drop-shadow-[0_2px_10px_rgba(255,94,0,0.45)]">
                  PURSUIT
                </span>
              </h1>
              {/* Sleek street-racing wing chevron */}
              <svg
                aria-hidden="true"
                viewBox="0 0 28 18"
                className="h-4 w-6 shrink-0 text-[#FF5E00] drop-shadow-[0_0_8px_rgba(255,94,0,0.5)] sm:h-5 sm:w-7"
                fill="currentColor"
              >
                <path d="M2 2 L12 10 L14 15 L4 6 Z M26 2 L16 10 L14 15 L24 6 Z M8 1 L14 6 L20 1 L14 9 Z" />
              </svg>
            </div>

            {/* Active vehicle / route / preset pill badge */}
            <div className="flex items-center gap-2 rounded border border-orange-500/40 bg-[rgba(10,12,18,0.85)] px-3 py-1 text-[10px] font-bold tracking-[0.14em] text-slate-100 uppercase shadow-md sm:text-[11px]">
              <span
                className="h-2 w-2 shrink-0 rounded-full ring-2 ring-orange-500/30"
                style={{ backgroundColor: hexToCss(spec.visual.paintColor) }}
              />
              <span className="whitespace-nowrap">
                {spec.displayName} <span className="mx-1 text-slate-500">•</span> {currentEnv.shortLabel}
                <span className="mx-1 text-slate-500">•</span>
                <span className="hud-mono text-orange-400">{routeKm} KM</span>
              </span>
            </div>
          </div>

          {/* Top-Right Solid Compact Quality Chip */}
          <button
            type="button"
            onClick={onCycleQuality}
            aria-label={`Calidad gráfica: ${QUALITY_LABELS[graphicsQuality]}. Pulsar para cambiar`}
            className="pointer-events-auto flex shrink-0 items-center gap-1.5 rounded border border-white/20 bg-[rgba(10,12,18,0.88)] px-3 py-1.5 text-[11px] font-bold tracking-[0.12em] text-white uppercase shadow-lg transition-all duration-150 hover:border-orange-400/70 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-400"
          >
            <Sliders className="h-3.5 w-3.5 text-orange-400" />
            <span className="whitespace-nowrap">{QUALITY_LABELS[graphicsQuality]}</span>
          </button>
        </header>

        {/* Optional Functional Drawer for Opciones */}
        {activeSheet === 'options' && (
          <div className="pointer-events-auto fixed inset-0 z-30 flex items-center justify-center bg-black/65 px-4 backdrop-blur-xs">
              <div className="w-full max-w-md rounded-lg border border-white/15 bg-[#0c1018]/95 p-5 shadow-2xl">
                <div className="mb-3 h-1 w-full rounded-full bg-[#7B8798]" />
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="text-[10px] font-bold tracking-[0.18em] text-slate-400 uppercase">
                      Sistema
                    </div>
                    <h2 className="hud-display mt-0.5 text-xl font-black italic tracking-wider text-white uppercase">
                      Opciones
                    </h2>
                  </div>
                  <button
                    type="button"
                    onClick={() => setActiveSheet('none')}
                    aria-label="Cerrar opciones"
                    className="rounded border border-white/15 bg-white/5 p-1.5 text-slate-300 hover:text-white"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>

                <div className="mt-4 space-y-3.5">
                  <div>
                    <div className="mb-1.5 text-[11px] font-bold tracking-wider text-[#CBD5E1] uppercase">
                      Dificultad IA y Policía
                    </div>
                    <div className="grid grid-cols-4 gap-1.5">
                      {DIFFICULTY_OPTIONS.map((opt) => {
                        const active = opt.id === difficulty;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => onSelectDifficulty(opt.id)}
                            className={`rounded border py-2 text-[10px] font-bold tracking-wider uppercase transition-all duration-150 ${
                              active
                                ? 'border-[#FF5E00] bg-[#FF5E00]/20 text-white'
                                : 'border-white/15 bg-[#141923] text-slate-300 hover:border-white/35'
                            }`}
                          >
                            {opt.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div>
                    <div className="mb-1.5 text-[11px] font-bold tracking-wider text-[#CBD5E1] uppercase">
                      Calidad Gráfica
                    </div>
                    <div className="grid grid-cols-3 gap-2">
                      {QUALITY_OPTIONS.map((q) => {
                        const active = q === graphicsQuality;
                        return (
                          <button
                            key={q}
                            type="button"
                            onClick={() => onSelectQuality(q)}
                            className={`rounded border py-2 text-xs font-bold tracking-wider uppercase transition-all duration-150 ${
                              active
                                ? 'border-[#FF5E00] bg-[#FF5E00]/20 text-white'
                                : 'border-white/15 bg-[#141923] text-slate-300 hover:border-white/35'
                            }`}
                          >
                            {QUALITY_LABELS[q]}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2.5">
                    <button
                      type="button"
                      onClick={onToggleAudio}
                      className="flex items-center justify-between rounded border border-white/15 bg-[#141923] px-3 py-2.5 text-left transition-colors hover:border-white/35"
                    >
                      <div>
                        <div className="text-[10px] font-bold tracking-wider text-slate-400 uppercase">
                          Audio Motor
                        </div>
                        <div className="text-xs font-bold text-white">
                          {audioMuted ? 'Silenciado' : 'Activado'}
                        </div>
                      </div>
                      {audioMuted ? (
                        <VolumeX className="h-4 w-4 text-rose-400" />
                      ) : (
                        <Volume2 className="h-4 w-4 text-emerald-400" />
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={onToggleHeadlights}
                      className="flex items-center justify-between rounded border border-white/15 bg-[#141923] px-3 py-2.5 text-left transition-colors hover:border-white/35"
                    >
                      <div>
                        <div className="text-[10px] font-bold tracking-wider text-slate-400 uppercase">
                          Faros
                        </div>
                        <div className="text-xs font-bold text-white">
                          {headlightMode === 'high' ? 'Largas' : 'Cortas'}
                        </div>
                      </div>
                      <Lightbulb
                        className={`h-4 w-4 ${
                          headlightMode === 'high' ? 'text-amber-300' : 'text-slate-300'
                        }`}
                      />
                    </button>
                  </div>
                </div>

                <div className="mt-4 flex justify-end">
                  <button
                    type="button"
                    onClick={() => setActiveSheet('none')}
                    className="rounded bg-white px-4 py-1.5 text-xs font-bold tracking-wider text-slate-950 uppercase hover:bg-slate-200"
                  >
                    Listo
                  </button>
                </div>
              </div>
          </div>
        )}

        {/* 2. DOCK INFERIOR HORIZONTAL DESLIZABLE BORDE A BORDE */}
        <footer
          className="pointer-events-auto relative z-10 w-full border-t border-white/10 bg-[rgba(8,10,15,0.92)] shadow-[0_-12px_36px_rgba(0,0,0,0.75)] backdrop-blur-md"
          style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}
        >
          {/* Subtle neon accent hairline across top edge */}
          <div
            aria-hidden="true"
            className="h-[2px] w-full bg-gradient-to-r from-[#FF5E00] via-[#FF7A1A]/75 to-[#00A8FF]/55"
          />

          {/* Left horizontal scroll nudger */}
          {canScrollLeft && (
            <button
              type="button"
              onClick={() => scrollDockBy(-1)}
              aria-label="Desplazar menú a la izquierda"
              className="absolute bottom-2 left-1.5 top-2 z-20 flex w-8 items-center justify-center rounded-md border border-white/15 bg-[#0b0f17]/90 text-white shadow-lg backdrop-blur-sm transition-colors hover:border-orange-400 hover:text-orange-400"
            >
              <ChevronLeft className="h-5 w-5" />
            </button>
          )}

          {/* Right horizontal scroll nudger */}
          {canScrollRight && (
            <button
              type="button"
              onClick={() => scrollDockBy(1)}
              aria-label="Desplazar menú a la derecha"
              className="absolute bottom-2 right-1.5 top-2 z-20 flex w-8 items-center justify-center rounded-md border border-white/15 bg-[#0b0f17]/90 text-white shadow-lg backdrop-blur-sm transition-colors hover:border-orange-400 hover:text-orange-400"
            >
              <ChevronRight className="h-5 w-5" />
            </button>
          )}

          <div
            ref={dockRef}
            onScroll={updateDockScrollState}
            onWheel={(e) => {
              const el = dockRef.current;
              if (!el) return;
              if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
                el.scrollLeft += e.deltaY;
                updateDockScrollState();
              }
            }}
            onMouseDown={(e) => {
              const el = dockRef.current;
              if (!el || e.button !== 0) return;
              dockDragRef.current = {
                active: true,
                startX: e.clientX,
                scrollStart: el.scrollLeft,
                moved: false,
              };
            }}
            onMouseMove={(e) => {
              const st = dockDragRef.current;
              const el = dockRef.current;
              if (!st.active || !el) return;
              const dx = e.clientX - st.startX;
              if (Math.abs(dx) > 7) {
                st.moved = true;
              }
              if (st.moved) {
                el.scrollLeft = st.scrollStart - dx;
                updateDockScrollState();
              }
            }}
            onMouseUp={() => {
              dockDragRef.current.active = false;
              window.setTimeout(() => {
                dockDragRef.current.moved = false;
              }, 0);
            }}
            onMouseLeave={() => {
              dockDragRef.current.active = false;
              dockDragRef.current.moved = false;
            }}
            onClickCapture={(e) => {
              if (dockDragRef.current.moved) {
                e.preventDefault();
                e.stopPropagation();
                dockDragRef.current.moved = false;
              }
            }}
            className="menu-scroll-strip flex h-[clamp(90px,22vh,126px)] cursor-grab items-stretch gap-3 overflow-x-auto overflow-y-hidden px-5 py-2 active:cursor-grabbing sm:gap-4 sm:px-8 sm:py-2.5"
            style={{ scrollSnapType: 'x proximity' }}
          >
            {/* Tarjeta 1 — CARRERA (Incluye Rivales, Tráfico y Persecución Policial) */}
            <button
              type="button"
              onClick={onStartRace}
              style={{
                background: 'linear-gradient(135deg, #FF5E00 0%, #D92600 100%)',
                scrollSnapAlign: 'start',
              }}
              className="group relative flex min-w-[235px] shrink-0 -skew-x-6 flex-col justify-between overflow-hidden rounded-[6px] border border-[#FF944D] px-4 py-1.5 text-left shadow-[0_6px_22px_rgba(255,94,0,0.38)] transition-all duration-150 hover:scale-[1.02] hover:border-white active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white sm:min-w-[295px] sm:px-5 sm:py-2"
            >
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 opacity-15"
                style={{
                  backgroundImage:
                    'repeating-linear-gradient(-35deg, #ffffff 0px, #ffffff 2px, transparent 2px, transparent 12px)',
                }}
              />
              <div className="relative z-10 flex skew-x-6 items-center justify-between gap-2">
                <span className="rounded-[2px] bg-black/30 px-1.5 py-0.5 text-[9px] font-extrabold tracking-[0.16em] text-white uppercase whitespace-nowrap">
                  MODO PRINCIPAL
                </span>
                <Flag className="h-3.5 w-3.5 text-white/95 sm:h-4 sm:w-4" />
              </div>

              <div className="relative z-10 skew-x-6">
                <div className="hud-display flex items-center gap-2 text-lg font-black italic leading-none tracking-[0.06em] text-white uppercase sm:text-2xl">
                  <Play className="h-4 w-4 fill-white sm:h-5 sm:w-5" />
                  <span>CARRERA</span>
                </div>
                <div className="mt-0.5 whitespace-nowrap text-[10px] font-bold tracking-[0.12em] text-orange-50/95 uppercase sm:mt-1 sm:text-[11px]">
                  {routeKm} KM · TRÁFICO Y POLICÍA
                </div>
              </div>

              <span
                aria-hidden="true"
                className="absolute bottom-0 left-0 right-0 h-[3px] bg-white/80 opacity-60 transition-opacity duration-150 group-hover:opacity-100 group-focus-visible:opacity-100"
              />
            </button>

            {/* Tarjeta 2 — GARAJE */}
            <button
              type="button"
              onClick={() => onChangeMode('garage')}
              style={{ scrollSnapAlign: 'start' }}
              className="group relative flex min-w-[210px] shrink-0 -skew-x-6 flex-col justify-between overflow-hidden rounded-[6px] border border-white/12 bg-[#141923] px-4 py-2 text-left transition-all duration-150 hover:scale-[1.02] hover:border-[#00A8FF]/70 active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00A8FF] sm:min-w-[255px] sm:px-5 sm:py-2.5"
            >
              <span
                aria-hidden="true"
                className="absolute left-0 right-0 top-0 h-[3px] bg-[#00A8FF]"
              />
              <div className="flex skew-x-6 items-center justify-between gap-2 pt-0.5">
                <span className="text-[9px] font-extrabold tracking-[0.16em] text-[#00A8FF] uppercase whitespace-nowrap">
                  FLOTA
                </span>
                <Car className="h-4 w-4 text-[#00A8FF]" />
              </div>
              <div className="skew-x-6">
                <div className="hud-display text-base font-black italic leading-none tracking-[0.06em] text-white uppercase sm:text-lg">
                  GARAJE
                </div>
                <div className="mt-1 truncate text-[10px] font-semibold tracking-wider text-[#CBD5E1] uppercase">
                  {PLAYABLE_VEHICLES.length} AUTOS DISPONIBLES
                </div>
              </div>
              <span
                aria-hidden="true"
                className="absolute bottom-0 left-0 right-0 h-[2px] bg-[#00A8FF] opacity-0 shadow-[0_0_10px_#00A8FF] transition-opacity duration-150 group-hover:opacity-100 group-focus-visible:opacity-100 group-active:opacity-100"
              />
            </button>

            {/* Tarjeta 3 — ENTORNO */}
            <button
              type="button"
              onClick={() => onChangeMode('environment')}
              style={{ scrollSnapAlign: 'start' }}
              className="group relative flex min-w-[210px] shrink-0 -skew-x-6 flex-col justify-between overflow-hidden rounded-[6px] border border-white/12 bg-[#141923] px-4 py-2 text-left transition-all duration-150 hover:scale-[1.02] hover:border-[#FFB800]/70 active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FFB800] sm:min-w-[255px] sm:px-5 sm:py-2.5"
            >
              <span
                aria-hidden="true"
                className="absolute left-0 right-0 top-0 h-[3px] bg-[#FFB800]"
              />
              <div className="flex skew-x-6 items-center justify-between gap-2 pt-0.5">
                <span className="text-[9px] font-extrabold tracking-[0.16em] text-[#FFB800] uppercase whitespace-nowrap">
                  PISTA
                </span>
                <Sun className="h-4 w-4 text-[#FFB800]" />
              </div>
              <div className="skew-x-6">
                <div className="hud-display text-base font-black italic leading-none tracking-[0.06em] text-white uppercase sm:text-lg">
                  ENTORNO
                </div>
                <div className="mt-1 truncate text-[10px] font-semibold tracking-wider text-[#CBD5E1] uppercase">
                  NOCHE / DÍA / NIEBLA
                </div>
              </div>
              <span
                aria-hidden="true"
                className="absolute bottom-0 left-0 right-0 h-[2px] bg-[#FFB800] opacity-0 shadow-[0_0_10px_#FFB800] transition-opacity duration-150 group-hover:opacity-100 group-focus-visible:opacity-100 group-active:opacity-100"
              />
            </button>

            {/* Tarjeta 4 — DIFICULTAD */}
            <button
              type="button"
              onClick={cycleDifficulty}
              style={{ scrollSnapAlign: 'start' }}
              className="group relative flex min-w-[210px] shrink-0 -skew-x-6 flex-col justify-between overflow-hidden rounded-[6px] border border-white/12 bg-[#141923] px-4 py-2 text-left transition-all duration-150 hover:scale-[1.02] hover:border-emerald-400/70 active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 sm:min-w-[255px] sm:px-5 sm:py-2.5"
            >
              <span
                aria-hidden="true"
                className="absolute left-0 right-0 top-0 h-[3px] bg-emerald-400"
              />
              <div className="flex skew-x-6 items-center justify-between gap-2 pt-0.5">
                <span className="text-[9px] font-extrabold tracking-[0.16em] text-emerald-400 uppercase whitespace-nowrap">
                  RIVALES Y POLICÍA
                </span>
                <Gauge className="h-4 w-4 text-emerald-400" />
              </div>
              <div className="skew-x-6">
                <div className="hud-display text-base font-black italic leading-none tracking-[0.06em] text-white uppercase sm:text-lg">
                  {DIFFICULTY_LABELS[difficulty]}
                </div>
                <div className="mt-1 truncate text-[10px] font-semibold tracking-wider text-[#CBD5E1] uppercase">
                  PULSAR PARA CAMBIAR NIVEL
                </div>
              </div>
              <span
                aria-hidden="true"
                className="absolute bottom-0 left-0 right-0 h-[2px] bg-emerald-400 opacity-0 shadow-[0_0_10px_#34d399] transition-opacity duration-150 group-hover:opacity-100 group-focus-visible:opacity-100 group-active:opacity-100"
              />
            </button>

            {/* Tarjeta 5 — OPCIONES */}
            <button
              type="button"
              onClick={() => setActiveSheet('options')}
              style={{ scrollSnapAlign: 'start' }}
              className="group relative flex min-w-[210px] shrink-0 -skew-x-6 flex-col justify-between overflow-hidden rounded-[6px] border border-white/12 bg-[#141923] px-4 py-2 text-left transition-all duration-150 hover:scale-[1.02] hover:border-[#7B8798] active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#7B8798] sm:min-w-[255px] sm:px-5 sm:py-2.5"
            >
              <span
                aria-hidden="true"
                className="absolute left-0 right-0 top-0 h-[3px] bg-[#7B8798]"
              />
              <div className="flex skew-x-6 items-center justify-between gap-2 pt-0.5">
                <span className="text-[9px] font-extrabold tracking-[0.16em] text-[#94A3B8] uppercase whitespace-nowrap">
                  SISTEMA
                </span>
                <Sliders className="h-4 w-4 text-[#94A3B8]" />
              </div>
              <div className="skew-x-6">
                <div className="hud-display text-base font-black italic leading-none tracking-[0.06em] text-white uppercase sm:text-lg">
                  OPCIONES
                </div>
                <div className="mt-1 truncate text-[10px] font-semibold tracking-wider text-[#CBD5E1] uppercase">
                  GRÁFICOS Y AUDIO
                </div>
              </div>
              <span
                aria-hidden="true"
                className="absolute bottom-0 left-0 right-0 h-[2px] bg-[#7B8798] opacity-0 transition-opacity duration-150 group-hover:opacity-100 group-focus-visible:opacity-100 group-active:opacity-100"
              />
            </button>
          </div>
        </footer>
      </div>
    );
  }

  // --- 3D VEHICLE SELECTION GARAGE (Browse all 4 reference-based fleet models!) ---
  if (mode === 'garage') {
    return (
      <div className="fixed inset-0 z-20 flex flex-col justify-between">
        <div
          className="absolute inset-0 cursor-grab touch-none active:cursor-grabbing"
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          onWheel={(e) => onZoomGarage(e.deltaY)}
          aria-label="Arrastrar para rotar el vehículo"
        />

        {/* Top bar */}
        <div className="pointer-events-none relative z-10 flex items-center justify-between safe-pad pb-0">
          <button
            type="button"
            onClick={() => onChangeMode('menu')}
            className="pointer-events-auto flex items-center gap-1 rounded-md border border-white/20 bg-[#0b101b]/90 px-3 py-1.5 text-xs font-semibold text-slate-200 hover:border-white/40 hover:text-white"
          >
            <ChevronLeft className="h-4 w-4" />
            Volver
          </button>

          <div className="text-right">
            <div className="hud-display text-lg font-extrabold italic tracking-wider text-white sm:text-xl">
              {spec.displayName}
            </div>
            <div className="text-[11px] font-medium tracking-wider text-orange-400 uppercase">
              {spec.categoryLabel} · {currentIdx + 1} / {PLAYABLE_VEHICLES.length}
            </div>
          </div>
        </div>

        {/* Left / Right carousel arrows flanking the live 3D car */}
        <div className="pointer-events-none relative z-10 flex items-center justify-between px-3 sm:px-5">
          <button
            type="button"
            onClick={() => cycleVehicle(-1)}
            aria-label="Vehículo anterior"
            className="pointer-events-auto flex h-10 w-10 items-center justify-center rounded-full border border-white/25 bg-[#0b101b]/88 text-white hover:border-orange-400 hover:text-orange-300"
          >
            <ChevronLeft className="h-5 w-5" />
          </button>
          <button
            type="button"
            onClick={() => cycleVehicle(1)}
            aria-label="Siguiente vehículo"
            className="pointer-events-auto flex h-10 w-10 items-center justify-center rounded-full border border-white/25 bg-[#0b101b]/88 text-white hover:border-orange-400 hover:text-orange-300"
          >
            <ChevronRight className="h-5 w-5" />
          </button>
        </div>

        {/* Bottom fleet selector chips + live specs panel */}
        <div className="pointer-events-none relative z-10 safe-pad pt-0">
          <div className="pointer-events-auto mx-auto mb-2 flex max-w-4xl items-center justify-center gap-2">
            {PLAYABLE_VEHICLES.map((v) => {
              const active = v.id === spec.id;
              return (
                <button
                  key={v.id}
                  type="button"
                  onClick={() => onSelectVehicle(v.id)}
                  className={`flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-[10px] font-bold tracking-wider uppercase sm:px-3 sm:text-[11px] ${
                    active
                      ? 'border-orange-400 bg-[#0b101b]/95 text-white'
                      : 'border-white/15 bg-[#0b101b]/80 text-slate-300 hover:border-white/35'
                  }`}
                >
                  <span
                    className="h-2.5 w-2.5 rounded-full border border-white/40"
                    style={{ backgroundColor: hexToCss(v.visual.paintColor) }}
                  />
                  <span className="hidden sm:inline">{v.displayName}</span>
                  <span className="sm:hidden">{v.displayName.split(' ')[0]}</span>
                </button>
              );
            })}
          </div>

          <div className="pointer-events-auto mx-auto flex max-w-4xl flex-wrap items-center justify-between gap-3 rounded-xl border border-white/15 bg-[#0b101b]/92 px-4 py-2.5 sm:px-5 sm:py-3">
            <div className="grid flex-1 grid-cols-5 gap-2 text-center sm:gap-4">
              <div>
                <div className="text-[9px] font-semibold tracking-wider text-slate-400 uppercase">Vel. máx.</div>
                <div className="hud-mono text-xs font-bold text-white sm:text-sm">{maxSpeedKmh} <span className="text-[9px] text-slate-400">km/h</span></div>
              </div>
              <div>
                <div className="text-[9px] font-semibold tracking-wider text-slate-400 uppercase">Torque</div>
                <div className="hud-mono text-xs font-bold text-white sm:text-sm">{spec.physics.peakTorqueNm} <span className="text-[9px] text-slate-400">Nm</span></div>
              </div>
              <div>
                <div className="text-[9px] font-semibold tracking-wider text-slate-400 uppercase">Frenado</div>
                <div className="hud-mono text-xs font-bold text-white sm:text-sm">{brakeKn} <span className="text-[9px] text-slate-400">kN</span></div>
              </div>
              <div>
                <div className="text-[9px] font-semibold tracking-wider text-slate-400 uppercase">Agarre</div>
                <div className="hud-mono text-xs font-bold text-white sm:text-sm">{gripG} <span className="text-[9px] text-slate-400">G</span></div>
              </div>
              <div>
                <div className="text-[9px] font-semibold tracking-wider text-slate-400 uppercase">Peso</div>
                <div className="hud-mono text-xs font-bold text-white sm:text-sm">{spec.collision.massKg} <span className="text-[9px] text-slate-400">kg</span></div>
              </div>
            </div>

            <button
              type="button"
              onClick={onStartRace}
              className="flex items-center gap-1.5 rounded-lg bg-orange-500 px-5 py-2.5 text-xs font-black italic tracking-[0.12em] text-slate-950 uppercase hover:bg-orange-400"
            >
              <Play className="h-3.5 w-3.5 fill-slate-950" />
              Correr
            </button>
          </div>
        </div>
      </div>
    );
  }

  // --- LIVE ENVIRONMENT SELECTION ---
  return (
    <div className="pointer-events-none fixed inset-0 z-20 flex flex-col justify-between safe-pad">
      <div className="flex items-center justify-between gap-4">
        <button
          type="button"
          onClick={() => onChangeMode('menu')}
          className="pointer-events-auto flex items-center gap-1 rounded-md border border-white/20 bg-[#0b101b]/90 px-3 py-1.5 text-xs font-semibold text-slate-200 hover:border-white/40 hover:text-white"
        >
          <ChevronLeft className="h-4 w-4" />
          Volver
        </button>

        <div className="text-right">
          <div className="hud-display text-lg font-extrabold italic tracking-wider text-white sm:text-xl">
            Entorno y Hora
          </div>
          <div className="text-[11px] font-medium text-slate-300">
            {currentEnv.description}
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="pointer-events-auto grid flex-1 grid-cols-2 gap-2 sm:grid-cols-4 sm:gap-2.5 max-w-3xl">
          {ENVIRONMENT_PRESET_ORDER.map((id) => {
            const preset = ENVIRONMENT_PRESETS[id];
            const active = id === environmentId;
            return (
              <button
                key={id}
                type="button"
                onClick={() => onSelectEnvironment(id)}
                className={`flex flex-col overflow-hidden rounded-lg border text-left transition-colors ${
                  active
                    ? 'border-orange-400 bg-[#0b101b]/95 shadow-lg shadow-orange-950/40'
                    : 'border-white/15 bg-[#0b101b]/88 hover:border-white/40'
                }`}
              >
                <div className="h-2.5 w-full" style={{ background: preset.swatchGradient }} />
                <div className="px-2.5 py-2">
                  <div className="flex items-center justify-between gap-1">
                    <span className={`text-xs font-bold ${active ? 'text-orange-300' : 'text-white'}`}>
                      {preset.shortLabel}
                    </span>
                    {active && <Check className="h-3.5 w-3.5 text-orange-400 shrink-0" />}
                  </div>
                  <div className="mt-0.5 truncate text-[10px] text-slate-400">
                    {preset.label}
                  </div>
                </div>
              </button>
            );
          })}
        </div>

        <button
          type="button"
          onClick={onStartRace}
          className="pointer-events-auto flex items-center gap-2 rounded-lg bg-orange-500 px-6 py-3 text-xs font-black italic tracking-[0.14em] text-slate-950 uppercase shadow-lg shadow-orange-950/50 hover:bg-orange-400"
        >
          <Play className="h-4 w-4 fill-slate-950" />
          Jugar
        </button>
      </div>
    </div>
  );
}
