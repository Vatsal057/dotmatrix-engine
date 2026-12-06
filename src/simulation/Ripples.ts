/**
 * Water ripples. Coordinates are NORMALISED [0, 1].
 *
 * Events are reconstructed deterministically from t and fixed hash
 * schedules — never accumulated from caller state. Fish events use the
 * same leap schedule as Fish.ts (entry every 8 s, at the leap's end
 * position); leaf events reuse each leaf's deterministic fall cycle
 * from Leaves.ts, so a leaf's ripple starts exactly when it lands.
 *
 * `rippleEvents` treats the incoming fish/leaves coordinates as being in
 * the same units as `w`/`h` (pixels when w,h are the buffer size,
 * normalised when w = h = 1, the default). The simulation layer passes
 * the buffer size so the returned events are normalised.
 */
import type { FishState, LeafState, RippleEvent } from "../engine/types";
import { hash1 } from "../utils/hash";
import { clamp01, mod } from "../utils/math";
import { FISH_DURATION, FISH_PERIOD, FISH_WATER_Y } from "./Fish";
import { leafCycleParams } from "./Leaves";

export const MAX_RIPPLES = 6;
export const RIPPLE_LIFETIME = 2.5;
const RIPPLE_SPEED = 0.055;
const RIPPLE_SIGMA = 0.022;

function makeEvent(): RippleEvent {
  return { x: 0, y: 0, startTime: 0, maxRadius: 0, strength: 0 };
}

function copyEvent(dst: RippleEvent, src: RippleEvent): void {
  dst.x = src.x;
  dst.y = src.y;
  dst.startTime = src.startTime;
  dst.maxRadius = src.maxRadius;
  dst.strength = src.strength;
}

/** Scratch event used for in-place sorting; module-level, never per-frame. */
const SWAP: RippleEvent = makeEvent();

/**
 * Fill `out` (capacity MAX_RIPPLES) in place with the active ripple
 * events at time t, newest first; remaining slots are zeroed.
 * Returns the number of active events. No allocation.
 */
export function fillRippleEvents(
  out: RippleEvent[],
  t: number,
  fish: FishState | null,
  leaves: readonly LeafState[],
  w = 1,
  h = 1,
): number {
  let count = 0;

  const consider = (candidate: RippleEvent): void => {
    if (count < MAX_RIPPLES) {
      copyEvent(out[count], candidate);
      count++;
      return;
    }
    // Keep only the newest events: replace the oldest slot if newer.
    let oldest = 0;
    for (let i = 1; i < count; i++) {
      if (out[i].startTime < out[oldest].startTime) oldest = i;
    }
    if (candidate.startTime > out[oldest].startTime) copyEvent(out[oldest], candidate);
  };

  // Fish splash: one event per leap, starting when the fish re-enters.
  if (fish) {
    const leapIndex = Math.floor(t / FISH_PERIOD);
    const entryTime = leapIndex * FISH_PERIOD + FISH_DURATION;
    if (t >= entryTime - 0.26 && t <= entryTime + RIPPLE_LIFETIME) {
      const endNorm = 0.3 + 0.25 * hash1(leapIndex, 707) + 0.18;
      consider({ x: endNorm, y: FISH_WATER_Y, startTime: entryTime, maxRadius: 0.09, strength: 0.9 });
    }
    // The previous leap's ripple may still be alive early in this leap.
    const prevEntry = entryTime - FISH_PERIOD;
    if (t <= prevEntry + RIPPLE_LIFETIME && t >= prevEntry) {
      const prevEnd = 0.3 + 0.25 * hash1(leapIndex - 1, 707) + 0.18;
      consider({ x: prevEnd, y: FISH_WATER_Y, startTime: prevEntry, maxRadius: 0.09, strength: 0.9 });
    }
  }

  // Leaves landing on water.
  const scaleX = w > 0 ? w : 1;
  const scaleY = h > 0 ? h : 1;
  for (let i = 0; i < leaves.length; i++) {
    const leaf = leaves[i];
    if (!leaf.landed || !leaf.onWater) continue;
    const { offset, fallDuration, total } = leafCycleParams(i);
    const local = mod(t + offset, total);
    const age = local - fallDuration;
    if (age < 0 || age > RIPPLE_LIFETIME) continue;
    consider({
      x: leaf.x / scaleX,
      y: leaf.y / scaleY,
      startTime: t - age,
      maxRadius: 0.06,
      strength: 0.55,
    });
  }

  // In-place insertion sort, newest first, by copying fields (no swaps
  // of object identity, so reused slots keep their identity).
  for (let i = 1; i < count; i++) {
    copyEvent(SWAP, out[i]);
    let j = i - 1;
    while (j >= 0 && out[j].startTime < SWAP.startTime) {
      copyEvent(out[j + 1], out[j]);
      j--;
    }
    copyEvent(out[j + 1], SWAP);
  }

  // Zero the unused slots so stale events never leak into the next frame.
  for (let i = count; i < out.length && i < MAX_RIPPLES; i++) {
    out[i].x = 0;
    out[i].y = 0;
    out[i].startTime = t;
    out[i].maxRadius = 0;
    out[i].strength = 0;
  }
  return count;
}

/** Active ripple events at time t, newest first, at most MAX_RIPPLES. */
export function rippleEvents(
  t: number,
  fish: FishState | null,
  leaves: readonly LeafState[],
  w = 1,
  h = 1,
): RippleEvent[] {
  const scratch: RippleEvent[] = [];
  for (let i = 0; i < MAX_RIPPLES; i++) scratch.push(makeEvent());
  const count = fillRippleEvents(scratch, t, fish, leaves, w, h);
  const result: RippleEvent[] = [];
  for (let i = 0; i < count; i++) {
    const e = scratch[i];
    result.push({ x: e.x, y: e.y, startTime: e.startTime, maxRadius: e.maxRadius, strength: e.strength });
  }
  return result;
}

/** Ripple strength at a normalised point: expanding rings, decaying with age. */
export function rippleStrengthAt(
  x: number,
  y: number,
  t: number,
  events: readonly RippleEvent[],
): number {
  let sum = 0;
  for (let i = 0; i < events.length; i++) {
    const e = events[i];
    const age = t - e.startTime;
    if (age < 0 || age > RIPPLE_LIFETIME || e.strength <= 0) continue;
    const radius = Math.min(age * RIPPLE_SPEED, e.maxRadius);
    const dx = x - e.x;
    const dy = y - e.y;
    const dist = Math.sqrt(dx * dx + dy * dy);
    const diff = dist - radius;
    const ring = Math.exp(-(diff * diff) / (2 * RIPPLE_SIGMA * RIPPLE_SIGMA));
    const decay = 1 - age / RIPPLE_LIFETIME;
    sum += e.strength * ring * decay;
  }
  return clamp01(sum);
}

/** Small background sine-wave shimmer, in [0, ~0.11]. */
export function continuousRipple(x: number, y: number, t: number): number {
  const a = Math.sin((x * 1.5 + y * 1.0) * 6.283185307179586 - t * 1.2);
  const b = Math.sin((x * 3.0 - y * 2.0) * 6.283185307179586 + t * 0.7);
  return clamp01(0.05 + 0.04 * a + 0.02 * b);
}
