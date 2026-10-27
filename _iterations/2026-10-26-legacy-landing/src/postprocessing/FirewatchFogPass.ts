import * as THREE from 'three'
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js'
import fogFrag from '../shaders/fog.frag'

const PASSTHROUGH_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`

export const FirewatchFogShader = {
  name: 'FirewatchFogShader',
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    tDepth: { value: null as THREE.DepthTexture | null },
    cameraNear: { value: 0.5 },
    cameraFar: { value: 2000.0 },
    fogIntensity: { value: 0.8 },
    uSunDirection: { value: new THREE.Vector3(0.5, 0.3, 0.2) },
  },
  vertexShader: PASSTHROUGH_VERT,
  fragmentShader: fogFrag,
}

export function createFirewatchFogPass(depthTexture: THREE.DepthTexture): ShaderPass {
  const pass = new ShaderPass(FirewatchFogShader)
  pass.uniforms.tDepth.value = depthTexture
  return pass
}
