import { describe, expect, it } from "vitest";
import type { SeasonWeights, SimulationState } from "../../src/engine/types";
import { DEFAULT_SCENE_PARAMS } from "../../src/engine/config";
import { bankTopY, meadowFields } from "../../src/scene/geometry/Meadow";
import {
  blendGrassPalette,
  grassShade,
  grassShadeModulated,
  snowAccumulation,
} from "../../src/scene/materials/Grass";
import { blendBarkPalette, woodSnowAmount } from "../../src/scene/materials/Bark";
import {
  glitterStrength,
  makeWaterRippleFields,
  reflectionSourceY,
  reflectionStrength,
  rippleOffsetFromSamples,
  rippleSurfaceFromSamples,
  sampleReflectedColour,
  SUN_PATH_CENTRE_FRACTION,
  sunPathGlow,
  waterHazeAmount,
  waterRippleSamples,
} from "../../src/scene/materials/Water";
import { computeShaftField, computeShadowField, rayDensity } from "../../src/scene/lighting";
import { LakesideScene } from "../../src/scene/LakesideScene";
import { SUN_GLITTER_X } from "../../src/simulation/index";

describe("Stage 5 water: reflection", () => {
  it("reflectionSourceY mirrors just above the waterline near shore and higher rows deeper down", () => {
    const waterYpx = 240;
    const bankYpx = 340;
    expect(reflectionSourceY(waterYpx, waterYpx, bankYpx)).toBe(waterYpx - 1);
    const near = reflectionSourceY(waterYpx + 4, waterYpx, bankYpx);
    const mid = reflectionSourceY(waterYpx + 40, waterYpx, bankYpx);
    const deep = reflectionSourceY(waterYpx + 90, waterYpx, bankYpx);
    expect(near).toBeGreaterThan(waterYpx - 6);
    expect(mid).toBeLessThan(near);
    expect(deep).toBeLessThan(mid);
    expect(deep).toBeGreaterThanOrEqual(0);
    // The compression factor (mirrored distance / depth) grows with depth.
    const fNear = (waterYpx - 1 - near) / 4;
    const fDeep = (waterYpx - 1 - deep) / 90;
    expect(fDeep).toBeGreaterThan(fNear);
    expect(fNear).toBeGreaterThan(0.4);
    expect(fDeep).toBeLessThan(1.1);
  });

  it("reflectionStrength falls with depth and stays in [0, 1]", () => {
    expect(reflectionStrength(0, 0.5)).toBeGreaterThan(reflectionStrength(0.5, 0.5));
    expect(reflectionStrength(0.5, 0.5)).toBeGreaterThan(reflectionStrength(1, 0.5));
    for (const d of [0, 0.25, 0.5, 0.75, 1]) {
      expect(reflectionStrength(d, 0.5)).toBeGreaterThanOrEqual(0);
      expect(reflectionStrength(d, 0.5)).toBeLessThanOrEqual(1);
    }
  });

  it("waterHazeAmount is strongest at the far shore and zero past depth 0.22", () => {
    expect(waterHazeAmount(0)).toBeCloseTo(0.3, 6);
    expect(waterHazeAmount(0.11)).toBeGreaterThan(waterHazeAmount(0.2));
    expect(waterHazeAmount(0.22)).toBe(0);
    expect(waterHazeAmount(1)).toBe(0);
  });

  it("sampleReflectedColour samples already-painted rows with a weighted vertical sample", () => {
    const w = 4;
    const waterYpx = 3;
    const out = new Uint8ClampedArray(w * 5 * 4);
    // Rows 0, 1, 2: solid red, green, blue; row 3+ is water (black).
    for (let x = 0; x < w; x++) {
      out[(0 * w + x) * 4] = 255;
      out[(1 * w + x) * 4 + 1] = 255;
      out[(2 * w + x) * 4 + 2] = 255;
    }
    const c = sampleReflectedColour(out, w, 1, 1, waterYpx);
    // Weighted 0.5*row1 + 0.3*row0 + 0.2*row2, normalised.
    expect(c[0]).toBeCloseTo(0.3, 6);
    expect(c[1]).toBeCloseTo(0.5, 6);
    expect(c[2]).toBeCloseTo(0.2, 6);
    // A source row below the waterline never reads water rows.
    const d = sampleReflectedColour(out, w, 1, 99, waterYpx);
    expect(d[2]).toBeGreaterThan(0.5);
  });
});

describe("Stage 5 water: ripple fields", () => {
  it("ripple fields are deterministic, in [0, 1], and swell varies slower horizontally than fine grain", () => {
    const a = makeWaterRippleFields(64, 48);
    const b = makeWaterRippleFields(64, 48);
    expect(a.swell).toEqual(b.swell);
    expect(a.fine).toEqual(b.fine);
    const meanStep = (f: Float32Array, w: number, h: number): number => {
      let s = 0;
      let n = 0;
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w - 1; x++) {
          s += Math.abs(f[y * w + x + 1] - f[y * w + x]);
          n++;
        }
      }
      return s / n;
    };
    expect(meanStep(a.swell, 64, 48)).toBeLessThan(meanStep(a.fine, 64, 48));
    for (const v of [...a.swell, ...a.fine]) {
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1);
    }
  });

  it("ripple samples are deterministic and offset grows with depth", () => {
    const fields = makeWaterRippleFields(80, 60);
    const s1 = waterRippleSamples(fields, 80, 60, 30, 40, 1.25);
    const s2 = waterRippleSamples(fields, 80, 60, 30, 40, 1.25);
    expect(s1).toEqual(s2);
    expect(waterRippleSamples(fields, 80, 60, 30, 40, 2.25)).not.toEqual(s1);
    const off0 = Math.abs(rippleOffsetFromSamples(1, 1, 0, 0.6));
    const off1 = Math.abs(rippleOffsetFromSamples(1, 1, 1, 0.6));
    expect(off1).toBeGreaterThan(off0);
    expect(rippleOffsetFromSamples(0.5, 0.5, 0.5, 0.6)).toBe(0);
    expect(rippleSurfaceFromSamples(0, 0)).toBe(0);
    expect(rippleSurfaceFromSamples(1, 1)).toBe(1);
  });
});

describe("Stage 5 water: glitter path", () => {
  it("sun glitter path centre is the measured centre-left position", () => {
    expect(SUN_PATH_CENTRE_FRACTION).toBe(0.32);
    expect(SUN_GLITTER_X).toBe(0.32);
  });

  it("glitter is strongest at the path centre, widens with depth, and is deterministic", () => {
    const w = 400;
    const sunX = SUN_PATH_CENTRE_FRACTION * w;
    const centre = glitterStrength(sunX, 260, 0.5, sunX, 0.5, w);
    const far = glitterStrength(sunX + 200, 260, 0.5, sunX, 0.5, w);
    expect(centre).toBeGreaterThan(far);
    expect(centre).toBeGreaterThan(0);
    // At 50px off-centre the deep path is stronger than the shallow one.
    const shallow = glitterStrength(sunX + 50, 260, 0.5, sunX, 0, w);
    const deep = glitterStrength(sunX + 50, 260, 0.5, sunX, 1, w);
    expect(deep).toBeGreaterThan(shallow);
    expect(glitterStrength(sunX, 260, 0.5, sunX, 0.5, w)).toBe(centre);
    for (let i = 0; i < 20; i++) {
      const v = glitterStrength(i * 17, 240 + i * 3, i * 0.3, sunX, 0.5, w);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1);
    }
  });

  it("sun path glow is a separate broad band, strongest at the centre", () => {
    const w = 400;
    const sunX = SUN_PATH_CENTRE_FRACTION * w;
    expect(sunPathGlow(sunX, sunX, 0.5, w)).toBeGreaterThan(sunPathGlow(sunX + 150, sunX, 0.5, w));
    expect(sunPathGlow(sunX + 60, sunX, 1, w)).toBeGreaterThan(sunPathGlow(sunX + 60, sunX, 0, w));
  });
});

describe("Stage 6 lighting: shaft and shadow fields", () => {
  function gapCrown(w: number, h: number): { crown: Float32Array; curtain: Float32Array } {
    // Dense foliage bands left/right, an open gap band in the middle.
    const crown = new Float32Array(w * h);
    const curtain = new Float32Array(w * h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (x < 150 || x >= 250) crown[y * w + x] = 0.9;
      }
    }
    return { crown, curtain };
  }

  it("rayDensity reads empty and full fields", () => {
    const w = 200;
    const h = 200;
    const empty = new Float32Array(w * h);
    const full = new Float32Array(w * h).fill(1);
    expect(rayDensity(empty, empty, w, h, 100, 150, 10).mean).toBe(0);
    expect(rayDensity(full, full, w, h, 100, 150, 5).mean).toBeCloseTo(1, 6);
  });

  it("shaft field is zero above the crown, in [0, 1], deterministic, and gap-driven", () => {
    const w = 400;
    const h = 400;
    const { crown, curtain } = gapCrown(w, h);
    const a = computeShaftField(w, h, crown, curtain);
    const b = computeShaftField(w, h, crown, curtain);
    expect(a).toEqual(b);
    // Rows above the shaft start line are 0; the soften blur may
    // bleed one row above it, so the bound stops a row short.
    for (let y = 0; y < Math.floor(h * 0.28) - 1; y++) {
      expect(a[y * w + 200]).toBe(0);
    }
    for (const v of a) {
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1);
    }
    // Below the gap band the shaft is strong; below dense foliage it is weak.
    const gapMean = meanRegion(a, w, 190, 210, 300, 360);
    const denseMean = meanRegion(a, w, 90, 110, 300, 360);
    expect(gapMean).toBeGreaterThan(denseMean + 0.15);
  });

  it("shadow field lives on the grass, is dense-band driven, and is deterministic", () => {
    const w = 400;
    const h = 400;
    const { crown, curtain } = gapCrown(w, h);
    const bankY = new Float32Array(w).fill(300);
    const a = computeShadowField(w, h, crown, curtain, bankY);
    const b = computeShadowField(w, h, crown, curtain, bankY);
    expect(a).toEqual(b);
    for (let y = 0; y < 290; y++) {
      expect(a[y * w + 100]).toBe(0);
    }
    for (const v of a) {
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1);
    }
    const denseMean = meanRegion(a, w, 90, 110, 320, 380);
    const gapMean = meanRegion(a, w, 190, 210, 320, 380);
    expect(denseMean).toBeGreaterThan(gapMean + 0.1);
  });
});

function meanRegion(f: Float32Array, w: number, x0: number, x1: number, y0: number, y1: number): number {
  let s = 0;
  let n = 0;
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      s += f[y * w + x];
      n++;
    }
  }
  return s / n;
}

describe("Stage 7 foreground: bank, snow, wood snow", () => {
  it("bankTopY is more irregular but stays near 0.18 on average and within bounds", () => {
    const aspect = 400 / 497;
    let min = Infinity;
    let max = -Infinity;
    let sum = 0;
    let n = 0;
    for (let x = -0.4; x <= 0.4; x += 0.01) {
      const v = bankTopY(x, aspect);
      min = Math.min(min, v);
      max = Math.max(max, v);
      sum += v;
      n++;
      expect(v).toBeGreaterThan(0.13);
      expect(v).toBeLessThan(0.23);
    }
    expect(max - min).toBeGreaterThan(0.05);
    expect(sum / n).toBeGreaterThan(0.16);
    expect(sum / n).toBeLessThan(0.2);
  });

  it("meadow fields include blade and litter fields in [0, 1]", () => {
    const f = meadowFields(32, 24);
    for (const field of [f.coarse, f.fine, f.streak, f.shadow, f.blade, f.litter]) {
      expect(field.length).toBe(32 * 24);
      for (const v of field) {
        expect(v).toBeGreaterThanOrEqual(0);
        expect(v).toBeLessThanOrEqual(1);
      }
    }
    expect(f.blade).not.toEqual(f.streak);
    expect(f.litter).not.toEqual(f.fine);
  });

  it("snowAccumulation gathers in open hollows and stays off deep shadow", () => {
    expect(snowAccumulation(0.9, 0.1, 0)).toBeGreaterThan(snowAccumulation(0.1, 0.9, 0));
    expect(snowAccumulation(0.5, 0.5, 0)).toBeGreaterThan(snowAccumulation(0.5, 0.5, 1));
    expect(snowAccumulation(0, 1, 1)).toBeGreaterThanOrEqual(0);
    expect(snowAccumulation(1, 0, 0)).toBeLessThanOrEqual(1);
  });

  it("grassShadeModulated scales snow cover by snowMod", () => {
    const pal = blendGrassPalette([0, 0, 0, 1]);
    const noSnow = grassShade(0.6, 0.5, 0.2, 0, pal);
    const full = grassShade(0.6, 0.5, 0.2, 0.9, pal);
    const modNone = grassShadeModulated(0.6, 0.5, 0.2, 0.9, 0, pal);
    const modFull = grassShadeModulated(0.6, 0.5, 0.2, 0.9, 1, pal);
    expect(modNone).toEqual(noSnow);
    expect(modFull).toEqual(full);
    const modHalf = grassShadeModulated(0.6, 0.5, 0.2, 0.9, 0.25, pal);
    expect(modHalf[0]).toBeGreaterThan(noSnow[0]);
    expect(modHalf[0]).toBeLessThan(full[0]);
  });

  it("woodSnowAmount is selective: top edges and branches over trunks, none without snow or noise", () => {
    const pal = blendBarkPalette([0, 1, 0, 0]);
    void pal;
    expect(woodSnowAmount(1, 0.9, 0, false)).toBe(0);
    expect(woodSnowAmount(1, 0.1, 1, false)).toBe(0);
    expect(woodSnowAmount(1, 0.9, 1, false)).toBeGreaterThan(woodSnowAmount(0, 0.9, 1, false));
    expect(woodSnowAmount(1, 0.9, 1, false)).toBeGreaterThan(woodSnowAmount(1, 0.9, 1, true));
    expect(woodSnowAmount(0, 0.9, 1, false)).toBeGreaterThan(0);
    expect(woodSnowAmount(1, 0.9, 0.5, false)).toBeLessThan(woodSnowAmount(1, 0.9, 1, false));
  });
});

describe("Stage 5+6+7 scene behaviour", () => {
  function makeSim(weights: SeasonWeights, snowAmount: number): SimulationState {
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
      leafLitter: 0,
      swingAngle: 0,
    };
  }

  it("water band changes with time (glitter twinkle) while staying deterministic", () => {
    const W = 120;
    const H = 149;
    const scene = new LakesideScene();
    scene.prepare(W, H);
    const sim = makeSim([0, 1, 0, 0], 0);
    const paint = (t: number): Uint8ClampedArray => {
      const out = new Uint8ClampedArray(W * H * 4);
      scene.paint(out, W, H, t, DEFAULT_SCENE_PARAMS, sim);
      return out;
    };
    const a = paint(0);
    const b = paint(0);
    expect(a).toEqual(b);
    const c = paint(0.5);
    let diff = 0;
    let n = 0;
    const y0 = Math.floor(H * 0.5);
    const y1 = Math.floor(H * 0.66);
    for (let y = y0; y < y1; y++) {
      for (let x = 0; x < W; x++) {
        const o = (y * W + x) * 4;
        diff += Math.abs(a[o] - c[o]) + Math.abs(a[o + 1] - c[o + 1]);
        n++;
      }
    }
    expect(diff / n).toBeGreaterThan(1);
    scene.dispose();
  });

  it("winter grass is textured snow, not a mostly-white wash", () => {
    const W = 120;
    const H = 149;
    const scene = new LakesideScene();
    scene.prepare(W, H);
    const out = new Uint8ClampedArray(W * H * 4);
    scene.paint(out, W, H, 0.5, DEFAULT_SCENE_PARAMS, makeSim([0, 0, 0, 1], 1));
    let nearWhite = 0;
    let total = 0;
    let lumSum = 0;
    let lumSq = 0;
    for (let y = Math.floor(H * 0.72); y < H; y++) {
      for (let x = 0; x < Math.floor(W * 0.8); x++) {
        const o = (y * W + x) * 4;
        const lum = 0.2126 * out[o] + 0.7152 * out[o + 1] + 0.0722 * out[o + 2];
        total++;
        lumSum += lum;
        lumSq += lum * lum;
        if (out[o] >= 230 && out[o + 1] >= 230 && out[o + 2] >= 230) nearWhite++;
      }
    }
    const mean = lumSum / total;
    const std = Math.sqrt(Math.max(0, lumSq / total - mean * mean));
    expect(nearWhite / total).toBeLessThan(0.3);
    expect(std).toBeGreaterThan(8);
    scene.dispose();
  });
});
