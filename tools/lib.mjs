// Shared helpers for TWLT's headless tools (verify, posters, before-shots, close-ups).
// Chrome is ALWAYS launched through _OS/lib/headless-chrome (guaranteed teardown). Playwright is
// borrowed from the film workspace via createRequire, the way ChrisWangDesign/tools/shoot.mjs does.
// These tools are dev-only: nothing under src/ imports them, so the standalone deploy is unaffected.

import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import { execFileSync } from 'node:child_process'
import { writeFileSync, unlinkSync } from 'node:fs'

export const here = dirname(fileURLToPath(import.meta.url))
export const site = join(here, '..')
export const ws = join(site, '..')
export const BASE = process.env.BASE || 'http://localhost:5242/'

export async function launch({ lifetimeMs = 20 * 60 * 1000 } = {}) {
  const { launchHeadlessChrome } = await import(join(ws, '_OS/lib/headless-chrome/index.mjs'))
  const require = createRequire(join(ws, 'copilot-chief-of-staff/product-film/standalone-video-GPT6Astra/package.json'))
  const { chromium } = require('playwright')
  const chrome = await launchHeadlessChrome({
    args: ['--window-size=1440,900', '--use-angle=metal', '--enable-gpu-rasterization', '--ignore-gpu-blocklist', '--hide-scrollbars', '--enable-unsafe-swiftshader'],
    maxLifetimeMs: lifetimeMs,
  })
  const browser = await chromium.connectOverCDP(chrome.browserWsUrl)
  return {
    browser,
    async close() {
      await browser.close().catch(() => {})
      await chrome.close()
    },
  }
}

export function opt(name, fallback) {
  const args = process.argv.slice(2)
  const i = args.indexOf(`--${name}`)
  if (i < 0) return fallback
  const v = args[i + 1]
  return v === undefined || v.startsWith('--') ? true : v
}

/** PNG buffer → webp file via cwebp (homebrew). Falls back to writing the PNG. */
export function writeWebp(png, file, { width = 0, quality = 86 } = {}) {
  const tmp = file.replace(/\.webp$/, '.tmp.png')
  writeFileSync(tmp, png)
  try {
    const args = ['-quiet', '-q', String(quality), '-m', '6', '-sharp_yuv']
    if (width) args.push('-resize', String(width), '0')
    execFileSync('cwebp', [...args, tmp, '-o', file])
    unlinkSync(tmp)
    return file
  } catch {
    const png2 = file.replace(/\.webp$/, '.png')
    writeFileSync(png2, png)
    unlinkSync(tmp)
    return png2
  }
}

export function attachErrorLog(page, errors) {
  page.on('console', (m) => {
    if (m.type() !== 'error') return
    const t = m.text()
    if (t.startsWith('Failed to load resource')) return
    // Google Fonts is blocked in some sandboxes; not ours.
    if (/fonts\.(googleapis|gstatic)/.test(t)) return
    errors.push(t)
  })
  page.on('pageerror', (e) => errors.push(String(e)))
}
