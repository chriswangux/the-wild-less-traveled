uniform sampler2D tDiffuse;
uniform float exposure;
uniform float highlightWarmth;  // Time-of-day driven warm shift in highlights

varying vec2 vUv;

// === ACES Filmic Tone Mapping (RRT + ODT fitted) ===
// More accurate than the Narkowicz approximation — preserves hue in highlights
// and provides a natural desaturation roll-off in bright areas.

const mat3 ACESInputMat = mat3(
  0.59719, 0.07600, 0.02840,   // column 0
  0.35458, 0.90834, 0.13383,   // column 1
  0.04823, 0.01566, 0.83777    // column 2
);

const mat3 ACESOutputMat = mat3(
   1.60475, -0.10208, -0.00327,
  -0.53108,  1.10813, -0.07276,
  -0.07367, -0.00605,  1.07602
);

vec3 RRTAndODTFit(vec3 v) {
  vec3 a = v * (v + 0.0245786) - 0.000090537;
  vec3 b = v * (0.983729 * v + 0.4329510) + 0.238081;
  return a / b;
}

vec3 ACESFitted(vec3 color) {
  color = ACESInputMat * color;
  color = RRTAndODTFit(color);
  color = ACESOutputMat * color;
  return clamp(color, 0.0, 1.0);
}

void main() {
  vec4 texel = texture2D(tDiffuse, vUv);
  vec3 color = texel.rgb;

  // Exposure — scales linear HDR values before tone curve
  color *= exposure;

  // Highlight warmth — in bright areas, subtly shift toward warm tones.
  // This mimics natural film response and Bezold-Brücke perceptual shift:
  // bright daylight highlights tend warm, moonlit highlights stay cool.
  float luminance = dot(color, vec3(0.2126, 0.7152, 0.0722));
  float highlightMask = smoothstep(0.6, 2.5, luminance);
  color.r += highlightMask * highlightWarmth * 0.045;
  color.g += highlightMask * highlightWarmth * 0.012;
  color.b -= highlightMask * highlightWarmth * 0.035;

  // ACES filmic tone mapping — smooth shoulder roll-off
  color = ACESFitted(color);

  gl_FragColor = vec4(color, texel.a);
}
