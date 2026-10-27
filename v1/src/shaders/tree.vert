uniform float uTime;
uniform vec3 uSunDirection;

attribute float aTreeType; // 0 = conifer, 1 = deciduous, 2 = bush

varying vec3 vWorldPosition;
varying vec3 vNormal;
varying float vTreeType;
varying float vHeightFactor;
varying float vInstanceSeed;

void main() {
  // Instance transform is in instanceMatrix
  vec4 worldPos = instanceMatrix * vec4(position, 1.0);

  // Per-instance seed from instance origin — consistent hash per tree
  vec3 instanceOrigin = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);
  vInstanceSeed = fract(sin(dot(instanceOrigin.xz, vec2(12.9898, 78.233))) * 43758.5453);

  // Wind sway — stronger at top of tree, unique per instance
  float instanceSeed = worldPos.x * 0.1 + worldPos.z * 0.13;
  float heightFactor = max(position.y, 0.0); // Only sway above ground
  float windStrength = 0.8;
  float swayX = sin(uTime * 1.2 + instanceSeed) * windStrength * heightFactor * 0.02;
  float swayZ = cos(uTime * 0.9 + instanceSeed * 1.3) * windStrength * heightFactor * 0.015;
  worldPos.x += swayX;
  worldPos.z += swayZ;

  vWorldPosition = worldPos.xyz;
  vNormal = normalize((instanceMatrix * vec4(normal, 0.0)).xyz);
  vTreeType = aTreeType;
  vHeightFactor = heightFactor;

  gl_Position = projectionMatrix * viewMatrix * worldPos;
}
