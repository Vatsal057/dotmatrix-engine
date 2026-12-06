# Stage 3+4 — Tree geometry/foliage and swing (2026-12-06)

Stages 3 and 4 only, on top of completed Stages 1-2 (400x497
buffer, spacing 3.0, fixed dot radius, recalibrated composition).
Composition, the dot pipeline, water, lighting, foreground and
seasons are untouched except where the swing/foliage shading below
requires it. The starting point is `docs/visual-baseline.md`
(defects 3 and 4) and the Stage 1/2 notes. Reference evidence is
pictures only, from `docs/reference-frames/` and
`docs/validation/stage1-reference-contact.png` (active area
720x892). No creator code was read or reconstructed, and nothing
under `~/workspace/particles` was touched.

## Stage 3 — Tree geometry and foliage

### Branching

`src/scene/geometry/Tree.ts` no longer builds 2 main + 2
secondary + 4 twig predefined branches. It now grows a hierarchy
from the trunk, deterministically from one seeded RNG stream:

- **Trunk unchanged** (Stage 1 position): centreline 0.41a-0.45a,
  widths 0.16/0.09 of height, bleeding off the right edge.
- **3 primary limbs (depth 0)**, seeded-jittered cubic Beziers
  from the trunk: a *swing limb* that arcs left with a gentle sag
  at ~20% of frame height (widths 0.020/0.007, the thickest
  branch, so it reads in winter), a *high arch* climbing left
  into the crown (0.017/0.005), and a *lower limb* reaching left
  below the crown on the right (0.019/0.006).
- **Secondaries (depth 1)** grown recursively off the primaries
  at t = 0.38/0.58/0.78/0.92 (one in five skipped, for asymmetry):
  upward children climb into the crown, drooping children hang
  below the limbs, side children fill out. Quadratic Beziers with
  seeded curvature, lengths 0.07-0.16, widths ~half the parent's.
- **Tertiary twigs (depth 2)** grown off the secondaries at
  t = 0.55/0.85, lengths 0.035-0.08, widths 0.0055/0.002, 40%
  drooping. No symmetrical fractal: spawn, angle, length and
  curvature are all seeded and asymmetric.

Result for the shipped seed (20261206, aspect 400/497):
**25 branches** (3 primary, 9 secondary, 13 tertiary). Every
branch tapers. Generation is cached per size in
`LakesideScene.prepare()`; nothing new is allocated in the paint
loop (one extra cached fine-noise field).

### Foliage clusters

The single ellipse is replaced by a **cluster list** in
`TreeGeometry` (**18 clusters**, seeded): 4 top-row (bleeding off
the frame, one anchored over the centre so the crown is solid at
the top), 5 upper, 4 mid, 3 lower, 2 hanging left/centre. Each
cluster has centre, radii (rx 0.07-0.14a, ry 0.06-0.12), density
0.88-1.0, a `sun` exposure (upper-left ~0.9, shaded lower-right
~0.5), and a `hangLen` for trailing strands. The bounding
`canopy` ellipse is kept as a layout descriptor (lower edge
36% height); the real shape is the clusters.

`canopyFields()` now returns `{ crown, curtain, clusterSun }`:

- Crown density is the strongest cluster's smooth falloff,
  modulated by coarse fBm (edge irregularity), fine fBm (edge
  texture), and a coarse noise gate that opens **genuine sky
  holes below the solid top band** (the top band stays solid).
  Cluster falloffs overlap enough to read dense, but valleys
  between clusters and noise holes show real sky.
- The curtain is strand noise (vertical streaks) under clusters
  with `hangLen > 0`, reaching ~47-50% height, strongest in the
  left/centre rows 30-45%.
- `clusterSun` is the **dominant** cluster's sun exposure, so
  neighbouring clusters keep their own light instead of
  averaging into one flat value. All fields sway together: the
  scene samples crown, curtain and cluster sun with the same
  sway-shifted index, so clusters move as wholes with no
  per-cluster jitter or flicker.

### Foliage shading

- `foliageShade()` (`src/scene/materials/Foliage.ts`) now spans
  almost the full dark-to-leaf range (was 0.15-0.95), so shaded
  interiors and sunlit clusters separate clearly.
- The scene light is `0.02 + 0.85 * clusterSun + 0.15 * texture`,
  where texture mixes mid-scale fBm with a new fine field
  (`leafFine`, 4px fBm, cached in `prepare()`) for per-dot leaf
  variation. Strongly sunlit clusters move towards
  `sunlitLeafColour()` — the palette's own leaf colour lifted
  (lime in summer, gold in autumn, never one fixed green).
- Foliage alpha is now the density presence directly (interiors
  opaque, so the pale wash is gone); the rim light at the canopy
  top is kept.
- Branches show through gaps: the wood block's
  `branchAlpha = 1 - smoothstep(0.3, 0.6, density)` hides wood
  only where foliage is actually dense; the trunk is always
  opaque. Winter sparsity still comes from the existing seasonal
  cover weights (winter 0.15), unchanged.

## Stage 4 — Swing

Dimensions are single-sourced as constants in
`src/scene/geometry/Swing.ts`:

| Dimension | Old | New |
|---|---|---|
| Attachment | 45% along old branch A | vertex at 62% along the new swing limb: normalised (0.045, -0.298), i.e. x 0.556, y 0.202 of frame, in open space below the crown |
| Rope length | 0.43h | 0.43h (unchanged) |
| Seat half-width (`plankHalf`) | 0.055w (11% of width) | **0.12w (24% of width**, 96px at 400px) |
| Rope paint | 1.8px dark line | dark halo half-width 2.4px + light tan core half-width 1.6px (total 4.8px) |
| Seat paint | 4px plank | **6.4px plank**, dark wood, snow top edge in winter |

Why the rope works: the dot renderer samples the scene at dot
centres spaced 3.0px apart, so a feature narrower than 3px
dashes. The 3.2px core guarantees at least one core dot on every
row; the dark halo reads against bright sky and the tan core
reads against dark foliage/water. The core pales slightly with
snow cover in winter. The seat's dark wood contrasts with the
water behind it; its top edge carries snow in winter.

Motion is unchanged and still driven by the simulation:
`sim.swingAngle` (pendulum, 4.5 s period, plus wind term) from
`src/simulation/index.ts` — verified to vary with wind and to be
deterministic; no independent oscillation was invented and the
simulation needed no geometry changes, because the angle is
independent of attachment/rope values. The swing pose wiring in
`LakesideScene.paint()` is the same, with the new constants.

## Measured numbers (Python/PIL on the dot-rendered PNGs)

Dot pixels are pixels not equal to the background `#101418`;
"leaf-strong" is a dot with g-r>=25, g-b>=10, g>=70, r<=170;
"sky-clear" is b-r>=20, b>=g, r>=140; "dark wood" is a dot with
all channels <115 in the upper half excluding the trunk columns.
Baseline is the pre-change Stage 2 output, same definitions.

| Metric | Baseline | Stage 3+4 |
|---|---|---|
| Summer canopy, top 36%: leaf-strong | 0.728 | **0.694** |
| Summer canopy, top 36%: sky-clear (real gaps) | 0.151 | **0.196** |
| Summer canopy, top 36%: deep foliage (g-r>=30, g<=165, r<=115) | 0.000 | **0.151** |
| Summer canopy mean dot colour, top 36% | (146, 183, 138) | (139, 175, 125) |
| Hanging band 36-47%, x<60%: leaf-strong (summer) | 0.186 | **0.318** |
| Winter upper-half dark wood (branch visibility) | 0.055 | **0.068** |
| Winter canopy, top 36%: sky-clear | 0.362 | 0.230 (more branch/foliage presence) |

The leaf-strong fraction is slightly *lower* than baseline
because the old wash tinted sky dots green; the honest change is
the deep-foliage fraction (0 -> 0.151), the gaps (0.151 -> 0.196)
and the hanging band (0.186 -> 0.318). Crown-field stats (scene
buffer, 400x497): mean crown density 0.82 (rows 0-60), 0.55
(60-120), 0.38 (120-180), 0.04 (180-240); zero-density fraction
0.07 / 0.20 / 0.49 / 0.92 across the same bands — dense at the
top, lobed and open at the lower edge.

Swing, measured on the dot renders with the true t=0 pose
(attachment/rope/seat from the shipped geometry and simulation
angle):

| Check | Result, all four seasons |
|---|---|
| Rope continuity (dot rows sampled along each rope, either neighbouring dot column rope-coloured) | **71-72/71-72 rows hit (100%), max consecutive gap 0** on both ropes |
| Seat position (darkest seat row) | **y = 313/497 = 0.630** of height |
| Seat width (dark seat dots) | **0.250 of frame width** (x 0.438-0.688) |

## Files changed

- `src/scene/geometry/Tree.ts` — recursive branching, cluster
  list, cluster-based `canopyFields` with `clusterSun`.
- `src/scene/geometry/Swing.ts` — Stage 4 dimension/colour
  constants (pose and angle functions unchanged).
- `src/scene/materials/Foliage.ts` — stronger contrast in
  `foliageShade`, season-aware `sunlitLeafColour`.
- `src/scene/LakesideScene.ts` — cache the new fields, new
  foliage presence/light/alpha, branch visibility through gaps,
  halo+core rope paint, thicker seat with snow top, swing
  constants wired in.
- `src/scene/index.ts` — exports for the new types/constants.
- `tests/unit/scene.test.ts` — hierarchy/cluster/attachment
  structure tests, canopy coverage/gap/strand bounds,
  `clusterSun` determinism, swing width and dot-grid width
  guarantees, foliage contrast, scene-level seat + rope
  continuity test.
- `tests/unit/simulation.test.ts` — swing angle varies with
  wind and is deterministic.
- `renders/` — regenerated final Stage 3+4 stills (400x497).
- `docs/validation/stage34-frames/` — 8 auto-cycle frames
  (t = 0, 3, 6, 9, 12, 15, 18, 20.5); `docs/validation/stage34-contact.png`
  is the 4x2 contact sheet, read as an image.

## Verification

- `npm test`: **5 files, 156 tests passed** (147 before + 9 new).
- `npm run build`: `tsc --noEmit` + Vite build succeeds.
- Render script re-run at the end; `renders/` holds final
  Stage 3+4 output. All four stills read as images at buffer
  size and at 720px-wide upscale; the contact sheet was read.
  The swing reads in all 8 contact-sheet frames, including the
  winter frames. WebGL in a real browser remains unverified
  (Stage 2 limitation, unchanged here).

## Remaining gaps

- Summer foliage still reads flatter/olive at dot scale than the
  reference's vivid lime: the scene buffer itself carries the
  sun gradient (upper-left canopy (162, 192, 119) vs
  upper-right (141, 172, 105)), but dot-gap averaging mutes it.
  Light shafts and glitter (Stage 6) are the intended next
  contrast/sparkle step, not more palette work here.
- Ropes are deliberately chunkier than the reference's fine
  ropes; that is the price of guaranteed continuity on the 3px
  grid. A finer rope would dash again.
- The trunk-top branch junction reads as a dark knot on the
  right in summer; the lower-limb secondaries crowd the trunk.
- A few faint residual foliage patches remain in winter
  (cover 0.15) and the t=12s transition frame is pale; both are
  the existing seasonal blend, for the season stage.
- No push was made and no repo/visibility change; work is local
  only, as required.
