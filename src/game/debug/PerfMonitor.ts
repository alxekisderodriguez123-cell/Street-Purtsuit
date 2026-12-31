/**
 * Lightweight, allocation-free runtime performance instrumentation (Dev + Release / Android).
 * - Uses fixed-size Float32Array ring buffers (zero per-frame heap allocations)
 * - Tracks avgFps, p50 / avg / p95 / p99 / max frame & subsystem timings
 * - Tracks >16.67 ms (60 FPS budget) and >33.33 ms (30 FPS budget) frame counts + long tasks
 * - Records initialization phase durations, WebGL memory info, and capability-guarded JS heap stats
 * - Reserves performance.mark / performance.measure strictly for DEV builds
 */

export interface CategoryStats {
  count: number;
  avgMs: number;
  p50Ms: number;
  p95Ms: number;
  p99Ms: number;
  maxMs: number;
  overBudgetCount: number;
  over33MsCount: number;
  lastMs: number;
}

export interface GpuMemorySnapshot {
  geometries: number;
  textures: number;
  programs: number;
  calls: number;
  triangles: number;
}

export interface JsMemorySnapshot {
  usedHeapMb: number;
  totalHeapMb: number;
  heapLimitMb: number;
}

export interface PerfSnapshot {
  avgFps: number;
  avgFrameMs: number;
  p50FrameMs: number;
  p95FrameMs: number;
  p99FrameMs: number;
  worstFrameMs: number;
  worstFrameSubsystem: string;
  longTaskCount: number;
  longTasksOver50ms: number;
  lastLongTaskMs: number;
  framesOver16_67ms: number;
  framesOver33_33ms: number;
  totalFramesRecorded: number;
  initDurationsMs: Record<string, number>;
  lastMeasures: Record<string, number>;
  categories: Record<string, CategoryStats>;
  gpuMemory: GpuMemorySnapshot | null;
  jsMemory: JsMemorySnapshot | null;
}

const IS_DEV = typeof import.meta !== 'undefined' && Boolean(import.meta.env?.DEV);
const RING_CAP = 240;

const INIT_CATEGORY_SET = new Set<string>([
  'worldInitTotal',
  'worldInitCore',
  'pmremGen',
  'garagePmrem',
  'worldMeshCore',
  'worldInitStage',
  'textureCpuGen',
  'textureGpuUpload',
  'shaderCompile',
  'vehicleMeshInit',
  'raceInit',
  'envSwitch',
]);

export function sampleJsHeapMemory(): JsMemorySnapshot | null {
  if (typeof performance === 'undefined') return null;
  const mem = (
    performance as Performance & {
      memory?: {
        usedJSHeapSize?: number;
        totalJSHeapSize?: number;
        jsHeapSizeLimit?: number;
      };
    }
  ).memory;
  if (!mem || typeof mem.usedJSHeapSize !== 'number') return null;
  const toMb = 1 / (1024 * 1024);
  return {
    usedHeapMb: Number((mem.usedJSHeapSize * toMb).toFixed(1)),
    totalHeapMb: Number(((mem.totalJSHeapSize ?? 0) * toMb).toFixed(1)),
    heapLimitMb: Number(((mem.jsHeapSizeLimit ?? 0) * toMb).toFixed(1)),
  };
}

class RollingBucket {
  private readonly samples = new Float32Array(RING_CAP);
  private readonly sortScratch = new Float32Array(RING_CAP);
  private cursor = 0;
  public count = 0;
  public totalCount = 0;
  public maxMs = 0;
  public lastMs = 0;
  public overBudgetCount = 0;
  public over33MsCount = 0;

  public push(ms: number): void {
    this.samples[this.cursor] = ms;
    this.cursor = (this.cursor + 1) % RING_CAP;
    if (this.count < RING_CAP) this.count += 1;
    this.totalCount += 1;
    this.lastMs = ms;
    if (ms > this.maxMs) this.maxMs = ms;
    if (ms > 16.67) this.overBudgetCount += 1;
    if (ms > 33.33) this.over33MsCount += 1;
  }

  public summarize(): CategoryStats {
    if (this.count === 0) {
      return {
        count: 0,
        avgMs: 0,
        p50Ms: 0,
        p95Ms: 0,
        p99Ms: 0,
        maxMs: 0,
        overBudgetCount: 0,
        over33MsCount: 0,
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
    const p50Idx = Math.min(this.count - 1, Math.floor(this.count * 0.5));
    const p95Idx = Math.min(this.count - 1, Math.floor(this.count * 0.95));
    const p99Idx = Math.min(this.count - 1, Math.floor(this.count * 0.99));
    return {
      count: this.totalCount,
      avgMs: Number((sum / this.count).toFixed(2)),
      p50Ms: Number(slice[p50Idx].toFixed(2)),
      p95Ms: Number(slice[p95Idx].toFixed(2)),
      p99Ms: Number(slice[p99Idx].toFixed(2)),
      maxMs: Number(this.maxMs.toFixed(2)),
      overBudgetCount: this.overBudgetCount,
      over33MsCount: this.over33MsCount,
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
  private framesOver33_33ms = 0;
  private totalFramesRecorded = 0;
  private readonly measures = new Map<string, number>();
  private readonly initTotals = new Map<string, number>();
  private readonly starts = new Map<string, number>();
  private readonly buckets = new Map<string, RollingBucket>();
  private readonly frameIntervalBucket = new RollingBucket();
  private gpuMemory: GpuMemorySnapshot | null = null;
  private jsMemory: JsMemorySnapshot | null = null;
  private lastLogTs = 0;

  constructor() {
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
              if (IS_DEV && dur >= 120) {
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
    if (typeof performance === 'undefined') return 0;
    const t = performance.now();
    this.starts.set(name, t);
    if (IS_DEV) {
      try {
        performance.mark(`sp:${name}:start`);
      } catch {
        // Ignore if mark API unavailable
      }
    }
    return t;
  }

  public end(name: string, logIfOverMs = 0): number {
    if (typeof performance === 'undefined') return 0;
    const endTs = performance.now();
    const startTs = this.starts.get(name) ?? endTs;
    const dur = Math.max(0, endTs - startTs);
    this.recordSample(name, dur, logIfOverMs);
    if (IS_DEV) {
      try {
        performance.mark(`sp:${name}:end`);
        performance.measure(`sp:${name}`, `sp:${name}:start`, `sp:${name}:end`);
      } catch {
        // Ignore if measure API unavailable
      }
    }
    return dur;
  }

  public recordSample(category: string, durationMs: number, logIfOverMs = 0): void {
    this.measures.set(category, durationMs);
    if (INIT_CATEGORY_SET.has(category)) {
      this.initTotals.set(category, durationMs);
    }
    let bucket = this.buckets.get(category);
    if (!bucket) {
      bucket = new RollingBucket();
      this.buckets.set(category, bucket);
    }
    bucket.push(durationMs);
    if (IS_DEV && logIfOverMs > 0 && durationMs >= logIfOverMs) {
      console.warn(`[Perf] ${category}: ${durationMs.toFixed(2)} ms`);
    }
  }

  public recordFrameInterval(intervalMs: number): void {
    if (intervalMs > 0.5 && intervalMs < 1000) {
      this.frameIntervalBucket.push(intervalMs);
    }
  }

  public recordGpuMemory(snap: GpuMemorySnapshot): void {
    this.gpuMemory = snap;
  }

  public refreshJsMemory(): JsMemorySnapshot | null {
    this.jsMemory = sampleJsHeapMemory();
    return this.jsMemory;
  }

  public recordFrame(frameMs: number, dominantSubsystem: string, drawCalls: number): void {
    this.totalFramesRecorded += 1;
    if (frameMs > 16.67) {
      this.framesOver16_67ms += 1;
    }
    if (frameMs > 33.33) {
      this.framesOver33_33ms += 1;
    }
    this.recordSample('mainLoop', frameMs);
    if (frameMs > this.worstFrameMs) {
      this.worstFrameMs = frameMs;
      this.worstFrameSubsystem = `${dominantSubsystem} (calls=${drawCalls})`;
    }
    if (IS_DEV && frameMs >= 50) {
      const now = performance.now();
      if (now - this.lastLogTs > 500) {
        this.lastLogTs = now;
        console.warn(
          `[Perf] Slow frame ${frameMs.toFixed(1)} ms | dominant=${dominantSubsystem} | calls=${drawCalls}`
        );
      }
    }
  }

  public getLastMeasure(category: string): number {
    return this.measures.get(category) ?? 0;
  }

  public getSnapshot(): PerfSnapshot {
    const out: Record<string, number> = {};
    this.measures.forEach((v, k) => {
      out[k] = Number(v.toFixed(2));
    });
    const initDurationsMs: Record<string, number> = {};
    this.initTotals.forEach((v, k) => {
      initDurationsMs[k] = Number(v.toFixed(2));
    });
    const categories: Record<string, CategoryStats> = {};
    this.buckets.forEach((bucket, key) => {
      categories[key] = bucket.summarize();
    });
    const mainStats = categories.mainLoop;
    const intervalStats = this.frameIntervalBucket.summarize();
    const avgFps =
      intervalStats.avgMs > 0.1
        ? Number((1000 / intervalStats.avgMs).toFixed(1))
        : mainStats && mainStats.avgMs > 0.1
        ? Math.min(60, Number((1000 / mainStats.avgMs).toFixed(1)))
        : 60;

    return {
      avgFps,
      avgFrameMs: mainStats?.avgMs ?? 0,
      p50FrameMs: mainStats?.p50Ms ?? 0,
      p95FrameMs: mainStats?.p95Ms ?? 0,
      p99FrameMs: mainStats?.p99Ms ?? 0,
      worstFrameMs: Number(this.worstFrameMs.toFixed(2)),
      worstFrameSubsystem: this.worstFrameSubsystem,
      longTaskCount: this.longTaskCount,
      longTasksOver50ms: this.longTasksOver50ms,
      lastLongTaskMs: Number(this.lastLongTaskMs.toFixed(2)),
      framesOver16_67ms: this.framesOver16_67ms,
      framesOver33_33ms: this.framesOver33_33ms,
      totalFramesRecorded: this.totalFramesRecorded,
      initDurationsMs,
      lastMeasures: out,
      categories,
      gpuMemory: this.gpuMemory,
      jsMemory: this.jsMemory ?? sampleJsHeapMemory(),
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
    this.initTotals.clear();
    this.buckets.clear();
    this.gpuMemory = null;
    this.jsMemory = null;
  }
}
