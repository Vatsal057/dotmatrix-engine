/**
 * Shared post-processing: pure CPU equivalents of the WebGL post passes,
 * with the same formulas and constants as the GLSL shaders.
 *
 * The CPU dot rasterizer works on a float RGB buffer (3 channels per
 * pixel, values in [0, 1] except transiently above 1 after bloom, exactly
 * as the unclamped GLSL arithmetic before the composite pass). The
 * pipeline order matches WebGLRenderer: dots (including the per-dot glow
 * halo, see glowHalo) -> haze -> bloom -> vignette/composite.
 *
 * Constants in this module are the single source of truth for the
 * shared parameters. The GLSL shaders carry the same literal values;
 * tests/post.test.ts parses the shader strings back and compares them
 * to these constants, so the two paths cannot drift silently.
 *
 * Known, inherent divergences from the GPU path (see docs/stage2-rendering.md):
 *  - GPU intermediate targets are RGBA8, so each pass clamps/quantizes
 *    to 8 bits; the CPU keeps float precision until the final byte
 *    conversion. Identical only when values stay in [0, 1] (true at
 *    the defaults, where glow/bloom/haze/vignette are all off).
 *  - CPU post runs at scene resolution (400x497); GPU post runs at
 *    output resolution. Blur radii are in the respective pass's pixels,
 *    so they coincide only when output size equals scene size (dpr 1,
 *    canvas at scene size).
 *  - Dot edge anti-aliasing: the CPU dotCoverage smoothstep has no
 *    extra floor, while DOTS_FRAG adds a 0.75 output-pixel floor
 *    (DOT_EDGE_AA_FLOOR_PX below) to its edge half-width.
 */

import { clamp, clamp01, smoothstep } from "../utils/math";
import type { RenderSettings, Rgb } from "../engine/types";

/** Float RGB buffer: 3 channels per pixel, row-major, values nominally in [0, 1]. */
export type FloatRgbBuffer = Float32Array;

/** 9-tap separable blur weights. Sum is exactly 1. Same literals as BLUR_FRAG. */
export const BLUR_WEIGHTS: readonly number[] = [0.05, 0.09, 0.12, 0.15, 0.18, 0.15, 0.12, 0.09, 0.05];

/** Blur radius (texels) used by the bloom pass. Same literal as WebGLRenderer's bloom blur. */
export const BLOOM_BLUR_RADIUS = 2;

/** Width of the bloom extract smoothstep ramp above the threshold. Same literal as BLOOM_EXTRACT_FRAG. */
export const BLOOM_EXTRACT_EDGE_WIDTH = 0.2;

/** Vignette smoothstep edges in units of aspect-corrected distance from centre. Same literals as COMPOSITE_FRAG. */
export const VIGNETTE_INNER = 0.35;
export const VIGNETTE_OUTER = 0.85;

/** Glow halo shape: sigma = radius * GLOW_SIGMA_FACTOR + GLOW_SIGMA_PAD. Same literals as DOTS_FRAG. */
export const GLOW_SIGMA_FACTOR = 1.6;
export const GLOW_SIGMA_PAD = 1.0;
/** Fraction of the halo that contributes to dot alpha. Same literal as DOTS_FRAG. */
export const GLOW_HALO_ALPHA = 0.6;
/** Halo brightening of the dot colour: colour * (1 + halo * GLOW_BRIGHTEN). Same literal as DOTS_FRAG. */
export const GLOW_BRIGHTEN = 0.5;
/** Glow expansion of the dot quad half-size: radius * (1 + glow * GLOW_SIZE_FACTOR) + GLOW_PAD. Same literals as DOTS_VERT. */
export const GLOW_SIZE_FACTOR = 0.8;
export const GLOW_PAD = 2.0;

/** Extra anti-alias floor (output pixels) on the GPU dot edge half-width. Same literal as DOTS_FRAG. CPU dotCoverage has no such floor. */
export const DOT_EDGE_AA_FLOOR_PX = 0.75;

/**
 * Gaussian-ish glow halo value at distance `dist` from a dot centre.
 * exp(-dist^2 / (2 * sigma^2)) * glow, with sigma from the shared
 * constants. 0 when glow is 0. Matches the `halo` term in DOTS_FRAG.
 */
export function glowHalo(dist: number, radius: number, glow: number): number {
  if (glow <= 0) return 0;
  const sigma = radius * GLOW_SIGMA_FACTOR + GLOW_SIGMA_PAD;
  return Math.exp(-(dist * dist) / (2 * sigma * sigma)) * glow;
}

/** Half-size (in pass pixels) of the region a dot stamps, including the glow halo pad. Matches DOTS_VERT. */
export function dotStampRadius(radius: number, glow: number): number {
  return radius * (1 + glow * GLOW_SIZE_FACTOR) + GLOW_PAD;
}

function sampleAxis(
  src: FloatRgbBuffer,
  w: number,
  h: number,
  x: number,
  y: number,
  horizontal: boolean,
  pos: number,
): [number, number, number] {
  const max = horizontal ? w - 1 : h - 1;
  const p = clamp(pos, 0, max);
  const i0 = Math.floor(p);
  const i1 = Math.min(i0 + 1, max);
  const frac = p - i0;
  const o0 = horizontal ? (y * w + i0) * 3 : (i0 * w + x) * 3;
  const o1 = horizontal ? (y * w + i1) * 3 : (i1 * w + x) * 3;
  const inv = 1 - frac;
  return [
    src[o0]! * inv + src[o1]! * frac,
    src[o0 + 1]! * inv + src[o1 + 1]! * frac,
    src[o0 + 2]! * inv + src[o1 + 2]! * frac,
  ];
}

/**
 * One separable 9-tap blur pass. `radius` scales the tap spacing in
 * texels (as u_radius does in BLUR_FRAG); sampling is clamp-to-edge
 * with linear interpolation between texels, matching LINEAR filtering
 * under CLAMP_TO_EDGE. Returns a fresh buffer; the input is untouched.
 */
export function separableBlur(
  src: FloatRgbBuffer,
  w: number,
  h: number,
  radius: number,
  horizontal: boolean,
): FloatRgbBuffer {
  const out = new Float32Array(w * h * 3);
  const weights = BLUR_WEIGHTS;
  if (horizontal) {
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let r = 0;
        let g = 0;
        let b = 0;
        for (let i = -4; i <= 4; i++) {
          const [sr, sg, sb] = sampleAxis(src, w, h, x, y, true, x + i * radius);
          const wt = weights[i + 4]!;
          r += sr * wt;
          g += sg * wt;
          b += sb * wt;
        }
        const o = (y * w + x) * 3;
        out[o] = r;
        out[o + 1] = g;
        out[o + 2] = b;
      }
    }
  } else {
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let r = 0;
        let g = 0;
        let b = 0;
        for (let i = -4; i <= 4; i++) {
          const [sr, sg, sb] = sampleAxis(src, w, h, x, y, false, y + i * radius);
          const wt = weights[i + 4]!;
          r += sr * wt;
          g += sg * wt;
          b += sb * wt;
        }
        const o = (y * w + x) * 3;
        out[o] = r;
        out[o + 1] = g;
        out[o + 2] = b;
      }
    }
  }
  return out;
}

/**
 * Haze: two separable blurs (horizontal then vertical), mixed back
 * towards the original. Result = blur * strength + original *
 * (1 - strength), matching the two BLUR_FRAG passes in WebGLRenderer
 * (first pass mix 0 = pure blur, second pass mix 1 - hazeStrength).
 * Returns the input unchanged when radius <= 0 or strength <= 0.
 */
export function applyHaze(
  src: FloatRgbBuffer,
  w: number,
  h: number,
  radius: number,
  strength: number,
): FloatRgbBuffer {
  if (radius <= 0 || strength <= 0 || w <= 0 || h <= 0) return src;
  const blurred = separableBlur(separableBlur(src, w, h, radius, true), w, h, radius, false);
  const out = new Float32Array(src.length);
  const s = clamp01(strength);
  for (let i = 0; i < src.length; i++) {
    out[i] = blurred[i]! * s + src[i]! * (1 - s);
  }
  return out;
}

/**
 * Bloom bright-pass extraction: c * smoothstep(threshold,
 * threshold + BLOOM_EXTRACT_EDGE_WIDTH, luma). Matches BLOOM_EXTRACT_FRAG.
 */
export function bloomExtract(
  src: FloatRgbBuffer,
  threshold: number,
): FloatRgbBuffer {
  const out = new Float32Array(src.length);
  for (let i = 0; i < src.length; i += 3) {
    const r = src[i]!;
    const g = src[i + 1]!;
    const b = src[i + 2]!;
    const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    const m = smoothstep(threshold, threshold + BLOOM_EXTRACT_EDGE_WIDTH, luma);
    out[i] = r * m;
    out[i + 1] = g * m;
    out[i + 2] = b * m;
  }
  return out;
}

/**
 * Bloom: extract, blur with BLOOM_BLUR_RADIUS, combine as
 * base + bloom * intensity (unclamped, matching BLOOM_COMBINE_FRAG;
 * clamping happens in the vignette/composite step or byte conversion).
 * Returns the input unchanged when intensity <= 0.
 */
export function applyBloom(
  src: FloatRgbBuffer,
  w: number,
  h: number,
  threshold: number,
  intensity: number,
): FloatRgbBuffer {
  if (intensity <= 0 || w <= 0 || h <= 0) return src;
  const extracted = bloomExtract(src, threshold);
  const blurred = separableBlur(
    separableBlur(extracted, w, h, BLOOM_BLUR_RADIUS, true),
    w,
    h,
    BLOOM_BLUR_RADIUS,
    false,
  );
  const out = new Float32Array(src.length);
  for (let i = 0; i < src.length; i++) {
    out[i] = src[i]! + blurred[i]! * intensity;
  }
  return out;
}

/**
 * Vignette towards the background colour, then clamp to [0, 1].
 * Matches COMPOSITE_FRAG: p = (uv - 0.5) * (aspect, 1),
 * amount = vignette * smoothstep(VIGNETTE_INNER, VIGNETTE_OUTER, |p|).
 * Returns the input unchanged (unclamped) when strength <= 0; callers
 * that need clamping should clamp at byte conversion.
 */
export function applyVignette(
  src: FloatRgbBuffer,
  w: number,
  h: number,
  strength: number,
  background: Rgb,
): FloatRgbBuffer {
  if (strength <= 0 || w <= 0 || h <= 0) return src;
  const out = new Float32Array(src.length);
  const aspect = w / h;
  const s = clamp01(strength);
  for (let y = 0; y < h; y++) {
    const uvY = (y + 0.5) / h - 0.5;
    for (let x = 0; x < w; x++) {
      const uvX = (x + 0.5) / w - 0.5;
      const px = uvX * aspect;
      const d = Math.sqrt(px * px + uvY * uvY);
      const amount = clamp(s * smoothstep(VIGNETTE_INNER, VIGNETTE_OUTER, d), 0, 1);
      const o = (y * w + x) * 3;
      out[o] = clamp01(src[o]! + (background[0] - src[o]!) * amount);
      out[o + 1] = clamp01(src[o + 1]! + (background[1] - src[o + 1]!) * amount);
      out[o + 2] = clamp01(src[o + 2]! + (background[2] - src[o + 2]!) * amount);
    }
  }
  return out;
}

/**
 * Full post chain in WebGL order: haze -> bloom -> vignette.
 * Skips a stage entirely when its settings turn it off, so at the
 * defaults (all post strengths 0) this is the identity. The input
 * buffer is never mutated; a stage that runs returns a fresh buffer.
 */
export function applyPostProcessing(
  src: FloatRgbBuffer,
  w: number,
  h: number,
  settings: RenderSettings,
  background: Rgb,
): FloatRgbBuffer {
  let buf = src;
  buf = applyHaze(buf, w, h, settings.hazeRadius, settings.hazeStrength);
  buf = applyBloom(buf, w, h, settings.bloomThreshold, settings.bloomIntensity);
  buf = applyVignette(buf, w, h, settings.vignette, background);
  return buf;
}

/** Convert a float RGB buffer to RGBA bytes (alpha 255), rounding and clamping like the final display write. */
export function floatRgbToRgbaBytes(src: FloatRgbBuffer, w: number, h: number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    const o = i * 4;
    const s = i * 3;
    out[o] = Math.round(clamp01(src[s]!) * 255);
    out[o + 1] = Math.round(clamp01(src[s + 1]!) * 255);
    out[o + 2] = Math.round(clamp01(src[s + 2]!) * 255);
    out[o + 3] = 255;
  }
  return out;
}
