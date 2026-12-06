/** Foliage palettes and shading. All colours are Rgb in [0, 1].
 * Palette order is [spring, summer, autumn, winter]. */
import type { Rgb, SeasonWeights } from "../../engine/types";
import { clamp01, lerp } from "../../utils/math";
import { blend4, blendRgb } from "../../utils/interpolation";

export interface FoliagePalette {
  leaf: Rgb;
  leafDark: Rgb;
}

export const FOLIAGE_PALETTES: [FoliagePalette, FoliagePalette, FoliagePalette, FoliagePalette] = [
  { leaf: [0.45, 0.68, 0.3], leafDark: [0.25, 0.45, 0.18] },
  { leaf: [0.32, 0.55, 0.24], leafDark: [0.18, 0.36, 0.14] },
  { leaf: [0.78, 0.45, 0.18], leafDark: [0.52, 0.28, 0.1] },
  { leaf: [0.45, 0.38, 0.3], leafDark: [0.3, 0.26, 0.22] },
];

/** Weighted blend of the four seasonal palettes. */
export function blendFoliagePalette(weights: SeasonWeights): FoliagePalette {
  const leaf: Rgb = [
    blend4(weights, [
      FOLIAGE_PALETTES[0].leaf[0],
      FOLIAGE_PALETTES[1].leaf[0],
      FOLIAGE_PALETTES[2].leaf[0],
      FOLIAGE_PALETTES[3].leaf[0],
    ]),
    blend4(weights, [
      FOLIAGE_PALETTES[0].leaf[1],
      FOLIAGE_PALETTES[1].leaf[1],
      FOLIAGE_PALETTES[2].leaf[1],
      FOLIAGE_PALETTES[3].leaf[1],
    ]),
    blend4(weights, [
      FOLIAGE_PALETTES[0].leaf[2],
      FOLIAGE_PALETTES[1].leaf[2],
      FOLIAGE_PALETTES[2].leaf[2],
      FOLIAGE_PALETTES[3].leaf[2],
    ]),
  ];
  const leafDark: Rgb = [
    blend4(weights, [
      FOLIAGE_PALETTES[0].leafDark[0],
      FOLIAGE_PALETTES[1].leafDark[0],
      FOLIAGE_PALETTES[2].leafDark[0],
      FOLIAGE_PALETTES[3].leafDark[0],
    ]),
    blend4(weights, [
      FOLIAGE_PALETTES[0].leafDark[1],
      FOLIAGE_PALETTES[1].leafDark[1],
      FOLIAGE_PALETTES[2].leafDark[1],
      FOLIAGE_PALETTES[3].leafDark[1],
    ]),
    blend4(weights, [
      FOLIAGE_PALETTES[0].leafDark[2],
      FOLIAGE_PALETTES[1].leafDark[2],
      FOLIAGE_PALETTES[2].leafDark[2],
      FOLIAGE_PALETTES[3].leafDark[2],
    ]),
  ];
  return { leaf, leafDark };
}

/**
 * Foliage colour from sunlight `light` in [0, 1] and texture `tex` in
 * [0, 1]: dark in shade, bright leaf colour in sun, with texture.
 */
export function foliageShade(light: number, tex: number, palette: FoliagePalette): Rgb {
  const t = clamp01(lerp(0.15, 0.95, clamp01(light * 0.65 + tex * 0.35)));
  return blendRgb(palette.leafDark, palette.leaf, t);
}
