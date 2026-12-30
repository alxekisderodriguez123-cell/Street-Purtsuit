import type { AudioBus } from './AudioBus';
import {
  deriveTireBrakeDriftFrame,
  type DrivingAudioTelemetry,
} from './AudioTelemetry';

/**
 * Zero-allocation procedural braking & tire drift friction subsystem.
 * Routed into `tireBus`.
 *
 * Strictly physics-driven:
 * - Normal braking produces soft pad/rubber friction; heavy braking adds low-mid rotor resonance
 *   and conditional short squeal only when real wheel lock/slip occurs.
 * - Drifting responds to actual lateral slip, slip angle, handbrake lock, and surface grip —
 *   normal turns stay completely quiet without false squealing.
 * - All band-limited frequencies stay comfortably below piercing smartphone-speaker whistle peaks.
 */
export class ProceduralTireAudio {
  private readonly ctx: AudioContext;

  // Braking friction + rotor resonance + conditional short squeal
  private readonly brakeNoiseSource: AudioBufferSourceNode;
  private readonly brakeFilter: BiquadFilterNode;
  private readonly brakeGain: GainNode;
  private readonly brakeResOsc: OscillatorNode;
  private readonly brakeResFilter: BiquadFilterNode;
  private readonly brakeResGain: GainNode;
  private readonly brakeSquealBand: BiquadFilterNode;
  private readonly brakeSquealGain: GainNode;

  // Drifting broadband tire scrub + gentle organic rubber howl
  private readonly driftNoiseSource: AudioBufferSourceNode;
  private readonly driftScrubBand: BiquadFilterNode;
  private readonly driftScrubLP: BiquadFilterNode;
  private readonly driftScrubGain: GainNode;

  private readonly driftHowlBand: BiquadFilterNode;
  private readonly driftHowlLP: BiquadFilterNode;
  private readonly driftHowlGain: GainNode;
  private readonly howlLfo: OscillatorNode;
  private readonly howlLfoDepth: GainNode;

  private started = false;
  private disposed = false;

  constructor(bus: AudioBus) {
    this.ctx = bus.ctx;

    // --- Braking layers ---
    this.brakeNoiseSource = this.ctx.createBufferSource();
    this.brakeNoiseSource.buffer = bus.pinkNoiseBuffer;
    this.brakeNoiseSource.loop = true;

    this.brakeFilter = this.ctx.createBiquadFilter();
    this.brakeFilter.type = 'bandpass';
    this.brakeFilter.frequency.value = 420;
    this.brakeFilter.Q.value = 0.85;

    this.brakeGain = this.ctx.createGain();
    this.brakeGain.gain.value = 0;

    this.brakeNoiseSource.connect(this.brakeFilter);
    this.brakeFilter.connect(this.brakeGain);
    this.brakeGain.connect(bus.tireBus);

    // Subtle low-mid mechanical brake rotor groan
    this.brakeResOsc = this.ctx.createOscillator();
    this.brakeResOsc.type = 'triangle';
    this.brakeResOsc.frequency.value = 260;

    this.brakeResFilter = this.ctx.createBiquadFilter();
    this.brakeResFilter.type = 'lowpass';
    this.brakeResFilter.frequency.value = 480;
    this.brakeResFilter.Q.value = 0.7;

    this.brakeResGain = this.ctx.createGain();
    this.brakeResGain.gain.value = 0;

    this.brakeResOsc.connect(this.brakeResFilter);
    this.brakeResFilter.connect(this.brakeResGain);
    this.brakeResGain.connect(bus.tireBus);

    // Conditional narrow-mild squeal (never shrill sine, never continuous on soft brake)
    this.brakeSquealBand = this.ctx.createBiquadFilter();
    this.brakeSquealBand.type = 'bandpass';
    this.brakeSquealBand.frequency.value = 1160;
    this.brakeSquealBand.Q.value = 1.65;

    this.brakeSquealGain = this.ctx.createGain();
    this.brakeSquealGain.gain.value = 0;

    this.brakeNoiseSource.connect(this.brakeSquealBand);
    this.brakeSquealBand.connect(this.brakeSquealGain);
    this.brakeSquealGain.connect(bus.tireBus);

    // --- Drifting / lateral slip layers ---
    this.driftNoiseSource = this.ctx.createBufferSource();
    this.driftNoiseSource.buffer = bus.whiteNoiseBuffer;
    this.driftNoiseSource.loop = true;

    this.driftScrubBand = this.ctx.createBiquadFilter();
    this.driftScrubBand.type = 'bandpass';
    this.driftScrubBand.frequency.value = 680;
    this.driftScrubBand.Q.value = 1.05;

    this.driftScrubLP = this.ctx.createBiquadFilter();
    this.driftScrubLP.type = 'lowpass';
    this.driftScrubLP.frequency.value = 1750;
    this.driftScrubLP.Q.value = 0.6;

    this.driftScrubGain = this.ctx.createGain();
    this.driftScrubGain.gain.value = 0;

    this.driftNoiseSource.connect(this.driftScrubBand);
    this.driftScrubBand.connect(this.driftScrubLP);
    this.driftScrubLP.connect(this.driftScrubGain);
    this.driftScrubGain.connect(bus.tireBus);

    // Controlled organic tire howl modulated gently by a slow LFO so it sounds like rubber, not a whistle
    this.driftHowlBand = this.ctx.createBiquadFilter();
    this.driftHowlBand.type = 'bandpass';
    this.driftHowlBand.frequency.value = 920;
    this.driftHowlBand.Q.value = 1.85;

    this.driftHowlLP = this.ctx.createBiquadFilter();
    this.driftHowlLP.type = 'lowpass';
    this.driftHowlLP.frequency.value = 1600;
    this.driftHowlLP.Q.value = 0.6;

    this.driftHowlGain = this.ctx.createGain();
    this.driftHowlGain.gain.value = 0;

    this.howlLfo = this.ctx.createOscillator();
    this.howlLfo.type = 'sine';
    this.howlLfo.frequency.value = 6.2;
    this.howlLfoDepth = this.ctx.createGain();
    this.howlLfoDepth.gain.value = 55;
    this.howlLfo.connect(this.howlLfoDepth);
    this.howlLfoDepth.connect(this.driftHowlBand.frequency);

    this.driftNoiseSource.connect(this.driftHowlBand);
    this.driftHowlBand.connect(this.driftHowlLP);
    this.driftHowlLP.connect(this.driftHowlGain);
    this.driftHowlGain.connect(bus.tireBus);
  }

  public start(): void {
    if (this.started || this.disposed) return;
    this.started = true;
    const now = this.ctx.currentTime;
    this.brakeNoiseSource.start(now);
    this.brakeResOsc.start(now);
    this.driftNoiseSource.start(now);
    this.howlLfo.start(now);
  }

  public update(telemetry: DrivingAudioTelemetry): void {
    if (this.disposed || !this.started) return;
    const now = this.ctx.currentTime;
    const derived = deriveTireBrakeDriftFrame(telemetry);

    this.brakeFilter.frequency.setTargetAtTime(derived.brakeFilterHz, now, 0.04);
    this.brakeGain.gain.setTargetAtTime(derived.brakeFrictionGain, now, 0.04);

    this.brakeResOsc.frequency.setTargetAtTime(derived.brakeResonanceHz, now, 0.05);
    this.brakeResGain.gain.setTargetAtTime(derived.brakeResonanceGain, now, 0.05);

    this.brakeSquealBand.frequency.setTargetAtTime(derived.brakeSquealHz, now, 0.045);
    this.brakeSquealGain.gain.setTargetAtTime(derived.brakeSquealGain, now, 0.05);

    this.driftScrubBand.frequency.setTargetAtTime(derived.driftScrubHz, now, 0.04);
    this.driftScrubGain.gain.setTargetAtTime(derived.driftScrubGain, now, 0.045);

    this.driftHowlBand.frequency.setTargetAtTime(derived.driftHowlHz, now, 0.045);
    this.driftHowlGain.gain.setTargetAtTime(derived.driftHowlGain, now, 0.055);
  }

  public silence(): void {
    if (this.disposed || !this.started) return;
    const now = this.ctx.currentTime;
    this.brakeGain.gain.setTargetAtTime(0, now, 0.06);
    this.brakeResGain.gain.setTargetAtTime(0, now, 0.06);
    this.brakeSquealGain.gain.setTargetAtTime(0, now, 0.06);
    this.driftScrubGain.gain.setTargetAtTime(0, now, 0.06);
    this.driftHowlGain.gain.setTargetAtTime(0, now, 0.06);
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.started) {
      try {
        this.brakeNoiseSource.stop();
        this.brakeResOsc.stop();
        this.driftNoiseSource.stop();
        this.howlLfo.stop();
      } catch {
        // Already stopped
      }
    }
    try {
      this.brakeGain.disconnect();
      this.brakeResGain.disconnect();
      this.brakeSquealGain.disconnect();
      this.driftScrubGain.disconnect();
      this.driftHowlGain.disconnect();
    } catch {
      // Safe disconnect
    }
  }
}
