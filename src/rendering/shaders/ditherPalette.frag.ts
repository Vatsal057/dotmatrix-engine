/** Dither + palette pass: Bayer dither, then nearest-colour quantization when enabled. */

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
out vec4 outColor;
${DITHER_GLSL}
${PALETTE_GLSL}
void main() {
  vec3 c = texture(u_texture, v_uv).rgb;
  if (u_ditherStrength > 0.0) {
    ivec2 cell = ivec2(v_uv * u_resolution);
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
