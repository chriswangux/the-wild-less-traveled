import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'

export type CameraMode = 'orbit' | 'free'

export class CameraController {
  camera: THREE.PerspectiveCamera
  orbitControls: OrbitControls
  private mouseX = 0
  private mouseY = 0
  private targetMouseX = 0
  private targetMouseY = 0
  private orbitAngle = 0

  // Exposed parameters
  orbitSpeed = 0.04
  baseRadius = 140
  baseHeight = 40
  private radiusVariation = 40
  private heightVariation = 15
  private lookTarget = new THREE.Vector3(0, 8, 0)
  private _mode: CameraMode = 'free'
  private _fov = 55

  constructor(aspect: number, canvas: HTMLCanvasElement) {
    this.camera = new THREE.PerspectiveCamera(55, aspect, 0.5, 2000)
    this.camera.position.set(140, 40, 0)
    this.camera.lookAt(this.lookTarget)

    // OrbitControls for free camera mode
    this.orbitControls = new OrbitControls(this.camera, canvas)
    this.orbitControls.enableDamping = true
    this.orbitControls.dampingFactor = 0.08
    this.orbitControls.target.set(0, 8, 0)
    this.orbitControls.minDistance = 20
    this.orbitControls.maxDistance = 300
    this.orbitControls.maxPolarAngle = Math.PI * 0.48
    this.orbitControls.enabled = true // Free mode default

    window.addEventListener('mousemove', this.onMouseMove)
    window.addEventListener('touchmove', this.onTouchMove, { passive: true })
  }

  get mode() { return this._mode }
  set mode(m: CameraMode) {
    this._mode = m
    if (m === 'free') {
      // Sync OrbitControls to current camera position
      this.orbitControls.target.copy(this.lookTarget)
      this.orbitControls.enabled = true
    } else {
      this.orbitControls.enabled = false
    }
  }

  get fov() { return this._fov }
  set fov(v: number) {
    this._fov = v
    this.camera.fov = v
    this.camera.updateProjectionMatrix()
  }

  private onMouseMove = (e: MouseEvent) => {
    if (this._mode === 'free') return
    this.targetMouseX = (e.clientX / window.innerWidth - 0.5) * 2
    this.targetMouseY = (e.clientY / window.innerHeight - 0.5) * 2
  }

  private onTouchMove = (e: TouchEvent) => {
    if (this._mode === 'free') return
    if (e.touches.length > 0) {
      this.targetMouseX = (e.touches[0].clientX / window.innerWidth - 0.5) * 2
      this.targetMouseY = (e.touches[0].clientY / window.innerHeight - 0.5) * 2
    }
  }

  resize(aspect: number) {
    this.camera.aspect = aspect
    this.camera.updateProjectionMatrix()
  }

  update(dt: number) {
    if (this._mode === 'free') {
      this.orbitControls.update()
      return
    }

    // Smooth mouse following
    this.mouseX += (this.targetMouseX - this.mouseX) * 0.03
    this.mouseY += (this.targetMouseY - this.mouseY) * 0.03

    // Orbit
    this.orbitAngle += this.orbitSpeed * dt

    // Varied radius and height over time
    const radiusCycle = Math.sin(this.orbitAngle * 0.15) * 0.5 + 0.5
    const radius = this.baseRadius + this.radiusVariation * radiusCycle

    const heightCycle = Math.sin(this.orbitAngle * 0.22 + 1.5) * 0.5 + 0.5
    const height = this.baseHeight + this.heightVariation * heightCycle

    // Camera position on orbit
    const x = Math.cos(this.orbitAngle) * radius
    const z = Math.sin(this.orbitAngle) * radius

    // Mouse parallax offset
    const parallaxX = this.mouseX * 8
    const parallaxY = this.mouseY * 4

    this.camera.position.set(
      x + parallaxX,
      height + parallaxY,
      z,
    )

    // Look at center with slight offset from mouse
    const lookX = this.mouseX * 3
    const lookY = 8 + this.mouseY * 2
    this.lookTarget.set(lookX, lookY, 0)
    this.camera.lookAt(this.lookTarget)
  }

  dispose() {
    window.removeEventListener('mousemove', this.onMouseMove)
    window.removeEventListener('touchmove', this.onTouchMove)
    this.orbitControls.dispose()
  }
}
