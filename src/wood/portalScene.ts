import * as THREE from 'three'
import { clamp, follow, mulberry32, smoothstep } from './ease'
import * as G from './portalGeometry'

const PALETTES = {
  light: {
    grass: '#8F9B6C', rock: '#A99C87', snow: '#EBE7D7', sand: '#C8B690',
    tree: '#496A50', wood: '#AE7950', soil: '#86664D', trail: '#D5BD94',
    water: '#527F83', sky: '#D0D9C6', cedar: '#A3492D', stone: '#8D8980',
    sun: '#FFE6C3', ambient: '#DAE4D6',
  },
  dark: {
    grass: '#738667', rock: '#9F8E83', snow: '#E1D2C0', sand: '#B59A78',
    tree: '#4C705C', wood: '#805139', soil: '#73523E', trail: '#C6A785',
    water: '#426F7C', sky: '#A5BED0', cedar: '#BE603D', stone: '#817C77',
    sun: '#FFBC82', ambient: '#A0B4CF',
  },
}
type ColorKey = keyof typeof PALETTES.light
type Theme = keyof typeof PALETTES
const VERTEX = `
varying vec2 vUv;
void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }
`

export function createPortalScene(canvas: HTMLCanvasElement, theme: Theme) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'low-power' })
  renderer.setClearColor(0x15110e, 0)
  renderer.outputColorSpace = THREE.SRGBColorSpace
  renderer.toneMapping = THREE.ACESFilmicToneMapping
  renderer.toneMappingExposure = 1.25
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = THREE.PCFSoftShadowMap
  renderer.shadowMap.autoUpdate = false
  const scene = new THREE.Scene(), world = new THREE.Group()
  scene.add(world)
  const camera = new THREE.PerspectiveCamera(30, 1, 0.05, 30)
  const colors = Object.fromEntries((Object.keys(PALETTES.light) as ColorKey[]).map(k =>
    [k, [new THREE.Color(PALETTES.light[k]), new THREE.Color(PALETTES.dark[k])]])) as Record<ColorKey, THREE.Color[]>
  const bindings: { color: THREE.Color; key: ColorKey }[] = []
  const color = (key: ColorKey) => {
    const c = new THREE.Color(PALETTES[theme][key])
    bindings.push({ color: c, key })
    return c
  }
  const material = (key: ColorKey, vertexColors = false) => {
    const m = new THREE.MeshLambertMaterial({ vertexColors })
    m.color = color(key)
    return m
  }
  const mesh = (g: THREE.BufferGeometry, m: THREE.Material, casts = true) => {
    const o = new THREE.Mesh(g, m)
    o.castShadow = casts; o.receiveShadow = true
    world.add(o)
    return o
  }
  const light = new THREE.DirectionalLight(0xffe6c3, 2.6)
  light.color = color('sun')
  light.position.set(-2.2, 3.2, 1.8)
  light.castShadow = true
  Object.assign(light.shadow.camera, { left: -1.6, right: 1.6, top: 1.7, bottom: -1.4, near: 0.1, far: 8 })
  light.shadow.mapSize.set(512, 512)
  light.shadow.bias = -0.0004
  light.shadow.normalBias = 0.004
  const ambient = new THREE.HemisphereLight(0xdae4d6, 0x564633, 1.6)
  ambient.color = color('ambient')
  scene.add(light, ambient)

  const terrain = G.terrainGeometry(), wall = G.wallGeometry()
  const paint: { attribute: THREE.BufferAttribute; light: Float32Array; dark: Float32Array }[] = []
  for (const [g, isWall] of [[terrain, false], [wall, true]] as const) {
    const p = g.getAttribute('position'), n = g.getAttribute('normal')
    const palettes = [new Float32Array(p.count * 3), new Float32Array(p.count * 3)]
    const c = new THREE.Color()
    for (let t = 0; t < 2; t++) for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i)
      if (isWall) {
        const strata = Math.sin(y * 118 + G.noise(x * 4, z * 4) * 7) * 0.5 + 0.5
        c.copy(colors.soil[t]).lerp(colors.sand[t], strata * 0.12)
      } else {
        const stone = clamp(smoothstep(0.16, 0.52, y) + (1 - smoothstep(0.48, 0.85, n.getY(i))) * 0.55)
        c.copy(colors.grass[t]).lerp(colors.rock[t], stone)
        c.lerp(colors.sand[t], 1 - smoothstep(-0.02, 0.055, y))
        c.lerp(colors.trail[t], (1 - smoothstep(0.009, 0.019, G.trailDistance(x, z))) * 0.9)
        c.lerp(colors.snow[t], smoothstep(0.54, 0.66, y + G.noise(x * 18, z * 18) * 0.05))
        c.multiplyScalar(0.94 + G.noise(x * 24, z * 24) * 0.12)
      }
      c.toArray(palettes[t], i * 3)
    }
    const attribute = new THREE.BufferAttribute(new Float32Array(palettes[theme === 'dark' ? 1 : 0]), 3)
    g.setAttribute('color', attribute)
    paint.push({ attribute, light: palettes[0], dark: palettes[1] })
    mesh(g, new THREE.MeshLambertMaterial({ vertexColors: true }), isWall)
  }

  const wood = material('wood')
  wood.onBeforeCompile = shader => {
    shader.vertexShader = `varying vec3 vWood;\n${shader.vertexShader}`
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWood = position;')
    shader.fragmentShader = `varying vec3 vWood;\n${shader.fragmentShader}`
      .replace('#include <color_fragment>', `#include <color_fragment>
        float grain = sin(vWood.y * 620. + sin(vWood.x * 17. + vWood.z * 11.) * 2.5);
        diffuseColor.rgb *= .91 + .09 * grain;
      `)
  }
  wood.customProgramCacheKey = () => 'wood-portal-plinth-v1'
  mesh(G.plinthGeometry(), wood)

  const trees = G.treePlacements()
  const forest = new THREE.InstancedMesh(G.treeGeometry(), material('tree', true), trees.length)
  const pose = new THREE.Object3D()
  trees.forEach((t, i) => {
    pose.position.set(t.x, t.y, t.z); pose.rotation.set(0, t.angle, 0); pose.scale.setScalar(t.size); pose.updateMatrix()
    forest.setMatrixAt(i, pose.matrix)
    forest.setColorAt(i, new THREE.Color().setScalar(t.tint))
  })
  forest.castShadow = forest.receiveShadow = true
  world.add(forest)

  const r = mulberry32(21), rocks: THREE.Matrix4[] = []
  for (let i = 0; i < 500 && rocks.length < 28; i++) {
    const a = r() * Math.PI * 2, rad = Math.sqrt(r()) * 0.92, x = Math.cos(a) * rad, z = Math.sin(a) * rad
    const y = G.height(x, z), shore = G.lakeDistance(x, z)
    if (G.trailDistance(x, z) < 0.03 || !(shore > 0.9 && shore < 1.1 || y > 0.25)) continue
    pose.position.set(x, y, z); pose.rotation.set(r(), r() * 6, 0)
    const s = 0.012 + r() * 0.022
    pose.scale.set(s * 1.2, s * 0.6, s); pose.updateMatrix()
    rocks.push(pose.matrix.clone())
  }
  const stones = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1), material('stone'), rocks.length)
  rocks.forEach((m, i) => stones.setMatrixAt(i, m))
  stones.castShadow = stones.receiveShadow = true
  world.add(stones)

  const time = { value: 0 }
  const water = new THREE.ShaderMaterial({
    uniforms: { uTime: time, uWater: { value: color('water') }, uSky: { value: color('sky') }, uSand: { value: color('sand') } },
    transparent: true,
    vertexShader: `
      attribute float aDepth;
      varying float vDepth;
      varying vec3 vPos;
      void main() {
        vDepth = aDepth; vPos = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform vec3 uWater, uSky, uSand;
      varying float vDepth;
      varying vec3 vPos;
      void main() {
        float edge = smoothstep(0., fwidth(vDepth) * 1.5 + .001, vDepth);
        if (edge < .01) discard;
        float phase = vPos.z * 100. + sin(vPos.x * 17. + uTime * .22) * 1.3 - uTime * .8;
        float ripple = sin(phase), footprint = fwidth(phase);
        float gleam = smoothstep(.88 - fwidth(ripple), 1. + fwidth(ripple), ripple)
          * exp(-.75 * footprint * footprint);
        vec3 col = mix(uSand * .65, uWater, smoothstep(0., .045, vDepth));
        col = mix(col, uSky, .08 + gleam * .12);
        gl_FragColor = vec4(col, edge);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  })
  mesh(G.waterGeometry(), water, false).position.y = 0.001
  const cedar = material('cedar'); cedar.side = THREE.DoubleSide
  const canoe = mesh(G.canoeGeometry(), cedar, false)
  const seat = mesh(new THREE.BoxGeometry(0.009, 0.004, 0.033), wood, false)
  canoe.add(seat)
  seat.position.set(-0.025, -0.002, 0)

  const fire = new THREE.Group()
  fire.position.set(G.FIRE.x, G.height(G.FIRE.x, G.FIRE.z) + 0.008, G.FIRE.z)
  world.add(fire)
  const logs = new THREE.Group()
  for (let i = 0; i < 3; i++) {
    const log = new THREE.Mesh(new THREE.CylinderGeometry(0.007, 0.008, 0.055, 6), wood)
    log.rotation.set(0.7, i * Math.PI * 2 / 3, 0.8); log.position.y = 0.012
    logs.add(log)
  }
  fire.add(logs)
  const flameMaterial = new THREE.MeshBasicMaterial({ color: 0xffa248 })
  const flame = new THREE.Mesh(new THREE.IcosahedronGeometry(0.026, 1), flameMaterial)
  flame.position.y = 0.038
  fire.add(flame)
  const heart = new THREE.Mesh(new THREE.IcosahedronGeometry(0.016, 1), new THREE.MeshBasicMaterial({ color: 0xffe6af }))
  heart.position.set(0, 0.027, 0.013); heart.scale.y = 1.55
  fire.add(heart)
  const fireLight = new THREE.PointLight(0xff9f49, 0.016, 0.5, 2)
  fireLight.position.y = 0.07
  fire.add(fireLight)
  const sparksGeometry = new THREE.BufferGeometry()
  const sparkPoints = new Float32Array(7 * 3)
  sparksGeometry.setAttribute('position', new THREE.BufferAttribute(sparkPoints, 3))
  const sparks = new THREE.Points(sparksGeometry, new THREE.PointsMaterial({ color: 0xffd69a, size: 0.005, transparent: true, opacity: 0.75, depthWrite: false }))
  fire.add(sparks)

  const shadow = new THREE.Mesh(new THREE.PlaneGeometry(3.1, 3.1), new THREE.ShaderMaterial({
    vertexShader: VERTEX,
    fragmentShader: `
      varying vec2 vUv;
      void main() {
        float a = exp(-dot(vUv - .5, vUv - .5) * 17.) * .2;
        gl_FragColor = vec4(.12, .07, .035, a * (1. - smoothstep(.28, .5, length(vUv - .5))));
      }
    `,
    transparent: true, depthWrite: false,
  }))
  shadow.rotation.x = -Math.PI / 2; shadow.position.y = -0.407
  scene.add(shadow)
  world.updateMatrixWorld(true)
  const bounds = new THREE.Box3().setFromObject(world)
  const target = bounds.getCenter(new THREE.Vector3())
  const corners: THREE.Vector3[] = []
  for (const x of [bounds.min.x, bounds.max.x]) for (const y of [bounds.min.y, bounds.max.y]) for (const z of [bounds.min.z, bounds.max.z]) corners.push(new THREE.Vector3(x, y, z))
  let fitDistance = 4, night = theme === 'dark' ? 1 : 0, targetNight = night, lastNight = -1
  const eye = new THREE.Vector3()
  function resize(w: number, h: number, dpr: number) {
    renderer.setPixelRatio(dpr)
    renderer.setSize(Math.max(1, w), Math.max(1, h), false)
    camera.aspect = w / Math.max(1, h)
    camera.updateProjectionMatrix()
    camera.position.copy(target).add(new THREE.Vector3(0, 0.53, 0.848))
    camera.lookAt(target)
    camera.updateMatrixWorld(true)
    const vf = Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2), hf = vf * camera.aspect
    fitDistance = Math.max(...corners.map(p => {
      const v = p.clone().applyMatrix4(camera.matrixWorldInverse)
      return Math.max(Math.abs(v.x) / hf, Math.abs(v.y) / vf) + v.z + 1
    })) * 1.09
  }
  function frame(t: number, dt: number, view: { x: number; y: number; lean: number; motion: number; parallax: number }, instant = false) {
    night = instant ? targetNight : follow(night, targetNight, dt, 150)
    if (Math.abs(night - targetNight) < 0.001) night = targetNight
    if (night !== lastNight) {
      bindings.forEach(b => b.color.lerpColors(colors[b.key][0], colors[b.key][1], night))
      for (const p of paint) {
        const a = p.attribute.array
        for (let i = 0; i < a.length; i++) a[i] = p.light[i] + (p.dark[i] - p.light[i]) * night
        p.attribute.needsUpdate = true
      }
      light.intensity = 2.6 - night * 0.7
      ambient.intensity = 1.6 - night * 0.55
      lastNight = night
    }
    time.value = t
    const yaw = -0.06 + Math.sin(t * 0.13) * 0.045 * view.motion + view.x * 0.08 * view.parallax
    const pitch = 0.56 + view.y * 0.035 * view.parallax
    eye.set(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch))
    camera.position.copy(target).addScaledVector(eye, fitDistance * (1 - view.lean * 0.045))
    camera.lookAt(target)
    canoe.position.set(0.01 + Math.sin(t * 0.11) * 0.045, 0.006 + Math.sin(t * 1.2) * 0.002, 0.18)
    canoe.rotation.set(Math.sin(t * 0.9) * 0.025, 0.35 + Math.sin(t * 0.09) * 0.1, Math.sin(t) * 0.04)
    const flicker = 0.88 + Math.sin(t * 12.3) * Math.sin(t * 7.7) * 0.12
    flame.scale.set(0.62, flicker * 1.4, 0.65)
    flame.rotation.y = t * 0.8
    fireLight.intensity = (0.012 + night * 0.012) * flicker
    for (let i = 0; i < 7; i++) {
      const life = (t * (0.18 + i * 0.013) + i / 7) % 1
      sparkPoints[i * 3] = Math.sin(i * 3 + t * 0.5) * life * 0.035
      sparkPoints[i * 3 + 1] = 0.05 + life * 0.14
      sparkPoints[i * 3 + 2] = Math.cos(i * 7) * life * 0.018
    }
    sparksGeometry.getAttribute('position').needsUpdate = true
    renderer.render(scene, camera)
  }
  renderer.shadowMap.needsUpdate = true
  return {
    resize, frame,
    setTheme(next: Theme) { targetNight = next === 'dark' ? 1 : 0 },
    info: () => ({ calls: renderer.info.render.calls, triangles: renderer.info.render.triangles, trees: trees.length, dpr: renderer.getPixelRatio() }),
    dispose() {
      const geometries = new Set<THREE.BufferGeometry>(), materials = new Set<THREE.Material>()
      scene.traverse(o => {
        if (o instanceof THREE.Mesh || o instanceof THREE.Points) {
          geometries.add(o.geometry)
          for (const m of Array.isArray(o.material) ? o.material : [o.material]) materials.add(m)
        }
      })
      geometries.forEach(g => g.dispose()); materials.forEach(m => m.dispose())
      light.shadow.dispose()
      renderer.dispose()
      renderer.forceContextLoss()
    },
  }
}
export type PortalScene = ReturnType<typeof createPortalScene>
