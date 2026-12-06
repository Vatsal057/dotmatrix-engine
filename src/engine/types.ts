/** Shared types. This module must stay free of DOM / WebGL imports so Node tests can use it. */

export type Rgb = [number, number, number];
export type Rgba = [number, number, number, number];

/** Season weights in [spring, summer, autumn, winter] order; always sum to 1. */
export type SeasonWeights = [number, number, number, number];

export type BayerSize = 2 | 4 | 8;

export interface SceneParams {
  /** Season loop length in seconds. Default 21.13. */
  cycle: number;
  /** 0 = auto season cycle, 1..4 = spring..winter held. */
  seasonMode: number;
  /** 0..1 wind intensity. */
  wind: number;
  /** 0..1 swing amplitude. */
  swing: number;
  /** 0..1 water activity (ripples, glitter, fish frequency). */
  water: number;
  /** 0..1 particle density (leaves, snow, sparkles). */
  particles: number;
  /** Multiplier on season transition speed. */
  seasonSpeed: number;
}

export interface RenderSettings {
  /** Dot centre spacing in CSS pixels. */
  spacing: number;
  /** Dot radius (px). Fixed for every dot; luminance never changes it. */
  radius: number;
  /**
   * @deprecated Legacy, ignored since Stage 2: radius is fixed and
   * does not interpolate from minRadius. Kept so saved settings
   * objects still type-check. The Tune panel sets it equal to radius.
   */
  minRadius: number;
  /** Global dot opacity 0..1, the same for every dot. */
  dotOpacity: number;
  /**
   * @deprecated Legacy, ignored since Stage 2: opacity is dotOpacity
   * for every dot and does not interpolate from alphaFloor. Kept so
   * saved settings objects still type-check.
   */
  alphaFloor: number;
  /** Dot edge softness 0..1. */
  softEdge: number;
  /** Glow intensity 0..1. */
  glow: number;
  /** Vignette strength 0..1. */
  vignette: number;
  /** Background colour, CSS hex. */
  background: string;
  /** Additive brightness -1..1. */
  brightness: number;
  /** Contrast 0..2. */
  contrast: number;
  /** Saturation 0..2. */
  saturation: number;
  /** Ordered dither strength 0..1. 0 = off. */
  ditherStrength: number;
  /** Bayer matrix size. */
  ditherSize: BayerSize;
  /** When true and palette mode is on, use nearest-colour quantization. */
  paletteQuantize: boolean;
  /** Palette colours, CSS hex. Used when paletteMode is true. */
  palette: string[];
  /** Use palette quantization instead of original colours. */
  paletteMode: boolean;
  /** Bloom threshold 0..1 and intensity 0..1. */
  bloomThreshold: number;
  bloomIntensity: number;
  /** Haze / blur radius (px, 0 = off) and haze strength 0..1. */
  hazeRadius: number;
  hazeStrength: number;
}

/** One dynamic object state, computed purely from simulation time. */
export interface LeafState { x: number; y: number; angle: number; alpha: number; colour: Rgb; landed: boolean; onWater: boolean }
export interface SnowState { x: number; y: number; size: number; alpha: number }
export interface FishState { x: number; y: number; angle: number; visible: boolean; splash: number }
export interface ButterflyState { x: number; y: number; wing: number; visible: boolean }
export interface SparkleState { x: number; y: number; intensity: number }
export interface RippleEvent { x: number; y: number; startTime: number; maxRadius: number; strength: number }

/**
 * Everything the scene painter needs from the simulation, computed once
 * per frame from simulation time only. Arrays are preallocated by the
 * simulation layer and reused; the painter must not allocate per frame.
 */
export interface SimulationState {
  weights: SeasonWeights;
  windStrength: number;
  leaves: LeafState[];
  snowflakes: SnowState[];
  fish: FishState | null;
  butterfly: ButterflyState | null;
  sparkles: SparkleState[];
  ripples: RippleEvent[];
  snowAmount: number;
  leafLitter: number;
  swingAngle: number;
}

/** A procedural scene. Paints an RGBA buffer; knows nothing about dots. */
export interface Scene {
  readonly id: string;
  readonly name: string;
  /** Build/rebuild cached static fields for a buffer size. Called when size changes. */
  prepare(w: number, h: number): void;
  /** Paint one frame into `out` (w*h*4 RGBA, row-major). Pure function of (t, params, sim). */
  paint(out: Uint8ClampedArray, w: number, h: number, t: number, params: SceneParams, sim: SimulationState): void;
  dispose(): void;
}

export interface EngineStats {
  fps: number;
  frameMs: number;
  dots: number;
  renderer: string;
  width: number;
  height: number;
}
