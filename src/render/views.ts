/**
 * Scenic views: nine authored viewpoints of this valley. Each is composed against the world's fixed
 * landmarks — the lake at the origin, the hero horn NNE of it (≈ 180, −1300), the campfire on the
 * south shore and the canoe on the beach below it (both from the bake) — and resolved against the live heightfield, so a view stands on the
 * ground of whichever seed is showing.
 *
 * A view is an eye, a point it looks at, and a pivot distance: the free camera orbits a point that far
 * along the line of sight, so dragging from a view swings around what the view was framed on.
 */
import * as THREE from 'three'

export type ViewId = 'valley' | 'lakeshore' | 'peak' | 'ridgeline' | 'fog' | 'forest' | 'campfire' | 'canoe' | 'overview'

export interface Landmarks {
  heightAt(x: number, z: number): number
  fire: THREE.Vector3 | null
  /** the canoe on the shore (null before the first world, or on a seed with no beach for it) */
  canoe?: CanoeMark | null
  /** the director's opening frame (eye, look-at) — the home view */
  home: { eye: THREE.Vector3; look: THREE.Vector3 }
}

/** where the canoe lies: its middle, stern → bow (horizontal), the side its paddle leans on */
export interface CanoeMark { center: THREE.Vector3; dir: THREE.Vector3; side: THREE.Vector3; stern: THREE.Vector3; bow: THREE.Vector3 }

export interface ResolvedView { eye: THREE.Vector3; target: THREE.Vector3 }

interface ViewDef {
  id: ViewId
  label: string
  hint: string
  resolve(L: Landmarks): { eye: THREE.Vector3; look: THREE.Vector3; pivot: number }
}

const V = (x: number, y: number, z: number): THREE.Vector3 => new THREE.Vector3(x, y, z)
/** an eye standing `agl` metres above the land (or the water) at x, z */
const stand = (L: Landmarks, x: number, z: number, agl: number, floor = -Infinity): THREE.Vector3 =>
  V(x, Math.max(Math.max(L.heightAt(x, z), 0) + agl, floor), z)

const DEFS: ViewDef[] = [
  {
    id: 'valley', label: 'The Valley', hint: 'Home — the opening shot',
    resolve: (L) => ({ eye: L.home.eye.clone(), look: L.home.look.clone(), pivot: 650 }),
  },
  {
    id: 'lakeshore', label: 'Lakeshore', hint: 'The north shore, looking down-valley',
    // under the horn on the north bank, looking south over the whole lake and out of the cirque: the
    // water fills the foreground, the low southern hills leave a wide sky, and the sun and moon sit in it
    resolve: (L) => ({ eye: stand(L, 20, -170, 2.6), look: V(-40, 175, 1400), pivot: 380 }),
  },
  {
    id: 'peak', label: 'Hero Peak', hint: 'The horn’s south face, close',
    resolve: (L) => ({ eye: stand(L, -330, -560, 90, 560), look: V(175, 700, -1290), pivot: 760 }),
  },
  {
    id: 'ridgeline', label: 'Ridgeline', hint: 'Along the west arête',
    resolve: (L) => ({ eye: stand(L, -980, -330, 22), look: V(260, 120, 120), pivot: 700 }),
  },
  {
    id: 'fog', label: 'Valley Floor', hint: 'Low in the valley fog',
    // on the west shore at the fog's own level, looking level across the basin at the east wall
    resolve: (L) => ({ eye: stand(L, -330, 120, 4), look: V(520, 120, -360), pivot: 420 }),
  },
  {
    id: 'forest', label: 'Above the Forest', hint: 'Over the canopy, toward the lake',
    resolve: (L) => ({ eye: stand(L, 560, 820, 48), look: V(40, 20, 60), pivot: 520 }),
  },
  {
    id: 'campfire', label: 'Campfire', hint: 'The fire on the south shore',
    resolve: (L) => {
      const f = L.fire ?? V(27, 3, 313)
      const eye = stand(L, f.x - 4.2, f.z + 7.4, 1.75)
      const look = V(f.x + 0.6, f.y + 0.9, f.z - 2)
      return { eye, look, pivot: eye.distanceTo(look) }
    },
  },
  {
    id: 'canoe', label: 'Canoe', hint: 'Pulled up on the beach below the camp',
    // up the beach behind the stern, off the paddle's side: the hull lies in the lower third pointing
    // into the water, and the lake and the far range fill the rest. (A free eye is held ~2 m over the
    // land, so the frame is composed for that height, not a crouch.)
    resolve: (L) => {
      const c = L.canoe
      if (!c) {
        const f = L.fire ?? V(27, 3, 313)
        const eye = stand(L, f.x, f.z - 40, 2.2)
        return { eye, look: V(f.x, 2, f.z - 600), pivot: 60 }
      }
      const ex = c.center.x - c.dir.x * 11.5 + c.side.x * 3.8, ez = c.center.z - c.dir.z * 11.5 + c.side.z * 3.8
      const eye = stand(L, ex, ez, 4.4)
      const look = V(c.center.x + c.dir.x * 34 - c.side.x * 4, -3.4, c.center.z + c.dir.z * 34 - c.side.z * 4)
      return { eye, look, pivot: 17 }
    },
  },
  {
    id: 'overview', label: 'High Overview', hint: 'The whole cirque from above',
    resolve: (L) => ({ eye: V(-1150, 1750, 1650), look: V(120, 180, -420), pivot: 2400 }),
  },
]

export const VIEWS = DEFS.map(({ id, label, hint }) => ({ id, label, hint }))
export const VIEW_IDS = DEFS.map((d) => d.id)
export const HOME_VIEW: ViewId = 'valley'

export function resolveView(id: ViewId, L: Landmarks): ResolvedView {
  const d = DEFS.find((v) => v.id === id)
  if (!d) throw new Error(`unknown view "${id}" — valid: ${VIEW_IDS.join(', ')}`)
  const { eye, look, pivot } = d.resolve(L)
  const dir = look.clone().sub(eye)
  const reach = dir.length()
  dir.normalize()
  return { eye, target: eye.clone().addScaledVector(dir, Math.min(pivot, reach)) }
}
