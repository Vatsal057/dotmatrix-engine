import { describe, expect, it } from "vitest";
import { DEFAULT_SCENE_PARAMS } from "../../src/engine/config";
import type { SceneParams } from "../../src/engine/types";
import { butterflyAt } from "../../src/simulation/Butterfly";
import { FISH_WATER_Y, fishAt } from "../../src/simulation/Fish";
import {
  createSimulation,
  leafAt,
  leafCycleParams,
  leafLitterAmount,
  MAX_LEAVES,
  MAX_RIPPLES,
  MAX_SNOW,
  MAX_SPARKLES,
  rippleEvents,
  rippleStrengthAt,
  seasonName,
  seasonWeights,
  seasonWeightsAt,
  snowAmount,
  snowflakeAt,
  sparkleAt,
  swingAngle,
  windDisplacement,
  windGust,
  windStrengthAt,
} from "../../src/simulation/index";
import { continuousRipple } from "../../src/simulation/Ripples";

const W = 288;
const H = 332;
const CYCLE = DEFAULT_SCENE_PARAMS.cycle;

function params(overrides: Partial<SceneParams> = {}): SceneParams {
  return { ...DEFAULT_SCENE_PARAMS, ...overrides };
}

/** Time (s) whose auto-season phase is `phase`, in loop number `loop`. */
function timeAtPhase(phase: number, loop = 0): number {
  return (loop + phase) * CYCLE;
}

function weightsSum(w: readonly number[]): number {
  return w[0] + w[1] + w[2] + w[3];
}

describe("seasons", () => {
  it("weights sum to 1 at every phase", () => {
    for (let i = 0; i <= 200; i++) {
      const w = seasonWeights(i / 200);
      expect(weightsSum(w)).toBeCloseTo(1, 9);
      for (const v of w) expect(v).toBeGreaterThanOrEqual(0);
    }
  });

  it("weights wrap seamlessly: weights(0) == weights(1)", () => {
    const a = seasonWeights(0);
    const b = seasonWeights(1);
    for (let i = 0; i < 4; i++) expect(Math.abs(a[i] - b[i])).toBeLessThan(1e-9);
    expect(seasonWeights(-0.1)).toEqual(seasonWeights(0.9));
  });

  it("has no loop-boundary discontinuity", () => {
    const before = seasonWeights(0.9999);
    const after = seasonWeights(0.0001);
    for (let i = 0; i < 4; i++) expect(Math.abs(before[i] - after[i])).toBeLessThan(0.05);
    const b2 = seasonWeights(0.999);
    const a2 = seasonWeights(0.001);
    for (let i = 0; i < 4; i++) expect(Math.abs(b2[i] - a2[i])).toBeLessThan(0.05);
  });

  it("summer, autumn and winter are pure at their centres", () => {
    expect(seasonName(seasonWeights(0.1))).toBe("summer");
    expect(seasonWeights(0.1)[1]).toBeGreaterThan(0.99);
    expect(seasonName(seasonWeights(0.37))).toBe("autumn");
    expect(seasonWeights(0.37)[2]).toBeGreaterThan(0.99);
    expect(seasonName(seasonWeights(0.79))).toBe("winter");
    expect(seasonWeights(0.79)[3]).toBeGreaterThan(0.99);
    expect(seasonName(seasonWeights(0.98))).toBe("spring");
  });

  it("seasonWeightsAt honours held season modes", () => {
    expect(seasonWeightsAt(3.7, params({ seasonMode: 1 }))).toEqual([1, 0, 0, 0]);
    expect(seasonWeightsAt(3.7, params({ seasonMode: 2 }))).toEqual([0, 1, 0, 0]);
    expect(seasonWeightsAt(3.7, params({ seasonMode: 3 }))).toEqual([0, 0, 1, 0]);
    expect(seasonWeightsAt(3.7, params({ seasonMode: 4 }))).toEqual([0, 0, 0, 1]);
    expect(seasonWeightsAt(timeAtPhase(0.1), params({ seasonMode: 0 }))).toEqual(
      seasonWeights(0.1),
    );
  });

  it("seasonWeightsAt honours cycle and seasonSpeed", () => {
    const p = params({ cycle: 10, seasonSpeed: 2 });
    // phase = t * 2 / 10; t = 2.5 -> phase 0.5 -> autumn pure.
    expect(seasonName(seasonWeightsAt(2.5, p))).toBe("autumn");
  });
});

describe("wind", () => {
  it("is continuous in t and bounded", () => {
    for (const t of [0, 1.3, 7.7, 42]) {
      const a = windDisplacement(t, 50, 80, 0.8);
      const b = windDisplacement(t + 0.001, 50, 80, 0.8);
      expect(Math.abs(a.dx - b.dx)).toBeLessThan(0.05);
      expect(Math.abs(a.dy - b.dy)).toBeLessThan(0.05);
      expect(Math.abs(a.dx)).toBeLessThanOrEqual(6);
      expect(Math.abs(a.dy)).toBeLessThanOrEqual(3);
    }
    expect(windDisplacement(1, 10, 10, 0)).toEqual({ dx: 0, dy: 0 });
  });

  it("gust stays in [0, 1] and strength combines base + gust", () => {
    for (let i = 0; i < 200; i++) {
      const g = windGust(i * 0.37);
      expect(g).toBeGreaterThanOrEqual(0);
      expect(g).toBeLessThanOrEqual(1);
      const s = windStrengthAt(i * 0.37, 0.5);
      expect(s).toBeGreaterThanOrEqual(0);
      expect(s).toBeLessThanOrEqual(1);
    }
    const t = 3.3;
    expect(windStrengthAt(t, 0.9)).toBeGreaterThanOrEqual(windStrengthAt(t, 0.1));
    expect(windGust(0)).toBe(windGust(0));
  });
});

describe("leaves and snow", () => {
  it("leaves are bounded, coloured and invisible in summer", () => {
    const t = timeAtPhase(0.1);
    for (let i = 0; i < MAX_LEAVES; i++) {
      const leaf = leafAt(i, t, params(), W, H);
      expect(leaf.x).toBeGreaterThanOrEqual(0);
      expect(leaf.x).toBeLessThan(W);
      expect(leaf.y).toBeGreaterThanOrEqual(0);
      expect(leaf.y).toBeLessThan(H);
      expect(leaf.alpha).toBe(0);
      for (const c of leaf.colour) {
        expect(c).toBeGreaterThanOrEqual(0);
        expect(c).toBeLessThanOrEqual(1);
      }
    }
    expect(MAX_LEAVES).toBe(64);
  });

  it("leaves appear in autumn and scale with the particles param", () => {
    const t = timeAtPhase(0.43);
    let anyVisible = false;
    for (let i = 0; i < MAX_LEAVES; i++) {
      const full = leafAt(i, t, params({ particles: 1 }), W, H);
      const none = leafAt(i, t, params({ particles: 0 }), W, H);
      const half = leafAt(i, t, params({ particles: 0.5 }), W, H);
      expect(none.alpha).toBe(0);
      expect(half.alpha).toBeCloseTo(full.alpha * 0.5, 9);
      if (full.alpha > 0) anyVisible = true;
    }
    expect(anyVisible).toBe(true);
  });

  it("leaf litter is high in autumn, low in summer, gone under snow", () => {
    expect(leafLitterAmount(seasonWeights(0.43))).toBeGreaterThan(0.8);
    expect(leafLitterAmount(seasonWeights(0.1))).toBeLessThan(0.1);
    expect(leafLitterAmount(seasonWeights(0.9))).toBe(0);
  });

  it("snow is bounded, invisible in summer, and scales with particles", () => {
    const summer = timeAtPhase(0.1);
    const winter = timeAtPhase(0.85);
    let anyVisible = false;
    for (let i = 0; i < MAX_SNOW; i++) {
      expect(snowflakeAt(i, summer, params(), W, H).alpha).toBe(0);
      const full = snowflakeAt(i, winter, params({ particles: 1 }), W, H);
      const none = snowflakeAt(i, winter, params({ particles: 0 }), W, H);
      expect(full.x).toBeGreaterThanOrEqual(0);
      expect(full.x).toBeLessThan(W);
      expect(full.y).toBeGreaterThanOrEqual(0);
      expect(full.y).toBeLessThan(H);
      expect(none.alpha).toBe(0);
      if (full.alpha > 0) anyVisible = true;
    }
    expect(anyVisible).toBe(true);
    expect(MAX_SNOW).toBe(90);
  });

  it("snow amount lags winter weight", () => {
    expect(snowAmount(seasonWeights(0.1))).toBe(0);
    expect(snowAmount([0, 0, 0.5, 0.5])).toBe(0);
    expect(snowAmount([0, 0, 0, 0.75])).toBe(0);
    expect(snowAmount([0, 0, 0, 0.9])).toBeGreaterThan(0);
    expect(snowAmount([0, 0, 0, 0.9])).toBeLessThan(1);
    expect(snowAmount(seasonWeights(0.9))).toBe(1);
  });
});

describe("fish and butterfly", () => {
  it("fish is visible mid-leap in summer, with no splash at the peak", () => {
    const fish = fishAt(0.65, params(), W, H);
    expect(fish.visible).toBe(true);
    expect(fish.splash).toBe(0);
    expect(fish.y).toBeLessThan(FISH_WATER_Y * H);
    const late = fishAt(1.17, params(), W, H);
    expect(late.visible).toBe(true);
    expect(late.splash).toBeGreaterThan(0);
    expect(late.splash).toBeLessThanOrEqual(1);
  });

  it("fish is invisible between leaps and in winter", () => {
    expect(fishAt(4, params(), W, H).visible).toBe(false);
    expect(fishAt(4, params(), W, H).splash).toBe(0);
    // Mid-leap (mod 8 in (0, 1.3)) inside a winter phase (0.85 of loop 6):
    // t = 6.85 * 21.13 = 144.74, and 144.74 mod 8 = 0.74.
    const t = 6.85 * CYCLE;
    expect(t % 8).toBeGreaterThan(0);
    expect(t % 8).toBeLessThan(1.3);
    const fish = fishAt(t, params(), W, H);
    expect(fish.visible).toBe(false);
    expect(fish.splash).toBe(0);
  });

  it("fish moves left to right during a leap", () => {
    const a = fishAt(0.1, params(), W, H);
    const b = fishAt(1.2, params(), W, H);
    expect(b.x).toBeGreaterThan(a.x);
  });

  it("butterfly wing oscillates and it hides in winter and outside its window", () => {
    expect(butterflyAt(0, params(), W, H).wing).toBeCloseTo(0, 9);
    const wings = [0, 0.2, 0.4, 0.6].map((t) => butterflyAt(t, params(), W, H).wing);
    expect(Math.max(...wings.map(Math.abs))).toBeGreaterThan(0.5);
    for (const t of [0, 0.5, 1, 2]) {
      const w = butterflyAt(t, params(), W, H).wing;
      expect(w).toBeGreaterThanOrEqual(-1);
      expect(w).toBeLessThanOrEqual(1);
    }
    expect(butterflyAt(1, params(), W, H).visible).toBe(true);
    expect(butterflyAt(timeAtPhase(0.85), params(), W, H).visible).toBe(false);
    // Held summer but outside the fract(t/24) < 0.6 window.
    expect(butterflyAt(20, params({ seasonMode: 2 }), W, H).visible).toBe(false);
    expect(butterflyAt(1, params({ seasonMode: 2 }), W, H).visible).toBe(true);
  });
});

describe("ripples", () => {
  it("ripple strength decays with age and is zero before the event", () => {
    const events = [{ x: 0.5, y: 0.5, startTime: 0, maxRadius: 0.09, strength: 1 }];
    expect(rippleStrengthAt(0.5, 0.5, -1, events)).toBe(0);
    const onRingAt1 = rippleStrengthAt(0.555, 0.5, 1, events);
    const samePointAt2 = rippleStrengthAt(0.555, 0.5, 2, events);
    expect(onRingAt1).toBeGreaterThan(0.2);
    expect(samePointAt2).toBeLessThan(onRingAt1);
    expect(rippleStrengthAt(0.9, 0.9, 1, events)).toBeLessThan(0.05);
    expect(rippleStrengthAt(0.5, 0.5, 10, events)).toBe(0);
  });

  it("rippleEvents is deterministic, newest first, at most 6", () => {
    const fish = fishAt(1.8, params(), W, H);
    const leaves = Array.from({ length: MAX_LEAVES }, (_, i) => leafAt(i, 1.8, params(), W, H));
    const a = rippleEvents(1.8, fish, leaves, W, H);
    const b = rippleEvents(1.8, fish, leaves, W, H);
    expect(a).toEqual(b);
    expect(a.length).toBeLessThanOrEqual(6);
    for (let i = 1; i < a.length; i++) {
      expect(a[i - 1].startTime).toBeGreaterThanOrEqual(a[i].startTime);
    }
    for (const e of a) {
      expect(e.x).toBeGreaterThanOrEqual(0);
      expect(e.x).toBeLessThanOrEqual(1);
      expect(e.y).toBeGreaterThanOrEqual(0);
      expect(e.y).toBeLessThanOrEqual(1);
    }
  });

  it("rippleEvents with pixel inputs and a buffer size returns normalised events", () => {
    const fish = fishAt(1.8, params(), W, H);
    const leaves = Array.from({ length: MAX_LEAVES }, (_, i) => leafAt(i, 1.8, params(), W, H));
    const events = rippleEvents(1.8, fish, leaves, W, H);
    expect(events.length).toBeLessThanOrEqual(6);
    for (const e of events) {
      expect(e.x).toBeGreaterThanOrEqual(0);
      expect(e.x).toBeLessThanOrEqual(1);
    }
  });

  it("a leaf landing on water creates a ripple at its landing time", () => {
    // Pick a leaf whose cycle lands on water, then sample just after landing.
    let found: { index: number; t: number } | null = null;
    for (let i = 0; i < MAX_LEAVES && !found; i++) {
      const { offset, fallDuration, total } = leafCycleParams(i);
      const t = fallDuration + 0.5 - offset + total;
      const leaf = leafAt(i, t, params({ seasonMode: 3 }), 1, 1);
      if (leaf.landed && leaf.onWater) found = { index: i, t };
    }
    expect(found).not.toBeNull();
    const { index, t } = found!;
    const leaves = Array.from({ length: MAX_LEAVES }, (_, j) =>
      leafAt(j, t, params({ seasonMode: 3 }), 1, 1),
    );
    const events = rippleEvents(t, null, leaves);
    const near = events.filter(
      (e) => Math.abs(e.x - leaves[index].x) < 1e-9 && Math.abs(e.y - leaves[index].y) < 1e-9,
    );
    expect(near.length).toBe(1);
    expect(near[0].startTime).toBeCloseTo(t - 0.5, 9);
  });

  it("continuousRipple stays small and bounded", () => {
    for (let i = 0; i < 50; i++) {
      const v = continuousRipple(i / 50, 0.7, i * 0.3);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(0.12);
    }
  });
});

describe("sparkles", () => {
  it("sparkles are deterministic, bounded and inside the buffer", () => {
    for (let i = 0; i < MAX_SPARKLES; i++) {
      const a = sparkleAt(i, 2.5, W, H, 0.36);
      const b = sparkleAt(i, 2.5, W, H, 0.36);
      expect(a).toEqual(b);
      expect(a.x).toBeGreaterThanOrEqual(0);
      expect(a.x).toBeLessThan(W);
      expect(a.y).toBeGreaterThanOrEqual(0);
      expect(a.y).toBeLessThan(H);
      expect(a.intensity).toBeGreaterThanOrEqual(0);
      expect(a.intensity).toBeLessThanOrEqual(1);
    }
    expect(MAX_SPARKLES).toBe(96);
  });

  it("sparkles vary over time and are brighter near the sun path", () => {
    let varies = false;
    for (let i = 0; i < MAX_SPARKLES; i++) {
      if (sparkleAt(i, 0.4, W, H, 0.36).intensity !== sparkleAt(i, 1.9, W, H, 0.36).intensity) {
        varies = true;
      }
    }
    expect(varies).toBe(true);

    // Peak intensity over a sweep: near-path sparkles can reach ~1, far ones cannot.
    const near: number[] = [];
    const far: number[] = [];
    for (let i = 0; i < MAX_SPARKLES; i++) {
      const xNorm = sparkleAt(i, 0, W, H, 0.36).x / W;
      let peak = 0;
      for (let step = 0; step <= 120; step++) {
        peak = Math.max(peak, sparkleAt(i, step * 0.05, W, H, 0.36).intensity);
      }
      if (Math.abs(xNorm - 0.36) < 0.05) near.push(peak);
      if (Math.abs(xNorm - 0.36) > 0.3) far.push(peak);
    }
    expect(near.length).toBeGreaterThan(0);
    expect(far.length).toBeGreaterThan(0);
    const mean = (xs: number[]) => xs.reduce((s, v) => s + v, 0) / xs.length;
    expect(mean(near)).toBeGreaterThan(mean(far) + 0.1);
  });
});

describe("swing", () => {
  it("swing angle is bounded and grows with the swing param", () => {
    const sweep = (swing: number) => {
      let max = 0;
      for (let step = 0; step <= 200; step++) {
        max = Math.max(max, Math.abs(swingAngle(step * 0.05, swing, 0.5)));
      }
      return max;
    };
    expect(sweep(0)).toBeLessThan(sweep(1));
    expect(sweep(1)).toBeLessThanOrEqual(0.03 + 0.06 + 0.015 + 1e-9);
  });

  it("swing angle varies with wind and is deterministic", () => {
    let differs = false;
    for (let step = 0; step <= 100; step++) {
      const t = step * 0.07;
      expect(swingAngle(t, 0.5, 1)).toBe(swingAngle(t, 0.5, 1));
      if (Math.abs(swingAngle(t, 0.5, 0) - swingAngle(t, 0.5, 1)) > 1e-6) {
        differs = true;
      }
    }
    expect(differs).toBe(true);
  });
});

describe("createSimulation", () => {
  it("is deterministic: two simulations agree exactly", () => {
    const a = createSimulation();
    const b = createSimulation();
    const p = params();
    a.update(5.25, p, W, H);
    b.update(5.25, p, W, H);
    expect(a.state).toEqual(b.state);
    a.update(5.25, p, W, H);
    expect(a.state).toEqual(b.state);
  });

  it("update returns the same object and never grows arrays", () => {
    const sim = createSimulation();
    const first = sim.update(1, params(), W, H);
    const leaves = first.leaves;
    const snow = first.snowflakes;
    const sparkles = first.sparkles;
    const ripples = first.ripples;
    const fish = first.fish;
    const butterfly = first.butterfly;
    expect(first.leaves.length).toBe(MAX_LEAVES);
    expect(first.snowflakes.length).toBe(MAX_SNOW);
    expect(first.sparkles.length).toBe(MAX_SPARKLES);
    expect(first.ripples.length).toBe(MAX_RIPPLES);
    for (let i = 0; i < 20; i++) {
      const again = sim.update(1 + i * 0.1, params(), W, H);
      expect(again).toBe(first);
      expect(again.leaves).toBe(leaves);
      expect(again.snowflakes).toBe(snow);
      expect(again.sparkles).toBe(sparkles);
      expect(again.ripples).toBe(ripples);
      expect(again.fish).toBe(fish);
      expect(again.butterfly).toBe(butterfly);
      expect(again.leaves.length).toBe(MAX_LEAVES);
      expect(again.ripples.length).toBe(MAX_RIPPLES);
    }
    expect(first.weights).toEqual(seasonWeightsAt(2.9, params()));
  });

  it("fills snowAmount and leafLitter from the season weights", () => {
    const sim = createSimulation();
    const autumn = sim.update(timeAtPhase(0.43), params(), W, H);
    expect(autumn.leafLitter).toBeGreaterThan(0.8);
    expect(autumn.snowAmount).toBe(0);
    const winter = sim.update(timeAtPhase(0.9), params(), W, H);
    expect(winter.snowAmount).toBe(1);
    expect(winter.leafLitter).toBe(0);
  });
});
