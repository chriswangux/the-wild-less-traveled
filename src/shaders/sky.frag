uniform vec3 uSunDirection;
uniform float uSunIntensity;
uniform float uTimeOfDay;
uniform float uMoonIntensity;

varying vec3 vDirection;

const float PI = 3.14159265359;

// Firewatch-style multi-band sky gradient
// Instead of a smooth zenith-to-horizon blend, the sky is divided into
// distinct color bands that create a painted, WPA poster look.
// Each time of day defines a full 5-stop vertical color ramp.

// Smooth interpolation between 5 vertical color stops
vec3 skyRamp(float elevation, vec3 c0, vec3 c1, vec3 c2, vec3 c3, vec3 c4) {
  // Elevation: 0 = horizon, 1 = zenith
  // Stops at: 0.0, 0.08, 0.22, 0.45, 1.0
  // Clustered near horizon for rich banding at eye level
  if (elevation < 0.08) return mix(c0, c1, elevation / 0.08);
  if (elevation < 0.22) return mix(c1, c2, (elevation - 0.08) / 0.14);
  if (elevation < 0.45) return mix(c2, c3, (elevation - 0.22) / 0.23);
  return mix(c3, c4, clamp((elevation - 0.45) / 0.55, 0.0, 1.0));
}

void main() {
  vec3 dir = normalize(vDirection);
  float sunDot = max(dot(dir, uSunDirection), 0.0);
  float sunHeight = uSunDirection.y;

  // Elevation: how far above the horizon (0=horizon, 1=zenith)
  float elevation = max(dir.y, 0.0);
  // Use a gentle curve so more color detail is visible at lower elevations
  float e = pow(elevation, 0.85);

  // Time-of-day blend factors
  float dayFactor = smoothstep(-0.1, 0.3, sunHeight);
  float sunsetFactor = smoothstep(-0.05, 0.08, sunHeight) * (1.0 - smoothstep(0.08, 0.35, sunHeight));
  float dawnFactor = smoothstep(-0.05, 0.08, sunHeight) * (1.0 - smoothstep(0.08, 0.25, sunHeight));
  // Separate dawn from sunset using timeOfDay
  float isDawn = step(uTimeOfDay, 0.5); // 1 if first half of day (dawn side)
  dawnFactor *= isDawn;
  sunsetFactor *= (1.0 - isDawn);

  // === DAY SKY RAMP ===
  // Warm golden-haze horizon → clear blue zenith
  vec3 dayH  = vec3(0.72, 0.65, 0.52);  // Warm golden haze
  vec3 dayL  = vec3(0.55, 0.60, 0.72);  // Pale warm blue-lavender
  vec3 dayM  = vec3(0.35, 0.50, 0.82);  // Clear warm blue
  vec3 dayU  = vec3(0.22, 0.40, 0.82);  // Rich blue
  vec3 dayZ  = vec3(0.15, 0.30, 0.72);  // Deep blue zenith

  // === SUNSET SKY RAMP ===
  // Intense orange-red horizon → pink → magenta-purple → deep indigo
  vec3 sunsetH = vec3(0.95, 0.42, 0.12);  // Intense warm orange
  vec3 sunsetL = vec3(0.88, 0.35, 0.28);  // Salmon-pink
  vec3 sunsetM = vec3(0.62, 0.22, 0.48);  // Rich magenta-purple
  vec3 sunsetU = vec3(0.25, 0.12, 0.42);  // Deep indigo
  vec3 sunsetZ = vec3(0.12, 0.08, 0.28);  // Dark violet

  // === DAWN SKY RAMP ===
  // Peach-rose horizon → lavender → pale purple-blue → blue
  vec3 dawnH = vec3(0.90, 0.55, 0.35);   // Warm peach
  vec3 dawnL = vec3(0.78, 0.48, 0.52);   // Rose-pink
  vec3 dawnM = vec3(0.52, 0.38, 0.62);   // Lavender-purple
  vec3 dawnU = vec3(0.25, 0.25, 0.55);   // Muted blue-purple
  vec3 dawnZ = vec3(0.12, 0.12, 0.35);   // Deep pre-dawn blue

  // === NIGHT SKY RAMP ===
  // Dark blue-gray horizon → near-black zenith
  vec3 nightH = vec3(0.018, 0.015, 0.045);  // Dark horizon glow
  vec3 nightL = vec3(0.012, 0.012, 0.04);   // Deep navy
  vec3 nightM = vec3(0.008, 0.008, 0.032);  // Near-black blue
  vec3 nightU = vec3(0.005, 0.006, 0.025);  // Near-black
  vec3 nightZ = vec3(0.003, 0.004, 0.018);  // Deepest

  // Sample each ramp at current elevation
  vec3 dayColor    = skyRamp(e, dayH, dayL, dayM, dayU, dayZ);
  vec3 sunsetColor = skyRamp(e, sunsetH, sunsetL, sunsetM, sunsetU, sunsetZ);
  vec3 dawnColor   = skyRamp(e, dawnH, dawnL, dawnM, dawnU, dawnZ);
  vec3 nightColor  = skyRamp(e, nightH, nightL, nightM, nightU, nightZ);

  // Blend ramps by time of day
  vec3 color = mix(nightColor, dayColor, dayFactor);
  color = mix(color, sunsetColor, sunsetFactor);
  color = mix(color, dawnColor, dawnFactor);

  // === SUN-DIRECTIONAL WARMING ===
  // Firewatch's key technique: the half of the sky facing the sun is
  // warmer than the opposite side, creating an asymmetric painted look
  float sunHorizDir = max(dot(
    normalize(vec3(uSunDirection.x, 0.0, uSunDirection.z)),
    normalize(vec3(dir.x, 0.0, dir.z))
  ), 0.0);

  // Wide warm wash on the sun side
  float sunWash = pow(sunHorizDir, 1.5) * 0.35;
  vec3 warmShift = mix(vec3(0.15, 0.06, 0.02), vec3(0.25, 0.12, 0.04), sunsetFactor + dawnFactor);
  color += warmShift * sunWash * smoothstep(-0.1, 0.15, sunHeight);

  // Cool purple tint on the anti-sun side
  float antiSunWash = pow(1.0 - sunHorizDir, 2.0) * 0.15;
  color += vec3(0.06, 0.02, 0.12) * antiSunWash * (sunsetFactor + dawnFactor);

  // === ATMOSPHERIC SUN GLOW ===
  // Wide, soft atmospheric glow — not a tight disc but a hemisphere of warmth
  // This is what gives Firewatch skies their "golden hour all day" feel

  // Large soft halo
  float sunHalo = pow(sunDot, 5.0) * 0.6 * uSunIntensity;
  vec3 haloColor = mix(vec3(0.85, 0.40, 0.15), vec3(1.0, 0.90, 0.70), dayFactor);
  color += haloColor * sunHalo;

  // Medium glow ring
  float sunGlow = pow(sunDot, 16.0) * 0.8 * uSunIntensity;
  vec3 glowColor = mix(vec3(1.0, 0.50, 0.18), vec3(1.0, 0.95, 0.80), dayFactor);
  color += glowColor * sunGlow;

  // Tight bright core
  float sunCore = pow(sunDot, 256.0) * 2.5 * uSunIntensity;
  color += vec3(1.0, 0.96, 0.88) * sunCore;

  // === HORIZON GLOW BAND ===
  // Wide warm band at the horizon in the sun's direction
  float horizGlow = pow(1.0 - abs(dir.y), 8.0) * pow(sunHorizDir, 2.0);
  vec3 horizGlowColor = mix(vec3(0.8, 0.25, 0.08), vec3(1.0, 0.60, 0.25), sunsetFactor + dawnFactor);
  color += horizGlowColor * horizGlow * smoothstep(-0.1, 0.12, sunHeight) * 0.9;

  // Wrap-around horizon warmth (even opposite side gets a little warm)
  float horizWrap = pow(1.0 - abs(dir.y), 6.0) * 0.15;
  color += vec3(0.12, 0.06, 0.04) * horizWrap * smoothstep(-0.05, 0.1, sunHeight);

  // === OPPOSITE-SIDE BACKSCATTER ===
  // Dawn/dusk pink-purple backscatter on the anti-sun horizon
  float backHoriz = pow(1.0 - abs(dir.y), 5.0) * pow(1.0 - sunHorizDir, 2.0);
  color += vec3(0.35, 0.15, 0.40) * backHoriz * (sunsetFactor + dawnFactor) * 0.45;

  // === MOON GLOW ===
  // Cool silver-blue disc and atmospheric halo opposite the sun
  vec3 moonDir = -uSunDirection;
  float moonDot = max(dot(dir, moonDir), 0.0);
  float moonUp = max(moonDir.y, 0.0);
  float moonVisible = smoothstep(0.0, 0.25, moonUp) * (1.0 - dayFactor) * uMoonIntensity;

  // Wide atmospheric halo — complements the mesh glow texture
  float moonHalo = pow(moonDot, 3.0) * 0.30 * moonVisible;
  color += vec3(0.18, 0.22, 0.38) * moonHalo;

  // Tighter glow ring around the moon
  float moonGlow = pow(moonDot, 16.0) * 0.45 * moonVisible;
  color += vec3(0.30, 0.35, 0.52) * moonGlow;

  // Moonlit horizon wash — subtle cool glow on the moon's side of the horizon
  float moonHorizDir = max(dot(
    normalize(vec3(moonDir.x, 0.0, moonDir.z)),
    normalize(vec3(dir.x, 0.0, dir.z))
  ), 0.0);
  float moonHorizGlow = pow(1.0 - abs(dir.y), 5.0) * pow(moonHorizDir, 2.5) * 0.12;
  color += vec3(0.15, 0.18, 0.30) * moonHorizGlow * moonVisible;

  // === GROUND HEMISPHERE ===
  float groundFade = smoothstep(-0.02, 0.0, dir.y);
  vec3 groundColor = mix(vec3(0.015, 0.012, 0.008), vec3(0.06, 0.06, 0.05), dayFactor);
  color = mix(groundColor, color, groundFade);

  // === SUBTLE COLOR BANDING ===
  // Add very slight quantization to create the Firewatch "painted" feel
  // This makes the gradient look less CG and more like layered paint
  float bandStrength = 0.025 * (1.0 + sunsetFactor * 0.5);
  vec3 banded = floor(color / bandStrength + 0.5) * bandStrength;
  color = mix(color, banded, 0.15);

  // Gentle tone mapping for richness
  color = pow(color, vec3(0.92));

  gl_FragColor = vec4(color, 1.0);
}
