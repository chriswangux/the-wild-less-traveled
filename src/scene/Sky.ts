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
        uMoonIntensity: uniforms.uMoonIntensity,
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

    // Moon — procedural texture with wide luminous glow halo
    // Geometry is large so the glow extends well beyond the disc
    const moonGeo = new THREE.CircleGeometry(55, 48)
    const moonCanvas = this.createMoonTexture()
    const moonTex = new THREE.CanvasTexture(moonCanvas)
    const moonMat = new THREE.MeshBasicMaterial({
      map: moonTex,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
    })
    this.moon = new THREE.Mesh(moonGeo, moonMat)
    this.moon.renderOrder = 10  // Render after sky dome so it's visible on top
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
    const size = 512
    const canvas = document.createElement('canvas')
    canvas.width = size
    canvas.height = size
    const ctx = canvas.getContext('2d')!

    const cx = size / 2
    const cy = size / 2
    // Moon disc is only ~35% of the canvas — the rest is glow
    const discR = size * 0.17

    // === OUTER GLOW — warm luminous halo ===
    // Layer 1: Very wide, faint warm atmospheric scatter
    const glow1 = ctx.createRadialGradient(cx, cy, discR * 0.5, cx, cy, size * 0.48)
    glow1.addColorStop(0, 'rgba(220,200,170,0.22)')
    glow1.addColorStop(0.3, 'rgba(200,185,155,0.09)')
    glow1.addColorStop(0.6, 'rgba(180,170,145,0.03)')
    glow1.addColorStop(1, 'rgba(160,150,130,0)')
    ctx.fillStyle = glow1
    ctx.fillRect(0, 0, size, size)

    // Layer 2: Medium glow — warmer ring close to the disc
    const glow2 = ctx.createRadialGradient(cx, cy, discR * 0.8, cx, cy, discR * 3.5)
    glow2.addColorStop(0, 'rgba(240,225,195,0.32)')
    glow2.addColorStop(0.3, 'rgba(225,210,180,0.14)')
    glow2.addColorStop(0.7, 'rgba(200,190,165,0.04)')
    glow2.addColorStop(1, 'rgba(180,170,150,0)')
    ctx.fillStyle = glow2
    ctx.fillRect(0, 0, size, size)

    // Layer 3: Tight warm corona right at the disc edge
    const glow3 = ctx.createRadialGradient(cx, cy, discR * 0.9, cx, cy, discR * 1.8)
    glow3.addColorStop(0, 'rgba(250,240,215,0.48)')
    glow3.addColorStop(0.4, 'rgba(240,228,200,0.18)')
    glow3.addColorStop(1, 'rgba(220,210,185,0)')
    ctx.fillStyle = glow3
    ctx.fillRect(0, 0, size, size)

    // === MOON DISC — warm ivory/cream surface ===
    const lightX = cx - discR * 0.18
    const lightY = cy - discR * 0.18
    const disc = ctx.createRadialGradient(lightX, lightY, 0, cx, cy, discR)
    disc.addColorStop(0, '#fdfbf5')    // Near-white warm center
    disc.addColorStop(0.35, '#f8f3e8') // Bright ivory
    disc.addColorStop(0.65, '#f0e8d8') // Bright warm mid
    disc.addColorStop(0.85, '#e0d6c4') // Limb darkening — light warm gray
    disc.addColorStop(0.95, '#d0c5b2') // Deep limb
    disc.addColorStop(1, 'rgba(200,190,170,0.3)')

    ctx.beginPath()
    ctx.arc(cx, cy, discR, 0, Math.PI * 2)
    ctx.fillStyle = disc
    ctx.fill()

    // === MARIA — large soft irregular dark patches ===
    // These are the dominant surface features visible from Earth.
    // No individual craters — at this scale they read as large gray regions.
    // Overlapping patches with varied sizes create an organic, irregular shape.

    // Each patch is an ellipse (via scale transform) for irregular shapes
    const drawPatch = (x: number, y: number, r: number, alpha: number, scaleX = 1.0, scaleY = 1.0, rot = 0) => {
      ctx.save()
      ctx.translate(x * size, y * size)
      ctx.rotate(rot)
      ctx.scale(scaleX, scaleY)
      const pg = ctx.createRadialGradient(0, 0, 0, 0, 0, r * size)
      pg.addColorStop(0, `rgba(95,85,65,${alpha})`)
      pg.addColorStop(0.4, `rgba(105,95,72,${alpha * 0.7})`)
      pg.addColorStop(0.75, `rgba(118,108,85,${alpha * 0.3})`)
      pg.addColorStop(1, 'rgba(130,120,95,0)')
      ctx.fillStyle = pg
      ctx.fillRect(-r * size, -r * size, r * size * 2, r * size * 2)
      ctx.restore()
    }

    // Oceanus Procellarum — huge region, left side
    drawPatch(0.40, 0.46, 0.10, 0.30, 0.8, 1.3, -0.2)
    drawPatch(0.38, 0.52, 0.07, 0.25, 1.1, 0.9, 0.3)
    // Mare Imbrium — large, upper-left
    drawPatch(0.43, 0.38, 0.08, 0.35, 1.2, 0.9, 0.1)
    drawPatch(0.45, 0.41, 0.05, 0.20, 0.9, 1.1, -0.1)
    // Mare Serenitatis — upper-right
    drawPatch(0.54, 0.40, 0.055, 0.32, 0.9, 1.0, 0.15)
    // Mare Tranquillitatis — right, connected to Serenitatis
    drawPatch(0.56, 0.47, 0.06, 0.30, 1.1, 0.85, -0.25)
    drawPatch(0.54, 0.44, 0.04, 0.22, 1.0, 1.2, 0.0)
    // Mare Crisium — isolated dark oval, far right
    drawPatch(0.59, 0.42, 0.028, 0.38, 1.3, 0.8, 0.2)
    // Mare Fecunditatis — lower right
    drawPatch(0.56, 0.53, 0.045, 0.24, 1.0, 0.8, -0.15)
    // Mare Nubium — lower center
    drawPatch(0.47, 0.57, 0.055, 0.22, 1.1, 0.9, 0.1)
    // Mare Humorum — lower left
    drawPatch(0.42, 0.58, 0.03, 0.26, 0.9, 1.1, -0.1)
    // Mare Nectaris — small, right
    drawPatch(0.55, 0.50, 0.025, 0.20, 0.85, 1.0, 0.0)

    // Highland bright spots — a few lighter patches between the maria
    const drawHighlight = (x: number, y: number, r: number, alpha: number) => {
      const hg = ctx.createRadialGradient(x * size, y * size, 0, x * size, y * size, r * size)
      hg.addColorStop(0, `rgba(248,240,218,${alpha})`)
      hg.addColorStop(0.5, `rgba(242,234,212,${alpha * 0.4})`)
      hg.addColorStop(1, 'rgba(235,228,206,0)')
      ctx.fillStyle = hg
      ctx.fillRect(0, 0, size, size)
    }
    drawHighlight(0.47, 0.62, 0.02, 0.12)  // Tycho ray hint
    drawHighlight(0.44, 0.44, 0.015, 0.10) // Copernicus ray hint
    drawHighlight(0.50, 0.35, 0.025, 0.08) // Northern highlands

    return canvas
  }

  update(sunDirection: THREE.Vector3, camera: THREE.Camera, moonScale = 1.0) {
    // Moon orbits opposite the sun — no y clamp, let it set below horizon
    const moonPos = sunDirection.clone().multiplyScalar(-600)
    this.moon.position.copy(moonPos)
    this.moon.lookAt(camera.position)
    this.moon.scale.setScalar(moonScale)

    const moonOpacity = THREE.MathUtils.smoothstep(-sunDirection.y, -0.1, 0.15)
    ;(this.moon.material as THREE.MeshBasicMaterial).opacity = moonOpacity * 0.95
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
