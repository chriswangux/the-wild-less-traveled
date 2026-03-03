uniform vec3 uSunDirection;
uniform float uSunIntensity;
uniform float uTimeOfDay;

varying vec3 vDirection;

const float PI = 3.14159265359;

void main() {
  vec3 dir = normalize(vDirection);
  float sunDot = max(dot(dir, uSunDirection), 0.0);
  float sunHeight = uSunDirection.y;
  float dayFactor = smoothstep(-0.15, 0.2, sunHeight);

  // ── Base sky gradient ──
  // Zenith to horizon color ramp — shifts with time of day
  vec3 zenithDay = vec3(0.22, 0.42, 0.85);       // Deep blue
  vec3 horizonDay = vec3(0.55, 0.7, 0.92);        // Pale blue
  vec3 zenithSunset = vec3(0.15, 0.15, 0.45);     // Deep indigo
  vec3 horizonSunset = vec3(0.85, 0.35, 0.15);    // Warm orange
  vec3 zenithNight = vec3(0.005, 0.008, 0.03);    // Near black
  vec3 horizonNight = vec3(0.01, 0.01, 0.04);     // Dark blue

  // Sunset factor — peaks when sun is near horizon
  float sunsetFactor = smoothstep(-0.05, 0.08, sunHeight) * (1.0 - smoothstep(0.08, 0.35, sunHeight));

  // Blend zenith and horizon colors based on time
  vec3 zenithColor = mix(zenithNight, zenithDay, dayFactor);
  zenithColor = mix(zenithColor, zenithSunset, sunsetFactor);

  vec3 horizonColor = mix(horizonNight, horizonDay, dayFactor);
  horizonColor = mix(horizonColor, horizonSunset, sunsetFactor);

  // Sky gradient — horizon to zenith
  float horizonBlend = pow(1.0 - max(dir.y, 0.0), 3.0);
  vec3 color = mix(zenithColor, horizonColor, horizonBlend);

  // ── Sun glow ──
  // Large soft halo around sun
  float sunHalo = pow(sunDot, 8.0) * 0.5 * uSunIntensity;
  vec3 sunHaloColor = mix(vec3(0.9, 0.4, 0.15), vec3(1.0, 0.95, 0.8), dayFactor);
  color += sunHaloColor * sunHalo;

  // Tight bright core
  float sunCore = pow(sunDot, 256.0) * 2.0 * uSunIntensity;
  color += vec3(1.0, 0.95, 0.85) * sunCore;

  // ── Horizon glow ──
  // Warm band at horizon in the sun's direction
  float sunHorizDir = max(dot(
    normalize(vec3(uSunDirection.x, 0.0, uSunDirection.z)),
    normalize(vec3(dir.x, 0.0, dir.z))
  ), 0.0);
  float horizGlow = pow(1.0 - abs(dir.y), 6.0) * pow(sunHorizDir, 3.0);
  vec3 horizGlowColor = mix(vec3(0.7, 0.2, 0.1), vec3(1.0, 0.55, 0.2), sunsetFactor);
  color += horizGlowColor * horizGlow * smoothstep(-0.1, 0.15, sunHeight) * 0.8;

  // Opposite-side horizon tint (dawn/dusk pink-purple backscatter)
  float backHoriz = pow(1.0 - abs(dir.y), 5.0) * pow(1.0 - sunHorizDir, 2.0);
  color += vec3(0.3, 0.15, 0.35) * backHoriz * sunsetFactor * 0.4;

  // ── Ground hemisphere ──
  float groundFade = smoothstep(-0.02, 0.0, dir.y);
  vec3 groundColor = mix(vec3(0.02, 0.015, 0.01), vec3(0.06, 0.08, 0.07), dayFactor);
  color = mix(groundColor, color, groundFade);

  // ── Tone mapping ──
  color = pow(color, vec3(0.9)); // Slight gamma lift for richness

  gl_FragColor = vec4(color, 1.0);
}
