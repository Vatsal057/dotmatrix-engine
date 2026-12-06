/** A butterfly wandering a curved path. Pure function of t. Pixel coordinates. */
import type { ButterflyState, SceneParams } from "../engine/types";
import { clamp, fract } from "../utils/math";
import { seasonWeightsAt } from "./Seasons";

export const BUTTERFLY_WINDOW = 24;
export const BUTTERFLY_WINDOW_FRACTION = 0.6;

export function butterflyAt(t: number, params: SceneParams, w: number, h: number): ButterflyState {
  const weights = seasonWeightsAt(t, params);
  const warm = 1 - weights[3];
  const inWindow = fract(t / BUTTERFLY_WINDOW) < BUTTERFLY_WINDOW_FRACTION;
  const visible = warm > 0.02 && inWindow;

  const cx = w * 0.5;
  const cy = h * 0.38;
  const xRaw =
    cx + Math.sin(t * 0.35) * w * 0.22 + Math.sin(t * 0.83 + 1.3) * w * 0.08;
  const yRaw =
    cy + Math.sin(t * 0.52 + 0.7) * h * 0.1 + Math.sin(t * 1.17 + 2.1) * h * 0.04;
  const x = w > 8 ? clamp(xRaw, 4, w - 4) : clamp(xRaw, 0, Math.max(0, w));
  const y = h > 8 ? clamp(yRaw, 4, h - 4) : clamp(yRaw, 0, Math.max(0, h));
  // Wing beat with a slow phase modulation: the flap rate breathes
  // (with brief glides) instead of ticking at one fixed frequency.
  const wing = Math.sin(t * 9 + 0.8 * Math.sin(t * 0.37));

  return { x, y, wing, visible };
}
