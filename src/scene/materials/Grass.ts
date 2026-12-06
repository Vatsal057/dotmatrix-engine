/** Grass palettes and shading. All colours are Rgb in [0, 1].
 * Palette order is [spring, summer, autumn, winter]. */
import type { Rgb, SeasonWeights } from "../../engine/types";
import { clamp01, lerp } from "../../utils/math";
import { blend4, blendRgb } from "../../utils/interpolation";

export interface GrassPalette {
  grass: Rgb;
  grassDark: Rgb;
  snow: Rgb;
  snowShadow: Rgb;
}

export const GRASS_PALETTES: [GrassPalette, GrassPalette, GrassPalette, GrassPalette] = [
  { grass: [0.42, 0.62, 0.28], grassDark: [0.28, 0.44, 0.18], snow: [0.92, 0.94, 0.97], snowShadow: [0.78, 0.83, 0.9] },
  { grass: [0.35, 0.55, 0.22], grassDark: [0.22, 0.38, 0.14], snow: [0.92, 0.94, 0.97], snowShadow: [0.78, 0.83, 0.9] },
  { grass: [0.55, 0.48, 0.22], grassDark: [0.38, 0.33, 0.15], snow: [0.92, 0.94, 0.97], snowShadow: [0.78, 0.83, 0.9] },
  { grass: [0.38, 0.4, 0.28], grassDark: [0.26, 0.28, 0.2], snow: [0.93, 0.95, 0.98], snowShadow: [0.8, 0.85, 0.92] },
];

/** Weighted blend of the four seasonal palettes. */
export function blendGrassPalette(weights: SeasonWeights): GrassPalette {
  const pick = (get: (p: GrassPalette) => Rgb, ch: 0 | 1 | 2): number =>
    blend4(weights, [
      get(GRASS_PALETTES[0])[ch],
      get(GRASS_PALETTES[1])[ch],
      get(GRASS_PALETTES[2])[ch],
      get(GRASS_PALETTES[3])[ch],
    ]);
  const channel = (get: (p: GrassPalette) => Rgb): Rgb => [
    pick(get, 0),
    pick(get, 1),
    pick(get, 2),
  ];
  return {
    grass: channel((p) => p.grass),
    grassDark: channel((p) => p.grassDark),
    snow: channel((p) => p.snow),
    snowShadow: channel((p) => p.snowShadow),
  };
}

/**
 * Grass colour. `light` and `patch` are in [0, 1], `shadow` in [0, 1]
 * darkens, and `snowAmount` in [0, 1] covers the grass with snow
 * (coverage ramps in quickly, so a deep winter snow reads as white).
 */
export function grassShade(
  light: number,
  patch: number,
  shadow: number,
  snowAmount: number,
  palette: GrassPalette,
): Rgb {
  const t = clamp01(0.25 + 0.5 * clamp01(light) + 0.3 * clamp01(patch));
  const grassCol = blendRgb(palette.grassDark, palette.grass, t);
  const shadeFactor = 1 - 0.45 * clamp01(shadow);
  const shaded: Rgb = [
    grassCol[0] * shadeFactor,
    grassCol[1] * shadeFactor,
    grassCol[2] * shadeFactor,
  ];
  const snowCol = blendRgb(palette.snowShadow, palette.snow, clamp01(light));
  const cover = clamp01((clamp01(snowAmount) - 0.05) / 0.35);
  const out: Rgb = [
    lerp(shaded[0], snowCol[0], cover),
    lerp(shaded[1], snowCol[1], cover),
    lerp(shaded[2], snowCol[2], cover),
  ];
  return out;
}
