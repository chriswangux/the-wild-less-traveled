import { DayNightCycle } from '../scene/DayNightCycle'
import { replayEntrance } from '../brand/choreo'
import { mountVersionMenu } from './VersionMenu'
import { applyFavicon, CLASSIC, markById, mountWordmark, resolveWordmark, WORDMARK_KEY, wordmarkIds, type Mounted } from '../brand'

export class Overlay {
  private container: HTMLElement
  private titleEl: HTMLElement
  private mark!: Mounted
  /** the wordmark's ink: 'dark' on the paper looks (sumi, pyrograph), 'light' over the valley */
  private tone: 'light' | 'dark' = 'light'
  private scrubberFill: HTMLElement
  private scrubberThumb: HTMLElement
  private timeLabel: HTMLElement
  private isDragging = false
  private onTimeOverride: (t: number | null) => void

  constructor(onTimeOverride: (t: number | null) => void) {
    this.onTimeOverride = onTimeOverride
    this.container = document.getElementById('overlay')!

    this.container.innerHTML = `
      <div class="brand-title">The Wild Less Traveled</div>

      <div class="chrome-top" id="chrome-top">
        <div id="version-menu"></div>
        <div class="view-toggle" id="view-toggle">
          <button class="view-toggle__btn view-toggle__btn--active" data-view="3d">3D</button>
          <button class="view-toggle__btn" data-view="2d">2D</button>
        </div>
      </div>

      <div class="time-scrubber" id="time-scrubber">
        <div class="time-scrubber__track">
          <div class="time-scrubber__fill" id="scrubber-fill"></div>
          <div class="time-scrubber__thumb" id="scrubber-thumb"></div>
        </div>
      </div>
      <div class="time-label" id="time-label"><span id="time-phase">dawn</span> <span id="time-clock" class="time-clock">12:00</span></div>

      <footer class="site-footer">
        <p class="site-footer__title">The Wild Less Traveled</p>
        <p class="site-footer__credit">Directed by Chris Wang<br>Made by Claude Code</p>
      </footer>
    `

    mountVersionMenu(this.container.querySelector<HTMLElement>('#version-menu')!, 'v2', './')

    // View toggle
    const viewToggle = this.container.querySelector('#view-toggle')!
    viewToggle.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement).closest('[data-view]') as HTMLElement | null
      if (!btn) return
      const view = btn.dataset.view as '2d' | '3d'
      ;(window as any).__setActiveView?.(view)
    })

    this.titleEl = this.container.querySelector('.brand-title')!
    // the drawn wordmark (src/brand/); its reveal plays while the boot holds it centred over the haze
    this.mountMark(resolveWordmark(), 350)
    this.scrubberFill = document.getElementById('scrubber-fill')!
    this.scrubberThumb = document.getElementById('scrubber-thumb')!
    this.timeLabel = document.getElementById('time-label')!

    this.setupScrubber()
  }

  private setupScrubber() {
    const scrubber = document.getElementById('time-scrubber')!

    const getTimeFromEvent = (e: MouseEvent | TouchEvent): number => {
      const rect = scrubber.getBoundingClientRect()
      const clientX = 'touches' in e ? e.touches[0].clientX : e.clientX
      return Math.max(0, Math.min(1, (clientX - rect.left) / rect.width))
    }

    scrubber.addEventListener('mousedown', (e) => {
      this.isDragging = true
      this.onTimeOverride(getTimeFromEvent(e))
      this.timeLabel.classList.add('visible')
    })

    window.addEventListener('mousemove', (e) => {
      if (!this.isDragging) return
      this.onTimeOverride(getTimeFromEvent(e))
    })

    window.addEventListener('mouseup', () => {
      if (!this.isDragging) return
      this.isDragging = false
      this.onTimeOverride(null) // Resume auto
      this.timeLabel.classList.remove('visible')
    })

    // Touch support
    scrubber.addEventListener('touchstart', (e) => {
      this.isDragging = true
      this.onTimeOverride(getTimeFromEvent(e))
      this.timeLabel.classList.add('visible')
    }, { passive: true })

    window.addEventListener('touchmove', (e) => {
      if (!this.isDragging) return
      const rect = scrubber.getBoundingClientRect()
      const t = Math.max(0, Math.min(1, (e.touches[0].clientX - rect.left) / rect.width))
      this.onTimeOverride(t)
    }, { passive: true })

    window.addEventListener('touchend', () => {
      if (!this.isDragging) return
      this.isDragging = false
      this.onTimeOverride(null)
      this.timeLabel.classList.remove('visible')
    })
  }

  private mountMark(id: string, delay: number): void {
    this.mark?.destroy()
    this.mark = mountWordmark(this.titleEl, id, { delay })
    this.titleEl.dataset.tone = this.tone
    applyFavicon(this.mark.id)
    dispatchEvent(new CustomEvent('twlt:wordmark', { detail: this.mark.id }))
  }

  wordmark(): string { return this.mark.id }

  /** switch the wordmark live (remembered in localStorage); 'classic' is the old Playfair line */
  setWordmark(id: string): string {
    if (id !== CLASSIC && !markById(id)) throw new Error(`unknown wordmark "${id}" — valid: ${wordmarkIds().join(', ')}`)
    try { localStorage.setItem(WORDMARK_KEY, id) } catch { /* storage blocked */ }
    this.mountMark(id, 120)
    return this.mark.id
  }

  replayWordmark(): void { this.mark.replay(120) }

  /** the whole arrival again: centred, revealed, then the glide home (choreo.ts) */
  replayEntrance(): Promise<void> { return replayEntrance(this.titleEl, (d) => this.mark.replay(d), this.mark.introMs || 600) }

  /** the look decides the ink: paper stocks keep their light ground day and night, so they take dark ink */
  setLook(look: { stock?: string }): void {
    const tone = look.stock === 'paper' ? 'dark' : 'light'
    if (tone === this.tone) return
    this.tone = tone
    this.titleEl.dataset.tone = tone
  }

  /** a control for the top chrome row, placed just left of the 2D/3D switch */
  addTopControl(el: HTMLElement): void {
    const view = this.container.querySelector('#view-toggle')!
    view.parentElement!.insertBefore(el, view)
  }

  update(cycle: DayNightCycle) {
    const t = cycle.timeOfDay

    // Update scrubber position
    const pct = `${t * 100}%`
    this.scrubberFill.style.width = pct
    this.scrubberThumb.style.left = pct

    // Update time label + clock
    const phaseEl = this.timeLabel.querySelector('#time-phase')
    const clockEl = this.timeLabel.querySelector('#time-clock')
    if (phaseEl) phaseEl.textContent = cycle.getPhaseLabel()
    if (clockEl) {
      const totalMinutes = Math.floor(t * 24 * 60)
      const hours = Math.floor(totalMinutes / 60) % 24
      const minutes = totalMinutes % 60
      clockEl.textContent = `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`
    }
  }
}
