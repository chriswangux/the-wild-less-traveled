/**
 * The soundscape graph, on any BaseAudioContext (the live one, or an OfflineAudioContext for clips).
 *
 *   beds & voices → layer buses ─┬──────────────────────────────→ sum → highpass 30 → fog lowpass
 *                                └→ reverb sends → convolver → return ┘    → M/S width → soft limiter
 *                                                                           → fade → analyser → out
 *
 * Continuous beds (wind, canopy, lake, fire, insects, frogs) are looped noise/synth buffers shaped
 * by filters whose parameters follow the mix at ~12 Hz (setTargetAtTime, never a jump). One-shot
 * voices (laps, knocks, pops, birds, owl, loon, frog twangs, drips) are scheduled with a short
 * lookahead from Poisson processes whose rates are the mix's, each placed in the world and panned
 * from the camera. Built in stages with yields so enabling never stalls a frame for long.
 */
import { blankDrivers, gustAt, type Drivers } from './drivers'
import { getLevels, LAYERS, type LayerId, type Levels } from './levels'
import { blankMix, mix, type Mix } from './mix'
import { crackleBuffer, cricketBuffer, flutterBuffer, frogBuffer, noiseBuffer, range, reverbIR, rng, vnoise, waves, type Rand } from './noise'
import { bird, drip, hiss, knock, lap, loon, owl, pop, SPECIES, twang, type Done, type Kit, type Species } from './voices'

/** loudness calibration: brings a typical scene to roughly −24 LUFS at master 0.8 (measured, see CLAUDE.md) */
const CAL = 1.0
const LOOKAHEAD = 0.35
const BIRD_CAP = 6
const VOICE_CAP = 24
const BIRDS = 10

/** seconds between songs within a bout, per species, at full activity */
const SONG: Record<Species, number> = { chickadee: 7, sparrow: 12, thrush: 6.5, junco: 6, robin: 4.2, woodpecker: 24, raven: 28, twitter: 9 }
/** how much of each layer goes to the valley's air */
const SEND: Record<LayerId, number> = { wind: 0, canopy: 0.05, lake: 0.12, fire: 0.12, birds: 0.55, insects: 0.18, frogs: 0.3, calls: 0.9 }

export type TriggerId = 'loon' | 'loon-tremolo' | 'owl' | 'bird' | `bird:${Species}` | 'flock' | 'frog' | 'pop' | 'hiss' | 'lap' | 'knock' | 'drip'
export const TRIGGERS: string[] = ['loon', 'loon-tremolo', 'owl', 'bird', ...SPECIES.map((s) => `bird:${s}`), 'flock', 'frog', 'pop', 'hiss', 'lap', 'knock', 'drip']

type Ev = 'lap' | 'pop' | 'hiss' | 'flock' | 'owl' | 'loon' | 'frog' | 'drip'
interface Bird { x: number; y: number; z: number; sp: Species; p: number; tempo: number; next: number; left: number }

const yieldFrame = (): Promise<void> => new Promise((r) => setTimeout(r, 0))
const clamp = (x: number, a: number, b: number): number => Math.min(b, Math.max(a, x))
const expo = (r: Rand, rate: number): number => -Math.log(1 - r() * 0.9999) / rate

export class Soundscape {
  readonly out: GainNode
  readonly analyser: AnalyserNode
  readonly mixNow: Mix = blankMix()
  readonly drivers: Drivers = blankDrivers()
  private kit!: Kit
  private r: Rand
  private bus = {} as Record<LayerId, GainNode>
  private sum: GainNode
  private muffle: BiquadFilterNode
  private wet: GainNode
  private conv: ConvolverNode
  private widthA: GainNode[] = []
  private widthB: GainNode[] = []
  private masterG: GainNode
  // beds
  private windG!: GainNode; private windLp!: BiquadFilterNode; private windLp2!: BiquadFilterNode
  private whistleG: GainNode[] = []; private whistleBp: BiquadFilterNode[] = []
  private rumbleG!: GainNode
  private canopyG!: GainNode; private canopyLp!: BiquadFilterNode
  private lakeG!: GainNode; private lakePan!: StereoPannerNode; private washG!: GainNode
  private fireIn!: GainNode; private fireAir!: BiquadFilterNode; private firePan!: StereoPannerNode
  private insectG: GainNode[] = []
  private frogG!: GainNode; private frogPan!: StereoPannerNode
  // scheduling
  private next: Record<Ev, number> = { lap: Infinity, pop: Infinity, hiss: Infinity, flock: Infinity, owl: Infinity, loon: Infinity, frog: Infinity, drip: Infinity }
  private birds: Bird[] = []
  private birdEnds = new Float64Array(BIRD_CAP)
  /** ground height at (x, z), negative over water — set by whoever knows the terrain */
  land: ((x: number, z: number) => number) | null = null
  private voiceEnds = new Float64Array(VOICE_CAP)
  private first = true
  private seed: number
  private bandBuf: Float32Array<ArrayBuffer>
  readonly bandOut = new Float32Array(3)
  /** last time each layer was heard from (for state()) */
  readonly lastEvent: Record<string, number> = {}
  /** how many of each event have sounded since the graph was built (QA: a dawn chorus should out-sing noon) */
  readonly counts: Record<string, number> = {}
  private mark(id: string, t: number): void { this.lastEvent[id] = t; this.counts[id] = (this.counts[id] ?? 0) + 1 }
  ready = false

  private constructor(readonly ctx: BaseAudioContext, seed: number, dest: AudioNode) {
    this.seed = seed
    this.r = rng(seed * 31 + 7)
    const c = ctx
    this.sum = c.createGain()
    const hp = c.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 30; hp.Q.value = 0.6
    this.muffle = c.createBiquadFilter(); this.muffle.type = 'lowpass'; this.muffle.frequency.value = 17000; this.muffle.Q.value = 0.5
    // M/S width as a 2×2 matrix: L' = aL + bR, R' = bL + aR, a = (1+w)/2, b = (1−w)/2
    const split = c.createChannelSplitter(2), merge = c.createChannelMerger(2)
    for (let i = 0; i < 2; i++) { this.widthA.push(c.createGain()); this.widthB.push(c.createGain()) }
    split.connect(this.widthA[0], 0).connect(merge, 0, 0)
    split.connect(this.widthB[0], 1).connect(merge, 0, 0)
    split.connect(this.widthA[1], 1).connect(merge, 0, 1)
    split.connect(this.widthB[1], 0).connect(merge, 0, 1)
    this.widthA.forEach((g) => (g.gain.value = 1)); this.widthB.forEach((g) => (g.gain.value = 0))
    this.masterG = c.createGain(); this.masterG.gain.value = 0
    // a soft knee rather than a compressor: transparent below −6 dBFS, never above ≈ −1.9 dBFS
    const lim = c.createWaveShaper()
    const N = 2049, curve = new Float32Array(N)
    for (let i = 0; i < N; i++) {
      const x = (i / (N - 1)) * 2 - 1, a = Math.abs(x)
      curve[i] = Math.sign(x) * (a < 0.5 ? a : 0.5 + 0.31 * Math.tanh((a - 0.5) / 0.31))
    }
    lim.curve = curve; lim.oversample = '2x'
    this.out = c.createGain(); this.out.gain.value = 0
    this.analyser = c.createAnalyser(); this.analyser.fftSize = 512; this.analyser.smoothingTimeConstant = 0.6
    this.bandBuf = new Float32Array(this.analyser.frequencyBinCount)
    this.sum.connect(hp).connect(this.muffle).connect(split)
    merge.connect(this.masterG).connect(lim).connect(this.out).connect(this.analyser)
    this.out.connect(dest)
    this.conv = c.createConvolver()
    this.wet = c.createGain(); this.wet.gain.value = 0
    this.conv.connect(this.wet).connect(this.sum)
    for (const id of LAYERS) {
      const b = c.createGain(); b.gain.value = 0
      b.connect(this.sum)
      if (SEND[id] > 0) { const s = c.createGain(); s.gain.value = SEND[id]; b.connect(s).connect(this.conv) }
      this.bus[id] = b
    }
  }

  /** build the graph and its buffers (yielding between the heavy ones) */
  static async create(ctx: BaseAudioContext, o: { seed?: number; dest?: AudioNode; yields?: boolean } = {}): Promise<Soundscape> {
    const s = new Soundscape(ctx, o.seed ?? 11, o.dest ?? ctx.destination)
    await s.build(o.yields !== false)
    return s
  }

  private async build(yields: boolean): Promise<void> {
    const c = this.ctx, r = rng(this.seed)
    const y = yields ? yieldFrame : async (): Promise<void> => {}
    const bedNoise = noiseBuffer(c, 9.7, 2, r)
    this.kit = { ctx: c, noise: noiseBuffer(c, 5.3, 1, r), waves: waves(c), r: this.r }
    const loop = (b: AudioBuffer, at = 0): AudioBufferSourceNode => {
      const s = c.createBufferSource(); s.buffer = b; s.loop = true; s.start(c.currentTime, at % b.duration); return s
    }
    const biq = (type: BiquadFilterType, f: number, q = 0.7): BiquadFilterNode => { const b = c.createBiquadFilter(); b.type = type; b.frequency.value = f; b.Q.value = q; return b }
    const g0 = (v = 0): GainNode => { const g = c.createGain(); g.gain.value = v; return g }

    // ── wind: a low, breathing bed; whistling resonances and a ground rumble when exposed
    this.windLp = biq('lowpass', 400, 0.5); this.windLp2 = biq('lowpass', 400, 0.5); this.windG = g0()
    loop(bedNoise, 0).connect(this.windLp).connect(this.windLp2).connect(this.windG).connect(this.bus.wind)
    for (let i = 0; i < 2; i++) {
      const bp = biq('bandpass', 900, 22), g = g0(), p = c.createStereoPanner(); p.pan.value = i ? 0.55 : -0.5
      loop(bedNoise, 3.1 + i * 2.7).connect(bp).connect(g).connect(p).connect(this.bus.wind)
      this.whistleBp.push(bp); this.whistleG.push(g)
    }
    this.rumbleG = g0()
    loop(bedNoise, 6.2).connect(biq('lowpass', 70, 0.7)).connect(biq('lowpass', 90, 0.5)).connect(this.rumbleG).connect(this.bus.wind)
    await y()

    // ── canopy: leaves and needles, each side fluttering on its own gusts
    this.canopyG = g0()
    const csplit = c.createChannelSplitter(2), cmerge = c.createChannelMerger(2)
    // needles hush, broad leaves patter: a soft band whose top opens as a gust arrives
    this.canopyLp = biq('lowpass', 3000, 0.4)
    loop(bedNoise, 1.7).connect(biq('highpass', 420, 0.5)).connect(this.canopyLp).connect(biq('lowpass', 9000, 0.5)).connect(csplit)
    for (let ch = 0; ch < 2; ch++) {
      const am = g0(0)
      csplit.connect(am, ch).connect(cmerge, 0, ch)
      loop(flutterBuffer(c, 13.1 + ch * 4.3, r, { rate: 38, floor: 0.12, decay: [0.02, 0.14], power: 1.6 })).connect(am.gain)
      await y()
    }
    cmerge.connect(this.canopyG).connect(this.bus.canopy)

    // ── the lake: a lapping swell at the shore (panned towards the water) and a far, wide wash
    this.lakeG = g0(); this.lakePan = c.createStereoPanner()
    const swell = g0(0)
    loop(bedNoise, 4.4).connect(biq('bandpass', 420, 0.7)).connect(biq('lowpass', 1300, 0.6)).connect(swell).connect(this.lakeG).connect(this.lakePan).connect(this.bus.lake)
    loop(flutterBuffer(c, 17.9, r, { rate: 0.9, floor: 0.25, decay: [0.5, 1.6], power: 1 })).connect(swell.gain)
    this.washG = g0()
    loop(bedNoise, 8.8).connect(biq('lowpass', 520, 0.5)).connect(biq('highpass', 90, 0.5)).connect(this.washG).connect(this.bus.lake)
    await y()

    // ── the fire: a low roar of flame, two crackle beds of different lengths, pops and hiss on top
    this.fireIn = g0(1); this.fireAir = biq('lowpass', 16000, 0.5); this.firePan = c.createStereoPanner()
    this.fireIn.connect(this.fireAir).connect(this.firePan).connect(this.bus.fire)
    const roar = g0(0)
    loop(bedNoise, 2.3).connect(biq('lowpass', 380, 0.6)).connect(biq('highpass', 60, 0.5)).connect(roar).connect(this.fireIn)
    loop(flutterBuffer(c, 11.3, r, { rate: 2.2, floor: 0.35, decay: [0.15, 0.6], power: 1 })).connect(roar.gain)
    for (const [sec, seed, lvl] of [[7.3, 3, 0.9], [11.9, 9, 0.6]] as const) {
      const g = g0(lvl)
      loop(crackleBuffer(c, sec, r, seed)).connect(biq('highpass', 700, 0.5)).connect(g).connect(this.fireIn)
      await y()
    }

    // ── night insects: two cricket beds of co-prime lengths, so the ensemble never visibly repeats
    for (const [sec, n] of [[13.7, 7], [9.1, 4]] as const) {
      const g = g0()
      loop(cricketBuffer(c, sec, r, n)).connect(g).connect(this.bus.insects)
      this.insectG.push(g)
      await y()
    }
    // ── frogs at the water's edge
    this.frogG = g0(); this.frogPan = c.createStereoPanner()
    loop(frogBuffer(c, 17.3, r, 9)).connect(this.frogG).connect(this.frogPan).connect(this.bus.frogs)
    await y()
    this.conv.buffer = reverbIR(c, 2.6, r)
    for (let i = 0; i < BIRDS; i++) this.birds.push({ x: 0, y: 0, z: 0, sp: 'robin', p: 1, tempo: 1, next: Infinity, left: 0 })
    this.ready = true
  }

  /** fade the whole soundscape in or out (seconds), from wherever it is now */
  fadeTo(v: number, seconds: number): void {
    const t = this.ctx.currentTime, g = this.out.gain
    g.cancelScheduledValues(t)
    g.setValueAtTime(g.value, t)
    g.linearRampToValueAtTime(v, t + Math.max(0.01, seconds))
  }

  /** follow the scene: recompute the mix, move every parameter towards it, schedule the next voices */
  update(d: Drivers, L: Levels = getLevels(), now = this.ctx.currentTime): void {
    if (!this.ready) return
    Object.assign(this.drivers, d)
    const m = mix(d, L, this.mixNow)
    const tau = this.first ? 0 : 0.25
    const set = (p: AudioParam, v: number, k = tau): void => {
      if (!Number.isFinite(v)) return
      if (k <= 0) { p.cancelScheduledValues(now); p.setValueAtTime(v, now) } else p.setTargetAtTime(v, now, k)
    }
    const g = gustAt(now, this.seed), gl = gustAt(now - 0.7, this.seed)
    const right = (x: number, z: number): number => { const dx = x - d.x, dz = z - d.z, l = Math.hypot(dx, dz) || 1; return (dx * -d.fz + dz * d.fx) / l }

    set(this.masterG.gain, m.master * CAL, 0.15)
    const a = (1 + m.width) / 2, b = (1 - m.width) / 2
    for (let i = 0; i < 2; i++) { set(this.widthA[i].gain, a, 0.1); set(this.widthB[i].gain, b, 0.1) }
    set(this.muffle.frequency, m.muffle, 0.6)
    set(this.wet.gain, m.reverb * 0.32, 0.5)
    // wind
    set(this.bus.wind.gain, 1)
    set(this.windG.gain, m.wind * (0.5 + 0.75 * g) * 1.35)
    set(this.windLp.frequency, m.windLp * (0.75 + 0.6 * g))
    set(this.windLp2.frequency, m.windLp * (0.85 + 0.5 * g))
    for (let i = 0; i < 2; i++) {
      const wob = vnoise(now / (3.3 + i * 1.7), this.seed + 11 + i)
      set(this.whistleBp[i].frequency, (i ? 1180 : 760) * (0.85 + 0.35 * g + 0.15 * wob))
      set(this.whistleG[i].gain, m.wind * m.whistle * Math.pow(g, 1.6) * (0.4 + 0.6 * wob) * 1.1)
    }
    set(this.rumbleG.gain, m.wind * m.rumble * (0.4 + 0.8 * g) * 0.8)
    // canopy follows the gust a beat later (the air takes time to reach the trees)
    set(this.bus.canopy.gain, 1)
    set(this.canopyG.gain, m.canopy * (0.25 + 1.0 * gl * gl) * 0.34)
    set(this.canopyLp.frequency, 1700 + 4200 * gl * gl)
    // lake
    set(this.bus.lake.gain, m.lake)
    set(this.lakeG.gain, m.lakeBed * 0.5 * (0.6 + 0.4 * g))
    set(this.lakePan.pan, clamp(right(d.x + d.wx * 30, d.z + d.wz * 30) * 0.6, -1, 1))
    // the far wash breathes with the wind on the water: slow swells, never a flat hiss
    set(this.washG.gain, m.wash * 0.2 * (0.35 + 0.45 * vnoise(now / 6.5, this.seed + 5) + 0.35 * g))
    // fire
    set(this.bus.fire.gain, m.fire)
    set(this.fireAir.frequency, m.fireLp)
    set(this.firePan.pan, clamp(right(d.fireX, d.fireZ) * 0.85 * clamp(d.fireD / 5, 0, 1), -1, 1))
    // insects swell and thin a little on their own (temperature, the odd lull)
    set(this.bus.insects.gain, m.insects)
    set(this.insectG[0].gain, 0.42 * (0.7 + 0.3 * vnoise(now / 23, this.seed + 21)))
    set(this.insectG[1].gain, 0.3 * (0.5 + 0.5 * vnoise(now / 31, this.seed + 22)))
    set(this.bus.frogs.gain, m.frogs)
    set(this.frogG.gain, 0.45 * (0.6 + 0.4 * vnoise(now / 19, this.seed + 23)))
    set(this.frogPan.pan, clamp(right(d.x + d.wx * 60, d.z + d.wz * 60) * 0.5, -1, 1))
    set(this.bus.birds.gain, m.birds * 0.5)
    set(this.bus.calls.gain, m.calls)
    this.first = false
    this.schedule(d, m, now)
  }

  private poisson(key: Ev, rate: number, now: number, fire: (t: number) => void): void {
    const r = this.r
    if (rate < 1e-5) { this.next[key] = Infinity; return }
    if (this.next[key] === Infinity || this.next[key] - now > 4 / rate) this.next[key] = now + expo(r, rate)
    const horizon = now + LOOKAHEAD
    while (this.next[key] < horizon) {
      fire(Math.max(this.next[key], now + 0.03))
      this.next[key] += expo(r, rate)
    }
  }

  private schedule(d: Drivers, m: Mix, now: number): void {
    const r = this.r
    // lapping comes in little wave trains of 1–3
    this.poisson('lap', m.lapRate, now, (t) => {
      const n = 1 + Math.floor(r() * 3)
      let tt = t
      for (let i = 0; i < n; i++) {
        const ang = Math.atan2(d.wz, d.wx) + (r() - 0.5) * 1.6, dist = Math.max(2, d.shore) + range(r, 1, 8)
        this.place(this.bus.lake, d, d.x + Math.cos(ang) * dist, 0, d.z + Math.sin(ang) * dist, 0.9, 8, (o) => lap(this.kit, o, tt, m.lapSize * range(r, 0.45, 1)))
        if (m.knock > 0.05 && r() < 0.65 * m.knock) this.place(this.bus.lake, d, d.canoeX, 0.3, d.canoeZ, m.knock, 4, (o) => knock(this.kit, o, tt + range(r, 0.05, 0.2), range(r, 0.4, 1)))
        tt += range(r, 0.6, 1.5)
      }
      this.mark('lap', t)
    })
    if (m.fire > 1e-4) {
      this.poisson('pop', m.popRate, now, (t) => { this.voice(t + 0.12) && pop(this.kit, this.fireIn, t, range(r, 0.2, 1)); this.mark('pop', t) })
      this.poisson('hiss', m.hissRate, now, (t) => { this.voice(t + 3) && hiss(this.kit, this.fireIn, t); this.mark('hiss', t) })
    } else { this.next.pop = Infinity; this.next.hiss = Infinity }
    this.poisson('flock', m.flock * 0.3, now, (t) => {
      this.place(this.bus.birds, d, d.flockX + range(r, -30, 30), 110, d.flockZ + range(r, -30, 30), 1, 30, (o) => bird(this.kit, o, t, 'twitter', range(r, 0.92, 1.08), range(r, 0.9, 1.15)), true)
    })
    this.poisson('owl', m.owlRate, now, (t) => {
      this.call(d, 'owl', t)
      if (r() < 0.35) this.next.owl = Math.min(this.next.owl, t + range(r, 7, 14))
    })
    this.poisson('loon', m.loonRate, now, (t) => this.call(d, r() < 0.72 ? 'loon' : 'loon-tremolo', t))
    this.poisson('frog', m.frogRate, now, (t) => this.call(d, 'frog', t))
    this.poisson('drip', m.dripRate, now, (t) => this.call(d, 'drip', t))
    this.songbirds(d, m, now)
  }

  /** the resident birds: each one perched somewhere around the listener, singing in bouts */
  private songbirds(d: Drivers, m: Mix, now: number): void {
    const r = this.r, act = m.birdRate
    const active = Math.round(3 + 7 * clamp(act, 0, 1))
    const horizon = now + LOOKAHEAD
    for (let i = 0; i < this.birds.length; i++) {
      const b = this.birds[i]
      const far = Math.hypot(b.x - d.x, b.z - d.z) > 450
      if (b.next === Infinity || far) { this.perch(b, d, m); b.next = now + range(r, 0.5, 6) / Math.max(act, 0.05) }
      if (i >= active || act < 0.02) { if (b.next < horizon) b.next = horizon + range(r, 2, 10); continue }
      if (b.next >= horizon) continue
      const t = Math.max(b.next, now + 0.03)
      if (this.birdVoice(t)) { this.place(this.bus.birds, d, b.x, b.y, b.z, 1, 20, (o) => bird(this.kit, o, t, b.sp, b.p, b.tempo), true); this.mark('bird', t) }
      if (--b.left <= 0) {
        b.left = 3 + Math.floor(r() * 7)
        b.next = t + range(r, 18, 70) / Math.max(act, 0.05)
        if (r() < 0.35) this.perch(b, d, m)
      } else b.next = t + SONG[b.sp] * range(r, 0.65, 1.5) / Math.max(0.35, Math.sqrt(act)) / b.tempo
    }
  }

  private perch(b: Bird, d: Drivers, m: Mix): void {
    const r = this.r
    // a perch on land: a few tries round the listener, reaching further out when over the water
    let h = -1
    for (let k = 0; k < 6 && h < 0.5; k++) {
      const ang = r() * Math.PI * 2, dist = range(r, 34, 190) * (1 + k * 0.5)
      b.x = d.x + Math.cos(ang) * dist; b.z = d.z + Math.sin(ang) * dist
      h = this.land ? this.land(b.x, b.z) : d.ground
    }
    b.y = Math.max(h, 0) + range(r, 3, 18)
    const f = 1 - m.open, P = m.phases
    const w: [Species, number][] = [
      ['chickadee', 1 + f], ['thrush', (0.4 + 1.4 * f) * (1 + P.evening + P.dawn)], ['junco', 1], ['sparrow', 0.6 + (1 - f) * 1.4],
      ['robin', 0.8 + 1.6 * P.dawn], ['woodpecker', 0.25 + 0.5 * f], ['raven', 0.1 + 0.9 * m.high],
    ]
    let tot = 0; for (const [, x] of w) tot += x
    let pick = r() * tot
    b.sp = w[w.length - 1][0]
    for (const [s, x] of w) { if ((pick -= x) <= 0) { b.sp = s; break } }
    b.p = range(r, 0.93, 1.08); b.tempo = range(r, 0.9, 1.12); b.left = 2 + Math.floor(r() * 6)
  }

  private birdVoice(t: number): boolean {
    let slot = -1
    for (let i = 0; i < BIRD_CAP; i++) if (this.birdEnds[i] <= t) { slot = i; break }
    if (slot < 0) return false
    this.birdEnds[slot] = t + 4
    return true
  }

  private voice(end: number): boolean {
    const now = this.ctx.currentTime
    for (let i = 0; i < VOICE_CAP; i++) if (this.voiceEnds[i] <= now) { this.voiceEnds[i] = end; return true }
    return false
  }

  /** a voice at a place in the world: distance gain (1 at `ref` m), air absorption, a pan from the camera */
  private place(bus: AudioNode, d: Drivers, x: number, y: number, z: number, amp: number, ref: number, make: (o: AudioNode) => Done, air = false): Done | null {
    const c = this.ctx
    const dx = x - d.x, dy = y - d.y, dz = z - d.z
    const dist = Math.max(0.5, Math.hypot(dx, dy, dz)), flat = Math.hypot(dx, dz) || 1
    const side = (dx * -d.fz + dz * d.fx) / flat, front = (dx * d.fx + dz * d.fz) / flat
    const g = c.createGain(); g.gain.value = amp * Math.min(1, ref / dist)
    const p = c.createStereoPanner(); p.pan.value = clamp(side * 0.92 * Math.min(1, dist / 3), -1, 1)
    let head: AudioNode = g
    if (air || dist > 40) {
      const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.Q.value = 0.5
      lp.frequency.value = clamp(16000 * Math.exp(-dist / 260), 1800, 16000) * (front < -0.3 ? 0.65 : 1)
      lp.connect(g); head = lp
    }
    g.connect(p).connect(bus)
    const done = make(head)
    if (!this.voice(done.end)) { /* over the cap: it still plays, but we stop counting */ }
    done.tail.onended = () => p.disconnect()
    return done
  }

  private call(d: Drivers, id: 'owl' | 'loon' | 'loon-tremolo' | 'frog' | 'drip', t: number): Done | null {
    const r = this.r
    this.mark(id, t)
    if (id === 'owl') {
      const ang = r() * Math.PI * 2, dist = range(r, 160, 420)
      return this.place(this.bus.calls, d, d.x + Math.cos(ang) * dist, d.ground + 15, d.z + Math.sin(ang) * dist, 1, 60, (o) => owl(this.kit, o, t), true)
    }
    if (id === 'loon' || id === 'loon-tremolo') {
      // out on the open water, beyond the shore in the direction of the lake
      const ang = Math.atan2(d.wz, d.wx) + (r() - 0.5) * 1.2, dist = d.shore + range(r, 180, 650)
      return this.place(this.bus.calls, d, d.x + Math.cos(ang) * dist, 0.5, d.z + Math.sin(ang) * dist, 0.42, 140, (o) => loon(this.kit, o, t, id === 'loon' ? 'wail' : 'tremolo'), true)
    }
    if (id === 'frog') {
      const ang = Math.atan2(d.wz, d.wx) + (r() - 0.5) * 1.8, dist = d.shore + range(r, 2, 30)
      return this.place(this.bus.frogs, d, d.x + Math.cos(ang) * dist, 0, d.z + Math.sin(ang) * dist, 1, 18, (o) => twang(this.kit, o, t), true)
    }
    const ang = r() * Math.PI * 2, dist = range(r, 2, 14)
    return this.place(this.bus.canopy, d, d.x + Math.cos(ang) * dist, d.y + 2, d.z + Math.sin(ang) * dist, 1.4, 4, (o) => drip(this.kit, o, t))
  }

  /** play one voice now, through its own layer, for QA and agents */
  trigger(id: string): { id: string; at: number; end: number } {
    if (!this.ready) throw new Error('the soundscape is still building')
    const d = this.drivers, t = this.ctx.currentTime + 0.05, r = this.r
    let done: Done | null = null
    if (id === 'loon' || id === 'loon-tremolo' || id === 'owl' || id === 'frog' || id === 'drip') done = this.call(d, id, t)
    else if (id === 'bird' || id.startsWith('bird:')) {
      const sp = (id === 'bird' ? SPECIES[Math.floor(r() * (SPECIES.length - 1))] : id.slice(5)) as Species
      if (!SPECIES.includes(sp)) throw new Error(`unknown bird "${sp}" — species: ${SPECIES.join(', ')}`)
      const ang = r() * Math.PI * 2, dist = range(r, 20, 50)
      done = this.place(this.bus.birds, d, d.x + Math.cos(ang) * dist, d.ground + 8, d.z + Math.sin(ang) * dist, 1, 20, (o) => bird(this.kit, o, t, sp, range(r, 0.95, 1.05), 1), true)
    } else if (id === 'flock') done = this.place(this.bus.birds, d, d.x + 30, d.y + 40, d.z, 1, 30, (o) => bird(this.kit, o, t, 'twitter', 1, 1), true)
    else if (id === 'pop') done = pop(this.kit, this.fireIn, t, 1)
    else if (id === 'hiss') done = hiss(this.kit, this.fireIn, t)
    else if (id === 'lap') done = this.place(this.bus.lake, d, d.x + d.wx * Math.max(3, d.shore), 0, d.z + d.wz * Math.max(3, d.shore), 1, 8, (o) => lap(this.kit, o, t, 1))
    else if (id === 'knock') done = this.place(this.bus.lake, d, d.x + 2, 0, d.z, 1, 4, (o) => knock(this.kit, o, t, 1))
    else throw new Error(`unknown sound "${id}" — valid: ${TRIGGERS.join(', ')}`)
    this.mark(id, t)
    return { id, at: +t.toFixed(3), end: +(done?.end ?? t).toFixed(3) }
  }

  /** three loudness bands (low / mid / high, 0–1) for the toggle's glyph; reuses its buffers */
  bands(): Float32Array {
    const a = this.analyser, f = this.bandBuf
    a.getFloatFrequencyData(f)
    const n = f.length, hz = this.ctx.sampleRate / 2 / n
    const edges = [0, 400, 2500, 12000]
    for (let b = 0; b < 3; b++) {
      let s = 0, k = 0
      for (let i = Math.floor(edges[b] / hz); i < Math.min(n, Math.ceil(edges[b + 1] / hz)); i++) { s += Math.pow(10, f[i] / 10); k++ }
      const db = 10 * Math.log10(s / Math.max(1, k) + 1e-12)
      this.bandOut[b] = clamp((db + 95) / 55, 0, 1)
    }
    return this.bandOut
  }

  /** the live layer gains (each layer's bus × its bed), for state() */
  layerGains(): Record<LayerId, number> {
    const m = this.mixNow
    return {
      wind: +m.wind.toFixed(3), canopy: +m.canopy.toFixed(3), lake: +(m.lake * Math.max(m.lakeBed, m.wash, m.lapSize)).toFixed(3),
      fire: +m.fire.toFixed(3), birds: +(m.birds * Math.min(1, m.birdRate + m.flock)).toFixed(3), insects: +m.insects.toFixed(3),
      frogs: +m.frogs.toFixed(3), calls: +(m.calls * Math.min(1, (m.owlRate + m.loonRate) * 100)).toFixed(3),
    }
  }
}

// ───────────────────────────── offline clips ─────────────────────────────

/**
 * Render the mix for fixed drivers (a scene sampled from the page) into a 16-bit stereo WAV, with
 * the same graph and the same scheduler stepped every ~0.1 s. `events` force one-shots at times.
 */
export async function renderClip(d: Drivers, o: { seconds: number; levels?: Levels; seed?: number; events?: { t: number; id: string }[]; sampleRate?: number; land?: (x: number, z: number) => number }): Promise<{ wav: string; peak: number; layers: Record<LayerId, number>; mix: Record<string, number>; counts: Record<string, number> }> {
  const sr = o.sampleRate ?? 48000
  const ctx = new OfflineAudioContext(2, Math.round(o.seconds * sr), sr)
  const s = await Soundscape.create(ctx, { seed: o.seed ?? 11, yields: false })
  s.land = o.land ?? null
  const L = o.levels ?? getLevels()
  const step = (128 * 38) / sr
  const ev = [...(o.events ?? [])].sort((a, b) => a.t - b.t)
  s.update(d, L, 0)
  s.out.gain.setValueAtTime(0, 0)
  s.out.gain.linearRampToValueAtTime(1, 0.8)
  s.out.gain.setValueAtTime(1, o.seconds - 0.8)
  s.out.gain.linearRampToValueAtTime(0, o.seconds - 0.02)
  for (let k = 1; k * step < o.seconds - 0.05; k++) {
    const t = k * step
    ctx.suspend(t).then(() => {
      s.update(d, L, t)
      while (ev.length && ev[0].t <= t + step) s.trigger(ev.shift()!.id)
      return ctx.resume()
    })
  }
  const buf = await ctx.startRendering()
  const m = s.mixNow
  const mixOut: Record<string, number> = {}
  for (const k of Object.keys(m) as (keyof Mix)[]) if (typeof m[k] === 'number') mixOut[k] = +(m[k] as number).toFixed(4)
  for (const [k, v] of Object.entries(m.phases)) mixOut[`phase_${k}`] = +v.toFixed(3)
  return { wav: wav16(buf), peak: peakOf(buf), layers: s.layerGains(), mix: mixOut, counts: { ...s.counts } }
}

function peakOf(b: AudioBuffer): number {
  let m = 0
  for (let c = 0; c < b.numberOfChannels; c++) { const d = b.getChannelData(c); for (let i = 0; i < d.length; i++) m = Math.max(m, Math.abs(d[i])) }
  return m
}

/** 24-bit PCM WAV, base64 (24 bits so the analysis sees the render, not dither) */
function wav16(b: AudioBuffer): string {
  const ch = b.numberOfChannels, n = b.length, bytes = 3
  const out = new Uint8Array(44 + n * ch * bytes)
  const v = new DataView(out.buffer)
  const str = (o: number, s: string): void => { for (let i = 0; i < s.length; i++) out[o + i] = s.charCodeAt(i) }
  str(0, 'RIFF'); v.setUint32(4, 36 + n * ch * bytes, true); str(8, 'WAVE'); str(12, 'fmt ')
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, ch, true); v.setUint32(24, b.sampleRate, true)
  v.setUint32(28, b.sampleRate * ch * bytes, true); v.setUint16(32, ch * bytes, true); v.setUint16(34, 24, true)
  str(36, 'data'); v.setUint32(40, n * ch * bytes, true)
  const data = [...Array(ch)].map((_, c) => b.getChannelData(c))
  let o = 44
  for (let i = 0; i < n; i++) for (let c = 0; c < ch; c++) {
    const x = Math.round(clamp(data[c][i], -1, 1) * 8388607)
    out[o] = x & 255; out[o + 1] = (x >> 8) & 255; out[o + 2] = (x >> 16) & 255; o += 3
  }
  let s = ''
  for (let i = 0; i < out.length; i += 0x8000) s += String.fromCharCode(...out.subarray(i, i + 0x8000))
  return btoa(s)
}
