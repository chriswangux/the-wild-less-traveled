import * as THREE from 'three'
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js'
import colorGradeFrag from '../shaders/colorgrade.frag'

const PASSTHROUGH_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`

export const ColorGradeShader = {
  name: 'ColorGradeShader',
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    vignetteStrength: { value: 0.3 },
    saturation: { value: 1.15 },
    contrast: { value: 1.05 },
    warmth: { value: 1.0 },
    grainAmount: { value: 0.03 },
    uTime: { value: 0.0 },
    uSunDirection: { value: new THREE.Vector3(0.5, 0.3, 0.2) },
  },
  vertexShader: PASSTHROUGH_VERT,
  fragmentShader: colorGradeFrag,
}

export function createColorGradePass(): ShaderPass {
  return new ShaderPass(ColorGradeShader)
}
