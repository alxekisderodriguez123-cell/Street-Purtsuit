const baseUrl =
  typeof import.meta !== 'undefined' && import.meta.env?.BASE_URL
    ? import.meta.env.BASE_URL
    : './';
const normalizedBase = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;

export const RACE_MUSIC_URL = `${normalizedBase}assets/aistudio/Pista_Callejera_8727f985.mp3`;

export interface MusicAudioElementLike {
  src: string;
  loop: boolean;
  preload: string;
  volume: number;
  currentTime: number;
  paused: boolean;
  play: () => Promise<void>;
  pause: () => void;
  load?: () => void;
}

export type RaceMusicPlaybackState =
  | 'idle'
  | 'fading_in'
  | 'playing'
  | 'fading_out'
  | 'paused';

const FADE_IN_MS = 550;
const FADE_OUT_MS = 300;
const MUTE_FADE_MS = 180;

/**
 * Dedicated race-only music controller for the user's supplied ACE Music instrumental.
 * - Single cached HTMLAudioElement (preload='metadata', loop=true)
 * - Plays ONLY during active races ('race'), never on menu, garage, or environment
 * - Starts only after explicit user interaction unlocks playback
 * - Smooth fade-in on race start & fade-out on exit/mute without blocking main thread
 * - Pauses cleanly on document.hidden and resumes on visible if still in race
 */
export class RaceMusicPlayer {
  private readonly createAudio: () => MusicAudioElementLike | null;
  private audio: MusicAudioElementLike | null = null;
  private raceActive = false;
  private visibilityPaused = false;
  private masterMuted = false;
  private musicVolume = 0.65;
  private unlocked = false;
  private currentGain = 0;
  private state: RaceMusicPlaybackState = 'idle';
  private fadeRafId = 0;
  private fadeStartTs = 0;
  private fadeFrom = 0;
  private fadeTo = 0;
  private fadeDurationMs = FADE_IN_MS;
  private resetOnFadeEnd = false;
  private disposed = false;

  constructor(audioFactory?: () => MusicAudioElementLike | null) {
    this.createAudio =
      audioFactory ??
      (() => {
        if (typeof Audio === 'undefined') return null;
        return new Audio() as unknown as MusicAudioElementLike;
      });
  }

  public preload(): void {
    this.ensureAudioElement();
  }

  private ensureAudioElement(): MusicAudioElementLike | null {
    if (this.disposed) return null;
    if (this.audio) return this.audio;
    const el = this.createAudio();
    if (!el) return null;
    el.preload = 'metadata';
    el.loop = true;
    el.volume = 0;
    el.src = RACE_MUSIC_URL;
    this.audio = el;
    return el;
  }

  public getState(): RaceMusicPlaybackState {
    return this.state;
  }

  public getMusicVolume(): number {
    return this.musicVolume;
  }

  public isPlaying(): boolean {
    return (
      !this.disposed &&
      this.raceActive &&
      !this.visibilityPaused &&
      !this.masterMuted &&
      this.unlocked &&
      (this.state === 'playing' || this.state === 'fading_in')
    );
  }

  public setMusicVolume(volume: number): void {
    const clamped = Math.max(0, Math.min(1, volume));
    this.musicVolume = clamped;
    if (this.disposed || !this.audio) return;
    if (this.state === 'playing' && !this.masterMuted && !this.visibilityPaused) {
      this.currentGain = clamped;
      this.audio.volume = clamped;
    } else if (this.state === 'fading_in' && !this.masterMuted && !this.visibilityPaused) {
      this.fadeTo = clamped;
    }
  }

  public setMasterMuted(muted: boolean): void {
    if (this.masterMuted === muted) return;
    this.masterMuted = muted;
    if (this.disposed) return;

    if (muted) {
      if (this.audio && !this.audio.paused) {
        this.startFade(0, MUTE_FADE_MS, false, true);
      } else {
        this.cancelFade();
        this.currentGain = 0;
        if (this.audio) this.audio.volume = 0;
      }
      return;
    }

    if (this.raceActive && this.unlocked && !this.visibilityPaused) {
      this.ensurePlayingWithFadeIn();
    }
  }

  public setVisibilityPaused(paused: boolean): void {
    if (this.visibilityPaused === paused) return;
    this.visibilityPaused = paused;
    if (this.disposed) return;

    if (paused) {
      this.cancelFade();
      this.currentGain = 0;
      if (this.audio) {
        this.audio.volume = 0;
        try {
          this.audio.pause();
        } catch {
          // Ignore media pause error
        }
      }
      if (this.raceActive) {
        this.state = 'paused';
      }
      return;
    }

    if (this.raceActive && this.unlocked && !this.masterMuted) {
      this.ensurePlayingWithFadeIn();
    }
  }

  public unlockFromGesture(): void {
    if (this.disposed) return;
    this.unlocked = true;
    this.preload();
    if (this.raceActive && !this.visibilityPaused && !this.masterMuted) {
      this.ensurePlayingWithFadeIn();
    }
  }

  /**
   * Transitions music playback cleanly when entering or leaving `'race'`.
   * Idempotent for repeated calls with the same boolean so HUD/countdown updates never restart music.
   */
  public setRaceActive(active: boolean): void {
    if (this.disposed || this.raceActive === active) return;
    this.raceActive = active;

    if (active) {
      this.resetOnFadeEnd = false;
      if (this.unlocked && !this.visibilityPaused && !this.masterMuted) {
        this.ensurePlayingWithFadeIn();
      }
    } else {
      if (this.audio && !this.audio.paused) {
        this.startFade(0, FADE_OUT_MS, true, false);
      } else {
        this.cancelFade();
        this.currentGain = 0;
        this.state = 'idle';
        if (this.audio) {
          this.audio.volume = 0;
          try {
            this.audio.currentTime = 0;
          } catch {
            // Safe reset if metadata not loaded
          }
        }
      }
    }
  }

  private ensurePlayingWithFadeIn(): void {
    if (this.disposed || !this.raceActive || this.visibilityPaused || this.masterMuted || !this.unlocked) {
      return;
    }
    if (this.state === 'playing' || this.state === 'fading_in') {
      return;
    }
    const audio = this.ensureAudioElement();
    if (!audio) return;

    this.cancelFade();
    audio.volume = this.currentGain;
    try {
      const p = audio.play();
      if (p && typeof p.catch === 'function') {
        p.catch(() => {
          // Autoplay blocked until next valid gesture
          if (!this.disposed && this.state === 'fading_in') {
            this.state = 'idle';
            this.cancelFade();
          }
        });
      }
    } catch {
      this.state = 'idle';
      return;
    }
    this.startFade(this.musicVolume, FADE_IN_MS, false, false);
  }

  private cancelFade(): void {
    if (this.fadeRafId !== 0 && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(this.fadeRafId);
      this.fadeRafId = 0;
    }
  }

  private startFade(
    targetGain: number,
    durationMs: number,
    resetTime: boolean,
    pauseAsMuted: boolean
  ): void {
    this.cancelFade();
    const audio = this.audio;
    if (!audio) return;

    this.fadeFrom = this.currentGain;
    this.fadeTo = targetGain;
    this.fadeDurationMs = Math.max(16, durationMs);
    this.resetOnFadeEnd = resetTime;
    this.state = targetGain > this.fadeFrom ? 'fading_in' : 'fading_out';

    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    this.fadeStartTs = now;

    if (typeof requestAnimationFrame !== 'function') {
      this.applyFadeComplete(targetGain, resetTime, pauseAsMuted);
      return;
    }

    const step = (ts: number) => {
      if (this.disposed || !this.audio) {
        this.fadeRafId = 0;
        return;
      }
      const elapsed = Math.max(0, ts - this.fadeStartTs);
      const t = Math.min(1, elapsed / this.fadeDurationMs);
      const nextVol = this.fadeFrom + (this.fadeTo - this.fadeFrom) * t;
      this.currentGain = Math.max(0, Math.min(1, nextVol));
      this.audio.volume = this.currentGain;

      if (t < 1) {
        this.fadeRafId = requestAnimationFrame(step);
      } else {
        this.fadeRafId = 0;
        this.applyFadeComplete(this.fadeTo, this.resetOnFadeEnd, pauseAsMuted);
      }
    };

    this.fadeRafId = requestAnimationFrame(step);
  }

  private applyFadeComplete(
    finalGain: number,
    resetTime: boolean,
    pauseAsMuted: boolean
  ): void {
    this.currentGain = Math.max(0, Math.min(1, finalGain));
    if (this.audio) {
      this.audio.volume = this.currentGain;
    }

    if (finalGain <= 0.001) {
      if (this.audio) {
        try {
          this.audio.pause();
          if (resetTime) {
            this.audio.currentTime = 0;
          }
        } catch {
          // Safe pause
        }
      }
      this.state = pauseAsMuted && this.raceActive ? 'paused' : 'idle';
    } else {
      this.state = 'playing';
    }
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.cancelFade();
    this.raceActive = false;
    this.state = 'idle';
    if (this.audio) {
      try {
        this.audio.pause();
        this.audio.src = '';
      } catch {
        // Safe cleanup
      }
      this.audio = null;
    }
  }
}
