/** Season weights over the loop: trapezoid plateaus, seamless wrap. */
import type { SceneParams, SeasonWeights } from "../engine/types";
import { fract, smoothstep } from "../utils/math";

const SEASON_NAMES = ["spring", "summer", "autumn", "winter"] as const;

/**
 * Keyframes: [phase, weights]. Summer is pure 0–0.24, autumn pure
 * 0.36–0.50 (centre ~0.43), winter pure 0.70–0.94 (centre ~0.82),
 * then a short spring plateau before returning to summer at phase 1.
 * Every keyframe sums to 1, so interpolated weights always sum to 1.
 *
 * Stage 8 correction: winter pure used to start at 0.66. The
 * reference frame at t=14s (phase 0.662, labelled winter, snowfall
 * established) still shows golden-brown grass with only patchy
 * snow — a mid-transition ground, i.e. winter weight ~0.9, not 1.
 * Full snow ground appears by t=15s (phase 0.71). Moving the
 * winter anchor to 0.70 puts phase 0.662 at winter weight 0.90
 * (patchy snow via the snow lag) and phase 0.71 at pure winter.
 * No other anchor moved: t=1/5 summer, t=9 autumn, t=19 winter and
 * t=20.5 spring frames all still sit on their plateaus.
 */
const ANCHORS: Array<[number, SeasonWeights]> = [
  [0.0, [0, 1, 0, 0]],
  [0.24, [0, 1, 0, 0]],
  [0.36, [0, 0, 1, 0]],
  [0.5, [0, 0, 1, 0]],
  [0.7, [0, 0, 0, 1]],
  [0.82, [0, 0, 0, 1]],
  [0.94, [0, 0, 0, 1]],
  [0.97, [1, 0, 0, 0]],
  [0.985, [1, 0, 0, 0]],
  [1.0, [0, 1, 0, 0]],
];

export function seasonWeights(phase: number): SeasonWeights {
  const p = fract(phase);
  let i = 0;
  while (i < ANCHORS.length - 2 && p >= ANCHORS[i + 1][0]) i++;
  const [p0, w0] = ANCHORS[i];
  const [p1, w1] = ANCHORS[i + 1];
  const local = p1 > p0 ? (p - p0) / (p1 - p0) : 0;
  const u = smoothstep(0, 1, local);
  return [
    w0[0] + (w1[0] - w0[0]) * u,
    w0[1] + (w1[1] - w0[1]) * u,
    w0[2] + (w1[2] - w0[2]) * u,
    w0[3] + (w1[3] - w0[3]) * u,
  ];
}

export function seasonName(weights: SeasonWeights): string {
  let best = 0;
  for (let i = 1; i < 4; i++) {
    if (weights[i] > weights[best]) best = i;
  }
  return SEASON_NAMES[best];
}

export function seasonWeightsAt(t: number, params: SceneParams): SeasonWeights {
  const held = Math.round(params.seasonMode);
  if (held >= 1 && held <= 4) {
    const w: SeasonWeights = [0, 0, 0, 0];
    w[held - 1] = 1;
    return w;
  }
  const cycle = params.cycle > 0 ? params.cycle : 1;
  const phase = (t * params.seasonSpeed) / cycle;
  return seasonWeights(phase);
}
