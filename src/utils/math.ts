/** Small numeric helpers. Channels and weights are floats in [0, 1] unless noted. */
export const TAU = Math.PI * 2;

export function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}
export function clamp01(v: number): number {
  return clamp(v, 0, 1);
}
export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}
/** Smoothstep between two edges. */
export function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}
/** Fractional part, always in [0, 1). */
export function fract(x: number): number {
  return x - Math.floor(x);
}
/** Positive modulo. */
export function mod(x: number, n: number): number {
  return ((x % n) + n) % n;
}
