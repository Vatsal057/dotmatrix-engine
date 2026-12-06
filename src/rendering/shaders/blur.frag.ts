/**
 * 9-tap separable blur. u_direction is the per-tap texel step (for example
 * (1/W, 0) for horizontal); u_radius scales the tap spacing in texels.
 * u_mixStrength is the fraction of the original texture to keep in the
 * result (0 = pure blur, used for bloom; 1 - hazeStrength for the haze
 * pass, where u_original is the unblurred dot image).
 */

export const BLUR_FRAG = `#version 300 es
precision highp float;
in vec2 v_uv;
uniform sampler2D u_texture;
uniform sampler2D u_original;
uniform vec2 u_direction;
uniform float u_radius;
uniform float u_mixStrength;
out vec4 outColor;
void main() {
  float w[9] = float[9](0.05, 0.09, 0.12, 0.15, 0.18, 0.15, 0.12, 0.09, 0.05);
  vec3 sum = vec3(0.0);
  for (int i = -4; i <= 4; i++) {
    vec2 off = u_direction * (float(i) * u_radius);
    sum += texture(u_texture, v_uv + off).rgb * w[i + 4];
  }
  vec3 orig = texture(u_original, v_uv).rgb;
  vec3 col = mix(sum, orig, clamp(u_mixStrength, 0.0, 1.0));
  outColor = vec4(col, 1.0);
}
`;
