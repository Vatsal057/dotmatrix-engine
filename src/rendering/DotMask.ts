/**
 * Dot grid, dot coverage, colour grading, and the CPU dot rasterizer.
 * Pure, no DOM. Channels are floats in [0, 1] except in the RGBA buffers,
 * where they are bytes in [0, 255].
 */

import { clamp, clamp01, lerp, smoothstep } from "../utils/math";
import type { RenderSettings, Rgb } from "../engine/types";
import { applyDither } from "./Dithering";
import { paletteFromCss, quantizeRgb } from "./Palette";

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
 * paletteMode are both on. Luminance maps linearly onto radius
 * (minRadius..radius) and opacity (alphaFloor..1, times dotOpacity). Each
 * dot is stamped as a filled circle with a soft edge; dark gaps between
 * dots keep the background colour. Deterministic: the same inputs always
 * produce identical bytes. No allocation happens inside the per-dot or
 * per-pixel loops beyond the output buffer itself.
 */
export function paintDotsToBuffer(
  scene: Uint8ClampedArray,
  w: number,
  h: number,
  settings: RenderSettings,
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(w * h * 4);
  if (w <= 0 || h <= 0) return out;

  const bg = paletteFromCss([settings.background])[0] ?? ([0, 0, 0] as Rgb);
  const bgR = Math.round(clamp01(bg[0]) * 255);
  const bgG = Math.round(clamp01(bg[1]) * 255);
  const bgB = Math.round(clamp01(bg[2]) * 255);
  for (let i = 0; i < w * h; i++) {
    const o = i * 4;
    out[o] = bgR;
    out[o + 1] = bgG;
    out[o + 2] = bgB;
    out[o + 3] = 255;
  }

  const grid = generateDotGrid(settings, w, h);
  if (grid.count === 0) return out;

  const palette = settings.paletteQuantize && settings.paletteMode ? paletteFromCss(settings.palette) : [];
  const useQuantize = settings.paletteQuantize && settings.paletteMode;
  const useDither = settings.ditherStrength > 0;
  const ditherSize = settings.ditherSize;
  const ditherStrength = settings.ditherStrength;
  const softEdge = settings.softEdge;
  const radiusMax = settings.radius;
  const radiusMin = settings.minRadius;
  const dotOpacity = settings.dotOpacity;
  const alphaFloor = settings.alphaFloor;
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

    const luma = clamp01(0.2126 * r + 0.7152 * g + 0.0722 * b);
    const radius = lerp(radiusMin, radiusMax, luma);
    const opacity = lerp(alphaFloor, 1, luma) * dotOpacity;
    if (radius <= 0 || opacity <= 0) continue;

    const sr = r * 255;
    const sg = g * 255;
    const sb = b * 255;
    const x0 = Math.max(0, Math.floor(cx - radius - 1));
    const x1 = Math.min(w - 1, Math.ceil(cx + radius + 1));
    const y0 = Math.max(0, Math.floor(cy - radius - 1));
    const y1 = Math.min(h - 1, Math.ceil(cy + radius + 1));
    for (let y = y0; y <= y1; y++) {
      const dy = y - cy;
      const rowBase = y * w;
      for (let x = x0; x <= x1; x++) {
        const dx = x - cx;
        const dist = Math.sqrt(dx * dx + dy * dy);
        const coverage = dotCoverage(dist, radius, softEdge);
        if (coverage <= 0) continue;
        const a = coverage * opacity;
        if (a <= 0) continue;
        const o = (rowBase + x) * 4;
        const inv = 1 - a;
        out[o] = sr * a + out[o]! * inv;
        out[o + 1] = sg * a + out[o + 1]! * inv;
        out[o + 2] = sb * a + out[o + 2]! * inv;
      }
    }
  }

  return out;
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
