import { ExtrudeGeometry, Float32BufferAttribute, Shape, SRGBColorSpace, TextureLoader, type Texture } from 'three'
import type { Work } from './data'

export function panelGeometry(work: Work, thickness = work.panel.thickness): ExtrudeGeometry {
  const aspect = work.panel.w / work.panel.h
  const shape = new Shape()
  work.panel.outline.forEach(([u, v], i) => (i ? shape.lineTo(u - 0.5, (0.5 - v) / aspect) : shape.moveTo(u - 0.5, (0.5 - v) / aspect)))
  shape.closePath()
  const bevel = Math.min(0.006, thickness * 0.2)
  const geometry = new ExtrudeGeometry(shape, {
    depth: Math.max(0.001, thickness - bevel * 2),
    bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelOffset: -bevel,
    bevelSegments: 2, curveSegments: 1,
  })
  geometry.computeBoundingBox()
  geometry.translate(0, 0, -geometry.boundingBox!.max.z)
  const positions = geometry.getAttribute('position'), uv = new Float32Array(positions.count * 2)
  for (let i = 0; i < positions.count; i++) {
    uv[i * 2] = positions.getX(i) + 0.5
    uv[i * 2 + 1] = 0.5 - positions.getY(i) * aspect
  }
  geometry.setAttribute('uv', new Float32BufferAttribute(uv, 2))
  return geometry
}

export interface PanelTextures { albedo: Texture; height: Texture }

export async function panelTextures(work: Work, size: 512 | 1024): Promise<PanelTextures> {
  const loader = new TextureLoader()
  const loaded = await Promise.allSettled([loader.loadAsync(work.panel.albedo[size]), loader.loadAsync(work.panel.height[size])])
  if (loaded.some((r) => r.status === 'rejected')) {
    for (const result of loaded) if (result.status === 'fulfilled') result.value.dispose()
    throw new Error(`Could not load ${work.title}`)
  }
  const [albedo, height] = loaded.map((r) => (r as PromiseFulfilledResult<Texture>).value)
  albedo.colorSpace = SRGBColorSpace
  for (const texture of [albedo, height]) {
    texture.flipY = false
    texture.anisotropy = 4
    texture.needsUpdate = true
  }
  return { albedo, height }
}
