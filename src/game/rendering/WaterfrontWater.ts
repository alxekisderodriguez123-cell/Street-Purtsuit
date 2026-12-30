import * as THREE from 'three';
import type { EnvironmentPreset } from '../environment/EnvironmentPresets';

const WATER_VERTEX_SHADER = /* glsl */ `
  uniform float uTime;
  varying vec3 vWorldPos;
  varying float vWaveHeight;

  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    float swell =
      sin(wp.x * 0.032 + wp.z * 0.018 + uTime * 0.85) * 0.14 +
      sin(wp.x * -0.055 + wp.z * 0.042 + uTime * 1.15) * 0.07;
    wp.y += swell;
    vWorldPos = wp.xyz;
    vWaveHeight = swell;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const WATER_FRAGMENT_SHADER = /* glsl */ `
  uniform float uTime;
  uniform vec3 uMoonDir;
  uniform vec3 uFogColor;
  uniform float uFogDensity;
  uniform vec3 uDeepColor;
  uniform vec3 uShallowColor;
  uniform vec3 uSkyReflect;
  uniform vec3 uGlintColor;
  uniform float uWarmBounceScale;

  varying vec3 vWorldPos;
  varying float vWaveHeight;

  float waveHeight(vec2 p, float t) {
    float h = 0.0;
    h += sin(dot(p, vec2(0.085, 0.042)) + t * 1.15) * 0.42;
    h += sin(dot(p, vec2(-0.062, 0.118)) + t * 1.52) * 0.30;
    h += sin(dot(p, vec2(0.215, -0.145)) + t * 2.05) * 0.16;
    h += sin(dot(p, vec2(-0.340, -0.265)) + t * 2.65) * 0.09;
    h += sin(dot(p, vec2(0.580, 0.410)) + t * 3.10) * 0.05;
    h += sin(dot(p, vec2(-0.820, 0.670)) + t * 3.55) * 0.03;
    return h;
  }

  vec3 computeWaterNormal(vec2 p, float t) {
    float eps = 0.45;
    float hC = waveHeight(p, t);
    float hX = waveHeight(p + vec2(eps, 0.0), t);
    float hZ = waveHeight(p + vec2(0.0, eps), t);
    return normalize(vec3((hC - hX) * 0.55, 1.0, (hC - hZ) * 0.55));
  }

  void main() {
    vec2 p = vWorldPos.xz;
    vec3 V = normalize(cameraPosition - vWorldPos);
    vec3 N = computeWaterNormal(p, uTime);

    float dist = length(cameraPosition - vWorldPos);
    float rippleFade = 1.0 / (1.0 + dist * 0.0018);
    N = normalize(mix(vec3(0.0, 1.0, 0.0), N, 0.35 + 0.65 * rippleFade));

    float fresnel = pow(1.0 - max(dot(N, V), 0.0), 4.0);
    float waveCrest = smoothstep(-0.22, 0.35, vWaveHeight);
    vec3 baseCol = mix(uDeepColor, uShallowColor, waveCrest * 0.55);
    vec3 col = mix(baseCol, uSkyReflect, clamp(fresnel * 0.85, 0.0, 0.85));

    // Broad, fragmented animated moonlight / sunlight reflection path
    vec3 L = normalize(uMoonDir);
    vec3 H = normalize(L + V);
    float ndh = max(dot(N, H), 0.0);
    float specBroad = pow(ndh, 24.0) * 0.36;
    float specMedium = pow(ndh, 96.0) * 0.88;
    float specSpark = pow(ndh, 360.0) * 1.65;

    float crestMask = smoothstep(-0.32, 0.28, N.x * 2.2 + N.z * 2.4 + sin(p.x * 0.19 - uTime * 1.4) * 0.32);
    float glint = (specBroad + specMedium * crestMask + specSpark * crestMask);
    col += uGlintColor * glint * (0.42 + 0.58 * fresnel);

    // Secondary warm bridge/shoreline reflections (active at night & sunset)
    if (uWarmBounceScale > 0.01) {
      float bridgeSpanZ = -2900.0 + sin(p.x * 0.0032) * 260.0;
      float nearBridge = exp(-pow((p.y - bridgeSpanZ) / 210.0, 2.0));
      float lampRibbon = pow(0.5 + 0.5 * sin(p.x * 0.095 + N.z * 3.8), 6.0);
      float cityGlowWave = pow(max(0.0, dot(reflect(-V, N), normalize(vec3(0.45, 0.12, -0.88)))), 14.0);
      col += vec3(1.0, 0.68, 0.28) * nearBridge * lampRibbon * (0.09 + 0.22 * fresnel) * rippleFade * uWarmBounceScale;
      col += vec3(0.95, 0.62, 0.30) * cityGlowWave * 0.16 * uWarmBounceScale;
    }

    float fogFactor = 1.0 - exp(-uFogDensity * uFogDensity * dist * dist);
    col = mix(col, uFogColor, clamp(fogFactor, 0.0, 1.0));

    gl_FragColor = vec4(col, 1.0);
  }
`;

export class WaterfrontWater {
  public readonly mesh: THREE.Mesh;
  private readonly material: THREE.ShaderMaterial;
  private readonly geometry: THREE.PlaneGeometry;

  constructor(moonDirection: THREE.Vector3, fogColorHex = 0x0a1324, fogDensity = 0.0021) {
    this.geometry = new THREE.PlaneGeometry(3600, 1480, 96, 48);
    this.geometry.rotateX(-Math.PI * 0.5);

    this.material = new THREE.ShaderMaterial({
      vertexShader: WATER_VERTEX_SHADER,
      fragmentShader: WATER_FRAGMENT_SHADER,
      uniforms: {
        uTime: { value: 0 },
        uMoonDir: { value: moonDirection.clone().normalize() },
        uFogColor: { value: new THREE.Color(fogColorHex) },
        uFogDensity: { value: fogDensity },
        uDeepColor: { value: new THREE.Color(0x050e20) },
        uShallowColor: { value: new THREE.Color(0x0b203e) },
        uSkyReflect: { value: new THREE.Color(0x162f59) },
        uGlintColor: { value: new THREE.Color(0xb7d6ff) },
        uWarmBounceScale: { value: 1.0 },
      },
      side: THREE.FrontSide,
    });

    this.mesh = new THREE.Mesh(this.geometry, this.material);
    this.mesh.position.set(0, -0.35, -2960);
    this.mesh.receiveShadow = false;
  }

  public applyEnvironment(preset: EnvironmentPreset, fogDensityOverride?: number): void {
    const u = this.material.uniforms;
    (u.uMoonDir.value as THREE.Vector3)
      .set(preset.sunDirection[0], preset.sunDirection[1], preset.sunDirection[2])
      .normalize();
    (u.uFogColor.value as THREE.Color).setHex(preset.fogColorHex);
    u.uFogDensity.value = fogDensityOverride ?? preset.baseFogDensity;
    (u.uDeepColor.value as THREE.Color).setHex(preset.waterDeepHex);
    (u.uShallowColor.value as THREE.Color).setHex(preset.waterShallowHex);
    (u.uSkyReflect.value as THREE.Color).setHex(preset.waterSkyReflectHex);
    (u.uGlintColor.value as THREE.Color).setHex(preset.waterSunGlintHex);
    u.uWarmBounceScale.value = preset.waterWarmBounceScale;
  }

  public setFog(density: number, colorHex?: number): void {
    this.material.uniforms.uFogDensity.value = density;
    if (colorHex !== undefined) {
      (this.material.uniforms.uFogColor.value as THREE.Color).setHex(colorHex);
    }
  }

  public update(elapsedSec: number): void {
    this.material.uniforms.uTime.value = elapsedSec;
  }

  public dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
  }
}
