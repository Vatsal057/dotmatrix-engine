/** Wind: continuous sine-based displacement and gusts. Pure functions of t. */
import { clamp01 } from "../utils/math";

/** Horizontal/vertical wind displacement (pixels) at a point. */
export function windDisplacement(
  t: number,
  x: number,
  y: number,
  strength: number,
): { dx: number; dy: number } {
  const s = clamp01(strength);
  // Three sine components of different frequencies, varying in space and time.
  const dx =
    Math.sin(t * 0.7 + x * 0.011 + y * 0.005) * 0.5 +
    Math.sin(t * 1.7 + x * 0.023 + 1.3) * 0.3 +
    Math.sin(t * 3.1 + y * 0.017 + 2.6) * 0.2;
  const dy =
    Math.sin(t * 0.9 + x * 0.007 - y * 0.009 + 0.4) * 0.35 +
    Math.sin(t * 2.3 + x * 0.019 + 1.9) * 0.2 +
    Math.sin(t * 4.7 + y * 0.021 + 3.1) * 0.12;
  return { dx: dx * 6 * s, dy: dy * 3 * s };
}

/** Slow sine-based gust factor in [0, 1]. */
export function windGust(t: number): number {
  return clamp01(0.5 + 0.35 * Math.sin(t * 0.13) + 0.15 * Math.sin(t * 0.31 + 1.7));
}

/** Effective wind strength: base strength lifted by the current gust. */
export function windStrengthAt(t: number, baseStrength: number): number {
  return clamp01(clamp01(baseStrength) * 0.8 + windGust(t) * 0.4);
}
