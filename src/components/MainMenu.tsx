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
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
  sfxVolume: number;
  musicVolume: number;
  headlightMode: 'low' | 'high';
  onChangeMode: (mode: GameScreenMode) => void;
  onStartRace: () => void;
  onSelectDifficulty: (difficulty: RaceDifficulty) => void;
  onSelectEnvironment: (id: EnvironmentPresetId) => void;
  onSelectVehicle: (id: string) => void;
  onCycleQuality: () => void;
  onSelectQuality: (quality: GraphicsQuality) => void;
  onToggleAudio: () => void;
  onChangeSfxVolume: (volume: number) => void;
  onChangeMusicVolume: (volume: number) => void;
  onToggleHeadlights: () => void;
  onOrbitGarage: (dx: number, dy: number) => void;
  onZoomGarage: (delta: number) => void;
  onGarageDragging: (dragging: boolean) => void;
}

type CarouselItemId = 'garage' | 'environment' | 'play' | 'difficulty' | 'options';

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

const DEFAULT_CENTER_INDEX = 2; // JUGAR centered on launch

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
  sfxVolume,
  musicVolume,
  headlightMode,
  onChangeMode,
  onStartRace,
  onSelectDifficulty,
  onSelectEnvironment,
  onSelectVehicle,
  onCycleQuality,
  onSelectQuality,
  onToggleAudio,
  onChangeSfxVolume,
  onChangeMusicVolume,
  onToggleHeadlights,
  onOrbitGarage,
  onZoomGarage,
  onGarageDragging,
}: MainMenuProps) {
  const dragPointerRef = useRef<number | null>(null);
  const lastPosRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const carouselRef = useRef<HTMLDivElement | null>(null);
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const dockDragRef = useRef<{ active: boolean; startX: number; scrollStart: number; moved: boolean }>({
    active: false,
    startX: 0,
    scrollStart: 0,
    moved: false,
  });
  const scrollRafRef = useRef<number>(0);

  const [activeIndex, setActiveIndex] = useState<number>(DEFAULT_CENTER_INDEX);
  const [activeSheet, setActiveSheet] = useState<'none' | 'options'>('none');

  const centerItemAt = useCallback((idx: number, behavior: ScrollBehavior = 'smooth') => {
    const container = carouselRef.current;
    const target = itemRefs.current[idx];
    if (!container || !target) return;
    const clamped = Math.max(0, Math.min(4, idx));
    const el = itemRefs.current[clamped];
    if (!el) return;
    const targetLeft = el.offsetLeft + el.offsetWidth * 0.5 - container.clientWidth * 0.5;
    container.scrollTo({ left: Math.max(0, targetLeft), behavior });
    setActiveIndex(clamped);
  }, []);

  const syncActiveFromScroll = useCallback(() => {
    const container = carouselRef.current;
    if (!container) return;
    const center = container.scrollLeft + container.clientWidth * 0.5;
    let nearestIdx = DEFAULT_CENTER_INDEX;
    let bestDist = Infinity;
    for (let i = 0; i < 5; i++) {
      const el = itemRefs.current[i];
      if (!el) continue;
      const elCenter = el.offsetLeft + el.offsetWidth * 0.5;
      const d = Math.abs(elCenter - center);
      if (d < bestDist) {
        bestDist = d;
        nearestIdx = i;
      }
    }
    setActiveIndex((prev) => (prev === nearestIdx ? prev : nearestIdx));
  }, []);

  const handleCarouselScroll = useCallback(() => {
    if (scrollRafRef.current) return;
    scrollRafRef.current = window.requestAnimationFrame(() => {
      scrollRafRef.current = 0;
      syncActiveFromScroll();
    });
  }, [syncActiveFromScroll]);

  useEffect(() => {
    if (mode !== 'menu') return;
    const t = window.setTimeout(() => {
      centerItemAt(DEFAULT_CENTER_INDEX, 'auto');
    }, 30);
    const onResize = () => centerItemAt(activeIndex, 'auto');
    window.addEventListener('resize', onResize);
    return () => {
      window.clearTimeout(t);
      window.removeEventListener('resize', onResize);
      if (scrollRafRef.current) {
        window.cancelAnimationFrame(scrollRafRef.current);
        scrollRafRef.current = 0;
      }
    };
    // Center JUGAR cleanly whenever returning to main menu
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, centerItemAt]);

  const cycleDifficulty = useCallback(() => {
    const idx = DIFFICULTY_OPTIONS.findIndex((o) => o.id === difficulty);
    const next = DIFFICULTY_OPTIONS[(idx + 1) % DIFFICULTY_OPTIONS.length];
    onSelectDifficulty(next.id);
  }, [difficulty, onSelectDifficulty]);

  const currentEnv = ENVIRONMENT_PRESETS[environmentId] ?? ENVIRONMENT_PRESETS.night;
  const spec = getVehicleSpec(selectedVehicleId) ?? PLAYABLE_VEHICLES[0];
  const currentIdx = Math.max(0, PLAYABLE_VEHICLES.findIndex((v) => v.id === spec.id));
  const maxSpeedKmh = Math.round(spec.physics.maxForwardSpeedMs * 3.6);
  const brakeKn = (spec.physics.brakeForceMax / 1000).toFixed(1);
  const gripG = spec.physics.tirePeakMu.toFixed(2);
  const routeKm = (totalLengthMeters / 1000).toFixed(2);

  const carouselItems = useMemo<
    Array<{
      id: CarouselItemId;
      eyebrow: string;
      title: string;
      subtitle: string;
      accent: string;
      isHero?: boolean;
      icon: typeof Play;
      onActivate: () => void;
    }>
  >(
    () => [
      {
        id: 'garage',
        eyebrow: 'FLOTA',
        title: 'GARAJE',
        subtitle: `${PLAYABLE_VEHICLES.length} autos`,
        accent: '#38bdf8',
        icon: Car,
        onActivate: () => onChangeMode('garage'),
      },
      {
        id: 'environment',
        eyebrow: 'PISTA',
        title: 'ENTORNO',
        subtitle: currentEnv.shortLabel,
        accent: '#fbbf24',
        icon: Sun,
        onActivate: () => onChangeMode('environment'),
      },
      {
        id: 'play',
        eyebrow: 'MODO PRINCIPAL',
        title: 'JUGAR',
        subtitle: `${routeKm} KM · Carrera + Policía`,
        accent: '#ff6a1a',
        isHero: true,
        icon: Flag,
        onActivate: onStartRace,
      },
      {
        id: 'difficulty',
        eyebrow: 'IA Y POLICÍA',
        title: DIFFICULTY_LABELS[difficulty],
        subtitle: 'Tocar para cambiar',
        accent: '#34d399',
        icon: Gauge,
        onActivate: cycleDifficulty,
      },
      {
        id: 'options',
        eyebrow: 'SISTEMA',
        title: 'OPCIONES',
        subtitle: `${QUALITY_LABELS[graphicsQuality]} · ${audioMuted ? 'Mute' : 'Audio'}`,
        accent: '#cbd5e1',
        icon: Sliders,
        onActivate: () => setActiveSheet('options'),
      },
    ],
    [
      audioMuted,
      currentEnv.shortLabel,
      cycleDifficulty,
      difficulty,
      graphicsQuality,
      onChangeMode,
      onStartRace,
      routeKm,
    ]
  );

  if (mode === 'race') return null;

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

  // --- MAIN MENU OVERLAY (Liquid Glass Centered Horizontal Carousel with Clear 3D Center Vehicle) ---
  if (mode === 'menu') {
    return (
      <div className="fixed inset-0 z-20 flex flex-col justify-between">
        {/* Interactive 3D orbit backdrop behind HUD and carousel */}
        <div
          className="absolute inset-0 cursor-grab touch-none active:cursor-grabbing"
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          onWheel={(e) => onZoomGarage(e.deltaY)}
          aria-label="Arrastrar para inspeccionar el vehículo 3D"
        />

        {/* 1. CABECERA SUPERIOR (Refined translucent Liquid Glass) */}
        <header
          className="pointer-events-none relative z-10 flex items-start justify-between gap-4 px-4 pt-3 sm:px-6 sm:pt-4"
          style={{
            paddingTop: 'max(12px, env(safe-area-inset-top))',
            paddingLeft: 'max(16px, env(safe-area-inset-left))',
            paddingRight: 'max(16px, env(safe-area-inset-right))',
          }}
        >
          <div className="flex flex-col items-start gap-1.5">
            <div className="liquid-glass relative flex items-center gap-2.5 overflow-hidden rounded-xl py-1.5 pl-3.5 pr-4">
              <span
                aria-hidden="true"
                className="absolute bottom-0 left-0 top-0 w-1 bg-gradient-to-b from-[#FF7A1A] via-[#FF5E00] to-[#D92600]"
              />
              <h1 className="hud-display flex items-center gap-2 text-xl font-black italic tracking-[0.08em] text-white sm:text-2xl">
                <span className="drop-shadow-[0_2px_6px_rgba(0,0,0,0.75)]">STREET</span>
                <span className="bg-gradient-to-r from-[#FF8C3A] via-[#FF5E00] to-[#E03500] bg-clip-text text-transparent">
                  PURSUIT
                </span>
              </h1>
              <svg
                aria-hidden="true"
                viewBox="0 0 28 18"
                className="h-4 w-6 shrink-0 text-[#FF6A1A]"
                fill="currentColor"
              >
                <path d="M2 2 L12 10 L14 15 L4 6 Z M26 2 L16 10 L14 15 L24 6 Z M8 1 L14 6 L20 1 L14 9 Z" />
              </svg>
            </div>

            {/* Active spec pill */}
            <div className="liquid-glass-hud flex items-center gap-2 rounded-full px-3 py-1 text-[10px] font-semibold tracking-[0.12em] text-slate-100 uppercase sm:text-[11px]">
              <span
                className="h-2 w-2 shrink-0 rounded-full ring-2 ring-white/20"
                style={{ backgroundColor: hexToCss(spec.visual.paintColor) }}
              />
              <span className="whitespace-nowrap">
                {spec.displayName} <span className="mx-1 text-white/35">•</span> {currentEnv.shortLabel}
                <span className="mx-1 text-white/35">•</span>
                <span className="hud-mono text-orange-300">{routeKm} KM</span>
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={onCycleQuality}
            aria-label={`Calidad gráfica: ${QUALITY_LABELS[graphicsQuality]}. Pulsar para cambiar`}
            className="liquid-glass pointer-events-auto flex shrink-0 items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[11px] font-bold tracking-[0.12em] text-white uppercase transition-transform duration-150 hover:border-orange-300/60 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-400"
          >
            <Sliders className="h-3.5 w-3.5 text-orange-400" />
            <span className="whitespace-nowrap">{QUALITY_LABELS[graphicsQuality]}</span>
          </button>
        </header>

        {/* Optional Liquid Glass Drawer for Opciones */}
        {activeSheet === 'options' && (
          <div className="pointer-events-auto fixed inset-0 z-30 flex items-center justify-center bg-black/55 px-4">
            <div className="liquid-glass-strong w-full max-w-md rounded-2xl p-5">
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
                  className="liquid-glass-hud rounded-full p-1.5 text-slate-200 transition-colors hover:border-white/40 hover:text-white"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="mt-4 space-y-3.5">
                <div>
                  <div className="mb-1.5 text-[11px] font-bold tracking-wider text-slate-200 uppercase">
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
                          className={`rounded-lg border py-2 text-[10px] font-bold tracking-wider uppercase transition-colors ${
                            active
                              ? 'border-orange-400/80 bg-orange-500/25 text-white'
                              : 'border-white/12 bg-white/5 text-slate-300 hover:border-white/30'
                          }`}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div>
                  <div className="mb-1.5 text-[11px] font-bold tracking-wider text-slate-200 uppercase">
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
                          className={`rounded-lg border py-2 text-xs font-bold tracking-wider uppercase transition-colors ${
                            active
                              ? 'border-orange-400/80 bg-orange-500/25 text-white'
                              : 'border-white/12 bg-white/5 text-slate-300 hover:border-white/30'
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
                    className="flex items-center justify-between rounded-xl border border-white/14 bg-white/5 px-3 py-2.5 text-left transition-colors hover:border-white/35"
                  >
                    <div>
                      <div className="text-[10px] font-bold tracking-wider text-slate-400 uppercase">
                        Audio General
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
                    className="flex items-center justify-between rounded-xl border border-white/14 bg-white/5 px-3 py-2.5 text-left transition-colors hover:border-white/35"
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

                <div className="rounded-xl border border-white/14 bg-white/5 px-3.5 py-2.5">
                  <div className="mb-1.5 flex items-center justify-between">
                    <label
                      htmlFor="sfx-volume-slider"
                      className="text-[10px] font-bold tracking-wider text-slate-300 uppercase"
                    >
                      Efectos y Motor (SFX)
                    </label>
                    <span className="hud-mono text-xs font-bold text-orange-300">
                      {audioMuted ? 'Mute' : `${Math.round(sfxVolume * 100)}%`}
                    </span>
                  </div>
                  <input
                    id="sfx-volume-slider"
                    type="range"
                    min={0}
                    max={100}
                    step={5}
                    value={Math.round(sfxVolume * 100)}
                    onChange={(e) => onChangeSfxVolume(Number(e.target.value) / 100)}
                    className="h-1.5 w-full cursor-pointer accent-orange-500"
                    aria-label="Volumen de efectos y motor"
                  />
                </div>

                <div className="rounded-xl border border-white/14 bg-white/5 px-3.5 py-2.5">
                  <div className="mb-1.5 flex items-center justify-between">
                    <label
                      htmlFor="music-volume-slider"
                      className="text-[10px] font-bold tracking-wider text-slate-300 uppercase"
                    >
                      Música de Carrera
                    </label>
                    <span className="hud-mono text-xs font-bold text-orange-300">
                      {audioMuted ? 'Mute' : `${Math.round(musicVolume * 100)}%`}
                    </span>
                  </div>
                  <input
                    id="music-volume-slider"
                    type="range"
                    min={0}
                    max={100}
                    step={5}
                    value={Math.round(musicVolume * 100)}
                    onChange={(e) => onChangeMusicVolume(Number(e.target.value) / 100)}
                    className="h-1.5 w-full cursor-pointer accent-orange-500"
                    aria-label="Volumen de música de carrera"
                  />
                </div>
              </div>

              <div className="mt-4 flex justify-end">
                <button
                  type="button"
                  onClick={() => setActiveSheet('none')}
                  className="rounded-lg bg-white px-4 py-1.5 text-xs font-bold tracking-wider text-slate-950 uppercase hover:bg-slate-200"
                >
                  Listo
                </button>
              </div>
            </div>
          </div>
        )}

        {/* 2. CARRUSEL HORIZONTAL CENTRADO LIQUID GLASS (JUGAR centrado por defecto) */}
        <footer
          className="pointer-events-none relative z-10 w-full pb-2 sm:pb-3"
          style={{ paddingBottom: 'max(10px, env(safe-area-inset-bottom))' }}
        >
          <div className="pointer-events-auto relative mx-auto flex w-full max-w-[1160px] items-center">
            {/* Subtle Left Chevron */}
            <button
              type="button"
              onClick={() => centerItemAt(activeIndex - 1)}
              disabled={activeIndex <= 0}
              aria-label="Sección anterior"
              className={`liquid-glass-hud absolute left-2 z-20 flex h-9 w-9 items-center justify-center rounded-full text-white transition-opacity sm:left-4 ${
                activeIndex <= 0 ? 'pointer-events-none opacity-25' : 'opacity-85 hover:opacity-100'
              }`}
            >
              <ChevronLeft className="h-4.5 w-4.5" />
            </button>

            {/* Centered Scroll-Snap Strip */}
            <div
              ref={carouselRef}
              onScroll={handleCarouselScroll}
              onPointerDown={(e) => e.stopPropagation()}
              onWheel={(e) => {
                const el = carouselRef.current;
                if (!el) return;
                if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
                  e.stopPropagation();
                  el.scrollLeft += e.deltaY;
                }
              }}
              onMouseDown={(e) => {
                const el = carouselRef.current;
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
                const el = carouselRef.current;
                if (!st.active || !el) return;
                const dx = e.clientX - st.startX;
                if (Math.abs(dx) > 7) st.moved = true;
                if (st.moved) {
                  el.scrollLeft = st.scrollStart - dx;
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
              className="carousel-snap-strip flex w-full cursor-grab items-center gap-3 overflow-x-auto overflow-y-visible py-2.5 active:cursor-grabbing sm:gap-4 sm:py-3"
              style={{
                paddingLeft: 'calc(50% - 118px)',
                paddingRight: 'calc(50% - 118px)',
              }}
            >
              {carouselItems.map((item, idx) => {
                const Icon = item.icon;
                const isCentered = idx === activeIndex;
                const distance = Math.abs(idx - activeIndex);
                const isHero = Boolean(item.isHero);

                return (
                  <button
                    key={item.id}
                    ref={(el) => {
                      itemRefs.current[idx] = el;
                    }}
                    type="button"
                    onClick={() => {
                      if (!isCentered && !isHero) {
                        centerItemAt(idx);
                      } else if (!isCentered && isHero) {
                        centerItemAt(idx);
                      } else {
                        item.onActivate();
                      }
                    }}
                    style={{
                      scrollSnapAlign: 'center',
                      borderColor: isCentered && !isHero ? `${item.accent}88` : undefined,
                    }}
                    className={`group relative flex shrink-0 flex-col justify-between overflow-hidden rounded-2xl text-left transition-transform transition-opacity duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-300 ${
                      isHero
                        ? 'liquid-glass-hero h-[88px] w-[236px] px-5 py-2.5 sm:h-[96px] sm:w-[258px] sm:py-3'
                        : 'liquid-glass h-[76px] w-[184px] px-4 py-2 sm:h-[84px] sm:w-[206px] sm:py-2.5'
                    } ${
                      isCentered
                        ? 'scale-[1.03] opacity-100'
                        : distance === 1
                        ? 'scale-[0.94] opacity-75 hover:opacity-95'
                        : 'scale-[0.88] opacity-55 hover:opacity-85'
                    }`}
                  >
                    {/* Top specular sheen line */}
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-x-3 top-0 h-[1px] bg-gradient-to-r from-transparent via-white/45 to-transparent"
                    />

                    <div className="relative z-10 flex items-center justify-between gap-2">
                      <span
                        className={`text-[9px] font-extrabold tracking-[0.16em] uppercase whitespace-nowrap ${
                          isHero ? 'text-orange-100/95' : ''
                        }`}
                        style={!isHero ? { color: item.accent } : undefined}
                      >
                        {item.eyebrow}
                      </span>
                      <Icon
                        className={`h-3.5 w-3.5 shrink-0 ${isHero ? 'text-white' : ''}`}
                        style={!isHero ? { color: item.accent } : undefined}
                      />
                    </div>

                    <div className="relative z-10">
                      <div
                        className={`hud-display flex items-center gap-2 font-black italic leading-none tracking-[0.06em] text-white uppercase ${
                          isHero ? 'text-xl sm:text-2xl' : 'text-base sm:text-lg'
                        }`}
                      >
                        {isHero && <Play className="h-4.5 w-4.5 fill-white sm:h-5 sm:w-5" />}
                        <span className="whitespace-nowrap">{item.title}</span>
                      </div>
                      <div
                        className={`mt-1 truncate text-[10px] font-semibold tracking-wider uppercase ${
                          isHero ? 'text-orange-50/90' : 'text-slate-300'
                        }`}
                      >
                        {item.subtitle}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Subtle Right Chevron */}
            <button
              type="button"
              onClick={() => centerItemAt(activeIndex + 1)}
              disabled={activeIndex >= 4}
              aria-label="Siguiente sección"
              className={`liquid-glass-hud absolute right-2 z-20 flex h-9 w-9 items-center justify-center rounded-full text-white transition-opacity sm:right-4 ${
                activeIndex >= 4 ? 'pointer-events-none opacity-25' : 'opacity-85 hover:opacity-100'
              }`}
            >
              <ChevronRight className="h-4.5 w-4.5" />
            </button>
          </div>

          {/* Minimal active position dots (static, zero pulsing animation) */}
          <div className="pointer-events-auto mt-1 flex items-center justify-center gap-1.5">
            {carouselItems.map((item, idx) => (
              <button
                key={item.id}
                type="button"
                aria-label={`Ir a ${item.title}`}
                onClick={() => centerItemAt(idx)}
                className={`h-1 rounded-full transition-all duration-200 ${
                  idx === activeIndex
                    ? item.isHero
                      ? 'w-5 bg-orange-400'
                      : 'w-4 bg-white/85'
                    : 'w-1.5 bg-white/30 hover:bg-white/55'
                }`}
              />
            ))}
          </div>
        </footer>
      </div>
    );
  }

  // --- 3D VEHICLE SELECTION GARAGE (Liquid Glass chrome around live 3D car) ---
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
            className="liquid-glass pointer-events-auto flex items-center gap-1 rounded-full px-3.5 py-1.5 text-xs font-semibold text-slate-100 transition-colors hover:border-white/40 hover:text-white"
          >
            <ChevronLeft className="h-4 w-4" />
            Volver
          </button>

          <div className="liquid-glass-hud rounded-xl px-3.5 py-1.5 text-right">
            <div className="hud-display text-lg font-extrabold italic tracking-wider text-white sm:text-xl">
              {spec.displayName}
            </div>
            <div className="text-[10px] font-semibold tracking-wider text-orange-300 uppercase">
              {spec.categoryLabel} · {currentIdx + 1} / {PLAYABLE_VEHICLES.length}
            </div>
          </div>
        </div>

        {/* Left / Right arrows flanking the live 3D car */}
        <div className="pointer-events-none relative z-10 flex items-center justify-between px-3 sm:px-5">
          <button
            type="button"
            onClick={() => cycleVehicle(-1)}
            aria-label="Vehículo anterior"
            className="liquid-glass pointer-events-auto flex h-10 w-10 items-center justify-center rounded-full text-white transition-colors hover:border-orange-300/70 hover:text-orange-200"
          >
            <ChevronLeft className="h-5 w-5" />
          </button>
          <button
            type="button"
            onClick={() => cycleVehicle(1)}
            aria-label="Siguiente vehículo"
            className="liquid-glass pointer-events-auto flex h-10 w-10 items-center justify-center rounded-full text-white transition-colors hover:border-orange-300/70 hover:text-orange-200"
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
                  className={`flex items-center gap-1.5 rounded-full border px-3 py-1 text-[10px] font-bold tracking-wider uppercase transition-colors sm:text-[11px] ${
                    active
                      ? 'liquid-glass border-orange-400/80 text-white'
                      : 'liquid-glass-hud border-white/12 text-slate-300 hover:border-white/35'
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

          <div className="liquid-glass pointer-events-auto mx-auto flex max-w-4xl flex-wrap items-center justify-between gap-3 rounded-2xl px-4 py-2.5 sm:px-5 sm:py-3">
            <div className="grid flex-1 grid-cols-5 gap-2 text-center sm:gap-4">
              <div>
                <div className="text-[9px] font-semibold tracking-wider text-slate-400 uppercase">Vel. máx.</div>
                <div className="hud-mono text-xs font-bold text-white sm:text-sm">
                  {maxSpeedKmh} <span className="text-[9px] text-slate-400">km/h</span>
                </div>
              </div>
              <div>
                <div className="text-[9px] font-semibold tracking-wider text-slate-400 uppercase">Torque</div>
                <div className="hud-mono text-xs font-bold text-white sm:text-sm">
                  {spec.physics.peakTorqueNm} <span className="text-[9px] text-slate-400">Nm</span>
                </div>
              </div>
              <div>
                <div className="text-[9px] font-semibold tracking-wider text-slate-400 uppercase">Frenado</div>
                <div className="hud-mono text-xs font-bold text-white sm:text-sm">
                  {brakeKn} <span className="text-[9px] text-slate-400">kN</span>
                </div>
              </div>
              <div>
                <div className="text-[9px] font-semibold tracking-wider text-slate-400 uppercase">Agarre</div>
                <div className="hud-mono text-xs font-bold text-white sm:text-sm">
                  {gripG} <span className="text-[9px] text-slate-400">G</span>
                </div>
              </div>
              <div>
                <div className="text-[9px] font-semibold tracking-wider text-slate-400 uppercase">Peso</div>
                <div className="hud-mono text-xs font-bold text-white sm:text-sm">
                  {spec.collision.massKg} <span className="text-[9px] text-slate-400">kg</span>
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={onStartRace}
              className="liquid-glass-hero flex items-center gap-1.5 rounded-xl px-5 py-2.5 text-xs font-black italic tracking-[0.12em] text-white uppercase transition-transform active:scale-95"
            >
              <Play className="h-3.5 w-3.5 fill-white" />
              Correr
            </button>
          </div>
        </div>
      </div>
    );
  }

  // --- LIVE ENVIRONMENT SELECTION (Liquid Glass overlay) ---
  return (
    <div className="pointer-events-none fixed inset-0 z-20 flex flex-col justify-between safe-pad">
      <div className="flex items-center justify-between gap-4">
        <button
          type="button"
          onClick={() => onChangeMode('menu')}
          className="liquid-glass pointer-events-auto flex items-center gap-1 rounded-full px-3.5 py-1.5 text-xs font-semibold text-slate-100 transition-colors hover:border-white/40 hover:text-white"
        >
          <ChevronLeft className="h-4 w-4" />
          Volver
        </button>

        <div className="liquid-glass-hud rounded-xl px-3.5 py-1.5 text-right">
          <div className="hud-display text-lg font-extrabold italic tracking-wider text-white sm:text-xl">
            Entorno y Hora
          </div>
          <div className="text-[11px] font-medium text-slate-300">
            {currentEnv.description}
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="pointer-events-auto grid max-w-3xl flex-1 grid-cols-2 gap-2 sm:grid-cols-4 sm:gap-2.5">
          {ENVIRONMENT_PRESET_ORDER.map((id) => {
            const preset = ENVIRONMENT_PRESETS[id];
            const active = id === environmentId;
            return (
              <button
                key={id}
                type="button"
                onClick={() => onSelectEnvironment(id)}
                className={`liquid-glass flex flex-col overflow-hidden rounded-xl border text-left transition-colors ${
                  active
                    ? 'border-orange-400/80 shadow-lg shadow-orange-950/35'
                    : 'border-white/14 hover:border-white/35'
                }`}
              >
                <div className="h-2 w-full" style={{ background: preset.swatchGradient }} />
                <div className="px-2.5 py-2">
                  <div className="flex items-center justify-between gap-1">
                    <span className={`text-xs font-bold ${active ? 'text-orange-300' : 'text-white'}`}>
                      {preset.shortLabel}
                    </span>
                    {active && <Check className="h-3.5 w-3.5 shrink-0 text-orange-400" />}
                  </div>
                  <div className="mt-0.5 truncate text-[10px] text-slate-300">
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
          className="liquid-glass-hero pointer-events-auto flex items-center gap-2 rounded-xl px-6 py-3 text-xs font-black italic tracking-[0.14em] text-white uppercase transition-transform active:scale-95"
        >
          <Play className="h-4 w-4 fill-white" />
          Jugar
        </button>
      </div>
    </div>
  );
}
