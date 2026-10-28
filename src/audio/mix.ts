/**
 * The mix as a pure function: scene drivers + the panel's levels → every layer's target. No audio
 * here, so it is testable and the same numbers drive the live context and an offline render.
 * Every output is continuous in its inputs (smoothsteps and bumps, never thresholds).
 */
import type { Drivers } from './drivers'
import { sstep } from './drivers'
import type { Levels } from './levels'

/** a smooth hump that is 1 on [b, c] and 0 outside [a, d] */
const bump = (a: number, b: number, c: number, d: number, x: number): number => sstep(a, b, x) * (1 - sstep(c, d, x))

export interface Phases { night: number; dawn: number; day: number; dusk: number; midday: number; evening: number }

/** the day's acoustic phases from timeOfDay (0 midnight, 0.25 sunrise, 0.5 noon, 0.72 sunset) */
export function phases(t: number): Phases {
  return {
    night: 1 - bump(0.165, 0.235, 0.765, 0.84, t),
    dawn: bump(0.17, 0.225, 0.28, 0.36, t),
    day: bump(0.2, 0.27, 0.73, 0.8, t),
    dusk: bump(0.69, 0.75, 0.84, 0.9, t),
    midday: bump(0.37, 0.44, 0.56, 0.63, t),
    evening: bump(0.6, 0.67, 0.74, 0.79, t),
  }
}

export interface Mix {
  phases: Phases
  /** layer gains (linear, before the master) */
  wind: number; canopy: number; lake: number; fire: number; birds: number; insects: number; frogs: number; calls: number
  windLp: number; whistle: number; rumble: number
  lakeBed: number; wash: number; lapRate: number; lapSize: number; knock: number
  fireLp: number; popRate: number; hissRate: number
  /** bird songs per individual per minute (before species pace) and which habitats speak */
  birdRate: number; open: number; high: number; flock: number
  frogRate: number; owlRate: number; loonRate: number; dripRate: number
  muffle: number; reverb: number; width: number; master: number
}

export const blankMix = (): Mix => ({
  phases: phases(0.5), wind: 0, canopy: 0, lake: 0, fire: 0, birds: 0, insects: 0, frogs: 0, calls: 0,
  windLp: 400, whistle: 0, rumble: 0, lakeBed: 0, wash: 0, lapRate: 0, lapSize: 0, knock: 0,
  fireLp: 18000, popRate: 0, hissRate: 0, birdRate: 0, open: 0, high: 0, flock: 0,
  frogRate: 0, owlRate: 0, loonRate: 0, dripRate: 0, muffle: 18000, reverb: 0, width: 1, master: 0,
})

export function mix(d: Drivers, L: Levels, out: Mix): Mix {
  const P = phases(d.tod)
  out.phases = P
  const fog = Math.max(d.fog, Math.min(1, d.mist) * 0.12)
  const life = L.wildlife * (1 - 0.6 * d.fog)
  // altitude: how exposed the ear is (above the land, and how high the land is)
  const exposed = sstep(25, 260, d.above)
  const elev = sstep(120, 650, d.y)
  const high = Math.max(exposed * 0.6 + elev * 0.7, sstep(500, 1500, d.y))
  const inTrees = d.forest * (1 - sstep(4, 60, d.overCanopy))
  const windK = Math.sqrt(Math.min(3, Math.max(0.3, d.wind / 1.6)))

  out.high = Math.min(1, high)
  out.open = 1 - d.forest
  // wind: a soft bed everywhere, hollow and whistling high up, hushed in among the trees
  out.wind = L.wind * windK * (0.32 + 0.14 * out.high) * (1 - 0.45 * inTrees) * (1 + 0.15 * d.fog)
  out.windLp = 380 + 700 * out.high
  out.whistle = sstep(0.25, 0.9, out.high) * windK
  out.rumble = out.high * windK
  // the canopy: leaves and needles answer the gusts when trees are near the ear
  // beneath the crowns the rustle is overhead and softer than riding just above them
  out.canopy = L.canopy * windK * d.forest * (1 - sstep(20, 160, d.overCanopy)) * (0.6 + 0.4 * sstep(-14, 4, d.overCanopy)) * (1 - 0.3 * d.fog)

  // the lake: lapping at the shore, the canoe's hull, and a far wash that carries up the valley
  const near = 1 - sstep(4, 90, d.shore)
  const canoe = d.flat ? 0 : 1 - sstep(8, 45, d.canoeD)
  out.lapRate = (0.25 + 0.55 * near + 0.5 * canoe) * Math.min(2, windK) * Math.max(near, canoe)
  out.lapSize = Math.max(near, canoe) * (0.6 + 0.4 * windK)
  out.knock = canoe
  out.lakeBed = Math.max(near * 0.8, canoe)
  out.wash = (1 - sstep(60, 1400, d.shore)) * (1 - near * 0.6) * (1 - 0.6 * high)
  out.lake = L.lake * (1 - 0.5 * sstep(30, 300, d.above))

  // the fire: inverse distance from ~3 m, air takes its sparkle away with distance; it feels
  // closer at night, when it is the only light and nothing else competes
  const ref = 3.2
  const fd = Math.max(ref, d.fireD)
  const fireNear = d.flat ? 0 : (ref / fd) * (1 - sstep(400, 900, d.fireD))
  out.fire = L.fire * d.fire * fireNear * (1 + 0.6 * P.night) * 1.6
  out.fireLp = Math.max(700, 17000 * Math.exp(-d.fireD / 180))
  out.popRate = d.fire * (0.3 + 0.3 * P.night) * (fireNear > 0.002 ? 1 : 0)
  out.hissRate = d.fire * (fireNear > 0.002 ? 1 / 22 : 0)

  // birds: a dawn chorus, a lull at noon, an evening song, nothing at night; fewer up high
  const act = P.dawn * 1.0 + P.day * (0.5 - 0.26 * P.midday) + P.evening * 0.45
  out.birdRate = act * life * (1 - 0.8 * sstep(150, 600, d.above)) * (1 - 0.4 * elev)
  out.birds = L.birds * (1 - 0.55 * fog)
  out.flock = P.day * life * (1 - sstep(150, 500, d.flockD))

  // night: crickets from dusk in the grass (not on peaks, not over water), frogs near the lake
  const ground = (1 - sstep(40, 260, d.above)) * (1 - sstep(450, 900, d.y))
  out.insects = L.insects * P.night * ground * (0.4 + 0.6 * (1 - near * 0.5)) * Math.min(1.4, life) * (1 - 0.5 * d.fog)
  const pond = 1 - sstep(25, 420, d.shore)
  const frogNight = Math.max(P.night, P.dusk * 0.6)
  out.frogs = L.frogs * frogNight * pond * (1 - sstep(30, 200, d.above)) * Math.min(1.4, life)
  out.frogRate = frogNight * pond * life / 18
  // the calls: an owl from the woods by night, a loon over the lake at dusk and night — both rare
  out.calls = L.calls
  out.owlRate = P.night * (0.3 + 0.7 * d.forest) * life / 75
  const lakeWide = 1 - sstep(400, 2200, d.shore)
  out.loonRate = Math.max(P.dusk, P.night * 0.7, P.dawn * 0.3) * lakeWide * life / 150
  out.dripRate = d.fog * Math.max(0.2, d.forest) * 0.5

  out.muffle = 17000 * Math.pow(2600 / 17000, fog)
  // the valley answers more in the open and in the fog, less in the forest's soft litter
  out.reverb = 0.55 + 0.35 * out.open * (1 - high * 0.5) + 0.4 * fog
  out.width = L.width
  out.master = L.master
  return out
}
