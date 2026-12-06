/** Public surface of the scene module.
 *
 * The app layer needs the scene itself plus the geometry / palette
 * helpers for previews and debugging. Sky palettes live in
 * materials/Water.ts alongside the water palettes.
 */
export { LakesideScene } from "./LakesideScene";

export { quadBezier, cubicBezier, segDist, branchDistanceField } from "./geometry/Branch";
export type { Pt } from "./geometry/Branch";

export { generateTree, treePolylinesPx, canopyFields } from "./geometry/Tree";
export type { TreeGeometry, FoliageCluster } from "./geometry/Tree";

export {
  swingAngle,
  swingPose,
  SWING_PERIOD,
  SWING_ROPE_LENGTH_FRACTION,
  SWING_PLANK_HALF_FRACTION,
  SWING_ROPE_HALO_HALF,
  SWING_ROPE_CORE_HALF,
  SWING_SEAT_HALF,
  SWING_ROPE_HALO,
  SWING_ROPE_CORE,
  SWING_ROPE_CORE_SNOW,
} from "./geometry/Swing";
export type { SwingPose } from "./geometry/Swing";

export { bankTopY, waterlineY, meadowFields, WATER_Y } from "./geometry/Meadow";
export type { MeadowFields } from "./geometry/Meadow";

export {
  computeShaftField,
  computeShadowField,
  rayDensity,
  SUN_RAY_STEP_X,
  SUN_RAY_STEP_Y,
} from "./lighting";

export { FOLIAGE_PALETTES, blendFoliagePalette, foliageShade, sunlitLeafColour } from "./materials/Foliage";
export type { FoliagePalette } from "./materials/Foliage";

export { BARK_PALETTES, blendBarkPalette, barkShade, woodSnowAmount } from "./materials/Bark";
export type { BarkPalette } from "./materials/Bark";

export {
  GRASS_PALETTES,
  blendGrassPalette,
  grassShade,
  grassShadeModulated,
  snowAccumulation,
  sunlitGrassColour,
} from "./materials/Grass";
export type { GrassPalette } from "./materials/Grass";

export {
  WATER_PALETTES,
  blendWaterPalette,
  waterBase,
  rippleGrain,
  glitterStrength,
  SUN_PATH_CENTRE_FRACTION,
  reflectionSourceY,
  reflectionStrength,
  waterHazeAmount,
  sampleReflectedColour,
  makeWaterRippleFields,
  waterRippleSamples,
  rippleOffsetFromSamples,
  rippleSurfaceFromSamples,
  sunPathGlow,
  SKY_PALETTES,
  blendSkyPalette,
} from "./materials/Water";
export type { WaterPalette, SkyPalette, WaterRippleFields } from "./materials/Water";
