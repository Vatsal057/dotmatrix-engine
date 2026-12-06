/** Lakeside scene: viewer under a large tree, swing in the middle,
 * sun off-frame upper-left (glow / glitter / shafts only, no sun disc),
 * a lake band, and a grass bank foreground.
 *
 * Layout in normalised coords (origin top-left, y in [-0.5, 0.5],
 * x in [-aspect/2, aspect/2]): canopy bleeding off the top, trunk at
 * the far right, lake from WATER_Y (0.1) to the grass bank top (~0.30),
 * grass bank below that.
 *
 * `prepare` builds every static field once per size. `paint` is a pure
 * function of (t, params, sim) for a fixed cache: it only combines
 * cached fields with arithmetic and writes into the caller's `out`.
 * No large arrays are allocated per frame. This is a close procedural
 * impression, never an exact reproduction of any reference image.
 */
import type { Rgb, Scene, SceneParams, SeasonWeights, SimulationState } from "../engine/types";
import { clamp, clamp01, lerp, smoothstep } from "../utils/math";
import { makeFbmField, makeNoiseField } from "../utils/noise";
import { blendRgb } from "../utils/interpolation";
import { branchDistanceField, type Pt } from "./geometry/Branch";
import { canopyFields, generateTree, treePolylinesPx, type TreeGeometry } from "./geometry/Tree";
import { swingPose } from "./geometry/Swing";
import { bankTopY, meadowFields, waterlineY, type MeadowFields } from "./geometry/Meadow";
import { blendFoliagePalette, foliageShade } from "./materials/Foliage";
import { barkShade, blendBarkPalette } from "./materials/Bark";
import { blendGrassPalette, grassShade } from "./materials/Grass";
import {
  blendSkyPalette,
  blendWaterPalette,
  glitterStrength,
  rippleGrain,
  waterBase,
} from "./materials/Water";

interface SceneCache {
  w: number;
  h: number;
  aspect: number;
  geom: TreeGeometry;
  woodDist: Float32Array;
  woodHalf: Float32Array;
  trunkDist: Float32Array;
  trunkHalf: Float32Array;
  crown: Float32Array;
  curtain: Float32Array;
  foliageTex: Float32Array;
  cloud: Float32Array;
  glow: Float32Array;
  shadowMask: Float32Array;
  meadow: MeadowFields;
  bankY: Float32Array;
  treelineTop: Float32Array;
}

function toByte(v: number): number {
  const c = clamp01(v);
  return Math.round(c * 255);
}

export class LakesideScene implements Scene {
  readonly id = "lakeside";
  readonly name = "Lakeside";
  private cache: SceneCache | null = null;

  prepare(w: number, h: number): void {
    if (w <= 0 || h <= 0) {
      this.cache = null;
      return;
    }
    const aspect = w / h;
    const geom = generateTree(aspect, 20261206);
    const { trunk, branches } = treePolylinesPx(geom, w, h);
    const trunkWidthsPx: [number, number] = [geom.trunkWidths[0] * h, geom.trunkWidths[1] * h];
    const branchWidthsPx: [number, number][] = geom.branchWidths.map(
      ([a, b]): [number, number] => [a * h, b * h],
    );
    const allPolylines: Pt[][] = [trunk, ...branches];
    const allWidths: [number, number][] = [trunkWidthsPx, ...branchWidthsPx];
    const wood = branchDistanceField(w, h, allPolylines, allWidths);
    const trunkField = branchDistanceField(w, h, [trunk], [trunkWidthsPx]);
    const canopy = canopyFields(w, h, geom);
    const foliageTex = makeFbmField(w, h, 14, 881, 3);
    const cloud = makeNoiseField(w, h, 52, 26, 882);
    const meadow = meadowFields(w, h);

    // Sun glow: sun is off-frame upper-left; glow is distance falloff.
    const glow = new Float32Array(w * h);
    const sunX = -0.62 * aspect;
    const sunY = -0.58;
    const sigma = 0.42;
    for (let y = 0; y < h; y++) {
      const ny = (y + 0.5) / h - 0.5;
      for (let x = 0; x < w; x++) {
        const nx = ((x + 0.5) / w - 0.5) * aspect;
        const dx = nx - sunX;
        const dy = ny - sunY;
        glow[y * w + x] = Math.exp(-(dx * dx + dy * dy) / (2 * sigma * sigma));
      }
    }

    // Tree shadow blob on the grass, dappled by meadow shadow noise.
    const shadowMask = new Float32Array(w * h);
    const shCx = 0.02 * aspect;
    const shCy = 0.39;
    const shRx = 0.38 * aspect;
    const shRy = 0.1;
    for (let y = 0; y < h; y++) {
      const ny = (y + 0.5) / h - 0.5;
      for (let x = 0; x < w; x++) {
        const idx = y * w + x;
        const nx = ((x + 0.5) / w - 0.5) * aspect;
        const dx = (nx - shCx) / shRx;
        const dy = (ny - shCy) / shRy;
        const e = dx * dx + dy * dy;
        const blob = clamp01((1.15 - e) / 0.35);
        shadowMask[idx] = blob * (0.5 + 0.5 * meadow.shadow[idx]);
      }
    }

    const bankY = new Float32Array(w);
    for (let x = 0; x < w; x++) {
      const nx = ((x + 0.5) / w - 0.5) * aspect;
      bankY[x] = (bankTopY(nx, aspect) + 0.5) * h;
    }

    // Distant treeline top per column (normalised y), just above the water.
    const treelineTop = new Float32Array(w);
    for (let x = 0; x < w; x++) {
      const n =
        0.5 +
        0.28 * Math.sin(x * 0.021 + 0.7) +
        0.18 * Math.sin(x * 0.047 + 2.1) +
        0.1 * Math.sin(x * 0.11 + 4.0);
      treelineTop[x] = waterlineY() - 0.02 - 0.038 * clamp01(n);
    }

    this.cache = {
      w,
      h,
      aspect,
      geom,
      woodDist: wood.dist,
      woodHalf: wood.half,
      trunkDist: trunkField.dist,
      trunkHalf: trunkField.half,
      crown: canopy.crown,
      curtain: canopy.curtain,
      foliageTex,
      cloud,
      glow,
      shadowMask,
      meadow,
      bankY,
      treelineTop,
    };
  }

  dispose(): void {
    this.cache = null;
  }

  private ensureCache(w: number, h: number): SceneCache {
    if (!this.cache || this.cache.w !== w || this.cache.h !== h) {
      this.prepare(w, h);
    }
    // prepare() with valid sizes always sets the cache.
    return this.cache as SceneCache;
  }

  paint(
    out: Uint8ClampedArray,
    w: number,
    h: number,
    t: number,
    params: SceneParams,
    sim: SimulationState,
  ): void {
    if (w <= 0 || h <= 0) return;
    const time = Number.isFinite(t) ? t : 0;
    const cache = this.ensureCache(w, h);
    const weights: SeasonWeights = sim.weights ?? [0, 1, 0, 0];
    const windStrength = clamp01(sim.windStrength ?? 0);
    const waterActivity = clamp01(params?.water ?? 0.6);
    const snowAmount = clamp01(sim.snowAmount ?? 0);
    const leafLitter = clamp01(sim.leafLitter ?? 0);
    const snowCover = clamp01((snowAmount - 0.05) / 0.35);

    const foliagePal = blendFoliagePalette(weights);
    const barkPal = blendBarkPalette(weights);
    const grassPal = blendGrassPalette(weights);
    const waterPal = blendWaterPalette(weights);
    const skyPal = blendSkyPalette(weights);

    // Seasonal foliage cover: full in spring/summer/autumn, sparse in winter.
    const cover =
      weights[0] * 0.9 + weights[1] * 1.0 + weights[2] * 0.85 + weights[3] * 0.15;
    // Wind sway of the canopy, as an integer pixel shift of cached fields.
    const swayPx = Math.round(Math.sin(time * 0.85) * 1.2 * (0.3 + windStrength));

    const waterYpx = (waterlineY() + 0.5) * h;
    const sunGlitterX = Math.round(w * 0.06);

    // Swing pose, in pixels, from the simulation's swing angle.
    const geom = cache.geom;
    const aspect = cache.aspect;
    const anchorNorm = geom.attachments[0];
    const anchorPx: Pt = [
      (anchorNorm[0] / aspect + 0.5) * w,
      (anchorNorm[1] + 0.5) * h,
    ];
    const ropeLength = 0.34 * h;
    const plankHalf = Math.max(2, 0.055 * w);
    const pose = swingPose(anchorPx, ropeLength, sim.swingAngle ?? 0, plankHalf);
    const swingMinX = Math.floor(Math.min(pose.ropeA[0], pose.ropeB[0], pose.seatA[0], pose.seatB[0]) - 4);
    const swingMaxX = Math.ceil(Math.max(pose.ropeA[0], pose.ropeB[0], pose.seatA[0], pose.seatB[0]) + 4);
    const swingMinY = Math.floor(Math.min(pose.ropeA[1], pose.ropeB[1], pose.seatA[1], pose.seatB[1]) - 4);
    const swingMaxY = Math.ceil(Math.max(pose.ropeA[1], pose.ropeB[1], pose.seatA[1], pose.seatB[1]) + 4);

    const { crown, curtain, foliageTex, cloud, glow, shadowMask, meadow } = cache;
    const treelineDark: Rgb = [0.22, 0.3, 0.26];

    for (let y = 0; y < h; y++) {
      const ny = (y + 0.5) / h - 0.5;
      const row = y * w;
      for (let x = 0; x < w; x++) {
        const idx = row + x;
        const nx = ((x + 0.5) / w - 0.5) * aspect;
        let r: number;
        let g: number;
        let b: number;

        if (ny < waterlineY()) {
          // --- Sky gradient ---
          const tSky = clamp01((ny + 0.5) / 0.6);
          let sky: Rgb;
          if (tSky < 0.5) {
            sky = blendRgb(skyPal.skyTop, skyPal.skyMid, tSky * 2);
          } else {
            sky = blendRgb(skyPal.skyMid, skyPal.skyHor, (tSky - 0.5) * 2);
          }
          r = sky[0];
          g = sky[1];
          b = sky[2];
          // Sun glow (sun itself is off-frame, upper-left).
          const glowAmt = glow[idx] * 0.45;
          r += skyPal.sun[0] * glowAmt;
          g += skyPal.sun[1] * glowAmt;
          b += skyPal.sun[2] * glowAmt;
          // Clouds, upper sky only.
          if (ny < 0.02) {
            const cloudAmt = smoothstep(0.62, 0.78, cloud[idx]) * 0.4;
            const fade = clamp01((0.02 - ny) / 0.12);
            r = lerp(r, 0.96, cloudAmt * fade);
            g = lerp(g, 0.97, cloudAmt * fade);
            b = lerp(b, 0.99, cloudAmt * fade);
          }
          // Distant treeline haze along the far shore.
          const topY = cache.treelineTop[x];
          if (ny > topY) {
            const edge = smoothstep(topY, topY + 0.025, ny);
            const tex = foliageTex[idx];
            const treeCol = blendRgb(skyPal.skyHor, treelineDark, 0.78 + 0.22 * tex);
            const amt = edge * 0.7;
            r = lerp(r, treeCol[0], amt);
            g = lerp(g, treeCol[1], amt);
            b = lerp(b, treeCol[2], amt);
          }
          // --- Foliage (canopy + curtain), swayed in x ---
          // Density alone would be a solid slab: gate it with the
          // foliage texture so the canopy has organic gaps where the
          // sky shows through, denser in the middle, sparser at edges.
          const sx = clamp(x - swayPx, 0, w - 1);
          const sIdx = row + sx;
          const density = clamp01(crown[sIdx] * cover + curtain[sIdx] * cover * 0.85);
          const tex = foliageTex[idx];
          const presence =
            smoothstep(0.42, 0.72, tex + density * 0.35 - 0.12) * clamp01(density * 2.2);
          if (presence > 0.02) {
            const upness = clamp01(-ny / 0.5);
            const light = 0.3 + 0.55 * upness + 0.35 * tex;
            const leafCol = foliageShade(light, tex, foliagePal);
            // Rim light at the canopy top, from the upper-left sun.
            const rim = clamp01((-0.12 - ny) / 0.28) * 0.35 * presence;
            const fr = lerp(leafCol[0], skyPal.sun[0], rim);
            const fg = lerp(leafCol[1], skyPal.sun[1], rim);
            const fb = lerp(leafCol[2], skyPal.sun[2], rim);
            const alpha = presence * clamp01(0.55 + 0.45 * density);
            r = lerp(r, fr, alpha);
            g = lerp(g, fg, alpha);
            b = lerp(b, fb, alpha);
          }
          // --- Wood: branches sink behind dense foliage, trunk stays ---
          const woodDist = cache.woodDist[idx];
          const woodHalf = cache.woodHalf[idx];
          if (woodDist <= woodHalf) {
            const isTrunk = cache.trunkDist[idx] <= cache.trunkHalf[idx];
            const barkCol = barkShade(foliageTex[idx], barkPal, foliageTex[idx] > 0.5);
            if (isTrunk) {
              r = barkCol[0];
              g = barkCol[1];
              b = barkCol[2];
            } else {
              const branchAlpha = 1 - smoothstep(0.35, 0.65, density);
              if (branchAlpha > 0) {
                r = lerp(r, barkCol[0], branchAlpha);
                g = lerp(g, barkCol[1], branchAlpha);
                b = lerp(b, barkCol[2], branchAlpha);
              }
            }
          }
          // --- Swing (ropes + plank) ---
          if (x >= swingMinX && x <= swingMaxX && y >= swingMinY && y <= swingMaxY) {
            const ropeDistA = segDistLocal(x, y, pose.ropeA, pose.seatA);
            const ropeDistB = segDistLocal(x, y, pose.ropeB, pose.seatB);
            const plankDist = segDistLocal(x, y, pose.seatA, pose.seatB);
            if (ropeDistA <= 0.9 || ropeDistB <= 0.9) {
              r = 0.18;
              g = 0.13;
              b = 0.09;
            } else if (plankDist <= 2.0) {
              const plankCol = barkShade(0.6, barkPal, false);
              const pr = lerp(plankCol[0], 0.94, snowCover * 0.45);
              const pg = lerp(plankCol[1], 0.95, snowCover * 0.45);
              const pb = lerp(plankCol[2], 0.98, snowCover * 0.45);
              r = pr;
              g = pg;
              b = pb;
            }
          }
        } else if (y < cache.bankY[x]) {
          // --- Lake: mirror the painted upper rows ---
          const depth = clamp01((ny - waterlineY()) / Math.max(1e-6, bankTopY(nx, aspect) - waterlineY()));
          const wobble =
            Math.sin(y * 0.32 + time * 1.9 + depth * 4.0) *
              (1.2 + 4.5 * depth) *
              (0.35 + 0.65 * waterActivity) +
            Math.sin(x * 0.08 + time * 0.7) * 0.8;
          const srcYf = waterYpx - (y - waterYpx) * 0.7;
          let srcY = Math.round(srcYf);
          srcY = clamp(srcY, 0, Math.max(0, Math.floor(waterYpx) - 1));
          const srcX = clamp(Math.round(x + wobble), 0, w - 1);
          // 3-row vertical smear over already-painted rows.
          let sr = 0;
          let sg = 0;
          let sb = 0;
          let count = 0;
          for (let dy = -1; dy <= 1; dy++) {
            const sy = srcY + dy;
            if (sy < 0 || sy >= Math.floor(waterYpx)) continue;
            const sIdx = sy * w * 4 + srcX * 4;
            sr += out[sIdx] / 255;
            sg += out[sIdx + 1] / 255;
            sb += out[sIdx + 2] / 255;
            count++;
          }
          if (count === 0) {
            sr = skyPal.skyHor[0];
            sg = skyPal.skyHor[1];
            sb = skyPal.skyHor[2];
            count = 1;
          }
          sr /= count;
          sg /= count;
          sb /= count;
          const base = waterBase(depth, waterPal);
          const ripple = rippleGrain(x, y, time);
          const reflectivity = (0.58 - depth * 0.32) * (0.72 + 0.28 * ripple);
          r = lerp(base[0], sr, reflectivity);
          g = lerp(base[1], sg, reflectivity);
          b = lerp(base[2], sb, reflectivity);
          // Ripple texture break-up.
          const grain = (ripple - 0.5) * 0.08;
          r += grain;
          g += grain;
          b += grain;
          // Sun glitter path, twinkling.
          const glitter =
            glitterStrength(x, y, time, sunGlitterX) *
            (0.4 + 0.6 * waterActivity) *
            (1 - depth * 0.35);
          r += skyPal.sun[0] * glitter * 0.6;
          g += skyPal.sun[1] * glitter * 0.6;
          b += skyPal.sun[2] * glitter * 0.6;
          // Shore haze / shimmer near the far shore.
          if (depth < 0.18) {
            const hazeAmt = (1 - depth / 0.18) * 0.22;
            r = lerp(r, skyPal.skyHor[0], hazeAmt);
            g = lerp(g, skyPal.skyHor[1], hazeAmt);
            b = lerp(b, skyPal.skyHor[2], hazeAmt);
          }
        } else {
          // --- Grass bank ---
          const light = 0.45 + 0.45 * meadow.coarse[idx];
          const patch = 0.6 * meadow.fine[idx] + 0.4 * meadow.streak[idx];
          const shade = clamp01(shadowMask[idx]) * 0.7;
          const grassCol = grassShade(light, patch, shade, snowAmount, grassPal);
          const blade = 0.92 + 0.12 * meadow.streak[idx];
          r = grassCol[0] * blade;
          g = grassCol[1] * blade;
          b = grassCol[2] * blade;
          // Leaf litter, under any snow cover.
          if (leafLitter > 0) {
            const litterMask =
              smoothstep(0.68, 0.85, meadow.fine[idx]) * leafLitter * (1 - snowCover);
            if (litterMask > 0) {
              const amt = litterMask * 0.75;
              r = lerp(r, 0.62, amt);
              g = lerp(g, 0.36, amt);
              b = lerp(b, 0.14, amt);
            }
          }
          // Foreground trunk over the grass, below the bank only.
          if (cache.trunkDist[idx] <= cache.trunkHalf[idx]) {
            const barkCol = barkShade(foliageTex[idx], barkPal, false);
            r = barkCol[0];
            g = barkCol[1];
            b = barkCol[2];
          }
        }

        const o = idx * 4;
        out[o] = toByte(r);
        out[o + 1] = toByte(g);
        out[o + 2] = toByte(b);
        out[o + 3] = 255;
      }
    }

    this.paintParticles(out, w, h, time, sim, waterYpx, skyPal.sun);
  }

  /** Dynamic overlays drawn from simulation state; no allocation. */
  private paintParticles(
    out: Uint8ClampedArray,
    w: number,
    h: number,
    time: number,
    sim: SimulationState,
    waterYpx: number,
    sunCol: Rgb,
  ): void {
    const blendPx = (px: number, py: number, col: Rgb, alpha: number): void => {
      if (px < 0 || px >= w || py < 0 || py >= h || alpha <= 0) return;
      const o = (py * w + px) * 4;
      const a = clamp01(alpha);
      out[o] = Math.round(lerp(out[o] / 255, col[0], a) * 255);
      out[o + 1] = Math.round(lerp(out[o + 1] / 255, col[1], a) * 255);
      out[o + 2] = Math.round(lerp(out[o + 2] / 255, col[2], a) * 255);
      out[o + 3] = 255;
    };

    // Expanding ripples on the water (ripples are normalised [0, 1]).
    for (const ripple of sim.ripples ?? []) {
      const cx = ripple.x * w;
      const cy = ripple.y * h;
      const age = time - ripple.startTime;
      if (age < 0 || age > 2) continue;
      const target = ripple.maxRadius > 1 ? ripple.maxRadius : ripple.maxRadius * w;
      if (target <= 0) continue;
      const radius = target * clamp01(age / 1.4);
      if (radius < 0.5) continue;
      const strength = clamp01(ripple.strength) * (1 - (radius / target) * 0.6);
      const x0 = Math.max(0, Math.floor(cx - radius - 2));
      const x1 = Math.min(w - 1, Math.ceil(cx + radius + 2));
      const y0 = Math.max(0, Math.floor(cy - radius - 2));
      const y1 = Math.min(h - 1, Math.ceil(cy + radius + 2));
      for (let y = y0; y <= y1; y++) {
        if (y < waterYpx) continue;
        for (let x = x0; x <= x1; x++) {
          const dx = x - cx;
          const dy = y - cy;
          const d = Math.sqrt(dx * dx + dy * dy);
          const ring = 1 - Math.abs(d - radius) / 1.6;
          if (ring > 0) blendPx(x, y, [0.92, 0.95, 0.97], strength * 0.5 * ring);
        }
      }
    }

    // Fish: small dark ellipse, rotated, plus splash flecks.
    const fish = sim.fish;
    if (fish && fish.visible) {
      const cosA = Math.cos(fish.angle);
      const sinA = Math.sin(fish.angle);
      const fx = Math.round(fish.x);
      const fy = Math.round(fish.y);
      for (let dy = -5; dy <= 5; dy++) {
        for (let dx = -7; dx <= 7; dx++) {
          const u = dx * cosA + dy * sinA;
          const v = -dx * sinA + dy * cosA;
          const inBody = (u / 4) * (u / 4) + (v / 1.8) * (v / 1.8) <= 1;
          const inTail = u < -3 && u >= -6 && Math.abs(v) < (u + 6) * 0.55;
          if (inBody || inTail) blendPx(fx + dx, fy + dy, [0.12, 0.18, 0.2], 0.85);
        }
      }
      if (fish.splash > 0) {
        const s = clamp01(fish.splash);
        blendPx(fx, fy - 4, [0.9, 0.94, 0.97], s);
        blendPx(fx - 2, fy - 3, [0.9, 0.94, 0.97], s * 0.7);
        blendPx(fx + 2, fy - 3, [0.9, 0.94, 0.97], s * 0.7);
      }
    }

    // Butterfly: two flapping wing dots and a body dot.
    const butterfly = sim.butterfly;
    if (butterfly && butterfly.visible) {
      const bx = Math.round(butterfly.x);
      const by = Math.round(butterfly.y);
      const off = Math.abs(Math.sin(butterfly.wing)) * 2.2 + 0.8;
      const o = Math.round(off);
      blendPx(bx - o, by, [0.95, 0.75, 0.35], 0.9);
      blendPx(bx + o, by, [0.95, 0.75, 0.35], 0.9);
      blendPx(bx, by, [0.2, 0.15, 0.1], 0.9);
    }

    // Falling leaves: small diamonds in their own colour.
    for (const leaf of sim.leaves ?? []) {
      if (leaf.alpha <= 0) continue;
      const lx = Math.round(leaf.x);
      const ly = Math.round(leaf.y);
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          const m = Math.abs(dx) + Math.abs(dy);
          if (m <= 2) {
            blendPx(lx + dx, ly + dy, leaf.colour, clamp01(leaf.alpha) * (1 - m * 0.18));
          }
        }
      }
    }

    // Snowflakes: small white dots.
    for (const flake of sim.snowflakes ?? []) {
      if (flake.alpha <= 0) continue;
      const sx = Math.round(flake.x);
      const sy = Math.round(flake.y);
      blendPx(sx, sy, [0.96, 0.97, 1], clamp01(flake.alpha));
      if (flake.size > 1.2) {
        blendPx(sx + 1, sy, [0.96, 0.97, 1], clamp01(flake.alpha) * 0.6);
        blendPx(sx, sy + 1, [0.96, 0.97, 1], clamp01(flake.alpha) * 0.6);
      }
    }

    // Sparkles: twinkling plus shapes on the water.
    for (const sparkle of sim.sparkles ?? []) {
      if (sparkle.intensity <= 0) continue;
      const sx = Math.round(sparkle.x);
      const sy = Math.round(sparkle.y);
      const a = clamp01(sparkle.intensity);
      blendPx(sx, sy, sunCol, a);
      blendPx(sx - 1, sy, sunCol, a * 0.5);
      blendPx(sx + 1, sy, sunCol, a * 0.5);
      blendPx(sx, sy - 1, sunCol, a * 0.5);
      blendPx(sx, sy + 1, sunCol, a * 0.5);
    }
  }
}

function segDistLocal(px: number, py: number, a: Pt, b: Pt): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len2 = dx * dx + dy * dy;
  if (len2 === 0) {
    const ex = px - a[0];
    const ey = py - a[1];
    return Math.sqrt(ex * ex + ey * ey);
  }
  let t = ((px - a[0]) * dx + (py - a[1]) * dy) / len2;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  const cx = a[0] + t * dx - px;
  const cy = a[1] + t * dy - py;
  return Math.sqrt(cx * cx + cy * cy);
}
