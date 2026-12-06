/** Swing pendulum and seat pose. Units are whatever the caller uses
 * for the anchor (pixels or normalised), consistently throughout. */
import { clamp01, TAU } from "../../utils/math";
import type { Pt } from "./Branch";

export const SWING_PERIOD = 4.5;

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
