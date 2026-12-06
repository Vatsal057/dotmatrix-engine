/**
 * DotMatrixEngine: owns the clock, scene, simulation, scene buffer and
 * renderer, and drives the requestAnimationFrame loop. Main-thread
 * rendering is the only path; the worker in src/workers/ is optional
 * and nothing here depends on it.
 */
import { Clock } from "./clock";
import {
  DEFAULT_SCENE_HEIGHT,
  DEFAULT_SCENE_WIDTH,
  defaultRenderSettings,
  DEFAULT_SCENE_PARAMS,
} from "./config";
import type {
  EngineStats,
  RenderSettings,
  Scene,
  SceneParams,
  SeasonWeights,
  SimulationState,
} from "./types";
import { createSimulation, type Simulation } from "../simulation/index";
import { LakesideScene } from "../scene/LakesideScene";
import { WebGLRenderer } from "../rendering/WebGLRenderer";
import { CanvasFallback } from "../rendering/CanvasFallback";
import { paintDotsToBuffer } from "../rendering/DotMask";

export type RendererKind = "webgl" | "canvas";

export interface EngineOptions {
  scene?: Scene;
  simulation?: Simulation;
  settings?: Partial<RenderSettings>;
  params?: Partial<SceneParams>;
  sceneWidth?: number;
  sceneHeight?: number;
}

type Renderer = WebGLRenderer | CanvasFallback;

/**
 * Pure, DOM-free frame pipeline: simulation -> scene paint -> dot
 * rasterization. Used by DotMatrixEngine.exportFrame and by unit tests
 * without a canvas. Allocates a fresh scene buffer and a fresh dot
 * buffer on every call; deterministic for fixed inputs.
 */
export function buildFrame(
  scene: Scene,
  simulation: Simulation,
  settings: RenderSettings,
  params: SceneParams,
  w: number,
  h: number,
  t: number,
): Uint8ClampedArray {
  const sceneBuffer = new Uint8ClampedArray(w * h * 4);
  const sim: SimulationState = simulation.update(t, params, w, h);
  scene.paint(sceneBuffer, w, h, t, params, sim);
  return paintDotsToBuffer(sceneBuffer, w, h, settings);
}

export class DotMatrixEngine {
  readonly clock = new Clock();
  readonly scene: Scene;
  readonly simulation: Simulation;
  settings: RenderSettings;
  params: SceneParams;
  readonly rendererKind: RendererKind;
  stats: EngineStats = { fps: 0, frameMs: 0, dots: 0, renderer: "canvas", width: 0, height: 0 };
  onStats?: (s: EngineStats) => void;
  onFrame?: (t: number) => void;

  loop = true;
  fpsCap = 0;

  private canvas: HTMLCanvasElement;
  private renderer: Renderer;
  private buffer: Uint8ClampedArray;
  private sceneWidth: number;
  private sceneHeight: number;
  private cssWidth: number;
  private cssHeight: number;
  private dpr = 1;
  private rafId: number | null = null;
  private lastDrawNow: number | null = null;
  private lastStatsAt = 0;
  private disposed = false;
  private frameMsEma = 0;
  private fpsEma = 0;

  constructor(canvas: HTMLCanvasElement, opts: EngineOptions = {}) {
    this.canvas = canvas;
    this.scene = opts.scene ?? new LakesideScene();
    this.simulation = opts.simulation ?? createSimulation();
    this.settings = { ...defaultRenderSettings(), ...(opts.settings ?? {}) };
    this.params = { ...DEFAULT_SCENE_PARAMS, ...(opts.params ?? {}) };
    this.sceneWidth = Math.max(1, Math.floor(opts.sceneWidth ?? DEFAULT_SCENE_WIDTH));
    this.sceneHeight = Math.max(1, Math.floor(opts.sceneHeight ?? DEFAULT_SCENE_HEIGHT));
    this.buffer = new Uint8ClampedArray(this.sceneWidth * this.sceneHeight * 4);
    this.cssWidth = this.sceneWidth;
    this.cssHeight = this.sceneHeight;

    let renderer: Renderer | null = null;
    let kind: RendererKind = "canvas";
    if (WebGLRenderer.isSupported()) {
      try {
        renderer = new WebGLRenderer(canvas);
        kind = "webgl";
      } catch {
        renderer = null;
      }
    }
    if (!renderer) {
      renderer = new CanvasFallback(canvas);
      kind = "canvas";
    }
    this.renderer = renderer;
    this.rendererKind = kind;
    this.stats.renderer = kind;
    this.stats.width = this.sceneWidth;
    this.stats.height = this.sceneHeight;
    this.scene.prepare(this.sceneWidth, this.sceneHeight);
    this.renderOnce(0);
  }

  get time(): number {
    return this.clock.elapsed;
  }

  get playing(): boolean {
    return this.clock.playing;
  }

  get weights(): SeasonWeights {
    const w = this.simulation.state.weights;
    return [w[0], w[1], w[2], w[3]];
  }

  get width(): number {
    return this.sceneWidth;
  }

  get height(): number {
    return this.sceneHeight;
  }

  play(): void {
    if (this.disposed) return;
    this.clock.play();
    this.startLoop();
  }

  pause(): void {
    this.clock.pause();
    this.stopLoop();
  }

  /** Pause, rewind to 0 and render frame 0. */
  stop(): void {
    this.pause();
    this.clock.seek(0);
    this.renderOnce(0);
  }

  /** Seek; wraps into [0, cycle) when looping is on. Renders the new frame. */
  seek(t: number): void {
    const target = this.wrapTime(t);
    this.clock.seek(target);
    this.renderOnce(target);
  }

  setSpeed(s: number): void {
    this.clock.setSpeed(Number.isFinite(s) && s > 0 ? s : 1);
  }

  setLoop(b: boolean): void {
    this.loop = b;
    if (b) {
      const wrapped = this.wrapTime(this.clock.elapsed);
      this.clock.seek(wrapped);
    }
  }

  /** 0 = uncapped. When capped, the clock still advances in real time but draws are skipped until the cap interval elapses. */
  setFpsCap(fps: number): void {
    this.fpsCap = Number.isFinite(fps) && fps > 0 ? fps : 0;
    this.lastDrawNow = null;
  }

  setSettings(p: Partial<RenderSettings>): void {
    this.settings = { ...this.settings, ...p };
    if (!this.disposed) this.renderOnce(this.clock.elapsed);
  }

  setParams(p: Partial<SceneParams>): void {
    this.params = { ...this.params, ...p };
    if (!this.disposed) this.renderOnce(this.clock.elapsed);
  }

  /** Resize the renderer output. The scene buffer size is unchanged. */
  resize(cssWidth: number, cssHeight: number, dpr?: number): void {
    if (this.disposed) return;
    this.cssWidth = Math.max(1, cssWidth);
    this.cssHeight = Math.max(1, cssHeight);
    this.dpr =
      dpr !== undefined && Number.isFinite(dpr) && dpr > 0
        ? dpr
        : typeof window !== "undefined" && window.devicePixelRatio
          ? window.devicePixelRatio
          : 1;
    this.renderer.resize(this.cssWidth, this.cssHeight, this.dpr);
    this.updateDotCount();
    this.renderOnce(this.clock.elapsed);
  }

  /** Change the logical scene resolution: reallocates the buffer and re-prepares the scene. */
  setSceneSize(w: number, h: number): void {
    const nw = Math.max(1, Math.floor(w));
    const nh = Math.max(1, Math.floor(h));
    if (nw === this.sceneWidth && nh === this.sceneHeight) return;
    this.sceneWidth = nw;
    this.sceneHeight = nh;
    this.buffer = new Uint8ClampedArray(nw * nh * 4);
    this.scene.prepare(nw, nh);
    this.stats.width = nw;
    this.stats.height = nh;
    if (!this.disposed) this.renderOnce(this.clock.elapsed);
  }

  /** Simulate, paint and draw one frame at time t. Updates stats. */
  renderOnce(t: number): void {
    if (this.disposed) return;
    const start =
      typeof performance !== "undefined" ? performance.now() : Date.now();
    const sim = this.simulation.update(t, this.params, this.sceneWidth, this.sceneHeight);
    this.scene.paint(this.buffer, this.sceneWidth, this.sceneHeight, t, this.params, sim);
    this.renderer.render(this.buffer, this.sceneWidth, this.sceneHeight, this.settings);
    const end = typeof performance !== "undefined" ? performance.now() : Date.now();
    const ms = Math.max(0, end - start);
    this.frameMsEma = this.frameMsEma === 0 ? ms : this.frameMsEma * 0.9 + ms * 0.1;
    this.stats.frameMs = this.frameMsEma;
    this.updateDotCount();
    this.onFrame?.(t);
  }

  /**
   * Deterministic offline render of the dot-matrix image at scene
   * resolution, using the same CPU dot code as the Canvas fallback.
   * Does not touch the live scene buffer or the display canvas.
   */
  exportFrame(
    t: number,
    settingsOverride?: Partial<RenderSettings>,
  ): { data: Uint8ClampedArray; width: number; height: number } {
    const settings = settingsOverride
      ? { ...this.settings, ...settingsOverride }
      : this.settings;
    const data = buildFrame(
      this.scene,
      this.simulation,
      settings,
      this.params,
      this.sceneWidth,
      this.sceneHeight,
      t,
    );
    return { data, width: this.sceneWidth, height: this.sceneHeight };
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.stopLoop();
    this.clock.pause();
    this.scene.dispose();
    this.renderer.dispose();
  }

  // -- loop ---------------------------------------------------------------

  private startLoop(): void {
    if (this.rafId !== null || this.disposed) return;
    const tickHandler = (now: number) => {
      this.rafId = null;
      if (this.disposed || !this.clock.playing) return;
      let t = this.clock.tick(now);
      if (this.loop) {
        t = this.wrapTime(t);
        this.clock.elapsed = t;
      }
      const interval = this.fpsCap > 0 ? 1000 / this.fpsCap : 0;
      const due =
        interval <= 0 ||
        this.lastDrawNow === null ||
        now - this.lastDrawNow >= interval;
      if (due) {
        if (this.lastDrawNow !== null && now > this.lastDrawNow) {
          const dt = (now - this.lastDrawNow) / 1000;
          if (dt > 0) {
            const fps = 1 / dt;
            this.fpsEma = this.fpsEma === 0 ? fps : this.fpsEma * 0.9 + fps * 0.1;
            this.stats.fps = this.fpsEma;
          }
        }
        this.lastDrawNow = now;
        this.renderOnce(t);
        this.maybeEmitStats(now);
      }
      if (!this.disposed && this.clock.playing) {
        this.rafId = requestAnimationFrame(tickHandler);
      }
    };
    this.rafId = requestAnimationFrame(tickHandler);
  }

  private stopLoop(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.lastDrawNow = null;
  }

  private maybeEmitStats(now: number): void {
    if (!this.onStats) return;
    if (now - this.lastStatsAt < 250 && this.lastStatsAt !== 0) return;
    this.lastStatsAt = now;
    this.onStats({ ...this.stats });
  }

  private wrapTime(t: number): number {
    if (!this.loop) return Math.max(0, t);
    const cycle = this.params.cycle;
    if (!Number.isFinite(cycle) || cycle <= 0) return Math.max(0, t);
    const wrapped = t % cycle;
    return wrapped < 0 ? wrapped + cycle : wrapped;
  }

  private updateDotCount(): void {
    // Same grid rule as generateDotGrid (centres at spacing/2 + k*spacing),
    // counted arithmetically so stats never allocate a grid per frame.
    const spacing = this.settings.spacing;
    const outW = Math.max(1, Math.round(this.cssWidth * this.dpr));
    const outH = Math.max(1, Math.round(this.cssHeight * this.dpr));
    const countAxis = (size: number): number => {
      if (spacing <= 0 || size <= spacing / 2) return 0;
      return Math.ceil((size - spacing / 2) / spacing);
    };
    this.stats.dots = countAxis(outW) * countAxis(outH);
  }
}
