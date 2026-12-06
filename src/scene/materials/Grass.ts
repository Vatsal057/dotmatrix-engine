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

// Stage 8 palettes, tuned towards measured reference dot-pixel
// region means: spring grass (98, 122, 54) — brighter/fresher than
// summer (76, 103, 37); autumn grass (122, 109, 43) — golden, not
// olive-brown. Winter snow stays bright blue-white, matching the
// reference winter ground (183, 193, 206).
export const GRASS_PALETTES: [GrassPalette, GrassPalette, GrassPalette, GrassPalette] = [
  { grass: [0.46, 0.66, 0.28], grassDark: [0.3, 0.48, 0.18], snow: [0.92, 0.94, 0.97], snowShadow: [0.78, 0.83, 0.9] },
  { grass: [0.35, 0.55, 0.22], grassDark: [0.22, 0.38, 0.14], snow: [0.92, 0.94, 0.97], snowShadow: [0.78, 0.83, 0.9] },
  { grass: [0.6, 0.5, 0.2], grassDark: [0.4, 0.34, 0.14], snow: [0.92, 0.94, 0.97], snowShadow: [0.78, 0.83, 0.9] },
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
  // Stage 8: a gentler cover ramp (was /0.35, saturating to full
  // white almost as soon as snow arrived). Mid-transition snow now
  // reads patchy — grass showing through in places, as in the
  // early-winter reference frame — while full snow still saturates.
  const cover = clamp01((clamp01(snowAmount) - 0.05) / 0.45);
  const out: Rgb = [
    lerp(shaded[0], snowCol[0], cover),
    lerp(shaded[1], snowCol[1], cover),
    lerp(shaded[2], snowCol[2], cover),
  ];
  return out;
}

/** Bright sunlit grass colour for a palette: the palette's own
 * grass colour lifted, so sunlit dapple patches go bright lime in
 * summer and bright gold in autumn, instead of one fixed tint. */
export function sunlitGrassColour(palette: GrassPalette): Rgb {
  return [
    clamp01(palette.grass[0] * 1.35 + 0.08),
    clamp01(palette.grass[1] * 1.3 + 0.06),
    clamp01(palette.grass[2] * 0.95),
  ];
}
/**
 * Snow accumulation in [0, 1] for one grass pixel: snow gathers in
 * open patches and hollows and stays off densely shadowed ground
 * under the tree, so winter is textured, not a uniform white wash.
 * `open` is the large-scale openness (meadow coarse field),
 * `hollow` is the fine-scale hollow field (low values are hollows),
 * `shadow` is the projected tree shadow in [0, 1].
 */
export function snowAccumulation(open: number, hollow: number, shadow: number): number {
  return clamp01(0.62 + 0.3 * clamp01(open) - 0.2 * clamp01(hollow) - 0.4 * clamp01(shadow));
}

/**
 * Grass colour with selective snow: like `grassShade`, but the
 * effective snow amount is scaled by `snowMod` in [0, 1] (from
 * `snowAccumulation`), so snow cover varies across the bank
 * instead of washing the whole foreground white.
 */
export function grassShadeModulated(
  light: number,
  patch: number,
  shadow: number,
  snowAmount: number,
  snowMod: number,
  palette: GrassPalette,
): Rgb {
  return grassShade(light, patch, shadow, clamp01(snowAmount) * clamp01(snowMod), palette);
}
