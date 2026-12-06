/** Bark palettes and shading. All colours are Rgb in [0, 1].
 * Palette order is [spring, summer, autumn, winter]. */
import type { Rgb, SeasonWeights } from "../../engine/types";
import { clamp01 } from "../../utils/math";
import { blend4, blendRgb } from "../../utils/interpolation";

export interface BarkPalette {
  trunk: Rgb;
  trunkDark: Rgb;
}

export const BARK_PALETTES: [BarkPalette, BarkPalette, BarkPalette, BarkPalette] = [
  { trunk: [0.36, 0.25, 0.17], trunkDark: [0.23, 0.16, 0.11] },
  { trunk: [0.35, 0.24, 0.16], trunkDark: [0.22, 0.15, 0.1] },
  { trunk: [0.32, 0.22, 0.15], trunkDark: [0.2, 0.13, 0.09] },
  { trunk: [0.38, 0.34, 0.3], trunkDark: [0.24, 0.21, 0.18] },
];

/** Weighted blend of the four seasonal palettes. */
export function blendBarkPalette(weights: SeasonWeights): BarkPalette {
  const pick = (get: (p: BarkPalette) => Rgb, ch: 0 | 1 | 2): number =>
    blend4(weights, [
      get(BARK_PALETTES[0])[ch],
      get(BARK_PALETTES[1])[ch],
      get(BARK_PALETTES[2])[ch],
      get(BARK_PALETTES[3])[ch],
    ]);
  return {
    trunk: [pick((p) => p.trunk, 0), pick((p) => p.trunk, 1), pick((p) => p.trunk, 2)],
    trunkDark: [
      pick((p) => p.trunkDark, 0),
      pick((p) => p.trunkDark, 1),
      pick((p) => p.trunkDark, 2),
    ],
  };
}

/**
 * Bark colour from texture `tex` in [0, 1]; `sunlit` brightens the
 * result, shade darkens it. Result stays in [0, 1].
 */
export function barkShade(tex: number, palette: BarkPalette, sunlit: boolean): Rgb {
  const base = blendRgb(palette.trunkDark, palette.trunk, clamp01(tex));
  const factor = sunlit ? 1.18 : 0.85;
  return [
    clamp01(base[0] * factor),
    clamp01(base[1] * factor),
    clamp01(base[2] * factor),
  ];
}
