/** Directional sunlight: light shafts through canopy gaps and the
 * density-projected tree shadow on the grass.
 *
 * The sun sits off-frame upper-left, so light travels down-right.
 * Both fields are computed once in `prepare()` by marching a ray
 * from each pixel up-left through the cached foliage density
 * (crown + curtain) and accumulating what lies above it — a
 * coarse cumulative-density approximation, not a per-frame
 * calculation. Only the gentle shimmer applied in `paint()` varies
 * with time. All fields are deterministic for a fixed size.
 *
 * Shafts appear only where gaps exist above the pixel: a pixel
 * under dense foliage gets a low shaft value, a pixel under a gap
 * gets a high one. The shadow field is the complement projected
 * onto the grass: high where dense foliage lies up-left, with
 * dapple holes left for the shaft field to open in `paint()`.
 */
import { clamp01 } from "../utils/math";

/** Ray step up-left, in pixels: steep, slightly left — sun upper-left. */
export const SUN_RAY_STEP_X = -4;
export const SUN_RAY_STEP_Y = -18;
/** Shaft ray length: 26 steps reaches ~470px up, through the crown
 * and down to the grass bank, so shafts and shadows stay
 * gap-driven across the whole frame, not only near the canopy. */
export const SHAFT_STEPS = 26;
/** Shadow ray length: same reach as the shaft ray. */
export const SHADOW_STEPS = 26;

/**
 * Foliage density along the sun ray above (x, y): the mean and the
 * maximum crown+curtain density over `steps` samples marching
 * up-left. Sampling stops at the top of the frame. Deterministic
 * and allocation-free.
 */
export function rayDensity(
  crown: Float32Array,
  curtain: Float32Array,
  w: number,
  h: number,
  x: number,
  y: number,
  steps: number,
): { mean: number; max: number } {
  let sum = 0;
  let count = 0;
  let max = 0;
  for (let k = 1; k <= steps; k++) {
    let sx = Math.round(x + k * SUN_RAY_STEP_X);
    const sy = Math.round(y + k * SUN_RAY_STEP_Y);
    if (sy < 0) break;
    // Samples that leave the frame sideways clamp to the edge
    // column: the ray slides along the frame edge instead of
    // reading open sky, so left-edge pixels do not wash out to a
    // uniform shaft where the ray exits the frame.
    if (sx < 0) sx = 0;
    if (sx >= w) sx = w - 1;
    const idx = sy * w + sx;
    const d = clamp01(crown[idx] + curtain[idx] * 0.7);
    sum += d;
    count++;
    if (d > max) max = d;
  }
  return { mean: count > 0 ? sum / count : 0, max };
}

/** Small separable soften pass (5-tap horizontal, 3-tap vertical). */
function softenField(field: Float32Array, w: number, h: number): Float32Array {
  const tmp = new Float32Array(w * h);
  const hw = [0.1, 0.2, 0.4, 0.2, 0.1];
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      let v = 0;
      for (let k = -2; k <= 2; k++) {
        const sx = Math.min(w - 1, Math.max(0, x + k));
        v += field[row + sx] * hw[k + 2];
      }
      tmp[row + x] = v;
    }
  }
  const out = new Float32Array(w * h);
  const vw = [0.25, 0.5, 0.25];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let v = 0;
      for (let k = -1; k <= 1; k++) {
        const sy = Math.min(h - 1, Math.max(0, y + k));
        v += tmp[sy * w + x] * vw[k + 1];
      }
      out[y * w + x] = v;
    }
  }
  return out;
}

/**
 * Light-shaft field in [0, 1] for every pixel below the upper crown
 * (rows at or below 28% of height; above that it is 0). High only
 * where the ray above passes through gaps; pixels inside dense
 * foliage read 0, so shafts never paint over the canopy itself.
 * Softened, so shaft edges are soft, not hard stripes.
 */
export function computeShaftField(
  w: number,
  h: number,
  crown: Float32Array,
  curtain: Float32Array,
): Float32Array {
  const raw = new Float32Array(w * h);
  const startY = Math.floor(h * 0.28);
  for (let y = startY; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const idx = row + x;
      if (crown[idx] > 0.55) continue;
      const { mean } = rayDensity(crown, curtain, w, h, x, y, SHAFT_STEPS);
      // Gap-driven: strong when the ray above passes through
      // little foliage (a gap, or open sky above the pixel — both
      // mean unobstructed sun), weak under dense foliage. No
      // max-density gate: gating on the max made shafts and
      // shadows rise together wherever any dense foliage lay above.
      raw[idx] = Math.exp(-5.5 * mean);
    }
  }
  return softenField(raw, w, h);
}

/**
 * Tree-shadow field in [0, 1], defined on the grass bank only
 * (rows at or below each column's `bankY`; 0 elsewhere). High where
 * dense foliage lies up-left along the sun ray — the shadow cast
 * down-right from the canopy, shaped by foliage density rather
 * than one smooth blob. Softened like the shaft field; the dapple
 * holes are opened in `paint()` by subtracting shaft light, not by
 * cutting holes in this field.
 */
export function computeShadowField(
  w: number,
  h: number,
  crown: Float32Array,
  curtain: Float32Array,
  bankY: Float32Array,
): Float32Array {
  const raw = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      if (y < bankY[x] - 2) continue;
      const { mean } = rayDensity(crown, curtain, w, h, x, y, SHADOW_STEPS);
      raw[row + x] = clamp01(0.12 + 1.35 * mean);
    }
  }
  return softenField(raw, w, h);
}
