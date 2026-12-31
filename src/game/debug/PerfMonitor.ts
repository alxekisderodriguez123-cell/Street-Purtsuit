/**
 * Development-only runtime performance instrumentation.
 * - Uses PerformanceObserver('longtask') when supported (graceful fallback on Android WebView)
 * - Records named spans + per-category rolling sample statistics (avg, p95, p99, max, >16.67ms)
 * - Captures WebGL memory snapshots (geometries, textures, draw calls)
 * - Zero overhead in production builds
 */

export interface CategoryStats {
  count: number;
  avgMs: number;
  p95Ms: number;
  p99Ms: number;
  maxMs: number;
  overBudgetCount: number;
  lastMs: number;
}

export interface GpuMemorySnapshot {
  geometries: number;
  textures: number;
  programs: number;
  calls: number;
  triangles: number;
}

export interface PerfSnapshot {
  worstFrameMs: number;
  worstFrameSubsystem: string;
  longTaskCount: number;
  longTasksOver50ms: number;
  lastLongTaskMs: number;
  framesOver16_67ms: number;
  totalFramesRecorded: number;
  lastMeasures: Record<string, number>;
  categories: Record<string, CategoryStats>;
  gpuMemory: GpuMemorySnapshot | null;
}

const ENABLED = typeof import.meta !== 'undefined' && Boolean(import.meta.env?.DEV);
const RING_CAP = 128;

class RollingBucket {
  private readonly samples = new Float32Array(RING_CAP);
  private readonly sortScratch = new Float32Array(RING_CAP);
  private cursor = 0;
  public count = 0;
  public totalCount = 0;
  public maxMs = 0;
  public lastMs = 0;
  public overBudgetCount = 0;

  public push(ms: number): void {
    this.samples[this.cursor] = ms;
    this.cursor = (this.cursor + 1) % RING_CAP;
    if (this.count < RING_CAP) this.count += 1;
    this.totalCount += 1;
    this.lastMs = ms;
    if (ms > this.maxMs) this.maxMs = ms;
    if (ms > 16.67) this.overBudgetCount += 1;
  }

  public summarize(): CategoryStats {
    if (this.count === 0) {
      return {
        count: 0,
        avgMs: 0,
        p95Ms: 0,
        p99Ms: 0,
        maxMs: 0,
        overBudgetCount: 0,
        lastMs: 0,
      };
    }
    let sum = 0;
    for (let i = 0; i < this.count; i++) {
      const v = this.samples[i];
      this.sortScratch[i] = v;
      sum += v;
    }
    const slice = this.sortScratch.subarray(0, this.count);
    slice.sort();
    const p95Idx = Math.min(this.count - 1, Math.floor(this.count * 0.95));
    const p99Idx = Math.min(this.count - 1, Math.floor(this.count * 0.99));
    return {
      count: this.totalCount,
      avgMs: Number((sum / this.count).toFixed(2)),
      p95Ms: Number(slice[p95Idx].toFixed(2)),
      p99Ms: Number(slice[p99Idx].toFixed(2)),
      maxMs: Number(this.maxMs.toFixed(2)),
      overBudgetCount: this.overBudgetCount,
      lastMs: Number(this.lastMs.toFixed(2)),
    };
  }
}

export class PerfMonitor {
  private observer: PerformanceObserver | null = null;
  private worstFrameMs = 0;
  private worstFrameSubsystem = 'none';
  private longTaskCount = 0;
  private longTasksOver50ms = 0;
  private lastLongTaskMs = 0;
  private framesOver16_67ms = 0;
  private totalFramesRecorded = 0;
  private readonly measures = new Map<string, number>();
  private readonly starts = new Map<string, number>();
  private readonly buckets = new Map<string, RollingBucket>();
  private gpuMemory: GpuMemorySnapshot | null = null;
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
              const dur = entries[i].duration;
              this.longTaskCount += 1;
              if (dur >= 50) this.longTasksOver50ms += 1;
              this.lastLongTaskMs = dur;
              if (dur >= 120) {
                console.warn(
                  `[Perf] LongTask ${dur.toFixed(1)} ms (count=${this.longTaskCount}, last=${this.worstFrameSubsystem})`
                );
              }
            }
          });
          this.observer.observe({ entryTypes: ['longtask'] });
        }
      } catch {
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
    const dur = Math.max(0, endTs - startTs);
    this.recordSample(name, dur, logIfOverMs);
    try {
      performance.mark(`sp:${name}:end`);
      performance.measure(`sp:${name}`, `sp:${name}:start`, `sp:${name}:end`);
    } catch {
      // Ignore if measure API unavailable
    }
    return dur;
  }

  public recordSample(category: string, durationMs: number, logIfOverMs = 0): void {
    if (!ENABLED) return;
    this.measures.set(category, durationMs);
    let bucket = this.buckets.get(category);
    if (!bucket) {
      bucket = new RollingBucket();
      this.buckets.set(category, bucket);
    }
    bucket.push(durationMs);
    if (logIfOverMs > 0 && durationMs >= logIfOverMs) {
      console.warn(`[Perf] ${category}: ${durationMs.toFixed(2)} ms`);
    }
  }

  public recordGpuMemory(snap: GpuMemorySnapshot): void {
    if (!ENABLED) return;
    this.gpuMemory = snap;
  }

  public recordFrame(frameMs: number, dominantSubsystem: string, drawCalls: number): void {
    if (!ENABLED) return;
    this.totalFramesRecorded += 1;
    if (frameMs > 16.67) {
      this.framesOver16_67ms += 1;
    }
    this.recordSample('mainLoop', frameMs);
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
    const categories: Record<string, CategoryStats> = {};
    this.buckets.forEach((bucket, key) => {
      categories[key] = bucket.summarize();
    });
    return {
      worstFrameMs: Number(this.worstFrameMs.toFixed(2)),
      worstFrameSubsystem: this.worstFrameSubsystem,
      longTaskCount: this.longTaskCount,
      longTasksOver50ms: this.longTasksOver50ms,
      lastLongTaskMs: Number(this.lastLongTaskMs.toFixed(2)),
      framesOver16_67ms: this.framesOver16_67ms,
      totalFramesRecorded: this.totalFramesRecorded,
      lastMeasures: out,
      categories,
      gpuMemory: this.gpuMemory,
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
    this.buckets.clear();
    this.gpuMemory = null;
  }
}
