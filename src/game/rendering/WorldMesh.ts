import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { EnvironmentPreset } from '../environment/EnvironmentPresets';
import type { TrackLayout } from '../world/TrackLayout';
import type { ProceduralTextureSet } from './ProceduralTextures';
import { WaterfrontWater } from './WaterfrontWater';

export interface StreetLampEntry {
  pos: THREE.Vector3;
  isWarm: boolean;
}

function makeFacadeBoxGeo(repeatX: number, repeatY: number): THREE.BoxGeometry {
  const geo = new THREE.BoxGeometry(1, 1, 1);
  const uv = geo.attributes.uv as THREE.BufferAttribute;
  for (let face = 0; face < 6; face++) {
    const start = face * 4;
    if (face === 2 || face === 3) {
      for (let i = 0; i < 4; i++) uv.setXY(start + i, 0.01, 0.01);
    } else {
      for (let i = 0; i < 4; i++) {
        uv.setXY(start + i, uv.getX(start + i) * repeatX, uv.getY(start + i) * repeatY);
      }
    }
  }
  uv.needsUpdate = true;
  return geo;
}

/**
 * Generates a single merged palm frond crown (9 curved drooping fronds)
 * so hundreds of detailed palm trees draw in ONE GPU instanced draw call.
 */
function buildPalmCrownGeometry(): THREE.BufferGeometry {
  const fronds: THREE.BufferGeometry[] = [];
  const count = 9;
  for (let i = 0; i < count; i++) {
    const angle = (i / count) * Math.PI * 2 + (i % 2) * 0.14;
    const droop = i % 3 === 0 ? 1.55 : i % 3 === 1 ? 1.15 : 0.72;
    const len = 3.2 + (i % 3) * 0.45;

    const segs = 6;
    const positions: number[] = [];
    const indices: number[] = [];
    for (let s = 0; s <= segs; s++) {
      const t = s / segs;
      const dist = t * len;
      const y = Math.sin(t * Math.PI * 0.65) * 0.75 - Math.pow(t, 2.05) * droop;
      const halfW = Math.sin(Math.pow(t, 0.7) * Math.PI) * 0.62 * (1 - t * 0.25);

      const dirX = Math.cos(angle);
      const dirZ = Math.sin(angle);
      const perpX = -dirZ;
      const perpZ = dirX;

      positions.push(
        dirX * dist - perpX * halfW,
        y - 0.12 * t,
        dirZ * dist - perpZ * halfW,
        dirX * dist,
        y + 0.08 * (1 - t),
        dirZ * dist,
        dirX * dist + perpX * halfW,
        y - 0.12 * t,
        dirZ * dist + perpZ * halfW
      );

      if (s < segs) {
        const b = s * 3;
        indices.push(
          b, b + 3, b + 1, b + 1, b + 3, b + 4,
          b + 1, b + 4, b + 2, b + 2, b + 4, b + 5
        );
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    g.setIndex(indices);
    g.computeVertexNormals();
    fronds.push(g);
  }
  const merged = mergeGeometries(fronds, false);
  fronds.forEach((f) => f.dispose());
  return merged;
}

/**
 * Gently curved tapered palm trunk.
 */
function buildPalmTrunkGeometry(): THREE.BufferGeometry {
  const curve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3(0.28, 0.34, 0.12),
    new THREE.Vector3(0.48, 0.70, 0.05),
    new THREE.Vector3(0.32, 1.0, -0.05),
  ]);
  const geo = new THREE.TubeGeometry(curve, 10, 0.22, 6, false);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i);
    const taper = THREE.MathUtils.lerp(1.18, 0.56, THREE.MathUtils.clamp(y, 0, 1));
    const center = curve.getPoint(THREE.MathUtils.clamp(y, 0, 1));
    pos.setX(i, center.x + (pos.getX(i) - center.x) * taper);
    pos.setZ(i, center.z + (pos.getZ(i) - center.z) * taper);
  }
  geo.computeVertexNormals();
  return geo;
}

/**
 * Asymmetric 3-lobe broadleaf urban tree canopy merged into one BufferGeometry.
 */
function buildTreeCanopyGeometry(): THREE.BufferGeometry {
  const a = new THREE.IcosahedronGeometry(1.8, 1);
  a.translate(0, 0.5, 0);
  const b = new THREE.IcosahedronGeometry(1.35, 1);
  b.translate(1.05, 0.1, 0.45);
  const c = new THREE.IcosahedronGeometry(1.25, 1);
  c.translate(-0.95, 0.2, -0.35);
  const merged = mergeGeometries([a, b, c], false);
  a.dispose();
  b.dispose();
  c.dispose();
  return merged;
}

export class WorldMesh {
  public readonly group = new THREE.Group();
  public readonly lampEntries: StreetLampEntry[] = [];

  private readonly roadMat: THREE.MeshStandardMaterial;
  private readonly lampPoolCoolMat: THREE.MeshBasicMaterial;
  private readonly lampPoolWarmMat: THREE.MeshBasicMaterial;
  private lampHeadCoolMat: THREE.MeshBasicMaterial | null = null;
  private lampHeadWarmMat: THREE.MeshBasicMaterial | null = null;
  private readonly waterfrontWater: WaterfrontWater;
  private readonly buildingMats: THREE.MeshStandardMaterial[] = [];
  private readonly buildingBaseEmissive: number[] = [];
  private readonly buildingBaseClearcoatRough: number[] = [];
  private distantTowersMesh: THREE.InstancedMesh | null = null;
  private maxDistantTowers = 0;

  private readonly vegetationMeshes: Array<{ mesh: THREE.InstancedMesh; maxCount: number }> = [];
  private readonly disposables: Array<THREE.BufferGeometry | THREE.Material> = [];
  private readonly track: TrackLayout;
  private readonly textures: ProceduralTextureSet;
  private pendingSkylineRatio = 1.0;
  private pendingVegetationRatio = 1.0;
  private coreCompleted = false;
  private coreSubStage = 0;
  private nextBuildStage = 0;
  public readonly totalBuildStages = 9;
  private lastEnvPreset: { preset: EnvironmentPreset; wetStrength: number; fogDensity?: number } | null = null;
  private readonly barrierMat: THREE.MeshStandardMaterial;

  constructor(
    track: TrackLayout,
    textures: ProceduralTextureSet,
    moonDirection: THREE.Vector3 = new THREE.Vector3(-0.34, 0.34, -0.88).normalize(),
    staged = false
  ) {
    this.track = track;
    this.textures = textures;
    // Core Part A: mainland ground planes, seawalls, WaterfrontWater, wet asphalt road & lamp pool materials
    const groundMat = new THREE.MeshStandardMaterial({
      map: textures.groundMap,
      roughness: 0.94,
      metalness: 0.06,
    });
    const southGroundGeo = new THREE.PlaneGeometry(9000, 4010);
    southGroundGeo.rotateX(-Math.PI * 0.5);
    const southGround = new THREE.Mesh(southGroundGeo, groundMat);
    southGround.position.set(0, -0.02, -405);
    southGround.receiveShadow = true;

    const northGroundGeo = new THREE.PlaneGeometry(9000, 3980);
    northGroundGeo.rotateX(-Math.PI * 0.5);
    const northGround = new THREE.Mesh(northGroundGeo, groundMat);
    northGround.position.set(0, -0.02, -5410);
    northGround.receiveShadow = true;
    this.group.add(southGround, northGround);
    this.disposables.push(southGroundGeo, northGroundGeo, groundMat);

    const seawallGeo = new THREE.BoxGeometry(3600, 3.2, 6.0);
    const seawallMat = new THREE.MeshStandardMaterial({
      map: textures.barrierMap,
      color: 0x3b4452,
      roughness: 0.80,
      metalness: 0.14,
    });
    const southWall = new THREE.Mesh(seawallGeo, seawallMat);
    southWall.position.set(0, -1.35, -2410);
    const northWall = new THREE.Mesh(seawallGeo, seawallMat);
    northWall.position.set(0, -1.35, -3420);
    this.group.add(southWall, northWall);
    this.disposables.push(seawallGeo, seawallMat);

    this.waterfrontWater = new WaterfrontWater(moonDirection, 0x0a1324, 0.0021);
    this.group.add(this.waterfrontWater.mesh);

    const roadGeo = this.buildRoadRibbon(track);
    this.roadMat = new THREE.MeshStandardMaterial({
      map: textures.roadMap,
      roughnessMap: textures.roadRoughnessMap,
      normalMap: textures.roadNormalMap,
      normalScale: new THREE.Vector2(0.45, 0.45),
      roughness: 1.0,
      metalness: 0.03,
      envMapIntensity: 0.38,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    const road = new THREE.Mesh(roadGeo, this.roadMat);
    road.receiveShadow = true;
    this.group.add(road);
    this.disposables.push(roadGeo, this.roadMat);

    this.barrierMat = new THREE.MeshStandardMaterial({
      map: textures.barrierMap,
      roughness: 0.72,
      metalness: 0.16,
      envMapIntensity: 0.55,
    });
    this.disposables.push(this.barrierMat);

    this.lampPoolCoolMat = new THREE.MeshBasicMaterial({
      map: textures.lampPoolMap,
      color: 0xe8f1fc,
      transparent: true,
      opacity: 0.19,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -1,
    });
    this.lampPoolWarmMat = new THREE.MeshBasicMaterial({
      map: textures.lampPoolMap,
      color: 0xffbe68,
      transparent: true,
      opacity: 0.22,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -1,
    });
    this.disposables.push(this.lampPoolCoolMat, this.lampPoolWarmMat);

    if (!staged) {
      this.finishCoreStage();
      while (this.nextBuildStage < this.totalBuildStages) {
        this.advanceBuildStage();
      }
    }
  }

  public isCoreComplete(): boolean {
    return this.coreCompleted;
  }

  /**
   * Advances core roadside geometry across 2 budgeted steps:
   * - Step 0: sidewalks + Jersey barriers
   * - Step 1: safety rails + end walls + gantries + hazard blocks
   */
  public advanceCoreStage(): boolean {
    if (this.coreCompleted) return true;
    const track = this.track;
    const textures = this.textures;

    if (this.coreSubStage === 0) {
      this.coreSubStage = 1;
      const sidewalkMat = new THREE.MeshStandardMaterial({
        map: textures.sidewalkMap,
        roughness: 0.84,
        metalness: 0.08,
      });
      const leftSidewalkGeo = this.buildSidewalkRibbon(track, -1);
      const rightSidewalkGeo = this.buildSidewalkRibbon(track, 1);
      const leftSidewalk = new THREE.Mesh(leftSidewalkGeo, sidewalkMat);
      const rightSidewalk = new THREE.Mesh(rightSidewalkGeo, sidewalkMat);
      leftSidewalk.receiveShadow = true;
      rightSidewalk.receiveShadow = true;
      this.group.add(leftSidewalk, rightSidewalk);
      this.disposables.push(leftSidewalkGeo, rightSidewalkGeo, sidewalkMat);

      const leftBarrierGeo = this.buildBarrierRibbon(track, -1);
      const rightBarrierGeo = this.buildBarrierRibbon(track, 1);
      const leftBarrier = new THREE.Mesh(leftBarrierGeo, this.barrierMat);
      const rightBarrier = new THREE.Mesh(rightBarrierGeo, this.barrierMat);
      leftBarrier.receiveShadow = true;
      rightBarrier.receiveShadow = true;
      this.group.add(leftBarrier, rightBarrier);
      this.disposables.push(leftBarrierGeo, rightBarrierGeo);
      return false;
    }

    const railMat = new THREE.MeshStandardMaterial({
      color: 0x5b6778,
      roughness: 0.34,
      metalness: 0.82,
      envMapIntensity: 0.85,
    });
    const leftRailGeo = this.buildRailRibbon(track, -1);
    const rightRailGeo = this.buildRailRibbon(track, 1);
    this.group.add(new THREE.Mesh(leftRailGeo, railMat), new THREE.Mesh(rightRailGeo, railMat));
    this.disposables.push(leftRailGeo, rightRailGeo, railMat);

    const endGeo = new THREE.BoxGeometry(34, 1.35, 1.2);
    const first = track.points[0];
    const startWall = new THREE.Mesh(endGeo, this.barrierMat);
    startWall.position.set(first.x, first.y + 0.675, first.z);
    startWall.rotation.y = Math.atan2(-first.tx, -first.tz);
    const last = track.points[track.points.length - 1];
    const endWall = new THREE.Mesh(endGeo, this.barrierMat);
    endWall.position.set(last.x, last.y + 0.675, last.z);
    endWall.rotation.y = Math.atan2(-last.tx, -last.tz);
    this.group.add(startWall, endWall);
    this.disposables.push(endGeo);

    this.buildGantry(track.startPose, 28.5, textures.startBannerMap, 0x38bdf8);
    this.buildGantry(track.finishPose, 28.5, textures.finishBannerMap, 0xf59e0b);
    this.buildObstacles(track, textures);

    this.coreSubStage = 2;
    this.coreCompleted = true;
    return true;
  }

  /**
   * Completes all remaining core roadside steps synchronously.
   */
  public finishCoreStage(): void {
    while (!this.coreCompleted) {
      this.advanceCoreStage();
    }
  }

  public isBuildComplete(): boolean {
    return this.coreCompleted && this.nextBuildStage >= this.totalBuildStages;
  }

  /**
   * Builds one progressive urban district batch per frame so world entry & preview remain responsive.
   */
  public advanceBuildStage(): boolean {
    if (!this.coreCompleted) {
      this.advanceCoreStage();
      return false;
    }
    if (this.nextBuildStage >= this.totalBuildStages) return true;
    const stage = this.nextBuildStage;
    this.nextBuildStage += 1;
    const track = this.track;
    const textures = this.textures;

    if (stage === 0) {
      this.buildViaductSupports(track);
    } else if (stage === 1) {
      this.buildHarborTunnel(track, textures);
    } else if (stage === 2) {
      this.buildGrassVerges(track, textures);
      this.buildCornerChevrons(track, textures);
    } else if (stage === 3) {
      const distantResult = this.buildDistantSkyline(track, textures);
      this.distantTowersMesh = distantResult.mesh;
      this.maxDistantTowers = distantResult.count;
      this.setSkylineDensity(this.pendingSkylineRatio);
    } else if (stage === 4) {
      this.buildModularBuildings(track, textures);
    } else if (stage === 5) {
      this.buildCommercialDistrict(track, textures);
    } else if (stage === 6) {
      this.buildGasStations(track);
      this.buildOverpassBridge(track, Math.floor(track.points.length * 0.08));
      this.buildOverpassBridge(track, Math.floor(track.points.length * 0.36));
      this.buildOverpassBridge(track, Math.floor(track.points.length * 0.88));
    } else if (stage === 7) {
      this.buildBillboards(track, textures);
      this.buildTrafficSignals(track);
    } else if (stage === 8) {
      this.buildVegetation(track);
      this.setVegetationDensity(this.pendingVegetationRatio);
      this.buildStreetFurniture(track, textures);
      this.buildStreetLamps(track);
    }

    if (this.lastEnvPreset) {
      this.applyEnvironment(
        this.lastEnvPreset.preset,
        this.lastEnvPreset.wetStrength,
        this.lastEnvPreset.fogDensity
      );
    }
    return this.nextBuildStage >= this.totalBuildStages;
  }

  public update(elapsedSec: number): void {
    this.waterfrontWater.update(elapsedSec);
  }

  public setWaterFog(density: number, colorHex?: number): void {
    this.waterfrontWater.setFog(density, colorHex);
  }

  public setWetReflectionStrength(strength: number): void {
    this.roadMat.envMapIntensity = 0.42 * (0.7 + 0.3 * strength);
    this.lampPoolCoolMat.opacity = THREE.MathUtils.clamp(0.10 + strength * 0.06, 0.10, 0.18);
    this.lampPoolWarmMat.opacity = THREE.MathUtils.clamp(0.12 + strength * 0.07, 0.12, 0.21);
    this.buildingMats.forEach((m) => {
      m.envMapIntensity = 0.54 * strength;
    });
  }

  public applyEnvironment(preset: EnvironmentPreset, wetStrength: number, fogDensity?: number): void {
    this.lastEnvPreset = { preset, wetStrength, fogDensity };
    this.waterfrontWater.applyEnvironment(preset, fogDensity);

    this.roadMat.envMapIntensity = 0.42 * (0.7 + 0.3 * wetStrength) * preset.roadEnvIntensityScale;
    this.roadMat.metalness = preset.roadMetalness;

    const poolActive = preset.streetLightsActive && preset.lampPoolOpacityScale > 0.02;
    this.lampPoolCoolMat.opacity = poolActive
      ? THREE.MathUtils.clamp((0.10 + wetStrength * 0.06) * preset.lampPoolOpacityScale, 0, 0.18)
      : 0;
    this.lampPoolWarmMat.opacity = poolActive
      ? THREE.MathUtils.clamp((0.12 + wetStrength * 0.07) * preset.lampPoolOpacityScale, 0, 0.21)
      : 0;
    this.lampPoolCoolMat.visible = poolActive;
    this.lampPoolWarmMat.visible = poolActive;

    if (this.lampHeadCoolMat) {
      this.lampHeadCoolMat.color.setHex(preset.streetLightsActive ? 0xf1f6fd : 0x64748b);
    }
    if (this.lampHeadWarmMat) {
      this.lampHeadWarmMat.color.setHex(preset.streetLightsActive ? 0xffc675 : 0x737d8c);
    }

    this.buildingMats.forEach((m, i) => {
      const baseEm = this.buildingBaseEmissive[i] ?? 1.0;
      m.emissiveIntensity = baseEm * preset.buildingEmissiveScale;
      m.envMapIntensity = preset.buildingEnvIntensity * Math.max(0.65, wetStrength);
      if ('clearcoatRoughness' in m) {
        const pm = m as THREE.MeshPhysicalMaterial;
        const baseCR = this.buildingBaseClearcoatRough[i] ?? 0.18;
        pm.clearcoatRoughness = THREE.MathUtils.clamp(baseCR + preset.buildingRoughnessShift, 0.10, 0.58);
      }
    });
  }

  public setSkylineDensity(ratio: number): void {
    this.pendingSkylineRatio = ratio;
    if (!this.distantTowersMesh) return;
    this.distantTowersMesh.count = Math.max(
      18,
      Math.floor(this.maxDistantTowers * THREE.MathUtils.clamp(ratio, 0.4, 1.0))
    );
  }

  public setVegetationDensity(ratio: number): void {
    this.pendingVegetationRatio = ratio;
    const clamped = THREE.MathUtils.clamp(ratio, 0.4, 1.0);
    this.vegetationMeshes.forEach(({ mesh, maxCount }) => {
      mesh.count = Math.max(1, Math.floor(maxCount * clamped));
    });
  }

  private buildRoadRibbon(track: TrackLayout): THREE.BufferGeometry {
    const pts = track.points;
    const positions: number[] = [];
    const normals: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];

    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      const hw = track.getBarrierHalfWidth(p);
      const ry = p.y + 0.025;
      positions.push(
        p.x - p.nx * hw, ry, p.z - p.nz * hw,
        p.x + p.nx * hw, ry, p.z + p.nz * hw
      );
      normals.push(0, 1, 0, 0, 1, 0);
      const vCoord = p.dist / 16.0;
      uvs.push(0, vCoord, 1, vCoord);

      if (i < pts.length - 1) {
        const b = i * 2;
        indices.push(b, b + 1, b + 2, b + 1, b + 3, b + 2);
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    return geo;
  }

  private buildViaductSupports(track: TrackLayout): void {
    const pts = track.points;
    const concreteMat = new THREE.MeshStandardMaterial({
      color: 0x242e3d,
      roughness: 0.86,
      metalness: 0.14,
    });
    const pierGeo = new THREE.BoxGeometry(2.6, 1, 3.2);
    const pierList: Array<{ x: number; z: number; h: number; yaw: number }> = [];

    for (let i = 2; i < pts.length - 2; i += 6) {
      const p = pts[i];
      if (p.y > 1.2) {
        const yaw = Math.atan2(-p.tx, -p.tz);
        const offset = p.halfWidth * 0.62;
        pierList.push(
          { x: p.x - p.nx * offset, z: p.z - p.nz * offset, h: p.y + 0.1, yaw },
          { x: p.x + p.nx * offset, z: p.z + p.nz * offset, h: p.y + 0.1, yaw }
        );
      }
    }

    // Thick underside girder ribbon along elevated segments
    const positions: number[] = [];
    const indices: number[] = [];
    let vertBase = 0;
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      if (a.y < 0.8 && b.y < 0.8) continue;
      const hw = track.getBarrierHalfWidth(a) + 0.6;
      const hwb = track.getBarrierHalfWidth(b) + 0.6;
      const depth = 1.6;

      positions.push(
        a.x - a.nx * hw, a.y - depth, a.z - a.nz * hw,
        a.x + a.nx * hw, a.y - depth, a.z + a.nz * hw,
        a.x - a.nx * hw, a.y, a.z - a.nz * hw,
        a.x + a.nx * hw, a.y, a.z + a.nz * hw,
        b.x - b.nx * hwb, b.y - depth, b.z - b.nz * hwb,
        b.x + b.nx * hwb, b.y - depth, b.z + b.nz * hwb,
        b.x - b.nx * hwb, b.y, b.z - b.nz * hwb,
        b.x + b.nx * hwb, b.y, b.z + b.nz * hwb
      );
      indices.push(
        vertBase + 0, vertBase + 4, vertBase + 1, vertBase + 1, vertBase + 4, vertBase + 5, // bottom
        vertBase + 0, vertBase + 2, vertBase + 4, vertBase + 2, vertBase + 6, vertBase + 4, // left
        vertBase + 1, vertBase + 5, vertBase + 3, vertBase + 3, vertBase + 5, vertBase + 7  // right
      );
      vertBase += 8;
    }

    if (positions.length > 0) {
      const slabGeo = new THREE.BufferGeometry();
      slabGeo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      slabGeo.setIndex(indices);
      slabGeo.computeVertexNormals();
      this.group.add(new THREE.Mesh(slabGeo, concreteMat));
      this.disposables.push(slabGeo);
    }

    if (pierList.length > 0) {
      const piers = new THREE.InstancedMesh(pierGeo, concreteMat, pierList.length);
      const dummy = new THREE.Object3D();
      pierList.forEach((pr, i) => {
        dummy.position.set(pr.x, pr.h * 0.5 - 0.1, pr.z);
        dummy.rotation.set(0, pr.yaw, 0);
        dummy.scale.set(1, pr.h, 1);
        dummy.updateMatrix();
        piers.setMatrixAt(i, dummy.matrix);
      });
      piers.instanceMatrix.needsUpdate = true;
      piers.computeBoundingSphere();
      this.group.add(piers);
    }

    this.disposables.push(concreteMat, pierGeo);
  }

  private buildHarborTunnel(track: TrackLayout, textures: ProceduralTextureSet): void {
    const pts = track.points;
    const archPts: number[] = [];
    for (let i = 0; i < pts.length; i++) {
      if (pts[i].inTunnel) archPts.push(i);
    }
    if (archPts.length < 4) return;

    // Warm concrete walls catch sodium practical lights & headlights cleanly
    const wallMat = new THREE.MeshStandardMaterial({
      color: 0x3a404c,
      roughness: 0.62,
      metalness: 0.16,
      envMapIntensity: 0.85,
      side: THREE.DoubleSide,
    });
    const ribMat = new THREE.MeshStandardMaterial({
      color: 0x1e242f,
      roughness: 0.68,
      metalness: 0.36,
    });
    const fixtureHousingMat = new THREE.MeshStandardMaterial({
      color: 0x12161f,
      roughness: 0.50,
      metalness: 0.72,
    });
    // High-pressure sodium (~2200-2700K) practical lamp emitters (warm amber-yellow)
    const sodiumEmitterMat = new THREE.MeshBasicMaterial({ color: 0xffc668 });
    const wallSodiumMat = new THREE.MeshBasicMaterial({ color: 0xffa83e });
    const tunnelPoolMat = new THREE.MeshBasicMaterial({
      map: textures.lampPoolMap,
      color: 0xffb34d,
      transparent: true,
      opacity: 0.34,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -1,
    });

    // Arched continuous tunnel shell
    const segsAround = 14;
    const positions: number[] = [];
    const indices: number[] = [];
    const startIdx = archPts[0];
    const endIdx = archPts[archPts.length - 1];
    const ring = segsAround + 1;

    for (let idx = startIdx; idx <= endIdx; idx++) {
      const p = pts[idx];
      const hw = track.getBarrierHalfWidth(p) + 1.1;
      const roofH = 9.2;
      for (let a = 0; a <= segsAround; a++) {
        const theta = (a / segsAround) * Math.PI; // 0 right .. PI left
        const xOff = Math.cos(theta) * hw;
        const yOff = Math.sin(theta) * roofH;
        positions.push(p.x + p.nx * xOff, p.y + yOff - 0.1, p.z + p.nz * xOff);
      }
    }

    const numRings = endIdx - startIdx;
    for (let r = 0; r < numRings; r++) {
      for (let a = 0; a < segsAround; a++) {
        const i0 = r * ring + a;
        const i1 = i0 + 1;
        const i2 = (r + 1) * ring + a;
        const i3 = i2 + 1;
        indices.push(i0, i2, i1, i1, i2, i3);
      }
    }

    const shellGeo = new THREE.BufferGeometry();
    shellGeo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    shellGeo.setIndex(indices);
    shellGeo.computeVertexNormals();
    this.group.add(new THREE.Mesh(shellGeo, wallMat));

    // Concrete entrance & exit portal headers framing the transition cleanly
    const portalHeaderGeo = new THREE.BoxGeometry(31, 4.2, 3.2);
    const portalCollarGeo = new THREE.BoxGeometry(2.6, 10.2, 3.4);
    const portalLampGeo = new THREE.BoxGeometry(1.1, 0.36, 0.36);
    [startIdx, endIdx].forEach((pIdx) => {
      const p = pts[pIdx];
      const yaw = Math.atan2(-p.tx, -p.tz);
      const hw = track.getBarrierHalfWidth(p) + 1.2;
      const portalGroup = new THREE.Group();
      portalGroup.position.set(p.x, p.y, p.z);
      portalGroup.rotation.y = yaw;

      const lintel = new THREE.Mesh(portalHeaderGeo, ribMat);
      lintel.position.set(0, 9.2, 0);
      portalGroup.add(lintel);

      [-hw, hw].forEach((sx) => {
        const pillar = new THREE.Mesh(portalCollarGeo, ribMat);
        pillar.position.set(sx, 4.6, 0);
        portalGroup.add(pillar);
      });

      [-6.5, 0, 6.5].forEach((lx) => {
        const warnLamp = new THREE.Mesh(portalLampGeo, sodiumEmitterMat);
        warnLamp.position.set(lx, 7.2, pIdx === startIdx ? 1.65 : -1.65);
        portalGroup.add(warnLamp);
      });

      this.group.add(portalGroup);
    });

    // Periodic structural arch ribs + sodium shoulder/ceiling fixtures + wall sconces + road light pools
    const ribSamples: number[] = [];
    for (let idx = startIdx + 2; idx < endIdx - 2; idx += 3) {
      ribSamples.push(idx);
    }

    const dummy = new THREE.Object3D();
    const ribGeo = new THREE.TorusGeometry(13.8, 0.55, 6, 16, Math.PI);
    const ribMesh = new THREE.InstancedMesh(ribGeo, ribMat, ribSamples.length);

    const housingGeo = new THREE.BoxGeometry(0.92, 0.24, 2.2);
    const emitterGeo = new THREE.BoxGeometry(0.68, 0.12, 1.85);
    const wallHousingGeo = new THREE.BoxGeometry(0.32, 0.42, 1.65);
    const wallEmitterGeo = new THREE.BoxGeometry(0.18, 0.26, 1.38);
    const poolGeo = new THREE.PlaneGeometry(14.0, 18.0);
    poolGeo.rotateX(-Math.PI * 0.5);

    const housingMesh = new THREE.InstancedMesh(housingGeo, fixtureHousingMat, ribSamples.length * 2);
    const emitterMesh = new THREE.InstancedMesh(emitterGeo, sodiumEmitterMat, ribSamples.length * 2);
    const wallHousingMesh = new THREE.InstancedMesh(wallHousingGeo, fixtureHousingMat, ribSamples.length * 2);
    const wallEmitterMesh = new THREE.InstancedMesh(wallEmitterGeo, wallSodiumMat, ribSamples.length * 2);
    const poolMesh = new THREE.InstancedMesh(poolGeo, tunnelPoolMat, ribSamples.length);

    ribSamples.forEach((ptIdx, i) => {
      const p = pts[ptIdx];
      const yaw = Math.atan2(-p.tx, -p.tz);
      const scaleW = (track.getBarrierHalfWidth(p) + 0.9) / 13.8;
      dummy.position.set(p.x, p.y - 0.1, p.z);
      dummy.rotation.set(0, yaw, 0);
      dummy.scale.set(scaleW, 9.0 / 13.8, 1);
      dummy.updateMatrix();
      ribMesh.setMatrixAt(i, dummy.matrix);

      // Dual angled ceiling-shoulder sodium fixture housings & glowing emitters
      [-5.6, 5.6].forEach((side, sIdx) => {
        const tilt = side < 0 ? 0.34 : -0.34;
        dummy.position.set(p.x + p.nx * side, p.y + 7.25, p.z + p.nz * side);
        dummy.rotation.set(0, yaw, tilt);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        housingMesh.setMatrixAt(i * 2 + sIdx, dummy.matrix);

        dummy.position.set(p.x + p.nx * side, p.y + 7.12, p.z + p.nz * side);
        dummy.rotation.set(0, yaw, tilt);
        dummy.updateMatrix();
        emitterMesh.setMatrixAt(i * 2 + sIdx, dummy.matrix);
      });

      // Wall-mounted practical amber fixtures along both curved concrete walls
      [-1, 1].forEach((side, sIdx) => {
        const wd = track.getBarrierHalfWidth(p) + 0.25;
        dummy.position.set(p.x + p.nx * side * wd, p.y + 3.65, p.z + p.nz * side * wd);
        dummy.rotation.set(0, yaw, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        wallHousingMesh.setMatrixAt(i * 2 + sIdx, dummy.matrix);

        const ewd = track.getBarrierHalfWidth(p) + 0.12;
        dummy.position.set(p.x + p.nx * side * ewd, p.y + 3.65, p.z + p.nz * side * ewd);
        dummy.rotation.set(0, yaw, 0);
        dummy.updateMatrix();
        wallEmitterMesh.setMatrixAt(i * 2 + sIdx, dummy.matrix);
      });

      // Register real dynamic warm sodium PointLight position for the recycled pool
      this.lampEntries.push({
        pos: new THREE.Vector3(p.x, p.y + 6.4, p.z),
        isWarm: true,
      });

      // Overlapping warm golden road illumination pool beneath each arch pair
      dummy.position.set(p.x, p.y + 0.036, p.z);
      dummy.rotation.set(0, yaw, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      poolMesh.setMatrixAt(i, dummy.matrix);
    });

    [ribMesh, housingMesh, emitterMesh, wallHousingMesh, wallEmitterMesh, poolMesh].forEach((m) => {
      m.instanceMatrix.needsUpdate = true;
      m.computeBoundingSphere();
      this.group.add(m);
    });

    this.disposables.push(
      shellGeo,
      wallMat,
      ribMat,
      fixtureHousingMat,
      sodiumEmitterMat,
      wallSodiumMat,
      tunnelPoolMat,
      ribGeo,
      housingGeo,
      emitterGeo,
      wallHousingGeo,
      wallEmitterGeo,
      poolGeo,
      portalHeaderGeo,
      portalCollarGeo,
      portalLampGeo
    );
  }

  private buildSidewalkRibbon(track: TrackLayout, side: -1 | 1): THREE.BufferGeometry {
    const pts = track.points;
    const positions: number[] = [];
    const normals: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];
    const width = 5.4;

    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      const inner = track.getBarrierHalfWidth(p) + 0.65;
      const outer = inner + (p.district === 'overpass' || p.inTunnel ? 1.4 : width);
      const h = p.y + 0.24;
      positions.push(
        p.x + p.nx * side * inner, h, p.z + p.nz * side * inner,
        p.x + p.nx * side * outer, h, p.z + p.nz * side * outer
      );
      normals.push(0, 1, 0, 0, 1, 0);
      const v = p.dist / 5.0;
      uvs.push(0, v, 1.5, v);

      if (i < pts.length - 1) {
        const b = i * 2;
        if (side === 1) {
          indices.push(b, b + 1, b + 2, b + 1, b + 3, b + 2);
        } else {
          indices.push(b, b + 2, b + 1, b + 1, b + 2, b + 3);
        }
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    return geo;
  }

  private buildBarrierRibbon(track: TrackLayout, side: -1 | 1): THREE.BufferGeometry {
    const pts = track.points;
    const positions: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];
    const height = 1.18;
    const thickness = 0.72;

    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      const innerDist = track.getBarrierHalfWidth(p);
      const outerDist = innerDist + thickness;
      const ix = p.x + p.nx * side * innerDist;
      const iz = p.z + p.nz * side * innerDist;
      const ox = p.x + p.nx * side * outerDist;
      const oz = p.z + p.nz * side * outerDist;
      const by = p.y;

      positions.push(ix, by, iz, ix, by + height, iz, ox, by + height, oz, ox, by, oz);
      const u = p.dist / 6.0;
      uvs.push(u, 1, u, 0, u, 0, u, 1);

      if (i < pts.length - 1) {
        const a = i * 4;
        const b = (i + 1) * 4;
        if (side === 1) {
          indices.push(
            a + 0, b + 0, a + 1, b + 0, b + 1, a + 1,
            a + 1, b + 1, a + 2, b + 1, b + 2, a + 2,
            a + 2, b + 2, a + 3, b + 2, b + 3, a + 3
          );
        } else {
          indices.push(
            a + 0, a + 1, b + 0, b + 0, a + 1, b + 1,
            a + 1, a + 2, b + 1, b + 1, a + 2, b + 2,
            a + 2, a + 3, b + 2, b + 2, a + 3, b + 3
          );
        }
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    return geo;
  }

  private buildRailRibbon(track: TrackLayout, side: -1 | 1): THREE.BufferGeometry {
    const pts = track.points;
    const positions: number[] = [];
    const indices: number[] = [];
    const yBot = 1.24;
    const yTop = 1.38;
    const halfThick = 0.08;

    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      const center = track.getBarrierHalfWidth(p) + 0.36;
      const ix = p.x + p.nx * side * (center - halfThick);
      const iz = p.z + p.nz * side * (center - halfThick);
      const ox = p.x + p.nx * side * (center + halfThick);
      const oz = p.z + p.nz * side * (center + halfThick);

      positions.push(ix, p.y + yBot, iz, ix, p.y + yTop, iz, ox, p.y + yTop, oz, ox, p.y + yBot, oz);
      if (i < pts.length - 1) {
        const a = i * 4;
        const b = (i + 1) * 4;
        if (side === 1) {
          indices.push(
            a + 0, b + 0, a + 1, b + 0, b + 1, a + 1,
            a + 1, b + 1, a + 2, b + 1, b + 2, a + 2
          );
        } else {
          indices.push(
            a + 0, a + 1, b + 0, b + 0, a + 1, b + 1,
            a + 1, a + 2, b + 1, b + 1, a + 2, b + 2
          );
        }
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    return geo;
  }

  private buildGantry(
    pose: { x: number; y: number; z: number; yaw: number },
    span: number,
    bannerTex: THREE.CanvasTexture,
    accentHex: number
  ): void {
    const g = new THREE.Group();
    g.position.set(pose.x, pose.y, pose.z);
    g.rotation.y = pose.yaw;

    const pillarMat = new THREE.MeshStandardMaterial({
      color: 0x1e293b,
      roughness: 0.52,
      metalness: 0.65,
    });
    const accentMat = new THREE.MeshStandardMaterial({
      color: accentHex,
      emissive: accentHex,
      emissiveIntensity: 1.45,
      roughness: 0.22,
    });
    const bannerMat = new THREE.MeshBasicMaterial({ map: bannerTex });
    this.disposables.push(pillarMat, accentMat, bannerMat);

    const half = span * 0.5;
    const pillarGeo = new THREE.BoxGeometry(0.95, 8.6, 0.95);
    [-half, half].forEach((px) => {
      const p = new THREE.Mesh(pillarGeo, pillarMat);
      p.position.set(px, 4.3, 0);
      g.add(p);
    });

    const beamGeo = new THREE.BoxGeometry(span + 1.4, 1.65, 0.92);
    const beam = new THREE.Mesh(beamGeo, pillarMat);
    beam.position.set(0, 7.8, 0);
    g.add(beam);

    const stripGeo = new THREE.BoxGeometry(span + 1.4, 0.16, 0.98);
    const strip = new THREE.Mesh(stripGeo, accentMat);
    strip.position.set(0, 6.94, 0);
    g.add(strip);

    const signGeo = new THREE.PlaneGeometry(14.5, 2.5);
    const frontSign = new THREE.Mesh(signGeo, bannerMat);
    frontSign.position.set(0, 7.8, 0.49);
    const backSign = new THREE.Mesh(signGeo, bannerMat);
    backSign.position.set(0, 7.8, -0.49);
    backSign.rotation.y = Math.PI;
    g.add(frontSign, backSign);

    const lineGeo = new THREE.PlaneGeometry(span - 2, 1.3);
    lineGeo.rotateX(-Math.PI * 0.5);
    const lineMat = new THREE.MeshBasicMaterial({
      color: accentHex,
      transparent: true,
      opacity: 0.42,
      polygonOffset: true,
      polygonOffsetFactor: -2,
    });
    const line = new THREE.Mesh(lineGeo, lineMat);
    line.position.set(0, 0.04, 0);
    g.add(line);

    this.disposables.push(pillarGeo, beamGeo, stripGeo, signGeo, lineGeo, lineMat);
    this.group.add(g);
  }

  /**
   * Modular 3D architectural buildings:
   * combines reflective glass curtain walls with protruding structural columns,
   * horizontal floor slab cornices / balconies, ground podium awnings, setbacks & rooftop details.
   */
  private buildModularBuildings(track: TrackLayout, textures: ProceduralTextureSet): void {
    const pts = track.points;
    type BuildingRec = {
      x: number;
      z: number;
      w: number;
      h: number;
      d: number;
      yaw: number;
      side: -1 | 1;
      archetype: 0 | 1 | 2;
      tint: number;
      accentHex: number;
      hasSetback: boolean;
      hasSpire: boolean;
      hasBalconies: boolean;
    };

    const records: BuildingRec[] = [];
    let seed = 4219;
    const rand = () => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };
    // Muted architectural roof parapet tints (no neon rooftop strips washing out the sky)
    const accentPalette = [0x1b2432, 0x222c3c, 0x263142, 0x1e293b, 0x2c3440];

    for (let i = 3; i < pts.length - 1; i += 4) {
      const p = pts[i];
      // Keep the entire open Waterfront Harbor Bay clear of shoreline-blocking buildings
      if (p.inTunnel || p.district === 'overpass' || (p.z < -2360 && p.z > -3460)) continue;
      const yaw = Math.atan2(-p.tx, -p.tz);
      for (const side of [-1, 1] as const) {
        if (rand() < 0.14) continue;

        let archetype: 0 | 1 | 2;
        let h: number;
        if (p.district === 'boulevard') {
          archetype = rand() < 0.65 ? 1 : 0;
          h = archetype === 1 ? 14 + rand() * 24 : 26 + rand() * 34;
        } else {
          archetype = Math.floor(rand() * 3) as 0 | 1 | 2;
          h = archetype === 0 ? 32 + rand() * 52 : archetype === 1 ? 16 + rand() * 26 : 28 + rand() * 48;
        }

        const w = 13 + rand() * 14;
        const d = 14 + rand() * 18;
        const extraSetback = p.district === 'boulevard' ? 11.5 : 8.2;
        const offset = track.getBarrierHalfWidth(p) + extraSetback + w * 0.5 + rand() * 8;
        records.push({
          x: p.x + p.nx * side * offset,
          z: p.z + p.nz * side * offset,
          w,
          h,
          d,
          yaw,
          side,
          archetype,
          tint: 0.78 + rand() * 0.34,
          accentHex: accentPalette[Math.floor(rand() * accentPalette.length)],
          hasSetback: h > 22 && rand() < 0.74,
          hasSpire: h > 40 && rand() < 0.45,
          hasBalconies: archetype === 1 && rand() < 0.85,
        });
      }
    }

    const dummy = new THREE.Object3D();
    const color = new THREE.Color();

    const frameMat = new THREE.MeshStandardMaterial({
      color: 0x1e2633,
      roughness: 0.68,
      metalness: 0.48,
    });
    const awningMat = new THREE.MeshStandardMaterial({
      color: 0x111827,
      roughness: 0.42,
      metalness: 0.65,
    });
    const neonTrimMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.65,
      metalness: 0.42,
    });
    const spireMat = new THREE.MeshStandardMaterial({
      color: 0x64748b,
      roughness: 0.32,
      metalness: 0.84,
    });
    this.disposables.push(frameMat, awningMat, neonTrimMat, spireMat);

    // Build 3 reflective glass/facade archetypes
    const archetypeGeos: [THREE.BoxGeometry, THREE.BoxGeometry, THREE.BoxGeometry] = [
      makeFacadeBoxGeo(1.0, 2.2),
      makeFacadeBoxGeo(1.0, 1.0),
      makeFacadeBoxGeo(1.2, 1.9),
    ];
    this.disposables.push(...archetypeGeos);

    // Single-pass bucketing for building archetypes, setbacks & spires
    const archetypeBuckets: [BuildingRec[], BuildingRec[], BuildingRec[]] = [[], [], []];
    const setbacks: BuildingRec[] = [];
    const spires: BuildingRec[] = [];
    let ledgeTotal = 0;
    for (let i = 0; i < records.length; i++) {
      const rec = records[i];
      archetypeBuckets[rec.archetype].push(rec);
      if (rec.hasSetback) setbacks.push(rec);
      if (rec.hasSpire) spires.push(rec);
      ledgeTotal += Math.min(5, Math.max(1, Math.floor(rec.h / 10)));
    }

    for (let a = 0; a < 3; a++) {
      const subset = archetypeBuckets[a];
      if (subset.length === 0) continue;
      const texSet = textures.buildings[a];
      const mat = new THREE.MeshStandardMaterial({
        map: texSet.map,
        emissive: 0xffffff,
        emissiveMap: texSet.emissiveMap,
        emissiveIntensity: a === 2 ? 1.08 : a === 1 ? 0.96 : 1.02,
        roughnessMap: texSet.roughnessMap,
        roughness: a === 0 ? 0.88 : 1.0,
        metalness: a === 0 ? 0.58 : 0.34,
        envMapIntensity: 1.18,
      });
      this.buildingMats.push(mat);
      this.buildingBaseEmissive.push(mat.emissiveIntensity);
      this.buildingBaseClearcoatRough.push(a === 0 ? 0.10 : 0.22);
      this.disposables.push(mat);

      const mesh = new THREE.InstancedMesh(archetypeGeos[a], mat, subset.length);
      subset.forEach((b, i) => {
        dummy.position.set(b.x, b.h * 0.5, b.z);
        dummy.rotation.set(0, b.yaw, 0);
        dummy.scale.set(b.w, b.h, b.d);
        dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix);
        color.setRGB(b.tint * 0.92, b.tint * 0.96, b.tint);
        mesh.setColorAt(i, color);
      });
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      mesh.computeBoundingSphere();
      this.group.add(mesh);
    }

    // Modular 3D architectural relief: corner pilasters, horizontal cornice bands, podium canopies
    const unitBox = new THREE.BoxGeometry(1, 1, 1);
    const columnCount = records.length * 4;
    const columnMesh = new THREE.InstancedMesh(unitBox, frameMat, columnCount);

    const ledgeMesh = new THREE.InstancedMesh(unitBox, frameMat, Math.max(1, ledgeTotal));
    const podiumMesh = new THREE.InstancedMesh(unitBox, awningMat, records.length);
    const penthouseMesh = new THREE.InstancedMesh(unitBox, frameMat, Math.max(1, setbacks.length));
    // Geometric architectural depth: protruding street-facing vertical facade bay fins + rooftop HVAC mechanical units
    const bayMesh = new THREE.InstancedMesh(unitBox, frameMat, Math.max(1, records.length * 2));
    const hvacMesh = new THREE.InstancedMesh(unitBox, awningMat, Math.max(1, records.length * 2));
    const neonTrimMesh = new THREE.InstancedMesh(unitBox, neonTrimMat, records.length);

    const spireGeo = new THREE.CylinderGeometry(0.08, 0.28, 1, 6);
    const spireMesh = new THREE.InstancedMesh(spireGeo, spireMat, Math.max(1, spires.length));
    const beaconGeo = new THREE.BoxGeometry(0.45, 0.45, 0.45);
    const beaconMat = new THREE.MeshBasicMaterial({ color: 0xef4444 });
    const beaconMesh = new THREE.InstancedMesh(beaconGeo, beaconMat, Math.max(1, spires.length));

    let colCursor = 0;
    let ledgeCursor = 0;
    let bayCursor = 0;
    let hvacCursor = 0;
    records.forEach((b, i) => {
      const cosY = Math.cos(b.yaw);
      const sinY = Math.sin(b.yaw);

      // Podium canopy base stepping cleanly toward the street
      dummy.position.set(b.x, 2.4, b.z);
      dummy.rotation.set(0, b.yaw, 0);
      dummy.scale.set(b.w + 1.8, 4.8, b.d + 1.8);
      dummy.updateMatrix();
      podiumMesh.setMatrixAt(i, dummy.matrix);

      // 4 protruding structural corner pilasters giving crisp 3D depth vs flat boxes
      const colOffsets: Array<[number, number]> = [
        [-b.w * 0.5, -b.d * 0.5],
        [b.w * 0.5, -b.d * 0.5],
        [-b.w * 0.5, b.d * 0.5],
        [b.w * 0.5, b.d * 0.5],
      ];
      colOffsets.forEach(([ox, oz]) => {
        const wx = b.x + ox * cosY + oz * sinY;
        const wz = b.z - ox * sinY + oz * cosY;
        dummy.position.set(wx, b.h * 0.5, wz);
        dummy.rotation.set(0, b.yaw, 0);
        dummy.scale.set(0.95, b.h + 0.4, 0.95);
        dummy.updateMatrix();
        columnMesh.setMatrixAt(colCursor++, dummy.matrix);
      });

      // Twin protruding vertical facade bay fins facing the roadway (recessed/protruding bay depth)
      const faceSign = -b.side;
      [-b.d * 0.19, b.d * 0.19].forEach((oz) => {
        const ox = faceSign * (b.w * 0.5 + 0.34);
        const wx = b.x + ox * cosY + oz * sinY;
        const wz = b.z - ox * sinY + oz * cosY;
        dummy.position.set(wx, b.h * 0.52, wz);
        dummy.rotation.set(0, b.yaw, 0);
        dummy.scale.set(0.76, b.h * 0.88, 0.62);
        dummy.updateMatrix();
        bayMesh.setMatrixAt(bayCursor++, dummy.matrix);
      });

      // Protruding horizontal floor slab divisions / balcony overhangs
      const numLedges = Math.min(5, Math.max(1, Math.floor(b.h / 10)));
      const overhang = b.hasBalconies ? 1.5 : 0.72;
      for (let l = 1; l <= numLedges; l++) {
        const ly = (b.h / (numLedges + 1)) * l;
        dummy.position.set(b.x, ly, b.z);
        dummy.rotation.set(0, b.yaw, 0);
        dummy.scale.set(b.w + overhang, b.hasBalconies ? 0.58 : 0.42, b.d + overhang);
        dummy.updateMatrix();
        ledgeMesh.setMatrixAt(ledgeCursor++, dummy.matrix);
      }

      // Dark architectural parapet cap coping
      dummy.position.set(b.x, b.h - 0.35, b.z);
      dummy.rotation.set(0, b.yaw, 0);
      dummy.scale.set(b.w + 0.44, 0.52, b.d + 0.44);
      dummy.updateMatrix();
      neonTrimMesh.setMatrixAt(i, dummy.matrix);
      color.setHex(b.accentHex);
      neonTrimMesh.setColorAt(i, color);

      // Rooftop HVAC mechanical units & twin bulkheads breaking up flat rooflines
      const roofBaseY = b.h + (b.hasSetback ? 3.4 + (i % 4) * 1.4 : 0);
      const unitCount = b.hasSetback ? 1 : 2;
      for (let u = 0; u < unitCount; u++) {
        const ox = (u === 0 ? -0.22 : 0.22) * b.w * (b.hasSetback ? 0.55 : 0.85);
        const oz = (u === 0 ? 0.16 : -0.18) * b.d * 0.65;
        const uh = 1.6 + ((i + u) % 3) * 0.7;
        const wx = b.x + ox * cosY + oz * sinY;
        const wz = b.z - ox * sinY + oz * cosY;
        dummy.position.set(wx, roofBaseY + uh * 0.5, wz);
        dummy.rotation.set(0, b.yaw, 0);
        dummy.scale.set(2.4 + ((i + u) % 2) * 1.1, uh, 2.2 + ((i + u * 2) % 3) * 0.6);
        dummy.updateMatrix();
        hvacMesh.setMatrixAt(hvacCursor++, dummy.matrix);
      }
    });

    setbacks.forEach((b, i) => {
      const ph = 3.4 + (i % 4) * 1.4;
      dummy.position.set(b.x, b.h + ph * 0.5, b.z);
      dummy.rotation.set(0, b.yaw, 0);
      dummy.scale.set(b.w * 0.58, ph, b.d * 0.58);
      dummy.updateMatrix();
      penthouseMesh.setMatrixAt(i, dummy.matrix);
    });

    spires.forEach((b, i) => {
      const sh = 10 + (i % 5) * 3.5;
      dummy.position.set(b.x, b.h + sh * 0.5 + 3.4, b.z);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, sh, 1);
      dummy.updateMatrix();
      spireMesh.setMatrixAt(i, dummy.matrix);

      dummy.position.set(b.x, b.h + sh + 3.6, b.z);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      beaconMesh.setMatrixAt(i, dummy.matrix);
    });

    columnMesh.count = colCursor;
    ledgeMesh.count = ledgeCursor;
    bayMesh.count = bayCursor;
    hvacMesh.count = hvacCursor;
    penthouseMesh.count = setbacks.length;
    spireMesh.count = spires.length;
    beaconMesh.count = spires.length;

    [
      columnMesh,
      ledgeMesh,
      bayMesh,
      hvacMesh,
      podiumMesh,
      penthouseMesh,
      neonTrimMesh,
      spireMesh,
      beaconMesh,
    ].forEach((m) => {
      m.instanceMatrix.needsUpdate = true;
      m.computeBoundingSphere();
      this.group.add(m);
    });
    if (neonTrimMesh.instanceColor) neonTrimMesh.instanceColor.needsUpdate = true;

    this.disposables.push(unitBox, spireGeo, beaconGeo, beaconMat);
  }

  private buildDistantSkyline(
    track: TrackLayout,
    textures: ProceduralTextureSet
  ): { mesh: THREE.InstancedMesh; count: number } {
    const pts = track.points;
    const dummy = new THREE.Object3D();
    const color = new THREE.Color();
    const items: Array<{ x: number; z: number; w: number; h: number; d: number; shade: number }> = [];

    let seed = 9187;
    const rand = () => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };

    for (let i = 0; i < pts.length; i += 9) {
      const p = pts[i];
      // Keep distant skyline towers on the mainland, never floating inside the open waterfront ocean bay
      if (p.inTunnel || p.district === 'overpass' || (p.z < -2350 && p.z > -3450)) continue;
      for (const side of [-1, 1] as const) {
        const dist = 85 + rand() * 140;
        items.push({
          x: p.x + p.nx * side * dist,
          z: p.z + p.nz * side * dist,
          w: 24 + rand() * 28,
          h: 58 + rand() * 108,
          d: 24 + rand() * 28,
          shade: 0.65 + rand() * 0.45,
        });
      }
    }

    // Horizon skyline cluster behind Point B finish gantry
    const last = pts[pts.length - 1];
    for (let k = -6; k <= 6; k++) {
      items.push({
        x: last.x + last.tx * (135 + rand() * 100) + last.nx * k * 36,
        z: last.z + last.tz * (135 + rand() * 100) + last.nz * k * 36,
        w: 28 + rand() * 24,
        h: 72 + rand() * 115,
        d: 26 + rand() * 24,
        shade: 0.72 + rand() * 0.35,
      });
    }

    const geo = makeFacadeBoxGeo(1.2, 2.5);
    const mat = new THREE.MeshStandardMaterial({
      map: textures.buildings[0].map,
      emissive: 0xa8bdd8,
      emissiveMap: textures.buildings[0].emissiveMap,
      emissiveIntensity: 0.58,
      roughness: 0.62,
      metalness: 0.42,
    });
    const mesh = new THREE.InstancedMesh(geo, mat, items.length);
    items.forEach((it, i) => {
      dummy.position.set(it.x, it.h * 0.5, it.z);
      dummy.rotation.set(0, (i % 7) * 0.25, 0);
      dummy.scale.set(it.w, it.h, it.d);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
      color.setRGB(0.42 * it.shade, 0.56 * it.shade, 0.80 * it.shade);
      mesh.setColorAt(i, color);
    });
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();

    this.group.add(mesh);
    this.disposables.push(geo, mat);
    return { mesh, count: items.length };
  }

  /**
   * Populates sidewalks & medians with instanced curved Palm Trees,
   * broadleaf Urban Trees, low bushes, and concrete planters.
   * Strictly outside driving lane barriers & tunnel/overpass zones.
   */
  private buildVegetation(track: TrackLayout): void {
    const pts = track.points;
    let seed = 31337;
    const rand = () => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };

    const palms: Array<{ x: number; y: number; z: number; h: number; yaw: number }> = [];
    const trees: Array<{ x: number; y: number; z: number; s: number; yaw: number }> = [];
    const planters: Array<{ x: number; y: number; z: number; yaw: number; s: number }> = [];

    for (let i = 2; i < pts.length - 2; i += 3) {
      const p = pts[i];
      if (p.inTunnel || p.district === 'overpass') continue;
      const yaw = Math.atan2(-p.tx, -p.tz);

      for (const side of [-1, 1] as const) {
        const dist = track.getBarrierHalfWidth(p) + 2.8 + rand() * 1.4;
        const vx = p.x + p.nx * side * dist;
        const vz = p.z + p.nz * side * dist;

        if (p.district === 'boulevard' || rand() < 0.45) {
          palms.push({
            x: vx,
            y: p.y + 0.22,
            z: vz,
            h: 8.5 + rand() * 5.2,
            yaw: rand() * Math.PI * 2,
          });
          planters.push({ x: vx, y: p.y + 0.42, z: vz, yaw, s: 1.0 + rand() * 0.25 });
        } else if (rand() < 0.65) {
          trees.push({
            x: vx,
            y: p.y + 0.22,
            z: vz,
            s: 0.85 + rand() * 0.55,
            yaw: rand() * Math.PI * 2,
          });
          planters.push({ x: vx, y: p.y + 0.42, z: vz, yaw, s: 0.95 + rand() * 0.2 });
        }
      }
    }

    const dummy = new THREE.Object3D();
    const color = new THREE.Color();

    // Shared botanical PBR materials
    const palmTrunkMat = new THREE.MeshStandardMaterial({
      color: 0x3b2f24,
      roughness: 0.92,
      metalness: 0.04,
    });
    const palmFrondMat = new THREE.MeshStandardMaterial({
      color: 0x1e4d32,
      roughness: 0.68,
      metalness: 0.08,
      side: THREE.DoubleSide,
    });
    const treeCrownMat = new THREE.MeshStandardMaterial({
      color: 0x1b422a,
      roughness: 0.82,
      metalness: 0.05,
    });
    const planterMat = new THREE.MeshStandardMaterial({
      color: 0x2a3342,
      roughness: 0.85,
      metalness: 0.12,
    });
    const bushMat = new THREE.MeshStandardMaterial({
      color: 0x1f5133,
      roughness: 0.88,
      metalness: 0.04,
    });

    const palmTrunkGeo = buildPalmTrunkGeometry();
    const palmCrownGeo = buildPalmCrownGeometry();
    const treeTrunkGeo = new THREE.CylinderGeometry(0.18, 0.34, 3.8, 6);
    const treeCrownGeo = buildTreeCanopyGeometry();
    const planterGeo = new THREE.BoxGeometry(2.4, 0.48, 2.4);
    const bushGeo = new THREE.IcosahedronGeometry(0.85, 0);

    this.disposables.push(
      palmTrunkMat,
      palmFrondMat,
      treeCrownMat,
      planterMat,
      bushMat,
      palmTrunkGeo,
      palmCrownGeo,
      treeTrunkGeo,
      treeCrownGeo,
      planterGeo,
      bushGeo
    );

    if (palms.length > 0) {
      const trunks = new THREE.InstancedMesh(palmTrunkGeo, palmTrunkMat, palms.length);
      const crowns = new THREE.InstancedMesh(palmCrownGeo, palmFrondMat, palms.length);
      palms.forEach((pl, i) => {
        dummy.position.set(pl.x, pl.y, pl.z);
        dummy.rotation.set(0, pl.yaw, 0);
        dummy.scale.set(1, pl.h, 1);
        dummy.updateMatrix();
        trunks.setMatrixAt(i, dummy.matrix);

        // Crown top tracks curved trunk apex offset (0.32, 1.0, -0.05) rotated by yaw
        const cx = 0.32 * Math.cos(pl.yaw) - -0.05 * Math.sin(pl.yaw);
        const cz = -0.32 * Math.sin(pl.yaw) + -0.05 * Math.cos(pl.yaw);
        dummy.position.set(pl.x + cx, pl.y + pl.h, pl.z + cz);
        dummy.rotation.set(0, pl.yaw, 0);
        const cs = 0.9 + (pl.h / 13.5) * 0.42;
        dummy.scale.set(cs, cs, cs);
        dummy.updateMatrix();
        crowns.setMatrixAt(i, dummy.matrix);
        const g = 0.8 + (i % 4) * 0.08;
        color.setRGB(g * 0.9, g, g * 0.85);
        crowns.setColorAt(i, color);
      });
      trunks.instanceMatrix.needsUpdate = true;
      crowns.instanceMatrix.needsUpdate = true;
      if (crowns.instanceColor) crowns.instanceColor.needsUpdate = true;
      trunks.computeBoundingSphere();
      crowns.computeBoundingSphere();
      this.group.add(trunks, crowns);
      this.vegetationMeshes.push({ mesh: trunks, maxCount: palms.length }, { mesh: crowns, maxCount: palms.length });
    }

    if (trees.length > 0) {
      const trunks = new THREE.InstancedMesh(treeTrunkGeo, palmTrunkMat, trees.length);
      const crowns = new THREE.InstancedMesh(treeCrownGeo, treeCrownMat, trees.length);
      trees.forEach((tr, i) => {
        dummy.position.set(tr.x, tr.y + 1.9 * tr.s, tr.z);
        dummy.rotation.set(0, tr.yaw, 0);
        dummy.scale.set(tr.s, tr.s, tr.s);
        dummy.updateMatrix();
        trunks.setMatrixAt(i, dummy.matrix);

        dummy.position.set(tr.x, tr.y + 4.3 * tr.s, tr.z);
        dummy.rotation.set(0, tr.yaw, 0);
        dummy.scale.set(tr.s * 1.05, tr.s * 0.92, tr.s * 1.05);
        dummy.updateMatrix();
        crowns.setMatrixAt(i, dummy.matrix);
      });
      trunks.instanceMatrix.needsUpdate = true;
      crowns.instanceMatrix.needsUpdate = true;
      trunks.computeBoundingSphere();
      crowns.computeBoundingSphere();
      this.group.add(trunks, crowns);
      this.vegetationMeshes.push({ mesh: trunks, maxCount: trees.length }, { mesh: crowns, maxCount: trees.length });
    }

    if (planters.length > 0) {
      const boxes = new THREE.InstancedMesh(planterGeo, planterMat, planters.length);
      const bushes = new THREE.InstancedMesh(bushGeo, bushMat, planters.length);
      planters.forEach((pl, i) => {
        dummy.position.set(pl.x, pl.y, pl.z);
        dummy.rotation.set(0, pl.yaw, 0);
        dummy.scale.set(pl.s, 1, pl.s);
        dummy.updateMatrix();
        boxes.setMatrixAt(i, dummy.matrix);

        dummy.position.set(pl.x + 0.55 * (i % 2 === 0 ? 1 : -1), pl.y + 0.42, pl.z);
        dummy.rotation.set(0, pl.yaw + i * 0.8, 0);
        dummy.scale.set(0.95, 0.65, 0.88);
        dummy.updateMatrix();
        bushes.setMatrixAt(i, dummy.matrix);
      });
      boxes.instanceMatrix.needsUpdate = true;
      bushes.instanceMatrix.needsUpdate = true;
      boxes.computeBoundingSphere();
      bushes.computeBoundingSphere();
      this.group.add(boxes, bushes);
      this.vegetationMeshes.push({ mesh: boxes, maxCount: planters.length }, { mesh: bushes, maxCount: planters.length });
    }

    // Extra roadside shrubs / low bushes scattered along grass verges between trees
    const vergeBushes: Array<{ x: number; y: number; z: number; sx: number; sy: number; sz: number; yaw: number }> = [];
    for (let i = 1; i < pts.length - 1; i += 2) {
      const p = pts[i];
      if (p.inTunnel || p.district === 'overpass') continue;
      for (const side of [-1, 1] as const) {
        if (rand() < 0.38) continue;
        const dist = track.getBarrierHalfWidth(p) + 6.4 + rand() * 5.2;
        vergeBushes.push({
          x: p.x + p.nx * side * dist,
          y: p.y + 0.35,
          z: p.z + p.nz * side * dist,
          sx: 0.75 + rand() * 0.85,
          sy: 0.45 + rand() * 0.48,
          sz: 0.75 + rand() * 0.85,
          yaw: rand() * Math.PI * 2,
        });
      }
    }
    if (vergeBushes.length > 0) {
      const extraBushes = new THREE.InstancedMesh(bushGeo, bushMat, vergeBushes.length);
      vergeBushes.forEach((vb, i) => {
        dummy.position.set(vb.x, vb.y, vb.z);
        dummy.rotation.set(0, vb.yaw, 0);
        dummy.scale.set(vb.sx, vb.sy, vb.sz);
        dummy.updateMatrix();
        extraBushes.setMatrixAt(i, dummy.matrix);
        const shade = 0.72 + (i % 5) * 0.08;
        color.setRGB(shade * 0.85, shade, shade * 0.82);
        extraBushes.setColorAt(i, color);
      });
      extraBushes.instanceMatrix.needsUpdate = true;
      if (extraBushes.instanceColor) extraBushes.instanceColor.needsUpdate = true;
      extraBushes.computeBoundingSphere();
      this.group.add(extraBushes);
      this.vegetationMeshes.push({ mesh: extraBushes, maxCount: vergeBushes.length });
    }
  }

  /**
   * Textured dark urban grass ground verges & landscaping patches filling empty
   * strips between raised sidewalks and adjacent building/storefront lots.
   */
  private buildGrassVerges(track: TrackLayout, textures: ProceduralTextureSet): void {
    const pts = track.points;
    const patches: Array<{ x: number; y: number; z: number; yaw: number; w: number; l: number }> = [];
    let seed = 8821;
    const rand = () => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };

    for (let i = 1; i < pts.length - 1; i += 2) {
      const p = pts[i];
      if (p.inTunnel || p.district === 'overpass') continue;
      const yaw = Math.atan2(-p.tx, -p.tz);
      for (const side of [-1, 1] as const) {
        const hw = track.getBarrierHalfWidth(p);
        const w = p.district === 'boulevard' ? 14 : 11;
        const dist = hw + 5.8 + w * 0.5;
        patches.push({
          x: p.x + p.nx * side * dist,
          y: Math.max(0.015, p.y + 0.015),
          z: p.z + p.nz * side * dist,
          yaw,
          w: w + rand() * 3.0,
          l: 24 + rand() * 8.0,
        });
      }
    }

    if (patches.length === 0) return;

    const geo = new THREE.PlaneGeometry(1, 1);
    geo.rotateX(-Math.PI * 0.5);
    const mat = new THREE.MeshStandardMaterial({
      map: textures.grassMap,
      roughness: 0.94,
      metalness: 0.02,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    const mesh = new THREE.InstancedMesh(geo, mat, patches.length);
    const dummy = new THREE.Object3D();
    const color = new THREE.Color();
    patches.forEach((pt, i) => {
      dummy.position.set(pt.x, pt.y, pt.z);
      dummy.rotation.set(0, pt.yaw, 0);
      dummy.scale.set(pt.w, 1, pt.l);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
      const s = 0.72 + (i % 4) * 0.09;
      color.setRGB(s * 0.92, s, s * 0.88);
      mesh.setColorAt(i, color);
    });
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
    this.group.add(mesh);
    this.disposables.push(geo, mat);
  }

  /**
   * Low-rise commercial storefronts (1-2 stories, 5.2-8.4 m tall) with lit shopfront
   * windows/signs, protruding awnings, and dark asphalt parking aprons breaking up towers.
   */
  private buildCommercialDistrict(track: TrackLayout, textures: ProceduralTextureSet): void {
    const pts = track.points;
    const storefronts = textures.storefronts;
    if (!storefronts || storefronts.length === 0) return;

    type ShopRec = {
      x: number;
      y: number;
      z: number;
      w: number;
      h: number;
      d: number;
      yaw: number;
      side: -1 | 1;
      texIdx: number;
    };

    const records: ShopRec[] = [];
    let seed = 55109;
    const rand = () => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };

    for (let i = 3; i < pts.length - 2; i += 2) {
      const p = pts[i];
      if (p.inTunnel || p.district === 'overpass') continue;
      const yaw = Math.atan2(-p.tx, -p.tz);
      for (const side of [-1, 1] as const) {
        if (rand() < 0.22) continue;
        const w = 8.2 + rand() * 4.5;
        const h = 5.4 + rand() * 4.6; // mix 1-story shops & 2-story commercial buildings
        const d = 11.2 + rand() * 5.2;
        const offset = track.getBarrierHalfWidth(p) + 6.4 + w * 0.5 + rand() * 1.8;
        records.push({
          x: p.x + p.nx * side * offset,
          y: p.y,
          z: p.z + p.nz * side * offset,
          w,
          h,
          d,
          yaw,
          side,
          texIdx: Math.floor(rand() * storefronts.length),
        });
      }
    }

    if (records.length === 0) return;

    const unitBox = new THREE.BoxGeometry(1, 1, 1);
    const bodyMat = new THREE.MeshStandardMaterial({
      color: 0x242c3c,
      roughness: 0.80,
      metalness: 0.18,
    });
    const awningMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.72,
      metalness: 0.22,
    });
    const apronMat = new THREE.MeshStandardMaterial({
      color: 0x1a202c,
      roughness: 0.84,
      metalness: 0.10,
    });
    const stripeMat = new THREE.MeshBasicMaterial({
      color: 0xcbd5e1,
      transparent: true,
      opacity: 0.42,
    });
    const spillMat = new THREE.MeshBasicMaterial({
      color: 0xffd7a1,
      transparent: true,
      opacity: 0.22,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      polygonOffset: true,
      polygonOffsetFactor: -2,
    });
    const frontGeo = new THREE.PlaneGeometry(1, 1);
    const spillGeo = new THREE.PlaneGeometry(1, 1);
    spillGeo.rotateX(-Math.PI * 0.5);

    const bodyMesh = new THREE.InstancedMesh(unitBox, bodyMat, records.length);
    const awningMesh = new THREE.InstancedMesh(unitBox, awningMat, records.length);
    const apronMesh = new THREE.InstancedMesh(unitBox, apronMat, records.length);
    const stripeMesh = new THREE.InstancedMesh(unitBox, stripeMat, records.length * 2);
    const spillMesh = new THREE.InstancedMesh(spillGeo, spillMat, records.length);

    const awningPalette = [0x7f1d1d, 0x14532d, 0x1e3a5f, 0x3f2e21, 0x1f2937, 0x4c1d3d];
    const dummy = new THREE.Object3D();
    const color = new THREE.Color();

    records.forEach((r, i) => {
      const faceInYaw = r.yaw + (r.side === 1 ? -Math.PI * 0.5 : Math.PI * 0.5);
      const nx = Math.cos(r.yaw) * -r.side;
      const nz = -Math.sin(r.yaw) * -r.side;

      // Main building mass
      dummy.position.set(r.x, r.y + r.h * 0.5, r.z);
      dummy.rotation.set(0, r.yaw, 0);
      dummy.scale.set(r.w, r.h, r.d);
      dummy.updateMatrix();
      bodyMesh.setMatrixAt(i, dummy.matrix);

      // Varied commercial fabric/metal awning canopy facing the street
      const awnDist = r.w * 0.5 + 0.95;
      dummy.position.set(r.x + nx * awnDist, r.y + 3.6, r.z + nz * awnDist);
      dummy.rotation.set(0, faceInYaw, 0);
      dummy.scale.set(r.d * 0.92, 0.24, 1.95);
      dummy.updateMatrix();
      awningMesh.setMatrixAt(i, dummy.matrix);
      color.setHex(awningPalette[r.texIdx % awningPalette.length]);
      awningMesh.setColorAt(i, color);

      // Paved entry / parking apron between storefront and sidewalk
      const apronDist = r.w * 0.5 + 2.2;
      dummy.position.set(r.x + nx * apronDist, r.y + 0.04, r.z + nz * apronDist);
      dummy.rotation.set(0, r.yaw, 0);
      dummy.scale.set(4.4, 0.08, r.d + 2.0);
      dummy.updateMatrix();
      apronMesh.setMatrixAt(i, dummy.matrix);

      // Subtle painted parking stall divider lines
      [-0.3, 0.3].forEach((f, sIdx) => {
        const dz = r.d * f;
        dummy.position.set(
          r.x + nx * apronDist + Math.sin(r.yaw) * dz,
          r.y + 0.085,
          r.z + nz * apronDist + Math.cos(r.yaw) * dz
        );
        dummy.rotation.set(0, r.yaw, 0);
        dummy.scale.set(3.2, 0.02, 0.14);
        dummy.updateMatrix();
        stripeMesh.setMatrixAt(i * 2 + sIdx, dummy.matrix);
      });

      // Warm storefront sidewalk spill lighting under awning
      const spillDist = r.w * 0.5 + 1.8;
      dummy.position.set(r.x + nx * spillDist, r.y + 0.095, r.z + nz * spillDist);
      dummy.rotation.set(0, faceInYaw, 0);
      dummy.scale.set(r.d * 0.85, 1, 3.6);
      dummy.updateMatrix();
      spillMesh.setMatrixAt(i, dummy.matrix);
    });

    if (awningMesh.instanceColor) awningMesh.instanceColor.needsUpdate = true;
    [bodyMesh, awningMesh, apronMesh, stripeMesh, spillMesh].forEach((m) => {
      m.instanceMatrix.needsUpdate = true;
      m.computeBoundingSphere();
      this.group.add(m);
    });

    // Storefront illuminated window/signage planes grouped in a single pass across all 12 textures
    const shopBuckets: ShopRec[][] = storefronts.map(() => []);
    for (let i = 0; i < records.length; i++) {
      const rec = records[i];
      shopBuckets[rec.texIdx]?.push(rec);
    }
    storefronts.forEach((tex, texIdx) => {
      const subset = shopBuckets[texIdx];
      if (!subset || subset.length === 0) return;
      const mat = new THREE.MeshStandardMaterial({
        map: tex,
        emissive: 0xffffff,
        emissiveMap: tex,
        emissiveIntensity: 0.92,
        roughness: 0.34,
        metalness: 0.18,
      });
      const faces = new THREE.InstancedMesh(frontGeo, mat, subset.length);
      subset.forEach((r, i) => {
        const faceInYaw = r.yaw + (r.side === 1 ? -Math.PI * 0.5 : Math.PI * 0.5);
        const nx = Math.cos(r.yaw) * -r.side;
        const nz = -Math.sin(r.yaw) * -r.side;
        const faceDist = r.w * 0.5 + 0.06;
        const faceH = Math.min(r.h, 5.4) * 0.92;
        dummy.position.set(r.x + nx * faceDist, r.y + faceH * 0.52, r.z + nz * faceDist);
        dummy.rotation.set(0, faceInYaw, 0);
        dummy.scale.set(r.d * 0.94, faceH, 1);
        dummy.updateMatrix();
        faces.setMatrixAt(i, dummy.matrix);
      });
      faces.instanceMatrix.needsUpdate = true;
      faces.computeBoundingSphere();
      this.group.add(faces);
      this.disposables.push(mat);
    });

    this.disposables.push(
      unitBox,
      frontGeo,
      spillGeo,
      bodyMat,
      awningMat,
      apronMat,
      stripeMat,
      spillMat
    );
  }

  /**
   * Manhattan-style roadside illuminated gas stations placed strictly outside barriers.
   * Includes canopy fascia, glowing under-canopy LED deck, structural pillars, pump islands,
   * bright ground apron spill, and registers a dynamic light point for passing car reflections.
   */
  private buildGasStations(track: TrackLayout): void {
    const pts = track.points;
    const stations: Array<{ x: number; y: number; z: number; yaw: number; side: -1 | 1 }> = [];
    const targetFractions = [0.12, 0.30, 0.52, 0.78];

    targetFractions.forEach((frac, idx) => {
      const p = pts[Math.floor(pts.length * frac)];
      if (!p || p.inTunnel || p.district === 'overpass') return;
      const side: -1 | 1 = idx % 2 === 0 ? 1 : -1;
      const offset = track.getBarrierHalfWidth(p) + 10.5;
      stations.push({
        x: p.x + p.nx * side * offset,
        y: p.y,
        z: p.z + p.nz * side * offset,
        yaw: Math.atan2(-p.tx, -p.tz),
        side,
      });
    });

    if (stations.length === 0) return;

    const canopyMat = new THREE.MeshStandardMaterial({
      color: 0xe2e8f0,
      roughness: 0.42,
      metalness: 0.35,
    });
    const fasciaAccentMat = new THREE.MeshStandardMaterial({
      color: 0xdc2626,
      emissive: 0xdc2626,
      emissiveIntensity: 0.95,
      roughness: 0.28,
    });
    const ledDeckMat = new THREE.MeshBasicMaterial({ color: 0xf1f7ff });
    const steelMat = new THREE.MeshStandardMaterial({
      color: 0x475569,
      roughness: 0.45,
      metalness: 0.75,
    });
    const pumpMat = new THREE.MeshStandardMaterial({
      color: 0x1e293b,
      roughness: 0.48,
      metalness: 0.4,
    });
    const pumpScreenMat = new THREE.MeshBasicMaterial({ color: 0xbae6fd });
    const apronMat = new THREE.MeshStandardMaterial({
      color: 0x262d38,
      roughness: 0.65,
      metalness: 0.14,
    });
    const spillMat = new THREE.MeshBasicMaterial({
      color: 0xf4f8ff,
      transparent: true,
      opacity: 0.26,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      polygonOffset: true,
      polygonOffsetFactor: -2,
    });

    const canopyGeo = new THREE.BoxGeometry(9.6, 0.95, 16.4);
    const fasciaGeo = new THREE.BoxGeometry(9.8, 0.26, 16.6);
    const deckGeo = new THREE.PlaneGeometry(8.8, 15.6);
    deckGeo.rotateX(Math.PI * 0.5);
    const pillarGeo = new THREE.CylinderGeometry(0.28, 0.32, 5.2, 8);
    const pumpGeo = new THREE.BoxGeometry(0.85, 1.9, 1.4);
    const screenGeo = new THREE.PlaneGeometry(0.45, 0.28);
    const apronGeo = new THREE.BoxGeometry(12.2, 0.1, 19.6);
    const spillGeo = new THREE.PlaneGeometry(13.0, 20.0);
    spillGeo.rotateX(-Math.PI * 0.5);

    stations.forEach((st) => {
      const g = new THREE.Group();
      g.position.set(st.x, st.y, st.z);
      g.rotation.y = st.yaw;

      const apron = new THREE.Mesh(apronGeo, apronMat);
      apron.position.y = 0.05;
      const spill = new THREE.Mesh(spillGeo, spillMat);
      spill.position.y = 0.11;

      const canopy = new THREE.Mesh(canopyGeo, canopyMat);
      canopy.position.y = 5.45;
      const fascia = new THREE.Mesh(fasciaGeo, fasciaAccentMat);
      fascia.position.y = 5.82;
      const ledDeck = new THREE.Mesh(deckGeo, ledDeckMat);
      ledDeck.position.y = 4.96;

      g.add(apron, spill, canopy, fascia, ledDeck);

      [-2.8, 2.8].forEach((px) => {
        [-4.2, 4.2].forEach((pz) => {
          const col = new THREE.Mesh(pillarGeo, steelMat);
          col.position.set(px, 2.6, pz);
          g.add(col);
        });
      });

      // Dual-sided fuel pump islands
      [-3.6, 3.6].forEach((pz) => {
        const pump = new THREE.Mesh(pumpGeo, pumpMat);
        pump.position.set(0, 1.0, pz);
        const scrL = new THREE.Mesh(screenGeo, pumpScreenMat);
        scrL.position.set(-0.44, 1.35, pz);
        scrL.rotation.y = -Math.PI * 0.5;
        const scrR = new THREE.Mesh(screenGeo, pumpScreenMat);
        scrR.position.set(0.44, 1.35, pz);
        scrR.rotation.y = Math.PI * 0.5;
        g.add(pump, scrL, scrR);
      });

      this.group.add(g);
      // Register overhead canopy white light into the dynamic light pool
      this.lampEntries.push({
        pos: new THREE.Vector3(st.x, st.y + 4.8, st.z),
        isWarm: false,
      });
    });

    this.disposables.push(
      canopyMat,
      fasciaAccentMat,
      ledDeckMat,
      steelMat,
      pumpMat,
      pumpScreenMat,
      apronMat,
      spillMat,
      canopyGeo,
      fasciaGeo,
      deckGeo,
      pillarGeo,
      pumpGeo,
      screenGeo,
      apronGeo,
      spillGeo
    );
  }

  /**
   * Overhead Manhattan traffic signal mast arms & crosswalk zebra stripes at major intersections.
   */
  private buildTrafficSignals(track: TrackLayout): void {
    const pts = track.points;
    const poleMat = new THREE.MeshStandardMaterial({
      color: 0x263040,
      roughness: 0.45,
      metalness: 0.78,
    });
    const housingMat = new THREE.MeshStandardMaterial({
      color: 0x11161d,
      roughness: 0.65,
      metalness: 0.35,
    });
    const redMat = new THREE.MeshBasicMaterial({ color: 0xef4444 });
    const amberMat = new THREE.MeshBasicMaterial({ color: 0xf59e0b });
    const greenMat = new THREE.MeshBasicMaterial({ color: 0x22c55e });
    const dimMat = new THREE.MeshBasicMaterial({ color: 0x1f2937 });
    const crosswalkMat = new THREE.MeshStandardMaterial({
      color: 0xcbd5e1,
      roughness: 0.62,
      metalness: 0.05,
      polygonOffset: true,
      polygonOffsetFactor: -2,
    });

    const poleGeo = new THREE.CylinderGeometry(0.14, 0.19, 6.8, 8);
    const armGeo = new THREE.BoxGeometry(8.5, 0.18, 0.18);
    const headGeo = new THREE.BoxGeometry(0.46, 1.25, 0.38);
    const lensGeo = new THREE.CircleGeometry(0.13, 12);
    const stripeGeo = new THREE.PlaneGeometry(0.68, 3.2);
    stripeGeo.rotateX(-Math.PI * 0.5);

    let count = 0;
    for (let i = 28; i < pts.length - 20; i += 44) {
      const p = pts[i];
      if (p.inTunnel || p.district === 'overpass') continue;

      const g = new THREE.Group();
      g.position.set(p.x, p.y, p.z);
      g.rotation.y = Math.atan2(-p.tx, -p.tz);
      const hw = track.getBarrierHalfWidth(p);

      // Right-hand mast pole & overhanging arm (strictly clear of driving height at 6.6 m)
      const pole = new THREE.Mesh(poleGeo, poleMat);
      pole.position.set(hw + 0.85, 3.4, 0);
      const arm = new THREE.Mesh(armGeo, poleMat);
      arm.position.set(hw - 3.2, 6.65, 0);
      g.add(pole, arm);

      const state = count % 4; // 0,1 green, 2 amber, 3 red for varied midnight city signals
      [-1.4, -5.2].forEach((offsetX) => {
        const hx = hw + offsetX;
        const head = new THREE.Mesh(headGeo, housingMat);
        head.position.set(hx, 6.18, 0);
        g.add(head);

        const lenses: Array<[number, THREE.Material]> = [
          [0.34, state === 3 ? redMat : dimMat],
          [0.0, state === 2 ? amberMat : dimMat],
          [-0.34, state < 2 ? greenMat : dimMat],
        ];
        lenses.forEach(([ly, mat]) => {
          const lFront = new THREE.Mesh(lensGeo, mat);
          lFront.position.set(hx, 6.18 + ly, 0.195);
          const lBack = new THREE.Mesh(lensGeo, mat);
          lBack.position.set(hx, 6.18 + ly, -0.195);
          lBack.rotation.y = Math.PI;
          g.add(lFront, lBack);
        });
      });

      // Painted crosswalk zebra bars across the asphalt beneath the signal
      const numBars = Math.floor((hw * 1.75) / 1.85);
      for (let b = 0; b < numBars; b++) {
        const bx = -hw * 0.82 + b * 1.95;
        const bar = new THREE.Mesh(stripeGeo, crosswalkMat);
        bar.position.set(bx, 0.042, 0);
        g.add(bar);
      }

      this.group.add(g);
      count += 1;
    }

    this.disposables.push(
      poleMat,
      housingMat,
      redMat,
      amberMat,
      greenMat,
      dimMat,
      crosswalkMat,
      poleGeo,
      armGeo,
      headGeo,
      lensGeo,
      stripeGeo
    );
  }

  /**
   * Roadside street furniture: bollards, lit glass bus shelters, benches & trash bins.
   */
  private buildStreetFurniture(track: TrackLayout, textures: ProceduralTextureSet): void {
    const pts = track.points;
    const bollards: Array<{ x: number; y: number; z: number }> = [];
    const shelters: Array<{ x: number; y: number; z: number; yaw: number; side: -1 | 1 }> = [];
    const benches: Array<{ x: number; y: number; z: number; yaw: number }> = [];

    for (let i = 1; i < pts.length - 1; i += 2) {
      const p = pts[i];
      if (p.inTunnel || p.district === 'overpass') continue;
      const yaw = Math.atan2(-p.tx, -p.tz);
      const dist = track.getBarrierHalfWidth(p) + 1.45;
      for (const side of [-1, 1] as const) {
        bollards.push({
          x: p.x + p.nx * side * dist,
          y: p.y + 0.68,
          z: p.z + p.nz * side * dist,
        });
        if (i % 16 === 7) {
          shelters.push({
            x: p.x + p.nx * side * (track.getBarrierHalfWidth(p) + 3.2),
            y: p.y + 0.24,
            z: p.z + p.nz * side * (track.getBarrierHalfWidth(p) + 3.2),
            yaw,
            side,
          });
        } else if (i % 10 === 3) {
          benches.push({
            x: p.x + p.nx * side * (track.getBarrierHalfWidth(p) + 3.6),
            y: p.y + 0.24,
            z: p.z + p.nz * side * (track.getBarrierHalfWidth(p) + 3.6),
            yaw,
          });
        }
      }
    }

    const dummy = new THREE.Object3D();

    if (bollards.length > 0) {
      const postGeo = new THREE.CylinderGeometry(0.08, 0.1, 0.9, 6);
      const postMat = new THREE.MeshStandardMaterial({
        color: 0x334155,
        roughness: 0.48,
        metalness: 0.72,
      });
      const bandGeo = new THREE.CylinderGeometry(0.085, 0.085, 0.12, 6);
      const bandMat = new THREE.MeshStandardMaterial({
        color: 0xe2e8f0,
        roughness: 0.25,
        metalness: 0.25,
      });
      const posts = new THREE.InstancedMesh(postGeo, postMat, bollards.length);
      const bands = new THREE.InstancedMesh(bandGeo, bandMat, bollards.length);
      bollards.forEach((b, i) => {
        dummy.position.set(b.x, b.y, b.z);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        posts.setMatrixAt(i, dummy.matrix);

        dummy.position.set(b.x, b.y + 0.28, b.z);
        dummy.updateMatrix();
        bands.setMatrixAt(i, dummy.matrix);
      });
      posts.instanceMatrix.needsUpdate = true;
      bands.instanceMatrix.needsUpdate = true;
      posts.computeBoundingSphere();
      bands.computeBoundingSphere();
      this.group.add(posts, bands);
      this.disposables.push(postGeo, postMat, bandGeo, bandMat);
    }

    if (shelters.length > 0) {
      const roofGeo = new THREE.BoxGeometry(1.75, 0.14, 3.6);
      const frameMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.4, metalness: 0.75 });
      const adGeo = new THREE.PlaneGeometry(1.1, 1.9);
      const adMat = new THREE.MeshStandardMaterial({
        map: textures.billboards[0],
        emissive: 0xffffff,
        emissiveMap: textures.billboards[0],
        emissiveIntensity: 0.78,
        roughness: 0.25,
      });
      const roofMesh = new THREE.InstancedMesh(roofGeo, frameMat, shelters.length);
      const adMesh = new THREE.InstancedMesh(adGeo, adMat, shelters.length);
      shelters.forEach((sh, i) => {
        dummy.position.set(sh.x, sh.y + 2.45, sh.z);
        dummy.rotation.set(0, sh.yaw, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        roofMesh.setMatrixAt(i, dummy.matrix);

        dummy.position.set(sh.x, sh.y + 1.25, sh.z);
        dummy.rotation.set(0, sh.yaw + (sh.side === 1 ? -Math.PI * 0.5 : Math.PI * 0.5), 0);
        dummy.updateMatrix();
        adMesh.setMatrixAt(i, dummy.matrix);
      });
      roofMesh.instanceMatrix.needsUpdate = true;
      adMesh.instanceMatrix.needsUpdate = true;
      roofMesh.computeBoundingSphere();
      adMesh.computeBoundingSphere();
      this.group.add(roofMesh, adMesh);
      this.disposables.push(roofGeo, frameMat, adGeo, adMat);
    }

    if (benches.length > 0) {
      const benchGeo = new THREE.BoxGeometry(0.6, 0.48, 2.0);
      const benchMat = new THREE.MeshStandardMaterial({
        color: 0x4b3b2c,
        roughness: 0.86,
        metalness: 0.08,
      });
      const benchMesh = new THREE.InstancedMesh(benchGeo, benchMat, benches.length);
      benches.forEach((bn, i) => {
        dummy.position.set(bn.x, bn.y + 0.26, bn.z);
        dummy.rotation.set(0, bn.yaw, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        benchMesh.setMatrixAt(i, dummy.matrix);
      });
      benchMesh.instanceMatrix.needsUpdate = true;
      benchMesh.computeBoundingSphere();
      this.group.add(benchMesh);
      this.disposables.push(benchGeo, benchMat);
    }
  }

  private buildOverpassBridge(track: TrackLayout, sampleIdx: number): void {
    const p = track.points[Math.min(track.points.length - 1, Math.max(0, sampleIdx))];
    if (!p || p.inTunnel) return;

    const span = track.getBarrierHalfWidth(p) * 2 + 12;
    const g = new THREE.Group();
    g.position.set(p.x, p.y, p.z);
    g.rotation.y = Math.atan2(-p.tx, -p.tz);

    const concreteMat = new THREE.MeshStandardMaterial({
      color: 0x263143,
      roughness: 0.82,
      metalness: 0.18,
    });
    const soffitLightMat = new THREE.MeshBasicMaterial({ color: 0xcbd5e1 });
    const railMat = new THREE.MeshStandardMaterial({
      color: 0x475569,
      roughness: 0.4,
      metalness: 0.72,
    });

    const deckGeo = new THREE.BoxGeometry(span, 2.1, 7.6);
    const deck = new THREE.Mesh(deckGeo, concreteMat);
    deck.position.set(0, 10.6, 0);
    g.add(deck);

    const railGeo = new THREE.BoxGeometry(span, 1.1, 0.35);
    [-3.7, 3.7].forEach((rz) => {
      const r = new THREE.Mesh(railGeo, railMat);
      r.position.set(0, 12.1, rz);
      g.add(r);
    });

    const pierGeo = new THREE.BoxGeometry(2.4, 10.0, 4.6);
    [-(span * 0.5 - 2.6), span * 0.5 - 2.6].forEach((px) => {
      const pier = new THREE.Mesh(pierGeo, concreteMat);
      pier.position.set(px, 5.0, 0);
      g.add(pier);
    });

    const lightStripGeo = new THREE.BoxGeometry(span * 0.76, 0.14, 0.25);
    const strip = new THREE.Mesh(lightStripGeo, soffitLightMat);
    strip.position.set(0, 9.52, 2.8);
    const strip2 = new THREE.Mesh(lightStripGeo, soffitLightMat);
    strip2.position.set(0, 9.52, -2.8);
    g.add(strip, strip2);

    this.group.add(g);
    this.disposables.push(concreteMat, soffitLightMat, railMat, deckGeo, railGeo, pierGeo, lightStripGeo);
  }

  private buildBillboards(track: TrackLayout, textures: ProceduralTextureSet): void {
    const pts = track.points;
    const frameMat = new THREE.MeshStandardMaterial({
      color: 0x1e293b,
      roughness: 0.55,
      metalness: 0.7,
    });
    const postGeo = new THREE.BoxGeometry(0.45, 11.5, 0.45);
    const boardBackGeo = new THREE.BoxGeometry(10.8, 5.6, 0.32);
    const screenGeo = new THREE.PlaneGeometry(10.2, 5.0);
    const screenMats = textures.billboards.map(
      (tex) =>
        new THREE.MeshStandardMaterial({
          map: tex,
          emissive: 0xffffff,
          emissiveMap: tex,
          emissiveIntensity: 0.92,
          roughness: 0.26,
          metalness: 0.12,
        })
    );
    this.disposables.push(frameMat, postGeo, boardBackGeo, screenGeo, ...screenMats);

    let boardIdx = 0;
    for (let i = 10; i < pts.length - 10; i += 20) {
      const p = pts[i];
      if (p.inTunnel || p.district === 'overpass') continue;
      const side = boardIdx % 2 === 0 ? 1 : -1;
      const dist = track.getBarrierHalfWidth(p) + 6.8;
      const bx = p.x + p.nx * side * dist;
      const bz = p.z + p.nz * side * dist;

      const g = new THREE.Group();
      g.position.set(bx, p.y, bz);
      const trackYaw = Math.atan2(-p.tx, -p.tz);
      g.rotation.y = trackYaw + side * 0.46;

      const post = new THREE.Mesh(postGeo, frameMat);
      post.position.set(0, 5.75, 0);
      const back = new THREE.Mesh(boardBackGeo, frameMat);
      back.position.set(0, 11.8, 0);
      const screen = new THREE.Mesh(screenGeo, screenMats[boardIdx % screenMats.length]);
      screen.position.set(0, 11.8, 0.2);

      g.add(post, back, screen);
      this.group.add(g);
      boardIdx += 1;
    }
  }

  private buildStreetLamps(track: TrackLayout): void {
    const pts = track.points;
    const coolCoords: Array<{ x: number; y: number; z: number; yaw: number; side: -1 | 1 }> = [];
    const warmCoords: Array<{ x: number; y: number; z: number; yaw: number; side: -1 | 1 }> = [];

    for (let i = 2; i < pts.length - 1; i += 5) {
      const p = pts[i];
      if (p.inTunnel) continue;
      const yaw = Math.atan2(-p.tx, -p.tz);
      const hw = track.getBarrierHalfWidth(p);
      // Warm amber sodium lamps on Boulevard & Waterfront Bridge (reflecting richly on wet asphalt & ocean waves)
      const isWarm =
        p.district === 'boulevard' ||
        p.district === 'overpass' ||
        (p.district === 'downtown' && i % 10 === 2);

      for (const side of [-1, 1] as const) {
        const dist = hw + 0.95;
        const entry = {
          x: p.x + p.nx * side * dist,
          y: p.y,
          z: p.z + p.nz * side * dist,
          yaw,
          side,
        };
        if (isWarm) warmCoords.push(entry);
        else coolCoords.push(entry);
      }
    }

    const dummy = new THREE.Object3D();
    const poleGeo = new THREE.CylinderGeometry(0.11, 0.16, 8.2, 6);
    const poleMat = new THREE.MeshStandardMaterial({
      color: 0x334155,
      roughness: 0.50,
      metalness: 0.74,
    });
    const armGeo = new THREE.BoxGeometry(2.6, 0.14, 0.18);
    const lampHeadGeo = new THREE.BoxGeometry(1.15, 0.16, 0.34);
    const lampHeadCoolMat = new THREE.MeshBasicMaterial({ color: 0xf1f6fd });
    const lampHeadWarmMat = new THREE.MeshBasicMaterial({ color: 0xffc675 });
    this.lampHeadCoolMat = lampHeadCoolMat;
    this.lampHeadWarmMat = lampHeadWarmMat;
    const poolGeo = new THREE.PlaneGeometry(9.6, 9.6);
    poolGeo.rotateX(-Math.PI * 0.5);

    const buildBatch = (
      list: typeof coolCoords,
      headMat: THREE.MeshBasicMaterial,
      poolMat: THREE.MeshBasicMaterial,
      isWarm: boolean
    ) => {
      if (list.length === 0) return;
      const poles = new THREE.InstancedMesh(poleGeo, poleMat, list.length);
      const arms = new THREE.InstancedMesh(armGeo, poleMat, list.length);
      const heads = new THREE.InstancedMesh(lampHeadGeo, headMat, list.length);
      const pools = new THREE.InstancedMesh(poolGeo, poolMat, list.length);

      list.forEach((c, i) => {
        dummy.position.set(c.x, c.y + 4.1, c.z);
        dummy.rotation.set(0, c.yaw, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        poles.setMatrixAt(i, dummy.matrix);

        const cosY = Math.cos(c.yaw);
        const sinY = Math.sin(c.yaw);
        const armOffset = -c.side * 1.25;
        dummy.position.set(c.x + cosY * armOffset, c.y + 8.12, c.z - sinY * armOffset);
        dummy.rotation.set(0, c.yaw, c.side * 0.08);
        dummy.updateMatrix();
        arms.setMatrixAt(i, dummy.matrix);

        const headOffset = -c.side * 2.25;
        const hx = c.x + cosY * headOffset;
        const hz = c.z - sinY * headOffset;
        dummy.position.set(hx, c.y + 8.18, hz);
        dummy.rotation.set(0, c.yaw, 0);
        dummy.updateMatrix();
        heads.setMatrixAt(i, dummy.matrix);

        this.lampEntries.push({
          pos: new THREE.Vector3(hx, c.y + 7.6, hz),
          isWarm,
        });

        const poolOffset = -c.side * 3.3;
        dummy.position.set(c.x + cosY * poolOffset, c.y + 0.032, c.z - sinY * poolOffset);
        dummy.rotation.set(0, c.yaw, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        pools.setMatrixAt(i, dummy.matrix);
      });

      [poles, arms, heads, pools].forEach((m) => {
        m.instanceMatrix.needsUpdate = true;
        m.computeBoundingSphere();
        this.group.add(m);
      });
    };

    buildBatch(coolCoords, lampHeadCoolMat, this.lampPoolCoolMat, false);
    buildBatch(warmCoords, lampHeadWarmMat, this.lampPoolWarmMat, true);

    this.disposables.push(poleGeo, poleMat, armGeo, lampHeadGeo, lampHeadCoolMat, lampHeadWarmMat, poolGeo);
  }

  private buildCornerChevrons(track: TrackLayout, textures: ProceduralTextureSet): void {
    const pts = track.points;
    const chevrons: Array<{ x: number; y: number; z: number; yaw: number; flip: boolean }> = [];

    for (let i = 4; i < pts.length - 4; i += 3) {
      const p = pts[i];
      if (Math.abs(p.curvature) > 0.0038) {
        const outsideSide = p.curvature > 0 ? -1 : 1;
        const dist = track.getBarrierHalfWidth(p) + 0.42;
        chevrons.push({
          x: p.x + p.nx * outsideSide * dist,
          y: p.y,
          z: p.z + p.nz * outsideSide * dist,
          yaw: Math.atan2(-p.tx, -p.tz) + (outsideSide === 1 ? -0.35 : 0.35),
          flip: p.curvature < 0,
        });
      }
    }

    if (chevrons.length === 0) return;

    const panelGeo = new THREE.BoxGeometry(1.7, 0.92, 0.14);
    const panelMat = new THREE.MeshStandardMaterial({
      map: textures.chevronMap,
      emissive: 0xf59e0b,
      emissiveMap: textures.chevronMap,
      emissiveIntensity: 0.95,
      roughness: 0.30,
    });
    const postGeo = new THREE.BoxGeometry(0.12, 1.5, 0.12);
    const postMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.7 });

    const panels = new THREE.InstancedMesh(panelGeo, panelMat, chevrons.length);
    const posts = new THREE.InstancedMesh(postGeo, postMat, chevrons.length);
    const dummy = new THREE.Object3D();

    chevrons.forEach((c, i) => {
      dummy.position.set(c.x, c.y + 1.85, c.z);
      dummy.rotation.set(0, c.yaw + (c.flip ? Math.PI : 0), 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      panels.setMatrixAt(i, dummy.matrix);

      dummy.position.set(c.x, c.y + 0.75, c.z);
      dummy.rotation.set(0, c.yaw, 0);
      dummy.updateMatrix();
      posts.setMatrixAt(i, dummy.matrix);
    });
    panels.instanceMatrix.needsUpdate = true;
    posts.instanceMatrix.needsUpdate = true;
    panels.computeBoundingSphere();
    posts.computeBoundingSphere();

    this.group.add(panels, posts);
    this.disposables.push(panelGeo, panelMat, postGeo, postMat);
  }

  private buildObstacles(track: TrackLayout, textures: ProceduralTextureSet): void {
    const mat = new THREE.MeshStandardMaterial({
      map: textures.hazardMap,
      roughness: 0.65,
      metalness: 0.2,
    });
    const beaconMat = new THREE.MeshBasicMaterial({ color: 0xf59e0b });
    this.disposables.push(mat, beaconMat);

    track.obstacles.forEach((ob) => {
      const geo = new THREE.BoxGeometry(ob.halfWidth * 2, ob.height, ob.halfDepth * 2);
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(ob.x, (ob.y ?? 0) + ob.height * 0.5, ob.z);
      mesh.rotation.y = ob.yaw;
      mesh.castShadow = true;
      mesh.receiveShadow = true;

      const stripGeo = new THREE.BoxGeometry(ob.halfWidth * 2 + 0.08, 0.14, ob.halfDepth * 2 + 0.08);
      const strip = new THREE.Mesh(stripGeo, beaconMat);
      strip.position.set(0, ob.height * 0.5 - 0.12, 0);
      mesh.add(strip);

      this.group.add(mesh);
      this.disposables.push(geo, stripGeo);
    });
  }

  public dispose(): void {
    this.waterfrontWater.dispose();
    this.disposables.forEach((d) => d.dispose());
  }
}
