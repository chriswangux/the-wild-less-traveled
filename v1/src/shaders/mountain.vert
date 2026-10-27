uniform vec3 uSunDirection;

varying vec3 vWorldPosition;
varying vec3 vNormal;
varying float vElevation;  // 0 = base, 1 = peak
varying float vSteepness;

void main() {
  vWorldPosition = (modelMatrix * vec4(position, 1.0)).xyz;
  vNormal = normalize((modelMatrix * vec4(normal, 0.0)).xyz);
  vElevation = uv.y;       // baked into UVs: v=0 at base, v=1 at peak
  vSteepness = 1.0 - abs(vNormal.y);

  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
