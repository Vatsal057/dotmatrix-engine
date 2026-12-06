/** Grass bank shape and meadow noise fields.
 *
 * Normalised coords: x in [-aspect/2, aspect/2], y in [-0.5, 0.5],
 * origin top-left. The far shore / water top is WATER_Y.
 */
import { makeFbmField, makeNoiseField } from "../../utils/noise";

/** Far shore / water top at 48% of frame height (y = -0.02 in [-0.5, 0.5] coords). */
export const WATER_Y = -0.02;

/** Normalised y of the far shore / water top. */
export function waterlineY(): number {
  return WATER_Y;
}

/**
 * Normalised y of the grass bank top at normalised x `sx`: a slope
 * around 0.18 (68% of frame height) with sine variation plus
 * noise-based per-column undulation, so the shoreline is visibly
 * irregular while the centre stays at ~68% of frame height. The
 * lake band is 48%-68% of frame height. Variation is smooth
 * (sine sums only, no per-column randomness), so neighbouring
 * columns differ by well under 0.01.
 */
export function bankTopY(sx: number, aspect: number): number {
  const u = aspect !== 0 ? sx / aspect : 0;
  return (
    0.18 +
    0.018 * Math.sin(u * 2.1 * Math.PI + 0.7) +
    0.008 * Math.sin(u * 5.3 * Math.PI + 2.0) +
    0.011 * Math.sin(u * 4.7 * Math.PI + 1.3) +
    0.007 * Math.sin(u * 9.1 * Math.PI + 4.2) +
    0.004 * Math.sin(u * 17.0 * Math.PI + 0.5) +
    0.006 * u
  );
}

export interface MeadowFields {
  /** Large-scale patch variation. */
  coarse: Float32Array;
  /** Fine patch / litter variation. */
  fine: Float32Array;
  /** Vertical-streak noise for grass blades (small cellX, large cellY). */
  streak: Float32Array;
  /** Dappled shadow variation. */
  shadow: Float32Array;
  /** Directional blade detail: narrow in x, long in y, for
   * individual-blade brightness at dot scale. */
  blade: Float32Array;
  /** Leaf-litter clustering: mid-scale patches where fallen leaves
   * gather, separate from the fine patch field. */
  litter: Float32Array;
}

/** Fixed-seed meadow noise fields for a w x h buffer, all in [0, 1]. */
export function meadowFields(w: number, h: number): MeadowFields {
  return {
    coarse: makeFbmField(w, h, 32, 901, 3),
    fine: makeFbmField(w, h, 8, 902, 3),
    streak: makeNoiseField(w, h, 3, 64, 903),
    shadow: makeFbmField(w, h, 48, 904, 3),
    blade: makeNoiseField(w, h, 3, 18, 905),
    litter: makeFbmField(w, h, 11, 906, 3),
  };
}
