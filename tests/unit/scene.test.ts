import { describe, expect, it } from "vitest";
import type { SceneParams, SeasonWeights, SimulationState } from "../../src/engine/types";
import { DEFAULT_SCENE_PARAMS } from "../../src/engine/config";
import {
  branchDistanceField,
  cubicBezier,
  quadBezier,
  segDist,
} from "../../src/scene/geometry/Branch";
import { canopyFields, generateTree, treePolylinesPx } from "../../src/scene/geometry/Tree";
import { swingAngle, swingPose } from "../../src/scene/geometry/Swing";
import { bankTopY, meadowFields, waterlineY } from "../../src/scene/geometry/Meadow";
import {
  blendFoliagePalette,
  FOLIAGE_PALETTES,
  foliageShade,
} from "../../src/scene/materials/Foliage";
import { BARK_PALETTES, barkShade, blendBarkPalette } from "../../src/scene/materials/Bark";
import { blendGrassPalette, GRASS_PALETTES, grassShade } from "../../src/scene/materials/Grass";
import {
  blendSkyPalette,
  blendWaterPalette,
  glitterStrength,
  rippleGrain,
  SKY_PALETTES,
  WATER_PALETTES,
  waterBase,
} from "../../src/scene/materials/Water";
import { LakesideScene } from "../../src/scene/LakesideScene";

function makeSim(weights: SeasonWeights, snowAmount: number, leafLitter = 0): SimulationState {
  return {
    weights,
    windStrength: 0.4,
    leaves: [],
    snowflakes: [],
    fish: null,
    butterfly: null,
    sparkles: [],
    ripples: [],
    snowAmount,
    leafLitter,
    swingAngle: 0,
  };
}

function paintFrame(
  scene: LakesideScene,
  w: number,
  h: number,
  t: number,
  sim: SimulationState,
  params: SceneParams = DEFAULT_SCENE_PARAMS,
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(w * h * 4);
  scene.paint(out, w, h, t, params, sim);
  return out;
}

function countNearWhite(out: Uint8ClampedArray): number {
  let n = 0;
  for (let i = 0; i < out.length; i += 4) {
    if (out[i] >= 230 && out[i + 1] >= 230 && out[i + 2] >= 230) n++;
  }
  return n;
}

describe("Bezier curves", () => {
  it("quadBezier endpoints are exact", () => {
    const pts = quadBezier([1, 2], [5, 9], [10, 3], 8);
    expect(pts[0]).toEqual([1, 2]);
    expect(pts[pts.length - 1]).toEqual([10, 3]);
    expect(pts.length).toBe(9);
  });

  it("cubicBezier endpoints are exact", () => {
    const pts = cubicBezier([0, 0], [1, 5], [6, 5], [7, 0], 10);
    expect(pts[0]).toEqual([0, 0]);
    expect(pts[pts.length - 1]).toEqual([7, 0]);
    expect(pts.length).toBe(11);
  });

  it("quadBezier midpoint is the Bezier midpoint", () => {
    const pts = quadBezier([0, 0], [10, 20], [20, 0], 2);
    expect(pts[1][0]).toBeCloseTo(10, 9);
    expect(pts[1][1]).toBeCloseTo(10, 9);
  });
});

describe("segDist", () => {
  it("is 0 on the segment", () => {
    expect(segDist(1, 0, 0, 0, 2, 0)).toBe(0);
    expect(segDist(0, 0, 0, 0, 2, 0)).toBe(0);
    expect(segDist(2, 0, 0, 0, 2, 0)).toBe(0);
  });

  it("measures perpendicular and endpoint distances", () => {
    expect(segDist(0, 3, 0, 0, 2, 0)).toBeCloseTo(3, 9);
    expect(segDist(5, 0, 0, 0, 2, 0)).toBeCloseTo(3, 9);
    expect(segDist(1, 1, 0, 0, 0, 0)).toBeCloseTo(Math.SQRT2, 9);
  });
});

describe("branchDistanceField", () => {
  it("is zero on the branch and grows away", () => {
    const { dist } = branchDistanceField(24, 24, [[[4, 12], [20, 12]]], [[6, 6]]);
    expect(dist[12 * 24 + 12]).toBe(0);
    expect(dist[12 * 24 + 4]).toBe(0);
    const d1 = dist[11 * 24 + 12];
    const d3 = dist[9 * 24 + 12];
    const d6 = dist[6 * 24 + 12];
    expect(d1).toBeCloseTo(1, 6);
    expect(d3).toBeCloseTo(3, 6);
    expect(d6).toBeCloseTo(6, 6);
    expect(d6).toBeGreaterThan(d3);
    expect(d3).toBeGreaterThan(d1);
  });

  it("interpolates half-width along a taper", () => {
    const { half } = branchDistanceField(24, 24, [[[4, 12], [20, 12]]], [[6, 2]]);
    expect(half[12 * 24 + 4]).toBeCloseTo(3, 6);
    expect(half[12 * 24 + 20]).toBeCloseTo(1, 6);
    expect(half[12 * 24 + 12]).toBeCloseTo(2, 6);
  });

  it("stays finite far from the branch", () => {
    const { dist, half } = branchDistanceField(40, 40, [[[4, 4], [6, 4]]], [[4, 4]]);
    for (let i = 0; i < dist.length; i++) {
      expect(Number.isFinite(dist[i])).toBe(true);
      expect(Number.isFinite(half[i])).toBe(true);
    }
    expect(dist[39 * 40 + 39]).toBeGreaterThan(dist[4 * 40 + 4]);
  });
});

describe("generateTree", () => {
  const aspect = 96 / 110;

  it("is deterministic for a fixed aspect/seed", () => {
    const a = generateTree(aspect, 42);
    const b = generateTree(aspect, 42);
    expect(a).toEqual(b);
    const c = generateTree(aspect, 43);
    expect(c).not.toEqual(a);
  });

  it("puts the trunk on the right half", () => {
    const geom = generateTree(aspect, 7);
    expect(geom.trunk.length).toBeGreaterThan(2);
    for (const [x] of geom.trunk) {
      expect(x).toBeGreaterThan(0);
    }
    const meanX = geom.trunk.reduce((s, p) => s + p[0], 0) / geom.trunk.length;
    expect(meanX).toBeGreaterThan(0.3 * aspect);
    expect(geom.branches.length).toBeGreaterThanOrEqual(4);
    // Two main branches reach left/up.
    expect(geom.branches[0][geom.branches[0].length - 1][0]).toBeLessThan(0);
    expect(geom.branches[1][geom.branches[1].length - 1][0]).toBeLessThan(0.2 * aspect);
  });

  it("has a canopy centred upper area bleeding off the top", () => {
    const geom = generateTree(aspect, 7);
    expect(geom.canopy.cy).toBeCloseTo(-0.38, 2);
    expect(geom.canopy.rx).toBeCloseTo(0.7 * aspect, 6);
    expect(geom.canopy.ry).toBeCloseTo(0.38, 6);
    expect(geom.canopy.cy - geom.canopy.ry).toBeLessThan(-0.5);
  });

  it("has exactly one swing attachment, on a branch", () => {
    const geom = generateTree(aspect, 7);
    expect(geom.attachments).toHaveLength(1);
    const [ax, ay] = geom.attachments[0];
    const onBranch = geom.branches.some((poly) =>
      poly.some((p) => Math.abs(p[0] - ax) < 1e-9 && Math.abs(p[1] - ay) < 1e-9),
    );
    expect(onBranch).toBe(true);
  });

  it("treePolylinesPx converts normalised points to pixels", () => {
    const geom = generateTree(aspect, 7);
    const { trunk, branches } = treePolylinesPx(geom, 96, 110);
    expect(trunk).toHaveLength(geom.trunk.length);
    expect(branches).toHaveLength(geom.branches.length);
    for (const [x, y] of trunk) {
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThanOrEqual(96);
      // The trunk intentionally runs past the bottom of the frame
      // (base at normalised y 0.58), so only the top end is in-frame.
      expect(y).toBeGreaterThanOrEqual(0);
    }
    expect(trunk.some(([, y]) => y <= 110)).toBe(true);
    // Trunk stays on the right in pixels too.
    expect(trunk.every(([x]) => x > 48)).toBe(true);
  });
});

describe("canopyFields", () => {
  it("is dense at the canopy centre, sparse far away, and in [0,1]", () => {
    const geom = generateTree(96 / 110, 7);
    const { crown, curtain } = canopyFields(96, 110, geom);
    expect(crown.length).toBe(96 * 110);
    let centre = 0;
    for (let i = 0; i < crown.length; i++) {
      expect(crown[i]).toBeGreaterThanOrEqual(0);
      expect(crown[i]).toBeLessThanOrEqual(1);
      expect(curtain[i]).toBeGreaterThanOrEqual(0);
      expect(curtain[i]).toBeLessThanOrEqual(1);
    }
    // Centre of the canopy in pixels: normalised (0, -0.38).
    const cx = Math.round(0.5 * 96);
    const cy = Math.round((-0.38 + 0.5) * 110);
    centre = crown[cy * 96 + cx];
    expect(centre).toBeGreaterThan(0.7);
    // Bottom-left corner is outside the canopy.
    expect(crown[109 * 96 + 0]).toBeLessThan(0.2);
  });

  it("is deterministic", () => {
    const geom = generateTree(96 / 110, 7);
    const a = canopyFields(48, 55, geom);
    const b = canopyFields(48, 55, geom);
    expect(a.crown).toEqual(b.crown);
    expect(a.curtain).toEqual(b.curtain);
  });
});

describe("swing", () => {
  it("swingAngle is exactly periodic with period 4.5 s when wind is 0", () => {
    for (const t of [0, 0.37, 1.2, 2.9, -0.5]) {
      expect(swingAngle(t + 4.5, 0.5, 0)).toBeCloseTo(swingAngle(t, 0.5, 0), 9);
    }
  });

  it("swingAngle is bounded by its amplitude (plus wind term)", () => {
    for (let i = 0; i < 200; i++) {
      const t = i * 0.13;
      expect(Math.abs(swingAngle(t, 1, 0))).toBeLessThanOrEqual(0.09 + 1e-9);
      expect(Math.abs(swingAngle(t, 0, 0))).toBeLessThanOrEqual(0.03 + 1e-9);
      expect(Math.abs(swingAngle(t, 1, 1))).toBeLessThanOrEqual(0.101);
    }
  });

  it("swingPose puts the seat ropeLength from the anchor, symmetric", () => {
    const pose = swingPose([10, 20], 30, 0.1, 8);
    const dx = pose.seatCentre[0] - 10;
    const dy = pose.seatCentre[1] - 20;
    expect(Math.hypot(dx, dy)).toBeCloseTo(30, 9);
    expect((pose.seatA[0] + pose.seatB[0]) / 2).toBeCloseTo(pose.seatCentre[0], 9);
    expect((pose.seatA[1] + pose.seatB[1]) / 2).toBeCloseTo(pose.seatCentre[1], 9);
    expect(Math.hypot(pose.seatB[0] - pose.seatA[0], pose.seatB[1] - pose.seatA[1])).toBeCloseTo(
      16,
      9,
    );
    // Both rope tops stay close to the anchor.
    expect(Math.hypot(pose.ropeA[0] - 10, pose.ropeA[1] - 20)).toBeLessThanOrEqual(8);
    expect(Math.hypot(pose.ropeB[0] - 10, pose.ropeB[1] - 20)).toBeLessThanOrEqual(8);
  });
});

describe("meadow", () => {
  it("waterlineY is 0.1 and bankTopY stays near 0.30 and smooth", () => {
    expect(waterlineY()).toBe(0.1);
    const aspect = 96 / 110;
    for (const sx of [-0.4 * aspect, 0, 0.4 * aspect]) {
      expect(bankTopY(sx, aspect)).toBeGreaterThan(0.25);
      expect(bankTopY(sx, aspect)).toBeLessThan(0.35);
    }
    expect(Math.abs(bankTopY(0.01, aspect) - bankTopY(0, aspect))).toBeLessThan(0.01);
  });

  it("meadowFields are fixed-size fields in [0,1]", () => {
    const f = meadowFields(32, 24);
    for (const field of [f.coarse, f.fine, f.streak, f.shadow]) {
      expect(field.length).toBe(32 * 24);
      for (const v of field) {
        expect(v).toBeGreaterThanOrEqual(0);
        expect(v).toBeLessThanOrEqual(1);
      }
    }
  });
});

describe("palettes", () => {
  it("all palette colours are in [0,1]", () => {
    const all = [
      ...FOLIAGE_PALETTES.flatMap((p) => [p.leaf, p.leafDark]),
      ...BARK_PALETTES.flatMap((p) => [p.trunk, p.trunkDark]),
      ...GRASS_PALETTES.flatMap((p) => [p.grass, p.grassDark, p.snow, p.snowShadow]),
      ...WATER_PALETTES.flatMap((p) => [p.waterTop, p.waterDeep, p.skyHor]),
      ...SKY_PALETTES.flatMap((p) => [p.skyTop, p.skyMid, p.skyHor, p.sun]),
    ];
    for (const col of all) {
      for (const c of col) {
        expect(c).toBeGreaterThanOrEqual(0);
        expect(c).toBeLessThanOrEqual(1);
      }
    }
  });

  it("season blends recover the pure palettes at the corners", () => {
    expect(blendFoliagePalette([1, 0, 0, 0])).toEqual(FOLIAGE_PALETTES[0]);
    expect(blendFoliagePalette([0, 0, 0, 1])).toEqual(FOLIAGE_PALETTES[3]);
    expect(blendBarkPalette([0, 1, 0, 0])).toEqual(BARK_PALETTES[1]);
    expect(blendGrassPalette([0, 0, 1, 0])).toEqual(GRASS_PALETTES[2]);
    expect(blendWaterPalette([0, 0, 0, 1])).toEqual(WATER_PALETTES[3]);
    expect(blendSkyPalette([1, 0, 0, 0])).toEqual(SKY_PALETTES[0]);
  });

  it("shading functions stay in [0,1]", () => {
    const pal = blendFoliagePalette([0, 1, 0, 0]);
    for (const [l, tx] of [[0, 0], [1, 1], [0.5, 0.5]] as const) {
      for (const c of foliageShade(l, tx, pal)) {
        expect(c).toBeGreaterThanOrEqual(0);
        expect(c).toBeLessThanOrEqual(1);
      }
    }
    for (const c of barkShade(0.5, blendBarkPalette([0, 1, 0, 0]), true)) {
      expect(c).toBeGreaterThanOrEqual(0);
      expect(c).toBeLessThanOrEqual(1);
    }
    const grass = grassShade(0.6, 0.5, 0.2, 0, blendGrassPalette([0, 1, 0, 0]));
    for (const c of grass) {
      expect(c).toBeGreaterThanOrEqual(0);
      expect(c).toBeLessThanOrEqual(1);
    }
    // Snow-covered grass is near white.
    const snowy = grassShade(0.6, 0.5, 0.2, 0.9, blendGrassPalette([0, 0, 0, 1]));
    expect(snowy[0]).toBeGreaterThan(0.85);
    expect(snowy[1]).toBeGreaterThan(0.85);
  });

  it("waterBase interpolates far to near, ripple/glitter stay in [0,1]", () => {
    const pal = blendWaterPalette([0, 1, 0, 0]);
    expect(waterBase(0, pal)).toEqual(pal.waterTop);
    expect(waterBase(1, pal)).toEqual(pal.waterDeep);
    for (let i = 0; i < 50; i++) {
      const g = rippleGrain(i * 1.7, i * 0.9, i * 0.11);
      expect(g).toBeGreaterThanOrEqual(0);
      expect(g).toBeLessThanOrEqual(1);
      const gl = glitterStrength(i * 2, 40, i * 0.1, 10);
      expect(gl).toBeGreaterThanOrEqual(0);
      expect(gl).toBeLessThanOrEqual(1);
    }
    expect(glitterStrength(10, 40, 0, 10)).toBeGreaterThan(glitterStrength(90, 40, 0, 10));
  });
});

describe("LakesideScene painter", () => {
  const W = 96;
  const H = 110;

  it("is deterministic for the same inputs and changes with time", () => {
    const scene = new LakesideScene();
    scene.prepare(W, H);
    const sim = makeSim([0, 1, 0, 0], 0);
    const a = paintFrame(scene, W, H, 1.0, sim);
    const b = paintFrame(scene, W, H, 1.0, sim);
    expect(a).toEqual(b);
    const c = paintFrame(scene, W, H, 1.7, sim);
    expect(c).not.toEqual(a);
  });

  it("is fully opaque with finite colours", () => {
    const scene = new LakesideScene();
    scene.prepare(W, H);
    const out = paintFrame(scene, W, H, 0.5, makeSim([0, 1, 0, 0], 0));
    for (let i = 0; i < out.length; i += 4) {
      expect(out[i + 3]).toBe(255);
      expect(Number.isFinite(out[i])).toBe(true);
    }
  });

  it("winter frame is much whiter than summer frame", () => {
    const scene = new LakesideScene();
    scene.prepare(W, H);
    const summer = paintFrame(scene, W, H, 0.5, makeSim([0, 1, 0, 0], 0));
    const winter = paintFrame(scene, W, H, 0.5, makeSim([0, 0, 0, 1], 0.9));
    const summerWhite = countNearWhite(summer);
    const winterWhite = countNearWhite(winter);
    expect(winterWhite).toBeGreaterThan(2 * summerWhite);
    expect(winterWhite).toBeGreaterThan(50);
  });

  it("trunk column is dark in summer", () => {
    const scene = new LakesideScene();
    scene.prepare(W, H);
    const out = paintFrame(scene, W, H, 0.5, makeSim([0, 1, 0, 0], 0));
    const geom = generateTree(W / H, 20261206);
    const { trunk } = treePolylinesPx(geom, W, H);
    // Pick the trunk point nearest to 40% down the frame (above the
    // waterline, inside the canopy/trunk run).
    let best = trunk[0];
    let bestD = Infinity;
    for (const p of trunk) {
      const d = Math.abs(p[1] - 0.4 * H);
      if (d < bestD) {
        bestD = d;
        best = p;
      }
    }
    const x = Math.round(best[0]);
    const y = Math.round(best[1]);
    const o = (y * W + x) * 4;
    expect(out[o]).toBeLessThan(120);
    expect(out[o + 1]).toBeLessThan(120);
    expect(out[o + 2]).toBeLessThan(120);
  });

  it("water band is bluer/greener than red", () => {
    const scene = new LakesideScene();
    scene.prepare(W, H);
    const out = paintFrame(scene, W, H, 0.5, makeSim([0, 1, 0, 0], 0));
    const waterY = Math.round((0.1 + 0.5) * H);
    const bankY = Math.round((0.3 + 0.5) * H);
    const y = Math.floor((waterY + bankY) / 2);
    let r = 0;
    let g = 0;
    let b = 0;
    let n = 0;
    for (let x = 0; x < W; x++) {
      const o = (y * W + x) * 4;
      r += out[o];
      g += out[o + 1];
      b += out[o + 2];
      n++;
    }
    expect(b / n).toBeGreaterThan(r / n + 5);
    expect(g / n).toBeGreaterThan(r / n + 5);
  });

  it("row just below the waterline carries mirrored sky influence", () => {
    const scene = new LakesideScene();
    scene.prepare(W, H);
    const out = paintFrame(scene, W, H, 0.5, makeSim([0, 1, 0, 0], 0));
    const waterY = Math.round((0.1 + 0.5) * H);
    const y = waterY + 1;
    const x = Math.round(W * 0.25);
    const o = (y * W + x) * 4;
    expect(out[o + 2]).toBeGreaterThan(out[o]);
    expect(out[o + 1]).toBeGreaterThan(out[o]);
  });

  it("rebuilds on resize and paints after dispose", () => {
    const scene = new LakesideScene();
    scene.prepare(W, H);
    const sim = makeSim([0, 1, 0, 0], 0);
    const first = paintFrame(scene, W, H, 0.5, sim);
    scene.prepare(64, 73);
    const resized = paintFrame(scene, 64, 73, 0.5, sim);
    expect(resized.length).toBe(64 * 73 * 4);
    expect(resized).not.toEqual(first);
    scene.prepare(W, H);
    const again = paintFrame(scene, W, H, 0.5, sim);
    expect(again).toEqual(first);
    scene.dispose();
    const afterDispose = paintFrame(scene, W, H, 0.5, sim);
    expect(afterDispose).toEqual(first);
  });

  it("handles a tiny buffer and an autumn frame with particles", () => {
    const scene = new LakesideScene();
    scene.prepare(16, 18);
    const sim = makeSim([0, 0, 1, 0], 0, 0.8);
    sim.leaves = [{ x: 8, y: 9, angle: 0, alpha: 1, colour: [0.8, 0.4, 0.1], landed: false, onWater: false }];
    sim.sparkles = [{ x: 8, y: 12, intensity: 0.9 }];
    const out = paintFrame(scene, 16, 18, 0.5, sim);
    expect(out.length).toBe(16 * 18 * 4);
    for (let i = 0; i < out.length; i += 4) expect(out[i + 3]).toBe(255);
  });

  it("paints without prepare() having been called", () => {
    const scene = new LakesideScene();
    const out = paintFrame(scene, 48, 55, 0.5, makeSim([1, 0, 0, 0], 0));
    expect(out.length).toBe(48 * 55 * 4);
  });
});
