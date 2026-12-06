/**
 * Simulation assembly: one preallocated SimulationState, filled in place
 * from simulation time t only. The same state object (and the same
 * arrays/objects inside it) is returned on every call.
 *
 * Note on allocation: leafAt/snowflakeAt/sparkleAt/fishAt/butterflyAt
 * return fresh value objects by contract; update() copies their fields
 * into the preallocated state slots, so no state array or object is
 * ever reallocated or grown. Ripples are filled with no allocation at
 * all via fillRippleEvents.
 */
import type {
  ButterflyState,
  FishState,
  LeafState,
  RippleEvent,
  SceneParams,
  SeasonWeights,
  SimulationState,
  SnowState,
  SparkleState,
} from "../engine/types";
import { clamp01, TAU } from "../utils/math";
import { butterflyAt } from "./Butterfly";
import { fishAt } from "./Fish";
import { leafAt, leafLitterAmount, MAX_LEAVES } from "./Leaves";
import { fillRippleEvents, MAX_RIPPLES } from "./Ripples";
import { seasonWeightsAt } from "./Seasons";
import { snowAmount, snowflakeAt, MAX_SNOW } from "./Snow";
import { sparkleAt, MAX_SPARKLES } from "./Sparkles";
import { windStrengthAt } from "./Wind";

/** Sun glitter path centre, as a fraction of frame width: measured
 * from the reference frames (bright-patch centroid x = 0.30-0.32),
 * matching SUN_PATH_CENTRE_FRACTION in the water materials. */
export const SUN_GLITTER_X = 0.32;

/** Swing pendulum: 4.5 s period, amplitude from `swing`, plus a
 * wind term that mixes two slow sines scaled by the current (gusting)
 * wind strength, so the swing is nudged irregularly instead of by
 * one fixed extra sine. */
export function swingAngle(t: number, swingParam: number, windStrength: number): number {
  const amplitude = 0.03 + 0.06 * clamp01(swingParam);
  const wind = clamp01(windStrength);
  return (
    amplitude * Math.sin((TAU * t) / 4.5) +
    0.02 * wind * (0.6 * Math.sin(t * 0.7 + 1.2) + 0.4 * Math.sin(t * 1.3 + 0.5))
  );
}

function makeLeaf(): LeafState {
  return { x: 0, y: 0, angle: 0, alpha: 0, colour: [0, 0, 0], landed: false, onWater: false };
}
function makeSnow(): SnowState {
  return { x: 0, y: 0, size: 0, alpha: 0 };
}
function makeSparkle(): SparkleState {
  return { x: 0, y: 0, intensity: 0 };
}
function makeRipple(): RippleEvent {
  return { x: 0, y: 0, startTime: 0, maxRadius: 0, strength: 0 };
}

export interface Simulation {
  state: SimulationState;
  update(t: number, params: SceneParams, w: number, h: number): SimulationState;
}

export function createSimulation(): Simulation {
  const leaves: LeafState[] = [];
  for (let i = 0; i < MAX_LEAVES; i++) leaves.push(makeLeaf());
  const snowflakes: SnowState[] = [];
  for (let i = 0; i < MAX_SNOW; i++) snowflakes.push(makeSnow());
  const sparkles: SparkleState[] = [];
  for (let i = 0; i < MAX_SPARKLES; i++) sparkles.push(makeSparkle());
  const ripples: RippleEvent[] = [];
  for (let i = 0; i < MAX_RIPPLES; i++) ripples.push(makeRipple());
  const fish: FishState = { x: 0, y: 0, angle: 0, visible: false, splash: 0 };
  const butterfly: ButterflyState = { x: 0, y: 0, wing: 0, visible: false };

  const state: SimulationState = {
    weights: [0, 1, 0, 0],
    windStrength: 0,
    leaves,
    snowflakes,
    fish,
    butterfly,
    sparkles,
    ripples,
    snowAmount: 0,
    leafLitter: 0,
    swingAngle: 0,
  };

  function update(t: number, params: SceneParams, w: number, h: number): SimulationState {
    const weights = seasonWeightsAt(t, params);
    state.weights[0] = weights[0];
    state.weights[1] = weights[1];
    state.weights[2] = weights[2];
    state.weights[3] = weights[3];

    const windStrength = windStrengthAt(t, params.wind);
    state.windStrength = windStrength;
    state.swingAngle = swingAngle(t, params.swing, windStrength);
    state.snowAmount = snowAmount(weights);
    state.leafLitter = leafLitterAmount(weights);

    for (let i = 0; i < MAX_LEAVES; i++) {
      const src = leafAt(i, t, params, w, h);
      const dst = leaves[i];
      dst.x = src.x;
      dst.y = src.y;
      dst.angle = src.angle;
      dst.alpha = src.alpha;
      dst.colour[0] = src.colour[0];
      dst.colour[1] = src.colour[1];
      dst.colour[2] = src.colour[2];
      dst.landed = src.landed;
      dst.onWater = src.onWater;
    }

    for (let i = 0; i < MAX_SNOW; i++) {
      const src = snowflakeAt(i, t, params, w, h);
      const dst = snowflakes[i];
      dst.x = src.x;
      dst.y = src.y;
      dst.size = src.size;
      dst.alpha = src.alpha;
    }

    const fishSrc = fishAt(t, params, w, h);
    fish.x = fishSrc.x;
    fish.y = fishSrc.y;
    fish.angle = fishSrc.angle;
    fish.visible = fishSrc.visible;
    fish.splash = fishSrc.splash;

    const butterflySrc = butterflyAt(t, params, w, h);
    butterfly.x = butterflySrc.x;
    butterfly.y = butterflySrc.y;
    butterfly.wing = butterflySrc.wing;
    butterfly.visible = butterflySrc.visible;

    for (let i = 0; i < MAX_SPARKLES; i++) {
      const src = sparkleAt(i, t, w, h, SUN_GLITTER_X);
      const dst = sparkles[i];
      dst.x = src.x;
      dst.y = src.y;
      dst.intensity = src.intensity;
    }

    fillRippleEvents(ripples, t, fish, leaves, w, h);

    return state;
  }

  return { state, update };
}

// Re-exports for scene code.
export { seasonWeights, seasonName, seasonWeightsAt } from "./Seasons";
export {
  windDisplacement,
  windGust,
  windStrengthAt,
  swayPhase,
  canopySwayPx,
  breezeShimmer,
} from "./Wind";
export { leafAt, leafLitterAmount, leafCycleParams, MAX_LEAVES } from "./Leaves";
export { snowflakeAt, snowAmount, MAX_SNOW } from "./Snow";
export { fishAt, FISH_PERIOD, FISH_DURATION, FISH_WATER_Y } from "./Fish";
export { butterflyAt, BUTTERFLY_WINDOW, BUTTERFLY_WINDOW_FRACTION } from "./Butterfly";
export {
  rippleEvents,
  rippleStrengthAt,
  continuousRipple,
  fillRippleEvents,
  MAX_RIPPLES,
  RIPPLE_LIFETIME,
} from "./Ripples";
export { sparkleAt, MAX_SPARKLES } from "./Sparkles";
export type {
  ButterflyState,
  FishState,
  LeafState,
  RippleEvent,
  Rgb,
  SceneParams,
  SeasonWeights,
  SimulationState,
  SnowState,
  SparkleState,
} from "../engine/types";
