import { DayNightCycle } from '../scene/DayNightCycle'

export class Overlay {
  private container: HTMLElement
  private titleEl: HTMLElement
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
      <div class="brand-subtitle">thewildlesstraveled.com</div>

      <div class="time-scrubber" id="time-scrubber">
        <div class="time-scrubber__track">
          <div class="time-scrubber__fill" id="scrubber-fill"></div>
          <div class="time-scrubber__thumb" id="scrubber-thumb"></div>
        </div>
      </div>
      <div class="time-label" id="time-label">dawn</div>

      <footer class="site-footer">
        <p class="site-footer__title">The Wild Less Traveled</p>
        <p class="site-footer__credit">Directed by Chris Wang<br>Made by Claude Code</p>
      </footer>
    `

    this.titleEl = this.container.querySelector('.brand-title')!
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

  update(cycle: DayNightCycle) {
    const t = cycle.timeOfDay

    // Update scrubber position
    const pct = `${t * 100}%`
    this.scrubberFill.style.width = pct
    this.scrubberThumb.style.left = pct

    // Update time label
    this.timeLabel.textContent = cycle.getPhaseLabel()

    // Title color shifts with time of day — warm gold during day, cool silver at night
    const sunY = cycle.sunDirection.y
    if (sunY > 0.1) {
      // Day — warm cream gold
      this.titleEl.style.color = '#e8dcc8'
    } else if (sunY > -0.1) {
      // Dawn/dusk — warm amber
      this.titleEl.style.color = '#d4a868'
    } else {
      // Night — cool silver
      this.titleEl.style.color = '#a8b0c0'
    }
  }
}
