import {
  createLoopingPinkNoiseBuffer,
  createLoopingWhiteNoiseBuffer,
} from './AudioNoise';

export type MixBusName = 'engine' | 'wind' | 'tire' | 'impact' | 'mechanical';

/**
 * Shared master audio bus managing:
 * - AudioContext creation & Android/mobile browser autoplay unlocking
 * - Reusable looping white/pink noise buffers (zero per-frame allocations)
 * - Dedicated independent sub-buses: engine, wind, tire, impact, mechanical
 * - Smartphone-speaker-friendly tonal conditioning (tames 3 kHz resonance & ultrasonic fizz)
 * - Gentle DynamicsCompressorNode safety limiter (zero clipping, preserves dynamic range)
 */
export class AudioBus {
  public readonly ctx: AudioContext;
  public readonly engineBus: GainNode;
  public readonly windBus: GainNode;
  public readonly tireBus: GainNode;
  public readonly impactBus: GainNode;
  public readonly mechanicalBus: GainNode;
  /** Backward-compatible routing alias connected to mechanicalBus */
  public readonly effectsInput: GainNode;

  public readonly masterGain: GainNode;
  private readonly speakerShelf: BiquadFilterNode;
  private readonly ultrasonicLP: BiquadFilterNode;
  public readonly limiter: DynamicsCompressorNode;

  private _whiteNoiseBuffer: AudioBuffer | null = null;
  public readonly pinkNoiseBuffer: AudioBuffer;

  public get whiteNoiseBuffer(): AudioBuffer {
    if (!this._whiteNoiseBuffer) {
      this._whiteNoiseBuffer = createLoopingWhiteNoiseBuffer(this.ctx, 2.0);
    }
    return this._whiteNoiseBuffer;
  }

  private masterVolume = 0.78;
  private muted = false;
  private disposed = false;
  private desiredRunning = false;
  private resumeInFlight: Promise<void> | null = null;

  constructor() {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) {
      throw new Error('Web Audio API no disponible en este navegador.');
    }

    this.ctx = new AudioCtx({ latencyHint: 'interactive' });

    // Dedicated balanced sub-buses for coherent gain staging
    this.engineBus = this.ctx.createGain();
    this.engineBus.gain.value = 0.88;

    this.windBus = this.ctx.createGain();
    this.windBus.gain.value = 0.62;

    this.tireBus = this.ctx.createGain();
    this.tireBus.gain.value = 0.74;

    // Event-driven impacts remain independent of the speed loudness curve
    this.impactBus = this.ctx.createGain();
    this.impactBus.gain.value = 0.96;

    this.mechanicalBus = this.ctx.createGain();
    this.mechanicalBus.gain.value = 0.82;

    this.effectsInput = this.ctx.createGain();
    this.effectsInput.gain.value = 1.0;
    this.effectsInput.connect(this.mechanicalBus);

    // Master gain -> speaker-safe tonal conditioning -> limiter -> hardware destination
    this.masterGain = this.ctx.createGain();
    this.masterGain.gain.value = this.masterVolume;

    // Subtle high-shelf dip keeps 2.8-4.5 kHz phone-speaker resonance comfortable
    this.speakerShelf = this.ctx.createBiquadFilter();
    this.speakerShelf.type = 'highshelf';
    this.speakerShelf.frequency.value = 3000;
    this.speakerShelf.gain.value = -2.8;

    // Smooth non-resonant rolloff removes harsh aliasing / upper-band hiss
    this.ultrasonicLP = this.ctx.createBiquadFilter();
    this.ultrasonicLP.type = 'lowpass';
    this.ultrasonicLP.frequency.value = 5800;
    this.ultrasonicLP.Q.value = 0.55;

    this.limiter = this.ctx.createDynamicsCompressor();
    this.limiter.threshold.value = -8;
    this.limiter.knee.value = 10;
    this.limiter.ratio.value = 8;
    this.limiter.attack.value = 0.003;
    this.limiter.release.value = 0.14;

    this.engineBus.connect(this.masterGain);
    this.windBus.connect(this.masterGain);
    this.tireBus.connect(this.masterGain);
    this.impactBus.connect(this.masterGain);
    this.mechanicalBus.connect(this.masterGain);

    this.masterGain.connect(this.speakerShelf);
    this.speakerShelf.connect(this.ultrasonicLP);
    this.ultrasonicLP.connect(this.limiter);
    this.limiter.connect(this.ctx.destination);

    // Only synthesize pink noise buffer required by collision impacts
    this.pinkNoiseBuffer = createLoopingPinkNoiseBuffer(this.ctx, 2.5);

    this.ctx.onstatechange = () => {
      if (this.disposed) return;
      const st = this.ctx.state as string;
      if (this.desiredRunning && !this.muted && (st === 'suspended' || st === 'interrupted')) {
        void this.resume();
      }
    };
  }

  public get state(): AudioContextState {
    return this.ctx.state;
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public setBusGain(bus: MixBusName, value: number): void {
    if (this.disposed) return;
    const clamped = Math.max(0, Math.min(1.5, value));
    const node =
      bus === 'engine'
        ? this.engineBus
        : bus === 'wind'
        ? this.windBus
        : bus === 'tire'
        ? this.tireBus
        : bus === 'impact'
        ? this.impactBus
        : this.mechanicalBus;
    node.gain.setTargetAtTime(clamped, this.ctx.currentTime, 0.04);
  }

  public setMasterVolume(volume: number): void {
    this.masterVolume = Math.max(0, Math.min(1, volume));
    if (!this.muted && !this.disposed) {
      this.masterGain.gain.setTargetAtTime(this.masterVolume, this.ctx.currentTime, 0.03);
    }
  }

  public setSfxVolume(volume: number): void {
    this.setMasterVolume(volume);
  }

  public getSfxVolume(): number {
    return this.masterVolume;
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.disposed) return;
    const target = muted ? 0 : this.masterVolume;
    this.masterGain.gain.setTargetAtTime(target, this.ctx.currentTime, 0.025);
  }

  public async resume(): Promise<void> {
    if (this.disposed) return;
    this.desiredRunning = true;
    if (this.ctx.state === 'running') return;
    if (this.resumeInFlight) return this.resumeInFlight;
    this.resumeInFlight = (async () => {
      try {
        if (!this.disposed && this.desiredRunning && this.ctx.state !== 'running') {
          await this.ctx.resume();
        }
      } catch {
        // Ignore gesture-policy rejection; next user interaction retries cleanly
      } finally {
        this.resumeInFlight = null;
      }
    })();
    return this.resumeInFlight;
  }

  public async suspend(): Promise<void> {
    if (this.disposed) return;
    this.desiredRunning = false;
    if (this.ctx.state === 'running') {
      try {
        await this.ctx.suspend();
      } catch {
        // Ignore platform suspend error
      }
    }
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.desiredRunning = false;
    this.ctx.onstatechange = null;
    try {
      this.engineBus.disconnect();
      this.windBus.disconnect();
      this.tireBus.disconnect();
      this.impactBus.disconnect();
      this.mechanicalBus.disconnect();
      this.effectsInput.disconnect();
      this.masterGain.disconnect();
      this.speakerShelf.disconnect();
      this.ultrasonicLP.disconnect();
      this.limiter.disconnect();
      void this.ctx.close();
    } catch {
      // Safe close
    }
  }
}
