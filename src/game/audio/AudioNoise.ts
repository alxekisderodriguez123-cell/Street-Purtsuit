/**
 * Reusable procedural buffer utilities shared across all engine/effect voices.
 * Buffers are synthesized once per AudioContext to prevent GC allocations during gameplay.
 */

/**
 * Generates a seamlessly loopable white noise buffer (good for air intake, tire hiss, wind).
 */
export function createLoopingWhiteNoiseBuffer(
  ctx: BaseAudioContext,
  durationSec = 2.0
): AudioBuffer {
  const length = Math.max(1024, Math.floor(ctx.sampleRate * durationSec));
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const data = buffer.getChannelData(0);

  // Deterministic PRNG avoids harsh DC spikes across platforms
  let seed = 0x51a7c3d1;
  for (let i = 0; i < length; i++) {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    data[i] = (seed / 0xffffffff) * 2 - 1;
  }

  // Short crossfade at seam to avoid any looping click
  const fade = Math.min(256, Math.floor(length * 0.05));
  for (let i = 0; i < fade; i++) {
    const w = i / fade;
    data[i] = data[i] * w + data[length - fade + i] * (1 - w);
  }
  return buffer;
}

/**
 * Generates a warm pink-weighted noise buffer (Paul Kellet approximation)
 * ideal for deep combustion exhaust rumble without harsh high-frequency fizz.
 */
export function createLoopingPinkNoiseBuffer(
  ctx: BaseAudioContext,
  durationSec = 2.5
): AudioBuffer {
  const length = Math.max(1024, Math.floor(ctx.sampleRate * durationSec));
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const data = buffer.getChannelData(0);

  let b0 = 0;
  let b1 = 0;
  let b2 = 0;
  let b3 = 0;
  let b4 = 0;
  let b5 = 0;
  let b6 = 0;
  let seed = 0x2f9b7e13;
  let peak = 0.001;

  for (let i = 0; i < length; i++) {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    const white = (seed / 0xffffffff) * 2 - 1;
    b0 = 0.99886 * b0 + white * 0.0555179;
    b1 = 0.99332 * b1 + white * 0.0750759;
    b2 = 0.96900 * b2 + white * 0.1538520;
    b3 = 0.86650 * b3 + white * 0.3104856;
    b4 = 0.55000 * b4 + white * 0.5329522;
    b5 = -0.7616 * b5 - white * 0.0168980;
    const sample = b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362;
    b6 = white * 0.115926;
    data[i] = sample;
    const abs = Math.abs(sample);
    if (abs > peak) peak = abs;
  }

  const norm = 0.78 / peak;
  for (let i = 0; i < length; i++) {
    data[i] *= norm;
  }

  const fade = Math.min(384, Math.floor(length * 0.05));
  for (let i = 0; i < fade; i++) {
    const w = i / fade;
    data[i] = data[i] * w + data[length - fade + i] * (1 - w);
  }
  return buffer;
}

/**
 * Generates a gentle analog-style soft-clipping curve (hyperbolic tangent)
 * adding rich even/odd warmth without harsh digital clipping or buzzing.
 */
export function createSoftClipCurve(drive = 1.75, samples = 512): Float32Array<ArrayBuffer> {
  const curve = new Float32Array(new ArrayBuffer(samples * Float32Array.BYTES_PER_ELEMENT));
  const norm = Math.tanh(drive);
  for (let i = 0; i < samples; i++) {
    const x = (i * 2) / (samples - 1) - 1;
    curve[i] = Math.tanh(x * drive) / norm;
  }
  return curve;
}
