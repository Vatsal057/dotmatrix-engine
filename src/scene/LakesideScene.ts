/** Lakeside scene: viewer under a large tree, swing in the middle,
 * sun off-frame upper-left (glow / glitter / shafts only, no sun disc),
 * a lake band, and a grass bank foreground.
 *
 * Layout in normalised coords (origin top-left, y in [-0.5, 0.5],
 * x in [-aspect/2, aspect/2]): canopy bleeding off the top, trunk at
 * the far right, lake from WATER_Y (-0.02, 48% down) to the grass
 * bank top (~0.18, 68% down), grass bank below that.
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
import {
  SWING_PLANK_HALF_FRACTION,
  SWING_ROPE_CORE,
  SWING_ROPE_CORE_HALF,
  SWING_ROPE_CORE_SNOW,
  SWING_ROPE_HALO,
  SWING_ROPE_HALO_HALF,
  SWING_ROPE_LENGTH_FRACTION,
  SWING_SEAT_HALF,
  swingPose,
} from "./geometry/Swing";
import { bankTopY, meadowFields, waterlineY, type MeadowFields } from "./geometry/Meadow";
import { blendFoliagePalette, foliageShade, sunlitLeafColour } from "./materials/Foliage";
import { barkShade, blendBarkPalette, woodSnowAmount } from "./materials/Bark";
import { blendGrassPalette, grassShadeModulated, snowAccumulation, sunlitGrassColour } from "./materials/Grass";
import {
  blendSkyPalette,
  blendWaterPalette,
  glitterStrength,
  makeWaterRippleFields,
  reflectionSourceY,
  reflectionStrength,
  rippleOffsetFromSamples,
  rippleSurfaceFromSamples,
  sampleReflectedColour,
  SUN_PATH_CENTRE_FRACTION,
  sunPathGlow,
  waterBase,
  waterHazeAmount,
  waterRippleSamples,
  type WaterRippleFields,
} from "./materials/Water";
import { computeShaftField, computeShadowField } from "./lighting";
import { breezeShimmer, canopySwayPx } from "../simulation/Wind";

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
  clusterSun: Float32Array;
  foliageTex: Float32Array;
  leafFine: Float32Array;
  cloud: Float32Array;
  glow: Float32Array;
  /** Density-projected tree shadow on the grass (Stage 6). */
  shadowMask: Float32Array;
  /** Light shafts through canopy gaps (Stage 6), all bands below the crown. */
  shaft: Float32Array;
  /** Two-scale ripple surface fields for the water (Stage 5). */
  rippleFields: WaterRippleFields;
  meadow: MeadowFields;
  bankY: Float32Array;
  treelineTop: Float32Array;
}

function toByte(v: number): number {
  const c = clamp01(v);
  return Math.round(c * 255);
}

/**
 * Bilinear sample of a cached field on one row, shifted horizontally
 * by `shift` pixels (fractional). Edge columns clamp, so a shift at
 * the frame edge reads the edge value instead of wrapping. Used for
 * every sway-shifted field so crown, curtain, cluster sun and shafts
 * all move by exactly the same fractional amount.
 */
function sampleShifted(
  field: Float32Array,
  row: number,
  w: number,
  x: number,
  shift: number,
): number {
  const sx = clamp(x - shift, 0, Math.max(0, w - 1));
  const x0 = Math.floor(sx);
  const frac = sx - x0;
  const x1 = x0 + 1 < w ? x0 + 1 : x0;
  const a = field[row + x0];
  const b = field[row + x1];
  return a * (1 - frac) + b * frac;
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
    // Fine leaf-scale texture (a few pixels): per-dot brightness
    // variation inside clusters, so the canopy is not one flat tint.
    const leafFine = makeFbmField(w, h, 4, 883, 2);
    const cloud = makeNoiseField(w, h, 52, 26, 882);
    const meadow = meadowFields(w, h);

    // Sun glow: sun is off-frame upper-left; glow is distance falloff.
    // Stage 6 keeps the field but the paint step scales it well down:
    // the broad glow no longer washes the scene; shafts carry the light.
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

    const bankY = new Float32Array(w);
    for (let x = 0; x < w; x++) {
      const nx = ((x + 0.5) / w - 0.5) * aspect;
      bankY[x] = (bankTopY(nx, aspect) + 0.5) * h;
    }

    // Stage 6: light shafts through canopy gaps, and the tree shadow
    // projected down-right onto the grass from foliage density.
    // Both are cached ray-march fields over the crown/curtain
    // densities; the shadow needs the bank contour, built above.
    const shaft = computeShaftField(w, h, canopy.crown, canopy.curtain);
    const shadowMask = computeShadowField(w, h, canopy.crown, canopy.curtain, bankY);

    // Stage 5: two-scale ripple surface fields for the water.
    const rippleFields = makeWaterRippleFields(w, h);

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
      clusterSun: canopy.clusterSun,
      foliageTex,
      leafFine,
      cloud,
      glow,
      shadowMask,
      shaft,
      rippleFields,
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
    // Wind sway of the canopy is height-dependent and fractional
    // (see canopySwayPx): computed per row in the loop below, so the
    // crown top bends more than its base and the shift never jumps
    // by whole pixels. The same shift samples crown, curtain,
    // cluster sun and shafts, so clusters move as wholes.

    const waterYpx = (waterlineY() + 0.5) * h;
    // Sun glitter path centre, measured from the reference frames
    // (bright-patch centroid x = 0.30-0.32 of width): centre-left.
    const sunGlitterX = SUN_PATH_CENTRE_FRACTION * w;
    // Shafts are weaker in overcast winter; the static shaft field
    // is scaled per season here, never rebuilt.
    const shaftScale = 1 - 0.5 * weights[3];

    // Swing pose, in pixels, from the simulation's swing angle.
    const geom = cache.geom;
    const aspect = cache.aspect;
    const anchorNorm = geom.attachments[0];
    const anchorPx: Pt = [
      (anchorNorm[0] / aspect + 0.5) * w,
      (anchorNorm[1] + 0.5) * h,
    ];
    // From the branch attachment at ~20% of frame height, a 0.43*h
    // rope puts the seat at ~62% of frame height, in open space over
    // the lake. The seat is 0.12*w half-width (~24% of the width), so
    // it survives the 3px dot grid.
    const ropeLength = SWING_ROPE_LENGTH_FRACTION * h;
    const plankHalf = Math.max(2, SWING_PLANK_HALF_FRACTION * w);
    const swingAngleNow = sim.swingAngle ?? 0;
    const pose = swingPose(anchorPx, ropeLength, swingAngleNow, plankHalf);
    // Rope direction (anchor -> seat) for the seat's snow top edge.
    const ropeDirX = Math.sin(swingAngleNow);
    const ropeDirY = Math.cos(swingAngleNow);
    // Rope core colour, paler with snow cover.
    const ropeCore: Rgb = [
      lerp(SWING_ROPE_CORE[0], SWING_ROPE_CORE_SNOW[0], snowCover * 0.35),
      lerp(SWING_ROPE_CORE[1], SWING_ROPE_CORE_SNOW[1], snowCover * 0.35),
      lerp(SWING_ROPE_CORE[2], SWING_ROPE_CORE_SNOW[2], snowCover * 0.35),
    ];
    const seatCol = barkShade(0.3, barkPal, false);
    const swingMinX = Math.floor(Math.min(pose.ropeA[0], pose.ropeB[0], pose.seatA[0], pose.seatB[0]) - 6);
    const swingMaxX = Math.ceil(Math.max(pose.ropeA[0], pose.ropeB[0], pose.seatA[0], pose.seatB[0]) + 6);
    const swingMinY = Math.floor(Math.min(pose.ropeA[1], pose.ropeB[1], pose.seatA[1], pose.seatB[1]) - 6);
    const swingMaxY = Math.ceil(Math.max(pose.ropeA[1], pose.ropeB[1], pose.seatA[1], pose.seatB[1]) + 6);

    const { crown, curtain, clusterSun, foliageTex, leafFine, cloud, glow, shadowMask, shaft, rippleFields, meadow } = cache;
    const treelineDark: Rgb = [0.22, 0.3, 0.26];

    for (let y = 0; y < h; y++) {
      const ny = (y + 0.5) / h - 0.5;
      const row = y * w;
      // One sway shift for the whole row: smooth in y, fractional,
      // driven by the gusting wind strength.
      const swayShift = canopySwayPx(time, windStrength, y, h);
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
          // Sun glow (sun itself is off-frame, upper-left). Reduced
          // in Stage 6 so it no longer washes the scene; shafts and
          // dapple carry the directional light instead.
          const glowAmt = glow[idx] * 0.2;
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
          // Atmospheric haze near the distant shoreline: softens the
          // treeline/waterline boundary in the last rows above the lake.
          const shoreHaze = smoothstep(waterlineY() - 0.045, waterlineY(), ny) * 0.22;
          if (shoreHaze > 0) {
            r = lerp(r, skyPal.skyHor[0], shoreHaze);
            g = lerp(g, skyPal.skyHor[1], shoreHaze);
            b = lerp(b, skyPal.skyHor[2], shoreHaze);
          }
          // Distant-shore atmosphere: the air below the canopy lower
          // edge grows hazier and darker towards the waterline, a
          // muted treeline backdrop (dense foliage painted after
          // this still covers it where it is dense, so only gaps
          // and open air take the haze). Shafts read against it.
          const distantHaze = smoothstep(-0.2, waterlineY(), ny) * 0.55;
          if (distantHaze > 0) {
            const hazeCol = blendRgb(skyPal.skyHor, treelineDark, 0.6);
            r = lerp(r, hazeCol[0], distantHaze);
            g = lerp(g, hazeCol[1], distantHaze);
            b = lerp(b, hazeCol[2], distantHaze);
          }
          // --- Foliage (canopy + curtain), swayed in x ---
          // Density comes from the foliage clusters: interiors are
          // dense and opaque, boundaries fall off irregularly, and
          // real gaps between clusters show the sky. The fractional
          // sway shift applies to density, cluster sun and shafts
          // together, so clusters move as wholes and never flicker
          // per-cluster, and the top of the crown moves more than
          // its base.
          const crownHere = sampleShifted(crown, row, w, x, swayShift);
          const curtainHere = sampleShifted(curtain, row, w, x, swayShift);
          const sunHere = sampleShifted(clusterSun, row, w, x, swayShift);
          const shaftHere0 = sampleShifted(shaft, row, w, x, swayShift);
          const density = clamp01(crownHere * cover + curtainHere * cover);
          const tex = foliageTex[idx];
          const presence = smoothstep(0.08, 0.3, density);
          if (presence > 0.02) {
            // Localised light: sunlit upper-left clusters are bright,
            // shaded interior clusters dark; texture adds leaf-scale
            // variation on top.
            const sun = sunHere;
            // Leaf-scale texture: mid-scale fbm plus fine per-dot
            // variation, so sunlit clusters still vary leaf to leaf.
            const texMix = clamp01(0.55 * tex + 0.45 * leafFine[idx]);
            // Dappled sunlight: shaft light reaching through canopy
            // gaps brightens leaves at gap edges on top of the
            // cluster sun exposure, so sunlit/shaded contrast is
            // local, not one flat gradient.
            const shaftHere = shaftHere0 * shaftScale;
            const light = clamp01(0.02 + 0.85 * sun + 0.15 * texMix + 0.22 * shaftHere);
            let leafCol = foliageShade(light, texMix, foliagePal);
            // Strongly sunlit clusters move towards the palette's
            // own bright leaf colour (lime in summer, gold in autumn).
            const boost = clamp01((sun - 0.4) * 1.4) * 0.7;
            if (boost > 0) leafCol = blendRgb(leafCol, sunlitLeafColour(foliagePal), boost);
            // Rim light at the canopy top, from the upper-left sun.
            const rim = clamp01((-0.1 - ny) / 0.3) * 0.3 * presence;
            const fr = lerp(leafCol[0], skyPal.sun[0], rim);
            const fg = lerp(leafCol[1], skyPal.sun[1], rim);
            const fb = lerp(leafCol[2], skyPal.sun[2], rim);
            const alpha = presence * (0.85 + 0.15 * tex);
            r = lerp(r, fr, alpha);
            g = lerp(g, fg, alpha);
            b = lerp(b, fb, alpha);
          }
          // --- Light shafts in the air below the canopy ---
          // Shaft light appears only where the cached shaft field
          // says gaps exist above (it is 0 inside dense foliage and
          // above the crown), with a gentle time shimmer. It is
          // gated by foliage presence so it never paints over leaves.
          const shaftAir =
            shaftHere0 *
            shaftScale *
            breezeShimmer(time, x, windStrength) *
            (1 - presence * 0.85);
          if (shaftAir > 0.02) {
            // Shafts fade as they travel down through the air, so
            // they read as beams from the canopy rather than a
            // uniform wash down to the waterline.
            const fade = clamp01(1.3 - (y / h) * 1.4);
            const shaftLight = shaftAir * 0.45 * fade;
            r += skyPal.sun[0] * shaftLight;
            g += skyPal.sun[1] * shaftLight;
            b += skyPal.sun[2] * shaftLight;
          }
          // --- Wood: branches show through foliage gaps; dense
          // foliage hides the wood behind it, the trunk never hides ---
          const woodDist = cache.woodDist[idx];
          const woodHalf = cache.woodHalf[idx];
          if (woodDist <= woodHalf) {
            const isTrunk = cache.trunkDist[idx] <= cache.trunkHalf[idx];
            let barkCol = barkShade(foliageTex[idx], barkPal, foliageTex[idx] > 0.5);
            // Snow on branches (Stage 7): selective lightening on
            // upper edges / sparse noise patches in winter.
            if (snowCover > 0) {
              const aboveIdx = y > 0 ? idx - w : idx;
              const topEdge =
                y === 0 || cache.woodDist[aboveIdx] > cache.woodHalf[aboveIdx] ? 1 : 0;
              const snowAmt = woodSnowAmount(topEdge, foliageTex[idx], snowCover, isTrunk);
              if (snowAmt > 0) {
                barkCol = [
                  lerp(barkCol[0], 0.94, snowAmt),
                  lerp(barkCol[1], 0.95, snowAmt),
                  lerp(barkCol[2], 0.98, snowAmt),
                ];
              }
            }
            if (isTrunk) {
              r = barkCol[0];
              g = barkCol[1];
              b = barkCol[2];
            } else {
              const branchAlpha = 1 - smoothstep(0.3, 0.6, density);
              if (branchAlpha > 0) {
                r = lerp(r, barkCol[0], branchAlpha);
                g = lerp(g, barkCol[1], branchAlpha);
                b = lerp(b, barkCol[2], branchAlpha);
              }
            }
          }
        } else if (y < cache.bankY[x]) {
          // --- Lake (Stage 5): three separate calculations ---
          // 1. Reflection: the actual painted environment above the
          //    waterline, mirrored with depth-dependent compression
          //    and horizontal distortion that grows with depth.
          // 2. Ripple surface: two cached noise scales sampled with
          //    time-varying offsets, elongated horizontally.
          // 3. Glitter: a separate sun-path layer (twinkling
          //    per-cell sparkles + broad path glow), denser in the path.
          const depth = clamp01((ny - waterlineY()) / Math.max(1e-6, bankTopY(nx, aspect) - waterlineY()));
          const [swellS, fineS] = waterRippleSamples(rippleFields, w, h, x, y, time);
          const ripple = rippleSurfaceFromSamples(swellS, fineS);
          const srcYf = reflectionSourceY(y, waterYpx, cache.bankY[x]);
          const srcX = clamp(
            x + rippleOffsetFromSamples(swellS, fineS, depth, waterActivity),
            0,
            w - 1,
          );
          const refl = sampleReflectedColour(out, w, srcX, srcYf, waterYpx);
          const base = waterBase(depth, waterPal);
          // The mirror is tinted by the water itself, so reflected
          // sky stays water-coloured instead of washing the lake white.
          const reflTinted = blendRgb(refl, base, 0.22);
          const reflectivity = reflectionStrength(depth, ripple);
          r = lerp(base[0], reflTinted[0], reflectivity);
          g = lerp(base[1], reflTinted[1], reflectivity);
          b = lerp(base[2], reflTinted[2], reflectivity);
          // Ripple grain break-up: the surface texture modulates the
          // mirror without erasing it near the shore.
          const grain = (ripple - 0.5) * 0.1;
          r += grain;
          g += grain;
          b += grain;
          // Reflected shaft light continuing into the water, sampled
          // at the same distorted column as the reflection.
          const shaftWater =
            shaft[row + Math.min(w - 1, Math.max(0, Math.round(srcX)))] *
            shaftScale *
            breezeShimmer(time, x, windStrength);
          if (shaftWater > 0.02) {
            const shaftLight = shaftWater * 0.14 * (1 - depth * 0.3);
            r += skyPal.sun[0] * shaftLight;
            g += skyPal.sun[1] * shaftLight;
            b += skyPal.sun[2] * shaftLight;
          }
          // Sun glitter path, twinkling, widening with depth.
          // Sparser in winter (overcast reference winters carry few
          // sparkles); the simulation sparkles thin out the same way.
          const glitterSeason = 1 - 0.55 * weights[3];
          const glitter =
            glitterStrength(x, y, time, sunGlitterX, depth, w) *
            (0.35 + 0.65 * waterActivity) *
            (1 - depth * 0.35) *
            glitterSeason;
          r += skyPal.sun[0] * glitter * 0.9;
          g += skyPal.sun[1] * glitter * 0.9;
          b += skyPal.sun[2] * glitter * 0.9;
          const pathGlow =
            sunPathGlow(x, sunGlitterX, depth, w) * (0.5 + 0.5 * waterActivity) * glitterSeason;
          r += skyPal.sun[0] * pathGlow * 0.6;
          g += skyPal.sun[1] * pathGlow * 0.6;
          b += skyPal.sun[2] * pathGlow * 0.6;
          // Far-shore haze: far water hazier and more reflective of
          // sky/treeline; near water keeps its deep colour + texture.
          const hazeAmt = waterHazeAmount(depth);
          if (hazeAmt > 0) {
            r = lerp(r, skyPal.skyHor[0], hazeAmt);
            g = lerp(g, skyPal.skyHor[1], hazeAmt);
            b = lerp(b, skyPal.skyHor[2], hazeAmt);
          }
        } else {
          // --- Grass bank (Stages 6+7) ---
          // Light comes from the shaft/dapple fields and the
          // density-projected shadow, not from one blob: sunlit
          // patches sit in canopy gaps, deep shadow under dense
          // foliage, with dapple holes where shafts break through.
          const shaftGrass =
            shaft[idx] * shaftScale * breezeShimmer(time, x, windStrength);
          const shadowVal = clamp01(shadowMask[idx]);
          const dappleLight = shaftGrass * (1 - shadowVal * 0.5);
          const light = clamp01(0.3 + 0.55 * meadow.coarse[idx] + 0.45 * dappleLight);
          const patch =
            0.45 * meadow.fine[idx] + 0.3 * meadow.streak[idx] + 0.25 * meadow.blade[idx];
          const shade = shadowVal * 0.9 * (1 - 0.35 * shaftGrass);
          const snowMod = snowAccumulation(meadow.coarse[idx], meadow.fine[idx], shadowVal);
          let grassCol = grassShadeModulated(light, patch, shade, snowAmount, snowMod, grassPal);
          // Sunlit dapple patches move towards the palette's own
          // bright grass colour, so gap light reads as bright
          // sunlit grass, not just a lighter shade of the same green.
          const sunBoost = clamp01((dappleLight - 0.35) * 1.6) * 0.55;
          if (sunBoost > 0) grassCol = blendRgb(grassCol, sunlitGrassColour(grassPal), sunBoost);
          const blade = 0.86 + 0.16 * meadow.streak[idx] + 0.12 * (meadow.blade[idx] - 0.5);
          r = grassCol[0] * blade;
          g = grassCol[1] * blade;
          b = grassCol[2] * blade;
          // Leaf litter, clustered where the litter field and fine
          // field agree, under any snow cover.
          if (leafLitter > 0) {
            const litterMask =
              smoothstep(0.64, 0.82, 0.6 * meadow.litter[idx] + 0.4 * meadow.fine[idx]) *
              leafLitter *
              (1 - snowCover);
            if (litterMask > 0) {
              const amt = litterMask * 0.85;
              r = lerp(r, 0.62, amt);
              g = lerp(g, 0.36, amt);
              b = lerp(b, 0.14, amt);
            }
          }
          // Foreground trunk over the grass, below the bank only.
          if (cache.trunkDist[idx] <= cache.trunkHalf[idx]) {
            let barkCol = barkShade(foliageTex[idx], barkPal, false);
            if (snowCover > 0) {
              const snowAmt = woodSnowAmount(0, foliageTex[idx], snowCover, true);
              if (snowAmt > 0) {
                barkCol = [
                  lerp(barkCol[0], 0.94, snowAmt),
                  lerp(barkCol[1], 0.95, snowAmt),
                  lerp(barkCol[2], 0.98, snowAmt),
                ];
              }
            }
            r = barkCol[0];
            g = barkCol[1];
            b = barkCol[2];
          }
        }

        // --- Swing (ropes + plank), drawn over every band ---
        // The seat hangs at ~62% of frame height, over the lake, so
        // the swing must not be confined to the sky branch above the
        // waterline: it is painted last, over sky, lake and grass alike.
        // Each rope is a dark halo with a light tan core, both wide
        // enough (halo 4.8px, core 3.2px) that the 3px dot grid
        // samples at least one core dot on every row: the rope reads
        // continuously against bright sky (halo) and against dark
        // foliage/water (core). The plank is 6.4px thick and ~24% of
        // the scene width, in dark wood against the water, with a
        // snow top in winter.
        if (x >= swingMinX && x <= swingMaxX && y >= swingMinY && y <= swingMaxY) {
          const ropeDistA = segDistLocal(x, y, pose.ropeA, pose.seatA);
          const ropeDistB = segDistLocal(x, y, pose.ropeB, pose.seatB);
          const plankDist = segDistLocal(x, y, pose.seatA, pose.seatB);
          if (plankDist <= SWING_SEAT_HALF) {
            let pr = seatCol[0];
            let pg = seatCol[1];
            let pb = seatCol[2];
            if (snowCover > 0) {
              // Top edge of the plank (towards the anchor) carries snow.
              const along =
                (x - pose.seatCentre[0]) * ropeDirX + (y - pose.seatCentre[1]) * ropeDirY;
              if (along < -1.8) {
                const amt = snowCover * 0.85;
                pr = lerp(pr, 0.94, amt);
                pg = lerp(pg, 0.95, amt);
                pb = lerp(pb, 0.98, amt);
              }
            }
            r = pr;
            g = pg;
            b = pb;
          } else if (ropeDistA <= SWING_ROPE_CORE_HALF || ropeDistB <= SWING_ROPE_CORE_HALF) {
            r = ropeCore[0];
            g = ropeCore[1];
            b = ropeCore[2];
          } else if (ropeDistA <= SWING_ROPE_HALO_HALF || ropeDistB <= SWING_ROPE_HALO_HALF) {
            r = SWING_ROPE_HALO[0];
            g = SWING_ROPE_HALO[1];
            b = SWING_ROPE_HALO[2];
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
      if (age < 0 || age > 2.5) continue;
      const target = ripple.maxRadius > 1 ? ripple.maxRadius : ripple.maxRadius * w;
      if (target <= 0) continue;
      const radius = target * clamp01(age / 1.4);
      if (radius < 0.5) continue;
      // Fade out over the full ripple lifetime so an old ring
      // dissolves instead of vanishing at a fixed age cutoff.
      const fade = clamp01(1 - age / 2.5);
      const strength = clamp01(ripple.strength) * (1 - (radius / target) * 0.6) * fade;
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
        // Splash flecks fan out as the fish re-enters: a taller
        // centre jet plus side droplets, all fading with the splash.
        const s = clamp01(fish.splash);
        blendPx(fx, fy - 4, [0.9, 0.94, 0.97], s);
        blendPx(fx, fy - 6, [0.9, 0.94, 0.97], s * 0.8);
        blendPx(fx - 2, fy - 3, [0.9, 0.94, 0.97], s * 0.7);
        blendPx(fx + 2, fy - 3, [0.9, 0.94, 0.97], s * 0.7);
        blendPx(fx - 4, fy - 2, [0.9, 0.94, 0.97], s * 0.5);
        blendPx(fx + 4, fy - 2, [0.9, 0.94, 0.97], s * 0.5);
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
