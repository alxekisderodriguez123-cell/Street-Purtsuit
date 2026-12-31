import * as THREE from 'three';
import type { VehicleConfig } from '../config/vehicleConfig';
import { PoliceOfficerRig } from './PoliceOfficerRig';
import {
  buildLoftedShell,
  type BuiltFleetModel,
  type FleetModelMats,
  type LoftStation,
  type PoliceLightbarRig,
} from './VehicleFleetModels';
import {
  addWheelArchFlares,
  buildBeveledAeroShape,
  buildHighDetailWheels,
  createHoneycombGrilleTexture,
  createPoliceLiveryTextures,
} from './VehicleGeoHelpers';
import type { VehicleVisualConfig } from './VehicleVisualConfig';

export interface BuiltPoliceModel extends BuiltFleetModel {
  officerRig: PoliceOfficerRig;
}

/**
 * Builds an authentic multi-element dual red/blue LED roof lightbar + alternating strobes.
 * Zero extra SpotLights per unit; optional shared PointLight is managed at engine level.
 */
function buildRoofLightbar(
  bodyGroup: THREE.Group,
  mats: FleetModelMats,
  disposables: Array<THREE.BufferGeometry | THREE.Material | THREE.Texture>,
  posY: number,
  posZ: number,
  width = 1.14
): PoliceLightbarRig {
  const redPodMat = new THREE.MeshStandardMaterial({
    color: 0xff2244,
    emissive: 0xff1e38,
    emissiveIntensity: 0.4,
    roughness: 0.14,
  });
  const bluePodMat = new THREE.MeshStandardMaterial({
    color: 0x2563eb,
    emissive: 0x1d4ed8,
    emissiveIntensity: 0.4,
    roughness: 0.14,
  });
  const whiteStrobeMat = new THREE.MeshStandardMaterial({
    color: 0xf8fafc,
    emissive: 0xe2e8f0,
    emissiveIntensity: 0.2,
    roughness: 0.1,
  });
  disposables.push(redPodMat, bluePodMat, whiteStrobeMat);

  const barGroup = new THREE.Group();
  barGroup.position.set(0, posY, posZ);

  const mountGeo = new THREE.BoxGeometry(width * 0.92, 0.032, 0.14);
  const footGeo = new THREE.BoxGeometry(0.10, 0.055, 0.16);
  const podGeo = new THREE.BoxGeometry(width * 0.36, 0.068, 0.20);
  const centerPodGeo = new THREE.BoxGeometry(width * 0.22, 0.062, 0.18);
  const bumperStrobeGeo = new THREE.BoxGeometry(0.16, 0.036, 0.035);
  disposables.push(mountGeo, footGeo, podGeo, centerPodGeo, bumperStrobeGeo);

  const baseRail = new THREE.Mesh(mountGeo, mats.trimMat);
  baseRail.position.set(0, -0.02, 0);
  barGroup.add(baseRail);

  [-width * 0.38, width * 0.38].forEach((fx) => {
    const f = new THREE.Mesh(footGeo, mats.trimMat);
    f.position.set(fx, -0.04, 0);
    barGroup.add(f);
  });

  const leftPod = new THREE.Mesh(podGeo, redPodMat);
  leftPod.position.set(-width * 0.29, 0.015, 0);
  const rightPod = new THREE.Mesh(podGeo, bluePodMat);
  rightPod.position.set(width * 0.29, 0.015, 0);
  const midPod = new THREE.Mesh(centerPodGeo, whiteStrobeMat);
  midPod.position.set(0, 0.012, 0);
  barGroup.add(leftPod, rightPod, midPod);

  bodyGroup.add(barGroup);

  // Grille & rear deck red/blue repeater strobes matching reference photos
  const grilleL = new THREE.Mesh(bumperStrobeGeo, redPodMat);
  grilleL.position.set(-0.26, -0.02, -2.28);
  const grilleR = new THREE.Mesh(bumperStrobeGeo, bluePodMat);
  grilleR.position.set(0.26, -0.02, -2.28);
  bodyGroup.add(grilleL, grilleR);

  return {
    update: (timeSec: number, active: boolean, isDestroyed: boolean) => {
      if (isDestroyed || !active) {
        redPodMat.emissiveIntensity = 0.12;
        bluePodMat.emissiveIntensity = 0.12;
        whiteStrobeMat.emissiveIntensity = 0.05;
        return;
      }
      // Crisp double-pulse police flash cadence (180° out of phase red vs blue)
      const phase = (timeSec * 4.4) % 1;
      const redOn = (phase > 0.0 && phase < 0.18) || (phase > 0.24 && phase < 0.42);
      const blueOn = (phase > 0.5 && phase < 0.68) || (phase > 0.74 && phase < 0.92);
      const strobe = phase > 0.44 && phase < 0.49;

      redPodMat.emissiveIntensity = redOn ? 7.8 : 0.35;
      bluePodMat.emissiveIntensity = blueOn ? 8.2 : 0.35;
      whiteStrobeMat.emissiveIntensity = strobe ? 6.5 : 0.25;
    },
  };
}

/**
 * POLICE CATEGORY 1 — TOYOTA POLICE INTERCEPTOR ("UNIDAD 09")
 * Strictly follows reference sheet 1798579748769_e5e30727.jpg:
 * - Sculpted GR Supra-inspired coupe w/ double-bubble roof, fastback deck, ducktail + black GT rear wing
 * - Black & white police livery: white roof/doors ("POLICÍA · INTERCEPTOR" + gold shield), black nose/fenders/rear,
 *   hood "POLICÍA", fender "09", rear "INTERCEPTOR - 09" & "POL-09" plate
 * - Heavy black tubular steel front push bar w/ red tow hook + grille red/blue strobes
 * - Black stamped steelie wheels (`police_steelie`), crescent Supra LED taillights, quad exhausts
 */
export function buildToyotaPoliceInterceptorModel(
  chassisPivot: THREE.Group,
  bodyGroup: THREE.Group,
  cfg: VehicleConfig,
  mats: FleetModelMats,
  visualConfig: VehicleVisualConfig
): BuiltPoliceModel {
  const disposables: Array<THREE.BufferGeometry | THREE.Material | THREE.Texture> = [];
  const livery = createPoliceLiveryTextures();
  const hexTex = createHoneycombGrilleTexture(6, 2);
  const hexMat = new THREE.MeshStandardMaterial({ map: hexTex, roughness: 0.55, metalness: 0.32 });
  const whitePaintMat = new THREE.MeshPhysicalMaterial({
    color: visualConfig.secondaryColor ?? 0xf1f5f9,
    roughness: 0.33,
    metalness: 0.22,
    clearcoat: 0.64,
    clearcoatRoughness: 0.20,
    reflectivity: 0.58,
    envMapIntensity: 0.46,
  });
  const doorMat = new THREE.MeshStandardMaterial({ map: livery.doorPanelMap, roughness: 0.28, metalness: 0.12 });
  const hoodDecalMat = new THREE.MeshStandardMaterial({ map: livery.hoodTextMap, roughness: 0.32, metalness: 0.15 });
  const rearDecalMat = new THREE.MeshStandardMaterial({ map: livery.rearBadgeMap, roughness: 0.32, metalness: 0.18 });
  const numDecalMat = new THREE.MeshStandardMaterial({ map: livery.unitNumberMap, roughness: 0.35, metalness: 0.14 });
  const plateMat = new THREE.MeshStandardMaterial({
    map: livery.platePol09Map,
    emissive: 0xe2e8f0,
    emissiveMap: livery.platePol09Map,
    emissiveIntensity: 0.24,
    roughness: 0.38,
  });
  const steelBarMat = new THREE.MeshStandardMaterial({ color: 0x161a22, roughness: 0.48, metalness: 0.72 });
  const towHookMat = new THREE.MeshStandardMaterial({ color: 0xdc2626, roughness: 0.35, metalness: 0.5 });

  disposables.push(
    hexTex,
    hexMat,
    whitePaintMat,
    doorMat,
    hoodDecalMat,
    rearDecalMat,
    numDecalMat,
    plateMat,
    steelBarMat,
    towHookMat,
    { dispose: () => livery.dispose() } as unknown as THREE.Texture
  );

  // Muscular long-hood fastback coupe hull
  const stations: LoftStation[] = [
    { z: -2.26, halfWidthLow: 0.74, halfWidthMid: 0.84, halfWidthTop: 0.68, yBottom: -0.17, yShoulder: 0.06, yCenterTop: 0.10, crestDip: 0.03 },
    { z: -1.94, halfWidthLow: 0.88, halfWidthMid: 0.96, halfWidthTop: 0.84, yBottom: -0.19, yShoulder: 0.21, yCenterTop: 0.23, crestDip: 0.035 },
    { z: -1.42, halfWidthLow: 0.94, halfWidthMid: 1.03, halfWidthTop: 0.88, yBottom: -0.19, yShoulder: 0.33, yCenterTop: 0.33, crestDip: 0.025 },
    { z: -0.82, halfWidthLow: 0.92, halfWidthMid: 1.00, halfWidthTop: 0.84, yBottom: -0.19, yShoulder: 0.36, yCenterTop: 0.37, crestDip: 0.015 },
    { z: -0.14, halfWidthLow: 0.90, halfWidthMid: 0.97, halfWidthTop: 0.80, yBottom: -0.19, yShoulder: 0.37, yCenterTop: 0.38, crestDip: 0.015 },
    { z: 0.58,  halfWidthLow: 0.93, halfWidthMid: 1.02, halfWidthTop: 0.85, yBottom: -0.19, yShoulder: 0.42, yCenterTop: 0.42, crestDip: 0.02 },
    { z: 1.28,  halfWidthLow: 0.97, halfWidthMid: 1.08, halfWidthTop: 0.90, yBottom: -0.19, yShoulder: 0.48, yCenterTop: 0.46, crestDip: 0.025 },
    { z: 1.88,  halfWidthLow: 0.92, halfWidthMid: 1.01, halfWidthTop: 0.84, yBottom: -0.16, yShoulder: 0.46, yCenterTop: 0.48, crestDip: 0.01 },
    { z: 2.24,  halfWidthLow: 0.84, halfWidthMid: 0.92, halfWidthTop: 0.78, yBottom: -0.07, yShoulder: 0.43, yCenterTop: 0.50, crestDip: 0.0 },
  ];
  const bodyGeo = buildLoftedShell(stations, 28);
  const body = new THREE.Mesh(bodyGeo, mats.bodyPaintMat);
  body.castShadow = true;
  body.receiveShadow = true;
  bodyGroup.add(body);
  disposables.push(bodyGeo);

  addWheelArchFlares(bodyGroup, cfg, mats.bodyPaintMat, mats.trimMat, disposables, {
    flareRadiusScale: 1.17,
    archThickness: 0.042,
  });

  // Fastback double-bubble white roof & greenhouse windows
  const canopyGeo = buildLoftedShell([
    { z: -0.88, halfWidthLow: 0.74, halfWidthMid: 0.71, halfWidthTop: 0.58, yBottom: 0.34, yShoulder: 0.42, yCenterTop: 0.44 },
    { z: -0.44, halfWidthLow: 0.74, halfWidthMid: 0.70, halfWidthTop: 0.56, yBottom: 0.36, yShoulder: 0.66, yCenterTop: 0.78 },
    { z: 0.14,  halfWidthLow: 0.72, halfWidthMid: 0.68, halfWidthTop: 0.54, yBottom: 0.38, yShoulder: 0.72, yCenterTop: 0.83 },
    { z: 0.84,  halfWidthLow: 0.68, halfWidthMid: 0.62, halfWidthTop: 0.48, yBottom: 0.42, yShoulder: 0.64, yCenterTop: 0.71 },
    { z: 1.56,  halfWidthLow: 0.58, halfWidthMid: 0.52, halfWidthTop: 0.40, yBottom: 0.45, yShoulder: 0.53, yCenterTop: 0.55 },
  ], 20);
  bodyGroup.add(new THREE.Mesh(canopyGeo, mats.glassMat));

  // White patrol roof panel + A/C-pillars
  const roofCapGeo = buildBeveledAeroShape(
    [
      [-0.50, -0.48],
      [0.50, -0.48],
      [0.44, 0.52],
      [-0.44, 0.52],
    ],
    0.06,
    0.015,
    0.015
  );
  roofCapGeo.rotateX(Math.PI * 0.5);
  const roofCap = new THREE.Mesh(roofCapGeo, whitePaintMat);
  roofCap.position.set(0, 0.805, 0.16);
  bodyGroup.add(roofCap);
  disposables.push(canopyGeo, roofCapGeo);

  // White Police Door Panels ("POLICÍA · INTERCEPTOR" + gold shield) + "09" front fender/rear quarter decals
  const doorGeo = new THREE.PlaneGeometry(1.16, 0.44);
  const unitGeo = new THREE.PlaneGeometry(0.28, 0.24);
  [-1, 1].forEach((side) => {
    const dp = new THREE.Mesh(doorGeo, doorMat);
    dp.position.set(side * 1.005, 0.14, -0.02);
    dp.rotation.y = side > 0 ? Math.PI * 0.5 : -Math.PI * 0.5;
    bodyGroup.add(dp);

    const nFront = new THREE.Mesh(unitGeo, numDecalMat);
    nFront.position.set(side * 0.99, 0.14, -0.82);
    nFront.rotation.y = side > 0 ? Math.PI * 0.5 : -Math.PI * 0.5;
    const nRear = new THREE.Mesh(unitGeo, numDecalMat);
    nRear.position.set(side * 1.01, 0.20, 1.98);
    nRear.rotation.y = side > 0 ? Math.PI * 0.5 : -Math.PI * 0.5;
    bodyGroup.add(nFront, nRear);
  });

  // Hood bold "POLICÍA" decal
  const hoodDecalGeo = new THREE.PlaneGeometry(0.92, 0.28);
  const hoodDecal = new THREE.Mesh(hoodDecalGeo, hoodDecalMat);
  hoodDecal.position.set(0, 0.295, -1.56);
  hoodDecal.rotation.x = -Math.PI * 0.5 + 0.15;
  bodyGroup.add(hoodDecal);
  disposables.push(doorGeo, unitGeo, hoodDecalGeo);

  // Tubular black steel front push bar + red tow hook + grille mesh (signature Unidad 09 front!)
  const pushVGeo = new THREE.CylinderGeometry(0.032, 0.034, 0.42, 10);
  const pushHGeo = new THREE.CylinderGeometry(0.028, 0.028, 0.96, 10);
  pushHGeo.rotateZ(Math.PI * 0.5);
  [-0.44, 0.44].forEach((px) => {
    const post = new THREE.Mesh(pushVGeo, steelBarMat);
    post.position.set(px, -0.02, -2.35);
    post.rotation.x = 0.08;
    bodyGroup.add(post);
  });
  [-0.08, 0.08].forEach((py) => {
    const bar = new THREE.Mesh(pushHGeo, steelBarMat);
    bar.position.set(0, py, -2.37);
    bodyGroup.add(bar);
  });

  const towGeo = new THREE.TorusGeometry(0.034, 0.011, 6, 14);
  const tow = new THREE.Mesh(towGeo, towHookMat);
  tow.position.set(0.36, -0.15, -2.30);
  const frontGrilleGeo = new THREE.BoxGeometry(1.66, 0.20, 0.14);
  const frontGrille = new THREE.Mesh(frontGrilleGeo, hexMat);
  frontGrille.position.set(0, -0.08, -2.23);
  bodyGroup.add(tow, frontGrille);
  disposables.push(pushVGeo, pushHGeo, towGeo, frontGrilleGeo);

  // Swept GR Supra-inspired LED headlights w/ 3-module cluster
  const hlPodGeo = buildBeveledAeroShape(
    [
      [-0.22, -0.04],
      [0.20, -0.015],
      [0.16, 0.06],
      [-0.14, 0.035],
    ],
    0.12,
    0.008,
    0.006
  );
  const bulbGeo = new THREE.SphereGeometry(0.024, 8, 8);
  [-1, 1].forEach((side) => {
    const pod = new THREE.Mesh(hlPodGeo, mats.trimMat);
    pod.position.set(side * 0.64, 0.14, -2.14);
    pod.rotation.set(-0.20, side * -0.26, side * 0.10);
    if (side < 0) pod.scale.x = -1;
    bodyGroup.add(pod);
    for (let k = 0; k < 3; k++) {
      const b = new THREE.Mesh(bulbGeo, mats.headlightLedMat);
      b.position.set(side * (0.54 + k * 0.095), 0.13 + k * 0.012, -2.20 + k * 0.03);
      bodyGroup.add(b);
    }
  });
  disposables.push(hlPodGeo, bulbGeo);

  // Rear black wing + Crescent taillights + "INTERCEPTOR - 09" + "POL-09" plate + quad exhausts + diffuser
  const wingGeo = buildBeveledAeroShape(
    [
      [-0.16, 0.012],
      [0.0, 0.028],
      [0.16, 0.006],
      [0.14, -0.012],
      [-0.16, -0.01],
    ],
    1.86,
    0.01,
    0.008
  );
  wingGeo.rotateY(-Math.PI * 0.5);
  const wing = new THREE.Mesh(wingGeo, mats.glossBlackMat);
  wing.position.set(0, 0.72, 2.08);
  wing.rotation.x = 0.08;
  wing.castShadow = true;
  const endGeo = new THREE.BoxGeometry(0.026, 0.15, 0.34);
  const strutGeo = new THREE.BoxGeometry(0.03, 0.24, 0.12);
  [-0.93, 0.93].forEach((sx) => {
    const ep = new THREE.Mesh(endGeo, mats.glossBlackMat);
    ep.position.set(sx, 0.70, 2.08);
    bodyGroup.add(ep);
  });
  [-0.46, 0.46].forEach((px) => {
    const st = new THREE.Mesh(strutGeo, mats.trimMat);
    st.position.set(px, 0.59, 2.05);
    st.rotation.x = 0.16;
    bodyGroup.add(st);
  });
  bodyGroup.add(wing);

  [-1, 1].forEach((side) => {
    const tailCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(side * 0.40, 0.33, 2.26),
      new THREE.Vector3(side * 0.64, 0.37, 2.24),
      new THREE.Vector3(side * 0.85, 0.33, 2.18),
      new THREE.Vector3(side * 0.74, 0.27, 2.21),
    ]);
    const g = new THREE.TubeGeometry(tailCurve, 12, 0.016, 6, false);
    bodyGroup.add(new THREE.Mesh(g, mats.tailBladeMat));
    disposables.push(g);
  });

  const rearTxtGeo = new THREE.PlaneGeometry(0.68, 0.12);
  const rearTxt = new THREE.Mesh(rearTxtGeo, rearDecalMat);
  rearTxt.position.set(0, 0.27, 2.275);
  const plateGeo = new THREE.PlaneGeometry(0.46, 0.125);
  const plate = new THREE.Mesh(plateGeo, plateMat);
  plate.position.set(0, 0.14, 2.275);
  bodyGroup.add(rearTxt, plate);

  const exGeo = new THREE.CylinderGeometry(0.056, 0.056, 0.16, 14);
  exGeo.rotateX(Math.PI * 0.5);
  [-0.62, -0.50, 0.50, 0.62].forEach((ex) => {
    const pipe = new THREE.Mesh(exGeo, mats.brushedTitaniumMat);
    pipe.position.set(ex, -0.06, 2.22);
    bodyGroup.add(pipe);
  });

  const diffGeo = new THREE.BoxGeometry(1.62, 0.22, 0.24);
  const diff = new THREE.Mesh(diffGeo, hexMat);
  diff.position.set(0, -0.08, 2.16);
  const underGeo = new THREE.BoxGeometry(1.86, 0.07, 4.30);
  const under = new THREE.Mesh(underGeo, mats.trimMat);
  under.position.set(0, -0.21, -0.02);
  bodyGroup.add(diff, under);
  disposables.push(wingGeo, endGeo, strutGeo, rearTxtGeo, plateGeo, exGeo, diffGeo, underGeo);

  // Roof red/blue lightbar
  const policeLightbar = buildRoofLightbar(bodyGroup, mats, disposables, 0.87, 0.12, 1.12);

  // Side mirrors & Police Steelie Wheels
  const mirGeo = new THREE.SphereGeometry(0.076, 10, 8);
  mirGeo.scale(1.4, 0.65, 0.88);
  [-1, 1].forEach((side) => {
    const mir = new THREE.Mesh(mirGeo, mats.glossBlackMat);
    mir.position.set(side * 0.96, 0.44, -0.56);
    bodyGroup.add(mir);
  });
  disposables.push(mirGeo);

  const wheels = buildHighDetailWheels(chassisPivot, cfg, mats, 'police_steelie', disposables);

  // Articulated Police Driver + Passenger Tactical Gunner
  const officerRig = new PoliceOfficerRig({
    driverPos: { x: -0.32, y: 0.26, z: 0.06 },
    gunnerPos: { x: 0.32, y: 0.26, z: 0.06 },
    windowOutX: 0.34,
    windowSillY: 0.42,
  });
  bodyGroup.add(officerRig.group);

  return {
    exhaustLocalOffsets: [
      new THREE.Vector3(-0.56, 0.37, 2.24),
      new THREE.Vector3(0.56, 0.37, 2.24),
    ],
    exhaustTipLocalZ: 2.24,
    wheels,
    disposables,
    headlightPos: { x: 0.64, y: 0.14, z: -2.20 },
    policeLightbar,
    officerRig,
  };
}

/**
 * POLICE CATEGORY 2 — POLICE PURSUIT SPORTS CAR (Unidad 14)
 * Wide black/white high-speed pursuit exotic coupe (seen in urban pursuit reference),
 * large rear GT wing, aggressive aero splitter, red/blue lightbar & high-speed pursuit wheels.
 */
export function buildPoliceSportsCarModel(
  chassisPivot: THREE.Group,
  bodyGroup: THREE.Group,
  cfg: VehicleConfig,
  mats: FleetModelMats,
  visualConfig: VehicleVisualConfig
): BuiltPoliceModel {
  const disposables: Array<THREE.BufferGeometry | THREE.Material | THREE.Texture> = [];
  const livery = createPoliceLiveryTextures();
  const hexTex = createHoneycombGrilleTexture(7, 2);
  const hexMat = new THREE.MeshStandardMaterial({ map: hexTex, roughness: 0.52, metalness: 0.35 });
  const whiteMat = new THREE.MeshPhysicalMaterial({
    color: visualConfig.secondaryColor ?? 0xf8fafc,
    roughness: 0.32,
    metalness: 0.22,
    clearcoat: 0.66,
    clearcoatRoughness: 0.19,
    reflectivity: 0.58,
    envMapIntensity: 0.48,
  });
  const doorMat = new THREE.MeshStandardMaterial({ map: livery.sportsDoorMap, roughness: 0.28, metalness: 0.12 });
  const hoodMat = new THREE.MeshStandardMaterial({ map: livery.hoodTextMap, roughness: 0.30, metalness: 0.14 });
  const plateMat = new THREE.MeshStandardMaterial({
    map: livery.platePol14Map,
    emissive: 0xe2e8f0,
    emissiveMap: livery.platePol14Map,
    emissiveIntensity: 0.24,
    roughness: 0.38,
  });
  disposables.push(
    hexTex,
    hexMat,
    whiteMat,
    doorMat,
    hoodMat,
    plateMat,
    { dispose: () => livery.dispose() } as unknown as THREE.Texture
  );

  // Sleek wide exotic interceptor body
  const stations: LoftStation[] = [
    { z: -2.32, halfWidthLow: 0.74, halfWidthMid: 0.84, halfWidthTop: 0.65, yBottom: -0.18, yShoulder: 0.02, yCenterTop: 0.06, crestDip: 0.025 },
    { z: -1.94, halfWidthLow: 0.91, halfWidthMid: 1.00, halfWidthTop: 0.88, yBottom: -0.20, yShoulder: 0.19, yCenterTop: 0.20, crestDip: 0.035 },
    { z: -1.38, halfWidthLow: 0.96, halfWidthMid: 1.06, halfWidthTop: 0.92, yBottom: -0.20, yShoulder: 0.32, yCenterTop: 0.29, crestDip: 0.03 },
    { z: -0.68, halfWidthLow: 0.92, halfWidthMid: 1.00, halfWidthTop: 0.86, yBottom: -0.20, yShoulder: 0.35, yCenterTop: 0.35, crestDip: 0.02 },
    { z: 0.06,  halfWidthLow: 0.92, halfWidthMid: 0.99, halfWidthTop: 0.84, yBottom: -0.20, yShoulder: 0.39, yCenterTop: 0.39, crestDip: 0.02 },
    { z: 0.82,  halfWidthLow: 0.98, halfWidthMid: 1.08, halfWidthTop: 0.92, yBottom: -0.20, yShoulder: 0.48, yCenterTop: 0.46, crestDip: 0.028 },
    { z: 1.62,  halfWidthLow: 0.98, halfWidthMid: 1.09, halfWidthTop: 0.94, yBottom: -0.18, yShoulder: 0.51, yCenterTop: 0.48, crestDip: 0.024 },
    { z: 2.28,  halfWidthLow: 0.88, halfWidthMid: 0.97, halfWidthTop: 0.84, yBottom: -0.07, yShoulder: 0.45, yCenterTop: 0.45, crestDip: 0.01 },
  ];
  const bodyGeo = buildLoftedShell(stations, 28);
  const body = new THREE.Mesh(bodyGeo, mats.bodyPaintMat);
  body.castShadow = true;
  body.receiveShadow = true;
  bodyGroup.add(body);
  disposables.push(bodyGeo);

  addWheelArchFlares(bodyGroup, cfg, mats.bodyPaintMat, mats.trimMat, disposables, {
    flareRadiusScale: 1.17,
    archThickness: 0.04,
  });

  // White cabin doors + white pursuit roof + tinted glass bubble
  const canopyGeo = buildLoftedShell([
    { z: -0.96, halfWidthLow: 0.72, halfWidthMid: 0.69, halfWidthTop: 0.55, yBottom: 0.32, yShoulder: 0.40, yCenterTop: 0.42 },
    { z: -0.46, halfWidthLow: 0.73, halfWidthMid: 0.69, halfWidthTop: 0.54, yBottom: 0.35, yShoulder: 0.62, yCenterTop: 0.73 },
    { z: 0.14,  halfWidthLow: 0.70, halfWidthMid: 0.66, halfWidthTop: 0.50, yBottom: 0.38, yShoulder: 0.66, yCenterTop: 0.76 },
    { z: 0.86,  halfWidthLow: 0.62, halfWidthMid: 0.57, halfWidthTop: 0.44, yBottom: 0.41, yShoulder: 0.58, yCenterTop: 0.65 },
  ], 20);
  bodyGroup.add(new THREE.Mesh(canopyGeo, mats.glassMat));

  const roofGeo = buildBeveledAeroShape(
    [
      [-0.46, -0.40],
      [0.46, -0.40],
      [0.40, 0.42],
      [-0.40, 0.42],
    ],
    0.052,
    0.012,
    0.012
  );
  roofGeo.rotateX(Math.PI * 0.5);
  const roof = new THREE.Mesh(roofGeo, whiteMat);
  roof.position.set(0, 0.74, 0.04);
  bodyGroup.add(roof);
  disposables.push(canopyGeo, roofGeo);

  const doorGeo = new THREE.PlaneGeometry(1.18, 0.40);
  [-1, 1].forEach((side) => {
    const d = new THREE.Mesh(doorGeo, doorMat);
    d.position.set(side * 1.00, 0.12, -0.02);
    d.rotation.y = side > 0 ? Math.PI * 0.5 : -Math.PI * 0.5;
    bodyGroup.add(d);
  });
  const hoodGeo = new THREE.PlaneGeometry(0.92, 0.28);
  const hood = new THREE.Mesh(hoodGeo, hoodMat);
  hood.position.set(0, 0.275, -1.56);
  hood.rotation.x = -Math.PI * 0.5 + 0.17;
  bodyGroup.add(hood);
  disposables.push(doorGeo, hoodGeo);

  // Front aero splitter, hex grille & sharp twin blade headlights
  const splitterGeo = new THREE.BoxGeometry(2.00, 0.045, 0.34);
  const splitter = new THREE.Mesh(splitterGeo, mats.carbonMat);
  splitter.position.set(0, -0.21, -2.22);
  const grilleGeo = new THREE.BoxGeometry(1.74, 0.17, 0.14);
  const grille = new THREE.Mesh(grilleGeo, hexMat);
  grille.position.set(0, -0.09, -2.28);
  const hlGeo = new THREE.BoxGeometry(0.32, 0.042, 0.12);
  [-0.68, 0.68].forEach((hx) => {
    const hl = new THREE.Mesh(hlGeo, mats.headlightLedMat);
    hl.position.set(hx, 0.13, -2.18);
    hl.rotation.y = hx > 0 ? -0.22 : 0.22;
    bodyGroup.add(hl);
  });
  bodyGroup.add(splitter, grille);
  disposables.push(splitterGeo, grilleGeo, hlGeo);

  // Tall carbon GT spoiler, full-width pursuit lightbar & rear LED tail blades + POL-14 plate
  const wingGeo = buildBeveledAeroShape(
    [
      [-0.17, 0.012],
      [0.0, 0.028],
      [0.17, 0.008],
      [0.15, -0.012],
      [-0.17, -0.01],
    ],
    2.02,
    0.01,
    0.008
  );
  wingGeo.rotateY(-Math.PI * 0.5);
  const wing = new THREE.Mesh(wingGeo, mats.carbonMat);
  wing.position.set(0, 0.78, 2.12);
  wing.rotation.x = 0.08;
  wing.castShadow = true;
  const endGeo = new THREE.BoxGeometry(0.026, 0.16, 0.36);
  const strutGeo = new THREE.BoxGeometry(0.03, 0.30, 0.12);
  [-1.0, 1.0].forEach((sx) => {
    const ep = new THREE.Mesh(endGeo, whiteMat);
    ep.position.set(sx, 0.76, 2.12);
    bodyGroup.add(ep);
  });
  [-0.44, 0.44].forEach((px) => {
    const st = new THREE.Mesh(strutGeo, mats.glossBlackMat);
    st.position.set(px, 0.62, 2.08);
    st.rotation.x = 0.18;
    bodyGroup.add(st);
  });

  const tailGeo = new THREE.BoxGeometry(0.56, 0.036, 0.06);
  [-0.62, 0.62].forEach((tx) => {
    const tl = new THREE.Mesh(tailGeo, mats.tailBladeMat);
    tl.position.set(tx, 0.32, 2.29);
    bodyGroup.add(tl);
  });
  const plateGeo = new THREE.PlaneGeometry(0.48, 0.125);
  const plate = new THREE.Mesh(plateGeo, plateMat);
  plate.position.set(0, 0.14, 2.30);
  const diffGeo = new THREE.BoxGeometry(1.70, 0.24, 0.22);
  const diff = new THREE.Mesh(diffGeo, hexMat);
  diff.position.set(0, -0.06, 2.20);
  const exGeo = new THREE.CylinderGeometry(0.064, 0.064, 0.16, 14);
  exGeo.rotateX(Math.PI * 0.5);
  [-0.58, 0.58].forEach((ex) => {
    const pipe = new THREE.Mesh(exGeo, mats.brushedTitaniumMat);
    pipe.position.set(ex, 0.02, 2.26);
    bodyGroup.add(pipe);
  });
  const underGeo = new THREE.BoxGeometry(1.88, 0.07, 4.34);
  const under = new THREE.Mesh(underGeo, mats.trimMat);
  under.position.set(0, -0.21, -0.02);
  bodyGroup.add(wing, plate, diff, under);
  disposables.push(wingGeo, endGeo, strutGeo, tailGeo, plateGeo, diffGeo, exGeo, underGeo);

  const policeLightbar = buildRoofLightbar(bodyGroup, mats, disposables, 0.81, 0.04, 1.10);
  const wheels = buildHighDetailWheels(chassisPivot, cfg, mats, 'apex_5spoke', disposables);

  const officerRig = new PoliceOfficerRig({
    driverPos: { x: -0.31, y: 0.24, z: 0.05 },
    gunnerPos: { x: 0.31, y: 0.24, z: 0.05 },
    windowOutX: 0.34,
    windowSillY: 0.40,
  });
  bodyGroup.add(officerRig.group);

  return {
    exhaustLocalOffsets: [
      new THREE.Vector3(-0.58, 0.45, 2.26),
      new THREE.Vector3(0.58, 0.45, 2.26),
    ],
    exhaustTipLocalZ: 2.26,
    wheels,
    disposables,
    headlightPos: { x: 0.68, y: 0.13, z: -2.18 },
    policeLightbar,
    officerRig,
  };
}

/**
 * POLICE CATEGORY 3 — HEAVY TACTICAL POLICE SUV ("UNIDAD TÁCTICA 07")
 * Tall boxy high-mass pursuit & roadblock SUV (matching center roadblock in reference):
 * - Upright muscular SUV hood & full-length roof greenhouse (`heightM: 1.84`)
 * - Matte-black & slate tactical livery ("POLICÍA · UNIDAD TÁCTICA · 07", "TAC-07" plate)
 * - Heavy wrap-around steel brush guard / ramming bumper
 * - Wide roof rails + full-width police lightbar + `suv_tactical` 6-spoke heavy tires
 */
export function buildPoliceHeavySuvModel(
  chassisPivot: THREE.Group,
  bodyGroup: THREE.Group,
  cfg: VehicleConfig,
  mats: FleetModelMats,
  _visualConfig: VehicleVisualConfig
): BuiltPoliceModel {
  const disposables: Array<THREE.BufferGeometry | THREE.Material | THREE.Texture> = [];
  const livery = createPoliceLiveryTextures();
  const hexTex = createHoneycombGrilleTexture(8, 3);
  const hexMat = new THREE.MeshStandardMaterial({ map: hexTex, roughness: 0.56, metalness: 0.34 });
  const suvSideMat = new THREE.MeshStandardMaterial({ map: livery.suvSideMap, roughness: 0.38, metalness: 0.2 });
  const hoodMat = new THREE.MeshStandardMaterial({ map: livery.hoodTextMap, roughness: 0.36, metalness: 0.18 });
  const plateMat = new THREE.MeshStandardMaterial({
    map: livery.plateSuvMap,
    emissive: 0xe2e8f0,
    emissiveMap: livery.plateSuvMap,
    emissiveIntensity: 0.22,
    roughness: 0.4,
  });
  const armorSteelMat = new THREE.MeshStandardMaterial({ color: 0x161c24, roughness: 0.46, metalness: 0.78 });

  disposables.push(
    hexTex,
    hexMat,
    suvSideMat,
    hoodMat,
    plateMat,
    armorSteelMat,
    { dispose: () => livery.dispose() } as unknown as THREE.Texture
  );

  // Tall boxy SUV lower & mid bodywork (sits higher above road matching 0.43m offroad tires)
  const stations: LoftStation[] = [
    { z: -2.42, halfWidthLow: 0.88, halfWidthMid: 0.96, halfWidthTop: 0.88, yBottom: -0.06, yShoulder: 0.52, yCenterTop: 0.56, crestDip: 0.01 },
    { z: -1.96, halfWidthLow: 0.96, halfWidthMid: 1.04, halfWidthTop: 0.96, yBottom: -0.08, yShoulder: 0.62, yCenterTop: 0.66, crestDip: 0.01 },
    { z: -1.24, halfWidthLow: 0.98, halfWidthMid: 1.06, halfWidthTop: 0.96, yBottom: -0.08, yShoulder: 0.66, yCenterTop: 0.68, crestDip: 0.01 },
    { z: -0.30, halfWidthLow: 0.98, halfWidthMid: 1.06, halfWidthTop: 0.96, yBottom: -0.08, yShoulder: 0.68, yCenterTop: 0.70, crestDip: 0.005 },
    { z: 0.88,  halfWidthLow: 0.98, halfWidthMid: 1.06, halfWidthTop: 0.96, yBottom: -0.08, yShoulder: 0.68, yCenterTop: 0.70, crestDip: 0.005 },
    { z: 1.88,  halfWidthLow: 0.98, halfWidthMid: 1.05, halfWidthTop: 0.95, yBottom: -0.06, yShoulder: 0.68, yCenterTop: 0.69, crestDip: 0.005 },
    { z: 2.40,  halfWidthLow: 0.94, halfWidthMid: 1.01, halfWidthTop: 0.92, yBottom: 0.02,  yShoulder: 0.66, yCenterTop: 0.67, crestDip: 0.0 },
  ];
  const bodyGeo = buildLoftedShell(stations, 24);
  const body = new THREE.Mesh(bodyGeo, mats.bodyPaintMat);
  body.castShadow = true;
  body.receiveShadow = true;
  bodyGroup.add(body);
  disposables.push(bodyGeo);

  addWheelArchFlares(bodyGroup, cfg, armorSteelMat, mats.trimMat, disposables, {
    flareRadiusScale: 1.19,
    archThickness: 0.055,
    bodyDropOffset: 0.43,
  });

  // Tall full-length SUV greenhouse cabin (extends cleanly to rear D-pillar)
  const cabinGeo = buildLoftedShell([
    { z: -0.98, halfWidthLow: 0.90, halfWidthMid: 0.88, halfWidthTop: 0.78, yBottom: 0.64, yShoulder: 0.88, yCenterTop: 0.98 },
    { z: -0.42, halfWidthLow: 0.90, halfWidthMid: 0.87, halfWidthTop: 0.78, yBottom: 0.64, yShoulder: 1.24, yCenterTop: 1.35 },
    { z: 0.68,  halfWidthLow: 0.90, halfWidthMid: 0.87, halfWidthTop: 0.78, yBottom: 0.64, yShoulder: 1.25, yCenterTop: 1.36 },
    { z: 1.88,  halfWidthLow: 0.88, halfWidthMid: 0.85, halfWidthTop: 0.76, yBottom: 0.64, yShoulder: 1.22, yCenterTop: 1.32 },
    { z: 2.26,  halfWidthLow: 0.84, halfWidthMid: 0.80, halfWidthTop: 0.72, yBottom: 0.64, yShoulder: 1.12, yCenterTop: 1.20 },
  ], 18);
  bodyGroup.add(new THREE.Mesh(cabinGeo, mats.glassMat));

  // Painted roof slab + tactical roof rails + B/C/D pillars
  const roofGeo = new THREE.BoxGeometry(1.58, 0.065, 2.74);
  const roof = new THREE.Mesh(roofGeo, mats.bodyPaintMat);
  roof.position.set(0, 1.345, 0.72);
  roof.castShadow = true;
  const railGeo = new THREE.BoxGeometry(0.05, 0.065, 2.48);
  [-0.72, 0.72].forEach((rx) => {
    const r = new THREE.Mesh(railGeo, armorSteelMat);
    r.position.set(rx, 1.40, 0.74);
    bodyGroup.add(r);
  });
  const pillarGeo = new THREE.BoxGeometry(0.06, 0.56, 0.14);
  [-0.86, 0.86].forEach((px) => {
    [0.12, 1.04, 1.98].forEach((pz) => {
      const p = new THREE.Mesh(pillarGeo, mats.glossBlackMat);
      p.position.set(px, 0.98, pz);
      bodyGroup.add(p);
    });
  });
  bodyGroup.add(roof);
  disposables.push(cabinGeo, roofGeo, railGeo, pillarGeo);

  // Side tactical police markings + hood POLICÍA stencil
  const sideGeo = new THREE.PlaneGeometry(1.78, 0.44);
  [-1, 1].forEach((side) => {
    const dec = new THREE.Mesh(sideGeo, suvSideMat);
    dec.position.set(side * 1.07, 0.34, 0.14);
    dec.rotation.y = side > 0 ? Math.PI * 0.5 : -Math.PI * 0.5;
    bodyGroup.add(dec);
  });
  const hoodGeo = new THREE.PlaneGeometry(1.04, 0.34);
  const hood = new THREE.Mesh(hoodGeo, hoodMat);
  hood.position.set(0, 0.69, -1.68);
  hood.rotation.x = -Math.PI * 0.5 + 0.08;
  bodyGroup.add(hood);
  disposables.push(sideGeo, hoodGeo);

  // Heavy steel wrap-around ramming brush guard + wide mesh grille + rectangular SUV headlamps
  const guardVGeo = new THREE.CylinderGeometry(0.044, 0.046, 0.62, 10);
  const guardHGeo = new THREE.CylinderGeometry(0.038, 0.038, 1.72, 10);
  guardHGeo.rotateZ(Math.PI * 0.5);
  [-0.50, 0.50].forEach((gx) => {
    const post = new THREE.Mesh(guardVGeo, armorSteelMat);
    post.position.set(gx, 0.24, -2.52);
    bodyGroup.add(post);
  });
  [0.10, 0.32, 0.48].forEach((gy) => {
    const bar = new THREE.Mesh(guardHGeo, armorSteelMat);
    bar.position.set(0, gy, -2.54);
    bodyGroup.add(bar);
  });

  const grilleGeo = new THREE.BoxGeometry(1.12, 0.34, 0.12);
  const grille = new THREE.Mesh(grilleGeo, hexMat);
  grille.position.set(0, 0.34, -2.42);
  const hlGeo = new THREE.BoxGeometry(0.32, 0.16, 0.10);
  const hlTrimGeo = new THREE.BoxGeometry(0.36, 0.20, 0.08);
  [-0.76, 0.76].forEach((hx) => {
    const trim = new THREE.Mesh(hlTrimGeo, armorSteelMat);
    trim.position.set(hx, 0.36, -2.41);
    const hl = new THREE.Mesh(hlGeo, mats.headlightLedMat);
    hl.position.set(hx, 0.36, -2.425);
    bodyGroup.add(trim, hl);
  });
  bodyGroup.add(grille);
  disposables.push(guardVGeo, guardHGeo, grilleGeo, hlGeo, hlTrimGeo);

  // Rear heavy bumper, vertical SUV LED taillights, TAC-07 plate & dual exhausts
  const rearBumperGeo = new THREE.BoxGeometry(1.98, 0.22, 0.24);
  const rearBumper = new THREE.Mesh(rearBumperGeo, armorSteelMat);
  rearBumper.position.set(0, 0.06, 2.40);
  const tailGeo = new THREE.BoxGeometry(0.11, 0.38, 0.08);
  [-0.90, 0.90].forEach((tx) => {
    const tl = new THREE.Mesh(tailGeo, mats.tailBladeMat);
    tl.position.set(tx, 0.44, 2.40);
    bodyGroup.add(tl);
  });
  const plateGeo = new THREE.PlaneGeometry(0.50, 0.13);
  const plate = new THREE.Mesh(plateGeo, plateMat);
  plate.position.set(0, 0.34, 2.43);
  const exGeo = new THREE.CylinderGeometry(0.056, 0.056, 0.16, 12);
  exGeo.rotateX(Math.PI * 0.5);
  [-0.64, 0.64].forEach((ex) => {
    const pipe = new THREE.Mesh(exGeo, mats.brushedTitaniumMat);
    pipe.position.set(ex, 0.02, 2.42);
    bodyGroup.add(pipe);
  });
  const underGeo = new THREE.BoxGeometry(1.88, 0.10, 4.66);
  const under = new THREE.Mesh(underGeo, mats.trimMat);
  under.position.set(0, -0.06, 0);
  bodyGroup.add(rearBumper, plate, under);
  disposables.push(rearBumperGeo, tailGeo, plateGeo, exGeo, underGeo);

  const policeLightbar = buildRoofLightbar(bodyGroup, mats, disposables, 1.41, -0.16, 1.38);
  const wheels = buildHighDetailWheels(chassisPivot, cfg, mats, 'suv_tactical', disposables);

  // Driver + passenger gunner seated higher in SUV cabin
  const officerRig = new PoliceOfficerRig({
    driverPos: { x: -0.36, y: 0.64, z: -0.02 },
    gunnerPos: { x: 0.36, y: 0.64, z: -0.02 },
    windowOutX: 0.36,
    windowSillY: 0.78,
  });
  bodyGroup.add(officerRig.group);

  return {
    exhaustLocalOffsets: [
      new THREE.Vector3(-0.64, 0.45, 2.42),
      new THREE.Vector3(0.64, 0.45, 2.42),
    ],
    exhaustTipLocalZ: 2.42,
    wheels,
    disposables,
    headlightPos: { x: 0.76, y: 0.36, z: -2.42 },
    policeLightbar,
    officerRig,
  };
}
