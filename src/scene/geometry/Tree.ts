/** Procedural tree geometry in normalised scene coordinates.
 *
 * Normalised coords: x in [-aspect/2, aspect/2], y in [-0.5, 0.5],
 * origin top-left. Polylines are normalised; widths are fractions of
 * the scene height (so a width of 0.05 is 5% of the buffer height in
 * pixels once scaled). `canopy` and `attachments` are normalised too.
 * Generation is deterministic for a fixed (aspect, seed): only the
 * seeded RNG below is used, never Math.random.
 */
import { clamp01 } from "../../utils/math";
import { mulberry32 } from "../../utils/hash";
import { makeFbmField, makeNoiseField } from "../../utils/noise";
import { cubicBezier, quadBezier, type Pt } from "./Branch";

export interface TreeGeometry {
  trunk: Pt[];
  trunkWidths: [number, number];
  branches: Pt[][];
  branchWidths: [number, number][];
  canopy: { cx: number; cy: number; rx: number; ry: number };
  /** Swing attachment points (normalised). Exactly one for this scene. */
  attachments: Pt[];
}

const DEFAULT_SEED = 20261206;

function jitter(rng: () => number, v: number, amount: number): number {
  return v + (rng() * 2 - 1) * amount;
}

/** Build the tree. Identical (aspect, seed) calls return deep-equal geometry. */
export function generateTree(aspect: number, seed: number = DEFAULT_SEED): TreeGeometry {
  const a = aspect;
  const rng = mulberry32(seed | 0);

  // Trunk: gentle S-curve on the right side, from below the frame into
  // the canopy. Jitter is tiny so the trunk always stays on the right.
  const trunkBaseX = 0.385 * a;
  const p0: Pt = [trunkBaseX, 0.58];
  const p1: Pt = [jitter(rng, 0.405 * a, 0.008 * a), 0.28];
  const p2: Pt = [jitter(rng, 0.365 * a, 0.008 * a), 0.02];
  const p3: Pt = [jitter(rng, 0.345 * a, 0.008 * a), -0.3];
  const trunk = cubicBezier(p0, p1, p2, p3, 16);
  const trunkWidths: [number, number] = [0.052, 0.03];

  // Main branch A: reaches left and up; carries the swing.
  const aStart: Pt = [0.36 * a, -0.16];
  const aEnd: Pt = [-0.38 * a, -0.44];
  const branchA = cubicBezier(
    aStart,
    [jitter(rng, 0.18 * a, 0.015 * a), jitter(rng, -0.28, 0.015)],
    [jitter(rng, -0.12 * a, 0.015 * a), jitter(rng, -0.38, 0.015)],
    aEnd,
    14,
  );
  // Main branch B: reaches left, slightly lower and shorter.
  const bStart: Pt = [0.37 * a, -0.06];
  const bEnd: Pt = [-0.08 * a, -0.4];
  const branchB = cubicBezier(
    bStart,
    [jitter(rng, 0.24 * a, 0.015 * a), jitter(rng, -0.18, 0.015)],
    [jitter(rng, 0.06 * a, 0.015 * a), jitter(rng, -0.32, 0.015)],
    bEnd,
    12,
  );

  // Secondary branches off the mains.
  const secA = quadBezier(
    [-0.08 * a, -0.34],
    [jitter(rng, -0.18 * a, 0.01 * a), jitter(rng, -0.42, 0.01)],
    [-0.28 * a, -0.48],
    8,
  );
  const secB = quadBezier(
    [0.12 * a, -0.24],
    [jitter(rng, 0.02 * a, 0.01 * a), jitter(rng, -0.34, 0.01)],
    [-0.06 * a, -0.47],
    8,
  );

  // Twigs off the mains, secondaries and tips.
  const twig1 = quadBezier([-0.24 * a, -0.4], [-0.3 * a, -0.46], [-0.34 * a, -0.4], 5);
  const twig2 = quadBezier([-0.02 * a, -0.37], [-0.08 * a, -0.44], [-0.14 * a, -0.42], 5);
  const twig3 = quadBezier([0.2 * a, -0.2], [0.12 * a, -0.28], [0.05 * a, -0.3], 5);
  const twig4 = quadBezier([-0.18 * a, -0.43], [-0.22 * a, -0.49], [-0.27 * a, -0.5], 5);

  const branches: Pt[][] = [branchA, branchB, secA, secB, twig1, twig2, twig3, twig4];
  const branchWidths: [number, number][] = [
    [0.022, 0.007],
    [0.018, 0.006],
    [0.01, 0.004],
    [0.01, 0.004],
    [0.006, 0.0025],
    [0.006, 0.0025],
    [0.006, 0.0025],
    [0.005, 0.002],
  ];

  const canopy = { cx: 0, cy: -0.38, rx: 0.7 * a, ry: 0.38 };

  // Swing attachment: a point part-way along main branch A, in the
  // middle of the frame, so the swing hangs in open space.
  const attachIdx = Math.round(0.45 * (branchA.length - 1));
  const attachments: Pt[] = [[branchA[attachIdx][0], branchA[attachIdx][1]]];

  return { trunk, trunkWidths, branches, branchWidths, canopy, attachments };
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
 * Crown + hanging-curtain density fields in [0, 1], from the canopy
 * ellipse plus fixed-seed noise: irregular edges and vertical curtain
 * strands below the canopy bottom. Deterministic for a fixed size.
 */
export function canopyFields(
  w: number,
  h: number,
  geom: TreeGeometry,
): { crown: Float32Array; curtain: Float32Array } {
  const crown = new Float32Array(w * h);
  const curtain = new Float32Array(w * h);
  if (w <= 0 || h <= 0) return { crown, curtain };
  const aspect = w / h;
  const { cx, cy, rx, ry } = geom.canopy;
  const edgeNoise = makeFbmField(w, h, 22, 771, 3);
  const strandNoise = makeNoiseField(w, h, 5, 56, 772);
  const bottom = cy + ry;

  for (let y = 0; y < h; y++) {
    const ny = (y + 0.5) / h - 0.5;
    for (let x = 0; x < w; x++) {
      const idx = y * w + x;
      const nx = ((x + 0.5) / w - 0.5) * aspect;
      const dx = (nx - cx) / rx;
      const dy = (ny - cy) / ry;
      const e = dx * dx + dy * dy;
      // Irregular edge: noise pushes the ellipse boundary in and out.
      const eEff = e + (0.5 - edgeNoise[idx]) * 0.3;
      const raw = (1.08 - eEff) / 0.2;
      const crownVal = clamp01(raw) * (0.82 + 0.18 * edgeNoise[idx]);
      crown[idx] = crownVal;

      // Hanging curtain: vertical streaks just below the canopy bottom.
      if (ny > bottom - 0.06 && ny < 0.09) {
        const falloff =
          clamp01((ny - (bottom - 0.06)) / 0.06) * clamp01(1 - (ny - bottom) / 0.22);
        const xMask = clamp01((1.05 - dx * dx) / 0.2);
        const strand = clamp01((strandNoise[idx] - 0.45) / 0.25);
        curtain[idx] = strand * falloff * xMask;
      }
    }
  }
  return { crown, curtain };
}
