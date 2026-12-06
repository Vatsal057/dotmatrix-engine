/**
 * Dither + palette pass: Bayer dither, then nearest-colour quantization when enabled.
 *
 * Dithering is anchored on the dot grid cell, matching the CPU path
 * (DotMask.ts applies the offset for the dot's grid cell (col, row)).
 * The scene texture is uploaded flipped vertically (v=0 is the bottom
 * row), so the cell's row is computed from the scene-space y
 * (u_resolution.y - px.y) while the column uses px.x directly, and
 * both are divided by u_spacing (the dot pitch in scene pixels).
 * Only texels at dot centres are ever sampled by the dots pass, so
 * the per-cell-constant result is what the dots see.
 */

import { DITHER_GLSL } from "../Dithering";
import { PALETTE_GLSL } from "../Palette";

export const DITHER_PALETTE_FRAG = `#version 300 es
precision highp float;
in vec2 v_uv;
uniform sampler2D u_texture;
uniform sampler2D u_palette;
uniform int u_paletteCount;
uniform float u_paletteQuantize;
uniform float u_ditherStrength;
uniform int u_ditherSize;
uniform vec2 u_resolution;
uniform float u_spacing;
out vec4 outColor;
${DITHER_GLSL}
${PALETTE_GLSL}
void main() {
  vec3 c = texture(u_texture, v_uv).rgb;
  if (u_ditherStrength > 0.0) {
    vec2 px = v_uv * u_resolution;
    ivec2 cell = ivec2(floor(px.x / u_spacing), floor((u_resolution.y - px.y) / u_spacing));
    float threshold = bayerThreshold(cell, u_ditherSize);
    float offset = (threshold - 0.5) * u_ditherStrength;
    c = clamp(c + offset, 0.0, 1.0);
  }
  if (u_paletteQuantize > 0.5) {
    c = quantizeNearest(c, u_palette, u_paletteCount);
  }
  outColor = vec4(c, 1.0);
}
`;
