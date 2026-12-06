/** Grade pass: brightness, contrast, saturation. Matches gradeRgb in DotMask.ts. */

export const GRADE_FRAG = `#version 300 es
precision highp float;
in vec2 v_uv;
uniform sampler2D u_scene;
uniform float u_brightness;
uniform float u_contrast;
uniform float u_saturation;
out vec4 outColor;
void main() {
  vec3 c = texture(u_scene, v_uv).rgb;
  c += u_brightness;
  c = (c - 0.5) * u_contrast + 0.5;
  float luma = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c = mix(vec3(luma), c, u_saturation);
  outColor = vec4(clamp(c, 0.0, 1.0), 1.0);
}
`;
