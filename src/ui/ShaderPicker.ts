import './shader-menu.css'
import { SHADERS, SHADER_IDS, type ShaderGroup, type ShaderId, type ShaderMode } from '../render/Shader'
import { SHADER_PARAMS, PARAMS_EVENT, SHADER_EVENT, applyPreset, fromUrl, presetOf, resetParams, toUrl } from '../render/shaderParams'

const KEY = 'twlt-shader'
const MODE_KEY = 'twlt-shader-mode'

/** `?shader=` / `?shaderMode=` win for this load; otherwise the last choice; otherwise Original, 3D. */
export function initialShader(params: URLSearchParams): { shader: ShaderId; mode: ShaderMode } {
  const read = (q: string, k: string): string | null => {
    const v = params.get(q)
    if (v) return v
    try { return localStorage.getItem(k) } catch { return null }
  }
  const s = read('shader', KEY)
  const m = read('shaderMode', MODE_KEY)
  // a shared link's tuning (`sp=`) replaces the stored values for the styles it names
  fromUrl(params.get('sp'))
  return {
    shader: SHADER_IDS.includes(s as ShaderId) ? (s as ShaderId) : 'original',
    mode: m === '2d' ? '2d' : '3d',
  }
}

// a brush nib over a drawn horizon: "how the picture is drawn"
const GLYPH = `<svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round">
  <path d="M1.8 13.2l3.4-4.3 2.4 2.6 2-2.2 4.6 3.9"/><path class="sm-nib" d="M13.6 1.6l.9.9-4.4 4.4-1.7.8.8-1.7z" fill="currentColor" stroke-width="1"/></svg>`
const CHECK = `<svg class="vm-check" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M3.5 8.5l3 3 6-7" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>`
/** the menu's sections: the valley's own drawing languages first, the still-life set after them */
const GROUPS: Record<ShaderGroup, { label: string; note: string }> = {
  landscape: { label: 'Landscape', note: 'by distance, ridge and air' },
  studio: { label: 'Studio', note: 'drawn for a still life on a table' },
}
const CARET = `<svg class="sm-caret" viewBox="0 0 10 10" width="8" height="8" aria-hidden="true"><path d="M2 3.5l3 3 3-3" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/></svg>`

/**
 * Shader: one button in the top chrome row (glyph + the current shader's name) opening a small menu
 * of the drawing languages — Original, then the Landscape set, then the Studio (still-life) set —
 * with a 3D (scene) / 2D (frame) switch at its foot.
 * Keys: S / Shift+S cycle the shader, G toggles 3D and 2D. Shortcuts pressed inside the menu stay there.
 */
export class ShaderPicker {
  readonly el: HTMLElement
  private shader: ShaderId
  private mode: ShaderMode
  private readonly button: HTMLButtonElement
  private readonly items: HTMLButtonElement[]

  constructor(initial: { shader: ShaderId; mode: ShaderMode }, private onChange: (s: ShaderId, m: ShaderMode) => void) {
    this.shader = initial.shader
    this.mode = initial.mode
    const el = (this.el = document.createElement('div'))
    el.className = 'version-menu shader-menu'
    el.innerHTML = `
      <button class="vm-button sm-button" type="button" aria-haspopup="menu" aria-expanded="false" aria-controls="shader-menu-list"
        title="Shader (S · Shift+S, G for 3D/2D)"><span class="sm-glyph">${GLYPH}</span><span class="sm-label"></span><span class="sm-mode"></span>${CARET}</button>
      <div class="vm-menu sm-menu" id="shader-menu-list" role="menu" aria-label="Shader">
        <p class="vm-head">Shader <span class="sm-key">S</span></p>
        ${SHADERS.map((s, i) => `${s.group && s.group !== SHADERS[i - 1]?.group ? `
          <p class="sm-group" role="presentation">${GROUPS[s.group].label}<small>${GROUPS[s.group].note}</small></p>` : ''}
          <button type="button" class="sm-item" role="menuitemradio" data-shader="${s.id}" data-group="${s.group ?? 'none'}" tabindex="-1" style="--i:${i}">
            <span class="vm-model"><span class="sm-name">${s.label}${s.scene ? '<i class="sm-scene" title="Cut by distance, so it always draws from the scene">3D only</i>' : ''}</span><small>${s.blurb}</small></span>${CHECK}
          </button>`).join('')}
        <div class="sm-foot">
          <span class="vm-head sm-foot__label">Drawn from <span class="sm-key">G</span></span>
          <div class="seg-toggle sm-modes" role="radiogroup" aria-label="Shader mode">
            <button class="seg-toggle__btn" type="button" role="radio" data-mode="3d" title="Edges and tone from the scene's depth, normals and objects">3D · scene</button>
            <button class="seg-toggle__btn" type="button" role="radio" data-mode="2d" title="A post-process of the finished frame">2D · frame</button>
          </div>
          <p class="sm-note sm-note--guess">In 2D, Plein Air and Watercolour guess distance from the frame; 3D reads it from the scene.</p>
          <p class="sm-note sm-note--scene">This one is cut by distance, so it draws from the scene in either mode.</p>
        </div>
        <div class="sm-tune" role="group" aria-label="Tune this shader">
          <button type="button" class="sm-tune__btn sm-tune__open" data-tune="open" title="Open this shader's controls (⌘⇧D)">Tune<span class="sm-key">⌘⇧D</span></button>
          <button type="button" class="sm-tune__btn" data-tune="reset" title="Put this shader's controls back to its defaults">Reset</button>
          <button type="button" class="sm-tune__btn" data-tune="copy" title="Copy this shader's settings as a preset">Copy</button>
          <button type="button" class="sm-tune__btn" data-tune="paste" title="Paste a preset copied from here">Paste</button>
          <p class="sm-tune__status" aria-live="polite"></p>
        </div>
      </div>`
    this.button = el.querySelector('.sm-button')!
    this.items = [...el.querySelectorAll<HTMLButtonElement>('.sm-item'), ...el.querySelectorAll<HTMLButtonElement>('.sm-modes button'), ...el.querySelectorAll<HTMLButtonElement>('.sm-tune__btn')]
    const isOpen = (): boolean => el.classList.contains('is-open')
    const open = (focus: 'current' | number): void => {
      el.classList.add('is-open')
      this.button.setAttribute('aria-expanded', 'true')
      const i = focus === 'current' ? Math.max(0, SHADER_IDS.indexOf(this.shader)) : focus
      requestAnimationFrame(() => this.items[i]?.focus())
    }
    const close = (refocus: boolean): void => {
      if (!isOpen()) return
      el.classList.remove('is-open')
      this.button.setAttribute('aria-expanded', 'false')
      if (refocus) this.button.focus()
    }
    this.button.addEventListener('click', () => (isOpen() ? close(false) : open('current')))
    this.button.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); open(e.key === 'ArrowUp' ? this.items.length - 1 : 0) }
    })
    el.addEventListener('click', (e) => {
      // scoped to the menu's own controls: the root carries data-shader/data-mode too (sync), and
      // matching it made a click on the button re-apply the current shader and shut the menu it opened
      const t = (e.target as HTMLElement).closest<HTMLElement>('.sm-tune [data-tune]')
      if (t && el.contains(t)) { void this.tune(t.dataset.tune!, () => close(false)); return }
      const b = (e.target as HTMLElement).closest<HTMLElement>('.sm-item[data-shader], .sm-modes [data-mode]')
      if (!b || !el.contains(b)) return
      if (b.dataset.shader) { this.set(b.dataset.shader as ShaderId); close(true) }
      else this.setMode(b.dataset.mode as ShaderMode)
    })
    el.addEventListener('keydown', (e) => {
      if (!isOpen()) return
      const i = this.items.indexOf(document.activeElement as HTMLButtonElement)
      const n = this.items.length
      if (e.key === 'Escape') { e.preventDefault(); close(true) }
      else if (i < 0) return
      else if (e.key === 'ArrowDown') { e.preventDefault(); this.items[(i + 1) % n].focus() }
      else if (e.key === 'ArrowUp') { e.preventDefault(); this.items[(i - 1 + n) % n].focus() }
      else if (e.key === 'Home') { e.preventDefault(); this.items[0].focus() }
      else if (e.key === 'End') { e.preventDefault(); this.items[n - 1].focus() }
      else if (e.key === 'Tab') close(false)
      if (e.key !== 'Tab') e.stopPropagation()
    })
    document.addEventListener('pointerdown', (e) => { if (!el.contains(e.target as Node)) close(false) })
    window.addEventListener('keydown', (e) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented) return
      const t = e.target as HTMLElement | null
      if (t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t?.isContentEditable) return
      if (e.code === 'KeyS') {
        const i = SHADER_IDS.indexOf(this.shader)
        this.set(SHADER_IDS[(i + (e.shiftKey ? SHADER_IDS.length - 1 : 1)) % SHADER_IDS.length])
      } else if (e.code === 'KeyG' && !e.shiftKey) this.setMode(this.mode === '3d' ? '2d' : '3d')
    })
    window.addEventListener(PARAMS_EVENT, () => this.writeUrl())
    this.sync()
  }

  /** the Tune row: open the controls, reset, copy or paste a preset for the current shader */
  private async tune(action: string, close: () => void): Promise<void> {
    const id = this.shader
    if (!(id in SHADER_PARAMS)) return
    const say = (m: string): void => {
      const p = this.el.querySelector<HTMLElement>('.sm-tune__status')!
      p.textContent = m
      clearTimeout(this.sayT)
      this.sayT = window.setTimeout(() => { p.textContent = '' }, 2600)
    }
    try {
      if (action === 'open') {
        close()
        ;(window as unknown as { DesignController?: { open(): void } }).DesignController?.open()
      } else if (action === 'reset') { resetParams(id); say('Back to its defaults') }
      else if (action === 'copy') {
        const json = presetOf(id)
        try { await navigator.clipboard.writeText(json); say('Preset copied') }
        catch { window.prompt('Copy this preset', json); }
      } else if (action === 'paste') {
        let json = ''
        try { json = await navigator.clipboard.readText() } catch { json = window.prompt('Paste a preset') ?? '' }
        if (!json.trim()) return
        const target = applyPreset(json, id)
        if (target !== this.shader) this.set(target as ShaderId)
        say('Preset applied')
      }
    } catch (err) { say(err instanceof Error ? err.message : 'That did not work') }
  }
  private sayT = 0

  /** keeps the address bar shareable: the shader, its mode and any tuning, never the defaults */
  private writeUrl(): void {
    try {
      const u = new URL(location.href)
      if (this.shader === 'original') u.searchParams.delete('shader'); else u.searchParams.set('shader', this.shader)
      if (this.mode === '2d') u.searchParams.set('shaderMode', '2d'); else u.searchParams.delete('shaderMode')
      const sp = toUrl()
      if (sp) u.searchParams.set('sp', sp); else u.searchParams.delete('sp')
      if (u.href !== location.href) history.replaceState(history.state, '', u)
    } catch { /* sandboxed */ }
  }

  get(): ShaderId { return this.shader }
  getMode(): ShaderMode { return this.mode }

  set(s: ShaderId, persist = true): void {
    if (!SHADER_IDS.includes(s)) throw new Error(`unknown shader "${s}" — valid: ${SHADER_IDS.join(', ')}`)
    this.shader = s
    if (persist) { try { localStorage.setItem(KEY, s) } catch { /* private mode */ } }
    this.sync()
    this.onChange(this.shader, this.mode)
    this.changed()
  }

  setMode(m: ShaderMode, persist = true): void {
    if (m !== '3d' && m !== '2d') throw new Error(`unknown shader mode "${m}" — valid: 3d, 2d`)
    this.mode = m
    if (persist) { try { localStorage.setItem(MODE_KEY, m) } catch { /* private mode */ } }
    this.sync()
    this.onChange(this.shader, this.mode)
    this.changed()
  }

  private changed(): void {
    this.writeUrl()
    window.dispatchEvent(new CustomEvent(SHADER_EVENT, { detail: { id: this.shader } }))
  }

  private sync(): void {
    const s = SHADERS.find((x) => x.id === this.shader)!
    this.el.querySelector('.sm-label')!.textContent = s.label
    // a scene-only style draws in 3D whatever the switch says; the badge tells the truth
    const shown = s.scene ? '3D' : this.mode.toUpperCase()
    this.el.querySelector('.sm-mode')!.textContent = this.shader === 'original' ? '' : shown
    this.button.setAttribute('aria-label', `Shader: ${s.label}${this.shader === 'original' ? '' : `, ${shown}`}`)
    this.el.querySelectorAll<HTMLElement>('[data-shader]').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.shader === this.shader)))
    this.el.querySelectorAll<HTMLElement>('[data-mode]').forEach((b) => {
      const on = b.dataset.mode === this.mode
      b.classList.toggle('is-active', on)
      b.setAttribute('aria-checked', String(on))
    })
    this.el.dataset.shader = this.shader
    this.el.dataset.group = s.group ?? 'none'
    this.el.dataset.scene = String(!!s.scene)
    this.el.dataset.mode = this.mode
    this.el.dataset.tunable = String(this.shader in SHADER_PARAMS)
  }
}
