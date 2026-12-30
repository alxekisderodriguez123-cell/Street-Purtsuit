import type { AudioBus } from './AudioBus';
import {
  deriveWindRoadFrame,
  type DrivingAudioTelemetry,
} from './AudioTelemetry';

/**
 * Zero-allocation procedural aerodynamic wind & surface-aware road rolling noise subsystem.
 * Routed into dedicated `windBus` and `tireBus` so speed-driven atmosphere stays rich
 * without high-pitched whistling or uncontrolled loudness.
 */
export class ProceduralWindAudio {
  private readonly ctx: AudioContext;

  // Wind body & soft rushing air
  private readonly windSource: AudioBufferSourceNode;
  private readonly windLowpass: BiquadFilterNode;
  private readonly windGain: GainNode;
  private readonly windRushBand: BiquadFilterNode;
  private readonly windRushGain: GainNode;

  // Road rolling rumble & loose-surface grit
  private readonly roadSource: AudioBufferSourceNode;
  private readonly roadLowpass: BiquadFilterNode;
  private readonly roadGain: GainNode;
  private readonly roadGritBand: BiquadFilterNode;
  private readonly roadGritGain: GainNode;

  private started = false;
  private disposed = false;

  constructor(bus: AudioBus) {
    this.ctx = bus.ctx;

    // --- Wind Layer (pink noise -> smooth lowpass + gentle broad air rush) ---
    this.windSource = this.ctx.createBufferSource();
    this.windSource.buffer = bus.pinkNoiseBuffer;
    this.windSource.loop = true;

    this.windLowpass = this.ctx.createBiquadFilter();
    this.windLowpass.type = 'lowpass';
    this.windLowpass.frequency.value = 220;
    this.windLowpass.Q.value = 0.58;

    this.windGain = this.ctx.createGain();
    this.windGain.gain.value = 0;

    this.windRushBand = this.ctx.createBiquadFilter();
    this.windRushBand.type = 'bandpass';
    this.windRushBand.frequency.value = 480;
    this.windRushBand.Q.value = 0.65; // broad rush, zero whistle

    this.windRushGain = this.ctx.createGain();
    this.windRushGain.gain.value = 0;

    this.windSource.connect(this.windLowpass);
    this.windLowpass.connect(this.windGain);
    this.windGain.connect(bus.windBus);

    this.windSource.connect(this.windRushBand);
    this.windRushBand.connect(this.windRushGain);
    this.windRushGain.connect(bus.windBus);

    // --- Road Rolling Layer (pink noise -> low rumble + shoulder grit texture) ---
    this.roadSource = this.ctx.createBufferSource();
    this.roadSource.buffer = bus.pinkNoiseBuffer;
    this.roadSource.loop = true;

    this.roadLowpass = this.ctx.createBiquadFilter();
    this.roadLowpass.type = 'lowpass';
    this.roadLowpass.frequency.value = 150;
    this.roadLowpass.Q.value = 0.65;

    this.roadGain = this.ctx.createGain();
    this.roadGain.gain.value = 0;

    this.roadGritBand = this.ctx.createBiquadFilter();
    this.roadGritBand.type = 'bandpass';
    this.roadGritBand.frequency.value = 540;
    this.roadGritBand.Q.value = 0.9;

    this.roadGritGain = this.ctx.createGain();
    this.roadGritGain.gain.value = 0;

    this.roadSource.connect(this.roadLowpass);
    this.roadLowpass.connect(this.roadGain);
    this.roadGain.connect(bus.tireBus);

    this.roadSource.connect(this.roadGritBand);
    this.roadGritBand.connect(this.roadGritGain);
    this.roadGritGain.connect(bus.tireBus);
  }

  public start(): void {
    if (this.started || this.disposed) return;
    this.started = true;
    const now = this.ctx.currentTime;
    this.windSource.start(now);
    this.roadSource.start(now);
  }

  public update(telemetry: DrivingAudioTelemetry): void {
    if (this.disposed || !this.started) return;
    const now = this.ctx.currentTime;
    const derived = deriveWindRoadFrame(telemetry);

    this.windLowpass.frequency.setTargetAtTime(derived.windLowpassHz, now, 0.08);
    this.windGain.gain.setTargetAtTime(derived.windGain, now, 0.08);
    this.windRushBand.frequency.setTargetAtTime(derived.windRushBandHz, now, 0.09);
    this.windRushGain.gain.setTargetAtTime(derived.windRushGain, now, 0.09);

    this.roadLowpass.frequency.setTargetAtTime(derived.roadLowpassHz, now, 0.06);
    this.roadGain.gain.setTargetAtTime(derived.roadGain, now, 0.06);
    this.roadGritGain.gain.setTargetAtTime(derived.roadGritGain, now, 0.06);
  }

  public silence(): void {
    if (this.disposed || !this.started) return;
    const now = this.ctx.currentTime;
    this.windGain.gain.setTargetAtTime(0, now, 0.08);
    this.windRushGain.gain.setTargetAtTime(0, now, 0.08);
    this.roadGain.gain.setTargetAtTime(0, now, 0.08);
    this.roadGritGain.gain.setTargetAtTime(0, now, 0.08);
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.started) {
      try {
        this.windSource.stop();
        this.roadSource.stop();
      } catch {
        // Already stopped
      }
    }
    try {
      this.windGain.disconnect();
      this.windRushGain.disconnect();
      this.roadGain.disconnect();
      this.roadGritGain.disconnect();
    } catch {
      // Safe disconnect
    }
  }
}
