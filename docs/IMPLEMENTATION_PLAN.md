# Implementation Plan — Dot Matrix Engine

## Objective

Build, from scratch and in this codebase only, a reusable
browser-based procedural dot-matrix animation engine: a lakeside
scene (tree, swing, lake, grass bank) that cycles through four
seasons on a fixed 21.13s loop, painted as circular dots, with a
clean picture-first demo UI, honest export paths, and a deterministic
offline render path that uses the same dot code as the on-screen
fallback. The result is a procedural impression, never an exact
reproduction of any reference artwork.

## Stack

- TypeScript (strict), React 19, Vite 6, Vitest 3.
- No runtime dependencies beyond React. No Python, no NumPy, no
  external image APIs, no added packages.
- WebGL 2 with a Canvas 2D fallback; no other rendering backends.

## Architecture

Two independent systems, joined only by the engine layer:

1. **Picture production — `src/scene/`, `src/simulation/`.**
   DOM-free and deterministic. The simulation (`src/simulation/index.ts`,
   `createSimulation()`) returns the same preallocated
   `SimulationState` on every call, computed purely from simulation
   time `t`: season weights (`Seasons.ts`), wind strength (`Wind.ts`),
   leaves (`Leaves.ts`), snow (`Snow.ts`), fish (`Fish.ts`),
   butterfly (`Butterfly.ts`), sparkles (`Sparkles.ts`), ripples
   (`Ripples.ts`), and the swing pendulum angle. The scene
   (`src/scene/LakesideScene.ts`, `Scene` interface in
   `src/engine/types.ts`) builds cached static fields once per size in
   `prepare(w, h)` (tree geometry, branch distance fields, canopy
   fields, foliage/cloud/glow fields, meadow fields) and combines
   them with the simulation state in `paint(out, w, h, t, params, sim)`,
   writing RGBA bytes into the caller's buffer. It knows nothing
   about dots.
2. **Dot rendering — `src/rendering/`.** Turns an RGBA buffer into
   dots. Shared CPU logic lives in `DotMask.ts`: `gradeRgb` (brightness
   / contrast / saturation, matching the WebGL grade pass),
   `generateDotGrid` (fixed square grid, centres at spacing/2),
   `dotCoverage` (smoothstep soft edge) and `paintDotsToBuffer`
   (nearest-pixel sample, grade, Bayer dither, palette quantization,
   luminance-mapped radius and opacity, circular stamps over the
   background colour). `WebGLRenderer.ts` runs the same pipeline on
   the GPU: grade pass, dither/palette pass (skipped when both are
   off), instanced dots in one draw call, separable haze blur, bloom
   extract/blur/combine, composite with vignette. `CanvasFallback.ts`
   uses `paintDotsToBuffer` via `renderDotsToImageData` and scales the
   result onto the display canvas without smoothing.

Joining layer — `src/engine/`:

- `types.ts`: `SceneParams`, `RenderSettings`, `SimulationState`,
  `Scene`, `EngineStats`. DOM/WebGL-free so Node tests can use it.
- `config.ts`: `LOOP_DURATION = 21.13`, `DEFAULT_SCENE_PARAMS`,
  `DEFAULT_SCENE_WIDTH = 400`, `DEFAULT_SCENE_HEIGHT = 497`,
  `defaultRenderSettings()` (Stage 1 recalibration, see
  `docs/stage1-composition.md`; Phase 8 figures below are the
  original verification record at 288x332).
- `clock.ts`: `Clock` with `elapsed`, `speed`, `playing`, `play()`,
  `pause()`, `seek(t)`, `setSpeed(s)`, `tick(now)` (wall-clock,
  dt clamped to 0.25s), `advance(dt)` (deterministic).
- `engine.ts`: `DotMatrixEngine` owns the clock, the `LakesideScene`,
  a simulation from `createSimulation()`, a `Uint8ClampedArray`
  scene buffer at the logical scene size, and one renderer — it tries
  `WebGLRenderer` when `WebGLRenderer.isSupported()` and falls back
  to `CanvasFallback` on any construction failure, recording
  `rendererKind`. One `requestAnimationFrame` loop: `Clock.tick`,
  loop wrap with modulo into `[0, cycle)`, fps cap (the clock still
  advances in real time, draws are skipped until the cap interval
  elapses), frame-time EMA stats, throttled `onStats` and per-frame
  `onFrame`. `renderOnce(t)` runs simulation → paint → renderer.
  `exportFrame(t, settingsOverride?)` returns the dot-rendered
  buffer at scene resolution through the pure, DOM-free `buildFrame`
  helper (simulation → paint → `paintDotsToBuffer`). `resize`
  resizes only the renderer output; `setSceneSize` reallocates the
  buffer and re-prepares the scene. No adaptive quality behaviour is
  implemented, deliberately.

Application layer — `src/app/` (React, `main.tsx` renders without
StrictMode so the engine is created exactly once), `src/export/`
(`exporter.ts`: `renderOfflineFrames`, `ffmpegCommand`,
`recordWebM`), `src/workers/SceneWorker.ts` (optional off-thread
painter; the engine does not depend on it), `scripts/render-frames.mjs`
(offline PNG stills).

## Requirements by subsystem

### Scene (`src/scene/`)

- Layout: canopy bleeding off the top, trunk at the far right, lake
  band from the waterline to the grass bank top, grass foreground,
  swing hung from a branch attachment, sun off-frame upper-left
  (glow, glitter and light shafts only; no sun disc).
- Seasonal palettes for sky, water, foliage, bark and grass, blended
  by the simulation's season weights; sparse winter canopy cover,
  snow cover on the swing plank and grass, autumn leaf litter.
- Lake: vertical mirror of the painted upper rows with depth wobble,
  smear, ripple grain, sun glitter path and far-shore haze.
- Deterministic `paint`: same `(t, params, sim)` and same cache
  always produce identical bytes; fully opaque output.

### Simulation (`src/simulation/`)

- Season weights sum to 1, from `t`, `params.cycle`, `params.seasonMode`
  (0 = auto cycle, 1..4 = spring..winter held) and
  `params.seasonSpeed`.
- Preallocated state, no per-frame allocation of state arrays or
  objects; fish and butterfly appear in fixed windows; ripples are
  filled in place; sparkles twinkle on the water; the swing angle is
  a 4.5s pendulum plus a small wind term.
- Pure functions of time: seeking to the same `t` always yields the
  same state.

### Rendering (`src/rendering/`)

- Dot grid stable across frames for fixed settings and size.
- Luminance maps linearly onto radius (`minRadius..radius`) and
  opacity (`alphaFloor..1`, times `dotOpacity`).
- Grade, dither (Bayer 2/4/8, anchored on the grid cell) and palette
  quantization behave identically in the CPU and GPU paths by
  construction of shared formulas.
- Haze (separable blur, mixed back towards the dot image), bloom
  (threshold extract, blur, combine) and vignette are no-ops at
  zero strength. WebGL failures fall back to Canvas 2D.

### Post-processing

Grade → dither/palette → dots → haze → bloom → composite, in that
order, on both paths (the CPU path applies grade, dither and palette
inside `paintDotsToBuffer`; haze, bloom, glow and vignette are
GPU-only effects and are documented as such in the README — the
offline PNG path does not apply them).

### Animation

One clock, one loop, one timestamp per frame for every system.
Loop wrap by modulo. Speed multiplies elapsed time. Seeking wraps
into `[0, cycle)` when looping is on and renders the target frame
immediately. The fps cap skips draws, never clock time.

### Performance

- Scene buffer stays small (400x497 after Stage 1) and is upscaled by the renderer.
- Scene static fields are cached per size; simulation state is
  preallocated; the WebGL dot geometry is cached per output size and
  spacing; no texture is reallocated per frame while the scene size
  is unchanged.
- Engine stats (`fps`, `frameMs`) are exponential moving averages;
  the dot count is counted arithmetically from the grid rule, never
  by allocating a grid per frame.

## Phases and acceptance evidence

All phases were built and verified in this codebase. Commands were
run in the project root; counts below are the verified results.

1. **Types, config, clock** (`src/engine/types.ts`, `config.ts`,
   `clock.ts`). Done. Acceptance: the modules import in Node tests
   with no DOM dependency.
2. **Simulation** (`src/simulation/`). Done. Acceptance: 28 tests in
   `tests/unit/simulation.test.ts` pass.
3. **Scene** (`src/scene/`). Done. Acceptance: 33 tests in
   `tests/unit/scene.test.ts` pass, including determinism, full
   opacity, and rebuild-on-resize.
4. **Rendering** (`src/rendering/`). Done. Acceptance: 48 tests in
   `tests/rendering/rendering.test.ts` pass.
5. **Engine** (`src/engine/engine.ts`, `index.ts`). Done. Acceptance:
   `buildFrame` is DOM-free and tested (see phase 8); the engine
   falls back to Canvas 2D when WebGL construction fails.
6. **Application UI** (`src/app/App.tsx`, `controls.tsx`,
   `styles.css`, `main.tsx`). Done. Picture-first layout, transport
   bar, collapsible Tune panel, stats HUD, fullscreen, resolution
   select. Every control calls into the engine; no dead controls.
   Acceptance: `npm run build` succeeds (see phase 8).
7. **Worker and export** (`src/workers/SceneWorker.ts`,
   `src/export/exporter.ts`, `scripts/render-frames.mjs`). Done.
   Acceptance: the worker typechecks under `tsc --noEmit` and
   bundles as an ES module (verified with a throwaway bundle in
   `/tmp`); `recordWebM` rejects clearly without MediaRecorder
   (tested); the render script ran and produced four valid PNGs
   (see phase 8).
8. **Tests, typecheck, build, offline renders.** Done and verified
   together:
   - `npm test`: 4 test files, **117 tests passed** (48 rendering,
     28 simulation, 33 scene, 8 engine).
   - `npx tsc --noEmit`: passes with no errors.
   - `npm run build`: succeeds; `dist/` contains `index.html` plus
     one JS bundle (~292 kB, ~92 kB gzip) and one CSS bundle.
   - `node scripts/render-frames.mjs --out /tmp/dotmatrix-renders`:
     wrote `spring.png` (54,242 bytes), `summer.png` (52,327 bytes),
     `autumn.png` (55,156 bytes), `winter.png` (59,481 bytes), all
     288x332, PNG signature `89504e470d0a1a0a`, colour type 6 (RGBA).

## Testing list

- `tests/unit/simulation.test.ts` (28): season weights, wind,
  leaves, snow, fish, butterfly, sparkles, ripples, swing angle,
  determinism and preallocation.
- `tests/unit/scene.test.ts` (33): geometry helpers, palettes,
  canopy/meadow fields, `LakesideScene` determinism, opacity,
  resize/dispose behaviour.
- `tests/rendering/rendering.test.ts` (48): dot coverage and grid,
  grading, dithering, palettes, CPU dot rasterizer, framebuffer and
  texture helpers.
- `tests/unit/engine.test.ts` (8): `buildFrame` determinism, held
  summer vs held winter difference, full opacity, buffer length on
  resize, settings sensitivity; `ffmpegCommand` exact format with
  and without the scale filter; `recordWebM` rejection when
  `MediaRecorder` is absent. No DOM is mocked: the engine itself is
  not instantiated in tests (it needs a canvas); the DOM-free frame
  pipeline is tested instead.

## Development rules

- **Own code only.** Every module in this project was written for
  this project. No code was copied from any other project or
  reference implementation; general techniques (Bezier curves,
  noise fields, sine wind/water motion) were re-implemented here.
- **Determinism.** Scene painting, simulation and the CPU dot
  rasterizer are pure functions of their inputs. The same inputs
  always produce identical bytes; tests assert this.
- **No placeholders.** Every exported function and every UI control
  works. Where a capability is unavailable (MediaRecorder,
  `captureStream`, PNG sequences), the code reports that plainly
  instead of pretending.
- **No silent fallbacks that change meaning.** The WebGL→Canvas
  fallback is recorded as `rendererKind` and shown in the UI badge
  and stats HUD. The worker is optional and nothing depends on it.
- **Files are owned by their layer.** The application layer only
  creates or modifies `src/engine/engine.ts`, `src/engine/index.ts`,
  `src/app/*`, `src/workers/SceneWorker.ts`, `src/export/exporter.ts`,
  `scripts/render-frames.mjs`, `README.md`,
  `docs/IMPLEMENTATION_PLAN.md` and `tests/unit/engine.test.ts`;
  nothing under `src/utils/`, `src/simulation/`, `src/scene/`,
  `src/rendering/`, the other tests, or the build configuration was
  modified by the application layer.
