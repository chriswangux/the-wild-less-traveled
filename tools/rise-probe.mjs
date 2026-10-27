// Dev-only probe of the boot rise: camera, uniforms and a centre-pixel read before the first world lands.
import { launch, BASE } from './lib.mjs'
const b = await launch({ lifetimeMs: 3 * 60 * 1000 })
try {
  const ctx = await b.browser.newContext({ viewport: { width: 1440, height: 900 } })
  const page = await ctx.newPage()
  page.on('console', (m) => console.log('console', m.type(), m.text().slice(0, 200)))
  await page.goto(BASE + '?look=naturalist&cam=director', { waitUntil: 'commit' })
  for (let i = 0; i < 8; i++) {
    await page.waitForTimeout(400)
    const s = await page.evaluate(async () => {
      const e = window.__engine
      if (!e) return 'no engine'
      const { G } = await import('/src/render/globals.ts')
      const c = e.cam.camera
      const gl = e.renderer.getContext()
      const px = new Float32Array(4)
      return { world: !!e.world, rise: G.uRise.value, pos: c.position.toArray().map((v) => Math.round(v)), near: c.near, far: c.far, fov: c.fov,
        sun: e.sun.toArray().map((v) => v.toFixed(2)), out: [e.outW, e.outH], in: [e.inW, e.inH], shader: e.shader.active?.(), pend: !!e.pendingSwap, diss: !!e.dissolve, prevFinal: !!e.prevFinal }
    }).catch((err) => String(err))
    const png = await page.screenshot({ type: 'png', clip: { x: 700, y: 200, width: 1, height: 1 } })
    console.log(i, JSON.stringify(s), 'pngbytes', png.length)
  }
} finally { await b.close() }
