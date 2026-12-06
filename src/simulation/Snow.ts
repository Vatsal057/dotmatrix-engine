/** Snowfall. Pure functions of simulation time t. Pixel coordinates. */
import type { SceneParams, SnowState } from "../engine/types";
import { hash1 } from "../utils/hash";
import { clamp, clamp01, mod, smoothstep, TAU } from "../utils/math";
import { seasonWeightsAt } from "./Seasons";
import { windStrengthAt } from "./Wind";

export const MAX_SNOW = 90;

export function snowflakeAt(index: number, t: number, params: SceneParams, w: number, h: number): SnowState {
  const weights = seasonWeightsAt(t, params);
  const winter = weights[3];
  const startX = hash1(index, 111) * w;
  const startY = hash1(index, 222) * h;
  // Different fall speeds per index, as a fraction of the height per second.
  const speed = h * (0.04 + 0.05 * hash1(index, 333));
  const y = h > 0 ? mod(startY + t * speed, h) : 0;
  const phase = hash1(index, 444) * TAU;
  const sway = Math.sin(t * 0.6 + phase) * (6 + 12 * hash1(index, 555));
  const wind = windStrengthAt(t, params.wind);
  const drift = wind * 20 * Math.sin(t * 0.23 + phase);
  const x = w > 0 ? mod(startX + sway + drift, w) : 0;
  const size = 1 + 2.2 * hash1(index, 666);
  const alpha =
    winter > 0.02 ? clamp01(winter) * clamp01(params.particles) * (0.55 + 0.45 * hash1(index, 777)) : 0;
  return { x: clamp(x, 0, Math.max(0, w - 1e-6)), y: clamp(y, 0, Math.max(0, h - 1e-6)), size, alpha };
}

/** Snow cover lags the winter weight: it settles once winter is established. */
export function snowAmount(weights: readonly [number, number, number, number]): number {
  return smoothstep(0.55, 0.95, weights[3]);
}
