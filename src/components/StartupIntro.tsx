import { useCallback, useEffect, useRef, useState } from 'react';

interface StartupIntroProps {
  onComplete: () => void;
}

type IntroPhase = 'black_in' | 'brand_in' | 'brand_out' | 'curtain_out' | 'done';

export function StartupIntro({ onComplete }: StartupIntroProps) {
  const [phase, setPhase] = useState<IntroPhase>('black_in');
  const [skipVisible, setSkipVisible] = useState(false);
  const completedRef = useRef(false);
  const phaseRef = useRef<IntroPhase>('black_in');
  const onCompleteRef = useRef(onComplete);
  const timersRef = useRef<number[]>([]);

  onCompleteRef.current = onComplete;
  phaseRef.current = phase;

  const clearAllTimers = useCallback(() => {
    for (let i = 0; i < timersRef.current.length; i++) {
      window.clearTimeout(timersRef.current[i]);
    }
    timersRef.current.length = 0;
  }, []);

  const finishNow = useCallback(() => {
    if (completedRef.current) return;
    completedRef.current = true;
    clearAllTimers();
    phaseRef.current = 'done';
    setPhase('done');
    onCompleteRef.current();
  }, [clearAllTimers]);

  const handleSkip = useCallback(() => {
    if (
      completedRef.current ||
      phaseRef.current === 'curtain_out' ||
      phaseRef.current === 'done'
    ) {
      return;
    }
    clearAllTimers();
    setSkipVisible(false);
    phaseRef.current = 'curtain_out';
    setPhase('curtain_out');
    const t = window.setTimeout(finishNow, 220);
    timersRef.current.push(t);
  }, [clearAllTimers, finishNow]);

  useEffect(() => {
    if (completedRef.current) return;

    const reducedMotion =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (reducedMotion) {
      const t1 = window.setTimeout(() => {
        phaseRef.current = 'brand_in';
        setPhase('brand_in');
      }, 40);
      const t2 = window.setTimeout(() => {
        phaseRef.current = 'curtain_out';
        setPhase('curtain_out');
      }, 520);
      const t3 = window.setTimeout(finishNow, 720);
      timersRef.current.push(t1, t2, t3);
    } else {
      const t1 = window.setTimeout(() => {
        phaseRef.current = 'brand_in';
        setPhase('brand_in');
      }, 200);
      const t2 = window.setTimeout(() => setSkipVisible(true), 620);
      const t3 = window.setTimeout(() => {
        setSkipVisible(false);
        phaseRef.current = 'brand_out';
        setPhase('brand_out');
      }, 2050);
      const t4 = window.setTimeout(() => {
        phaseRef.current = 'curtain_out';
        setPhase('curtain_out');
      }, 2520);
      const t5 = window.setTimeout(finishNow, 2960);
      timersRef.current.push(t1, t2, t3, t4, t5);
    }

    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.key === ' ' || e.key === 'Enter') {
        handleSkip();
      }
    };
    window.addEventListener('keydown', handleKey);

    return () => {
      clearAllTimers();
      window.removeEventListener('keydown', handleKey);
    };
  }, [clearAllTimers, finishNow, handleSkip]);

  if (phase === 'done') return null;

  const curtainVisible = phase !== 'curtain_out';
  const brandVisible = phase === 'brand_in';

  return (
    <div
      role="dialog"
      aria-label="Presentación de Street Pursuit"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black pointer-events-auto touch-none select-none transition-opacity duration-[440ms] ease-out"
      style={{
        opacity: curtainVisible ? 1 : 0,
        paddingTop: 'max(16px, env(safe-area-inset-top))',
        paddingBottom: 'max(16px, env(safe-area-inset-bottom))',
        paddingLeft: 'max(20px, env(safe-area-inset-left))',
        paddingRight: 'max(20px, env(safe-area-inset-right))',
      }}
    >
      {/* Title emblem */}
      <div
        className="flex flex-col items-center text-center transition-[opacity,transform] duration-[520ms] ease-out"
        style={{
          opacity: brandVisible ? 1 : 0,
          transform: brandVisible ? 'scale(1)' : 'scale(0.975)',
        }}
      >
        <div className="flex items-center gap-3">
          <svg
            aria-hidden="true"
            viewBox="0 0 28 18"
            className="h-6 w-9 shrink-0 text-[#FF6A1A] sm:h-7 sm:w-11"
            fill="currentColor"
          >
            <path d="M2 2 L12 10 L14 15 L4 6 Z M26 2 L16 10 L14 15 L24 6 Z M8 1 L14 6 L20 1 L14 9 Z" />
          </svg>
          <h1 className="hud-display flex items-center gap-2.5 text-3xl font-black italic tracking-[0.1em] text-white sm:text-5xl">
            <span>STREET</span>
            <span className="bg-gradient-to-r from-[#FF8C3A] via-[#FF5E00] to-[#E03500] bg-clip-text text-transparent">
              PURSUIT
            </span>
          </h1>
        </div>

        <div className="mt-4 h-[2px] w-28 bg-gradient-to-r from-transparent via-[#FF6A1A]/75 to-transparent" />
      </div>

      {/* Subtle Skip button once visible */}
      <button
        type="button"
        onClick={handleSkip}
        tabIndex={skipVisible ? 0 : -1}
        aria-label="Saltar presentación"
        className={`absolute rounded-full border border-white/15 bg-white/5 px-3.5 py-1.5 text-[11px] font-semibold tracking-[0.16em] text-slate-300 uppercase transition-opacity duration-200 hover:border-white/35 hover:text-white ${
          skipVisible ? 'opacity-80 hover:opacity-100' : 'pointer-events-none opacity-0'
        }`}
        style={{
          bottom: 'max(18px, env(safe-area-inset-bottom))',
          right: 'max(20px, env(safe-area-inset-right))',
        }}
      >
        Saltar
      </button>
    </div>
  );
}
