import type { AudioBus } from './AudioBus';

/**
 * Procedural Web Audio police siren subsystem.
 * Synthesizes a dual-tone urban interceptor wail/yelp cadence (640–1360 Hz)
 * through a warm <2.1 kHz lowpass stage into `mechanicalBus`, preventing any
 * harsh high-frequency whistle (>2.5 kHz) on mobile speakers or headphones.
 */
export class ProceduralSirenAudio {
  private readonly ctx: AudioContext;
  private readonly primaryOsc: OscillatorNode;
  private readonly harmonyOsc: OscillatorNode;
  private readonly lowpass: BiquadFilterNode;
  private readonly outputGain: GainNode;

  private phase = 0;
  private yelpTimer = 0;
  private started = false;
  private disposed = false;

  constructor(bus: AudioBus) {
    this.ctx = bus.ctx;

    this.primaryOsc = this.ctx.createOscillator();
    this.primaryOsc.type = 'triangle';
    this.primaryOsc.frequency.value = 720;

    this.harmonyOsc = this.ctx.createOscillator();
    this.harmonyOsc.type = 'sine';
    this.harmonyOsc.frequency.value = 960;

    const harmonyTrim = this.ctx.createGain();
    harmonyTrim.gain.value = 0.28;

    this.lowpass = this.ctx.createBiquadFilter();
    this.lowpass.type = 'lowpass';
    this.lowpass.frequency.value = 1950;
    this.lowpass.Q.value = 0.72;

    this.outputGain = this.ctx.createGain();
    this.outputGain.gain.value = 0;

    this.primaryOsc.connect(this.lowpass);
    this.harmonyOsc.connect(harmonyTrim);
    harmonyTrim.connect(this.lowpass);
    this.lowpass.connect(this.outputGain);
    this.outputGain.connect(bus.mechanicalBus);
  }

  public start(): void {
    if (this.started || this.disposed) return;
    this.started = true;
    const now = this.ctx.currentTime;
    this.primaryOsc.start(now);
    this.harmonyOsc.start(now);
  }

  /**
   * Updates siren pitch sweep and spatial attenuation from the nearest live police unit.
   */
  public update(
    dt: number,
    active: boolean,
    nearestDistM: number,
    closingSpeedMs = 0,
    escalationLevel: 1 | 2 | 3 | 4 = 1
  ): void {
    if (this.disposed || !this.started) return;
    const now = this.ctx.currentTime;

    if (!active || nearestDistM > 220) {
      this.outputGain.gain.setTargetAtTime(0, now, 0.14);
      return;
    }

    const safeDt = Math.min(0.05, Math.max(0.001, dt));
    this.yelpTimer += safeDt;

    // Alternate smoothly between classic wail and urgent tactical yelp at higher heat
    const useYelp = escalationLevel >= 3 && Math.floor(this.yelpTimer / 6.5) % 2 === 1;
    const cycleHz = useYelp ? 1.85 : 0.42;
    this.phase = (this.phase + safeDt * cycleHz) % 1;

    const sweep = 0.5 - 0.5 * Math.cos(this.phase * Math.PI * 2);
    const doppler = Math.max(0.92, Math.min(1.08, 1 + closingSpeedMs / 340));
    const baseFreq = (640 + sweep * 680) * doppler; // 640..1360 Hz well below 2 kHz

    this.primaryOsc.frequency.setTargetAtTime(baseFreq, now, 0.025);
    this.harmonyOsc.frequency.setTargetAtTime(Math.min(1880, baseFreq * 1.33), now, 0.025);

    const distAtten = 1 / (1 + Math.pow(Math.max(0, nearestDistM) / 38, 1.55));
    const targetGain = Math.min(0.16, 0.025 + distAtten * 0.135);
    this.outputGain.gain.setTargetAtTime(targetGain, now, 0.06);
  }

  public silence(): void {
    if (this.disposed || !this.started) return;
    this.outputGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.06);
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.started) {
      try {
        this.primaryOsc.stop();
        this.harmonyOsc.stop();
      } catch {
        // Ignore already stopped oscillators
      }
    }
    try {
      this.lowpass.disconnect();
      this.outputGain.disconnect();
    } catch {
      // Safe disconnect
    }
  }
}
