uniform vec3 uSunDirection;
uniform vec3 uSunColor;
uniform float uSunIntensity;
uniform vec3 uAmbientColor;
uniform vec3 uFogColor;
uniform float uFogDensity;

varying vec3 vWorldPosition;
varying vec3 vNormal;
varying float vTreeType;
varying float vHeightFactor;

void main() {
  vec3 normal = normalize(vNormal);

  // Tree colors by type
  vec3 coniferColor = vec3(0.08, 0.18, 0.06);    // Dark pine
  vec3 deciduousColor = vec3(0.12, 0.26, 0.07);   // Leafy green
  vec3 bushColor = vec3(0.15, 0.22, 0.08);         // Shrub green
  vec3 trunkColor = vec3(0.22, 0.14, 0.08);        // Brown bark

  // Select base color
  vec3 foliageColor;
  if (vTreeType < 0.5) {
    foliageColor = coniferColor;
  } else if (vTreeType < 1.5) {
    foliageColor = deciduousColor;
  } else {
    foliageColor = bushColor;
  }

  // Trunk vs foliage — trunk is at the bottom
  float isTrunk = step(vHeightFactor, 0.5) * (1.0 - step(vTreeType, 1.5));
  vec3 baseColor = mix(foliageColor, trunkColor, isTrunk * 0.7);

  // Lighting — wrap lighting for softer look
  float NdotL = dot(normal, uSunDirection);
  float wrap = NdotL * 0.5 + 0.5;

  // Subsurface-like scattering for foliage
  float backlight = max(dot(-normal, uSunDirection), 0.0);
  vec3 sss = foliageColor * backlight * 0.3 * uSunIntensity * (1.0 - isTrunk);

  vec3 diffuse = baseColor * uSunColor * wrap * uSunIntensity;
  vec3 ambient = baseColor * uAmbientColor * 0.5;
  vec3 color = diffuse + ambient + sss;

  // Distance fog
  float dist = length(vWorldPosition - cameraPosition);
  float fogFactor = 1.0 - exp(-dist * uFogDensity);
  color = mix(color, uFogColor, fogFactor);

  gl_FragColor = vec4(color, 1.0);
}
