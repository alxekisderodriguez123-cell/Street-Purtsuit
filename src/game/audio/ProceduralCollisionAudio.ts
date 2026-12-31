import type { AudioBus } from './AudioBus';
import {
  classifyCollisionImpact,
  type CollisionSourceKind,
  type DrivingAudioTelemetry,
  type DrivingSurfaceKind,
} from './AudioTelemetry';

interface CollisionVoice {
  bodyOsc: OscillatorNode;
  bodyGain: GainNode;
  metalFilter: BiquadFilterNode;
  metalGain: GainNode;
  rattleFilter: BiquadFilterNode;
  rattleGain: GainNode;
  noiseSource: AudioBufferSourceNode;
  busyUntil: number;
}

const VOICE_COUNT = 3;
const MIN_HIT_COOLDOWN_SEC = 0.075;

/**
 * Event-driven procedural collision & structural scrape audio subsystem.
 * Routed into `impactBus` (independent of speed-volume curve).
 *
 * Uses a tiny fixed pool of 3 recycled impact voices (zero runtime GC/node accumulation),
 * randomized pitch/decay variation, intensity tiers (light / medium / heavy),
 * source/surface shaping, and rate limiting so wall scraping never floods or stacks.
 */
export class ProceduralCollisionAudio {
  private readonly ctx: AudioContext;
  private readonly voices: CollisionVoice[] = [];
  private readonly scrapeSource: AudioBufferSourceNode;
  private readonly scrapeFilter: BiquadFilterNode;
  private readonly scrapeGain: GainNode;

  private lastCollisionCount = 0;
  private lastHitTimeSec = -10;
  private variationSeed = 0x9e3779b9;
  private started = false;
  private disposed = false;

  constructor(bus: AudioBus) {
    this.ctx = bus.ctx;

    for (let i = 0; i < VOICE_COUNT; i++) {
      const bodyOsc = this.ctx.createOscillator();
      bodyOsc.type = 'triangle';
      bodyOsc.frequency.value = 90;
      const bodyGain = this.ctx.createGain();
      bodyGain.gain.value = 0;
      bodyOsc.connect(bodyGain);
      bodyGain.connect(bus.impactBus);

      const noiseSource = this.ctx.createBufferSource();
      noiseSource.buffer = bus.pinkNoiseBuffer;
      noiseSource.loop = true;

      const metalFilter = this.ctx.createBiquadFilter();
      metalFilter.type = 'bandpass';
      metalFilter.frequency.value = 680;
      metalFilter.Q.value = 1.15;
      const metalGain = this.ctx.createGain();
      metalGain.gain.value = 0;
      noiseSource.connect(metalFilter);
      metalFilter.connect(metalGain);
      metalGain.connect(bus.impactBus);

      const rattleFilter = this.ctx.createBiquadFilter();
      rattleFilter.type = 'bandpass';
      rattleFilter.frequency.value = 1120;
      rattleFilter.Q.value = 1.0;
      const rattleGain = this.ctx.createGain();
      rattleGain.gain.value = 0;
      noiseSource.connect(rattleFilter);
      rattleFilter.connect(rattleGain);
      rattleGain.connect(bus.impactBus);

      this.voices.push({
        bodyOsc,
        bodyGain,
        metalFilter,
        metalGain,
        rattleFilter,
        rattleGain,
        noiseSource,
        busyUntil: 0,
      });
    }

    // Continuous velocity-gated scrape channel (used during wall/roof contact)
    this.scrapeSource = this.ctx.createBufferSource();
    this.scrapeSource.buffer = bus.pinkNoiseBuffer;
    this.scrapeSource.loop = true;

    this.scrapeFilter = this.ctx.createBiquadFilter();
    this.scrapeFilter.type = 'bandpass';
    this.scrapeFilter.frequency.value = 720;
    this.scrapeFilter.Q.value = 0.95;

    this.scrapeGain = this.ctx.createGain();
    this.scrapeGain.gain.value = 0;

    this.scrapeSource.connect(this.scrapeFilter);
    this.scrapeFilter.connect(this.scrapeGain);
    this.scrapeGain.connect(bus.impactBus);
  }

  private nextVariation(): number {
    this.variationSeed = (this.variationSeed * 1664525 + 1013904223) >>> 0;
    return this.variationSeed / 0xffffffff;
  }

  public start(): void {
    if (this.started || this.disposed) return;
    this.started = true;
    const now = this.ctx.currentTime;
    for (const v of this.voices) {
      v.bodyOsc.start(now);
      v.noiseSource.start(now);
    }
    this.scrapeSource.start(now);
  }

  public resetTracking(currentCollisionCount = 0): void {
    this.lastCollisionCount = currentCollisionCount;
    this.silenceScrape();
  }

  public update(telemetry: DrivingAudioTelemetry): void {
    this.updateFromCollisionState(
      telemetry.collisionCount,
      telemetry.activeCollision,
      telemetry.impactSpeed,
      telemetry.impactSeverity,
      telemetry.impactSource,
      telemetry.surface,
      telemetry.speedMs
    );
  }

  public updateFromCollisionState(
    collisionCount: number,
    activeCollision: boolean,
    impactSpeed: number,
    impactSeverity: number,
    impactSource: CollisionSourceKind,
    surface: DrivingSurfaceKind,
    speedMs: number
  ): void {
    if (this.disposed || !this.started) return;
    const now = this.ctx.currentTime;

    // 1. Discrete collision impacts driven by real collision count/severity
    const hitEdge = collisionCount > this.lastCollisionCount;
    if (hitEdge) {
      this.lastCollisionCount = collisionCount;
      this.triggerImpact(impactSpeed, impactSeverity, impactSource, surface);
    } else if (
      activeCollision &&
      impactSource !== 'roof_scrape' &&
      impactSeverity > 0.22 &&
      now - this.lastHitTimeSec > 0.22
    ) {
      // Secondary sharp bounce / follow-through impact if severity spikes again
      this.triggerImpact(impactSpeed, impactSeverity, impactSource, surface);
    }

    // 2. Contact scrape gated strictly to collision/roof contact
    const isScraping =
      activeCollision && (impactSource === 'roof_scrape' || speedMs > 2.5);
    if (isScraping) {
      const speedNorm = Math.min(1, Math.abs(speedMs) / 42);
      const scrapeLevel =
        impactSource === 'roof_scrape' ? 0.16 + speedNorm * 0.36 : 0.08 + speedNorm * 0.22;
      this.scrapeFilter.frequency.setTargetAtTime(520 + speedNorm * 540, now, 0.04);
      this.scrapeGain.gain.setTargetAtTime(scrapeLevel, now, 0.035);
    } else {
      this.scrapeGain.gain.setTargetAtTime(0, now, 0.075);
    }
  }

  public triggerImpact(
    impactSpeed: number,
    severity: number,
    source: CollisionSourceKind,
    surface: DrivingSurfaceKind
  ): void {
    if (this.disposed || !this.started) return;
    const now = this.ctx.currentTime;
    if (now - this.lastHitTimeSec < MIN_HIT_COOLDOWN_SEC) return;
    this.lastHitTimeSec = now;

    // Pick first free voice, or recycle the oldest one so voice count stays capped at 3
    let voice = this.voices[0];
    for (let i = 1; i < this.voices.length; i++) {
      if (this.voices[i].busyUntil < voice.busyUntil) {
        voice = this.voices[i];
      }
    }

    const ev = classifyCollisionImpact(
      impactSpeed,
      severity,
      source,
      surface,
      this.nextVariation()
    );
    voice.busyUntil = now + ev.durationSec + 0.08;

    // Low-frequency structural body thud (pitch drops naturally on heavier impacts)
    voice.bodyOsc.frequency.cancelScheduledValues(now);
    voice.bodyOsc.frequency.setValueAtTime(ev.bodyFreqHz * 1.45, now);
    voice.bodyOsc.frequency.exponentialRampToValueAtTime(
      Math.max(32, ev.bodyFreqHz * 0.62),
      now + ev.durationSec * 0.72
    );
    voice.bodyGain.gain.cancelScheduledValues(now);
    voice.bodyGain.gain.setValueAtTime(0.0001, now);
    voice.bodyGain.gain.linearRampToValueAtTime(ev.bodyGain, now + 0.006);
    voice.bodyGain.gain.exponentialRampToValueAtTime(0.0005, now + ev.durationSec);

    // Metallic crunch transient
    voice.metalFilter.frequency.setTargetAtTime(ev.metalFreqHz, now, 0.008);
    voice.metalGain.gain.cancelScheduledValues(now);
    voice.metalGain.gain.setValueAtTime(0.0001, now);
    voice.metalGain.gain.linearRampToValueAtTime(ev.metalGain, now + 0.005);
    voice.metalGain.gain.exponentialRampToValueAtTime(0.0005, now + ev.durationSec * 0.78);

    // Secondary mechanical rattle (slightly delayed burst for medium/heavy crashes)
    const rattleDelay = ev.tier === 'heavy' ? 0.055 : ev.tier === 'medium' ? 0.035 : 0.018;
    const rattleDur = ev.durationSec * (ev.tier === 'heavy' ? 0.92 : 0.58);
    voice.rattleFilter.frequency.setTargetAtTime(ev.metalFreqHz * 1.35, now + rattleDelay, 0.01);
    voice.rattleGain.gain.cancelScheduledValues(now);
    voice.rattleGain.gain.setValueAtTime(0.0001, now);
    voice.rattleGain.gain.setValueAtTime(0.0001, now + rattleDelay);
    voice.rattleGain.gain.linearRampToValueAtTime(ev.rattleGain, now + rattleDelay + 0.012);
    voice.rattleGain.gain.exponentialRampToValueAtTime(0.0005, now + rattleDelay + rattleDur);
  }

  public silenceScrape(): void {
    if (this.disposed || !this.started) return;
    this.scrapeGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.06);
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.started) {
      for (const v of this.voices) {
        try {
          v.bodyOsc.stop();
          v.noiseSource.stop();
        } catch {
          // Already stopped
        }
      }
      try {
        this.scrapeSource.stop();
      } catch {
        // Already stopped
      }
    }
    try {
      this.scrapeGain.disconnect();
      for (const v of this.voices) {
        v.bodyGain.disconnect();
        v.metalGain.disconnect();
        v.rattleGain.disconnect();
      }
    } catch {
      // Safe disconnect
    }
  }
}
