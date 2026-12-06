/** Interpolation helpers shared by scene and simulation code. */
import { clamp01, lerp } from "./math";

/** Weighted blend of four per-season values, weights in [spring, summer, autumn, winter] order. */
export function blend4(
  w: readonly [number, number, number, number],
  values: readonly [number, number, number, number],
): number {
  return w[0] * values[0] + w[1] * values[1] + w[2] * values[2] + w[3] * values[3];
}

/** Blend two RGB colours (each [r, g, b] in [0, 1]). */
export function blendRgb(a: readonly [number, number, number], b: readonly [number, number, number], t: number): [number, number, number] {
  const u = clamp01(t);
  return [lerp(a[0], b[0], u), lerp(a[1], b[1], u), lerp(a[2], b[2], u)];
}

/** Catmull-Rom interpolation through four samples. */
export function catmullRom(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const t2 = t * t;
  const t3 = t2 * t;
  return 0.5 * (2 * p1 + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (-p0 + 3 * p1 - 3 * p2 + p3) * t3);
}