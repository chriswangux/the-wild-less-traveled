import * as THREE from 'three'
import skyVert from '../shaders/sky.vert'
import skyFrag from '../shaders/sky.frag'
import starsVert from '../shaders/stars.vert'
import starsFrag from '../shaders/stars.frag'
import cloudsVert from '../shaders/clouds.vert'
import cloudsFrag from '../shaders/clouds.frag'
import { activeQuality } from '../config'
import type { SharedUniforms } from './SceneManager'

export class Sky {
  dome: THREE.Mesh
  clouds: THREE.Mesh
  stars: THREE.Points
  moon: THREE.Mesh

  constructor(uniforms: SharedUniforms) {
    const q = activeQuality

    // Sky dome
    const skyGeo = new THREE.SphereGeometry(800, q.skySegments, q.skySegments * 3 / 4)
    const skyMat = new THREE.ShaderMaterial({
      vertexShader: skyVert,
      fragmentShader: skyFrag,
      uniforms: {
        uSunDirection: uniforms.uSunDirection,
        uSunIntensity: uniforms.uSunIntensity,
        uTimeOfDay: uniforms.uTimeOfDay,
      },
      side: THREE.BackSide,
      depthWrite: false,
    })
    this.dome = new THREE.Mesh(skyGeo, skyMat)

    // Stars
    const starCount = q.starCount
    const starPositions = new Float32Array(starCount * 3)
    const starSizes = new Float32Array(starCount)
    const starPhases = new Float32Array(starCount)

    for (let i = 0; i < starCount; i++) {
      const theta = Math.random() * Math.PI * 2
      const phi = Math.acos(Math.random() * 0.85 + 0.15)
      const r = 750

      starPositions[i * 3] = r * Math.sin(phi) * Math.cos(theta)
      starPositions[i * 3 + 1] = r * Math.cos(phi)
      starPositions[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta)

      starSizes[i] = 0.8 + Math.random() * 2.8
      starPhases[i] = Math.random()
    }

    const starGeo = new THREE.BufferGeometry()
    starGeo.setAttribute('position', new THREE.Float32BufferAttribute(starPositions, 3))
    starGeo.setAttribute('aSize', new THREE.Float32BufferAttribute(starSizes, 1))
    starGeo.setAttribute('aPhase', new THREE.Float32BufferAttribute(starPhases, 1))

    const starMat = new THREE.ShaderMaterial({
      vertexShader: starsVert,
      fragmentShader: starsFrag,
      uniforms: {
        uTime: uniforms.uTime,
        uSunIntensity: uniforms.uSunIntensity,
      },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    })
    this.stars = new THREE.Points(starGeo, starMat)

    // Moon — procedural crater texture on a circle
    const moonGeo = new THREE.CircleGeometry(14, 48)
    const moonCanvas = this.createMoonTexture()
    const moonTex = new THREE.CanvasTexture(moonCanvas)
    const moonMat = new THREE.MeshBasicMaterial({
      map: moonTex,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      side: THREE.DoubleSide,
    })
    this.moon = new THREE.Mesh(moonGeo, moonMat)
    this.moon.position.set(0, 200, -300)

    // Cloud dome — slightly smaller sphere inside the sky dome
    const cloudGeo = new THREE.SphereGeometry(500, 48, 24, 0, Math.PI * 2, 0, Math.PI * 0.5)
    const cloudMat = new THREE.ShaderMaterial({
      vertexShader: cloudsVert,
      fragmentShader: cloudsFrag,
      uniforms: {
        uTime: uniforms.uTime,
        uSunDirection: uniforms.uSunDirection,
        uSunColor: uniforms.uSunColor,
        uSunIntensity: uniforms.uSunIntensity,
        uTimeOfDay: uniforms.uTimeOfDay,
      },
      transparent: true,
      depthWrite: false,
      side: THREE.BackSide,
    })
    this.clouds = new THREE.Mesh(cloudGeo, cloudMat)
  }

  private createMoonTexture(): HTMLCanvasElement {
    const size = 256
    const canvas = document.createElement('canvas')
    canvas.width = size
    canvas.height = size
    const ctx = canvas.getContext('2d')!

    const cx = size / 2
    const cy = size / 2
    const r = size / 2 - 4

    // Base moon — warm silver gradient
    const grad = ctx.createRadialGradient(cx - r * 0.2, cy - r * 0.2, 0, cx, cy, r)
    grad.addColorStop(0, '#eeeef5')
    grad.addColorStop(0.5, '#d8d8e2')
    grad.addColorStop(0.85, '#b8b8c8')
    grad.addColorStop(1, 'rgba(160,160,180,0)')

    ctx.beginPath()
    ctx.arc(cx, cy, r, 0, Math.PI * 2)
    ctx.fillStyle = grad
    ctx.fill()

    // Maria (dark patches) — large subtle dark areas
    const maria = [
      { x: 0.35, y: 0.3, r: 0.18, a: 0.12 },
      { x: 0.55, y: 0.45, r: 0.22, a: 0.1 },
      { x: 0.4, y: 0.6, r: 0.15, a: 0.08 },
      { x: 0.65, y: 0.3, r: 0.12, a: 0.09 },
      { x: 0.3, y: 0.5, r: 0.1, a: 0.07 },
    ]
    for (const m of maria) {
      const mg = ctx.createRadialGradient(
        m.x * size, m.y * size, 0,
        m.x * size, m.y * size, m.r * size,
      )
      mg.addColorStop(0, `rgba(100,100,115,${m.a})`)
      mg.addColorStop(1, 'rgba(100,100,115,0)')
      ctx.fillStyle = mg
      ctx.fillRect(0, 0, size, size)
    }

    // Craters — small circles with highlight rim
    const seed = 42
    const rng = (i: number) => {
      let s = (seed + i) * 2654435761
      s = ((s >>> 16) ^ s) * 0x45d9f3b
      s = ((s >>> 16) ^ s) * 0x45d9f3b
      return ((s >>> 16) ^ s) / 4294967296 + 0.5
    }

    for (let i = 0; i < 30; i++) {
      const cx2 = (0.2 + rng(i * 3) * 0.6) * size
      const cy2 = (0.2 + rng(i * 3 + 1) * 0.6) * size
      const cr = (2 + rng(i * 3 + 2) * 8)

      // Check if inside moon disk
      const dx = cx2 - cx
      const dy = cy2 - cy
      if (dx * dx + dy * dy > (r - cr) * (r - cr)) continue

      // Shadow
      ctx.beginPath()
      ctx.arc(cx2 + 1, cy2 + 1, cr, 0, Math.PI * 2)
      ctx.fillStyle = 'rgba(80,80,95,0.15)'
      ctx.fill()

      // Crater
      ctx.beginPath()
      ctx.arc(cx2, cy2, cr, 0, Math.PI * 2)
      ctx.fillStyle = 'rgba(140,140,155,0.12)'
      ctx.fill()

      // Rim highlight
      ctx.beginPath()
      ctx.arc(cx2 - 0.5, cy2 - 0.5, cr, 0, Math.PI * 2)
      ctx.strokeStyle = 'rgba(220,220,235,0.08)'
      ctx.lineWidth = 0.5
      ctx.stroke()
    }

    // Soft outer glow
    const glowGrad = ctx.createRadialGradient(cx, cy, r * 0.9, cx, cy, r * 1.15)
    glowGrad.addColorStop(0, 'rgba(200,200,220,0)')
    glowGrad.addColorStop(0.5, 'rgba(200,200,220,0.06)')
    glowGrad.addColorStop(1, 'rgba(200,200,220,0)')
    ctx.fillStyle = glowGrad
    ctx.fillRect(0, 0, size, size)

    return canvas
  }

  update(sunDirection: THREE.Vector3, camera: THREE.Camera) {
    const moonPos = sunDirection.clone().multiplyScalar(-600)
    moonPos.y = Math.max(moonPos.y, 50)
    this.moon.position.copy(moonPos)
    this.moon.lookAt(camera.position)

    const moonOpacity = THREE.MathUtils.smoothstep(-sunDirection.y, -0.1, 0.2)
    ;(this.moon.material as THREE.MeshBasicMaterial).opacity = moonOpacity * 0.8
  }

  addTo(scene: THREE.Scene) {
    scene.add(this.dome)
    scene.add(this.clouds)
    scene.add(this.stars)
    scene.add(this.moon)
  }

  removeFrom(scene: THREE.Scene) {
    scene.remove(this.dome)
    scene.remove(this.clouds)
    scene.remove(this.stars)
    scene.remove(this.moon)
    this.dome.geometry.dispose()
    ;(this.dome.material as THREE.Material).dispose()
    this.clouds.geometry.dispose()
    ;(this.clouds.material as THREE.Material).dispose()
    this.stars.geometry.dispose()
    ;(this.stars.material as THREE.Material).dispose()
    this.moon.geometry.dispose()
    const moonMat = this.moon.material as THREE.MeshBasicMaterial
    moonMat.map?.dispose()
    moonMat.dispose()
  }
}
