/** Wind: continuous sine-based displacement and gusts. Pure functions of t. */
import { clamp01, smoothstep } from "../utils/math";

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

/**
 * Slow sine-based gust factor in [0, 1]. Three incommensurate slow
 * components (periods ~48s, ~20s, ~88s) so gusts rise and fall
 * irregularly instead of repeating one sine: the same gust signal
 * drives foliage sway, grass/shaft shimmer, the swing wind term
 * and leaf/snow drift, so every system breathes together.
 */
export function windGust(t: number): number {
  return clamp01(
    0.5 +
      0.32 * Math.sin(t * 0.13) +
      0.14 * Math.sin(t * 0.31 + 1.7) +
      0.09 * Math.sin(t * 0.071 + 0.5),
  );
}

/** Effective wind strength: base strength lifted by the current gust. */
export function windStrengthAt(t: number, baseStrength: number): number {
  return clamp01(clamp01(baseStrength) * 0.8 + windGust(t) * 0.4);
}

/**
 * Canopy sway phase in [-1, 1]: three incommensurate sines, so the
 * canopy never rocks on one mechanical frequency. Deterministic
 * and smooth in t; the same phase drives every foliage field.
 */
export function swayPhase(t: number): number {
  return (
    0.55 * Math.sin(t * 0.55 + 0.4) +
    0.3 * Math.sin(t * 0.83 + 1.9) +
    0.15 * Math.sin(t * 1.7 + 0.6)
  );
}

/**
 * Height-dependent foliage sway in pixels at row `y` of a buffer of
 * height `h` (y=0 is the top). The crown top moves most; the shift
 * falls off smoothly towards the crown base, so the canopy bends
 * instead of sliding rigidly. Wood is never sampled through this
 * function, so branches and the trunk stay nearly still while the
 * foliage above them moves. Deterministic for a fixed (t, strength,
 * y, h); the caller samples every foliage field (crown, curtain,
 * cluster sun, shafts) with the same shift so nothing flickers.
 */
export function canopySwayPx(t: number, windStrength: number, y: number, h: number): number {
  if (h <= 0) return 0;
  const yFrac = y / h;
  const heightFactor = 1 - 0.72 * smoothstep(0.02, 0.5, yFrac);
  const amplitude = 1.3 + 1.3 * clamp01(windStrength);
  return swayPhase(t) * amplitude * heightFactor;
}

/**
 * Gentle light shimmer factor in [0.76, 1.0] for shaft/dapple
 * light, shared by the air, water and grass bands so a shimmer
 * pulse reads as one beam. Its rate and phase both rise with the
 * current wind strength, so shimmer quickens in gusts and calms
 * between them instead of ticking at one fixed frequency.
 */
export function breezeShimmer(t: number, x: number, windStrength: number): number {
  const s = clamp01(windStrength);
  return 0.88 + 0.12 * Math.sin(t * (0.55 + 0.35 * s) + x * 0.02 + s * 1.3);
}
