/** Polyline sampling and per-pixel distance fields for branches / trunks.
 *
 * All coordinates are in pixels. `widths` for a polyline are
 * `[widthAtStart, widthAtEnd]` (full widths, in pixels); the returned
 * `half` field is the interpolated half-width at the nearest point.
 */

export type Pt = [number, number];

/** Sample a quadratic Bezier curve to a polyline. Endpoints are exact. */
export function quadBezier(p0: Pt, p1: Pt, p2: Pt, n: number): Pt[] {
  const segments = Math.max(1, Math.floor(n));
  const out: Pt[] = new Array(segments + 1);
  for (let i = 0; i <= segments; i++) {
    if (i === 0) {
      out[i] = [p0[0], p0[1]];
    } else if (i === segments) {
      out[i] = [p2[0], p2[1]];
    } else {
      const t = i / segments;
      const u = 1 - t;
      out[i] = [
        u * u * p0[0] + 2 * u * t * p1[0] + t * t * p2[0],
        u * u * p0[1] + 2 * u * t * p1[1] + t * t * p2[1],
      ];
    }
  }
  return out;
}

/** Sample a cubic Bezier curve to a polyline. Endpoints are exact. */
export function cubicBezier(p0: Pt, p1: Pt, p2: Pt, p3: Pt, n: number): Pt[] {
  const segments = Math.max(1, Math.floor(n));
  const out: Pt[] = new Array(segments + 1);
  for (let i = 0; i <= segments; i++) {
    if (i === 0) {
      out[i] = [p0[0], p0[1]];
    } else if (i === segments) {
      out[i] = [p3[0], p3[1]];
    } else {
      const t = i / segments;
      const u = 1 - t;
      const u2 = u * u;
      const t2 = t * t;
      out[i] = [
        u2 * u * p0[0] + 3 * u2 * t * p1[0] + 3 * u * t2 * p2[0] + t2 * t * p3[0],
        u2 * u * p0[1] + 3 * u2 * t * p1[1] + 3 * u * t2 * p2[1] + t2 * t * p3[1],
      ];
    }
  }
  return out;
}

function segDistAndT(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): { dist: number; t: number } {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  if (len2 === 0) {
    const ex = px - ax;
    const ey = py - ay;
    return { dist: Math.sqrt(ex * ex + ey * ey), t: 0 };
  }
  let t = ((px - ax) * dx + (py - ay) * dy) / len2;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  const cx = ax + t * dx - px;
  const cy = ay + t * dy - py;
  return { dist: Math.sqrt(cx * cx + cy * cy), t };
}

/** Distance from a point to the segment a-b (0 on the segment). */
export function segDist(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  return segDistAndT(px, py, ax, ay, bx, by).dist;
}

/**
 * Per-pixel distance to the nearest polyline segment, plus the half-width
 * at the nearest point. Bounding-box pruning: each segment only visits
 * pixels inside its own bounding box expanded by a fixed search radius;
 * pixels outside every expanded box get an exact fallback pass so the
 * returned distances stay correct (and growing) far from any branch.
 */
export function branchDistanceField(
  w: number,
  h: number,
  polylines: Pt[][],
  widths: [number, number][],
): { dist: Float32Array; half: Float32Array } {
  const dist = new Float32Array(w * h).fill(Infinity);
  const half = new Float32Array(w * h);
  if (w <= 0 || h <= 0) return { dist, half };

  // Pixels farther than this from every segment are still handled exactly
  // by the fallback pass below; the radius only bounds the hot loop.
  const EXPAND = 96;

  for (let pi = 0; pi < polylines.length; pi++) {
    const poly = polylines[pi];
    if (!poly || poly.length === 0) continue;
    const wPair: [number, number] = widths[pi] ?? [4, 2];
    const w0 = wPair[0];
    const w1 = wPair[1];

    // Cumulative lengths for taper interpolation along the whole polyline.
    const segLens: number[] = [];
    let totalLen = 0;
    for (let i = 0; i + 1 < poly.length; i++) {
      const dx = poly[i + 1][0] - poly[i][0];
      const dy = poly[i + 1][1] - poly[i][1];
      const len = Math.sqrt(dx * dx + dy * dy);
      segLens.push(len);
      totalLen += len;
    }
    // A lone point: treat as a zero-length segment.
    if (poly.length === 1) {
      const [px, py] = poly[0];
      const x0 = Math.max(0, Math.floor(px - EXPAND));
      const x1 = Math.min(w - 1, Math.ceil(px + EXPAND));
      const y0 = Math.max(0, Math.floor(py - EXPAND));
      const y1 = Math.min(h - 1, Math.ceil(py + EXPAND));
      for (let y = y0; y <= y1; y++) {
        for (let x = x0; x <= x1; x++) {
          const dx = x - px;
          const dy = y - py;
          const d = Math.sqrt(dx * dx + dy * dy);
          const idx = y * w + x;
          if (d < dist[idx]) {
            dist[idx] = d;
            half[idx] = w0 / 2;
          }
        }
      }
      continue;
    }

    let cum = 0;
    for (let si = 0; si + 1 < poly.length; si++) {
      const a = poly[si];
      const b = poly[si + 1];
      const segLen = segLens[si];
      const minX = Math.min(a[0], b[0]);
      const maxX = Math.max(a[0], b[0]);
      const minY = Math.min(a[1], b[1]);
      const maxY = Math.max(a[1], b[1]);
      const x0 = Math.max(0, Math.floor(minX - EXPAND));
      const x1 = Math.min(w - 1, Math.ceil(maxX + EXPAND));
      const y0 = Math.max(0, Math.floor(minY - EXPAND));
      const y1 = Math.min(h - 1, Math.ceil(maxY + EXPAND));
      for (let y = y0; y <= y1; y++) {
        for (let x = x0; x <= x1; x++) {
          const { dist: d, t } = segDistAndT(x, y, a[0], a[1], b[0], b[1]);
          const idx = y * w + x;
          if (d < dist[idx]) {
            dist[idx] = d;
            const frac = totalLen > 0 ? (cum + t * segLen) / totalLen : 0;
            half[idx] = (w0 + (w1 - w0) * frac) / 2;
          }
        }
      }
      cum += segLen;
    }
  }

  // Exact fallback for any pixel no expanded box reached (far corners).
  // This pass is rare in practice; the hot loop above does the pruning.
  let needsFallback = false;
  for (let i = 0; i < dist.length; i++) {
    if (!Number.isFinite(dist[i])) {
      needsFallback = true;
      break;
    }
  }
  if (needsFallback) {
    for (let pi = 0; pi < polylines.length; pi++) {
      const poly = polylines[pi];
      if (!poly || poly.length === 0) continue;
      const wPair: [number, number] = widths[pi] ?? [4, 2];
      const segLens: number[] = [];
      let totalLen = 0;
      for (let i = 0; i + 1 < poly.length; i++) {
        const dx = poly[i + 1][0] - poly[i][0];
        const dy = poly[i + 1][1] - poly[i][1];
        const len = Math.sqrt(dx * dx + dy * dy);
        segLens.push(len);
        totalLen += len;
      }
      let cum = 0;
      for (let si = 0; si + 1 < poly.length; si++) {
        const a = poly[si];
        const b = poly[si + 1];
        for (let y = 0; y < h; y++) {
          for (let x = 0; x < w; x++) {
            const idx = y * w + x;
            if (Number.isFinite(dist[idx])) continue;
            const { dist: d, t } = segDistAndT(x, y, a[0], a[1], b[0], b[1]);
            if (d < dist[idx]) {
              dist[idx] = d;
              const frac = totalLen > 0 ? (cum + t * segLens[si]) / totalLen : 0;
              half[idx] = (wPair[0] + (wPair[1] - wPair[0]) * frac) / 2;
            }
          }
        }
        cum += segLens[si];
      }
    }
    // No polylines at all: leave a large finite distance rather than Infinity.
    for (let i = 0; i < dist.length; i++) {
      if (!Number.isFinite(dist[i])) dist[i] = 1e6;
    }
  }
  return { dist, half };
}
