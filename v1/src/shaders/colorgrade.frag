uniform sampler2D tDiffuse;
uniform float vignetteStrength;
uniform float saturation;
uniform float contrast;
uniform float warmth;
uniform float grainAmount;
uniform float uTime;
uniform vec3 uSunDirection;

varying vec2 vUv;

// Fast pseudo-random for film grain
float hash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}

void main() {
  vec4 texel = texture2D(tDiffuse, vUv);
  vec3 color = texel.rgb;

  // Time-of-day factors
  float sunHeight = uSunDirection.y;
  float dayFactor = smoothstep(-0.1, 0.3, sunHeight);
  float sunsetFactor = smoothstep(-0.05, 0.08, sunHeight) * (1.0 - smoothstep(0.08, 0.35, sunHeight));

  // === WARM COLOR SHIFT ===
  // Slightly boost reds, push blues down — animated by time of day
  float warmShift = warmth * (1.0 + sunsetFactor * 0.8);
  color.r += warmShift * 0.05;
  color.g += warmShift * 0.02;
  color.b -= warmShift * 0.03;

  // Night gets cooler tones
  float nightCool = (1.0 - dayFactor) * 0.3;
  color.r -= nightCool * 0.02;
  color.b += nightCool * 0.03;

  // === SATURATION ===
  float luma = dot(color, vec3(0.299, 0.587, 0.114));
  float sat = saturation + sunsetFactor * 0.15; // Extra saturation at sunset
  color = mix(vec3(luma), color, sat);

  // === CONTRAST ===
  // Lift shadows slightly for that filmic look (never crush to pure black)
  float shadowLift = 0.02 * dayFactor;
  color = (color - 0.5) * contrast + 0.5;
  color += shadowLift;

  // === VIGNETTE ===
  vec2 uv = vUv * 2.0 - 1.0;
  float vignette = 1.0 - dot(uv * 0.55, uv * 0.55);
  vignette = smoothstep(0.0, 1.0, vignette);
  float vigStrength = vignetteStrength + sunsetFactor * 0.1; // Stronger vignette at sunset
  color *= mix(1.0 - vigStrength, 1.0, vignette);

  // === FILM GRAIN ===
  // Barely perceptible noise for organic feel
  float grain = (hash(vUv * 1000.0 + fract(uTime * 0.1)) - 0.5) * grainAmount;
  color += grain;

  // Clamp
  color = clamp(color, 0.0, 1.0);

  gl_FragColor = vec4(color, texel.a);
}
