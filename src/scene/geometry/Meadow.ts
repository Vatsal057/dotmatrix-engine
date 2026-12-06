/** Grass bank shape and meadow noise fields.
 *
 * Normalised coords: x in [-aspect/2, aspect/2], y in [-0.5, 0.5],
 * origin top-left. The far shore / water top is WATER_Y.
 */
import { makeFbmField, makeNoiseField } from "../../utils/noise";

export const WATER_Y = 0.1;

/** Normalised y of the far shore / water top. */
export function waterlineY(): number {
  return WATER_Y;
}

/**
 * Normalised y of the grass bank top at normalised x `sx`: a gentle
 * slope around 0.30 with smooth sine variation, never far from 0.30.
 */
export function bankTopY(sx: number, aspect: number): number {
  const u = aspect !== 0 ? sx / aspect : 0;
  return (
    0.3 +
    0.018 * Math.sin(u * 2.1 * Math.PI + 0.7) +
    0.008 * Math.sin(u * 5.3 * Math.PI + 2.0) +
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
}

/** Fixed-seed meadow noise fields for a w x h buffer, all in [0, 1]. */
export function meadowFields(w: number, h: number): MeadowFields {
  return {
    coarse: makeFbmField(w, h, 32, 901, 3),
    fine: makeFbmField(w, h, 8, 902, 3),
    streak: makeNoiseField(w, h, 3, 64, 903),
    shadow: makeFbmField(w, h, 48, 904, 3),
  };
}
