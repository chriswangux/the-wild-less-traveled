/**
 * A sideways tab track's soft edges (ported from Axe & Kiln's ui/scrollFade.ts). Each fade is as deep as
 * what is left to scroll that way, capped at FADE, so it grows and melts with the scroll rather than
 * switching at the ends. `--fs` / `--fe` are written straight onto the element (the CSS mask reads them).
 * `reveal()` brings the pressed tab clear of both fades, moving the track as little as it can.
 */

/** the deepest either edge fades, px */
const FADE = 20

const glide = (): ScrollBehavior => (matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth')

export function revealPressed(track: HTMLElement, behavior: ScrollBehavior = glide()): void {
  const on = track.querySelector<HTMLElement>('[aria-pressed="true"]')
  if (!on || track.scrollWidth <= track.clientWidth) return
  const t = track.getBoundingClientRect(), b = on.getBoundingClientRect()
  const before = b.left - FADE - t.left, after = b.right + FADE - t.right
  const by = before < 0 ? before : after > 0 ? Math.min(after, before) : 0
  if (by) track.scrollBy({ left: by, behavior })
}

/** wires the fades onto `track`; returns `measure` (call it after the tabs change) */
export function scrollFade(track: HTMLElement): () => void {
  const measure = (): void => {
    const left = track.scrollLeft, rest = track.scrollWidth - track.clientWidth - left
    track.style.setProperty('--fs', `${Math.min(FADE, Math.max(0, left))}px`)
    track.style.setProperty('--fe', `${Math.min(FADE, Math.max(0, rest))}px`)
  }
  track.addEventListener('scroll', measure, { passive: true })
  new ResizeObserver(measure).observe(track)
  // a wheel over the track scrolls it sideways (a mouse has no horizontal wheel)
  track.addEventListener('wheel', (e) => {
    if (track.scrollWidth <= track.clientWidth || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return
    e.preventDefault()
    track.scrollLeft += e.deltaY
  }, { passive: false })
  measure()
  return measure
}
