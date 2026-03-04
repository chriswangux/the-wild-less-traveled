#include ./lib/noise.glsl

uniform float uTime;
uniform vec3 uSunDirection;
uniform vec3 uSunColor;
uniform float uSunIntensity;
uniform vec3 uAmbientColor;
uniform vec3 uFogColor;
uniform float uFogDensity;
uniform float uSeed;
uniform float uMoonIntensity;

varying vec3 vWorldPosition;
varying vec3 vNormal;
varying float vHeight;
varying float vSlope;

const float WATER_LEVEL = 3.0;

void main() {
  vec3 normal = normalize(vNormal);

  // Biome colors — WPA poster-inspired warm palette
  vec3 grassColor = vec3(0.18, 0.32, 0.08);      // Rich warm green
  vec3 dryGrassColor = vec3(0.42, 0.34, 0.12);   // Golden-green dry grass
  vec3 rockColor = vec3(0.38, 0.30, 0.24);       // Warm brown-gray stone
  vec3 snowColor = vec3(0.88, 0.86, 0.82);       // Warm off-white
  vec3 sandColor = vec3(0.60, 0.48, 0.28);       // Warm amber sand
  vec3 dirtColor = vec3(0.32, 0.22, 0.12);       // Rich sienna earth

  // Noise for texture variation (offset by seed)
  float detailNoise = snoise(vWorldPosition * 0.15 + uSeed) * 0.5 + 0.5;
  float microNoise = snoise(vWorldPosition * 0.8 + uSeed * 1.7) * 0.5 + 0.5;

  // Sand near water
  float sandFactor = smoothstep(WATER_LEVEL, WATER_LEVEL + 3.0, vHeight);

  // Grass blend — mix dry and green grass
  vec3 grassBlend = mix(grassColor, dryGrassColor, detailNoise * 0.6 + microNoise * 0.2);

  // Rock by slope
  float rockFactor = smoothstep(0.3, 0.6, vSlope);
  rockFactor = max(rockFactor, smoothstep(35.0, 42.0, vHeight) * 0.5);

  // Snow by height
  float snowFactor = smoothstep(38.0, 46.0, vHeight);
  snowFactor *= (1.0 - vSlope * 1.5); // Less snow on steep slopes
  snowFactor = clamp(snowFactor, 0.0, 1.0);

  // Dirt patches
  float dirtFactor = smoothstep(0.4, 0.6, microNoise) * (1.0 - snowFactor) * 0.2;

  // Blend biomes
  vec3 baseColor = mix(sandColor, grassBlend, sandFactor);
  baseColor = mix(baseColor, dirtColor, dirtFactor);
  baseColor = mix(baseColor, rockColor, rockFactor);
  baseColor = mix(baseColor, snowColor, snowFactor);

  // Lighting
  float NdotL = max(dot(normal, uSunDirection), 0.0);
  float halfLambert = NdotL * 0.5 + 0.5;

  vec3 diffuse = baseColor * uSunColor * halfLambert * uSunIntensity;
  vec3 ambient = baseColor * uAmbientColor * 0.6;

  // Sky bounce — indirect light from the bright sky onto horizontal surfaces
  // Prevents terrain from going black at sunset (when sun is horizontal
  // but sky overhead is still bright)
  float skyBounce = max(normal.y, 0.0);
  float dayFactor2 = smoothstep(-0.1, 0.3, uSunDirection.y);
  vec3 skyLight = baseColor * vec3(0.18, 0.20, 0.28) * skyBounce * (dayFactor2 * 0.5 + 0.15);

  vec3 color = diffuse + ambient + skyLight;

  // Moonlight — cool blue illumination when sun is below horizon
  vec3 moonDir = -uSunDirection;
  float moonUp = max(moonDir.y, 0.0);
  float moonIntensity = smoothstep(0.0, 0.3, moonUp) * 0.55 * uMoonIntensity;
  float moonNdotL = max(dot(normal, moonDir), 0.0);
  float moonWrap = moonNdotL * 0.5 + 0.5;
  color += baseColor * vec3(0.30, 0.38, 0.58) * moonWrap * moonIntensity;

  // Distance fog with height-based density — mist pools in valleys
  float dist = length(vWorldPosition - cameraPosition);
  float heightFogBoost = smoothstep(25.0, 5.0, vWorldPosition.y) * 2.0;
  float adjustedFogDensity = uFogDensity * (1.0 + heightFogBoost);
  float fogFactor = 1.0 - exp(-dist * adjustedFogDensity);

  float dayFactor = smoothstep(-0.1, 0.3, uSunDirection.y);
  float sunsetFactor = smoothstep(-0.05, 0.08, uSunDirection.y) * (1.0 - smoothstep(0.08, 0.35, uSunDirection.y));
  vec3 horizonDay = vec3(0.68, 0.62, 0.52);
  vec3 horizonSunset = vec3(0.85, 0.38, 0.15);
  vec3 horizonNight = vec3(0.018, 0.015, 0.045);
  vec3 fogTarget = mix(horizonNight, horizonDay * 0.7, dayFactor);
  fogTarget = mix(fogTarget, horizonSunset * 0.6, sunsetFactor);
  // Blend between uFogColor (close fog) and sky horizon (far fog)
  vec3 fogColor = mix(uFogColor, fogTarget, smoothstep(0.0, 0.6, fogFactor));
  color = mix(color, fogColor, fogFactor);

  gl_FragColor = vec4(color, 1.0);
}
