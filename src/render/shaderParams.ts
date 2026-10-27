/**
 * Live parameters for the shader styles, in the painter's words rather than the shader's.
 *
 * Every style but Original carries 6–13 controls. Each control drives one slot of a 16-float
 * uniform array (`uK` in Shader.ts) that every style program reads, so moving a slider is a uniform
 * write: no recompile, no hitch. The defaults are the tuned look, and every slot is neutral at its
 * default, so nothing changes until a slider moves.
 *
 * Shared slots: 0 strength (mix with the look), 1 form kept, 2 outline weight, 3 depth / air,
 * 4 grain, 5 the look's own style (0 = the look hands over only its world; 1 = today's stacking),
 * 6 detail kept into the distance (landscape styles), 15 tone steps (Cel, Pop). 7–14 belong to each style.
 *
 * Persisted per style under `twlt-shader-params` (only values that differ from the default), and
 * carried compactly in a shared URL as `sp=plein.7_150.9_200-aqua.8_30` (style . slot _ value×100; no character a URL escapes).
 */

export type TunableId = 'plein' | 'poster' | 'block' | 'aqua' | 'cel' | 'pop' | 'print' | 'wash'

export interface ShaderParam {
  key: string
  label: string
  /** one line, in the picker's language */
  hint: string
  slot: number
  min: number
  max: number
  step: number
  def: number
}

const P = (key: string, label: string, slot: number, min: number, max: number, def: number, hint: string, step = 0.05): ShaderParam =>
  ({ key, label, slot, min, max, def, hint, step })

const strength = P('strength', 'Strength', 0, 0, 1, 1, 'how much of the style is laid over the look')
const form = P('form', 'Form kept', 1, 0, 1.6, 1, 'how much of the light and shade on every slope survives')
const outline = (label = 'Line weight', max = 2) => P('outline', label, 2, 0, max, 1, 'ridge, gully and silhouette lines')
const air = P('air', 'Depth / air', 3, 0, 2, 1, 'how fast the ranges fade into the sky')
const grain = (label = 'Paper grain') => P('grain', label, 4, 0, 3, 1, 'the tooth of the paper or board')
const lookStyle = P('lookStyle', "Look's own style", 5, 0, 1, 0, "0: the look hands over only its world · 1: its own drawing stays under this one")
const detail = P('detail', 'Detail kept', 6, 0.3, 3, 1, 'how far into the distance the full drawing reaches')

export const SHADER_PARAMS: Record<TunableId, ShaderParam[]> = {
  plein: [
    strength, form, detail,
    P('brush', 'Brush size', 7, 0.3, 2.5, 1, 'the length and width of each stroke'),
    P('impasto', 'Impasto', 8, 0, 3, 1, 'how thick the paint stands and catches the light'),
    P('soft', 'Edge softness', 9, 0.3, 3, 1, 'where light meets shade: crisp or melted'),
    P('sat', 'Saturation', 10, 0, 2, 1, 'how much colour the gouache carries'),
    P('warmth', 'Palette warmth', 11, 0, 3, 1, 'warm sun, cool shade: how far apart'),
    P('sky', 'Sky brushwork', 12, 0, 3, 1, 'level strokes across the sky'),
    outline('Found edges'), air, grain('Board grain'), lookStyle,
  ],
  poster: [
    strength, form, detail,
    P('inks', 'Value inks', 7, 2, 4, 3, 'inks per plane: lit and shade, plus deep shade, plus a highlight', 1),
    P('register', 'Misregistration', 8, 0, 4, 1, 'how far each screen lands off the last'),
    P('knife', 'Hand-cut edge', 9, 0, 3, 1, 'how much each stencil edge wanders'),
    P('planes', 'Plane contrast', 10, 0.4, 2, 1, 'how far apart the depth planes sit in value'),
    P('inkSat', 'Ink colour', 11, 0, 2, 1, 'from greyed inks to full poster colour'),
    P('bands', 'Sky bands', 12, 0, 1, 1, 'three cut bands, or one smooth gradient'),
    P('clouds', 'Clouds', 13, 0, 1.5, 1, 'the cream cloud stencil'),
    outline('Cut lines'), air, grain(), lookStyle,
  ],
  block: [
    strength, form, detail,
    P('keyline', 'Keyline', 7, 0, 3, 1, 'the sumi line on ridges, skylines and shore'),
    P('bokashi', 'Bokashi', 8, 0, 2, 1, 'the graded wipe of ink along each ridge and the water'),
    P('wood', 'Wood grain', 9, 0, 3, 1, 'the cherry block printing through the flats'),
    P('pigment', 'Edo pigments', 10, 0, 1.5, 1, "how far colours are pushed into Hiroshige's cabinet"),
    P('band', 'Ichimonji', 11, 0, 1.5, 1, 'the deep band of ink across the top of the sky'),
    P('clouds', 'Cloud blocks', 12, 0, 1.5, 1, 'clouds cut as flat blocks'),
    P('ripples', 'Ripples', 13, 0, 2, 1, 'lines cut into the lake'),
    outline('Form lines'), air, grain('Washi grain'), lookStyle,
  ],
  aqua: [
    strength, form, detail,
    P('wet', 'Wetness', 7, 0, 3, 1, 'how far each wash wanders from its edge'),
    P('gran', 'Granulation', 8, 0, 3, 1, 'pigment settling into the paper in the shade'),
    P('edge', 'Edge darkening', 9, 0, 3, 1, 'pigment pooled where a wash dries'),
    P('bleed', 'Bleed', 10, 0, 3, 1, 'wet-in-wet softness in the distance'),
    P('density', 'Pigment density', 11, 0.3, 2, 1, 'thin washes or strong colour'),
    P('pencil', 'Pencil', 12, 0, 3, 1, 'the underdrawing on silhouettes and ridges'),
    P('blooms', 'Sky blooms', 13, 0, 3, 1, 'cauliflower blooms in the sky wash'),
    outline('Pooled lines'), air, grain('Paper texture'), lookStyle,
  ],
  cel: [
    strength, outline('Ink line', 1),
    P('steps', 'Tone steps', 15, 0.4, 2.5, 1, 'how far apart the flat tones are cut'),
    P('shade', 'Shade colour', 8, 0, 2, 1, 'the violet in the shadow side'),
    P('hilite', 'Highlight', 9, 0, 3, 1, 'the lifted top light'),
    lookStyle,
  ],
  pop: [
    strength, outline('Ink line', 1),
    P('dots', 'Dot size', 7, 0.5, 3, 1, 'the Ben-Day screen'),
    P('hatch', 'Hatching', 8, 0, 2, 1, 'hand hatching in the deep shade'),
    P('boil', 'Line boil', 9, 0, 3, 1, 'how much the line wobbles on twos'),
    P('steps', 'Tone steps', 15, 0.4, 2.5, 1, 'how far apart the flat tones are cut'),
    lookStyle,
  ],
  print: [
    strength, outline('Key line', 1),
    P('dots', 'Screen size', 7, 0.5, 3, 1, 'the halftone screen'),
    P('register', 'Misregistration', 8, 0, 4, 1, 'how far each plate lands off'),
    P('drift', 'Plate drift', 9, 0, 3, 1, 'the plates sliding as the press runs'),
    grain('Paper tooth'), lookStyle,
  ],
  wash: [
    strength, outline('Pen line', 1),
    P('bloom', 'Blooms', 7, 0, 3, 1, 'the wash blooming where it dried unevenly'),
    P('gran', 'Granulation', 8, 0, 3, 1, 'pigment settling in the shade'),
    P('pool', 'Pooling', 9, 0, 3, 1, 'pigment pooled at the edges'),
    grain('Paper tooth'), lookStyle,
  ],
}

const STORE_KEY = 'twlt-shader-params'
export const PARAMS_EVENT = 'twlt-shader-params'
/** fired on window by the shader picker after the shader or its mode changes: `{ detail: { id } }` */
export const SHADER_EVENT = 'twlt-shader-change'
const isTunable = (id: string): id is TunableId => id in SHADER_PARAMS

let state: Partial<Record<TunableId, Record<string, number>>> = load()

function load(): Partial<Record<TunableId, Record<string, number>>> {
  try {
    const raw = localStorage.getItem(STORE_KEY)
    const o = raw ? JSON.parse(raw) : {}
    return o && typeof o === 'object' ? o : {}
  } catch { return {} }
}
function save(): void {
  try { localStorage.setItem(STORE_KEY, JSON.stringify(state)) } catch { /* private mode */ }
}
function emit(id: TunableId | null): void {
  window.dispatchEvent(new CustomEvent(PARAMS_EVENT, { detail: { id } }))
}
function defOf(id: TunableId, key: string): ShaderParam {
  const d = SHADER_PARAMS[id].find((p) => p.key === key)
  if (!d) throw new Error(`unknown parameter "${key}" for ${id} — valid: ${SHADER_PARAMS[id].map((p) => p.key).join(', ')}`)
  return d
}
function check(id: string): TunableId {
  if (!isTunable(id)) throw new Error(`no parameters for "${id}" — tunable: ${Object.keys(SHADER_PARAMS).join(', ')}`)
  return id
}

/** the current values of a style, every key present */
export function paramsOf(id: string): Record<string, number> {
  const t = check(id)
  const o: Record<string, number> = {}
  for (const p of SHADER_PARAMS[t]) o[p.key] = state[t]?.[p.key] ?? p.def
  return o
}
export function allParams(): Record<TunableId, Record<string, number>> {
  const o = {} as Record<TunableId, Record<string, number>>
  for (const id of Object.keys(SHADER_PARAMS) as TunableId[]) o[id] = paramsOf(id)
  return o
}
export function setParam(id: string, key: string, value: number, quiet = false): number {
  const t = check(id)
  const d = defOf(t, key)
  const v = Number(value)
  if (!Number.isFinite(v)) throw new Error(`"${key}" needs a number (${d.min}–${d.max})`)
  const c = Math.min(d.max, Math.max(d.min, v))
  const cur = state[t]?.[key] ?? d.def
  if (cur === c) return c
  const s = { ...(state[t] ?? {}) }
  if (Math.abs(c - d.def) < 1e-9) delete s[key]
  else s[key] = c
  state = { ...state, [t]: s }
  save()
  if (!quiet) emit(t)
  return c
}
export function resetParams(id: string): void {
  const t = check(id)
  const s = { ...state }
  delete s[t]
  state = s
  save()
  emit(t)
}
/** a preset as JSON: `{"shader":"plein","params":{...}}` */
export function presetOf(id: string): string { return JSON.stringify({ shader: check(id), params: paramsOf(id) }) }
/** applies a preset (JSON from presetOf); returns the style it was for */
export function applyPreset(json: string, fallback?: string): TunableId {
  const o = JSON.parse(json) as { shader?: string; params?: Record<string, number> } | Record<string, number>
  const id = check(String((o as { shader?: string }).shader ?? fallback ?? ''))
  const ps = ((o as { params?: Record<string, number> }).params ?? o) as Record<string, number>
  const known = new Set(SHADER_PARAMS[id].map((p) => p.key))
  const s: Record<string, number> = {}
  for (const [k, v] of Object.entries(ps)) {
    if (!known.has(k) || typeof v !== 'number' || !Number.isFinite(v)) continue
    const d = defOf(id, k)
    const c = Math.min(d.max, Math.max(d.min, v))
    if (Math.abs(c - d.def) > 1e-9) s[k] = c
  }
  state = { ...state, [id]: s }
  save()
  emit(id)
  return id
}

/** the 16 slot values a style program reads; every slot a style does not use stays neutral */
export function slotsOf(id: string, out: Float32Array): Float32Array {
  out.fill(1)
  out[5] = 0
  if (!isTunable(id)) { out[5] = 1; return out }
  const v = paramsOf(id)
  for (const p of SHADER_PARAMS[id]) out[p.slot] = v[p.key]
  return out
}
export function lookStyleOf(id: string): number { return isTunable(id) ? paramsOf(id).lookStyle : 1 }

/** `plein.7_150.9_200-aqua.8_30`: only values off their default */
export function toUrl(): string {
  const parts: string[] = []
  for (const id of Object.keys(SHADER_PARAMS) as TunableId[]) {
    const s = state[id]
    if (!s || !Object.keys(s).length) continue
    const kv = SHADER_PARAMS[id].filter((p) => p.key in s).map((p) => `${p.slot}_${Math.round(s[p.key] * 100)}`)
    if (kv.length) parts.push([id, ...kv].join('.'))
  }
  return parts.join('-')
}
/** reads `sp`; the shared values replace the stored ones for the styles it names */
export function fromUrl(sp: string | null): void {
  if (!sp) return
  let touched = false
  for (const part of sp.split('-')) {
    const [id, ...kv] = part.split(/[.~]/)
    if (!isTunable(id)) continue
    const s: Record<string, number> = {}
    for (const e of kv) {
      const [slot, val] = e.split('_').map(Number)
      const d = SHADER_PARAMS[id].find((p) => p.slot === slot)
      if (!d || !Number.isFinite(val)) continue
      s[d.key] = Math.min(d.max, Math.max(d.min, val / 100))
    }
    state = { ...state, [id]: s }
    touched = true
  }
  if (touched) { save(); emit(null) }
}
