# Dot Matrix Engine

A reusable browser-based procedural dot-matrix animation engine. A
procedural lakeside scene (tree, swing, lake, grass bank, four seasons)
is painted into a small RGBA buffer, then rendered as circular dots —
via WebGL 2 when available, with a Canvas 2D fallback that uses the
same CPU dot rasterizer as the offline export path.

This is an original procedural impression. It does not reproduce any
reference image exactly, and no closeness to any reference is claimed.

## Run

```sh
npm install
npm run dev      # Vite dev server
npm run build    # tsc --noEmit && vite build
npm test         # vitest run
node scripts/render-frames.mjs [--out renders] [--width N] [--height N] [--times "t1,t2,..."] [--spacing N] [--radius N]
```

The render script needs no browser and no added dependency: it loads
the TypeScript scene, simulation and dot sources with Node's built-in
type stripping plus a small resolve hook (registered from inside the
script) for the sources' extensionless relative imports, and writes
`spring.png`, `summer.png`, `autumn.png`, `winter.png` with a minimal
PNG encoder in the script. If the sources cannot be loaded it exits
with an error and writes nothing.

## Renders

Offline renders from the new engine code, generated with
`node scripts/render-frames.mjs`. They are 400x497 stills from the
CPU dot path, not browser screenshots. Summer, autumn, winter and
spring, in that order:

![Summer render](renders/summer.png)
![Autumn render](renders/autumn.png)
![Winter render](renders/winter.png)
![Spring render](renders/spring.png)

## Architecture: two independent systems

1. **Picture production (scene + simulation).** `src/scene/` paints an
   RGBA buffer and knows nothing about dots. `src/simulation/` computes
   one preallocated `SimulationState` per frame purely from simulation
   time: season weights, wind, leaves, snow, fish, butterfly, sparkles,
   ripples and the swing angle. The scene painter combines cached
   static fields (tree geometry, canopy, meadow, glow) with that state.
   Both are DOM-free and deterministic for fixed inputs.
2. **Dot rendering.** `src/rendering/` turns an RGBA buffer into dots:
   colour grading, Bayer dithering, palette quantization, circular dot
   coverage with a soft edge, then haze, bloom and a vignette composite.
   `WebGLRenderer` does this on the GPU (instanced dots, one draw call).
   `CanvasFallback` does it on the CPU with `paintDotsToBuffer`, the
   same function the offline export path uses, so an exported frame
   matches the fallback picture.

`src/engine/` joins the two: `DotMatrixEngine` owns a `Clock`, the
`LakesideScene`, a simulation, a fixed-size scene buffer and one
renderer, and drives a single `requestAnimationFrame` loop. It tries
WebGL 2 first and falls back to Canvas 2D if WebGL is unsupported or
a shader fails to compile.

`src/app/` is the demo UI (React). `src/export/` holds the offline
export helpers. `src/workers/SceneWorker.ts` paints frames off the
main thread using the same scene and simulation code; the engine does
not depend on it and the app does not use it yet.

## Controls

Picture first: the stage fills the main column, with a transport bar
underneath and a collapsible Tune panel (right sidebar on wide
screens, overlay sheet on narrow ones).

- **Transport:** Play/Pause, Restart, scrubber (dragging pauses scrub
  updates), time label, speed (0.25–4x), loop, frame cap
  (Uncapped/30/60), resolution (Fit/1280x720/1920x1080 — changes the
  canvas CSS size; the scene buffer stays at its logical size),
  fullscreen, stats HUD toggle (fps, frame ms, dot count, renderer,
  scene size).
- **Tune, Playback:** speed, loop, frame cap, fixed cycle display
  (21.13s).
- **Tune, Scene:** season (Auto cycle / Spring / Summer / Autumn /
  Winter held — a held season changes the picture immediately), wind,
  swing, water, particle density, season speed.
- **Tune, Look:** dot size (sets radius and min radius together, so
  dots stay uniform), spacing, dithering strength, dither size
  (2/4/8), palette mode, palette quantize, six palette colours,
  brightness, contrast, saturation.
- **Tune, Effects:** bloom intensity/threshold, glow, haze radius/
  strength, vignette, soft edge, opacity, background colour.
- **Tune, Export:** duration (2/4/8/15s), frame rate (12/24/30/60),
  frame width for the FFmpeg command (480/720/960). Buttons:
  **Export WebM** (records the on-screen canvas with MediaRecorder
  while the engine draws frames at the chosen rate; if MediaRecorder
  or `captureStream` is unavailable it reports that plainly instead of
  pretending), **Download PNG** (current frame at scene resolution via
  the offline dot path), **Copy FFmpeg command** (command text for
  assembling a numbered PNG sequence; this app does not write a PNG
  sequence). A status line reports progress and errors honestly.

Every control calls `engine.setSettings`, `engine.setParams`,
`seek`, or a renderer/export function. There are no dead controls.

## Honest limits

- WebGL shader compilation in a real browser was not verified in this
  environment (no browser was available here). If compilation fails
  at runtime the engine falls back to the Canvas 2D renderer, which
  uses the same dot code as offline export.
- The worker (`src/workers/SceneWorker.ts`) typechecks and bundles
  as an ES module, but was not exercised inside a real browser
  worker. It is optional: nothing in the engine or app depends on it.
- The season cycle is a procedural impression with measured timing
  only in the sense that the loop is 21.13s; visual closeness to any
  reference artwork is not claimed.
- Export WebM records the on-screen canvas at its current size; the
  frame-width select applies to the FFmpeg command only. The PNG
  download is at scene resolution (400x497 by default), not at the
  export width.
- Bloom, glow, haze and vignette are WebGL-only effects: under the
  Canvas 2D fallback those four sliders change stored settings but
  have no visible effect, because the CPU dot path applies grading,
  dithering, palette quantization and dots only. The fallback is
  shown in the header badge whenever it is in use.

## File map

```
index.html                      App shell, loads src/app/main.tsx
vite.config.ts                  React plugin, base "./", worker format "es"
src/engine/
  types.ts                      SceneParams, RenderSettings, SimulationState, EngineStats
  config.ts                     LOOP_DURATION, defaults, defaultRenderSettings()
  clock.ts                      Clock: play/pause/seek/setSpeed/tick/advance
  engine.ts                     DotMatrixEngine + pure buildFrame()
  index.ts                      Engine layer public surface
src/simulation/                 Season, wind, leaves, snow, fish, butterfly, ripples, sparkles
src/scene/                      LakesideScene + geometry + materials
src/rendering/                  DotMask (CPU dots), Dithering, Palette, WebGLRenderer,
                                CanvasFallback, Framebuffer, TextureManager, shaders
src/app/
  main.tsx                      Entry point, no StrictMode (engine must be created once)
  App.tsx                       Stage, transport, stats HUD, Tune panel, export UI
  controls.tsx                  SliderRow, SelectRow, CheckRow, ColorRow, Section
  styles.css                    Dark, minimal, picture-first styles
src/workers/SceneWorker.ts      Optional off-thread painter (paint request/response)
src/export/exporter.ts          renderOfflineFrames, ffmpegCommand, recordWebM
scripts/render-frames.mjs       Offline PNG stills, no browser, no new dependencies
tests/unit/                     scene, simulation, engine tests
tests/rendering/                rendering tests
docs/IMPLEMENTATION_PLAN.md     Full plan, phases and acceptance evidence
```
