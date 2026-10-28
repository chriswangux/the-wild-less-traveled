// Text that is burned in rather than faded in: an ember front travels through each word at a
// steady pen speed, leaving a short glowing stretch that cools to ink behind it. Word spans carry
// --x (0..1); CSS masks do the drawing, JS only advances time. Reversible via reset().
import { clamp, ease } from './ease'

export interface TextBurn {
  play(durMs: number, delayMs?: number): void
  reset(): void
  finish(): void
  /** Scrub directly (0..1), for timelines that own the clock. */
  seek(v: number): void
  readonly done: boolean
}

export function splitBurn(el: HTMLElement): TextBurn {
  const text = el.textContent || ''
  el.setAttribute('aria-label', text)
  el.textContent = ''
  const words = text.split(/(\s+)/)
  const spans: { s: HTMLSpanElement; a: number; b: number }[] = []
  const total = text.replace(/\s+/g, '').length || 1
  let acc = 0
  for (const w of words) {
    if (!w) continue
    if (/^\s+$/.test(w)) {
      el.appendChild(document.createTextNode(' '))
      continue
    }
    const s = document.createElement('span')
    s.className = 'bw'
    s.setAttribute('aria-hidden', 'true')
    s.dataset.t = w
    s.textContent = w
    el.appendChild(s)
    spans.push({ s, a: acc / total, b: (acc + w.length) / total })
    acc += w.length
  }
  let raf = 0
  let t = 0
  const pen = ease('linear')
  const set = (v: number) => {
    t = v
    for (const { s, a, b } of spans) s.style.setProperty('--x', clamp((pen(v) - a) / (b - a)).toFixed(4))
    el.classList.toggle('is-burnt', v >= 1)
  }
  set(0)
  return {
    play(durMs, delayMs = 0) {
      cancelAnimationFrame(raf)
      if (durMs <= 0) return set(1)
      const from = t
      const start = performance.now() + delayMs
      const span = durMs * (1 - from)
      const step = (now: number) => {
        const k = clamp((now - start) / Math.max(1, span))
        set(from + (1 - from) * k)
        if (k < 1) raf = requestAnimationFrame(step)
      }
      raf = requestAnimationFrame(step)
    },
    reset() {
      cancelAnimationFrame(raf)
      set(0)
    },
    finish() {
      cancelAnimationFrame(raf)
      set(1)
    },
    seek(v: number) {
      cancelAnimationFrame(raf)
      set(clamp(v))
    },
    get done() {
      return t >= 1
    },
  }
}
