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

