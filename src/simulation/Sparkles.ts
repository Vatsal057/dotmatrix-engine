/** Sun glitter sparkles on the water. Pure functions of t. Pixel coordinates. */
import type { SparkleState } from "../engine/types";
import { hash1 } from "../utils/hash";
import { clamp, clamp01, fract } from "../utils/math";

export const MAX_SPARKLES = 96;

export function sparkleAt(
  index: number,
  t: number,
  w: number,
  h: number,
  sunPathX: number,
): SparkleState {
  // Stable identity per index: base position is hash-derived and fixed.
  const offsetHash = hash1(index, 905);
  const nearPath = hash1(index, 901) < 0.75;
  const spread = nearPath ? 0.2 : 0.55;
  const xNorm = clamp(sunPathX + (offsetHash - 0.5) * 2 * spread, 0.02, 0.98);
  // Sparkles stay on the water: the lake band is 48%-68% of frame height.
  const yNorm = 0.48 + 0.2 * hash1(index, 902);

  // Periodic fade-in/out lifetime, deterministic per index.
  const period = 1.2 + 1.8 * hash1(index, 903);
  const phase = hash1(index, 904);
  const local = fract((t + phase * period) / period);
  const envelope = Math.sin(Math.PI * local);
  const lifetime = envelope * envelope;

  // Brighter near the sun glitter path; sparse and dim further away.
  const dx = xNorm - sunPathX;
  const proximity = Math.exp(-(dx * dx) / (2 * 0.09 * 0.09));
  // Per-sparkle twinkle rate, so glitter does not pulse in unison.
  const twinkleFreq = 5 + 4 * hash1(index, 906);
  const twinkle = 0.75 + 0.25 * Math.sin(t * twinkleFreq + phase * 6.283185307179586);
  const intensity = clamp01(lifetime * (0.3 + 0.7 * proximity) * twinkle);

  return {
    x: w > 0 ? clamp(xNorm * w, 0, Math.max(0, w - 1e-6)) : 0,
    y: h > 0 ? clamp(yNorm * h, 0, Math.max(0, h - 1e-6)) : 0,
    intensity,
  };
}
