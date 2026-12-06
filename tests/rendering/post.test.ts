/** Post-processing tests: pure CPU helpers + GLSL shared-constant consistency. No WebGL, no DOM. */

import { describe, expect, it } from "vitest";
import { defaultRenderSettings } from "../../src/engine/config";
import type { RenderSettings } from "../../src/engine/types";
import { gradeRgb, paintDotsToBuffer } from "../../src/rendering/DotMask";
import {
  applyBloom,
  applyHaze,
  applyPostProcessing,
  applyVignette,
  BLOOM_BLUR_RADIUS,
  BLOOM_EXTRACT_EDGE_WIDTH,
  BLUR_WEIGHTS,
  bloomExtract,
  DOT_EDGE_AA_FLOOR_PX,
  dotStampRadius,
  GLOW_BRIGHTEN,
  GLOW_HALO_ALPHA,
  GLOW_PAD,
  GLOW_SIGMA_FACTOR,
  GLOW_SIGMA_PAD,
  GLOW_SIZE_FACTOR,
  glowHalo,
  separableBlur,
  VIGNETTE_INNER,
  VIGNETTE_OUTER,
} from "../../src/rendering/Post";
import {
  BLOOM_COMBINE_FRAG,
  BLOOM_EXTRACT_FRAG,
  BLUR_FRAG,
  COMPOSITE_FRAG,
  DOTS_FRAG,
  GRADE_FRAG,
} from "../../src/rendering/shaders/index";

function solidFloat(w: number, h: number, r: number, g: number, b: number): Float32Array {
  const buf = new Float32Array(w * h * 3);
  for (let i = 0; i < w * h; i++) {
    buf[i * 3] = r;
    buf[i * 3 + 1] = g;
    buf[i * 3 + 2] = b;
  }
  return buf;
}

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

describe("blur weights / separableBlur", () => {
  it("weights are 9 taps summing to 1", () => {
    expect(BLUR_WEIGHTS).toHaveLength(9);
    expect(BLUR_WEIGHTS.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 12);
  });

  it("BLUR_FRAG carries the same weight literals as BLUR_WEIGHTS", () => {
    const match = /float\[9\]\(([^)]*)\)/.exec(BLUR_FRAG);
    expect(match, "BLUR_FRAG weight array missing").not.toBeNull();
    const values = match![1]!.split(",").map((s) => parseFloat(s.trim()));
    expect(values).toEqual(BLUR_WEIGHTS);
  });

  it("a uniform buffer is unchanged by the blur", () => {
    const src = solidFloat(9, 7, 0.3, 0.5, 0.7);
    expect(Array.from(separableBlur(src, 9, 7, 2, true))).toEqual(Array.from(src));
    expect(Array.from(separableBlur(src, 9, 7, 2, false))).toEqual(Array.from(src));
  });

  it("a single bright pixel spreads with the tap weights", () => {
    const src = solidFloat(11, 3, 0, 0, 0);
    src[(1 * 11 + 5) * 3] = 1;
    const out = separableBlur(src, 11, 3, 1, true);
    for (let k = -4; k <= 4; k++) {
      expect(out[(1 * 11 + 5 + k) * 3]!).toBeCloseTo(BLUR_WEIGHTS[k + 4]!, 6);
    }
    expect(out[(0 * 11 + 5) * 3]!).toBe(0);
  });
});

describe("applyHaze", () => {
  it("is identity when radius or strength is 0", () => {
    const src = solidFloat(5, 5, 0.2, 0.4, 0.6);
    src[0] = 1;
    expect(applyHaze(src, 5, 5, 0, 0.5)).toBe(src);
    expect(applyHaze(src, 5, 5, 2, 0)).toBe(src);
  });

  it("strength 1 is the pure two-pass blur, intermediate strength is the linear mix", () => {
    const src = solidFloat(9, 9, 0, 0, 0);
    src[(4 * 9 + 4) * 3] = 1;
    const blurred = separableBlur(separableBlur(src, 9, 9, 2, true), 9, 9, 2, false);
    const full = applyHaze(src, 9, 9, 2, 1);
    expect(Array.from(full)).toEqual(Array.from(blurred));
    const half = applyHaze(src, 9, 9, 2, 0.5);
    for (let i = 0; i < src.length; i++) {
      expect(half[i]!).toBeCloseTo(blurred[i]! * 0.5 + src[i]! * 0.5, 6);
    }
  });
});

describe("bloomExtract / applyBloom", () => {
  it("extract keeps bright pixels, drops dark ones, ramps over the shared edge width", () => {
    const below = bloomExtract(solidFloat(1, 1, 0.5, 0.5, 0.5), 0.75);
    expect(Array.from(below)).toEqual([0, 0, 0]);
    const above = bloomExtract(solidFloat(1, 1, 1, 1, 1), 0.75);
    expect(Array.from(above)).toEqual([1, 1, 1]);
    const mid = bloomExtract(solidFloat(1, 1, 0.85, 0.85, 0.85), 0.75);
    expect(mid[0]!).toBeCloseTo(0.85 * 0.5, 6);
    expect(BLOOM_BLUR_RADIUS).toBe(2);
  });

  it("BLOOM_EXTRACT_FRAG uses the same threshold ramp width as the TS constant", () => {
    const match = /smoothstep\(u_threshold, u_threshold \+ ([\d.]+), luma\)/.exec(BLOOM_EXTRACT_FRAG);
    expect(match, "bloom extract smoothstep missing").not.toBeNull();
    expect(parseFloat(match![1]!)).toBe(BLOOM_EXTRACT_EDGE_WIDTH);
    expect(BLOOM_COMBINE_FRAG).toContain("u_intensity");
  });

  it("applyBloom is identity at intensity 0 and brightens bright areas when on", () => {
    const dark = solidFloat(9, 9, 0.1, 0.1, 0.1);
    expect(applyBloom(dark, 9, 9, 0.75, 0)).toBe(dark);
    // Below-threshold content extracts to zero, so the values are unchanged.
    expect(Array.from(applyBloom(dark, 9, 9, 0.75, 0.5))).toEqual(Array.from(dark));
    const src = solidFloat(9, 9, 0, 0, 0);
    src[(4 * 9 + 4) * 3] = 1;
    src[(4 * 9 + 4) * 3 + 1] = 1;
    src[(4 * 9 + 4) * 3 + 2] = 1;
    const out = applyBloom(src, 9, 9, 0.75, 0.5);
    // Centre is unclamped: base 1 + blurred bloom * 0.5.
    expect(out[(4 * 9 + 4) * 3]!).toBeGreaterThan(1);
    // A neighbour two texels away gains bloom even though its base
    // is 0 (the radius-2 blur taps land on even offsets only, as in GLSL).
    expect(out[(4 * 9 + 6) * 3]!).toBeGreaterThan(0);
  });
});

describe("applyVignette", () => {
  it("is identity at strength 0", () => {
    const src = solidFloat(5, 5, 0.2, 0.4, 0.6);
    expect(applyVignette(src, 5, 5, 0, [0, 0, 0])).toBe(src);
  });

  it("leaves the centre alone and pulls corners towards the background, clamped", () => {
    const src = solidFloat(21, 21, 1, 1, 1);
    const out = applyVignette(src, 21, 21, 1, [0, 0, 0]);
    const centre = (10 * 21 + 10) * 3;
    expect(out[centre]!).toBeCloseTo(1, 12);
    // Corner distance for a square frame is ~0.67, inside the ramp, so
    // the corner is dimmed part-way, not all the way to background.
    const corner = 0;
    expect(out[corner]!).toBeLessThan(1);
    expect(out[corner]!).toBeGreaterThan(0.2);
    expect(out[corner]!).toBeLessThan(0.4);
    expect(out[corner]!).toBeGreaterThanOrEqual(0);
  });

  it("COMPOSITE_FRAG uses the same smoothstep edges as the TS constants", () => {
    const match = /smoothstep\(([\d.]+), ([\d.]+), d\)/.exec(COMPOSITE_FRAG);
    expect(match, "composite smoothstep missing").not.toBeNull();
    expect(parseFloat(match![1]!)).toBe(VIGNETTE_INNER);
    expect(parseFloat(match![2]!)).toBe(VIGNETTE_OUTER);
  });
});

describe("glowHalo / dotStampRadius", () => {
  it("halo is 0 when glow is 0, 1 at the centre when glow is 1, and follows the shared sigma", () => {
    expect(glowHalo(10, 1.05, 0)).toBe(0);
    expect(glowHalo(0, 1.05, 1)).toBe(1);
    const sigma = 1.05 * GLOW_SIGMA_FACTOR + GLOW_SIGMA_PAD;
    expect(glowHalo(2, 1.05, 0.5)).toBeCloseTo(Math.exp(-4 / (2 * sigma * sigma)) * 0.5, 12);
    expect(GLOW_HALO_ALPHA).toBe(0.6);
    expect(GLOW_BRIGHTEN).toBe(0.5);
  });

  it("DOTS_FRAG carries the same glow literals as the TS constants", () => {
    expect(DOTS_FRAG).toContain(`* ${GLOW_SIGMA_FACTOR}`);
    expect(DOTS_FRAG).toContain(`* ${GLOW_HALO_ALPHA}`);
    expect(DOTS_FRAG).toContain(`* ${GLOW_BRIGHTEN}`);
    expect(DOTS_FRAG).toContain(`${DOT_EDGE_AA_FLOOR_PX}`);
  });

  it("stamp radius matches the GLSL quad half-size formula", () => {
    expect(dotStampRadius(1.05, 0)).toBeCloseTo(1.05 * (1 + 0 * GLOW_SIZE_FACTOR) + GLOW_PAD, 12);
    expect(dotStampRadius(2, 0.5)).toBeCloseTo(2 * (1 + 0.5 * 0.8) + 2, 12);
    expect(GLOW_SIZE_FACTOR).toBe(0.8);
    expect(GLOW_PAD).toBe(2);
  });
});

describe("grade / GLSL formula consistency", () => {
  it("GRADE_FRAG carries the Rec.709 luma weights gradeRgb uses", () => {
    expect(GRADE_FRAG).toContain("0.2126");
    expect(GRADE_FRAG).toContain("0.7152");
    expect(GRADE_FRAG).toContain("0.0722");
    const neutral = { ...defaultRenderSettings(), brightness: 0, contrast: 1, saturation: 0 };
    const [r, g, b] = gradeRgb(0.2, 0.4, 0.6, neutral);
    expect(r).toBeCloseTo(0.2126 * 0.2 + 0.7152 * 0.4 + 0.0722 * 0.6, 12);
    expect(g).toBe(r);
    expect(b).toBe(r);
  });
});

describe("applyPostProcessing", () => {
  it("is identity at the defaults (all post strengths 0)", () => {
    const src = solidFloat(7, 7, 0.3, 0.5, 0.7);
    src[0] = 1;
    const settings = defaultRenderSettings();
    expect(applyPostProcessing(src, 7, 7, settings, [0, 0, 0])).toBe(src);
  });

  it("runs haze -> bloom -> vignette in the WebGL order", () => {
    const settings: RenderSettings = {
      ...defaultRenderSettings(),
      hazeRadius: 2,
      hazeStrength: 0.5,
      bloomThreshold: 0.75,
      bloomIntensity: 0.4,
      vignette: 0.6,
    };
    const src = solidFloat(9, 9, 0.2, 0.2, 0.2);
    src[(4 * 9 + 4) * 3] = 1;
    src[(4 * 9 + 4) * 3 + 1] = 1;
    src[(4 * 9 + 4) * 3 + 2] = 1;
    const chained = applyVignette(
      applyBloom(applyHaze(src, 9, 9, 2, 0.5), 9, 9, 0.75, 0.4),
      9,
      9,
      0.6,
      [0, 0, 0],
    );
    expect(Array.from(applyPostProcessing(src, 9, 9, settings, [0, 0, 0]))).toEqual(Array.from(chained));
  });
});

describe("paintDotsToBuffer post wiring", () => {
  const base: RenderSettings = {
    ...defaultRenderSettings(),
    spacing: 7,
    radius: 3.4,
    minRadius: 3.4,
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

  it("haze, bloom, vignette and glow each change the output when enabled", () => {
    const scene = solidScene(21, 21, 200, 100, 50);
    const plain = paintDotsToBuffer(scene, 21, 21, base);
    const hazed = paintDotsToBuffer(scene, 21, 21, { ...base, hazeRadius: 2, hazeStrength: 0.5 });
    expect(Array.from(hazed)).not.toEqual(Array.from(plain));
    const bright = solidScene(21, 21, 255, 255, 255);
    const bloomed = paintDotsToBuffer(bright, 21, 21, { ...base, bloomIntensity: 0.5 });
    // Bloom on a uniform white field adds a uniform amount, then the
    // byte conversion clamps; gaps between dots gain bloom instead.
    expect(Array.from(bloomed)).not.toEqual(Array.from(paintDotsToBuffer(bright, 21, 21, base)));
    const vignetted = paintDotsToBuffer(scene, 21, 21, { ...base, vignette: 0.8 });
    expect(Array.from(vignetted)).not.toEqual(Array.from(plain));
    const glowed = paintDotsToBuffer(scene, 21, 21, { ...base, glow: 0.6 });
    expect(Array.from(glowed)).not.toEqual(Array.from(plain));
  });
});
