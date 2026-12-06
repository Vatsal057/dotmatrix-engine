/** Deterministic value noise and fBm fields over TypedArrays. */
import { mulberry32 } from "./hash";

/** Bilinear sample of a Float32Array field, clamped at edges. */
export function sampleField(field: Float32Array, w: number, h: number, x: number, y: number): number {
  const cx = x < 0 ? 0 : x > w - 1 ? w - 1 : x;
  const cy = y < 0 ? 0 : y > h - 1 ? h - 1 : y;
  const x0 = Math.min(w - 2, Math.floor(cx));
  const y0 = Math.min(h - 2, Math.floor(cy));
  const fx = cx - x0;
  const fy = cy - y0;
  const i = y0 * w + x0;
  const v00 = field[i];
  const v10 = field[i + 1];
  const v01 = field[i + w];
  const v11 = field[i + w + 1];
  return v00 + (v10 - v00) * fx + (v01 - v00) * fy + (v00 - v10 - v01 + v11) * fx * fy;
}

/** Tiling (wrapping) bilinear sample. */
export function sampleFieldWrap(field: Float32Array, w: number, h: number, x: number, y: number): number {
  const wx = ((x % w) + w) % w;
  const wy = ((y % h) + h) % h;
  return sampleField(field, w, h, wx, wy);
}

/**
 * Smooth value-noise field in [0, 1]. cellX/cellY are lattice spacings in
 * pixels; a small cellX with large cellY gives vertical streaks.
 */
export function makeNoiseField(w: number, h: number, cellX: number, cellY: number, seed: number): Float32Array {
  const gw = Math.max(2, Math.ceil(w / cellX) + 2);
  const gh = Math.max(2, Math.ceil(h / cellY) + 2);
  const rng = mulberry32(seed);
  const lattice = new Float32Array(gw * gh);
  for (let i = 0; i < lattice.length; i++) lattice[i] = rng();
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const gy = (y / cellY) * ((gh - 1) / Math.max(1, h / cellY));
    const y0 = Math.min(gh - 2, Math.floor(gy));
    const fy = gy - y0;
    const uy = fy * fy * (3 - 2 * fy);
    for (let x = 0; x < w; x++) {
      const gx = (x / cellX) * ((gw - 1) / Math.max(1, w / cellX));
      const x0 = Math.min(gw - 2, Math.floor(gx));
      const fx = gx - x0;
      const ux = fx * fx * (3 - 2 * fx);
      const i = y0 * gw + x0;
      const top = lattice[i] + (lattice[i + 1] - lattice[i]) * ux;
      const bot = lattice[i + gw] + (lattice[i + gw + 1] - lattice[i + gw]) * ux;
      out[y * w + x] = top + (bot - top) * uy;
    }
  }
  return out;
}

/** Fractal sum of noise fields, normalised to [0, 1]. */
export function makeFbmField(w: number, h: number, baseCell: number, seed: number, octaves = 3): Float32Array {
  const out = new Float32Array(w * h);
  let amp = 1;
  let norm = 0;
  for (let o = 0; o < octaves; o++) {
    const cell = Math.max(2, baseCell / Math.pow(2, o));
    const tex = makeNoiseField(w, h, cell, cell, seed + o * 101);
    for (let i = 0; i < out.length; i++) out[i] += tex[i] * amp;
    norm += amp;
    amp *= 0.5;
  }
  for (let i = 0; i < out.length; i++) out[i] /= norm;
  return out;
}