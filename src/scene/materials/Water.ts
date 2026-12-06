/** Water and sky palettes, water base colour, ripple and glitter helpers.
 * All colours are Rgb in [0, 1]. Palette order is
 * [spring, summer, autumn, winter].
 *
 * Stage 5 separates the water into three independent calculations so
 * each can be tuned on its own: the mirror reflection
 * (`reflectionSourceY` / `reflectionStrength` /
 * `sampleReflectedColour`), the ripple surface
 * (`makeWaterRippleFields` + the `*FromSamples` helpers), and the
 * sunlight glitter (`glitterStrength` / `sunPathGlow`). The scene
 * combines them; none of the helpers reads the scene buffer except
 * `sampleReflectedColour`, which samples already-painted rows. */
import type { Rgb, SeasonWeights } from "../../engine/types";
import { clamp01, TAU } from "../../utils/math";
import { blend4, blendRgb } from "../../utils/interpolation";
import { hash2 } from "../../utils/hash";
import { makeNoiseField, sampleFieldWrap } from "../../utils/noise";

/**
 * Horizontal centre of the sun glitter path, as a fraction of the
 * frame width. Measured from the reference frames (active area
 * 720x892): the bright glitter patch in the water band centroids at
 * x = 0.30-0.32 of width in the summer/autumn frames, with most
 * bright pixels in x = 0.20-0.40. It is centre-left, not far left.
 */
export const SUN_PATH_CENTRE_FRACTION = 0.32;

export interface WaterPalette {
  waterTop: Rgb;
  waterDeep: Rgb;
  skyHor: Rgb;
}

// Stage 8 palettes, tuned towards measured reference dot-pixel
// water means: summer (74, 127, 115), spring (72, 121, 113),
// autumn (78, 114, 104), winter (75, 87, 104) — turquoise/teal
// with strong green, deeper and less pale-grey than before; winter
// is a cold blue-grey, distinctly darker than the other seasons.
export const WATER_PALETTES: [WaterPalette, WaterPalette, WaterPalette, WaterPalette] = [
  { waterTop: [0.3, 0.52, 0.55], waterDeep: [0.1, 0.34, 0.42], skyHor: [0.8, 0.87, 0.9] },
  { waterTop: [0.18, 0.46, 0.5], waterDeep: [0.06, 0.3, 0.38], skyHor: [0.78, 0.86, 0.89] },
  { waterTop: [0.26, 0.44, 0.42], waterDeep: [0.1, 0.3, 0.34], skyHor: [0.82, 0.82, 0.78] },
  { waterTop: [0.42, 0.54, 0.62], waterDeep: [0.18, 0.32, 0.42], skyHor: [0.88, 0.9, 0.92] },
];

/** Weighted blend of the four seasonal water palettes. */
export function blendWaterPalette(weights: SeasonWeights): WaterPalette {
  const pick = (get: (p: WaterPalette) => Rgb, ch: 0 | 1 | 2): number =>
    blend4(weights, [
      get(WATER_PALETTES[0])[ch],
      get(WATER_PALETTES[1])[ch],
      get(WATER_PALETTES[2])[ch],
      get(WATER_PALETTES[3])[ch],
    ]);
  const channel = (get: (p: WaterPalette) => Rgb): Rgb => [
    pick(get, 0),
    pick(get, 1),
    pick(get, 2),
  ];
  return {
    waterTop: channel((p) => p.waterTop),
    waterDeep: channel((p) => p.waterDeep),
    skyHor: channel((p) => p.skyHor),
  };
}

export interface SkyPalette {
  skyTop: Rgb;
  skyMid: Rgb;
  skyHor: Rgb;
  sun: Rgb;
}

// Stage 8: summer sky slightly deeper (canopy gaps were washing
// pale blue-grey against the vivid reference canopy), winter sky
// slightly deeper/ colder so bare branches and snowfall read
// against it instead of a near-white wash. Spring stays the
// brightest sky, autumn the warmest.
export const SKY_PALETTES: [SkyPalette, SkyPalette, SkyPalette, SkyPalette] = [
  { skyTop: [0.45, 0.65, 0.85], skyMid: [0.65, 0.78, 0.9], skyHor: [0.82, 0.88, 0.9], sun: [1, 0.95, 0.8] },
  { skyTop: [0.34, 0.58, 0.82], skyMid: [0.48, 0.7, 0.85], skyHor: [0.68, 0.8, 0.84], sun: [1, 0.93, 0.75] },
  { skyTop: [0.5, 0.62, 0.78], skyMid: [0.72, 0.76, 0.8], skyHor: [0.86, 0.82, 0.74], sun: [1, 0.88, 0.65] },
  { skyTop: [0.55, 0.64, 0.76], skyMid: [0.7, 0.76, 0.82], skyHor: [0.84, 0.87, 0.9], sun: [1, 0.97, 0.88] },
];

/** Weighted blend of the four seasonal sky palettes. */
export function blendSkyPalette(weights: SeasonWeights): SkyPalette {
  const pick = (get: (p: SkyPalette) => Rgb, ch: 0 | 1 | 2): number =>
    blend4(weights, [
      get(SKY_PALETTES[0])[ch],
      get(SKY_PALETTES[1])[ch],
      get(SKY_PALETTES[2])[ch],
      get(SKY_PALETTES[3])[ch],
    ]);
  const channel = (get: (p: SkyPalette) => Rgb): Rgb => [
    pick(get, 0),
    pick(get, 1),
    pick(get, 2),
  ];
  return {
    skyTop: channel((p) => p.skyTop),
    skyMid: channel((p) => p.skyMid),
    skyHor: channel((p) => p.skyHor),
    sun: channel((p) => p.sun),
  };
}

/**
 * Water colour at `depth` in [0, 1]: 0 is the far shore (waterTop),
 * 1 is the near edge (waterDeep).
 */
export function waterBase(depth: number, palette: WaterPalette): Rgb {
  return blendRgb(palette.waterTop, palette.waterDeep, clamp01(depth));
}

/** Sine-based ripple grain in [0, 1]; x, y are pixels, t is seconds.
 * Kept for compatibility; the scene now uses the cached ripple
 * fields below for its surface texture. */
export function rippleGrain(x: number, y: number, t: number): number {
  const a = Math.sin(x * 0.9 + y * 0.4 + t * 2.0);
  const b = Math.sin(x * 0.23 - y * 0.7 + t * 1.3);
  const c = Math.sin((x + y) * 0.11 + t * 0.8);
  return clamp01(0.5 + 0.22 * a + 0.18 * b + 0.1 * c);
}

// ---------------------------------------------------------------------------
// Reflection: mirror the painted environment above the waterline.
// ---------------------------------------------------------------------------

/**
 * Source row (in the already-painted upper half) reflected at water
 * row `y`, where `waterYpx` is the waterline row and `bankYpx` the
 * near-shore row for this column. The mirror compresses with depth:
 * rows just below the waterline mirror rows just above it (the
 * treeline / near-shore environment, compression 0.55), while
 * deeper rows mirror progressively higher rows (compression 1.0),
 * so the reflected canopy/sky stretches with depth instead of
 * repeating the same few rows. Returns a float row; the caller
 * samples around it. Clamped to the painted rows above the water.
 */
export function reflectionSourceY(y: number, waterYpx: number, bankYpx: number): number {
  const d = y - waterYpx;
  if (d <= 0) return waterYpx - 1;
  const depth = clamp01(d / Math.max(1, bankYpx - waterYpx));
  const compression = 0.55 + 0.45 * depth;
  return Math.max(0, waterYpx - 1 - d * compression);
}

/**
 * How much of the reflected colour shows at `depth` in [0, 1]
 * (0 = far shore, 1 = near edge), modulated by the ripple surface
 * value `ripple` in [0, 1]. Far water is the most reflective (sky /
 * treeline mirror); near water shows more of its own deep colour.
 */
export function reflectionStrength(depth: number, ripple: number): number {
  return clamp01((0.62 - 0.24 * clamp01(depth)) * (0.85 + 0.15 * clamp01(ripple)));
}

/**
 * Far-shore haze amount in [0, 1]: strongest right at the waterline,
 * fading out by depth 0.22. Haze mixes the water towards the horizon
 * sky colour and softens the treeline/waterline boundary.
 */
export function waterHazeAmount(depth: number): number {
  return clamp01((0.22 - clamp01(depth)) / 0.22) * 0.3;
}

/**
 * Reflected colour at scene-buffer row `srcY` (float) and column
 * `srcX`, sampled from the already-painted rows of `out` (RGBA
 * bytes, width `w`). A weighted 3-row vertical sample softens the
 * mirror slightly without erasing reflected shapes; rows at or
 * below the waterline are never sampled.
 */
export function sampleReflectedColour(
  out: Uint8ClampedArray,
  w: number,
  srcX: number,
  srcY: number,
  waterYpx: number,
): Rgb {
  const cx = Math.min(w - 1, Math.max(0, Math.round(srcX)));
  const last = Math.max(0, Math.floor(waterYpx) - 1);
  let r = 0;
  let g = 0;
  let b = 0;
  let weightSum = 0;
  const rows: Array<[number, number]> = [
    [Math.round(srcY), 0.5],
    [Math.round(srcY) - 1, 0.3],
    [Math.round(srcY) + 1, 0.2],
  ];
  for (const [sy, weight] of rows) {
    if (sy < 0 || sy > last) continue;
    const o = (sy * w + cx) * 4;
    r += (out[o] / 255) * weight;
    g += (out[o + 1] / 255) * weight;
    b += (out[o + 2] / 255) * weight;
    weightSum += weight;
  }
  if (weightSum <= 0) return [0.78, 0.86, 0.89];
  return [r / weightSum, g / weightSum, b / weightSum];
}

// ---------------------------------------------------------------------------
// Ripple surface: two cached noise scales, sampled with time offsets.
// ---------------------------------------------------------------------------

export interface WaterRippleFields {
  /** Long swell: slow along x, faster along y — horizontal streaks. */
  swell: Float32Array;
  /** Fine grain: finer in both axes, still horizontally elongated. */
  fine: Float32Array;
}

/** Fixed-seed ripple fields for a w x h buffer, all in [0, 1]. */
export function makeWaterRippleFields(w: number, h: number): WaterRippleFields {
  return {
    swell: makeNoiseField(w, h, 64, 8, 911),
    fine: makeNoiseField(w, h, 20, 4, 912),
  };
}

/**
 * Ripple field samples at (x, y) with time-varying offsets: the two
 * scales drift in opposite horizontal directions, so the surface
 * moves without any per-frame field rebuild. Deterministic for a
 * fixed (x, y, t). Returns [swell, fine], each in [0, 1].
 */
export function waterRippleSamples(
  fields: WaterRippleFields,
  w: number,
  h: number,
  x: number,
  y: number,
  t: number,
): [number, number] {
  const s = sampleFieldWrap(fields.swell, w, h, x + t * 7, y + t * 1.5);
  const f = sampleFieldWrap(fields.fine, w, h, x - t * 11, y + t * 3);
  return [s, f];
}

/**
 * Horizontal distortion in pixels from ripple samples, for the
 * reflected source column. Amplitude grows with depth, so reflected
 * shapes stay recognisable near the waterline and break up
 * progressively deeper down. `activity` in [0, 1] is the water param.
 */
export function rippleOffsetFromSamples(
  swell: number,
  fine: number,
  depth: number,
  activity: number,
): number {
  const amp = (2 + 9 * Math.pow(clamp01(depth), 1.5)) * (0.35 + 0.65 * clamp01(activity));
  return ((swell - 0.5) * 1.4 + (fine - 0.5) * 0.7) * amp;
}

/** Ripple surface value in [0, 1] from the two scale samples. */
export function rippleSurfaceFromSamples(swell: number, fine: number): number {
  return clamp01(0.55 * swell + 0.45 * fine);
}

// ---------------------------------------------------------------------------
// Glitter: sun path + per-dot twinkle, separate from reflection/ripple.
// ---------------------------------------------------------------------------

/**
 * Sun glitter strength in [0, 1] at pixel (x, y): a glitter path
 * centred on `sunX` (pixels) that widens with `depth` (the path
 * sigma grows from 5% to 16% of `width`), with a deterministic
 * per-cell twinkle phase. The phase is quantised to 3x2px cells so
 * a twinkling patch is wide enough for the 3px dot grid to sample
 * it: glitter is visible in the dot renders, not only in the scene
 * buffer. `depth` and `width` default to the old far-left path
 * behaviour's shape for callers that pass only (x, y, t, sunX).
 */
export function glitterStrength(
  x: number,
  y: number,
  t: number,
  sunX: number,
  depth = 0,
  width = 400,
): number {
  const sigma = (0.05 + 0.11 * clamp01(depth)) * Math.max(1, width);
  const dx = x - sunX;
  const falloff = Math.exp(-(dx * dx) / (2 * sigma * sigma));
  const phase = hash2(Math.floor(x / 3), Math.floor(y / 2), 917);
  const pulse = Math.pow(0.5 + 0.5 * Math.sin(t * 3.2 + phase * TAU), 3);
  const shimmer = 0.5 + 0.5 * Math.sin(t * 1.3 + y * 0.22 + phase * 3);
  return clamp01(falloff * (0.12 + 0.88 * pulse * (0.35 + 0.65 * shimmer)));
}

/**
 * Broad sun-path brightening in [0, 1], separate from the twinkling
 * sparkles: a soft warm band under the glitter path, wider and
 * slightly weaker with depth, so the path reads even between
 * twinkles.
 */
export function sunPathGlow(x: number, sunX: number, depth: number, width: number): number {
  const sigma = (0.09 + 0.16 * clamp01(depth)) * Math.max(1, width);
  const dx = x - sunX;
  const falloff = Math.exp(-(dx * dx) / (2 * sigma * sigma));
  return falloff * 0.28 * (1 - 0.25 * clamp01(depth));
}
