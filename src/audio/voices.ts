/**
 * One-shot voices: birds, owl, loon, frogs, laps, bubbles, hull knocks, fire pops and hiss, drips.
 * Each is built from oscillators and filtered noise, scheduled sample-accurately from `t`, and
 * returns when it ends so the caller can cap voices and free the nodes. Every gain is ramped —
 * nothing starts or stops on a non-zero sample.
 */
import { range, type Rand } from './noise'

export interface Kit {
  ctx: BaseAudioContext
  noise: AudioBuffer
  waves: Record<'bird' | 'owl' | 'loon' | 'twang' | 'raven', PeriodicWave>
  r: Rand
}

/** what a voice leaves behind: when it ends and the last source to stop (its onended frees the chain) */
export interface Done { end: number; tail: AudioScheduledSourceNode }

export class Tail {
  end = 0
  tail!: AudioScheduledSourceNode
  add(s: AudioScheduledSourceNode, stop: number): void { s.stop(stop); if (stop >= this.end) { this.end = stop; this.tail = s } }
  done(): Done { return { end: this.end, tail: this.tail } }
}

const osc = (k: Kit, wave: PeriodicWave | OscillatorType): OscillatorNode => {
  const o = k.ctx.createOscillator()
  if (wave instanceof PeriodicWave) o.setPeriodicWave(wave)
  else o.type = wave
  return o
}
const gain = (k: Kit, v = 0): GainNode => { const g = k.ctx.createGain(); g.gain.value = v; return g }
const biquad = (k: Kit, type: BiquadFilterType, f: number, q = 0.7): BiquadFilterNode => {
  const b = k.ctx.createBiquadFilter(); b.type = type; b.frequency.value = f; b.Q.value = q; return b
}
const noiseSrc = (k: Kit): { src: AudioBufferSourceNode; offset: number } => {
  const src = k.ctx.createBufferSource()
  src.buffer = k.noise
  src.loop = true
  return { src, offset: k.r() * (k.noise.duration - 1) }
}

/** a note on one oscillator: frequency through `f` (evenly spaced points), a ramped envelope */
function note(k: Kit, out: AudioNode, T: Tail, t: number, dur: number, f: number[], amp: number,
  o: { a?: number; r?: number; wave?: PeriodicWave | OscillatorType; vib?: [number, number] } = {}): void {
  const s = osc(k, o.wave ?? k.waves.bird)
  const g = gain(k)
  const a = Math.min(o.a ?? 0.015, dur * 0.4), rel = Math.min(o.r ?? 0.03, dur * 0.5)
  s.frequency.setValueAtTime(f[0], t)
  for (let i = 1; i < f.length; i++) s.frequency.linearRampToValueAtTime(f[i], t + (dur * i) / (f.length - 1))
  g.gain.setValueAtTime(0, t)
  g.gain.linearRampToValueAtTime(amp, t + a)
  g.gain.setValueAtTime(amp, t + dur - rel)
  g.gain.linearRampToValueAtTime(0, t + dur)
  if (o.vib) {
    const l = osc(k, 'sine'), d = gain(k, o.vib[1])
    l.frequency.value = o.vib[0]
    l.connect(d).connect(s.frequency)
    l.start(t); T.add(l, t + dur + 0.02)
  }
  s.connect(g).connect(out)
  s.start(t); T.add(s, t + dur + 0.02)
}

/** a run of short notes on ONE oscillator (trills, carols, twitters): `notes` = [start, dur, f0, f1, amp] */
function run(k: Kit, out: AudioNode, T: Tail, notes: [number, number, number, number, number][], o: { wave?: PeriodicWave | OscillatorType; vib?: [number, number] } = {}): void {
  if (!notes.length) return
  const s = osc(k, o.wave ?? k.waves.bird)
  const g = gain(k)
  const t0 = notes[0][0]
  let end = t0
  g.gain.setValueAtTime(0, t0)
  for (const [t, d, f0, f1, a] of notes) {
    const at = Math.min(0.006, d * 0.3)
    s.frequency.setValueAtTime(f0, t)
    s.frequency.linearRampToValueAtTime(f1, t + d)
    g.gain.setValueAtTime(0, t)
    g.gain.linearRampToValueAtTime(a, t + at)
    g.gain.linearRampToValueAtTime(a * 0.8, t + d * 0.7)
    g.gain.linearRampToValueAtTime(0, t + d)
    end = Math.max(end, t + d)
  }
  if (o.vib) {
    const l = osc(k, 'sine'), d = gain(k, o.vib[1])
    l.frequency.value = o.vib[0]
    l.connect(d).connect(s.frequency)
    l.start(t0); T.add(l, end + 0.02)
  }
  s.connect(g).connect(out)
  s.start(t0); T.add(s, end + 0.02)
}

// ───────────────────────────── birds ─────────────────────────────
// Each individual carries `p` (its pitch, ±8%) and `tempo`; every song still varies a little.

export type Species = 'chickadee' | 'sparrow' | 'thrush' | 'junco' | 'robin' | 'woodpecker' | 'raven' | 'twitter'
export const SPECIES: Species[] = ['chickadee', 'sparrow', 'thrush', 'junco', 'robin', 'woodpecker', 'raven', 'twitter']

export function bird(k: Kit, out: AudioNode, t: number, sp: Species, p: number, tempo: number): Done {
  const T = new Tail(), r = k.r
  const j = (x: number, a = 0.03): number => x * (1 + (r() - 0.5) * 2 * a)
  switch (sp) {
    case 'chickadee': {
      // "fee-bee": a held whistle, then one a tone lower; sometimes "fee-bee-ee"
      const f = 3950 * p
      const d1 = j(0.3, 0.1) / tempo
      note(k, out, T, t, d1, [j(f, 0.01), f * 0.985, f * 0.97], 0.8, { a: 0.03, r: 0.05 })
      const t2 = t + d1 + j(0.07, 0.2)
      if (r() < 0.25) {
        note(k, out, T, t2, 0.15, [f * 0.85, f * 0.84], 0.65, { a: 0.02, r: 0.03 })
        note(k, out, T, t2 + 0.19, 0.17, [f * 0.85, f * 0.83], 0.6, { a: 0.02, r: 0.05 })
      } else note(k, out, T, t2, j(0.32, 0.1) / tempo, [f * 0.86, f * 0.855, f * 0.84], 0.65, { a: 0.03, r: 0.06 })
      break
    }
    case 'sparrow': {
      // white-throated sparrow, "oh sweet ca-na-da ca-na-da ca-na-da": two long pure notes, then triplets
      const f = 3150 * p
      note(k, out, T, t, j(0.55, 0.1), [f, f * 1.005], 0.6, { a: 0.05, r: 0.08 })
      let tt = t + 0.7
      note(k, out, T, tt, j(0.5, 0.1), [f * 1.32, f * 1.33], 0.65, { a: 0.05, r: 0.08 })
      tt += 0.62
      const reps = r() < 0.5 ? 3 : 4
      const notes: [number, number, number, number, number][] = []
      for (let i = 0; i < reps; i++) {
        for (let n = 0; n < 3; n++) {
          const ff = f * (n === 0 ? 1.27 : 1.2)
          notes.push([tt, 0.09 / tempo, ff * 1.02, ff, 0.55 * (1 - i * 0.08)])
          tt += 0.12 / tempo
        }
        tt += 0.03
      }
      run(k, out, T, notes)
      break
    }
    case 'thrush': {
      // hermit thrush: a pure held note, then a flute-like flourish a step or two higher, two voices
      // a fifth apart; every song pitched anew (the bird answers itself on a new key)
      const f = range(r, 2200, 3300) * p
      note(k, out, T, t, j(0.26, 0.15), [f, f * 1.01], 0.6, { a: 0.04, r: 0.06 })
      let tt = t + 0.32
      const a: [number, number, number, number, number][] = [], b: [number, number, number, number, number][] = []
      const n = Math.floor(range(r, 7, 13))
      for (let i = 0; i < n; i++) {
        const ff = f * range(r, 1.35, 2.15)
        const d = range(r, 0.035, 0.06)
        a.push([tt, d, ff, ff * range(r, 0.93, 1.07), 0.42 * (1 - i / n * 0.5)])
        if (r() < 0.6) b.push([tt + 0.004, d * 0.9, ff * 1.5, ff * 1.48, 0.16 * (1 - i / n * 0.5)])
        tt += d + range(r, 0.005, 0.02)
      }
      run(k, out, T, a, { vib: [range(r, 18, 30), f * 0.01] })
      run(k, out, T, b)
      break
    }
    case 'junco': {
      // dark-eyed junco: a dry musical trill of identical down-swept chips
      const f = 6300 * p, n = Math.floor(range(r, 11, 20)), rate = range(r, 13, 19) * tempo
      const notes: [number, number, number, number, number][] = []
      for (let i = 0; i < n; i++) {
        const swell = Math.sin(Math.PI * Math.min(1, (i + 1) / (n * 0.35))) * 0.25 + 0.65
        notes.push([t + i / rate, 0.03, f, f * 0.66, 0.5 * swell])
      }
      run(k, out, T, notes)
      break
    }
    case 'robin': {
      // American robin, a carolled "cheerily, cheer-up": burry rising-falling syllables in phrases
      const f = 2450 * p
      const notes: [number, number, number, number, number][] = []
      let tt = t
      const phrases = Math.floor(range(r, 2, 4))
      for (let q = 0; q < phrases; q++) {
        const syl = Math.floor(range(r, 2, 5))
        for (let s = 0; s < syl; s++) {
          const d = range(r, 0.12, 0.2) / tempo
          const hi = f * range(r, 1.05, 1.25), lo = f * range(r, 0.82, 0.95)
          // up then down within a syllable: split into two segments on the same oscillator
          notes.push([tt, d * 0.45, lo, hi, 0.55])
          notes.push([tt + d * 0.45, d * 0.55, hi, lo * 0.97, 0.5])
          tt += d + range(r, 0.07, 0.12)
        }
        tt += range(r, 0.35, 0.7)
      }
      run(k, out, T, notes, { vib: [range(r, 55, 85), 140 * p] })
      break
    }
    case 'woodpecker': {
      // a distant drum: 14–24 knocks on dead wood, slowing a little, through a woody resonance
      const { src, offset } = noiseSrc(k)
      const bp = biquad(k, 'bandpass', range(r, 900, 1500) * p, 5)
      const g = gain(k)
      const n = Math.floor(range(r, 14, 24))
      let tt = t, iv = range(r, 0.042, 0.052)
      g.gain.setValueAtTime(0, t)
      for (let i = 0; i < n; i++) {
        const a = 1.6 * (1 - (i / n) * 0.5)
        g.gain.setValueAtTime(0, tt)
        g.gain.linearRampToValueAtTime(a, tt + 0.0015)
        g.gain.setTargetAtTime(0, tt + 0.0015, 0.004)
        tt += iv; iv *= 1.012
      }
      g.gain.setValueAtTime(0, tt + 0.03)
      src.connect(bp).connect(g).connect(out)
      src.start(t, offset); T.add(src, tt + 0.05)
      break
    }
    case 'raven': {
      // common raven, a hoarse "kraa" or two: a buzzy harmonic tone with a rough flutter, nasal formants
      const calls = r() < 0.5 ? 2 : 3
      const f = range(r, 360, 480) * p
      const f1 = biquad(k, 'bandpass', 1150, 3), f2 = biquad(k, 'bandpass', 2300, 4)
      const sum = gain(k, 1)
      f1.connect(sum); f2.connect(sum)
      sum.connect(out)
      for (let c = 0; c < calls; c++) {
        const tt = t + c * range(r, 0.55, 0.75), d = range(r, 0.28, 0.4)
        const s = osc(k, k.waves.raven), g = gain(k), rough = osc(k, 'sine'), rd = gain(k, 0.35)
        rough.frequency.value = range(r, 32, 48)
        s.frequency.setValueAtTime(f, tt)
        s.frequency.linearRampToValueAtTime(f * 1.06, tt + d * 0.3)
        s.frequency.linearRampToValueAtTime(f * 0.86, tt + d)
        g.gain.setValueAtTime(0, tt)
        g.gain.linearRampToValueAtTime(0.5, tt + 0.03)
        g.gain.setValueAtTime(0.5, tt + d - 0.06)
        g.gain.linearRampToValueAtTime(0, tt + d)
        rough.connect(rd).connect(g.gain)
        s.connect(g); g.connect(f1); g.connect(f2)
        s.start(tt); rough.start(tt); T.add(s, tt + d + 0.02); T.add(rough, tt + d + 0.02)
      }
      break
    }
    case 'twitter': {
      // a passing flock's contact notes: thin "tsip"s scattered over a second or two
      const n = Math.floor(range(r, 4, 10))
      const notes: [number, number, number, number, number][] = []
      const ts: number[] = []
      for (let i = 0; i < n; i++) ts.push(t + r() * range(r, 0.8, 1.8))
      ts.sort((a, b) => a - b)
      let last = -1
      for (const tt of ts) {
        if (tt < last + 0.05) continue
        const f = range(r, 6000, 7600) * p
        notes.push([tt, 0.035, f, f * 0.82, range(r, 0.2, 0.45)])
        last = tt + 0.035
      }
      run(k, out, T, notes)
      break
    }
  }
  return T.done()
}

// ───────────────────────────── calls ─────────────────────────────

/** great horned owl, distant: "hoo, h'HOO — hoo, hoo", soft-edged, a little breath */
export function owl(k: Kit, out: AudioNode, t: number): Done {
  const T = new Tail(), r = k.r
  const f = range(r, 285, 345)
  const lp = biquad(k, 'lowpass', 900, 0.5)
  lp.connect(out)
  const notes: [number, number, number][] = [[0, 0.42, 1], [0.62, 0.13, 0.75], [0.8, 0.42, 1.04], [1.48, 0.42, 0.98], [2.12, 0.5, 0.95]]
  const s = range(r, 0.92, 1.1)
  for (const [o, d, df] of notes) {
    const tt = t + o * s, ff = f * df
    note(k, lp, T, tt, d, [ff * 0.96, ff * 1.02, ff * 0.99, ff * 0.93], 0.55, { a: Math.min(0.09, d * 0.35), r: d * 0.4, wave: k.waves.owl })
  }
  return T.done()
}

/**
 * Common loon. 'wail': two or three long, rising, vibrato-laden notes that break up a step and fall
 * back — the call that carries across a lake at dusk. 'tremolo': the laughing call, a fast warble.
 */
export function loon(k: Kit, out: AudioNode, t: number, kind: 'wail' | 'tremolo'): Done {
  const T = new Tail(), r = k.r
  const body = biquad(k, 'peaking', 1050, 1.2); body.gain.value = 5
  const air = biquad(k, 'lowpass', 3800, 0.6)
  body.connect(air).connect(out)
  const f = range(r, 660, 760)
  if (kind === 'wail') {
    const shape: [number, number, number[]][] = [
      [0, range(r, 1.4, 1.9), [f * 0.9, f, f * 1.01, f * 1.0]],
      [0, range(r, 1.6, 2.2), [f * 1.08, f * 1.36, f * 1.38, f * 1.35, f * 1.22]],
    ]
    if (r() < 0.55) shape.push([0, range(r, 1.2, 1.7), [f * 1.2, f * 1.1, f * 1.08, f * 0.98]])
    let tt = t
    for (const [, d, curve] of shape) {
      const s = osc(k, k.waves.loon), g = gain(k)
      const vib = osc(k, 'sine'), vd = gain(k, 0)
      vib.frequency.value = range(r, 5, 6.5)
      vd.gain.setValueAtTime(0, tt)
      vd.gain.linearRampToValueAtTime(curve[1] * 0.012, tt + d)
      vib.connect(vd).connect(s.frequency)
      s.frequency.setValueAtTime(curve[0], tt)
      for (let i = 1; i < curve.length; i++) s.frequency.linearRampToValueAtTime(curve[i], tt + (d * i) / (curve.length - 1))
      g.gain.setValueAtTime(0, tt)
      g.gain.linearRampToValueAtTime(0.42, tt + 0.22)
      g.gain.linearRampToValueAtTime(0.5, tt + d * 0.6)
      g.gain.linearRampToValueAtTime(0, tt + d)
      s.connect(g).connect(body)
      s.start(tt); vib.start(tt); T.add(s, tt + d + 0.02); T.add(vib, tt + d + 0.02)
      tt += d + range(r, 0.08, 0.22)
    }
  } else {
    const d = range(r, 1.1, 1.6)
    const s = osc(k, k.waves.loon), g = gain(k), trem = gain(k, 0.72)
    const lfo = osc(k, 'triangle'), ld = gain(k, f * 0.07), am = gain(k, 0.28)
    lfo.frequency.value = range(r, 7.5, 9.5)
    lfo.connect(ld).connect(s.frequency)
    // the warble's loudness rides inside the envelope, so the call still starts and ends on silence
    lfo.connect(am).connect(trem.gain)
    s.frequency.setValueAtTime(f * 1.25, t)
    s.frequency.linearRampToValueAtTime(f * 1.35, t + d * 0.5)
    s.frequency.linearRampToValueAtTime(f * 1.2, t + d)
    g.gain.setValueAtTime(0, t)
    g.gain.linearRampToValueAtTime(0.3, t + 0.08)
    g.gain.setValueAtTime(0.3, t + d - 0.15)
    g.gain.linearRampToValueAtTime(0, t + d)
    s.connect(trem).connect(g).connect(body)
    s.start(t); lfo.start(t); T.add(s, t + d + 0.05); T.add(lfo, t + d + 0.05)
  }
  return T.done()
}

/** green frog, "gunk" — a loose banjo string, once or twice */
export function twang(k: Kit, out: AudioNode, t: number): Done {
  const T = new Tail(), r = k.r
  const n = r() < 0.6 ? 1 : 2
  for (let i = 0; i < n; i++) {
    const tt = t + i * range(r, 0.25, 0.4), f = range(r, 150, 200)
    const s = osc(k, k.waves.twang), g = gain(k), lp = biquad(k, 'lowpass', 1400, 1.5)
    s.frequency.setValueAtTime(f * 1.04, tt)
    s.frequency.exponentialRampToValueAtTime(f * 0.95, tt + 0.18)
    g.gain.setValueAtTime(0, tt)
    g.gain.linearRampToValueAtTime(0.6, tt + 0.006)
    g.gain.setTargetAtTime(0, tt + 0.006, 0.055)
    s.connect(lp).connect(g).connect(out)
    s.start(tt); T.add(s, tt + 0.4)
  }
  return T.done()
}

// ───────────────────────────── water & fire ─────────────────────────────

/** a Minnaert bubble: a damped sine whose pitch rises as it closes (van den Doel) */
export function bubble(k: Kit, out: AudioNode, T: Tail | null, t: number, f: number, amp: number, tau: number): Done {
  const own = T ?? new Tail()
  const s = osc(k, 'sine'), g = gain(k)
  s.frequency.setValueAtTime(f, t)
  s.frequency.exponentialRampToValueAtTime(f * range(k.r, 1.4, 2.0), t + tau * 4)
  g.gain.setValueAtTime(0, t)
  g.gain.linearRampToValueAtTime(amp, t + 0.0015)
  g.gain.setTargetAtTime(0, t + 0.0015, tau)
  s.connect(g).connect(out)
  s.start(t); own.add(s, t + tau * 7)
  return own.done()
}

/** a wavelet meeting the shore: a soft swell of filtered water noise, then a few gurgles */
export function lap(k: Kit, out: AudioNode, t: number, size: number): Done {
  const T = new Tail(), r = k.r
  const { src, offset } = noiseSrc(k)
  const bp = biquad(k, 'bandpass', range(r, 320, 720), range(r, 0.8, 1.6))
  const lp = biquad(k, 'lowpass', 2400, 0.5)
  const g = gain(k)
  const rise = range(r, 0.07, 0.18), decay = range(r, 0.1, 0.24) * (0.7 + size * 0.5)
  lp.frequency.setValueAtTime(2400, t)
  lp.frequency.exponentialRampToValueAtTime(700, t + rise + decay * 3)
  g.gain.setValueAtTime(0, t)
  g.gain.linearRampToValueAtTime(0.9 * size, t + rise)
  g.gain.setTargetAtTime(0, t + rise, decay)
  src.connect(bp).connect(lp).connect(g).connect(out)
  src.start(t, offset); T.add(src, t + rise + decay * 7)
  const nb = Math.floor(range(r, 0, 4) * size)
  for (let i = 0; i < nb; i++) bubble(k, out, T, t + rise * 0.6 + r() * decay * 2.5, range(r, 450, 1500), 0.06 * size * range(r, 0.4, 1), range(r, 0.012, 0.03))
  return T.done()
}

/** the canoe's hull, knocked by a wavelet: a hollow wooden thump with a few low modes */
export function knock(k: Kit, out: AudioNode, t: number, size: number): Done {
  const T = new Tail(), r = k.r
  const { src, offset } = noiseSrc(k)
  const g = gain(k), sum = gain(k, 1)
  g.gain.setValueAtTime(0, t)
  g.gain.linearRampToValueAtTime(3 * size, t + 0.002)
  g.gain.setTargetAtTime(0, t + 0.002, 0.003)
  const sc = range(r, 0.9, 1.1)
  src.connect(g)
  for (const [f, q, a] of [[98, 18, 1.6], [163, 16, 1], [251, 14, 0.6], [880, 5, 0.12]] as const) {
    const b = biquad(k, 'bandpass', f * sc, q), ga = gain(k, a)
    g.connect(b).connect(ga).connect(sum)
  }
  const env = gain(k, 1)
  env.gain.setValueAtTime(1, t)
  env.gain.setValueAtTime(1, t + 0.35)
  env.gain.linearRampToValueAtTime(0, t + 0.6)
  sum.connect(env).connect(out)
  src.start(t, offset); T.add(src, t + 0.62)
  return T.done()
}

/** a pocket of sap bursting: a sharp bright snap over a small low thump */
export function pop(k: Kit, out: AudioNode, t: number, size: number): Done {
  const T = new Tail(), r = k.r
  const { src, offset } = noiseSrc(k)
  const bp = biquad(k, 'bandpass', range(r, 1400, 3200), 0.9), g = gain(k)
  g.gain.setValueAtTime(0, t)
  g.gain.linearRampToValueAtTime(1.4 * size, t + 0.0008)
  g.gain.setTargetAtTime(0, t + 0.0008, range(r, 0.004, 0.012))
  src.connect(bp).connect(g).connect(out)
  src.start(t, offset); T.add(src, t + 0.1)
  const th = osc(k, 'sine'), tg = gain(k)
  th.frequency.setValueAtTime(range(r, 90, 130), t)
  th.frequency.exponentialRampToValueAtTime(55, t + 0.05)
  tg.gain.setValueAtTime(0, t)
  tg.gain.linearRampToValueAtTime(0.35 * size, t + 0.002)
  tg.gain.setTargetAtTime(0, t + 0.002, 0.015)
  th.connect(tg).connect(out)
  th.start(t); T.add(th, t + 0.12)
  return T.done()
}

/** steam escaping a wet log: a thin hiss that swells and sighs away */
export function hiss(k: Kit, out: AudioNode, t: number): Done {
  const T = new Tail(), r = k.r
  const { src, offset } = noiseSrc(k)
  const bp = biquad(k, 'bandpass', range(r, 4200, 7000), 2.5), g = gain(k)
  const hold = range(r, 0.6, 2.2)
  bp.frequency.setValueAtTime(bp.frequency.value, t)
  bp.frequency.linearRampToValueAtTime(bp.frequency.value * 1.15, t + hold)
  g.gain.setValueAtTime(0, t)
  g.gain.linearRampToValueAtTime(0.16, t + 0.35)
  g.gain.linearRampToValueAtTime(0.11, t + 0.35 + hold)
  g.gain.linearRampToValueAtTime(0, t + 0.35 + hold + 0.7)
  src.connect(bp).connect(g).connect(out)
  src.start(t, offset); T.add(src, t + hold + 1.1)
  return T.done()
}

/** a drop off a branch in the fog */
export function drip(k: Kit, out: AudioNode, t: number): Done {
  return bubble(k, out, null, t, range(k.r, 1100, 2400), range(k.r, 0.08, 0.2), range(k.r, 0.01, 0.022))
}
