/** The v1 archive's half of the site-version menu. The archived landing (src/, copied verbatim from
 *  _iterations/2026-10-26-legacy-landing/ plus the scene2d/ and utils/ it imported) is untouched;
 *  this file only parks the shared menu beside v1's own 3D/2D toggle, 8px to its left, same height. */
import { mountVersionMenu } from '../src/ui/VersionMenu'

const host = document.getElementById('version-menu')!
host.classList.add('version-menu--v1')
mountVersionMenu(host, 'v1', '../')

const place = (): void => {
  const toggle = document.querySelector<HTMLElement>('.view-toggle')
  if (!toggle) { requestAnimationFrame(place); return }
  // layout box, not getBoundingClientRect: v1's toggle fades in with a translateY that would skew the read
  if (toggle.offsetWidth === 0) { requestAnimationFrame(place); return }
  host.style.top = `${toggle.offsetTop}px`
  host.style.right = `${window.innerWidth - toggle.offsetLeft + 8}px`
  host.style.setProperty('--chrome-h', `${toggle.offsetHeight}px`)
}
place()
window.addEventListener('resize', place)
new ResizeObserver(place).observe(document.body)
