import * as THREE from 'three'
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js'
import tonemapFrag from '../shaders/tonemap.frag'

const PASSTHROUGH_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`

export const ToneMapShader = {
  name: 'ToneMapShader',
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    exposure: { value: 1.0 },
    highlightWarmth: { value: 0.5 },
  },
  vertexShader: PASSTHROUGH_VERT,
  fragmentShader: tonemapFrag,
}

export function createToneMapPass(): ShaderPass {
  return new ShaderPass(ToneMapShader)
}
