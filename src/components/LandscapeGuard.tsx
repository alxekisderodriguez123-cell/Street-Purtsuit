import { useEffect, useState } from 'react';
import { RotateCw } from 'lucide-react';

/**
 * Mandatory landscape orientation guard for Android smartphones.
 * Displays an overlay when a narrow mobile device is held in portrait mode.
 */
export function LandscapeGuard() {
  const [isPortraitMobile, setIsPortraitMobile] = useState(false);

  useEffect(() => {
    const check = () => {
      const portrait = window.innerHeight > window.innerWidth;
      const mobileWidth = Math.min(window.innerWidth, window.innerHeight) < 768;
      setIsPortraitMobile(portrait && mobileWidth);
    };
    check();
    window.addEventListener('resize', check);
    window.addEventListener('orientationchange', check);
    return () => {
      window.removeEventListener('resize', check);
      window.removeEventListener('orientationchange', check);
    };
  }, []);

  if (!isPortraitMobile) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-[#0b0f17] px-8 text-center text-slate-100"
      role="alert"
    >
      <div className="mb-5 flex h-16 w-16 items-center justify-center rounded-full border border-sky-400/50 bg-sky-500/10 text-sky-400">
        <RotateCw className="h-8 w-8" />
      </div>
      <h2 className="hud-display text-2xl font-bold tracking-wide text-white">
        Gira tu dispositivo
      </h2>
      <p className="mt-2 max-w-xs text-sm text-slate-300">
        Street Pursuit requiere orientación horizontal para conducir con controles táctiles
        simultáneos.
      </p>
    </div>
  );
}
