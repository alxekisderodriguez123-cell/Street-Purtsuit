import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import {
  AudioBus,
  ProceduralCollisionAudio,
  ProceduralEngineAudio,
  ProceduralSirenAudio,
  ProceduralTireAudio,
  ProceduralWeaponAudio,
  ProceduralWindAudio,
  RaceMusicPlayer,
  getEngineAudioProfile,
  type DrivingAudioTelemetry,
  type EngineAudioProfileId,
} from './audio';
import { ChaseCamera } from './camera/ChaseCamera';
import {
  DynamicResolutionController,
  GRAPHICS_PRESETS,
  detectSoftwareWebGL,
  inspectWebGLRenderer,
} from './config/graphicsConfig';
import { DEFAULT_VEHICLE_CONFIG } from './config/vehicleConfig';
import { GpuTimerQuery, PerfMonitor, type PerfSnapshot } from './debug/PerfMonitor';
import { getEnvironmentPreset, type EnvironmentPresetId } from './environment/EnvironmentPresets';
import { InputManager, type TouchAction } from './input/InputManager';
import { VehiclePhysics } from './physics/VehiclePhysics';
import { ProjectileRenderer } from './pursuit/ProjectileRenderer';
import { buildDefaultRaceConfig } from './racing/RaceConfig';
import { RaceManager } from './racing/RaceManager';
import { GarageScene } from './rendering/GarageScene';
import {
  createStagedProceduralTextures,
  createVehicleTextures,
  type ProceduralTextureSet,
  type StagedTextureBuilder,
  type VehicleTextureSet,
} from './rendering/ProceduralTextures';
import { NightSkyDome, createNightCityEnvironment } from './rendering/SkyDome';
import { TrafficMesh } from './rendering/TrafficMesh';
import { VehicleEffects } from './rendering/VehicleEffects';
import { VehicleMesh, type RenderPoseOverride } from './rendering/VehicleMesh';
import { WorldMesh } from './rendering/WorldMesh';
import type {
  GameScreenMode,
  GraphicsQuality,
  HudSnapshot,
  PoliceVehicleCategory,
  RaceDifficulty,
  TrafficCategory,
  VehiclePhysicsState,
} from './types';
import {
  PLAYABLE_VEHICLES,
  PLAYER_EXOTIC_SPEC,
  getPoliceSpecByCategory,
  getVehicleSpec,
} from './vehicles/VehicleCatalog';
import { TrackLayout } from './world/TrackLayout';

const FIXED_PHYSICS_DT = 1 / 120; // 120 Hz deterministic vehicle physics
const MAX_FRAME_DT = 0.05;
const MAX_RENDER_FPS = 60;
const TARGET_FRAME_INTERVAL_MS = 1000 / MAX_RENDER_FPS; // 16.6667 ms strict 60 FPS render cap
const FRAME_TOLERANCE_MS = 1.0;
const MENU_FRAME_INTERVAL_MS = 1000 / 30; // ~30 FPS cadence for menu & garage turntable
const HUD_PUBLISH_INTERVAL = 1 / 15; // 15 Hz React HUD snapshots (smooth UI, lower GC churn)
const MAX_DYNAMIC_STREET_LIGHTS = 8;
const COOL_LAMP_COLOR = 0xeef3fa;
const WARM_LAMP_COLOR = 0xffb95e;

function wrapAngleDelta(delta: number): number {
  let d = delta;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}

function copyPose(dst: RenderPoseOverride, src: {
  x: number;
  y: number;
  z: number;
  yaw: number;
  rollAngle: number;
  pitchFlipAngle: number;
  heave: number;
  pitch: number;
  roll: number;
  bounceY: number;
}): void {
  dst.x = src.x;
  dst.y = src.y;
  dst.z = src.z;
  dst.yaw = src.yaw;
  dst.rollAngle = src.rollAngle;
  dst.pitchFlipAngle = src.pitchFlipAngle;
  dst.heave = src.heave;
  dst.pitch = src.pitch;
  dst.roll = src.roll;
  dst.bounceY = src.bounceY;
}

function lerpPose(
  out: RenderPoseOverride,
  prev: RenderPoseOverride | undefined,
  curr: {
    x: number;
    y: number;
    z: number;
    yaw: number;
    rollAngle: number;
    pitchFlipAngle: number;
    heave: number;
    pitch: number;
    roll: number;
    bounceY: number;
  },
  alpha: number
): RenderPoseOverride {
  if (!prev) {
    copyPose(out, curr);
    return out;
  }
  const dx = curr.x - prev.x;
  const dz = curr.z - prev.z;
  // Guard against teleport/reset/recovery snaps (avoid interpolating across huge jumps)
  if (dx * dx + dz * dz > 64) {
    copyPose(out, curr);
    return out;
  }
  out.x = prev.x + dx * alpha;
  out.y = prev.y + (curr.y - prev.y) * alpha;
  out.z = prev.z + dz * alpha;
  out.yaw = prev.yaw + wrapAngleDelta(curr.yaw - prev.yaw) * alpha;
  out.rollAngle = prev.rollAngle + wrapAngleDelta(curr.rollAngle - prev.rollAngle) * alpha;
  out.pitchFlipAngle = prev.pitchFlipAngle + wrapAngleDelta(curr.pitchFlipAngle - prev.pitchFlipAngle) * alpha;
  out.heave = prev.heave + (curr.heave - prev.heave) * alpha;
  out.pitch = prev.pitch + (curr.pitch - prev.pitch) * alpha;
  out.roll = prev.roll + (curr.roll - prev.roll) * alpha;
  out.bounceY = prev.bounceY + (curr.bounceY - prev.bounceY) * alpha;
  return out;
}

/**
 * Lightweight 4-tap peripheral radial motion blur shader with center early-out.
 * Keeps center car & road ahead completely crisp while cutting peripheral texture taps by 33%.
 * DOM HUD and touch controls render above the canvas so they remain 100% sharp.
 */
const RadialMotionBlurShader = {
  uniforms: {
    tDiffuse: { value: null },
    uStrength: { value: 0.0 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uStrength;
    varying vec2 vUv;

    void main() {
      if (uStrength <= 0.0002) {
        gl_FragColor = texture2D(tDiffuse, vUv);
        return;
      }
      vec2 toEdge = vUv - vec2(0.5);
      float dist = length(toEdge);
      float mask = smoothstep(0.22, 0.74, dist);
      if (mask <= 0.005) {
        gl_FragColor = texture2D(tDiffuse, vUv);
        return;
      }
      vec2 stepVec = toEdge * (uStrength * mask);

      vec4 accum = texture2D(tDiffuse, vUv) * 0.40;
      accum += texture2D(tDiffuse, vUv - stepVec * 0.42) * 0.27;
      accum += texture2D(tDiffuse, vUv - stepVec * 0.88) * 0.20;
      accum += texture2D(tDiffuse, vUv - stepVec * 1.32) * 0.13;
      gl_FragColor = accum;
    }
  `,
};

export interface GameEngineCallbacks {
  onHudUpdate: (snapshot: HudSnapshot) => void;
  onToggleTelemetry?: () => void;
  onContextLost?: (lost: boolean) => void;
}

/**
 * Core Phase 03 runtime engine coordinating:
 * - Fixed-timestep vehicle physics simulation + smooth road elevation sync (5.5 km route)
 * - Parametric exotic sports coupe, modular city architecture, tunnel & vegetation
 * - Coherent warm/cool night city PMREM environment + recycled dual-temp PointLight pool
 * - Selective controlled UnrealBloomPass on HIGH preset (bypassed on LOW/MEDIUM/software GL)
 * - Software WebGL safe pacing (afterDraw fence) without altering scene content
 * - Unified multitouch + keyboard input & clean disposal
 */
export class GameEngine {
  private readonly container: HTMLElement;
  private readonly callbacks: GameEngineCallbacks;

  public readonly track: TrackLayout;
  public physics: VehiclePhysics;
  public readonly raceManager: RaceManager;
  public readonly input: InputManager;
  public readonly isSoftwareGl: boolean;

  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly chaseCamera: ChaseCamera;
  private readonly vehicleTextures: VehicleTextureSet;
  private readonly fleetMeshes = new Map<string, VehicleMesh>();
  private readonly activePoliceMeshes = new Map<string, { mesh: VehicleMesh; category: PoliceVehicleCategory }>();
  private readonly policeMeshFreePool = new Map<PoliceVehicleCategory, VehicleMesh[]>();
  private readonly policeSmokeAccum = new Map<string, number>();
  private readonly activePoliceIdSet = new Set<string>();
  private readonly activeTrafficMeshes = new Map<string, { mesh: TrafficMesh; category: TrafficCategory }>();
  private readonly trafficMeshFreePool = new Map<TrafficCategory, TrafficMesh[]>();
  private readonly trafficSmokeAccum = new Map<string, number>();
  private readonly activeTrafficIdSet = new Set<string>();
  private readonly staleIds: string[] = [];
  private readonly tmpMuzzleVec = new THREE.Vector3();
  private readonly tmpMuzzleOut = { x: 0, y: 0, z: 0 };
  private readonly resolveMuzzleBound = (unitId: string): { x: number; y: number; z: number } | null => {
    const entry = this.activePoliceMeshes.get(unitId);
    if (!entry) return null;
    const pos = entry.mesh.getMuzzleWorldPosition(this.tmpMuzzleVec);
    if (!pos) return null;
    this.tmpMuzzleOut.x = pos.x;
    this.tmpMuzzleOut.y = pos.y;
    this.tmpMuzzleOut.z = pos.z;
    return this.tmpMuzzleOut;
  };
  private readonly prevRacerPoses = new Map<string, RenderPoseOverride>();
  private readonly prevPolicePoses = new Map<string, RenderPoseOverride>();
  private readonly prevTrafficPoses = new Map<string, RenderPoseOverride>();
  private readonly tmpInterpPose: RenderPoseOverride = {
    x: 0,
    y: 0,
    z: 0,
    yaw: 0,
    rollAngle: 0,
    pitchFlipAngle: 0,
    heave: 0,
    pitch: 0,
    roll: 0,
    bounceY: 0,
  };
  private readonly camInterpState: VehiclePhysicsState;
  private vehicleMesh: VehicleMesh;
  private readonly garageScene: GarageScene;

  // Staged world initialization & post-processing (time-budgeted incremental build)
  private worldCoreReady = false;
  private worldInitialized = false;
  private worldCoreStep = 0;
  private worldTextureBatchIdx = 0;
  private worldMeshStageIdx = 0;
  private firstFrameRenderedForMode = false;
  private stagedTextureBuilder: StagedTextureBuilder | null = null;
  private readonly perfMonitor = new PerfMonitor();
  private textures: ProceduralTextureSet | null = null;
  private skyDome: NightSkyDome | null = null;
  private worldMesh: WorldMesh | null = null;
  private vehicleEffects: VehicleEffects | null = null;
  private projectileRenderer: ProjectileRenderer | null = null;
  private hemiLight: THREE.HemisphereLight | null = null;
  private keyLight: THREE.DirectionalLight | null = null;
  private rimLight: THREE.DirectionalLight | null = null;
  private heroFillLight: THREE.PointLight | null = null;
  private sirenGlowLight: THREE.PointLight | null = null;
  private readonly streetLightPool: THREE.PointLight[] = [];
  private pmremEnv: THREE.WebGLRenderTarget | null = null;

  // Post-processing pipeline (selective bloom on ALTA + peripheral speed blur on MEDIA/ALTA)
  private composer: EffectComposer | null = null;
  private bloomPass: UnrealBloomPass | null = null;
  private motionBlurPass: ShaderPass | null = null;
  private useBloom = false;
  private useMotionBlur = false;
  private motionBlurStrength = 0;

  private screenMode: GameScreenMode = 'menu';
  private difficulty: RaceDifficulty = 'normal';
  private environmentId: EnvironmentPresetId = 'night';
  private selectedVehicleId: string = PLAYER_EXOTIC_SPEC.id;
  private envPreviewAngle = 0;
  private graphicsQuality: GraphicsQuality;
  private headlightMode: 'low' | 'high' = 'low';
  private activeStreetLightCount = 0;
  private currentRoadSlope = 0;
  private frameId = 0;
  private isTimerFrame = false;
  private loopScheduled = false;
  private activeSync: WebGLSync | null = null;
  private pausedByVisibility = false;
  private disposed = false;
  private contextLost = false;

  // Timing & run state
  private lastTimestamp = 0;
  private lastRenderTs = 0;
  private nextRenderDueTs = 0;
  private lastMenuRenderTs = 0;
  private accumulator = 0;
  private hudTimer = 0;
  private hudMemoryTickCounter = 0;
  private totalTimeSec = 0;
  private fpsSamples = 0;
  private fpsAccum = 0;
  private currentFps = 60;
  private lampPoolTimer = 0;
  private lastLampScanX = 1e9;
  private lastLampScanZ = 1e9;
  private worldAnimTimer = 0;

  // Unconditional lightweight diagnostics (backed by PerfMonitor fixed Float32Array ring buffers)
  private readonly dynRes = new DynamicResolutionController();
  private readonly gpuTimer = new GpuTimerQuery(4);
  private effectivePixelRatio = 1;
  private lastComposerWidth = 0;
  private lastComposerHeight = 0;
  private lastComposerPixelRatio = 0;
  private shadowUpdateCounter = 0;
  private shadowCadence = 0;
  private lastPhysicsMs = 0;
  private lastPhysicsSubsteps = 0;
  private lastSceneUpdateMs = 0;
  private lastRenderMs = 0;
  private lastAudioMs = 0;
  private lastRenderCalls = 0;
  private lastRenderTriangles = 0;
  private lastGpuMs: number | null = null;
  private lastNearestPoliceDist = Infinity;
  private pendingShotsCount = 0;
  private pendingShotMinDist = Infinity;
  private pendingHitsCount = 0;

  private elapsedRunSec = 0;
  private finished = false;
  private finishTimeSec: number | null = null;
  private topSpeedKmh = 0;

  private readonly handleResizeBound = () => this.handleResize();
  private readonly handleContextLostBound = (e: Event) => {
    e.preventDefault();
    this.contextLost = true;
    this.gpuTimer.dispose();
    this.perfMonitor.setGpuTimingState(false, null);
    this.lastGpuMs = null;
    this.cancelScheduledFrame();
    this.resetFrameTiming();
    this.callbacks.onContextLost?.(true);
  };
  private readonly handleContextRestoredBound = () => {
    this.contextLost = false;
    const supported = this.gpuTimer.init(this.renderer.getContext());
    this.perfMonitor.setGpuTimingState(supported, null);
    this.renderer.shadowMap.needsUpdate = true;
    this.resetFrameTiming();
    this.callbacks.onContextLost?.(false);
    if (!this.disposed && !this.pausedByVisibility && !document.hidden) {
      this.scheduleNextFrame();
    }
  };

  private readonly pickedLampIndices = new Int32Array(MAX_DYNAMIC_STREET_LIGHTS);
  private readonly pickedLampDists = new Float32Array(MAX_DYNAMIC_STREET_LIGHTS);

  // Restored zero-allocation procedural racing audio suite + ACE Music race soundtrack
  private audioBus: AudioBus | null = null;
  private engineAudio: ProceduralEngineAudio | null = null;
  private tireAudio: ProceduralTireAudio | null = null;
  private windAudio: ProceduralWindAudio | null = null;
  private sirenAudio: ProceduralSirenAudio | null = null;
  private weaponAudio: ProceduralWeaponAudio | null = null;
  private collisionAudio: ProceduralCollisionAudio | null = null;
  private engineAudioProfileId: EngineAudioProfileId = PLAYER_EXOTIC_SPEC.audioProfileId;
  private readonly raceMusic = new RaceMusicPlayer();
  private audioMuted = false;
  private sfxVolume = 0.78;
  private audioInitialized = false;
  private audioUnlockPromise: Promise<void> | null = null;

  private readonly drivingTelemetry: DrivingAudioTelemetry = {
    rpm: 950,
    maxRpm: 7600,
    idleRpm: 950,
    throttle: 0,
    brake: 0,
    handbrake: 0,
    speedMs: 0,
    longAccel: 0,
    gear: 1,
    reversing: false,
    shiftPopTimer: 0,
    isDrifting: false,
    isOverturned: false,
    localForwardSpeed: 0,
    localLateralSpeed: 0,
    latAccel: 0,
    frontSteerAngle: 0,
    bodySlipAngleDeg: 0,
    frontGrip: 1,
    rearGrip: 1,
    driftIntensity: 0,
    wheelRadius: DEFAULT_VEHICLE_CONFIG.wheelRadius,
    wheelSlipRatios: [0, 0, 0, 0],
    wheelAngularVelocities: [0, 0, 0, 0],
    wheelsGroundedCount: 4,
    surface: 'asphalt',
    rollAngle: 0,
    activeCollision: false,
    collisionCount: 0,
    impactSeverity: 0,
    impactSpeed: 0,
    impactSource: 'none',
  };

  private readonly handleFirstGestureBound = () => {
    this.raceMusic.unlockFromGesture();
    if (this.screenMode !== 'race') return;
    if (this.audioInitialized && this.audioBus?.state === 'running') return;
    if (this.audioMuted) return;
    void this.unlockAudio();
  };
  private readonly handleVisibilityChangeBound = () => {
    if (this.disposed) return;
    if (document.hidden) {
      this.pausedByVisibility = true;
      this.cancelScheduledFrame();
      this.accumulator = 0;
      this.hudTimer = 0;
      this.fpsAccum = 0;
      this.fpsSamples = 0;
      this.silenceGameplayAudio();
      this.raceMusic.setVisibilityPaused(true);
      if (this.audioBus) {
        void this.audioBus.suspend();
      }
      return;
    }

    this.pausedByVisibility = false;
    this.resetFrameTiming();
    this.raceMusic.setVisibilityPaused(false);
    if (this.audioInitialized && !this.audioMuted && this.screenMode === 'race' && this.audioBus) {
      void this.unlockAudio();
    }
    this.scheduleNextFrame(false);
  };

  constructor(container: HTMLElement, callbacks: GameEngineCallbacks) {
    this.container = container;
    this.callbacks = callbacks;
    const initialSoftwareHint = detectSoftwareWebGL();

    // 1. Pure domain systems (~6.49 km urban route + unified Race, Two-Way Traffic & Police Pursuit)
    this.track = new TrackLayout();
    this.raceManager = new RaceManager(
      this.track,
      buildDefaultRaceConfig(this.selectedVehicleId, 3, this.difficulty)
    );
    this.physics = this.raceManager.player.physics;
    this.camInterpState = { ...this.physics.state };

    this.input = new InputManager({
      onReset: () => this.resetVehicle(),
      onToggleTelemetry: () => this.callbacks.onToggleTelemetry?.(),
      onToggleHeadlights: () => this.toggleHeadlights(),
      onToggleAudio: () => this.toggleAudio(),
    });

    // 2. Renderer setup & authoritative WebGL capability inspection
    this.renderer = new THREE.WebGLRenderer({
      antialias: !initialSoftwareHint,
      powerPreference: 'high-performance',
    });
    const glDiag = inspectWebGLRenderer(this.renderer.getContext());
    this.isSoftwareGl = glDiag.isSoftwareGl;
    this.graphicsQuality = this.isSoftwareGl ? 'low' : 'medium';
    if (import.meta.env.DEV) {
      console.info(
        `[WebGL] renderer="${glDiag.renderer}" vendor="${glDiag.vendor}" version=${glDiag.webglVersion} debugExt=${glDiag.debugInfoAvailable} isSoftwareGl=${this.isSoftwareGl} path=${this.isSoftwareGl ? 'gpu-fence-60fps' : 'raf-60fps'}`
      );
    }
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.12;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.shadowMap.needsUpdate = true;
    this.renderer.info.autoReset = false;
    const gpuTimerSupported = this.gpuTimer.init(this.renderer.getContext());
    this.perfMonitor.setGpuTimingState(gpuTimerSupported, null);
    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    this.renderer.domElement.style.touchAction = 'none';

    this.container.appendChild(this.renderer.domElement);
    this.renderer.domElement.addEventListener('webglcontextlost', this.handleContextLostBound, false);
    this.renderer.domElement.addEventListener('webglcontextrestored', this.handleContextRestoredBound, false);

    // 3. Lightweight gameplay scene & camera (city world, PMREM, post-processing load lazily on race/env)
    this.scene = new THREE.Scene();
    const fogColor = 0x0a1324;
    this.scene.background = new THREE.Color(fogColor);
    this.scene.fog = new THREE.FogExp2(fogColor, GRAPHICS_PRESETS[this.graphicsQuality].fogDensity);

    const width = Math.max(1, container.clientWidth);
    const height = Math.max(1, container.clientHeight);
    this.camera = new THREE.PerspectiveCamera(
      58,
      width / height,
      0.2,
      GRAPHICS_PRESETS[this.graphicsQuality].farPlane
    );
    this.chaseCamera = new ChaseCamera();
    this.chaseCamera.reset(this.physics.state, this.camera);

    // 4. Lightweight vehicle textures + ONLY the currently selected VehicleMesh for instant garage startup
    const maxAniso = this.renderer.capabilities.getMaxAnisotropy();
    this.vehicleTextures = createVehicleTextures(maxAniso);
    this.vehicleMesh = this.ensureFleetMesh(this.selectedVehicleId);
    this.scene.add(this.vehicleMesh.skidMarks);
    this.vehicleMesh.syncFromPhysics(this.physics.state, this.physics.config, 0, 0, 0);

    // 5. Modern industrial 3D garage showroom sharing the exact same VehicleMesh
    this.garageScene = new GarageScene(this.renderer, width / height, this.isSoftwareGl);

    this.applyGraphicsQuality(this.graphicsQuality);
    this.mountVehicleForMode(this.screenMode);
    this.handleResize();

    window.addEventListener('resize', this.handleResizeBound);
    window.addEventListener('pointerdown', this.handleFirstGestureBound, { passive: true });
    window.addEventListener('keydown', this.handleFirstGestureBound, { passive: true });
    document.addEventListener('visibilitychange', this.handleVisibilityChangeBound);

    this.pausedByVisibility = typeof document !== 'undefined' && document.hidden;
    this.resetFrameTiming();
    this.publishHud();
    if (!this.pausedByVisibility) {
      this.scheduleNextFrame();
    }
  }

  private ensureFleetMesh(id: string): VehicleMesh {
    const existing = this.fleetMeshes.get(id);
    if (existing) return existing;
    this.perfMonitor.begin('vehicleMeshInit');
    const spec = getVehicleSpec(id) ?? PLAYER_EXOTIC_SPEC;
    const isSelected = spec.id === this.selectedVehicleId;
    const mesh = new VehicleMesh(
      spec.physics,
      this.vehicleTextures,
      GRAPHICS_PRESETS.high.maxSkidMarks,
      spec.visual,
      !isSelected
    );
    mesh.setBeamMode(this.headlightMode);
    mesh.root.visible = false;
    this.fleetMeshes.set(spec.id, mesh);
    this.scene.add(mesh.root);
    this.perfMonitor.end('vehicleMeshInit');
    return mesh;
  }

  /**
   * Returns true when the requested screen mode has its essential scene assets built
   * and at least one rendered frame on the canvas so black transitions reveal cleanly.
   */
  public isScreenReady(mode: GameScreenMode): boolean {
    if (this.disposed || this.contextLost) return false;
    if (this.screenMode !== mode) return false;
    if (!this.firstFrameRenderedForMode) return false;
    if (mode === 'menu' || mode === 'garage') {
      return true;
    }
    if (mode === 'environment') {
      return this.worldCoreReady && Boolean(this.worldMesh?.isCoreComplete());
    }
    return (
      this.worldCoreReady &&
      Boolean(this.worldMesh?.isCoreComplete()) &&
      this.fleetMeshes.size >= PLAYABLE_VEHICLES.length
    );
  }

  /**
   * Advances world initialization across small, time-budgeted steps (~2-3 ms per frame),
   * separating CPU generation, Web Worker transfers, GPU texture uploads, and shader compile.
   */
  private advanceWorldInitPipeline(): void {
    if (this.disposed || this.worldInitialized) return;
    const frameBudgetStart = performance.now();
    const FRAME_BUDGET_MS = 3.2;

    if (!this.worldCoreReady) {
      let stepsExecuted = 0;
      while (!this.worldCoreReady) {
        // Yield BEFORE starting another heavy step if this frame already spent its budget
        if (stepsExecuted > 0 && performance.now() - frameBudgetStart >= FRAME_BUDGET_MS) {
          return;
        }
        stepsExecuted += 1;
        const step = this.worldCoreStep;
        if (step === 0) {
          this.perfMonitor.begin('worldInitTotal');
          this.perfMonitor.begin('worldInitCore');
          const maxAniso = this.renderer.capabilities.getMaxAnisotropy();

          this.skyDome = new NightSkyDome();
          this.skyDome.update(this.totalTimeSec, this.camera.position);
          this.scene.add(this.skyDome.mesh);

          this.hemiLight = new THREE.HemisphereLight(0x527cb8, 0x1e222e, 0.62);
          this.scene.add(this.hemiLight);

          this.keyLight = new THREE.DirectionalLight(0xb0c9eb, 1.28);
          this.keyLight.shadow.mapSize.set(1024, 1024);
          this.keyLight.shadow.camera.near = 8;
          this.keyLight.shadow.camera.far = 96;
          const d = 24;
          this.keyLight.shadow.camera.left = -d;
          this.keyLight.shadow.camera.right = d;
          this.keyLight.shadow.camera.top = d;
          this.keyLight.shadow.camera.bottom = -d;
          this.keyLight.shadow.bias = -0.0005;
          this.keyLight.shadow.normalBias = 0.03;
          this.scene.add(this.keyLight);
          this.scene.add(this.keyLight.target);

          this.rimLight = new THREE.DirectionalLight(0x6284b8, 0.56);
          this.rimLight.position.set(22, 14, -26);
          this.scene.add(this.rimLight);

          this.heroFillLight = new THREE.PointLight(0xfff4e4, 28, 16, 1.45);
          this.scene.add(this.heroFillLight);

          this.sirenGlowLight = new THREE.PointLight(0xff2a4b, 0, 24, 1.75);
          this.sirenGlowLight.visible = false;
          this.scene.add(this.sirenGlowLight);

          for (let i = 0; i < MAX_DYNAMIC_STREET_LIGHTS; i++) {
            const pl = new THREE.PointLight(COOL_LAMP_COLOR, 34, 52, 1.55);
            pl.visible = false;
            this.scene.add(pl);
            this.streetLightPool.push(pl);
          }

          this.stagedTextureBuilder = createStagedProceduralTextures(maxAniso, this.vehicleTextures);
          this.textures = this.stagedTextureBuilder.textures;
          this.vehicleEffects = new VehicleEffects(
            this.textures,
            GRAPHICS_PRESETS.high.particleBudget,
            GRAPHICS_PRESETS[this.graphicsQuality].particleBudget
          );
          this.scene.add(this.vehicleEffects.mesh);
          this.projectileRenderer = new ProjectileRenderer();
          this.projectileRenderer.mesh.visible = false;
          this.scene.add(this.projectileRenderer.mesh);
          this.worldCoreStep = 1;
        } else if (step === 1) {
          this.perfMonitor.begin('pmremGen');
          this.pmremEnv = createNightCityEnvironment(this.renderer);
          this.scene.environment = this.pmremEnv.texture;
          this.scene.environmentIntensity = 0.88;
          this.ensureComposerReadyIfNeeded();
          this.perfMonitor.end('pmremGen', 20);
          this.worldCoreStep = 2;
        } else if (step === 2) {
          this.perfMonitor.begin('worldMeshCore');
          this.worldMesh = new WorldMesh(
            this.track,
            this.textures!,
            this.skyDome!.moonDirection,
            true
          );
          this.scene.add(this.worldMesh.group);
          this.perfMonitor.end('worldMeshCore', 16);
          this.worldCoreStep = 3;
        } else if (step === 3) {
          this.perfMonitor.begin('worldMeshCore');
          this.worldMesh!.advanceCoreStage();
          this.perfMonitor.end('worldMeshCore', 16);
          this.worldCoreStep = 4;
        } else if (step === 4) {
          this.perfMonitor.begin('worldMeshCore');
          this.worldMesh!.advanceCoreStage();
          this.perfMonitor.end('worldMeshCore', 16);
          this.worldCoreStep = 5;
        } else if (step === 5) {
          // Prepare at most 1 remaining fleet vehicle mesh per frame
          let builtOne = false;
          for (let i = 0; i < PLAYABLE_VEHICLES.length; i++) {
            const spec = PLAYABLE_VEHICLES[i];
            if (!this.fleetMeshes.has(spec.id)) {
              const mesh = this.ensureFleetMesh(spec.id);
              if (this.screenMode === 'race') {
                mesh.root.visible = true;
              }
              builtOne = true;
              break;
            }
          }
          if (!builtOne || this.fleetMeshes.size >= PLAYABLE_VEHICLES.length) {
            this.worldCoreStep = 6;
          }
          return;
        } else if (step === 6) {
          const builder = this.stagedTextureBuilder;
          if (builder) {
            // Only generate synchronously if Web Workers are unavailable or errored
            if (!builder.isCoreCpuReady() && !builder.usesWorker) {
              this.perfMonitor.begin('textureCpuGen');
              builder.ensureRoadFallbackIfNeeded();
              builder.ensureRoadsideFallbackIfNeeded();
              this.perfMonitor.end('textureCpuGen', 20);
            }
            const tex = builder.popNextGpuUpload();
            if (tex) {
              this.perfMonitor.begin('textureGpuUpload');
              this.renderer.initTexture(tex);
              this.perfMonitor.end('textureGpuUpload', 12);
              return; // At most 1 GPU texture upload per frame
            }
            if (builder.isCoreCpuReady()) {
              this.worldCoreStep = 7;
            } else {
              return; // Worker running off-thread; yield frame without blocking main thread
            }
          } else {
            this.worldCoreStep = 7;
          }
        } else if (step === 7) {
          this.worldCoreReady = true;
          this.applyGraphicsQuality(this.graphicsQuality);
          this.updateMoonLightRig();
          if (this.screenMode === 'race') {
            this.mountVehicleForMode('race');
          } else if (this.screenMode === 'environment') {
            this.mountVehicleForMode('environment');
          }
          this.triggerAsyncShaderCompile();
          this.perfMonitor.end('worldInitCore', 35);
          this.worldCoreStep = 8;
          return;
        }
      }
      return;
    }

    // Post-reveal background streaming (strictly 1 step per frame, aligned with 9 WorldMesh stages & 22 texture batches)
    if (!this.stagedTextureBuilder || !this.worldMesh) {
      this.worldInitialized = true;
      return;
    }

    const builder = this.stagedTextureBuilder;
    const worldMesh = this.worldMesh;

    this.perfMonitor.begin('worldInitStage');
    if (this.worldMeshStageIdx < 2) {
      // Stages 0..1: viaduct & harbor tunnel (only require core road/barrier textures)
      worldMesh.advanceBuildStage();
      this.worldMeshStageIdx += 1;
    } else if (builder.hasPendingGpuUploads()) {
      const tex = builder.popNextGpuUpload();
      if (tex) {
        this.perfMonitor.begin('textureGpuUpload');
        this.renderer.initTexture(tex);
        this.perfMonitor.end('textureGpuUpload', 12);
      }
    } else if (this.worldTextureBatchIdx < builder.totalDeferredBatches) {
      // Texture batches 0..21: building archetypes, chevron, billboards, storefronts (1 per frame)
      this.perfMonitor.begin('textureCpuGen');
      builder.buildBatch(this.worldTextureBatchIdx);
      this.perfMonitor.end('textureCpuGen', 16);
      this.worldTextureBatchIdx += 1;
    } else if (!worldMesh.isBuildComplete()) {
      // Remaining world stages 2..8 built with all real building/billboard/storefront textures ready
      worldMesh.advanceBuildStage();
      this.worldMeshStageIdx += 1;
      if (worldMesh.isBuildComplete()) {
        this.updateStreetLightPool(true);
      }
    } else {
      this.worldInitialized = true;
      this.stagedTextureBuilder = null;
      this.applyEnvironmentPreset(this.environmentId);
      this.triggerAsyncShaderCompile();
      this.perfMonitor.recordGpuMemory({
        geometries: this.renderer.info.memory.geometries,
        textures: this.renderer.info.memory.textures,
        programs: this.renderer.info.programs?.length ?? 0,
        calls: this.renderer.info.render.calls,
        triangles: this.renderer.info.render.triangles,
      });
      this.perfMonitor.refreshJsMemory();
      this.perfMonitor.end('worldInitTotal');
    }

    this.perfMonitor.end('worldInitStage', 20);
  }

  private triggerAsyncShaderCompile(): void {
    if (this.isSoftwareGl || this.disposed) return;
    const maybeAsync = (
      this.renderer as THREE.WebGLRenderer & {
        compileAsync?: (scene: THREE.Object3D, camera: THREE.Camera) => Promise<void>;
      }
    ).compileAsync;
    if (typeof maybeAsync === 'function') {
      this.perfMonitor.begin('shaderCompile');
      void maybeAsync
        .call(this.renderer, this.scene, this.camera)
        .then(() => {
          this.perfMonitor.end('shaderCompile', 25);
        })
        .catch(() => {
          // Ignore if disposed/lost during async compile
        });
    }
  }

  /**
   * Pre-primes race audio on direct user gesture (without starting playback outside race).
   */
  public prepareAudioForGesture(): void {
    this.raceMusic.unlockFromGesture();
  }

  private silenceGameplayAudio(): void {
    this.engineAudio?.shutdown();
    this.tireAudio?.silence();
    this.windAudio?.silence();
    this.sirenAudio?.silence();
    this.weaponAudio?.silence();
    this.collisionAudio?.silenceScrape();
  }

  private startGameplayAudio(): void {
    this.engineAudio?.start();
    this.tireAudio?.start();
    this.windAudio?.start();
    this.sirenAudio?.start();
    this.weaponAudio?.start();
    this.collisionAudio?.start();
  }

  private unlockAudio(): Promise<void> {
    if (this.disposed) return Promise.resolve();
    this.raceMusic.unlockFromGesture();
    if (this.audioUnlockPromise) return this.audioUnlockPromise;
    this.audioUnlockPromise = (async () => {
      try {
        if (this.disposed) return;
        if (!this.audioInitialized) {
          try {
            const bus = new AudioBus();
            this.audioBus = bus;
            const spec = getVehicleSpec(this.selectedVehicleId) ?? PLAYER_EXOTIC_SPEC;
            this.engineAudioProfileId = spec.audioProfileId;
            this.engineAudio = new ProceduralEngineAudio(bus, getEngineAudioProfile(this.engineAudioProfileId));
            this.tireAudio = new ProceduralTireAudio(bus);
            this.windAudio = new ProceduralWindAudio(bus);
            this.sirenAudio = new ProceduralSirenAudio(bus);
            this.weaponAudio = new ProceduralWeaponAudio(bus);
            this.collisionAudio = new ProceduralCollisionAudio(bus);
            this.collisionAudio.resetTracking(this.physics.state.collisionCount);
            bus.setSfxVolume(this.sfxVolume);
            bus.setMuted(this.audioMuted);
            this.audioInitialized = true;
          } catch {
            return;
          }
        }
        if (!this.audioBus) return;
        if (this.screenMode === 'race' && !this.pausedByVisibility && !document.hidden) {
          await this.audioBus.resume();
          if (
            this.disposed ||
            this.screenMode !== 'race' ||
            this.pausedByVisibility ||
            document.hidden
          ) {
            await this.audioBus.suspend();
            return;
          }
          this.startGameplayAudio();
        } else {
          this.silenceGameplayAudio();
          await this.audioBus.suspend();
        }
        this.publishHud();
      } finally {
        this.audioUnlockPromise = null;
      }
    })();
    return this.audioUnlockPromise;
  }

  public toggleAudio(): void {
    if (!this.audioInitialized) {
      this.audioMuted = false;
      this.raceMusic.setMasterMuted(false);
      void this.unlockAudio();
      return;
    }
    this.setAudioMuted(!this.audioMuted);
  }

  public setAudioMuted(muted: boolean): void {
    this.audioMuted = muted;
    this.raceMusic.setMasterMuted(muted);
    if (this.audioBus) {
      this.audioBus.setMuted(muted);
      if (muted) {
        this.silenceGameplayAudio();
      } else if (this.screenMode === 'race' && !this.pausedByVisibility && !document.hidden) {
        void this.unlockAudio();
      }
    }
    this.publishHud();
  }

  public setSfxVolume(volume: number): void {
    this.sfxVolume = Math.max(0, Math.min(1, volume));
    this.audioBus?.setSfxVolume(this.sfxVolume);
    this.publishHud();
  }

  public getSfxVolume(): number {
    return this.sfxVolume;
  }

  public setMusicVolume(volume: number): void {
    this.raceMusic.setMusicVolume(volume);
    this.publishHud();
  }

  public getMusicVolume(): number {
    return this.raceMusic.getMusicVolume();
  }

  public setTouchAction(action: TouchAction, pointerId: number, pressed: boolean): void {
    if (pressed && !this.audioInitialized) {
      void this.unlockAudio();
    }
    this.input.setTouchAction(action, pointerId, pressed);
  }

  public getGraphicsQuality(): GraphicsQuality {
    return this.graphicsQuality;
  }

  public setGraphicsQuality(quality: GraphicsQuality): void {
    this.graphicsQuality = quality;
    this.applyGraphicsQuality(quality);
    this.publishHud();
  }

  public toggleHeadlights(): void {
    this.setHeadlightMode(this.headlightMode === 'low' ? 'high' : 'low');
  }

  public setHeadlightMode(mode: 'low' | 'high'): void {
    this.headlightMode = mode;
    this.vehicleMesh.setBeamMode(mode);
    this.publishHud();
  }

  public getScreenMode(): GameScreenMode {
    return this.screenMode;
  }

  public getEnvironmentPresetId(): EnvironmentPresetId {
    return this.environmentId;
  }

  public getDifficulty(): RaceDifficulty {
    return this.difficulty;
  }

  public setDifficulty(difficulty: RaceDifficulty): void {
    this.difficulty = difficulty;
    if (this.screenMode !== 'race') {
      this.raceManager.setupRace(buildDefaultRaceConfig(this.selectedVehicleId, 3, this.difficulty));
    }
    this.publishHud();
  }

  public setScreenMode(mode: GameScreenMode): void {
    if (this.screenMode === mode) return;
    const prevMode = this.screenMode;
    this.screenMode = mode;
    this.firstFrameRenderedForMode = false;

    if (mode === 'garage' && prevMode !== 'garage') {
      this.garageScene.resetCamera();
    }
    if (mode === 'environment') {
      this.envPreviewAngle = 0.55;
      this.vehicleEffects?.clear();
    }
    this.resetFrameTiming();

    if (mode === 'race') {
      this.perfMonitor.begin('raceInit');
      this.raceMusic.preload();
      this.mountVehicleForMode('race');
      this.resetVehicle();
      this.raceMusic.setRaceActive(true);
      this.perfMonitor.end('raceInit', 25);
      if (
        this.audioInitialized &&
        !this.audioMuted &&
        this.audioBus &&
        !this.pausedByVisibility &&
        !document.hidden
      ) {
        void this.unlockAudio();
      }
    } else {
      this.raceMusic.setRaceActive(false);
      this.mountVehicleForMode(mode);
      this.silenceGameplayAudio();
      if (this.audioBus) {
        void this.audioBus.suspend();
      }
    }
    this.publishHud();
  }

  public startRace(difficulty?: RaceDifficulty): void {
    if (difficulty) {
      this.difficulty = difficulty;
    }
    this.raceMusic.unlockFromGesture();
    if (this.screenMode === 'race') {
      this.resetVehicle();
    } else {
      this.setScreenMode('race');
    }
    if (!this.audioMuted && !this.pausedByVisibility && !document.hidden) {
      void this.unlockAudio();
    }
  }

  public setEnvironmentPreset(id: EnvironmentPresetId): void {
    this.environmentId = id;
    if (this.worldCoreReady) {
      this.perfMonitor.begin('envSwitch');
      this.applyEnvironmentPreset(id);
      this.perfMonitor.end('envSwitch', 16);
    }
    this.publishHud();
  }

  public selectVehicle(id: string): void {
    const spec = getVehicleSpec(id);
    if (!spec || !spec.playable) return;
    if (this.selectedVehicleId === id) return;
    this.selectedVehicleId = id;
    const nextMesh = this.ensureFleetMesh(id);
    // Remove previous skidMarks & swap turntable showcase mesh
    this.scene.remove(this.vehicleMesh.skidMarks);
    this.vehicleMesh.root.visible = false;
    this.vehicleMesh = nextMesh;
    this.scene.add(this.vehicleMesh.skidMarks);
    if (this.screenMode !== 'race') {
      this.raceManager.setupRace(buildDefaultRaceConfig(this.selectedVehicleId, 3, this.difficulty));
      this.physics = this.raceManager.player.physics;
    }
    if (this.engineAudioProfileId !== spec.audioProfileId) {
      this.engineAudioProfileId = spec.audioProfileId;
      if (this.audioInitialized && this.audioBus) {
        this.engineAudio?.dispose();
        this.engineAudio = new ProceduralEngineAudio(
          this.audioBus,
          getEngineAudioProfile(this.engineAudioProfileId)
        );
        if (this.screenMode === 'race' && !this.audioMuted && this.audioBus.state === 'running') {
          this.engineAudio.start();
        }
      }
    }
    this.mountVehicleForMode(this.screenMode);
    this.vehicleMesh.setBeamMode(this.headlightMode);
    if (this.worldCoreReady) {
      this.applyEnvironmentPreset(this.environmentId);
    }
    this.publishHud();
  }

  public orbitGarage(dx: number, dy: number): void {
    this.garageScene.orbit(dx, dy);
  }

  public zoomGarage(delta: number): void {
    this.garageScene.zoom(delta);
  }

  public setGarageDragging(dragging: boolean): void {
    this.garageScene.setDragging(dragging);
  }

  private acquirePoliceMesh(category: PoliceVehicleCategory): VehicleMesh {
    let freeList = this.policeMeshFreePool.get(category);
    if (!freeList) {
      freeList = [];
      this.policeMeshFreePool.set(category, freeList);
    }
    let mesh = freeList.pop();
    if (!mesh) {
      const spec = getPoliceSpecByCategory(category);
      mesh = new VehicleMesh(spec.physics, this.vehicleTextures, 20, spec.visual, true);
      mesh.setDynamicLightMode('off');
      mesh.skidMarks.visible = false;
      const env = getEnvironmentPreset(this.environmentId);
      mesh.setEnvironmentLighting(
        env.headlightsActive,
        env.headlightIntensityScale,
        env.tailLightGlowScale
      );
      this.scene.add(mesh.root);
    }
    mesh.root.visible = true;
    return mesh;
  }

  private releasePoliceMesh(unitId: string): void {
    const entry = this.activePoliceMeshes.get(unitId);
    if (!entry) return;
    entry.mesh.root.visible = false;
    this.activePoliceMeshes.delete(unitId);
    this.policeSmokeAccum.delete(unitId);
    let freeList = this.policeMeshFreePool.get(entry.category);
    if (!freeList) {
      freeList = [];
      this.policeMeshFreePool.set(entry.category, freeList);
    }
    freeList.push(entry.mesh);
  }

  private releaseAllPoliceMeshes(): void {
    this.staleIds.length = 0;
    this.activePoliceMeshes.forEach((_entry, unitId) => {
      this.staleIds.push(unitId);
    });
    for (let i = 0; i < this.staleIds.length; i++) {
      this.releasePoliceMesh(this.staleIds[i]);
    }
  }

  private acquireTrafficMesh(category: TrafficCategory, paintHex: number): TrafficMesh {
    let freeList = this.trafficMeshFreePool.get(category);
    if (!freeList) {
      freeList = [];
      this.trafficMeshFreePool.set(category, freeList);
    }
    let mesh = freeList.pop();
    if (!mesh) {
      mesh = new TrafficMesh(category, paintHex);
      const env = getEnvironmentPreset(this.environmentId);
      mesh.setEnvironmentLighting(
        env.headlightsActive,
        env.headlightIntensityScale,
        env.tailLightGlowScale
      );
      this.scene.add(mesh.root);
    } else {
      mesh.setPaintColor(paintHex);
    }
    mesh.root.visible = true;
    return mesh;
  }

  private releaseTrafficMesh(unitId: string): void {
    const entry = this.activeTrafficMeshes.get(unitId);
    if (!entry) return;
    entry.mesh.root.visible = false;
    this.activeTrafficMeshes.delete(unitId);
    this.trafficSmokeAccum.delete(unitId);
    let freeList = this.trafficMeshFreePool.get(entry.category);
    if (!freeList) {
      freeList = [];
      this.trafficMeshFreePool.set(entry.category, freeList);
    }
    freeList.push(entry.mesh);
  }

  private releaseAllTrafficMeshes(): void {
    this.staleIds.length = 0;
    this.activeTrafficMeshes.forEach((_entry, unitId) => {
      this.staleIds.push(unitId);
    });
    for (let i = 0; i < this.staleIds.length; i++) {
      this.releaseTrafficMesh(this.staleIds[i]);
    }
  }

  private mountVehicleForMode(mode: GameScreenMode): void {
    const inGarage = mode === 'menu' || mode === 'garage';
    const selectedSpec = getVehicleSpec(this.selectedVehicleId) ?? PLAYER_EXOTIC_SPEC;

    // Hide all fleet, police & traffic meshes first
    this.fleetMeshes.forEach((m) => {
      m.root.visible = false;
      if (m.root.parent !== this.scene) {
        this.scene.add(m.root);
      }
    });
    this.releaseAllPoliceMeshes();
    this.releaseAllTrafficMeshes();
    if (this.projectileRenderer) this.projectileRenderer.mesh.visible = false;
    if (this.sirenGlowLight) this.sirenGlowLight.visible = false;

    if (inGarage) {
      this.garageScene.turntable.add(this.vehicleMesh.root);
      this.vehicleMesh.root.visible = true;
      this.vehicleMesh.resetForShowcase(selectedSpec.physics);
      this.vehicleMesh.skidMarks.visible = false;
      if (this.vehicleEffects) this.vehicleEffects.mesh.visible = false;
    } else if (mode === 'environment') {
      this.vehicleMesh.root.visible = true;
      this.vehicleMesh.skidMarks.visible = false;
      if (this.vehicleEffects) this.vehicleEffects.mesh.visible = false;
      this.physics.reset(this.track.startPose.x, this.track.startPose.z, this.track.startPose.yaw);
      this.physics.state.y = this.track.startPose.y;
      this.currentRoadSlope = 0;
      this.vehicleMesh.syncFromPhysics(this.physics.state, selectedSpec.physics, 0, 0, 0);
      this.updateMoonLightRig();
      this.updateStreetLightPool();
    } else {
      this.vehicleMesh.skidMarks.visible = true;
      if (this.vehicleEffects) this.vehicleEffects.mesh.visible = true;

      // Mount all 4 fleet racers
      this.raceManager.racers.forEach((r) => {
        const m = this.fleetMeshes.get(r.spec.id);
        if (m) {
          m.root.visible = true;
          m.setHeadlightMode(r.isPlayer && this.graphicsQuality !== 'low');
          m.syncFromPhysics(r.physics.state, r.spec.physics, 0, 0, r.roadSlope);
        }
      });

      // Mount initial two-way traffic
      for (let i = 0; i < this.raceManager.traffic.units.length; i++) {
        const t = this.raceManager.traffic.units[i];
        const tm = this.acquireTrafficMesh(t.category, t.paintHex);
        this.activeTrafficMeshes.set(t.id, { mesh: tm, category: t.category });
        tm.syncFromPhysics(t.physics.state, t.roadSlope);
      }

      // Mount active police pursuit units if already active
      const pursuit = this.raceManager.pursuit;
      for (let i = 0; i < pursuit.units.length; i++) {
        const u = pursuit.units[i];
        const pm = this.acquirePoliceMesh(u.category);
        this.activePoliceMeshes.set(u.id, { mesh: pm, category: u.category });
        pm.syncFromPhysics(u.physics.state, u.spec.physics, 0, 0, u.roadSlope);
        pm.updatePoliceVisuals(
          this.totalTimeSec,
          !u.wrecked,
          u.physics.state.isDestroyed,
          900,
          u.weaponState,
          u.aimWorldX,
          u.aimWorldY,
          u.aimWorldZ,
          0.016,
          u.wrecked
        );
      }

      this.updateMoonLightRig();
      this.updateStreetLightPool();
    }
  }

  private applyEnvironmentPreset(id: EnvironmentPresetId): void {
    if (
      !this.worldCoreReady ||
      !this.skyDome ||
      !this.worldMesh ||
      !this.keyLight ||
      !this.hemiLight ||
      !this.rimLight ||
      !this.heroFillLight
    ) {
      return;
    }
    const env = getEnvironmentPreset(id);
    const gfx = GRAPHICS_PRESETS[this.graphicsQuality];

    // Sky dome + sun/moon direction
    this.skyDome.applyEnvironment(env);

    // Fog & background (preserve safe driving sightlines while honoring dense foggy morning)
    const targetFog = env.baseFogDensity * (this.graphicsQuality === 'low' ? 1.1 : 1.0);
    if (this.scene.background instanceof THREE.Color) {
      this.scene.background.setHex(env.backgroundHex);
    }
    if (this.scene.fog instanceof THREE.FogExp2) {
      this.scene.fog.color.setHex(env.fogColorHex);
      this.scene.fog.density = targetFog;
    }

    // Tone mapping & optional selective bloom (disabled on LOW/MEDIUM where bloomPass === null)
    this.renderer.toneMappingExposure = env.exposure;
    if (this.bloomPass) {
      this.bloomPass.strength = env.bloomStrength;
      this.bloomPass.threshold = env.bloomThreshold;
    }

    // Directional key, ambient sky/ground fill, cool rim & hero readability fill
    this.keyLight.color.setHex(env.keyLightHex);
    this.keyLight.intensity = env.keyLightIntensity;
    this.hemiLight.color.setHex(env.hemiSkyHex);
    this.hemiLight.groundColor.setHex(env.hemiGroundHex);
    this.hemiLight.intensity = env.hemiIntensity;
    this.rimLight.color.setHex(env.rimLightHex);
    this.rimLight.intensity = env.rimLightIntensity;
    const baseHeroFill = this.graphicsQuality === 'low' ? 18 : 28;
    this.heroFillLight.intensity = baseHeroFill * env.heroFillIntensityScale;
    this.scene.environmentIntensity = env.environmentIntensity;

    // World architecture, wet road, streetlamp fixtures & animated ocean bay
    this.worldMesh.applyEnvironment(env, gfx.wetReflectionStrength, targetFog);

    // All fleet & police vehicles honor environment headlight/taillight state
    this.fleetMeshes.forEach((m) => {
      m.setEnvironmentLighting(
        env.headlightsActive,
        env.headlightIntensityScale,
        env.tailLightGlowScale
      );
    });
    this.activePoliceMeshes.forEach(({ mesh }) => {
      mesh.setEnvironmentLighting(
        env.headlightsActive,
        env.headlightIntensityScale,
        env.tailLightGlowScale
      );
    });
    this.policeMeshFreePool.forEach((list) => {
      list.forEach((mesh) =>
        mesh.setEnvironmentLighting(
          env.headlightsActive,
          env.headlightIntensityScale,
          env.tailLightGlowScale
        )
      );
    });
    this.activeTrafficMeshes.forEach(({ mesh }) => {
      mesh.setEnvironmentLighting(
        env.headlightsActive,
        env.headlightIntensityScale,
        env.tailLightGlowScale
      );
    });
    this.trafficMeshFreePool.forEach((list) => {
      list.forEach((mesh) =>
        mesh.setEnvironmentLighting(
          env.headlightsActive,
          env.headlightIntensityScale,
          env.tailLightGlowScale
        )
      );
    });

    // Dynamic PointLight pool scaled by time of day (0 at midday & foggy morning)
    const targetLights = this.isSoftwareGl
      ? 0
      : Math.round(gfx.dynamicStreetLights * env.dynamicStreetLightScale);
    this.activeStreetLightCount = targetLights;
    for (let i = targetLights; i < MAX_DYNAMIC_STREET_LIGHTS; i++) {
      this.streetLightPool[i].visible = false;
    }

    this.updateMoonLightRig();
    this.updateStreetLightPool();
  }

  /**
   * Rights an overturned vehicle onto the nearest safe road centerline point,
   * preserving current race progress and resetting chassis roll/tumble cleanly.
   */
  public recoverVehicle(): void {
    const s = this.physics.state;
    const pts = this.track.points;
    let nearest = pts[0];
    let bestD2 = Infinity;
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      const dx = p.x - s.x;
      const dz = p.z - s.z;
      const d2 = dx * dx + dz * dz;
      if (d2 < bestD2) {
        bestD2 = d2;
        nearest = p;
      }
    }
    const info = this.track.getProgressInfo(nearest.x, nearest.z);
    this.physics.recoverFromRollover(nearest.x, nearest.z, info.tangentYaw);
    this.physics.state.y = info.roadY;
    this.vehicleMesh.syncFromPhysics(this.physics.state, this.physics.config, 0, 0, info.roadSlope);
    this.chaseCamera.reset(this.physics.state, this.camera);
    this.collisionAudio?.resetTracking(this.physics.state.collisionCount);
    this.publishHud(info);
  }

  private applyGraphicsQuality(quality: GraphicsQuality): void {
    const preset = GRAPHICS_PRESETS[quality];
    this.dynRes.reset(1.0);
    this.effectivePixelRatio = this.dynRes.computeEffectivePixelRatio(
      window.devicePixelRatio || 1,
      preset.maxPixelRatio,
      this.isSoftwareGl
    );
    this.renderer.setPixelRatio(this.effectivePixelRatio);

    const shadowsOn = !this.isSoftwareGl && preset.shadowsEnabled;
    this.renderer.shadowMap.enabled = shadowsOn;
    this.renderer.shadowMap.autoUpdate = false;
    this.shadowCadence = shadowsOn ? 2 : 0;
    this.shadowUpdateCounter = 0;
    if (shadowsOn) {
      this.renderer.shadowMap.needsUpdate = true;
    }
    this.garageScene.setQualityShadows(shadowsOn, quality === 'high' ? 1024 : 512);

    if (!this.worldCoreReady || !this.keyLight || !this.worldMesh || !this.vehicleEffects) {
      this.handleResize(true);
      return;
    }

    this.keyLight.castShadow = shadowsOn;
    if (shadowsOn) {
      if (
        this.keyLight.shadow.mapSize.width !== preset.shadowMapSize ||
        this.keyLight.shadow.mapSize.height !== preset.shadowMapSize
      ) {
        this.keyLight.shadow.mapSize.set(preset.shadowMapSize, preset.shadowMapSize);
        this.keyLight.shadow.map?.dispose();
        this.keyLight.shadow.map = null;
      }
      this.renderer.shadowMap.needsUpdate = true;
    }

    if (this.scene.fog instanceof THREE.FogExp2) {
      this.scene.fog.density = preset.fogDensity;
    }
    this.camera.far = preset.farPlane;
    this.camera.updateProjectionMatrix();

    // Scale Phase 04/07/09 visual systems cleanly per Android hardware tier + active environment preset
    this.worldMesh.setSkylineDensity(preset.skylineDensity);
    this.worldMesh.setVegetationDensity(preset.vegetationDensity);
    this.vehicleEffects.setBudget(preset.particleBudget);
    this.fleetMeshes.forEach((m, id) => {
      const isSelected = id === this.selectedVehicleId;
      m.setDynamicLightMode(isSelected ? (quality === 'low' ? 'single' : 'dual') : 'off');
    });

    this.useBloom = !this.isSoftwareGl && preset.bloomEnabled;
    this.useMotionBlur = !this.isSoftwareGl && preset.motionBlurEnabled;
    this.ensureComposerReadyIfNeeded();
    if (this.bloomPass) {
      this.bloomPass.enabled = this.useBloom;
    }
    if (this.motionBlurPass) {
      this.motionBlurPass.enabled = this.useMotionBlur;
      if (!this.useMotionBlur) {
        this.motionBlurStrength = 0;
        this.motionBlurPass.uniforms.uStrength.value = 0;
      }
    }

    this.applyEnvironmentPreset(this.environmentId);
    this.handleResize(true);
  }

  private ensureComposerReadyIfNeeded(): void {
    if (!(this.useBloom || this.useMotionBlur)) return;
    if (this.composer) return;
    const width = Math.max(1, this.container.clientWidth);
    const height = Math.max(1, this.container.clientHeight);
    this.composer = new EffectComposer(this.renderer);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(Math.max(1, Math.floor(width * 0.5)), Math.max(1, Math.floor(height * 0.5))),
      0.20,
      0.36,
      0.98
    );
    this.bloomPass.enabled = this.useBloom;
    this.composer.addPass(this.bloomPass);
    this.motionBlurPass = new ShaderPass(RadialMotionBlurShader);
    this.motionBlurPass.enabled = this.useMotionBlur;
    this.composer.addPass(this.motionBlurPass);
    this.composer.addPass(new OutputPass());
  }

  private updateMoonLightRig(
    sx = this.physics.state.x,
    sy = this.physics.state.y,
    sz = this.physics.state.z,
    yaw = this.physics.state.yaw
  ): void {
    if (!this.skyDome || !this.keyLight || !this.heroFillLight) return;
    const md = this.skyDome.moonDirection;
    this.keyLight.position.set(sx + md.x * 58, sy + Math.max(24, md.y * 58), sz + md.z * 58);
    this.keyLight.target.position.set(sx, sy, sz - 6);
    this.keyLight.target.updateMatrixWorld();

    // Car forward is (-sin(yaw), 0, -cos(yaw)), so gently behind/above rear haunches is (+sin, +cos)
    this.heroFillLight.position.set(
      sx + Math.sin(yaw) * 2.6,
      sy + 3.4,
      sz + Math.cos(yaw) * 2.6
    );
  }

  private updateStreetLightPool(force = false): void {
    if (!this.worldMesh) return;
    const count = this.activeStreetLightCount;
    if (count <= 0) return;

    const lamps = this.worldMesh.lampEntries;
    const total = lamps.length;
    if (total === 0) return;

    const vx = this.physics.state.x;
    const vz = this.physics.state.z;
    const movedDx = vx - this.lastLampScanX;
    const movedDz = vz - this.lastLampScanZ;
    if (!force && this.lampPoolTimer > 0 && movedDx * movedDx + movedDz * movedDz < 36) {
      return;
    }
    this.lampPoolTimer = 0.12;
    this.lastLampScanX = vx;
    this.lastLampScanZ = vz;

    for (let k = 0; k < count; k++) {
      this.pickedLampIndices[k] = -1;
      this.pickedLampDists[k] = 1e12;
    }

    for (let i = 0; i < total; i++) {
      const lp = lamps[i].pos;
      const dx = lp.x - vx;
      const dz = lp.z - vz;
      const d2 = dx * dx + dz * dz;
      if (d2 > 2704) continue;

      let worstSlot = -1;
      let worstDist = d2;
      for (let k = 0; k < count; k++) {
        if (this.pickedLampDists[k] > worstDist) {
          worstDist = this.pickedLampDists[k];
          worstSlot = k;
        }
      }
      if (worstSlot !== -1) {
        this.pickedLampDists[worstSlot] = d2;
        this.pickedLampIndices[worstSlot] = i;
      }
    }

    for (let k = 0; k < count; k++) {
      const light = this.streetLightPool[k];
      const idx = this.pickedLampIndices[k];
      if (idx >= 0) {
        const entry = lamps[idx];
        light.position.copy(entry.pos);
        light.color.setHex(entry.isWarm ? WARM_LAMP_COLOR : COOL_LAMP_COLOR);
        light.visible = true;
      } else {
        light.visible = false;
      }
    }
  }

  public resetVehicle(): void {
    this.track.resetSearchHint();
    this.releaseAllPoliceMeshes();
    this.releaseAllTrafficMeshes();
    if (this.projectileRenderer) this.projectileRenderer.mesh.visible = false;
    if (this.sirenGlowLight) this.sirenGlowLight.visible = false;

    this.raceManager.setupRace(buildDefaultRaceConfig(this.selectedVehicleId, 3, this.difficulty));
    this.raceManager.startCountdown();
    this.physics = this.raceManager.player.physics;

    this.currentRoadSlope = 0;
    this.vehicleMesh.clearSkidMarks();
    this.vehicleEffects?.clear();
    this.mountVehicleForMode(this.screenMode);
    this.chaseCamera.reset(this.physics.state, this.camera);
    this.updateMoonLightRig();
    this.elapsedRunSec = 0;
    this.finished = false;
    this.finishTimeSec = null;
    this.topSpeedKmh = 0;
    this.resetFrameTiming();
    this.collisionAudio?.resetTracking(0);
    if (this.screenMode === 'race' && this.audioInitialized && !this.audioMuted && this.audioBus?.state === 'running') {
      this.startGameplayAudio();
    }
    this.publishHud();
  }

  public getPerfReport(): PerfSnapshot {
    return this.perfMonitor.getSnapshot();
  }

  private handleResize(force = false): void {
    if (this.disposed) return;
    const width = Math.max(1, this.container.clientWidth);
    const height = Math.max(1, this.container.clientHeight);
    const aspect = width / height;
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
    this.garageScene.setAspect(aspect);
    this.renderer.setSize(width, height, false);
    this.updateComposerSizeIfNeeded(width, height, this.effectivePixelRatio, force);
  }

  private updateComposerSizeIfNeeded(
    width: number,
    height: number,
    pixelRatio: number,
    force = false
  ): void {
    if (!this.composer) return;
    if (
      !force &&
      this.lastComposerWidth === width &&
      this.lastComposerHeight === height &&
      Math.abs(this.lastComposerPixelRatio - pixelRatio) < 0.005
    ) {
      return;
    }
    this.lastComposerWidth = width;
    this.lastComposerHeight = height;
    this.lastComposerPixelRatio = pixelRatio;
    this.composer.setPixelRatio(pixelRatio);
    this.composer.setSize(width, height);
    if (this.bloomPass) {
      const bw = Math.max(1, Math.floor(width * pixelRatio * 0.5));
      const bh = Math.max(1, Math.floor(height * pixelRatio * 0.5));
      this.bloomPass.resolution.set(bw, bh);
    }
  }

  private resetFrameTiming(): void {
    this.lastTimestamp = performance.now();
    this.lastRenderTs = 0;
    this.nextRenderDueTs = 0;
    this.lastMenuRenderTs = 0;
    this.accumulator = 0;
    this.hudTimer = 0;
    this.fpsAccum = 0;
    this.fpsSamples = 0;
    this.lampPoolTimer = 0;
    this.lastLampScanX = 1e9;
    this.lastLampScanZ = 1e9;
    this.worldAnimTimer = 0;
    this.shadowUpdateCounter = 0;
    this.lastNearestPoliceDist = Infinity;
    this.pendingShotsCount = 0;
    this.pendingShotMinDist = Infinity;
    this.pendingHitsCount = 0;
    this.prevRacerPoses.clear();
    this.prevPolicePoses.clear();
    this.prevTrafficPoses.clear();
    this.dynRes.reset(this.dynRes.getScale());
    if (this.renderer.shadowMap.enabled) {
      this.renderer.shadowMap.needsUpdate = true;
    }
  }

  private cancelScheduledFrame(): void {
    if (this.loopScheduled || this.frameId !== 0) {
      if (this.isTimerFrame) {
        window.clearTimeout(this.frameId);
      } else {
        cancelAnimationFrame(this.frameId);
      }
      this.frameId = 0;
      this.isTimerFrame = false;
      this.loopScheduled = false;
    }
    if (this.activeSync) {
      const gl = this.renderer.getContext() as WebGL2RenderingContext | null;
      if (gl && typeof gl.deleteSync === 'function') {
        try {
          gl.deleteSync(this.activeSync);
        } catch {
          // Context may already be lost
        }
      }
      this.activeSync = null;
    }
  }

  private recordFpsSample(rawDt: number): void {
    if (rawDt > 0.0005 && rawDt < 1.0) {
      this.perfMonitor.recordFrameInterval(rawDt * 1000);
      this.fpsAccum += 1 / rawDt;
      this.fpsSamples += 1;
      if (this.fpsSamples >= 12) {
        this.currentFps = Math.round(this.fpsAccum / this.fpsSamples);
        this.fpsAccum = 0;
        this.fpsSamples = 0;
      }
    }
  }

  private scheduleNextFrame(afterGpuRender = false): void {
    if (
      this.disposed ||
      this.contextLost ||
      this.pausedByVisibility ||
      this.loopScheduled ||
      (typeof document !== 'undefined' && document.hidden)
    ) {
      return;
    }
    this.loopScheduled = true;
    if (this.isSoftwareGl && afterGpuRender) {
      this.afterDraw(() => {
        if (
          this.disposed ||
          this.contextLost ||
          this.pausedByVisibility ||
          (typeof document !== 'undefined' && document.hidden)
        ) {
          this.loopScheduled = false;
          this.frameId = 0;
          return;
        }
        this.isTimerFrame = false;
        this.frameId = requestAnimationFrame((now) => {
          this.loopScheduled = false;
          this.frameId = 0;
          this.tick(now);
        });
      });
    } else {
      this.isTimerFrame = false;
      this.frameId = requestAnimationFrame((now) => {
        this.loopScheduled = false;
        this.frameId = 0;
        this.tick(now);
      });
    }
  }

  private afterDraw(cb: () => void): void {
    const gl = this.renderer.getContext() as WebGL2RenderingContext | null;
    if (!gl || typeof gl.fenceSync !== 'function') {
      this.isTimerFrame = false;
      cb();
      return;
    }
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    this.activeSync = sync;
    gl.flush();
    const poll = () => {
      if (
        this.disposed ||
        this.contextLost ||
        this.pausedByVisibility ||
        (typeof document !== 'undefined' && document.hidden)
      ) {
        if (this.activeSync === sync) {
          this.activeSync = null;
        }
        if (sync) {
          try {
            gl.deleteSync(sync);
          } catch {
            // Safe cleanup
          }
        }
        this.loopScheduled = false;
        this.frameId = 0;
        return;
      }
      const state = sync ? gl.getSyncParameter(sync, gl.SYNC_STATUS) : gl.SIGNALED;
      if (state === gl.UNSIGNALED) {
        this.isTimerFrame = true;
        this.frameId = window.setTimeout(poll, 2);
      } else {
        if (this.activeSync === sync) {
          this.activeSync = null;
        }
        if (sync) gl.deleteSync(sync);
        cb();
      }
    };
    this.isTimerFrame = true;
    this.frameId = window.setTimeout(poll, 2);
  }

  private tick(now: number): void {
    if (
      this.disposed ||
      this.contextLost ||
      this.pausedByVisibility ||
      (typeof document !== 'undefined' && document.hidden)
    ) {
      return;
    }

    // Mode-switched rendering: Garage / Main Menu share exact real car on turntable at ~30 FPS
    if (this.screenMode === 'menu' || this.screenMode === 'garage') {
      if (
        this.lastMenuRenderTs > 0 &&
        now - this.lastMenuRenderTs < MENU_FRAME_INTERVAL_MS - 1.5
      ) {
        this.scheduleNextFrame(false);
        return;
      }
      const rawMenuDt =
        this.lastMenuRenderTs > 0 ? Math.max(0, (now - this.lastMenuRenderTs) * 0.001) : 1 / 30;
      this.lastMenuRenderTs = now;
      this.lastTimestamp = now;
      const menuDt = Math.min(rawMenuDt, MAX_FRAME_DT);
      this.totalTimeSec += menuDt;
      this.recordFpsSample(rawMenuDt);

      this.garageScene.update(menuDt, true);
      this.renderer.info.reset();
      if (this.renderer.shadowMap.enabled) {
        this.renderer.shadowMap.needsUpdate = true;
      }
      this.renderer.render(this.garageScene.scene, this.garageScene.camera);
      this.lastRenderCalls = this.renderer.info.render.calls;
      this.lastRenderTriangles = this.renderer.info.render.triangles;
      this.firstFrameRenderedForMode = true;
      if (!this.garageScene.isEnvironmentReady()) {
        this.perfMonitor.begin('garagePmrem');
        this.garageScene.ensureEnvironment(this.renderer);
        this.perfMonitor.end('garagePmrem', 20);
      }
      this.scheduleNextFrame(true);
      return;
    }

    // Strict 60 FPS max render cap using actual requestAnimationFrame timestamp.
    // On 90/120/144 Hz Android displays, skips excess callbacks without drift or catch-up bursts.
    if (this.nextRenderDueTs > 0 && now + FRAME_TOLERANCE_MS < this.nextRenderDueTs) {
      this.scheduleNextFrame(false);
      return;
    }
    if (this.nextRenderDueTs === 0) {
      this.nextRenderDueTs = now + TARGET_FRAME_INTERVAL_MS;
    } else {
      this.nextRenderDueTs += TARGET_FRAME_INTERVAL_MS;
      // Re-anchor on slow/lagged frames so we never fire back-to-back catch-up renders
      if (now - this.nextRenderDueTs > TARGET_FRAME_INTERVAL_MS) {
        this.nextRenderDueTs = now + TARGET_FRAME_INTERVAL_MS;
      }
    }

    const tickStart = this.perfMonitor.begin('tick');
    const baseTs = this.lastRenderTs > 0 ? this.lastRenderTs : this.lastTimestamp;
    const rawDt = Math.max(0, (now - baseTs) * 0.001);
    this.lastRenderTs = now;
    this.lastTimestamp = now;
    const dt = Math.min(rawDt, MAX_FRAME_DT);
    this.totalTimeSec += dt;
    this.recordFpsSample(rawDt);

    // Advance time-budgeted incremental world initialization / background streaming
    this.advanceWorldInitPipeline();
    if (!this.worldCoreReady || !this.worldMesh || !this.skyDome || !this.vehicleEffects || !this.projectileRenderer || !this.sirenGlowLight) {
      const initFrameMs = this.perfMonitor.end('tick');
      if (tickStart > 0) {
        this.perfMonitor.recordFrame(initFrameMs, 'worldInitCore', this.renderer.info.render.calls);
      }
      this.scheduleNextFrame(false);
      return;
    }

    const worldMesh = this.worldMesh;
    const skyDome = this.skyDome;
    const vehicleEffects = this.vehicleEffects;
    const projectileRenderer = this.projectileRenderer;
    const sirenGlowLight = this.sirenGlowLight;

    // Live Environment Preview on the actual 6.49 km track scene
    if (this.screenMode === 'environment') {
      this.envPreviewAngle += dt * 0.085;
      const sx = this.track.startPose.x;
      const sy = this.track.startPose.y;
      const sz = this.track.startPose.z;
      const yaw = this.track.startPose.yaw + Math.sin(this.envPreviewAngle) * 0.36;
      const dist = 7.4;
      this.camera.position.set(
        sx + Math.sin(yaw) * dist,
        sy + 2.55,
        sz + Math.cos(yaw) * dist
      );
      this.camera.lookAt(sx, sy + 1.05, sz - 14);
      this.vehicleMesh.syncFromPhysics(this.physics.state, this.physics.config, dt, 0, 0);
      worldMesh.update(this.totalTimeSec);
      skyDome.update(this.totalTimeSec, this.camera.position);
      this.renderer.info.reset();
      if (this.renderer.shadowMap.enabled) {
        this.shadowUpdateCounter += 1;
        if (this.shadowUpdateCounter >= this.shadowCadence) {
          this.shadowUpdateCounter = 0;
          this.renderer.shadowMap.needsUpdate = true;
        }
      }
      const envGpuPolled = this.gpuTimer.poll();
      if (envGpuPolled !== null) {
        this.lastGpuMs = envGpuPolled;
      }
      this.perfMonitor.setGpuTimingState(this.gpuTimer.isSupported(), envGpuPolled);
      this.gpuTimer.beginFrame();
      if (this.useBloom && this.composer) {
        this.composer.render();
      } else {
        this.renderer.render(this.scene, this.camera);
      }
      this.gpuTimer.endFrame();
      this.lastRenderCalls = this.renderer.info.render.calls;
      this.lastRenderTriangles = this.renderer.info.render.triangles;
      this.firstFrameRenderedForMode = true;
      const envFrameMs = this.perfMonitor.end('tick');
      if (tickStart > 0) {
        this.perfMonitor.recordFrame(
          envFrameMs,
          this.worldInitialized ? 'envRender' : 'worldInitStage',
          this.lastRenderCalls
        );
      }
      this.scheduleNextFrame(true);
      return;
    }

    const currentInput = this.input.sample();
    const pursuit = this.raceManager.pursuit;

    // Fixed-timestep 120 Hz unified simulation with bounded catch-up (prevents spiral-of-death spikes)
    this.accumulator += dt;
    let steps = 0;
    const maxSteps = 4;
    let explosionImpact = false;
    this.pendingShotsCount = 0;
    this.pendingShotMinDist = Infinity;
    this.pendingHitsCount = 0;
    const physStart = performance.now();
    const playerStateNow = this.raceManager.player.physics.state;
    while (this.accumulator >= FIXED_PHYSICS_DT && steps < maxSteps) {
      // Snapshot pre-step poses right before the final expected substep for zero-GC 60 Hz interpolation
      if (this.accumulator < FIXED_PHYSICS_DT * 2 || steps === maxSteps - 1) {
        for (let i = 0; i < this.raceManager.racers.length; i++) {
          const r = this.raceManager.racers[i];
          let slot = this.prevRacerPoses.get(r.id);
          if (!slot) {
            slot = { x: 0, y: 0, z: 0, yaw: 0, rollAngle: 0, pitchFlipAngle: 0, heave: 0, pitch: 0, roll: 0, bounceY: 0 };
            this.prevRacerPoses.set(r.id, slot);
          }
          copyPose(slot, r.physics.state);
        }
        for (let i = 0; i < pursuit.units.length; i++) {
          const u = pursuit.units[i];
          let slot = this.prevPolicePoses.get(u.id);
          if (!slot) {
            slot = { x: 0, y: 0, z: 0, yaw: 0, rollAngle: 0, pitchFlipAngle: 0, heave: 0, pitch: 0, roll: 0, bounceY: 0 };
            this.prevPolicePoses.set(u.id, slot);
          }
          copyPose(slot, u.physics.state);
        }
        const tUnits = this.raceManager.traffic.units;
        for (let i = 0; i < tUnits.length; i++) {
          const t = tUnits[i];
          let slot = this.prevTrafficPoses.get(t.id);
          if (!slot) {
            slot = { x: 0, y: 0, z: 0, yaw: 0, rollAngle: 0, pitchFlipAngle: 0, heave: 0, pitch: 0, roll: 0, bounceY: 0 };
            this.prevTrafficPoses.set(t.id, slot);
          }
          copyPose(slot, t.physics.state);
        }
      }

      this.raceManager.step(FIXED_PHYSICS_DT, currentInput, this.resolveMuzzleBound);

      for (let s = 0; s < pursuit.frameShots.length; s++) {
        const shot = pursuit.frameShots[s];
        vehicleEffects.emitBurst('spark', shot.originX, shot.originY, shot.originZ, 0, 0, 3, 0.55);
        this.pendingShotsCount += 1;
        const sdx = shot.originX - playerStateNow.x;
        const sdz = shot.originZ - playerStateNow.z;
        const sDist = Math.hypot(sdx, sdz);
        if (sDist < this.pendingShotMinDist) {
          this.pendingShotMinDist = sDist;
        }
      }
      for (let h = 0; h < pursuit.frameBulletHits.length; h++) {
        const hit = pursuit.frameBulletHits[h];
        vehicleEffects.emitBurst('spark', hit.x, hit.y, hit.z, hit.normalX, hit.normalZ, 6, 0.85);
        this.pendingHitsCount += 1;
      }
      for (let e = 0; e < pursuit.frameUnitExplosions.length; e++) {
        const exp = pursuit.frameUnitExplosions[e];
        vehicleEffects.emitExplosion(exp.x, exp.y, exp.z);
        const expDx = exp.x - playerStateNow.x;
        const expDz = exp.z - playerStateNow.z;
        if (expDx * expDx + expDz * expDz < 65 * 65) {
          explosionImpact = true;
        }
      }

      this.accumulator -= FIXED_PHYSICS_DT;
      steps += 1;
    }
    if (steps === maxSteps && this.accumulator > FIXED_PHYSICS_DT) {
      // Discard excess lag rather than triggering a spiral of death on slow frames
      this.accumulator = 0;
    }
    const interpAlpha = Math.max(0, Math.min(1, this.accumulator / FIXED_PHYSICS_DT));
    const measuredPhysMs = performance.now() - physStart;
    this.lastPhysicsMs = measuredPhysMs;
    this.lastPhysicsSubsteps = steps;
    this.perfMonitor.recordSample('physics', measuredPhysMs);
    this.perfMonitor.recordSample('ai', this.raceManager.lastAiMs);

    const playerRacer = this.raceManager.player;
    this.physics = playerRacer.physics;
    this.currentRoadSlope = THREE.MathUtils.damp(this.currentRoadSlope, playerRacer.roadSlope, 12, dt);

    this.elapsedRunSec = this.raceManager.elapsedRaceSec;
    this.finished = this.raceManager.phase === 'finished';
    this.finishTimeSec = playerRacer.finishTimeSec;
    this.topSpeedKmh = playerRacer.topSpeedKmh;

    const sceneUpdateStart = performance.now();
    // Prepare phase-locked camera interpolation state matching rendered player pose
    Object.assign(this.camInterpState, this.physics.state);

    // 1. Sync ALL 4 fleet racers (player + 3 CPU rivals) with interpolated 60 Hz visual pose
    // Dynamic light tiering: player keeps dual (single on LOW); at most 1 nearest rival gets a real SpotLight on HIGH
    let nearestRivalId: string | null = null;
    let nearestRivalDistSq = 55 * 55;
    if (this.graphicsQuality === 'high' && !this.isSoftwareGl) {
      for (let i = 0; i < this.raceManager.racers.length; i++) {
        const r = this.raceManager.racers[i];
        if (r.isPlayer) continue;
        const dx = r.physics.state.x - this.physics.state.x;
        const dz = r.physics.state.z - this.physics.state.z;
        const d2 = dx * dx + dz * dz;
        if (d2 < nearestRivalDistSq) {
          nearestRivalDistSq = d2;
          nearestRivalId = r.spec.id;
        }
      }
    }

    for (let i = 0; i < this.raceManager.racers.length; i++) {
      const r = this.raceManager.racers[i];
      const mesh = this.fleetMeshes.get(r.spec.id);
      if (!mesh) continue;
      if (!mesh.root.visible) {
        mesh.root.visible = true;
      }
      if (r.isPlayer) {
        mesh.setDynamicLightMode(this.graphicsQuality === 'low' ? 'single' : 'dual');
      } else {
        mesh.setDynamicLightMode(r.spec.id === nearestRivalId ? 'single' : 'off');
      }
      const prevPose = this.prevRacerPoses.get(r.id);
      const renderPose = prevPose
        ? lerpPose(this.tmpInterpPose, prevPose, r.physics.state, interpAlpha)
        : undefined;
      if (r.isPlayer && renderPose) {
        this.camInterpState.x = renderPose.x;
        this.camInterpState.y = renderPose.y;
        this.camInterpState.z = renderPose.z;
        this.camInterpState.yaw = renderPose.yaw;
        this.camInterpState.rollAngle = renderPose.rollAngle;
        this.camInterpState.heave = renderPose.heave;
      }
      mesh.syncFromPhysics(
        r.physics.state,
        r.spec.physics,
        dt,
        r.physics.shiftPopTimer,
        r.roadSlope,
        renderPose
      );
    }

    // 2. Reconcile & sync two-way TrafficMesh pool (zero-GC stale ID scan)
    const trafficUnits = this.raceManager.traffic.units;
    this.activeTrafficIdSet.clear();
    for (let i = 0; i < trafficUnits.length; i++) {
      this.activeTrafficIdSet.add(trafficUnits[i].id);
    }
    this.staleIds.length = 0;
    this.activeTrafficMeshes.forEach((_entry, activeId) => {
      if (!this.activeTrafficIdSet.has(activeId)) {
        this.staleIds.push(activeId);
      }
    });
    for (let i = 0; i < this.staleIds.length; i++) {
      const staleId = this.staleIds[i];
      this.prevTrafficPoses.delete(staleId);
      this.releaseTrafficMesh(staleId);
    }
    for (let i = 0; i < trafficUnits.length; i++) {
      const t = trafficUnits[i];
      let entry = this.activeTrafficMeshes.get(t.id);
      if (!entry) {
        const tm = this.acquireTrafficMesh(t.category, t.paintHex);
        entry = { mesh: tm, category: t.category };
        this.activeTrafficMeshes.set(t.id, entry);
      }
      const prevTraffic = this.prevTrafficPoses.get(t.id);
      const trafficPose = prevTraffic
        ? lerpPose(this.tmpInterpPose, prevTraffic, t.physics.state, interpAlpha)
        : undefined;
      entry.mesh.syncFromPhysics(t.physics.state, t.roadSlope, trafficPose);

      if (t.crashed && t.physics.state.damage >= 35) {
        const acc = (this.trafficSmokeAccum.get(t.id) ?? 0) + dt;
        if (acc >= 0.14) {
          this.trafficSmokeAccum.set(t.id, 0);
          vehicleEffects.emitDamageSmoke(
            t.physics.state.x,
            t.physics.state.y,
            t.physics.state.z,
            t.physics.state.isDestroyed
          );
        } else {
          this.trafficSmokeAccum.set(t.id, acc);
        }
      }
    }

    // 3. Reconcile & sync active Police units + siren audio/glow + projectiles (zero-GC stale ID scan)
    this.activePoliceIdSet.clear();
    for (let i = 0; i < pursuit.units.length; i++) {
      this.activePoliceIdSet.add(pursuit.units[i].id);
    }
    this.staleIds.length = 0;
    this.activePoliceMeshes.forEach((_entry, activeId) => {
      if (!this.activePoliceIdSet.has(activeId)) {
        this.staleIds.push(activeId);
      }
    });
    for (let i = 0; i < this.staleIds.length; i++) {
      const staleId = this.staleIds[i];
      this.prevPolicePoses.delete(staleId);
      this.releasePoliceMesh(staleId);
    }

    let nearestDistSq = Infinity;
    let nearestPoliceMesh: VehicleMesh | null = null;
    let nearestX = 0;
    let nearestY = 0;
    let nearestZ = 0;

    for (let i = 0; i < pursuit.units.length; i++) {
      const u = pursuit.units[i];
      let entry = this.activePoliceMeshes.get(u.id);
      if (!entry) {
        const pm = this.acquirePoliceMesh(u.category);
        entry = { mesh: pm, category: u.category };
        this.activePoliceMeshes.set(u.id, entry);
      }
      // Clear dynamic light by default; only the closest active unit within 52m gets a real SpotLight on MEDIA/ALTA
      entry.mesh.setDynamicLightMode('off');
      const prevPol = this.prevPolicePoses.get(u.id);
      const polPose = prevPol
        ? lerpPose(this.tmpInterpPose, prevPol, u.physics.state, interpAlpha)
        : undefined;
      entry.mesh.syncFromPhysics(
        u.physics.state,
        u.spec.physics,
        dt,
        u.physics.shiftPopTimer,
        u.roadSlope,
        polPose
      );

      const dx = u.physics.state.x - this.physics.state.x;
      const dz = u.physics.state.z - this.physics.state.z;
      const distSq = dx * dx + dz * dz;

      // Distance-cull heavy articulated police visuals (lightbars, officer aiming rig) beyond 160 m
      if (distSq < 25600 || u.wrecked) {
        entry.mesh.updatePoliceVisuals(
          this.totalTimeSec,
          !u.wrecked,
          u.physics.state.isDestroyed,
          distSq,
          u.weaponState,
          u.aimWorldX,
          u.aimWorldY,
          u.aimWorldZ,
          dt,
          u.wrecked
        );
      }

      if (u.wrecked || u.physics.state.damage >= 55) {
        const acc = (this.policeSmokeAccum.get(u.id) ?? 0) + dt;
        if (acc >= 0.11) {
          this.policeSmokeAccum.set(u.id, 0);
          vehicleEffects.emitDamageSmoke(
            u.physics.state.x,
            u.physics.state.y,
            u.physics.state.z,
            u.physics.state.isDestroyed
          );
        } else {
          this.policeSmokeAccum.set(u.id, acc);
        }
      }

      if (!u.wrecked && distSq < nearestDistSq) {
        nearestDistSq = distSq;
        nearestPoliceMesh = entry.mesh;
        nearestX = u.physics.state.x;
        nearestY = u.physics.state.y;
        nearestZ = u.physics.state.z;
      }
    }

    if (
      nearestPoliceMesh &&
      nearestDistSq < 52 * 52 &&
      this.graphicsQuality !== 'low' &&
      !this.isSoftwareGl
    ) {
      nearestPoliceMesh.setDynamicLightMode('single');
    }

    const nearestDist = nearestDistSq < Infinity ? Math.sqrt(nearestDistSq) : Infinity;

    if (pursuit.active) {
      projectileRenderer.sync(pursuit.projectiles);

      if (this.graphicsQuality !== 'low' && !this.isSoftwareGl && nearestDist < 90) {
        sirenGlowLight.visible = true;
        sirenGlowLight.position.set(nearestX, nearestY + 2.05, nearestZ);
        sirenGlowLight.color.setHex(pursuit.sirenPhase < 0.5 ? 0xff2a4b : 0x1d7bff);
        sirenGlowLight.intensity = 15;
      } else {
        sirenGlowLight.visible = false;
      }
    } else {
      projectileRenderer.mesh.visible = false;
      sirenGlowLight.visible = false;
    }

    const absSpeedKmh = Math.abs(this.physics.state.speedKmh);

    this.updateMoonLightRig(
      this.camInterpState.x,
      this.camInterpState.y,
      this.camInterpState.z,
      this.camInterpState.yaw
    );
    this.lampPoolTimer -= dt;
    this.updateStreetLightPool();
    this.chaseCamera.update(dt, this.camInterpState, this.camera);
    if (this.graphicsQuality === 'low') {
      this.worldAnimTimer -= dt;
      if (this.worldAnimTimer <= 0) {
        this.worldAnimTimer = 0.066;
        worldMesh.update(this.totalTimeSec);
      }
    } else {
      worldMesh.update(this.totalTimeSec);
    }
    skyDome.update(this.totalTimeSec, this.camera.position);
    vehicleEffects.update(dt, this.camInterpState, this.camera);
    this.lastSceneUpdateMs = performance.now() - sceneUpdateStart;
    this.perfMonitor.recordSample('sceneUpdate', this.lastSceneUpdateMs);

    // Zero-allocation procedural audio update (engine, tires, wind, siren, pooled weapons, impacts)
    const audioStart = performance.now();
    if (this.audioBus?.state === 'running' && !this.audioMuted) {
      const ps = this.physics.state;
      const dtSafe = Math.max(0.001, dt);
      const closingSpeedMs =
        nearestDist < Infinity && this.lastNearestPoliceDist < Infinity
          ? (this.lastNearestPoliceDist - nearestDist) / dtSafe
          : 0;
      this.lastNearestPoliceDist = nearestDist;

      let groundedCount = 0;
      for (let w = 0; w < 4; w++) {
        const ws = ps.wheels[w];
        this.drivingTelemetry.wheelSlipRatios[w] = ws.slipRatio;
        this.drivingTelemetry.wheelAngularVelocities[w] = ws.angularVelocity;
        if (ws.grounded) groundedCount += 1;
      }

      const tel = this.drivingTelemetry;
      tel.rpm = ps.rpm;
      tel.maxRpm = ps.maxRpm;
      tel.idleRpm = playerRacer.physics.config.idleRpm;
      tel.throttle = ps.throttleActive;
      tel.brake = ps.brakeActive;
      tel.handbrake = ps.handbrakeActive;
      tel.speedMs = ps.speed;
      tel.longAccel = ps.longAccel;
      tel.gear = ps.gear;
      tel.reversing = ps.reversing;
      tel.shiftPopTimer = playerRacer.physics.shiftPopTimer;
      tel.isDrifting = ps.isDrifting;
      tel.isOverturned = ps.isOverturned;
      tel.localForwardSpeed = ps.localForwardSpeed;
      tel.localLateralSpeed = ps.localLateralSpeed;
      tel.latAccel = ps.latAccel;
      tel.frontSteerAngle = ps.frontSteerAngle;
      tel.bodySlipAngleDeg = ps.bodySlipAngleDeg;
      tel.frontGrip = ps.frontGrip;
      tel.rearGrip = ps.rearGrip;
      tel.driftIntensity = ps.driftIntensity;
      tel.wheelRadius = playerRacer.physics.config.wheelRadius;
      tel.wheelsGroundedCount = groundedCount;
      tel.surface = playerRacer.surface.kind;
      tel.rollAngle = ps.rollAngle;
      tel.activeCollision = ps.activeCollision;
      tel.collisionCount = ps.collisionCount;
      tel.impactSeverity = ps.impactSeverity;
      tel.impactSpeed = ps.lastImpactSpeed;
      tel.impactSource = ps.lastImpactSource;

      this.engineAudio?.update(dt, tel);
      this.tireAudio?.update(tel);
      this.windAudio?.update(tel);
      this.collisionAudio?.update(tel);
      this.sirenAudio?.update(dt, pursuit.active, nearestDist, closingSpeedMs, pursuit.escalationLevel);

      if (explosionImpact || ps.explosionTriggered) {
        ps.explosionTriggered = false;
        this.collisionAudio?.triggerImpact(34, 1.0, 'obstacle', playerRacer.surface.kind);
      }
      if (this.pendingShotsCount > 0) {
        this.weaponAudio?.triggerGunshot(this.pendingShotMinDist);
      }
      if (this.pendingHitsCount > 0) {
        this.weaponAudio?.triggerBulletHit();
      }
    } else {
      this.lastNearestPoliceDist = nearestDist;
      if (this.physics.state.explosionTriggered) {
        this.physics.state.explosionTriggered = false;
      }
    }
    this.lastAudioMs = performance.now() - audioStart;
    this.perfMonitor.recordSample('audioUpdate', this.lastAudioMs);

    // Smoothly drive peripheral radial motion blur from vehicle speed (0 <= 70 km/h)
    if (this.useMotionBlur && this.motionBlurPass) {
      const speedNorm = THREE.MathUtils.clamp((absSpeedKmh - 70) / 180, 0, 1);
      const targetBlur = speedNorm * speedNorm * 0.016;
      this.motionBlurStrength = THREE.MathUtils.damp(this.motionBlurStrength, targetBlur, 7.5, dt);
      this.motionBlurPass.uniforms.uStrength.value = this.motionBlurStrength;
    }

    // Dynamic resolution scaling driven by real rAF frame intervals (with hysteresis & cooldown)
    const dynResState = this.dynRes.sampleFrame(
      rawDt * 1000,
      window.devicePixelRatio || 1,
      GRAPHICS_PRESETS[this.graphicsQuality].maxPixelRatio,
      this.isSoftwareGl
    );
    if (dynResState.changed && Math.abs(dynResState.effectivePixelRatio - this.effectivePixelRatio) > 0.005) {
      this.effectivePixelRatio = dynResState.effectivePixelRatio;
      this.renderer.setPixelRatio(this.effectivePixelRatio);
      this.updateComposerSizeIfNeeded(
        Math.max(1, this.container.clientWidth),
        Math.max(1, this.container.clientHeight),
        this.effectivePixelRatio,
        true
      );
    }

    // Controlled shadow map update cadence (avoids redundant full shadow pass every frame)
    if (this.renderer.shadowMap.enabled && this.shadowCadence > 0) {
      this.shadowUpdateCounter += 1;
      if (this.shadowUpdateCounter >= this.shadowCadence) {
        this.shadowUpdateCounter = 0;
        this.renderer.shadowMap.needsUpdate = true;
      }
    }

    // Poll async WebGL2 GPU timer from previous frames (non-blocking)
    const polledGpuMs = this.gpuTimer.poll();
    if (polledGpuMs !== null) {
      this.lastGpuMs = polledGpuMs;
    }
    this.perfMonitor.setGpuTimingState(this.gpuTimer.isSupported(), polledGpuMs);

    // Aggregate draw calls & triangles accurately across ALL EffectComposer passes
    this.renderer.info.reset();
    const renderStart = performance.now();
    this.gpuTimer.beginFrame();
    if ((this.useBloom || this.useMotionBlur) && this.composer) {
      this.composer.render();
    } else {
      this.renderer.render(this.scene, this.camera);
    }
    this.gpuTimer.endFrame();
    this.lastRenderCalls = this.renderer.info.render.calls;
    this.lastRenderTriangles = this.renderer.info.render.triangles;
    this.firstFrameRenderedForMode = true;
    const renderMs = performance.now() - renderStart;
    this.lastRenderMs = renderMs;
    this.perfMonitor.recordSample('render', renderMs);

    this.hudTimer += dt;
    if (this.hudTimer >= HUD_PUBLISH_INTERVAL) {
      this.hudTimer = 0;
      const hudInfo = this.track.getProgressInfo(this.physics.state.x, this.physics.state.z, playerRacer.trackHint);
      this.publishHud(hudInfo);
    }

    const totalFrameMs = this.perfMonitor.end('tick');
    if (tickStart > 0) {
      const dominant = !this.worldInitialized
        ? 'worldInitStage'
        : measuredPhysMs >= renderMs
        ? 'physics'
        : 'render';
      this.perfMonitor.recordFrame(totalFrameMs, dominant, this.lastRenderCalls);
    }

    this.scheduleNextFrame(true);
  }

  private publishHud(
    precomputedInfo?: ReturnType<TrackLayout['getProgressInfo']>
  ): void {
    const s = this.physics.state;
    const info = precomputedInfo ?? this.track.getProgressInfo(s.x, s.z);
    const wheelRpm = (i: number) => Math.round((s.wheels[i].angularVelocity * 60) / (Math.PI * 2));

    this.hudMemoryTickCounter += 1;
    if (this.hudMemoryTickCounter >= 30) {
      this.hudMemoryTickCounter = 0;
      this.perfMonitor.refreshJsMemory();
    }
    this.perfMonitor.recordGpuMemory({
      geometries: this.renderer.info.memory.geometries,
      textures: this.renderer.info.memory.textures,
      programs: this.renderer.info.programs?.length ?? 0,
      calls: this.lastRenderCalls,
      triangles: this.lastRenderTriangles,
    });
    const perfSnap = this.perfMonitor.getSnapshot();
    const onePercentLowFps =
      perfSnap.p99FrameMs > 0.1 ? Math.round(1000 / perfSnap.p99FrameMs) : this.currentFps;

    this.callbacks.onHudUpdate({
      speedKmh: Math.abs(Math.round(s.speedKmh)),
      speedMs: Number(s.speed.toFixed(1)),
      gear: s.gear,
      rpm: Math.round(s.rpm),
      maxRpm: s.maxRpm,
      reversing: s.reversing && s.localForwardSpeed < 0.4,
      progress: info.progress,
      distanceMeters: Math.round(info.distanceAlong),
      totalLengthMeters: Math.round(this.track.finishDistance),
      elapsedTimeSec: this.elapsedRunSec,
      topSpeedKmh: Math.round(this.topSpeedKmh),
      finished: this.finished,
      finishTimeSec: this.finishTimeSec,
      fps: this.currentFps,
      graphicsQuality: this.graphicsQuality,
      isSoftwareGl: this.isSoftwareGl,
      headlightMode: this.headlightMode,
      isOverturned: s.isOverturned,
      isDestroyed: s.isDestroyed,
      damagePct: Math.round(Math.max(0, Math.min(100, s.damage))),
      damageStage: s.damageStage,
      environmentId: this.environmentId,
      selectedVehicleId: this.selectedVehicleId,
      gameplayMode: 'race',
      difficulty: this.difficulty,
      race: this.raceManager.getHudState(),
      pursuit: this.raceManager.pursuit.getHudState(),
      minimapBlips: this.raceManager.getMinimapBlips(),
      audioEnabled:
        !this.audioMuted &&
        ((this.audioInitialized && this.audioBus?.state === 'running') ||
          this.raceMusic.isPlaying()),
      audioMuted: this.audioMuted,
      sfxVolume: this.sfxVolume,
      musicVolume: this.raceMusic.getMusicVolume(),
      perf: {
        frameMs: perfSnap.avgFrameMs,
        p50FrameMs: perfSnap.p50FrameMs,
        p95FrameMs: perfSnap.p95FrameMs,
        p99FrameMs: perfSnap.p99FrameMs,
        maxFrameMs: perfSnap.worstFrameMs,
        cpuFrameMs: perfSnap.avgCpuFrameMs,
        cpuP95FrameMs: perfSnap.p95CpuFrameMs,
        fps: this.currentFps,
        onePercentLowFps,
        framesOver16_67ms: perfSnap.framesOver16_67ms,
        framesOver33_33ms: perfSnap.framesOver33_33ms,
        longTasksOver50ms: perfSnap.longTasksOver50ms,
        physicsMs: Number(this.lastPhysicsMs.toFixed(2)),
        physicsSubsteps: this.lastPhysicsSubsteps,
        aiMs: Number(this.raceManager.lastAiMs.toFixed(2)),
        sceneUpdateMs: Number(this.lastSceneUpdateMs.toFixed(2)),
        renderMs: Number(this.lastRenderMs.toFixed(2)),
        audioMs: Number(this.lastAudioMs.toFixed(2)),
        drawCalls: this.lastRenderCalls,
        triangles: this.lastRenderTriangles,
        geometries: this.renderer.info.memory.geometries,
        textures: this.renderer.info.memory.textures,
        activeEntities:
          this.raceManager.racers.length +
          this.raceManager.traffic.units.length +
          this.raceManager.pursuit.units.length,
        gpuMs: perfSnap.gpuMs,
        gpuSupported: perfSnap.gpuSupported,
        renderScale: Number(this.dynRes.getScale().toFixed(2)),
        effectivePixelRatio: Number(this.effectivePixelRatio.toFixed(2)),
        shadowMapSize: this.renderer.shadowMap.enabled
          ? GRAPHICS_PRESETS[this.graphicsQuality].shadowMapSize
          : 0,
        shadowCadence: this.shadowCadence,
        jsHeapUsedMb: perfSnap.jsMemory ? perfSnap.jsMemory.usedHeapMb : null,
      },
      activeControls: {
        left: this.input.isActionActive('left'),
        right: this.input.isActionActive('right'),
        throttle: this.input.isActionActive('throttle'),
        brake: this.input.isActionActive('brake'),
        handbrake: this.input.isActionActive('handbrake'),
      },
      physics: {
        x: Number(s.x.toFixed(1)),
        z: Number(s.z.toFixed(1)),
        yawDeg: Math.round((((s.yaw * 180) / Math.PI) % 360 + 360) % 360),
        steerAngleDeg: Number(((s.frontSteerAngle * 180) / Math.PI).toFixed(1)),
        bodySlipDeg: Number(s.bodySlipAngleDeg.toFixed(1)),
        frontSlipDeg: Number(((s.slipAngleFront * 180) / Math.PI).toFixed(1)),
        rearSlipDeg: Number(((s.slipAngleRear * 180) / Math.PI).toFixed(1)),
        frontGrip: Number(s.frontGrip.toFixed(2)),
        rearGrip: Number(s.rearGrip.toFixed(2)),
        isDrifting: s.isDrifting,
        driftIntensity: Number(s.driftIntensity.toFixed(2)),
        longAccelG: Number((s.longAccel / 9.81).toFixed(2)),
        latAccelG: Number((s.latAccel / 9.81).toFixed(2)),
        pitchDeg: Number(((s.pitch * 180) / Math.PI).toFixed(1)),
        rollDeg: Number(((s.roll * 180) / Math.PI).toFixed(1)),
        heaveMm: Math.round(s.heave * 1000),
        weightLong: Number(s.weightTransferLong.toFixed(2)),
        weightLat: Number(s.weightTransferLat.toFixed(2)),
        collisionCount: s.collisionCount,
        lastCollisionForce: Math.round(s.lastCollisionForce),
        wheelCompression: [
          Number((s.wheels[0].compression * 1000).toFixed(0)),
          Number((s.wheels[1].compression * 1000).toFixed(0)),
          Number((s.wheels[2].compression * 1000).toFixed(0)),
          Number((s.wheels[3].compression * 1000).toFixed(0)),
        ],
        wheelSlip: [
          Number(s.wheels[0].slipRatio.toFixed(2)),
          Number(s.wheels[1].slipRatio.toFixed(2)),
          Number(s.wheels[2].slipRatio.toFixed(2)),
          Number(s.wheels[3].slipRatio.toFixed(2)),
        ],
        wheelRpm: [wheelRpm(0), wheelRpm(1), wheelRpm(2), wheelRpm(3)],
        surface: info.surface.kind,
      },
    });
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.cancelScheduledFrame();
    this.gpuTimer.dispose();
    this.perfMonitor.dispose();

    window.removeEventListener('resize', this.handleResizeBound);
    window.removeEventListener('pointerdown', this.handleFirstGestureBound);
    window.removeEventListener('keydown', this.handleFirstGestureBound);
    document.removeEventListener('visibilitychange', this.handleVisibilityChangeBound);
    this.renderer.domElement.removeEventListener('webglcontextlost', this.handleContextLostBound);
    this.renderer.domElement.removeEventListener('webglcontextrestored', this.handleContextRestoredBound);

    this.raceMusic.dispose();
    this.engineAudio?.dispose();
    this.tireAudio?.dispose();
    this.windAudio?.dispose();
    this.sirenAudio?.dispose();
    this.weaponAudio?.dispose();
    this.collisionAudio?.dispose();
    this.audioBus?.dispose();
    this.engineAudio = null;
    this.tireAudio = null;
    this.windAudio = null;
    this.sirenAudio = null;
    this.weaponAudio = null;
    this.collisionAudio = null;
    this.audioBus = null;
    this.input.dispose();
    this.releaseAllPoliceMeshes();
    this.policeMeshFreePool.forEach((list) => {
      list.forEach((m) => {
        if (m.root.parent === this.scene) {
          this.scene.remove(m.root);
        }
        m.dispose();
      });
    });
    this.policeMeshFreePool.clear();
    this.releaseAllTrafficMeshes();
    this.trafficMeshFreePool.forEach((list) => {
      list.forEach((m) => {
        if (m.root.parent === this.scene) {
          this.scene.remove(m.root);
        }
        m.dispose();
      });
    });
    this.trafficMeshFreePool.clear();
    this.fleetMeshes.forEach((m) => {
      if (m.root.parent !== this.scene) {
        this.scene.add(m.root);
      }
      this.scene.remove(m.skidMarks);
      m.dispose();
    });
    this.fleetMeshes.clear();

    this.garageScene.dispose();
    if (this.keyLight) {
      this.keyLight.shadow.map?.dispose();
      this.keyLight.shadow.map = null;
    }
    this.skyDome?.dispose();
    this.worldMesh?.dispose();
    this.vehicleEffects?.dispose();
    this.projectileRenderer?.dispose();
    this.textures?.dispose();
    this.vehicleTextures.dispose();
    this.pmremEnv?.dispose();
    this.bloomPass?.dispose();
    this.motionBlurPass?.dispose();
    this.composer?.dispose();
    this.renderer.dispose();

    if (this.renderer.domElement.parentNode === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
