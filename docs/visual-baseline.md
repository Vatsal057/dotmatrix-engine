# Visual baseline (measured, 2026-12-06)

Reference: video 720x1280, 30fps, 21.127s. Landscape area validated
by row statistics: a dark status strip sits at y≈868–891 and the code
panel begins at y≈892. All reference measurements below use the
active crop 720x892 (aspect 0.807). Frames extracted with ffmpeg at
t=1 (summer), t=5, t=9 (autumn), t=14, t=19 (winter/spring per the
season anchors in src/simulation/Seasons.ts), t=20.5 (spring).
Pictures only; no creator code was read or reconstructed.

## Reference, measured / observed

- Active area: 720x892, aspect 0.807. Current scene buffer is
  288x332, aspect 0.867 — too tall/narrow and too coarse.
- Dot pitch: FFT of a water row gives a 5.32px period at 720px
  width, i.e. ~135 dot columns. Current: 288px wide, 7px spacing,
  41 columns; displayed at 720px that is a 17.5px pitch, ~3.3x
  coarser than the reference. Dots in the reference are small with
  visible dark gaps, roughly 60-70% of pitch in diameter.
- Waterline (far shore): ~48% of active height (y≈430/892).
  Current WATER_Y=0.1 in [-0.5,0.5] coords = 60% down. Too low.
- Bank top: ~68% of active height (y≈610/892). Current bankTopY
  centres ~0.30 = 80% down. Too low; the lake band is squeezed.
- Trunk: left edge visually ~90% of width (x≈650/720), very wide
  dark trunk at the far right edge. Current trunk base x=0.385*aspect
  in [-aspect/2,aspect/2] coords = ~94% of pixel width at the base
  but tapering to ~84.5% higher up and too narrow; in renders it
  reads as a thin pole, not a massive trunk.
- Canopy: fills the top ~0-36% densely, with hanging fronds to
  ~47% on the left/centre, bright sunlit top-left, uneven lower
  edge. Current canopy is a single ellipse gated by noise; in
  renders it reads as sparse pale-green with huge white sky gaps.
- Swing: ropes from ~20% height to a seat at ~62% height, seat
  roughly centred (x≈300-470/720), clearly visible against water
  and sky. Current swing is an L-shaped dark mark, ropes too thin
  and seat too small to read.
- Water: bright turquoise with strong white glitter path, visible
  reflected foliage/branches near the far shore breaking up with
  depth. Current water is a flat grey-turquoise band with a weak
  3-row smear.
- Light: strong directional sun from upper-left, shafts through
  canopy gaps, dappled grass shadow. Current glow is a broad
  uniform falloff; shafts/shadows are faint.

## Baseline renders

`renders/baseline/` holds the four pre-change stills (288x332).
Regenerating with the current script reproduces them byte-identical
in size (spring 64646, summer 63613, autumn 65275, winter 56516
bytes).

## Defect list (file responsible)

1. Composition/aspect/waterline/bank too low and scene too coarse —
   `src/engine/config.ts` (288x332, spacing 7), `src/scene/geometry/Meadow.ts`
   (WATER_Y 0.1, bankTopY ~0.30), `src/scene/LakesideScene.ts` (layout).
2. Dot density/coarse LED look; radius grows with luminance —
   `src/rendering/DotMask.ts` (`paintDotsToBuffer` luminance-mapped
   radius/opacity), `src/rendering/WebGLRenderer.ts` (same mapping in
   shaders), `src/engine/config.ts` (spacing 7, radius 3.4).
3. Tree too simple: 2 main + 2 secondary + 4 twig predefined
   branches, one ellipse canopy — `src/scene/geometry/Tree.ts`.
4. Swing illegible: thin ropes, small seat, low contrast —
   `src/scene/geometry/Swing.ts`, `src/scene/LakesideScene.ts`
   (rope/plank drawing, ropeLength 0.34h, plankHalf 0.055w).
5. Water flat: 3-row smear mirror, 3 broad sine waves for ripple
   grain — `src/scene/LakesideScene.ts` (lake block),
   `src/scene/materials/Water.ts` (`rippleGrain`, `glitterStrength`).
6. Lighting flat/uniform: broad glow, faint shafts —
   `src/scene/LakesideScene.ts` (glow field, no shaft pass),
   `src/scene/materials/Foliage.ts` (shading).
7. Foreground uniform: gentle sine bank, 4 noise fields only —
   `src/scene/geometry/Meadow.ts`, `src/scene/materials/Grass.ts`,
   `src/scene/LakesideScene.ts` (grass block).
8. Winter risk: foliage cover 0.15 leaves a pale wash; verify
   against reference winter (bare branches, snow ground, NOT
   mostly white) — `src/scene/materials/*`, `src/scene/LakesideScene.ts`.
9. Effects WebGL-only: haze/bloom/glow/vignette have no CPU
   equivalent — `src/rendering/WebGLRenderer.ts` vs
   `src/rendering/DotMask.ts`/`CanvasFallback.ts`.
10. Render script only writes 4 held-season stills at t=0; no
    animation frames / contact sheet — `scripts/render-frames.mjs`.
