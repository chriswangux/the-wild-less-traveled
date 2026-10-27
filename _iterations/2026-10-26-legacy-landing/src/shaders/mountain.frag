uniform vec3 uSunDirection;
uniform vec3 uSunColor;
uniform float uSunIntensity;
uniform vec3 uAmbientColor;
uniform vec3 uFogColor;
uniform float uFogDensity;
uniform float uMoonIntensity;
uniform float uRingIndex; // 0, 1, 2 — for per-ring fog tuning

varying vec3 vWorldPosition;
varying vec3 vNormal;
varying float vElevation;
varying float vSteepness;

void main() {
  vec3 normal = normalize(vNormal);

  // === BC/ALASKA MOUNTAIN COLORS ===
  // Dark exposed rock at base, lighter rock mid, snow at peaks
  vec3 rockDark  = vec3(0.22, 0.20, 0.18);   // Dark granite
  vec3 rockMid   = vec3(0.35, 0.32, 0.28);   // Mid gray-brown
  vec3 rockLight = vec3(0.48, 0.44, 0.38);   // Warm light rock
  vec3 snowColor = vec3(0.88, 0.90, 0.95);   // Blue-white glacier snow
  vec3 iceColor  = vec3(0.72, 0.82, 0.92);   // Glacier ice blue

  // Height-based rock gradient
  float rockBlend = smoothstep(0.0, 0.6, vElevation);
  vec3 rockColor = mix(rockDark, mix(rockMid, rockLight, rockBlend), rockBlend);

  // === SNOW CAPS ===
  // Snow line varies — lower on north-facing slopes, higher on south-facing
  // Steeper slopes shed snow (exposed rock faces)
  float snowLine = 0.52 + vSteepness * 0.2;
  float snowAmount = smoothstep(snowLine, snowLine + 0.12, vElevation);
  // Less snow on steep rock faces
  snowAmount *= smoothstep(0.75, 0.35, vSteepness);
  // Glacier ice in the transition zone
  float iceAmount = smoothstep(snowLine - 0.08, snowLine, vElevation)
                  * (1.0 - smoothstep(snowLine, snowLine + 0.08, vElevation));
  iceAmount *= smoothstep(0.6, 0.3, vSteepness) * 0.5;

  vec3 baseColor = mix(rockColor, snowColor, snowAmount);
  baseColor = mix(baseColor, iceColor, iceAmount);

  // === LIGHTING ===
  float NdotL = max(dot(normal, uSunDirection), 0.0);
  float wrap = NdotL * 0.5 + 0.5;

  vec3 diffuse = baseColor * uSunColor * wrap * uSunIntensity;
  vec3 ambient = baseColor * uAmbientColor * 0.4;
  vec3 color = diffuse + ambient;

  // Moonlight — snow caps catch moonlight beautifully
  vec3 moonDir = -uSunDirection;
  float moonUp = max(moonDir.y, 0.0);
  float moonIntensity = smoothstep(0.0, 0.3, moonUp) * 0.50 * uMoonIntensity;
  float moonNdotL = max(dot(normal, moonDir), 0.0);
  // Snow reflects more moonlight than rock
  float moonReflectivity = mix(0.6, 1.0, snowAmount);
  color += baseColor * vec3(0.30, 0.38, 0.58) * moonNdotL * moonIntensity * moonReflectivity;

  // Subtle rim light on mountain edges at sunset
  float sunHeight = uSunDirection.y;
  float sunsetFactor = smoothstep(-0.05, 0.08, sunHeight) * (1.0 - smoothstep(0.08, 0.35, sunHeight));
  vec3 viewDir = normalize(cameraPosition - vWorldPosition);
  float rim = pow(1.0 - max(dot(viewDir, normal), 0.0), 4.0);
  color += uSunColor * rim * sunsetFactor * 0.25 * uSunIntensity;

  // === ATMOSPHERIC FOG ===
  // Mountains are far away — heavy fog creates the layered silhouette look
  // Each ring gets progressively more fogged
  float dist = length(vWorldPosition - cameraPosition);
  float fogMultiplier = 1.5 + uRingIndex * 0.8; // Farther rings = more fog
  float fogFactor = 1.0 - exp(-dist * uFogDensity * fogMultiplier);

  // Fog target blends with sky horizon for seamless transition
  float dayFactor = smoothstep(-0.1, 0.3, sunHeight);
  vec3 horizonDay = vec3(0.68, 0.62, 0.52);
  vec3 horizonSunset = vec3(0.85, 0.38, 0.15);
  vec3 horizonNight = vec3(0.018, 0.015, 0.045);
  vec3 fogTarget = mix(horizonNight, horizonDay, dayFactor);
  fogTarget = mix(fogTarget, horizonSunset, sunsetFactor);

  vec3 fogBlend = mix(uFogColor, fogTarget, smoothstep(0.0, 0.5, fogFactor));
  color = mix(color, fogBlend, fogFactor);

  gl_FragColor = vec4(color, 1.0);
}
