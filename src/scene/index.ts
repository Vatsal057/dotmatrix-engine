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
export type { TreeGeometry } from "./geometry/Tree";

export { swingAngle, swingPose, SWING_PERIOD } from "./geometry/Swing";
export type { SwingPose } from "./geometry/Swing";

export { bankTopY, waterlineY, meadowFields, WATER_Y } from "./geometry/Meadow";
export type { MeadowFields } from "./geometry/Meadow";

export { FOLIAGE_PALETTES, blendFoliagePalette, foliageShade } from "./materials/Foliage";
export type { FoliagePalette } from "./materials/Foliage";

export { BARK_PALETTES, blendBarkPalette, barkShade } from "./materials/Bark";
export type { BarkPalette } from "./materials/Bark";

export { GRASS_PALETTES, blendGrassPalette, grassShade } from "./materials/Grass";
export type { GrassPalette } from "./materials/Grass";

export {
  WATER_PALETTES,
  blendWaterPalette,
  waterBase,
  rippleGrain,
  glitterStrength,
  SKY_PALETTES,
  blendSkyPalette,
} from "./materials/Water";
export type { WaterPalette, SkyPalette } from "./materials/Water";
