varying float vAlpha;

void main() {
  // Soft circular point
  float d = length(gl_PointCoord - vec2(0.5));
  float alpha = 1.0 - smoothstep(0.3, 0.5, d);
  alpha *= vAlpha;

  if (alpha < 0.01) discard;

  // Warm white stars with slight variation
  vec3 color = vec3(0.9, 0.88, 0.95);
  gl_FragColor = vec4(color, alpha);
}
