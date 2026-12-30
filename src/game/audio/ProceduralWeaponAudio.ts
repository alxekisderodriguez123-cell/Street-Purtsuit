import type { AudioBus } from './AudioBus';

const MAX_ACTIVE_SHOTS = 6;
const MAX_ACTIVE_HITS = 4;

/**
 * Procedural police weapon fire & metallic bullet impact audio subsystem.
 * Routed strictly into `impactBus` with bounded polyphony and automatic
 * node disconnect on completion (zero node leaks, zero >2.5 kHz harshness).
 */
export class ProceduralWeaponAudio {
  private readonly bus: AudioBus;
  private readonly ctx: AudioContext;
  private activeShotCount = 0;
  private activeHitCount = 0;
  private lastShotTime = -10;
  private lastHitTime = -10;
  private seed = 0x51a79d13;
  private disposed = false;

  constructor(bus: AudioBus) {
    this.bus = bus;
    this.ctx = bus.ctx;
  }

  private nextRand(): number {
    this.seed = (this.seed * 1664525 + 1013904223) >>> 0;
    return this.seed / 0xffffffff;
  }

  public triggerGunshot(distanceM = 18): void {
    if (this.disposed || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    if (now - this.lastShotTime < 0.055 || this.activeShotCount >= MAX_ACTIVE_SHOTS) return;
    this.lastShotTime = now;

    const atten = 1 / (1 + Math.max(0, distanceM) * 0.045);
    const vol = Math.max(0.06, Math.min(0.42, 0.36 * atten));
    const pitchJitter = 0.9 + this.nextRand() * 0.22;

    this.activeShotCount += 1;

    // 1. White-noise muzzle crack shaped below 2.4 kHz
    const noise = this.ctx.createBufferSource();
    noise.buffer = this.bus.whiteNoiseBuffer;
    noise.loop = true;

    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(2250 * pitchJitter, now);
    lp.frequency.exponentialRampToValueAtTime(480, now + 0.13);
    lp.Q.value = 0.85;

    const noiseGain = this.ctx.createGain();
    noiseGain.gain.setValueAtTime(0.0001, now);
    noiseGain.gain.linearRampToValueAtTime(vol, now + 0.004);
    noiseGain.gain.exponentialRampToValueAtTime(0.0005, now + 0.14);

    // 2. Low-mid breech punch thump
    const thumpOsc = this.ctx.createOscillator();
    thumpOsc.type = 'triangle';
    thumpOsc.frequency.setValueAtTime(195 * pitchJitter, now);
    thumpOsc.frequency.exponentialRampToValueAtTime(58, now + 0.075);

    const thumpGain = this.ctx.createGain();
    thumpGain.gain.setValueAtTime(0.0001, now);
    thumpGain.gain.linearRampToValueAtTime(vol * 0.72, now + 0.003);
    thumpGain.gain.exponentialRampToValueAtTime(0.0005, now + 0.085);

    noise.connect(lp);
    lp.connect(noiseGain);
    noiseGain.connect(this.bus.impactBus);

    thumpOsc.connect(thumpGain);
    thumpGain.connect(this.bus.impactBus);

    noise.start(now, this.nextRand() * 0.8);
    noise.stop(now + 0.16);
    thumpOsc.start(now);
    thumpOsc.stop(now + 0.10);

    noise.onended = () => {
      this.activeShotCount = Math.max(0, this.activeShotCount - 1);
      try {
        noise.disconnect();
        lp.disconnect();
        noiseGain.disconnect();
        thumpOsc.disconnect();
        thumpGain.disconnect();
      } catch {
        // Safe cleanup
      }
    };
  }

  public triggerBulletHit(): void {
    if (this.disposed || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    if (now - this.lastHitTime < 0.07 || this.activeHitCount >= MAX_ACTIVE_HITS) return;
    this.lastHitTime = now;

    this.activeHitCount += 1;
    const jitter = 0.88 + this.nextRand() * 0.28;

    // Sharp metallic body ping + crisp chassis thud
    const ping = this.ctx.createOscillator();
    ping.type = 'triangle';
    ping.frequency.setValueAtTime(840 * jitter, now);
    ping.frequency.exponentialRampToValueAtTime(360, now + 0.09);

    const pingFilter = this.ctx.createBiquadFilter();
    pingFilter.type = 'bandpass';
    pingFilter.frequency.value = 1150;
    pingFilter.Q.value = 1.4;

    const pingGain = this.ctx.createGain();
    pingGain.gain.setValueAtTime(0.0001, now);
    pingGain.gain.linearRampToValueAtTime(0.28, now + 0.004);
    pingGain.gain.exponentialRampToValueAtTime(0.0005, now + 0.10);

    const sparkNoise = this.ctx.createBufferSource();
    sparkNoise.buffer = this.bus.pinkNoiseBuffer;
    sparkNoise.loop = true;

    const sparkLp = this.ctx.createBiquadFilter();
    sparkLp.type = 'lowpass';
    sparkLp.frequency.value = 2100;
    sparkLp.Q.value = 0.7;

    const sparkGain = this.ctx.createGain();
    sparkGain.gain.setValueAtTime(0.0001, now);
    sparkGain.gain.linearRampToValueAtTime(0.22, now + 0.003);
    sparkGain.gain.exponentialRampToValueAtTime(0.0005, now + 0.075);

    ping.connect(pingFilter);
    pingFilter.connect(pingGain);
    pingGain.connect(this.bus.impactBus);

    sparkNoise.connect(sparkLp);
    sparkLp.connect(sparkGain);
    sparkGain.connect(this.bus.impactBus);

    ping.start(now);
    ping.stop(now + 0.11);
    sparkNoise.start(now, this.nextRand() * 0.9);
    sparkNoise.stop(now + 0.09);

    ping.onended = () => {
      this.activeHitCount = Math.max(0, this.activeHitCount - 1);
      try {
        ping.disconnect();
        pingFilter.disconnect();
        pingGain.disconnect();
        sparkNoise.disconnect();
        sparkLp.disconnect();
        sparkGain.disconnect();
      } catch {
        // Safe cleanup
      }
    };
  }

  public dispose(): void {
    this.disposed = true;
  }
}
