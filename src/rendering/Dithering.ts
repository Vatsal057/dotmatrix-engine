/** Ordered (Bayer) dithering. Pure, no DOM. Channels are floats in [0, 1]. */

import { clamp01, mod } from "../utils/math";
import type { BayerSize } from "../engine/types";

/**
 * Recursive Bayer matrix of the given size.
 * M2 = [[0, 2], [3, 1]]; each larger matrix is built from the previous one
 * as [[4M, 4M+2], [4M+3, 4M+1]]. Every value 0..N*N-1 appears exactly once.
 */
export function bayerMatrix(size: BayerSize): number[][] {
  let m: number[][] = [
    [0, 2],
    [3, 1],
  ];
  let n = 2;
  while (n < size) {
    const next: number[][] = [];
    for (let y = 0; y < n * 2; y++) {
      const row: number[] = [];
      for (let x = 0; x < n * 2; x++) {
        const base = m[y % n]![x % n]! * 4;
        if (y < n && x < n) row.push(base);
        else if (y < n) row.push(base + 2);
        else if (x < n) row.push(base + 3);
        else row.push(base + 1);
      }
      next.push(row);
    }
    m = next;
    n *= 2;
  }
  return m;
}

/** Bayer threshold in (0, 1): (value + 0.5) / (N * N). Periodic in x and y. */
export function bayerThreshold(x: number, y: number, size: BayerSize): number {
  const m = bayerMatrix(size);
  const cx = mod(Math.floor(x), size);
  const cy = mod(Math.floor(y), size);
  return (m[cy]![cx]! + 0.5) / (size * size);
}

/** Signed dither offset for a cell: (threshold - 0.5) * strength. Zero when strength is 0. */
export function ditherOffset(x: number, y: number, size: BayerSize, strength: number): number {
  return (bayerThreshold(x, y, size) - 0.5) * strength;
}

/**
 * Apply the same Bayer offset to all three channels and clamp to [0, 1].
 * Inputs and outputs are floats in [0, 1].
 */
export function applyDither(
  r: number,
  g: number,
  b: number,
  x: number,
  y: number,
  size: BayerSize,
  strength: number,
): [number, number, number] {
  const offset = ditherOffset(x, y, size, strength);
  return [clamp01(r + offset), clamp01(g + offset), clamp01(b + offset)];
}

/** Format a threshold constant for GLSL. Thresholds are exact binary fractions, so String round-trips exactly. */
function glslFloat(v: number): string {
  const s = String(v);
  return s.includes(".") || s.includes("e") ? s : `${s}.0`;
}

/**
 * GLSL ES 3.00 snippet defining the Bayer threshold tables and
 * `float bayerThreshold(ivec2 cell, int size)`.
 *
 * The constants are generated from the TypeScript matrices above, so the
 * GLSL tables cannot drift from `bayerMatrix`. Array order is row-major:
 * index y * N + x holds the threshold for cell (x, y). Negative cells are
 * wrapped with GLSL mod(), which stays non-negative.
 */
function buildDitherGlsl(): string {
  const lines: string[] = [];
  for (const size of [2, 4, 8] as BayerSize[]) {
    const m = bayerMatrix(size);
    const values: string[] = [];
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        values.push(glslFloat((m[y]![x]! + 0.5) / (size * size)));
      }
    }
    lines.push(
      `const float BAYER_${size}[${size * size}] = float[${size * size}](${values.join(", ")});`,
    );
  }
  lines.push(
    [
      "float bayerThreshold(ivec2 cell, int size) {",
      "  if (size <= 2) {",
      "    ivec2 c = ivec2(mod(vec2(cell), vec2(2.0)));",
      "    return BAYER_2[c.y * 2 + c.x];",
      "  }",
      "  if (size <= 4) {",
      "    ivec2 c = ivec2(mod(vec2(cell), vec2(4.0)));",
      "    return BAYER_4[c.y * 4 + c.x];",
      "  }",
      "  ivec2 c = ivec2(mod(vec2(cell), vec2(8.0)));",
      "  return BAYER_8[c.y * 8 + c.x];",
      "}",
    ].join("\n"),
  );
  return lines.join("\n");
}

export const DITHER_GLSL: string = buildDitherGlsl();
