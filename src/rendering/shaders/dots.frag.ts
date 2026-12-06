/**
 * Dots pass: instanced quads. The vertex shader samples the graded and
 * dithered texture at each dot centre and derives radius and alpha from
 * luminance; the fragment shader draws the circular dot with a soft edge
 * and a glow halo, pre-blended over the background colour.
 *
 * a_pos is the dot centre in output pixels (y down). The scene texture is
 * uploaded flipped vertically, so the centre uv is (x / W, 1 - y / H).
 */

export const DOTS_VERT = `#version 300 es
precision highp float;
layout(location = 0) in vec2 a_corner;
layout(location = 1) in vec2 a_pos;
uniform sampler2D u_scene;
uniform vec2 u_resolution;
uniform float u_radius;
uniform float u_minRadius;
uniform float u_dotOpacity;
uniform float u_alphaFloor;
uniform float u_glow;
out vec2 v_local;
out float v_radius;
out float v_alpha;
out vec3 v_color;
void main() {
  vec2 centreUv = vec2(a_pos.x / u_resolution.x, 1.0 - a_pos.y / u_resolution.y);
  vec3 sampled = texture(u_scene, centreUv).rgb;
  float luma = clamp(dot(sampled, vec3(0.2126, 0.7152, 0.0722)), 0.0, 1.0);
  float radius = mix(u_minRadius, u_radius, luma);
  float alpha = mix(u_alphaFloor, 1.0, luma) * u_dotOpacity;
  float halfSize = radius * (1.0 + u_glow * 0.8) + 2.0;
  vec2 p = a_pos + a_corner * halfSize;
  v_local = a_corner * halfSize;
  v_radius = radius;
  v_alpha = alpha;
  v_color = sampled;
  vec2 ndc = vec2(p.x / u_resolution.x * 2.0 - 1.0, 1.0 - p.y / u_resolution.y * 2.0);
  gl_Position = vec4(ndc, 0.0, 1.0);
}
`;

export const DOTS_FRAG = `#version 300 es
precision highp float;
in vec2 v_local;
in float v_radius;
in float v_alpha;
in vec3 v_color;
uniform float u_softEdge;
uniform float u_glow;
uniform vec3 u_background;
out vec4 outColor;
void main() {
  float dist = length(v_local);
  float halfW = max(v_radius * clamp(u_softEdge, 0.0, 1.0), 0.75);
  float core = 1.0 - smoothstep(v_radius - halfW, v_radius + halfW, dist);
  if (v_radius <= 0.0) {
    core = 0.0;
  }
  float sigma = v_radius * 1.6 + 1.0;
  float halo = exp(-(dist * dist) / (2.0 * sigma * sigma)) * u_glow;
  float a = clamp(max(core, halo * 0.6) * v_alpha, 0.0, 1.0);
  vec3 rgb = v_color * (1.0 + halo * 0.5);
  vec3 col = mix(u_background, rgb, a);
  outColor = vec4(col, 1.0);
}
`;
