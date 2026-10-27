/**
 * The camera. "Cinematic" is a slow drift high on the valley's south slope, framed on the peak over the
 * lake. Its pose is a pure function of film time, so any moment can be revisited exactly.
 * Pointer parallax eases on top of it. "Free" hands the camera to OrbitControls. Reduced motion
 * holds the opening frame and turns parallax off.
 */
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'

export type CameraMode = 'orbit' | 'free'

const TAU = Math.PI * 2

export class CinematicCamera {
  readonly camera: THREE.PerspectiveCamera
  mode: CameraMode = 'orbit'
  /** drift rate (0.05 = the authored pace) */
  orbitSpeed = 0.05
  /** drift range in metres */
  baseRadius = 60
  /** eye height above the ground */
  baseHeight = 40
  fov = 42
  frozen = false
  private orbit: OrbitControls | null = null
  private pointer = new THREE.Vector2()
  private parallax = new THREE.Vector2()
  private readonly reduced = window.matchMedia('(prefers-reduced-motion: reduce)')
  private filmT = 0
  private lastMode: CameraMode = 'orbit'
  private readonly look = new THREE.Vector3()

  constructor(private readonly dom: HTMLElement, private readonly heightAt: (x: number, z: number) => number) {
    this.camera = new THREE.PerspectiveCamera(this.fov, 1, 0.3, 20000)
    window.addEventListener('pointermove', (e) => {
      this.pointer.set((e.clientX / window.innerWidth) * 2 - 1, (e.clientY / window.innerHeight) * 2 - 1)
    })
    this.pose(0)
  }

  /** the authored shot at film time t (seconds) */
  pose(t: number): void {
    const k = this.orbitSpeed / 0.05
    const s = t * k
    const r = this.baseRadius / 60
    const x = 60 + 70 * r * Math.sin((TAU * s) / 97)
    const z = 1250 + 50 * r * Math.sin((TAU * s) / 131 + 1.1)
    const ground = Math.max(this.heightAt(x, z), 0)
    const y = ground + this.baseHeight + 4 * Math.sin((TAU * s) / 71)
    this.camera.position.set(x, y, z)
    this.look.set(150 + 60 * Math.sin((TAU * s) / 113), 400 + 15 * Math.sin((TAU * s) / 89), -1300)
  }

  update(dtS: number, aspect: number): void {
    const cam = this.camera
    if (cam.fov !== this.fov || cam.aspect !== aspect) {
      cam.fov = this.fov
      cam.aspect = aspect
      cam.updateProjectionMatrix()
    }
    if (this.mode !== this.lastMode) this.switchMode()
    if (this.mode === 'free') {
      this.orbit!.update()
    } else {
      const still = this.reduced.matches || this.frozen
      if (!still) this.filmT += dtS
      this.pose(this.filmT)
      const target = still ? new THREE.Vector2() : this.pointer
      // exponential follow, frame-rate independent
      const a = 1 - Math.exp(-dtS * 2.2)
      this.parallax.lerp(target, a)
      const fwd = this.look.clone().sub(cam.position).normalize()
      const right = new THREE.Vector3().crossVectors(fwd, new THREE.Vector3(0, 1, 0)).normalize()
      cam.position.addScaledVector(right, this.parallax.x * 3.5)
      cam.position.y += -this.parallax.y * 1.6
      cam.lookAt(this.look.clone().addScaledVector(right, this.parallax.x * 22))
    }
    // never below the land or the water
    const g = this.heightAt(cam.position.x, cam.position.z)
    cam.position.y = Math.max(cam.position.y, g + 1.6, 0.5)
    cam.updateMatrixWorld()
  }

  /** absolute film time, so verify scripts and posters can pin a frame */
  setFilmTime(t: number): void { this.filmT = t }
  get filmTime(): number { return this.filmT }

  private switchMode(): void {
    this.lastMode = this.mode
    if (this.mode === 'free') {
      this.orbit = new OrbitControls(this.camera, this.dom)
      this.orbit.enableDamping = true
      this.orbit.dampingFactor = 0.08
      this.orbit.maxPolarAngle = Math.PI * 0.495
      this.orbit.minDistance = 4
      this.orbit.maxDistance = 2600
      const ahead = this.camera.getWorldDirection(new THREE.Vector3()).multiplyScalar(220).add(this.camera.position)
      this.orbit.target.copy(ahead)
    } else {
      this.orbit?.dispose()
      this.orbit = null
    }
  }

  dispose(): void { this.orbit?.dispose() }
}
