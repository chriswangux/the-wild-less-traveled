// The hang. Each piece is a mounted photograph on the wall, sized from its manifest (no layout
// shift), arriving from a blurred placeholder and burning in when it is first seen. The burn is
// permanent — like the craft, it never un-burns. Layout changes (staggered ↔ salon grid) FLIP.
import { WORKS, pad2, srcset, type Work } from './data'
import { burnIn } from './burn'
import { dur, params, onParam } from './config'
import { cssEase } from './ease'
import type { Slabs } from './slabs3d'

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;')

const clip = (w: Work) => `polygon(${w.panel.outline.map(([u, v]) => `${(u * 100).toFixed(2)}% ${(v * 100).toFixed(2)}%`).join(',')})`

// Two pictures of each piece share the mount: the studio photograph (the record, shown when the
// boards are off or WebGL is missing) and the board lifted out of it (html.has-slabs). Only the one
// on display is ever fetched — the other is display:none, and lazy images that are not rendered do
// not load. With 3D, the board's own <img> is a placeholder that hands over to the slab.
export function pieceHTML(w: Work, i: number) {
  const { image, panel } = w
  const portrait = image.h > image.w
  const label = `${w.title} — ${w.medium}, ${w.dimensions}`
  const alt = `${esc(w.title)}, pyrography on ${esc(w.medium.toLowerCase())}`
  const sizes = portrait ? '(max-width: 700px) 86vw, 40vw' : '(max-width: 700px) 92vw, 62vw'
  const half = { w: Math.round(panel.w / 2), h: Math.round(panel.h / 2) }
  return `
  <li class="piece ${portrait ? 'is-portrait' : 'is-landscape'}" data-piece="${w.slug}" data-side="${i % 2 ? 'r' : 'l'}" style="--ar:${image.w}/${image.h};--arn:${(image.w / image.h).toFixed(4)};--arb:${panel.w}/${panel.h};--arnb:${(panel.w / panel.h).toFixed(4)}">
    <a class="piece__frame" href="#${w.slug}" data-art aria-label="View ${esc(label)}">
      <span class="piece__pool" aria-hidden="true"></span>
      <span class="piece__mount">
        <span class="piece__lamp" aria-hidden="true"><i></i></span>
        <span class="piece__photo piece__studio">
          <span class="piece__lqip" style="background-image:url(${image.lqip})" aria-hidden="true"></span>
          <img src="${image.sizes[0].url}" srcset="${srcset(image)}" sizes="${sizes}"
            width="${image.w}" height="${image.h}" alt="${alt}" loading="lazy" decoding="async" />
        </span>
        <span class="piece__photo piece__board" style="clip-path:${clip(w)}">
          <span class="piece__lqip" style="background-image:url(${panel.lqip})" aria-hidden="true"></span>
          <img src="${panel.albedo[512]}" srcset="${panel.albedo[512]} ${half.w}w, ${panel.albedo[1024]} ${panel.w}w" sizes="${sizes}"
            width="${panel.w}" height="${panel.h}" alt="${alt}" loading="lazy" decoding="async" />
        </span>
      </span>
    </a>
    <div class="piece__placard rv" style="--i:1">
      <span class="piece__no">${pad2(i + 1)}</span>
      <h3 class="piece__title">${esc(w.title)}</h3>
      <span class="piece__rule" aria-hidden="true"></span>
      <p class="piece__meta"><span>${esc(w.medium)}</span><span class="piece__dot" aria-hidden="true"></span><span>${esc(w.dimensions)}</span></p>
      <a class="piece__view" href="#${w.slug}" aria-label="View ${esc(w.title)}">View piece<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 12h16m-6-6 6 6-6 6"/></svg></a>
    </div>
  </li>`
}

export function galleryHTML() {
  return `<ol class="hang" data-layout="${params().layout}">${WORKS.map(pieceHTML).join('')}</ol>`
}

export interface Gallery {
  setLayout(l: 'staggered' | 'grid'): void
  layout(): 'staggered' | 'grid'
  frameOf(slug: string): HTMLElement | null
  burnAll(): void
  /** hand the boards to the 3D renderer (or take them back with null) */
  attachSlabs(s: Slabs | null): void
  /** make sure a piece is shown burnt — on the wall and, if it can be, as a 3D board */
  reveal(slug: string): void
}

export function initGallery(root: HTMLElement, slabsComing?: Promise<Slabs | null>): Gallery {
  const html = document.documentElement
  const hang = root.querySelector<HTMLOListElement>('.hang')!
  const pieces = Array.from(hang.querySelectorAll<HTMLLIElement>('.piece'))
  const burnt = new Set<string>()
  const burning = new Map<string, { cancel(): void }>()
  let slabs: Slabs | null = null
  const boards = () => html.classList.contains('has-slabs')
  const photoOf = (li: Element) => li.querySelector<HTMLElement>(boards() ? '.piece__board' : '.piece__studio')!
  const imgOf = (li: Element) => photoOf(li).querySelector('img')!

  const finish = (li: HTMLLIElement) => {
    li.classList.add('is-burnt')
    burnt.add(li.dataset.piece!)
  }
  /** a burnt piece whose board is not yet in 3D: load it, then cross-fade the flat image away */
  async function upgrade(li: HTMLLIElement) {
    const slug = li.dataset.piece!
    if (!slabs || !boards() || li.classList.contains('is-3d')) return
    if (!(await slabs.prepare(slug)) || !boards()) return
    slabs.setBurnt(slug)
    li.classList.add('is-3d')
  }
  const waitSlabs = () =>
    slabs ? Promise.resolve(slabs) : slabsComing ? Promise.race([slabsComing, new Promise<null>((r) => setTimeout(() => r(null), 900))]) : Promise.resolve(null)

  const ready = (img: HTMLImageElement) =>
    img.complete && img.naturalWidth ? img.decode().catch(() => {}) : new Promise<void>((r) => {
      img.addEventListener('load', () => img.decode().catch(() => {}).then(r), { once: true })
      img.addEventListener('error', () => r(), { once: true })
    })

  async function burn(li: HTMLLIElement) {
    const slug = li.dataset.piece!
    if (burnt.has(slug) || burning.has(slug)) return
    const img = imgOf(li)
    img.loading = 'eager'
    li.classList.add('is-waiting')
    let cancelled = false
    burning.set(slug, { cancel: () => (cancelled = true) })
    const [, s] = await Promise.all([ready(img), boards() ? waitSlabs() : null])
    if (cancelled) return
    const idx = WORKS.findIndex((w) => w.slug === slug)
    const d = dur(params().burnDur)
    // the board in 3D: it arrives as bare wood and the pen burns the drawing into it
    if (s && boards() && (await s.prepare(slug)) && boards() && !cancelled) {
      li.classList.remove('is-waiting')
      li.classList.add('is-3d')
      if (d <= 0) s.setBurnt(slug)
      else {
        li.classList.add('is-burning')
        await s.burn(slug, d, params().burnDirection, 31 + idx * 7)
        li.classList.remove('is-burning')
      }
      if (!cancelled) finish(li)
      burning.delete(slug)
      return
    }
    li.classList.remove('is-waiting')
    if (d <= 0 || !img.naturalWidth) {
      finish(li)
      burning.delete(slug)
      upgrade(li)
      return
    }
    const photo = photoOf(li)
    li.classList.add('is-burning')
    const b = burnIn(photo, img, {
      dur: d,
      direction: params().burnDirection,
      seed: 31 + idx * 7,
      dark: document.documentElement.getAttribute('data-mode') === 'dark',
    })
    burning.set(slug, b)
    await b.promise
    // the canvas now shows exactly the image: swap without a seam, then drop the canvas
    finish(li)
    li.classList.remove('is-burning')
    requestAnimationFrame(() => b.canvas.remove())
    burning.delete(slug)
    upgrade(li)
  }

  // light the pool and the placard as a piece comes in; burn when it is properly in view
  const io = new IntersectionObserver(
    (entries) => {
      for (const e of entries) {
        const li = e.target as HTMLLIElement
        if (e.isIntersecting && e.intersectionRatio >= 0.22) {
          li.classList.add('is-lit')
          burn(li)
        } else if (!e.isIntersecting && e.boundingClientRect.top > 0) {
          li.classList.remove('is-lit')
        }
      }
    },
    { threshold: [0, 0.22] },
  )
  pieces.forEach((li) => io.observe(li))

  // start fetching the next piece before it arrives, and hang its bare board as soon as it loads,
  // so the next piece never peeks in as a flat blur; the pen burns into it when it is properly in view
  const near = new Set<HTMLLIElement>()
  function hangBare(li: HTMLLIElement) {
    const s = slabs
    if (!s || !boards()) return
    s.prepare(li.dataset.piece!).then((ok) => {
      if (ok && boards() && slabs === s && !li.classList.contains('is-burnt') && !burning.has(li.dataset.piece!)) li.classList.add('is-3d')
    })
  }
  const pre = new IntersectionObserver(
    (entries) =>
      entries.forEach((e) => {
        const li = e.target as HTMLLIElement
        if (!e.isIntersecting) return void near.delete(li)
        near.add(li)
        imgOf(li).loading = 'eager'
        hangBare(li)
      }),
    { rootMargin: '0px 0px 120% 0px' },
  )
  pieces.forEach((li) => pre.observe(li))

  let current = params().layout
  function setLayout(l: 'staggered' | 'grid') {
    if (l !== 'staggered' && l !== 'grid') throw new Error(`unknown layout "${l}" — valid: staggered, grid`)
    if (hang.dataset.layout === l) return
    current = l
    const frames = pieces.map((li) => li.querySelector<HTMLElement>('.piece__frame')!)
    const before = frames.map((f) => f.getBoundingClientRect())
    frames.forEach((f) => f.getAnimations().forEach((a) => a.cancel()))
    const anchor = hang.getBoundingClientRect().top
    hang.dataset.layout = l
    const shift = hang.getBoundingClientRect().top - anchor
    const d = dur(params().viewerDur * 1.1)
    if (d <= 0) return
    frames.forEach((f, i) => {
      const a = before[i]
      const b = f.getBoundingClientRect()
      if (!b.width || !a.width) return
      const dx = a.left - b.left, dy = a.top - shift - b.top
      if (Math.abs(dx) + Math.abs(dy) < 1 && Math.abs(a.width - b.width) < 1) return
      // only animate what is near the screen; distant pieces just arrive
      if (b.bottom < -innerHeight || b.top > innerHeight * 2) return
      f.animate(
        [
          { transformOrigin: '0 0', transform: `translate(${dx}px, ${dy}px) scale(${a.width / b.width}, ${a.height / b.height})` },
          { transformOrigin: '0 0', transform: 'none' },
        ],
        { duration: d, easing: cssEase('settle'), delay: i * Math.min(60, dur(params().revealStagger)) },
      )
    })
  }
  onParam((key, p) => key === 'layout' && setLayout(p.layout))

  // hover: the board tips toward the hand on its hanger (fine pointers; the spring lives in slabs3d)
  let lastX = 0, lastT = 0, vx = 0
  hang.addEventListener('pointermove', (e) => {
    if (e.pointerType !== 'mouse' || !slabs) return
    const now = performance.now()
    vx = lastT ? (e.clientX - lastX) / Math.max(8, now - lastT) : 0
    lastX = e.clientX
    lastT = now
    const li = (e.target as HTMLElement).closest<HTMLLIElement>('.piece')
    const board = li?.classList.contains('is-3d') && (e.target as HTMLElement).closest('.piece__frame') ? li.querySelector<HTMLElement>('.piece__board') : null
    if (!li || !board) return slabs.hover(null)
    const r = board.getBoundingClientRect()
    slabs.hover(li.dataset.piece!, ((e.clientX - r.left) / r.width) * 2 - 1, ((e.clientY - r.top) / r.height) * 2 - 1, vx)
  })
  hang.addEventListener('pointerleave', () => slabs?.hover(null))
  // keyboard focus lifts the board a touch, the same as a hand arriving at its middle
  hang.addEventListener('focusin', (e) => {
    const li = (e.target as HTMLElement).closest<HTMLLIElement>('.piece')
    if (li && slabs && (e.target as HTMLElement).matches(':focus-visible')) slabs.hover(li.dataset.piece!, 0, 0.6, 0)
  })
  hang.addEventListener('focusout', () => slabs?.hover(null))

  return {
    setLayout(l) {
      setLayout(l)
      if (params().layout !== l) window.DesignController?.set('layout', l)
    },
    layout: () => current,
    frameOf: (slug) => {
      const li = hang.querySelector(`[data-piece="${slug}"]`)
      return li ? photoOf(li) : null
    },
    burnAll() {
      burning.forEach((b) => b.cancel())
      pieces.forEach((li) => {
        li.querySelector('canvas.burn')?.remove()
        li.classList.remove('is-burning', 'is-waiting')
        if (li.classList.contains('is-3d')) slabs?.setBurnt(li.dataset.piece!)
        finish(li)
        upgrade(li)
      })
      burning.clear()
    },
    attachSlabs(s) {
      slabs = s
      if (!s) {
        pieces.forEach((li) => li.classList.remove('is-3d'))
        return
      }
      pieces.forEach((li) => burnt.has(li.dataset.piece!) && upgrade(li))
      near.forEach(hangBare)
    },
    reveal(slug) {
      const li = hang.querySelector<HTMLLIElement>(`[data-piece="${slug}"]`)
      if (!li) return
      if (!li.classList.contains('is-burnt')) {
        burning.get(slug)?.cancel()
        burning.delete(slug)
        li.querySelector('canvas.burn')?.remove()
        li.classList.remove('is-burning', 'is-waiting')
        li.classList.add('is-lit')
        if (li.classList.contains('is-3d')) slabs?.setBurnt(slug)
        finish(li)
      }
      upgrade(li)
    },
  }
}
