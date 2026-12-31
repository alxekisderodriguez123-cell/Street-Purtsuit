import type { AudioBus } from './AudioBus';

const MAX_ACTIVE_SHOTS = 6;
const MAX_ACTIVE_HITS = 4;

interface ShotVoice {
  noiseSource: AudioBufferSourceNode;
  lp: BiquadFilterNode;
  noiseGain: GainNode;
  thumpOsc: OscillatorNode;
  thumpGain: GainNode;
  busyUntil: number;
}

interface HitVoice {
  pingOsc: OscillatorNode;
  pingFilter: BiquadFilterNode;
  pingGain: GainNode;
  sparkSource: AudioBufferSourceNode;
  sparkLp: BiquadFilterNode;
  sparkGain: GainNode;
  busyUntil: number;
}

/**
 * Pooled, zero-runtime-allocation police weapon fire & metallic bullet impact audio subsystem.
 * Pre-allocates a fixed pool of 6 gunshot voices and 4 bullet-hit voices routed into `impactBus`.
 * Triggering shots/hits schedules parameter envelopes on recycled voices with ZERO Web Audio node creation.
 */
export class ProceduralWeaponAudio {
  private readonly bus: AudioBus;
  private readonly ctx: AudioContext;
  private readonly shotPool: ShotVoice[] = [];
  private readonly hitPool: HitVoice[] = [];
  private lastShotTime = -10;
  private lastHitTime = -10;
  private seed = 0x51a79d13;
  private started = false;
  private disposed = false;

  constructor(bus: AudioBus) {
    this.bus = bus;
    this.ctx = bus.ctx;

    for (let i = 0; i < MAX_ACTIVE_SHOTS; i++) {
      const noiseSource = this.ctx.createBufferSource();
      noiseSource.buffer = this.bus.whiteNoiseBuffer;
      noiseSource.loop = true;

      const lp = this.ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 2200;
      lp.Q.value = 0.85;

      const noiseGain = this.ctx.createGain();
      noiseGain.gain.value = 0;

      const thumpOsc = this.ctx.createOscillator();
      thumpOsc.type = 'triangle';
      thumpOsc.frequency.value = 180;

      const thumpGain = this.ctx.createGain();
      thumpGain.gain.value = 0;

      noiseSource.connect(lp);
      lp.connect(noiseGain);
      noiseGain.connect(this.bus.impactBus);

      thumpOsc.connect(thumpGain);
      thumpGain.connect(this.bus.impactBus);

      this.shotPool.push({
        noiseSource,
        lp,
        noiseGain,
        thumpOsc,
        thumpGain,
        busyUntil: 0,
      });
    }

    for (let i = 0; i < MAX_ACTIVE_HITS; i++) {
      const pingOsc = this.ctx.createOscillator();
      pingOsc.type = 'triangle';
      pingOsc.frequency.value = 840;

      const pingFilter = this.ctx.createBiquadFilter();
      pingFilter.type = 'bandpass';
      pingFilter.frequency.value = 1150;
      pingFilter.Q.value = 1.4;

      const pingGain = this.ctx.createGain();
      pingGain.gain.value = 0;

      const sparkSource = this.ctx.createBufferSource();
      sparkSource.buffer = this.bus.pinkNoiseBuffer;
      sparkSource.loop = true;

      const sparkLp = this.ctx.createBiquadFilter();
      sparkLp.type = 'lowpass';
      sparkLp.frequency.value = 2100;
      sparkLp.Q.value = 0.7;

      const sparkGain = this.ctx.createGain();
      sparkGain.gain.value = 0;

      pingOsc.connect(pingFilter);
      pingFilter.connect(pingGain);
      pingGain.connect(this.bus.impactBus);

      sparkSource.connect(sparkLp);
      sparkLp.connect(sparkGain);
      sparkGain.connect(this.bus.impactBus);

      this.hitPool.push({
        pingOsc,
        pingFilter,
        pingGain,
        sparkSource,
        sparkLp,
        sparkGain,
        busyUntil: 0,
      });
    }
  }

  private nextRand(): number {
    this.seed = (this.seed * 1664525 + 1013904223) >>> 0;
    return this.seed / 0xffffffff;
  }

  public start(): void {
    if (this.started || this.disposed) return;
    this.started = true;
    const now = this.ctx.currentTime;
    for (let i = 0; i < this.shotPool.length; i++) {
      const v = this.shotPool[i];
      v.noiseSource.start(now, (i * 0.27) % 1.5);
      v.thumpOsc.start(now);
    }
    for (let i = 0; i < this.hitPool.length; i++) {
      const v = this.hitPool[i];
      v.pingOsc.start(now);
      v.sparkSource.start(now, (i * 0.31) % 1.8);
    }
  }

  public triggerGunshot(distanceM = 18): void {
    if (this.disposed || this.ctx.state !== 'running') return;
    if (!this.started) {
      this.start();
    }
    const now = this.ctx.currentTime;
    if (now - this.lastShotTime < 0.055) return;
    this.lastShotTime = now;

    // Select first free or least-recently-triggered shot voice from fixed pool
    let voice = this.shotPool[0];
    for (let i = 1; i < this.shotPool.length; i++) {
      if (this.shotPool[i].busyUntil < voice.busyUntil) {
        voice = this.shotPool[i];
      }
    }

    const atten = 1 / (1 + Math.max(0, distanceM) * 0.045);
    const vol = Math.max(0.06, Math.min(0.42, 0.36 * atten));
    const pitchJitter = 0.9 + this.nextRand() * 0.22;
    voice.busyUntil = now + 0.16;

    voice.lp.frequency.cancelScheduledValues(now);
    voice.lp.frequency.setValueAtTime(2250 * pitchJitter, now);
    voice.lp.frequency.exponentialRampToValueAtTime(480, now + 0.13);

    voice.noiseGain.gain.cancelScheduledValues(now);
    voice.noiseGain.gain.setValueAtTime(0.0001, now);
    voice.noiseGain.gain.linearRampToValueAtTime(vol, now + 0.004);
    voice.noiseGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.14);

    voice.thumpOsc.frequency.cancelScheduledValues(now);
    voice.thumpOsc.frequency.setValueAtTime(195 * pitchJitter, now);
    voice.thumpOsc.frequency.exponentialRampToValueAtTime(58, now + 0.075);

    voice.thumpGain.gain.cancelScheduledValues(now);
    voice.thumpGain.gain.setValueAtTime(0.0001, now);
    voice.thumpGain.gain.linearRampToValueAtTime(vol * 0.72, now + 0.003);
    voice.thumpGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.085);
  }

  public triggerBulletHit(): void {
    if (this.disposed || this.ctx.state !== 'running') return;
    if (!this.started) {
      this.start();
    }
    const now = this.ctx.currentTime;
    if (now - this.lastHitTime < 0.07) return;
    this.lastHitTime = now;

    let voice = this.hitPool[0];
    for (let i = 1; i < this.hitPool.length; i++) {
      if (this.hitPool[i].busyUntil < voice.busyUntil) {
        voice = this.hitPool[i];
      }
    }

    const jitter = 0.88 + this.nextRand() * 0.28;
    voice.busyUntil = now + 0.11;

    voice.pingOsc.frequency.cancelScheduledValues(now);
    voice.pingOsc.frequency.setValueAtTime(840 * jitter, now);
    voice.pingOsc.frequency.exponentialRampToValueAtTime(360, now + 0.09);

    voice.pingGain.gain.cancelScheduledValues(now);
    voice.pingGain.gain.setValueAtTime(0.0001, now);
    voice.pingGain.gain.linearRampToValueAtTime(0.28, now + 0.004);
    voice.pingGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.10);

    voice.sparkGain.gain.cancelScheduledValues(now);
    voice.sparkGain.gain.setValueAtTime(0.0001, now);
    voice.sparkGain.gain.linearRampToValueAtTime(0.22, now + 0.003);
    voice.sparkGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.075);
  }

  public silence(): void {
    if (this.disposed || !this.started) return;
    const now = this.ctx.currentTime;
    for (let i = 0; i < this.shotPool.length; i++) {
      const v = this.shotPool[i];
      v.noiseGain.gain.cancelScheduledValues(now);
      v.noiseGain.gain.setValueAtTime(0, now);
      v.thumpGain.gain.cancelScheduledValues(now);
      v.thumpGain.gain.setValueAtTime(0, now);
      v.busyUntil = 0;
    }
    for (let i = 0; i < this.hitPool.length; i++) {
      const v = this.hitPool[i];
      v.pingGain.gain.cancelScheduledValues(now);
      v.pingGain.gain.setValueAtTime(0, now);
      v.sparkGain.gain.cancelScheduledValues(now);
      v.sparkGain.gain.setValueAtTime(0, now);
      v.busyUntil = 0;
    }
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.silence();
    if (this.started) {
      for (let i = 0; i < this.shotPool.length; i++) {
        const v = this.shotPool[i];
        try {
          v.noiseSource.stop();
          v.thumpOsc.stop();
        } catch {
          // Already stopped
        }
      }
      for (let i = 0; i < this.hitPool.length; i++) {
        const v = this.hitPool[i];
        try {
          v.pingOsc.stop();
          v.sparkSource.stop();
        } catch {
          // Already stopped
        }
      }
    }
    try {
      for (let i = 0; i < this.shotPool.length; i++) {
        this.shotPool[i].noiseGain.disconnect();
        this.shotPool[i].thumpGain.disconnect();
      }
      for (let i = 0; i < this.hitPool.length; i++) {
        this.hitPool[i].pingGain.disconnect();
        this.hitPool[i].sparkGain.disconnect();
      }
    } catch {
      // Safe cleanup
    }
  }
}
