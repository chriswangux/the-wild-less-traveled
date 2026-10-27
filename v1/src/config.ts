// Shared quality config — subsystems read at construction time.
// Call SceneManager.rebuild() after changing values.

export interface QualityLevel {
  label: string
  terrainInnerSeg: number
  terrainOuterSeg: number
  waterSeg: number
  treeGrid: number
  treeExtent: number
  treeLodDist: number
  starCount: number
  fireflyCount: number
  mistCount: number
  skySegments: number
}

export const QUALITY_PRESETS: Record<string, QualityLevel> = {
  low: {
    label: 'Low',
    terrainInnerSeg: 128,
    terrainOuterSeg: 64,
    waterSeg: 64,
    treeGrid: 8,
    treeExtent: 150,
    treeLodDist: 60,
    starCount: 1000,
    fireflyCount: 100,
    mistCount: 40,
    skySegments: 32,
  },
  medium: {
    label: 'Medium',
    terrainInnerSeg: 256,
    terrainOuterSeg: 96,
    waterSeg: 128,
    treeGrid: 5,
    treeExtent: 200,
    treeLodDist: 80,
    starCount: 2000,
    fireflyCount: 200,
    mistCount: 80,
    skySegments: 48,
  },
  high: {
    label: 'High',
    terrainInnerSeg: 512,
    terrainOuterSeg: 128,
    waterSeg: 256,
    treeGrid: 3.5,
    treeExtent: 240,
    treeLodDist: 100,
    starCount: 4000,
    fireflyCount: 400,
    mistCount: 150,
    skySegments: 64,
  },
  ultra: {
    label: 'Ultra',
    terrainInnerSeg: 768,
    terrainOuterSeg: 192,
    waterSeg: 384,
    treeGrid: 2.5,
    treeExtent: 280,
    treeLodDist: 120,
    starCount: 6000,
    fireflyCount: 600,
    mistCount: 250,
    skySegments: 80,
  },
}

// Active quality — mutable, read by subsystems at construction
export let activeQuality: QualityLevel = QUALITY_PRESETS.high

export function setQuality(key: string) {
  activeQuality = QUALITY_PRESETS[key] ?? QUALITY_PRESETS.high
}
