// The hang. Each piece is a mounted photograph on the wall, sized from its manifest (no layout
// shift), arriving from a blurred placeholder and burning in when it is first seen. The burn is
// permanent — like the craft, it never un-burns. Layout changes (staggered ↔ salon grid) FLIP.
import { WORKS, pad2, srcset, type Work } from './data'
import { burnIn } from './burn'
import { dur, params, onParam } from './config'
import { cssEase } from './ease'

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;')

export function pieceHTML(w: Work, i: number) {
  const { image } = w
  const portrait = image.h > image.w
  const label = `${w.title} — ${w.medium}, ${w.dimensions}`
  return `
  <li class="piece ${portrait ? 'is-portrait' : 'is-landscape'}" data-piece="${w.slug}" data-side="${i % 2 ? 'r' : 'l'}" style="--ar:${image.w}/${image.h};--arn:${(image.w / image.h).toFixed(4)}">
    <a class="piece__frame" href="#${w.slug}" data-art aria-label="View ${esc(label)}">
      <span class="piece__pool" aria-hidden="true"></span>
      <span class="piece__mount">
        <span class="piece__lamp" aria-hidden="true"><i></i></span>
        <span class="piece__photo">
          <span class="piece__lqip" style="background-image:url(${image.lqip})" aria-hidden="true"></span>
          <img src="${image.sizes[0].url}" srcset="${srcset(image)}" sizes="${portrait ? '(max-width: 700px) 86vw, 40vw' : '(max-width: 700px) 92vw, 62vw'}"
            width="${image.w}" height="${image.h}" alt="${esc(w.title)}, pyrography on ${esc(w.medium.toLowerCase())}" loading="lazy" decoding="async" />
        </span>
      </span>
    </a>
    <div class="piece__placard rv" style="--i:1">
      <span class="piece__no">${pad2(i + 1)}</span>
      <h3 class="piece__title">${esc(w.title)}</h3>
      <span class="piece__rule" aria-hidden="true"></span>
      <p class="piece__meta"><span>${esc(w.medium)}</span><span class="piece__dot" aria-hidden="true"></span><span>${esc(w.dimensions)}</span></p>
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
}

export function initGallery(root: HTMLElement): Gallery {
  const hang = root.querySelector<HTMLOListElement>('.hang')!
  const pieces = Array.from(hang.querySelectorAll<HTMLLIElement>('.piece'))
  const burnt = new Set<string>()
  const burning = new Map<string, { cancel(): void }>()

  const finish = (li: HTMLLIElement) => {
    li.classList.add('is-burnt')
    burnt.add(li.dataset.piece!)
  }

  const ready = (img: HTMLImageElement) =>
    img.complete && img.naturalWidth ? img.decode().catch(() => {}) : new Promise<void>((r) => {
      img.addEventListener('load', () => img.decode().catch(() => {}).then(r), { once: true })
      img.addEventListener('error', () => r(), { once: true })
    })

  async function burn(li: HTMLLIElement) {
    const slug = li.dataset.piece!
    if (burnt.has(slug) || burning.has(slug)) return
    const img = li.querySelector('img')!
    img.loading = 'eager'
    li.classList.add('is-waiting')
    burning.set(slug, { cancel() {} })
    await ready(img)
    li.classList.remove('is-waiting')
    const d = dur(params().burnDur)
    if (d <= 0 || !img.naturalWidth) {
      finish(li)
      burning.delete(slug)
      return
    }
    const photo = li.querySelector<HTMLElement>('.piece__photo')!
    li.classList.add('is-burning')
    const idx = WORKS.findIndex((w) => w.slug === slug)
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

  // start fetching the next piece before it arrives
  const pre = new IntersectionObserver(
    (entries) => entries.forEach((e) => e.isIntersecting && ((e.target.querySelector('img') as HTMLImageElement).loading = 'eager')),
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

  return {
    setLayout(l) {
      setLayout(l)
      if (params().layout !== l) window.DesignController?.set('layout', l)
    },
    layout: () => current,
    frameOf: (slug) => hang.querySelector<HTMLElement>(`[data-piece="${slug}"] .piece__photo`),
    burnAll() {
      burning.forEach((b) => b.cancel())
      pieces.forEach((li) => {
        li.querySelector('canvas.burn')?.remove()
        li.classList.remove('is-burning', 'is-waiting')
        finish(li)
      })
      burning.clear()
    },
  }
}
