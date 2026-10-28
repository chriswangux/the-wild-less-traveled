// The wall: a slab of basswood (light) or charred walnut (dark) drawn in one fragment shader.
// Domain-warped growth lines with latewood edges and fibre, a picture-lamp pool that leans toward
// the pointer, smoke rising off the hero, and (dark only) a few embers drifting up. Raw WebGL1 —
// no three — rendered below CSS resolution (it is soft by nature), DPR-capped, paused when hidden,
// and frozen to a single still under reduced motion. No WebGL → `.no-webgl` CSS poster.
import { params, onParam } from './config'
import { onTheme, resolveTheme } from './theme'
import { onTick } from './loop'
import { Tween, ease, follow, prefersReducedMotion } from './ease'

const VERT = `attribute vec2 a;void main(){gl_Position=vec4(a,0.,1.);}`
const FRAG = `
precision highp float;
uniform vec2 uRes, uView, uLampPos;
uniform float uTime, uScroll, uDark, uHeat, uWarm, uDim;
uniform float uLamp, uGrain, uSmoke, uEmbers, uVig, uFilm, uSeed;

float hash(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float noise(vec2 p){
  vec2 i = floor(p), f = fract(p); vec2 u = f * f * (3. - 2. * f);
  return mix(mix(hash(i), hash(i + vec2(1., 0.)), u.x), mix(hash(i + vec2(0., 1.)), hash(i + vec2(1., 1.)), u.x), u.y);
}
float fbm(vec2 p){ float v = 0., a = .5; for (int i = 0; i < 5; i++){ v += a * noise(p); p = p * 2.03 + vec2(17.1, 9.2); a *= .5; } return v; }

void main(){
  vec2 uv = gl_FragCoord.xy / uRes;
  vec2 v = vec2(uv.x, 1. - uv.y);                 // viewport, y down
  float aspect = uView.x / uView.y;
  // wall space: CSS px / 900, the grain is pinned to the page at 0.35x scroll (a physical wall)
  vec2 p = vec2(v.x * uView.x, v.y * uView.y + uScroll * .35) / 900. + uSeed;

  // growth lines: warped bands, slow earlywood ramp into a crisp latewood edge
  float warp = fbm(p * vec2(.55, 2.1) + 3.) * 1.7 + fbm(p * vec2(1.4, 5.) - 7.) * .35;
  float g = p.y * 8.5 + warp * 2.6;
  float f = fract(g);
  float late = smoothstep(.5, .97, f) * (1. - smoothstep(.97, 1., f));
  late *= late;
  float fibre = noise(vec2(p.x * 2.5, p.y * 190.)) * noise(vec2(p.x * 9., p.y * 60.));
  float figure = fbm(p * vec2(.9, 3.5) + 11.);    // broad tonal figure across the slab

  // picture lamp: a soft ellipse, warmed up by the entrance, dimmed when a piece is open
  vec2 d = (v - uLampPos) * vec2(aspect, 1.55);
  float pool = exp(-dot(d, d) * 2.4) * uWarm * (1. - uDim * .75);

  // uGrain is the one "Grain" amount (1 = the original, contrasty wall; default .5). The latewood
  // lines and fibre scale with it; the broad figure only partly, so a quiet wall still reads as wood.
  float fig = .3 + .7 * uGrain;
  // basswood wall (light)
  vec3 lw = vec3(.953, .929, .890);
  lw = mix(lw, vec3(.925, .885, .826), figure * .55 * fig);
  lw = mix(lw, vec3(.78, .675, .54), late * .13 * uGrain);
  lw -= fibre * .018 * uGrain;
  lw += vec3(.045, .03, .008) * pool * uLamp;
  // charred walnut wall (dark): lamp rakes the grain out of the dark. Tuned on its own: char reads
  // louder than basswood at the same amount, so its lines sit a little lower under the default.
  vec3 dw = vec3(.082, .066, .054);
  dw = mix(dw, vec3(.105, .082, .064), figure * .7 * fig);
  float rake = .55 + pool * 1.6 * uLamp;
  float gd = uGrain * mix(.8, 1., clamp(uGrain, 0., 1.));
  dw = mix(dw, vec3(.19, .13, .085), late * .3 * gd * rake);
  dw += fibre * .012 * gd * rake;
  dw += vec3(.11, .062, .028) * pool * uLamp;
  vec3 col = mix(lw, dw, uDark);

  // smoke curling up off the hero (time drives it; reduced motion freezes it)
  vec2 sp = vec2(v.x * aspect * 1.3, v.y * 1.1 + uTime * .05);
  float s = fbm(sp * 2.2 + vec2(fbm(sp * 1.2 - vec2(0., uTime * .03)) * 1.6, 0.));
  s = smoothstep(.48, .86, s) * smoothstep(1.15, .25, v.y) * smoothstep(-.1, .45, v.y);
  float smoke = s * uHeat * uSmoke;
  col = mix(col, mix(vec3(.6, .565, .52), vec3(.36, .33, .31), uDark), smoke * mix(.09, .13, uDark));

  // embers (dark): sparse sparks drifting up through a fixed lattice that slides with time
  float em = 0.;
  for (int k = 0; k < 2; k++) {
    float fk = float(k);
    vec2 gp = vec2(v.x * aspect * (16. + fk * 9.), v.y * (9. + fk * 6.) + uTime * (.55 + fk * .35));
    vec2 id = floor(gp);
    float r = hash(id + fk * 31.);
    if (r > .955) {
      vec2 c = vec2(hash(id + 7.1), hash(id + 3.3)) - .5;
      c.x += sin(uTime * 1.3 + r * 40.) * .18;
      float dd = length(fract(gp) - .5 - c * .7);
      float flick = .55 + .45 * sin(uTime * (6. + r * 9.) + r * 90.);
      em += smoothstep(.09, 0., dd) * flick * (1. - fk * .45);
    }
  }
  em *= uDark * uEmbers * (.25 + .75 * uHeat) * smoothstep(0., .35, v.y);
  col += vec3(1., .5, .18) * em * .55;

  // vignette: a gentle warm falloff in light, a deeper room in dark
  vec2 q = (v - .5) * vec2(1., 1.15);
  float vig = dot(q, q);
  col *= 1. - uVig * vig * mix(.16, .62, uDark);
  col *= 1. - uDim * mix(.05, .25, uDark);

  // film grain
  col += (hash(gl_FragCoord.xy + fract(uTime * 7.3) * 91.) - .5) * uFilm;
  gl_FragColor = vec4(col, 1.);
}`

export interface Atmosphere {
  heat: number // 0..1 hero heat (smoke + embers)
  lampX: number
  lampY: number
  dim: number // 0..1 viewer open
  scroll: number
  ok: boolean
  still(): string | null
}

export function initAtmosphere(canvas: HTMLCanvasElement): Atmosphere {
  const state: Atmosphere = { heat: 1, lampX: 0.5, lampY: 0.32, dim: 0, scroll: 0, ok: false, still: () => null }
  const gl = canvas.getContext('webgl', { antialias: false, alpha: false, premultipliedAlpha: false, preserveDrawingBuffer: false, powerPreference: 'low-power' })
  const fail = () => {
    document.documentElement.classList.add('no-webgl')
    return state
  }
  if (!gl) return fail()
  const sh = (type: number, src: string) => {
    const s = gl.createShader(type)!
    gl.shaderSource(s, src)
    gl.compileShader(s)
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) || 'shader')
    return s
  }
  let prog: WebGLProgram
  try {
    prog = gl.createProgram()!
    gl.attachShader(prog, sh(gl.VERTEX_SHADER, VERT))
    gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FRAG))
    gl.linkProgram(prog)
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog) || 'link')
  } catch (e) {
    console.warn('[wood] wall shader unavailable, using the poster', e)
    return fail()
  }
  gl.useProgram(prog)
  const buf = gl.createBuffer()
  gl.bindBuffer(gl.ARRAY_BUFFER, buf)
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW)
  const loc = gl.getAttribLocation(prog, 'a')
  gl.enableVertexAttribArray(loc)
  gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0)
  const U = (n: string) => gl.getUniformLocation(prog, n)
  const u = {
    res: U('uRes'), view: U('uView'), lamp: U('uLampPos'), time: U('uTime'), scroll: U('uScroll'),
    dark: U('uDark'), heat: U('uHeat'), warm: U('uWarm'), dim: U('uDim'),
    lampI: U('uLamp'), grain: U('uGrain'), smoke: U('uSmoke'), embers: U('uEmbers'), vig: U('uVig'), film: U('uFilm'), seed: U('uSeed'),
  }
  gl.uniform1f(u.seed, 3.7)
  state.ok = true

  let lost = false
  canvas.addEventListener('webglcontextlost', (e) => {
    e.preventDefault()
    lost = true
    document.documentElement.classList.add('no-webgl')
  })
  canvas.addEventListener('webglcontextrestored', () => location.reload())

  let dirty = true
  const dark = new Tween(resolveTheme() === 'dark' ? 1 : 0)
  const warm = new Tween(0)
  let reduced = prefersReducedMotion()
  matchMedia('(prefers-reduced-motion: reduce)').addEventListener('change', (e) => {
    reduced = e.matches
    dirty = true
  })
  onTheme((r) => {
    dark.set(r === 'dark' ? 1 : 0, reduced ? 0 : 650, ease('glide'))
    dirty = true
  })
  onParam(() => {
    resize()
    dirty = true
  })

  let W = 0, H = 0
  function resize() {
    const mobile = innerWidth < 700
    const dpr = Math.min(devicePixelRatio || 1, mobile ? 1 : 1.5)
    const scale = Math.max(0.3, Math.min(1, params().bgResolution)) * (mobile ? 0.8 : 1)
    W = Math.max(2, Math.round(innerWidth * dpr * scale))
    H = Math.max(2, Math.round(innerHeight * dpr * scale))
    if (canvas.width !== W || canvas.height !== H) {
      canvas.width = W
      canvas.height = H
    }
    gl!.viewport(0, 0, W, H)
    dirty = true
  }
  addEventListener('resize', resize)
  resize()

  let time = 0
  let lx = state.lampX, ly = state.lampY, lastDim = -1, lastScroll = -1, lastHeat = -1
  const born = performance.now()
  // the lamp warms up on arrival: the first beat of the entrance
  warm.set(1, reduced ? 0 : 1800 * params().motionScale, ease('breath'), born)

  onTick((now, dt) => {
    if (lost) return
    const animating = !reduced
    if (animating) time += (dt / 1000) * (state.dim > 0.99 ? 0 : 1)
    dark.tick(now)
    warm.tick(now)
    lx = follow(lx, state.lampX, dt, reduced ? 0 : 260)
    ly = follow(ly, state.lampY, dt, reduced ? 0 : 260)
    const moving = !dark.done || !warm.done || Math.abs(lx - state.lampX) > 1e-4 || Math.abs(ly - state.lampY) > 1e-4
    const changed = state.dim !== lastDim || state.scroll !== lastScroll || state.heat !== lastHeat
    // a fully open viewer covers the wall: hold the last frame instead of drawing under it
    if (state.dim > 0.99 && !moving && !dirty && !changed) return
    if (!animating && !moving && !dirty && !changed) return
    lastDim = state.dim
    lastScroll = state.scroll
    lastHeat = state.heat
    dirty = false
    const p = params()
    gl!.uniform2f(u.res, W, H)
    gl!.uniform2f(u.view, innerWidth, innerHeight)
    gl!.uniform2f(u.lamp, lx, ly)
    gl!.uniform1f(u.time, time)
    gl!.uniform1f(u.scroll, reduced ? 0 : state.scroll)
    gl!.uniform1f(u.dark, dark.value)
    gl!.uniform1f(u.heat, state.heat)
    gl!.uniform1f(u.warm, warm.value)
    gl!.uniform1f(u.dim, state.dim)
    gl!.uniform1f(u.lampI, p.lamp)
    gl!.uniform1f(u.grain, p.grain)
    gl!.uniform1f(u.smoke, p.smoke)
    gl!.uniform1f(u.embers, p.embers)
    gl!.uniform1f(u.vig, p.vignette)
    gl!.uniform1f(u.film, reduced ? p.filmGrain * 0.5 : p.filmGrain)
    gl!.drawArrays(gl!.TRIANGLES, 0, 3)
    canvas.classList.add('is-on')
  })
  state.still = () => {
    try {
      return canvas.toDataURL('image/jpeg', 0.8)
    } catch {
      return null
    }
  }
  return state
}
