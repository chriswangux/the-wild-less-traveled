/**
 * Procedural sample material for the soundscape: seeded noise, modulation envelopes, a crackle
 * texture, cricket and frog choruses and a valley reverb, all computed into AudioBuffers at start.
 * Every looped buffer is seamless: events that cross the end wrap to the start, carriers that run
 * continuously are quantised to whole cycles per loop, so a loop point is never a click.
 */

export type Rand = () => number

/** mulberry32 — tiny, fast, seeded (offline renders are reproducible from the seed) */
export function rng(seed: number): Rand {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export const range = (r: Rand, a: number, b: number): number => a + (b - a) * r()
/** gaussian-ish (sum of three uniforms), mean 0, sd ≈ 0.5 */
const gauss = (r: Rand): number => r() + r() + r() - 1.5

/** smooth 1-D value noise in [0, 1] (cosine-interpolated hashed lattice), for gusts and slow drifts */
export function vnoise(t: number, seed: number): number {
  const i = Math.floor(t), f = t - i
  const h = (n: number): number => {
    let x = Math.imul((n + seed * 7919) | 0, 0x27d4eb2d)
    x = Math.imul(x ^ (x >>> 15), 0x85ebca6b)
    return ((x ^ (x >>> 13)) >>> 0) / 4294967296
  }
  const u = (1 - Math.cos(f * Math.PI)) / 2
  return h(i) * (1 - u) + h(i + 1) * u
}

export function noiseBuffer(ctx: BaseAudioContext, seconds: number, channels: number, r: Rand): AudioBuffer {
  const n = Math.round(seconds * ctx.sampleRate)
  const b = ctx.createBuffer(channels, n, ctx.sampleRate)
  for (let c = 0; c < channels; c++) {
    const d = b.getChannelData(c)
    for (let i = 0; i < n; i++) d[i] = gauss(r) * 0.9
  }
  return b
}

/**
 * A flutter envelope (0–1) for leaves or flame: a floor plus a Poisson rain of grains with a fast
 * attack and a random decay, at a low sample rate (it only modulates a gain). Seamless.
 */
export function flutterBuffer(ctx: BaseAudioContext, seconds: number, r: Rand, o: { rate: number; floor: number; decay: [number, number]; power: number }): AudioBuffer {
  const sr = 8000, n = Math.round(seconds * sr)
  const b = ctx.createBuffer(1, n, sr)
  const d = b.getChannelData(0)
  let t = 0
  while (t < seconds) {
    // the rain itself comes in gusts: the local rate wanders
    const local = o.rate * (0.35 + 1.3 * vnoise(t * 0.6, 17))
    t += -Math.log(1 - r()) / local
    const a = Math.pow(r(), o.power)
    const tau = range(r, o.decay[0], o.decay[1]) * sr
    const s0 = Math.floor(t * sr), att = Math.max(1, Math.floor(0.004 * sr))
    const len = Math.floor(tau * 5)
    for (let k = 0; k < len; k++) {
      const env = k < att ? k / att : Math.exp(-(k - att) / tau)
      d[(s0 + k) % n] += a * env
    }
  }
  let mx = 0
  for (let i = 0; i < n; i++) mx = Math.max(mx, d[i])
  for (let i = 0; i < n; i++) d[i] = o.floor + (1 - o.floor) * Math.min(1, d[i] / (mx * 0.7))
  return b
}

/**
 * Burning wood: a stereo bed of tiny crackles — most barely there, a few sharp — whose rate itself
 * flares and settles. Each crackle is a decaying, first-differenced noise burst (bright, no low end),
 * some with a short resinous ring.
 */
export function crackleBuffer(ctx: BaseAudioContext, seconds: number, r: Rand, seed: number): AudioBuffer {
  const sr = ctx.sampleRate, n = Math.round(seconds * sr)
  const b = ctx.createBuffer(2, n, sr)
  const L = b.getChannelData(0), R = b.getChannelData(1)
  let t = 0
  while (t < seconds) {
    const rate = 26 * (0.25 + 1.5 * Math.pow(vnoise(t * 0.9, seed), 2))
    t += -Math.log(1 - r()) / rate
    const a = 0.03 + 0.97 * Math.pow(r(), 5)
    const len = Math.floor(range(r, 0.0003, 0.0035) * sr)
    const tau = len / 4
    const rise = 0.00006 * sr
    const ring = r() < 0.25 ? range(r, 2200, 6500) : 0
    const ang = Math.PI / 4 + gauss(r) * 0.5
    const gl = Math.cos(ang), gr = Math.sin(ang)
    const s0 = Math.floor(t * sr)
    let prev = 0
    const total = ring ? len + Math.floor(0.012 * sr) : len
    for (let k = 0; k < total; k++) {
      let v = 0
      // a wood crackle rises in ~0.1 ms, not one sample (a one-sample edge reads as a digital click)
      if (k < len) { const x = gauss(r) * Math.exp(-k / tau) * (1 - Math.exp(-k / rise)); v = x - prev * 0.7; prev = x }
      if (ring) v += Math.sin((2 * Math.PI * ring * k) / sr) * Math.exp(-k / (0.0025 * sr)) * 0.5
      const i = (s0 + k) % n
      L[i] += v * a * gl
      R[i] += v * a * gr
    }
  }
  normalise(b, 0.9)
  return b
}

/** quantise a carrier so a whole number of cycles fits the loop (phase-continuous at the seam) */
const loopHz = (f: number, n: number, sr: number): number => (Math.max(1, Math.round((f * n) / sr)) * sr) / n

/**
 * Night insects: field crickets (3–4 pulse chirps on a ~4–5 kHz carrier, each at its own tempo,
 * the odd chirp skipped) and one or two distant tree-crickets (a soft continuous trill near 2.8 kHz).
 */
export function cricketBuffer(ctx: BaseAudioContext, seconds: number, r: Rand, count: number): AudioBuffer {
  const sr = ctx.sampleRate, n = Math.round(seconds * sr)
  const b = ctx.createBuffer(2, n, sr)
  const L = b.getChannelData(0), R = b.getChannelData(1)
  for (let c = 0; c < count; c++) {
    const near = r()
    const amp = 0.12 + 0.88 * near * near
    const ang = r() * Math.PI / 2
    const gl = Math.cos(ang), gr = Math.sin(ang)
    const f = range(r, 3900, 5100)
    const chirps = Math.max(1, Math.round(seconds / range(r, 0.45, 0.85)))
    const pulses = r() < 0.6 ? 3 : 4
    const pr = range(r, 24, 34)
    const pd = Math.floor(sr * range(r, 0.011, 0.017))
    for (let k = 0; k < chirps; k++) {
      if (r() < 0.08) continue
      const a = amp * range(r, 0.8, 1.1)
      const t0 = Math.floor((k * n) / chirps + gauss(r) * 0.006 * sr)
      for (let p = 0; p < pulses; p++) {
        const ps = t0 + Math.floor((p * sr) / pr)
        const pa = a * (p === pulses - 1 ? 0.75 : 1)
        for (let s = 0; s < pd; s++) {
          const e = Math.sin((Math.PI * s) / pd) ** 2
          const ph = (2 * Math.PI * f * (ps + s)) / sr
          const v = (Math.sin(ph) + 0.12 * Math.sin(2 * ph)) * e * pa
          const i = (((ps + s) % n) + n) % n
          L[i] += v * gl
          R[i] += v * gr
        }
      }
    }
  }
  // a distant tree-cricket trill: continuous, so its carrier and pulse train are loop-quantised
  const trills = count > 4 ? 2 : 1
  for (let c = 0; c < trills; c++) {
    const f = loopHz(range(r, 2600, 3000), n, sr)
    const pr = loopHz(range(r, 38, 52), n, sr)
    const m = Math.max(1, Math.round(range(r, 1, 3)))
    const a = 0.1 + 0.06 * r()
    const ang = r() * Math.PI / 2
    const gl = Math.cos(ang), gr = Math.sin(ang)
    for (let i = 0; i < n; i++) {
      const pulse = Math.max(0, Math.sin((2 * Math.PI * pr * i) / sr)) ** 2
      const swell = 0.65 + 0.35 * Math.cos((2 * Math.PI * m * i) / n)
      const v = Math.sin((2 * Math.PI * f * i) / sr) * pulse * swell * a
      L[i] += v * gl
      R[i] += v * gr
    }
  }
  normalise(b, 0.8)
  return b
}

/**
 * A pond chorus: chorus frogs (a rising comb of 10–18 pulses — "crrreeek") and spring peepers
 * (a short upslurred "peep"), each frog at its own place, pitch and irregular tempo.
 */
export function frogBuffer(ctx: BaseAudioContext, seconds: number, r: Rand, count: number): AudioBuffer {
  const sr = ctx.sampleRate, n = Math.round(seconds * sr)
  const b = ctx.createBuffer(2, n, sr)
  const L = b.getChannelData(0), R = b.getChannelData(1)
  const write = (i: number, v: number, gl: number, gr: number): void => { const j = ((i % n) + n) % n; L[j] += v * gl; R[j] += v * gr }
  for (let c = 0; c < count; c++) {
    const near = r()
    const amp = 0.15 + 0.85 * near * near
    const ang = r() * Math.PI / 2
    const gl = Math.cos(ang), gr = Math.sin(ang)
    const peeper = r() < 0.4
    const f0 = peeper ? range(r, 2600, 3100) : range(r, 2200, 2900)
    const period = peeper ? range(r, 0.8, 1.4) : range(r, 1.0, 1.9)
    let t = r() * period
    while (t < seconds) {
      const s0 = Math.floor(t * sr)
      if (peeper) {
        const d = Math.floor(range(r, 0.09, 0.14) * sr)
        let ph = 0
        for (let s = 0; s < d; s++) {
          const u = s / d
          ph += (2 * Math.PI * f0 * (0.9 + 0.16 * u)) / sr
          const e = Math.sin(Math.PI * Math.min(1, u * 1.4)) ** 1.5 * (1 - u * 0.3)
          write(s0 + s, (Math.sin(ph) + 0.18 * Math.sin(2 * ph)) * e * amp, gl, gr)
        }
      } else {
        const pulses = Math.floor(range(r, 10, 18))
        let pt = 0
        for (let p = 0; p < pulses; p++) {
          const u = p / pulses
          const pd = Math.floor(0.007 * sr)
          const f = f0 * (0.92 + 0.12 * u)
          for (let s = 0; s < pd; s++) {
            const e = Math.sin((Math.PI * s) / pd) ** 2 * (0.55 + 0.45 * u)
            const ph = (2 * Math.PI * f * s) / sr
            write(s0 + pt + s, (Math.sin(ph) + 0.35 * Math.sin(2 * ph + 0.5)) * e * amp, gl, gr)
          }
          pt += Math.floor(sr / (16 + 8 * u))
        }
      }
      t += period * range(r, 0.7, 1.35)
    }
  }
  normalise(b, 0.8)
  return b
}

/**
 * The valley's air: early reflections off near trees and rock, a diffuse tail that darkens as it
 * decays, and two far, smeared echoes off the valley walls.
 */
export function reverbIR(ctx: BaseAudioContext, seconds: number, r: Rand): AudioBuffer {
  const sr = ctx.sampleRate, n = Math.round(seconds * sr)
  const b = ctx.createBuffer(2, n, sr)
  const echoes = [range(r, 0.38, 0.52), range(r, 0.78, 1.05)]
  for (let c = 0; c < 2; c++) {
    const d = b.getChannelData(c)
    let lp = 0
    for (let i = 0; i < n; i++) {
      const t = i / sr
      const tail = Math.exp(-t / 0.42) * Math.min(1, t / 0.012)
      // one-pole lowpass whose cutoff falls with time: the tail loses its air first
      const k = Math.min(0.95, 0.12 + t * 0.9)
      lp = lp * k + gauss(r) * (1 - k)
      d[i] = lp * tail * 2.2
    }
    for (let e = 0; e < 9; e++) {
      const i = Math.floor(range(r, 0.008, 0.11) * sr)
      d[i] += (r() < 0.5 ? -1 : 1) * range(r, 0.15, 0.5) * (1 - i / (0.12 * sr))
    }
    for (const et of echoes) {
      const s0 = Math.floor((et + (c ? 0.023 : 0)) * sr), len = Math.floor(0.09 * sr)
      let p = 0
      for (let k = 0; k < len && s0 + k < n; k++) { p = p * 0.85 + gauss(r) * 0.15; d[s0 + k] += p * Math.sin((Math.PI * k) / len) * 0.9 * (et < 0.6 ? 1 : 0.6) }
    }
  }
  return b
}

function normalise(b: AudioBuffer, peak: number): void {
  let mx = 1e-9
  for (let c = 0; c < b.numberOfChannels; c++) { const d = b.getChannelData(c); for (let i = 0; i < d.length; i++) mx = Math.max(mx, Math.abs(d[i])) }
  const g = peak / mx
  for (let c = 0; c < b.numberOfChannels; c++) { const d = b.getChannelData(c); for (let i = 0; i < d.length; i++) d[i] *= g }
}

/** harmonic timbres: a bird's near-pure whistle, the owl's hoot, the loon's wail, a frog's twang */
export function waves(ctx: BaseAudioContext): Record<'bird' | 'owl' | 'loon' | 'twang' | 'raven', PeriodicWave> {
  const w = (h: number[]): PeriodicWave => {
    const real = new Float32Array(h.length + 1), imag = new Float32Array(h.length + 1)
    h.forEach((a, i) => { imag[i + 1] = a })
    return ctx.createPeriodicWave(real, imag)
  }
  return {
    bird: w([1, 0.07, 0.025]),
    owl: w([1, 0.22, 0.07, 0.03]),
    loon: w([1, 0.62, 0.38, 0.24, 0.13, 0.08, 0.05, 0.03]),
    twang: w([1, 0.6, 0.45, 0.3, 0.18, 0.1]),
    raven: w([1, 0.8, 0.7, 0.6, 0.5, 0.45, 0.4, 0.3, 0.25, 0.2, 0.15, 0.1]),
  }
}
