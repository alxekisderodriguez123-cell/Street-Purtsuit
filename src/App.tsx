/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { GameHud } from './components/GameHud';
import { LandscapeGuard } from './components/LandscapeGuard';
import { MainMenu } from './components/MainMenu';
import { ScreenTransitionOverlay, useScreenTransition } from './components/ScreenTransition';
import { StartupIntro } from './components/StartupIntro';
import { TouchControls } from './components/TouchControls';
import { GameEngine } from './game/GameEngine';
import type { EnvironmentPresetId } from './game/environment/EnvironmentPresets';
import type { TouchAction } from './game/input/InputManager';
import type {
  GameScreenMode,
  GraphicsQuality,
  HudSnapshot,
  RaceDifficulty,
  TrackPoint,
} from './game/types';
import { PLAYER_EXOTIC_SPEC } from './game/vehicles/VehicleCatalog';

const INITIAL_HUD: HudSnapshot = {
  speedKmh: 0,
  speedMs: 0,
  gear: 1,
  rpm: 950,
  maxRpm: 7600,
  reversing: false,
  progress: 0,
  distanceMeters: 0,
  totalLengthMeters: 6491,
  elapsedTimeSec: 0,
  topSpeedKmh: 0,
  finished: false,
  finishTimeSec: null,
  fps: 60,
  graphicsQuality: 'medium',
  isSoftwareGl: false,
  headlightMode: 'low',
  isOverturned: false,
  isDestroyed: false,
  damagePct: 0,
  damageStage: 'intact',
  environmentId: 'night',
  selectedVehicleId: PLAYER_EXOTIC_SPEC.id,
  gameplayMode: 'race',
  difficulty: 'normal',
  race: {
    phase: 'countdown',
    countdownSec: 5,
    goFlashTimer: 0,
    playerPosition: 4,
    totalRacers: 4,
    standings: [],
  },
  pursuit: {
    active: false,
    escalationLevel: 1,
    activeUnits: 0,
    takedowns: 0,
    dominantState: 'patrol',
    underFire: false,
    sirenPhase: 0,
  },
  minimapBlips: [],
  audioEnabled: false,
  audioMuted: false,
  sfxVolume: 0.78,
  musicVolume: 0.65,
  activeControls: {
    left: false,
    right: false,
    throttle: false,
    brake: false,
    handbrake: false,
  },
  physics: {
    x: 0,
    z: 0,
    yawDeg: 0,
    steerAngleDeg: 0,
    bodySlipDeg: 0,
    frontSlipDeg: 0,
    rearSlipDeg: 0,
    frontGrip: 1,
    rearGrip: 1,
    isDrifting: false,
    driftIntensity: 0,
    longAccelG: 0,
    latAccelG: 0,
    pitchDeg: 0,
    rollDeg: 0,
    heaveMm: 0,
    weightLong: 0,
    weightLat: 0,
    collisionCount: 0,
    lastCollisionForce: 0,
    wheelCompression: [0, 0, 0, 0],
    wheelSlip: [0, 0, 0, 0],
    wheelRpm: [0, 0, 0, 0],
    surface: 'apron',
  },
};

const QUALITY_ORDER: GraphicsQuality[] = ['low', 'medium', 'high'];

export default function App() {
  const canvasMountRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<GameEngine | null>(null);

  const [hud, setHud] = useState<HudSnapshot>(INITIAL_HUD);
  const [screenMode, setScreenMode] = useState<GameScreenMode>('menu');
  const [showIntro, setShowIntro] = useState(true);
  const [trackPoints, setTrackPoints] = useState<TrackPoint[]>([]);
  const [showTelemetry, setShowTelemetry] = useState(false);
  const [contextLost, setContextLost] = useState(false);
  const [initError, setInitError] = useState<string | null>(null);
  const hasPlayedIntroRef = useRef(false);
  const { phase: transitionPhase, isTransitioning, fadeDurationMs, runTransition } =
    useScreenTransition();

  const toggleTelemetry = useCallback(() => {
    setShowTelemetry((prev) => !prev);
  }, []);

  const handleIntroComplete = useCallback(() => {
    hasPlayedIntroRef.current = true;
    setShowIntro(false);
  }, []);

  useEffect(() => {
    const mount = canvasMountRef.current;
    if (!mount) return;

    try {
      const engine = new GameEngine(mount, {
        onHudUpdate: (snapshot) => setHud(snapshot),
        onToggleTelemetry: () => setShowTelemetry((prev) => !prev),
        onContextLost: (lost) => setContextLost(lost),
      });
      engineRef.current = engine;
      setTrackPoints(engine.track.points);
    } catch (err) {
      setInitError(err instanceof Error ? err.message : 'No se pudo iniciar WebGL.');
    }

    return () => {
      engineRef.current?.dispose();
      engineRef.current = null;
    };
  }, []);

  const handleTouchAction = useCallback(
    (action: TouchAction, pointerId: number, pressed: boolean) => {
      engineRef.current?.setTouchAction(action, pointerId, pressed);
    },
    []
  );

  const handleReset = useCallback(() => {
    engineRef.current?.resetVehicle();
  }, []);

  const handleRecover = useCallback(() => {
    engineRef.current?.recoverVehicle();
  }, []);

  const handleToggleHeadlights = useCallback(() => {
    engineRef.current?.toggleHeadlights();
  }, []);

  const handleToggleAudio = useCallback(() => {
    engineRef.current?.toggleAudio();
  }, []);

  const handleChangeSfxVolume = useCallback((volume: number) => {
    engineRef.current?.setSfxVolume(volume);
  }, []);

  const handleChangeMusicVolume = useCallback((volume: number) => {
    engineRef.current?.setMusicVolume(volume);
  }, []);

  const handleCycleQuality = useCallback(() => {
    const engine = engineRef.current;
    if (!engine) return;
    const current = engine.getGraphicsQuality();
    const next = QUALITY_ORDER[(QUALITY_ORDER.indexOf(current) + 1) % QUALITY_ORDER.length];
    engine.setGraphicsQuality(next);
  }, []);

  const handleSelectQuality = useCallback((quality: GraphicsQuality) => {
    engineRef.current?.setGraphicsQuality(quality);
  }, []);

  const handleChangeMode = useCallback(
    (nextMode: GameScreenMode) => {
      if (isTransitioning || nextMode === screenMode) return;
      engineRef.current?.prepareAudioForGesture();
      runTransition({
        onSwitch: () => {
          engineRef.current?.setScreenMode(nextMode);
          setScreenMode(nextMode);
          if (nextMode !== 'race') {
            setShowTelemetry(false);
          }
        },
        isReady: () => engineRef.current?.isScreenReady(nextMode) ?? true,
      });
    },
    [isTransitioning, runTransition, screenMode]
  );

  const handleReturnToMenu = useCallback(() => {
    handleChangeMode('menu');
  }, [handleChangeMode]);

  const handleStartRace = useCallback(() => {
    if (isTransitioning) return;
    engineRef.current?.prepareAudioForGesture();
    runTransition({
      onSwitch: () => {
        engineRef.current?.startRace();
        setScreenMode('race');
      },
      isReady: () => engineRef.current?.isScreenReady('race') ?? true,
    });
  }, [isTransitioning, runTransition]);

  const handleSelectDifficulty = useCallback((difficulty: RaceDifficulty) => {
    engineRef.current?.setDifficulty(difficulty);
  }, []);

  const handleSelectEnvironment = useCallback((id: EnvironmentPresetId) => {
    engineRef.current?.setEnvironmentPreset(id);
  }, []);

  const handleSelectVehicle = useCallback((id: string) => {
    engineRef.current?.selectVehicle(id);
  }, []);

  const handleOrbitGarage = useCallback((dx: number, dy: number) => {
    engineRef.current?.orbitGarage(dx, dy);
  }, []);

  const handleZoomGarage = useCallback((delta: number) => {
    engineRef.current?.zoomGarage(delta);
  }, []);

  const handleGarageDragging = useCallback((dragging: boolean) => {
    engineRef.current?.setGarageDragging(dragging);
  }, []);

  return (
    <div
      data-glass={hud.isSoftwareGl || hud.graphicsQuality === 'low' ? 'lite' : 'full'}
      className="relative h-full w-full overflow-hidden bg-[#0b0f17] touch-none select-none"
    >
      {/* Isolated WebGL viewport container */}
      <div
        ref={canvasMountRef}
        className="absolute inset-0 h-full w-full"
        aria-label="Escena 3D de Street Pursuit"
      />

      {initError && (
        <div className="fixed inset-0 z-40 flex flex-col items-center justify-center bg-[#0b0f17] p-6 text-center text-slate-200">
          <h2 className="hud-display text-xl font-bold text-white">Error al inicializar 3D</h2>
          <p className="mt-2 max-w-sm text-sm text-slate-400">{initError}</p>
        </div>
      )}

      {contextLost && !initError && (
        <div className="fixed inset-0 z-40 flex flex-col items-center justify-center bg-[#0b0f17]/90 p-6 text-center text-slate-200">
          <h2 className="hud-display text-xl font-bold text-white">Contexto WebGL interrumpido</h2>
          <p className="mt-2 text-sm text-slate-400">Esperando restauración del motor gráfico…</p>
        </div>
      )}

      <MainMenu
        mode={screenMode}
        environmentId={(hud.environmentId as EnvironmentPresetId) || 'night'}
        selectedVehicleId={hud.selectedVehicleId}
        graphicsQuality={hud.graphicsQuality}
        difficulty={hud.difficulty}
        totalLengthMeters={hud.totalLengthMeters}
        audioMuted={hud.audioMuted}
        sfxVolume={hud.sfxVolume}
        musicVolume={hud.musicVolume}
        headlightMode={hud.headlightMode}
        onChangeMode={handleChangeMode}
        onStartRace={handleStartRace}
        onSelectDifficulty={handleSelectDifficulty}
        onSelectEnvironment={handleSelectEnvironment}
        onSelectVehicle={handleSelectVehicle}
        onCycleQuality={handleCycleQuality}
        onSelectQuality={handleSelectQuality}
        onToggleAudio={handleToggleAudio}
        onChangeSfxVolume={handleChangeSfxVolume}
        onChangeMusicVolume={handleChangeMusicVolume}
        onToggleHeadlights={handleToggleHeadlights}
        onOrbitGarage={handleOrbitGarage}
        onZoomGarage={handleZoomGarage}
        onGarageDragging={handleGarageDragging}
      />

      {screenMode === 'race' && (
        <>
          <GameHud
            hud={hud}
            trackPoints={trackPoints}
            showTelemetry={showTelemetry}
            onToggleTelemetry={toggleTelemetry}
            onReset={handleReset}
            onRecover={handleRecover}
            onReturnToMenu={handleReturnToMenu}
            onToggleAudio={handleToggleAudio}
            onCycleQuality={handleCycleQuality}
          />

          <TouchControls
            activeControls={hud.activeControls}
            headlightMode={hud.headlightMode}
            onToggleHeadlights={handleToggleHeadlights}
            onAction={handleTouchAction}
          />
        </>
      )}

      <ScreenTransitionOverlay phase={transitionPhase} fadeDurationMs={fadeDurationMs} />
      {showIntro && !hasPlayedIntroRef.current && <StartupIntro onComplete={handleIntroComplete} />}

      <LandscapeGuard />
    </div>
  );
}
