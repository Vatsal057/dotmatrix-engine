# Stage 2 — Dot-matrix rendering pipeline (2026-12-06)

Pipeline only. No composition, tree, swing, water, lighting,
foreground, or season changes (Stage 1 composition is untouched;
the default renders are byte-identical to the Stage 1 output).
The starting point is `docs/stage1-composition.md` and the defect
list in `docs/visual-baseline.md` (items 2 and 9).

## Pipeline as implemented

Both paths run the same seven stages in the same order.
`paintDotsToBuffer` (CPU) does stages 2-7 in one function;
`WebGLRenderer` does them as GPU passes. Stage 1 is the scene
painter, unchanged here.

1. **RGBA scene buffer** — `LakesideScene.paint`, 400x497, unchanged.
2. **Colour grading** — `gradeRgb` (CPU) / `GRADE_FRAG` (GPU):
   brightness, contrast about 0.5, saturation towards Rec.709
   luma, clamp. Unchanged; the formulas already matched.
3. **Bayer ordered dithering** — modifies colour values *before*
   quantization; it does not generate the dot pattern.
   `applyDither` (CPU) / `DITHER_PALETTE_FRAG` (GPU). Anchored on
   the dot's grid cell (col, row), configurable size 2/4/8,
   stable across frames (fixed grid, deterministic). The GPU pass
   now computes the cell from the dot pitch (`u_spacing`) with the
   vertical flip of the uploaded texture accounted for, so the GPU
   dither phase matches the CPU's; previously it dithered per
   pixel, which sampled to a different phase at dot centres.
4. **Palette quantization** — nearest colour, `quantizeRgb` /
   `quantizeNearest`. Only when `paletteQuantize` *and*
   `paletteMode` are both on. Seasonal palette support in
   `Palette.ts` (`blendPalettes`, `blendSeasonalPalettes`) is
   unchanged and still tested; the scene materials' seasonal
   palettes are separate from this quantization palette.
5. **Dot-mask generation** — independent of colour quantization.
   `generateDotGrid` (fixed grid, centres at spacing/2 + k*spacing)
   and `dotCoverage` (smoothstep falloff). The mask depends only
   on distance, radius, and softEdge — never on the dot's colour.
6. **Dot coverage / compositing** — each dot stamps its graded,
   dithered, quantized colour over the background with
   `alpha = coverage * dotOpacity`, sequentially. The glow halo
   (stage 6b, per-dot, not a screen post effect) uses the shared
   `glowHalo` formula from `Post.ts` in the CPU path and the same
   literals in `DOTS_FRAG`.
7. **Final post-processing** — `Post.ts` (CPU) / haze, bloom,
   composite passes (GPU), in WebGL order: haze -> bloom ->
   vignette. All four formerly WebGL-only effects (haze, bloom,
   glow, vignette) now have CPU equivalents with shared formulas
   and parameters; see "CPU vs WebGL" below.

### Luminance mapping removed

Both paths previously mapped luminance onto radius
(`minRadius..radius`) and opacity (`alphaFloor..1`). That mapping
is removed from `DotMask.ts`, `DOTS_VERT`, and `DOTS_FRAG`.
Radius is `settings.radius` and opacity is `settings.dotOpacity`
for every dot; luminance changes only the dot's colour.
`minRadius` and `alphaFloor` remain in `RenderSettings` as
deprecated, ignored legacy fields so saved settings objects still
type-check; the Tune panel already sets `minRadius` equal to
`radius`, and nothing in the UI exposes `alphaFloor`. Tests assert
the legacy fields do not change output.

### WebGL blending fix (found during Stage 2)

The dots pass previously ran with blending disabled while each
quad wrote `mix(background, colour, alpha)`. Quad bounds
(half-size radius + 2) overlap neighbouring centres at spacing
3.0, so later quads overwrote earlier dots wherever they
overlapped. A simulation of the old shader semantics on a 21x21
solid-white grid gives 4/441 bright pixels (only the last dots
survive) against 196/441 with blending. `WebGLRenderer` now
enables `SRC_ALPHA / ONE_MINUS_SRC_ALPHA` blending for the dots
draw only, and `DOTS_FRAG` outputs `vec4(rgb, alpha)`; dots
composite over the cleared background and over each other,
matching the CPU rasterizer. This was never browser-verified
before (see "Verification" below); the fix is from code reading
plus the simulation, not from a browser screenshot.

## Chosen defaults, with visual evidence

Defaults are unchanged from Stage 1. They were re-derived from
renders at 720px display width (400px renders upscaled with
nearest-neighbour, as `CanvasFallback` displays them) against
`docs/validation/stage1-reference-contact.png`. Calibration
variants live in `docs/validation/stage2-calibration/` (summer
stills; mean abs difference vs default is over the 400x497 PNG).

| Setting | Default | Evidence |
|---|---|---|
| Spacing | 3.0 | 133 columns; 5.41px pitch at 720px vs 5.32px reference FFT. Unchanged. |
| Radius | 1.05 (70% of pitch) | Radius 0.95, 1.05 and 1.20 render **byte-identical**: at this sampling, pixel-centre distances from dot centres are 0.707 / 1.581 / 2.121px, and no sampled distance falls inside the smoothstep band for any radius in 0.95-1.20, so coverage is identical. 1.05 sits mid-band and matches the reference ~60-70% diameter/pitch. |
| Soft edge | 0.25 | 0.15 is byte-identical to 0.25 for the same sampling reason. 0.40 differs in 88,046/198,800 pixels (centre pixels dim to 0.976 coverage) and reads softer. 0.25 kept. |
| Dither strength / size | 0 / 8 | Strength 0.12: MAD 3.36/255, distinct colours 9,060 -> 13,957, barely visible at display size. Strength 0.30: MAD 8.34, visible speckle in sky/canopy. With quantization off there is no banding to break, so the default stays 0; dithering is wired and demonstrably changes output when enabled (test + flags). |
| Palette quantize / mode | off / off | Quantization to the 6-colour default palette: 6 distinct colours, MAD 9.90, flat posterized water/trunk/sky. Reference colours are rich, not flat. Off by default; both flags must be on for it to run. |
| Haze radius / strength | 0 / 0 | Radius 2, strength 0.35: MAD 17.14, background-exact pixels 55.7% -> 0% — the blur fills the dark gaps. Off by default. |
| Bloom intensity (threshold 0.75) | 0 | 0.35: MAD 2.16, mild brightening, gaps partly filled (55.7% -> 41.7% background-exact). Off by default. |
| Glow | 0 | 0.5: MAD 55.48, dot structure destroyed (smooth painting, no dots). Off by default; control kept for styling. |
| Vignette | 0 | 0.6: MAD 1.63, gentle corner darkening, dots preserved. Off by default. |

Dot read at display size: small, consistent circles with dark
gaps in all four seasons; no coarse LED look. Background-exact
pixels are 55.7% of the summer frame (4 of 9 pixels per 3x3
cell are dot pixels at full coverage, the rest are gaps), which
matches the reference structure (pitch 5.32px, diameter ~60-70%
of pitch). The remaining visual gaps (pale canopy, flat water,
dashed swing ropes) are scene/lighting stages, not pipeline.

## CPU vs WebGL consistency

Shared formulas, enforced by tests that parse the GLSL strings
back against the TypeScript constants (`tests/rendering/post.test.ts`):

- Grade: same brightness/contrast/saturation/luma weights
  (0.2126/0.7152/0.0722) in `gradeRgb` and `GRADE_FRAG`.
- Dither: same Bayer tables (generated from `bayerMatrix` into
  `DITHER_GLSL`), same `(threshold - 0.5) * strength` offset,
  same grid-cell anchoring (see above).
- Quantize: same Euclidean nearest colour, ties to lowest index
  (`quantizeRgb` / `quantizeNearest`, strict `<`).
- Dot coverage: same smoothstep shape. **Divergence:** the GPU
  adds a 0.75 output-pixel floor to the edge half-width
  (`DOT_EDGE_AA_FLOOR_PX`, in `DOTS_FRAG`); the CPU
  `dotCoverage` has no floor. At default radius/softEdge the GPU
  edge transition is ~1px wider at output resolution. Visible
  only, and only in the WebGL path.
- Glow: same sigma (`1.6 * radius + 1.0`), halo alpha factor
  (0.6), brightening (0.5), quad half-size (`radius * (1 + glow *
  0.8) + 2.0`) in `Post.ts` and `DOTS_VERT`/`DOTS_FRAG`.
- Haze/bloom/vignette: same 9-tap blur weights, bloom blur
  radius 2, extract ramp width 0.2, vignette edges 0.35/0.85 in
  `Post.ts` and the shaders; same stage order.
- Sampling: the dots pass samples the graded texture exactly at
  texel centres (centres at half-pixel coordinates, texture
  flipped on upload), so LINEAR filtering returns the texel
  value, matching the CPU nearest-pixel sample.

Remaining divergences, all documented in `Post.ts` and none
exercised at the defaults (all post strengths 0, glow 0):

- GPU intermediate targets are RGBA8, so each pass clamps and
  quantizes to 8 bits; the CPU keeps float precision through
  post-processing until byte conversion. Identical when values
  stay in [0, 1], which holds at the defaults.
- CPU post runs at scene resolution (400x497); GPU post runs at
  output resolution. Blur radii are in each pass's pixels, so
  they coincide only at dpr 1 with the canvas at scene size.
- Dot edge AA floor (above).
- `CanvasFallback` upscales the scene-resolution dot buffer with
  smoothing off; the GPU rasterizes dots at output resolution.
  At dpr 1 / scene-size canvas the results coincide up to the
  divergences above; at higher dpr the GPU dots are smoother.

## What changed, per file

- `src/rendering/Post.ts` (new) — shared pure post-processing:
  `glowHalo`, `dotStampRadius`, `separableBlur` (9-tap,
  clamp-to-edge, linear interpolation matching LINEAR
  filtering), `applyHaze`, `bloomExtract`, `applyBloom`,
  `applyVignette`, `applyPostProcessing`, `floatRgbToRgbaBytes`,
  and the shared constants. No DOM, no WebGL.
- `src/rendering/DotMask.ts` — `paintDotsToBuffer` now stamps
  into a float RGB buffer with fixed radius/opacity and the
  shared glow halo, then runs `applyPostProcessing` before byte
  conversion. Grade/dither/quantize order unchanged
  (grade -> dither -> quantize). `minRadius`/`alphaFloor` no
  longer read.
- `src/rendering/shaders/dots.frag.ts` — fixed radius/opacity
  in `DOTS_VERT`; `DOTS_FRAG` outputs `vec4(rgb, alpha)` for
  blending (no `u_background`); glow constants unchanged.
- `src/rendering/shaders/ditherPalette.frag.ts` — new
  `u_spacing` uniform; dither cell computed from dot-cell
  coordinates with the texture flip accounted for.
- `src/rendering/WebGLRenderer.ts` — sets `u_spacing`; drops
  `u_minRadius`/`u_alphaFloor`/`u_background` (dots program);
  enables blending around the dots draw only.
- `src/rendering/index.ts` — exports `Post.ts`.
- `src/engine/types.ts` — `minRadius`/`alphaFloor` marked
  deprecated/ignored; `radius`/`dotOpacity` documented as fixed.
- `scripts/render-frames.mjs` — backwards compatible; new
  calibration flags: `--dither-strength`, `--dither-size`,
  `--palette-quantize`, `--palette-mode`, `--soft-edge`,
  `--haze-strength`, `--bloom-intensity`, plus `--haze-radius`,
  `--glow`, `--vignette` (same pattern). PNG encoder and loader
  hook untouched. No new controls were added to the app UI.
- Tests — `tests/rendering/rendering.test.ts`: legacy-field,
  fixed-radius/opacity, gap, Bayer-before-quantization, grid
  stability, and shader-string tests added/updated (behaviour
  change is asserted, coverage kept). `tests/rendering/post.test.ts`
  (new): blur/haze/bloom/vignette/glow helpers, GLSL constant
  parse-back checks, post order, and paint-level post wiring.
- `renders/` — regenerated at 400x497 with final defaults
  (byte-identical to Stage 1, as expected: defaults unchanged
  and the refactor is behaviour-preserving at the defaults).
- `docs/validation/stage2-contact.png` + `docs/validation/stage2-frames/`
  — 8 auto-cycle frames (t=0, 3, 6, 9, 12, 15, 18, 20.5), 4x2
  grid, 360px wide each (LANCZOS thumbnails for overview only;
  dot measurement was done at 720px nearest-neighbour).
- `docs/validation/stage2-calibration/` — summer calibration
  variants (radius, soft edge, dither, quantize, haze, bloom,
  glow, vignette).

`src/engine/config.ts` defaults are unchanged (see evidence
table). `docs/IMPLEMENTATION_PLAN.md` still describes the old
luminance mapping; it is the historical plan record and was
left untouched — this note supersedes it for the pipeline.

## Verification

- `npm test`: 5 files, 147 tests passed (117 pre-existing +
  30 new/updated). `npm run build`: `tsc --noEmit` + Vite build
  succeeds.
- Render script re-run at the end; `renders/` holds final
  Stage 2 output. All four stills and the Stage 2 contact sheet
  were read as images.
- Browser verification: **not done — unavailable here.** The
  only Chromium on this VM (`/opt/meta-chromium/chrome`,
  158.0.8127.123) refuses CLI startup ("Hatch WebGL domain
  policy is required for browser startup"); no Playwright,
  Puppeteer, Firefox, or other browser is installed. WebGL
  shader compilation in a real browser is unverified, and no
  WebGL-vs-Canvas screenshot comparison exists. Evidence is the
  CPU path + static shader inspection + build + the overwrite
  simulation above. Do not claim WebGL verification until a
  browser run happens.

## Remaining gaps for later stages (not Stage 2)

- WebGL in a real browser is unverified (above): shader
  compilation, the blending fix, dither anchoring, and
  CPU/WebGL visual parity all need a browser run with
  screenshots at a known dpr.
- Dot edge AA floor divergence (0.75px, GPU only) is
  unmeasured visually; check it in the browser run.
- No control was added for gap colour: gaps stay pure
  background `#101418`. Whether gaps should carry a darkened
  scene colour is a later visual decision, not a pipeline fix.
- Seasonal quantization palettes exist in `Palette.ts` but no
  UI/stage wires a per-season quantization palette; quantization
  stays off by default, so this is dormant.
- Canopy/water/lighting/foreground/season work is untouched, as
  scoped; the pipeline now preserves whatever colours those
  stages produce, with no luminance-based size/opacity
  distortion.
