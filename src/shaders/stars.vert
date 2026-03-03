attribute float aSize;
attribute float aPhase;

uniform float uTime;
uniform float uSunIntensity;

varying float vAlpha;

void main() {
  vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);

  // Twinkle based on unique phase
  float twinkle = sin(uTime * 1.5 + aPhase * 6.28) * 0.3 + 0.7;

  // Stars fade out during day
  float nightFactor = 1.0 - smoothstep(0.0, 0.5, uSunIntensity);
  vAlpha = nightFactor * twinkle;

  gl_PointSize = aSize * (200.0 / -mvPosition.z) * nightFactor;
  gl_Position = projectionMatrix * mvPosition;
}
