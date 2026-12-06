/**
 * Dot grid, dot coverage, colour grading, and the CPU dot rasterizer.
 * Pure, no DOM. Channels are floats in [0, 1] except in the RGBA buffers,
 * where they are bytes in [0, 255].
 */

import { clamp, clamp01, smoothstep } from "../utils/math";
import type { RenderSettings, Rgb } from "../engine/types";
import { applyDither } from "./Dithering";
import { paletteFromCss, quantizeRgb } from "./Palette";
import {
  applyPostProcessing,
  dotStampRadius,
  floatRgbToRgbaBytes,
  GLOW_BRIGHTEN,
  GLOW_HALO_ALPHA,
  glowHalo,
} from "./Post";

/**
 * Coverage of a point at distance `dist` from a dot centre.
 * 1 well inside the dot, 0 well outside, with a smoothstep falloff centred
 * on the radius. The falloff half-width is radius * softEdge, so a softer
 * edge covers more just outside the nominal radius. Radius 0 covers nothing.
 */
export function dotCoverage(dist: number, radius: number, softEdge: number): number {
  if (radius <= 0 || dist < 0) return 0;
  const edge = clamp01(softEdge);
  if (edge <= 0) return dist < radius ? 1 : 0;
  const halfW = radius * edge;
  return 1 - smoothstep(radius - halfW, radius + halfW, dist);
}

/** Grid cell containing point (x, y) for a grid of the given spacing and origin offset. */
export function gridCell(x: number, y: number, spacing: number, offsetX = 0, offsetY = 0): [number, number] {
  if (spacing <= 0) return [0, 0];
  return [Math.floor((x - offsetX) / spacing), Math.floor((y - offsetY) / spacing)];
}

export interface DotGrid {
  /** Interleaved [x, y] dot centres, row-major. */
  positions: Float32Array;
  count: number;
  cols: number;
  rows: number;
}

/**
 * Fixed square dot grid for a buffer of the given size. Centres sit at
 * spacing/2 + k * spacing in each axis (offset by 0, 0), so the grid is
 * stable across frames for fixed settings and size.
 */
export function generateDotGrid(settings: RenderSettings, width: number, height: number): DotGrid {
  const spacing = settings.spacing;
  if (spacing <= 0 || width <= 0 || height <= 0) {
    return { positions: new Float32Array(0), count: 0, cols: 0, rows: 0 };
  }
  const xs: number[] = [];
  for (let x = spacing / 2; x < width; x += spacing) xs.push(x);
  const ys: number[] = [];
  for (let y = spacing / 2; y < height; y += spacing) ys.push(y);
  const cols = xs.length;
  const rows = ys.length;
  const positions = new Float32Array(cols * rows * 2);
  let i = 0;
  for (const y of ys) {
    for (const x of xs) {
      positions[i++] = x;
      positions[i++] = y;
    }
  }
  return { positions, count: cols * rows, cols, rows };
}

/**
 * Grade a colour exactly as the WebGL grade pass does: add brightness, apply
 * contrast about 0.5, then mix towards luminance by saturation, then clamp.
 * Inputs and outputs are floats in [0, 1].
 */
export function gradeRgb(r: number, g: number, b: number, settings: RenderSettings): Rgb {
  let cr = r + settings.brightness;
  let cg = g + settings.brightness;
  let cb = b + settings.brightness;
  cr = (cr - 0.5) * settings.contrast + 0.5;
  cg = (cg - 0.5) * settings.contrast + 0.5;
  cb = (cb - 0.5) * settings.contrast + 0.5;
  const luma = 0.2126 * cr + 0.7152 * cg + 0.0722 * cb;
  const s = settings.saturation;
  cr = luma + (cr - luma) * s;
  cg = luma + (cg - luma) * s;
  cb = luma + (cb - luma) * s;
  return [clamp01(cr), clamp01(cg), clamp01(cb)];
}

/**
 * CPU dot rasterizer: paint the scene buffer as circular dots into a fresh
 * RGBA buffer over the background colour.
 *
 * For each grid dot, the scene colour is sampled at the dot centre (nearest
 * pixel), graded, Bayer-dithered (anchored on the dot's grid cell) when
 * ditherStrength > 0, and nearest-colour quantized when paletteQuantize and
 * paletteMode are both on. Radius and opacity are fixed by settings
 * for every dot: luminance changes only the dot's colour, never its
 * size or coverage. Each dot is stamped as a filled circle with a
 * soft edge (plus the shared glow halo when glow > 0, same formula
 * as DOTS_FRAG); dark gaps between dots keep the background colour.
 * After stamping, the shared post chain (Post.ts: haze -> bloom ->
 * vignette, same order and parameters as WebGLRenderer) runs over
 * the float buffer before conversion to bytes. Deterministic: the
 * same inputs always produce identical bytes. No allocation happens
 * inside the per-dot or per-pixel loops beyond the buffers themselves.
 */
export function paintDotsToBuffer(
  scene: Uint8ClampedArray,
  w: number,
  h: number,
  settings: RenderSettings,
): Uint8ClampedArray {
  if (w <= 0 || h <= 0) return new Uint8ClampedArray(0);

  const bg = paletteFromCss([settings.background])[0] ?? ([0, 0, 0] as Rgb);
  // Float RGB buffer (3 channels), seeded with the background colour.
  // Stamping and post-processing happen in float space; bytes are
  // produced once, at the end, by floatRgbToRgbaBytes.
  const floatBuf = new Float32Array(w * h * 3);
  for (let i = 0; i < w * h; i++) {
    const o = i * 3;
    floatBuf[o] = bg[0];
    floatBuf[o + 1] = bg[1];
    floatBuf[o + 2] = bg[2];
  }

  const grid = generateDotGrid(settings, w, h);

  const palette = settings.paletteQuantize && settings.paletteMode ? paletteFromCss(settings.palette) : [];
  const useQuantize = settings.paletteQuantize && settings.paletteMode;
  const useDither = settings.ditherStrength > 0;
  const ditherSize = settings.ditherSize;
  const ditherStrength = settings.ditherStrength;
  const softEdge = settings.softEdge;
  // Fixed geometry: radius and opacity do not vary with luminance.
  // minRadius / alphaFloor are legacy settings and are ignored.
  const radius = settings.radius;
  const dotOpacity = settings.dotOpacity;
  const glow = settings.glow;
  const stampRadius = dotStampRadius(radius, glow);
  const sceneLen = scene.length;

  for (let d = 0; d < grid.count; d++) {
    const cx = grid.positions[d * 2]!;
    const cy = grid.positions[d * 2 + 1]!;
    const col = d % grid.cols;
    const row = Math.floor(d / grid.cols);

    // Nearest-pixel sample at the dot centre.
    const px = clamp(Math.floor(cx), 0, w - 1);
    const py = clamp(Math.floor(cy), 0, h - 1);
    const si = (py * w + px) * 4;
    let r = si < sceneLen ? scene[si]! / 255 : 0;
    let g = si + 1 < sceneLen ? scene[si + 1]! / 255 : 0;
    let b = si + 2 < sceneLen ? scene[si + 2]! / 255 : 0;

    const graded = gradeRgb(r, g, b, settings);
    r = graded[0];
    g = graded[1];
    b = graded[2];

    if (useDither) {
      const dithered = applyDither(r, g, b, col, row, ditherSize, ditherStrength);
      r = dithered[0];
      g = dithered[1];
      b = dithered[2];
    }

    if (useQuantize) {
      const q = quantizeRgb([r, g, b], palette);
      r = q[0];
      g = q[1];
      b = q[2];
    }

    if (radius <= 0 || dotOpacity <= 0) continue;

    const x0 = Math.max(0, Math.floor(cx - stampRadius));
    const x1 = Math.min(w - 1, Math.ceil(cx + stampRadius));
    const y0 = Math.max(0, Math.floor(cy - stampRadius));
    const y1 = Math.min(h - 1, Math.ceil(cy + stampRadius));
    for (let y = y0; y <= y1; y++) {
      const dy = y - cy;
      const rowBase = y * w;
      for (let x = x0; x <= x1; x++) {
        const dx = x - cx;
        const dist = Math.sqrt(dx * dx + dy * dy);
        const coverage = dotCoverage(dist, radius, softEdge);
        const halo = glowHalo(dist, radius, glow);
        const a = clamp01(Math.max(coverage, halo * GLOW_HALO_ALPHA) * dotOpacity);
        if (a <= 0) continue;
        const brighten = 1 + halo * GLOW_BRIGHTEN;
        const o = (rowBase + x) * 3;
        const inv = 1 - a;
        floatBuf[o] = r * brighten * a + floatBuf[o]! * inv;
        floatBuf[o + 1] = g * brighten * a + floatBuf[o + 1]! * inv;
        floatBuf[o + 2] = b * brighten * a + floatBuf[o + 2]! * inv;
      }
    }
  }

  const posted = applyPostProcessing(floatBuf, w, h, settings, bg);
  return floatRgbToRgbaBytes(posted, w, h);
}

/**
 * GLSL ES 3.00 snippet defining dot coverage with derivative-based
 * anti-aliasing: `float dotMaskAlpha(vec2 local, float r, float softEdge)`,
 * where `local` is the offset from the dot centre in pixels.
 */
export const DOTMASK_GLSL: string = [
  "float dotMaskAlpha(vec2 local, float r, float softEdge) {",
  "  if (r <= 0.0) {",
  "    return 0.0;",
  "  }",
  "  float dist = length(local);",
  "  float aa = fwidth(dist) + 0.001;",
  "  float halfW = max(r * clamp(softEdge, 0.0, 1.0), aa);",
  "  return 1.0 - smoothstep(r - halfW, r + halfW, dist);",
  "}",
].join("\n");
