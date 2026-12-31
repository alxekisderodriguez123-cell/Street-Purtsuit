import type { GraphicsQuality } from '../types';

export interface GraphicsPreset {
  quality: GraphicsQuality;
  label: string;
  maxPixelRatio: number;
  shadowsEnabled: boolean;
  shadowMapSize: number;
  fogDensity: number;
  farPlane: number;
  maxSkidMarks: number;
  dynamicStreetLights: number;
  particleBudget: number;
  wetReflectionStrength: number;
  skylineDensity: number; // 0.5 .. 1.0
  vegetationDensity: number; // 0.5 .. 1.0
  bloomEnabled: boolean;
  motionBlurEnabled: boolean;
}

export const GRAPHICS_PRESETS: Record<GraphicsQuality, GraphicsPreset> = {
  low: {
    quality: 'low',
    label: 'BAJA',
    maxPixelRatio: 1.0,
    shadowsEnabled: false,
    shadowMapSize: 512,
    fogDensity: 0.0032,
    farPlane: 440,
    maxSkidMarks: 80,
    dynamicStreetLights: 0,
    particleBudget: 36,
    wetReflectionStrength: 0.35,
    skylineDensity: 0.58,
    vegetationDensity: 0.48,
    bloomEnabled: false,
    motionBlurEnabled: false,
  },
  medium: {
    quality: 'medium',
    label: 'MEDIA',
    maxPixelRatio: 1.5,
    shadowsEnabled: true,
    shadowMapSize: 1024,
    fogDensity: 0.0020,
    farPlane: 680,
    maxSkidMarks: 180,
    dynamicStreetLights: 4,
    particleBudget: 84,
    wetReflectionStrength: 0.95,
    skylineDensity: 0.85,
    vegetationDensity: 0.78,
    bloomEnabled: false,
    motionBlurEnabled: false,
  },
  high: {
    quality: 'high',
    label: 'ALTA',
    maxPixelRatio: 2.0,
    shadowsEnabled: true,
    shadowMapSize: 2048,
    fogDensity: 0.0016,
    farPlane: 880,
    maxSkidMarks: 340,
    dynamicStreetLights: 8,
    particleBudget: 150,
    wetReflectionStrength: 1.15,
    skylineDensity: 1.0,
    vegetationDensity: 1.0,
    bloomEnabled: true,
    motionBlurEnabled: true,
  },
};

export interface WebGLDiagInfo {
  isSoftwareGl: boolean;
  renderer: string;
  vendor: string;
  webglVersion: string;
  debugInfoAvailable: boolean;
  reason: string;
}

const SOFTWARE_RENDERER_PATTERN =
  /SwiftShader|llvmpipe|softpipe|Software Rasterizer|Microsoft Basic Render|Subzero/i;

/**
 * Inspects an active WebGLRenderingContext / WebGL2RenderingContext to determine
 * whether it is genuinely software-rasterized. Never returns true merely because
 * WEBGL_debug_renderer_info is unavailable or an optional feature throws.
 */
export function inspectWebGLRenderer(
  gl: WebGLRenderingContext | WebGL2RenderingContext | null | undefined
): WebGLDiagInfo {
  if (!gl) {
    return {
      isSoftwareGl: false,
      renderer: 'unknown',
      vendor: 'unknown',
      webglVersion: 'none',
      debugInfoAvailable: false,
      reason: 'no-context',
    };
  }
  try {
    const isWebGL2 =
      typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext;
    const webglVersion = isWebGL2 ? 'WebGL2' : 'WebGL1';
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const maskedRenderer = String(gl.getParameter(gl.RENDERER) ?? '');
    const maskedVendor = String(gl.getParameter(gl.VENDOR) ?? '');
    const renderer = ext
      ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) ?? maskedRenderer)
      : maskedRenderer;
    const vendor = ext
      ? String(gl.getParameter(ext.UNMASKED_VENDOR_WEBGL) ?? maskedVendor)
      : maskedVendor;

    const matchedSoftware = SOFTWARE_RENDERER_PATTERN.test(renderer);
    return {
      isSoftwareGl: matchedSoftware,
      renderer: renderer || 'unknown',
      vendor: vendor || 'unknown',
      webglVersion,
      debugInfoAvailable: Boolean(ext),
      reason: matchedSoftware ? 'matched-software-renderer' : 'hardware-or-unmasked-safe',
    };
  } catch {
    return {
      isSoftwareGl: false,
      renderer: 'unknown',
      vendor: 'unknown',
      webglVersion: 'unknown',
      debugInfoAvailable: false,
      reason: 'inspection-error-assumed-hardware',
    };
  }
}

export function detectSoftwareWebGL(
  existingGl?: WebGLRenderingContext | WebGL2RenderingContext | null
): boolean {
  if (existingGl) {
    return inspectWebGLRenderer(existingGl).isSoftwareGl;
  }
  if (typeof document === 'undefined') return false;
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
    if (!gl) return false;
    const info = inspectWebGLRenderer(gl);
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return info.isSoftwareGl;
  } catch {
    return false;
  }
}
export interface DynamicResolutionState {
  scale: number;
  effectivePixelRatio: number;
  smoothedFrameMs: number;
  changed: boolean;
}

/**
 * Device-aware dynamic resolution scaler independent of the selected visual quality preset.
 * Uses EMA smoothing, hysteresis thresholds, sample counters, and cooldown to prevent oscillation.
 * Keeps CSS canvas dimensions and aspect ratio completely unchanged.
 */
export class DynamicResolutionController {
  private readonly minScale: number;
  private readonly maxScale: number;
  private readonly targetFrameMs: number;
  private readonly downscaleThresholdMs: number;
  private readonly upscaleThresholdMs: number;
  private readonly downscaleStep: number;
  private readonly upscaleStep: number;
  private readonly downscaleSamplesRequired: number;
  private readonly upscaleSamplesRequired: number;
  private readonly cooldownFramesRequired: number;

  private scale = 1.0;
  private smoothedFrameMs = 16.67;
  private slowCount = 0;
  private fastCount = 0;
  private cooldownFrames = 0;
  private seeded = false;

  constructor(options?: {
    minScale?: number;
    maxScale?: number;
    targetFrameMs?: number;
    downscaleThresholdMs?: number;
    upscaleThresholdMs?: number;
    downscaleStep?: number;
    upscaleStep?: number;
    downscaleSamplesRequired?: number;
    upscaleSamplesRequired?: number;
    cooldownFramesRequired?: number;
  }) {
    this.minScale = options?.minScale ?? 0.72;
    this.maxScale = options?.maxScale ?? 1.0;
    this.targetFrameMs = options?.targetFrameMs ?? 16.67;
    this.downscaleThresholdMs = options?.downscaleThresholdMs ?? 17.8;
    this.upscaleThresholdMs = options?.upscaleThresholdMs ?? 14.4;
    this.downscaleStep = options?.downscaleStep ?? 0.08;
    this.upscaleStep = options?.upscaleStep ?? 0.05;
    this.downscaleSamplesRequired = options?.downscaleSamplesRequired ?? 20;
    this.upscaleSamplesRequired = options?.upscaleSamplesRequired ?? 90;
    this.cooldownFramesRequired = options?.cooldownFramesRequired ?? 24;
  }

  public getScale(): number {
    return this.scale;
  }

  public getSmoothedFrameMs(): number {
    return this.smoothedFrameMs;
  }

  public reset(initialScale = 1.0): void {
    this.scale = Math.max(this.minScale, Math.min(this.maxScale, initialScale));
    this.smoothedFrameMs = this.targetFrameMs;
    this.slowCount = 0;
    this.fastCount = 0;
    this.cooldownFrames = 20; // Brief settle period after mode/preset/visibility change
    this.seeded = false;
  }

  public computeEffectivePixelRatio(
    nativeDpr: number,
    presetMaxDpr: number,
    isSoftwareGl: boolean
  ): number {
    if (isSoftwareGl) return 1.0;
    const baseCap = Math.min(Math.max(1.0, nativeDpr || 1.0), presetMaxDpr);
    const minDpr = Math.min(baseCap, Math.max(0.75, baseCap * this.minScale));
    const scaled = baseCap * this.scale;
    return Number(Math.max(minDpr, Math.min(baseCap, scaled)).toFixed(3));
  }

  public sampleFrame(
    intervalMs: number,
    nativeDpr: number,
    presetMaxDpr: number,
    isSoftwareGl: boolean
  ): DynamicResolutionState {
    if (isSoftwareGl || !Number.isFinite(intervalMs) || intervalMs < 2 || intervalMs > 120) {
      return {
        scale: isSoftwareGl ? 1.0 : this.scale,
        effectivePixelRatio: this.computeEffectivePixelRatio(nativeDpr, presetMaxDpr, isSoftwareGl),
        smoothedFrameMs: this.smoothedFrameMs,
        changed: false,
      };
    }

    if (!this.seeded) {
      this.smoothedFrameMs = intervalMs;
      this.seeded = true;
    } else {
      this.smoothedFrameMs += (intervalMs - this.smoothedFrameMs) * 0.14;
    }

    if (this.cooldownFrames > 0) {
      this.cooldownFrames -= 1;
      return {
        scale: this.scale,
        effectivePixelRatio: this.computeEffectivePixelRatio(nativeDpr, presetMaxDpr, false),
        smoothedFrameMs: this.smoothedFrameMs,
        changed: false,
      };
    }

    let changed = false;
    if (this.smoothedFrameMs > this.downscaleThresholdMs) {
      this.slowCount += 1;
      this.fastCount = 0;
      if (this.slowCount >= this.downscaleSamplesRequired && this.scale > this.minScale + 0.001) {
        const next = Math.max(this.minScale, Number((this.scale - this.downscaleStep).toFixed(3)));
        if (next !== this.scale) {
          this.scale = next;
          changed = true;
          this.cooldownFrames = this.cooldownFramesRequired;
        }
        this.slowCount = 0;
      }
    } else if (this.smoothedFrameMs < this.upscaleThresholdMs) {
      this.fastCount += 1;
      this.slowCount = 0;
      if (this.fastCount >= this.upscaleSamplesRequired && this.scale < this.maxScale - 0.001) {
        const next = Math.min(this.maxScale, Number((this.scale + this.upscaleStep).toFixed(3)));
        if (next !== this.scale) {
          this.scale = next;
          changed = true;
          this.cooldownFrames = this.cooldownFramesRequired * 2;
        }
        this.fastCount = 0;
      }
    } else {
      // Deadband hysteresis zone: gently bleed counters instead of oscillating
      if (this.slowCount > 0) this.slowCount -= 1;
      if (this.fastCount > 0) this.fastCount -= 1;
    }

    return {
      scale: this.scale,
      effectivePixelRatio: this.computeEffectivePixelRatio(nativeDpr, presetMaxDpr, false),
      smoothedFrameMs: this.smoothedFrameMs,
      changed,
    };
  }
}
