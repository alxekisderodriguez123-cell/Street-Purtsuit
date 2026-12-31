/**
 * Development-only runtime performance instrumentation.
 * - Uses PerformanceObserver('longtask') when supported (graceful fallback on Android WebView)
 * - Records named performance.mark / performance.measure spans
 * - Tracks worst frame duration + dominant subsystem without allocating in production
 */
export interface PerfSnapshot {
  worstFrameMs: number;
  worstFrameSubsystem: string;
  longTaskCount: number;
  lastLongTaskMs: number;
  lastMeasures: Record<string, number>;
}

const ENABLED = typeof import.meta !== 'undefined' && Boolean(import.meta.env?.DEV);

export class PerfMonitor {
  private observer: PerformanceObserver | null = null;
  private worstFrameMs = 0;
  private worstFrameSubsystem = 'none';
  private longTaskCount = 0;
  private lastLongTaskMs = 0;
  private readonly measures = new Map<string, number>();
  private readonly starts = new Map<string, number>();
  private lastLogTs = 0;

  constructor() {
    if (!ENABLED) return;
    if (typeof PerformanceObserver !== 'undefined') {
      try {
        const supported = (PerformanceObserver as unknown as { supportedEntryTypes?: string[] })
          .supportedEntryTypes;
        if (!supported || supported.includes('longtask')) {
          this.observer = new PerformanceObserver((list) => {
            const entries = list.getEntries();
            for (let i = 0; i < entries.length; i++) {
              this.longTaskCount += 1;
              this.lastLongTaskMs = entries[i].duration;
              if (entries[i].duration >= 120) {
                console.warn(
                  `[Perf] LongTask ${entries[i].duration.toFixed(1)} ms (count=${this.longTaskCount}, last=${this.worstFrameSubsystem})`
                );
              }
            }
          });
          this.observer.observe({ entryTypes: ['longtask'] });
        }
      } catch {
        // Android WebView may not support longtask entryType; graceful no-op
        this.observer = null;
      }
    }
  }

  public begin(name: string): number {
    if (!ENABLED) return 0;
    const t = performance.now();
    this.starts.set(name, t);
    try {
      performance.mark(`sp:${name}:start`);
    } catch {
      // Ignore if mark API unavailable
    }
    return t;
  }

  public end(name: string, logIfOverMs = 0): number {
    if (!ENABLED) return 0;
    const endTs = performance.now();
    const startTs = this.starts.get(name) ?? endTs;
    const dur = endTs - startTs;
    this.measures.set(name, dur);
    try {
      performance.mark(`sp:${name}:end`);
      performance.measure(`sp:${name}`, `sp:${name}:start`, `sp:${name}:end`);
    } catch {
      // Ignore if measure API unavailable
    }
    if (logIfOverMs > 0 && dur >= logIfOverMs) {
      console.warn(`[Perf] ${name}: ${dur.toFixed(2)} ms`);
    }
    return dur;
  }

  public recordFrame(frameMs: number, dominantSubsystem: string, drawCalls: number): void {
    if (!ENABLED) return;
    if (frameMs > this.worstFrameMs) {
      this.worstFrameMs = frameMs;
      this.worstFrameSubsystem = `${dominantSubsystem} (calls=${drawCalls})`;
    }
    if (frameMs >= 50) {
      const now = performance.now();
      if (now - this.lastLogTs > 500) {
        this.lastLogTs = now;
        console.warn(
          `[Perf] Slow frame ${frameMs.toFixed(1)} ms | dominant=${dominantSubsystem} | calls=${drawCalls}`
        );
      }
    }
  }

  public getSnapshot(): PerfSnapshot {
    const out: Record<string, number> = {};
    this.measures.forEach((v, k) => {
      out[k] = Number(v.toFixed(2));
    });
    return {
      worstFrameMs: Number(this.worstFrameMs.toFixed(2)),
      worstFrameSubsystem: this.worstFrameSubsystem,
      longTaskCount: this.longTaskCount,
      lastLongTaskMs: Number(this.lastLongTaskMs.toFixed(2)),
      lastMeasures: out,
    };
  }

  public dispose(): void {
    if (this.observer) {
      try {
        this.observer.disconnect();
      } catch {
        // Safe cleanup
      }
      this.observer = null;
    }
    this.starts.clear();
    this.measures.clear();
  }
}
