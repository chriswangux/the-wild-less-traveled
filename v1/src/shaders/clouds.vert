varying vec3 vWorldPosition;
varying vec3 vDirection;
varying vec2 vUv;

void main() {
  vWorldPosition = (modelMatrix * vec4(position, 1.0)).xyz;
  vDirection = normalize(position);
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
