/** Foliage palettes and shading. All colours are Rgb in [0, 1].
 * Palette order is [spring, summer, autumn, winter]. */
import type { Rgb, SeasonWeights } from "../../engine/types";
import { clamp01, lerp } from "../../utils/math";
import { blend4, blendRgb } from "../../utils/interpolation";

export interface FoliagePalette {
  leaf: Rgb;
  leafDark: Rgb;
}

// Stage 8 palettes, tuned towards region colours measured from the
// reference frames (active crop 720x892, dot-pixel means): summer
// canopy (79, 105, 48) — vivid saturated green, low blue; autumn
// canopy (138, 70, 33) — deep orange-red; spring canopy (82, 105, 61)
// — fresh lighter green than summer; winter sparse foliage stays
// brown-grey. Summer leaf is deeper and bluer-free than before so
// the canopy reads vivid instead of olive/flat; autumn leaf is
// redder and its dark is a deep rust instead of pale tan.
export const FOLIAGE_PALETTES: [FoliagePalette, FoliagePalette, FoliagePalette, FoliagePalette] = [  { leaf: [0.38, 0.66, 0.21], leafDark: [0.18, 0.42, 0.13] },
  { leaf: [0.24, 0.52, 0.13], leafDark: [0.1, 0.28, 0.06] },
  { leaf: [0.84, 0.34, 0.08], leafDark: [0.4, 0.17, 0.05] },
  { leaf: [0.45, 0.38, 0.3], leafDark: [0.3, 0.26, 0.22] },
];

/** Bright sunlit leaf colour for a palette: the palette's own leaf
 * colour lifted towards bright/warm, so sunlit summer clusters go
 * lime and sunlit autumn clusters go gold, instead of every season
 * boosting towards one fixed green. */
export function sunlitLeafColour(palette: FoliagePalette): Rgb {
  return [
    clamp01(palette.leaf[0] * 1.3 + 0.08),
    clamp01(palette.leaf[1] * 1.25 + 0.05),
    clamp01(palette.leaf[2] * 0.9),
  ];
}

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
 * The mapping spans almost the full dark-to-leaf range, so sunlit
 * clusters and shaded interiors read at clearly different values
 * instead of washing together.
 */
export function foliageShade(light: number, tex: number, palette: FoliagePalette): Rgb {
  const t = clamp01(lerp(0.05, 1.0, clamp01(light * 0.72 + tex * 0.28)));
  return blendRgb(palette.leafDark, palette.leaf, t);
}
