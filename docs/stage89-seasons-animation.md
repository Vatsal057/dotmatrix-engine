# Stage 8+9 — Seasonal rendering and animation refinement (2026-12-06)

Stages 8 and 9 only, on top of completed Stages 1-7 (400x497
buffer, fixed dot pipeline, cluster canopy + wide trunk + visible
swing, water/lighting/foreground). Composition, the dot pipeline,
tree structure, swing geometry and water/lighting/foreground
structure are untouched. Reference evidence is pictures only,
from `docs/reference-frames/` and
`docs/validation/stage1-reference-contact.png` (active area
720x892); colours were measured from the pictures with
Python/PIL. No creator code was read or reconstructed, and
nothing under `~/workspace/particles` was touched. No push, no
repo or visibility change; work is local only.

## Measured reference colours

Region means measured on the active 720x892 crop, at t=1
(summer), t=9 (autumn), t=14 (early winter), t=19 (winter) and
t=20.5 (spring). Two definitions are reported because the
reference dots are finer and its gaps are haze-filled, while our
gaps are the dark background `#101418`:

- **All-pixel mean** over the region (includes dark gaps in ours
  and haze-filled gaps in the reference): the fair overall
  impression comparison.
- **Dot-pixel mean**: reference pixels with all channels < 45
  excluded; ours pixels exactly equal to the background excluded.
  The reference dot-pixel mean includes haze-tinted gap pixels,
  so it reads darker/greener than a pure dot colour; use it for
  direction, not as an exact target.

| Season (frame) | Region | All-pixel | Dot-pixel |
|---|---|---|---|
| Summer (t=1) | canopy 0-30% | (65, 88, 40) | (79, 105, 48) |
| Summer (t=1) | water 50-65% | (66, 111, 101) | (74, 127, 115) |
| Summer (t=1) | grass 72-95% | (60, 83, 30) | (76, 103, 37) |
| Autumn (t=9) | canopy 0-30% | (131, 66, 31) | (138, 70, 33) |
| Autumn (t=9) | water 50-65% | (68, 99, 90) | (78, 114, 104) |
| Autumn (t=9) | grass 72-95% | (97, 87, 34) | (122, 109, 43) |
| Winter (t=19) | canopy 0-30% | (119, 127, 137) | (134, 144, 156) |
| Winter (t=19) | water 50-65% | (66, 76, 90) | (75, 87, 104) |
| Winter (t=19) | grass 72-95% | (179, 189, 201) | (183, 193, 206) |
| Spring (t=20.5) | canopy 0-30% | (70, 91, 51) | (82, 105, 61) |
| Spring (t=20.5) | water 50-65% | (64, 106, 98) | (72, 121, 113) |
| Spring (t=20.5) | grass 72-95% | (80, 103, 45) | (98, 122, 54) |
| Early winter (t=14) | grass 72-95% | (136, 118, 87) | (140, 122, 89) |

The t=14 frame is the timing evidence for the anchor correction
below: labelled winter with snowfall established, yet the ground
is golden-brown with only patchy white snow, while by t=15
(phase 0.71) the ground is full snow (177, 187, 197). The
intermediate frames confirm the progression: t=6 (phase 0.284)
canopy (82, 76, 38), mid summer-to-autumn; t=12 (phase 0.568)
grass (165, 138, 49), golden, no snow yet.

## Stage 8 — Seasonal rendering

### Palette changes (measured targets above)

`src/scene/materials/Foliage.ts` — summer leaf
(0.32, 0.55, 0.24) -> (0.24, 0.52, 0.13), leafDark
(0.18, 0.36, 0.14) -> (0.10, 0.28, 0.06): deeper, much less
blue, so the canopy reads vivid green instead of olive/flat;
the sunlit-leaf lift (`sunlitLeafColour`, unchanged formula)
now lands on a vivid lime (100, 179, 36). Spring leaf
(0.45, 0.68, 0.30) -> (0.38, 0.66, 0.21): fresh, lighter than
summer but still saturated. Autumn leaf (0.78, 0.45, 0.18) ->
(0.84, 0.34, 0.08), leafDark (0.52, 0.28, 0.10) ->
(0.40, 0.17, 0.05): deep orange-red / rust instead of pale tan.
Winter foliage palette unchanged (sparse cover 0.15).

`src/scene/materials/Grass.ts` — spring grass
(0.42, 0.62, 0.28) -> (0.46, 0.66, 0.28), brighter than summer,
matching the reference's fresher spring ground; autumn grass
(0.55, 0.48, 0.22) -> (0.60, 0.50, 0.20), golden instead of
olive-brown. Summer and winter grass unchanged.

`src/scene/materials/Water.ts` — water palettes deepened towards
the measured turquoise/teal: summer waterTop
(0.34, 0.56, 0.60) -> (0.18, 0.46, 0.50), waterDeep
(0.10, 0.34, 0.42) -> (0.06, 0.30, 0.38); spring, autumn and
winter deepened likewise (winter stays cold blue-grey).
Summer sky slightly deeper (skyMid (0.60, 0.76, 0.89) ->
(0.48, 0.70, 0.85), skyHor (0.78, 0.86, 0.89) ->
(0.68, 0.80, 0.84)) so canopy gaps wash less pale; winter sky
slightly deeper/colder (skyTop (0.62, 0.70, 0.80) ->
(0.55, 0.64, 0.76)) so branches and snowfall read against it.
No new controls were added; `sunlitLeafColour` /
`sunlitGrassColour` formulas are unchanged.

Cover weights are unchanged (spring 0.9, summer 1.0, autumn
0.85, winter 0.15): autumn already had reduced density with
branches visible through gaps, and winter was already sparse.
Season distinctness comes from the palettes plus the existing
cover/litter/snow systems.

### Anchor correction: winter pure starts at phase 0.70, not 0.66

`src/simulation/Seasons.ts`: the winter anchor moved 0.66 ->
0.70. At phase 0.662 (t=14) the winter weight is now 0.90
instead of 1.0, which is what the patchy-snow t=14 frame
shows; at phase 0.71 (t=15) winter is pure and the ground is
full snow. No other anchor moved: t=1/5 still sit on the
summer plateau, t=9 on autumn, t=19 on winter, t=20.5 on the
spring plateau. The loop duration and all other timings are
unchanged.

### Snow lag: patchy arrival, full settlement at pure winter

`src/simulation/Snow.ts`: `snowAmount` now ramps
`smoothstep(0.75, 0.98, winterWeight)` (was 0.55-0.95), so snow
settles only once winter is well established. Together with
the anchor move, the t=14 frame now reads patchy snow
(grass dot mean (157, 161, 160) before the final snowShadow
revert, near-white-ish dot fraction 0.079) and t=15 reads full
snow (177, 182, 189). `src/scene/materials/Grass.ts`:
`grassShade` cover ramp softened from /0.35 to /0.45, so
mid-transition snow stays patchy instead of saturating to
white almost as soon as snow arrives; held winter still
saturates (see the winter-whiteness test, updated to use the
held-winter snowAmount of 1).

### Measured colour results (dot-rendered PNGs, final code)

Dot-pixel means (background excluded), baseline = pre-Stage-8
output, same definitions. Reference dot-pixel means are in the
table above; the remaining distance is mostly sky dots inside
the canopy region and dark dot gaps (see "Remaining gaps").

| Season | Region | Baseline | After | Reference |
|---|---|---|---|---|
| Spring | canopy | (154, 191, 132) | (144, 188, 122) | (82, 105, 61) |
| Spring | water | (131, 167, 164) | (116, 158, 154) | (72, 121, 113) |
| Spring | grass | (82, 115, 47) | (89, 122, 46) | (98, 122, 54) |
| Summer | canopy | (133, 171, 121) | (116, 163, 106) | (79, 105, 48) |
| Summer | water | (116, 158, 156) | (94, 144, 142) | (74, 127, 115) |
| Summer | grass | (69, 102, 37) | (69, 102, 37) | (76, 103, 37) |
| Autumn | canopy | (202, 155, 105) | (203, 139, 94) | (138, 70, 33) |
| Autumn | water | (134, 146, 128) | (121, 139, 125) | (78, 114, 104) |
| Autumn | grass | (106, 89, 37) | (114, 92, 33) | (122, 109, 43) |
| Winter | canopy | (184, 192, 200) | (170, 181, 192) | (134, 144, 156) |
| Winter | water | (143, 161, 170) | (122, 145, 158) | (75, 87, 104) |
| Winter | grass | (189, 194, 200) | (181, 186, 190) | (183, 193, 206) |

All-pixel means moved the same way (summer canopy
(68, 87, 67) -> (60, 83, 60) vs reference (65, 88, 40);
autumn canopy (98, 79, 60) -> (98, 72, 55) vs (131, 66, 31)).
Grass is now close to the reference in every season; canopy
and water are closer but still paler/bluer, for structural
reasons noted below.

Season distinctness (Euclidean distance between held-season
renders over the three dot-pixel region means): spring-summer
58.1, spring-autumn 97.9, summer-autumn 107.1, spring-winter
194.0, autumn-winter 223.6, summer-winter 229.9. Every pair is
well separated; spring/summer are closest, as they should be
(both green), and autumn is the outlier from both greens.

Winter near-white fraction (dot-rendered PNG, grass band
72-100% of height, x < 80%, all pixels, channels >= 230):
**0.0061**, well under the 0.15 limit and not regressed from
Stage 7's reported 0.103 (different definition: that figure
was measured on the scene buffer; on this dot-render
definition the pre-change value was 0.0126). Winter is snowy
and textured, not an almost entirely white image: bare
branches, visible structure, blue-grey shaded snow.

### Transition smoothness

Frame-to-frame mean absolute difference (MAD, /255) over
0.5s steps across one full loop, rendered with the extended
script. Mid-season steps sit at 1.2-1.7 (sway, glitter, water
motion). Transition windows: summer->autumn max 4.81,
autumn->winter max 12.4 (spike at t=13.5 in the pre-lag
measurement; after the snow-lag change the spike moved to
t=14, MAD 16.78 at 0.5s sampling, matching the reference's own
~1s snow arrival between t=14 and t=15). At fine 0.1s steps
the snow arrival is gradual: MAD <= 4.4 per step from t=13.5
to t=14.5. Winter->spring is the fastest blend by design
(0.63s, the reference's brief spring plateau): MAD 20.83 at
0.5s sampling at t=20.5, with fine-step peaks of 8.4/11.5
around t=20.0-20.05 (snow melt + palette midpoint); at
1/30s frame steps the weight change is bounded (< 0.2, unit
tested). No jumps at anchor boundaries other than these two
designed fast changes. Held-season modes still return
immediately at any t (unit tested).

Determinism: re-rendering the same times (0, 6.5, 14, 20.5 and
all four held seasons) reproduces the PNGs byte-identically.

## Stage 9 — Animation refinement

Simulation architecture preserved: every system is still a
pure function of t + seed; no state accumulation, no new
controls.

### Height-dependent sway (replaces the rigid whole-canopy shift)

`src/simulation/Wind.ts`: new `swayPhase(t)` (three
incommensurate sines, bounded in [-1, 1]) and `canopySwayPx(t,
windStrength, y, h)` — a fractional pixel shift whose
amplitude is 1.3 + 1.3 * windStrength at the crown top and
falls off smoothly to 28% of that at the crown base
(`1 - 0.72 * smoothstep(0.02, 0.5, y/h)`). The old code used
one integer `Math.round(sin(t * 0.85) * ...)` shift for every
row, which slid the whole canopy rigidly and jumped by whole
pixels. `LakesideScene.paint()` now samples crown, curtain,
cluster sun and shafts per row with the same fractional
shift, bilinearly in x (`sampleShifted`), so clusters move as
wholes with no per-cluster flicker and the top bends more
than the base. Wood is never sampled through the shift, so
branches and the trunk stay nearly still. The reflected shaft
light in the water keeps its unshifted distorted-column
sample (it follows the reflection, not the foliage).

### Gusting wind, shared by every system

`windGust` gained a third slow component (periods ~48s, ~20s,
~88s) so gusts rise and fall irregularly; `windStrengthAt`
already combined base + gust and was verified to vary (std >
0.05 over a loop, range > 0.15 for fixed params) — it was not
constant, so no fix was needed there, only the extra gust
component. The same gust signal now drives: foliage sway
(amplitude above), shaft/grass shimmer, the swing wind term
and leaf/snow drift. New `breezeShimmer(t, x, windStrength)`
replaces the three identical fixed-frequency shimmer
expressions in the air, water and grass bands, so a shimmer
pulse reads as one beam and quickens in gusts.

### Per-system fixes

- **Falling leaves** (`Leaves.ts`): each leaf now sways at its
  own frequency with a second harmonic, and falls on its own
  ease profile, instead of sharing one sway frequency and one
  smoothstep shape. Wind drift is evaluated at the landing
  time for a landed leaf, so resting leaves stay put instead
  of sliding with every gust (unit tested: position exactly
  constant through the rest). About a third of leaves now land
  on the water (water band 48-68% of height) and ripple
  there; previously every leaf landed on the grass and the
  "on water" split sat inside the grass band, so
  water-landing ripples were drawn on the bank.
- **Snowfall** (`Snow.ts`): per-flake sway and drift
  frequencies with a second sway harmonic; fall speeds and
  sizes already varied.
- **Butterfly** (`Butterfly.ts`): wing beat has a slow phase
  modulation, so the flap rate breathes with brief glides
  instead of ticking at one fixed frequency. Path unchanged
  (curved, multi-sine).
- **Fish** (`Fish.ts` unchanged; `LakesideScene` splash): the
  arc and entry ripple were already correct; the splash now
  fans out with a taller centre jet plus side droplets (6
  flecks instead of 3) as the fish re-enters.
- **Ripples** (`LakesideScene.paintParticles`): rings now fade
  over the full 2.5s lifetime instead of vanishing at a fixed
  2s cutoff; radius growth unchanged. Leaf ripples now
  actually land on water (see leaves above).
- **Sparkles** (`Sparkles.ts`): per-sparkle twinkle rates, so
  glitter does not pulse in unison. Positions stay fixed per
  index (no jumping).
- **Swing** (`simulation/index.ts` `swingAngle`): the wind term
  mixes two slow sines scaled by the current gusting wind
  strength, instead of one fixed sine; pendulum (4.5s) and
  amplitude unchanged.

Motion was checked from rendered frame sequences (0.5s steps
over a full loop, plus 0.1s steps around snow arrival and the
spring blend), not just unit tests: no synchronised or jerky
movement was observed in the contact sheet; sway, glitter,
water and snowfall all move between successive frames while
mid-season MAD stays at 1.2-1.7.

## Tests

`tests/unit/stage89.test.ts` (new, 10 tests): palette
distinctness (pairwise distances, spring/summer closer than
either to autumn, summer leaf least blue, spring grass
brighter, autumn grass warmer, winter water ordering),
palette monotonicity along the summer->autumn transition,
weight sum/continuity (0.5s steps outside the short spring
blend, 1/30s steps everywhere, fine sweep), plateau timing
including the phase-0.662 transition state, held modes,
sway determinism/bounds/smoothness-in-y/top-vs-base/wind
scaling, gust determinism/bounds/variation, leaf water
landings and rest freezing. No frozen taste numbers: all
assertions are relational or range bounds. Two existing
tests were updated for deliberate behaviour changes: the
snow-lag test in `simulation.test.ts` (snow is now 0 at
winter weight 0.75, partial at 0.9, full at 1) and the
winter-whiteness test in `scene.test.ts` (uses the
held-winter snowAmount of 1, plus a mid-transition ordering
assertion for the gentler snow ramp).

Verification: `npm test` — **7 files, 185 tests passed**
(175 before + 10 new). `npm run build`: `tsc --noEmit` +
Vite build succeeds. Render time ~0.56s/frame offline (47
frames in ~27s), well under budget; the bilinear sway
sampling did not materially slow rendering. Render script
re-run at the end; `renders/` holds final output. All four
stills were read as images at buffer size and at 720px-wide
nearest-neighbour upscale; the contact sheet was read.
WebGL in a real browser remains unverified (Stage 2
limitation, unchanged here); the sway/shimmer changes are
scene-side only and feed the same dot pipeline, so no shader
change was needed.

## Files changed

- `src/scene/materials/Foliage.ts` — seasonal palettes.
- `src/scene/materials/Grass.ts` — seasonal palettes, gentler
  snow cover ramp.
- `src/scene/materials/Water.ts` — water and sky palettes.
- `src/simulation/Seasons.ts` — winter anchor 0.66 -> 0.70.
- `src/simulation/Snow.ts` — deeper snow lag curve.
- `src/simulation/Wind.ts` — third gust component,
  `swayPhase`, `canopySwayPx`, `breezeShimmer`.
- `src/simulation/Leaves.ts` — per-leaf sway/ease, frozen
  rest drift, water landing zone.
- `src/simulation/Snow.ts` — per-flake sway/drift frequencies.
- `src/simulation/Butterfly.ts` — phase-modulated wing beat.
- `src/simulation/Sparkles.ts` — per-sparkle twinkle rates.
- `src/simulation/index.ts` — swing wind term, Wind re-exports.
- `src/scene/LakesideScene.ts` — fractional height-dependent
  sway sampling, shared shimmer, ripple fade, splash flecks.
- `tests/unit/stage89.test.ts` (new), `tests/unit/simulation.test.ts`,
  `tests/unit/scene.test.ts` — tests above.
- `renders/` — regenerated final stills (400x497).
- `docs/validation/stage89-frames/` — 10 auto-cycle frames
  (t = 0, 3, 6, 6.5, 9, 12, 14, 15, 18, 20.5) plus the 4 held
  stills; `docs/validation/stage89-contact.png` is the 5x2
  contact sheet, read as an image.

## Remaining gaps

- Canopy and water region means are still paler/bluer than the
  reference (summer canopy dot mean (116, 163, 106) vs
  (79, 105, 48)). The remaining distance is structural, not
  palette: pale sky dots inside canopy gaps and dark dot gaps
  (the reference fills its gaps with haze-tinted colour, and
  its dots are finer). Palette tuning has diminishing
  returns here; closing it would need the haze/gap treatment
  noted as dormant in Stage 2, which is out of this stage's
  scope.
- Upper-lake water still reads pale grey-blue where the mirror
  reflects the pale sky; the deep band is turquoise. Same
  structural cause as above.
- Winter keeps a faint grey stain under the tree (Stage 7
  compromise, softened) and a few faint residual foliage
  patches (cover 0.15) read as brownish smudges at 720px.
- The winter->spring blend (0.63s) is the fastest in the loop
  and shows the largest per-frame MAD (~11 at 0.05s sampling
  around the snow-melt midpoint). It matches the reference's
  brief spring plateau; widening it would put t=20.5
  mid-blend, contradicting the fully-spring reference frame.
- The swing still reads as a rectangular outline at small
  sizes (Stage 4 halo+core ropes); geometry was out of scope
  here and was not changed.
- No push was made and no repo/visibility change; the working
  tree still holds the uncommitted Stages 1-7 work, so
  nothing was committed here to avoid mixing stages.
