// The pen tip. A pyrography nib follows the pointer: brass shank, a hot glowing point, and a
// short scorch trail that cools from white-hot through ember to char as it ages, then lifts away.
// At rest a thread of smoke rises from the tip. Over a piece a quiet ring offers "View".
// Fine pointers only; touch and keyboard users keep the native behaviour. Reduced motion: tip only.
import { params } from './config'
import { onTick } from './loop'
import { clamp, follow, prefersReducedMotion } from './ease'

interface Pt { x: number; y: number; t: number }

export interface Pen {
  readonly active: boolean
  hide(v: boolean): void
}

export function initPen(): Pen {
  const fine = matchMedia('(hover: hover) and (pointer: fine)')
  const state = { active: false, hidden: false }
  if (!fine.matches) return { get active() { return false }, hide() {} }

  const root = document.documentElement
  const canvas = document.createElement('canvas')
  canvas.className = 'pen'
  canvas.setAttribute('aria-hidden', 'true')
  document.body.appendChild(canvas)
  const ctx = canvas.getContext('2d')!
  const label = document.createElement('div')
  label.className = 'pen__label'
  label.setAttribute('aria-hidden', 'true')
  label.textContent = 'View'
  document.body.appendChild(label)

  let W = 0, H = 0, dpr = 1
  const resize = () => {
    dpr = Math.min(devicePixelRatio || 1, 2)
    W = innerWidth
    H = innerHeight
    canvas.width = W * dpr
    canvas.height = H * dpr
  }
  addEventListener('resize', resize)
  resize()

  // the design panel (built lazily by the vendored controller) keeps the native cursor
  new MutationObserver(() => {
    for (const c of Array.from(document.body.children) as HTMLElement[])
      if (c.style?.zIndex === '99999') c.setAttribute('data-native-cursor', '')
  }).observe(document.body, { childList: true })

  let x = -100, y = -100, tx = -100, ty = -100
  let seen = false
  let lastMove = 0
  let press = 0
  let view = 0, viewT = 0
  let overArt = 0, overArtT = 0
  let native = false
  const trail: Pt[] = []
  const smoke: { x: number; y: number; age: number; life: number; vx: number; seed: number }[] = []
  let smokeAcc = 0

  // what the pen is over: a [data-cursor] names its own verb ("Detail", "Fit"); hung pieces say "View"
  let labelText = 'View'
  let lastHover = 0
  function hover(t: Element | null) {
    lastHover = performance.now()
    if (!t) return
    native = !!t.closest('[data-native-cursor], input, select, textarea')
    const named = t.closest<HTMLElement>('[data-cursor]')
    const verb = named ? named.dataset.cursor || '' : t.closest('[data-piece]') ? 'View' : ''
    viewT = verb ? 1 : 0
    if (verb && verb !== labelText) label.textContent = labelText = verb
    overArtT = t.closest('[data-art]') ? 1 : 0
  }

  const setActive = (on: boolean) => {
    state.active = on
    root.classList.toggle('has-pen', on)
  }

  addEventListener('pointermove', (e) => {
    if (e.pointerType !== 'mouse') return
    tx = e.clientX
    ty = e.clientY
    if (!seen) {
      x = tx
      y = ty
      seen = true
    }
    lastMove = performance.now()
    hover(e.target as Element)
    root.classList.remove('kbd')
    if (!state.active) setActive(true)
  }, { passive: true })
  addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse') press = 1
  })
  document.addEventListener('mouseleave', () => (seen = false))
  addEventListener('keydown', (e) => {
    if (e.key === 'Tab') root.classList.add('kbd')
  })

  const hot = (a: number) => `rgba(255,236,200,${a})`

  onTick((now, dt) => {
    const p = params()
    const reduced = prefersReducedMotion()
    const show = seen && !state.hidden && !native && !root.classList.contains('kbd')
    canvas.style.opacity = show ? '1' : '0'
    label.style.opacity = '0'
    root.classList.toggle('pen-native', native)
    if (!show) {
      trail.length = 0
      return
    }
    // the page can change under a still pen (a piece opens, a zoom lands): re-read what it is over
    if (now - lastHover > 140) hover(document.elementFromPoint(tx, ty))
    x = follow(x, tx, dt, reduced ? 0 : 18)
    y = follow(y, ty, dt, reduced ? 0 : 18)
    view = follow(view, viewT, dt, 70)
    overArt = follow(overArt, overArtT, dt, 60)
    press = follow(press, 0, dt, 80)
    const dark = root.getAttribute('data-mode') === 'dark'

    // trail: points stamped with time, culled by age
    const life = reduced ? 0 : p.trailLife
    const last = trail[trail.length - 1]
    if (!last || Math.hypot(last.x - x, last.y - y) > 1.5) trail.push({ x, y, t: now })
    while (trail.length && now - trail[0].t > life) trail.shift()

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, W, H)
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'

    // scorch trail, oldest first; fainter over the art so it never sits on the work
    const op = p.trailOpacity * (1 - overArt * 0.75)
    for (let i = 1; i < trail.length && life > 0; i++) {
      const a = trail[i - 1], b = trail[i]
      const age = clamp((now - b.t) / life)
      const heat = 1 - age
      // hot (pale gold) → ember → char, as the line cools
      const r = Math.round(heat > 0.6 ? 255 : 40 + (232 - 40) * (heat / 0.6))
      const g = Math.round(heat > 0.6 ? 170 + 60 * ((heat - 0.6) / 0.4) : 24 + (116 - 24) * (heat / 0.6))
      const bl = Math.round(heat > 0.6 ? 90 + 80 * ((heat - 0.6) / 0.4) : 12 + (42 - 12) * (heat / 0.6))
      ctx.strokeStyle = `rgba(${r},${g},${bl},${op * heat * (dark ? 1 : 0.85)})`
      ctx.lineWidth = 0.6 + heat * 1.8
      ctx.beginPath()
      ctx.moveTo(a.x, a.y)
      ctx.lineTo(b.x, b.y)
      ctx.stroke()
    }

    // resting smoke from the tip
    const idle = now - lastMove > 600
    if (!reduced && p.cursorSmoke === 'on' && idle && view < 0.5) {
      smokeAcc += dt
      if (smokeAcc > 140 && smoke.length < 14) {
        smokeAcc = 0
        smoke.push({ x, y: y - 2, age: 0, life: 2.2 + Math.random(), vx: (Math.random() - 0.5) * 4, seed: Math.random() * 6 })
      }
    }
    for (let i = smoke.length - 1; i >= 0; i--) {
      const s = smoke[i]
      s.age += dt / 1000
      if (s.age > s.life) {
        smoke.splice(i, 1)
        continue
      }
      const k = s.age / s.life
      const sx = s.x + s.vx * s.age + Math.sin(s.age * 2.2 + s.seed) * 6 * k
      const sy = s.y - s.age * 24
      const rr = 3 + k * 16
      const a = Math.sin(Math.PI * k) * (dark ? 0.1 : 0.07)
      const gr = ctx.createRadialGradient(sx, sy, 0, sx, sy, rr)
      const c = dark ? '214,204,190' : '92,78,66'
      gr.addColorStop(0, `rgba(${c},${a})`)
      gr.addColorStop(1, `rgba(${c},0)`)
      ctx.fillStyle = gr
      ctx.fillRect(sx - rr, sy - rr, rr * 2, rr * 2)
    }

    // the "View" ring around the tip, over pieces
    if (view > 0.01) {
      const R = 30 + 6 * (1 - view)
      ctx.strokeStyle = dark ? `rgba(237,227,212,${0.55 * view})` : `rgba(42,33,24,${0.5 * view})`
      ctx.lineWidth = 1
      ctx.beginPath()
      ctx.arc(x, y, R, 0, Math.PI * 2)
      ctx.stroke()
      label.style.opacity = String(view)
      label.style.transform = `translate3d(${x}px, ${y + R + 10}px, 0) translateX(-50%)`
    }

    // the nib: brass shank angled up-right, a dark collar, then the hot point
    const ang = -Math.PI / 4
    const len = 22
    const ex = x + Math.cos(ang) * len, ey = y + Math.sin(ang) * len
    ctx.strokeStyle = dark ? 'rgba(201,160,96,0.9)' : 'rgba(140,96,40,0.92)'
    ctx.lineWidth = 2.2
    ctx.beginPath()
    ctx.moveTo(x + Math.cos(ang) * 6, y + Math.sin(ang) * 6)
    ctx.lineTo(ex, ey)
    ctx.stroke()
    ctx.strokeStyle = dark ? 'rgba(70,52,38,0.95)' : 'rgba(60,44,30,0.9)'
    ctx.lineWidth = 3.4
    ctx.beginPath()
    ctx.moveTo(ex, ey)
    ctx.lineTo(ex + Math.cos(ang) * 8, ey + Math.sin(ang) * 8)
    ctx.stroke()
    ctx.strokeStyle = dark ? 'rgba(160,120,70,0.9)' : 'rgba(110,74,30,0.9)'
    ctx.lineWidth = 1.2
    ctx.beginPath()
    ctx.moveTo(x, y)
    ctx.lineTo(x + Math.cos(ang) * 6, y + Math.sin(ang) * 6)
    ctx.stroke()
    // glow
    const flick = reduced ? 1 : 0.9 + 0.1 * Math.sin(now / 90) * Math.sin(now / 37)
    const gR = (10 + press * 14) * flick
    const g = ctx.createRadialGradient(x, y, 0, x, y, gR)
    g.addColorStop(0, `rgba(255,170,90,${(dark ? 0.75 : 0.55) * flick})`)
    g.addColorStop(0.35, `rgba(232,116,42,${(dark ? 0.35 : 0.25) * flick})`)
    g.addColorStop(1, 'rgba(232,116,42,0)')
    ctx.fillStyle = g
    ctx.fillRect(x - gR, y - gR, gR * 2, gR * 2)
    ctx.fillStyle = hot(0.95)
    ctx.beginPath()
    ctx.arc(x, y, 1.6 + press, 0, Math.PI * 2)
    ctx.fill()
  })

  return {
    get active() {
      return state.active
    },
    hide(v: boolean) {
      state.hidden = v
    },
  }
}
