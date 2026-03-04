uniform vec3 uSunDirection;
uniform vec3 uSunColor;
uniform float uSunIntensity;
uniform vec3 uAmbientColor;
uniform vec3 uFogColor;
uniform float uFogDensity;
uniform float uMoonIntensity;

varying vec3 vWorldPosition;
varying vec3 vNormal;
varying float vTreeType;
varying float vHeightFactor;
varying float vInstanceSeed;

void main() {
  vec3 normal = normalize(vNormal);
  vec3 viewDir = normalize(cameraPosition - vWorldPosition);

  // === PER-INSTANCE COLOR VARIATION ===
  // Warmer, richer base colors with per-tree hue variation
  float seed = vInstanceSeed;

  // Conifer range: deep pine → olive → blue-green
  vec3 coniferA = vec3(0.10, 0.24, 0.07);    // Rich pine
  vec3 coniferB = vec3(0.16, 0.22, 0.06);    // Olive variant
  vec3 coniferColor = mix(coniferA, coniferB, seed);

  // Deciduous range: leafy green → golden-green → warm emerald
  vec3 deciduousA = vec3(0.16, 0.32, 0.08);  // Leafy green
  vec3 deciduousB = vec3(0.26, 0.30, 0.07);  // Golden-green
  vec3 deciduousColor = mix(deciduousA, deciduousB, seed);

  // Bush range: green → warm sage
  vec3 bushA = vec3(0.18, 0.26, 0.08);       // Green shrub
  vec3 bushB = vec3(0.24, 0.24, 0.07);       // Warm sage
  vec3 bushColor = mix(bushA, bushB, seed);

  // Trunk — warmer bark
  vec3 trunkColor = vec3(0.26, 0.16, 0.09);

  // Subtle autumn hints — only ~5% of deciduous trees, muted tones
  vec3 autumnTint = vec3(0.30, 0.26, 0.10);  // Muted olive-gold, not bright orange
  float autumnFactor = smoothstep(0.92, 0.98, seed); // ~5% of trees

  // Select base foliage color by type
  vec3 foliageColor;
  if (vTreeType < 0.5) {
    foliageColor = coniferColor;
  } else if (vTreeType < 1.5) {
    foliageColor = mix(deciduousColor, autumnTint, autumnFactor * 0.5);
  } else {
    foliageColor = bushColor;
  }

  // Trunk vs foliage — trunk is at the bottom
  float isTrunk = step(vHeightFactor, 0.5) * (1.0 - step(vTreeType, 1.5));
  vec3 baseColor = mix(foliageColor, trunkColor, isTrunk * 0.7);

  // === LIGHTING ===
  // Gate all sun contributions — drops to zero once sun is below horizon
  float sunHeight = uSunDirection.y;
  float sunVis = smoothstep(0.0, 0.15, sunHeight);

  float NdotL = dot(normal, uSunDirection);
  float wrap = NdotL * 0.5 + 0.5;

  // Subsurface scattering for foliage
  float backlight = max(dot(-normal, uSunDirection), 0.0);
  vec3 sss = foliageColor * backlight * 0.35 * uSunIntensity * sunVis * (1.0 - isTrunk);

  vec3 diffuse = baseColor * uSunColor * wrap * uSunIntensity * sunVis;
  vec3 ambient = baseColor * uAmbientColor * 0.5;
  vec3 color = diffuse + ambient + sss;

  // Moonlight
  vec3 moonDir = -uSunDirection;
  float moonUp = max(moonDir.y, 0.0);
  float moonIntensity = smoothstep(0.0, 0.3, moonUp) * 0.50 * uMoonIntensity;
  float moonNdotL = max(dot(normal, moonDir), 0.0);
  color += baseColor * vec3(0.25, 0.32, 0.52) * (moonNdotL * 0.5 + 0.5) * moonIntensity;

  // === RIM LIGHTING ===
  // Backlighting through leaves — only when sun is visible
  float rim = pow(1.0 - max(dot(viewDir, normal), 0.0), 3.0);
  float sunsetFactor = smoothstep(-0.05, 0.08, sunHeight) * (1.0 - smoothstep(0.08, 0.35, sunHeight));
  float rimStrength = mix(0.12, 0.55, sunsetFactor);
  vec3 rimColor = uSunColor * rim * rimStrength * uSunIntensity * sunVis;
  color += rimColor * (1.0 - isTrunk);

  // === DISTANCE FOG with height-based density ===
  float dist = length(vWorldPosition - cameraPosition);
  float heightFogBoost = smoothstep(25.0, 5.0, vWorldPosition.y) * 2.0;
  float adjustedFogDensity = uFogDensity * (1.0 + heightFogBoost);
  float fogFactor = 1.0 - exp(-dist * adjustedFogDensity);

  // Night-adjusted fog color — at night, fog should be dark, not warm
  // uFogColor can be warm during dusk transition; darken it when sun is down
  vec3 nightFogColor = vec3(0.02, 0.025, 0.05);
  vec3 treeFogColor = mix(nightFogColor, uFogColor, sunVis);

  // === DISTANCE DESATURATION ===
  float distanceFade = smoothstep(80.0, 200.0, dist);
  float luma = dot(color, vec3(0.299, 0.587, 0.114));
  vec3 desaturated = vec3(luma);
  color = mix(color, mix(desaturated, treeFogColor, 0.35), distanceFade * 0.55);

  // Apply fog
  color = mix(color, treeFogColor, fogFactor);

  gl_FragColor = vec4(color, 1.0);
}
