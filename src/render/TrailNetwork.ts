import type { Trail } from '../world/bake/trails'

export interface MapPoint { x: number; z: number }
export interface MappedRoute {
  points: Float32Array
  length: number
  joinDistance: number
  gap: number
  trails: string[]
}

interface Node extends MapPoint {
  y: number
  trail: string
  edges: { to: number; distance: number }[]
}

/** Routes run along the baked footpaths, including backwards through their junctions. */
export class TrailNetwork {
  private readonly nodes: Node[] = []

  constructor(trails: readonly Trail[], private readonly heightAt: (x: number, z: number) => number) {
    for (const trail of trails) {
      const start = this.nodes.length
      for (let i = 0; i < trail.points.length; i += 3) {
        const index = this.nodes.length
        this.nodes.push({ x: trail.points[i], y: trail.points[i + 1], z: trail.points[i + 2], trail: trail.name, edges: [] })
        if (index > start) this.link(index - 1, index)
      }
      if (start === 0 || start === this.nodes.length) continue
      const junction = this.nearest(this.nodes[start], start)
      // The bake trims shared stretches; smoothing leaves the next trailhead a few metres away.
      if (junction && junction.distance <= 24 && this.connector(this.nodes[start], this.nodes[junction.index])) this.link(start, junction.index)
    }
  }

  private link(a: number, b: number): void {
    const A = this.nodes[a], B = this.nodes[b]
    const distance = Math.hypot(A.x - B.x, A.z - B.z)
    A.edges.push({ to: b, distance })
    B.edges.push({ to: a, distance })
  }

  private nearest(p: MapPoint, end = this.nodes.length): { index: number; distance: number } | null {
    let distance = Infinity, index = -1
    for (let i = 0; i < end; i++) {
      const n = this.nodes[i], d = Math.hypot(p.x - n.x, p.z - n.z)
      if (d < distance) { distance = d; index = i }
    }
    return index < 0 ? null : { index, distance }
  }

  /** A short dry approach is allowed, never an invented path through the lake or over a cliff. */
  private connector(a: MapPoint, b: MapPoint): number[] | null {
    const distance = Math.hypot(b.x - a.x, b.z - a.z)
    if (distance > 160) return null
    const steps = Math.max(1, Math.ceil(distance / 2)), points: number[] = []
    let previous = this.heightAt(a.x, a.z)
    if (!Number.isFinite(previous) || previous < 0.1) return null
    for (let i = 1; i <= steps; i++) {
      const u = i / steps, x = a.x + (b.x - a.x) * u, z = a.z + (b.z - a.z) * u
      const y = this.heightAt(x, z)
      if (y < 0.1 || !Number.isFinite(y) || Math.abs(y - previous) > Math.max(0.1, distance / steps) * 0.6) return null
      points.push(x, y, z)
      previous = y
    }
    return points
  }

  route(from: MapPoint, to: MapPoint): MappedRoute | null {
    const start = this.nearest(from), end = this.nearest(to)
    if (!start || !end) return null
    const count = this.nodes.length
    const cost = new Float64Array(count).fill(Infinity), parent = new Int32Array(count).fill(-1)
    const closed = new Uint8Array(count)
    const heap: { index: number; score: number }[] = []
    const push = (index: number, score: number): void => {
      const item = { index, score }
      let i = heap.length
      heap.push(item)
      while (i > 0) {
        const p = (i - 1) >> 1
        if (heap[p].score <= score) break
        heap[i] = heap[p]; i = p
      }
      heap[i] = item
    }
    const pop = (): number => {
      const first = heap[0], last = heap.pop()!
      if (heap.length) {
        let i = 0
        while (i * 2 + 1 < heap.length) {
          let child = i * 2 + 1
          if (child + 1 < heap.length && heap[child + 1].score < heap[child].score) child++
          if (heap[child].score >= last.score) break
          heap[i] = heap[child]; i = child
        }
        heap[i] = last
      }
      return first.index
    }
    const goal = this.nodes[end.index]
    const heuristic = (i: number): number => Math.hypot(this.nodes[i].x - goal.x, this.nodes[i].z - goal.z)
    cost[start.index] = 0
    push(start.index, heuristic(start.index))
    while (heap.length) {
      const at = pop()
      if (closed[at]) continue
      if (at === end.index) break
      closed[at] = 1
      for (const edge of this.nodes[at].edges) {
        const next = cost[at] + edge.distance
        if (closed[edge.to] || next >= cost[edge.to]) continue
        cost[edge.to] = next
        parent[edge.to] = at
        push(edge.to, next + heuristic(edge.to))
      }
    }
    if (!Number.isFinite(cost[end.index])) return null
    const indices: number[] = []
    for (let at = end.index; at !== -1; at = parent[at]) indices.push(at)
    indices.reverse()
    const points: number[] = [], names = new Set<string>()
    for (const i of indices) {
      const n = this.nodes[i]
      points.push(n.x, n.y, n.z)
      names.add(n.trail)
    }
    const approach = this.connector(goal, to)
    if (approach) points.push(...approach)
    let length = 0
    for (let i = 3; i < points.length; i += 3) length += Math.hypot(points[i] - points[i - 3], points[i + 2] - points[i - 1])
    return { points: new Float32Array(points), length, joinDistance: start.distance, gap: approach ? 0 : end.distance, trails: [...names] }
  }
}
