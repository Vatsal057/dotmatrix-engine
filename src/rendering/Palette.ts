/** Colour palettes. Pure, no DOM. Colours are Rgb triples with channels in [0, 1]. */

import { clamp01, lerp } from "../utils/math";
import type { Rgb } from "../engine/types";

/** A palette is an ordered list of RGB colours. */
export type Palette = Rgb[];

const HEX_3 = /^#?([0-9a-fA-F])([0-9a-fA-F])([0-9a-fA-F])$/;
const HEX_6 = /^#?([0-9a-fA-F]{2})([0-9a-fA-F]{2})([0-9a-fA-F]{2})$/;

/** Parse one CSS hex colour (#rgb or #rrggbb). Anything else parses as white. */
export function parseCssColor(color: string): Rgb {
  const s = color.trim();
  const m3 = HEX_3.exec(s);
  if (m3) {
    return [
      parseInt(m3[1]! + m3[1], 16) / 255,
      parseInt(m3[2]! + m3[2], 16) / 255,
      parseInt(m3[3]! + m3[3], 16) / 255,
    ];
  }
  const m6 = HEX_6.exec(s);
  if (m6) {
    return [parseInt(m6[1]!, 16) / 255, parseInt(m6[2]!, 16) / 255, parseInt(m6[3]!, 16) / 255];
  }
  return [1, 1, 1];
}

/** Parse a list of CSS hex colours into a palette. Invalid entries become white. */
export function paletteFromCss(colors: string[]): Palette {
  return colors.map(parseCssColor);
}

/** Index of the nearest palette colour (Euclidean distance squared, ties go to the lowest index), or -1 when empty. */
export function nearestColorIndex(rgb: Rgb, palette: Palette): number {
  let best = -1;
  let bestDist = Infinity;
  for (let i = 0; i < palette.length; i++) {
    const p = palette[i]!;
    const dr = rgb[0] - p[0];
    const dg = rgb[1] - p[1];
    const db = rgb[2] - p[2];
    const d = dr * dr + dg * dg + db * db;
    if (d < bestDist) {
      bestDist = d;
      best = i;
    }
  }
  return best;
}

/** Snap a colour to the nearest palette colour. Passes the colour through unchanged when the palette is empty. */
export function quantizeRgb(rgb: Rgb, palette: Palette): Rgb {
  const i = nearestColorIndex(rgb, palette);
  if (i < 0) return [rgb[0], rgb[1], rgb[2]];
  const p = palette[i]!;
  return [p[0], p[1], p[2]];
}

/** Linear blend of two palettes. Both must have the same length. */
export function blendPalettes(a: Palette, b: Palette, t: number): Palette {
  if (a.length !== b.length) {
    throw new Error(`blendPalettes: palette lengths differ (${a.length} vs ${b.length})`);
  }
  const u = clamp01(t);
  return a.map((ca, i) => {
    const cb = b[i]!;
    return [lerp(ca[0], cb[0], u), lerp(ca[1], cb[1], u), lerp(ca[2], cb[2], u)] as Rgb;
  });
}

/**
 * Blend four seasonal palettes (spring, summer, autumn, winter) by weights.
 * Weights are normalised to sum to 1; all-zero weights fall back to equal
 * weights. All four palettes must have the same length.
 */
export function blendSeasonalPalettes(
  weights: [number, number, number, number],
  palettes: [Palette, Palette, Palette, Palette],
): Palette {
  const len = palettes[0].length;
  for (let i = 1; i < palettes.length; i++) {
    if (palettes[i].length !== len) {
      throw new Error(
        `blendSeasonalPalettes: palette lengths differ (${len} vs ${palettes[i].length})`,
      );
    }
  }
  const sum = weights[0] + weights[1] + weights[2] + weights[3];
  const w: [number, number, number, number] =
    sum === 0
      ? [0.25, 0.25, 0.25, 0.25]
      : [weights[0] / sum, weights[1] / sum, weights[2] / sum, weights[3] / sum];
  const out: Palette = [];
  for (let i = 0; i < len; i++) {
    let r = 0;
    let g = 0;
    let b = 0;
    for (let s = 0; s < 4; s++) {
      const c = palettes[s][i]!;
      r += w[s] * c[0];
      g += w[s] * c[1];
      b += w[s] * c[2];
    }
    out.push([r, g, b]);
  }
  return out;
}

/**
 * Pack a palette into a 256-wide RGBA texture row: the palette occupies the
 * first entries (alpha 255), the rest is zero. Values are rounded to bytes.
 */
export function paletteTextureData(palette: Palette, width = 256): Uint8ClampedArray {
  const data = new Uint8ClampedArray(width * 4);
  const count = Math.min(palette.length, width);
  for (let i = 0; i < count; i++) {
    const c = palette[i]!;
    const o = i * 4;
    data[o] = Math.round(clamp01(c[0]) * 255);
    data[o + 1] = Math.round(clamp01(c[1]) * 255);
    data[o + 2] = Math.round(clamp01(c[2]) * 255);
    data[o + 3] = 255;
  }
  return data;
}

/**
 * GLSL ES 3.00 snippet defining nearest-colour quantization against a
 * 256x1 palette texture:
 * `vec3 quantizeNearest(vec3 c, sampler2D u_palette, int count)`.
 * Loops over the first `count` texels with texelFetch; ties keep the
 * lowest index (strict < comparison), matching `nearestColorIndex`.
 * Returns the input unchanged when count <= 0.
 */
export const PALETTE_GLSL: string = [
  "vec3 quantizeNearest(vec3 c, sampler2D u_palette, int count) {",
  "  if (count <= 0) {",
  "    return c;",
  "  }",
  "  vec3 best = texelFetch(u_palette, ivec2(0, 0), 0).rgb;",
  "  float bestDist = dot(c - best, c - best);",
  "  for (int i = 1; i < 256; i++) {",
  "    if (i >= count) {",
  "      break;",
  "    }",
  "    vec3 candidate = texelFetch(u_palette, ivec2(i, 0), 0).rgb;",
  "    float d = dot(c - candidate, c - candidate);",
  "    if (d < bestDist) {",
  "      bestDist = d;",
  "      best = candidate;",
  "    }",
  "  }",
  "  return best;",
  "}",
].join("\n");
