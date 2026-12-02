import * as THREE from 'three'
import type { Work } from '../wood/data'
import type { FiresidePiece } from '../world/Fireside'
import { panelGeometry, panelTextures, type PanelTextures } from '../wood/panelGeometry'
import { Tween, ease, smoothstep } from '../wood/ease'
import type { FiresideParams } from './firesideParams'

interface Pose { yaw: number; pitch: number; zoom: number; x: number; y: number }
interface Board {
  mesh: THREE.Mesh<THREE.ExtrudeGeometry, THREE.MeshStandardMaterial[]>
  textures: PanelTextures
  owned: boolean
  position: THREE.Vector3
  rotation: THREE.Quaternion
}
export interface BoardFlight {
  progress: number
  source: FiresidePiece | null
  camera: THREE.Camera
  stage: DOMRect
  reduced: boolean
  dark: boolean
}
const REST = { yaw: 0, pitch: 0, zoom: 1, x: 0, y: 0 }
const SWAP_MS = 320
const HANDOFF = 0.82
const identity = new THREE.Quaternion()
const rollAxis = new THREE.Vector3(0, 0, 1)

/** One transparent viewport: the actual world-camera projection carries the board into the room. */
export class FiresideBoard {
  private readonly renderer: THREE.WebGLRenderer
  private readonly scene = new THREE.Scene()
  private readonly camera = new THREE.PerspectiveCamera()
  private readonly worldProjection = new THREE.Matrix4()
  private readonly ambient = new THREE.AmbientLight(0xfff0d7, Math.PI * 0.9)
  private readonly key = new THREE.DirectionalLight(0xffe6c6, 1)
  private readonly shadow = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.ShaderMaterial({
    transparent: true, depthWrite: false,
    uniforms: { uAlpha: { value: 0 }, uColor: { value: new THREE.Color('#342416') } },
    vertexShader: 'varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }',
    fragmentShader: `varying vec2 vUv; uniform float uAlpha; uniform vec3 uColor;
      void main(){ vec2 p=abs(vUv*2.-1.); float d=pow(p.x,4.)+pow(p.y,4.);
      gl_FragColor=vec4(uColor,exp(-d*7.)*uAlpha); }`,
  }))
  private asset: Board | null = null
  private outgoing: Board | null = null
  private readonly swap = new Tween(1)
  private serial = 0
  private disposed = false
  private size = ''
  private dirty = true
  private ratio = 1
  private current = { ...REST }
  private signature = ''
  private firstFrame: number[][] | null = null
  private sourceFrame: number[][] | null = null
  private readonly from = new THREE.Vector3()
  private readonly projected = new THREE.Vector3()
  private readonly sourceRotation = new THREE.Quaternion()
  private readonly rotation = new THREE.Quaternion()
  private readonly bank = new THREE.Quaternion()
  private readonly euler = new THREE.Euler()

  constructor(readonly canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: 'low-power' })
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5))
    this.renderer.outputColorSpace = THREE.SRGBColorSpace
    this.scene.add(this.ambient, this.key, this.shadow)
    this.key.position.set(3, 4, 5)
    const rim = new THREE.DirectionalLight(0xe4b77c, 1.5)
    rim.position.set(-3, 1, -2)
    this.scene.add(rim)
    this.shadow.renderOrder = -1
    canvas.addEventListener('webglcontextlost', e => e.preventDefault())
  }

  async show(work: Work, preview: PanelTextures | null, onPreview: () => void): Promise<boolean> {
    const serial = ++this.serial
    if (preview) { this.install(work, preview, false); onPreview() }
    const textures = await panelTextures(work, 1024)
    if (serial !== this.serial || this.disposed) { this.releaseTextures(textures); return false }
    if (preview && this.asset) {
      this.asset.textures = textures
      this.asset.owned = true
      this.asset.mesh.material[0].map = this.asset.mesh.material[1].map = textures.albedo
      this.asset.mesh.material[0].bumpMap = textures.height
      this.dirty = true
    } else { this.install(work, textures, true); onPreview() }
    return true
  }

  private install(work: Work, textures: PanelTextures, owned: boolean): void {
    this.release(this.outgoing)
    this.outgoing = this.asset
    if (this.outgoing) {
      this.outgoing.position.copy(this.outgoing.mesh.position)
      this.outgoing.rotation.copy(this.outgoing.mesh.quaternion)
    }
    const face = new THREE.MeshStandardMaterial({
      map: textures.albedo, bumpMap: textures.height, bumpScale: 0.006,
      roughness: 0.78, transparent: true, depthWrite: false,
    })
    const edge = new THREE.MeshStandardMaterial({
      color: 0x80552f, map: textures.albedo, roughness: 0.95, transparent: true, depthWrite: false,
    })
    const mesh = new THREE.Mesh(panelGeometry(work), [face, edge])
    mesh.renderOrder = 2
    this.asset = { mesh, textures, owned, position: new THREE.Vector3(), rotation: new THREE.Quaternion() }
    this.scene.add(mesh)
    this.ratio = work.panel.w / work.panel.h
    this.current = { ...REST }
    this.swap.jump(this.outgoing ? 0 : 1)
    if (this.outgoing) this.swap.set(1, SWAP_MS, ease('settle'))
    this.firstFrame = this.sourceFrame = null
    this.dirty = true
  }

  draw(target: Pose, params: FiresideParams, dt: number, flight: BoardFlight): boolean {
    const { stage, source, reduced, dark } = flight
    const width = this.canvas.clientWidth, height = this.canvas.clientHeight
    if (!width || !height || !stage.width || !stage.height || !this.asset) return false
    const size = `${width}|${height}`
    if (size !== this.size) {
      this.size = size
      this.renderer.setSize(width, height, false)
      this.dirty = true
    }
    const progress = reduced ? 1 : flight.progress
    const sw = reduced ? 1 : this.swap.tick()
    const signature = `${progress}|${sw}|${stage.x}|${stage.y}|${stage.width}|${stage.height}|${dark}|${params.light}|${params.relief}|${params.arc}|${params.bank}`
    if (signature !== this.signature) { this.signature = signature; this.dirty = true }
    if (!this.worldProjection.equals(flight.camera.projectionMatrix)) {
      this.worldProjection.copy(flight.camera.projectionMatrix)
      this.dirty = true
    }
    for (const k of Object.keys(this.current) as (keyof Pose)[]) {
      const difference = target[k] - this.current[k]
      if (Math.abs(difference) > 0.0001) {
        this.current[k] += difference * (reduced ? 1 : 1 - Math.exp(-dt * 18))
        this.dirty = true
      }
    }
    if (!this.dirty) return true
    this.dirty = false
    const c = this.current, mesh = this.asset.mesh
    this.camera.projectionMatrix.copy(this.worldProjection)
    const projection = this.camera.projectionMatrix.elements
    const scale = source?.width ?? 0.68
    const fitWidth = Math.min(stage.width - 32, (stage.height - 32) * this.ratio) / 1.1
    const toDepth = scale * projection[5] * height / (2 * Math.max(1, fitWidth))
    const hands = smoothstep(HANDOFF, 1, progress)
    const x = (stage.x + stage.width / 2 + c.x * hands) / width * 2 - 1
    const y = 1 - (stage.y + stage.height / 2 + c.y * hands) / height * 2
    if (source) {
      source.mesh.updateWorldMatrix(true, false)
      this.from.copy(source.center).applyMatrix4(flight.camera.matrixWorldInverse)
      this.projected.copy(this.from).applyMatrix4(flight.camera.projectionMatrix)
      this.sourceRotation.copy(flight.camera.quaternion).invert().multiply(source.mesh.quaternion)
    } else {
      this.from.set(0, 0, -toDepth * 1.25)
      this.projected.set(x, y - 0.18, 0)
      this.sourceRotation.setFromEuler(this.euler.set(-0.15, 0, -0.06))
    }
    const fromDepth = Math.max(0.1, -this.from.z)
    // Interpolate inverse depth: the apparent size, not the metres to the eye, travels evenly.
    const depth = 1 / THREE.MathUtils.lerp(1 / fromDepth, 1 / toDepth, progress)
    const arc = Math.sin(Math.PI * progress)
    const sx = THREE.MathUtils.lerp(this.projected.x, x, progress)
    const sy = THREE.MathUtils.lerp(this.projected.y, y, progress) + arc * params.arc * 2 / height
    const zoom = THREE.MathUtils.lerp(1, c.zoom, hands)
    projection[0] *= zoom
    projection[5] *= zoom
    this.camera.projectionMatrixInverse.copy(this.camera.projectionMatrix).invert()
    mesh.position.set((sx + projection[8]) * depth / projection[0], (sy + projection[9]) * depth / projection[5], -depth)
    mesh.scale.setScalar(scale)
    this.rotation.setFromEuler(this.euler.set(c.pitch, c.yaw, 0))
    mesh.quaternion.slerpQuaternions(this.sourceRotation, this.rotation, progress)
    this.bank.setFromAxisAngle(rollAxis, THREE.MathUtils.degToRad(params.bank) * arc)
    mesh.quaternion.premultiply(this.bank)
    const arrival = reduced ? 1 : smoothstep(0.04, 1, sw)
    mesh.material.forEach(m => { m.opacity = arrival })
    mesh.material[0].bumpScale = params.relief * 0.008
    this.ambient.intensity = Math.PI * THREE.MathUtils.lerp(0.65, 0.9, progress)
    this.key.intensity = params.light * (1 + arc * 0.4)
    this.key.position.set(3 - arc * 2, 4, 5)
    const shadowDepth = depth + scale * 0.8
    this.shadow.position.set((sx + projection[8]) * shadowDepth / projection[0],
      (sy - 0.045 + projection[9]) * shadowDepth / projection[5], -shadowDepth)
    this.shadow.scale.set(scale * 1.7, scale / this.ratio * 1.7, 1)
    this.shadow.material.uniforms.uAlpha.value = (dark ? 0.55 : 0.24) * progress * arrival
    this.shadow.material.uniforms.uColor.value.set(dark ? '#080b08' : '#513923')
    if (this.outgoing) {
      const old = this.outgoing
      old.mesh.renderOrder = 1
      old.mesh.material.forEach(m => { m.opacity = 1 - smoothstep(0, 0.8, sw) })
      old.mesh.position.copy(old.position).addScaledVector(new THREE.Vector3(-1, 0, 0), sw * 0.08)
      old.mesh.quaternion.copy(old.rotation).slerp(identity, sw * 0.2)
      if (sw === 1) { this.release(old); this.outgoing = null }
    }
    this.renderer.setScissorTest(false)
    this.renderer.clear()
    // Fit a zoomed piece inside the room before releasing it back into the valley.
    if (progress >= HANDOFF) {
      this.renderer.setScissor(stage.x, height - stage.bottom, stage.width, stage.height)
      this.renderer.setScissorTest(true)
    }
    this.renderer.render(this.scene, this.camera)
    this.renderer.setScissorTest(false)
    if (!this.firstFrame) {
      this.firstFrame = this.corners(mesh, this.camera)
      this.sourceFrame = source ? this.corners(source.mesh, flight.camera) : null
    }
    return true
  }

  private corners(mesh: THREE.Mesh, camera: THREE.Camera): number[][] {
    mesh.updateWorldMatrix(true, false)
    return [[-0.5, 0.5], [0.5, 0.5], [0.5, -0.5], [-0.5, -0.5]].map(([x, y]) => {
      const p = new THREE.Vector3(x, y / this.ratio, 0).applyMatrix4(mesh.matrixWorld).project(camera)
      return [(p.x + 1) * this.canvas.clientWidth / 2, (1 - p.y) * this.canvas.clientHeight / 2]
    })
  }

  frame() {
    return { first: this.firstFrame, source: this.sourceFrame,
      current: this.asset ? this.corners(this.asset.mesh, this.camera) : null,
      preview: this.asset ? !this.asset.owned : false, swapping: !!this.outgoing }
  }

  private releaseTextures(textures: PanelTextures): void { textures.albedo.dispose(); textures.height.dispose() }
  private release(board: Board | null): void {
    if (!board) return
    this.scene.remove(board.mesh)
    board.mesh.geometry.dispose()
    board.mesh.material.forEach(m => m.dispose())
    if (board.owned) this.releaseTextures(board.textures)
  }

  dispose(): void {
    this.disposed = true
    this.serial++
    this.release(this.asset)
    this.release(this.outgoing)
    this.asset = this.outgoing = null
    this.shadow.geometry.dispose()
    this.shadow.material.dispose()
    this.renderer.dispose()
    this.renderer.forceContextLoss()
  }
}
