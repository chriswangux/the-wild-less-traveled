#include ./lib/noise.glsl

uniform float uTime;
uniform vec3 uSunDirection;
uniform vec3 uSunColor;
uniform float uSunIntensity;
uniform vec3 uAmbientColor;
uniform vec3 uFogColor;
uniform float uFogDensity;
uniform float uTimeOfDay;

varying vec3 vWorldPosition;
varying vec3 vNormal;
varying vec2 vUv;

void main() {
  vec3 normal = normalize(vNormal);
  vec3 viewDir = normalize(cameraPosition - vWorldPosition);

  float dayFactor = smoothstep(-0.1, 0.3, uSunDirection.y);
  float sunsetFactor = smoothstep(-0.05, 0.08, uSunDirection.y) * (1.0 - smoothstep(0.08, 0.35, uSunDirection.y));

  // Water base colors
  vec3 deepWater = vec3(0.04, 0.12, 0.2);
  vec3 shallowWater = vec3(0.08, 0.22, 0.3);
  vec3 nightWater = vec3(0.02, 0.03, 0.08);
  vec3 waterColor = mix(nightWater, mix(deepWater, shallowWater, 0.3), dayFactor);

  // Fresnel — stronger at grazing angles (distant water)
  float fresnel = pow(1.0 - max(dot(viewDir, normal), 0.0), 4.0);
  fresnel = mix(0.06, 1.0, fresnel);

  // Sky reflection colors matched to actual sky shader
  vec3 reflectDir = reflect(-viewDir, normal);
  float skyUp = max(reflectDir.y, 0.0);

  vec3 skyHorizon = vec3(0.55, 0.7, 0.92);
  vec3 skyZenith = vec3(0.22, 0.42, 0.85);
  vec3 daySkyReflect = mix(skyHorizon, skyZenith, skyUp);

  vec3 sunsetReflect = mix(vec3(0.7, 0.35, 0.15), vec3(0.3, 0.2, 0.5), skyUp);
  vec3 nightReflect = vec3(0.02, 0.025, 0.06);

  vec3 skyReflection = mix(nightReflect, daySkyReflect, dayFactor);
  skyReflection = mix(skyReflection, sunsetReflect, sunsetFactor);

  // Sun specular
  vec3 halfDir = normalize(viewDir + uSunDirection);
  float spec = pow(max(dot(normal, halfDir), 0.0), 256.0);
  vec3 specular = uSunColor * spec * uSunIntensity * 3.0;

  // Moon specular
  vec3 moonDir = -uSunDirection;
  vec3 moonHalf = normalize(viewDir + moonDir);
  float moonSpec = pow(max(dot(normal, moonHalf), 0.0), 128.0);
  vec3 moonSpecular = vec3(0.6, 0.65, 0.8) * moonSpec * (1.0 - dayFactor) * 0.3;

  // Compose
  vec3 color = mix(waterColor, skyReflection, fresnel);
  color += specular + moonSpecular;
  color += waterColor * uAmbientColor * 0.3;

  // Caustic shimmer
  float caustic = snoise(vec3(vWorldPosition.xz * 0.3, uTime * 0.5));
  caustic = pow(caustic * 0.5 + 0.5, 3.0) * 0.08 * dayFactor;
  color += vec3(caustic);

  // Distance fog — blend toward sky horizon so water meets sky seamlessly
  float dist = length(vWorldPosition - cameraPosition);
  float fogFactor = 1.0 - exp(-dist * uFogDensity);

  vec3 horizonNight = vec3(0.01, 0.01, 0.04);
  vec3 fogTarget = mix(horizonNight, skyHorizon * 0.9 + vec3(0.7, 0.35, 0.15) * sunsetFactor * 0.3, dayFactor);
  color = mix(color, fogTarget, fogFactor);

  // Distant water becomes fully opaque so no black shows through
  float alpha = mix(0.92, 1.0, fogFactor);

  gl_FragColor = vec4(color, alpha);
}
