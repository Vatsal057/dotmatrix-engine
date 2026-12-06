/** Public surface of the engine layer. */
export { DotMatrixEngine, buildFrame } from "./engine";
export type { EngineOptions, RendererKind } from "./engine";
export { Clock } from "./clock";
export {
  DEFAULT_SCENE_HEIGHT,
  DEFAULT_SCENE_WIDTH,
  DEFAULT_SCENE_PARAMS,
  LOOP_DURATION,
  defaultRenderSettings,
} from "./config";
export type {
  EngineStats,
  RenderSettings,
  Scene,
  SceneParams,
  SeasonWeights,
  SimulationState,
} from "./types";
