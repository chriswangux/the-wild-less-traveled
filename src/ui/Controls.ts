import * as THREE from 'three'
import type { SceneManager } from '../scene/SceneManager'
import type { CameraMode } from '../scene/Camera'
import { QUALITY_PRESETS } from '../config'

interface ControlConfig {
  sceneManager: SceneManager
  renderer: THREE.WebGLRenderer
}

// SVG icons — inline, no emoji
const ICON_SLIDERS = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><line x1="4" y1="21" x2="4" y2="14"/><line x1="4" y1="10" x2="4" y2="3"/><line x1="12" y1="21" x2="12" y2="12"/><line x1="12" y1="8" x2="12" y2="3"/><line x1="20" y1="21" x2="20" y2="16"/><line x1="20" y1="12" x2="20" y2="3"/><line x1="1" y1="14" x2="7" y2="14"/><line x1="9" y1="8" x2="15" y2="8"/><line x1="17" y1="16" x2="23" y2="16"/></svg>`
const ICON_CLOSE = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>`
const ICON_PLAY = `<svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor"><polygon points="5,3 19,12 5,21"/></svg>`
const ICON_PAUSE = `<svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="4" width="4" height="16"/><rect x="14" y="4" width="4" height="16"/></svg>`
const ICON_REFRESH = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-6.22-8.56"/><polyline points="21 3 21 9 15 9"/></svg>`

const SPEED_PRESETS = [0.25, 0.5, 1, 2, 4]
const TIME_PRESETS = [
  { label: 'Night', value: 0.05 },
  { label: 'Dawn', value: 0.2 },
  { label: 'Morning', value: 0.3 },
  { label: 'Midday', value: 0.5 },
  { label: 'Sunset', value: 0.72 },
  { label: 'Dusk', value: 0.85 },
]

export class Controls {
  private panel: HTMLElement
  private toggleBtn: HTMLElement
  private isOpen = false
  private config: ControlConfig
  private timeSlider!: HTMLInputElement
  private playPauseBtn!: HTMLElement

  constructor(config: ControlConfig) {
    this.config = config

    // Toggle button
    this.toggleBtn = document.createElement('button')
    this.toggleBtn.className = 'controls-toggle'
    this.toggleBtn.innerHTML = ICON_SLIDERS
    this.toggleBtn.title = 'Controls (C)'
    this.toggleBtn.addEventListener('click', () => this.toggle())
    document.body.appendChild(this.toggleBtn)

    // Panel
    this.panel = document.createElement('div')
    this.panel.className = 'controls-panel'
    this.panel.innerHTML = this.buildPanelHTML()
    document.body.appendChild(this.panel)

    this.bindControls()
    this.setupKeyboard()
  }

  private buildPanelHTML(): string {
    const sm = this.config.sceneManager

    return `
      <div class="cp-header">
        <span class="cp-title">Controls</span>
        <button class="cp-close" id="cp-close">${ICON_CLOSE}</button>
      </div>

      <div class="cp-section">
        <div class="cp-section-label">Time</div>

        <div class="cp-row cp-row--inline">
          <button class="cp-btn cp-btn--icon" id="cp-playpause" title="Pause / Play (Space)">
            ${ICON_PLAY}
          </button>
          <div class="cp-speed-pills" id="cp-speed-pills">
            ${SPEED_PRESETS.map(s =>
              `<button class="cp-pill${s === 1 ? ' cp-pill--active' : ''}" data-speed="${s}">${s}x</button>`
            ).join('')}
          </div>
        </div>

        <div class="cp-row">
          <label class="cp-label">Time of Day</label>
          <input type="range" class="cp-slider" id="cp-time" min="0" max="1" step="0.001" value="${sm.dayNight.timeOfDay}" />
        </div>

        <div class="cp-time-presets" id="cp-time-presets">
          ${TIME_PRESETS.map(p =>
            `<button class="cp-pill cp-pill--sm" data-time="${p.value}">${p.label}</button>`
          ).join('')}
        </div>
      </div>

      <div class="cp-section">
        <div class="cp-section-label">Camera</div>

        <div class="cp-row cp-row--inline">
          <label class="cp-label">Mode</label>
          <div class="cp-toggle-pair" id="cp-camera-mode">
            <button class="cp-pill" data-mode="orbit">Orbit</button>
            <button class="cp-pill cp-pill--active" data-mode="free">Free</button>
          </div>
        </div>

        <div class="cp-row" id="cp-orbit-speed-row" style="display:none">
          <label class="cp-label">Orbit Speed</label>
          <input type="range" class="cp-slider" id="cp-orbit-speed" min="0" max="0.15" step="0.001" value="${sm.cameraController.orbitSpeed}" />
          <span class="cp-value" id="cp-orbit-speed-val">${sm.cameraController.orbitSpeed.toFixed(2)}</span>
        </div>

        <div class="cp-row" id="cp-distance-row" style="display:none">
          <label class="cp-label">Distance</label>
          <input type="range" class="cp-slider" id="cp-distance" min="30" max="200" step="1" value="${sm.cameraController.baseRadius}" />
          <span class="cp-value" id="cp-distance-val">${sm.cameraController.baseRadius}</span>
        </div>

        <div class="cp-row" id="cp-height-row" style="display:none">
          <label class="cp-label">Height</label>
          <input type="range" class="cp-slider" id="cp-height" min="5" max="80" step="1" value="${sm.cameraController.baseHeight}" />
          <span class="cp-value" id="cp-height-val">${sm.cameraController.baseHeight}</span>
        </div>

        <div class="cp-row">
          <label class="cp-label">FOV</label>
          <input type="range" class="cp-slider" id="cp-fov" min="30" max="90" step="1" value="${sm.cameraController.fov}" />
          <span class="cp-value" id="cp-fov-val">${sm.cameraController.fov}</span>
        </div>
      </div>

      <div class="cp-section">
        <div class="cp-section-label">Environment</div>

        <div class="cp-row">
          <label class="cp-label">Fog</label>
          <input type="range" class="cp-slider" id="cp-fog" min="0" max="3" step="0.01" value="1" />
          <span class="cp-value" id="cp-fog-val">1.0</span>
        </div>

        <div class="cp-row">
          <label class="cp-label">Exposure</label>
          <input type="range" class="cp-slider" id="cp-exposure" min="0.2" max="3" step="0.01" value="1" />
          <span class="cp-value" id="cp-exposure-val">1.0</span>
        </div>
      </div>

      <div class="cp-section">
        <div class="cp-section-label">Moon</div>

        <div class="cp-row">
          <label class="cp-label">Size</label>
          <input type="range" class="cp-slider" id="cp-moon-size" min="0.2" max="3" step="0.05" value="1" />
          <span class="cp-value" id="cp-moon-size-val">1.0</span>
        </div>

        <div class="cp-row">
          <label class="cp-label">Moonlight</label>
          <input type="range" class="cp-slider" id="cp-moon-light" min="0" max="3" step="0.05" value="1" />
          <span class="cp-value" id="cp-moon-light-val">1.0</span>
        </div>
      </div>

      <div class="cp-section">
        <div class="cp-section-label">Landscape</div>

        <div class="cp-row">
          <button class="cp-btn cp-btn--wide" id="cp-regenerate">
            ${ICON_REFRESH} Regenerate
          </button>
        </div>
      </div>

      <div class="cp-section">
        <div class="cp-section-label">Quality</div>

        <div class="cp-row cp-row--inline">
          <label class="cp-label">Detail</label>
          <div class="cp-speed-pills" id="cp-quality-pills">
            ${Object.entries(QUALITY_PRESETS).map(([key, q]) =>
              `<button class="cp-pill${key === 'high' ? ' cp-pill--active' : ''}" data-quality="${key}">${q.label}</button>`
            ).join('')}
          </div>
        </div>

        <div class="cp-row">
          <label class="cp-label">Pixel Ratio</label>
          <input type="range" class="cp-slider" id="cp-pixelratio" min="0.5" max="${Math.min(window.devicePixelRatio, 3).toFixed(1)}" step="0.25" value="${Math.min(window.devicePixelRatio, 2).toFixed(2)}" />
          <span class="cp-value" id="cp-pixelratio-val">${Math.min(window.devicePixelRatio, 2).toFixed(1)}</span>
        </div>

        <div class="cp-row cp-row--inline">
          <label class="cp-label">Wireframe</label>
          <label class="cp-switch">
            <input type="checkbox" id="cp-wireframe" />
            <span class="cp-switch__track"></span>
          </label>
        </div>
      </div>

      <div class="cp-footer">
        <span class="cp-hint">C toggle / Space pause / R regen / V view</span>
      </div>
    `
  }

  private bindControls() {
    const sm = this.config.sceneManager
    const { renderer } = this.config

    // Close button
    this.panel.querySelector('#cp-close')!
      .addEventListener('click', () => this.toggle())

    // --- Time ---
    this.playPauseBtn = this.panel.querySelector('#cp-playpause')!
    this.playPauseBtn.addEventListener('click', () => this.togglePause())

    // Speed pills
    this.panel.querySelector('#cp-speed-pills')!.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement).closest('[data-speed]') as HTMLElement | null
      if (!btn) return
      const speed = parseFloat(btn.dataset.speed!)
      sm.dayNight.speedMultiplier = speed
      this.panel.querySelectorAll('#cp-speed-pills .cp-pill').forEach(p =>
        p.classList.toggle('cp-pill--active', p === btn))
    })

    // Time slider
    this.timeSlider = this.panel.querySelector('#cp-time') as HTMLInputElement
    this.timeSlider.addEventListener('input', () => {
      sm.dayNight.setOverrideTime(parseFloat(this.timeSlider.value))
    })
    this.timeSlider.addEventListener('change', () => {
      sm.dayNight.timeOfDay = parseFloat(this.timeSlider.value)
      sm.dayNight.setOverrideTime(null)
    })

    // Time presets
    this.panel.querySelector('#cp-time-presets')!.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement).closest('[data-time]') as HTMLElement | null
      if (!btn) return
      sm.dayNight.timeOfDay = parseFloat(btn.dataset.time!)
    })

    // --- Camera ---
    this.panel.querySelector('#cp-camera-mode')!.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement).closest('[data-mode]') as HTMLElement | null
      if (!btn) return
      const mode = btn.dataset.mode as CameraMode
      sm.cameraController.mode = mode
      this.panel.querySelectorAll('#cp-camera-mode .cp-pill').forEach(p =>
        p.classList.toggle('cp-pill--active', p === btn))
      // Show/hide orbit-specific controls
      const orbitOnly = this.panel.querySelectorAll('#cp-orbit-speed-row, #cp-distance-row, #cp-height-row')
      orbitOnly.forEach(el => (el as HTMLElement).style.display = mode === 'free' ? 'none' : '')
    })

    this.bindSlider('cp-orbit-speed', 'cp-orbit-speed-val', (v) => {
      sm.cameraController.orbitSpeed = v
    }, 2)

    this.bindSlider('cp-distance', 'cp-distance-val', (v) => {
      sm.cameraController.baseRadius = v
    }, 0)

    this.bindSlider('cp-height', 'cp-height-val', (v) => {
      sm.cameraController.baseHeight = v
    }, 0)

    this.bindSlider('cp-fov', 'cp-fov-val', (v) => {
      sm.cameraController.fov = v
    }, 0)

    // --- Environment ---
    this.bindSlider('cp-fog', 'cp-fog-val', (v) => {
      sm.fogDensityMultiplier = v
    }, 1)

    this.bindSlider('cp-exposure', 'cp-exposure-val', (v) => {
      renderer.toneMappingExposure = v
    }, 1)

    // --- Moon ---
    this.bindSlider('cp-moon-size', 'cp-moon-size-val', (v) => {
      sm.moonScale = v
    }, 1)

    this.bindSlider('cp-moon-light', 'cp-moon-light-val', (v) => {
      sm.moonIntensityMultiplier = v
    }, 1)

    // --- Regenerate ---
    this.panel.querySelector('#cp-regenerate')!
      .addEventListener('click', () => {
        sm.regenerate()
        ;(window as any).__scene2d?.regenerate()
      })

    // --- Quality ---
    this.panel.querySelector('#cp-quality-pills')!.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement).closest('[data-quality]') as HTMLElement | null
      if (!btn) return
      const key = btn.dataset.quality!
      sm.setQualityAndRebuild(key)
      this.panel.querySelectorAll('#cp-quality-pills .cp-pill').forEach(p =>
        p.classList.toggle('cp-pill--active', p === btn))
    })

    this.bindSlider('cp-pixelratio', 'cp-pixelratio-val', (v) => {
      renderer.setPixelRatio(v)
      renderer.setSize(window.innerWidth, window.innerHeight)
    }, 1)

    // --- Rendering ---
    const wireframeCheck = this.panel.querySelector('#cp-wireframe') as HTMLInputElement
    wireframeCheck.addEventListener('change', () => {
      sm.scene.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          const mat = (obj as THREE.Mesh).material
          if (Array.isArray(mat)) {
            mat.forEach(m => { (m as any).wireframe = wireframeCheck.checked })
          } else {
            (mat as any).wireframe = wireframeCheck.checked
          }
        }
      })
    })
  }

  private bindSlider(sliderId: string, valId: string, onChange: (v: number) => void, decimals: number) {
    const slider = this.panel.querySelector(`#${sliderId}`) as HTMLInputElement
    const valSpan = this.panel.querySelector(`#${valId}`) as HTMLElement
    slider.addEventListener('input', () => {
      const v = parseFloat(slider.value)
      onChange(v)
      valSpan.textContent = v.toFixed(decimals)
    })
  }

  private togglePause() {
    const sm = this.config.sceneManager
    sm.dayNight.paused = !sm.dayNight.paused
    this.playPauseBtn.innerHTML = sm.dayNight.paused ? ICON_PLAY : ICON_PAUSE
  }

  private setupKeyboard() {
    window.addEventListener('keydown', (e) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return
      switch (e.key.toLowerCase()) {
        case 'c':
          this.toggle()
          break
        case ' ':
          e.preventDefault()
          this.togglePause()
          break
        case 'r':
          this.config.sceneManager.regenerate()
          ;(window as any).__scene2d?.regenerate()
          break
        case 'v':
          {
            const current = (window as any).__getActiveView?.() ?? '3d'
            ;(window as any).__setActiveView?.(current === '3d' ? '2d' : '3d')
          }
          break
        case '1': case '2': case '3': case '4': case '5': case '6':
          const idx = parseInt(e.key) - 1
          if (TIME_PRESETS[idx]) {
            this.config.sceneManager.dayNight.timeOfDay = TIME_PRESETS[idx].value
          }
          break
      }
    })
  }

  toggle() {
    this.isOpen = !this.isOpen
    this.panel.classList.toggle('controls-panel--open', this.isOpen)
    this.toggleBtn.classList.toggle('controls-toggle--hidden', this.isOpen)
  }

  update() {
    if (!this.isOpen) return
    // Sync time slider with current time of day
    const t = this.config.sceneManager.dayNight.timeOfDay
    this.timeSlider.value = String(t)
  }
}
