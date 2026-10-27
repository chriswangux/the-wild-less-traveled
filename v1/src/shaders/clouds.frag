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

  // Time-of-day factors
  float dayFactor = smoothstep(-0.1, 0.2, uSunDirection.y);
  float sunsetFactor = smoothstep(0.0, 0.15, uSunDirection.y) * (1.0 - smoothstep(0.15, 0.4, uSunDirection.y));

  // Sun-facing factor for directional lighting
  float sunDot = max(dot(
    normalize(vec3(dir.x, 0.0, dir.z)),
    normalize(vec3(uSunDirection.x, 0.0, uSunDirection.z))
  ), 0.0);

  // === CLOUD COLORS — Firewatch-style bold tinting ===

  // Daytime: warm off-white, slightly golden
  vec3 dayCloud = vec3(0.92, 0.90, 0.85) * dayFactor;

  // Sunset: bold orange-pink, the clouds catch fire
  vec3 sunsetBase = mix(vec3(0.95, 0.50, 0.22), vec3(1.0, 0.70, 0.40), sunDot);
  vec3 sunsetCloud = sunsetBase * sunsetFactor * 1.8;

  // Dawn: soft peach-rose
  float isDawn = step(uTimeOfDay, 0.5);
  vec3 dawnCloud = vec3(0.90, 0.60, 0.50) * sunsetFactor * isDawn * 1.2;

  // Night: dark blue-purple, barely visible
  vec3 nightCloud = vec3(0.04, 0.04, 0.08) * (1.0 - dayFactor);

  // Sun-facing silver lining — bright edge on sun side
  float silverLining = pow(sunDot, 3.0) * 0.4 * dayFactor;

  // Cloud underside shadow at sunset — adds depth
  float undersideShadow = smoothstep(0.3, 0.0, dir.y) * sunsetFactor * 0.3;
  vec3 shadowTint = vec3(0.3, 0.08, 0.15); // Purple-red shadow

  vec3 cloudColor = dayCloud + sunsetCloud + dawnCloud + nightCloud;
  cloudColor += vec3(silverLining);
  cloudColor = mix(cloudColor, shadowTint, undersideShadow);

  // Self-shadow — darken based on thickness
  float selfShadow = 1.0 - density * 0.25;
  cloudColor *= selfShadow;

  // Overall alpha
  float alpha = density * 0.55;

  // More visible clouds at sunset (Firewatch's fiery skies)
  alpha *= mix(0.3, 1.0, dayFactor);
  alpha *= 1.0 + sunsetFactor * 0.4;

  if (alpha < 0.005) discard;

  gl_FragColor = vec4(cloudColor, alpha);
}
