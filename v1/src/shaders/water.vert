#include ./lib/noise.glsl

uniform float uTime;

varying vec3 vWorldPosition;
varying vec3 vNormal;
varying vec2 vUv;

void main() {
  vec3 pos = position;

  // Wave displacement
  float wave1 = sin(pos.x * 0.15 + uTime * 0.8) * 0.3;
  float wave2 = sin(pos.z * 0.12 + uTime * 0.6) * 0.25;
  float wave3 = snoise(vec3(pos.xz * 0.05, uTime * 0.3)) * 0.4;
  pos.y += wave1 + wave2 + wave3;

  // Approximate normal from waves
  float eps = 1.0;
  float hL = sin((pos.x - eps) * 0.15 + uTime * 0.8) * 0.3 +
             sin(pos.z * 0.12 + uTime * 0.6) * 0.25;
  float hR = sin((pos.x + eps) * 0.15 + uTime * 0.8) * 0.3 +
             sin(pos.z * 0.12 + uTime * 0.6) * 0.25;
  float hD = sin(pos.x * 0.15 + uTime * 0.8) * 0.3 +
             sin((pos.z - eps) * 0.12 + uTime * 0.6) * 0.25;
  float hU = sin(pos.x * 0.15 + uTime * 0.8) * 0.3 +
             sin((pos.z + eps) * 0.12 + uTime * 0.6) * 0.25;
  vec3 normal = normalize(vec3(hL - hR, 2.0 * eps, hD - hU));

  vWorldPosition = (modelMatrix * vec4(pos, 1.0)).xyz;
  vNormal = normalize(normalMatrix * normal);
  vUv = uv;

  gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
}
