import type { VehicleInput } from '../types';

export type TouchAction = 'left' | 'right' | 'throttle' | 'brake' | 'handbrake';

/**
 * Unified input layer supporting:
 * - Simultaneous multitouch via active pointerId sets per action
 * - Full keyboard fallback (WASD / Arrow keys / Space / R)
 * - Automatic cleanup on blur, visibilitychange, pointercancel, unmount
 */
export class InputManager {
  private readonly keyState = new Set<string>();
  private readonly touchPointers: Record<TouchAction, Set<number>> = {
    left: new Set<number>(),
    right: new Set<number>(),
    throttle: new Set<number>(),
    brake: new Set<number>(),
    handbrake: new Set<number>(),
  };

  private readonly onResetCallback?: () => void;
  private readonly onToggleTelemetryCallback?: () => void;
  private readonly onToggleHeadlightsCallback?: () => void;
  private readonly onToggleAudioCallback?: () => void;

  private readonly handleKeyDown = (e: KeyboardEvent) => {
    const code = e.code;
    if (
      code === 'ArrowUp' ||
      code === 'ArrowDown' ||
      code === 'ArrowLeft' ||
      code === 'ArrowRight' ||
      code === 'Space'
    ) {
      e.preventDefault();
    }
    if (e.repeat) return;

    if (code === 'KeyR') {
      this.onResetCallback?.();
      return;
    }
    if (code === 'KeyT') {
      this.onToggleTelemetryCallback?.();
      return;
    }
    if (code === 'KeyH' || code === 'KeyL') {
      this.onToggleHeadlightsCallback?.();
      return;
    }
    if (code === 'KeyM') {
      this.onToggleAudioCallback?.();
      return;
    }

    this.keyState.add(code);
  };

  private readonly handleKeyUp = (e: KeyboardEvent) => {
    this.keyState.delete(e.code);
  };

  private readonly handleBlur = () => {
    this.clearAll();
  };

  private readonly handleVisibilityChange = () => {
    if (document.hidden) {
      this.clearAll();
    }
  };

  private readonly handleContextMenu = (e: Event) => {
    e.preventDefault();
  };

  constructor(callbacks?: {
    onReset?: () => void;
    onToggleTelemetry?: () => void;
    onToggleHeadlights?: () => void;
    onToggleAudio?: () => void;
  }) {
    this.onResetCallback = callbacks?.onReset;
    this.onToggleTelemetryCallback = callbacks?.onToggleTelemetry;
    this.onToggleHeadlightsCallback = callbacks?.onToggleHeadlights;
    this.onToggleAudioCallback = callbacks?.onToggleAudio;

    window.addEventListener('keydown', this.handleKeyDown, { passive: false });
    window.addEventListener('keyup', this.handleKeyUp);
    window.addEventListener('blur', this.handleBlur);
    document.addEventListener('visibilitychange', this.handleVisibilityChange);
    document.addEventListener('contextmenu', this.handleContextMenu);
  }

  public setTouchAction(action: TouchAction, pointerId: number, pressed: boolean): void {
    const set = this.touchPointers[action];
    if (pressed) {
      set.add(pointerId);
    } else {
      set.delete(pointerId);
    }
  }

  public clearAll(): void {
    this.keyState.clear();
    (Object.keys(this.touchPointers) as TouchAction[]).forEach((k) => {
      this.touchPointers[k].clear();
    });
  }

  public isActionActive(action: TouchAction): boolean {
    if (this.touchPointers[action].size > 0) return true;
    switch (action) {
      case 'left':
        return this.keyState.has('KeyA') || this.keyState.has('ArrowLeft');
      case 'right':
        return this.keyState.has('KeyD') || this.keyState.has('ArrowRight');
      case 'throttle':
        return this.keyState.has('KeyW') || this.keyState.has('ArrowUp');
      case 'brake':
        return this.keyState.has('KeyS') || this.keyState.has('ArrowDown');
      case 'handbrake':
        return this.keyState.has('Space');
    }
  }

  public sample(): VehicleInput {
    const left = this.isActionActive('left');
    const right = this.isActionActive('right');
    const throttle = this.isActionActive('throttle');
    const brake = this.isActionActive('brake');
    const handbrake = this.isActionActive('handbrake');

    let steer = 0;
    if (left && !right) steer = -1;
    else if (right && !left) steer = 1;

    return {
      steer,
      throttle: throttle ? 1 : 0,
      brake: brake ? 1 : 0,
      handbrake: handbrake ? 1 : 0,
    };
  }

  public dispose(): void {
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    window.removeEventListener('blur', this.handleBlur);
    document.removeEventListener('visibilitychange', this.handleVisibilityChange);
    document.removeEventListener('contextmenu', this.handleContextMenu);
    this.clearAll();
  }
}
