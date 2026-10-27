/** Site version menu: one icon in the top chrome row that opens a small menu of site versions.
 *  Ported from chriswang.design (js/core/version-menu.js) into TWLT's idiom; no cross-project import.
 *  Used by v2 (src/ui/Overlay.ts) and by the v1 archive page (v1/version-menu.ts). */
import './version-menu.css'

export type SiteVersion = 'v1' | 'v2'

const VERSIONS: { id: SiteVersion; model: string; note: string; path: string }[] = [
  { id: 'v2', model: 'Opus 5.5', note: 'Current · autumn 2026', path: '' },
  { id: 'v1', model: 'Opus 4.6', note: 'Archive · spring 2026', path: 'v1/' },
]

// Two fanned cards (the versions) and an accent spark. Hover fans the cards; opening spins the spark.
const ICON = `<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round">
  <rect class="vm-back" x="4" y="6.5" width="11" height="13" rx="2.6" opacity="0.55"/>
  <rect class="vm-front" x="8" y="4.5" width="11" height="13" rx="2.6" fill="var(--vm-card)"/>
  <path class="vm-spark" d="M18.5 1.8 L19.4 4.1 L21.7 5 L19.4 5.9 L18.5 8.2 L17.6 5.9 L15.3 5 L17.6 4.1 Z" fill="currentColor" stroke="none"/>
  <path class="vm-lines" d="M11 9.5h5M11 12.5h3.5" stroke-linecap="round" opacity="0.7"/>
</svg>`
const CHECK = `<svg class="vm-check" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M3.5 8.5l3 3 6-7" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>`

/** `root` is the URL of the current site relative to the page: './' on v2, '../' on v1. */
export function mountVersionMenu(host: HTMLElement, current: SiteVersion, root: string): HTMLElement {
  const menuId = `version-menu-list-${current}`
  host.classList.add('version-menu')
  host.innerHTML = `
    <button class="vm-button" type="button" aria-haspopup="menu" aria-expanded="false" aria-controls="${menuId}"
      aria-label="Site version: ${current}" title="Site versions">${ICON}</button>
    <div class="vm-menu" id="${menuId}" role="menu" aria-label="Site versions">
      <p class="vm-head">Site versions</p>
      ${VERSIONS.map((v) => `
        <a role="menuitemradio" aria-checked="${v.id === current}" href="${v.id === current ? '#' : (root + v.path) || './'}"
          ${v.id === current ? 'aria-current="page"' : ''} tabindex="-1">
          <b>${v.id}</b><span class="vm-model">${v.model}<small>${v.note}</small></span>${CHECK}
        </a>`).join('')}
    </div>`
  const button = host.querySelector<HTMLButtonElement>('.vm-button')!
  const items = [...host.querySelectorAll<HTMLAnchorElement>('[role="menuitemradio"]')]
  const isOpen = (): boolean => host.classList.contains('is-open')

  const open = (focus: number | 'current' = 0): void => {
    host.classList.add('is-open')
    button.setAttribute('aria-expanded', 'true')
    const i = focus === 'current' ? Math.max(0, items.findIndex((a) => a.getAttribute('aria-checked') === 'true')) : focus
    requestAnimationFrame(() => items[i]?.focus())
  }
  const close = (refocus: boolean): void => {
    if (!isOpen()) return
    host.classList.remove('is-open')
    button.setAttribute('aria-expanded', 'false')
    if (refocus) button.focus()
  }

  button.addEventListener('click', () => (isOpen() ? close(false) : open('current')))
  button.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); open(e.key === 'ArrowUp' ? items.length - 1 : 0) }
  })
  host.addEventListener('keydown', (e) => {
    if (!isOpen()) return
    const i = items.indexOf(document.activeElement as HTMLAnchorElement)
    if (e.key === 'Escape') { e.preventDefault(); close(true) }
    else if (e.key === 'ArrowDown') { e.preventDefault(); items[(i + 1) % items.length].focus() }
    else if (e.key === 'ArrowUp') { e.preventDefault(); items[(i - 1 + items.length) % items.length].focus() }
    else if (e.key === 'Home') { e.preventDefault(); items[0].focus() }
    else if (e.key === 'End') { e.preventDefault(); items[items.length - 1].focus() }
    else if (e.key === 'Tab') close(false)
    // page shortcuts (digits, [ ], letters, Space, Esc-to-home) never see a key pressed inside the menu
    if (e.key !== 'Tab') e.stopPropagation()
  })
  items.forEach((a) => a.addEventListener('click', (e) => {
    if (a.getAttribute('aria-checked') === 'true') { e.preventDefault(); close(true) }
  }))
  document.addEventListener('pointerdown', (e) => { if (!host.contains(e.target as Node)) close(false) })
  return host
}
