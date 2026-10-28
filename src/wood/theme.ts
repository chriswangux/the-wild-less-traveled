// Light / Dark / System, shared with the landing under `twlt-theme`. Light is the /wood/ default.
// The pre-paint script in wood/index.html applies the same rule before first paint.
export type ThemeMode = 'light' | 'dark' | 'system'
export const THEME_KEY = 'twlt-theme'

const mq = matchMedia('(prefers-color-scheme: dark)')
const listeners = new Set<(resolved: 'light' | 'dark', mode: ThemeMode) => void>()

export function themeMode(): ThemeMode {
  try {
    const v = localStorage.getItem(THEME_KEY)
    if (v === 'light' || v === 'dark' || v === 'system') return v
  } catch {}
  return 'light'
}
export const resolveTheme = (m: ThemeMode = themeMode()): 'light' | 'dark' =>
  m === 'system' ? (mq.matches ? 'dark' : 'light') : m

function apply(mode: ThemeMode) {
  const resolved = resolveTheme(mode)
  const root = document.documentElement
  root.setAttribute('data-mode', resolved)
  root.dataset.themeMode = mode
  document.querySelectorAll<HTMLButtonElement>('[data-theme-set]').forEach((b) => {
    const on = b.dataset.themeSet === mode
    b.setAttribute('aria-pressed', String(on))
  })
  const meta = document.querySelector('meta[name="theme-color"]')
  meta?.setAttribute('content', resolved === 'dark' ? '#15110E' : '#F3EDE3')
  listeners.forEach((fn) => fn(resolved, mode))
}

export function setTheme(mode: ThemeMode) {
  if (mode !== 'light' && mode !== 'dark' && mode !== 'system') throw new Error(`unknown theme "${mode}" — valid: light, dark, system`)
  try {
    localStorage.setItem(THEME_KEY, mode)
  } catch {}
  // colour changes ride one shared transition, switched on only for the swap
  const root = document.documentElement
  root.classList.add('is-theming')
  apply(mode)
  window.setTimeout(() => root.classList.remove('is-theming'), 700)
}

export function initTheme() {
  apply(themeMode())
  mq.addEventListener('change', () => themeMode() === 'system' && setTheme('system'))
  window.addEventListener('storage', (e) => e.key === THEME_KEY && apply(themeMode()))
  document.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-theme-set]')
    if (b) setTheme(b.dataset.themeSet as ThemeMode)
  })
}
export const onTheme = (fn: (resolved: 'light' | 'dark', mode: ThemeMode) => void) => {
  listeners.add(fn)
  return () => listeners.delete(fn)
}
