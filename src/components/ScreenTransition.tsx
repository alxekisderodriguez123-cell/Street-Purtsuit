import { useCallback, useEffect, useRef, useState } from 'react';

export type TransitionPhase = 'idle' | 'fading_out' | 'waiting_ready' | 'fading_in';

export interface ScreenTransitionRequest {
  onSwitch: () => void;
  isReady: () => boolean;
}

const FADE_OUT_MS = 190;
const FADE_IN_MS = 280;
const REDUCED_FADE_MS = 40;
const SAFETY_TIMEOUT_MS = 2600;

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

export function useScreenTransition() {
  const [phase, setPhase] = useState<TransitionPhase>('idle');
  const [fadeDurationMs, setFadeDurationMs] = useState(FADE_OUT_MS);
  const phaseRef = useRef<TransitionPhase>('idle');
  const timerRef = useRef<number>(0);
  const rafRef = useRef<number>(0);

  const clearPending = useCallback(() => {
    if (timerRef.current) {
      window.clearTimeout(timerRef.current);
      timerRef.current = 0;
    }
    if (rafRef.current) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = 0;
    }
  }, []);

  useEffect(() => clearPending, [clearPending]);

  const setBothPhase = useCallback((next: TransitionPhase) => {
    phaseRef.current = next;
    setPhase(next);
  }, []);

  const runTransition = useCallback(
    (req: ScreenTransitionRequest): boolean => {
      if (phaseRef.current !== 'idle') {
        return false;
      }

      const reduced = prefersReducedMotion();
      const outMs = reduced ? REDUCED_FADE_MS : FADE_OUT_MS;
      const inMs = reduced ? REDUCED_FADE_MS : FADE_IN_MS;

      clearPending();
      setFadeDurationMs(outMs);
      setBothPhase('fading_out');

      timerRef.current = window.setTimeout(() => {
        timerRef.current = 0;
        setBothPhase('waiting_ready');
        req.onSwitch();

        let minFramesRemaining = 2;
        let visibleElapsedMs = 0;
        let lastPollTs = performance.now();

        const pollReady = (now: number) => {
          if (phaseRef.current !== 'waiting_ready') return;
          const stepMs = Math.min(50, Math.max(0, now - lastPollTs));
          lastPollTs = now;

          if (typeof document === 'undefined' || !document.hidden) {
            visibleElapsedMs += stepMs;
            if (minFramesRemaining > 0) {
              minFramesRemaining -= 1;
            }
          }

          const ready = req.isReady();
          if ((ready && minFramesRemaining <= 0) || visibleElapsedMs >= SAFETY_TIMEOUT_MS) {
            setFadeDurationMs(inMs);
            setBothPhase('fading_in');
            timerRef.current = window.setTimeout(() => {
              timerRef.current = 0;
              setBothPhase('idle');
            }, inMs);
            return;
          }

          rafRef.current = window.requestAnimationFrame(pollReady);
        };

        rafRef.current = window.requestAnimationFrame(pollReady);
      }, outMs);

      return true;
    },
    [clearPending, setBothPhase]
  );

  return {
    phase,
    isTransitioning: phase !== 'idle',
    fadeDurationMs,
    runTransition,
  };
}

interface ScreenTransitionOverlayProps {
  phase: TransitionPhase;
  fadeDurationMs: number;
}

export function ScreenTransitionOverlay({
  phase,
  fadeDurationMs,
}: ScreenTransitionOverlayProps) {
  const active = phase !== 'idle';
  const blackOpaque = phase === 'fading_out' || phase === 'waiting_ready';

  return (
    <div
      aria-hidden={!active}
      className={`fixed inset-0 z-40 bg-black transition-opacity ease-out ${
        active ? 'pointer-events-auto touch-none' : 'pointer-events-none'
      }`}
      style={{
        opacity: blackOpaque ? 1 : 0,
        transitionDuration: `${fadeDurationMs}ms`,
      }}
    />
  );
}
