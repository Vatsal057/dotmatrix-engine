# Stage 5+6+7 — Water/reflections, lighting/atmosphere, foreground (2026-12-06)

Stages 5, 6 and 7 only, on top of completed Stages 1-4 (400x497
buffer, fixed dot pipeline, cluster canopy + wide trunk + visible
swing). Composition, the dot pipeline, tree structure, swing
geometry and seasonal weights are untouched. The starting point is
`docs/visual-baseline.md` (defects 5, 6, 7) and the Stage 3+4
notes. Reference evidence is pictures only, from
`docs/reference-frames/` and
`docs/validation/stage1-reference-contact.png` (active area
720x892). No creator code was read or reconstructed, and nothing
under `~/workspace/particles` was touched. No push, no repo or
visibility change; work is local only.

## Stage 5 — Water and reflections

The lake block in `LakesideScene.paint()` was rewritten as three
separate calculations, each independently tunable
(`src/scene/materials/Water.ts`):

1. **Reflection** — `reflectionSourceY()` mirrors the actual
   painted rows above the waterline. The mirror compresses with
   depth: compression 0.55 just below the waterline (rows mirror
   the treeline / near-shore environment) rising to 1.0 at the
   near edge (deeper rows mirror higher rows). `sampleReflectedColour()`
   takes a weighted 3-row vertical sample (0.5/0.3/0.2) of the
   already-painted buffer, so reflected shapes stay recognisable
   instead of smearing. `reflectionStrength()` falls from 0.62 at
   the far shore to 0.38 at the near edge, modulated by the ripple
   surface, and the reflection is tinted 22% towards the water
   base colour so reflected sky stays water-coloured instead of
   washing the lake white. Horizontal distortion comes from the
   ripple fields (below): amplitude `(2 + 9*depth^1.5)` px times
   the water-activity factor, so shapes hold near the waterline
   and break up progressively deeper down.
2. **Ripple surface** — `makeWaterRippleFields()` caches two
   noise scales in `prepare()`: a long swell (64x8px cells,
   horizontally elongated) and a fine grain (20x4px cells, still
   elongated). `waterRippleSamples()` samples both with
   time-varying offsets drifting in opposite directions, so the
   surface moves with no per-frame rebuild. `rippleSurfaceFromSamples()`
   drives both the reflectivity modulation and the grain
   brightening (+/-0.05), which breaks the mirror without erasing
   it near the shore. The old 3 broad sine waves
   (`rippleGrain`, kept exported for compatibility) are no longer
   the texture.
3. **Glitter** — `glitterStrength()` is a separate layer: a sun
   path centred at `SUN_PATH_CENTRE_FRACTION = 0.32` of the frame
   width (measured: the bright glitter patch in the reference
   water band centroids at x = 0.30-0.32, most bright pixels in
   x = 0.20-0.40 — centre-left, not the old far-left 0.06), with
   a path sigma widening from 5% to 16% of the width with depth.
   The twinkle phase is quantised to 3x2px cells (deterministic
   `hash2`), so a twinkling patch is wide enough for the 3px dot
   grid to sample it: glitter is visible in the dot renders, not
   only in the scene buffer. `sunPathGlow()` adds a separate broad
   warm band under the path. Glitter is scaled down in winter
   (`1 - 0.55*winterWeight`), matching the sparse winter sparkles
   in the reference. The simulation sparkle path
   (`SUN_GLITTER_X`) was moved 0.36 -> 0.32 to the same measured
   centre.

Far/near transition: `waterHazeAmount()` mixes the far water
towards the horizon sky (0.30 at the waterline, 0 at depth
0.22), so far water is hazier and more reflective of
sky/treeline while near water keeps its deep colour and surface
texture. Water palettes were deepened (summer top
(0.48,0.62,0.66) -> (0.34,0.56,0.60), deep (0.20,0.36,0.40) ->
(0.10,0.34,0.42); autumn and winter deepened likewise) so the
lake reads turquoise/teal instead of flat grey-blue. The
simulation overlays (ripples, fish, splash, sparkles) in
`paintParticles()` are untouched and still paint on top.

## Stage 6 — Lighting and atmosphere

New module `src/scene/lighting.ts`. The sun is off-frame
upper-left; both fields are cached ray-march approximations
computed once in `prepare()` over the crown+curtain densities,
marching up-left in 18px vertical / 4px horizontal steps, 26
steps (~470px reach, so the fields stay gap-driven down to the
grass bank, not only near the canopy). A separable soften pass
(5-tap horizontal, 3-tap vertical) gives soft edges.

- **Shafts** — `computeShaftField()`: `exp(-5.5 * meanDensity)`
  along the ray, 0 inside dense foliage. High only where gaps
  exist above the pixel: in the air below the canopy, continuing
  into the water (sampled at the reflection's distorted column)
  and onto the grass (dapple light). In `paint()`, shaft light
  is gated by foliage presence in the air, fades with distance
  travelled down through the air, shimmers gently with time
  (0.88 + 0.12*sin), and is scaled down in winter
  (`1 - 0.5*winterWeight`). The broad glow field is kept but its
  paint weight was cut 0.45 -> 0.20, so it no longer washes the
  scene.
- **Dapple / shadow** — `computeShadowField()` projects foliage
  density down-right onto the grass: `0.12 + 1.35*meanDensity`,
  replacing the single smooth shadow blob. In `paint()`, grass
  shade is the projected shadow with dapple holes opened by
  shaft light, and foliage light gains `0.22 * shaft` on top of
  the existing `clusterSun` exposure, so sunlit/shaded foliage
  contrast is local to gaps. Grass dapple patches move towards
  a palette-lifted sunlit grass colour (`sunlitGrassColour()`,
  mirroring the foliage sunlit boost).
- **Atmosphere** — a distant-shore haze band darkens/hazes the
  air below the canopy lower edge towards the waterline (mix
  0.55 towards a treeline-tinted horizon colour; dense foliage
  painted after it still covers it), giving shafts a backdrop
  to read against and softening the treeline/waterline boundary
  together with the existing shore haze and the far-water haze.

Two field bugs were found and fixed during measurement, both
documented in the code: gating the shaft on the *maximum*
density along the ray made shafts and shadows rise together
(the gate now uses the mean, and was then removed entirely —
a ray through a gap means unobstructed sun, so the shaft is
highest when mean density is lowest); and rays leaving the
frame sideways now clamp to the edge column instead of reading
open sky, which washed the left air out uniformly.

## Stage 7 — Foreground

- **Bank contours** — `bankTopY()` gains noise-based sine
  undulation on top of the Stage 1 slope (extra terms at
  4.7pi/9.1pi/17pi, total extra amplitude 0.022). The shoreline
  now varies ~30px across the frame (321-351px at 400x497)
  while the mean stays ~0.18 (68% height) and neighbouring
  columns still differ by well under 0.01.
- **Grass texture** — `MeadowFields` gains `blade` (3x18px
  directional detail) and `litter` (11px clustering) fields.
  The grass paint combines coarse/fine/streak/blade fields,
  the Stage 6 dapple/shadow fields, and a widened blade
  brightness factor. Leaf litter is now clustered where the
  litter and fine fields agree (was uniform fine-field speckle)
  and stronger (0.85).
- **Selective snow** — `grassShadeModulated()` scales the
  effective snow by `snowAccumulation()` (open patches and
  hollows gather snow, dense shadow gathers less), so winter
  grass is shaded, textured snow instead of a uniform white
  wash. The first tuning (shadow penalty 0.6) left a dark
  stain under the tree; the shipped values (base 0.62, open
  +0.30, hollow -0.20, shadow -0.40) keep the variation while
  softening the stain.
- **Snow on branches** — `woodSnowAmount()` lightens wood
  pixels selectively in winter: upper edges of branches and
  sparse noise-gated patches, trunks at a lower rate. The swing
  plank snow from Stage 4 is unchanged.

## Measured numbers (Python/PIL on the dot-rendered PNGs)

Dot pixels are pixels not equal to the background `#101418`.
"Before" is the Stage 3+4 output; "after" is the final
`renders/` output. Reference values are measured on the active
720x892 crops with all pixels (their dot pitch is finer, so
absolute grass-contrast values are not directly comparable).

| Metric | Before | After | Reference |
|---|---|---|---|
| Reflection, detrended corr. near shore (rows +6/+9/+12px below waterline, mirrored rows) | 0.37 / 0.28 / 0.32 | **0.52 / 0.42 / 0.30** | 0.56 / 0.67 / 0.70 |
| Reflection, detrended corr. deeper rows (+15..+24px) | 0.36 / 0.32 / 0.31 / 0.32 (flat: the old 3-row smear was self-similar) | 0.08 / -0.03 / -0.01 / -0.04 (breaks up with depth, by design) | 0.53 / 0.65 / 0.19 / 0.59 |
| Glitter bright dots (lum>200), sun path x 0.18-0.46 vs outside, summer | 4 vs 692 (path was at x 0.06) | **708 (14.5%) vs 252 (2.7%)** | 2356 vs 540 (t=1s) |
| Glitter twinkle (dot pixels changing >40 lum between t=0 and t=0.5), path vs outside, summer | — (not measured; path was misplaced) | **21.5% vs 3.4% (6.3x)** | — |
| Grass-region luminance std (dot pixels), summer / autumn / spring / winter | 12.6 / 12.4 / 14.5 / 7.0 | **22.3 / 21.9 / 24.9 / 14.7** | ~61 all-pixel (incl. dot gaps) |
| Winter grass near-white fraction (all channels >=230, grass band) | 0.443 | **0.103** | — (snow ground is white with blue-grey shading, not a flat wash) |
| Shaft presence, scene buffer: shaft-field vs luminance correlation, air band / grass (summer) | — (no shaft field) | **r = 0.59 / r = 0.90**; shadow vs grass luminance r = -0.92; shaft vs shadow field r = -0.98 | — |
| Water mean colour, summer (dot pixels) | (119, 152, 151) | (120, 163, 159) | — |

Glitter note: bright-dot counts alone are confounded by bright
reflections once the reflection system works, so the twinkle
change between two times is the primary glitter evidence; both
are reported above. Render time stayed under budget: 12 frames
in ~12s offline (~1s/frame including the ray-march fields).

## Files changed

- `src/scene/materials/Water.ts` — reflection / ripple-field /
  glitter separation, measured sun-path centre, deepened water
  palettes. `rippleGrain` kept for compatibility.
- `src/scene/lighting.ts` (new) — `rayDensity`,
  `computeShaftField`, `computeShadowField`, soften pass.
- `src/scene/LakesideScene.ts` — cached ripple/shaft/shadow
  fields in `prepare()`; rewritten lake block; reduced glow;
  distant-shore haze; shaft light in air/water; foliage dapple;
  projected-shadow grass with sunlit boost, blade detail,
  clustered litter, selective snow; snow on wood (sky + grass
  trunk). No allocation in the paint hot loop beyond the
  existing structure; time-varying parts are the shimmer and
  ripple sampling offsets only.
- `src/scene/geometry/Meadow.ts` — irregular `bankTopY`;
  `blade` + `litter` fields.
- `src/scene/materials/Grass.ts` — `sunlitGrassColour`,
  `snowAccumulation`, `grassShadeModulated`.
- `src/scene/materials/Bark.ts` — `woodSnowAmount`.
- `src/scene/index.ts` — exports for the new helpers.
- `src/simulation/index.ts` — `SUN_GLITTER_X` 0.36 -> 0.32.
- `tests/unit/stage567.test.ts` (new, 19 tests) — reflection /
  ripple / glitter / shaft / shadow / bank / snow / wood-snow
  behaviour, plus scene-level twinkle determinism and winter
  snow texture. No taste is frozen: tests assert ranges,
  monotonicity, determinism and field relationships, not exact
  colours.
- `renders/` — regenerated final stills (400x497).
- `docs/validation/stage567-frames/` — 8 auto-cycle frames
  (t = 0, 3, 6, 9, 12, 15, 18, 20.5);
  `docs/validation/stage567-contact.png` is the 4x2 contact
  sheet, read as an image.

## Verification

- `npm test`: **6 files, 175 tests passed** (156 before + 19
  new). `npm run build`: `tsc --noEmit` + Vite build succeeds.
- Render script re-run at the end; `renders/` holds final
  output. All four stills read as images at buffer size and at
  720px-wide upscale; the contact sheet was read. The swing
  reads in all 8 contact-sheet frames, including winter.
  WebGL in a real browser remains unverified (Stage 2
  limitation, unchanged here); the new fields are scene-side
  only and feed the same dot pipeline, so no shader change was
  needed.

## Remaining gaps

- Shafts are measurable and gap-driven (r = 0.59 in the air
  band) but read as soft beams at dot scale, not the crisp
  diagonal shafts of the reference; pushing them harder washed
  the air out. A later pass could sharpen the shaft field
  (less soften blur, stronger exponent) once the canopy has
  more gap contrast.
- Deep-water reflections break up to near-zero correlation:
  intended by the depth-growing distortion, but the reference
  keeps structure deeper because its hanging strands and wide
  treeline give the mirror more to reflect at every height;
  our curtain above the waterline is sparse (Stage 3).
- The canopy itself still reads flatter/olive at dot scale
  than the reference's vivid lime (Stage 3+4 note, unchanged
  here); dapple helps at gap edges only.
- Winter snow coverage is a tuned compromise: the darkest
  shadow patch still shows through faintly as a soft grey
  stain under the tree.
- No push was made and no repo/visibility change; the working
  tree also still holds the uncommitted Stages 1-4 work, so
  nothing was committed here to avoid mixing stages.
