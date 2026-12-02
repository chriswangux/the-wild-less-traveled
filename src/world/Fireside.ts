import * as THREE from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { WORKS, type Work } from '../wood/data'
import { panelGeometry, panelTextures, type PanelTextures } from '../wood/panelGeometry'
import { compose } from '../vendor/shader-library/core'
import { G, twUniforms, twLighting, twClouds, twClip, TW_VERT } from '../render/globals'

export const FIRESIDE_U = {
  uArtOn: { value: 0 },
  uArtCenters: { value: WORKS.map(() => new THREE.Vector4()) },
  uArtFacing: { value: WORKS.map(() => new THREE.Vector4()) },
}

const lib = compose(twUniforms, twLighting, twClouds)
const vertex = /* glsl */ `
varying vec3 vWorld, vN, vLocal, vLocalN, vTx, vTy;
varying vec2 vUv;
void main() {
  vLocal = position; vLocalN = normal; vUv = uv;
  vWorld = (modelMatrix * vec4(position, 1.)).xyz;
  vN = normalize(mat3(modelMatrix) * normal);
  vTx = normalize(mat3(modelMatrix) * vec3(1., 0., 0.));
  vTy = normalize(mat3(modelMatrix) * vec3(0., 1., 0.));
  gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.);
}`
const fragment = /* glsl */ `
varying vec3 vWorld, vN, vLocal, vLocalN, vTx, vTy;
varying vec2 vUv;
uniform sampler2D uAlbedo, uHeight;
uniform float uBoard, uLoaded, uAspect;
void main() {
  ${twClip}
  vec3 n = normalize(vN);
  float grain = slValueNoise2(vec2(vLocal.x * 64., vLocal.y * 3.));
  vec3 albedo = vec3(.19, .092, .037) * (.8 + grain * .4);
  if (uBoard > .5) {
    albedo = vec3(.48, .29, .13);
    if (vLocalN.z > .5 && uLoaded > .5) {
      vec2 texel = 1. / vec2(textureSize(uHeight, 0));
      float hx = texture2D(uHeight, vUv + vec2(texel.x, 0.)).r - texture2D(uHeight, vUv - vec2(texel.x, 0.)).r;
      float hy = texture2D(uHeight, vUv - vec2(0., texel.y)).r - texture2D(uHeight, vUv + vec2(0., texel.y)).r;
      n = normalize(n - vTx * hx * 2.2 - vTy * hy * 2.2 / uAspect);
      albedo = texture2D(uAlbedo, vUv).rgb;
    } else if (abs(vLocalN.z) < .5 && uLoaded > .5) {
      albedo = texture2D(uAlbedo, clamp(vUv, .015, .985)).rgb * .55;
    }
  }
  twGeoN = normalize(vN);
  vec3 col = twShade(albedo, n, normalize(cameraPosition - vWorld), vWorld,
    .65, .9, 0., 0., .18, twShadowAt(vWorld, n) * twCloudShadow(vWorld));
  gl_FragColor = vec4(col, 1.);
}`

export interface FiresidePiece {
  work: Work
  mesh: THREE.Mesh<THREE.ExtrudeGeometry, THREE.ShaderMaterial>
  shadow: THREE.Mesh
  center: THREE.Vector3
  facing: THREE.Vector3
  width: number
  height: number
  ready: boolean
  failed: boolean
}

export class Fireside {
  readonly group = new THREE.Group()
  readonly shadowGroup = new THREE.Group()
  readonly pieces: FiresidePiece[] = []
  readonly circles: Float32Array
  private readonly disposables: { dispose(): void }[] = []
  private readonly textures: PanelTextures[] = []
  private disposed = false
  private loading: Promise<void> | null = null
  private readonly blank = new THREE.DataTexture(new Uint8Array([128, 128, 128, 255]), 1, 1)

  constructor(private readonly fire: THREE.Vector3, heightAt: (x: number, z: number) => number) {
    this.blank.needsUpdate = true
    this.disposables.push(this.blank)
    const shadowMat = new THREE.MeshBasicMaterial({ colorWrite: false })
    const timberMat = this.material(false)
    this.disposables.push(shadowMat, timberMat)
    const timbers: THREE.BufferGeometry[] = []
    const circles: number[] = []
    const toward = Math.atan2(4.2, -7.4)
    for (let i = 0; i < WORKS.length; i++) {
      const work = WORKS[i], angle = toward + (i - 2) * 0.48
      const radial = new THREE.Vector3(Math.sin(angle), 0, Math.cos(angle))
      const facing = radial.clone().negate()
      const width = work.slug === 'raven' ? 0.9 : 0.68, height = width * work.panel.h / work.panel.w
      // The arc leaves the approach to the fire open; the individual feet follow the actual land.
      const center = fire.clone().addScaledVector(radial, 3.8 + (i % 2) * 0.35)
      center.y = Math.max(0, heightAt(center.x, center.z)) + 0.55 + height / 2
      const geometry = panelGeometry(work), material = this.material(true, work.panel.w / work.panel.h)
      const mesh = new THREE.Mesh(geometry, material)
      mesh.name = `fireside-${work.slug}`
      mesh.position.copy(center)
      mesh.rotation.y = Math.atan2(facing.x, facing.z)
      mesh.scale.setScalar(width)
      mesh.updateMatrix()
      this.group.add(mesh)
      const shadow = new THREE.Mesh(geometry, shadowMat)
      shadow.matrixAutoUpdate = false
      shadow.matrix.copy(mesh.matrix)
      this.shadowGroup.add(shadow)
      this.disposables.push(geometry, material)
      this.pieces.push({ work, mesh, shadow, center, facing, width, height, ready: false, failed: false })
      const right = new THREE.Vector3(facing.z, 0, -facing.x)
      const base = center.clone().addScaledVector(facing, -0.07)
      const sill = center.y - height / 2 - 0.025
      for (const offset of [-0.28, 0.28]) {
        const p = base.clone().addScaledVector(right, offset * width)
        const ground = heightAt(p.x, p.z) - 0.08
        const top = center.y + height * 0.22
        const timber = new THREE.BoxGeometry(0.055, Math.max(0.15, top - ground), 0.075)
        timber.rotateY(mesh.rotation.y).translate(p.x, (ground + top) / 2, p.z)
        timbers.push(timber)
      }
      const rest = new THREE.BoxGeometry(width + 0.12, 0.055, 0.16)
      rest.rotateY(mesh.rotation.y).translate(base.x, sill, base.z)
      timbers.push(rest)
      circles.push(center.x, center.z, width * 0.55, center.y + height / 2)
    }
    const support = mergeGeometries(timbers)
    timbers.forEach((g) => g.dispose())
    this.disposables.push(support)
    this.group.add(new THREE.Mesh(support, timberMat))
    this.shadowGroup.add(new THREE.Mesh(support, shadowMat))
    this.circles = new Float32Array(circles)
    this.group.visible = this.shadowGroup.visible = false
  }

  private material(board: boolean, aspect = 1): THREE.ShaderMaterial {
    return new THREE.ShaderMaterial({
      name: 'tw-fireside',
      uniforms: { ...G, uBoard: { value: +board }, uLoaded: { value: 0 }, uAspect: { value: aspect },
        uAlbedo: { value: this.blank }, uHeight: { value: this.blank } },
      vertexShader: TW_VERT + lib + vertex,
      fragmentShader: '#define TW_ID 70.0\n' + lib + fragment,
    })
  }

  prepare(): Promise<void> {
    return this.loading ??= Promise.all(this.pieces.map(async (piece) => {
      try {
        const textures = await panelTextures(piece.work, 512)
        if (this.disposed) { textures.albedo.dispose(); textures.height.dispose(); return }
        this.textures.push(textures)
        const u = piece.mesh.material.uniforms
        u.uAlbedo.value = textures.albedo
        u.uHeight.value = textures.height
        u.uLoaded.value = 1
        piece.ready = true
      } catch { piece.failed = true }
    })).then(() => {})
  }

  lift(slug: string | null): void {
    for (const piece of this.pieces) piece.mesh.visible = piece.shadow.visible = piece.work.slug !== slug
  }

  update(camera: THREE.Camera): void {
    const distance = camera.position.distanceTo(this.fire)
    this.group.visible = this.shadowGroup.visible = distance < 160
    FIRESIDE_U.uArtOn.value = +(distance < 80)
    if (distance < 70) void this.prepare()
    this.pieces.forEach((p, i) => {
      FIRESIDE_U.uArtCenters.value[i].set(p.center.x, p.center.y, p.center.z, p.width / 2)
      FIRESIDE_U.uArtFacing.value[i].set(p.facing.x, p.height / 2, p.facing.z, p.work.panel.thickness * p.width)
    })
  }

  dispose(): void {
    this.disposed = true
    for (const t of this.textures) { t.albedo.dispose(); t.height.dispose() }
    this.disposables.forEach((d) => d.dispose())
    this.group.clear()
    this.shadowGroup.clear()
  }
}
