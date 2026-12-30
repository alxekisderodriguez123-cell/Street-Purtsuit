import * as THREE from 'three';
import type { EnvironmentPreset } from '../environment/EnvironmentPresets';

const SKY_VERTEX_SHADER = /* glsl */ `
  varying vec3 vWorldDir;
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldDir = normalize(position);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const SKY_FRAGMENT_SHADER = /* glsl */ `
  uniform float uTime;
  uniform vec3 uMoonDir;
  uniform vec3 uZenithColor;
  uniform vec3 uMidColor;
  uniform vec3 uHorizonColor;
  uniform vec3 uSubHorizonColor;
  uniform vec3 uSunColor;
  uniform vec3 uSunDiscColor;
  uniform float uSunHaloStrength;
  uniform float uSunDiscThreshold;
  uniform float uCityGlowStrength;
  uniform vec3 uCloudBelly;
  uniform vec3 uCloudMid;
  uniform vec3 uCloudRim;
  varying vec3 vWorldDir;

  float hash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
  }

  float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    float a = hash(i);
    float b = hash(i + vec2(1.0, 0.0));
    float c = hash(i + vec2(0.0, 1.0));
    float d = hash(i + vec2(1.0, 1.0));
    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
  }

  float fbm(vec2 p) {
    float v = 0.0;
    float a = 0.5;
    mat2 rot = mat2(0.8, 0.6, -0.6, 0.8);
    for (int i = 0; i < 4; i++) {
      v += a * noise(p);
      p = rot * p * 2.03 + vec2(13.1, 7.7);
      a *= 0.5;
    }
    return v;
  }

  void main() {
    vec3 dir = normalize(vWorldDir);
    float elev = clamp(dir.y, 0.0, 1.0);

    vec3 col = mix(uHorizonColor, uMidColor, smoothstep(0.0, 0.28, elev));
    col = mix(col, uZenithColor, smoothstep(0.20, 0.82, elev));

    // Subtle distant city light-pollution band (active during night/sunset)
    if (uCityGlowStrength > 0.01) {
      float cityGlow = exp(-elev * 15.0);
      float azWave = 0.5 + 0.5 * sin(atan(dir.x, dir.z) * 2.4 + 0.9);
      col += mix(vec3(0.024, 0.055, 0.095), vec3(0.055, 0.040, 0.028), azWave * 0.45) * cityGlow * uCityGlowStrength;
    }

    // Moon / Sun celestial body + atmospheric halo
    vec3 sunDir = normalize(uMoonDir);
    float sunCos = max(0.0, dot(dir, sunDir));
    float haloWide = pow(sunCos, 9.0) * uSunHaloStrength * 0.65;
    float haloTight = pow(sunCos, 120.0) * uSunHaloStrength * 1.15;
    float disc = smoothstep(uSunDiscThreshold, uSunDiscThreshold + 0.00055, sunCos);

    float surfaceDetail = 0.88 + 0.12 * noise(dir.xy * 115.0 + dir.z * 75.0);
    col += uSunColor * haloWide;
    col += mix(uSunColor, uSunDiscColor, 0.6) * haloTight;
    col = mix(col, uSunDiscColor * surfaceDetail * 1.12, disc);

    // Volumetric multi-layer clouds adapting to time of day
    if (dir.y > 0.015) {
      vec2 cloudUv = dir.xz / (dir.y + 0.22) * 1.35;
      vec2 driftA = vec2(uTime * 0.007, uTime * 0.0028);
      vec2 driftB = vec2(-uTime * 0.010, uTime * 0.0042);

      vec2 lightStep = normalize(sunDir.xz + vec2(0.001)) * 0.14;
      float cBase = fbm(cloudUv * 0.85 + driftA);
      float cLit = fbm((cloudUv + lightStep) * 0.85 + driftA);
      float cDetail = fbm(cloudUv * 1.95 + driftB);

      float densityLow = smoothstep(0.45, 0.82, cBase * 0.74 + cDetail * 0.34);
      float densityHigh = smoothstep(0.52, 0.85, cDetail * 0.68 + cBase * 0.32) * 0.48;
      float horizonFade = smoothstep(0.015, 0.22, dir.y);

      float dLow = densityLow * horizonFade * 0.85;
      float dHigh = densityHigh * horizonFade;

      float sunFacing = clamp((cBase - cLit) * 3.4 + 0.42, 0.0, 1.0);
      float silverLining = pow(sunCos, 5.0) * (1.0 - smoothstep(0.42, 0.82, cBase));

      vec3 highCol = mix(uCloudBelly, uCloudRim, sunFacing * 0.55 + silverLining * 0.5);
      col = mix(col, highCol, dHigh);

      vec3 lowCol = mix(uCloudBelly, uCloudMid, sunFacing * 0.78);
      lowCol = mix(lowCol, uCloudRim, clamp(silverLining * 0.85 + sunFacing * pow(sunCos, 3.0) * 0.35, 0.0, 1.0));
      col = mix(col, lowCol, dLow);
    }

    float below = smoothstep(0.01, -0.08, dir.y);
    col = mix(col, uSubHorizonColor, below);

    gl_FragColor = vec4(col, 1.0);
  }
`;

const STAR_VERTEX_SHADER = /* glsl */ `
  attribute float aSize;
  attribute float aAlpha;
  attribute vec3 aColor;
  varying float vAlpha;
  varying vec3 vColor;
  uniform float uTime;
  uniform float uPixelRatio;
  uniform float uStarOpacity;

  void main() {
    float twinkle = 0.78 + 0.22 * sin(uTime * 1.15 + aSize * 37.0 + position.x * 0.13);
    vAlpha = aAlpha * twinkle * uStarOpacity;
    vColor = aColor;
    vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
    gl_PointSize = aSize * uPixelRatio;
    gl_Position = projectionMatrix * mvPos;
  }
`;

const STAR_FRAGMENT_SHADER = /* glsl */ `
  varying float vAlpha;
  varying vec3 vColor;

  void main() {
    if (vAlpha <= 0.005) discard;
    vec2 c = gl_PointCoord - vec2(0.5);
    float d = length(c);
    if (d > 0.5) discard;
    float falloff = smoothstep(0.5, 0.04, d);
    gl_FragColor = vec4(vColor, falloff * falloff * vAlpha);
  }
`;

function mulberry32(seedInit: number): () => number {
  let a = seedInit >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export class NightSkyDome {
  public readonly mesh: THREE.Group;
  private readonly sphereMesh: THREE.Mesh;
  private readonly starsPoints: THREE.Points;
  private readonly skyMaterial: THREE.ShaderMaterial;
  private readonly starMaterial: THREE.ShaderMaterial;
  public readonly moonDirection = new THREE.Vector3(-0.34, 0.34, -0.88).normalize();

  constructor() {
    this.mesh = new THREE.Group();

    const geo = new THREE.SphereGeometry(560, 32, 20);
    this.skyMaterial = new THREE.ShaderMaterial({
      vertexShader: SKY_VERTEX_SHADER,
      fragmentShader: SKY_FRAGMENT_SHADER,
      uniforms: {
        uTime: { value: 0 },
        uMoonDir: { value: this.moonDirection.clone() },
        uZenithColor: { value: new THREE.Color(0x030816) },
        uMidColor: { value: new THREE.Color(0x091632) },
        uHorizonColor: { value: new THREE.Color(0x162d52) },
        uSubHorizonColor: { value: new THREE.Color(0x0a1324) },
        uSunColor: { value: new THREE.Color(0x7ea6de) },
        uSunDiscColor: { value: new THREE.Color(0xe3ecf9) },
        uSunHaloStrength: { value: 0.28 },
        uSunDiscThreshold: { value: 0.9986 },
        uCityGlowStrength: { value: 0.72 },
        uCloudBelly: { value: new THREE.Color(0x070d1c) },
        uCloudMid: { value: new THREE.Color(0x1f3152) },
        uCloudRim: { value: new THREE.Color(0x5c7ea8) },
      },
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
    });
    this.sphereMesh = new THREE.Mesh(geo, this.skyMaterial);
    this.sphereMesh.frustumCulled = false;
    this.sphereMesh.renderOrder = -11;
    this.mesh.add(this.sphereMesh);

    const starCount = 520;
    const rng = mulberry32(0x57a9f31d);
    const positions = new Float32Array(starCount * 3);
    const sizes = new Float32Array(starCount);
    const alphas = new Float32Array(starCount);
    const colors = new Float32Array(starCount * 3);
    const radius = 530;

    for (let i = 0; i < starCount; i++) {
      const u = rng();
      const phi = rng() * Math.PI * 2;
      const sinY = 0.08 + Math.pow(u, 0.85) * 0.91;
      const cosElev = Math.sqrt(Math.max(0, 1 - sinY * sinY));
      positions[i * 3 + 0] = Math.cos(phi) * cosElev * radius;
      positions[i * 3 + 1] = sinY * radius;
      positions[i * 3 + 2] = Math.sin(phi) * cosElev * radius;

      const bRoll = rng();
      const isHero = bRoll > 0.94;
      sizes[i] = isHero ? 2.6 + rng() * 1.4 : 1.0 + Math.pow(rng(), 2.2) * 1.6;
      alphas[i] =
        (isHero ? 0.82 + rng() * 0.18 : 0.18 + Math.pow(rng(), 1.6) * 0.56) *
        Math.min(1, (sinY - 0.06) * 4.0);

      const tempRoll = rng();
      if (tempRoll < 0.35) {
        colors[i * 3 + 0] = 0.78;
        colors[i * 3 + 1] = 0.87;
        colors[i * 3 + 2] = 1.0;
      } else if (tempRoll < 0.82) {
        colors[i * 3 + 0] = 0.95;
        colors[i * 3 + 1] = 0.96;
        colors[i * 3 + 2] = 1.0;
      } else {
        colors[i * 3 + 0] = 1.0;
        colors[i * 3 + 1] = 0.91;
        colors[i * 3 + 2] = 0.76;
      }
    }

    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    starGeo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
    starGeo.setAttribute('aAlpha', new THREE.BufferAttribute(alphas, 1));
    starGeo.setAttribute('aColor', new THREE.BufferAttribute(colors, 3));

    this.starMaterial = new THREE.ShaderMaterial({
      vertexShader: STAR_VERTEX_SHADER,
      fragmentShader: STAR_FRAGMENT_SHADER,
      uniforms: {
        uTime: { value: 0 },
        uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 2) },
        uStarOpacity: { value: 1.0 },
      },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      fog: false,
    });
    this.starsPoints = new THREE.Points(starGeo, this.starMaterial);
    this.starsPoints.frustumCulled = false;
    this.starsPoints.renderOrder = -10;
    this.mesh.add(this.starsPoints);
  }

  public applyEnvironment(preset: EnvironmentPreset): void {
    this.moonDirection.set(
      preset.sunDirection[0],
      preset.sunDirection[1],
      preset.sunDirection[2]
    ).normalize();
    const u = this.skyMaterial.uniforms;
    (u.uMoonDir.value as THREE.Vector3).copy(this.moonDirection);
    (u.uZenithColor.value as THREE.Color).setHex(preset.skyZenithHex);
    (u.uMidColor.value as THREE.Color).setHex(preset.skyMidHex);
    (u.uHorizonColor.value as THREE.Color).setHex(preset.skyHorizonHex);
    (u.uSubHorizonColor.value as THREE.Color).setHex(preset.skySubHorizonHex);
    (u.uSunColor.value as THREE.Color).setHex(preset.sunColorHex);
    (u.uSunDiscColor.value as THREE.Color).setHex(preset.sunDiscHex);
    u.uSunHaloStrength.value = preset.sunHaloStrength;
    u.uSunDiscThreshold.value = preset.sunDiscThreshold;
    u.uCityGlowStrength.value = preset.cityGlowStrength;
    (u.uCloudBelly.value as THREE.Color).setHex(preset.cloudBellyHex);
    (u.uCloudMid.value as THREE.Color).setHex(preset.cloudMidHex);
    (u.uCloudRim.value as THREE.Color).setHex(preset.cloudRimHex);

    this.starMaterial.uniforms.uStarOpacity.value = preset.starOpacity;
    this.starsPoints.visible = preset.starOpacity > 0.01;
  }

  public update(elapsedSec: number, cameraPos: THREE.Vector3): void {
    this.skyMaterial.uniforms.uTime.value = elapsedSec;
    this.starMaterial.uniforms.uTime.value = elapsedSec;
    this.mesh.position.copy(cameraPos);
  }

  public dispose(): void {
    this.sphereMesh.geometry.dispose();
    this.skyMaterial.dispose();
    this.starsPoints.geometry.dispose();
    this.starMaterial.dispose();
  }
}

/**
 * Generates a vibrant New York-style midnight PMREM environment map.
 */
export function createNightCityEnvironment(renderer: THREE.WebGLRenderer): THREE.WebGLRenderTarget {
  const envScene = new THREE.Scene();
  envScene.background = new THREE.Color(0x09111f);

  const skyGeo = new THREE.SphereGeometry(40, 16, 12);
  const skyMat = new THREE.MeshBasicMaterial({ color: 0x0e1c36, side: THREE.BackSide });
  envScene.add(new THREE.Mesh(skyGeo, skyMat));

  const moonMesh = new THREE.Mesh(
    new THREE.SphereGeometry(2.0, 12, 12),
    new THREE.MeshBasicMaterial({ color: 0xcbdcf5 }) // softened to prevent glaring building specular peaks
  );
  moonMesh.position.set(-13.6, 13.6, -35.2);
  envScene.add(moonMesh);

  const addPanel = (
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    colorHex: number,
    intensity = 1
  ) => {
    const c = new THREE.Color(colorHex).multiplyScalar(intensity);
    const mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(w, h),
      new THREE.MeshBasicMaterial({ color: c, side: THREE.DoubleSide })
    );
    mesh.position.set(x, y, z);
    mesh.lookAt(0, y * 0.4, 0);
    envScene.add(mesh);
  };

  for (let i = -3; i <= 3; i++) {
    addPanel(-10, 9.5, i * 10, 2.2, 0.8, 0xe8f1fc, 1.5);
    addPanel(10, 9.5, i * 10, 2.2, 0.8, 0xe8f1fc, 1.45);
    addPanel(-14, 5.2, i * 10 + 4, 2.0, 1.6, 0xffba66, 1.55);
    addPanel(14, 5.2, i * 10 + 4, 2.0, 1.6, 0xffb355, 1.45);
  }

  addPanel(-24, 9, -20, 12, 18, 0xfde68a, 0.85);
  addPanel(24, 9, -20, 12, 18, 0xdbeafe, 0.82);
  addPanel(-22, 4, 6, 10, 7, 0xffcf90, 1.0);
  addPanel(22, 4, 6, 10, 7, 0xf8e6c8, 0.95);
  addPanel(-24, 11, 14, 10, 16, 0xcbdcf5, 0.72);
  addPanel(24, 11, 14, 10, 16, 0xf6c98e, 0.72);
  addPanel(-20, 6.5, -6, 4.5, 2.5, 0xfb7185, 0.95);
  addPanel(20, 6.5, -8, 4.5, 2.5, 0x38bdf8, 0.92);
  addPanel(0, 16, -2, 5.5, 22, 0x9dbbe0, 0.78);

  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();
  const target = pmrem.fromScene(envScene, 0.05);

  envScene.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      obj.geometry.dispose();
      if (Array.isArray(obj.material)) obj.material.forEach((m) => m.dispose());
      else obj.material.dispose();
    }
  });
  pmrem.dispose();

  return target;
}
