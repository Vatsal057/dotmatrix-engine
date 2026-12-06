/** Water and sky palettes, water base colour, ripple and glitter helpers.
 * All colours are Rgb in [0, 1]. Palette order is
 * [spring, summer, autumn, winter]. */
import type { Rgb, SeasonWeights } from "../../engine/types";
import { clamp01 } from "../../utils/math";
import { blend4, blendRgb } from "../../utils/interpolation";

export interface WaterPalette {
  waterTop: Rgb;
  waterDeep: Rgb;
  skyHor: Rgb;
}

export const WATER_PALETTES: [WaterPalette, WaterPalette, WaterPalette, WaterPalette] = [
  { waterTop: [0.55, 0.68, 0.72], waterDeep: [0.25, 0.42, 0.45], skyHor: [0.8, 0.87, 0.9] },
  { waterTop: [0.48, 0.62, 0.66], waterDeep: [0.2, 0.36, 0.4], skyHor: [0.78, 0.86, 0.89] },
  { waterTop: [0.55, 0.6, 0.58], waterDeep: [0.28, 0.38, 0.36], skyHor: [0.82, 0.82, 0.78] },
  { waterTop: [0.72, 0.78, 0.82], waterDeep: [0.45, 0.55, 0.58], skyHor: [0.88, 0.9, 0.92] },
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

export const SKY_PALETTES: [SkyPalette, SkyPalette, SkyPalette, SkyPalette] = [
  { skyTop: [0.45, 0.65, 0.85], skyMid: [0.65, 0.78, 0.9], skyHor: [0.82, 0.88, 0.9], sun: [1, 0.95, 0.8] },
  { skyTop: [0.38, 0.6, 0.84], skyMid: [0.6, 0.76, 0.89], skyHor: [0.78, 0.86, 0.89], sun: [1, 0.93, 0.75] },
  { skyTop: [0.5, 0.62, 0.78], skyMid: [0.72, 0.76, 0.8], skyHor: [0.86, 0.82, 0.74], sun: [1, 0.88, 0.65] },
  { skyTop: [0.62, 0.7, 0.8], skyMid: [0.78, 0.82, 0.86], skyHor: [0.9, 0.91, 0.92], sun: [1, 0.97, 0.88] },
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

/** Sine-based ripple grain in [0, 1]; x, y are pixels, t is seconds. */
export function rippleGrain(x: number, y: number, t: number): number {
  const a = Math.sin(x * 0.9 + y * 0.4 + t * 2.0);
  const b = Math.sin(x * 0.23 - y * 0.7 + t * 1.3);
  const c = Math.sin((x + y) * 0.11 + t * 0.8);
  return clamp01(0.5 + 0.22 * a + 0.18 * b + 0.1 * c);
}

/**
 * Sun glitter strength in [0, 1] at pixel (x, y): a vertical glitter
 * path under `sunX` (pixels) that twinkles with time. Falls off with
 * horizontal distance from the sun column.
 */
export function glitterStrength(x: number, y: number, t: number, sunX: number): number {
  const dx = x - sunX;
  const falloff = Math.exp(-(dx * dx) / (2 * 30 * 30));
  const twinkle = 0.5 + 0.5 * Math.sin(t * 4.0 + x * 0.7 + y * 0.9);
  const shimmer = 0.5 + 0.5 * Math.sin(t * 1.7 + y * 0.35 + x * 0.13);
  return clamp01(falloff * (0.25 + 0.55 * twinkle * shimmer + 0.2 * shimmer));
}
