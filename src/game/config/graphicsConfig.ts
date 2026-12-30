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
    fogDensity: 0.0028,
    farPlane: 520,
    maxSkidMarks: 120,
    dynamicStreetLights: 2,
    particleBudget: 48,
    wetReflectionStrength: 0.75,
    skylineDensity: 0.65,
    vegetationDensity: 0.55,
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
    farPlane: 720,
    maxSkidMarks: 220,
    dynamicStreetLights: 4,
    particleBudget: 96,
    wetReflectionStrength: 1.0,
    skylineDensity: 0.88,
    vegetationDensity: 0.82,
    bloomEnabled: false,
    motionBlurEnabled: true,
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

export function detectSoftwareWebGL(): boolean {
  if (typeof document === 'undefined') return false;
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param));
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}
