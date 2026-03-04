#include ./lib/noise.glsl

uniform float uTime;
uniform vec3 uSunDirection;
uniform vec3 uSunColor;
uniform float uSunIntensity;
uniform vec3 uAmbientColor;
uniform vec3 uFogColor;
uniform float uFogDensity;
uniform float uTimeOfDay;
uniform float uMoonIntensity;

varying vec3 vWorldPosition;
varying vec3 vNormal;
varying vec2 vUv;

void main() {
  vec3 normal = normalize(vNormal);
  vec3 viewDir = normalize(cameraPosition - vWorldPosition);

  float dayFactor = smoothstep(-0.1, 0.3, uSunDirection.y);
  float sunsetFactor = smoothstep(-0.05, 0.08, uSunDirection.y) * (1.0 - smoothstep(0.08, 0.35, uSunDirection.y));

  // Moon visibility
  vec3 moonDir = -uSunDirection;
  float moonUp = max(moonDir.y, 0.0);
  float moonVis = smoothstep(0.0, 0.25, moonUp) * (1.0 - dayFactor) * uMoonIntensity;

  // Water base colors
  vec3 deepWater = vec3(0.06, 0.12, 0.18);
  vec3 shallowWater = vec3(0.10, 0.20, 0.24);
  vec3 nightWater = vec3(0.025, 0.035, 0.08);
  vec3 sunsetWater = vec3(0.18, 0.10, 0.08);
  // Moonlit water is darker blue, not pure black
  vec3 moonlitWater = vec3(0.03, 0.05, 0.10) * (1.0 + moonVis * 0.5);
  vec3 waterColor = mix(moonlitWater, mix(deepWater, shallowWater, 0.3), dayFactor);
  waterColor = mix(waterColor, sunsetWater, sunsetFactor * 0.4);

  // Fresnel — stronger at grazing angles (distant water)
  float fresnel = pow(1.0 - max(dot(viewDir, normal), 0.0), 4.0);
  fresnel = mix(0.06, 1.0, fresnel);

  // Sky reflection colors
  vec3 reflectDir = reflect(-viewDir, normal);
  float skyUp = max(reflectDir.y, 0.0);

  vec3 skyHorizon = vec3(0.68, 0.62, 0.52);
  vec3 skyZenith = vec3(0.22, 0.40, 0.82);
  vec3 daySkyReflect = mix(skyHorizon, skyZenith, skyUp);

  vec3 sunsetReflect = mix(vec3(0.85, 0.40, 0.14), vec3(0.45, 0.18, 0.45), skyUp);

  // Night sky reflection — subtle, not glowing
  vec3 nightSkyHorizon = vec3(0.025, 0.03, 0.065);
  vec3 nightSkyZenith = vec3(0.015, 0.02, 0.05);
  vec3 nightReflect = mix(nightSkyHorizon, nightSkyZenith, skyUp);
  // Moon brightens sky reflection slightly
  nightReflect += vec3(0.03, 0.04, 0.08) * moonVis;
  // Moon's reflection — concentrated bright spot, not a wash
  float moonReflDot = max(dot(reflectDir, moonDir), 0.0);
  nightReflect += vec3(0.12, 0.14, 0.22) * pow(moonReflDot, 12.0) * moonVis;

  vec3 skyReflection = mix(nightReflect, daySkyReflect, dayFactor);
  skyReflection = mix(skyReflection, sunsetReflect, sunsetFactor);

  // Sun specular
  vec3 halfDir = normalize(viewDir + uSunDirection);
  float spec = pow(max(dot(normal, halfDir), 0.0), 256.0);
  vec3 specular = uSunColor * spec * uSunIntensity * 3.0;

  // Moon specular — bright silver path on the water
  vec3 moonHalf = normalize(viewDir + moonDir);
  float moonSpec = pow(max(dot(normal, moonHalf), 0.0), 128.0);
  vec3 moonSpecular = vec3(0.55, 0.62, 0.82) * moonSpec * moonVis * 1.0;

  // Moon wave highlights — subtle wave crests
  float moonWaveNdotL = max(dot(normal, moonDir), 0.0);
  vec3 moonWaveLight = vec3(0.04, 0.05, 0.10) * moonWaveNdotL * moonVis;

  // Sky bounce
  float skyBounce = dayFactor * 0.5 + 0.12 + moonVis * 0.08;
  vec3 skyAmbientWater = waterColor * vec3(0.12, 0.14, 0.22) * skyBounce;

  // Compose
  vec3 color = mix(waterColor, skyReflection, fresnel);
  color += specular + moonSpecular;
  color += moonWaveLight;
  color += waterColor * uAmbientColor * 0.3;
  color += skyAmbientWater;

  // Caustic shimmer — visible under both sun and moonlight
  float caustic = snoise(vec3(vWorldPosition.xz * 0.3, uTime * 0.5));
  float causticLight = dayFactor + moonVis * 0.4;
  caustic = pow(caustic * 0.5 + 0.5, 3.0) * 0.08 * causticLight;
  vec3 causticColor = mix(vec3(0.4, 0.5, 0.8), vec3(1.0), dayFactor); // Blue at night, white by day
  color += causticColor * caustic;

  // Shoreline glow — warm by day, cool by moonlight
  float shoreGlow = smoothstep(0.92, 1.0, fresnel) * 0.15;
  vec3 shoreColor = mix(vec3(0.12, 0.15, 0.30) * moonVis, vec3(0.45, 0.30, 0.12), dayFactor);
  color += shoreColor * shoreGlow;

  // Distance fog
  float dist = length(vWorldPosition - cameraPosition);
  float fogFactor = 1.0 - exp(-dist * uFogDensity);

  vec3 horizonNight = vec3(0.018, 0.015, 0.045);
  vec3 fogTarget = mix(horizonNight, skyHorizon * 0.9 + vec3(0.85, 0.38, 0.15) * sunsetFactor * 0.35, dayFactor);
  // Moonlit fog is slightly brighter/bluer
  fogTarget += vec3(0.02, 0.03, 0.06) * moonVis;
  color = mix(color, fogTarget, fogFactor);

  // Distant water becomes fully opaque so no black shows through
  float alpha = mix(0.92, 1.0, fogFactor);

  gl_FragColor = vec4(color, alpha);
}
