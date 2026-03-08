uniform vec3 uSunDirection;
uniform vec3 uSunColor;
uniform float uSunIntensity;
uniform vec3 uAmbientColor;
uniform vec3 uFogColor;
uniform float uFogDensity;
uniform float uMoonIntensity;

varying vec3 vWorldPosition;
varying vec3 vNormal;
varying float vBodyPart;
varying float vInstanceSeed;

void main() {
  vec3 normal = normalize(vNormal);
  vec3 viewDir = normalize(cameraPosition - vWorldPosition);
  float seed = vInstanceSeed;

  // === COW COLORING — warm earthy tones with per-instance variation ===
  vec3 warmBrown = vec3(0.40, 0.25, 0.14);
  vec3 darkBrown = vec3(0.22, 0.14, 0.08);
  vec3 cream     = vec3(0.68, 0.58, 0.42);
  vec3 russet    = vec3(0.48, 0.28, 0.12);

  vec3 bodyColor;
  if (seed < 0.35) {
    bodyColor = mix(warmBrown, cream, seed / 0.35 * 0.25);
  } else if (seed < 0.65) {
    bodyColor = mix(darkBrown, warmBrown, (seed - 0.35) / 0.3);
  } else {
    bodyColor = mix(russet, cream, (seed - 0.65) / 0.35 * 0.4);
  }

  vec3 baseColor = bodyColor;

  // Head/neck slightly lighter
  if (vBodyPart > 0.5 && vBodyPart < 1.5) {
    baseColor = mix(bodyColor, cream, 0.12);
  }
  // Legs darker
  else if (vBodyPart > 1.5 && vBodyPart < 2.5) {
    baseColor = bodyColor * 0.75;
  }
  // Horns/tail — muted
  else if (vBodyPart > 2.5) {
    baseColor = mix(bodyColor, vec3(0.30, 0.25, 0.18), 0.4);
  }

  // === LIGHTING (matching tree shader) ===
  float sunHeight = uSunDirection.y;
  float sunVis = smoothstep(0.0, 0.15, sunHeight);

  float NdotL = dot(normal, uSunDirection);
  float wrap = NdotL * 0.5 + 0.5;

  vec3 diffuse = baseColor * uSunColor * wrap * uSunIntensity * sunVis;
  vec3 ambient = baseColor * uAmbientColor * 0.5;
  vec3 color = diffuse + ambient;

  // Moonlight
  vec3 moonDir = -uSunDirection;
  float moonUp = max(moonDir.y, 0.0);
  float moonIntensity = smoothstep(0.0, 0.3, moonUp) * 0.50 * uMoonIntensity;
  float moonNdotL = max(dot(normal, moonDir), 0.0);
  color += baseColor * vec3(0.25, 0.32, 0.52) * (moonNdotL * 0.5 + 0.5) * moonIntensity;

  // === RIM LIGHTING ===
  float rim = pow(1.0 - max(dot(viewDir, normal), 0.0), 3.0);
  float sunsetFactor = smoothstep(-0.05, 0.08, sunHeight) * (1.0 - smoothstep(0.08, 0.35, sunHeight));
  float rimStrength = mix(0.08, 0.35, sunsetFactor);
  color += uSunColor * rim * rimStrength * uSunIntensity * sunVis;

  // === DISTANCE FOG ===
  float dist = length(vWorldPosition - cameraPosition);
  float heightFogBoost = smoothstep(25.0, 5.0, vWorldPosition.y) * 2.0;
  float adjustedFogDensity = uFogDensity * (1.0 + heightFogBoost);
  float fogFactor = 1.0 - exp(-dist * adjustedFogDensity);

  vec3 nightFogColor = vec3(0.02, 0.025, 0.05);
  vec3 cowFogColor = mix(nightFogColor, uFogColor, sunVis);

  // Distance desaturation
  float distanceFade = smoothstep(80.0, 200.0, dist);
  float luma = dot(color, vec3(0.299, 0.587, 0.114));
  vec3 desaturated = vec3(luma);
  color = mix(color, mix(desaturated, cowFogColor, 0.35), distanceFade * 0.55);

  color = mix(color, cowFogColor, fogFactor);

  gl_FragColor = vec4(color, 1.0);
}
