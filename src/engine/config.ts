/** Defaults. One place for every tunable that ships with the app. */
import type { RenderSettings, SceneParams } from "./types";

export const LOOP_DURATION = 21.13;

export const DEFAULT_SCENE_PARAMS: SceneParams = {
  cycle: LOOP_DURATION,
  seasonMode: 0,
  wind: 0.5,
  swing: 0.5,
  water: 0.6,
  particles: 0.7,
  seasonSpeed: 1,
};

/**
 * Logical scene buffer size. Aspect 400/497 = 0.805 matches the
 * reference active area (720x892, aspect 0.807); with spacing 3.0
 * this gives ~133 dot columns at 720px display width. The dot
 * renderer upscales; keep this small for CPU cost.
 */
export const DEFAULT_SCENE_WIDTH = 400;
export const DEFAULT_SCENE_HEIGHT = 497;

export function defaultRenderSettings(): RenderSettings {
  return {
    spacing: 3.0,
    radius: 1.05,
    minRadius: 1.05,
    dotOpacity: 1,
    alphaFloor: 1,
    softEdge: 0.25,
    glow: 0,
    vignette: 0,
    background: "#101418",
    brightness: 0,
    contrast: 1,
    saturation: 1.05,
    ditherStrength: 0,
    ditherSize: 8,
    paletteQuantize: false,
    palette: ["#101418", "#3a5a3a", "#7aa35a", "#c98a4b", "#e8eef7", "#ffffff"],
    paletteMode: false,
    bloomThreshold: 0.75,
    bloomIntensity: 0,
    hazeRadius: 0,
    hazeStrength: 0,
  };
}
