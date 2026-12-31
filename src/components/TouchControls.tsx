import { ChevronLeft, ChevronRight, ChevronsUp, Disc, Hand, Sun, SunDim } from 'lucide-react';
import type React from 'react';
import { memo } from 'react';
import type { TouchAction } from '../game/input/InputManager';

interface TouchControlsProps {
  activeControls: {
    left: boolean;
    right: boolean;
    throttle: boolean;
    brake: boolean;
    handbrake: boolean;
  };
  headlightMode: 'low' | 'high';
  onToggleHeadlights: () => void;
  onAction: (action: TouchAction, pointerId: number, pressed: boolean) => void;
}

/**
 * Landscape multitouch control layout with lighter translucent Liquid Glass surfaces:
 * - Bottom-left: circular Left / Right steering buttons
 * - Bottom-right: compact Low/High beam toggle above Handbrake, Brake/Reverse, and Throttle pedal
 *
 * Preserves full multitouch hit areas and pointer capture for simultaneous inputs.
 * Memoized with shallow activeControls comparison to avoid re-renders on unrelated HUD ticks.
 */
function TouchControlsBase({
  activeControls,
  headlightMode,
  onToggleHeadlights,
  onAction,
}: TouchControlsProps) {
  const bindPointer = (action: TouchAction) => ({
    onPointerDown: (e: React.PointerEvent<HTMLButtonElement>) => {
      e.preventDefault();
      e.stopPropagation();
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // Ignore capture failure on synthetic events
      }
      onAction(action, e.pointerId, true);
    },
    onPointerUp: (e: React.PointerEvent<HTMLButtonElement>) => {
      e.preventDefault();
      e.stopPropagation();
      onAction(action, e.pointerId, false);
    },
    onPointerCancel: (e: React.PointerEvent<HTMLButtonElement>) => {
      onAction(action, e.pointerId, false);
    },
    onLostPointerCapture: (e: React.PointerEvent<HTMLButtonElement>) => {
      onAction(action, e.pointerId, false);
    },
    onContextMenu: (e: React.MouseEvent<HTMLButtonElement>) => {
      e.preventDefault();
    },
  });

  const steerClass = (active: boolean) =>
    `liquid-glass-control pointer-events-auto flex h-16 w-16 sm:h-[72px] sm:w-[72px] items-center justify-center rounded-full transition-transform duration-75 ${
      active
        ? 'scale-95 !border-sky-300/80 !bg-sky-500/35 text-white'
        : 'text-white/90 hover:!border-white/40'
    }`;

  const highBeamOn = headlightMode === 'high';

  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-0 z-20 flex items-end justify-between safe-pad touch-none [&_button]:touch-none">
      {/* Left thumb zone: Steering Left / Right */}
      <div className="flex items-center gap-3 sm:gap-4">
        <button
          type="button"
          aria-label="Girar a la izquierda"
          className={steerClass(activeControls.left)}
          {...bindPointer('left')}
        >
          <ChevronLeft className="h-9 w-9 sm:h-10 sm:w-10" strokeWidth={2.3} />
        </button>
        <button
          type="button"
          aria-label="Girar a la derecha"
          className={steerClass(activeControls.right)}
          {...bindPointer('right')}
        >
          <ChevronRight className="h-9 w-9 sm:h-10 sm:w-10" strokeWidth={2.3} />
        </button>
      </div>

      {/* Right thumb zone: Headlight Beam toggle + Handbrake + Brake/Reverse + Throttle Pedal */}
      <div className="flex flex-col items-end gap-2.5">
        <button
          type="button"
          aria-label={highBeamOn ? 'Cambiar a luz baja' : 'Cambiar a luz alta'}
          aria-pressed={highBeamOn}
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            onToggleHeadlights();
          }}
          onContextMenu={(e) => e.preventDefault()}
          className={`liquid-glass-control pointer-events-auto mr-1.5 flex h-11 w-11 sm:h-12 sm:w-12 flex-col items-center justify-center gap-0.5 rounded-full transition-colors duration-100 ${
            highBeamOn
              ? '!border-amber-300/80 !bg-amber-400/28 text-amber-100'
              : 'text-slate-100/90 hover:!border-white/40'
          }`}
        >
          {highBeamOn ? (
            <Sun className="h-4 w-4 sm:h-[18px] sm:w-[18px]" strokeWidth={2.1} />
          ) : (
            <SunDim className="h-4 w-4 sm:h-[18px] sm:w-[18px]" strokeWidth={2.1} />
          )}
          <span className="hud-display text-[8px] font-bold leading-none tracking-wider">
            {highBeamOn ? 'ALTA' : 'BAJA'}
          </span>
        </button>

        <div className="flex items-end gap-2.5 sm:gap-3.5">
          <button
            type="button"
            aria-label="Freno de mano"
            className={`liquid-glass-control pointer-events-auto flex h-13 w-13 sm:h-14 sm:w-14 flex-col items-center justify-center gap-0.5 rounded-full transition-transform duration-75 ${
              activeControls.handbrake
                ? 'scale-95 !border-amber-300/85 !bg-amber-500/38 text-amber-100'
                : 'text-slate-100/90 hover:!border-white/40'
            }`}
            {...bindPointer('handbrake')}
          >
            <Hand className="h-5 w-5" strokeWidth={2} />
            <span className="hud-display text-[9px] font-bold leading-none tracking-wider">
              MANO
            </span>
          </button>

          <button
            type="button"
            aria-label="Freno y reversa"
            className={`liquid-glass-control pointer-events-auto flex h-16 w-16 sm:h-[72px] sm:w-[72px] flex-col items-center justify-center gap-0.5 rounded-full transition-transform duration-75 ${
              activeControls.brake
                ? 'scale-95 !border-rose-300/85 !bg-rose-500/38 text-white'
                : 'text-white/90 hover:!border-white/40'
            }`}
            {...bindPointer('brake')}
          >
            <Disc className="h-7 w-7" strokeWidth={1.9} />
            <span className="hud-display text-[9px] font-bold leading-none tracking-wider">
              FRENO
            </span>
          </button>

          <button
            type="button"
            aria-label="Acelerar"
            className={`liquid-glass-control pointer-events-auto flex h-24 w-16 sm:h-28 sm:w-[72px] flex-col items-center justify-center gap-1 rounded-2xl transition-transform duration-75 ${
              activeControls.throttle
                ? 'scale-95 !border-orange-300/85 !bg-orange-500/35 text-white'
                : 'text-white/90 hover:!border-white/40'
            }`}
            {...bindPointer('throttle')}
          >
            <ChevronsUp className="h-9 w-9 sm:h-10 sm:w-10" strokeWidth={2.3} />
            <span className="hud-display text-[10px] font-bold leading-none tracking-wider">
              GAS
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}

export const TouchControls = memo(TouchControlsBase, (prev, next) => {
  return (
    prev.headlightMode === next.headlightMode &&
    prev.onToggleHeadlights === next.onToggleHeadlights &&
    prev.onAction === next.onAction &&
    prev.activeControls.left === next.activeControls.left &&
    prev.activeControls.right === next.activeControls.right &&
    prev.activeControls.throttle === next.activeControls.throttle &&
    prev.activeControls.brake === next.activeControls.brake &&
    prev.activeControls.handbrake === next.activeControls.handbrake
  );
});
