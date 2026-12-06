/** Swing pendulum and seat pose. Units are whatever the caller uses
 * for the anchor (pixels or normalised), consistently throughout. */
import { clamp01, TAU } from "../../utils/math";
import type { Pt } from "./Branch";

export const SWING_PERIOD = 4.5;

/**
 * Stage 4 swing dimensions (scene-buffer fractions / pixels).
 * The seat is ~24% of the scene width (plankHalf 0.12 * width), so
 * it survives the 3px dot grid; the rope is painted as a dark halo
 * with a light core, both wide enough that at least one dot centre
 * falls inside the core on every row (see LakesideScene).
 */
export const SWING_ROPE_LENGTH_FRACTION = 0.43;
export const SWING_PLANK_HALF_FRACTION = 0.12;
/** Scene-buffer half-widths in pixels for the swing paint. */
export const SWING_ROPE_HALO_HALF = 2.4;
export const SWING_ROPE_CORE_HALF = 1.6;
export const SWING_SEAT_HALF = 3.2;
/** Rope colours: dark halo reads against bright sky, light tan core
 * reads against dark foliage and water. */
export const SWING_ROPE_HALO: [number, number, number] = [0.1, 0.08, 0.05];
export const SWING_ROPE_CORE: [number, number, number] = [0.8, 0.64, 0.38];
/** Winter rope core: paler, as in the reference winter frames. */
export const SWING_ROPE_CORE_SNOW: [number, number, number] = [0.9, 0.88, 0.82];

/**
 * Pendulum angle in radians. Amplitude 0.03 + 0.06 * swingParam with a
 * 4.5 s period, plus a small slower wind term. With windStrength 0 the
 * result is exactly periodic with period 4.5 s.
 */
export function swingAngle(t: number, swingParam: number, windStrength: number): number {
  const amp = 0.03 + 0.06 * clamp01(swingParam);
  const pendulum = amp * Math.sin((t * TAU) / SWING_PERIOD);
  const wind = Math.sin((t * TAU) / 7.3 + 1.2) * windStrength * 0.01;
  return pendulum + wind;
}

export interface SwingPose {
  ropeA: Pt;
  ropeB: Pt;
  seatA: Pt;
  seatB: Pt;
  seatCentre: Pt;
}

/**
 * Seat pose for a swing hanging from `anchor`. Two ropes run from two
 * close anchor points (offset from the anchor by plankHalf * 0.9
 * perpendicular to the rope) to the two seat ends; the seat is a
 * rotated segment around `seatCentre`, perpendicular to the rope.
 */
export function swingPose(
  anchor: Pt,
  ropeLength: number,
  angle: number,
  plankHalf: number,
): SwingPose {
  const dx = Math.sin(angle);
  const dy = Math.cos(angle);
  // Seat centre hangs ropeLength from the anchor, along the rope.
  const seatCentre: Pt = [anchor[0] + ropeLength * dx, anchor[1] + ropeLength * dy];
  // Seat axis is perpendicular to the rope.
  const px = dy;
  const py = -dx;
  const seatA: Pt = [seatCentre[0] - px * plankHalf, seatCentre[1] - py * plankHalf];
  const seatB: Pt = [seatCentre[0] + px * plankHalf, seatCentre[1] + py * plankHalf];
  const off = plankHalf * 0.9;
  const ropeA: Pt = [anchor[0] - px * off, anchor[1] - py * off];
  const ropeB: Pt = [anchor[0] + px * off, anchor[1] + py * off];
  return { ropeA, ropeB, seatA, seatB, seatCentre };
}
