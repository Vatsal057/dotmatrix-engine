/** A fish leaping out of the water, left to right. Pure function of t. */
import type { FishState, SceneParams } from "../engine/types";
import { hash1 } from "../utils/hash";
import { clamp01, lerp, mod } from "../utils/math";
import { seasonWeightsAt } from "./Seasons";

export const FISH_PERIOD = 8;
export const FISH_DURATION = 1.3;
/** Fraction of frame height of the water surface the fish leaps from: mid-lake (48%-68% band). */
export const FISH_WATER_Y = 0.58;

export function fishAt(t: number, params: SceneParams, w: number, h: number): FishState {
  const weights = seasonWeightsAt(t, params);
  const fishAmount = 1 - weights[3];
  const leapIndex = Math.floor(t / FISH_PERIOD);
  const startNorm = 0.3 + 0.25 * hash1(leapIndex, 707);
  const endNorm = startNorm + 0.18;
  const waterY = FISH_WATER_Y * h;
  const height = h * 0.16;

  const cycle = mod(t, FISH_PERIOD);
  const leaping = cycle < FISH_DURATION;
  const p = leaping ? cycle / FISH_DURATION : 1;
  const x = lerp(startNorm, endNorm, clamp01(p)) * w;
  const y = leaping ? waterY - height * 4 * p * (1 - p) : waterY;

  const dx = (endNorm - startNorm) * w;
  const dy = -height * 4 * (1 - 2 * p);
  const angle = leaping ? Math.atan2(dy, dx) : 0;

  const visible = leaping && fishAmount > 0.02;
  const splash = visible && p > 0.8 ? clamp01((p - 0.8) / 0.2) : 0;

  return { x, y, angle, visible, splash };
}
