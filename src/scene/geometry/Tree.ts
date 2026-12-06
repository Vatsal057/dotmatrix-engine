/** Procedural tree geometry in normalised scene coordinates.
 *
 * Normalised coords: x in [-aspect/2, aspect/2], y in [-0.5, 0.5],
 * origin top-left. Polylines are normalised; widths are fractions of
 * the scene height (so a width of 0.05 is 5% of the buffer height in
 * pixels once scaled). `canopy` and `attachments` are normalised too.
 * Generation is deterministic for a fixed (aspect, seed): only the
 * seeded RNG below is used, never Math.random.
 *
 * Structure (Stage 3): a wide trunk on the right, three primary
 * limbs grown from the trunk (one near-horizontal "swing limb" that
 * carries the swing, one high arch into the crown, one lower limb),
 * secondary branches grown recursively off the primaries, and
 * tertiary twigs grown off the secondaries. Branching is asymmetric
 * by construction: spawn positions, divergence angles, lengths and
 * curvatures are all seeded, and no child mirrors another. The
 * canopy is a list of overlapping irregular foliage clusters, not
 * one ellipse: density comes from the cluster falloffs plus
 * multi-scale noise, with real gaps between clusters and hanging
 * strands below the lower clusters.
 */
import { clamp01 } from "../../utils/math";
import { mulberry32 } from "../../utils/hash";
import { makeFbmField, makeNoiseField } from "../../utils/noise";
import { cubicBezier, quadBezier, type Pt } from "./Branch";

/** One foliage cluster: an irregular blob of leaves. */
export interface FoliageCluster {
  /** Centre, normalised. */
  cx: number;
  cy: number;
  /** Radii, normalised (x radius in the same units as x). */
  rx: number;
  ry: number;
  /** Peak density in [0, 1]. */
  density: number;
  /** Sun exposure in [0, 1]: high for upper-left clusters, low for shaded interior ones. */
  sun: number;
  /** Length of the hanging strands below this cluster, normalised; 0 = none. */
  hangLen: number;
}

export interface TreeGeometry {
  trunk: Pt[];
  trunkWidths: [number, number];
  branches: Pt[][];
  branchWidths: [number, number][];
  /** Depth of each branch: 0 = primary limb, 1 = secondary, 2 = tertiary twig. */
  branchDepths: number[];
  /** Bounding ellipse of the crown (kept for layout checks); the real
   * canopy shape is `clusters`. Lower edge cy + ry is ~36% of height. */
  canopy: { cx: number; cy: number; rx: number; ry: number };
  /** Foliage clusters, roughly 14-20, seeded and asymmetric. */
  clusters: FoliageCluster[];
  /** Swing attachment points (normalised). Exactly one for this scene. */
  attachments: Pt[];
}

const DEFAULT_SEED = 20261206;

function jitter(rng: () => number, v: number, amount: number): number {
  return v + (rng() * 2 - 1) * amount;
}

/** Rotate a direction vector by `angle` radians (y-down screen coords). */
function rotate(dir: Pt, angle: number): Pt {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return [dir[0] * c - dir[1] * s, dir[0] * s + dir[1] * c];
}

function normalise(dir: Pt): Pt {
  const len = Math.hypot(dir[0], dir[1]);
  return len > 0 ? [dir[0] / len, dir[1] / len] : [1, 0];
}

/** Point at parameter t along a polyline (linear between vertices). */
function polyPoint(poly: Pt[], t: number): Pt {
  if (poly.length === 0) return [0, 0];
  if (poly.length === 1) return [poly[0][0], poly[0][1]];
  const clamped = t < 0 ? 0 : t > 1 ? 1 : t;
  const pos = clamped * (poly.length - 1);
  const i = Math.min(poly.length - 2, Math.floor(pos));
  const f = pos - i;
  return [
    poly[i][0] + (poly[i + 1][0] - poly[i][0]) * f,
    poly[i][1] + (poly[i + 1][1] - poly[i][1]) * f,
  ];
}

/** Unit tangent at parameter t along a polyline. */
function polyTangent(poly: Pt[], t: number): Pt {
  const i = Math.max(0, Math.min(poly.length - 2, Math.floor(t * (poly.length - 1))));
  return normalise([poly[i + 1][0] - poly[i][0], poly[i + 1][1] - poly[i][1]]);
}

/**
 * Grow one child branch from a point on `parent` at parameter `t`.
 * The child heads off at `angle` radians from the parent's tangent,
 * curves by `curve` (perpendicular offset at the midpoint, normalised
 * units), and tapers from `w0` to `w1`. The child is shortened until
 * its tip stays inside the frame (top bleed allowed to y -0.55).
 */
function growChild(
  parent: Pt[],
  t: number,
  angle: number,
  length: number,
  curve: number,
  w0: number,
  w1: number,
  aspect: number,
): { poly: Pt[]; widths: [number, number] } {
  const origin = polyPoint(parent, t);
  const tangent = polyTangent(parent, t);
  const dir = rotate(tangent, angle);
  let len = length;
  let end: Pt = [origin[0] + dir[0] * len, origin[1] + dir[1] * len];
  for (let tries = 0; tries < 5; tries++) {
    if (end[1] >= -0.55 && end[0] > -0.5 * aspect - 0.02 && end[0] < 0.5 * aspect + 0.02) break;
    len *= 0.6;
    end = [origin[0] + dir[0] * len, origin[1] + dir[1] * len];
  }
  const perp = rotate(dir, Math.PI / 2);
  const mid: Pt = [
    origin[0] + dir[0] * len * 0.5 + perp[0] * curve,
    origin[1] + dir[1] * len * 0.5 + perp[1] * curve,
  ];
  const poly = quadBezier(origin, mid, end, 6);
  return { poly, widths: [w0, w1] };
}

/** Build the tree. Identical (aspect, seed) calls return deep-equal geometry. */
export function generateTree(aspect: number, seed: number = DEFAULT_SEED): TreeGeometry {
  const a = aspect;
  const rng = mulberry32(seed | 0);

  // Trunk: a wide, massive trunk at the far right, centreline near
  // 91-95% of frame width (left edge ~85-88%), leaning slightly left
  // going up, from below the frame into the canopy. Jitter is tiny so
  // the trunk always stays on the right. Widths are fractions of
  // scene height: the trunk reads as a mass, not a pole, and its
  // right side bleeds off the frame edge. (Stage 1 position kept.)
  const trunkBaseX = 0.44 * a;
  const p0: Pt = [trunkBaseX, 0.58];
  const p1: Pt = [jitter(rng, 0.45 * a, 0.008 * a), 0.28];
  const p2: Pt = [jitter(rng, 0.43 * a, 0.008 * a), 0.02];
  const p3: Pt = [jitter(rng, 0.41 * a, 0.008 * a), -0.3];
  const trunk = cubicBezier(p0, p1, p2, p3, 16);
  const trunkWidths: [number, number] = [0.16, 0.09];

  // --- Primary limbs (depth 0), seeded-jittered Beziers from the trunk ---
  // Swing limb: leaves the trunk high, arcs left with a gentle
  // sag at ~20% of frame height, in open space below the crown. The
  // swing hangs from a point ~62% along it. Thick, so it reads in
  // winter.
  const swingLimb = cubicBezier(
    [jitter(rng, 0.415 * a, 0.006 * a), jitter(rng, -0.24, 0.008)],
    [jitter(rng, 0.26 * a, 0.012 * a), jitter(rng, -0.26, 0.01)],
    [jitter(rng, 0.08 * a, 0.012 * a), jitter(rng, -0.325, 0.01)],
    [jitter(rng, -0.3 * a, 0.015 * a), jitter(rng, -0.29, 0.012)],
    16,
  );
  // High arch: leaves the trunk top and climbs left into the crown.
  const highArch = cubicBezier(
    [jitter(rng, 0.42 * a, 0.006 * a), jitter(rng, -0.3, 0.008)],
    [jitter(rng, 0.22 * a, 0.012 * a), jitter(rng, -0.4, 0.012)],
    [jitter(rng, -0.05 * a, 0.012 * a), jitter(rng, -0.47, 0.012)],
    [jitter(rng, -0.36 * a, 0.015 * a), jitter(rng, -0.44, 0.012)],
    14,
  );
  // Lower limb: leaves the trunk lower, reaches left below the crown
  // on the right side of the frame; crosses behind the swing ropes.
  const lowerLimb = cubicBezier(
    [jitter(rng, 0.435 * a, 0.006 * a), jitter(rng, -0.1, 0.008)],
    [jitter(rng, 0.32 * a, 0.012 * a), jitter(rng, -0.16, 0.01)],
    [jitter(rng, 0.18 * a, 0.012 * a), jitter(rng, -0.19, 0.01)],
    [jitter(rng, 0.08 * a, 0.012 * a), jitter(rng, -0.18, 0.01)],
    12,
  );

  const branches: Pt[][] = [swingLimb, highArch, lowerLimb];
  const branchWidths: [number, number][] = [
    [0.02, 0.007],
    [0.017, 0.005],
    [0.019, 0.006],
  ];
  const branchDepths: number[] = [0, 0, 0];

  // --- Secondary branches (depth 1), grown recursively off primaries ---
  const secondaries: Pt[][] = [];
  const secondaryWidths: [number, number][] = [];
  const spawnTs = [0.38, 0.58, 0.78, 0.92];
  for (let pi = 0; pi < 3; pi++) {
    const parent = branches[pi];
    const parentW0 = branchWidths[pi][0];
    for (const t of spawnTs) {
      if (rng() < 0.18) continue; // occasional missing branch: asymmetry
      const roll = rng();
      // Upward children climb into the crown, drooping ones hang
      // below the limb (the bare winter twigs), side ones fill out.
      const angle =
        roll < 0.5
          ? -0.35 - rng() * 0.65
          : roll < 0.75
            ? 0.5 + rng() * 0.5
            : -0.3 + rng() * 0.6;
      const length = 0.07 + rng() * 0.09;
      const curve = (rng() * 2 - 1) * 0.025;
      const child = growChild(parent, t, angle, length, curve, parentW0 * 0.52, 0.0035, a);
      secondaries.push(child.poly);
      secondaryWidths.push(child.widths);
    }
  }
  for (let i = 0; i < secondaries.length; i++) {
    branches.push(secondaries[i]);
    branchWidths.push(secondaryWidths[i]);
    branchDepths.push(1);
  }

  // --- Tertiary twigs (depth 2), grown off the secondaries ---
  const tertiaryStart = branches.length;
  for (let si = 0; si < secondaries.length; si++) {
    const parent = secondaries[si];
    for (const t of [0.55, 0.85]) {
      if (rng() < 0.3) continue;
      const droop = rng() < 0.4;
      const angle = droop ? 0.7 + rng() * 0.6 : -0.3 - rng() * 0.6;
      const length = 0.035 + rng() * 0.045;
      const curve = (rng() * 2 - 1) * 0.015;
      const child = growChild(parent, t, angle, length, curve, 0.0055, 0.002, a);
      branches.push(child.poly);
      branchWidths.push(child.widths);
      branchDepths.push(2);
    }
  }
  void tertiaryStart;

  // --- Foliage clusters (seeded, asymmetric) ---
  // Rows across the crown, plus hanging clusters on the left/centre
  // whose strands trail down below the crown's lower edge. The first
  // top-row cluster is anchored over the frame centre so the crown
  // is solid where it bleeds off the top.
  const clusters: FoliageCluster[] = [];
  const sunFor = (cx: number, cy: number): number => {
    const v =
      1.05 - 0.55 * (cx / a + 0.5) - 0.45 * (cy + 0.5) + (rng() * 2 - 1) * 0.08;
    return clamp01(v);
  };
  const addRow = (
    count: number,
    cyBase: number,
    xMin: number,
    xMax: number,
    rxMin: number,
    rxMax: number,
    ryMin: number,
    ryMax: number,
    hangLen: number,
    anchorCentre: boolean,
  ): void => {
    for (let i = 0; i < count; i++) {
      const frac = (i + 0.5) / count;
      let cx = xMin + (xMax - xMin) * frac + (rng() * 2 - 1) * 0.06 * a;
      if (anchorCentre && i === Math.floor(count / 2)) cx = jitter(rng, 0, 0.02 * a);
      const cy = cyBase + (rng() * 2 - 1) * 0.018;
      const rx = (rxMin + rng() * (rxMax - rxMin)) * a;
      const ry = ryMin + rng() * (ryMax - ryMin);
      const density = 0.88 + rng() * 0.12;
      clusters.push({
        cx,
        cy,
        rx,
        ry,
        density,
        sun: sunFor(cx, cy),
        hangLen: hangLen > 0 ? hangLen * (0.7 + rng() * 0.6) : 0,
      });
    }
  };
  // Top row bleeds off the frame; lower rows step down to the crown's
  // lower edge (~36% height), then hanging clusters left/centre.
  addRow(4, -0.545, -0.48 * a, 0.46 * a, 0.1, 0.14, 0.085, 0.12, 0, true);
  addRow(5, -0.435, -0.48 * a, 0.46 * a, 0.09, 0.13, 0.08, 0.115, 0, false);
  addRow(4, -0.325, -0.42 * a, 0.42 * a, 0.09, 0.13, 0.075, 0.11, 0.03, false);
  addRow(3, -0.225, -0.4 * a, 0.36 * a, 0.08, 0.12, 0.07, 0.1, 0.08, false);
  addRow(2, -0.155, -0.32 * a, 0.02 * a, 0.07, 0.1, 0.06, 0.09, 0.13, false);

  // Canopy bounding ellipse (layout descriptor only; the real shape
  // is `clusters`): lower edge at 36% of frame height, top bleeding
  // well off the frame.
  const canopy = { cx: 0, cy: -0.5, rx: 0.7 * a, ry: 0.36 };

  // Swing attachment: a vertex ~62% along the swing limb, in open
  // space below the crown (x near frame centre, y ~20% of height),
  // so the 0.43*h rope puts the seat at ~62% of frame height.
  const attachIdx = Math.round(0.62 * (swingLimb.length - 1));
  const attachments: Pt[] = [[swingLimb[attachIdx][0], swingLimb[attachIdx][1]]];

  return { trunk, trunkWidths, branches, branchWidths, branchDepths, canopy, clusters, attachments };
}

/** Convert normalised polylines to pixel polylines for a w x h buffer. */
export function treePolylinesPx(
  geom: TreeGeometry,
  w: number,
  h: number,
): { trunk: Pt[]; branches: Pt[][] } {
  const aspect = h > 0 ? w / h : 1;
  const toPx = (p: Pt): Pt => [(p[0] / aspect + 0.5) * w, (p[1] + 0.5) * h];
  return {
    trunk: geom.trunk.map(toPx),
    branches: geom.branches.map((poly) => poly.map(toPx)),
  };
}

/**
 * Crown + hanging-curtain density fields in [0, 1], plus the
 * falloff-weighted sun exposure of the dominant cluster at each
 * pixel. Density comes from the cluster list: each cluster
 * contributes a smooth falloff, so the crown has irregular
 * boundaries and genuine gaps between clusters; a coarse noise
 * field opens sky holes in the lower crown (the top band stays
 * solid), and fine noise textures the edges. Strands below hanging
 * clusters use vertical streak noise. Deterministic for a fixed
 * size: all noise fields use fixed seeds.
 */
export function canopyFields(
  w: number,
  h: number,
  geom: TreeGeometry,
): { crown: Float32Array; curtain: Float32Array; clusterSun: Float32Array } {
  const crown = new Float32Array(w * h);
  const curtain = new Float32Array(w * h);
  const clusterSun = new Float32Array(w * h).fill(0.55);
  if (w <= 0 || h <= 0) return { crown, curtain, clusterSun };
  const aspect = w / h;
  const edgeNoise = makeFbmField(w, h, 26, 771, 3);
  const fineNoise = makeFbmField(w, h, 7, 773, 3);
  const gapNoise = makeNoiseField(w, h, 24, 24, 775);
  const strandNoise = makeNoiseField(w, h, 5, 30, 776);
  const clusters = geom.clusters;

  for (let y = 0; y < h; y++) {
    const ny = (y + 0.5) / h - 0.5;
    // Sky holes open below the solid top band (which bleeds off the
    // frame); below it the noise gate opens genuine gaps.
    const holeStrength = clamp01((ny + 0.38) / 0.06);
    for (let x = 0; x < w; x++) {
      const idx = y * w + x;
      const nx = ((x + 0.5) / w - 0.5) * aspect;

      // Strongest contributing cluster; the sun exposure is the
      // dominant cluster's, so neighbouring clusters keep their own
      // localised light instead of averaging into one flat value.
      let best = 0;
      let bestSun = 0.55;
      for (const c of clusters) {
        const dx = (nx - c.cx) / c.rx;
        const dy = (ny - c.cy) / c.ry;
        const e = dx * dx + dy * dy;
        if (e >= 1.25) continue;
        const f = clamp01((1.25 - e) / 0.75);
        const val = f * f * (3 - 2 * f) * c.density;
        if (val > best) {
          best = val;
          bestSun = c.sun;
        }
      }
      if (best > 0) clusterSun[idx] = bestSun;

      const gapGate =
        holeStrength <= 0
          ? 1
          : (1 - holeStrength) * 1 + holeStrength * clamp01((gapNoise[idx] - 0.34) / 0.18);
      const edgeFactor = best > 0.85 ? 1 : 0.78 + 0.22 * edgeNoise[idx];
      const fineFactor = best > 0.85 ? 1 : 0.75 + 0.25 * fineNoise[idx];
      crown[idx] = clamp01(best * edgeFactor * gapGate * fineFactor);

      // Hanging curtain: vertical streaks below clusters with hang.
      let strand = 0;
      for (const c of clusters) {
        if (c.hangLen <= 0) continue;
        const top = c.cy + c.ry * 0.35;
        if (ny <= top || ny > top + c.hangLen) continue;
        const gx = clamp01(1 - ((nx - c.cx) / (c.rx * 1.1)) ** 2);
        if (gx <= 0) continue;
        const vfall = clamp01(1 - (ny - top) / c.hangLen);
        const s = clamp01((strandNoise[idx] - 0.36) / 0.24);
        const val = gx * vfall * s;
        if (val > strand) strand = val;
      }
      curtain[idx] = strand;
    }
  }
  return { crown, curtain, clusterSun };
}
