import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { transformWithEsbuild } from 'vite'

const source = await readFile(new URL('../src/render/TrailNetwork.ts', import.meta.url), 'utf8')
const { code } = await transformWithEsbuild(source, 'TrailNetwork.ts', { loader: 'ts', target: 'es2022' })
const { TrailNetwork } = await import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`)
const trail = (name, points) => ({ name, to: name, points: new Float32Array(points.flatMap(([x, z]) => [x, 10, z])), length: 0 })
const ground = () => 10

test('a return route walks backwards through a trimmed trail junction', () => {
  const network = new TrailNetwork([
    trail('Shore', [[0, 0], [10, 0], [20, 0]]),
    trail('Ridge', [[11, 1], [11, 10], [11, 20]]),
  ], ground)
  const route = network.route({ x: 11, z: 20 }, { x: 0, z: 0 })
  assert(route)
  assert.deepEqual(route.trails, ['Ridge', 'Shore'])
  assert.deepEqual([...route.points.slice(0, 3)], [11, 10, 20])
  assert.deepEqual([...route.points.slice(-3)], [0, 10, 0])
  assert(Math.abs(route.length - (29 + Math.SQRT2)) < 0.001)
})

test('a dry, gentle final approach reaches the destination and reports the trailhead transfer', () => {
  const network = new TrailNetwork([trail('Shore', [[0, 0], [10, 0], [20, 0]])], ground)
  const route = network.route({ x: 0, z: -40 }, { x: 30, z: 0 })
  assert.equal(route.joinDistance, 40)
  assert.equal(route.gap, 0)
  assert.equal(route.length, 30)
  assert.deepEqual([...route.points.slice(-3)], [30, 10, 0])
})

test('unmapped water and cliffs are never added as a final approach', () => {
  for (const height of [(x) => x > 22 ? -5 : 10, (x) => x > 22 ? 80 : 10]) {
    const network = new TrailNetwork([trail('Shore', [[0, 0], [10, 0], [20, 0]])], height)
    const route = network.route({ x: 0, z: 0 }, { x: 30, z: 0 })
    assert.equal(route.gap, 10)
    assert.equal(route.length, 20)
    assert.deepEqual([...route.points.slice(-3)], [20, 10, 0])
  }
})

test('nearby trailheads on opposite sides of water stay disconnected', () => {
  const network = new TrailNetwork([
    trail('West', [[-12, 0], [-4, 0]]),
    trail('East', [[4, 0], [12, 0]]),
  ], (x) => Math.abs(x) < 3 ? -1 : 10)
  assert.equal(network.route({ x: -12, z: 0 }, { x: 12, z: 0 }), null)
})

test('missing terrain cannot silently become a valid connector', () => {
  const network = new TrailNetwork([trail('Shore', [[0, 0], [10, 0]])], (x) => x === 10 ? NaN : 10)
  const route = network.route({ x: 0, z: 0 }, { x: 12, z: 0 })
  assert.equal(route.gap, 2)
  assert.deepEqual([...route.points.slice(-3)], [10, 10, 0])
})

test('an empty network has no route', () => {
  assert.equal(new TrailNetwork([], ground).route({ x: 0, z: 0 }, { x: 10, z: 0 }), null)
})
