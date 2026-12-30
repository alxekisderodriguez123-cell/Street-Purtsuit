import * as THREE from 'three';

export interface BuildingTextureSet {
  map: THREE.CanvasTexture;
  emissiveMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
}

export interface VehicleTextureSet {
  carbonMap: THREE.CanvasTexture;
  tireSidewallMap: THREE.CanvasTexture;
  brakeDiscMap: THREE.CanvasTexture;
  contactShadowMap: THREE.CanvasTexture;
  plateMap: THREE.CanvasTexture;
  flameStreakMap: THREE.CanvasTexture;
  dispose: () => void;
}

export interface ProceduralTextureSet extends VehicleTextureSet {
  roadMap: THREE.CanvasTexture;
  roadRoughnessMap: THREE.CanvasTexture;
  roadNormalMap: THREE.CanvasTexture;
  barrierMap: THREE.CanvasTexture;
  sidewalkMap: THREE.CanvasTexture;
  grassMap: THREE.CanvasTexture;
  groundMap: THREE.CanvasTexture;
  buildings: [BuildingTextureSet, BuildingTextureSet, BuildingTextureSet];
  storefronts: THREE.CanvasTexture[];
  billboards: THREE.CanvasTexture[];
  startBannerMap: THREE.CanvasTexture;
  finishBannerMap: THREE.CanvasTexture;
  hazardMap: THREE.CanvasTexture;
  smokePuffMap: THREE.CanvasTexture;
  lampPoolMap: THREE.CanvasTexture;
  chevronMap: THREE.CanvasTexture;
}

function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  return [canvas, ctx];
}

function seededRand(seedInit: number): () => number {
  let seed = seedInit;
  return () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
}

/**
 * Generates a linear normal map from a grayscale height canvas using Sobel differences.
 */
function buildNormalFromHeight(heightCanvas: HTMLCanvasElement, strength: number): THREE.CanvasTexture {
  const w = heightCanvas.width;
  const h = heightCanvas.height;
  const srcCtx = heightCanvas.getContext('2d')!;
  const srcData = srcCtx.getImageData(0, 0, w, h).data;

  const [outCanvas, outCtx] = makeCanvas(w, h);
  const outImg = outCtx.createImageData(w, h);
  const out = outImg.data;

  const sample = (x: number, y: number): number => {
    const cx = ((x % w) + w) % w;
    const cy = ((y % h) + h) % h;
    return srcData[(cy * w + cx) * 4] / 255;
  };

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const dx = (sample(x + 1, y) - sample(x - 1, y)) * strength;
      const dy = (sample(x, y + 1) - sample(x, y - 1)) * strength;
      const nz = 1.0;
      const invLen = 1.0 / Math.sqrt(dx * dx + dy * dy + nz * nz);
      const idx = (y * w + x) * 4;
      out[idx] = Math.round(((-dx * invLen) * 0.5 + 0.5) * 255);
      out[idx + 1] = Math.round(((-dy * invLen) * 0.5 + 0.5) * 255);
      out[idx + 2] = Math.round(((nz * invLen) * 0.5 + 0.5) * 255);
      out[idx + 3] = 255;
    }
  }
  outCtx.putImageData(outImg, 0, 0);
  const tex = new THREE.CanvasTexture(outCanvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

function buildBuildingTextureSet(
  archetype: 0 | 1 | 2,
  aniso: number
): BuildingTextureSet {
  const rand = seededRand(1007 + archetype * 7919);
  const w = 512;
  const h = 512;

  const [colC, col] = makeCanvas(w, h);
  const [emiC, emi] = makeCanvas(w, h);
  const [rghC, rgh] = makeCanvas(w, h);

  // Archetype 0: Modern glass curtain-wall skyscraper (cool cyan/white offices)
  // Archetype 1: Contemporary concrete/glass mid-rise (warm residential pockets)
  // Archetype 2: Dark high-tech commercial tower (deep slate mullions + bold neon accents)
  const baseWall = archetype === 0 ? '#111b2b' : archetype === 1 ? '#1c2028' : '#0f1622';
  const mullionCol = archetype === 0 ? '#273549' : archetype === 1 ? '#363d4a' : '#223044';
  col.fillStyle = baseWall;
  col.fillRect(0, 0, w, h);

  emi.fillStyle = '#000000';
  emi.fillRect(0, 0, w, h);

  // Base roughness: matte structural concrete vs glossy glass panes
  rgh.fillStyle = archetype === 0 ? '#6e6e6e' : '#c8c8c8';
  rgh.fillRect(0, 0, w, h);

  const cols = archetype === 0 ? 8 : archetype === 1 ? 6 : 10;
  const rows = archetype === 0 ? 14 : archetype === 1 ? 10 : 12;
  const cellW = w / cols;
  const cellH = h / rows;
  const padX = archetype === 0 ? 4 : archetype === 1 ? 7 : 3;
  const padY = archetype === 0 ? 5 : archetype === 1 ? 8 : 6;

  // Subtle interior horizontal blind / glow mood per floor (varied dark/dim/busy floors)
  for (let r = 0; r < rows; r++) {
    const sy = r * cellH;
    col.fillStyle = mullionCol;
    col.fillRect(0, sy, w, padY);
    rgh.fillStyle = '#d4d4d4';
    rgh.fillRect(0, sy, w, padY);

    const roll = rand();
    const floorLitBias = roll < 0.22 ? 0.14 : roll < 0.62 ? 0.42 : 0.72;
    for (let c = 0; c < cols; c++) {
      const wx = c * cellW + padX;
      const wy = sy + padY;
      const ww = cellW - padX * 2;
      const wh = cellH - padY * 1.6;

      // Reflective dark architectural window glass base
      const glassShade = 20 + Math.floor(rand() * 20);
      col.fillStyle = `rgb(${glassShade}, ${glassShade + 13}, ${glassShade + 28})`;
      col.fillRect(wx, wy, ww, wh);
      // Windows are smooth & glossy to catch Manhattan night reflections
      rgh.fillStyle = archetype === 0 ? '#141414' : '#1e1e1e';
      rgh.fillRect(wx, wy, ww, wh);

      // Subtle window frame inset shadow
      col.strokeStyle = 'rgba(0,0,0,0.58)';
      col.lineWidth = 2;
      col.strokeRect(wx, wy, ww, wh);

      // Illuminated interiors: some bright, some dim, many dark
      if (rand() < floorLitBias) {
        let lightColor: string;
        if (archetype === 0) {
          // Modern Manhattan glass office tower: warm white, cool fluorescent, occasional golden room
          const cr = rand();
          lightColor = cr < 0.44 ? '#fef3c7' : cr < 0.76 ? '#dbeafe' : cr < 0.92 ? '#fde68a' : '#bae6fd';
        } else if (archetype === 1) {
          // Brick/masonry mixed commercial & residential mid-rise: cozy warm amber & tungsten
          const cr = rand();
          lightColor = cr < 0.56 ? '#fcd39d' : cr < 0.84 ? '#fde68a' : '#e0f2fe';
        } else {
          // Corporate stone & glass commercial tower: crisp neutral-white & soft warm offices
          const cr = rand();
          lightColor = cr < 0.46 ? '#f1f5f9' : cr < 0.78 ? '#fde68a' : '#c7d2fe';
        }

        const tier = rand();
        const brightness = tier < 0.34 ? 0.28 + rand() * 0.20 : tier < 0.74 ? 0.52 + rand() * 0.22 : 0.78 + rand() * 0.20;

        col.globalAlpha = brightness * 0.82;
        col.fillStyle = lightColor;
        col.fillRect(wx + 2, wy + 2, ww - 4, wh - 4);
        col.globalAlpha = 1;

        emi.globalAlpha = brightness * (archetype === 0 ? 0.86 : 0.78);
        emi.fillStyle = lightColor;
        emi.fillRect(wx + 2, wy + 2, ww - 4, wh - 4);
        emi.globalAlpha = 1;

        // Subtle interior ceiling fixture glow bar for busy commercial offices
        if (brightness > 0.65 && rand() < 0.65) {
          emi.fillStyle = 'rgba(255,255,255,0.42)';
          emi.fillRect(wx + 5, wy + 4, ww - 10, Math.max(2, wh * 0.14));
        }

        // Dark interior column / desk silhouette for 3D depth
        if (rand() < 0.58) {
          const splitX = wx + ww * (0.32 + rand() * 0.36);
          emi.fillStyle = 'rgba(0,0,0,0.48)';
          emi.fillRect(splitX, wy + 2, 3, wh - 4);
        }
        // Occasional half-drawn blinds
        if (rand() < 0.34) {
          emi.fillStyle = 'rgba(0,0,0,0.68)';
          emi.fillRect(wx + 2, wy + 2, ww - 4, wh * 0.36);
        }
      }
    }
  }

  // Vertical architectural mullions
  for (let c = 0; c <= cols; c++) {
    const mx = c * cellW;
    col.fillStyle = mullionCol;
    col.fillRect(mx - 2, 0, 4, h);
    rgh.fillStyle = '#cfcfcf';
    rgh.fillRect(mx - 2, 0, 4, h);
  }

  // Subtle architectural warm-white corner pilaster lighting on archetype 2 (classy Manhattan tower)
  if (archetype === 2) {
    emi.fillStyle = 'rgba(253, 230, 178, 0.55)';
    emi.fillRect(5, 0, 3, h);
    emi.fillRect(w - 8, 0, 3, h);
    col.fillStyle = '#d6d3d1';
    col.fillRect(5, 0, 3, h);
    col.fillRect(w - 8, 0, 3, h);
  }

  const map = new THREE.CanvasTexture(colC);
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = aniso;

  const emissiveMap = new THREE.CanvasTexture(emiC);
  emissiveMap.wrapS = THREE.RepeatWrapping;
  emissiveMap.wrapT = THREE.RepeatWrapping;
  emissiveMap.colorSpace = THREE.SRGBColorSpace;
  emissiveMap.anisotropy = aniso;

  const roughnessMap = new THREE.CanvasTexture(rghC);
  roughnessMap.wrapS = THREE.RepeatWrapping;
  roughnessMap.wrapT = THREE.RepeatWrapping;
  roughnessMap.anisotropy = aniso;

  return { map, emissiveMap, roughnessMap };
}

function buildBillboardTexture(
  title: string,
  subtitle: string,
  bgTop: string,
  bgBot: string,
  accent: string,
  aniso: number
): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(512, 256);
  const grad = ctx.createLinearGradient(0, 0, 512, 256);
  grad.addColorStop(0, bgTop);
  grad.addColorStop(1, bgBot);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 512, 256);

  // Subtle diagonal graphic accent
  ctx.fillStyle = accent;
  ctx.globalAlpha = 0.22;
  ctx.beginPath();
  ctx.moveTo(310, 0);
  ctx.lineTo(512, 0);
  ctx.lineTo(420, 256);
  ctx.lineTo(220, 256);
  ctx.closePath();
  ctx.fill();
  ctx.globalAlpha = 1;

  // Frame border
  ctx.strokeStyle = accent;
  ctx.lineWidth = 8;
  ctx.strokeRect(8, 8, 496, 240);

  ctx.fillStyle = '#f8fafc';
  ctx.font = 'bold italic 68px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(title, 256, 108);

  ctx.fillStyle = accent;
  ctx.font = 'bold 26px sans-serif';
  ctx.fillText(subtitle, 256, 178);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = aniso;
  return tex;
}

/**
 * Lightweight texture set required exclusively by VehicleMesh (carbon weave, tire tread,
 * brake disc, contact shadow, license plate, exhaust flame). Safe to create eagerly for the garage.
 */
export function createVehicleTextures(maxAnisotropy: number): VehicleTextureSet {
  const aniso = Math.min(8, Math.max(1, maxAnisotropy));

  // Carbon fiber weave texture for vehicle aero parts
  const [cfC, cfCtx] = makeCanvas(64, 64);
  cfCtx.fillStyle = '#0e1116';
  cfCtx.fillRect(0, 0, 64, 64);
  for (let y = 0; y < 64; y += 8) {
    for (let x = 0; x < 64; x += 8) {
      const even = ((x + y) / 8) % 2 === 0;
      cfCtx.fillStyle = even ? '#262b34' : '#161a21';
      cfCtx.fillRect(x, y, 7, 3);
      cfCtx.fillStyle = even ? '#161a21' : '#262b34';
      cfCtx.fillRect(x, y + 4, 7, 3);
    }
  }
  const carbonMap = new THREE.CanvasTexture(cfC);
  carbonMap.wrapS = THREE.RepeatWrapping;
  carbonMap.wrapT = THREE.RepeatWrapping;
  carbonMap.repeat.set(8, 8);
  carbonMap.colorSpace = THREE.SRGBColorSpace;
  carbonMap.anisotropy = aniso;

  // Tire tread & subtle sidewall text accent
  const [trC, trCtx] = makeCanvas(128, 128);
  trCtx.fillStyle = '#111317';
  trCtx.fillRect(0, 0, 128, 128);
  trCtx.fillStyle = '#1d2129';
  for (let y = 0; y < 128; y += 16) {
    trCtx.fillRect(10, y, 42, 6);
    trCtx.fillRect(76, y + 8, 42, 6);
  }
  const tireSidewallMap = new THREE.CanvasTexture(trC);
  tireSidewallMap.wrapS = THREE.RepeatWrapping;
  tireSidewallMap.wrapT = THREE.RepeatWrapping;
  tireSidewallMap.colorSpace = THREE.SRGBColorSpace;

  // Cross-drilled brake disc texture
  const [bdC, bdCtx] = makeCanvas(128, 128);
  bdCtx.fillStyle = '#64748b';
  bdCtx.fillRect(0, 0, 128, 128);
  bdCtx.beginPath();
  bdCtx.arc(64, 64, 58, 0, Math.PI * 2);
  bdCtx.fillStyle = '#94a3b8';
  bdCtx.fill();
  bdCtx.beginPath();
  bdCtx.arc(64, 64, 24, 0, Math.PI * 2);
  bdCtx.fillStyle = '#1e293b';
  bdCtx.fill();
  bdCtx.fillStyle = '#0f172a';
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2;
    bdCtx.beginPath();
    bdCtx.arc(64 + Math.cos(a) * 40, 64 + Math.sin(a) * 40, 2.2, 0, Math.PI * 2);
    bdCtx.arc(64 + Math.cos(a + 0.12) * 49, 64 + Math.sin(a + 0.12) * 49, 2.2, 0, Math.PI * 2);
    bdCtx.fill();
  }
  const brakeDiscMap = new THREE.CanvasTexture(bdC);
  brakeDiscMap.colorSpace = THREE.SRGBColorSpace;

  // Soft radial contact shadow
  const [csCanvas, csCtx] = makeCanvas(128, 256);
  const csGrad = csCtx.createRadialGradient(64, 128, 12, 64, 128, 62);
  csGrad.addColorStop(0, 'rgba(0, 0, 0, 0.90)');
  csGrad.addColorStop(0.55, 'rgba(0, 0, 0, 0.48)');
  csGrad.addColorStop(1, 'rgba(0, 0, 0, 0.0)');
  csCtx.fillStyle = csGrad;
  csCtx.save();
  csCtx.translate(64, 128);
  csCtx.scale(0.95, 1.9);
  csCtx.beginPath();
  csCtx.arc(0, 0, 62, 0, Math.PI * 2);
  csCtx.fill();
  csCtx.restore();
  const contactShadowMap = new THREE.CanvasTexture(csCanvas);
  contactShadowMap.colorSpace = THREE.SRGBColorSpace;

  // License plate ("SP-001")
  const [plCanvas, plCtx] = makeCanvas(256, 64);
  plCtx.fillStyle = '#e2e8f0';
  plCtx.fillRect(0, 0, 256, 64);
  plCtx.fillStyle = '#0284c7';
  plCtx.fillRect(0, 0, 256, 10);
  plCtx.strokeStyle = '#0f172a';
  plCtx.lineWidth = 5;
  plCtx.strokeRect(2.5, 2.5, 251, 59);
  plCtx.fillStyle = '#0f172a';
  plCtx.font = 'bold 36px sans-serif';
  plCtx.textAlign = 'center';
  plCtx.textBaseline = 'middle';
  plCtx.fillText('SP-001', 128, 37);
  const plateMap = new THREE.CanvasTexture(plCanvas);
  plateMap.colorSpace = THREE.SRGBColorSpace;
  plateMap.anisotropy = aniso;

  // Blue-white exhaust flame cone texture
  const [flC, flCtx] = makeCanvas(64, 128);
  const flG = flCtx.createLinearGradient(0, 0, 0, 128);
  flG.addColorStop(0, 'rgba(255, 255, 255, 1.0)');
  flG.addColorStop(0.28, 'rgba(125, 211, 252, 0.95)');
  flG.addColorStop(0.65, 'rgba(37, 99, 235, 0.65)');
  flG.addColorStop(1, 'rgba(37, 99, 235, 0.0)');
  flCtx.fillStyle = flG;
  flCtx.beginPath();
  flCtx.moveTo(32, 0);
  flCtx.quadraticCurveTo(60, 48, 32, 128);
  flCtx.quadraticCurveTo(4, 48, 32, 0);
  flCtx.fill();
  const flameStreakMap = new THREE.CanvasTexture(flC);
  flameStreakMap.colorSpace = THREE.SRGBColorSpace;

  return {
    carbonMap,
    tireSidewallMap,
    brakeDiscMap,
    contactShadowMap,
    plateMap,
    flameStreakMap,
    dispose: () => {
      carbonMap.dispose();
      tireSidewallMap.dispose();
      brakeDiscMap.dispose();
      contactShadowMap.dispose();
      plateMap.dispose();
      flameStreakMap.dispose();
    },
  };
}

export function createProceduralTextures(
  maxAnisotropy: number,
  sharedVehicleTextures?: VehicleTextureSet
): ProceduralTextureSet {
  const aniso = Math.max(1, Math.min(8, maxAnisotropy));
  const rand = seededRand(8821);

  // 1. High-detail WET ASPHALT (1024x1024 albedo + roughness puddle map + normal grain map)
  const rw = 1024;
  const rh = 1024;
  const [roadCanvas, rCtx] = makeCanvas(rw, rh);
  const [heightCanvas, hCtx] = makeCanvas(512, 512);
  const [rrCanvas, rrCtx] = makeCanvas(512, 512);

  rCtx.fillStyle = '#181e28';
  rCtx.fillRect(0, 0, rw, rh);
  hCtx.fillStyle = '#808080';
  hCtx.fillRect(0, 0, 512, 512);
  // Base damp asphalt roughness (~0.62) for stronger contrast against glossy rain puddles
  rrCtx.fillStyle = '#9e9e9e';
  rrCtx.fillRect(0, 0, 512, 512);

  // Fine asphalt stone aggregate micro-grain
  for (let i = 0; i < 24000; i++) {
    const x = rand() * rw;
    const y = rand() * rh;
    const v = 18 + Math.floor(rand() * 24);
    rCtx.fillStyle = `rgb(${v},${v + 5},${v + 12})`;
    rCtx.fillRect(x, y, 2, 2);
  }
  for (let i = 0; i < 16000; i++) {
    const x = rand() * 512;
    const y = rand() * 512;
    const hv = 95 + Math.floor(rand() * 68);
    hCtx.fillStyle = `rgb(${hv},${hv},${hv})`;
    hCtx.fillRect(x, y, 2, 2);
  }

  // Subtle asphalt patch variations & tar cracks
  rCtx.strokeStyle = 'rgba(6, 9, 14, 0.55)';
  rCtx.lineWidth = 2;
  for (let k = 0; k < 8; k++) {
    let cx = rand() * rw;
    let cy = rand() * rh;
    rCtx.beginPath();
    rCtx.moveTo(cx, cy);
    for (let s = 0; s < 6; s++) {
      cx += (rand() - 0.5) * 65;
      cy += rand() * 48;
      rCtx.lineTo(cx, cy);
    }
    rCtx.stroke();
  }

  // Micro roughness variation patches (subtle dry vs damp road sheen)
  for (let p = 0; p < 18; p++) {
    const mx = rand() * 512;
    const my = rand() * 512;
    const mr = 32 + rand() * 68;
    const mg = rrCtx.createRadialGradient(mx, my, 4, mx, my, mr);
    mg.addColorStop(0, p % 2 === 0 ? 'rgba(182,182,182,0.55)' : 'rgba(64,64,64,0.48)');
    mg.addColorStop(1, 'rgba(150,150,150,0)');
    rrCtx.fillStyle = mg;
    rrCtx.beginPath();
    rrCtx.arc(mx, my, mr, 0, Math.PI * 2);
    rrCtx.fill();
  }

  // Worn wet tire track lanes (slightly darker albedo + much glossier roughness!)
  const laneCenters = [184, 398, 626, 840];
  laneCenters.forEach((lx) => {
    const g = rCtx.createLinearGradient(lx - 68, 0, lx + 68, 0);
    g.addColorStop(0, 'rgba(8, 12, 18, 0.0)');
    g.addColorStop(0.5, 'rgba(7, 10, 16, 0.48)');
    g.addColorStop(1, 'rgba(8, 12, 18, 0.0)');
    rCtx.fillStyle = g;
    rCtx.fillRect(lx - 68, 0, 136, rh);

    const rg = rrCtx.createLinearGradient(lx * 0.5 - 32, 0, lx * 0.5 + 32, 0);
    rg.addColorStop(0, 'rgba(30,30,30,0)');
    rg.addColorStop(0.5, 'rgba(42,42,42,0.78)'); // damp glossy tire tracks ~0.18
    rg.addColorStop(1, 'rgba(30,30,30,0)');
    rrCtx.fillStyle = rg;
    rrCtx.fillRect(lx * 0.5 - 32, 0, 64, 512);
  });

  // Standing rain puddles (sharp localized glossy patches ~0.05 - 0.14 surrounded by damp asphalt)
  for (let i = 0; i < 24; i++) {
    const px = 42 + rand() * 428;
    const py = rand() * 512;
    const rx = 18 + rand() * 46;
    const ry = 36 + rand() * 88;
    const pg = rrCtx.createRadialGradient(px, py, 3, px, py, Math.max(rx, ry));
    pg.addColorStop(0, 'rgba(12, 12, 12, 0.96)');
    pg.addColorStop(0.6, 'rgba(26, 26, 26, 0.72)');
    pg.addColorStop(1, 'rgba(145, 145, 145, 0.0)');
    rrCtx.fillStyle = pg;
    rrCtx.save();
    rrCtx.translate(px, py);
    rrCtx.scale(rx / Math.max(rx, ry), ry / Math.max(rx, ry));
    rrCtx.beginPath();
    rrCtx.arc(0, 0, Math.max(rx, ry), 0, Math.PI * 2);
    rrCtx.fill();
    rrCtx.restore();

    // Slightly darken puddle albedo & flatten normal bump inside puddles
    rCtx.fillStyle = 'rgba(5, 9, 15, 0.28)';
    rCtx.beginPath();
    rCtx.ellipse(px * 2, py * 2, rx * 1.9, ry * 1.9, 0, 0, Math.PI * 2);
    rCtx.fill();
    hCtx.fillStyle = 'rgba(128, 128, 128, 0.9)';
    hCtx.beginPath();
    hCtx.ellipse(px, py, rx * 0.9, ry * 0.9, 0, 0, Math.PI * 2);
    hCtx.fill();
  }

  // Shoulders (slightly rougher matte asphalt)
  rCtx.fillStyle = '#202631';
  rCtx.fillRect(0, 0, 74, rh);
  rCtx.fillRect(rw - 74, 0, 74, rh);
  rrCtx.fillStyle = '#bdbdbd';
  rrCtx.fillRect(0, 0, 37, 512);
  rrCtx.fillRect(512 - 37, 0, 37, 512);

  // Crisp reflective lane markings
  rCtx.fillStyle = '#e2e8f0';
  rCtx.fillRect(72, 0, 14, rh);
  rCtx.fillRect(rw - 86, 0, 14, rh);
  // Subtle paint roughness (semi-gloss thermoplast)
  rrCtx.fillStyle = '#5c5c5c';
  rrCtx.fillRect(36, 0, 7, 512);
  rrCtx.fillRect(512 - 43, 0, 7, 512);

  // Realistic muted amber center lines & subtle thermoplast lane dividers
  rCtx.fillStyle = '#c49622';
  rCtx.fillRect(496, 40, 10, 410);
  rCtx.fillRect(518, 40, 10, 410);
  rCtx.fillRect(496, 550, 10, 410);
  rCtx.fillRect(518, 550, 10, 410);

  // Inner white dashed lane dividers (lit by headlights/streetlamps, not self-glowing)
  rCtx.fillStyle = 'rgba(203, 213, 225, 0.72)';
  [292, 732].forEach((lx) => {
    rCtx.fillRect(lx - 4, 0, 8, 280);
    rCtx.fillRect(lx - 4, 512, 8, 280);
  });

  // Subtle realistic glass-bead edge studs (neutral warm/silver, NOT cyan neon)
  rCtx.fillStyle = '#cbd5e1';
  for (let y = 128; y < rh; y += 256) {
    rCtx.fillRect(88, y, 6, 8);
    rCtx.fillRect(rw - 94, y, 6, 8);
  }

  const roadMap = new THREE.CanvasTexture(roadCanvas);
  roadMap.wrapS = THREE.ClampToEdgeWrapping;
  roadMap.wrapT = THREE.RepeatWrapping;
  roadMap.colorSpace = THREE.SRGBColorSpace;
  roadMap.anisotropy = aniso;

  const roadRoughnessMap = new THREE.CanvasTexture(rrCanvas);
  roadRoughnessMap.wrapS = THREE.ClampToEdgeWrapping;
  roadRoughnessMap.wrapT = THREE.RepeatWrapping;
  roadRoughnessMap.anisotropy = aniso;

  const roadNormalMap = buildNormalFromHeight(heightCanvas, 2.6);
  roadNormalMap.wrapS = THREE.ClampToEdgeWrapping;
  roadNormalMap.wrapT = THREE.RepeatWrapping;
  roadNormalMap.anisotropy = aniso;

  // 2. Concrete Jersey barrier with clean seams, wear & luminous cyan guide strips
  const [barCanvas, bCtx] = makeCanvas(512, 128);
  const bGrad = bCtx.createLinearGradient(0, 0, 0, 128);
  bGrad.addColorStop(0, '#475569');
  bGrad.addColorStop(0.28, '#334155');
  bGrad.addColorStop(0.85, '#1e293b');
  bGrad.addColorStop(1, '#0f172a');
  bCtx.fillStyle = bGrad;
  bCtx.fillRect(0, 0, 512, 128);
  bCtx.fillStyle = 'rgba(0,0,0,0.45)';
  [0, 128, 256, 384].forEach((x) => bCtx.fillRect(x, 0, 4, 128));
  // Subtle grime & wet speckles
  for (let i = 0; i < 1200; i++) {
    const v = 25 + Math.floor(rand() * 35);
    bCtx.fillStyle = `rgba(${v},${v + 6},${v + 12},0.28)`;
    bCtx.fillRect(rand() * 512, rand() * 128, 3, 2);
  }
  // Realistic concrete Jersey barrier with subtle reflective highway studs (no neon cyan bars)
  bCtx.fillStyle = '#94a3b8';
  [54, 182, 310, 438].forEach((x) => bCtx.fillRect(x, 16, 18, 7));
  bCtx.fillStyle = '#ca8a04';
  [118, 374].forEach((x) => bCtx.fillRect(x, 16, 14, 7));
  const barrierMap = new THREE.CanvasTexture(barCanvas);
  barrierMap.wrapS = THREE.RepeatWrapping;
  barrierMap.wrapT = THREE.ClampToEdgeWrapping;
  barrierMap.colorSpace = THREE.SRGBColorSpace;
  barrierMap.anisotropy = aniso;

  // 3. Sidewalk concrete paver texture (readable Manhattan granite/concrete tone)
  const [swC, swCtx] = makeCanvas(256, 256);
  swCtx.fillStyle = '#2d3544';
  swCtx.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 1400; i++) {
    const v = 38 + Math.floor(rand() * 24);
    swCtx.fillStyle = `rgba(${v},${v + 4},${v + 10},0.35)`;
    swCtx.fillRect(rand() * 256, rand() * 256, 3, 3);
  }
  swCtx.strokeStyle = 'rgba(14, 18, 28, 0.72)';
  swCtx.lineWidth = 3;
  for (let i = 0; i <= 256; i += 64) {
    swCtx.beginPath();
    swCtx.moveTo(i, 0);
    swCtx.lineTo(i, 256);
    swCtx.moveTo(0, i);
    swCtx.lineTo(256, i);
    swCtx.stroke();
  }
  const sidewalkMap = new THREE.CanvasTexture(swC);
  sidewalkMap.wrapS = THREE.RepeatWrapping;
  sidewalkMap.wrapT = THREE.RepeatWrapping;
  sidewalkMap.colorSpace = THREE.SRGBColorSpace;
  sidewalkMap.anisotropy = aniso;

  // 4. Distant dark urban ground base
  const [grCanvas, grCtx] = makeCanvas(256, 256);
  grCtx.fillStyle = '#0b1019';
  grCtx.fillRect(0, 0, 256, 256);
  grCtx.strokeStyle = 'rgba(30, 46, 70, 0.25)';
  grCtx.lineWidth = 2;
  grCtx.strokeRect(0, 0, 256, 256);
  for (let i = 0; i < 6; i++) {
    grCtx.fillStyle = 'rgba(56, 189, 248, 0.04)';
    grCtx.fillRect(rand() * 220, rand() * 220, 20, 20);
  }
  const groundMap = new THREE.CanvasTexture(grCanvas);
  groundMap.wrapS = THREE.RepeatWrapping;
  groundMap.wrapT = THREE.RepeatWrapping;
  groundMap.repeat.set(80, 80);
  groundMap.colorSpace = THREE.SRGBColorSpace;
  groundMap.anisotropy = aniso;

  // 5. Three architectural skyscraper texture sets
  const buildings: [BuildingTextureSet, BuildingTextureSet, BuildingTextureSet] = [
    buildBuildingTextureSet(0, aniso),
    buildBuildingTextureSet(1, aniso),
    buildBuildingTextureSet(2, aniso),
  ];

  // 6. Original Manhattan-style commercial LED billboards (zero copyrighted brands)
  const billboards = [
    buildBillboardTexture('MIDTOWN LIVE', 'BROADWAY STAGE', '#1e1b4b', '#0f172a', '#f59e0b', aniso),
    buildBillboardTexture('ROAST NYC', 'ESPRESSO BAR', '#2b1914', '#141112', '#fbbf24', aniso),
    buildBillboardTexture('ATELIER 5TH', 'AUTUMN EDIT', '#14212e', '#0f172a', '#f8fafc', aniso),
    buildBillboardTexture('METRO CINEMA', 'NOW PLAYING', '#2d1220', '#111420', '#fb7185', aniso),
    buildBillboardTexture('PULSE AUDIO', 'STUDIO PRO', '#0c2334', '#0b1322', '#38bdf8', aniso),
    buildBillboardTexture('SKYLINE HOTEL', 'MANHATTAN', '#172520', '#0f1722', '#34d399', aniso),
  ];

  // 7–11 & 15. Reuse shared vehicle textures when provided (lazy world initialization)
  const vehicleTex = sharedVehicleTextures ?? createVehicleTextures(aniso);
  const {
    carbonMap,
    tireSidewallMap,
    brakeDiscMap,
    contactShadowMap,
    plateMap,
    flameStreakMap,
  } = vehicleTex;

  // 12. Start & Finish Gantry Banners
  const makeBanner = (label: string, accent: string): THREE.CanvasTexture => {
    const [bc, ctx] = makeCanvas(512, 96);
    ctx.fillStyle = '#080e1a';
    ctx.fillRect(0, 0, 512, 96);
    ctx.fillStyle = accent;
    ctx.fillRect(0, 0, 512, 8);
    ctx.fillRect(0, 88, 512, 8);
    ctx.fillStyle = '#f8fafc';
    ctx.font = 'bold italic 44px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, 256, 50);
    const tex = new THREE.CanvasTexture(bc);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = aniso;
    return tex;
  };
  const startBannerMap = makeBanner('PUNTO A  ·  SALIDA', '#38bdf8');
  const finishBannerMap = makeBanner('PUNTO B  ·  META', '#f59e0b');

  // 13. Hazard block texture
  const [hzCanvas, hzCtx] = makeCanvas(128, 128);
  hzCtx.fillStyle = '#273041';
  hzCtx.fillRect(0, 0, 128, 128);
  hzCtx.fillStyle = '#f59e0b';
  for (let i = -128; i < 256; i += 32) {
    hzCtx.beginPath();
    hzCtx.moveTo(i, 0);
    hzCtx.lineTo(i + 14, 0);
    hzCtx.lineTo(i - 50, 128);
    hzCtx.lineTo(i - 64, 128);
    hzCtx.closePath();
    hzCtx.fill();
  }
  const hazardMap = new THREE.CanvasTexture(hzCanvas);
  hazardMap.wrapS = THREE.RepeatWrapping;
  hazardMap.wrapT = THREE.RepeatWrapping;
  hazardMap.colorSpace = THREE.SRGBColorSpace;
  hazardMap.anisotropy = aniso;

  // 14. Soft volumetric smoke puff texture
  const [smC, smCtx] = makeCanvas(128, 128);
  const smG = smCtx.createRadialGradient(64, 64, 8, 64, 64, 60);
  smG.addColorStop(0, 'rgba(226, 232, 240, 0.85)');
  smG.addColorStop(0.42, 'rgba(186, 200, 220, 0.45)');
  smG.addColorStop(0.75, 'rgba(148, 163, 184, 0.12)');
  smG.addColorStop(1, 'rgba(148, 163, 184, 0.0)');
  smCtx.fillStyle = smG;
  smCtx.fillRect(0, 0, 128, 128);
  const smokePuffMap = new THREE.CanvasTexture(smC);
  smokePuffMap.colorSpace = THREE.SRGBColorSpace;

  // 16. Subtle neutral streetlamp asphalt falloff pool (replaces artificial blue neon discs)
  const [lpC, lpCtx] = makeCanvas(128, 128);
  const lpG = lpCtx.createRadialGradient(64, 64, 4, 64, 64, 62);
  lpG.addColorStop(0, 'rgba(255, 255, 255, 0.34)');
  lpG.addColorStop(0.45, 'rgba(220, 224, 232, 0.12)');
  lpG.addColorStop(1, 'rgba(200, 205, 215, 0.0)');
  lpCtx.fillStyle = lpG;
  lpCtx.fillRect(0, 0, 128, 128);
  const lampPoolMap = new THREE.CanvasTexture(lpC);
  lampPoolMap.colorSpace = THREE.SRGBColorSpace;

  // 17. Realistic amber highway corner directional chevron sign
  const [chC, chCtx] = makeCanvas(128, 64);
  chCtx.fillStyle = '#18181b';
  chCtx.fillRect(0, 0, 128, 64);
  chCtx.strokeStyle = '#f59e0b';
  chCtx.lineWidth = 10;
  chCtx.lineCap = 'round';
  chCtx.lineJoin = 'round';
  chCtx.beginPath();
  chCtx.moveTo(36, 12);
  chCtx.lineTo(80, 32);
  chCtx.lineTo(36, 52);
  chCtx.stroke();
  const chevronMap = new THREE.CanvasTexture(chC);
  chevronMap.colorSpace = THREE.SRGBColorSpace;
  chevronMap.anisotropy = aniso;

  // 18. Textured urban grass turf for roadside verges and commercial landscaping
  const [gsC, gsCtx] = makeCanvas(256, 256);
  gsCtx.fillStyle = '#142417';
  gsCtx.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 6500; i++) {
    const gx = rand() * 256;
    const gy = rand() * 256;
    const shade = 18 + Math.floor(rand() * 26);
    gsCtx.fillStyle = `rgb(${Math.floor(shade * 0.72)}, ${shade + 12}, ${Math.floor(shade * 0.65)})`;
    gsCtx.fillRect(gx, gy, 2, 3);
  }
  const grassMap = new THREE.CanvasTexture(gsC);
  grassMap.wrapS = THREE.RepeatWrapping;
  grassMap.wrapT = THREE.RepeatWrapping;
  grassMap.repeat.set(4, 4);
  grassMap.colorSpace = THREE.SRGBColorSpace;
  grassMap.anisotropy = aniso;

  // 19. Diverse New York commercial storefronts (12 distinct establishments)
  const makeStorefront = (
    name: string,
    accentHex: string,
    windowGlow: string,
    facadeHex: string,
    signBgHex = '#11161f',
    subtitle = ''
  ): THREE.CanvasTexture => {
    const [sc, sCtx] = makeCanvas(512, 256);
    sCtx.fillStyle = facadeHex;
    sCtx.fillRect(0, 0, 512, 256);

    // Architectural masonry / limestone / brushed cladding courses
    sCtx.fillStyle = 'rgba(0,0,0,0.22)';
    for (let y = 0; y < 256; y += 24) sCtx.fillRect(0, y, 512, 2);
    for (let x = 0; x < 512; x += 64) sCtx.fillRect(x, 0, 2, 256);

    // Upper cornice trim
    sCtx.fillStyle = 'rgba(255,255,255,0.08)';
    sCtx.fillRect(0, 0, 512, 10);

    // Illuminated signboard fascia (controlled luminance, crisp lettering)
    sCtx.fillStyle = signBgHex;
    sCtx.fillRect(20, 20, 472, 60);
    sCtx.fillStyle = accentHex;
    sCtx.fillRect(20, 74, 472, 6);
    sCtx.fillRect(20, 20, 472, 4);

    sCtx.fillStyle = '#f8fafc';
    sCtx.font = subtitle ? 'bold 28px sans-serif' : 'bold 31px sans-serif';
    sCtx.textAlign = 'center';
    sCtx.textBaseline = 'middle';
    sCtx.fillText(name, 256, subtitle ? 44 : 50);
    if (subtitle) {
      sCtx.fillStyle = accentHex;
      sCtx.font = 'bold 13px sans-serif';
      sCtx.fillText(subtitle, 256, 65);
    }

    // Large recessed display windows + center entrance glass doors
    const winX = [28, 178, 344];
    const winW = [132, 148, 140];
    winX.forEach((wx, idx) => {
      const wg = sCtx.createLinearGradient(0, 98, 0, 236);
      wg.addColorStop(0, windowGlow);
      wg.addColorStop(0.55, 'rgba(215, 190, 155, 0.36)');
      wg.addColorStop(1, 'rgba(24, 24, 28, 0.90)');
      sCtx.fillStyle = wg;
      sCtx.fillRect(wx, 98, winW[idx], 138);

      // Window framing mullions & recessed bevel
      sCtx.strokeStyle = '#181e29';
      sCtx.lineWidth = 7;
      sCtx.strokeRect(wx, 98, winW[idx], 138);

      // Overhead interior pendant / shelf silhouettes for depth
      if (idx === 1) {
        // Double glass entrance doors with metallic push bars
        sCtx.fillStyle = '#141a24';
        sCtx.fillRect(wx + winW[idx] * 0.5 - 3, 98, 6, 138);
        sCtx.fillStyle = 'rgba(226, 232, 240, 0.65)';
        sCtx.fillRect(wx + 24, 176, 42, 4);
        sCtx.fillRect(wx + winW[idx] - 66, 176, 42, 4);
        // Illuminated "OPEN" badge beside door
        sCtx.fillStyle = accentHex;
        sCtx.globalAlpha = 0.72;
        sCtx.fillRect(wx + 12, 114, 26, 12);
        sCtx.globalAlpha = 1;
      } else {
        // Display mannequin / dining table / retail shelving silhouettes
        sCtx.fillStyle = 'rgba(15, 18, 26, 0.55)';
        sCtx.fillRect(wx + 12, 168, winW[idx] - 24, 12);
        sCtx.fillRect(wx + 12, 196, winW[idx] - 24, 24);
        sCtx.fillStyle = 'rgba(255, 248, 230, 0.45)';
        sCtx.fillRect(wx + 24, 108, winW[idx] - 48, 6);
      }
    });

    const tex = new THREE.CanvasTexture(sc);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = aniso;
    return tex;
  };

  const storefronts = [
    makeStorefront('ROAST & CO', '#f59e0b', 'rgba(255, 212, 148, 0.90)', '#2c221f', '#1a1412', 'COFFEE · BAKERY'),
    makeStorefront('BISTRO 48', '#fb7185', 'rgba(255, 198, 142, 0.88)', '#2a1f22', '#1c1216', 'DINING · BAR'),
    makeStorefront('24H MART', '#22c55e', 'rgba(232, 245, 233, 0.86)', '#1f262e', '#0d1b14', 'OPEN ALL NIGHT'),
    makeStorefront('FRESH MARKET', '#10b981', 'rgba(244, 248, 224, 0.84)', '#22282d', '#10201a', 'GROCERY · PRODUCE'),
    makeStorefront('ATELIER NYC', '#e2e8f0', 'rgba(245, 242, 235, 0.90)', '#1c1f26', '#0e1116', 'APPAREL · DESIGN'),
    makeStorefront('METRO BURGER', '#ef4444', 'rgba(255, 218, 152, 0.92)', '#2a1d1d', '#241010', 'FAST FOOD · 24H'),
    makeStorefront('GRAND HOTEL', '#fbbf24', 'rgba(255, 224, 166, 0.88)', '#25262e', '#17181f', 'LOBBY · LOUNGE'),
    makeStorefront('RAMEN HOUSE', '#f97316', 'rgba(255, 190, 118, 0.90)', '#251c19', '#1e1310', 'NOODLES · LATE NIGHT'),
    makeStorefront('MIDTOWN PLAZA', '#38bdf8', 'rgba(220, 236, 250, 0.86)', '#1e2634', '#0f1a29', 'SHOPPING · SERVICES'),
    makeStorefront('PHARMACY & DELI', '#06b6d4', 'rgba(228, 246, 252, 0.85)', '#202630', '#0d1d24', 'HEALTH · ESSENTIALS'),
    makeStorefront('BROADWAY BANK', '#60a5fa', 'rgba(224, 235, 250, 0.82)', '#232833', '#101829', 'COMMERCIAL OFFICES'),
    makeStorefront('CORNER DINER', '#eab308', 'rgba(255, 222, 160, 0.90)', '#2b2420', '#1d1612', 'BREAKFAST · 24 HOURS'),
  ];

  return {
    roadMap,
    roadRoughnessMap,
    roadNormalMap,
    barrierMap,
    sidewalkMap,
    grassMap,
    groundMap,
    buildings,
    storefronts,
    billboards,
    carbonMap,
    tireSidewallMap,
    brakeDiscMap,
    contactShadowMap,
    plateMap,
    startBannerMap,
    finishBannerMap,
    hazardMap,
    smokePuffMap,
    flameStreakMap,
    lampPoolMap,
    chevronMap,
    dispose: () => {
      roadMap.dispose();
      roadRoughnessMap.dispose();
      roadNormalMap.dispose();
      barrierMap.dispose();
      sidewalkMap.dispose();
      grassMap.dispose();
      groundMap.dispose();
      buildings.forEach((b) => {
        b.map.dispose();
        b.emissiveMap.dispose();
        b.roughnessMap.dispose();
      });
      storefronts.forEach((s) => s.dispose());
      billboards.forEach((b) => b.dispose());
      if (!sharedVehicleTextures) {
        vehicleTex.dispose();
      }
      startBannerMap.dispose();
      finishBannerMap.dispose();
      hazardMap.dispose();
      smokePuffMap.dispose();
      lampPoolMap.dispose();
      chevronMap.dispose();
    },
  };
}
