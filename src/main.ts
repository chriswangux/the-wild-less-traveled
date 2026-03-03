import * as THREE from 'three'
import { SceneManager } from './scene/SceneManager'
import { Overlay } from './ui/Overlay'
import { Controls } from './ui/Controls'
import './style.css'

// --- Renderer ---
const canvas = document.getElementById('canvas') as HTMLCanvasElement
const renderer = new THREE.WebGLRenderer({
  canvas,
  antialias: true,
  powerPreference: 'high-performance',
})

renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
renderer.setSize(window.innerWidth, window.innerHeight)
renderer.toneMapping = THREE.ACESFilmicToneMapping
renderer.toneMappingExposure = 1.0
renderer.outputColorSpace = THREE.SRGBColorSpace

// --- Scene ---
const sceneManager = new SceneManager(window.innerWidth / window.innerHeight, canvas)

// --- UI Overlay ---
const overlay = new Overlay((t: number | null) => {
  sceneManager.dayNight.setOverrideTime(t)
})

// --- Controls Panel ---
const controls = new Controls({ sceneManager, renderer })

// --- Resize ---
window.addEventListener('resize', () => {
  const w = window.innerWidth
  const h = window.innerHeight
  renderer.setSize(w, h)
  sceneManager.resize(w / h)
})

// --- Render Loop ---
let lastTime = performance.now()

function animate() {
  requestAnimationFrame(animate)

  const now = performance.now()
  const dt = Math.min((now - lastTime) / 1000, 0.1) // Cap dt to prevent spiral
  lastTime = now

  // Update scene
  sceneManager.update(dt)

  // Sync clear color to fog
  const fogColor = sceneManager.uniforms.uFogColor.value
  renderer.setClearColor(fogColor)

  // Update overlay
  overlay.update(sceneManager.dayNight)

  // Update controls (sync time slider)
  controls.update()

  // Render
  renderer.render(sceneManager.scene, sceneManager.cameraController.camera)
}

animate()
