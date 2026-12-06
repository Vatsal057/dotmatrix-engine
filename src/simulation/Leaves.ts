/** Falling leaves. Pure functions of simulation time t. Pixel coordinates. */
import type { LeafState, Rgb, SceneParams } from "../engine/types";
import { hash1 } from "../utils/hash";
import { clamp, clamp01, mod, smoothstep, TAU } from "../utils/math";
import { seasonWeightsAt } from "./Seasons";
import { windStrengthAt } from "./Wind";

export const MAX_LEAVES = 64;

const PALETTE: Rgb[] = [
  [0.85, 0.45, 0.12],
  [0.92, 0.62, 0.18],
  [0.72, 0.35, 0.1],
  [0.8, 0.52, 0.22],
  [0.62, 0.3, 0.12],
  [0.88, 0.38, 0.08],
];

/** Deterministic per-leaf fall cycle. Shared by leafAt and the ripple schedule. */
export function leafCycleParams(index: number): {
  offset: number;
  fallDuration: number;
  restDuration: number;
  total: number;
} {
  const fallDuration = 6 + 5 * hash1(index, 202);
  const restDuration = 1.5 + 2 * hash1(index, 303);
  const total = fallDuration + restDuration;
  const offset = hash1(index, 101) * total;
  return { offset, fallDuration, restDuration, total };
}

export function leafAt(index: number, t: number, params: SceneParams, w: number, h: number): LeafState {
  const weights = seasonWeightsAt(t, params);
  const autumn = weights[2];
  const { offset, fallDuration, total } = leafCycleParams(index);
  const local = mod(t + offset, total);
  const falling = local < fallDuration;
  const p = falling ? local / fallDuration : 1;

  const startX = hash1(index, 606) * w;
  // Landing zone: about a third of leaves land on the water
  // (water band 48%-68% of height) and ripple there; the rest land
  // on the grass bank. Previously every leaf landed on the grass
  // and the "on water" split sat inside the grass band, so
  // water-landing ripples were drawn on the bank.
  const waterZone = hash1(index, 808) < 0.35;
  const groundNorm = waterZone
    ? 0.52 + 0.14 * hash1(index, 404)
    : 0.78 + 0.19 * hash1(index, 404);
  const groundY = groundNorm * h;
  const phase = hash1(index, 303) * TAU;
  const amp = 8 + 20 * hash1(index, 202);
  // Each leaf sways at its own frequency with a second harmonic,
  // so falls do not share one synchronised pendulum.
  const freq = 1.4 + 1.2 * hash1(index, 909);
  const swayLocal = falling ? local : fallDuration;
  const sway =
    Math.sin(swayLocal * freq + phase) * amp +
    0.35 * amp * Math.sin(swayLocal * freq * 2.3 + phase * 1.7);
  // Wind drift is evaluated at the landing time for a landed leaf,
  // so a resting leaf stays put instead of sliding with every gust.
  const windT = falling ? t : t - (local - fallDuration);
  const wind = windStrengthAt(windT, params.wind);
  const xRaw =
    startX + sway + wind * 18 * p + (hash1(index, 505) - 0.5) * 10 * p;
  const x = w > 0 ? clamp(xRaw, 0, Math.max(0, w - 1e-6)) : 0;
  // Per-leaf fall profile: the ease exponent varies, so leaves
  // accelerate differently instead of sharing one smoothstep shape.
  const easePow = 0.85 + 0.5 * hash1(index, 910);
  const y = h > 0 ? clamp(groundY * smoothstep(0, 1, Math.pow(p, easePow)), 0, Math.max(0, h - 1e-6)) : 0;
  const angle =
    hash1(index, 505) * TAU + p * 2.2 + Math.sin(swayLocal * 2.6 + phase) * 0.5;

  const fadeIn = smoothstep(0, 0.12, p);
  const fadeOut = 1 - 0.25 * smoothstep(0.85, 1, p);
  const alphaRaw = fadeIn * fadeOut;
  const alpha = autumn > 0.02 ? alphaRaw * autumn * clamp01(params.particles) : 0;

  const colourSeed = hash1(index, 707);
  const picked = PALETTE[Math.min(PALETTE.length - 1, Math.floor(colourSeed * PALETTE.length))];
  const colour: Rgb = [picked[0], picked[1], picked[2]];

  return {
    x,
    y,
    angle,
    alpha,
    colour,
    landed: !falling,
    onWater: !falling && waterZone,
  };
}

/** Ground litter: high in autumn, low otherwise, buried once snow settles. */
export function leafLitterAmount(weights: readonly [number, number, number, number]): number {
  const snowCover = smoothstep(0.55, 0.95, weights[3]);
  return clamp01(weights[2]) * (1 - snowCover);
}
