/** Bloom: bright-pass extraction, and combining blurred bloom back onto the base image. */

export const BLOOM_EXTRACT_FRAG = `#version 300 es
precision highp float;
in vec2 v_uv;
uniform sampler2D u_texture;
uniform float u_threshold;
out vec4 outColor;
void main() {
  vec3 c = texture(u_texture, v_uv).rgb;
  float luma = dot(c, vec3(0.2126, 0.7152, 0.0722));
  float m = smoothstep(u_threshold, u_threshold + 0.2, luma);
  outColor = vec4(c * m, 1.0);
}
`;

export const BLOOM_COMBINE_FRAG = `#version 300 es
precision highp float;
in vec2 v_uv;
uniform sampler2D u_base;
uniform sampler2D u_bloom;
uniform float u_intensity;
out vec4 outColor;
void main() {
  vec3 base = texture(u_base, v_uv).rgb;
  vec3 bloom = texture(u_bloom, v_uv).rgb;
  outColor = vec4(base + bloom * u_intensity, 1.0);
}
`;
