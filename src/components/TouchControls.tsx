import type React from 'react';
import { ChevronLeft, ChevronRight, ChevronsUp, Disc, Hand, Sun, SunDim } from 'lucide-react';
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
 * Landscape multitouch control layout inspired by the mobile racing reference:
 * - Bottom-left: circular Left / Right steering buttons
 * - Bottom-right: compact Low/High beam toggle above Brake/Reverse, Handbrake, and Throttle pedal
 *
 * Uses Pointer Events with setPointerCapture so multiple fingers can steer,
 * accelerate, brake, and pull the handbrake simultaneously without browser gestures.
 */
export function TouchControls({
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
    `pointer-events-auto flex h-16 w-16 sm:h-[72px] sm:w-[72px] items-center justify-center rounded-full border-2 transition-transform duration-75 ${
      active
        ? 'scale-95 border-sky-400 bg-sky-500/35 text-white'
        : 'border-white/35 bg-[#0b101b]/58 text-white/90 hover:bg-[#0b101b]/75'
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
          <ChevronLeft className="h-9 w-9 sm:h-10 sm:w-10" strokeWidth={2.5} />
        </button>
        <button
          type="button"
          aria-label="Girar a la derecha"
          className={steerClass(activeControls.right)}
          {...bindPointer('right')}
        >
          <ChevronRight className="h-9 w-9 sm:h-10 sm:w-10" strokeWidth={2.5} />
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
          className={`pointer-events-auto mr-2 flex h-11 w-11 sm:h-12 sm:w-12 flex-col items-center justify-center gap-0.5 rounded-full border-2 transition-colors duration-100 ${
            highBeamOn
              ? 'border-sky-400 bg-sky-500/38 text-sky-100'
              : 'border-white/30 bg-[#0b101b]/58 text-slate-200 hover:bg-[#0b101b]/75'
          }`}
        >
          {highBeamOn ? (
            <Sun className="h-4 w-4 sm:h-[18px] sm:w-[18px]" strokeWidth={2.2} />
          ) : (
            <SunDim className="h-4 w-4 sm:h-[18px] sm:w-[18px]" strokeWidth={2.2} />
          )}
          <span className="hud-display text-[8px] font-bold leading-none tracking-wider">
            {highBeamOn ? 'ALTA' : 'BAJA'}
          </span>
        </button>

        <div className="flex items-end gap-3 sm:gap-3.5">
          <button
            type="button"
            aria-label="Freno de mano"
            className={`pointer-events-auto flex h-13 w-13 sm:h-14 sm:w-14 flex-col items-center justify-center gap-0.5 rounded-full border-2 transition-transform duration-75 ${
              activeControls.handbrake
                ? 'scale-95 border-amber-400 bg-amber-500/40 text-amber-100'
                : 'border-white/30 bg-[#0b101b]/58 text-slate-200 hover:bg-[#0b101b]/75'
            }`}
            {...bindPointer('handbrake')}
          >
            <Hand className="h-5 w-5" />
            <span className="hud-display text-[9px] font-bold leading-none tracking-wider">
              MANO
            </span>
          </button>

          <button
            type="button"
            aria-label="Freno y reversa"
            className={`pointer-events-auto flex h-16 w-16 sm:h-[72px] sm:w-[72px] flex-col items-center justify-center gap-0.5 rounded-full border-2 transition-transform duration-75 ${
              activeControls.brake
                ? 'scale-95 border-red-400 bg-red-500/40 text-white'
                : 'border-white/35 bg-[#0b101b]/58 text-white/90 hover:bg-[#0b101b]/75'
            }`}
            {...bindPointer('brake')}
          >
            <Disc className="h-7 w-7" strokeWidth={2} />
            <span className="hud-display text-[9px] font-bold leading-none tracking-wider">
              FRENO
            </span>
          </button>

          <button
            type="button"
            aria-label="Acelerar"
            className={`pointer-events-auto flex h-24 w-16 sm:h-28 sm:w-[72px] flex-col items-center justify-center gap-1 rounded-2xl border-2 transition-transform duration-75 ${
              activeControls.throttle
                ? 'scale-95 border-sky-400 bg-sky-500/38 text-white'
                : 'border-white/35 bg-[#0b101b]/58 text-white/90 hover:bg-[#0b101b]/75'
            }`}
            {...bindPointer('throttle')}
          >
            <ChevronsUp className="h-9 w-9 sm:h-10 sm:w-10" strokeWidth={2.5} />
            <span className="hud-display text-[10px] font-bold leading-none tracking-wider">
              GAS
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}
