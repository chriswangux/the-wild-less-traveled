// Everything the gallery says, verbatim. Do not reword: the copy is Chris's.
// Slugs are the deep links (/wood/#raven) and the keys of images.generated.json.
import IMAGES from './images.generated.json'
import PANELS from './panels.generated.json'
import PANEL_SOURCE from './panels.source.json'

export interface WorkImage {
  w: number
  h: number
  lqip: string
  sizes: { w: number; url: string }[]
  original: string
}

/** The board itself, lifted out of its studio photograph by tools/wood-panels.py (rectified from the
 *  authored corners in panels.source.json). The studio photograph stays the record; this is a
 *  presentation of the same board, never a replacement for it. */
export interface WorkPanel {
  w: number
  h: number
  /** silhouette in uv (0..1, y down, clockwise): rounded corners, ragged where an edge is bark */
  outline: [number, number][]
  lqip: string
  albedo: { 512: string; 1024: string }
  /** grayscale relief: 128 = the surface, darker = burned (recessed) */
  height: { 512: string; 1024: string }
  /** board depth as a fraction of its width — presentation only, not a stated measurement */
  thickness: number
  live: ('left' | 'right' | 'top' | 'bottom')[]
}

export interface Work {
  slug: string
  title: string
  medium: string
  dimensions: string
  image: WorkImage
  /** Where the panel sits inside the photograph [x, y, w, h] as fractions. Presentation only:
   *  the viewer's Detail zoom frames it; the photograph itself is never cropped. */
  focus: [number, number, number, number]
  panel: WorkPanel
}

const img = IMAGES as Record<string, WorkImage>
type PanelGen = Omit<WorkPanel, 'thickness' | 'live'>
const panel = (slug: string): WorkPanel => {
  const g = (PANELS as unknown as Record<string, PanelGen>)[slug]
  const s = (PANEL_SOURCE as unknown as Record<string, { thickness: number; live: WorkPanel['live'] }>)[slug]
  return { ...g, thickness: s.thickness, live: s.live }
}

export const WORKS: Work[] = [
  { slug: 'to-wild', title: 'To Wild', medium: 'Basswood panel', dimensions: '10 x 14 in', image: img['to-wild'], focus: [0.26, 0.24, 0.58, 0.61], panel: panel('to-wild') },
  { slug: 'walk-in-the-woods', title: 'Walk in the Woods', medium: 'Basswood panel', dimensions: '10 x 14 in', image: img['walk-in-the-woods'], focus: [0.07, 0.13, 0.7, 0.76], panel: panel('walk-in-the-woods') },
  { slug: 'raven', title: 'The Raven', medium: 'Live-edge slab', dimensions: '12 x 8 in', image: img.raven, focus: [0.12, 0.07, 0.63, 0.83], panel: panel('raven') },
  { slug: 'drummer', title: 'The Drummer', medium: 'Birch panel', dimensions: '8 x 12 in', image: img.drummer, focus: [0.19, 0.13, 0.78, 0.76], panel: panel('drummer') },
  { slug: 'bush-pilot', title: 'Woodland Firefighter', medium: 'Birch panel', dimensions: '8 x 12 in', image: img['bush-pilot'], focus: [0.21, 0.24, 0.57, 0.62], panel: panel('bush-pilot') },
]

export const COPY = {
  brand: 'The Wild Less Traveled',
  home: 'Home',
  title: 'Reverence for Wood',
  byline: 'Pyrography by Chris Wang',
  tagline: 'Burning stories into wood, one line at a time',
  scroll: 'Scroll',
  works: 'Selected Works',
  craft: 'The Craft',
  craftBody: [
    'Pyrography is the art of decorating wood with burn marks. Using a heated metal tip, each line is drawn by hand — controlling temperature, pressure, and speed to create tonal variation from pale gold to deep umber.',
    'Unlike paint or ink, every mark is permanent from the moment it touches the surface. There is no undo, no eraser. The wood grain becomes part of the composition, its natural patterns weaving through the design like a collaborator.',
  ],
  tools: 'Tools & Materials',
  toolsList: [
    'Colwood Detailer woodburning unit',
    'Interchangeable wire-nib tips',
    'Basswood & birch panels',
    'Graphite transfer paper',
    'Fine-grit sandpaper (320+)',
    'Tung oil finish',
  ],
  about: 'About',
  aboutBody: [
    'I came to pyrography through a love of both drawing and woodworking — it sits at the intersection of patience and precision, where every stroke is a small commitment.',
    'These pieces explore natural forms — landscapes, botanicals, textures found on trails and in forests. Each one takes between 20 and 60 hours to complete.',
  ],
  quote: '"The grain remembers what the flame forgets."',
  footerTitle: 'The Wild Less Traveled',
  footerCredit: ['Directed by Chris Wang', 'Made by Claude Code'],
}

export const pad2 = (n: number) => String(n).padStart(2, '0')

export function srcset(image: WorkImage): string {
  return image.sizes.map((s) => `${s.url} ${s.w}w`).join(', ')
}

export function largest(image: WorkImage): string {
  return image.sizes[image.sizes.length - 1].url
}
