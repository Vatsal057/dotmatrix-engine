/** Composite pass: vignette towards the background colour, then to screen. */

export const COMPOSITE_FRAG = `#version 300 es
precision highp float;
in vec2 v_uv;
uniform sampler2D u_texture;
uniform float u_vignette;
uniform float u_aspect;
uniform vec3 u_background;
out vec4 outColor;
void main() {
  vec3 c = texture(u_texture, v_uv).rgb;
  vec2 p = (v_uv - 0.5) * vec2(u_aspect, 1.0);
  float d = length(p);
  float amount = clamp(u_vignette * smoothstep(0.35, 0.85, d), 0.0, 1.0);
  c = mix(c, u_background, amount);
  outColor = vec4(clamp(c, 0.0, 1.0), 1.0);
}
`;
