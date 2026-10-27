#include ./lib/noise.glsl

uniform float uTime;
uniform vec3 uSunDirection;
uniform float uSeed;

varying vec3 vWorldPosition;
varying vec3 vNormal;
varying float vHeight;
varying float vSlope;

const float TERRAIN_SCALE = 0.008;
const float HEIGHT_SCALE = 55.0;

float getHeight(vec2 p) {
  vec3 np = vec3(p * TERRAIN_SCALE + uSeed, uSeed * 0.37);

  // Base terrain: large rolling hills
  float h = fbm(np, 6);

  // Ridge noise for mountains
  float ridge = 1.0 - abs(snoise(np * 0.5));
  ridge = ridge * ridge;
  h = h * 0.7 + ridge * 0.3;

  // Valley carving — flatten low areas for water
  h = h * HEIGHT_SCALE;
  float valleyFlatten = smoothstep(-5.0, 8.0, h);
  h = mix(-3.0, h, valleyFlatten);

  return h;
}

void main() {
  vec3 pos = position;

  // Displace Y by noise heightmap
  float h = getHeight(pos.xz);
  pos.y = h;

  // Compute normal from height differences
  float eps = 0.5;
  float hL = getHeight(pos.xz + vec2(-eps, 0.0));
  float hR = getHeight(pos.xz + vec2(eps, 0.0));
  float hD = getHeight(pos.xz + vec2(0.0, -eps));
  float hU = getHeight(pos.xz + vec2(0.0, eps));
  vec3 normal = normalize(vec3(hL - hR, 2.0 * eps, hD - hU));

  vWorldPosition = (modelMatrix * vec4(pos, 1.0)).xyz;
  vNormal = normalize(normalMatrix * normal);
  vHeight = h;
  vSlope = 1.0 - normal.y;

  gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
}
