/**
 * Lightweight, allocation-free runtime performance instrumentation (Dev + Release / Android).
 * - Uses fixed-size Float32Array ring buffers (zero per-frame heap allocations)
 * - Separates actual requestAnimationFrame interval percentiles (p50/p95/p99/max)
 *   from CPU main-loop execution time (tick), physics, AI, sceneUpdate, and render submission
 * - Includes async WebGL2 EXT_disjoint_timer_query_webgl2 GPU timer ring (no gl.finish / sync stalls)
 * - Tracks >16.67 ms (60 FPS budget) and >33.33 ms (30 FPS budget) actual frame interval counts + long tasks
 * - Records initialization phase durations, aggregated multi-pass draw calls/triangles, and JS heap stats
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
  /** Actual rAF frame interval averages & percentiles (real user-perceived pacing). */
  avgFrameMs: number;
  p50FrameMs: number;
  p95FrameMs: number;
  p99FrameMs: number;
  worstFrameMs: number;
  /** CPU main-loop tick execution time (separate from rAF interval). */
  avgCpuFrameMs: number;
  p95CpuFrameMs: number;
  worstCpuFrameMs: number;
  worstFrameSubsystem: string;
  longTaskCount: number;
  longTasksOver50ms: number;
  lastLongTaskMs: number;
  framesOver16_67ms: number;
  framesOver33_33ms: number;
  cpuOver16_67ms: number;
  totalFramesRecorded: number;
  gpuMs: number | null;
  gpuSupported: boolean;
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

interface DisjointTimerQueryExt {
  readonly TIME_ELAPSED_EXT: number;
  readonly GPU_DISJOINT_EXT: number;
}

/**
 * Non-blocking WebGL2 EXT_disjoint_timer_query_webgl2 helper.
 * Uses a small ring of query objects polled in subsequent frames — never stalls the pipeline.
 */
export class GpuTimerQuery {
  private ext: DisjointTimerQueryExt | null = null;
  private gl: WebGL2RenderingContext | null = null;
  private queries: Array<WebGLQuery | null> = [];
  private inFlight: Uint8Array;
  private writeIdx = 0;
  private readIdx = 0;
  private activeQueryOpen = false;
  private lastGpuMs: number | null = null;
  private supported = false;
  private readonly capacity: number;

  constructor(capacity = 4) {
    this.capacity = capacity;
    this.inFlight = new Uint8Array(capacity);
  }

  public init(gl: WebGLRenderingContext | WebGL2RenderingContext | null | undefined): boolean {
    this.dispose();
    if (!gl) return false;
    const isWebGL2 =
      typeof WebGL2RenderingContext !== 'undefined'
        ? gl instanceof WebGL2RenderingContext
        : typeof (gl as WebGL2RenderingContext).createQuery === 'function';
    if (!isWebGL2) return false;

    const gl2 = gl as WebGL2RenderingContext;
    if (
      typeof gl2.createQuery !== 'function' ||
      typeof gl2.beginQuery !== 'function' ||
      typeof gl2.endQuery !== 'function' ||
      typeof gl2.getQueryParameter !== 'function'
    ) {
      return false;
    }

    try {
      const ext = gl2.getExtension('EXT_disjoint_timer_query_webgl2') as DisjointTimerQueryExt | null;
      if (!ext) return false;
      this.gl = gl2;
      this.ext = ext;
      this.queries = new Array<WebGLQuery | null>(this.capacity);
      for (let i = 0; i < this.capacity; i++) {
        this.queries[i] = gl2.createQuery();
      }
      this.inFlight.fill(0);
      this.writeIdx = 0;
      this.readIdx = 0;
      this.activeQueryOpen = false;
      this.lastGpuMs = null;
      this.supported = true;
      return true;
    } catch {
      this.dispose();
      return false;
    }
  }

  public isSupported(): boolean {
    return this.supported;
  }

  public getLastMs(): number | null {
    return this.lastGpuMs;
  }

  /** Poll previously submitted queries without blocking. */
  public poll(): number | null {
    if (!this.supported || !this.gl || !this.ext) return null;
    const gl = this.gl;
    const ext = this.ext;

    let disjoint = false;
    try {
      disjoint = Boolean(gl.getParameter(ext.GPU_DISJOINT_EXT));
    } catch {
      return this.lastGpuMs;
    }

    let freshMs: number | null = null;
    for (let step = 0; step < this.capacity; step++) {
      if (this.inFlight[this.readIdx] === 0) break;
      const q = this.queries[this.readIdx];
      if (!q) {
        this.inFlight[this.readIdx] = 0;
        this.readIdx = (this.readIdx + 1) % this.capacity;
        continue;
      }
      let available = false;
      try {
        available = Boolean(gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE));
      } catch {
        this.inFlight[this.readIdx] = 0;
        this.readIdx = (this.readIdx + 1) % this.capacity;
        break;
      }
      if (!available) break;

      if (!disjoint) {
        try {
          const ns = gl.getQueryParameter(q, gl.QUERY_RESULT) as number;
          if (typeof ns === 'number' && ns >= 0 && Number.isFinite(ns)) {
            freshMs = ns * 1e-6;
            this.lastGpuMs = freshMs;
          }
        } catch {
          // Ignore transient query read failure
        }
      }
      this.inFlight[this.readIdx] = 0;
      this.readIdx = (this.readIdx + 1) % this.capacity;
    }
    return freshMs;
  }

  public beginFrame(): boolean {
    if (!this.supported || !this.gl || !this.ext || this.activeQueryOpen) return false;
    if (this.inFlight[this.writeIdx] !== 0) return false;
    const q = this.queries[this.writeIdx];
    if (!q) return false;
    try {
      this.gl.beginQuery(this.ext.TIME_ELAPSED_EXT, q);
      this.activeQueryOpen = true;
      return true;
    } catch {
      return false;
    }
  }

  public endFrame(): void {
    if (!this.supported || !this.gl || !this.ext || !this.activeQueryOpen) return;
    try {
      this.gl.endQuery(this.ext.TIME_ELAPSED_EXT);
      this.inFlight[this.writeIdx] = 1;
      this.writeIdx = (this.writeIdx + 1) % this.capacity;
    } catch {
      // Context may have been lost mid-frame
    } finally {
      this.activeQueryOpen = false;
    }
  }

  public reset(): void {
    if (this.activeQueryOpen && this.gl && this.ext) {
      try {
        this.gl.endQuery(this.ext.TIME_ELAPSED_EXT);
      } catch {
        // Ignore
      }
    }
    this.activeQueryOpen = false;
    this.inFlight.fill(0);
    this.writeIdx = 0;
    this.readIdx = 0;
    this.lastGpuMs = null;
  }

  public dispose(): void {
    if (this.gl) {
      if (this.activeQueryOpen && this.ext) {
        try {
          this.gl.endQuery(this.ext.TIME_ELAPSED_EXT);
        } catch {
          // Context may already be lost
        }
      }
      for (let i = 0; i < this.queries.length; i++) {
        const q = this.queries[i];
        if (q && typeof this.gl.deleteQuery === 'function') {
          try {
            this.gl.deleteQuery(q);
          } catch {
            // Context may already be lost
          }
        }
      }
    }
    this.queries = [];
    this.inFlight.fill(0);
    this.activeQueryOpen = false;
    this.gl = null;
    this.ext = null;
    this.supported = false;
    this.lastGpuMs = null;
  }
}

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
  private worstCpuFrameMs = 0;
  private worstFrameSubsystem = 'none';
  private longTaskCount = 0;
  private longTasksOver50ms = 0;
  private lastLongTaskMs = 0;
  private cpuOver16_67ms = 0;
  private totalFramesRecorded = 0;
  private readonly measures = new Map<string, number>();
  private readonly initTotals = new Map<string, number>();
  private readonly starts = new Map<string, number>();
  private readonly buckets = new Map<string, RollingBucket>();
  private readonly frameIntervalBucket = new RollingBucket();
  private gpuMemory: GpuMemorySnapshot | null = null;
  private jsMemory: JsMemorySnapshot | null = null;
  private lastGpuMs: number | null = null;
  private gpuSupported = false;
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
      this.measures.set('frameInterval', intervalMs);
    }
  }

  public setGpuTimingState(supported: boolean, lastGpuMs: number | null): void {
    this.gpuSupported = supported;
    if (lastGpuMs !== null) {
      this.lastGpuMs = lastGpuMs;
      this.recordSample('gpuFrame', lastGpuMs);
    } else if (!supported) {
      this.lastGpuMs = null;
    }
  }

  public recordGpuMemory(snap: GpuMemorySnapshot): void {
    this.gpuMemory = snap;
  }

  public refreshJsMemory(): JsMemorySnapshot | null {
    this.jsMemory = sampleJsHeapMemory();
    return this.jsMemory;
  }

  public recordFrame(cpuFrameMs: number, dominantSubsystem: string, drawCalls: number): void {
    this.totalFramesRecorded += 1;
    if (cpuFrameMs > 16.67) {
      this.cpuOver16_67ms += 1;
    }
    this.recordSample('mainLoop', cpuFrameMs);
    if (cpuFrameMs > this.worstCpuFrameMs) {
      this.worstCpuFrameMs = cpuFrameMs;
      this.worstFrameSubsystem = `${dominantSubsystem} (calls=${drawCalls})`;
    }
    if (IS_DEV && cpuFrameMs >= 50) {
      const now = performance.now();
      if (now - this.lastLogTs > 500) {
        this.lastLogTs = now;
        console.warn(
          `[Perf] Slow CPU frame ${cpuFrameMs.toFixed(1)} ms | dominant=${dominantSubsystem} | calls=${drawCalls}`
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
    categories.frameInterval = intervalStats;

    // Report actual requestAnimationFrame interval percentiles (real pacing), NOT CPU tick time
    const hasIntervals = intervalStats.count > 0;
    const avgFrameMs = hasIntervals ? intervalStats.avgMs : mainStats?.avgMs ?? 0;
    const p50FrameMs = hasIntervals ? intervalStats.p50Ms : mainStats?.p50Ms ?? 0;
    const p95FrameMs = hasIntervals ? intervalStats.p95Ms : mainStats?.p95Ms ?? 0;
    const p99FrameMs = hasIntervals ? intervalStats.p99Ms : mainStats?.p99Ms ?? 0;
    const worstFrameMs = hasIntervals
      ? intervalStats.maxMs
      : Number(this.worstCpuFrameMs.toFixed(2));
    const avgFps =
      intervalStats.avgMs > 0.1
        ? Number((1000 / intervalStats.avgMs).toFixed(1))
        : mainStats && mainStats.avgMs > 0.1
        ? Math.min(60, Number((1000 / mainStats.avgMs).toFixed(1)))
        : 60;

    return {
      avgFps,
      avgFrameMs,
      p50FrameMs,
      p95FrameMs,
      p99FrameMs,
      worstFrameMs,
      avgCpuFrameMs: mainStats?.avgMs ?? 0,
      p95CpuFrameMs: mainStats?.p95Ms ?? 0,
      worstCpuFrameMs: Number(this.worstCpuFrameMs.toFixed(2)),
      worstFrameSubsystem: this.worstFrameSubsystem,
      longTaskCount: this.longTaskCount,
      longTasksOver50ms: this.longTasksOver50ms,
      lastLongTaskMs: Number(this.lastLongTaskMs.toFixed(2)),
      framesOver16_67ms: hasIntervals ? intervalStats.overBudgetCount : this.cpuOver16_67ms,
      framesOver33_33ms: hasIntervals ? intervalStats.over33MsCount : mainStats?.over33MsCount ?? 0,
      cpuOver16_67ms: this.cpuOver16_67ms,
      totalFramesRecorded: this.totalFramesRecorded,
      gpuMs: this.lastGpuMs !== null ? Number(this.lastGpuMs.toFixed(2)) : null,
      gpuSupported: this.gpuSupported,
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
    this.lastGpuMs = null;
  }
}
