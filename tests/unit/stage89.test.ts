/** Stage 8+9: seasonal palette distinctness, season-weight
 * continuity, height-dependent sway and gusting wind. Assertions
 * are relational (distances, ordering, bounds, determinism) — no
 * exact colours or taste values are frozen. */
import { describe, expect, it } from "vitest";
import { DEFAULT_SCENE_PARAMS } from "../../src/engine/config";
import type { SceneParams, SeasonWeights } from "../../src/engine/types";
import { blendFoliagePalette } from "../../src/scene/materials/Foliage";
import { blendGrassPalette } from "../../src/scene/materials/Grass";
import { blendSkyPalette, blendWaterPalette } from "../../src/scene/materials/Water";
import { leafAt, leafCycleParams, MAX_LEAVES } from "../../src/simulation/Leaves";
import { seasonWeights, seasonWeightsAt } from "../../src/simulation/Seasons";
import {
  breezeShimmer,
  canopySwayPx,
  swayPhase,
  windGust,
  windStrengthAt,
} from "../../src/simulation/Wind";

const CYCLE = DEFAULT_SCENE_PARAMS.cycle;

function params(overrides: Partial<SceneParams> = {}): SceneParams {
  return { ...DEFAULT_SCENE_PARAMS, ...overrides };
}

function rgbDistance(a: readonly number[], b: readonly number[]): number {
  return Math.sqrt(
    (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2,
  );
}

describe("Stage 8: seasonal palettes are distinct", () => {
  const held: SeasonWeights[] = [
    [1, 0, 0, 0],
    [0, 1, 0, 0],
    [0, 0, 1, 0],
    [0, 0, 0, 1],
  ];

  it("foliage palettes differ between every pair of seasons", () => {
    const leaves = held.map((w) => blendFoliagePalette(w).leaf);
    for (let i = 0; i < leaves.length; i++) {
      for (let j = i + 1; j < leaves.length; j++) {
        expect(rgbDistance(leaves[i], leaves[j])).toBeGreaterThan(0.08);
      }
    }
    // Spring and summer are both green (closer to each other) than
    // either is to autumn; autumn is the outlier.
    const springSummer = rgbDistance(leaves[0], leaves[1]);
    expect(rgbDistance(leaves[1], leaves[2])).toBeGreaterThan(springSummer);
    expect(rgbDistance(leaves[0], leaves[2])).toBeGreaterThan(springSummer);
    // Summer leaf is the most saturated green: lowest blue share.
    const blueShare = (c: readonly number[]): number => c[2] / (c[0] + c[1] + c[2]);
    expect(blueShare(leaves[1])).toBeLessThan(blueShare(leaves[0]));
  });

  it("grass, water and sky palettes differ between every pair of seasons", () => {
    const grasses = held.map((w) => blendGrassPalette(w).grass);
    const waters = held.map((w) => blendWaterPalette(w).waterTop);
    const skies = held.map((w) => blendSkyPalette(w).skyTop);
    for (const set of [grasses, waters, skies]) {
      for (let i = 0; i < set.length; i++) {
        for (let j = i + 1; j < set.length; j++) {
          expect(rgbDistance(set[i], set[j])).toBeGreaterThan(0.05);
        }
      }
    }
    // Spring grass is brighter than summer grass (fresh growth).
    const lum = (c: readonly number[]): number => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
    expect(lum(grasses[0])).toBeGreaterThan(lum(grasses[1]));
    // Autumn grass is warmer (higher red/green ratio) than summer.
    expect(grasses[2][0] / grasses[2][1]).toBeGreaterThan(grasses[1][0] / grasses[1][1]);
    // Autumn water is warmer (higher red/blue ratio) than summer water.
    expect(waters[2][0] / waters[2][2]).toBeGreaterThan(waters[1][0] / waters[1][2]);
  });

  it("blended palettes move monotonically along a transition", () => {
    // Summer -> autumn: foliage red share rises steadily, no jumps.
    let prev = -1;
    for (let k = 0; k <= 20; k++) {
      const w = seasonWeights(0.24 + (0.12 * k) / 20);
      const leaf = blendFoliagePalette(w).leaf;
      const redShare = leaf[0] / (leaf[0] + leaf[1] + leaf[2]);
      expect(redShare).toBeGreaterThanOrEqual(prev - 1e-9);
      prev = redShare;
    }
  });
});

describe("Stage 8: season weights are continuous and sum to 1", () => {
  it("weights sum to 1 and change gradually frame to frame", () => {
    let prev = seasonWeights(0);
    let maxStep = 0;
    // 0.5s steps over a full loop, plus a fine sweep for the maximum.
    // The short winter->spring blend (0.94-0.97) and the loop wrap
    // are excluded from the 0.5s-step bound: a 0.32s blend cannot
    // be gradual at 0.5s sampling, but it is gradual frame to frame
    // (asserted below at 1/30s steps).
    for (let t = 0; t <= CYCLE + 1e-9; t += 0.5) {
      const w = seasonWeights(t / CYCLE);
      expect(w.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 9);
      for (const v of w) {
        expect(v).toBeGreaterThanOrEqual(0);
        expect(v).toBeLessThanOrEqual(1);
      }
      const phase = (t / CYCLE) % 1;
      if (phase < 0.94) {
        for (let i = 0; i < 4; i++) maxStep = Math.max(maxStep, Math.abs(w[i] - prev[i]));
      }
      prev = w;
    }
    // No single 0.5s step outside the short spring blend moves any
    // weight by more than ~a third.
    expect(maxStep).toBeLessThan(0.35);
    // Frame-rate steps (1/30s) over the whole loop, including the
    // spring blend and the wrap: no frame-to-frame weight jump.
    let frameMax = 0;
    let prevFrame = seasonWeights(0);
    for (let t = 1 / 30; t <= CYCLE + 1e-9; t += 1 / 30) {
      const w = seasonWeights(t / CYCLE);
      for (let k = 0; k < 4; k++) frameMax = Math.max(frameMax, Math.abs(w[k] - prevFrame[k]));
      prevFrame = w;
    }
    expect(frameMax).toBeLessThan(0.2);
    // Fine sweep: adjacent 1/1000-phase steps move weights smoothly.
    // The steepest blend is spring->summer over 0.015 of phase, whose
    // peak smoothstep slope is 100/phase, i.e. 0.1 per 1/1000 step;
    // every other blend is far gentler.
    let fineMax = 0;
    let fineMaxOutsideSpring = 0;
    let prevFine = seasonWeights(0);
    for (let i = 1; i <= 1000; i++) {
      const w = seasonWeights(i / 1000);
      for (let k = 0; k < 4; k++) {
        const d = Math.abs(w[k] - prevFine[k]);
        fineMax = Math.max(fineMax, d);
        if (i / 1000 < 0.94) fineMaxOutsideSpring = Math.max(fineMaxOutsideSpring, d);
      }
      prevFine = w;
    }
    expect(fineMax).toBeLessThan(0.11);
    expect(fineMaxOutsideSpring).toBeLessThan(0.02);
  });

  it("plateaus match the reference timing evidence", () => {
    expect(seasonWeights(0.05)[1]).toBe(1);
    expect(seasonWeights(0.43)[2]).toBe(1);
    expect(seasonWeights(0.82)[3]).toBe(1);
    expect(seasonWeights(0.98)[0]).toBe(1);
    // Phase 0.662 (t=14s reference frame) is still transitioning:
    // winter dominant but not pure, so snow stays patchy there.
    const w = seasonWeights(0.662);
    expect(w[3]).toBeGreaterThan(0.5);
    expect(w[3]).toBeLessThan(1);
    // By phase 0.71 (t=15s) winter is pure.
    expect(seasonWeights(0.71)[3]).toBe(1);
  });

  it("held-season modes return immediately, at any t", () => {
    for (let mode = 1; mode <= 4; mode++) {
      const w = seasonWeightsAt(0, params({ seasonMode: mode }));
      expect(w[mode - 1]).toBe(1);
    }
  });
});

describe("Stage 9: height-dependent sway", () => {
  it("sway is deterministic, bounded, smooth in y, and larger at the top", () => {
    const H = 497;
    for (const t of [0, 1.3, 5.7, 13.2]) {
      expect(canopySwayPx(t, 0.5, 0, H)).toBe(canopySwayPx(t, 0.5, 0, H));
      expect(Math.abs(canopySwayPx(t, 0.5, 0, H))).toBeLessThanOrEqual(2.6 + 1e-9);
    }
    // Top moves more than the crown base, on average over time.
    let topEnergy = 0;
    let baseEnergy = 0;
    for (let i = 0; i < 200; i++) {
      const t = i * 0.37;
      topEnergy += Math.abs(canopySwayPx(t, 0.5, 0, H));
      baseEnergy += Math.abs(canopySwayPx(t, 0.5, Math.floor(H * 0.45), H));
    }
    expect(topEnergy).toBeGreaterThan(baseEnergy * 1.3);
    // Smooth in y: neighbouring rows differ by a fraction of a pixel.
    for (let y = 0; y < H - 1; y++) {
      const d = Math.abs(canopySwayPx(3.3, 0.5, y + 1, H) - canopySwayPx(3.3, 0.5, y, H));
      expect(d).toBeLessThan(0.05);
    }
    // Stronger wind means a larger sway envelope.
    let calm = 0;
    let gusty = 0;
    for (let i = 0; i < 200; i++) {
      const t = i * 0.37;
      calm += Math.abs(canopySwayPx(t, 0, 0, H));
      gusty += Math.abs(canopySwayPx(t, 1, 0, H));
    }
    expect(gusty).toBeGreaterThan(calm);
    // Sway phase is bounded and varies (not a constant or a single
    // value repeated): it takes both signs over a loop.
    let min = Infinity;
    let max = -Infinity;
    for (let i = 0; i < 200; i++) {
      const v = swayPhase(i * 0.37);
      expect(Math.abs(v)).toBeLessThanOrEqual(1 + 1e-9);
      min = Math.min(min, v);
      max = Math.max(max, v);
    }
    expect(min).toBeLessThan(-0.3);
    expect(max).toBeGreaterThan(0.3);
  });
});

describe("Stage 9: gusting wind", () => {
  it("gust and strength are deterministic, bounded, and actually vary", () => {
    const samples: number[] = [];
    for (let i = 0; i < 400; i++) {
      const t = i * 0.37;
      const g = windGust(t);
      expect(g).toBeGreaterThanOrEqual(0);
      expect(g).toBeLessThanOrEqual(1);
      expect(g).toBe(windGust(t));
      const s = windStrengthAt(t, 0.5);
      expect(s).toBeGreaterThanOrEqual(0);
      expect(s).toBeLessThanOrEqual(1);
      samples.push(s);
    }
    const mean = samples.reduce((a, b) => a + b, 0) / samples.length;
    const std = Math.sqrt(samples.reduce((a, b) => a + (b - mean) ** 2, 0) / samples.length);
    // Wind strength genuinely varies over time (not constant for
    // fixed params) and is continuous at fine steps.
    expect(std).toBeGreaterThan(0.05);
    expect(Math.max(...samples) - Math.min(...samples)).toBeGreaterThan(0.15);
    for (let i = 0; i < 100; i++) {
      const t = i * 0.01;
      expect(Math.abs(windStrengthAt(t + 0.01, 0.5) - windStrengthAt(t, 0.5))).toBeLessThan(0.01);
    }
    // Breeze shimmer stays in its band and varies with time.
    for (let i = 0; i < 50; i++) {
      const v = breezeShimmer(i * 0.4, 30, 0.5);
      expect(v).toBeGreaterThanOrEqual(0.76 - 1e-9);
      expect(v).toBeLessThanOrEqual(1 + 1e-9);
    }
    expect(breezeShimmer(0, 30, 0.5)).not.toBe(breezeShimmer(3, 30, 0.5));
  });
});

describe("Stage 9: leaves rest where they land", () => {
  it("water-zone leaves exist and land in the water band", () => {
    let foundWater = false;
    let foundGrass = false;
    for (let i = 0; i < MAX_LEAVES; i++) {
      const { offset, fallDuration, total } = leafCycleParams(i);
      const t = fallDuration + 0.5 - offset + total;
      const leaf = leafAt(i, t, params({ seasonMode: 3 }), 400, 497);
      expect(leaf.landed).toBe(true);
      if (leaf.onWater) {
        foundWater = true;
        expect(leaf.y / 497).toBeGreaterThanOrEqual(0.48);
        expect(leaf.y / 497).toBeLessThanOrEqual(0.68);
      } else {
        foundGrass = true;
        expect(leaf.y / 497).toBeGreaterThan(0.68);
      }
    }
    expect(foundWater).toBe(true);
    expect(foundGrass).toBe(true);
  });

  it("a landed leaf stays put through its rest (wind frozen at landing)", () => {
    let checked = 0;
    for (let i = 0; i < MAX_LEAVES && checked < 5; i++) {
      const { offset, fallDuration, restDuration, total } = leafCycleParams(i);
      if (restDuration < 1.2) continue;
      const tLand = fallDuration + 0.2 - offset + total;
      const a = leafAt(i, tLand, params({ seasonMode: 3 }), 400, 497);
      const b = leafAt(i, tLand + 0.6, params({ seasonMode: 3 }), 400, 497);
      expect(a.landed).toBe(true);
      expect(b.landed).toBe(true);
      expect(b.x).toBe(a.x);
      expect(b.y).toBe(a.y);
      checked++;
    }
    expect(checked).toBeGreaterThan(0);
  });
});
