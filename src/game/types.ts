export type GraphicsQuality = 'low' | 'medium' | 'high';

export type WheelId = 'FL' | 'FR' | 'RL' | 'RR';

export type DamageStage = 'intact' | 'minor' | 'moderate' | 'severe' | 'critical' | 'destroyed';

export type GameScreenMode = 'menu' | 'garage' | 'environment' | 'race';

export type GameplayMode = 'race' | 'pursuit';

export type RaceDifficulty = 'easy' | 'normal' | 'hard' | 'expert';

export type RacePhase = 'countdown' | 'racing' | 'finished';

export type DriverPersonality = 'balanced' | 'aggressive' | 'defensive' | 'technical';

export type TrafficCategory = 'sedan' | 'suv_van' | 'pickup' | 'box_truck' | 'motorcycle';

export type PoliceVehicleCategory = 'toyota_interceptor' | 'police_sports' | 'heavy_suv';

export type PoliceAiState =
  | 'patrol'
  | 'detection'
  | 'pursuit'
  | 'interception'
  | 'aggressive_engagement'
  | 'recovery'
  | 'disengagement';

export type PoliceTacticalRole = 'chase' | 'interceptor' | 'heavy' | 'support';

export type OfficerWeaponState =
  | 'holding'
  | 'raising'
  | 'aiming'
  | 'firing'
  | 'recoil'
  | 'returning';

export interface MiniMapBlip {
  readonly id: string;
  readonly x: number;
  readonly z: number;
  readonly kind: 'rival' | 'police_red' | 'police_blue' | 'police_wreck' | 'traffic';
  readonly colorHex?: number;
}

export interface PursuitHudState {
  readonly active: boolean;
  readonly escalationLevel: 1 | 2 | 3 | 4;
  readonly activeUnits: number;
  readonly takedowns: number;
  readonly dominantState: PoliceAiState;
  readonly underFire: boolean;
  readonly sirenPhase: number;
}

export interface RaceStandingEntry {
  readonly id: string;
  readonly vehicleId: string;
  readonly displayName: string;
  readonly driverLabel: string;
  readonly isPlayer: boolean;
  readonly colorHex: number;
  readonly position: number;
  readonly progress: number;
  readonly distanceMeters: number;
  readonly speedKmh: number;
  readonly finished: boolean;
  readonly finishTimeSec: number | null;
  readonly gapMeters: number;
}

export interface RaceHudState {
  readonly phase: RacePhase;
  readonly countdownSec: number; // 5..1 during countdown, 0 when GO/racing
  readonly goFlashTimer: number; // >0 briefly after GO!
  readonly playerPosition: number;
  readonly totalRacers: number;
  readonly standings: RaceStandingEntry[];
}

export interface VehicleInput {
  /** -1 = izquierda (left), +1 = derecha (right) */
  steer: number;
  /** 0..1 acelerador */
  throttle: number;
  /** 0..1 freno / reversa */
  brake: number;
  /** 0..1 freno de mano */
  handbrake: number;
}

export interface WheelState {
  id: WheelId;
  isFront: boolean;
  isLeft: boolean;
  localX: number;
  localZ: number;
  compression: number;
  compressionVelocity: number;
  loadFactor: number;
  normalForce: number;
  steerAngle: number;
  angularVelocity: number;
  spinAngle: number;
  slipRatio: number;
  slipAngle: number;
  grounded: boolean;
}

export interface CollisionInfo {
  hit: boolean;
  normalX: number;
  normalZ: number;
  penetration: number;
  restitution: number;
  friction: number;
  source: 'barrier' | 'obstacle' | 'none';
}

export interface VehiclePhysicsState {
  x: number;
  y: number;
  z: number;
  yaw: number;
  yawRate: number;

  vx: number;
  vz: number;
  localForwardSpeed: number;
  localLateralSpeed: number;
  speed: number;
  speedKmh: number;

  longAccel: number;
  latAccel: number;

  pitch: number;
  pitchVel: number;
  roll: number;
  rollVel: number;
  heave: number;
  heaveVel: number;

  weightTransferLong: number;
  weightTransferLat: number;

  gear: number;
  rpm: number;
  maxRpm: number;
  throttleActive: number;
  brakeActive: number;
  handbrakeActive: number;
  reversing: boolean;

  steerInputSmoothed: number;
  frontSteerAngle: number;
  slipAngleFront: number;
  slipAngleRear: number;
  bodySlipAngleDeg: number;
  frontGrip: number;
  rearGrip: number;
  isDrifting: boolean;
  driftIntensity: number;

  wheels: [WheelState, WheelState, WheelState, WheelState];

  lastCollisionForce: number;
  lastImpactSpeed: number;
  lastImpactSource: 'barrier' | 'obstacle' | 'roof_scrape' | 'none';
  collisionCooldown: number;
  collisionCount: number;
  activeCollision: boolean;
  impactSeverity: number;
  impactShake: number;
  impactPosX: number;
  impactPosZ: number;
  impactNormalX: number;
  impactNormalZ: number;
  stabilityLossTimer: number;
  rollAngle: number;
  rolloverVel: number;
  pitchFlipAngle: number;
  pitchFlipVel: number;
  isOverturned: boolean;
  overturnedTimer: number;
  bounceY: number;
  bounceVelY: number;
  damage: number;
  damageStage: DamageStage;
  isDestroyed: boolean;
  explosionTriggered: boolean;
  rollCount: number;
}

export interface SurfaceProperties {
  gripMultiplier: number;
  rollingResistanceMultiplier: number;
  kind: 'asphalt' | 'shoulder' | 'apron';
}

export type TrackDistrict = 'downtown' | 'boulevard' | 'overpass' | 'tunnel';

export interface TrackPoint {
  x: number;
  y: number;
  z: number;
  tx: number;
  ty: number;
  tz: number;
  nx: number;
  nz: number;
  dist: number;
  halfWidth: number;
  curvature: number;
  district: TrackDistrict;
  inTunnel: boolean;
}

export interface ObstacleBox {
  id: string;
  x: number;
  y?: number;
  z: number;
  halfWidth: number;
  halfDepth: number;
  height: number;
  yaw: number;
  label?: string;
}

export interface TrackProgressInfo {
  lateralOffset: number;
  distanceAlong: number;
  progress: number;
  halfWidth: number;
  roadY: number;
  roadSlope: number;
  district: TrackDistrict;
  inTunnel: boolean;
  tangentYaw: number;
  surface: SurfaceProperties;
  finished: boolean;
}

export interface PerfDiagnostics {
  readonly frameMs: number;
  readonly p50FrameMs: number;
  readonly p95FrameMs: number;
  readonly p99FrameMs: number;
  readonly maxFrameMs: number;
  readonly cpuFrameMs: number;
  readonly cpuP95FrameMs: number;
  readonly fps: number;
  readonly onePercentLowFps: number;
  readonly framesOver16_67ms: number;
  readonly framesOver33_33ms: number;
  readonly longTasksOver50ms: number;
  readonly physicsMs: number;
  readonly physicsSubsteps: number;
  readonly aiMs: number;
  readonly sceneUpdateMs: number;
  readonly renderMs: number;
  readonly audioMs: number;
  readonly drawCalls: number;
  readonly triangles: number;
  readonly geometries: number;
  readonly textures: number;
  readonly activeEntities: number;
  readonly gpuMs: number | null;
  readonly gpuSupported: boolean;
  readonly renderScale: number;
  readonly effectivePixelRatio: number;
  readonly shadowMapSize: number;
  readonly shadowCadence: number;
  readonly jsHeapUsedMb: number | null;
}

export interface HudSnapshot {
  speedKmh: number;
  speedMs: number;
  gear: number;
  rpm: number;
  maxRpm: number;
  reversing: boolean;
  progress: number;
  distanceMeters: number;
  totalLengthMeters: number;
  elapsedTimeSec: number;
  topSpeedKmh: number;
  finished: boolean;
  finishTimeSec: number | null;
  fps: number;
  graphicsQuality: GraphicsQuality;
  isSoftwareGl: boolean;
  headlightMode: 'low' | 'high';
  isOverturned: boolean;
  isDestroyed: boolean;
  damagePct: number;
  damageStage: DamageStage;
  environmentId: string;
  selectedVehicleId: string;
  gameplayMode: GameplayMode;
  difficulty: RaceDifficulty;
  race: RaceHudState;
  pursuit: PursuitHudState;
  minimapBlips: MiniMapBlip[];
  audioEnabled: boolean;
  audioMuted: boolean;
  sfxVolume: number;
  musicVolume: number;
  perf?: PerfDiagnostics;
  activeControls: {
    left: boolean;
    right: boolean;
    throttle: boolean;
    brake: boolean;
    handbrake: boolean;
  };
  physics: {
    x: number;
    z: number;
    yawDeg: number;
    steerAngleDeg: number;
    bodySlipDeg: number;
    frontSlipDeg: number;
    rearSlipDeg: number;
    frontGrip: number;
    rearGrip: number;
    isDrifting: boolean;
    driftIntensity: number;
    longAccelG: number;
    latAccelG: number;
    pitchDeg: number;
    rollDeg: number;
    heaveMm: number;
    weightLong: number;
    weightLat: number;
    collisionCount: number;
    lastCollisionForce: number;
    wheelCompression: [number, number, number, number];
    wheelSlip: [number, number, number, number];
    wheelRpm: [number, number, number, number];
    surface: 'asphalt' | 'shoulder' | 'apron';
  };
}

export interface VehicleController {
  readonly id: string;
  readonly kind: 'player' | 'opponent_ai' | 'police_ai';
  sampleInput(dt: number, state: VehiclePhysicsState): VehicleInput;
}

export interface VehicleDescriptor {
  id: string;
  name: string;
  role: 'player' | 'opponent' | 'police';
  massKg: number;
  accentColorHex: number;
}
