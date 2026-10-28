/**
 * The shot bar (ported from Axe & Kiln's header view tabs): the nine authored views as tabs in the top
 * row, then — past a hairline — the views you saved. It is the one place views are chosen; the rail keeps
 * the camera's hands (look / pan / save / zoom), its modes and its tools.
 *
 * - The pressed tab is the shot the camera last went to. Once a hand moves the camera off it (free look),
 *   that tab grows a turning ↺ and reads as its own reset: clicking it, or R, glides back.
 * - The note after the tabs says how the camera is being held: free look, walking, flying or director.
 * - The tabs scroll inside their pill with soft edges (scrollFade.ts); the pressed tab is kept in view.
 * - ⌥1–⌥9 choose a view (1–8 are the looks).
 * - It sits in the top row, centred between the wordmark and the chrome on the right when it fits; a window
 *   too narrow for that drops it to a row of its own beneath them (phones included), and the rail and the
 *   status pill move down to clear it (CSS vars --twlt-shotbar-push / --twlt-shotbar-bottom).
 * No backdrop-filter: a blur over the live canvas can show stale frames, so the pill is a denser paper.
 */
import type { CameraRig } from '../render/CameraRig'
import { VIEWS, type ViewId } from '../render/views'
import type { SavedViews } from './SavedViews'
import { revealPressed, scrollFade } from './scrollFade'
import './shot-bar.css'

/** tab names: the views' labels, shortened to what a tab can carry */
const SHORT: Record<ViewId, string> = {
  valley: 'Valley', lakeshore: 'Lakeshore', peak: 'Peak', ridgeline: 'Ridgeline', fog: 'Valley floor',
  forest: 'Forest', campfire: 'Campfire', canoe: 'Canoe', overview: 'Overview',
}
const BACK = '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 1 0 3-6.7"/><path d="M3 4v5h5"/></svg>'
const esc = (s: string): string => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)
/** clear space kept around the bar, px */
const GAP = 24
/** the ↺ beside a tab once off its shot, px (shot-bar.css `.is-off-shot .sb-back`) */
const BACK_W = 15

export interface ShotBarHost {
  rig: CameraRig
  saved(): SavedViews | null
  /** the CSS px a docked panel covers on the right (the bar keeps clear of it) */
  rightInset(): number
  /** a sheet or dialog is open: the bar's keys stand down */
  blocked(): boolean
}

export class ShotBar {
  readonly el: HTMLElement
  private readonly track: HTMLElement
  private readonly note: HTMLElement
  private readonly measure: () => void
  private key = ''
  private savedVersion = -1
  private active = ''
  private placedAt = ''

  constructor(private readonly host: ShotBarHost) {
    const el = (this.el = document.createElement('nav'))
    el.className = 'shot-bar'
    el.setAttribute('aria-label', 'Views')
    el.innerHTML = '<div class="sb-track" role="group"></div><span class="sb-note" aria-live="polite"></span>'
    this.track = el.querySelector('.sb-track')!
    this.note = el.querySelector('.sb-note')!
    document.body.appendChild(el)
    this.measure = scrollFade(this.track)
    // the ↺ grows and folds over 0.2 s: once it has, the bar is sized again on the tabs' settled width
    this.track.addEventListener('transitionend', (e) => {
      if (e.propertyName !== 'width') return
      this.layout()
      this.measure()
      revealPressed(this.track)
    })

    el.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button')
      if (!b) return
      const rig = this.host.rig
      if (b.classList.contains('is-off-shot')) { rig.returnToShot(); return }
      if (b.dataset.view) rig.goToView(b.dataset.view as ViewId)
      else if (b.dataset.saved) this.host.saved()?.go(b.dataset.saved)
    })
    addEventListener('keydown', (e) => {
      if (!e.altKey || e.metaKey || e.ctrlKey || e.defaultPrevented) return
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return
      if (this.host.blocked() || document.documentElement.dataset.view === '2d') return
      const m = /^Digit([1-9])$/.exec(e.code)
      if (!m) return
      const v = VIEWS[+m[1] - 1]
      if (!v) return
      e.preventDefault()
      this.host.rig.goToView(v.id)
    })

    const relayout = (): void => { this.placedAt = ''; this.layout() }
    addEventListener('resize', relayout)
    addEventListener('twlt:settled', relayout)
    addEventListener('twlt:wordmark', () => requestAnimationFrame(relayout))
    document.fonts?.ready.then(relayout)
    const ro = new ResizeObserver(relayout)
    for (const s of ['.brand-title', '.chrome-top']) { const n = document.querySelector(s); if (n) ro.observe(n) }
  }

  /** which tab is the shot: the view or saved view the camera is on, or the one a hand moved it off */
  private current(): string {
    const rig = this.host.rig
    if (rig.view) return `v:${rig.view}`
    if (rig.saved) return `s:${rig.saved}`
    const s = rig.shot
    if (rig.offShot && s?.id) return `${s.kind === 'view' ? 'v' : 's'}:${s.id}`
    return ''
  }

  /** per frame from main.ts: rewrites the DOM only when something it shows changed */
  update(): void {
    const rig = this.host.rig
    const saved = this.host.saved()
    if (saved && saved.version !== this.savedVersion) { this.savedVersion = saved.version; this.build(); this.key = '' }
    const cur = this.current()
    const off = rig.offShot
    const note = rig.mode === 'walk' ? 'walking' : rig.mode === 'fly' ? 'flying' : rig.mode === 'director' ? 'director' : off ? 'free look' : ''
    const key = `${cur}|${off}|${note}`
    if (key !== this.key) {
      this.key = key
      for (const b of this.track.querySelectorAll<HTMLButtonElement>('button')) {
        const id = b.dataset.view ? `v:${b.dataset.view}` : `s:${b.dataset.saved}`
        const on = id === cur
        const back = on && off
        b.setAttribute('aria-pressed', String(on))
        b.classList.toggle('is-off-shot', back)
        b.title = back ? `Back to the ${b.dataset.name} shot (R)` : b.dataset.tip!
      }
      this.note.textContent = note
      this.el.classList.toggle('has-note', !!note)
      if (cur !== this.active) { this.active = cur; revealPressed(this.track) }
      this.measure()
      this.layout()
    }
    // the right inset changes as the Camera panel opens and closes
    if (this.placedAt !== this.layoutKey()) this.layout()
  }

  /** where the bar stands now, for QA: its rect, whether it has a row of its own, the pressed tab */
  state(): { mode: string; rect: number[]; active: string; offShot: boolean; note: string; tabs: number } {
    const r = this.el.getBoundingClientRect()
    return { mode: this.el.dataset.place ?? '', rect: [r.x, r.y, r.width, r.height].map(Math.round), active: this.current(), offShot: this.host.rig.offShot, note: this.note.textContent ?? '', tabs: this.track.children.length }
  }

  private build(): void {
    const tab = (attrs: string, name: string, tip: string): string =>
      `<button type="button" class="sb-tab" ${attrs} data-name="${esc(name)}" data-tip="${esc(tip)}" title="${esc(tip)}" aria-pressed="false">` +
      `<span class="sb-label">${esc(name)}</span><span class="sb-back" aria-hidden="true">${BACK}</span></button>`
    let h = VIEWS.map((v, i) => tab(`data-view="${v.id}"`, SHORT[v.id], `${v.label} — ${v.hint} (⌥${i + 1})`)).join('')
    const list = this.host.saved()?.list ?? []
    if (list.length) h += '<i class="sb-rule" aria-hidden="true"></i>' + list.map((v) => tab(`data-saved="${esc(v.id)}"`, v.name, `${v.name} — your view`)).join('')
    this.track.innerHTML = h
  }

  private layoutKey(): string { return `${innerWidth}x${innerHeight}:${Math.round(this.host.rightInset())}` }

  /**
   * centred on the page when the gap between the wordmark and the right chrome holds it, else clamped into
   * that gap; a gap narrower than the bar's useful minimum drops it to a row of its own
   */
  private layout(): void {
    this.placedAt = this.layoutKey()
    const root = document.documentElement
    const brand = document.querySelector('.brand-title')?.getBoundingClientRect()
    const chrome = document.querySelector('.chrome-top')?.getBoundingClientRect()
    if (!brand || !chrome) return
    const s = this.el.style
    const W = innerWidth
    const inset = this.host.rightInset()
    // a ↺ mid-transition is counted at the width it is heading to, so the bar never sizes on a passing frame
    let grow = 0
    for (const g of this.track.querySelectorAll<HTMLElement>('.sb-back')) grow += (g.parentElement!.classList.contains('is-off-shot') ? BACK_W : 0) - g.getBoundingClientRect().width
    const natural = this.track.scrollWidth + Math.max(0, grow) + (this.el.classList.contains('has-note') ? this.note.scrollWidth + 6 : 0) + 8
    const lo = brand.right + GAP
    const hi = Math.min(chrome.width > 0 ? chrome.left : W, W - inset) - GAP
    const room = hi - lo
    const phone = W <= 720
    if (!phone && room >= Math.min(natural, 300)) {
      const w = Math.min(natural, room)
      const left = Math.min(Math.max(W / 2 - w / 2, lo), hi - w)
      this.el.dataset.place = 'inline'
      s.left = `${Math.round(left)}px`
      s.top = `${Math.round(chrome.height > 0 ? chrome.top + chrome.height / 2 : 46)}px`
      s.maxWidth = `${Math.round(w)}px`
      root.style.setProperty('--twlt-shotbar-push', '0px')
      root.style.setProperty('--twlt-shotbar-bottom', `${Math.round(Math.max(chrome.bottom, 0))}px`)
      return
    }
    // a row of its own beneath the wordmark and the chrome; on a desktop window it stops short of the looks
    const top = Math.max(brand.bottom, chrome.bottom) + (phone ? 8 : 12)
    const edge = phone ? 10 : 20
    let right = W - edge - inset
    const picker = document.querySelector('.look-picker')?.getBoundingClientRect()
    if (!phone && picker && picker.width > 0 && picker.top < top + 40) right = Math.min(right, picker.left - 12)
    const w = Math.min(natural, right - edge)
    this.el.dataset.place = 'row'
    s.left = `${Math.round(phone ? edge + (right - edge - w) / 2 : edge)}px`
    s.top = `${Math.round(top + 15)}px`
    s.maxWidth = `${Math.round(w)}px`
    const bottom = top + 30
    root.style.setProperty('--twlt-shotbar-push', `${Math.max(0, Math.round(bottom + 10 - (phone ? 116 : 128)))}px`)
    root.style.setProperty('--twlt-shotbar-bottom', `${Math.round(bottom)}px`)
  }
}
