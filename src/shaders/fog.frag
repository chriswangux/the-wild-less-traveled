uniform sampler2D tDiffuse;
uniform sampler2D tDepth;
uniform float cameraNear;
uniform float cameraFar;
uniform float fogIntensity;
uniform vec3 uSunDirection;

varying vec2 vUv;

// Depth linearization (avoids Three.js #include <packing> which conflicts with vite-plugin-glsl)
float getViewZ(float depth) {
  return cameraNear * cameraFar / (cameraFar - depth * (cameraFar - cameraNear));
}

float getDepth(vec2 uv) {
  float d = texture2D(tDepth, uv).x;
  float viewZ = getViewZ(d);
  return clamp((viewZ - cameraNear) / (cameraFar - cameraNear), 0.0, 1.0);
}

void main() {
  vec4 texel = texture2D(tDiffuse, vUv);
  float depth = getDepth(vUv);

  // DEBUG: Uncomment to visualize depth buffer (white=far, black=near)
  // gl_FragColor = vec4(vec3(depth), 1.0); return;

  // Non-linear fog amount — exponential falloff gives natural depth feel
  float fogAmount = 1.0 - exp(-depth * 5.5);
  fogAmount = smoothstep(0.0, 1.0, fogAmount);

  // Time-of-day factors from sun direction
  float sunHeight = uSunDirection.y;
  float dayFactor = smoothstep(-0.1, 0.3, sunHeight);
  float sunsetFactor = smoothstep(-0.05, 0.08, sunHeight) * (1.0 - smoothstep(0.08, 0.35, sunHeight));

  // === FIREWATCH COLOR RAMP ===
  // Three depth layers create the signature painted landscape look.
  // Near: warm atmospheric haze
  // Mid: richer atmospheric color
  // Far: mountain silhouette / horizon blend

  // Day ramp — golden haze → lavender-blue → warm sky horizon blend
  vec3 dayNear   = vec3(0.78, 0.72, 0.55);
  vec3 dayMid    = vec3(0.62, 0.58, 0.65);
  vec3 dayFar    = vec3(0.68, 0.62, 0.52);  // Matches sky horizon

  // Sunset ramp — deep orange → purple silhouettes → orange horizon
  vec3 sunsetNear = vec3(0.92, 0.50, 0.20);
  vec3 sunsetMid  = vec3(0.60, 0.22, 0.40); // Purple mountain silhouettes
  vec3 sunsetFar  = vec3(0.85, 0.38, 0.15); // Blends into orange sky

  // Night ramp — deep teal → navy → near-black
  vec3 nightNear = vec3(0.05, 0.06, 0.12);
  vec3 nightMid  = vec3(0.03, 0.04, 0.08);
  vec3 nightFar  = vec3(0.018, 0.015, 0.045);

  // Depth-based ramp interpolation
  float nearMid = smoothstep(0.0, 0.35, depth);
  float midFar  = smoothstep(0.25, 0.70, depth);

  vec3 dayFog    = mix(mix(dayNear, dayMid, nearMid), dayFar, midFar);
  vec3 sunsetFog = mix(mix(sunsetNear, sunsetMid, nearMid), sunsetFar, midFar);
  vec3 nightFog  = mix(mix(nightNear, nightMid, nearMid), nightFar, midFar);

  // Blend ramps by time of day
  vec3 fogColor = mix(nightFog, dayFog, dayFactor);
  fogColor = mix(fogColor, sunsetFog, sunsetFactor);

  // Apply fog — blend scene color toward fog ramp color
  vec3 color = mix(texel.rgb, fogColor, fogAmount * fogIntensity);

  gl_FragColor = vec4(color, texel.a);
}
