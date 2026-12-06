# Stage 1 — Composition and resolution (2026-12-06)

Composition and resolution only. No tree-structure rebuild, no
dot-pipeline rework, no water/lighting/foreground/season rework.
The starting point is `docs/visual-baseline.md` (measured defect
list). Reference measurements were validated against the extracted
reference frames (`docs/reference-frames/`, active crop 720x892)
before choosing values; the one place the stated targets were not
followed blindly is the trunk (see below).

## Chosen values

| Setting | Old | New |
|---|---|---|
| Scene buffer (`DEFAULT_SCENE_WIDTH` x `DEFAULT_SCENE_HEIGHT`) | 288x332 (aspect 0.867) | 400x497 (aspect 0.805) |
| Dot spacing (default) | 7 | 3.0 |
| Dot radius / minRadius (default) | 3.4 / 3.4 | 1.05 / 1.05 |
| Dot columns at buffer width | 41 | 133 (rows 166) |
| Dot pitch at 720px display width | 17.5px | 5.41px (reference FFT: 5.32px, ~135 columns) |
| Dot diameter / pitch | ~97% (dots touching) | 70% (2.1px / 3.0px; reference ~60-70%) |
| `WATER_Y` (far shore) | 0.1 (60% down) | -0.02 (48% down) |
| Bank top centre (`bankTopY`) | 0.30 (80% down) | 0.18 (68% down), same sine variation amplitudes |
| Canopy centre / radii (`cy`, `ry`) | -0.38 / 0.38 (lower edge 50% down) | -0.50 / 0.36 (lower edge 36% down) |
| Trunk centreline / widths | 0.345a-0.405a, widths 0.052/0.03 of height | 0.41a-0.45a, widths 0.16/0.09 of height |
| Swing rope length | 0.34h | 0.43h (attachment unchanged, branch A at 45%) |
| Fish water level (`FISH_WATER_Y`) | 0.72 | 0.58 (mid-lake in the new 48%-68% band) |
| Sparkle vertical range | 0.60-0.95 of height | 0.48-0.68 of height (on the water) |

The 400x497 starting point from the task was kept: render time
stayed well under the ~2s/frame budget (see below), so no downsize
to 384x477 was needed. The buffer is a real re-render at the new
size, not an upscale of the old 288x332 output.

### Trunk: targets validated, not hardcoded blindly

The task text said trunk left edge ~90% and centreline ~90%.
Measuring the reference frames directly (dark-run scan in the
water band, all four reference frames) gives a left edge of
0.85-0.86 at the water band, ~0.83 at the bank flare, and ~0.88
in the upper trunk, with the trunk bleeding off the right edge
of the frame. A left edge at 0.90 with a wide trunk would push
the centreline off-frame and leave less visible trunk than the
reference. The chosen geometry targets centreline ~0.93-0.94
with a left edge of ~0.85-0.89 (see measured table), which is
within ~3 points of the stated 0.90 target and matches the
reference's own measured range.

## Measured positions: old vs new renders

Measured with Python/PIL on the dot-rendered PNGs, using only
dot pixels (pixels exactly equal to the background colour
`#101418` excluded, so the sampling grid cannot alias onto the
dark gaps between dots). Band means are over dot pixels in
x = 15%-70% of width; trunk columns are dot-pixel means in the
grass band; the seat is the spike in dark dot pixels per row.
Summer stills in both cases; geometry values are exact by
construction and are listed for cross-check.

| Feature | Reference target | Old render (288x332) | New render (400x497) |
|---|---|---|---|
| Waterline (far shore) | 0.48 | ~0.60 (geometry 0.60) | ~0.49 (geometry 0.48) |
| Bank top (centre) | 0.68 | ~0.79 (geometry 0.80) | ~0.67 (geometry 0.68, variation 0.65-0.71 across x) |
| Trunk left edge | ~0.90 (measured ref 0.85-0.88) | ~0.86, narrow pole (~0.06 of width, centre ~0.89) | ~0.85 grass band / ~0.89 water band (mirror), wide mass to frame edge, centre ~0.94 |
| Canopy lower edge | ~0.36 | ~0.50 (geometry) | ~0.34-0.36 (geometry 0.36; visible edge varies with the texture gate) |
| Swing seat height | 0.62 | 0.54 by geometry, illegible L-shaped mark | 0.625 measured (dark-dot spike at rows 310-311/497, x 208-252) |
| Dot columns | ~135 | 41 | 133 |

All measured fractions are within ~3 percentage points of the
reference targets (trunk judged against the reference's measured
range, as above). The lake band keeps its old 20-point height
(48%-68%, was 60%-80%), only shifted up.

## Render time per frame

Offline render script, this VM, Node 24:

- Old size: `node scripts/render-frames.mjs` 4 frames in 1.66s
  (~0.41s/frame including startup).
- New size: 4 frames in 1.86-2.01s (~0.4-0.5s/frame including
  startup); a 12-frame run (4 stills + 8 `--times` frames) took
  4.35s (~0.36s/frame). Well under the ~2s/frame budget, so the
  400x497 buffer was kept with no trade-off.

## What changed, per file

- `scripts/render-frames.mjs` — backwards compatible: default
  still writes the 4 held-season stills. Added `--times
  "t1,t2,..."` (auto-cycle frames, seasonMode 0, named
  `frame-t<T>.png`) and `--spacing` / `--radius` overrides
  applied to every frame written. `--width` / `--height` now
  default to `DEFAULT_SCENE_WIDTH` / `DEFAULT_SCENE_HEIGHT`
  from config instead of hardcoded 288/332. PNG encoder and
  loader hook untouched.
- `src/engine/config.ts` — `DEFAULT_SCENE_WIDTH/HEIGHT`
  288x332 -> 400x497; default spacing 7 -> 3.0, radius and
  minRadius 3.4 -> 1.05.
- `src/scene/geometry/Meadow.ts` — `WATER_Y` 0.1 -> -0.02;
  `bankTopY` centre 0.30 -> 0.18, same variation amplitudes.
- `src/scene/geometry/Tree.ts` — trunk centreline moved right
  (0.385a/0.405a/0.365a/0.345a -> 0.44a/0.45a/0.43a/0.41a) and
  widths 0.052/0.03 -> 0.16/0.09 of height; canopy
  `cy`/`ry` -0.38/0.38 -> -0.50/0.36 (position/scale only,
  no structure change).
- `src/scene/LakesideScene.ts` — rope length 0.34h -> 0.43h;
  header comment updated. Swing drawing moved out of the
  sky-only branch so it paints over every band: this was
  required by the composition change itself, because the seat
  at 62% now hangs over the lake (below the new 48%
  waterline), where the old sky-only swing code never drew it
  — before this fix the seat was invisible in the new renders.
  No swing geometry, water, or lighting code was changed.
- `src/simulation/Fish.ts` — `FISH_WATER_Y` 0.72 -> 0.58 so
  the fish still leaps from mid-lake. `src/simulation/Sparkles.ts`
  — sparkle vertical range 0.60-0.95 -> 0.48-0.68 so
  sparkles stay on the water. Both are waterline followers,
  not simulation rework; leaves/butterfly untouched.
- `src/app/App.tsx` — stage aspect ratio now derives from
  `DEFAULT_SCENE_WIDTH/HEIGHT` instead of hardcoded 288/332.
- Tests — `tests/unit/scene.test.ts`: waterline/bank/canopy
  expectations updated to the new values; water-band tests
  now derive positions from `waterlineY()`/`bankTopY()`
  instead of hardcoded 0.1/0.3; canopy-centre test uses
  `geom.canopy.cy`. `tests/unit/engine.test.ts`: default
  sizes now come from config constants. `tests/unit/simulation.test.ts`:
  fish-height bound now uses `FISH_WATER_Y`. Rendering tests
  untouched (their 7px/3.4px values are explicit fixtures,
  not defaults).
- `README.md` / `docs/IMPLEMENTATION_PLAN.md` — size
  references updated to 400x497; the plan's Phase 8 figures
  are left as the historical record of that verification run.
- `renders/` — regenerated at 400x497 (spring, summer,
  autumn, winter). `renders/baseline/` untouched.

## Validation artefacts

- `renders/spring.png`, `renders/summer.png`,
  `renders/autumn.png`, `renders/winter.png` — final Stage 1
  output at 400x497 (CPU dot path, held seasons at t=0).
- `docs/validation/stage1-contact.png` — 8 auto-cycle frames
  (t=0, 3, 6, 9, 12, 15, 18, 20.5), each 360px wide, 4x2 grid,
  rendered with the extended script.
- `docs/validation/stage1-reference-contact.png` — same 8
  times from the source video (720x1280, 21.127s), cropped to
  the 720x892 active area with ffmpeg and resized to 360px
  wide, same grid, for side-by-side eyeballing. Individual
  crops are in `docs/validation/ref/`; the 8 rendered frames
  are in `docs/validation/frames/` (plus the 4 held stills
  the script also writes there). The reference extraction was
  verified against the existing `ref-t9.png` (mean abs
  difference 3.1/255). Note the reference crops include the
  video's own bottom status strip (y 868-891), as in the
  extracted reference frames.

## Verification

- `npm test`: 4 files, 117 tests passed (48 rendering,
  28 simulation, 33 scene, 8 engine).
- `npm run build`: `tsc --noEmit` + Vite build succeeds.
- All four new stills read as images and measured (table
  above); contact sheets read and eyeballed against the
  reference contact sheet: band positions, trunk mass and
  swing seat height now line up; the remaining visual gaps
  are the later stages' work (below).

## Remaining gaps for later stages (not Stage 1)

- Canopy density/structure: the canopy still reads sparse
  with large sky gaps and no real hanging curtain; only its
  position/scale moved here (Stage 3).
- Swing legibility: ropes are 1.8px in the scene buffer and
  sample to dashed dots at spacing 3.0; the seat reads but
  is thin, and the snow-covered winter seat is low-contrast
  (Stage 4 dot pipeline / swing rebuild).
- Water: flat grey-turquoise band, weak mirror/glitter; the
  trunk over the water band is only the mirror reflection,
  not a directly painted trunk (Stage 5 water).
- Lighting: broad uniform glow, faint/no shafts or dappled
  shadow (Stage 6 lighting).
- Foreground: uniform grass, gentle bank only (Stage 7).
- Winter: pale wash risk noted in the baseline is unchanged
  (Stage 8/season check against the winter reference).
- WebGL dot density at large canvas sizes was not
  re-verified in a browser (no browser available here); the
  offline CPU path is the verified evidence, as before.
