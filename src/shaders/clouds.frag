#include ./lib/noise.glsl

uniform float uTime;
uniform vec3 uSunDirection;
uniform vec3 uSunColor;
uniform float uSunIntensity;
uniform float uTimeOfDay;

varying vec3 vDirection;

void main() {
  vec3 dir = normalize(vDirection);

  // Only render above horizon
  if (dir.y < 0.02) discard;

  // Project onto a flat plane at altitude — creates perspective-correct cloud UVs
  vec2 cloudUV = dir.xz / (dir.y + 0.1) * 0.8;

  // Animate cloud drift
  vec2 drift = vec2(uTime * 0.003, uTime * 0.001);
  vec2 uv1 = cloudUV * 0.4 + drift;
  vec2 uv2 = cloudUV * 0.8 - drift * 1.3;
  vec2 uv3 = cloudUV * 1.6 + drift * 0.7;

  // Layered FBM cloud density
  float n1 = snoise(vec3(uv1, 0.0)) * 0.5 + 0.5;
  float n2 = snoise(vec3(uv2, 1.0)) * 0.5 + 0.5;
  float n3 = snoise(vec3(uv3, 2.0)) * 0.5 + 0.5;

  float density = n1 * 0.5 + n2 * 0.3 + n3 * 0.2;

  // Shape — carve out cloud forms
  density = smoothstep(0.42, 0.7, density);

  // Wispy edges
  float edge = snoise(vec3(cloudUV * 2.0 + drift * 2.0, 3.0));
  density *= smoothstep(-0.2, 0.3, edge * 0.5 + 0.5);

  // Fade at horizon and zenith
  float altFade = smoothstep(0.02, 0.15, dir.y) * smoothstep(0.95, 0.5, dir.y);
  density *= altFade;

  // Cloud base color — lit by sun
  float dayFactor = smoothstep(-0.1, 0.2, uSunDirection.y);

  // Daytime: bright white
  vec3 cloudLit = vec3(0.95, 0.95, 0.98) * dayFactor;

  // Sunset/sunrise: warm orange/pink
  float sunsetFactor = smoothstep(0.0, 0.15, uSunDirection.y) * (1.0 - smoothstep(0.15, 0.4, uSunDirection.y));
  vec3 sunsetColor = vec3(1.0, 0.6, 0.35) * sunsetFactor * 1.5;

  // Night: dark blue-gray
  vec3 nightCloud = vec3(0.05, 0.05, 0.1) * (1.0 - dayFactor);

  // Sun-facing illumination
  float sunDot = max(dot(normalize(vec3(dir.x, 0.0, dir.z)), normalize(vec3(uSunDirection.x, 0.0, uSunDirection.z))), 0.0);
  float silverLining = pow(sunDot, 4.0) * 0.3 * dayFactor;

  vec3 cloudColor = cloudLit + sunsetColor + nightCloud + vec3(silverLining);

  // Shadow on cloud underside — darken based on thickness
  float selfShadow = 1.0 - density * 0.3;
  cloudColor *= selfShadow;

  // Overall cloud opacity
  float alpha = density * 0.55;

  // Reduce clouds at night
  alpha *= mix(0.3, 1.0, dayFactor);

  if (alpha < 0.005) discard;

  gl_FragColor = vec4(cloudColor, alpha);
}
