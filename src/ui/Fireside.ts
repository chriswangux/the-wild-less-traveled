import * as THREE from 'three'
import { WORKS, largest, type Work } from '../wood/data'
import type { World } from '../render/World'
import type { CameraRig } from '../render/CameraRig'
import type { FiresideBoard } from './FiresideBoard'
import type { FiresidePiece } from '../world/Fireside'
import { Tween, ease, cssEase, smoothstep } from '../wood/ease'
import { firesideParams } from './firesideParams'
import './fireside.css'

interface Host {
  rig: CameraRig
  world(): World | null
  live(): boolean
  closeOther(): void
}
const icon = (path: string) => `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${path}</svg>`
const EXAMINE = icon('<path d="M8 3H3v5m13-5h5v5M3 16v5h5m8 0h5v-5"/><path d="M8 12h8m-4-4v8"/>')
const clamp = (n: number, a: number, b: number) => Math.min(b, Math.max(a, n))

export class FiresideUI {
  readonly invitation = document.createElement('button')
  readonly el = document.createElement('dialog')
  private readonly pins = document.createElement('div')
  private readonly buttons: HTMLButtonElement[] = []
  private readonly stage: HTMLElement
  private canvas: HTMLCanvasElement
  private readonly photo: HTMLImageElement
  private readonly status: HTMLElement
  private board: FiresideBoard | null = null
  private work: Work | null = null
  private world: World | null = null
  private opened = false
  private generation = 0
  private closeFrame = 0
  private readonly progress = new Tween(0)
  private anchor: FiresidePiece | null = null
  private paintable = false
  private captionGhost: HTMLElement | null = null
  private captionAnimation: Animation | null = null
  private returnTo: HTMLElement | null = null
  private mode: 'board' | 'photo' = 'board'
  private ready = false
  private note = ''
  private imagePending = false
  private imageFailed = false
  private target = { yaw: 0, pitch: 0, zoom: 1, x: 0, y: 0 }
  private pointers = new Map<number, { x: number; y: number }>()
  private lastTime = performance.now()
  private params = firesideParams()
  private readonly reduced = matchMedia('(prefers-reduced-motion: reduce)')
  private readonly ray = new THREE.Raycaster()
  private readonly projected = new THREE.Vector3()
  private readonly eyeDelta = new THREE.Vector3()
  private readonly ndc = new THREE.Vector2()

  constructor(private readonly host: Host) {
    this.invitation.type = 'button'
    this.invitation.className = 'fireside-invitation'
    this.invitation.innerHTML = `${EXAMINE}<span>Fireside Stories<small>Tap a piece, or start here</small></span>`
    this.invitation.addEventListener('click', () => this.open(WORKS[0].slug))
    this.pins.className = 'fireside-pins'
    for (const work of WORKS) {
      const button = document.createElement('button')
      button.type = 'button'
      button.className = 'fireside-pin'
      button.setAttribute('aria-label', `Examine ${work.title}`)
      button.innerHTML = `<span aria-hidden="true">${EXAMINE}</span>`
      button.inert = true
      button.tabIndex = -1
      let start: { x: number; y: number } | null = null, dragged = false
      button.addEventListener('pointerdown', e => { start = { x: e.clientX, y: e.clientY }; dragged = false })
      button.addEventListener('pointermove', e => { if (start && Math.hypot(e.clientX - start.x, e.clientY - start.y) > 8) dragged = true })
      button.addEventListener('pointercancel', () => { dragged = true; start = null })
      button.addEventListener('click', e => {
        if (e.detail === 0 || !dragged) this.open(work.slug)
        start = null
      })
      this.buttons.push(button)
      this.pins.append(button)
    }
    this.el.className = 'fireside-viewer'
    this.el.setAttribute('aria-labelledby', 'fireside-title')
    this.el.innerHTML = `
      <div class="fs-atmosphere" aria-hidden="true"></div>
      <div class="fs-room">
        <header class="fs-header">
          <div class="fs-sign">${icon('<path d="M12 3c1 4-4 5-4 9a4 4 0 0 0 8 0c0-2-1-3-2-4 0 3-2 3-2 0"/><path d="m5 21 14-4M5 17l14 4"/>')}<span>Fireside Stories<small>The Wild Less Traveled</small></span></div>
          <button type="button" data-fs="close" aria-label="Put the piece back"><span>Back to the fire</span>${icon('<path d="m6 6 12 12M18 6 6 18"/>')}</button>
        </header>
        <div class="fs-stage" tabindex="0" role="group" aria-label="Artwork. Drag to turn, pinch to zoom. Arrow keys turn; plus and minus zoom; zero fits.">
          <div class="fs-pool" aria-hidden="true"></div>
          <img class="fs-photo" alt="" draggable="false" decoding="async">
          <p class="fs-status" role="status"></p>
        </div>
        <footer class="fs-footer">
          <div class="fs-caption" aria-live="polite" aria-atomic="true">
            <div class="fs-edition"><span>Pyrography</span><p class="fs-count"></p></div>
            <h2 id="fireside-title"></h2>
            <span class="fs-rule" aria-hidden="true"><i></i></span>
            <p class="fs-meta"></p>
          </div>
          <div class="fs-tools" role="group" aria-label="Inspect the artwork">
            <button type="button" data-fs="mode" aria-pressed="false">${icon('<rect x="3" y="5" width="18" height="14" rx="1"/><path d="m3 15 5-5 5 5 3-3 5 5"/>')}<span>Studio photo</span></button>
            <div class="fs-zoom">
              <button type="button" data-fs="out" aria-label="Zoom out">${icon('<path d="M5 12h14"/>')}</button>
              <button type="button" data-fs="in" aria-label="Zoom in">${icon('<path d="M5 12h14m-7-7v14"/>')}</button>
              <button type="button" data-fs="fit">Fit</button>
            </div>
          </div>
          <p class="fs-gesture">Drag to turn / Pinch or scroll to zoom</p>
          <nav class="fs-nav" aria-label="Fireside pieces">
            <button type="button" data-fs="prev" aria-label="Previous piece">${icon('<path d="m15 5-7 7 7 7"/>')}</button>
            <a class="fs-gallery" target="_blank" rel="noopener"><span>View in gallery</span>${icon('<path d="M5 12h14m-5-5 5 5-5 5"/>')}</a>
            <button type="button" data-fs="next" aria-label="Next piece">${icon('<path d="m9 5 7 7-7 7"/>')}</button>
          </nav>
        </footer>
      </div>
      <canvas class="fs-board-canvas" aria-hidden="true"></canvas>`
    this.stage = this.el.querySelector('.fs-stage')!
    this.canvas = this.el.querySelector('canvas')!
    this.photo = this.el.querySelector('.fs-photo')!
    this.status = this.el.querySelector('.fs-status')!
    this.watchContext()
    this.photo.addEventListener('load', () => { this.imagePending = false; this.reflect() })
    this.photo.addEventListener('error', () => { this.imagePending = false; this.imageFailed = true; this.reflect() })
    this.el.addEventListener('click', e => {
      const action = (e.target as Element).closest<HTMLElement>('[data-fs]')?.dataset.fs
      if (action === 'close') this.close()
      if (action === 'prev' || action === 'next') this.step(action === 'next' ? 1 : -1)
      if (action === 'mode') {
        if (this.mode === 'photo' && !this.ready && this.work) { this.discardBoard(); this.open(this.work.slug) }
        else this.setMode(this.mode === 'board' ? 'photo' : 'board')
      }
      if (action === 'fit') this.reset()
      if (action === 'in' || action === 'out') this.zoom(this.target.zoom * (action === 'in' ? 1.3 : 1 / 1.3))
    })
    this.el.addEventListener('cancel', e => { e.preventDefault(); this.close() })
    addEventListener('keydown', e => {
      if (!this.el.open) return
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.code === 'KeyD') { this.close(true); return }
      if (e.key === 'Escape') { e.preventDefault(); this.close() }
      else if (e.key === 'Tab') {
        const focusable = [...this.el.querySelectorAll<HTMLElement>('button:not(:disabled), a[href], [tabindex="0"]')]
          .filter(n => n.getClientRects().length)
        const index = focusable.indexOf(document.activeElement as HTMLElement)
        e.preventDefault()
        focusable[(index + (e.shiftKey ? -1 : 1) + focusable.length) % focusable.length]?.focus({ preventScroll: true })
      }
      else if (e.target === this.stage) {
        if (e.key.startsWith('Arrow')) {
          e.preventDefault()
          const x = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0
          const y = e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0
          if (this.target.zoom > 1.1 || this.mode === 'photo') {
            this.target.x += x * 24; this.target.y += y * 24
            this.boundPan()
          } else this.turn(this.target.yaw + x * 0.12, this.target.pitch + y * 0.1)
        }
        if (['+', '=', '-', '0'].includes(e.key)) {
          e.preventDefault()
          if (e.key === '0') this.reset()
          else this.zoom(this.target.zoom * (e.key === '-' ? 1 / 1.3 : 1.3))
        }
      }
      e.stopImmediatePropagation()
    }, { capture: true })
    this.stage.addEventListener('pointerdown', e => {
      if (e.button !== 0) return
      this.takeInHand()
      this.stage.focus({ preventScroll: true })
      this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY })
      this.stage.setPointerCapture(e.pointerId)
      e.preventDefault()
    })
    this.stage.addEventListener('pointermove', e => {
      const previous = this.pointers.get(e.pointerId)
      if (!previous) return
      const other = [...this.pointers.entries()].find(([id]) => id !== e.pointerId)?.[1]
      if (other) {
        const before = Math.hypot(previous.x - other.x, previous.y - other.y)
        if (before > 2) this.zoom(this.target.zoom * Math.hypot(e.clientX - other.x, e.clientY - other.y) / before)
      } else if (this.target.zoom > 1.1 || this.mode === 'photo') {
        this.target.x += e.clientX - previous.x
        this.target.y += e.clientY - previous.y
        this.boundPan()
      } else this.turn(this.target.yaw + (e.clientX - previous.x) * 0.007, this.target.pitch + (e.clientY - previous.y) * 0.006)
      this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY })
    })
    for (const event of ['pointerup', 'pointercancel', 'lostpointercapture']) this.stage.addEventListener(event, e => {
      this.pointers.delete((e as PointerEvent).pointerId)
    })
    this.stage.addEventListener('wheel', e => {
      e.preventDefault()
      const delta = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaMode === 2 ? e.deltaY * this.stage.clientHeight : e.deltaY
      this.zoom(this.target.zoom * Math.exp(-delta * 0.0015))
    }, { passive: false })
    this.stage.addEventListener('dblclick', () => { if (this.target.zoom > 1.1) this.reset(); else this.zoom(2) })
    addEventListener('blur', () => this.pointers.clear())
    addEventListener('twlt:fireside-params', () => { this.params = firesideParams() })
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && this.el.open && !this.opened) this.finishClose(true)
    })
    document.body.append(this.pins, this.el)
  }

  get isOpen(): boolean { return this.opened }

  open(slug: string): void {
    const work = WORKS.find(w => w.slug === slug)
    if (!work) throw new Error(`Unknown fireside piece "${slug}" — use ${WORKS.map(w => w.slug).join(', ')}`)
    if (!this.host.world() || document.documentElement.dataset.view === '2d') throw new Error('Fireside Stories belongs to the ready 3D valley.')
    const same = this.work === work && this.ready && this.board
    const fresh = !this.el.open
    this.world = this.host.world()
    cancelAnimationFrame(this.closeFrame)
    this.closeFrame = 0
    this.generation++
    const generation = this.generation
    if (!this.opened) {
      if (!this.el.open) this.returnTo = document.activeElement as HTMLElement
      this.host.closeOther()
      this.opened = true
      this.host.rig.holdNavigation(true)
      this.params = firesideParams()
      if (fresh) this.progress.jump(0)
      if (!this.el.open) this.el.showModal()
      this.el.classList.add('is-open')
      document.documentElement.classList.add('fireside-open')
    }
    if (same) {
      this.progress.tick()
      this.progress.set(1, this.reduced.matches ? 140 : this.params.lift, ease('glide'))
      this.stage.focus({ preventScroll: true })
      return
    }
    const changing = !!this.work && this.el.open && !fresh
    if (changing) this.leaveCaption()
    this.work = work
    this.anchor = this.sourceFor(work)
    this.ready = false
    if (fresh) this.paintable = false
    this.note = ''
    this.reset()
    this.photo.alt = work.title
    this.el.querySelector('#fireside-title')!.textContent = work.title
    this.el.querySelector('.fs-meta')!.textContent = `${work.medium} / ${work.dimensions}`
    this.el.querySelector('.fs-count')!.textContent = `${String(WORKS.indexOf(work) + 1).padStart(2, '0')} / ${String(WORKS.length).padStart(2, '0')}`
    ;(this.el.querySelector('.fs-gallery') as HTMLAnchorElement).href = `/wood/#${work.slug}`
    this.setMode('board')
    if (changing) {
      this.captionAnimation = this.el.querySelector<HTMLElement>('.fs-caption:not(.fs-caption-ghost)')!.animate(
        [{ opacity: 0, transform: this.reduced.matches ? 'none' : 'translateY(12px)' }, { opacity: 1, transform: 'none' }],
        { duration: this.reduced.matches ? 140 : 360, easing: cssEase('ember') },
      )
    }
    if (!this.anchor) this.progress.set(1, this.reduced.matches ? 140 : this.params.lift, ease('glide'))
    this.stage.focus({ preventScroll: true })
    void this.loadBoard(work, generation)
  }

  private sourceFor(work: Work): FiresidePiece | null {
    const piece = this.world?.fireside.pieces.find(p => p.work === work)
    if (!piece) return null
    const camera = this.host.rig.camera
    this.projected.copy(piece.center).project(camera)
    this.eyeDelta.copy(camera.position).sub(piece.center)
    return this.eyeDelta.dot(piece.facing) > 0 && this.eyeDelta.length() < 45
      && Math.abs(this.projected.x) < 1.1 && Math.abs(this.projected.y) < 1.05 && Math.abs(this.projected.z) < 1
      ? piece : null
  }

  private leaveCaption(): void {
    this.captionAnimation?.cancel()
    this.captionGhost?.remove()
    const caption = this.el.querySelector<HTMLElement>('.fs-caption')!
    const ghost = caption.cloneNode(true) as HTMLElement
    ghost.classList.add('fs-caption-ghost')
    ghost.setAttribute('aria-hidden', 'true')
    ghost.removeAttribute('aria-live')
    ghost.querySelectorAll('[id]').forEach(n => n.removeAttribute('id'))
    ghost.style.top = `${caption.offsetTop}px`
    ghost.style.width = `${caption.offsetWidth}px`
    caption.parentElement!.append(ghost)
    this.captionGhost = ghost
    const animation = ghost.animate(
      [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: this.reduced.matches ? 'none' : 'translateY(-8px)' }],
      { duration: this.reduced.matches ? 100 : 180, easing: cssEase('exit'), fill: 'forwards' },
    )
    void animation.finished.then(() => ghost.remove(), () => ghost.remove())
  }

  private async loadBoard(work: Work, generation: number): Promise<void> {
    try {
      const { FiresideBoard } = await import('./FiresideBoard')
      if (generation !== this.generation || !this.opened) return
      this.board ??= new FiresideBoard(this.canvas)
      const piece = this.world?.fireside.pieces.find(p => p.work === work)
      const u = piece?.mesh.material.uniforms
      const preview = piece?.ready && u ? { albedo: u.uAlbedo.value as THREE.Texture, height: u.uHeight.value as THREE.Texture } : null
      const ready = await this.board.show(work, preview, () => {
        if (generation !== this.generation || !this.opened) return
        this.paintable = true
        this.reflect()
        this.paint(performance.now(), 1 / 60)
        this.progress.set(1, this.reduced.matches ? 140 : this.params.lift, ease('glide'))
      })
      if (generation !== this.generation || !this.opened) return
      this.ready = ready
      this.reflect()
    } catch {
      if (generation !== this.generation || !this.opened) return
      this.paintable = false
      this.world?.fireside.lift(null)
      this.note = 'Showing the studio photograph. The 3D board could not load.'
      this.setMode('photo')
      this.progress.set(1, 200, ease('ember'))
    }
  }

  close(instant = false): void {
    if (!this.el.open) return
    this.opened = false
    this.generation++
    this.pointers.clear()
    this.el.classList.remove('is-open')
    this.progress.tick()
    if (instant || document.hidden || !this.progress.value) { this.finishClose(instant); return }
    if (this.paintable && this.mode === 'photo') this.setMode('board')
    this.progress.set(0, this.reduced.matches ? 120 : this.params.return, ease('glide'))
  }

  private finishClose(instant: boolean): void {
    cancelAnimationFrame(this.closeFrame)
    this.closeFrame = 0
    this.world?.fireside.lift(null)
    this.progress.jump(0)
    this.el.close()
    this.discardBoard()
    this.ready = this.paintable = false
    this.captionGhost?.remove()
    this.captionAnimation?.cancel()
    this.host.rig.holdNavigation(false)
    document.documentElement.classList.remove('fireside-open')
    this.update()
    if (!instant && this.returnTo?.isConnected && this.returnTo.getClientRects().length) this.returnTo.focus({ preventScroll: true })
  }

  private watchContext(): void {
    this.canvas.addEventListener('webglcontextlost', e => {
      e.preventDefault()
      if (!this.opened || e.target !== this.canvas) return
      this.ready = false
      this.paintable = false
      this.world?.fireside.lift(null)
      this.note = 'Showing the studio photograph. The 3D view was interrupted.'
      this.setMode('photo')
    })
  }

  private discardBoard(): void {
    const canvas = document.createElement('canvas')
    canvas.className = 'fs-board-canvas'
    canvas.setAttribute('aria-hidden', 'true')
    this.canvas.replaceWith(canvas)
    this.canvas = canvas
    this.watchContext()
    this.board?.dispose()
    this.board = null
  }

  step(direction: number): void {
    const index = this.work ? WORKS.indexOf(this.work) : 0
    this.open(WORKS[(index + Math.sign(direction) + WORKS.length) % WORKS.length].slug)
  }
  zoom(value: number): void {
    if (!Number.isFinite(value)) throw new Error('Zoom must be a finite number.')
    this.takeInHand()
    this.target.zoom = clamp(value, 1, 4)
    this.boundPan()
    this.reflect()
  }
  turn(yaw: number, pitch: number): void {
    if (!Number.isFinite(yaw) || !Number.isFinite(pitch)) throw new Error('Turn angles must be finite numbers.')
    this.takeInHand()
    this.target.yaw = clamp(yaw, -0.95, 0.95)
    this.target.pitch = clamp(pitch, -0.65, 0.65)
  }
  reset(): void {
    this.target = { yaw: 0, pitch: 0, zoom: 1, x: 0, y: 0 }
    this.reflect()
  }
  setMode(mode: 'board' | 'photo'): void {
    if (mode !== 'board' && mode !== 'photo') throw new Error('Use board or photo.')
    this.mode = mode
    if (this.work) {
      const src = mode === 'photo' ? largest(this.work.image) : this.work.panel.albedo[1024]
      if (this.photo.getAttribute('src') !== src) {
        this.imagePending = true
        this.imageFailed = false
        this.photo.src = src
      }
    }
    this.reset()
  }
  private boundPan(): void {
    this.target.x = clamp(this.target.x, -this.stage.clientWidth * (this.target.zoom - 1) / 2, this.stage.clientWidth * (this.target.zoom - 1) / 2)
    this.target.y = clamp(this.target.y, -this.stage.clientHeight * (this.target.zoom - 1) / 2, this.stage.clientHeight * (this.target.zoom - 1) / 2)
  }
  private reflect(): void {
    this.el.classList.toggle('has-board', this.paintable && this.mode === 'board')
    this.el.classList.toggle('is-photo', this.mode === 'photo')
    this.status.textContent = this.imageFailed && !(this.ready && this.mode === 'board')
      ? 'The image could not load. View the original in the gallery, or try another piece.'
      : this.note || (this.mode === 'photo' && this.imagePending ? 'Loading the studio photograph...'
        : this.mode === 'board' && !this.paintable ? 'Preparing the wood...' : '')
    const mode = this.el.querySelector('[data-fs="mode"]')!
    mode.querySelector('span')!.textContent = this.mode === 'photo' ? 'Wood board' : 'Studio photo'
    mode.setAttribute('aria-pressed', String(this.mode === 'photo'))
    this.stage.setAttribute('aria-label', this.mode === 'board' && this.target.zoom <= 1.1
      ? 'Artwork. Drag or use arrow keys to turn. Pinch, scroll, or plus and minus to zoom. Zero fits.'
      : 'Artwork. Drag or use arrow keys to pan. Pinch, scroll, or plus and minus to zoom. Zero fits.')
    this.el.querySelector('.fs-gesture')!.textContent = this.mode === 'board' && this.target.zoom <= 1.1
      ? 'Drag to turn / Pinch or scroll to zoom' : 'Drag to pan / Pinch or scroll to zoom'
  }

  private takeInHand(): void {
    if (!this.el.open) return
    if (!this.opened && this.work) this.open(this.work.slug)
    if (this.progress.value < 1) this.progress.set(1, this.reduced.matches ? 100 : 180, ease('ember'))
  }

  private paint(now: number, dt: number): void {
    const p = this.progress.tick(now)
    const reduced = this.reduced.matches
    this.el.style.setProperty('--fs-progress', String(p))
    this.el.style.setProperty('--fs-room', String(smoothstep(0.04, 0.8, p)))
    this.el.style.setProperty('--fs-caption', String(smoothstep(0.35, 0.94, p)))
    this.el.style.setProperty('--fs-tools', String(smoothstep(0.5, 1, p)))
    this.el.classList.toggle('is-moving', !this.progress.done)
    this.el.classList.toggle('is-reduced', reduced)
    this.el.classList.toggle('from-hands', !this.anchor)
    if (this.paintable && this.mode === 'board' && this.board) {
      const painted = this.board.draw(this.target, this.params, dt, {
        progress: p, source: this.anchor, camera: this.host.rig.camera,
        stage: this.stage.getBoundingClientRect(), reduced,
        dark: document.documentElement.dataset.mode !== 'light',
      })
      if (painted && this.opened) this.world?.fireside.lift(this.work!.slug)
    }
    this.photo.style.transform = `translate(${this.target.x}px, ${this.target.y}px) scale(${this.target.zoom})`
    if (!this.opened && this.progress.done && !this.closeFrame) {
      this.world?.fireside.lift(null)
      // Keep the last flight frame until the world has drawn its returned board.
      this.closeFrame = requestAnimationFrame(() => {
        this.closeFrame = requestAnimationFrame(() => { this.closeFrame = 0; if (!this.opened) this.finishClose(false) })
      })
    }
  }

  update(): void {
    const now = performance.now(), dt = Math.min(0.1, (now - this.lastTime) / 1000)
    this.lastTime = now
    const world = this.host.world()
    if (this.world !== world) { this.close(true); this.world = world }
    const near = !!world && (this.el.open || this.host.live()) && this.host.rig.camera.position.distanceTo(world.fire) < 26
    document.documentElement.classList.toggle('fireside-near', near)
    this.invitation.inert = !near
    for (let i = 0; i < this.buttons.length; i++) {
      const button = this.buttons[i], piece = world?.fireside.pieces[i]
      const show = (visible: boolean) => {
        if (button.inert === !visible) return
        button.inert = !visible
        button.tabIndex = visible ? 0 : -1
        button.classList.toggle('is-visible', visible)
      }
      const hide = () => show(false)
      if (!near || !piece || this.host.rig.tool !== 'look' || this.host.rig.focusArmed) { hide(); continue }
      const camera = this.host.rig.camera
      this.eyeDelta.copy(camera.position).sub(piece.center)
      if (this.eyeDelta.dot(piece.facing) <= 0) { hide(); continue }
      this.projected.copy(piece.center).project(camera)
      if (Math.abs(this.projected.x) > 0.93 || Math.abs(this.projected.y) > 0.8 || Math.abs(this.projected.z) > 1) { hide(); continue }
      let occluded = false
      for (let j = 1; j < 20; j++) {
        const t = j / 20
        const x = THREE.MathUtils.lerp(camera.position.x, piece.center.x, t), z = THREE.MathUtils.lerp(camera.position.z, piece.center.z, t)
        if (world!.heightAt(x, z) > THREE.MathUtils.lerp(camera.position.y, piece.center.y, t)) { occluded = true; break }
      }
      if (occluded) { hide(); continue }
      this.ray.setFromCamera(this.ndc.set(this.projected.x, this.projected.y), camera)
      if (this.ray.intersectObjects(world!.fireside.pieces.map(p => p.mesh), false)[0]?.object !== piece.mesh) { hide(); continue }
      const x = (this.projected.x * 0.5 + 0.5) * innerWidth, y = (-this.projected.y * 0.5 + 0.5) * innerHeight
      button.style.left = `${x}px`
      button.style.top = `${y}px`
      show(true)
    }
    if (this.el.open && !document.hidden) this.paint(now, dt)
  }

  state() {
    return { open: this.opened, slug: this.work?.slug ?? null, ready: this.ready, mode: this.mode,
      ...this.target, near: document.documentElement.classList.contains('fireside-near'),
      progress: this.progress.value,
      phase: !this.el.open ? 'closed' : !this.opened ? 'returning' : this.progress.value < 1 ? 'lifting' : 'viewing',
      frame: this.board?.frame() ?? null }
  }
}
