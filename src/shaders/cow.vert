uniform float uTime;

attribute float aBodyPart; // 0=body, 1=head/neck, 2=legs, 3=tail/horns

varying vec3 vWorldPosition;
varying vec3 vNormal;
varying float vBodyPart;
varying float vInstanceSeed;

void main() {
  vec4 worldPos = instanceMatrix * vec4(position, 1.0);

  // Per-instance seed from instance origin
  vec3 instanceOrigin = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);
  float seed = fract(sin(dot(instanceOrigin.xz, vec2(12.9898, 78.233))) * 43758.5453);
  vInstanceSeed = seed;

  // Gentle breathing sway — whole cow
  float breathPhase = uTime * 0.5 + seed * 6.28;
  worldPos.y += sin(breathPhase) * 0.015;

  // Head animation — periodic dip for grazing
  if (aBodyPart > 0.5 && aBodyPart < 1.5) {
    float grazeWave = sin(uTime * 0.3 + seed * 10.0);
    float dip = max(grazeWave, 0.0); // only dip down, not up
    worldPos.y -= dip * 0.12;
    // Slight forward lean when grazing
    worldPos.x += dip * 0.04;
  }

  // Tail swish
  if (aBodyPart > 2.5) {
    float swish = sin(uTime * 2.0 + seed * 8.0) * 0.06;
    worldPos.z += swish;
  }

  vWorldPosition = worldPos.xyz;
  vNormal = normalize((instanceMatrix * vec4(normal, 0.0)).xyz);
  vBodyPart = aBodyPart;

  gl_Position = projectionMatrix * viewMatrix * worldPos;
}
