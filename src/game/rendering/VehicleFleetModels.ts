import * as THREE from 'three';
import type { VehicleConfig } from '../config/vehicleConfig';
import type { PoliceOfficerRig } from './PoliceOfficerRig';
import {
  addDetailedCockpitInterior,
  addWheelArchFlares,
  buildBeveledAeroShape,
  buildHighDetailWheels,
  createHoneycombGrilleTexture,
  type GeoMaterialPalette,
} from './VehicleGeoHelpers';
import type { VehicleVisualConfig } from './VehicleVisualConfig';

export interface LoftStation {
  z: number;
  halfWidthLow: number;
  halfWidthMid: number;
  halfWidthTop: number;
  yBottom: number;
  yShoulder: number;
  yCenterTop: number;
  crestDip?: number;
}

export interface FleetModelMats extends GeoMaterialPalette {
  glassMat: THREE.MeshPhysicalMaterial;
  brushedTitaniumMat: THREE.MeshStandardMaterial;
  chromeReflectorMat: THREE.MeshStandardMaterial;
  headGlassLensMat: THREE.MeshPhysicalMaterial;
  headlightLedMat: THREE.MeshStandardMaterial;
  tailBladeMat: THREE.MeshStandardMaterial;
  tailDotMat: THREE.MeshStandardMaterial;
  brakeBarMat: THREE.MeshStandardMaterial;
  reverseLightMat: THREE.MeshStandardMaterial;
}

export interface PoliceLightbarRig {
  update: (timeSec: number, active: boolean, isDestroyed: boolean, playerDistSq: number) => void;
}

export interface BuiltFleetModel {
  exhaustLocalOffsets: THREE.Vector3[];
  exhaustTipLocalZ: number;
  wheels: Array<{ hubPivot: THREE.Group; spinGroup: THREE.Group }>;
  disposables: Array<THREE.BufferGeometry | THREE.Material | THREE.Texture>;
  headlightPos: { x: number; y: number; z: number };
  policeLightbar?: PoliceLightbarRig;
  officerRig?: PoliceOfficerRig;
}

export function buildLoftedShell(stations: LoftStation[], uSteps = 28): THREE.BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let s = 0; s < stations.length; s++) {
    const st = stations[s];
    const vCoord = s / (stations.length - 1);
    const crestAmp = st.crestDip ?? 0.032;

    for (let u = 0; u <= uSteps; u++) {
      const frac = u / uSteps;
      const theta = -Math.PI * 0.5 + frac * Math.PI * 2;
      const side = Math.cos(theta);
      const vert = Math.sin(theta);

      let x = 0;
      let y = 0;

      if (vert < 0) {
        const t = 1 + vert;
        const w = THREE.MathUtils.lerp(st.halfWidthLow * 0.92, st.halfWidthMid, Math.pow(t, 0.55));
        x = Math.sign(side) * Math.pow(Math.abs(side), 0.72) * w;
        y = THREE.MathUtils.lerp(st.yBottom, st.yShoulder * 0.58 + st.yBottom * 0.42, Math.pow(t, 0.7));
      } else {
        const t = vert;
        const bulge = Math.sin(t * Math.PI) * 0.055;
        const w = THREE.MathUtils.lerp(st.halfWidthMid, st.halfWidthTop, Math.pow(t, 1.32)) + bulge;
        x = Math.sign(side) * Math.pow(Math.abs(side), 0.76) * w;

        const absSide = Math.abs(side);
        const crestLift = Math.sin(absSide * Math.PI) * crestAmp * Math.pow(t, 0.78);
        const yMid = st.yShoulder * 0.58 + st.yBottom * 0.42;
        y = THREE.MathUtils.lerp(yMid, st.yCenterTop + crestLift, Math.pow(t, 0.80));
      }

      positions.push(x, y, st.z);
      uvs.push(frac * 2, vCoord * 2);
    }
  }

  const ring = uSteps + 1;
  for (let s = 0; s < stations.length - 1; s++) {
    for (let u = 0; u < uSteps; u++) {
      const a = s * ring + u;
      const b = (s + 1) * ring + u;
      const c = (s + 1) * ring + (u + 1);
      const d = s * ring + (u + 1);
      indices.push(a, d, b, b, d, c);
    }
  }

  const frontCenterIdx = positions.length / 3;
  const st0 = stations[0];
  positions.push(0, (st0.yBottom + st0.yCenterTop) * 0.5, st0.z);
  uvs.push(0.5, 0.5);
  for (let u = 0; u < uSteps; u++) {
    indices.push(frontCenterIdx, u, u + 1);
  }

  const rearCenterIdx = positions.length / 3;
  const stLast = stations[stations.length - 1];
  const lastBase = (stations.length - 1) * ring;
  positions.push(0, (stLast.yBottom + stLast.yCenterTop) * 0.5, stLast.z);
  uvs.push(0.5, 0.5);
  for (let u = 0; u < uSteps; u++) {
    indices.push(rearCenterIdx, lastBase + u + 1, lastBase + u);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

export function createCustomPlateTexture(text: string, bgHex = '#eef3f8', fgHex = '#0f172a', accentHex = '#1d4ed8'): THREE.Texture {
  if (typeof document === 'undefined') {
    const tex = new THREE.DataTexture(new Uint8Array([226, 232, 240, 255]), 1, 1, THREE.RGBAFormat);
    tex.needsUpdate = true;
    return tex;
  }
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 64;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = bgHex;
  ctx.fillRect(0, 0, 256, 64);
  ctx.fillStyle = accentHex;
  ctx.fillRect(0, 0, 22, 64);
  ctx.strokeStyle = '#334155';
  ctx.lineWidth = 3;
  ctx.strokeRect(2, 2, 252, 60);
  ctx.fillStyle = fgHex;
  ctx.font = 'bold 34px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, 138, 34);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createRileyNumberTexture(): THREE.Texture {
  if (typeof document === 'undefined') {
    const tex = new THREE.DataTexture(new Uint8Array([20, 124, 209, 255]), 1, 1, THREE.RGBAFormat);
    tex.needsUpdate = true;
    return tex;
  }
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#147cd1';
  ctx.fillRect(0, 0, 256, 128);
  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(8, 10, 74, 108);
  ctx.fillStyle = '#0f172a';
  ctx.font = '900 italic 66px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('01', 45, 68);
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 32px sans-serif';
  ctx.fillText('DP-01', 168, 66);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * VEHICLE 2 — ROJO DIVA V12 (Sheet: 1798576842964_d2a1c1fc.jpg)
 * Sculpted razor-low Italian V12 wedge: contoured hexagonal grille mesh, red chin fangs,
 * tapered center roof snorkel, sculpted side Y-intakes, louvered engine bay, SVJ wing,
 * triple-chevron Y LED taillights, twin high center exhausts & Y-mesh forged wheels.
 */
export function buildRojoDivaModel(
  chassisPivot: THREE.Group,
  bodyGroup: THREE.Group,
  cfg: VehicleConfig,
  mats: FleetModelMats,
  visualConfig: VehicleVisualConfig
): BuiltFleetModel {
  const disposables: Array<THREE.BufferGeometry | THREE.Material | THREE.Texture> = [];

  const hexMeshTex = createHoneycombGrilleTexture(8, 2);
  const hexMeshMat = new THREE.MeshStandardMaterial({
    map: hexMeshTex,
    roughness: 0.52,
    metalness: 0.38,
  });
  const seatAccentMat = new THREE.MeshStandardMaterial({ color: 0xb91c1c, roughness: 0.8 });
  disposables.push(hexMeshTex, hexMeshMat, seatAccentMat);

  const stations: LoftStation[] = [
    { z: -2.38, halfWidthLow: 0.78, halfWidthMid: 0.88, halfWidthTop: 0.66, yBottom: -0.18, yShoulder: -0.02, yCenterTop: 0.02, crestDip: 0.02 },
    { z: -2.14, halfWidthLow: 0.90, halfWidthMid: 1.01, halfWidthTop: 0.87, yBottom: -0.20, yShoulder: 0.12, yCenterTop: 0.13, crestDip: 0.035 },
    { z: -1.78, halfWidthLow: 0.96, halfWidthMid: 1.06, halfWidthTop: 0.95, yBottom: -0.21, yShoulder: 0.23, yCenterTop: 0.22, crestDip: 0.042 },
    { z: -1.36, halfWidthLow: 0.98, halfWidthMid: 1.08, halfWidthTop: 0.95, yBottom: -0.21, yShoulder: 0.31, yCenterTop: 0.28, crestDip: 0.042 },
    { z: -0.78, halfWidthLow: 0.96, halfWidthMid: 1.04, halfWidthTop: 0.90, yBottom: -0.21, yShoulder: 0.34, yCenterTop: 0.33, crestDip: 0.03 },
    { z: -0.08, halfWidthLow: 0.96, halfWidthMid: 1.03, halfWidthTop: 0.88, yBottom: -0.21, yShoulder: 0.37, yCenterTop: 0.37, crestDip: 0.025 },
    { z: 0.62,  halfWidthLow: 1.00, halfWidthMid: 1.12, halfWidthTop: 0.96, yBottom: -0.21, yShoulder: 0.45, yCenterTop: 0.44, crestDip: 0.032 },
    { z: 1.28,  halfWidthLow: 1.02, halfWidthMid: 1.15, halfWidthTop: 1.01, yBottom: -0.20, yShoulder: 0.50, yCenterTop: 0.48, crestDip: 0.032 },
    { z: 1.96,  halfWidthLow: 0.98, halfWidthMid: 1.08, halfWidthTop: 0.94, yBottom: -0.17, yShoulder: 0.49, yCenterTop: 0.48, crestDip: 0.02 },
    { z: 2.34,  halfWidthLow: 0.90, halfWidthMid: 1.00, halfWidthTop: 0.88, yBottom: -0.08, yShoulder: 0.45, yCenterTop: 0.44, crestDip: 0.01 },
  ];
  const bodyGeo = buildLoftedShell(stations, 28);
  const body = new THREE.Mesh(bodyGeo, mats.bodyPaintMat);
  body.castShadow = true;
  body.receiveShadow = true;
  bodyGroup.add(body);
  disposables.push(bodyGeo);

  // Sculpted wheel arch eyebrow flares & dark recessed wheel well liners
  addWheelArchFlares(bodyGroup, cfg, mats.bodyPaintMat, mats.trimMat, disposables, {
    flareRadiusScale: 1.17,
    archThickness: 0.04,
  });

  // Angular stealth glass canopy + cockpit interior
  const canopyGeo = buildLoftedShell([
    { z: -1.08, halfWidthLow: 0.78, halfWidthMid: 0.75, halfWidthTop: 0.60, yBottom: 0.30, yShoulder: 0.36, yCenterTop: 0.38 },
    { z: -0.58, halfWidthLow: 0.76, halfWidthMid: 0.72, halfWidthTop: 0.56, yBottom: 0.32, yShoulder: 0.58, yCenterTop: 0.69 },
    { z: -0.04, halfWidthLow: 0.72, halfWidthMid: 0.68, halfWidthTop: 0.52, yBottom: 0.35, yShoulder: 0.65, yCenterTop: 0.75 },
    { z: 0.58,  halfWidthLow: 0.68, halfWidthMid: 0.62, halfWidthTop: 0.46, yBottom: 0.39, yShoulder: 0.61, yCenterTop: 0.67 },
    { z: 1.24,  halfWidthLow: 0.56, halfWidthMid: 0.50, halfWidthTop: 0.38, yBottom: 0.44, yShoulder: 0.52, yCenterTop: 0.55 },
  ], 18);
  bodyGroup.add(new THREE.Mesh(canopyGeo, mats.glassMat));

  addDetailedCockpitInterior(bodyGroup, mats.interiorMat, seatAccentMat, mats.trimMat, disposables, {
    baseY: 0.31,
    seatZ: 0.08,
  });

  // Tapered beveled roof cap + unmistakable tapered wedge central roof snorkel scoop
  const roofCapGeo = buildBeveledAeroShape(
    [
      [-0.44, -0.44],
      [0.44, -0.44],
      [0.36, 0.44],
      [-0.36, 0.44],
    ],
    0.055,
    0.014,
    0.014
  );
  roofCapGeo.rotateX(Math.PI * 0.5);
  const roofCap = new THREE.Mesh(roofCapGeo, mats.bodyPaintMat);
  roofCap.position.set(0, 0.725, -0.02);

  const snorkelGeo = buildBeveledAeroShape(
    [
      [-0.30, 0.0],
      [0.28, 0.0],
      [0.30, 0.075],
      [0.06, 0.125],
      [-0.26, 0.11],
    ],
    0.28,
    0.014,
    0.012
  );
  snorkelGeo.rotateY(-Math.PI * 0.5);
  const snorkel = new THREE.Mesh(snorkelGeo, mats.bodyPaintMat);
  snorkel.position.set(0, 0.78, 0.24);
  const snorkelMouthGeo = new THREE.BoxGeometry(0.24, 0.065, 0.04);
  const snorkelMouth = new THREE.Mesh(snorkelMouthGeo, hexMeshMat);
  snorkelMouth.position.set(0, 0.79, -0.045);
  bodyGroup.add(roofCap, snorkel, snorkelMouth);
  disposables.push(canopyGeo, roofCapGeo, snorkelGeo, snorkelMouthGeo);

  // Twin front hood vents + swept wedge carbon front splitter w/ outer crimson chin fangs + honeycomb grille
  const nostrilGeo = buildBeveledAeroShape(
    [
      [-0.14, -0.22],
      [0.14, -0.18],
      [0.10, 0.22],
      [-0.10, 0.22],
    ],
    0.024,
    0.006,
    0.006
  );
  nostrilGeo.rotateX(Math.PI * 0.5);
  [-0.30, 0.30].forEach((nx) => {
    const n = new THREE.Mesh(nostrilGeo, hexMeshMat);
    n.position.set(nx, 0.205, -1.78);
    n.rotation.set(0.24, nx > 0 ? -0.14 : 0.14, 0);
    bodyGroup.add(n);
  });

  const splitterGeo = buildBeveledAeroShape(
    [
      [-1.02, 0.16],
      [-0.84, -0.24],
      [0.0, -0.32],
      [0.84, -0.24],
      [1.02, 0.16],
    ],
    0.036,
    0.008,
    0.008
  );
  splitterGeo.rotateX(Math.PI * 0.5);
  const frontLip = new THREE.Mesh(splitterGeo, mats.carbonMat);
  frontLip.position.set(0, -0.215, -2.24);

  // Sculpted carbon front splitter w/ upturned corner endplates + recessed dark radiator backing
  const frontBackGeo = new THREE.BoxGeometry(1.76, 0.21, 0.14);
  const frontBack = new THREE.Mesh(frontBackGeo, mats.trimMat);
  frontBack.position.set(0, -0.095, -2.30);

  const frontGrilleGeo = buildBeveledAeroShape(
    [
      [-0.86, -0.085],
      [0.86, -0.085],
      [0.78, 0.085],
      [-0.78, 0.085],
    ],
    0.045,
    0.006,
    0.006
  );
  const frontGrille = new THREE.Mesh(frontGrilleGeo, hexMeshMat);
  frontGrille.position.set(0, -0.09, -2.352);

  // Sculpted central painted prow nose cone connecting hood smoothly over the split intake
  const noseProwGeo = buildBeveledAeroShape(
    [
      [-0.64, -0.025],
      [0.64, -0.025],
      [0.52, 0.042],
      [-0.52, 0.042],
    ],
    0.10,
    0.012,
    0.010
  );
  const noseProw = new THREE.Mesh(noseProwGeo, mats.bodyPaintMat);
  noseProw.position.set(0, 0.008, -2.365);
  noseProw.rotation.x = 0.26;

  const upperBarGeo = buildBeveledAeroShape(
    [
      [-0.78, 0.04],
      [-0.58, -0.04],
      [0.58, -0.04],
      [0.78, 0.04],
    ],
    0.038,
    0.006,
    0.005
  );
  upperBarGeo.rotateX(Math.PI * 0.5);
  const upperBar = new THREE.Mesh(upperBarGeo, mats.carbonMat);
  upperBar.position.set(0, -0.042, -2.375);

  const dividerGeo = new THREE.BoxGeometry(0.042, 0.175, 0.14);
  [-0.42, 0.42].forEach((dx) => {
    const dv = new THREE.Mesh(dividerGeo, mats.carbonMat);
    dv.position.set(dx, -0.095, -2.355);
    dv.rotation.z = dx > 0 ? -0.26 : 0.26;
    bodyGroup.add(dv);
  });

  // Outer red bumper fangs framing split intake + splitter corner endplates
  const fangFinGeo = buildBeveledAeroShape(
    [
      [-0.08, -0.075],
      [0.08, -0.04],
      [0.04, 0.085],
      [-0.08, 0.05],
    ],
    0.09,
    0.009,
    0.006
  );
  const frontEndplateGeo = buildBeveledAeroShape(
    [
      [-0.16, -0.02],
      [0.14, -0.02],
      [0.10, 0.12],
      [-0.07, 0.07],
    ],
    0.022,
    0.005,
    0.004
  );
  frontEndplateGeo.rotateY(Math.PI * 0.5);
  [-1, 1].forEach((side) => {
    const f = new THREE.Mesh(fangFinGeo, mats.bodyPaintMat);
    f.position.set(side * 0.78, -0.098, -2.31);
    if (side < 0) f.scale.x = -1;
    const ep = new THREE.Mesh(frontEndplateGeo, mats.carbonMat);
    ep.position.set(side * 0.99, -0.16, -2.20);
    ep.rotation.y = side * -0.14;
    bodyGroup.add(f, ep);
  });

  const badgeGeo = new THREE.OctahedronGeometry(0.038, 0);
  const badgeMat = new THREE.MeshStandardMaterial({ color: 0xf59e0b, roughness: 0.22, metalness: 0.88 });
  const badge = new THREE.Mesh(badgeGeo, badgeMat);
  badge.scale.set(0.85, 1.1, 0.35);
  badge.position.set(0, 0.058, -2.39);
  bodyGroup.add(frontLip, frontBack, frontGrille, noseProw, upperBar, badge);
  disposables.push(
    nostrilGeo,
    splitterGeo,
    frontBackGeo,
    frontGrilleGeo,
    noseProwGeo,
    upperBarGeo,
    dividerGeo,
    fangFinGeo,
    frontEndplateGeo,
    badgeGeo,
    badgeMat
  );

  // Signature sharp angular Y-shaped LED headlights recessed into dark front wedge housings
  const hlPodGeo = buildBeveledAeroShape(
    [
      [-0.18, -0.05],
      [0.18, -0.015],
      [0.14, 0.06],
      [-0.12, 0.03],
    ],
    0.12,
    0.008,
    0.006
  );
  const hlLensGeo = buildBeveledAeroShape(
    [
      [-0.17, -0.045],
      [0.17, -0.01],
      [0.13, 0.055],
      [-0.11, 0.025],
    ],
    0.02,
    0.005,
    0.004
  );
  const projGeo = new THREE.SphereGeometry(0.022, 8, 8);
  [-1, 1].forEach((side) => {
    const grp = new THREE.Group();
    grp.position.set(side * 0.72, 0.095, -2.20);
    grp.rotation.set(-0.24, side * -0.28, side * 0.14);
    if (side < 0) grp.scale.x = -1;
    const pocket = new THREE.Mesh(hlPodGeo, mats.trimMat);
    const lens = new THREE.Mesh(hlLensGeo, mats.headGlassLensMat);
    lens.position.set(0, 0, -0.068);
    const p1 = new THREE.Mesh(projGeo, mats.headlightLedMat);
    p1.position.set(-0.04, 0.005, -0.05);
    const p2 = new THREE.Mesh(projGeo, mats.headlightLedMat);
    p2.position.set(0.06, 0.015, -0.048);
    grp.add(pocket, lens, p1, p2);
    bodyGroup.add(grp);

    const yMain = new THREE.CatmullRomCurve3([
      new THREE.Vector3(side * 0.56, 0.075, -2.28),
      new THREE.Vector3(side * 0.76, 0.095, -2.24),
      new THREE.Vector3(side * 0.87, 0.15, -2.12),
    ]);
    const yFork = new THREE.CatmullRomCurve3([
      new THREE.Vector3(side * 0.73, 0.10, -2.245),
      new THREE.Vector3(side * 0.76, 0.16, -2.19),
    ]);
    const g1 = new THREE.TubeGeometry(yMain, 10, 0.013, 6, false);
    const g2 = new THREE.TubeGeometry(yFork, 6, 0.012, 6, false);
    bodyGroup.add(new THREE.Mesh(g1, mats.headlightLedMat), new THREE.Mesh(g2, mats.headlightLedMat));
    disposables.push(g1, g2);
  });
  disposables.push(hlPodGeo, hlLensGeo, projGeo);

  // Sculpted angular hexagonal side intakes, tapered aero skirts & sharp wing mirrors
  const sideIntakeGeo = buildBeveledAeroShape(
    [
      [-0.36, -0.14],
      [0.30, -0.18],
      [0.38, 0.18],
      [-0.18, 0.16],
    ],
    0.09,
    0.012,
    0.010
  );
  sideIntakeGeo.rotateY(Math.PI * 0.5);
  const skirtGeo = buildBeveledAeroShape(
    [
      [-1.16, -0.03],
      [1.16, -0.03],
      [1.10, 0.04],
      [-1.10, 0.04],
    ],
    0.11,
    0.008,
    0.008
  );
  skirtGeo.rotateY(Math.PI * 0.5);
  const mirrorHeadGeo = buildBeveledAeroShape(
    [
      [-0.12, -0.032],
      [0.10, -0.025],
      [0.12, 0.032],
      [-0.08, 0.032],
    ],
    0.085,
    0.01,
    0.008
  );
  mirrorHeadGeo.rotateX(Math.PI * 0.5);
  const doorHandleGeo = new THREE.BoxGeometry(0.042, 0.024, 0.18);
  const sideVaneGeo = new THREE.BoxGeometry(0.055, 0.34, 0.10);
  const stalkGeo = new THREE.BoxGeometry(0.14, 0.026, 0.05);

  [-1, 1].forEach((side) => {
    const intake = new THREE.Mesh(sideIntakeGeo, hexMeshMat);
    intake.position.set(side * 0.99, 0.13, 0.48);
    intake.rotation.y = side * 0.06;
    const vane = new THREE.Mesh(sideVaneGeo, mats.carbonMat);
    vane.position.set(side * 1.02, 0.12, 0.24);
    vane.rotation.set(-0.28, 0, side * 0.09);
    const handle = new THREE.Mesh(doorHandleGeo, mats.glossBlackMat);
    handle.position.set(side * 0.995, 0.28, 0.02);
    const skirt = new THREE.Mesh(skirtGeo, mats.carbonMat);
    skirt.position.set(side * 0.98, -0.20, -0.02);
    const stalk = new THREE.Mesh(stalkGeo, mats.carbonMat);
    stalk.position.set(side * 0.90, 0.40, -0.62);
    stalk.rotation.z = side * 0.25;
    const mirror = new THREE.Mesh(mirrorHeadGeo, mats.bodyPaintMat);
    mirror.position.set(side * 1.03, 0.44, -0.62);
    mirror.rotation.y = side * -0.18;
    bodyGroup.add(intake, vane, handle, skirt, stalk, mirror);
  });
  disposables.push(sideIntakeGeo, skirtGeo, mirrorHeadGeo, doorHandleGeo, sideVaneGeo, stalkGeo);

  // Louvered rear engine bay deck
  const deckGeo = new THREE.BoxGeometry(0.96, 0.04, 1.18);
  const deck = new THREE.Mesh(deckGeo, mats.trimMat);
  deck.position.set(0, 0.49, 1.32);
  bodyGroup.add(deck);
  const louverGeo = buildBeveledAeroShape(
    [
      [-0.17, -0.01],
      [0.17, -0.01],
      [0.15, 0.012],
      [-0.15, 0.012],
    ],
    0.07,
    0.004,
    0.004
  );
  [-0.26, 0.26].forEach((lx) => {
    for (let k = 0; k < 5; k++) {
      const lv = new THREE.Mesh(louverGeo, mats.bodyPaintMat);
      lv.position.set(lx, 0.525, 0.90 + k * 0.20);
      lv.rotation.x = -0.26;
      bodyGroup.add(lv);
    }
  });
  disposables.push(deckGeo, louverGeo);

  // Sculpted recessed rear bumper fascia + twin high central circular exhausts + triple-chevron Y taillights
  const rearFasciaGeo = buildBeveledAeroShape(
    [
      [-0.95, -0.165],
      [0.95, -0.165],
      [0.89, 0.165],
      [-0.89, 0.165],
    ],
    0.11,
    0.012,
    0.008
  );
  const rearFascia = new THREE.Mesh(rearFasciaGeo, hexMeshMat);
  rearFascia.position.set(0, 0.215, 2.305);
  bodyGroup.add(rearFascia);

  const rearUpperCapGeo = buildBeveledAeroShape(
    [
      [-0.92, -0.025],
      [0.92, -0.025],
      [0.84, 0.04],
      [-0.84, 0.04],
    ],
    0.09,
    0.01,
    0.008
  );
  const rearUpperCap = new THREE.Mesh(rearUpperCapGeo, mats.bodyPaintMat);
  rearUpperCap.position.set(0, 0.405, 2.31);
  bodyGroup.add(rearUpperCap);

  const exPipeGeo = new THREE.CylinderGeometry(0.086, 0.086, 0.16, 18);
  exPipeGeo.rotateX(Math.PI * 0.5);
  const exFrameGeo = buildBeveledAeroShape(
    [
      [-0.31, -0.09],
      [0.31, -0.09],
      [0.27, 0.09],
      [-0.27, 0.09],
    ],
    0.07,
    0.008,
    0.006
  );
  const exFrame = new THREE.Mesh(exFrameGeo, mats.carbonMat);
  exFrame.position.set(0, 0.28, 2.325);
  bodyGroup.add(exFrame);
  [-0.20, 0.20].forEach((ex) => {
    const outer = new THREE.Mesh(exPipeGeo, mats.brushedTitaniumMat);
    outer.position.set(ex, 0.28, 2.345);
    const hole = new THREE.Mesh(exPipeGeo, mats.trimMat);
    hole.scale.set(0.76, 0.76, 1.12);
    hole.position.set(ex, 0.28, 2.355);
    bodyGroup.add(outer, hole);
  });

  // Dark recessed taillight bezel pockets framing triple-chevron Y LED blades
  const tlPocketGeo = buildBeveledAeroShape(
    [
      [-0.24, -0.065],
      [0.24, -0.065],
      [0.22, 0.065],
      [-0.22, 0.065],
    ],
    0.04,
    0.006,
    0.005
  );
  [-1, 1].forEach((side) => {
    const pkt = new THREE.Mesh(tlPocketGeo, mats.trimMat);
    pkt.position.set(side * 0.64, 0.31, 2.348);
    bodyGroup.add(pkt);
    for (let c = 0; c < 3; c++) {
      const cx = side * (0.48 + c * 0.16);
      const chevron = new THREE.CatmullRomCurve3([
        new THREE.Vector3(cx + side * 0.045, 0.355, 2.368),
        new THREE.Vector3(cx - side * 0.045, 0.31, 2.378),
        new THREE.Vector3(cx + side * 0.045, 0.265, 2.368),
      ]);
      const g = new THREE.TubeGeometry(chevron, 8, 0.013, 6, false);
      bodyGroup.add(new THREE.Mesh(g, mats.tailBladeMat));
      disposables.push(g);
    }
  });

  const diffTrayGeo = buildBeveledAeroShape(
    [
      [-0.90, -0.15],
      [0.90, -0.15],
      [0.84, 0.14],
      [-0.84, 0.14],
    ],
    0.045,
    0.008,
    0.008
  );
  diffTrayGeo.rotateX(Math.PI * 0.5);
  const diffTray = new THREE.Mesh(diffTrayGeo, mats.carbonMat);
  diffTray.position.set(0, -0.18, 2.22);
  diffTray.rotation.x = -0.12;
  bodyGroup.add(diffTray);

  const diffFinGeo = buildBeveledAeroShape(
    [
      [-0.16, -0.11],
      [0.16, -0.13],
      [0.12, 0.12],
      [-0.12, 0.12],
    ],
    0.032,
    0.005,
    0.005
  );
  diffFinGeo.rotateY(Math.PI * 0.5);
  [-0.76, -0.50, -0.22, 0.22, 0.50, 0.76].forEach((fx) => {
    const fin = new THREE.Mesh(diffFinGeo, mats.carbonMat);
    fin.position.set(fx, -0.06, 2.25);
    fin.rotation.x = -0.10;
    bodyGroup.add(fin);
  });

  const platePocketGeo = buildBeveledAeroShape(
    [
      [-0.31, -0.085],
      [0.31, -0.085],
      [0.29, 0.085],
      [-0.29, 0.085],
    ],
    0.06,
    0.006,
    0.006
  );
  const platePocket = new THREE.Mesh(platePocketGeo, mats.glossBlackMat);
  platePocket.position.set(0, 0.08, 2.345);
  const plateTex = createCustomPlateTexture(visualConfig.plateText, '#eef3f8', '#0f172a', '#b91c1c');
  const plateMat = new THREE.MeshStandardMaterial({
    map: plateTex,
    emissive: 0xe2e8f0,
    emissiveMap: plateTex,
    emissiveIntensity: 0.20,
    roughness: 0.4,
  });
  const plateGeo = new THREE.PlaneGeometry(0.52, 0.13);
  const plate = new THREE.Mesh(plateGeo, plateMat);
  plate.position.set(0, 0.08, 2.382);
  bodyGroup.add(platePocket, plate);
  disposables.push(
    rearFasciaGeo,
    rearUpperCapGeo,
    exFrameGeo,
    exPipeGeo,
    tlPocketGeo,
    diffTrayGeo,
    diffFinGeo,
    platePocketGeo,
    plateTex,
    plateMat,
    plateGeo
  );

  // Beveled SVJ-style carbon airfoil + sculpted red endplates + swept pylons
  const wingGeo = buildBeveledAeroShape(
    [
      [-0.16, 0.012],
      [0.0, 0.026],
      [0.16, 0.006],
      [0.14, -0.012],
      [-0.16, -0.01],
    ],
    2.06,
    0.01,
    0.008
  );
  wingGeo.rotateY(-Math.PI * 0.5);
  const wing = new THREE.Mesh(wingGeo, mats.carbonMat);
  wing.position.set(0, 0.79, 2.12);
  wing.rotation.x = 0.08;
  wing.castShadow = true;

  const endGeo = buildBeveledAeroShape(
    [
      [-0.20, -0.09],
      [0.18, -0.07],
      [0.16, 0.09],
      [-0.14, 0.10],
    ],
    0.028,
    0.006,
    0.006
  );
  endGeo.rotateY(Math.PI * 0.5);
  const pylonGeo = buildBeveledAeroShape(
    [
      [-0.08, -0.17],
      [0.04, -0.17],
      [0.11, 0.17],
      [0.0, 0.18],
    ],
    0.028,
    0.005,
    0.005
  );
  pylonGeo.rotateY(Math.PI * 0.5);
  [-1.04, 1.04].forEach((sx) => {
    const ep = new THREE.Mesh(endGeo, mats.bodyPaintMat);
    ep.position.set(sx, 0.77, 2.12);
    bodyGroup.add(ep);
  });
  [-0.38, 0.38].forEach((px) => {
    const p = new THREE.Mesh(pylonGeo, mats.carbonMat);
    p.position.set(px, 0.62, 2.08);
    bodyGroup.add(p);
  });
  bodyGroup.add(wing);
  disposables.push(wingGeo, endGeo, pylonGeo);

  const underGeo = new THREE.BoxGeometry(1.94, 0.07, 4.44);
  const under = new THREE.Mesh(underGeo, mats.trimMat);
  under.position.set(0, -0.22, -0.02);
  bodyGroup.add(under);
  disposables.push(underGeo);

  const wheels = buildHighDetailWheels(chassisPivot, cfg, mats, 'rojo_y_hex', disposables);

  return {
    exhaustLocalOffsets: [
      new THREE.Vector3(-0.20, 0.71, 2.34),
      new THREE.Vector3(0.20, 0.71, 2.34),
    ],
    exhaustTipLocalZ: 2.34,
    wheels,
    disposables,
    headlightPos: { x: 0.72, y: 0.12, z: -2.26 },
  };
}

/**
 * VEHICLE 3 — OBSIDIAN GT HYPERCAR (Sheet: 1798576930973_00058123.jpg)
 * Smooth curvaceous teardrop streamliner: NO tall wing (sculpted ducktail lip!),
 * bulbous curved fenders, glass-covered stacked teardrop headlamps, dual-arch smiling grille,
 * twin silver louvered engine vents, triple center titanium exhausts (OOO), crimson rim lip.
 */
export function buildObsidianHyperModel(
  chassisPivot: THREE.Group,
  bodyGroup: THREE.Group,
  cfg: VehicleConfig,
  mats: FleetModelMats,
  visualConfig: VehicleVisualConfig
): BuiltFleetModel {
  const disposables: Array<THREE.BufferGeometry | THREE.Material | THREE.Texture> = [];

  const hexMeshTex = createHoneycombGrilleTexture(8, 2);
  const hexMeshMat = new THREE.MeshStandardMaterial({
    map: hexMeshTex,
    roughness: 0.50,
    metalness: 0.38,
  });
  const seatAccentMat = new THREE.MeshStandardMaterial({ color: 0x991b1b, roughness: 0.78 });
  disposables.push(hexMeshTex, hexMeshMat, seatAccentMat);

  const stations: LoftStation[] = [
    { z: -2.32, halfWidthLow: 0.74, halfWidthMid: 0.86, halfWidthTop: 0.72, yBottom: -0.17, yShoulder: 0.06, yCenterTop: 0.04, crestDip: 0.085 },
    { z: -1.96, halfWidthLow: 0.88, halfWidthMid: 0.99, halfWidthTop: 0.88, yBottom: -0.19, yShoulder: 0.22, yCenterTop: 0.18, crestDip: 0.11 },
    { z: -1.42, halfWidthLow: 0.94, halfWidthMid: 1.04, halfWidthTop: 0.94, yBottom: -0.20, yShoulder: 0.34, yCenterTop: 0.28, crestDip: 0.12 },
    { z: -0.82, halfWidthLow: 0.92, halfWidthMid: 1.00, halfWidthTop: 0.90, yBottom: -0.20, yShoulder: 0.35, yCenterTop: 0.34, crestDip: 0.05 },
    { z: -0.12, halfWidthLow: 0.86, halfWidthMid: 0.94, halfWidthTop: 0.84, yBottom: -0.20, yShoulder: 0.36, yCenterTop: 0.37, crestDip: 0.03 },
    { z: 0.62,  halfWidthLow: 0.94, halfWidthMid: 1.04, halfWidthTop: 0.92, yBottom: -0.20, yShoulder: 0.44, yCenterTop: 0.42, crestDip: 0.07 },
    { z: 1.32,  halfWidthLow: 0.98, halfWidthMid: 1.08, halfWidthTop: 0.96, yBottom: -0.19, yShoulder: 0.49, yCenterTop: 0.46, crestDip: 0.065 },
    { z: 1.98,  halfWidthLow: 0.92, halfWidthMid: 1.00, halfWidthTop: 0.88, yBottom: -0.14, yShoulder: 0.45, yCenterTop: 0.44, crestDip: 0.035 },
    { z: 2.30,  halfWidthLow: 0.82, halfWidthMid: 0.92, halfWidthTop: 0.80, yBottom: -0.06, yShoulder: 0.41, yCenterTop: 0.43, crestDip: 0.02 },
  ];
  const bodyGeo = buildLoftedShell(stations, 30);
  const body = new THREE.Mesh(bodyGeo, mats.bodyPaintMat);
  body.castShadow = true;
  body.receiveShadow = true;
  bodyGroup.add(body);
  disposables.push(bodyGeo);

  addWheelArchFlares(bodyGroup, cfg, mats.bodyPaintMat, mats.trimMat, disposables, {
    flareRadiusScale: 1.18,
    archThickness: 0.042,
  });

  // Curved wraparound teardrop cockpit bubble + sculpted interior
  const bubbleGeo = buildLoftedShell([
    { z: -0.96, halfWidthLow: 0.68, halfWidthMid: 0.66, halfWidthTop: 0.52, yBottom: 0.30, yShoulder: 0.38, yCenterTop: 0.40 },
    { z: -0.52, halfWidthLow: 0.72, halfWidthMid: 0.69, halfWidthTop: 0.54, yBottom: 0.32, yShoulder: 0.58, yCenterTop: 0.70 },
    { z: 0.04,  halfWidthLow: 0.68, halfWidthMid: 0.64, halfWidthTop: 0.50, yBottom: 0.35, yShoulder: 0.63, yCenterTop: 0.73 },
    { z: 0.72,  halfWidthLow: 0.62, halfWidthMid: 0.58, halfWidthTop: 0.46, yBottom: 0.39, yShoulder: 0.57, yCenterTop: 0.65 },
    { z: 1.56,  halfWidthLow: 0.50, halfWidthMid: 0.46, halfWidthTop: 0.36, yBottom: 0.43, yShoulder: 0.49, yCenterTop: 0.51 },
  ], 22);
  bodyGroup.add(new THREE.Mesh(bubbleGeo, mats.glassMat));

  addDetailedCockpitInterior(bodyGroup, mats.interiorMat, seatAccentMat, mats.trimMat, disposables, {
    baseY: 0.31,
    seatZ: 0.06,
  });

  // Smooth curved obsidian roof crown + curved beveled rear ducktail spoiler (distinctly NO tall wing!)
  const roofGeo = new THREE.SphereGeometry(0.56, 22, 12, 0, Math.PI * 2, 0, Math.PI * 0.45);
  roofGeo.scale(1.02, 0.25, 1.48);
  const roof = new THREE.Mesh(roofGeo, mats.bodyPaintMat);
  roof.position.set(0, 0.61, 0.06);

  const ducktailGeo = buildBeveledAeroShape(
    [
      [-0.74, -0.10],
      [0.74, -0.10],
      [0.64, 0.10],
      [-0.64, 0.10],
    ],
    0.048,
    0.012,
    0.012
  );
  ducktailGeo.rotateX(Math.PI * 0.5);
  const ducktail = new THREE.Mesh(ducktailGeo, mats.carbonMat);
  ducktail.position.set(0, 0.47, 2.22);
  ducktail.rotation.x = 0.28;
  bodyGroup.add(roof, ducktail);
  disposables.push(bubbleGeo, roofGeo, ducktailGeo);

  // Sculpted contoured teardrop headlamp pods (Image 5 sheet): dark recessed cavity + chrome reflector + 3 stacked projectors + flush glass lens
  const podGeo = new THREE.SphereGeometry(0.145, 16, 12);
  podGeo.scale(0.92, 0.52, 2.22);
  const bulbGeo = new THREE.SphereGeometry(0.032, 10, 10);
  const bezelGeo = new THREE.TorusGeometry(0.037, 0.006, 6, 14);
  [-1, 1].forEach((side) => {
    const pod = new THREE.Mesh(podGeo, mats.trimMat);
    pod.position.set(side * 0.72, 0.21, -1.94);
    pod.rotation.set(0.28, side * -0.14, side * -0.18);
    const refCup = new THREE.Mesh(podGeo, mats.chromeReflectorMat);
    refCup.scale.set(0.76, 0.42, 0.78);
    refCup.position.set(side * 0.72, 0.20, -1.97);
    refCup.rotation.copy(pod.rotation);
    const lens = new THREE.Mesh(podGeo, mats.headGlassLensMat);
    lens.scale.set(1.03, 1.02, 1.03);
    lens.position.set(side * 0.72, 0.225, -1.95);
    lens.rotation.copy(pod.rotation);
    bodyGroup.add(pod, refCup, lens);

    for (let b = 0; b < 3; b++) {
      const bz = new THREE.Mesh(bezelGeo, mats.chromeReflectorMat);
      bz.position.set(side * (0.71 + b * 0.015), 0.195 + b * 0.026, -2.075 + b * 0.10);
      bz.rotation.x = 0.3;
      const bulb = new THREE.Mesh(bulbGeo, mats.headlightLedMat);
      bulb.position.set(side * (0.71 + b * 0.015), 0.195 + b * 0.026, -2.07 + b * 0.10);
      bodyGroup.add(bz, bulb);
    }
  });

  // Sculpted dual-arch smiling honeycomb front grille split by curved painted V-wishbone + lower carbon splitter (Image 5!)
  const grilleBackGeo = new THREE.BoxGeometry(1.74, 0.20, 0.12);
  const grilleBack = new THREE.Mesh(grilleBackGeo, mats.trimMat);
  grilleBack.position.set(0, -0.075, -2.235);

  const grilleGeo = buildBeveledAeroShape(
    [
      [-0.84, -0.078],
      [0.84, -0.078],
      [0.72, 0.078],
      [-0.72, 0.078],
    ],
    0.055,
    0.008,
    0.006
  );
  const grille = new THREE.Mesh(grilleGeo, hexMeshMat);
  grille.position.set(0, -0.072, -2.288);

  const bridgeGeo = buildBeveledAeroShape(
    [
      [-0.048, -0.11],
      [0.048, -0.11],
      [0.036, 0.11],
      [-0.036, 0.11],
    ],
    0.10,
    0.008,
    0.006
  );
  const bridgeL = new THREE.Mesh(bridgeGeo, mats.bodyPaintMat);
  bridgeL.position.set(-0.088, -0.068, -2.318);
  bridgeL.rotation.z = -0.44;
  const bridgeR = new THREE.Mesh(bridgeGeo, mats.bodyPaintMat);
  bridgeR.position.set(0.088, -0.068, -2.318);
  bridgeR.rotation.z = 0.44;

  const obsSplitterGeo = buildBeveledAeroShape(
    [
      [-0.96, 0.16],
      [-0.84, -0.18],
      [0.0, -0.24],
      [0.84, -0.18],
      [0.96, 0.16],
    ],
    0.032,
    0.008,
    0.007
  );
  obsSplitterGeo.rotateX(Math.PI * 0.5);
  const obsSplitter = new THREE.Mesh(obsSplitterGeo, mats.carbonMat);
  obsSplitter.position.set(0, -0.195, -2.21);
  obsSplitter.castShadow = true;

  const noseEmblemGeo = new THREE.CylinderGeometry(0.026, 0.026, 0.016, 12);
  noseEmblemGeo.rotateX(Math.PI * 0.5);
  const noseEmblem = new THREE.Mesh(noseEmblemGeo, mats.brushedTitaniumMat);
  noseEmblem.position.set(0, 0.06, -2.30);
  bodyGroup.add(grilleBack, grille, bridgeL, bridgeR, obsSplitter, noseEmblem);

  // Sculpted hood extractor vents + sweeping teardrop side air channels + carbon rocker skirts + door handles + stalk mirrors
  const hoodVentGeo = buildBeveledAeroShape(
    [
      [-0.10, -0.18],
      [0.10, -0.15],
      [0.08, 0.18],
      [-0.08, 0.18],
    ],
    0.022,
    0.005,
    0.005
  );
  hoodVentGeo.rotateX(Math.PI * 0.5);
  const sideScoopGeo = buildBeveledAeroShape(
    [
      [-0.42, -0.095],
      [0.36, -0.115],
      [0.38, 0.115],
      [-0.26, 0.085],
    ],
    0.085,
    0.010,
    0.008
  );
  sideScoopGeo.rotateY(Math.PI * 0.5);
  const sideSkirtGeo = buildBeveledAeroShape(
    [
      [-1.08, -0.028],
      [1.08, -0.028],
      [1.02, 0.032],
      [-1.02, 0.032],
    ],
    0.10,
    0.007,
    0.007
  );
  sideSkirtGeo.rotateY(Math.PI * 0.5);
  const sideMarkerGeo = new THREE.BoxGeometry(0.02, 0.022, 0.09);
  const doorHandleGeo = new THREE.BoxGeometry(0.038, 0.022, 0.16);
  const mirrorGeo = new THREE.SphereGeometry(0.082, 12, 10);
  mirrorGeo.scale(1.4, 0.62, 0.88);
  const stalkGeo = new THREE.BoxGeometry(0.14, 0.024, 0.048);

  [-1, 1].forEach((side) => {
    const hv = new THREE.Mesh(hoodVentGeo, hexMeshMat);
    hv.position.set(side * 0.28, 0.24, -1.55);
    hv.rotation.set(0.18, side * -0.18, 0);
    const sc = new THREE.Mesh(sideScoopGeo, hexMeshMat);
    sc.position.set(side * 0.945, 0.045, 0.56);
    sc.rotation.y = side * 0.05;
    const sk = new THREE.Mesh(sideSkirtGeo, mats.carbonMat);
    sk.position.set(side * 0.94, -0.195, -0.02);
    const handle = new THREE.Mesh(doorHandleGeo, mats.glossBlackMat);
    handle.position.set(side * 0.955, 0.27, 0.08);
    const marker = new THREE.Mesh(sideMarkerGeo, mats.brakeBarMat);
    marker.position.set(side * 0.96, -0.06, 1.98);
    const stalk = new THREE.Mesh(stalkGeo, mats.glossBlackMat);
    stalk.position.set(side * 0.86, 0.40, -0.52);
    stalk.rotation.z = side * 0.28;
    const mir = new THREE.Mesh(mirrorGeo, mats.bodyPaintMat);
    mir.position.set(side * 0.98, 0.44, -0.52);
    bodyGroup.add(hv, sc, sk, handle, marker, stalk, mir);
  });
  disposables.push(
    podGeo,
    bulbGeo,
    bezelGeo,
    grilleBackGeo,
    grilleGeo,
    bridgeGeo,
    obsSplitterGeo,
    noseEmblemGeo,
    hoodVentGeo,
    sideScoopGeo,
    sideSkirtGeo,
    sideMarkerGeo,
    doorHandleGeo,
    mirrorGeo,
    stalkGeo
  );

  // Twin curved silver-ribbed rear cooling deck vents flanking painted spine (Image 5 sheet!)
  const ventBaseGeo = buildBeveledAeroShape(
    [
      [-0.17, -0.45],
      [0.17, -0.45],
      [0.14, 0.45],
      [-0.14, 0.45],
    ],
    0.028,
    0.006,
    0.006
  );
  ventBaseGeo.rotateX(Math.PI * 0.5);
  const ribGeo = new THREE.BoxGeometry(0.24, 0.018, 0.036);
  [-0.28, 0.28].forEach((vx) => {
    const vb = new THREE.Mesh(ventBaseGeo, hexMeshMat);
    vb.position.set(vx, 0.52, 1.38);
    vb.rotation.x = 0.08;
    bodyGroup.add(vb);
    for (let r = 0; r < 6; r++) {
      const rib = new THREE.Mesh(ribGeo, mats.brushedTitaniumMat);
      rib.position.set(vx, 0.535, 1.04 + r * 0.13);
      bodyGroup.add(rib);
    }
  });
  disposables.push(ventBaseGeo, ribGeo);

  // Sculpted wrapped rear fascia (Image 5 sheet): recessed honeycomb grille + twin corner vents + TRIPLE CENTER EXHAUSTS (OOO)
  const rearMeshGeo = buildBeveledAeroShape(
    [
      [-0.90, -0.125],
      [0.90, -0.125],
      [0.84, 0.125],
      [-0.84, 0.125],
    ],
    0.11,
    0.010,
    0.008
  );
  const rearMesh = new THREE.Mesh(rearMeshGeo, hexMeshMat);
  rearMesh.position.set(0, 0.27, 2.25);
  bodyGroup.add(rearMesh);

  const cornerVentGeo = buildBeveledAeroShape(
    [
      [-0.15, -0.095],
      [0.15, -0.095],
      [0.13, 0.095],
      [-0.13, 0.095],
    ],
    0.06,
    0.006,
    0.005
  );
  [-0.68, 0.68].forEach((cx) => {
    const cv = new THREE.Mesh(cornerVentGeo, hexMeshMat);
    cv.position.set(cx, 0.03, 2.265);
    cv.rotation.y = cx > 0 ? 0.16 : -0.16;
    bodyGroup.add(cv);
  });

  // Beveled triple-center titanium exhaust surround bezel (`OOO`)
  const tripleFrameGeo = buildBeveledAeroShape(
    [
      [-0.27, -0.088],
      [0.27, -0.088],
      [0.24, 0.088],
      [-0.24, 0.088],
    ],
    0.08,
    0.008,
    0.006
  );
  const tripleFrame = new THREE.Mesh(tripleFrameGeo, mats.carbonMat);
  tripleFrame.position.set(0, 0.27, 2.27);
  bodyGroup.add(tripleFrame);

  const exPipeGeo = new THREE.CylinderGeometry(0.068, 0.068, 0.18, 18);
  exPipeGeo.rotateX(Math.PI * 0.5);
  [-0.16, 0, 0.16].forEach((ex) => {
    const outer = new THREE.Mesh(exPipeGeo, mats.brushedTitaniumMat);
    outer.position.set(ex, 0.27, 2.295);
    const bore = new THREE.Mesh(exPipeGeo, mats.trimMat);
    bore.scale.set(0.76, 0.76, 1.12);
    bore.position.set(ex, 0.27, 2.305);
    bodyGroup.add(outer, bore);
  });

  // Contoured recessed horizontal LED taillight blades + dark housings
  const tlHousingGeo = buildBeveledAeroShape(
    [
      [-0.26, -0.048],
      [0.26, -0.048],
      [0.24, 0.048],
      [-0.24, 0.048],
    ],
    0.045,
    0.006,
    0.005
  );
  const barGeo = new THREE.BoxGeometry(0.46, 0.020, 0.04);
  const centerBarGeo = new THREE.BoxGeometry(0.68, 0.018, 0.04);
  const centerBrake = new THREE.Mesh(centerBarGeo, mats.brakeBarMat);
  centerBrake.position.set(0, 0.435, 2.295);
  const reflGeo = new THREE.BoxGeometry(0.24, 0.028, 0.03);
  [-0.64, 0.64].forEach((tx) => {
    const h = new THREE.Mesh(tlHousingGeo, mats.trimMat);
    h.position.set(tx, 0.328, 2.292);
    const topBar = new THREE.Mesh(barGeo, mats.tailBladeMat);
    topBar.position.set(tx, 0.348, 2.314);
    const botBar = new THREE.Mesh(barGeo, mats.tailDotMat);
    botBar.position.set(tx, 0.308, 2.316);
    const refl = new THREE.Mesh(reflGeo, mats.brakeBarMat);
    refl.position.set(tx * 0.88, 0.135, 2.315);
    bodyGroup.add(h, topBar, botBar, refl);
  });
  bodyGroup.add(centerBrake);
  disposables.push(cornerVentGeo, tripleFrameGeo, tlHousingGeo, centerBarGeo, reflGeo);

  // Swept beveled carbon rear diffuser tray + 6 fins
  const diffTrayGeo = buildBeveledAeroShape(
    [
      [-0.82, -0.14],
      [0.82, -0.14],
      [0.76, 0.13],
      [-0.76, 0.13],
    ],
    0.042,
    0.008,
    0.007
  );
  diffTrayGeo.rotateX(Math.PI * 0.5);
  const diffTray = new THREE.Mesh(diffTrayGeo, mats.carbonMat);
  diffTray.position.set(0, -0.18, 2.18);
  diffTray.rotation.x = -0.12;
  bodyGroup.add(diffTray);

  const diffFinGeo = buildBeveledAeroShape(
    [
      [-0.15, -0.10],
      [0.15, -0.12],
      [0.11, 0.11],
      [-0.11, 0.11],
    ],
    0.032,
    0.005,
    0.005
  );
  diffFinGeo.rotateY(Math.PI * 0.5);
  [-0.66, -0.38, -0.14, 0.14, 0.38, 0.66].forEach((fx) => {
    const fin = new THREE.Mesh(diffFinGeo, mats.carbonMat);
    fin.position.set(fx, -0.06, 2.22);
    fin.rotation.x = -0.10;
    bodyGroup.add(fin);
  });

  // Framed recessed SP-004 license plate bay
  const plateFrameGeo = buildBeveledAeroShape(
    [
      [-0.29, -0.08],
      [0.29, -0.08],
      [0.27, 0.08],
      [-0.27, 0.08],
    ],
    0.055,
    0.006,
    0.005
  );
  const plateFrame = new THREE.Mesh(plateFrameGeo, mats.glossBlackMat);
  plateFrame.position.set(0, 0.09, 2.295);
  const plateTex = createCustomPlateTexture(visualConfig.plateText, '#e5e7eb', '#111827', '#1f2937');
  const plateMat = new THREE.MeshStandardMaterial({
    map: plateTex,
    emissive: 0xd1d5db,
    emissiveMap: plateTex,
    emissiveIntensity: 0.20,
    roughness: 0.4,
  });
  const plateGeo = new THREE.PlaneGeometry(0.48, 0.125);
  const plate = new THREE.Mesh(plateGeo, plateMat);
  plate.position.set(0, 0.09, 2.332);
  bodyGroup.add(plateFrame, plate);
  disposables.push(
    rearMeshGeo,
    exPipeGeo,
    barGeo,
    diffTrayGeo,
    diffFinGeo,
    plateFrameGeo,
    plateTex,
    plateMat,
    plateGeo
  );

  const underGeo = new THREE.BoxGeometry(1.86, 0.07, 4.34);
  const under = new THREE.Mesh(underGeo, mats.trimMat);
  under.position.set(0, -0.21, -0.02);
  bodyGroup.add(under);
  disposables.push(underGeo);

  const wheels = buildHighDetailWheels(chassisPivot, cfg, mats, 'obsidian_5spoke_red', disposables);

  return {
    exhaustLocalOffsets: [
      new THREE.Vector3(-0.16, 0.70, 2.29),
      new THREE.Vector3(0.16, 0.70, 2.29),
    ],
    exhaustTipLocalZ: 2.29,
    wheels,
    disposables,
    headlightPos: { x: 0.72, y: 0.18, z: -2.14 },
  };
}

/**
 * VEHICLE 4 — RILEY MkXXVI DAYTONA PROTOTYPE (Sheet: 1798576849514_6a4da701.jpg)
 * Sculpted endurance prototype: high pontoon front fenders, narrow rounded cockpit bubble,
 * sky-blue longitudinal stripes & #01 livery, contoured dorsal shark fin flowing into full-width
 * airfoil wing w/ tall blue endplates, stacked vertical projector headlamps, 10-spoke silver wheels.
 */
export function buildRileyDpModel(
  chassisPivot: THREE.Group,
  bodyGroup: THREE.Group,
  cfg: VehicleConfig,
  mats: FleetModelMats,
  visualConfig: VehicleVisualConfig
): BuiltFleetModel {
  const disposables: Array<THREE.BufferGeometry | THREE.Material | THREE.Texture> = [];

  const blueStripeMat = new THREE.MeshPhysicalMaterial({
    color: visualConfig.secondaryColor ?? 0x1a86db,
    roughness: 0.33,
    metalness: 0.22,
    clearcoat: 0.65,
    clearcoatRoughness: 0.20,
    reflectivity: 0.60,
    envMapIntensity: 0.48,
  });
  const hexMeshTex = createHoneycombGrilleTexture(6, 2);
  const hexMeshMat = new THREE.MeshStandardMaterial({
    map: hexMeshTex,
    roughness: 0.54,
    metalness: 0.34,
  });
  const numberTex = createRileyNumberTexture();
  const numberMat = new THREE.MeshStandardMaterial({
    map: numberTex,
    roughness: 0.34,
    metalness: 0.1,
  });
  disposables.push(blueStripeMat, hexMeshTex, hexMeshMat, numberTex, numberMat);

  const stations: LoftStation[] = [
    { z: -2.40, halfWidthLow: 0.86, halfWidthMid: 0.95, halfWidthTop: 0.86, yBottom: -0.20, yShoulder: 0.16, yCenterTop: 0.08, crestDip: 0.15 },
    { z: -2.02, halfWidthLow: 0.96, halfWidthMid: 1.02, halfWidthTop: 0.96, yBottom: -0.21, yShoulder: 0.34, yCenterTop: 0.18, crestDip: 0.22 },
    { z: -1.42, halfWidthLow: 0.98, halfWidthMid: 1.04, halfWidthTop: 0.98, yBottom: -0.21, yShoulder: 0.40, yCenterTop: 0.24, crestDip: 0.21 },
    { z: -0.78, halfWidthLow: 0.98, halfWidthMid: 1.03, halfWidthTop: 0.95, yBottom: -0.21, yShoulder: 0.38, yCenterTop: 0.28, crestDip: 0.10 },
    { z: 0.08,  halfWidthLow: 0.98, halfWidthMid: 1.02, halfWidthTop: 0.94, yBottom: -0.21, yShoulder: 0.38, yCenterTop: 0.31, crestDip: 0.08 },
    { z: 0.92,  halfWidthLow: 0.98, halfWidthMid: 1.03, halfWidthTop: 0.95, yBottom: -0.21, yShoulder: 0.42, yCenterTop: 0.36, crestDip: 0.11 },
    { z: 1.56,  halfWidthLow: 0.98, halfWidthMid: 1.03, halfWidthTop: 0.95, yBottom: -0.20, yShoulder: 0.44, yCenterTop: 0.38, crestDip: 0.10 },
    { z: 2.38,  halfWidthLow: 0.94, halfWidthMid: 1.00, halfWidthTop: 0.94, yBottom: -0.14, yShoulder: 0.39, yCenterTop: 0.38, crestDip: 0.03 },
  ];
  const bodyGeo = buildLoftedShell(stations, 28);
  const body = new THREE.Mesh(bodyGeo, mats.bodyPaintMat);
  body.castShadow = true;
  body.receiveShadow = true;
  bodyGroup.add(body);
  disposables.push(bodyGeo);

  addWheelArchFlares(bodyGroup, cfg, mats.bodyPaintMat, mats.trimMat, disposables, {
    flareRadiusScale: 1.16,
    archThickness: 0.038,
  });

  // Narrow Daytona Prototype bubble cockpit + dark rollcage interior
  const canopyGeo = buildLoftedShell([
    { z: -0.92, halfWidthLow: 0.56, halfWidthMid: 0.54, halfWidthTop: 0.44, yBottom: 0.24, yShoulder: 0.40, yCenterTop: 0.44 },
    { z: -0.44, halfWidthLow: 0.58, halfWidthMid: 0.55, halfWidthTop: 0.44, yBottom: 0.26, yShoulder: 0.66, yCenterTop: 0.78 },
    { z: 0.18,  halfWidthLow: 0.56, halfWidthMid: 0.52, halfWidthTop: 0.42, yBottom: 0.28, yShoulder: 0.70, yCenterTop: 0.80 },
    { z: 0.82,  halfWidthLow: 0.48, halfWidthMid: 0.44, halfWidthTop: 0.34, yBottom: 0.30, yShoulder: 0.60, yCenterTop: 0.68 },
    { z: 1.50,  halfWidthLow: 0.34, halfWidthMid: 0.30, halfWidthTop: 0.22, yBottom: 0.34, yShoulder: 0.46, yCenterTop: 0.50 },
  ], 20);
  bodyGroup.add(new THREE.Mesh(canopyGeo, mats.glassMat));

  addDetailedCockpitInterior(bodyGroup, mats.interiorMat, blueStripeMat, mats.trimMat, disposables, {
    baseY: 0.28,
    seatZ: 0.04,
    addRollbar: true,
  });

  // Sculpted white roof shell + curved blue camera pod
  const roofShellGeo = buildBeveledAeroShape(
    [
      [-0.36, -0.42],
      [0.36, -0.42],
      [0.30, 0.42],
      [-0.30, 0.42],
    ],
    0.055,
    0.014,
    0.014
  );
  roofShellGeo.rotateX(Math.PI * 0.5);
  const roofShell = new THREE.Mesh(roofShellGeo, mats.bodyPaintMat);
  roofShell.position.set(0, 0.77, 0.04);

  const camPodGeo = buildBeveledAeroShape(
    [
      [-0.08, -0.10],
      [0.08, -0.10],
      [0.06, 0.10],
      [-0.06, 0.10],
    ],
    0.055,
    0.01,
    0.008
  );
  camPodGeo.rotateX(Math.PI * 0.5);
  const camPod = new THREE.Mesh(camPodGeo, blueStripeMat);
  camPod.position.set(0, 0.835, -0.02);
  bodyGroup.add(roofShell, camPod);
  disposables.push(canopyGeo, roofShellGeo, camPodGeo);

  // Iconic contoured centerline dorsal shark fin w/ beveled top edge
  const finShape = new THREE.Shape();
  finShape.moveTo(0.32, 0.74);
  finShape.quadraticCurveTo(0.95, 0.73, 2.08, 0.69);
  finShape.lineTo(2.08, 0.40);
  finShape.lineTo(0.32, 0.40);
  finShape.closePath();
  const sharkFinGeo = new THREE.ExtrudeGeometry(finShape, {
    depth: 0.036,
    bevelEnabled: true,
    bevelThickness: 0.008,
    bevelSize: 0.006,
    bevelSegments: 2,
  });
  sharkFinGeo.rotateY(-Math.PI * 0.5);
  sharkFinGeo.translate(0.018, 0, 0);
  const sharkFin = new THREE.Mesh(sharkFinGeo, mats.bodyPaintMat);
  sharkFin.castShadow = true;
  bodyGroup.add(sharkFin);

  const finTopGeo = new THREE.BoxGeometry(0.044, 0.05, 1.72);
  const finTop = new THREE.Mesh(finTopGeo, blueStripeMat);
  finTop.position.set(0, 0.715, 1.20);
  finTop.rotation.x = 0.03;
  bodyGroup.add(finTop);
  disposables.push(sharkFinGeo, finTopGeo);

  // Longitudinal blue racing stripes, #01 livery decals, side exhaust & beveled front dive-plane canards
  const hoodStripeGeo = new THREE.BoxGeometry(0.14, 0.02, 1.44);
  [-0.22, 0.22].forEach((sx) => {
    const hs = new THREE.Mesh(hoodStripeGeo, blueStripeMat);
    hs.position.set(sx, 0.215, -1.62);
    hs.rotation.x = 0.15;
    bodyGroup.add(hs);
  });
  const roofStripeGeo = new THREE.BoxGeometry(0.30, 0.022, 0.90);
  const roofStripe = new THREE.Mesh(roofStripeGeo, blueStripeMat);
  roofStripe.position.set(0, 0.805, 0.04);
  const hoodBadgeGeo = new THREE.PlaneGeometry(0.44, 0.24);
  const hoodBadge = new THREE.Mesh(hoodBadgeGeo, numberMat);
  hoodBadge.position.set(0, 0.235, -1.52);
  hoodBadge.rotation.x = -Math.PI * 0.5 + 0.15;
  const bannerGeo = new THREE.BoxGeometry(0.80, 0.055, 0.07);
  const banner = new THREE.Mesh(bannerGeo, blueStripeMat);
  banner.position.set(0, 0.72, -0.52);
  banner.rotation.x = 0.38;
  bodyGroup.add(roofStripe, hoodBadge, banner);

  const doorDecalGeo = new THREE.PlaneGeometry(1.18, 0.34);
  const nacaGeo = new THREE.CylinderGeometry(0.036, 0.036, 0.03, 14);
  nacaGeo.rotateZ(Math.PI * 0.5);
  const canardGeo = buildBeveledAeroShape(
    [
      [-0.10, -0.17],
      [0.10, -0.12],
      [0.08, 0.17],
      [-0.08, 0.14],
    ],
    0.024,
    0.005,
    0.005
  );
  canardGeo.rotateX(Math.PI * 0.5);

  const fenderLouverGeo = new THREE.BoxGeometry(0.18, 0.015, 0.028);
  const dpSkirtGeo = buildBeveledAeroShape(
    [
      [-1.12, -0.032],
      [1.12, -0.032],
      [1.06, 0.032],
      [-1.06, 0.032],
    ],
    0.12,
    0.008,
    0.008
  );
  dpSkirtGeo.rotateY(Math.PI * 0.5);
  const dpMirrorGeo = new THREE.SphereGeometry(0.068, 10, 8);
  dpMirrorGeo.scale(1.35, 0.62, 0.9);
  const dpStalkGeo = new THREE.BoxGeometry(0.12, 0.024, 0.045);

  [-1, 1].forEach((side) => {
    const dec = new THREE.Mesh(doorDecalGeo, numberMat);
    dec.position.set(side * 1.03, 0.12, 0.05);
    dec.rotation.y = side > 0 ? Math.PI * 0.5 : -Math.PI * 0.5;
    bodyGroup.add(dec);

    // Signature endurance pontoon front-fender extractor louvers
    for (let l = 0; l < 4; l++) {
      const lv = new THREE.Mesh(fenderLouverGeo, mats.trimMat);
      lv.position.set(side * 0.80, 0.425, -1.56 + l * 0.075);
      lv.rotation.set(-0.22, 0, side * -0.06);
      bodyGroup.add(lv);
    }

    // Sidepod carbon rocker bargeboard + side radiator NACA ports
    const sk = new THREE.Mesh(dpSkirtGeo, mats.carbonMat);
    sk.position.set(side * 0.99, -0.20, 0.02);
    bodyGroup.add(sk);

    for (let v = 0; v < 2; v++) {
      const port = new THREE.Mesh(nacaGeo, mats.trimMat);
      port.position.set(side * 0.56, 0.48 + v * 0.09, 0.62);
      bodyGroup.add(port);
    }

    // Rear deck cooling louvers flanking dorsal shark fin
    for (let dl = 0; dl < 4; dl++) {
      const deckLv = new THREE.Mesh(fenderLouverGeo, mats.carbonMat);
      deckLv.position.set(side * 0.42, 0.44, 1.08 + dl * 0.16);
      deckLv.rotation.x = -0.24;
      bodyGroup.add(deckLv);
    }

    const sideExGeo = new THREE.CylinderGeometry(0.060, 0.060, 0.08, 14);
    sideExGeo.rotateZ(Math.PI * 0.5);
    const sideEx = new THREE.Mesh(sideExGeo, mats.brushedTitaniumMat);
    sideEx.position.set(side * 1.01, -0.04, 0.86);
    bodyGroup.add(sideEx);
    disposables.push(sideExGeo);

    const canard = new THREE.Mesh(canardGeo, blueStripeMat);
    canard.position.set(side * 0.96, 0.02, -2.26);
    canard.rotation.z = side * -0.22;

    const stalk = new THREE.Mesh(dpStalkGeo, mats.carbonMat);
    stalk.position.set(side * 0.72, 0.43, -0.56);
    stalk.rotation.z = side * 0.30;
    const mir = new THREE.Mesh(dpMirrorGeo, mats.bodyPaintMat);
    mir.position.set(side * 0.83, 0.47, -0.56);
    bodyGroup.add(canard, stalk, mir);
  });

  // Central endurance windshield wiper
  const dpWiperGeo = new THREE.BoxGeometry(0.02, 0.016, 0.48);
  const dpWiper = new THREE.Mesh(dpWiperGeo, mats.trimMat);
  dpWiper.position.set(0, 0.52, -0.68);
  dpWiper.rotation.x = -0.62;
  bodyGroup.add(dpWiper);
  disposables.push(
    hoodStripeGeo,
    roofStripeGeo,
    hoodBadgeGeo,
    bannerGeo,
    doorDecalGeo,
    nacaGeo,
    canardGeo,
    fenderLouverGeo,
    dpSkirtGeo,
    dpMirrorGeo,
    dpStalkGeo,
    dpWiperGeo
  );

  // Stacked vertical endurance headlights w/ reflector cups, bezel rings & clear glass covers
  const hlPodGeo = new THREE.CylinderGeometry(0.11, 0.13, 0.16, 16);
  hlPodGeo.scale(0.88, 1.0, 1.65);
  const bulbGeo = new THREE.SphereGeometry(0.036, 10, 10);
  const bulbRingGeo = new THREE.TorusGeometry(0.041, 0.006, 6, 14);
  [-1, 1].forEach((side) => {
    const pod = new THREE.Mesh(hlPodGeo, mats.trimMat);
    pod.position.set(side * 0.78, 0.24, -2.14);
    pod.rotation.x = 0.72;
    const lens = new THREE.Mesh(hlPodGeo, mats.headGlassLensMat);
    lens.scale.set(1.03, 1.03, 1.03);
    lens.position.set(side * 0.78, 0.245, -2.155);
    lens.rotation.x = 0.72;
    bodyGroup.add(pod, lens);
    for (let k = 0; k < 2; k++) {
      const ring = new THREE.Mesh(bulbRingGeo, mats.chromeReflectorMat);
      ring.position.set(side * 0.78, 0.18 + k * 0.11, -2.248 + k * 0.08);
      ring.rotation.x = -0.22;
      const bulb = new THREE.Mesh(bulbGeo, mats.headlightLedMat);
      bulb.position.set(side * 0.78, 0.18 + k * 0.11, -2.24 + k * 0.08);
      bodyGroup.add(ring, bulb);
    }
  });

  // Endurance front carbon splitter + upturned blue-tipped endplates + recessed dark radiator cavity + tow hook
  const dpSplitterGeo = buildBeveledAeroShape(
    [
      [-1.02, 0.22],
      [-0.94, -0.20],
      [0.0, -0.26],
      [0.94, -0.20],
      [1.02, 0.22],
    ],
    0.036,
    0.009,
    0.008
  );
  dpSplitterGeo.rotateX(Math.PI * 0.5);
  const dpSplitter = new THREE.Mesh(dpSplitterGeo, mats.carbonMat);
  dpSplitter.position.set(0, -0.21, -2.28);
  dpSplitter.castShadow = true;

  const dpFrontEndGeo = buildBeveledAeroShape(
    [
      [-0.17, -0.02],
      [0.16, -0.02],
      [0.12, 0.14],
      [-0.08, 0.09],
    ],
    0.024,
    0.005,
    0.004
  );
  dpFrontEndGeo.rotateY(Math.PI * 0.5);
  [-1, 1].forEach((side) => {
    const ep = new THREE.Mesh(dpFrontEndGeo, blueStripeMat);
    ep.position.set(side * 1.00, -0.155, -2.22);
    bodyGroup.add(ep);
  });

  const frontBackGeo = new THREE.BoxGeometry(1.42, 0.22, 0.12);
  const frontBack = new THREE.Mesh(frontBackGeo, mats.trimMat);
  frontBack.position.set(0, -0.085, -2.31);
  const frontGrilleGeo = buildBeveledAeroShape(
    [
      [-0.68, -0.092],
      [0.68, -0.092],
      [0.62, 0.092],
      [-0.62, 0.092],
    ],
    0.045,
    0.006,
    0.006
  );
  const frontGrille = new THREE.Mesh(frontGrilleGeo, hexMeshMat);
  frontGrille.position.set(0, -0.08, -2.355);
  const towHookGeo = new THREE.TorusGeometry(0.036, 0.009, 6, 12);
  const towMat = new THREE.MeshStandardMaterial({ color: 0xe11d28, roughness: 0.35, metalness: 0.3 });
  const frontTow = new THREE.Mesh(towHookGeo, towMat);
  frontTow.position.set(0.36, -0.05, -2.41);
  frontTow.rotation.x = Math.PI * 0.5;
  bodyGroup.add(dpSplitter, frontBack, frontGrille, frontTow);
  disposables.push(
    hlPodGeo,
    bulbGeo,
    bulbRingGeo,
    dpSplitterGeo,
    dpFrontEndGeo,
    frontBackGeo,
    frontGrilleGeo,
    towHookGeo,
    towMat
  );

  // Tall full-width beveled endurance wing w/ swept swan-neck pylons & sculpted blue endplates
  const wingGeo = buildBeveledAeroShape(
    [
      [-0.21, 0.015],
      [0.0, 0.032],
      [0.21, 0.008],
      [0.19, -0.014],
      [-0.21, -0.012],
    ],
    2.06,
    0.01,
    0.008
  );
  wingGeo.rotateY(-Math.PI * 0.5);
  const wing = new THREE.Mesh(wingGeo, mats.carbonMat);
  wing.position.set(0, 0.80, 2.24);
  wing.rotation.x = 0.08;
  wing.castShadow = true;

  const endGeo = buildBeveledAeroShape(
    [
      [-0.28, -0.22],
      [0.28, -0.22],
      [0.24, 0.23],
      [-0.22, 0.23],
    ],
    0.032,
    0.008,
    0.006
  );
  endGeo.rotateY(Math.PI * 0.5);
  const pylonGeo = buildBeveledAeroShape(
    [
      [-0.085, -0.23],
      [0.045, -0.23],
      [0.11, 0.23],
      [-0.01, 0.24],
    ],
    0.032,
    0.005,
    0.005
  );
  pylonGeo.rotateY(Math.PI * 0.5);
  [-1.04, 1.04].forEach((sx) => {
    const ep = new THREE.Mesh(endGeo, blueStripeMat);
    ep.position.set(sx, 0.74, 2.24);
    bodyGroup.add(ep);
  });
  [-0.56, 0.56].forEach((px) => {
    const st = new THREE.Mesh(pylonGeo, mats.trimMat);
    st.position.set(px, 0.58, 2.20);
    bodyGroup.add(st);
  });
  bodyGroup.add(wing);

  // Dark recessed taillight housings + crisp LED endurance strips + FIA central rain light strobe
  const tlBoxGeo = buildBeveledAeroShape(
    [
      [-0.24, -0.04],
      [0.24, -0.04],
      [0.22, 0.04],
      [-0.22, 0.04],
    ],
    0.04,
    0.005,
    0.004
  );
  const rearTailGeo = new THREE.BoxGeometry(0.42, 0.032, 0.045);
  [-0.68, 0.68].forEach((tx) => {
    const hb = new THREE.Mesh(tlBoxGeo, mats.trimMat);
    hb.position.set(tx, 0.28, 2.365);
    const tl = new THREE.Mesh(rearTailGeo, mats.tailBladeMat);
    tl.position.set(tx, 0.28, 2.385);
    bodyGroup.add(hb, tl);
  });
  const rainLightGeo = new THREE.BoxGeometry(0.08, 0.06, 0.04);
  const rainLight = new THREE.Mesh(rainLightGeo, mats.brakeBarMat);
  rainLight.position.set(0, 0.04, 2.39);
  bodyGroup.add(rainLight);

  const centerExGeo = new THREE.CylinderGeometry(0.092, 0.092, 0.18, 18);
  centerExGeo.rotateX(Math.PI * 0.5);
  const exOut = new THREE.Mesh(centerExGeo, mats.brushedTitaniumMat);
  exOut.position.set(0, 0.34, 2.35);
  const exIn = new THREE.Mesh(centerExGeo, mats.trimMat);
  exIn.scale.set(0.76, 0.76, 1.12);
  exIn.position.set(0, 0.34, 2.36);
  bodyGroup.add(exOut, exIn);

  const diffGeo = buildBeveledAeroShape(
    [
      [-0.94, -0.15],
      [0.94, -0.15],
      [0.88, 0.15],
      [-0.88, 0.15],
    ],
    0.26,
    0.010,
    0.008
  );
  const diff = new THREE.Mesh(diffGeo, hexMeshMat);
  diff.position.set(0, -0.06, 2.22);
  const diffTrayGeo = buildBeveledAeroShape(
    [
      [-0.94, -0.18],
      [0.94, -0.18],
      [0.88, 0.16],
      [-0.88, 0.16],
    ],
    0.042,
    0.008,
    0.007
  );
  diffTrayGeo.rotateX(Math.PI * 0.5);
  const diffTray = new THREE.Mesh(diffTrayGeo, mats.carbonMat);
  diffTray.position.set(0, -0.20, 2.22);
  diffTray.rotation.x = -0.12;
  const finGeo = buildBeveledAeroShape(
    [
      [-0.18, -0.14],
      [0.18, -0.15],
      [0.14, 0.14],
      [-0.14, 0.14],
    ],
    0.032,
    0.005,
    0.005
  );
  finGeo.rotateY(Math.PI * 0.5);
  [-0.78, -0.52, -0.26, 0, 0.26, 0.52, 0.78].forEach((fx) => {
    const f = new THREE.Mesh(finGeo, mats.carbonMat);
    f.position.set(fx, -0.06, 2.28);
    f.rotation.x = -0.10;
    bodyGroup.add(f);
  });
  bodyGroup.add(diff, diffTray);
  disposables.push(
    wingGeo,
    endGeo,
    pylonGeo,
    tlBoxGeo,
    rearTailGeo,
    rainLightGeo,
    centerExGeo,
    diffGeo,
    diffTrayGeo,
    finGeo
  );

  const underGeo = new THREE.BoxGeometry(1.94, 0.07, 4.62);
  const under = new THREE.Mesh(underGeo, mats.trimMat);
  under.position.set(0, -0.21, -0.01);
  bodyGroup.add(under);
  disposables.push(underGeo);

  const wheels = buildHighDetailWheels(chassisPivot, cfg, mats, 'riley_10spoke', disposables);

  return {
    exhaustLocalOffsets: [new THREE.Vector3(0, 0.77, 2.35)],
    exhaustTipLocalZ: 2.35,
    wheels,
    disposables,
    headlightPos: { x: 0.78, y: 0.22, z: -2.24 },
  };
}
