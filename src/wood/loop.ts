// One rAF for the whole page. Subscribers get (now, dt). The loop stops while the tab is hidden
// and resumes on return with dt clamped, so nothing jumps after a background stint.
type Tick = (now: number, dt: number) => void
const ticks = new Set<Tick>()
let raf = 0
let last = 0

function frame(now: number) {
  raf = requestAnimationFrame(frame)
  const dt = Math.min(64, last ? now - last : 16.7)
  last = now
  ticks.forEach((fn) => fn(now, dt))
}
function start() {
  if (raf || document.hidden) return
  last = 0
  raf = requestAnimationFrame(frame)
}
function stop() {
  cancelAnimationFrame(raf)
  raf = 0
}
document.addEventListener('visibilitychange', () => (document.hidden ? stop() : start()))

export function onTick(fn: Tick) {
  ticks.add(fn)
  start()
  return () => ticks.delete(fn)
}
export const loopRunning = () => raf !== 0
