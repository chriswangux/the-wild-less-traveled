import * as THREE from 'three'
import type { CameraRig } from './CameraRig'
import type { World } from './World'
import type { ViewId } from './views'
import { TrailNetwork, type MappedRoute, type MapPoint } from './TrailNetwork'

export const TRAVEL_MODES = ['guided', 'wayfinding', 'glide'] as const
export type TravelMode = typeof TRAVEL_MODES[number]
export type JourneyStatus = 'walking' | 'wayfinding' | 'gliding' | 'paused' | 'arrived' | 'interrupted'
export interface MapPlace extends MapPoint {
  id: string
  name: string
  description: string
  icon: 'fire' | 'water' | 'peak' | 'tree' | 'meadow' | 'canoe'
  walk: MapPoint
  view: ViewId | null
}
export interface MapJourney {
  place: MapPlace
  mode: TravelMode
  status: JourneyStatus
  route: MappedRoute | null
  remaining: number
  walkName: string
  glideEnd: THREE.Vector3 | null
}

const MODE_KEY = 'twlt-map-travel'
const TRAIL_PLACES: { trail: string; id: string; name: string; icon: MapPlace['icon']; view: ViewId | null; description: string }[] = [
  { trail: 'Shore Path', id: 'lakeshore', name: 'North Shore', icon: 'water', view: 'lakeshore', description: 'A quiet shore, looking down the length of the lake.' },
  { trail: 'Ridge Trail', id: 'ridgeline', name: 'Ridge Lookout', icon: 'peak', view: 'ridgeline', description: 'Follow the switchbacks to an open shoulder above the valley.' },
  { trail: 'Horn Approach', id: 'peak', name: 'Horn Approach', icon: 'peak', view: 'peak', description: 'The path ends at the col beneath the Horn, not on its summit.' },
  { trail: 'Forest Walk', id: 'forest', name: 'Old Forest', icon: 'tree', view: 'forest', description: 'Step beneath the canopy and let the valley grow quiet.' },
  { trail: 'Meadow Trail', id: 'meadow', name: 'Deer Meadow', icon: 'meadow', view: null, description: 'An open meadow reached by the footpath from camp.' },
]

export class FieldNavigation {
  private world: World | null = null
  private network: TrailNetwork | null = null
  private catalog: MapPlace[] = []
  private choice: string | null = null
  private current: MapJourney | null = null
  private previewKey = ''
  private previewRoute: MappedRoute | null = null
  private serial = 0
  private startFrame = -1
  private travelMode: TravelMode = (() => {
    try {
      const mode = localStorage.getItem(MODE_KEY) as TravelMode
      if (TRAVEL_MODES.includes(mode)) return mode
    } catch { /* private mode */ }
    return 'guided'
  })()

  constructor(readonly rig: CameraRig, private readonly getWorld: () => World | null, private readonly busy: () => boolean) {}

  get selected(): string | null { return this.choice }
  get mode(): TravelMode { return this.travelMode }
  get journey(): MapJourney | null { return this.current }
  get generation(): number { return this.serial }
  get ready(): boolean { this.refresh(); return !!this.world && !this.busy() }

  private refresh(): void {
    const world = this.getWorld()
    if (world === this.world) return
    this.cancel()
    this.world = world
    this.network = null
    this.previewKey = ''
    this.previewRoute = null
    this.catalog = []
    this.serial++
    if (!world) { this.choice = null; return }
    const camp = this.rig.viewPose('campfire').eye
    this.catalog.push({
      id: 'campfire', name: 'Campfire', icon: 'fire', view: 'campfire',
      description: 'A fire on the south shore. A place to start, or to come back to.',
      x: world.fire.x, z: world.fire.z, walk: { x: camp.x, z: camp.z },
    })
    for (const { trail: name, ...place } of TRAIL_PLACES) {
      const trail = world.trails.find((t) => t.name === name)
      if (!trail || trail.points.length < 6) continue
      const p = trail.points, n = p.length
      this.catalog.push({ ...place, x: p[n - 3], z: p[n - 1], walk: { x: p[n - 3], z: p[n - 1] } })
    }
    if (world.canoe.site) {
      const c = world.canoe.site.center, eye = this.rig.viewPose('canoe').eye
      this.catalog.push({
        id: 'canoe', name: 'Cedar Canoe', icon: 'canoe', view: 'canoe',
        description: 'Pulled up on the beach below camp, just above the water.',
        x: c.x, z: c.z, walk: { x: eye.x, z: eye.z },
      })
    }
    if (!this.catalog.some((p) => p.id === this.choice)) this.choice = null
  }

  places(): MapPlace[] { this.refresh(); return this.catalog }

  place(id: string): MapPlace {
    const place = this.places().find((p) => p.id === id)
    if (!place) throw new Error(`Unknown map destination "${id}" — choose ${this.catalog.map((p) => p.id).join(', ') || 'after the valley is ready'}`)
    return place
  }

  select(id: string | null): void {
    if (id !== null) this.place(id)
    this.choice = id
    this.previewKey = ''
  }

  setMode(mode: TravelMode): void {
    if (!TRAVEL_MODES.includes(mode)) throw new Error(`Unknown map travel mode — use ${TRAVEL_MODES.join(', ')}`)
    this.travelMode = mode
    try { localStorage.setItem(MODE_KEY, mode) } catch { /* private mode */ }
  }

  plan(id = this.choice): MappedRoute | null {
    this.refresh()
    if (!id || !this.world) return null
    const place = this.place(id), eye = this.rig.camera.position
    const key = `${this.serial}|${id}|${Math.round(eye.x)}|${Math.round(eye.z)}`
    if (key !== this.previewKey) {
      this.network ??= new TrailNetwork(this.world.trails, (x, z) => this.world!.heightAt(x, z))
      this.previewRoute = this.network.route(eye, place.walk)
      this.previewKey = key
    }
    return this.previewRoute
  }

  start(id = this.choice, mode = this.travelMode): MapJourney {
    if (!this.ready) throw new Error('The valley is still being drawn. Choose a destination when it is ready.')
    if (!id) throw new Error('Choose a place on the map first.')
    const place = this.place(id)
    if (!TRAVEL_MODES.includes(mode)) throw new Error(`Unknown map travel mode — use ${TRAVEL_MODES.join(', ')}`)
    const route = this.plan(id)
    if (mode === 'guided' && (!route || route.gap > 12)) throw new Error('There is no continuous mapped walk to this place. Choose wayfinding or a scenic glide.')
    this.cancel()
    this.select(id)
    this.setMode(mode)
    const walkName = `To ${place.name}`
    this.rig.setTool('look')
    this.rig.armFocus(false)
    if (mode === 'guided') this.rig.followRoute(walkName, route!.points)
    else if (mode === 'wayfinding') {
      this.rig.stopAuto()
      if (this.rig.mode !== 'walk' && this.rig.mode !== 'fly') this.rig.setMode('walk')
    } else {
      const view = place.view ? this.rig.viewPose(place.view) : null
      if (view && Math.hypot(view.eye.x - place.x, view.eye.z - place.z) < 140) this.rig.goToView(place.view!, { glide: true })
      else {
        const w = this.world!, x = place.x + 40, z = place.z + 65
        this.rig.flyToPose(new THREE.Vector3(x, Math.max(0, w.heightAt(x, z)) + 40, z),
          new THREE.Vector3(place.x, w.heightAt(place.x, place.z) + 2, place.z), { glide: true })
      }
    }
    this.current = {
      place, mode, status: mode === 'guided' ? 'walking' : mode === 'glide' ? 'gliding' : 'wayfinding',
      route, remaining: route?.length ?? 0, walkName,
      glideEnd: mode === 'glide' ? this.rig.shot?.eye.clone() ?? null : null,
    }
    this.startFrame = this.rig.navigationFrame
    return this.current
  }

  pause(): void {
    if (this.current?.mode !== 'guided' || this.current.status !== 'walking') return
    this.rig.stopAuto()
    this.current.status = 'paused'
  }

  resume(): void {
    if (!this.current || this.current.mode !== 'guided') return
    this.start(this.current.place.id, 'guided')
  }

  cancel(): void {
    const j = this.current
    if (j?.mode === 'guided' && this.rig.following === j.walkName) this.rig.stopAuto()
    if (j?.mode === 'glide' && j.status === 'gliding') this.rig.cancelGlide()
    this.current = null
  }

  update(): void {
    this.refresh()
    const j = this.current
    if (!j) return
    if (this.busy()) { this.cancel(); return }
    if (this.rig.navigationFrame === this.startFrame) return
    const eye = this.rig.camera.position
    const distance = Math.hypot(eye.x - j.place.walk.x, eye.z - j.place.walk.z)
    if (j.mode === 'guided' && j.status === 'walking') {
      const progress = this.rig.walkProgress()
      if (progress?.name === j.walkName) j.remaining = Math.max(0, progress.length - progress.distance)
      else if (!this.rig.travelling) j.status = distance < 16 ? 'arrived' : 'interrupted'
    } else if (j.mode === 'wayfinding' && !this.rig.travelling && distance < 16) j.status = 'arrived'
    else if (j.mode === 'glide' && j.status === 'gliding' && !this.rig.travelling) {
      j.status = this.rig.mode === 'free' && j.glideEnd && eye.distanceTo(j.glideEnd) < 30 ? 'arrived' : 'interrupted'
    }
  }

  state(): {
    ready: boolean; generation: number; selected: string | null; mode: TravelMode
    journey: null | { destination: string; name: string; mode: TravelMode; status: JourneyStatus; remaining: number; distance: number }
  } {
    const ready = this.ready, j = this.current, eye = this.rig.camera.position
    return {
      ready, generation: this.serial, selected: this.choice, mode: this.travelMode,
      journey: j ? {
        destination: j.place.id, name: j.place.name, mode: j.mode, status: j.status,
        remaining: Math.round(j.remaining), distance: Math.round(Math.hypot(eye.x - j.place.walk.x, eye.z - j.place.walk.z)),
      } : null,
    }
  }
}
