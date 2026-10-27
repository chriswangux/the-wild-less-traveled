import * as THREE from 'three'
import { SceneManager } from './scene/SceneManager'
import { Scene2D } from './scene2d/Scene2D'
import { PostProcessing } from './postprocessing/PostProcessing'
import { Overlay } from './ui/Overlay'
import { Controls } from './ui/Controls'
import './style.css'

// --- Renderer ---
const canvas = document.getElementById('canvas') as HTMLCanvasElement
const canvas2d = document.getElementById('canvas2d') as HTMLCanvasElement
const renderer = new THREE.WebGLRenderer({
  canvas,
  antialias: true,
  powerPreference: 'high-performance',
})

renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
renderer.setSize(window.innerWidth, window.innerHeight)
// No renderer-level tone mapping — the PostProcessing pipeline handles it
// via a dedicated ToneMapPass after bloom, operating on full HDR values
renderer.toneMapping = THREE.NoToneMapping
renderer.outputColorSpace = THREE.SRGBColorSpace

// --- Scene ---
const sceneManager = new SceneManager(window.innerWidth / window.innerHeight, canvas)

// --- Post-Processing ---
const postProcessing = new PostProcessing(
  renderer,
  sceneManager.scene,
  sceneManager.cameraController.camera,
)

// --- 2D Scene ---
const scene2d = new Scene2D(canvas2d, sceneManager.dayNight, () => sceneManager.seed)
scene2d.resize(window.innerWidth, window.innerHeight)

// --- View State ---
let activeView: '2d' | '3d' = '3d'

function setActiveView(view: '2d' | '3d') {
  activeView = view

  if (view === '3d') {
    canvas.style.opacity = '1'
    canvas.style.pointerEvents = ''
    canvas2d.style.opacity = '0'
    canvas2d.style.pointerEvents = 'none'
  } else {
    canvas.style.opacity = '0'
    canvas.style.pointerEvents = 'none'
    canvas2d.style.opacity = '1'
    canvas2d.style.pointerEvents = ''
  }

  // Update toggle buttons
  document.querySelectorAll('.view-toggle__btn').forEach(btn => {
    const mode = (btn as HTMLElement).dataset.view
    btn.classList.toggle('view-toggle__btn--active', mode === view)
  })
}

// Expose for Controls
;(window as any).__setActiveView = setActiveView
;(window as any).__getActiveView = () => activeView
;(window as any).__scene2d = scene2d

// --- UI Overlay ---
const overlay = new Overlay((t: number | null) => {
  sceneManager.dayNight.setOverrideTime(t)
})

// --- Controls Panel ---
const controls = new Controls({ sceneManager, renderer, postProcessing })

// --- Resize ---
window.addEventListener('resize', () => {
  const w = window.innerWidth
  const h = window.innerHeight
  renderer.setSize(w, h)
  sceneManager.resize(w / h)
  postProcessing.resize(w, h)
  scene2d.resize(w, h)
})

// --- Render Loop ---
let lastTime = performance.now()

function animate() {
  requestAnimationFrame(animate)

  const now = performance.now()
  const dt = Math.min((now - lastTime) / 1000, 0.1) // Cap dt to prevent spiral
  lastTime = now

  // Update scene (day/night cycle always runs)
  sceneManager.update(dt)

  // Update overlay
  overlay.update(sceneManager.dayNight)

  // Update controls (sync time slider)
  controls.update()

  if (activeView === '3d') {
    // Sync clear color to fog
    const fogColor = sceneManager.uniforms.uFogColor.value
    renderer.setClearColor(fogColor)

    // Update + render through post-processing pipeline
    postProcessing.update(sceneManager.uniforms, sceneManager.uniforms.uTime.value)
    postProcessing.render()
  } else {
    // Render 2D
    scene2d.update(dt)
    scene2d.render()
  }
}

animate()
