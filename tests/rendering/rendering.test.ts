/** Rendering tests: pure parts + shader string checks. No WebGL, no DOM. */

import { describe, expect, it } from "vitest";
import { defaultRenderSettings } from "../../src/engine/config";
import type { BayerSize, RenderSettings } from "../../src/engine/types";
import {
  applyDither,
  bayerMatrix,
  bayerThreshold,
  DITHER_GLSL,
  ditherOffset,
} from "../../src/rendering/Dithering";
import {
  blendPalettes,
  blendSeasonalPalettes,
  nearestColorIndex,
  paletteFromCss,
  PALETTE_GLSL,
  paletteTextureData,
  quantizeRgb,
  type Palette,
} from "../../src/rendering/Palette";
import {
  dotCoverage,
  DOTMASK_GLSL,
  generateDotGrid,
  gradeRgb,
  gridCell,
  paintDotsToBuffer,
} from "../../src/rendering/DotMask";
import { renderDotsToImageData } from "../../src/rendering/CanvasFallback";
import {
  BLOOM_COMBINE_FRAG,
  BLOOM_EXTRACT_FRAG,
  BLUR_FRAG,
  COMPOSITE_FRAG,
  DITHER_PALETTE_FRAG,
  DOTS_FRAG,
  DOTS_VERT,
  FULLSCREEN_VERT,
  GRADE_FRAG,
} from "../../src/rendering/shaders/index";

function solidScene(w: number, h: number, r: number, g: number, b: number): Uint8ClampedArray {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    data[i * 4] = r;
    data[i * 4 + 1] = g;
    data[i * 4 + 2] = b;
    data[i * 4 + 3] = 255;
  }
  return data;
}

describe("bayerMatrix", () => {
  it("2x2 matrix is exact", () => {
    expect(bayerMatrix(2)).toEqual([
      [0, 2],
      [3, 1],
    ]);
  });

  it("4x4 matrix is the recursive construction", () => {
    expect(bayerMatrix(4)).toEqual([
      [0, 8, 2, 10],
      [12, 4, 14, 6],
      [3, 11, 1, 9],
      [15, 7, 13, 5],
    ]);
  });

  it.each([2, 4, 8] as BayerSize[])("size %i is a permutation of 0..N*N-1", (size) => {
    const flat = bayerMatrix(size).flat().sort((a, b) => a - b);
    expect(flat).toEqual(Array.from({ length: size * size }, (_, i) => i));
  });

  it("8x8 recursion matches the 4x4 quadrants", () => {
    const m8 = bayerMatrix(8);
    const m4 = bayerMatrix(4);
    for (let y = 0; y < 4; y++) {
      for (let x = 0; x < 4; x++) {
        const v = m4[y]![x]! * 4;
        expect(m8[y]![x]).toBe(v);
        expect(m8[y]![x + 4]).toBe(v + 2);
        expect(m8[y + 4]![x]).toBe(v + 3);
        expect(m8[y + 4]![x + 4]).toBe(v + 1);
      }
    }
  });
});

describe("bayerThreshold / ditherOffset / applyDither", () => {
  it("thresholds are (value+0.5)/N*N and lie in (0, 1)", () => {
    for (const size of [2, 4, 8] as BayerSize[]) {
      const m = bayerMatrix(size);
      for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
          const t = bayerThreshold(x, y, size);
          expect(t).toBe((m[y]![x]! + 0.5) / (size * size));
          expect(t).toBeGreaterThan(0);
          expect(t).toBeLessThan(1);
        }
      }
    }
  });

  it("thresholds are periodic, including negative cells", () => {
    expect(bayerThreshold(9, 3, 4)).toBe(bayerThreshold(1, 3, 4));
    expect(bayerThreshold(-1, -1, 4)).toBe(bayerThreshold(3, 3, 4));
    expect(bayerThreshold(-9, 17, 8)).toBe(bayerThreshold(7, 1, 8));
  });

  it("strength 0 is identity", () => {
    expect(applyDither(0.3, 0.5, 0.7, 1, 2, 4, 0)).toEqual([0.3, 0.5, 0.7]);
    expect(ditherOffset(1, 2, 4, 0)).toBe(0);
  });

  it("applies the same offset to all channels and clamps", () => {
    const [r, g, b] = applyDither(0.5, 0.5, 0.5, 0, 0, 2, 1);
    // Cell (0,0) of M2 has value 0 -> threshold 0.125 -> offset -0.375.
    expect(r).toBeCloseTo(0.125, 12);
    expect(g).toBe(r);
    expect(b).toBe(r);
    const clamped = applyDither(0.9, 0.1, 0.5, 1, 1, 2, 1);
    // Cell (1,1) has value 1 -> threshold 0.375 -> offset -0.125.
    expect(clamped[0]).toBeCloseTo(0.775, 12);
    expect(clamped[1]).toBe(0);
    expect(clamped[2]).toBeCloseTo(0.375, 12);
  });

  it("dithering a mid-grey against a black/white palette breaks ties into a deterministic mix", () => {
    const palette: Palette = [
      [0, 0, 0],
      [1, 1, 1],
    ];
    const counts = new Map<string, number>();
    for (let y = 0; y < 8; y++) {
      for (let x = 0; x < 8; x++) {
        const dithered = applyDither(0.5, 0.5, 0.5, x, y, 8, 1);
        const q = quantizeRgb(dithered, palette);
        const key = q.join(",");
        counts.set(key, (counts.get(key) ?? 0) + 1);
        // Recompute: deterministic.
        const again = quantizeRgb(applyDither(0.5, 0.5, 0.5, x, y, 8, 1), palette);
        expect(again).toEqual(q);
      }
    }
    expect(counts.get("0,0,0")).toBeGreaterThan(0);
    expect(counts.get("1,1,1")).toBeGreaterThan(0);
    expect((counts.get("0,0,0") ?? 0) + (counts.get("1,1,1") ?? 0)).toBe(64);
  });
});

describe("DITHER_GLSL", () => {
  it("defines Bayer arrays whose constants parse back to the TS matrices", () => {
    for (const size of [2, 4, 8] as BayerSize[]) {
      const re = new RegExp(`BAYER_${size}\\[${size * size}\\]\\s*=\\s*float\\[${size * size}\\]\\(([^)]*)\\)`);
      const match = re.exec(DITHER_GLSL);
      expect(match, `BAYER_${size} array missing`).not.toBeNull();
      const values = match![1]!.split(",").map((s) => parseFloat(s.trim()));
      expect(values).toHaveLength(size * size);
      const m = bayerMatrix(size);
      let i = 0;
      for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
          expect(values[i]!).toBeCloseTo((m[y]![x]! + 0.5) / (size * size), 9);
          i++;
        }
      }
    }
  });

  it("defines bayerThreshold handling a cell and a size", () => {
    expect(DITHER_GLSL).toContain("float bayerThreshold(ivec2 cell, int size)");
    expect(DITHER_GLSL).toContain("mod(");
  });
});

describe("Palette", () => {
  it("parses #rgb and #rrggbb, invalid entries become white", () => {
    expect(paletteFromCss(["#f00", "#00ff00", "#0000FF"])).toEqual([
      [1, 0, 0],
      [0, 1, 0],
      [0, 0, 1],
    ]);
    expect(paletteFromCss(["nonsense", "", "#12"])).toEqual([
      [1, 1, 1],
      [1, 1, 1],
      [1, 1, 1],
    ]);
    expect(paletteFromCss(["#808080"])[0]![0]).toBeCloseTo(128 / 255, 12);
  });

  it("nearestColorIndex finds the exact colour, breaks ties to the lowest index, -1 when empty", () => {
    const palette: Palette = [
      [0, 0, 0],
      [1, 1, 1],
      [1, 0, 0],
    ];
    expect(nearestColorIndex([1, 0, 0], palette)).toBe(2);
    // Equidistant from black and white: tie goes to index 0.
    expect(nearestColorIndex([0.5, 0.5, 0.5], palette)).toBe(0);
    expect(nearestColorIndex([0, 0, 0], [])).toBe(-1);
  });

  it("quantizeRgb snaps to the palette and passes through when empty", () => {
    const palette: Palette = [
      [0, 0, 0],
      [1, 1, 1],
    ];
    expect(quantizeRgb([0.9, 0.9, 0.9], palette)).toEqual([1, 1, 1]);
    expect(quantizeRgb([0.2, 0.3, 0.4], [])).toEqual([0.2, 0.3, 0.4]);
  });

  it("blendPalettes hits both endpoints and the midpoint, and throws on length mismatch", () => {
    const a: Palette = [
      [0, 0, 0],
      [1, 0, 0],
    ];
    const b: Palette = [
      [1, 1, 1],
      [0, 1, 0],
    ];
    expect(blendPalettes(a, b, 0)).toEqual(a);
    expect(blendPalettes(a, b, 1)).toEqual(b);
    expect(blendPalettes(a, b, 0.5)).toEqual([
      [0.5, 0.5, 0.5],
      [0.5, 0.5, 0],
    ]);
    expect(() => blendPalettes(a, [[1, 1, 1]], 0.5)).toThrow();
  });

  it("blendSeasonalPalettes returns the pure palette for a pure weight and the average for equal weights", () => {
    const palettes: [Palette, Palette, Palette, Palette] = [
      [[0, 0, 0]],
      [[1, 0, 0]],
      [[0, 1, 0]],
      [[0, 0, 1]],
    ];
    expect(blendSeasonalPalettes([0, 0, 1, 0], palettes)).toEqual([[0, 1, 0]]);
    expect(blendSeasonalPalettes([1, 1, 1, 1], palettes)).toEqual([[0.25, 0.25, 0.25]]);
    // Unnormalised weights are normalised.
    expect(blendSeasonalPalettes([2, 2, 0, 0], palettes)).toEqual([[0.5, 0, 0]]);
    expect(() =>
      blendSeasonalPalettes([1, 0, 0, 0], [palettes[0], palettes[1], palettes[2], [[0, 0, 0], [1, 1, 1]]]),
    ).toThrow();
  });

  it("paletteTextureData lays palette entries first as RGBA, rest zero", () => {
    const data = paletteTextureData(
      [
        [1, 0, 0],
        [0, 1, 0],
      ],
      4,
    );
    expect(data.length).toBe(16);
    expect(Array.from(data)).toEqual([255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 0, 0, 0, 0, 0, 0]);
    expect(paletteTextureData([], 2).length).toBe(8);
    expect(Array.from(paletteTextureData([], 2))).toEqual([0, 0, 0, 0, 0, 0, 0, 0]);
  });

  it("PALETTE_GLSL defines quantizeNearest over texelFetch", () => {
    expect(PALETTE_GLSL).toContain("vec3 quantizeNearest(vec3 c, sampler2D u_palette, int count)");
    expect(PALETTE_GLSL).toContain("texelFetch");
  });
});

describe("dotCoverage / gridCell / generateDotGrid", () => {
  it("is 1 inside, 0 outside, and decreases monotonically with distance", () => {
    expect(dotCoverage(0, 3, 0.25)).toBe(1);
    expect(dotCoverage(1, 3, 0.25)).toBe(1);
    expect(dotCoverage(100, 3, 0.25)).toBe(0);
    let prev = Infinity;
    for (let d = 0; d <= 6; d += 0.25) {
      const c = dotCoverage(d, 3, 0.25);
      expect(c).toBeLessThanOrEqual(prev);
      prev = c;
    }
  });

  it("radius 0 covers nothing", () => {
    expect(dotCoverage(0, 0, 0.5)).toBe(0);
    expect(dotCoverage(0, -1, 0.5)).toBe(0);
  });

  it("a softer edge covers more just outside the radius", () => {
    const dist = 3.3;
    expect(dotCoverage(dist, 3, 0.8)).toBeGreaterThan(dotCoverage(dist, 3, 0.1));
    expect(dotCoverage(dist, 3, 0.8)).toBeGreaterThan(0);
    expect(dotCoverage(dist, 3, 0)).toBe(0);
  });

  it("gridCell maps points to cells with an origin offset", () => {
    expect(gridCell(7, 14, 7)).toEqual([1, 2]);
    expect(gridCell(6.9, 6.9, 7)).toEqual([0, 0]);
    expect(gridCell(10, 10, 7, 3, 3)).toEqual([1, 1]);
    expect(gridCell(-1, -1, 7)).toEqual([-1, -1]);
  });

  it("grid is stable and count matches cols*rows, first centre at spacing/2", () => {
    const settings = { ...defaultRenderSettings(), spacing: 7 };
    const a = generateDotGrid(settings, 21, 21);
    const b = generateDotGrid(settings, 21, 21);
    expect(Array.from(a.positions)).toEqual(Array.from(b.positions));
    expect(a.count).toBe(a.cols * a.rows);
    expect(a.cols).toBe(3);
    expect(a.rows).toBe(3);
    expect(a.positions[0]).toBe(3.5);
    expect(a.positions[1]).toBe(3.5);
    expect(generateDotGrid(settings, 0, 21).count).toBe(0);
    expect(generateDotGrid({ ...settings, spacing: 0 }, 21, 21).count).toBe(0);
  });

  it("DOTMASK_GLSL defines dotMaskAlpha with fwidth anti-aliasing", () => {
    expect(DOTMASK_GLSL).toContain("float dotMaskAlpha(vec2 local, float r, float softEdge)");
    expect(DOTMASK_GLSL).toContain("fwidth");
  });
});

describe("gradeRgb", () => {
  it("is identity at neutral settings", () => {
    const neutral: RenderSettings = { ...defaultRenderSettings(), brightness: 0, contrast: 1, saturation: 1 };
    const [r, g, b] = gradeRgb(0.2, 0.4, 0.6, neutral);
    expect(r).toBeCloseTo(0.2, 12);
    expect(g).toBeCloseTo(0.4, 12);
    expect(b).toBeCloseTo(0.6, 12);
  });

  it("brightness shifts and saturation 0 gives grey", () => {
    const settings: RenderSettings = { ...defaultRenderSettings(), brightness: 0.1, contrast: 1, saturation: 0 };
    const [r, g, b] = gradeRgb(0.2, 0.4, 0.6, settings);
    expect(r).toBeCloseTo(g, 12);
    expect(g).toBeCloseTo(b, 12);
    expect(r).toBeGreaterThan(0.2);
  });
});

describe("paintDotsToBuffer", () => {
  const base: RenderSettings = {
    ...defaultRenderSettings(),
    spacing: 7,
    radius: 3.4,
    // Deliberately different from radius/dotOpacity: since Stage 2
    // these legacy fields are ignored, so they must not change output.
    minRadius: 1.0,
    dotOpacity: 1,
    alphaFloor: 0,
    softEdge: 0.25,
    brightness: 0,
    contrast: 1,
    saturation: 1,
    ditherStrength: 0,
    paletteQuantize: false,
    paletteMode: false,
  };

  it("is deterministic", () => {
    const scene = solidScene(21, 21, 120, 60, 200);
    const a = paintDotsToBuffer(scene, 21, 21, base);
    const b = paintDotsToBuffer(scene, 21, 21, base);
    expect(Array.from(a)).toEqual(Array.from(b));
    expect(a.length).toBe(21 * 21 * 4);
  });

  it("dot centres are exactly palette colours when quantization is on", () => {
    const settings: RenderSettings = {
      ...base,
      paletteQuantize: true,
      paletteMode: true,
      palette: ["#ff0000", "#00ff00", "#0000ff"],
    };
    const scene = solidScene(21, 21, 220, 40, 40);
    const out = paintDotsToBuffer(scene, 21, 21, settings);
    const grid = generateDotGrid(settings, 21, 21);
    for (let d = 0; d < grid.count; d++) {
      const cx = Math.floor(grid.positions[d * 2]!);
      const cy = Math.floor(grid.positions[d * 2 + 1]!);
      const o = (cy * 21 + cx) * 4;
      expect([out[o], out[o + 1], out[o + 2], out[o + 3]]).toEqual([255, 0, 0, 255]);
    }
  });

  it("pixels midway between dots on a dark scene stay near the background", () => {
    const scene = solidScene(21, 21, 0, 0, 0);
    const out = paintDotsToBuffer(scene, 21, 21, base);
    // Pixel (7, 7) is the centre of four dots; it must be the background.
    const o = (7 * 21 + 7) * 4;
    expect([out[o], out[o + 1], out[o + 2]]).toEqual([0x10, 0x14, 0x18]);
    expect(out[o + 3]).toBe(255);
  });

  it("bright dots are brighter than dark dots (luminance maps to colour, with identical coverage)", () => {
    const bright = paintDotsToBuffer(solidScene(21, 21, 255, 255, 255), 21, 21, base);
    const dark = paintDotsToBuffer(solidScene(21, 21, 0, 0, 0), 21, 21, base);
    const o = (3 * 21 + 3) * 4;
    expect(bright[o]!).toBeGreaterThan(dark[o]!);
  });

  it("dot coverage is identical for black and white scenes: radius does not depend on luminance", () => {
    const bright = paintDotsToBuffer(solidScene(21, 21, 255, 255, 255), 21, 21, base);
    const dark = paintDotsToBuffer(solidScene(21, 21, 0, 0, 0), 21, 21, base);
    const bg: [number, number, number] = [0x10, 0x14, 0x18];
    const mask = (out: Uint8ClampedArray): boolean[] => {
      const m: boolean[] = [];
      for (let i = 0; i < 21 * 21; i++) {
        const o = i * 4;
        m.push(!(out[o] === bg[0] && out[o + 1] === bg[1] && out[o + 2] === bg[2]));
      }
      return m;
    };
    expect(mask(bright)).toEqual(mask(dark));
  });

  it("legacy minRadius/alphaFloor do not change output", () => {
    const scene = solidScene(21, 21, 120, 60, 200);
    const a = paintDotsToBuffer(scene, 21, 21, base);
    const b = paintDotsToBuffer(scene, 21, 21, { ...base, minRadius: 0.2, alphaFloor: 0.9 });
    const c = paintDotsToBuffer(scene, 21, 21, { ...base, minRadius: 3.4, alphaFloor: 1 });
    expect(Array.from(b)).toEqual(Array.from(a));
    expect(Array.from(c)).toEqual(Array.from(a));
  });

  it("dark dot centres are fully opaque: a black scene paints black centres, not a background mix", () => {
    const out = paintDotsToBuffer(solidScene(21, 21, 0, 0, 0), 21, 21, base);
    // Dot centre (3.5, 3.5): pixel (3, 3) is 0.707px away, coverage 1.
    const o = (3 * 21 + 3) * 4;
    expect([out[o], out[o + 1], out[o + 2], out[o + 3]]).toEqual([0, 0, 0, 255]);
    const white = paintDotsToBuffer(solidScene(21, 21, 255, 255, 255), 21, 21, base);
    expect([white[o], white[o + 1], white[o + 2], white[o + 3]]).toEqual([255, 255, 255, 255]);
  });

  it("at default geometry the gaps between dots stay background: coverage at the midpoint is 0", () => {
    expect(dotCoverage(1.5, 1.05, 0.25)).toBe(0);
    expect(dotCoverage(0, 1.05, 0.25)).toBe(1);
    const settings: RenderSettings = {
      ...defaultRenderSettings(),
      spacing: 3.0,
      radius: 1.05,
      minRadius: 1.05,
      dotOpacity: 1,
      alphaFloor: 1,
      softEdge: 0.25,
      brightness: 0,
      contrast: 1,
      saturation: 1,
      ditherStrength: 0,
      paletteQuantize: false,
      paletteMode: false,
    };
    const out = paintDotsToBuffer(solidScene(30, 30, 255, 255, 255), 30, 30, settings);
    // Centres at (1.5, 1.5) and (4.5, 1.5): pixel (3, 1) is the midpoint.
    const o = (1 * 30 + 3) * 4;
    expect([out[o], out[o + 1], out[o + 2]]).toEqual([0x10, 0x14, 0x18]);
  });

  it("dot grid alignment is stable across scenes: different colours, same coverage mask", () => {
    const settings: RenderSettings = { ...base, spacing: 3, radius: 1.05, minRadius: 1.05, alphaFloor: 1 };
    const a = paintDotsToBuffer(solidScene(30, 30, 200, 30, 30), 30, 30, settings);
    const b = paintDotsToBuffer(solidScene(30, 30, 30, 200, 30), 30, 30, settings);
    const bg: [number, number, number] = [0x10, 0x14, 0x18];
    for (let i = 0; i < 30 * 30; i++) {
      const o = i * 4;
      const isBgA = a[o] === bg[0] && a[o + 1] === bg[1] && a[o + 2] === bg[2];
      const isBgB = b[o] === bg[0] && b[o + 1] === bg[1] && b[o + 2] === bg[2];
      expect(isBgB).toBe(isBgA);
    }
  });

  it("Bayer dithering runs before quantization: dot colours match dither-then-quantize, and dithering flips some dots", () => {
    const palette = ["#000000", "#ffffff"];
    const settings: RenderSettings = {
      ...base,
      spacing: 7,
      radius: 3.4,
      paletteQuantize: true,
      paletteMode: true,
      palette,
      ditherStrength: 1,
      ditherSize: 8,
    };
    const scene = solidScene(56, 56, 128, 128, 128);
    const out = paintDotsToBuffer(scene, 56, 56, settings);
    const grid = generateDotGrid(settings, 56, 56);
    let flipped = 0;
    for (let d = 0; d < grid.count; d++) {
      const col = d % grid.cols;
      const row = Math.floor(d / grid.cols);
      const cx = Math.floor(grid.positions[d * 2]!);
      const cy = Math.floor(grid.positions[d * 2 + 1]!);
      const o = (cy * 56 + cx) * 4;
      const expected = quantizeRgb(applyDither(128 / 255, 128 / 255, 128 / 255, col, row, 8, 1), [
        [0, 0, 0],
        [1, 1, 1],
      ]);
      expect([out[o], out[o + 1], out[o + 2]]).toEqual([
        Math.round(expected[0] * 255),
        Math.round(expected[1] * 255),
        Math.round(expected[2] * 255),
      ]);
      if (expected[0] === 1) flipped++;
    }
    expect(flipped).toBeGreaterThan(0);
    expect(flipped).toBeLessThan(grid.count);
  });

  it("dither order matters: quantize-then-dither differs from dither-then-quantize for some cell", () => {
    const palette: Palette = [
      [0, 0, 0],
      [1, 1, 1],
    ];
    // Grey 0.6, cell (0,0) size 2: offset -0.375. Dither first -> 0.225 -> black.
    // Quantize first -> white, then dither -> 0.625 -> still white.
    const ditherFirst = quantizeRgb(applyDither(0.6, 0.6, 0.6, 0, 0, 2, 1), palette);
    const quantizeFirst = applyDither(...quantizeRgb([0.6, 0.6, 0.6], palette), 0, 0, 2, 1);
    expect(ditherFirst).toEqual([0, 0, 0]);
    expect(quantizeFirst[0]).toBeCloseTo(0.625, 12);
    expect(ditherFirst).not.toEqual(quantizeFirst);
  });

  it("dither pattern repeats with the Bayer period in dot cells", () => {
    const settings: RenderSettings = {
      ...base,
      spacing: 7,
      radius: 3.4,
      paletteQuantize: true,
      paletteMode: true,
      palette: ["#000000", "#ffffff"],
      ditherStrength: 1,
      ditherSize: 8,
    };
    const out = paintDotsToBuffer(solidScene(70, 14, 128, 128, 128), 70, 14, settings);
    const grid = generateDotGrid(settings, 70, 14);
    // 10 columns; column 0 and column 8 share the Bayer column, same row.
    const at = (d: number): [number, number, number] => {
      const cx = Math.floor(grid.positions[d * 2]!);
      const cy = Math.floor(grid.positions[d * 2 + 1]!);
      const o = (cy * 70 + cx) * 4;
      return [out[o]!, out[o + 1]!, out[o + 2]!];
    };
    expect(at(0)).toEqual(at(8));
    expect(at(1)).toEqual(at(9));
  });

  it("dithering changes output even when quantization is off", () => {
    const scene = solidScene(21, 21, 128, 128, 128);
    const plain = paintDotsToBuffer(scene, 21, 21, { ...base, ditherStrength: 0 });
    const dithered = paintDotsToBuffer(scene, 21, 21, { ...base, ditherStrength: 0.5, ditherSize: 8 });
    expect(Array.from(dithered)).not.toEqual(Array.from(plain));
  });

  it("renderDotsToImageData delegates to the same rasterizer", () => {
    const scene = solidScene(14, 14, 10, 20, 30);
    const result = renderDotsToImageData(scene, 14, 14, base);
    expect(result.width).toBe(14);
    expect(result.height).toBe(14);
    expect(Array.from(result.data)).toEqual(Array.from(paintDotsToBuffer(scene, 14, 14, base)));
  });
});

describe("shader strings", () => {
  const shaders: Array<[string, string]> = [
    ["FULLSCREEN_VERT", FULLSCREEN_VERT],
    ["GRADE_FRAG", GRADE_FRAG],
    ["DITHER_PALETTE_FRAG", DITHER_PALETTE_FRAG],
    ["DOTS_VERT", DOTS_VERT],
    ["DOTS_FRAG", DOTS_FRAG],
    ["BLUR_FRAG", BLUR_FRAG],
    ["BLOOM_EXTRACT_FRAG", BLOOM_EXTRACT_FRAG],
    ["BLOOM_COMBINE_FRAG", BLOOM_COMBINE_FRAG],
    ["COMPOSITE_FRAG", COMPOSITE_FRAG],
  ];

  it.each(shaders)("%s is GLSL ES 3.00 with no legacy fragment output or sampler calls", (_name, src) => {
    expect(src).toContain("#version 300 es");
    expect(src).not.toContain("gl_FragColor");
    expect(src).not.toContain("texture2D");
  });

  it("DOTS_VERT declares the per-instance dot centre attribute", () => {
    expect(DOTS_VERT).toContain("a_pos");
  });

  it("dither/palette shader applies Bayer dither and quantization, anchored on the dot cell", () => {
    expect(DITHER_PALETTE_FRAG).toContain("bayerThreshold");
    expect(DITHER_PALETTE_FRAG).toContain("quantizeNearest");
    expect(DITHER_PALETTE_FRAG).toContain("u_ditherStrength");
    expect(DITHER_PALETTE_FRAG).toContain("u_ditherSize");
    expect(DITHER_PALETTE_FRAG).toContain("u_resolution");
    expect(DITHER_PALETTE_FRAG).toContain("u_spacing");
    expect(DITHER_PALETTE_FRAG).toContain("u_paletteQuantize");
  });

  it("dots vertex shader uses fixed radius and opacity, with no luminance mapping", () => {
    expect(DOTS_VERT).toContain("u_radius");
    expect(DOTS_VERT).toContain("u_dotOpacity");
    expect(DOTS_VERT).not.toContain("u_minRadius");
    expect(DOTS_VERT).not.toContain("u_alphaFloor");
    expect(DOTS_VERT).not.toContain("luma");
    expect(DOTS_VERT).not.toContain("mix(u_minRadius");
  });

  it("dots fragment shader outputs colour + alpha for blending and keeps the shared glow constants", () => {
    expect(DOTS_FRAG).toContain("vec4(rgb, a)");
    expect(DOTS_FRAG).not.toContain("u_background");
    expect(DOTS_FRAG).toContain("1.6");
    expect(DOTS_FRAG).toContain("0.6");
    expect(DOTS_FRAG).toContain("0.5");
  });

  it("grade shader exposes brightness, contrast and saturation uniforms", () => {
    expect(GRADE_FRAG).toContain("u_brightness");
    expect(GRADE_FRAG).toContain("u_contrast");
    expect(GRADE_FRAG).toContain("u_saturation");
  });

  it("bloom combine shader adds bloom scaled by intensity", () => {
    expect(BLOOM_COMBINE_FRAG).toContain("u_intensity");
    expect(BLOOM_EXTRACT_FRAG).toContain("u_threshold");
  });

  it("composite shader applies vignette with aspect", () => {
    expect(COMPOSITE_FRAG).toContain("u_vignette");
    expect(COMPOSITE_FRAG).toContain("u_aspect");
  });

  it("blur shader is separable with direction and radius uniforms", () => {
    expect(BLUR_FRAG).toContain("u_direction");
    expect(BLUR_FRAG).toContain("u_radius");
  });
});
