#include ./lib/noise.glsl

uniform float uTime;
uniform vec3 uSunDirection;
uniform vec3 uSunColor;
uniform float uSunIntensity;
uniform vec3 uAmbientColor;
uniform vec3 uFogColor;
uniform float uFogDensity;

varying vec3 vWorldPosition;
varying vec3 vNormal;
varying float vHeight;
varying float vSlope;

const float WATER_LEVEL = 3.0;

void main() {
  vec3 normal = normalize(vNormal);

  // Biome colors
  vec3 grassColor = vec3(0.15, 0.28, 0.08);     // Deep forest green
  vec3 dryGrassColor = vec3(0.35, 0.30, 0.12);   // Dry grass
  vec3 rockColor = vec3(0.35, 0.30, 0.26);       // Warm stone
  vec3 snowColor = vec3(0.85, 0.88, 0.92);       // Slightly blue-white
  vec3 sandColor = vec3(0.55, 0.48, 0.32);       // Shoreline sand
  vec3 dirtColor = vec3(0.25, 0.18, 0.10);       // Exposed dirt

  // Noise for texture variation
  float detailNoise = snoise(vWorldPosition * 0.15) * 0.5 + 0.5;
  float microNoise = snoise(vWorldPosition * 0.8) * 0.5 + 0.5;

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
  vec3 color = diffuse + ambient;

  // Distance fog — blend toward sky horizon color for seamless transition
  float dist = length(vWorldPosition - cameraPosition);
  float fogFactor = 1.0 - exp(-dist * uFogDensity);

  float dayFactor = smoothstep(-0.1, 0.3, uSunDirection.y);
  float sunsetFactor = smoothstep(-0.05, 0.08, uSunDirection.y) * (1.0 - smoothstep(0.08, 0.35, uSunDirection.y));
  vec3 horizonDay = vec3(0.55, 0.7, 0.92);
  vec3 horizonSunset = vec3(0.7, 0.35, 0.15);
  vec3 horizonNight = vec3(0.01, 0.01, 0.04);
  vec3 fogTarget = mix(horizonNight, horizonDay * 0.7, dayFactor);
  fogTarget = mix(fogTarget, horizonSunset * 0.6, sunsetFactor);
  // Blend between uFogColor (close fog) and sky horizon (far fog)
  vec3 fogColor = mix(uFogColor, fogTarget, smoothstep(0.0, 0.6, fogFactor));
  color = mix(color, fogColor, fogFactor);

  gl_FragColor = vec4(color, 1.0);
}
