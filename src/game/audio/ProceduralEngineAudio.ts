import type { AudioBus } from './AudioBus';
import { createSoftClipCurve } from './AudioNoise';
import {
  deriveEngineAudioFrame,
  type EngineAudioState,
  type EngineAudioTelemetry,
} from './AudioTelemetry';
import {
  PLAYER_EXOTIC_PROFILE,
  type EngineSoundProfile,
} from './EngineAudioProfiles';

export type EngineLayerName = 'core' | 'exhaust' | 'intake' | 'mechanical';

/**
 * Reusable, zero-allocation procedural internal combustion engine synthesizer.
 *
 * Whistle-hardened Phase 08 design:
 * - A. Engine Core: harmonic oscillator bank with soft-clip saturation, smooth non-resonant lowpass,
 *      and gentle upper-harmonic taper at high RPM (zero ringing/aliasing whistle).
 * - B. Exhaust: pink noise with broad resonant formant, low-RPM firing pulsation that crossfades out
 *      above mid-RPM to eliminate audio-rate AM metallic sidebands, plus pop/crackle envelope.
 * - C. Intake: broad bandpass airbox rush capped below whistle frequencies with soft lowpass tail.
 * - D. Mechanical: low-frequency chassis vibration, lowpass-filtered sine drivetrain hum (<= 480 Hz,
 *      replacing the old piercing triangle whine), and soft shift selector clunk.
 *
 * Zero audio nodes are created during frame updates — only smooth AudioParam automation.
 */
export class ProceduralEngineAudio {
  public readonly profile: EngineSoundProfile;
  private readonly bus: AudioBus;
  private readonly ctx: AudioContext;

  // Output routing & per-layer gain buses
  private readonly voiceGain: GainNode;
  private readonly coreGainNode: GainNode;
  private readonly exhaustGainNode: GainNode;
  private readonly intakeGainNode: GainNode;
  private readonly mechanicalGainNode: GainNode;

  // Layer A: Engine Core harmonic bank + organic FM wobble + soft saturation
  private readonly subOsc: OscillatorNode;
  private readonly primaryOsc: OscillatorNode;
  private readonly harm2Osc: OscillatorNode;
  private readonly harm3Osc: OscillatorNode;
  private readonly subLevel: GainNode;
  private readonly primaryLevel: GainNode;
  private readonly harm2Level: GainNode;
  private readonly harm3Level: GainNode;
  private readonly modOsc: OscillatorNode;
  private readonly modGain: GainNode;
  private readonly coreFilter: BiquadFilterNode;
  private readonly coreShaper: WaveShaperNode;
  private readonly coreDynamicGain: GainNode;

  // Layer B: Exhaust pink-noise resonance + low-RPM pulsation + persistent pop envelope
  private readonly exhaustSource: AudioBufferSourceNode;
  private readonly exhaustLowpass: BiquadFilterNode;
  private readonly exhaustBand: BiquadFilterNode;
  private readonly exhaustPulseOsc: OscillatorNode;
  private readonly exhaustPulseAmp: GainNode;
  private readonly exhaustBaseAmp: GainNode;
  private readonly exhaustDynamicGain: GainNode;
  private readonly popGain: GainNode;
  private readonly popFilter: BiquadFilterNode;

  // Layer C: Intake airbox broad white-noise sweep + soft lowpass ceiling
  private readonly intakeSource: AudioBufferSourceNode;
  private readonly intakeBand: BiquadFilterNode;
  private readonly intakeLowpass: BiquadFilterNode;
  private readonly intakeDynamicGain: GainNode;

  // Layer D: Mechanical vibration + warm filtered drivetrain hum + shift clunk + starter motor
  private readonly mechVibOsc: OscillatorNode;
  private readonly mechVibGain: GainNode;
  private readonly transHumOsc: OscillatorNode;
  private readonly transHumFilter: BiquadFilterNode;
  private readonly transHumGain: GainNode;
  private readonly clunkOsc: OscillatorNode;
  private readonly clunkGain: GainNode;

  // Starter crank tone (short pulse gated by envelope, zero node creation)
  private readonly starterOsc: OscillatorNode;
  private readonly starterGain: GainNode;

  // Layer user trims (0..1.5)
  private readonly layerTrims: Record<EngineLayerName, number>;

  // Engine state tracking
  private lifecycle: 'off' | 'starting' | 'running' | 'shutting_down' = 'off';
  private lifecycleTimer = 0;
  private shiftTimer = 0;
  private lastGear = 1;
  private prevThrottle = 0;
  private lastShiftPopTimer = 0;
  private currentState: EngineAudioState = 'off';
  private startedNodes = false;
  private disposed = false;

  constructor(
    bus: AudioBus,
    profile: EngineSoundProfile = PLAYER_EXOTIC_PROFILE,
    destination?: AudioNode
  ) {
    this.bus = bus;
    this.ctx = bus.ctx;
    this.profile = profile;
    this.layerTrims = { ...profile.layerGains };

    // Master per-vehicle voice bus
    this.voiceGain = this.ctx.createGain();
    this.voiceGain.gain.value = 0.0;
    this.voiceGain.connect(destination ?? this.bus.engineBus);

    // Individual layer mix buses
    this.coreGainNode = this.ctx.createGain();
    this.coreGainNode.gain.value = this.layerTrims.core;
    this.coreGainNode.connect(this.voiceGain);

    this.exhaustGainNode = this.ctx.createGain();
    this.exhaustGainNode.gain.value = this.layerTrims.exhaust;
    this.exhaustGainNode.connect(this.voiceGain);

    this.intakeGainNode = this.ctx.createGain();
    this.intakeGainNode.gain.value = this.layerTrims.intake;
    this.intakeGainNode.connect(this.voiceGain);

    this.mechanicalGainNode = this.ctx.createGain();
    this.mechanicalGainNode.gain.value = this.layerTrims.mechanical;
    this.mechanicalGainNode.connect(this.voiceGain);

    const idleFreq = (profile.idleRpm / 60) * (profile.cylinders * 0.5);

    // --- A. Engine Core Harmonic Oscillator Bank ---
    this.subOsc = this.ctx.createOscillator();
    this.subOsc.type = 'triangle';
    this.subOsc.frequency.value = idleFreq * profile.subRatio;

    this.primaryOsc = this.ctx.createOscillator();
    this.primaryOsc.type = 'sawtooth';
    this.primaryOsc.frequency.value = idleFreq;

    this.harm2Osc = this.ctx.createOscillator();
    this.harm2Osc.type = 'triangle';
    this.harm2Osc.frequency.value = idleFreq * profile.harmonic2Ratio;

    this.harm3Osc = this.ctx.createOscillator();
    this.harm3Osc.type = 'sine';
    this.harm3Osc.frequency.value = idleFreq * profile.harmonic3Ratio;

    this.subLevel = this.ctx.createGain();
    this.subLevel.gain.value = profile.subGain;
    this.primaryLevel = this.ctx.createGain();
    this.primaryLevel.gain.value = profile.primaryGain;
    this.harm2Level = this.ctx.createGain();
    this.harm2Level.gain.value = profile.harmonic2Gain;
    this.harm3Level = this.ctx.createGain();
    this.harm3Level.gain.value = profile.harmonic3Gain;

    // Subtle organic combustion wobble (FM) so core never sounds like a sterile synth tone
    this.modOsc = this.ctx.createOscillator();
    this.modOsc.type = 'sine';
    this.modOsc.frequency.value = Math.max(4.5, idleFreq * 0.22);
    this.modGain = this.ctx.createGain();
    this.modGain.gain.value = 1.4;
    this.modOsc.connect(this.modGain);
    this.modGain.connect(this.primaryOsc.frequency);
    this.modGain.connect(this.harm2Osc.frequency);

    this.coreShaper = this.ctx.createWaveShaper();
    this.coreShaper.curve = createSoftClipCurve(profile.saturationDrive);
    this.coreShaper.oversample = 'none'; // mobile-friendly zero oversampling cost

    this.coreFilter = this.ctx.createBiquadFilter();
    this.coreFilter.type = 'lowpass';
    this.coreFilter.frequency.value = profile.coreFilterBaseHz;
    this.coreFilter.Q.value = profile.coreFilterQ; // smooth non-resonant Q (no whistle)

    this.coreDynamicGain = this.ctx.createGain();
    this.coreDynamicGain.gain.value = 0.28;

    this.subOsc.connect(this.subLevel);
    this.primaryOsc.connect(this.primaryLevel);
    this.harm2Osc.connect(this.harm2Level);
    this.harm3Osc.connect(this.harm3Level);

    this.subLevel.connect(this.coreShaper);
    this.primaryLevel.connect(this.coreShaper);
    this.harm2Level.connect(this.coreShaper);
    this.harm3Level.connect(this.coreShaper);

    this.coreShaper.connect(this.coreFilter);
    this.coreFilter.connect(this.coreDynamicGain);
    this.coreDynamicGain.connect(this.coreGainNode);

    // --- B. Exhaust Layer (pink noise + broad body resonance + low-RPM pulsation + pop envelope) ---
    this.exhaustSource = this.ctx.createBufferSource();
    this.exhaustSource.buffer = this.bus.pinkNoiseBuffer;
    this.exhaustSource.loop = true;

    this.exhaustLowpass = this.ctx.createBiquadFilter();
    this.exhaustLowpass.type = 'lowpass';
    this.exhaustLowpass.frequency.value = profile.exhaustLowpassHz;
    this.exhaustLowpass.Q.value = 0.65;

    this.exhaustBand = this.ctx.createBiquadFilter();
    this.exhaustBand.type = 'bandpass';
    this.exhaustBand.frequency.value = profile.exhaustBandBaseHz;
    this.exhaustBand.Q.value = profile.exhaustBandQ;

    // Pulsating exhaust amplitude carrier (fades cleanly out at mid-high RPM to avoid sidebands)
    this.exhaustPulseOsc = this.ctx.createOscillator();
    this.exhaustPulseOsc.type = 'sine';
    this.exhaustPulseOsc.frequency.value = idleFreq;
    this.exhaustPulseAmp = this.ctx.createGain();
    this.exhaustPulseAmp.gain.value = 0.28;

    this.exhaustBaseAmp = this.ctx.createGain();
    this.exhaustBaseAmp.gain.value = 0.72;
    this.exhaustPulseOsc.connect(this.exhaustPulseAmp);
    this.exhaustPulseAmp.connect(this.exhaustBaseAmp.gain);

    this.exhaustDynamicGain = this.ctx.createGain();
    this.exhaustDynamicGain.gain.value = 0.25;

    this.exhaustSource.connect(this.exhaustLowpass);
    this.exhaustLowpass.connect(this.exhaustBand);
    this.exhaustLowpass.connect(this.exhaustBaseAmp);
    this.exhaustBand.connect(this.exhaustBaseAmp);
    this.exhaustBaseAmp.connect(this.exhaustDynamicGain);
    this.exhaustDynamicGain.connect(this.exhaustGainNode);

    // Persistent exhaust bark/crackle tap (reuses same pink-noise source)
    this.popFilter = this.ctx.createBiquadFilter();
    this.popFilter.type = 'bandpass';
    this.popFilter.frequency.value = profile.shiftPopFreqHz;
    this.popFilter.Q.value = 1.1;
    this.popGain = this.ctx.createGain();
    this.popGain.gain.value = 0.0;
    this.exhaustSource.connect(this.popFilter);
    this.popFilter.connect(this.popGain);
    this.popGain.connect(this.exhaustGainNode);

    // --- C. Intake Layer (broad airbox breathing sweep + soft lowpass tail) ---
    this.intakeSource = this.ctx.createBufferSource();
    this.intakeSource.buffer = this.bus.whiteNoiseBuffer;
    this.intakeSource.loop = true;

    this.intakeBand = this.ctx.createBiquadFilter();
    this.intakeBand.type = 'bandpass';
    this.intakeBand.frequency.value = profile.intakeBandBaseHz;
    this.intakeBand.Q.value = profile.intakeBandQ;

    this.intakeLowpass = this.ctx.createBiquadFilter();
    this.intakeLowpass.type = 'lowpass';
    this.intakeLowpass.frequency.value = 2100;
    this.intakeLowpass.Q.value = 0.58;

    this.intakeDynamicGain = this.ctx.createGain();
    this.intakeDynamicGain.gain.value = 0.0;

    this.intakeSource.connect(this.intakeBand);
    this.intakeBand.connect(this.intakeLowpass);
    this.intakeLowpass.connect(this.intakeDynamicGain);
    this.intakeDynamicGain.connect(this.intakeGainNode);

    // --- D. Mechanical Layer (chassis rumble + warm filtered drivetrain hum + shift clunk + starter) ---
    this.mechVibOsc = this.ctx.createOscillator();
    this.mechVibOsc.type = 'sine';
    this.mechVibOsc.frequency.value = Math.max(22, idleFreq * 0.5);
    this.mechVibGain = this.ctx.createGain();
    this.mechVibGain.gain.value = 0.25;
    this.mechVibOsc.connect(this.mechVibGain);
    this.mechVibGain.connect(this.mechanicalGainNode);

    // Warm sine drivetrain hum capped <= 480 Hz and lowpass-filtered (eliminates shrill whistle!)
    this.transHumOsc = this.ctx.createOscillator();
    this.transHumOsc.type = 'sine';
    this.transHumOsc.frequency.value = 140;
    this.transHumFilter = this.ctx.createBiquadFilter();
    this.transHumFilter.type = 'lowpass';
    this.transHumFilter.frequency.value = 600;
    this.transHumFilter.Q.value = 0.6;
    this.transHumGain = this.ctx.createGain();
    this.transHumGain.gain.value = 0.0;
    this.transHumOsc.connect(this.transHumFilter);
    this.transHumFilter.connect(this.transHumGain);
    this.transHumGain.connect(this.mechanicalGainNode);

    this.clunkOsc = this.ctx.createOscillator();
    this.clunkOsc.type = 'triangle';
    this.clunkOsc.frequency.value = 95;
    this.clunkGain = this.ctx.createGain();
    this.clunkGain.gain.value = 0.0;
    this.clunkOsc.connect(this.clunkGain);
    this.clunkGain.connect(this.mechanicalGainNode);

    this.starterOsc = this.ctx.createOscillator();
    this.starterOsc.type = 'sawtooth';
    this.starterOsc.frequency.value = 18;
    this.starterGain = this.ctx.createGain();
    this.starterGain.gain.value = 0.0;
    this.starterOsc.connect(this.starterGain);
    this.starterGain.connect(this.mechanicalGainNode);
  }

  private ensureNodesStarted(): void {
    if (this.startedNodes || this.disposed) return;
    this.startedNodes = true;
    const now = this.ctx.currentTime;
    this.subOsc.start(now);
    this.primaryOsc.start(now);
    this.harm2Osc.start(now);
    this.harm3Osc.start(now);
    this.modOsc.start(now);
    this.exhaustSource.start(now);
    this.exhaustPulseOsc.start(now);
    this.intakeSource.start(now);
    this.mechVibOsc.start(now);
    this.transHumOsc.start(now);
    this.clunkOsc.start(now);
    this.starterOsc.start(now);
  }

  public getState(): EngineAudioState {
    return this.currentState;
  }

  public setLayerGain(layer: EngineLayerName, value: number): void {
    const clamped = Math.max(0, Math.min(1.5, value));
    this.layerTrims[layer] = clamped;
    if (this.disposed) return;
    const now = this.ctx.currentTime;
    const node =
      layer === 'core'
        ? this.coreGainNode
        : layer === 'exhaust'
        ? this.exhaustGainNode
        : layer === 'intake'
        ? this.intakeGainNode
        : this.mechanicalGainNode;
    node.gain.setTargetAtTime(clamped, now, 0.04);
  }

  public start(): void {
    if (this.disposed) return;
    this.ensureNodesStarted();
    if (this.lifecycle === 'running' || this.lifecycle === 'starting') return;

    const now = this.ctx.currentTime;
    this.lifecycle = 'starting';
    this.lifecycleTimer = 0.68;
    this.currentState = 'starting';

    this.voiceGain.gain.cancelScheduledValues(now);
    this.voiceGain.gain.setValueAtTime(Math.max(0.0001, this.voiceGain.gain.value), now);
    this.voiceGain.gain.linearRampToValueAtTime(this.profile.outputGain * 0.86, now + 0.24);
    this.voiceGain.gain.linearRampToValueAtTime(this.profile.outputGain, now + 0.52);

    this.starterOsc.frequency.cancelScheduledValues(now);
    this.starterOsc.frequency.setValueAtTime(16, now);
    this.starterOsc.frequency.linearRampToValueAtTime(28, now + 0.20);
    this.starterGain.gain.cancelScheduledValues(now);
    this.starterGain.gain.setValueAtTime(0.0, now);
    this.starterGain.gain.linearRampToValueAtTime(0.24, now + 0.03);
    this.starterGain.gain.linearRampToValueAtTime(0.0, now + 0.22);

    this.triggerExhaustPop(now + 0.20, 0.44, this.profile.shiftPopFreqHz * 0.88, 0.14);
  }

  public shutdown(): void {
    if (this.disposed || this.lifecycle === 'off' || this.lifecycle === 'shutting_down') return;
    const now = this.ctx.currentTime;
    this.lifecycle = 'shutting_down';
    this.lifecycleTimer = 0.62;
    this.currentState = 'shutting_down';

    const idleFreq = (this.profile.idleRpm / 60) * (this.profile.cylinders * 0.5);
    this.setOscFrequencies(idleFreq * 0.42, now, 0.22);
    this.voiceGain.gain.cancelScheduledValues(now);
    this.voiceGain.gain.setTargetAtTime(0.0, now, 0.14);
    this.intakeDynamicGain.gain.setTargetAtTime(0.0, now, 0.05);
  }

  public update(dt: number, telemetry: EngineAudioTelemetry): void {
    if (this.disposed || !this.startedNodes) return;
    const safeDt = Math.min(0.1, Math.max(0.001, dt));
    const now = this.ctx.currentTime;

    if (telemetry.isOverturned && (this.lifecycle === 'running' || this.lifecycle === 'starting')) {
      this.shutdown();
    }

    if (this.lifecycle === 'starting') {
      this.lifecycleTimer -= safeDt;
      if (this.lifecycleTimer <= 0) {
        this.lifecycle = 'running';
      }
    } else if (this.lifecycle === 'shutting_down') {
      this.lifecycleTimer -= safeDt;
      if (this.lifecycleTimer <= 0) {
        this.lifecycle = 'off';
        this.currentState = 'off';
        this.voiceGain.gain.setTargetAtTime(0.0, now, 0.02);
      }
      return;
    } else if (this.lifecycle === 'off') {
      return;
    }

    if (telemetry.gear !== this.lastGear && !telemetry.isOverturned) {
      const wasForward = this.lastGear >= 1;
      const isForward = telemetry.gear >= 1;
      if (wasForward && isForward && this.lifecycle === 'running') {
        const direction = telemetry.gear > this.lastGear ? 'up' : 'down';
        this.triggerShift(direction, telemetry.throttle, now);
      }
      this.lastGear = telemetry.gear;
    }

    if (telemetry.shiftPopTimer > this.lastShiftPopTimer + 0.05 && this.lifecycle === 'running') {
      this.triggerExhaustPop(now, this.profile.shiftPopGain, this.profile.shiftPopFreqHz * 1.1, 0.13);
    }
    this.lastShiftPopTimer = telemetry.shiftPopTimer;

    this.shiftTimer = Math.max(0, this.shiftTimer - safeDt);
    const shiftActive = this.shiftTimer > 0;

    const derived = deriveEngineAudioFrame(
      telemetry,
      this.profile,
      this.prevThrottle,
      shiftActive,
      this.lifecycle
    );
    this.prevThrottle = telemetry.reversing
      ? Math.max(telemetry.throttle, telemetry.brake * 0.88)
      : telemetry.throttle;
    this.currentState = derived.state;

    let effectiveFundamental = derived.fundamentalHz;
    if (this.lifecycle === 'starting') {
      const prog = 1 - Math.max(0, this.lifecycleTimer / 0.68);
      const flare = prog > 0.24 ? Math.sin(((prog - 0.24) / 0.76) * Math.PI) : 0;
      effectiveFundamental *= prog < 0.24 ? 0.55 + prog * 1.4 : 1.0 + flare * 0.85;
    }

    const shiftDip = shiftActive
      ? (1 - this.profile.shiftCutDepth) +
        this.profile.shiftCutDepth * (1 - this.shiftTimer / Math.max(0.05, this.profile.shiftDurationSec))
      : 1.0;

    this.setOscFrequencies(effectiveFundamental, now, 0.032);
    this.harm3Level.gain.setTargetAtTime(
      this.profile.harmonic3Gain * derived.harm3DynamicScale,
      now,
      0.045
    );

    this.modOsc.frequency.setTargetAtTime(derived.modFreqHz, now, 0.05);
    this.modGain.gain.setTargetAtTime(derived.modDepthHz, now, 0.05);

    this.coreFilter.frequency.setTargetAtTime(
      derived.coreFilterHz * (shiftActive ? 0.74 : 1.0),
      now,
      0.04
    );
    this.coreDynamicGain.gain.setTargetAtTime(derived.coreGain * shiftDip, now, 0.035);

    // Exhaust layer updates
    this.exhaustPulseOsc.frequency.setTargetAtTime(effectiveFundamental, now, 0.035);
    this.exhaustPulseAmp.gain.setTargetAtTime(derived.exhaustPulseDepth, now, 0.05);
    this.exhaustBand.frequency.setTargetAtTime(derived.exhaustBandHz, now, 0.045);
    this.exhaustLowpass.frequency.setTargetAtTime(derived.exhaustLowpassHz, now, 0.045);
    this.exhaustDynamicGain.gain.setTargetAtTime(
      derived.exhaustGain * (shiftActive ? 0.64 : 1.0),
      now,
      0.04
    );

    if (derived.overrunPopTrigger) {
      this.triggerExhaustPop(now, 0.30, 240 + derived.rpmNorm * 180, 0.11);
    }

    // Intake airbox sweep
    this.intakeBand.frequency.setTargetAtTime(derived.intakeBandHz, now, 0.04);
    this.intakeDynamicGain.gain.setTargetAtTime(derived.intakeGain * shiftDip, now, 0.04);

    // Mechanical vibration & warm filtered drivetrain hum
    this.mechVibOsc.frequency.setTargetAtTime(derived.mechVibHz, now, 0.045);
    this.mechVibGain.gain.setTargetAtTime(derived.mechVibGain, now, 0.05);
    this.transHumOsc.frequency.setTargetAtTime(derived.transWhineHz, now, 0.05);
    this.transHumGain.gain.setTargetAtTime(derived.transWhineGain, now, 0.06);

    // Gentle speed-linked perceived loudness trim without clipping
    if (this.lifecycle === 'running') {
      this.voiceGain.gain.setTargetAtTime(
        this.profile.outputGain * derived.speedLoudnessScale,
        now,
        0.08
      );
    }
  }

  private setOscFrequencies(fundamentalHz: number, now: number, tc: number): void {
    this.subOsc.frequency.setTargetAtTime(fundamentalHz * this.profile.subRatio, now, tc);
    this.primaryOsc.frequency.setTargetAtTime(fundamentalHz, now, tc);
    this.harm2Osc.frequency.setTargetAtTime(fundamentalHz * this.profile.harmonic2Ratio, now, tc);
    this.harm3Osc.frequency.setTargetAtTime(fundamentalHz * this.profile.harmonic3Ratio, now, tc);
  }

  private triggerShift(direction: 'up' | 'down', throttle: number, now: number): void {
    this.shiftTimer = direction === 'up' ? this.profile.shiftDurationSec : this.profile.shiftDurationSec * 0.85;

    this.clunkOsc.frequency.cancelScheduledValues(now);
    this.clunkOsc.frequency.setValueAtTime(direction === 'up' ? 112 : 86, now);
    this.clunkOsc.frequency.exponentialRampToValueAtTime(46, now + 0.075);
    this.clunkGain.gain.cancelScheduledValues(now);
    this.clunkGain.gain.setValueAtTime(0.0, now);
    this.clunkGain.gain.linearRampToValueAtTime(0.22, now + 0.008);
    this.clunkGain.gain.exponentialRampToValueAtTime(0.0005, now + 0.085);

    if (direction === 'up' && throttle > 0.35 && this.profile.shiftPopGain > 0.05) {
      this.triggerExhaustPop(now + 0.015, this.profile.shiftPopGain, this.profile.shiftPopFreqHz, 0.12);
    }
  }

  private triggerExhaustPop(startTime: number, peak: number, freqHz: number, durSec: number): void {
    this.popFilter.frequency.setTargetAtTime(Math.min(580, freqHz), startTime, 0.01);
    this.popGain.gain.cancelScheduledValues(startTime);
    this.popGain.gain.setValueAtTime(0.0, startTime);
    this.popGain.gain.linearRampToValueAtTime(peak, startTime + 0.012);
    this.popGain.gain.exponentialRampToValueAtTime(0.0005, startTime + durSec);
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;

    const now = this.ctx.currentTime;
    try {
      this.voiceGain.gain.cancelScheduledValues(now);
      this.voiceGain.gain.setValueAtTime(0, now);
    } catch {
      // Context already closed
    }

    const stoppables: Array<OscillatorNode | AudioBufferSourceNode> = [
      this.subOsc,
      this.primaryOsc,
      this.harm2Osc,
      this.harm3Osc,
      this.modOsc,
      this.exhaustSource,
      this.exhaustPulseOsc,
      this.intakeSource,
      this.mechVibOsc,
      this.transHumOsc,
      this.clunkOsc,
      this.starterOsc,
    ];
    if (this.startedNodes) {
      stoppables.forEach((n) => {
        try {
          n.stop();
        } catch {
          // Already stopped
        }
      });
    }
    try {
      this.voiceGain.disconnect();
    } catch {
      // Already disconnected
    }
  }
}
