import * as THREE from 'three'
import type { DayNightCycle } from '../scene/DayNightCycle'
import type { CameraMode } from '../render/CameraRig'
import { QUALITY_PRESETS } from '../render/tiers'

/** What the panel drives. `main.ts` implements it over the Engine. */
export interface ControlHost {
  dayNight: DayNightCycle
  /** Free / Director, and the director drift's knobs (CameraRig) */
  cameraController: { mode: CameraMode; setMode(m: CameraMode): void; orbitSpeed: number; baseRadius: number; baseHeight: number; fov: number }
  fogDensityMultiplier: number
  exposure: number
  grainAmount: number
  moonScale: number
  moonIntensityMultiplier: number
  /** cinematic moon phase, days since new moon */
  moonAge: number
  pixelRatio: number
  quality: string
  readonly scene: THREE.Object3D | null
  regenerate(): void
  setQualityAndRebuild(key: string): void
}

interface ControlConfig {
  sceneManager: ControlHost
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
  private clockSvg!: SVGSVGElement
  private clockHandle!: SVGCircleElement
  private clockArc!: SVGPathElement
  private clockTimeText!: SVGTextElement
  private clockPhaseText!: SVGTextElement
  private clockDragging = false
  private playPauseBtn!: HTMLElement

  constructor(config: ControlConfig) {
    this.config = config

    // Toggle button
    this.toggleBtn = document.createElement('button')
    this.toggleBtn.className = 'controls-toggle'
    this.toggleBtn.innerHTML = ICON_SLIDERS
    this.toggleBtn.title = 'Controls (P)'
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

        <div class="cp-clock-wrap" id="cp-clock-wrap">
          <svg id="cp-clock" viewBox="0 0 120 120" class="cp-clock">
            <defs>
              <linearGradient id="cg-day" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stop-color="#d4a058"/>
                <stop offset="100%" stop-color="#5a8ac0"/>
              </linearGradient>
            </defs>
            <!-- Track ring -->
            <circle cx="60" cy="60" r="50" fill="none" stroke="rgba(255,255,255,0.06)" stroke-width="8"/>
            <!-- Day arc (top half, colored) -->
            <path id="cp-clock-arc" fill="none" stroke-width="8" stroke-linecap="round"/>
            <!-- Hour ticks -->
            ${[0,3,6,9,12,15,18,21].map(h => {
              const a = (h / 24) * Math.PI * 2 - Math.PI / 2
              const x1 = 60 + Math.cos(a) * 44, y1 = 60 + Math.sin(a) * 44
              const x2 = 60 + Math.cos(a) * 50, y2 = 60 + Math.sin(a) * 50
              return `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="rgba(255,255,255,0.15)" stroke-width="1"/>`
            }).join('')}
            <!-- 12 and 0 labels -->
            <text x="60" y="16" text-anchor="middle" fill="rgba(255,255,255,0.25)" font-size="6" font-family="JetBrains Mono, monospace">0</text>
            <text x="60" y="110" text-anchor="middle" fill="rgba(255,255,255,0.25)" font-size="6" font-family="JetBrains Mono, monospace">12</text>
            <text x="106" y="63" text-anchor="middle" fill="rgba(255,255,255,0.25)" font-size="6" font-family="JetBrains Mono, monospace">6</text>
            <text x="14" y="63" text-anchor="middle" fill="rgba(255,255,255,0.25)" font-size="6" font-family="JetBrains Mono, monospace">18</text>
            <!-- Handle -->
            <circle id="cp-clock-handle" r="6" fill="#C8A064" stroke="#1A1816" stroke-width="1.5" style="cursor:grab; filter: drop-shadow(0 0 3px rgba(200,160,100,0.4))"/>
            <!-- Center time -->
            <text id="cp-clock-time" x="60" y="58" text-anchor="middle" fill="rgba(232,220,200,0.8)" font-size="13" font-family="JetBrains Mono, monospace" font-weight="300">12:00</text>
            <!-- Center phase -->
            <text id="cp-clock-phase" x="60" y="70" text-anchor="middle" fill="rgba(232,220,200,0.35)" font-size="7" font-family="JetBrains Mono, monospace" font-weight="300" text-transform="uppercase">MIDDAY</text>
          </svg>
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
            <button class="cp-pill${sm.cameraController.mode === 'free' ? ' cp-pill--active' : ''}" data-cam="free">Free</button>
            <button class="cp-pill${sm.cameraController.mode === 'director' ? ' cp-pill--active' : ''}" data-cam="director">Director</button>
          </div>
        </div>

        <div class="cp-row" id="cp-orbit-speed-row"${sm.cameraController.mode !== 'director' ? ' style="display:none"' : ''}>
          <label class="cp-label">Drift Speed</label>
          <input type="range" class="cp-slider" id="cp-orbit-speed" min="0" max="0.15" step="0.001" value="${sm.cameraController.orbitSpeed}" />
          <span class="cp-value" id="cp-orbit-speed-val">${sm.cameraController.orbitSpeed.toFixed(2)}</span>
        </div>

        <div class="cp-row" id="cp-distance-row"${sm.cameraController.mode !== 'director' ? ' style="display:none"' : ''}>
          <label class="cp-label">Drift Range</label>
          <input type="range" class="cp-slider" id="cp-distance" min="0" max="160" step="1" value="${sm.cameraController.baseRadius}" />
          <span class="cp-value" id="cp-distance-val">${sm.cameraController.baseRadius}</span>
        </div>

        <div class="cp-row" id="cp-height-row"${sm.cameraController.mode !== 'director' ? ' style="display:none"' : ''}>
          <label class="cp-label">Height</label>
          <input type="range" class="cp-slider" id="cp-height" min="4" max="80" step="1" value="${sm.cameraController.baseHeight}" />
          <span class="cp-value" id="cp-height-val">${sm.cameraController.baseHeight}</span>
        </div>

        <div class="cp-row">
          <label class="cp-label">FOV</label>
          <input type="range" class="cp-slider" id="cp-fov" min="24" max="90" step="1" value="${sm.cameraController.fov}" />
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

        <div class="cp-row">
          <label class="cp-label">Film Grain</label>
          <input type="range" class="cp-slider" id="cp-grain" min="0" max="3" step="0.05" value="${sm.grainAmount.toFixed(2)}" />
          <span class="cp-value" id="cp-grain-val">${sm.grainAmount.toFixed(2)}</span>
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
        <div class="cp-row">
          <label class="cp-label">Phase (days)</label>
          <input type="range" class="cp-slider" id="cp-moon-age" min="0" max="29.5" step="0.1" value="14.8" />
          <span class="cp-value" id="cp-moon-age-val">14.8</span>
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
              `<button class="cp-pill${key === sm.quality ? ' cp-pill--active' : ''}" data-quality="${key}">${q.label}</button>`
            ).join('')}
          </div>
        </div>

        <div class="cp-row">
          <label class="cp-label">Pixel Ratio</label>
          <input type="range" class="cp-slider" id="cp-pixelratio" min="0.5" max="${Math.min(window.devicePixelRatio, 3).toFixed(1)}" step="0.25" value="${sm.pixelRatio.toFixed(2)}" />
          <span class="cp-value" id="cp-pixelratio-val">${sm.pixelRatio.toFixed(1)}</span>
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
        <span class="cp-hint">P panel · Space pause · N regen · ⇧V 2D/3D · 1–7 looks · ⇧1–6 time · ? keys</span>
      </div>
    `
  }

  private bindControls() {
    const sm = this.config.sceneManager

    // Close button
    this.panel.querySelector('#cp-close')!
      .addEventListener('click', () => this.toggle())

    // --- Time ---
    this.playPauseBtn = this.panel.querySelector('#cp-playpause')!
    this.playPauseBtn.addEventListener('click', () => this.togglePause())

    // Circular clock
    this.clockSvg = this.panel.querySelector('#cp-clock') as unknown as SVGSVGElement
    this.clockHandle = this.panel.querySelector('#cp-clock-handle') as unknown as SVGCircleElement
    this.clockArc = this.panel.querySelector('#cp-clock-arc') as unknown as SVGPathElement
    this.clockTimeText = this.panel.querySelector('#cp-clock-time') as unknown as SVGTextElement
    this.clockPhaseText = this.panel.querySelector('#cp-clock-phase') as unknown as SVGTextElement
    this.setupClockDrag()

    // Speed pills
    this.panel.querySelector('#cp-speed-pills')!.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement).closest('[data-speed]') as HTMLElement | null
      if (!btn) return
      const speed = parseFloat(btn.dataset.speed!)
      sm.dayNight.speedMultiplier = speed
      this.panel.querySelectorAll('#cp-speed-pills .cp-pill').forEach(p =>
        p.classList.toggle('cp-pill--active', p === btn))
    })

    // Time presets
    this.panel.querySelector('#cp-time-presets')!.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement).closest('[data-time]') as HTMLElement | null
      if (!btn) return
      sm.dayNight.timeOfDay = parseFloat(btn.dataset.time!)
    })

    // --- Camera ---
    this.panel.querySelector('#cp-camera-mode')!.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement).closest('[data-cam]') as HTMLElement | null
      if (!btn) return
      sm.cameraController.setMode(btn.dataset.cam as CameraMode)
      this.syncCamera()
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
      sm.exposure = v
    }, 1)

    this.bindSlider('cp-grain', 'cp-grain-val', (v) => {
      sm.grainAmount = v
    }, 2)

    // --- Moon ---
    this.bindSlider('cp-moon-size', 'cp-moon-size-val', (v) => {
      sm.moonScale = v
    }, 1)

    const age = this.panel.querySelector<HTMLInputElement>('#cp-moon-age')!
    age.value = String(Math.round(sm.moonAge * 10) / 10)
    this.panel.querySelector('#cp-moon-age-val')!.textContent = age.value
    this.bindSlider('cp-moon-age', 'cp-moon-age-val', (v) => {
      sm.moonAge = v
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
      sm.pixelRatio = v
    }, 1)

    // --- Rendering ---
    const wireframeCheck = this.panel.querySelector('#cp-wireframe') as HTMLInputElement
    wireframeCheck.addEventListener('change', () => {
      sm.scene?.traverse((obj) => {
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

  /** play / pause the day; Space (a tap, via the camera rail) and the panel button call this */
  togglePause() {
    const sm = this.config.sceneManager
    sm.dayNight.paused = !sm.dayNight.paused
    this.syncPause()
  }

  syncPause() {
    this.playPauseBtn.innerHTML = this.config.sceneManager.dayNight.paused ? ICON_PLAY : ICON_PAUSE
  }

  private camMode: CameraMode | null = null
  /** reflect a camera mode set elsewhere (the rail, F, the agent API); drift knobs only show in Director */
  syncCamera() {
    const mode = this.config.sceneManager.cameraController.mode
    if (mode === this.camMode) return
    this.camMode = mode
    this.panel.querySelectorAll<HTMLElement>('#cp-camera-mode .cp-pill').forEach(p =>
      p.classList.toggle('cp-pill--active', p.dataset.cam === mode))
    this.panel.querySelectorAll<HTMLElement>('#cp-orbit-speed-row, #cp-distance-row, #cp-height-row')
      .forEach(el => (el.style.display = mode !== 'director' ? 'none' : ''))
  }

  /** reflect a quality change made elsewhere (governor, agent API) */
  syncQuality(key: string) {
    this.panel.querySelectorAll<HTMLElement>('#cp-quality-pills .cp-pill').forEach(p =>
      p.classList.toggle('cp-pill--active', p.dataset.quality === key))
  }

  private setupKeyboard() {
    window.addEventListener('keydown', (e) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return
      if (e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented) return
      if (e.shiftKey && /^Digit[1-6]$/.test(e.code)) {
        const idx = parseInt(e.code.slice(5)) - 1
        if (TIME_PRESETS[idx]) this.config.sceneManager.dayNight.timeOfDay = TIME_PRESETS[idx].value
        return
      }
      switch (e.key.toLowerCase()) {
        case 'p':
          this.toggle()
          break
        // Space is the camera's now (tap = play / pause, hold = pan): see CameraRail; V toggles the view markers
        case 'v':
          if (e.shiftKey) {
            const current = (window as any).__getActiveView?.() ?? '3d'
            ;(window as any).__setActiveView?.(current === '3d' ? '2d' : '3d')
          }
          break
      }
    })
  }

  /** fired after the panel opens or closes (the Camera panel closes itself when this opens: one dock at a time) */
  onToggle: ((open: boolean) => void) | null = null

  get opened(): boolean { return this.isOpen }

  toggle() {
    this.isOpen = !this.isOpen
    this.panel.classList.toggle('controls-panel--open', this.isOpen)
    this.toggleBtn.classList.toggle('controls-toggle--hidden', this.isOpen)
    this.onToggle?.(this.isOpen)
  }

  close(): boolean {
    if (!this.isOpen) return false
    this.toggle()
    return true
  }

  private setupClockDrag() {
    const sm = this.config.sceneManager
    const wrap = this.panel.querySelector('#cp-clock-wrap')!

    const getTimeFromEvent = (e: MouseEvent | TouchEvent) => {
      const rect = this.clockSvg.getBoundingClientRect()
      const cx = rect.left + rect.width / 2
      const cy = rect.top + rect.height / 2
      const clientX = 'touches' in e ? e.touches[0].clientX : (e as MouseEvent).clientX
      const clientY = 'touches' in e ? e.touches[0].clientY : (e as MouseEvent).clientY
      // Angle from top (12 o'clock = 0h = midnight)
      let angle = Math.atan2(clientX - cx, -(clientY - cy))
      if (angle < 0) angle += Math.PI * 2
      return angle / (Math.PI * 2)
    }

    wrap.addEventListener('mousedown', (e) => {
      this.clockDragging = true
      const t = getTimeFromEvent(e as MouseEvent)
      sm.dayNight.timeOfDay = t
      sm.dayNight.setOverrideTime(t)
    })

    window.addEventListener('mousemove', (e) => {
      if (!this.clockDragging) return
      const t = getTimeFromEvent(e)
      sm.dayNight.setOverrideTime(t)
    })

    window.addEventListener('mouseup', () => {
      if (!this.clockDragging) return
      this.clockDragging = false
      sm.dayNight.setOverrideTime(null)
    })

    wrap.addEventListener('touchstart', (e) => {
      this.clockDragging = true
      const t = getTimeFromEvent(e as TouchEvent)
      sm.dayNight.timeOfDay = t
      sm.dayNight.setOverrideTime(t)
    }, { passive: true })

    window.addEventListener('touchmove', (e) => {
      if (!this.clockDragging) return
      const t = getTimeFromEvent(e)
      sm.dayNight.setOverrideTime(t)
    }, { passive: true })

    window.addEventListener('touchend', () => {
      if (!this.clockDragging) return
      this.clockDragging = false
      sm.dayNight.setOverrideTime(null)
    })
  }

  private updateClock(t: number) {
    // Angle: 0h = top (midnight), clockwise
    const angle = t * Math.PI * 2 - Math.PI / 2
    const r = 50
    const hx = 60 + Math.cos(angle) * r
    const hy = 60 + Math.sin(angle) * r
    this.clockHandle.setAttribute('cx', String(hx))
    this.clockHandle.setAttribute('cy', String(hy))

    // Arc from midnight (top) to current time
    const startAngle = -Math.PI / 2
    const endAngle = angle
    const sx = 60 + Math.cos(startAngle) * r
    const sy = 60 + Math.sin(startAngle) * r
    const largeArc = t > 0.5 ? 1 : 0
    const d = `M ${sx} ${sy} A ${r} ${r} 0 ${largeArc} 1 ${hx} ${hy}`
    this.clockArc.setAttribute('d', d)

    // Arc color — warm during day hours, cool at night
    const isDay = t > 0.2 && t < 0.8
    this.clockArc.setAttribute('stroke', isDay ? 'rgba(200,160,100,0.5)' : 'rgba(120,140,180,0.4)')

    // Center text
    const totalMinutes = Math.floor(t * 24 * 60)
    const hours = Math.floor(totalMinutes / 60) % 24
    const minutes = totalMinutes % 60
    this.clockTimeText.textContent = `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`
    this.clockPhaseText.textContent = this.config.sceneManager.dayNight.getPhaseLabel().toUpperCase()
  }

  update() {
    if (!this.isOpen) return
    this.syncCamera()
    const t = this.config.sceneManager.dayNight.timeOfDay
    this.updateClock(t)
  }
}
