/**
 * Pure deterministic procedural texture pixel-buffer generators (Zero DOM / Canvas / Three.js dependencies).
 * Shared by both the Web Worker (`textureGenWorker.ts`) and synchronous main-thread fallback.
 *
 * All buffers are generated in RGBA8 format pre-oriented for WebGL `flipY = false`
 * (logical top row `y = 0` placed at `v = 1` / `row = h - 1`), eliminating per-texel
 * driver Y-flip overhead during GPU `texImage2D` upload.
 */

export interface RoadTextureBuffers {
  roadWidth: number;
  roadHeight: number;
  roadRgba: ArrayBuffer;
  auxWidth: number;
  auxHeight: number;
  roughnessRgba: ArrayBuffer;
  normalRgba: ArrayBuffer;
}

export interface RoadsideTextureBuffers {
  barrierWidth: number;
  barrierHeight: number;
  barrierRgba: ArrayBuffer;
  sidewalkWidth: number;
  sidewalkHeight: number;
  sidewalkRgba: ArrayBuffer;
  grassWidth: number;
  grassHeight: number;
  grassRgba: ArrayBuffer;
}

function seededRand(seedInit: number): () => number {
  let seed = seedInit;
  return () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
}

function clampByte(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : v | 0;
}

function flipBufferInPlace(buf: Uint8Array, w: number, h: number): void {
  const rowBytes = w * 4;
  const halfH = h >> 1;
  const temp = new Uint8Array(rowBytes);
  for (let y = 0; y < halfH; y++) {
    const topOff = y * rowBytes;
    const botOff = (h - 1 - y) * rowBytes;
    temp.set(buf.subarray(topOff, topOff + rowBytes));
    buf.copyWithin(topOff, botOff, botOff + rowBytes);
    buf.set(temp, botOff);
  }
}

function blendPixel(
  buf: Uint8Array,
  idx: number,
  r: number,
  g: number,
  b: number,
  alpha: number
): void {
  if (alpha <= 0) return;
  if (alpha >= 1) {
    buf[idx] = r;
    buf[idx + 1] = g;
    buf[idx + 2] = b;
    buf[idx + 3] = 255;
    return;
  }
  const inv = 1 - alpha;
  buf[idx] = clampByte(buf[idx] * inv + r * alpha);
  buf[idx + 1] = clampByte(buf[idx + 1] * inv + g * alpha);
  buf[idx + 2] = clampByte(buf[idx + 2] * inv + b * alpha);
}

function fillRectRgba(
  buf: Uint8Array,
  w: number,
  h: number,
  x0: number,
  y0: number,
  rw: number,
  rh: number,
  r: number,
  g: number,
  b: number,
  alpha = 1
): void {
  const sx = Math.max(0, Math.floor(x0));
  const sy = Math.max(0, Math.floor(y0));
  const ex = Math.min(w, Math.ceil(x0 + rw));
  const ey = Math.min(h, Math.ceil(y0 + rh));
  for (let y = sy; y < ey; y++) {
    const row = y * w;
    for (let x = sx; x < ex; x++) {
      blendPixel(buf, (row + x) * 4, r, g, b, alpha);
    }
  }
}

function paintRadialEllipse(
  buf: Uint8Array,
  w: number,
  h: number,
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  innerValR: number,
  innerValG: number,
  innerValB: number,
  innerAlpha: number,
  midStop = 0.6,
  midAlpha = innerAlpha * 0.72
): void {
  const sx = Math.max(0, Math.floor(cx - rx));
  const sy = Math.max(0, Math.floor(cy - ry));
  const ex = Math.min(w, Math.ceil(cx + rx));
  const ey = Math.min(h, Math.ceil(cy + ry));
  const invRx = 1 / Math.max(1e-4, rx);
  const invRy = 1 / Math.max(1e-4, ry);

  for (let y = sy; y < ey; y++) {
    const dy = (y - cy) * invRy;
    const dy2 = dy * dy;
    if (dy2 >= 1) continue;
    const row = y * w;
    for (let x = sx; x < ex; x++) {
      const dx = (x - cx) * invRx;
      const d2 = dx * dx + dy2;
      if (d2 >= 1) continue;
      const d = Math.sqrt(d2);
      let a: number;
      if (d <= midStop) {
        const t = d / Math.max(1e-4, midStop);
        a = innerAlpha + (midAlpha - innerAlpha) * t;
      } else {
        const t = (d - midStop) / Math.max(1e-4, 1 - midStop);
        a = midAlpha * (1 - t);
      }
      blendPixel(buf, (row + x) * 4, innerValR, innerValG, innerValB, a);
    }
  }
}

function drawLineSegment(
  buf: Uint8Array,
  w: number,
  h: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  r: number,
  g: number,
  b: number,
  alpha: number
): void {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const steps = Math.max(1, Math.ceil(Math.max(Math.abs(dx), Math.abs(dy))));
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const px = Math.round(x0 + dx * t);
    const py = Math.round(y0 + dy * t);
    if (px >= 1 && px < w - 1 && py >= 1 && py < h - 1) {
      blendPixel(buf, (py * w + px) * 4, r, g, b, alpha);
      blendPixel(buf, (py * w + px + 1) * 4, r, g, b, alpha * 0.7);
      blendPixel(buf, ((py + 1) * w + px) * 4, r, g, b, alpha * 0.7);
    }
  }
}

/**
 * Generates wet asphalt albedo (1024x1024), puddle roughness (512x512), and Sobel normal map (512x512).
 */
export function generateRoadTextureBuffers(): RoadTextureBuffers {
  const rand = seededRand(8821);
  const rw = 1024;
  const rh = 1024;
  const aw = 512;
  const ah = 512;

  const road = new Uint8Array(rw * rh * 4);
  const height = new Uint8Array(aw * ah);
  const rough = new Uint8Array(aw * ah * 4);
  const normal = new Uint8Array(aw * ah * 4);

  // Base asphalt albedo & heightfield
  for (let i = 0; i < rw * rh; i++) {
    const idx = i * 4;
    road[idx] = 24;
    road[idx + 1] = 30;
    road[idx + 2] = 40;
    road[idx + 3] = 255;
  }
  height.fill(128);
  for (let i = 0; i < aw * ah; i++) {
    const idx = i * 4;
    rough[idx] = 158;
    rough[idx + 1] = 158;
    rough[idx + 2] = 158;
    rough[idx + 3] = 255;
  }

  // Aggregate micro-grain (road 2x2 flecks + height 2x2 flecks)
  for (let i = 0; i < 24000; i++) {
    const x0 = Math.floor(rand() * rw);
    const y0 = Math.floor(rand() * rh);
    const v = 18 + Math.floor(rand() * 24);
    for (let dy = 0; dy < 2; dy++) {
      const py = y0 + dy;
      if (py >= rh) break;
      const row = py * rw;
      for (let dx = 0; dx < 2; dx++) {
        const px = x0 + dx;
        if (px >= rw) break;
        const idx = (row + px) * 4;
        road[idx] = v;
        road[idx + 1] = v + 5;
        road[idx + 2] = v + 12;
      }
    }
  }

  for (let i = 0; i < 16000; i++) {
    const x0 = Math.floor(rand() * aw);
    const y0 = Math.floor(rand() * ah);
    const hv = 95 + Math.floor(rand() * 68);
    for (let dy = 0; dy < 2; dy++) {
      const py = y0 + dy;
      if (py >= ah) break;
      const row = py * aw;
      for (let dx = 0; dx < 2; dx++) {
        const px = x0 + dx;
        if (px >= aw) break;
        height[row + px] = hv;
      }
    }
  }

  // Tar cracks
  for (let k = 0; k < 8; k++) {
    let cx = rand() * rw;
    let cy = rand() * rh;
    for (let s = 0; s < 6; s++) {
      const nx = cx + (rand() - 0.5) * 65;
      const ny = cy + rand() * 48;
      drawLineSegment(road, rw, rh, cx, cy, nx, ny, 6, 9, 14, 0.55);
      cx = nx;
      cy = ny;
    }
  }

  // Micro roughness variation patches
  for (let p = 0; p < 18; p++) {
    const mx = rand() * aw;
    const my = rand() * ah;
    const mr = 32 + rand() * 68;
    const v = p % 2 === 0 ? 182 : 64;
    const a = p % 2 === 0 ? 0.55 : 0.48;
    paintRadialEllipse(rough, aw, ah, mx, my, mr, mr, v, v, v, a, 0.35, a * 0.65);
  }

  // Worn wet tire track lanes
  const laneCenters = [184, 398, 626, 840];
  for (let li = 0; li < laneCenters.length; li++) {
    const lx = laneCenters[li];
    for (let x = Math.max(0, lx - 68); x < Math.min(rw, lx + 68); x++) {
      const t = 1 - Math.abs(x - lx) / 68;
      const a = t * 0.48;
      for (let y = 0; y < rh; y++) {
        blendPixel(road, (y * rw + x) * 4, 7, 10, 16, a);
      }
    }
    const rcx = lx * 0.5;
    for (let x = Math.max(0, rcx - 32); x < Math.min(aw, rcx + 32); x++) {
      const t = 1 - Math.abs(x - rcx) / 32;
      const a = t * 0.78;
      for (let y = 0; y < ah; y++) {
        blendPixel(rough, (y * aw + x) * 4, 42, 42, 42, a);
      }
    }
  }

  // Standing rain puddles (glossy patches + darkened albedo + flattened puddle normals)
  for (let i = 0; i < 24; i++) {
    const px = 42 + rand() * 428;
    const py = rand() * ah;
    const rx = 18 + rand() * 46;
    const ry = 36 + rand() * 88;

    paintRadialEllipse(rough, aw, ah, px, py, rx, ry, 12, 12, 12, 0.96, 0.6, 0.72);
    paintRadialEllipse(road, rw, rh, px * 2, py * 2, rx * 1.9, ry * 1.9, 5, 9, 15, 0.28, 0.75, 0.22);

    const hrx = rx * 0.9;
    const hry = ry * 0.9;
    const sy = Math.max(0, Math.floor(py - hry));
    const ey = Math.min(ah, Math.ceil(py + hry));
    const sx = Math.max(0, Math.floor(px - hrx));
    const ex = Math.min(aw, Math.ceil(px + hrx));
    const invRx = 1 / Math.max(1e-4, hrx);
    const invRy = 1 / Math.max(1e-4, hry);
    for (let y = sy; y < ey; y++) {
      const dy = (y - py) * invRy;
      const dy2 = dy * dy;
      if (dy2 >= 1) continue;
      const row = y * aw;
      for (let x = sx; x < ex; x++) {
        const dx = (x - px) * invRx;
        if (dx * dx + dy2 <= 1) {
          height[row + x] = Math.round(height[row + x] * 0.1 + 128 * 0.9);
        }
      }
    }
  }

  // Matte road shoulders
  fillRectRgba(road, rw, rh, 0, 0, 74, rh, 32, 38, 49, 1);
  fillRectRgba(road, rw, rh, rw - 74, 0, 74, rh, 32, 38, 49, 1);
  fillRectRgba(rough, aw, ah, 0, 0, 37, ah, 189, 189, 189, 1);
  fillRectRgba(rough, aw, ah, aw - 37, 0, 37, ah, 189, 189, 189, 1);

  // Reflective edge lane markings
  fillRectRgba(road, rw, rh, 72, 0, 14, rh, 226, 232, 240, 1);
  fillRectRgba(road, rw, rh, rw - 86, 0, 14, rh, 226, 232, 240, 1);
  fillRectRgba(rough, aw, ah, 36, 0, 7, ah, 92, 92, 92, 1);
  fillRectRgba(rough, aw, ah, aw - 43, 0, 7, ah, 92, 92, 92, 1);

  // Amber double center lines
  fillRectRgba(road, rw, rh, 496, 40, 10, 410, 196, 150, 34, 1);
  fillRectRgba(road, rw, rh, 518, 40, 10, 410, 196, 150, 34, 1);
  fillRectRgba(road, rw, rh, 496, 550, 10, 410, 196, 150, 34, 1);
  fillRectRgba(road, rw, rh, 518, 550, 10, 410, 196, 150, 34, 1);

  // Dashed white lane dividers
  fillRectRgba(road, rw, rh, 288, 0, 8, 280, 203, 213, 225, 0.72);
  fillRectRgba(road, rw, rh, 288, 512, 8, 280, 203, 213, 225, 0.72);
  fillRectRgba(road, rw, rh, 728, 0, 8, 280, 203, 213, 225, 0.72);
  fillRectRgba(road, rw, rh, 728, 512, 8, 280, 203, 213, 225, 0.72);

  // Edge glass-bead studs
  for (let y = 128; y < rh; y += 256) {
    fillRectRgba(road, rw, rh, 88, y, 6, 8, 203, 213, 225, 1);
    fillRectRgba(road, rw, rh, rw - 94, y, 6, 8, 203, 213, 225, 1);
  }

  // Sobel normal map from heightfield (512x512 = 262,144 pixels)
  const inv255 = 2.6 / 255;
  for (let y = 0; y < ah; y++) {
    const ym1 = y === 0 ? ah - 1 : y - 1;
    const yp1 = y === ah - 1 ? 0 : y + 1;
    const row = y * aw;
    const rowUp = ym1 * aw;
    const rowDn = yp1 * aw;
    for (let x = 0; x < aw; x++) {
      const xm1 = x === 0 ? aw - 1 : x - 1;
      const xp1 = x === aw - 1 ? 0 : x + 1;
      const dx = (height[row + xp1] - height[row + xm1]) * inv255;
      const dy = (height[rowDn + x] - height[rowUp + x]) * inv255;
      const invLen = 1.0 / Math.sqrt(dx * dx + dy * dy + 1.0);
      const idx = (row + x) * 4;
      normal[idx] = Math.round(((-dx * invLen) * 0.5 + 0.5) * 255);
      normal[idx + 1] = Math.round(((-dy * invLen) * 0.5 + 0.5) * 255);
      normal[idx + 2] = Math.round((invLen * 0.5 + 0.5) * 255);
      normal[idx + 3] = 255;
    }
  }

  flipBufferInPlace(road, rw, rh);
  flipBufferInPlace(rough, aw, ah);
  flipBufferInPlace(normal, aw, ah);

  return {
    roadWidth: rw,
    roadHeight: rh,
    roadRgba: road.buffer,
    auxWidth: aw,
    auxHeight: ah,
    roughnessRgba: rough.buffer,
    normalRgba: normal.buffer,
  };
}

/**
 * Generates concrete Jersey barrier (512x128), sidewalk pavers (256x256), and grass turf (256x256).
 */
export function generateRoadsideTextureBuffers(): RoadsideTextureBuffers {
  const rand = seededRand(9941);

  // 1. Barrier (512x128)
  const bw = 512;
  const bh = 128;
  const barrier = new Uint8Array(bw * bh * 4);
  for (let y = 0; y < bh; y++) {
    const t = y / (bh - 1);
    let r: number;
    let g: number;
    let b: number;
    if (t < 0.28) {
      const k = t / 0.28;
      r = Math.round(71 + (51 - 71) * k);
      g = Math.round(85 + (65 - 85) * k);
      b = Math.round(105 + (85 - 105) * k);
    } else if (t < 0.85) {
      const k = (t - 0.28) / 0.57;
      r = Math.round(51 + (30 - 51) * k);
      g = Math.round(65 + (41 - 65) * k);
      b = Math.round(85 + (59 - 85) * k);
    } else {
      const k = (t - 0.85) / 0.15;
      r = Math.round(30 + (15 - 30) * k);
      g = Math.round(41 + (23 - 41) * k);
      b = Math.round(59 + (42 - 59) * k);
    }
    const row = y * bw;
    for (let x = 0; x < bw; x++) {
      const idx = (row + x) * 4;
      barrier[idx] = r;
      barrier[idx + 1] = g;
      barrier[idx + 2] = b;
      barrier[idx + 3] = 255;
    }
  }
  [0, 128, 256, 384].forEach((sx) => fillRectRgba(barrier, bw, bh, sx, 0, 4, bh, 0, 0, 0, 0.45));
  for (let i = 0; i < 1200; i++) {
    const v = 25 + Math.floor(rand() * 35);
    const rx = Math.floor(rand() * bw);
    const ry = Math.floor(rand() * bh);
    fillRectRgba(barrier, bw, bh, rx, ry, 3, 2, v, v + 6, v + 12, 0.28);
  }
  [54, 182, 310, 438].forEach((sx) => fillRectRgba(barrier, bw, bh, sx, 16, 18, 7, 148, 163, 184, 1));
  [118, 374].forEach((sx) => fillRectRgba(barrier, bw, bh, sx, 16, 14, 7, 202, 138, 4, 1));
  flipBufferInPlace(barrier, bw, bh);

  // 2. Sidewalk (256x256)
  const sw = 256;
  const sh = 256;
  const sidewalk = new Uint8Array(sw * sh * 4);
  for (let i = 0; i < sw * sh; i++) {
    const idx = i * 4;
    sidewalk[idx] = 45;
    sidewalk[idx + 1] = 53;
    sidewalk[idx + 2] = 68;
    sidewalk[idx + 3] = 255;
  }
  for (let i = 0; i < 1400; i++) {
    const v = 38 + Math.floor(rand() * 24);
    fillRectRgba(sidewalk, sw, sh, rand() * sw, rand() * sh, 3, 3, v, v + 4, v + 10, 0.35);
  }
  for (let i = 0; i < sw; i += 64) {
    fillRectRgba(sidewalk, sw, sh, i, 0, 3, sh, 14, 18, 28, 0.72);
    fillRectRgba(sidewalk, sw, sh, 0, i, sw, 3, 14, 18, 28, 0.72);
  }
  fillRectRgba(sidewalk, sw, sh, sw - 2, 0, 2, sh, 14, 18, 28, 0.72);
  fillRectRgba(sidewalk, sw, sh, 0, sh - 2, sw, 2, 14, 18, 28, 0.72);
  flipBufferInPlace(sidewalk, sw, sh);

  // 3. Grass (256x256)
  const gw = 256;
  const gh = 256;
  const grass = new Uint8Array(gw * gh * 4);
  for (let i = 0; i < gw * gh; i++) {
    const idx = i * 4;
    grass[idx] = 20;
    grass[idx + 1] = 36;
    grass[idx + 2] = 23;
    grass[idx + 3] = 255;
  }
  for (let i = 0; i < 6500; i++) {
    const x0 = Math.floor(rand() * gw);
    const y0 = Math.floor(rand() * gh);
    const shade = 18 + Math.floor(rand() * 26);
    const cr = Math.floor(shade * 0.72);
    const cg = shade + 12;
    const cb = Math.floor(shade * 0.65);
    for (let dy = 0; dy < 3; dy++) {
      const py = y0 + dy;
      if (py >= gh) break;
      const row = py * gw;
      for (let dx = 0; dx < 2; dx++) {
        const px = x0 + dx;
        if (px >= gw) break;
        const idx = (row + px) * 4;
        grass[idx] = cr;
        grass[idx + 1] = cg;
        grass[idx + 2] = cb;
      }
    }
  }
  flipBufferInPlace(grass, gw, gh);

  return {
    barrierWidth: bw,
    barrierHeight: bh,
    barrierRgba: barrier.buffer,
    sidewalkWidth: sw,
    sidewalkHeight: sh,
    sidewalkRgba: sidewalk.buffer,
    grassWidth: gw,
    grassHeight: gh,
    grassRgba: grass.buffer,
  };
}
