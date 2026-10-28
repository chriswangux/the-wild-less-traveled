/**
 * Sound: the top-chrome switch, the AudioContext's lifecycle and the 12 Hz loop that keeps the mix
 * following the scene. Eager and tiny — the soundscape itself (`runtime.ts`) is imported on the
 * first enable. Sound is never on until a visitor turns it on; if they left it on, the next visit
 * waits quietly ("pending") for their first gesture, because browsers will not start audio without one.
 */
import type { Engine } from '../render/Engine'
import { getLevels, LEVEL_EVENT, type Levels } from './levels'
import type { Drivers } from './drivers'

import type { Soundscape } from './Soundscape'
import type { SceneProbe } from './drivers'

type Runtime = typeof import('./runtime')
type Scape = Soundscape
type Probe = SceneProbe
export type SoundStatus = 'off' | 'pending' | 'starting' | 'on'

const KEY = 'twlt-sound'
const TICK_MS = 80

const GLYPH = `<svg viewBox="0 0 18 16" width="15" height="13" aria-hidden="true">
<path d="M1.6 5.6h2.6L7.6 2.8v10.4L4.2 10.4H1.6z" fill="currentColor"/>
<rect class="sb sb1" x="10" y="5" width="1.6" height="6" rx=".8" fill="currentColor"/>
<rect class="sb sb2" x="13" y="2.5" width="1.6" height="11" rx=".8" fill="currentColor"/>
<rect class="sb sb3" x="16" y="4" width="1.6" height="8" rx=".8" fill="currentColor"/>
</svg>`

export function soundWanted(): boolean {
  try { return localStorage.getItem(KEY) === 'on' } catch { return false }
}

export class SoundToggle {
  readonly el: HTMLElement
  private btn: HTMLButtonElement
  private status: SoundStatus = 'off'
  private ctx: AudioContext | null = null
  private rt: Runtime | null = null
  private scape: Scape | null = null
  private probe: Probe | null = null
  private drivers: Drivers | null = null
  private levels: Levels = getLevels()
  private timer = 0
  private raf = 0
  private suspendTimer = 0
  private starting: Promise<void> | null = null
  private reduced = matchMedia('(prefers-reduced-motion: reduce)')

  constructor(private engine: Engine, private flat: () => boolean) {
    this.el = document.createElement('div')
    this.el.className = 'seg-toggle sound-toggle'
    this.el.innerHTML = `<span class="seg-toggle__glyph sound-toggle__glyph">${GLYPH}</span><button class="seg-toggle__btn sound-toggle__btn" type="button" aria-pressed="false">Sound</button>`
    this.btn = this.el.querySelector('button')!
    this.el.addEventListener('click', () => { void this.toggle() })
    window.addEventListener('keydown', (e) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented) return
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement) return
      if (e.key === 'h' || e.key === 'H') void this.toggle()
    })
    window.addEventListener(LEVEL_EVENT, () => { this.levels = getLevels() })
    document.addEventListener('visibilitychange', () => this.visibility())
    // automated pages (captures, posters, QA) never resume a remembered choice; the API still can
    if (soundWanted() && !navigator.webdriver) this.pend()
    this.sync()
  }

  get(): SoundStatus { return this.status }

  toggle(): Promise<void> {
    return this.status === 'on' || this.status === 'starting' ? Promise.resolve(this.disable()) : this.enable()
  }

  /**
   * Turn the soundscape on. From a click or key this starts at once; called without a user gesture
   * (an agent, a console) the browser may refuse to start audio, and it waits for the next gesture.
   */
  enable(): Promise<void> {
    if (this.status === 'on') return Promise.resolve()
    if (this.starting) return this.starting
    this.persist(true)
    // created and resumed synchronously, inside the gesture: iOS only unlocks audio there
    if (!this.ctx) {
      const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
      this.ctx = new AC({ latencyHint: 'playback' })
      const nav = navigator as unknown as { audioSession?: { type: string } }
      if (nav.audioSession) { try { nav.audioSession.type = 'playback' } catch { /* older Safari */ } }
      this.ctx.addEventListener('statechange', () => this.sync())
    }
    void this.ctx.resume().catch(() => {})
    this.status = 'starting'
    this.sync()
    this.starting = this.start().finally(() => { this.starting = null })
    return this.starting
  }

  private async start(): Promise<void> {
    const ctx = this.ctx!
    this.rt ??= await import('./runtime')
    if (!this.scape) {
      this.scape = await this.rt.Soundscape.create(ctx)
      this.probe = new this.rt.SceneProbe(this.engine, this.flat)
      this.scape.land = this.probe.land
      this.drivers = this.rt.blankDrivers()
    }
    if (this.status !== 'starting') return // turned off while it was building
    // wait (briefly) for the browser to let us start; if it will not, wait for a gesture instead
    if (ctx.state !== 'running') await Promise.race([ctx.resume().catch(() => {}), new Promise((r) => setTimeout(r, 400))])
    if (ctx.state !== 'running') { this.status = 'pending'; this.pend(); this.sync(); return }
    this.unpend()
    clearTimeout(this.suspendTimer)
    this.tick()
    this.scape.fadeTo(1, 1.8)
    clearInterval(this.timer)
    this.timer = window.setInterval(() => this.tick(), TICK_MS)
    this.status = 'on'
    this.sync()
    this.loopGlyph()
  }

  disable(): void {
    this.persist(false)
    this.unpend()
    if (this.status === 'off') return
    this.status = 'off'
    this.sync()
    if (!this.scape || !this.ctx) return
    this.scape.fadeTo(0, 0.9)
    clearTimeout(this.suspendTimer)
    this.suspendTimer = window.setTimeout(() => {
      if (this.status !== 'off') return
      clearInterval(this.timer); this.timer = 0
      void this.ctx?.suspend()
      this.sync()
    }, 1000)
  }

  private tick(): void {
    if (!this.scape || !this.probe || !this.drivers || !this.ctx) return
    const now = this.ctx.currentTime
    this.probe.sample(this.drivers, now)
    this.scape.update(this.drivers, this.levels, now)
  }

  /** hide → fade and suspend (no CPU, no sound from a background tab); show → resume and fade back */
  private visibility(): void {
    if (!this.ctx || this.status !== 'on' || !this.scape) return
    if (document.hidden) {
      this.scape.fadeTo(0, 0.25)
      clearTimeout(this.suspendTimer)
      this.suspendTimer = window.setTimeout(() => { if (document.hidden) void this.ctx?.suspend() }, 320)
    } else {
      clearTimeout(this.suspendTimer)
      void this.ctx.resume().then(() => { this.tick(); this.scape?.fadeTo(1, 0.9) })
    }
  }

  // the next gesture anywhere resumes a soundscape the visitor left on (and unlocks iOS after a call)
  private onGesture = (e: Event): void => {
    if (e.type === 'keydown') {
      const k = (e as KeyboardEvent).key
      if (k === 'h' || k === 'H' || k === 'Shift' || k === 'Meta' || k === 'Control' || k === 'Alt') return
    }
    if ((e.target as Element | null)?.closest?.('.sound-toggle')) return
    if (this.status === 'pending') void this.enable()
    else if (this.status === 'on' && this.ctx && this.ctx.state !== 'running') void this.ctx.resume()
  }

  private pend(): void {
    this.status = 'pending'
    for (const t of ['pointerdown', 'keydown', 'touchend']) window.addEventListener(t, this.onGesture, { capture: true, passive: true })
  }

  private unpend(): void {
    for (const t of ['pointerdown', 'keydown', 'touchend']) window.removeEventListener(t, this.onGesture, { capture: true })
    // keep one listener while on: iOS interrupts the context on calls and lock, and resumes only on touch
    if (this.status !== 'off') window.addEventListener('touchend', this.onGesture, { capture: true, passive: true })
  }

  private persist(on: boolean): void {
    try { if (on) localStorage.setItem(KEY, 'on'); else localStorage.removeItem(KEY) } catch { /* private mode */ }
  }

  private sync(): void {
    const s = this.status
    this.el.dataset.sound = s
    this.btn.classList.toggle('is-active', s === 'on' || s === 'starting')
    this.btn.setAttribute('aria-pressed', String(s === 'on' || s === 'starting'))
    const label = s === 'pending' ? 'Sound — paused until you click or press a key (H)' : s === 'on' ? 'Sound on (H)' : s === 'starting' ? 'Sound starting… (H)' : 'Sound off (H)'
    this.el.title = label
    this.btn.setAttribute('aria-label', label)
    if (s !== 'on') this.setBars(s === 'pending' ? 0.32 : 0.18, s === 'pending' ? 0.32 : 0.18, s === 'pending' ? 0.32 : 0.18)
  }

  private setBars(a: number, b: number, c: number): void {
    const st = this.el.style
    st.setProperty('--b1', a.toFixed(2)); st.setProperty('--b2', b.toFixed(2)); st.setProperty('--b3', c.toFixed(2))
  }

  /** the glyph's bars follow the live mix: low, mid and high bands (held still under reduced motion) */
  private loopGlyph(): void {
    cancelAnimationFrame(this.raf)
    let last = 0
    const f = (t: number): void => {
      if (this.status !== 'on' || !this.scape) return
      this.raf = requestAnimationFrame(f)
      if (t - last < 33) return
      last = t
      if (this.reduced.matches) { this.setBars(0.6, 0.8, 0.5); return }
      const b = this.scape.bands()
      this.setBars(0.25 + 0.75 * b[0], 0.25 + 0.75 * b[1], 0.25 + 0.75 * b[2])
    }
    this.raf = requestAnimationFrame(f)
  }

  // ── agent surface (window.__twlt.sound) ──
  state(): Record<string, unknown> {
    const s = this.scape, d = this.drivers
    const r = (x: number): number => +x.toFixed(3)
    return {
      on: this.status === 'on', status: this.status, context: this.ctx?.state ?? 'none', built: !!s,
      levels: getLevels(),
      layers: s ? s.layerGains() : null,
      phases: s ? Object.fromEntries(Object.entries(s.mixNow.phases as unknown as Record<string, number>).map(([k, v]) => [k, r(v)])) : null,
      rates: s ? { birdActivity: r(s.mixNow.birdRate), lapsPerSec: r(s.mixNow.lapRate), popsPerSec: r(s.mixNow.popRate), owlPerMin: r(s.mixNow.owlRate * 60), loonPerMin: r(s.mixNow.loonRate * 60), muffleHz: Math.round(s.mixNow.muffle) } : null,
      drivers: d ? {
        tod: r(d.tod), view: d.view, flat: d.flat, at: [Math.round(d.x), Math.round(d.y), Math.round(d.z)], above: r(d.above), shore: r(d.shore),
        forest: r(d.forest), overCanopy: r(d.overCanopy), fireD: r(d.fireD), fire: r(d.fire), canoeD: r(d.canoeD), fog: r(d.fog), mist: r(d.mist), wind: r(d.wind),
      } : null,
      lastEvent: s ? Object.fromEntries(Object.entries(s.lastEvent as Record<string, number>).map(([k, v]) => [k, r(v)])) : {},
      time: this.ctx ? r(this.ctx.currentTime) : 0,
    }
  }

  trigger(id: string): { id: string; at: number; end: number } {
    if (!this.scape || this.status !== 'on') throw new Error(`sound is ${this.status} — call __twlt.sound.enable() first`)
    return this.scape.trigger(id)
  }

  triggers(): Promise<string[]> { return (this.rt ? Promise.resolve(this.rt) : import('./runtime')).then((m) => m.TRIGGERS) }

  /** render `seconds` of this exact place and time offline (a 24-bit WAV, base64) — for listening clips */
  async render(seconds = 18, events: { t: number; id: string }[] = [], seed = 11): Promise<{ wav: string; peak: number; layers: Record<string, number>; mix: Record<string, number>; counts: Record<string, number>; drivers: Drivers }> {
    const rt = this.rt ?? (this.rt = await import('./runtime'))
    const probe = new rt.SceneProbe(this.engine, this.flat)
    const d = rt.blankDrivers()
    // settle the eased drivers (the fog view) as if the listener had been standing here a while
    for (let i = 0; i < 40; i++) probe.sample(d, i * 0.25)
    const out = await rt.renderClip(d, { seconds, events, seed, levels: this.levels, land: probe.land })
    return { ...out, drivers: d }
  }
}
