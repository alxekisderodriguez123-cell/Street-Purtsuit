import * as THREE from 'three';
import type { VehicleConfig } from '../config/vehicleConfig';

export type HighDetailWheelStyle =
  | 'apex_5spoke'
  | 'rojo_y_hex'
  | 'obsidian_5spoke_red'
  | 'riley_10spoke'
  | 'police_steelie'
  | 'suv_tactical';

export interface WheelRigRef {
  hubPivot: THREE.Group;
  spinGroup: THREE.Group;
}

export interface GeoMaterialPalette {
  bodyPaintMat: THREE.MeshPhysicalMaterial;
  glossBlackMat: THREE.MeshPhysicalMaterial;
  carbonMat: THREE.MeshPhysicalMaterial;
  trimMat: THREE.MeshStandardMaterial;
  interiorMat: THREE.MeshStandardMaterial;
  tireMat: THREE.MeshStandardMaterial;
  rimMat: THREE.MeshStandardMaterial;
  rimBrightMat: THREE.MeshStandardMaterial;
  discMat: THREE.MeshStandardMaterial;
  caliperMat: THREE.MeshStandardMaterial;
}

function safeMakeCanvas(w: number, h: number): [HTMLCanvasElement | null, CanvasRenderingContext2D | null] {
  if (typeof document === 'undefined') return [null, null];
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d')];
}

function finalizeCanvasTexture(c: HTMLCanvasElement | null, repeatX = 1, repeatY = 1): THREE.Texture {
  if (!c) {
    const data = new Uint8Array([20, 24, 30, 255]);
    const tex = new THREE.DataTexture(data, 1, 1, THREE.RGBAFormat);
    tex.needsUpdate = true;
    return tex;
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  if (repeatX !== 1 || repeatY !== 1) {
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(repeatX, repeatY);
  }
  return tex;
}

/**
 * Generates a realistic 3D-shaded dark hexagonal honeycomb mesh grille texture
 * so front intakes, lower splitters, and rear grilles look authentic instead of flat boxes.
 */
export function createHoneycombGrilleTexture(repeatX = 6, repeatY = 2): THREE.Texture {
  const [c, ctx] = safeMakeCanvas(128, 128);
  if (c && ctx) {
    ctx.fillStyle = '#07090d';
    ctx.fillRect(0, 0, 128, 128);

    const r = 10;
    const dx = r * 1.732;
    const dy = r * 1.5;

    ctx.lineWidth = 2.4;
    for (let row = -1; row < 12; row++) {
      for (let col = -1; col < 10; col++) {
        const cx = col * dx + (row % 2 === 0 ? 0 : dx * 0.5);
        const cy = row * dy;
        ctx.beginPath();
        for (let k = 0; k < 6; k++) {
          const a = (Math.PI / 3) * k + Math.PI / 6;
          const px = cx + Math.cos(a) * (r * 0.86);
          const py = cy + Math.sin(a) * (r * 0.86);
          if (k === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.closePath();
        ctx.fillStyle = '#040507';
        ctx.fill();
        ctx.strokeStyle = '#2a323e';
        ctx.stroke();
      }
    }
  }
  return finalizeCanvasTexture(c, repeatX, repeatY);
}

/**
 * Generates realistic police patrol decals accurately matching Unidad 09,
 * Sports Interceptor, and Heavy Tactical SUV reference markings.
 */
export interface PoliceLiveryTextureBundle {
  doorPanelMap: THREE.Texture;
  hoodTextMap: THREE.Texture;
  rearBadgeMap: THREE.Texture;
  unitNumberMap: THREE.Texture;
  sportsDoorMap: THREE.Texture;
  suvSideMap: THREE.Texture;
  platePol09Map: THREE.Texture;
  platePol14Map: THREE.Texture;
  plateSuvMap: THREE.Texture;
  dispose: () => void;
}

export function createPoliceLiveryTextures(): PoliceLiveryTextureBundle {
  const drawShield = (ctx: CanvasRenderingContext2D, cx: number, cy: number, s: number) => {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(s, s);
    ctx.beginPath();
    ctx.moveTo(0, -34);
    ctx.lineTo(28, -24);
    ctx.quadraticCurveTo(28, 14, 0, 36);
    ctx.quadraticCurveTo(-28, 14, -28, -24);
    ctx.closePath();
    ctx.fillStyle = '#eab308';
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#78350f';
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, 0, 12, 0, Math.PI * 2);
    ctx.fillStyle = '#0f172a';
    ctx.fill();
    ctx.fillStyle = '#fde047';
    ctx.font = 'bold 11px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('★', 0, 1);
    ctx.restore();
  };

  // 1. White door panel with dark border stripe, "POLICÍA · INTERCEPTOR", and gold badge (Unidad 09 sheet)
  const [dc, dCtx] = safeMakeCanvas(512, 192);
  if (dc && dCtx) {
    dCtx.fillStyle = '#f1f5f9';
    dCtx.fillRect(0, 0, 512, 192);
    dCtx.fillStyle = '#0f172a';
    dCtx.fillRect(0, 168, 512, 24);
    dCtx.fillStyle = '#94a3b8';
    dCtx.fillRect(0, 0, 512, 6);
    dCtx.fillStyle = '#0b1220';
    dCtx.font = '900 54px sans-serif';
    dCtx.textAlign = 'left';
    dCtx.textBaseline = 'middle';
    dCtx.fillText('POLICÍA', 36, 78);
    dCtx.font = '800 22px sans-serif';
    dCtx.fillStyle = '#334155';
    dCtx.fillText('· INTERCEPTOR ·', 42, 124);
    drawShield(dCtx, 404, 92, 1.35);
  }
  const doorPanelMap = finalizeCanvasTexture(dc);

  // 2. Hood bold white "POLICÍA" lettering over deep patrol black
  const [hc, hCtx] = safeMakeCanvas(512, 160);
  if (hc && hCtx) {
    hCtx.fillStyle = '#0c1017';
    hCtx.fillRect(0, 0, 512, 160);
    hCtx.fillStyle = '#f8fafc';
    hCtx.font = '900 italic 78px sans-serif';
    hCtx.textAlign = 'center';
    hCtx.textBaseline = 'middle';
    hCtx.fillText('POLICÍA', 256, 84);
  }
  const hoodTextMap = finalizeCanvasTexture(hc);

  // 3. Rear deck "INTERCEPTOR - 09" & subtle silver crest
  const [rc, rCtx] = safeMakeCanvas(512, 96);
  if (rc && rCtx) {
    rCtx.fillStyle = '#0d1118';
    rCtx.fillRect(0, 0, 512, 96);
    rCtx.fillStyle = '#f8fafc';
    rCtx.font = '900 38px sans-serif';
    rCtx.textAlign = 'center';
    rCtx.textBaseline = 'middle';
    rCtx.fillText('INTERCEPTOR - 09', 256, 48);
  }
  const rearBadgeMap = finalizeCanvasTexture(rc);

  // 4. Quarter/Fender crisp "09" unit number
  const [nc, nCtx] = safeMakeCanvas(128, 128);
  if (nc && nCtx) {
    nCtx.fillStyle = '#0d1118';
    nCtx.fillRect(0, 0, 128, 128);
    nCtx.fillStyle = '#f8fafc';
    nCtx.font = '900 68px sans-serif';
    nCtx.textAlign = 'center';
    nCtx.textBaseline = 'middle';
    nCtx.fillText('09', 64, 68);
  }
  const unitNumberMap = finalizeCanvasTexture(nc);

  // 5. Sports Interceptor sleek white door decal ("POLICÍA 14")
  const [sc, sCtx] = safeMakeCanvas(512, 192);
  if (sc && sCtx) {
    sCtx.fillStyle = '#eef2f6';
    sCtx.fillRect(0, 0, 512, 192);
    sCtx.fillStyle = '#1d4ed8';
    sCtx.fillRect(0, 0, 512, 12);
    sCtx.fillStyle = '#dc2626';
    sCtx.fillRect(0, 166, 512, 10);
    sCtx.fillStyle = '#0f172a';
    sCtx.fillRect(0, 176, 512, 16);
    sCtx.font = '900 italic 54px sans-serif';
    sCtx.textAlign = 'left';
    sCtx.textBaseline = 'middle';
    sCtx.fillText('POLICÍA', 36, 82);
    sCtx.font = '800 24px sans-serif';
    sCtx.fillStyle = '#1e3a8a';
    sCtx.fillText('PERSECUCIÓN · 14', 42, 128);
    drawShield(sCtx, 414, 90, 1.25);
  }
  const sportsDoorMap = finalizeCanvasTexture(sc);

  // 6. Heavy Tactical SUV matte dark side stripe + "POLICÍA · UNIDAD PESADA"
  const [uc, uCtx] = safeMakeCanvas(512, 160);
  if (uc && uCtx) {
    uCtx.fillStyle = '#0e1218';
    uCtx.fillRect(0, 0, 512, 160);
    uCtx.fillStyle = '#e2e8f0';
    uCtx.fillRect(0, 128, 512, 10);
    uCtx.fillStyle = '#f8fafc';
    uCtx.font = '900 48px sans-serif';
    uCtx.textAlign = 'left';
    uCtx.textBaseline = 'middle';
    uCtx.fillText('POLICÍA', 28, 62);
    uCtx.fillStyle = '#94a3b8';
    uCtx.font = '800 20px sans-serif';
    uCtx.fillText('UNIDAD TÁCTICA · 07', 30, 104);
    drawShield(uCtx, 428, 72, 1.15);
  }
  const suvSideMap = finalizeCanvasTexture(uc);

  const makePlate = (txt: string, accent: string) => {
    const [pc, pCtx] = safeMakeCanvas(256, 64);
    if (pc && pCtx) {
      pCtx.fillStyle = '#e2e8f0';
      pCtx.fillRect(0, 0, 256, 64);
      pCtx.fillStyle = accent;
      pCtx.fillRect(0, 0, 256, 10);
      pCtx.strokeStyle = '#0f172a';
      pCtx.lineWidth = 5;
      pCtx.strokeRect(2.5, 2.5, 251, 59);
      pCtx.fillStyle = '#0f172a';
      pCtx.font = 'bold 34px sans-serif';
      pCtx.textAlign = 'center';
      pCtx.textBaseline = 'middle';
      pCtx.fillText(txt, 128, 37);
    }
    return finalizeCanvasTexture(pc);
  };

  const platePol09Map = makePlate('POL-09', '#1d4ed8');
  const platePol14Map = makePlate('POL-14', '#dc2626');
  const plateSuvMap = makePlate('TAC-07', '#334155');

  return {
    doorPanelMap,
    hoodTextMap,
    rearBadgeMap,
    unitNumberMap,
    sportsDoorMap,
    suvSideMap,
    platePol09Map,
    platePol14Map,
    plateSuvMap,
    dispose: () => {
      doorPanelMap.dispose();
      hoodTextMap.dispose();
      rearBadgeMap.dispose();
      unitNumberMap.dispose();
      sportsDoorMap.dispose();
      suvSideMap.dispose();
      platePol09Map.dispose();
      platePol14Map.dispose();
      plateSuvMap.dispose();
    },
  };
}

/**
 * Generates a rounded pneumatic tire profile via LatheGeometry.
 */
export function buildRoundedTireGeo(outerRadius: number, width: number, segments = 28): THREE.BufferGeometry {
  const hw = width * 0.5;
  const innerR = outerRadius * 0.65;
  const shoulderR = outerRadius * 0.96;
  const pts: THREE.Vector2[] = [
    new THREE.Vector2(innerR, -hw * 0.88),
    new THREE.Vector2(innerR + 0.036, -hw * 0.98),
    new THREE.Vector2(shoulderR, -hw),
    new THREE.Vector2(outerRadius, -hw * 0.82),
    new THREE.Vector2(outerRadius, hw * 0.82),
    new THREE.Vector2(shoulderR, hw),
    new THREE.Vector2(innerR + 0.036, hw * 0.98),
    new THREE.Vector2(innerR, hw * 0.88),
  ];
  const geo = new THREE.LatheGeometry(pts, segments);
  geo.rotateZ(Math.PI * 0.5);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds sculpted beveled wheel-arch eyebrow flares + recessed dark fender liners
 * around each of the 4 wheel wells so wheels never float or clip flat boxes.
 */
export function addWheelArchFlares(
  bodyGroup: THREE.Group,
  cfg: VehicleConfig,
  flareMat: THREE.Material,
  linerMat: THREE.Material,
  disposables: Array<THREE.BufferGeometry | THREE.Material | THREE.Texture>,
  options?: { flareRadiusScale?: number; archThickness?: number; bodyDropOffset?: number }
): void {
  const lf = cfg.wheelbase * (1 - cfg.frontWeightBias);
  const lr = cfg.wheelbase * cfg.frontWeightBias;
  const halfTrack = cfg.trackWidth * 0.5;
  const flareR = cfg.wheelRadius * (options?.flareRadiusScale ?? 1.18);
  const archThick = options?.archThickness ?? 0.044;
  const bodyDropOffset = options?.bodyDropOffset ?? 0.43;
  const archY = cfg.wheelRadius - bodyDropOffset;

  // Half-torus outer painted fender eyebrow + dark recessed wheel well tub
  const flareGeo = new THREE.TorusGeometry(flareR, archThick, 8, 22, Math.PI * 1.06);
  flareGeo.rotateY(Math.PI * 0.5);
  flareGeo.rotateZ(-Math.PI * 0.03);

  const linerGeo = new THREE.CylinderGeometry(flareR * 0.98, flareR * 0.98, cfg.wheelWidth * 1.38, 18, 1, false, 0, Math.PI);
  linerGeo.rotateZ(Math.PI * 0.5);
  linerGeo.rotateX(Math.PI * 0.5);

  disposables.push(flareGeo, linerGeo);

  const mounts = [
    { x: -halfTrack - cfg.wheelWidth * 0.48, z: -lf, isLeft: true },
    { x: halfTrack + cfg.wheelWidth * 0.48, z: -lf, isLeft: false },
    { x: -halfTrack - cfg.wheelWidth * 0.54, z: lr, isLeft: true },
    { x: halfTrack + cfg.wheelWidth * 0.54, z: lr, isLeft: false },
  ];

  mounts.forEach((m) => {
    const flare = new THREE.Mesh(flareGeo, flareMat);
    flare.position.set(m.x, archY, m.z);
    flare.scale.set(1.15, 1.0, 1.05);
    bodyGroup.add(flare);

    const liner = new THREE.Mesh(linerGeo, linerMat);
    liner.position.set(m.isLeft ? m.x + cfg.wheelWidth * 0.62 : m.x - cfg.wheelWidth * 0.62, archY, m.z);
    bodyGroup.add(liner);
  });
}

/**
 * Builds a realistic sculpted cockpit interior (dual sport seats w/ bolsters, dash cowl,
 * steering wheel, center console) visible through tinted glass.
 */
export function addDetailedCockpitInterior(
  bodyGroup: THREE.Group,
  interiorMat: THREE.Material,
  accentMat: THREE.Material,
  trimMat: THREE.Material,
  disposables: Array<THREE.BufferGeometry | THREE.Material | THREE.Texture>,
  options?: { baseY?: number; seatZ?: number; wide?: boolean; addRollbar?: boolean }
): void {
  const baseY = options?.baseY ?? 0.36;
  const seatZ = options?.seatZ ?? 0.14;
  const spread = options?.wide ? 0.36 : 0.28;

  const tubGeo = new THREE.BoxGeometry(options?.wide ? 1.46 : 1.18, 0.12, 1.38);
  const tub = new THREE.Mesh(tubGeo, interiorMat);
  tub.position.set(0, baseY, -0.02);

  const dashGeo = new THREE.BoxGeometry(options?.wide ? 1.42 : 1.14, 0.14, 0.36);
  const dash = new THREE.Mesh(dashGeo, trimMat);
  dash.position.set(0, baseY + 0.16, seatZ - 0.58);
  dash.rotation.x = -0.18;

  const consoleGeo = new THREE.BoxGeometry(0.16, 0.14, 0.92);
  const centerConsole = new THREE.Mesh(consoleGeo, trimMat);
  centerConsole.position.set(0, baseY + 0.09, seatZ - 0.12);

  // Digital instrument binnacle cowl behind steering wheel
  const binnacleGeo = new THREE.BoxGeometry(0.32, 0.085, 0.14);
  const binnacle = new THREE.Mesh(binnacleGeo, trimMat);
  binnacle.position.set(-spread, baseY + 0.255, seatZ - 0.56);
  binnacle.rotation.x = -0.22;

  // Driver steering wheel + center hub + crossbar + column on left side
  const steerGeo = new THREE.TorusGeometry(0.12, 0.017, 8, 18);
  const steerWheel = new THREE.Mesh(steerGeo, trimMat);
  steerWheel.position.set(-spread, baseY + 0.22, seatZ - 0.42);
  steerWheel.rotation.x = -0.35;

  const steerHubGeo = new THREE.CylinderGeometry(0.036, 0.036, 0.03, 10);
  steerHubGeo.rotateX(Math.PI * 0.5);
  const steerHub = new THREE.Mesh(steerHubGeo, accentMat);
  steerHub.position.set(-spread, baseY + 0.22, seatZ - 0.42);
  steerHub.rotation.x = -0.35;

  const steerSpokeGeo = new THREE.BoxGeometry(0.21, 0.022, 0.016);
  const steerSpoke = new THREE.Mesh(steerSpokeGeo, trimMat);
  steerSpoke.position.set(-spread, baseY + 0.215, seatZ - 0.42);
  steerSpoke.rotation.x = -0.35;

  const seatShape = new THREE.Shape();
  seatShape.moveTo(-0.07, 0);
  seatShape.lineTo(0.06, 0);
  seatShape.lineTo(0.10, 0.42);
  seatShape.lineTo(0.03, 0.48);
  seatShape.lineTo(-0.04, 0.44);
  seatShape.closePath();
  const seatGeo = new THREE.ExtrudeGeometry(seatShape, {
    depth: 0.34,
    bevelEnabled: true,
    bevelThickness: 0.02,
    bevelSize: 0.02,
    bevelSegments: 2,
  });
  seatGeo.translate(0, 0, -0.17);
  seatGeo.rotateY(Math.PI * 0.5);

  const headrestGeo = new THREE.BoxGeometry(0.22, 0.13, 0.09);
  const sideBolsterGeo = new THREE.BoxGeometry(0.065, 0.28, 0.36);

  [-spread, spread].forEach((sx) => {
    const seat = new THREE.Mesh(seatGeo, interiorMat);
    seat.position.set(sx, baseY + 0.02, seatZ);
    const bolster = new THREE.Mesh(headrestGeo, accentMat);
    bolster.position.set(sx, baseY + 0.38, seatZ + 0.08);
    const bL = new THREE.Mesh(sideBolsterGeo, interiorMat);
    bL.position.set(sx - 0.18, baseY + 0.16, seatZ - 0.02);
    bL.rotation.z = -0.12;
    const bR = new THREE.Mesh(sideBolsterGeo, interiorMat);
    bR.position.set(sx + 0.18, baseY + 0.16, seatZ - 0.02);
    bR.rotation.z = 0.12;
    bodyGroup.add(seat, bolster, bL, bR);
  });

  const mirrorGeo = new THREE.BoxGeometry(0.17, 0.045, 0.04);
  const mirror = new THREE.Mesh(mirrorGeo, trimMat);
  mirror.position.set(0, baseY + 0.34, seatZ - 0.52);

  bodyGroup.add(tub, dash, centerConsole, binnacle, steerWheel, steerHub, steerSpoke, mirror);
  disposables.push(
    tubGeo,
    dashGeo,
    consoleGeo,
    binnacleGeo,
    steerGeo,
    steerHubGeo,
    steerSpokeGeo,
    seatGeo,
    headrestGeo,
    sideBolsterGeo,
    mirrorGeo
  );

  if (options?.addRollbar) {
    const barGeo = new THREE.TorusGeometry(0.46, 0.022, 6, 16, Math.PI);
    const bar = new THREE.Mesh(barGeo, trimMat);
    bar.position.set(0, baseY + 0.14, seatZ + 0.24);
    bodyGroup.add(bar);
    disposables.push(barGeo);
  }
}

/**
 * Generates high-detail multi-piece concave wheels (open barrel, visible brake discs/calipers,
 * beveled tapered spokes, optional crimson rim stripe, or stamped police steelie pattern).
 */
export function buildHighDetailWheels(
  chassisPivot: THREE.Group,
  cfg: VehicleConfig,
  mats: GeoMaterialPalette,
  style: HighDetailWheelStyle,
  disposables: Array<THREE.BufferGeometry | THREE.Material | THREE.Texture>
): WheelRigRef[] {
  const wheelR = cfg.wheelRadius;
  const baseW = cfg.wheelWidth;

  const tireGeoF = buildRoundedTireGeo(wheelR, baseW);
  const tireGeoR = buildRoundedTireGeo(wheelR, baseW * (style === 'suv_tactical' ? 1.05 : 1.18));

  // Open-ended outer lip + recessed inner barrel so spokes & brake rotor have genuine depth
  const barrelOuterGeo = new THREE.CylinderGeometry(wheelR * 0.68, wheelR * 0.68, baseW * 0.88, 26, 1, true);
  barrelOuterGeo.rotateZ(Math.PI * 0.5);
  const innerBackingGeo = new THREE.CylinderGeometry(wheelR * 0.64, wheelR * 0.64, 0.028, 22);
  innerBackingGeo.rotateZ(Math.PI * 0.5);
  const rimLipGeo = new THREE.TorusGeometry(wheelR * 0.665, 0.017, 8, 28);
  rimLipGeo.rotateY(Math.PI * 0.5);

  const hubCapGeo = new THREE.CylinderGeometry(wheelR * 0.175, wheelR * 0.195, baseW * 0.36, 14);
  hubCapGeo.rotateZ(Math.PI * 0.5);
  const centerNutGeo = new THREE.CylinderGeometry(wheelR * 0.085, wheelR * 0.105, baseW * 0.42, 6);
  centerNutGeo.rotateZ(Math.PI * 0.5);
  const discGeo = new THREE.CylinderGeometry(wheelR * 0.54, wheelR * 0.54, 0.036, 20);
  discGeo.rotateZ(Math.PI * 0.5);
  const discHatGeo = new THREE.CylinderGeometry(wheelR * 0.25, wheelR * 0.27, 0.068, 16);
  discHatGeo.rotateZ(Math.PI * 0.5);
  const caliperGeo = new THREE.BoxGeometry(0.10, 0.22, 0.14);

  // Tapered beveled 3D spoke profile extruded cleanly from hub to outer barrel
  const spokeShape = new THREE.Shape();
  const hubR = wheelR * 0.14;
  const endR = wheelR * 0.66;
  const spokeHalfBase = style === 'obsidian_5spoke_red' ? 0.032 : style === 'riley_10spoke' ? 0.014 : style === 'suv_tactical' ? 0.034 : 0.024;
  const spokeHalfTip = style === 'obsidian_5spoke_red' ? 0.044 : style === 'riley_10spoke' ? 0.011 : 0.018;
  spokeShape.moveTo(-spokeHalfBase, hubR);
  spokeShape.lineTo(spokeHalfBase, hubR);
  spokeShape.lineTo(spokeHalfTip, endR);
  spokeShape.lineTo(-spokeHalfTip, endR);
  spokeShape.closePath();

  const spokeGeo = new THREE.ExtrudeGeometry(spokeShape, {
    depth: 0.034,
    bevelEnabled: true,
    bevelThickness: 0.005,
    bevelSize: 0.004,
    bevelSegments: 1,
  });
  spokeGeo.center();
  spokeGeo.rotateY(Math.PI * 0.5);

  disposables.push(
    tireGeoF,
    tireGeoR,
    barrelOuterGeo,
    innerBackingGeo,
    rimLipGeo,
    hubCapGeo,
    centerNutGeo,
    discGeo,
    discHatGeo,
    caliperGeo,
    spokeGeo
  );

  let redStripeMat: THREE.MeshStandardMaterial | null = null;
  if (style === 'obsidian_5spoke_red') {
    redStripeMat = new THREE.MeshStandardMaterial({
      color: 0xe11d28,
      emissive: 0x450a0a,
      emissiveIntensity: 0.28,
      roughness: 0.24,
      metalness: 0.45,
    });
    disposables.push(redStripeMat);
  }

  let steelHoleGeo: THREE.CylinderGeometry | null = null;
  let steelFaceGeo: THREE.CylinderGeometry | null = null;
  if (style === 'police_steelie') {
    steelFaceGeo = new THREE.CylinderGeometry(wheelR * 0.65, wheelR * 0.65, 0.04, 22);
    steelFaceGeo.rotateZ(Math.PI * 0.5);
    steelHoleGeo = new THREE.CylinderGeometry(wheelR * 0.075, wheelR * 0.075, 0.052, 10);
    steelHoleGeo.rotateZ(Math.PI * 0.5);
    disposables.push(steelFaceGeo, steelHoleGeo);
  }

  const lf = cfg.wheelbase * (1 - cfg.frontWeightBias);
  const lr = cfg.wheelbase * cfg.frontWeightBias;
  const halfTrack = cfg.trackWidth * 0.5;
  const rearWidening = style === 'suv_tactical' ? 0.02 : 0.05;
  const offsets = [
    { x: -halfTrack, z: -lf, isLeft: true, isFront: true },
    { x: halfTrack, z: -lf, isLeft: false, isFront: true },
    { x: -halfTrack - rearWidening, z: lr, isLeft: true, isFront: false },
    { x: halfTrack + rearWidening, z: lr, isLeft: false, isFront: false },
  ];

  const wheels: WheelRigRef[] = [];

  for (const wo of offsets) {
    const hubPivot = new THREE.Group();
    hubPivot.position.set(wo.x, wheelR, wo.z);
    const spinGroup = new THREE.Group();

    const wWidth = wo.isFront ? baseW : baseW * (style === 'suv_tactical' ? 1.05 : 1.18);
    const sideSign = wo.isLeft ? -1 : 1;

    const tire = new THREE.Mesh(wo.isFront ? tireGeoF : tireGeoR, mats.tireMat);
    tire.castShadow = true;
    spinGroup.add(tire);

    const barrel = new THREE.Mesh(barrelOuterGeo, mats.rimMat);
    barrel.scale.x = wo.isFront ? 1 : 1.14;
    spinGroup.add(barrel);

    const innerBack = new THREE.Mesh(innerBackingGeo, mats.trimMat);
    innerBack.position.x = -sideSign * (wWidth * 0.34);
    spinGroup.add(innerBack);

    const lip = new THREE.Mesh(rimLipGeo, redStripeMat ?? mats.rimBrightMat);
    lip.position.x = sideSign * (wWidth * 0.44);
    spinGroup.add(lip);

    // Brake disc, hat bell & caliper tucked realistically behind outer spoke plane
    const disc = new THREE.Mesh(discGeo, mats.discMat);
    disc.position.x = sideSign * (wWidth * 0.08);
    const discHat = new THREE.Mesh(discHatGeo, mats.trimMat);
    discHat.position.x = sideSign * (wWidth * 0.09);
    spinGroup.add(disc, discHat);

    const spokeFaceX = sideSign * (wWidth * 0.34);

    if (style === 'police_steelie' && steelFaceGeo && steelHoleGeo) {
      const face = new THREE.Mesh(steelFaceGeo, mats.rimMat);
      face.position.x = sideSign * (wWidth * 0.32);
      spinGroup.add(face);
      for (let h = 0; h < 10; h++) {
        const a = (h / 10) * Math.PI * 2;
        const hole = new THREE.Mesh(steelHoleGeo, mats.trimMat);
        hole.position.set(
          sideSign * (wWidth * 0.33),
          Math.cos(a) * wheelR * 0.44,
          Math.sin(a) * wheelR * 0.44
        );
        spinGroup.add(hole);
      }
      const centerCap = new THREE.Mesh(hubCapGeo, mats.rimBrightMat);
      centerCap.position.x = sideSign * (wWidth * 0.34);
      spinGroup.add(centerCap);
    } else if (style === 'rojo_y_hex') {
      for (let s = 0; s < 5; s++) {
        const a = (s / 5) * Math.PI * 2;
        [-0.22, 0.22].forEach((spread) => {
          const sp = new THREE.Mesh(spokeGeo, mats.rimBrightMat);
          const armAngle = a + spread;
          sp.position.set(
            spokeFaceX,
            Math.cos(armAngle) * (wheelR * 0.40),
            Math.sin(armAngle) * (wheelR * 0.40)
          );
          sp.rotation.x = armAngle;
          sp.rotation.z = sideSign * -0.09; // subtle concave dish
          spinGroup.add(sp);
        });
      }
    } else {
      const count = style === 'riley_10spoke' ? 10 : style === 'suv_tactical' ? 6 : 5;
      const mat = style === 'obsidian_5spoke_red' ? mats.rimMat : mats.rimBrightMat;
      for (let s = 0; s < count; s++) {
        const a = (s / count) * Math.PI * 2;
        const sp = new THREE.Mesh(spokeGeo, mat);
        sp.position.set(
          spokeFaceX,
          Math.cos(a) * (wheelR * 0.40),
          Math.sin(a) * (wheelR * 0.40)
        );
        sp.rotation.x = a;
        sp.rotation.z = sideSign * -0.08;
        spinGroup.add(sp);
      }
    }

    if (style !== 'police_steelie') {
      const cap = new THREE.Mesh(hubCapGeo, mats.glossBlackMat);
      cap.position.x = sideSign * (wWidth * 0.30);
      const nut = new THREE.Mesh(
        centerNutGeo,
        style === 'obsidian_5spoke_red' ? (redStripeMat ?? mats.caliperMat) : mats.rimBrightMat
      );
      nut.position.x = sideSign * (wWidth * 0.32);
      spinGroup.add(cap, nut);
    }

    const caliper = new THREE.Mesh(caliperGeo, mats.caliperMat);
    caliper.position.set(sideSign * (wWidth * 0.11), 0.05, 0.13);
    hubPivot.add(caliper);

    hubPivot.add(spinGroup);
    chassisPivot.add(hubPivot);
    wheels.push({ hubPivot, spinGroup });
  }

  return wheels;
}

/**
 * Helper to create a clean beveled extruded wing/blade/splitter/fin along XZ or XY.
 */
export function buildBeveledAeroShape(
  points: ReadonlyArray<readonly [number, number]>,
  depth: number,
  bevelThickness = 0.01,
  bevelSize = 0.008
): THREE.ExtrudeGeometry {
  const s = new THREE.Shape();
  points.forEach(([x, y], idx) => {
    if (idx === 0) s.moveTo(x, y);
    else s.lineTo(x, y);
  });
  s.closePath();
  const geo = new THREE.ExtrudeGeometry(s, {
    depth,
    bevelEnabled: true,
    bevelThickness,
    bevelSize,
    bevelSegments: 2,
  });
  geo.center();
  return geo;
}
