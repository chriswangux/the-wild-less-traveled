// The boards, as objects. Each piece is its own board lifted out of the studio photograph
// (tools/wood-panels.py) and extruded to its thickness, hung in a real perspective camera on one
// transparent canvas. The camera is placed so the board's face (z = 0) lands 1:1 on its DOM box, so
// layout, FLIP and the viewer flight stay in CSS and the 3D only adds what CSS cannot: edges that
// show with parallax, burned lines that read as grooves under a raking light, a hang that swings.
//
// Why three: the extrusion (earcut + bevel along a ragged live edge), mipmapped anisotropic textures
// and colour management are commodity code. It is lazy-loaded after first paint and never blocks
// the page; without WebGL2 the flat boards in the DOM are the whole experience.
import {
  Color,
  ExtrudeGeometry,
  Group,
  LinearFilter,
  LinearMipmapLinearFilter,
  Mesh,
  NoColorSpace,
  NormalBlending,
  PerspectiveCamera,
  PlaneGeometry,
  Scene,
  Shape,
  ShaderMaterial,
  SRGBColorSpace,
  Texture,
  Vector2,
  Vector3,
  Vector4,
  WebGLRenderer,
} from 'three'
import { WORKS, type Work } from './data'
import { params, onParam } from './config'
import { onTheme, resolveTheme } from './theme'
import { onTick } from './loop'
import { Tween, clamp, ease, follow, lerp, prefersReducedMotion, smoothstep } from './ease'

interface Rect { x: number; y: number; w: number; h: number }

/** What the viewing room tells the boards each frame (viewer.ts owns the clock). */
export interface Flight {
  slug: string | null
  rect: Rect
  p: number
  open: boolean
  alpha: number
  /** the viewer wants the board drawn (panel mode) rather than the studio photograph */
  board: boolean
  /** turn the visitor is asking for (drag / device tilt), radians */
  yaw: number
  pitch: number
  /** horizontal direction of the flight (−1 left, 1 right) for the turn on the way in */
  dir: number
  ghost: { slug: string; rect: Rect; alpha: number } | null
}

export interface Slabs {
  canvas: HTMLCanvasElement
  ready(slug: string): boolean
  prepare(slug: string): Promise<boolean>
  burn(slug: string, durMs: number, direction: 'rise' | 'sweep', seed: number): Promise<void>
  setBurnt(slug: string): void
  hover(slug: string | null, nx?: number, ny?: number, vx?: number): void
  setEnabled(on: boolean): void
  state(): { ok: boolean; enabled: boolean; ready: string[]; fps: number; dpr: number; drawn: number }
}

const VERT = /* glsl */ `
uniform float uAspect;
varying vec2 vUv;
varying vec3 vLocal, vLocalN, vWorld, vN, vTx, vTy, vTz;
void main(){
  vLocal = position;
  vLocalN = normal;
  vUv = vec2(position.x + .5, .5 - position.y * uAspect);
  vec4 w = modelMatrix * vec4(position, 1.);
  vWorld = w.xyz;
  mat3 m = mat3(modelMatrix);
  vN = normalize(m * normal);
  vTx = normalize(m * vec3(1., 0., 0.));
  vTy = normalize(m * vec3(0., 1., 0.));
  vTz = normalize(m * vec3(0., 0., 1.));
  gl_Position = projectionMatrix * viewMatrix * w;
}`

const FRAG = /* glsl */ `
uniform sampler2D uAlbedo, uHeight;
uniform vec2 uTexel;
uniform float uAspect, uRelief, uSheen, uDark, uAlpha, uBurn, uBurnDir, uSeed, uThk, uLampI, uRakeI, uRakeR, uLampR, uHover;
uniform vec3 uLampPos, uRakePos, uBlank, uEdge, uBack, uEmber;
uniform vec4 uLive; // left, right, top, bottom
varying vec2 vUv;
varying vec3 vLocal, vLocalN, vWorld, vN, vTx, vTy, vTz;

float hash(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float noise(vec2 p){
  vec2 i = floor(p), f = fract(p); vec2 u = f * f * (3. - 2. * f);
  return mix(mix(hash(i), hash(i + vec2(1., 0.)), u.x), mix(hash(i + vec2(0., 1.)), hash(i + vec2(1., 1.)), u.x), u.y);
}
float H(vec2 uv){ return texture2D(uHeight, uv).r; }

void main(){
  vec3 Ng = normalize(vN);
  float front = smoothstep(.5, .85, vLocalN.z);
  float back = smoothstep(.5, .85, -vLocalN.z);

  // ---- the burn front (same field as the DOM burn: a rising, uneven line of heat)
  float n = noise(vUv * 8. + uSeed) * .7 + noise(vUv * 32. + uSeed * 1.7) * .3;
  float g = uBurnDir < .5 ? 1. - vUv.y : ((1. - vUv.y) + vUv.x) * .5;
  float f = g * .74 + n * .26;
  float th = -.1 + uBurn * 1.24;
  float a = clamp((th - f) / .03, 0., 1.); a = a * a * (3. - 2. * a);
  float e = (f - th + .008) / .02;
  float rim = exp(-e * e) * (1. - smoothstep(.9, 1., uBurn));
  float charA = clamp((th + .1 - f) / .1, 0., 1.) * (1. - a);

  // ---- relief: burned lines are recessed (height 0.5 = the surface)
  vec2 dx = vec2(uTexel.x, 0.), dy = vec2(0., uTexel.y);
  float hx = H(vUv + dx) - H(vUv - dx);
  float hy = H(vUv - dy) - H(vUv + dy); // v runs down, local y runs up
  float depth = uRelief * a;
  vec3 Nl = normalize(vec3(-hx * depth * 2.2, -hy * depth * 2.2 / uAspect, 1.));
  vec3 Nf = normalize(vTx * Nl.x + vTy * Nl.y + vTz * Nl.z);
  float cavity = mix(1., .78 + .22 * smoothstep(.25, .5, H(vUv)), clamp(uRelief, 0., 1.5) * a);

  // ---- lights: the picture lamp above the board, and a raking light at the pointer
  vec3 Lp = uLampPos - vWorld; float dl = length(Lp); vec3 L = Lp / dl;
  float att = 1. / (1. + pow(dl / uLampR, 2.));
  vec3 Rp = uRakePos - vWorld; float dr = length(Rp); vec3 R = Rp / dr;
  float attR = exp(-pow(dr / uRakeR, 2.));
  float amb = mix(.62, .46, uDark);
  float num = amb + uLampI * att * max(dot(Nf, L), 0.) + uRakeI * attR * max(dot(Nf, R), 0.) * 1.4;
  float den = amb + uLampI * att * max(dot(Ng, L), 0.) + uRakeI * attR * max(dot(Ng, R), 0.) * 1.4;
  float shade = num / max(den, 1e-3);
  // the pool of the lamp across the face: brighter under the hood, falling away down the board
  float pool = mix(.9, 1.06, smoothstep(.0, .9, att * 1.25)) * (1. + .07 * uHover * att);
  pool *= mix(1., .92 + .1 * att, uDark);

  vec3 V = normalize(cameraPosition - vWorld);
  float specL = pow(max(dot(Nf, normalize(L + V)), 0.), 28.) * uLampI * att;
  float specR = pow(max(dot(Nf, normalize(R + V)), 0.), 22.) * uRakeI * attR;

  vec3 img = texture2D(uAlbedo, vUv).rgb;
  float lum = dot(img, vec3(.2126, .7152, .0722));
  // the bare board before the pen: basswood with its grain, carrying the pencil transfer of the drawing
  float bg = noise(vec2(vUv.x * 3. + uSeed, vUv.y * 46.)) * .6 + noise(vec2(vUv.x * 9., vUv.y * 140. + uSeed)) * .4;
  vec3 bass = mix(vec3(.80, .66, .46), uBlank, .18) * (.95 + .08 * bg);
  float graphite = 1. - .26 * (1. - smoothstep(.06, .62, lum));
  vec3 bare = mix(vec3(dot(bass, vec3(.333))), bass, .9 + .1 * graphite) * graphite * mix(1., .6, uDark);
  vec3 faceCol = mix(bare, img, a) * cavity * shade * pool;
  faceCol = mix(faceCol, vec3(.027, .0095, .0037), charA * .59);
  faceCol += vec3(1., .86, .66) * (specL + specR) * uSheen * (.35 + .65 * smoothstep(.15, .6, lum));
  faceCol += uEmber * rim * mix(.9, 1.7, uDark) * (1.05 - lum);

  // ---- edges: sawn basswood / birch with long grain, or bark where the board is live-edge
  vec2 s2 = vLocalN.xy;
  float isX = step(abs(s2.y), abs(s2.x));
  float live = isX > .5 ? (s2.x < 0. ? uLive.x : uLive.y) : (s2.y > 0. ? uLive.z : uLive.w);
  float along = isX > .5 ? vLocal.y : vLocal.x;
  float zt = -vLocal.z / max(uThk, 1e-3);
  float grain = noise(vec2(along * 9., zt * 3.)) * .6 + noise(vec2(along * 40., zt * 14. + 3.)) * .4;
  vec3 sawn = uEdge * (.9 + .16 * grain) * mix(1., .86, smoothstep(.2, 1., zt));
  vec3 bark = texture2D(uAlbedo, mix(vUv, vec2(.5), .02)).rgb * (.62 + .3 * noise(vec2(along * 70., zt * 6.)));
  bark *= mix(1., .7, smoothstep(.0, 1., zt));
  vec3 sideCol = mix(sawn, bark, live);
  float sideLight = amb + .7 * uLampI * att * max(dot(Ng, L), 0.) + uRakeI * attR * max(dot(Ng, R), 0.);
  sideCol *= sideLight * 1.05;
  vec3 col = mix(sideCol, faceCol, front);
  col = mix(col, uBack, back);
  gl_FragColor = vec4(col, uAlpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`

const SHADOW_FRAG = /* glsl */ `
uniform vec2 uHalf;      // half size of the board (px)
uniform float uRadius, uSoft, uTight, uA, uAlpha;
uniform vec2 uSoftOff, uTightOff;
uniform vec3 uCol;
varying vec2 vP;
float box(vec2 p, vec2 b, float r){ vec2 q = abs(p) - b + r; return length(max(q, 0.)) + min(max(q.x, q.y), 0.) - r; }
void main(){
  float d1 = box(vP - uSoftOff, uHalf * vec2(.97, .99), uRadius);
  float d2 = box(vP - uTightOff, uHalf, uRadius);
  float s = (1. - smoothstep(-uSoft, uSoft, d1)) * .62 + (1. - smoothstep(-uTight, uTight, d2)) * .5;
  gl_FragColor = vec4(uCol, clamp(s, 0., 1.) * uA * uAlpha);
  #include <colorspace_fragment>
}`
const SHADOW_VERT = /* glsl */ `
uniform vec2 uSize;
varying vec2 vP;
void main(){
  vP = position.xy * uSize;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position.xy * uSize, position.z, 1.);
}`

interface Spring { x: number; v: number }
const spring = (): Spring => ({ x: 0, v: 0 })
function stepSpring(s: Spring, target: number, k: number, zeta: number, dt: number) {
  const c = 2 * zeta * Math.sqrt(k)
  let t = dt
  while (t > 0) {
    const h = Math.min(t, 1 / 240)
    s.v += (-k * (s.x - target) - c * s.v) * h
    s.x += s.v * h
    t -= h
  }
}
const resting = (s: Spring, target: number) => Math.abs(s.x - target) < 1e-4 && Math.abs(s.v) < 1e-3

interface Slab {
  w: Work
  i: number
  li: HTMLElement
  board: HTMLElement
  status: 'idle' | 'loading' | 'ready' | 'failed'
  loading?: Promise<boolean>
  pivot: Group
  mesh: Mesh<ExtrudeGeometry, ShaderMaterial>
  shadow: Mesh<PlaneGeometry, ShaderMaterial>
  mat: ShaderMaterial
  smat: ShaderMaterial
  thk: number
  yaw: Spring
  pitch: Spring
  roll: Spring
  lift: Spring
  hov: number // 0..1 hover amount (follows)
  hx: number
  hy: number
  lit: number
  burn: Tween
  burning: boolean
  done: (() => void) | null
}

function shapeOf(w: Work) {
  const a = w.panel.w / w.panel.h
  const s = new Shape()
  w.panel.outline.forEach(([u, v], i) => (i ? s.lineTo(u - 0.5, (0.5 - v) / a) : s.moveTo(u - 0.5, (0.5 - v) / a)))
  s.closePath()
  return s
}
function geometryOf(w: Work, thk: number) {
  const bev = Math.min(0.006, thk * 0.2)
  const g = new ExtrudeGeometry(shapeOf(w), {
    depth: Math.max(0.001, thk - bev * 2),
    bevelEnabled: true,
    bevelThickness: bev,
    bevelSize: bev,
    bevelOffset: -bev,
    bevelSegments: 2,
    curveSegments: 1,
  })
  g.computeBoundingBox()
  g.translate(0, 0, -g.boundingBox!.max.z)
  return g
}

function loadImage(url: string) {
  return new Promise<HTMLImageElement>((res, rej) => {
    const im = new Image()
    im.decoding = 'async'
    im.onload = () => im.decode().catch(() => {}).then(() => res(im))
    im.onerror = () => rej(new Error(`could not load ${url}`))
    im.src = url
  })
}

/** The colour of the bare board: the light end of the wood inside the outline, before any burn. */
function blankOf(img: HTMLImageElement, w: Work) {
  const c = document.createElement('canvas')
  const S = 48
  c.width = S
  c.height = Math.round(S / (w.panel.w / w.panel.h))
  const x = c.getContext('2d', { willReadFrequently: true })!
  x.beginPath()
  w.panel.outline.forEach(([u, v], i) => (i ? x.lineTo(u * c.width, v * c.height) : x.moveTo(u * c.width, v * c.height)))
  x.closePath()
  x.clip()
  x.drawImage(img, 0, 0, c.width, c.height)
  const d = x.getImageData(0, 0, c.width, c.height).data
  const px: [number, number, number, number][] = []
  for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 250) px.push([d[i], d[i + 1], d[i + 2], d[i] * 0.2126 + d[i + 1] * 0.7152 + d[i + 2] * 0.0722])
  px.sort((p, q) => p[3] - q[3])
  const band = px.slice(Math.floor(px.length * 0.78), Math.floor(px.length * 0.92))
  const avg = band.reduce((s, p) => [s[0] + p[0], s[1] + p[1], s[2] + p[2]], [0, 0, 0]).map((v) => v / Math.max(1, band.length))
  return new Color().setRGB(avg[0] / 255, avg[1] / 255, avg[2] / 255, SRGBColorSpace)
}

export function webgl2() {
  try {
    const c = document.createElement('canvas')
    const gl = c.getContext('webgl2')
    gl?.getExtension('WEBGL_lose_context')?.loseContext()
    return !!gl
  } catch {
    return false
  }
}

export function initSlabs(o: {
  app: HTMLElement
  viewer: HTMLElement
  flight: () => Flight
  onLost: () => void
}): Slabs {
  const html = document.documentElement
  const canvas = document.createElement('canvas')
  canvas.className = 'slabs'
  canvas.setAttribute('aria-hidden', 'true')
  o.app.prepend(canvas)
  const renderer = new WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: 'high-performance' })
  renderer.setClearColor(0x000000, 0)
  renderer.outputColorSpace = SRGBColorSpace
  const scene = new Scene()
  const camera = new PerspectiveCamera(params().fov, 1, 10, 20000)
  const aniso = Math.min(4, renderer.capabilities.getMaxAnisotropy())

  let ok = true
  let enabled = true
  canvas.addEventListener('webglcontextlost', (e) => {
    e.preventDefault()
    ok = false
    o.onLost()
  })

  let dark = resolveTheme() === 'dark' ? 1 : 0
  let darkTarget = dark
  onTheme((r) => {
    darkTarget = r === 'dark' ? 1 : 0
    dirty = true
  })

  const pointer = { x: -1e4, y: -1e4, on: 0, target: 0 }
  addEventListener('pointermove', (e) => {
    pointer.x = e.clientX
    pointer.y = e.clientY
    pointer.target = e.pointerType === 'mouse' || e.buttons ? 1 : 0
    dirty = true
  }, { passive: true })
  document.documentElement.addEventListener('pointerleave', () => (pointer.target = 0))
  addEventListener('pointerup', (e) => e.pointerType !== 'mouse' && (pointer.target = 0))
  let dirty = true
  addEventListener('scroll', () => (dirty = true), { passive: true })
  addEventListener('resize', () => (dirty = true))
  onParam(() => {
    dirty = true
  })

  const EDGE: Record<string, string> = { basswood: '#E4D0AE', birch: '#E9D7BA', slab: '#D8BC92' }
  const slabs: Slab[] = WORKS.map((w, i) => {
    const li = o.app.querySelector<HTMLElement>(`[data-piece="${w.slug}"]`)!
    const board = li.querySelector<HTMLElement>('.piece__board')!
    const live = new Vector4(...(['left', 'right', 'top', 'bottom'] as const).map((k) => (w.panel.live.includes(k) ? 1 : 0)) as [number, number, number, number])
    const kind = /birch/i.test(w.medium) ? 'birch' : /slab/i.test(w.medium) ? 'slab' : 'basswood'
    const mat = new ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG,
      transparent: true,
      blending: NormalBlending,
      uniforms: {
        uAlbedo: { value: null },
        uHeight: { value: null },
        uTexel: { value: new Vector2(1 / 1024, 1 / 1024) },
        uAspect: { value: w.panel.w / w.panel.h },
        uRelief: { value: 1 },
        uSheen: { value: 0.35 },
        uDark: { value: dark },
        uAlpha: { value: 1 },
        uBurn: { value: 0 },
        uBurnDir: { value: 0 },
        uSeed: { value: 31 + i * 7 },
        uThk: { value: 0.05 },
        uLampI: { value: 1 },
        uLampR: { value: 600 },
        uRakeI: { value: 0 },
        uRakeR: { value: 420 },
        uHover: { value: 0 },
        uLampPos: { value: new Vector3() },
        uRakePos: { value: new Vector3() },
        uBlank: { value: new Color('#E6D3B3') },
        uEdge: { value: new Color(EDGE[kind]) },
        uBack: { value: new Color('#4A3828') },
        uEmber: { value: new Color('#FF8A3A') },
        uLive: { value: live },
      },
    })
    const smat = new ShaderMaterial({
      vertexShader: SHADOW_VERT,
      fragmentShader: SHADOW_FRAG,
      transparent: true,
      depthWrite: false,
      uniforms: {
        uSize: { value: new Vector2(1, 1) },
        uHalf: { value: new Vector2(1, 1) },
        uRadius: { value: 4 },
        uSoft: { value: 20 },
        uTight: { value: 3 },
        uSoftOff: { value: new Vector2() },
        uTightOff: { value: new Vector2() },
        uCol: { value: new Color('#3A2414') },
        uA: { value: 0.3 },
        uAlpha: { value: 1 },
      },
    })
    const thk = w.panel.thickness * params().thickness
    const mesh = new Mesh(geometryOf(w, thk), mat)
    const shadow = new Mesh(new PlaneGeometry(1, 1), smat)
    shadow.renderOrder = 0
    mesh.renderOrder = 1
    const pivot = new Group()
    pivot.add(mesh)
    scene.add(shadow, pivot)
    pivot.visible = shadow.visible = false
    return {
      w, i, li, board, status: 'idle', pivot, mesh, shadow, mat, smat, thk,
      yaw: spring(), pitch: spring(), roll: spring(), lift: spring(),
      hov: 0, hx: 0, hy: 0, lit: 0, burn: new Tween(0), burning: false, done: null,
    } as Slab
  })
  const bySlug = new Map(slabs.map((s) => [s.w.slug, s]))
  const get = (slug: string) => {
    const s = bySlug.get(slug)
    if (!s) throw new Error(`unknown piece "${slug}" — valid: ${WORKS.map((w) => w.slug).join(', ')}`)
    return s
  }

  onParam((key, p) => {
    if (key !== 'thickness') return
    for (const s of slabs) {
      s.thk = s.w.panel.thickness * p.thickness
      s.mesh.geometry.dispose()
      s.mesh.geometry = geometryOf(s.w, s.thk)
    }
  })

  function prepare(slug: string) {
    const s = get(slug)
    if (s.status === 'ready') return Promise.resolve(true)
    if (s.loading) return s.loading
    s.status = 'loading'
    const r = s.board.getBoundingClientRect()
    const big = (r.width || 400) * Math.min(devicePixelRatio || 1, params().dprCap) > 400
    const size = big ? 1024 : 512
    s.loading = Promise.all([loadImage(s.w.panel.albedo[size]), loadImage(s.w.panel.height[size])])
      .then(([alb, hgt]) => {
        const tA = new Texture(alb)
        tA.colorSpace = SRGBColorSpace
        tA.flipY = false
        tA.anisotropy = aniso
        tA.minFilter = LinearMipmapLinearFilter
        tA.needsUpdate = true
        const tH = new Texture(hgt)
        tH.colorSpace = NoColorSpace
        tH.flipY = false
        tH.minFilter = LinearMipmapLinearFilter
        tH.magFilter = LinearFilter
        tH.needsUpdate = true
        const u = s.mat.uniforms
        u.uAlbedo.value = tA
        u.uHeight.value = tH
        u.uTexel.value.set(1 / hgt.naturalWidth, 1 / hgt.naturalHeight)
        u.uBlank.value = blankOf(alb, s.w)
        renderer.initTexture(tA)
        renderer.initTexture(tH)
        s.status = 'ready'
        dirty = true
        return true
      })
      .catch(() => {
        s.status = 'failed'
        return false
      })
    return s.loading
  }

  function burn(slug: string, durMs: number, direction: 'rise' | 'sweep', seed: number) {
    const s = get(slug)
    s.mat.uniforms.uBurnDir.value = direction === 'sweep' ? 1 : 0
    s.mat.uniforms.uSeed.value = seed
    s.done?.()
    return new Promise<void>((res) => {
      s.burn.jump(0)
      s.burn.set(1, durMs, ease('breath'))
      s.burning = true
      s.done = res
      dirty = true
    })
  }

  // ---- the frame ----
  let W = 0, Hh = 0, dpr = 0
  let fps = 60, frames = 0, fpsT = 0, drawn = 0
  let lastSig = ''
  const rectOf = (el: HTMLElement): Rect => {
    const r = el.getBoundingClientRect()
    return { x: r.left, y: r.top, w: r.width, h: r.height }
  }

  onTick((now, dtMs) => {
    if (!ok) return
    const show = enabled && html.classList.contains('has-slabs')
    canvas.style.display = show ? '' : 'none'
    if (!show) return
    const p = params()
    const reduced = prefersReducedMotion()
    const dt = dtMs / 1000

    // size + camera: z = 0 is the page, 1 world unit = 1 CSS px
    const nd = Math.min(devicePixelRatio || 1, p.dprCap)
    if (innerWidth !== W || innerHeight !== Hh || nd !== dpr) {
      W = innerWidth
      Hh = innerHeight
      dpr = nd
      renderer.setPixelRatio(dpr)
      renderer.setSize(W, Hh, false)
      dirty = true
    }
    if (camera.fov !== p.fov || camera.aspect !== W / Hh) {
      camera.fov = p.fov
      camera.aspect = W / Hh
      camera.updateProjectionMatrix()
    }
    const D = Hh / 2 / Math.tan((p.fov * Math.PI) / 360)
    camera.position.set(W / 2, -Hh / 2, D)
    camera.lookAt(W / 2, -Hh / 2, 0)

    // the viewing room owns its layer while it is open; the boards draw in it so the lifted board
    // passes over the darkened room, then return to the wall
    const fl = o.flight()
    const inViewer = !o.viewer.hidden
    const host = inViewer ? o.viewer : o.app
    if (canvas.parentElement !== host) {
      if (inViewer) o.viewer.insertBefore(canvas, o.viewer.querySelector('.viewer__stage'))
      else o.app.prepend(canvas)
      dirty = true
    }

    dark = follow(dark, darkTarget, dtMs, reduced ? 0 : 160)
    pointer.on = follow(pointer.on, pointer.target, dtMs, reduced ? 0 : 120)
    let anim = Math.abs(dark - darkTarget) > 1e-3 || Math.abs(pointer.on - pointer.target) > 1e-3
    const k = p.tiltSpring, z = p.tiltDamping
    let sig = `${W}|${Hh}|${dpr}|${inViewer}|${Math.round(pointer.x)}|${Math.round(pointer.y)}|`
    drawn = 0

    for (const s of slabs) {
      const ready = s.status === 'ready'
      const isActive = fl.slug === s.w.slug && (fl.open || fl.p > 0)
      const isGhost = !isActive && fl.ghost?.slug === s.w.slug
      let r: Rect
      let alpha = 1
      if (isActive) {
        r = fl.rect
        alpha = fl.board ? fl.alpha : 0
      } else if (isGhost) {
        r = fl.ghost!.rect
        alpha = fl.ghost!.alpha
      } else {
        r = rectOf(s.board)
        if (inViewer) alpha = 1 - fl.p
      }
      const near = r.y + r.h > -Hh * 0.25 && r.y < Hh * 1.25 && r.w > 1
      // the burn keeps time even off screen, so a board scrolled past mid-burn is finished when seen
      if (s.burning) {
        s.burn.tick(now)
        anim = true
        if (s.burn.done) {
          s.burning = false
          const d = s.done
          s.done = null
          requestAnimationFrame(() => d?.())
        }
      }
      const vis = ready && near && alpha > 0.002 && s.li.classList.contains('is-3d')
      s.pivot.visible = s.shadow.visible = vis
      if (!vis) {
        s.hov = 0
        continue
      }
      drawn++
      const pv = isActive ? fl.p : 0

      // ---- the hang: a spring per axis, pivoting at the hanger
      s.lit = follow(s.lit, s.li.classList.contains('is-lit') || isActive ? 1 : 0, dtMs, reduced ? 0 : 300)
      const tilt = reduced ? 0 : (p.tilt * Math.PI) / 180
      const on = hoverSlug === s.w.slug && !isActive && !inViewer
      s.hov = follow(s.hov, on ? 1 : 0, dtMs, reduced ? 0 : 90)
      // scroll: a board low in the viewport hangs a touch off the wall and settles as it rises
      const pos = (r.y + r.h * 0.5) / Hh
      const settle = reduced || isActive ? 0 : smoothstep(0.62, 1.2, pos)
      let tYaw = on ? s.hx * tilt : 0
      let tPitch = on ? -tilt * 0.6 * (0.35 + 0.65 * (1 - (s.hy * 0.5 + 0.5))) : 0
      tPitch -= settle * 0.07
      let tLift = on ? Math.abs(Math.sin(tYaw)) * r.w * 0.5 + r.w * 0.025 : 0
      tLift += settle * r.w * 0.04
      if (isActive) {
        const arc = reduced ? 0 : Math.sin(Math.PI * pv)
        tYaw = fl.yaw + arc * 0.32 * fl.dir
        tPitch = fl.pitch - arc * 0.1
        tLift = arc * p.liftDepth * (fl.open ? 1 : 0.7)
      }
      const kk = isActive ? k * 1.4 : k
      stepSpring(s.yaw, tYaw, kk, isActive ? 0.8 : z, dt)
      stepSpring(s.pitch, tPitch, kk, isActive ? 0.8 : z, dt)
      stepSpring(s.lift, tLift, kk, isActive ? 0.9 : Math.max(z, 0.7), dt)
      stepSpring(s.roll, 0, k * 0.55, Math.max(0.12, z * 0.38), dt)
      if (reduced || (isActive && fl.p > 0 && !fl.open && fl.p < 0.02)) {
        // land exactly; nothing swings under reduced motion
        if (reduced) for (const sp of [s.yaw, s.pitch, s.roll]) (sp.x = 0), (sp.v = 0)
      }
      if (isActive && reduced) {
        s.yaw.x = tYaw
        s.pitch.x = tPitch
        s.lift.x = tLift
      }
      if (!resting(s.yaw, tYaw) || !resting(s.pitch, tPitch) || !resting(s.roll, 0) || !resting(s.lift, tLift)) anim = true
      if (Math.abs(s.hov - (on ? 1 : 0)) > 1e-3 || Math.abs(s.lit - (s.li.classList.contains('is-lit') || isActive ? 1 : 0)) > 1e-3) anim = true

      // ---- place it: front face on the DOM box, pivot at the hanger (wall) or the centre (viewer)
      const thkPx = s.thk * r.w
      const cx = r.x + r.w / 2
      const cy = -(r.y + r.h / 2)
      const hang = new Vector3(cx, -(r.y + r.h * 0.1), -thkPx)
      const mid = new Vector3(cx, cy, -thkPx / 2)
      const piv = hang.lerp(mid, isActive ? smoothstep(0, 0.35, pv) || (fl.open ? 1 : 0) : 0)
      s.pivot.position.set(piv.x, piv.y, piv.z + s.lift.x)
      s.pivot.rotation.set(s.pitch.x, s.yaw.x, s.roll.x, 'YXZ')
      s.mesh.scale.setScalar(r.w)
      s.mesh.position.set(cx - piv.x, cy - piv.y, 0 - piv.z)

      // ---- the cast shadow on the wall (or on the dark room in the viewer)
      const lift = s.lift.x
      const sh = s.smat.uniforms
      const blur = 6 + lift * 0.22 + thkPx * 0.4
      const offY = thkPx * (0.7 + 0.5 * (pos - 0.4)) + lift * 0.42 + 4
      const offX = Math.sin(s.yaw.x) * r.w * 0.08 + (cx - W / 2) * 0.012
      // in the viewing room there is no wall: the shadow drops back into the dark, soft, so a board
      // turned in the hand never cuts into it (its far edge swings up to ~0.45w behind its face)
      const vf = inViewer && isActive ? smoothstep(0.2, 1, pv) : 0
      const back = vf * r.w * 0.6
      const grow = (D + back) / D
      const halfW = (r.w / 2) * Math.max(0.3, Math.cos(s.yaw.x)) * grow
      const halfH = (r.h / 2) * Math.max(0.3, Math.cos(s.pitch.x)) * grow
      const soft = blur + vf * r.w * 0.05
      sh.uHalf.value.set(halfW, halfH)
      sh.uSize.value.set(halfW * 2 + soft * 6 + Math.abs(offX) * 2, halfH * 2 + soft * 6 + offY * 2 * grow)
      sh.uSoft.value = soft
      sh.uTight.value = lerp(1.5 + lift * 0.04, soft, vf)
      sh.uSoftOff.value.set(offX, -offY)
      sh.uTightOff.value.set(offX * 0.3, -Math.min(offY, thkPx * 0.35 + 1.5))
      sh.uRadius.value = Math.min(r.w, r.h) * 0.02
      sh.uA.value = lerp(0.34, 0.62, dark) * (1 - 0.35 * smoothstep(0, 200, lift)) * (inViewer && isActive ? lerp(1, 0.75, pv) : 1)
      ;(sh.uCol.value as Color).set(dark > 0.5 ? '#000000' : '#3A2414')
      sh.uAlpha.value = alpha
      s.shadow.position.set(cx + offX * vf, cy - offY * vf * 0.6, -thkPx - 0.5 + (isActive ? lift * 0.15 : 0) - back)
      s.shadow.rotation.set(0, 0, s.roll.x)

      // ---- light it
      const u = s.mat.uniforms
      const lampI = p.lamp * lerp(0.45, 1, s.lit) * (1 + 0.32 * s.hov) * (isActive ? lerp(1, 1.15, pv) : 1)
      u.uLampI.value = lampI
      u.uLampR.value = Math.max(r.h, r.w) * 0.95
      u.uHover.value = s.hov
      u.uLampPos.value.set(cx, -(r.y - r.h * 0.12), r.h * 0.42 + lift)
      u.uRakePos.value.set(pointer.x, -pointer.y, Math.max(140, Math.max(r.w, r.h) * 0.3) + lift)
      u.uRakeI.value = p.rake * pointer.on * (reduced ? 0.6 : 1)
      u.uRakeR.value = Math.max(320, Math.max(r.w, r.h) * 0.7)
      u.uRelief.value = p.relief
      u.uSheen.value = p.sheen
      u.uDark.value = dark
      u.uThk.value = s.thk
      u.uAlpha.value = alpha
      u.uBack.value.set(dark > 0.5 ? '#2A1E14' : '#5A4430')
      u.uBurn.value = s.burn.value
      s.mesh.renderOrder = isActive ? 3 : 1
      s.shadow.renderOrder = isActive ? 2 : 0
      sig += `${s.w.slug}${r.x.toFixed(1)},${r.y.toFixed(1)},${r.w.toFixed(1)},${alpha.toFixed(3)};`
    }

    if (sig !== lastSig) dirty = true
    if (!dirty && !anim) return
    lastSig = sig
    dirty = false
    renderer.render(scene, camera)
    frames++
    if (now - fpsT > 1000) {
      fps = (frames * 1000) / (now - fpsT)
      frames = 0
      fpsT = now
    }
  })

  // ---- hover (fine pointers): which board, where on it, and how fast the hand arrived
  let hoverSlug: string | null = null
  function hover(slug: string | null, nx = 0, ny = 0, vx = 0) {
    const prev = hoverSlug
    hoverSlug = slug
    dirty = true
    if (!slug) return
    const s = get(slug)
    s.hx = clamp(nx, -1, 1)
    s.hy = clamp(ny, -1, 1)
    if (prev !== slug && !prefersReducedMotion()) s.roll.v += clamp(-vx * 0.9, -2.2, 2.2) * params().swing
  }

  return {
    canvas,
    ready: (slug) => ok && enabled && get(slug).status === 'ready',
    prepare,
    burn,
    setBurnt(slug) {
      const s = get(slug)
      s.done?.()
      s.done = null
      s.burning = false
      s.burn.jump(1)
      dirty = true
    },
    hover,
    setEnabled(on) {
      enabled = on
      dirty = true
    },
    state: () => ({
      ok,
      enabled,
      ready: slabs.filter((s) => s.status === 'ready').map((s) => s.w.slug),
      fps: Math.round(fps),
      dpr,
      drawn,
    }),
  }
}
