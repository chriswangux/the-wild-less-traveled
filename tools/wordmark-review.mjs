// Builds the wordmark design review: _design-reviews/2026-10-27-twlt-wordmark.html
// One self-contained file: the src/brand bundle is inlined and the valley stills are base64 WebP.
//   node tools/wordmark-review.mjs            (stills from .scratch/wordmark/png/<look>-<t>-1440.png)
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { site, writeWebp } from './lib.mjs'

const OUT = join(site, '_design-reviews/2026-10-27-twlt-wordmark.html')
const STILLS = join(site, '.scratch/wordmark/png')
const CACHE = join(site, '.scratch/wordmark/review-webp')
mkdirSync(CACHE, { recursive: true })

const js = execFileSync(join(site, 'node_modules/.bin/esbuild'), [join(site, 'src/brand/index.ts'), '--bundle', '--format=iife', '--global-name=TWLTBrand', '--minify'], { encoding: 'utf8' })

const LOOKS = [
  { id: 'naturalist', name: 'Naturalist', tone: 'light' },
  { id: 'firewatch', name: 'Firewatch', tone: 'light' },
  { id: 'topo', name: 'Topo', tone: 'light' },
  { id: 'sumi', name: 'Sumi', tone: 'dark' },
  { id: 'pyrograph', name: 'Pyrograph', tone: 'dark' },
]
const TIMES = [
  { id: '05', name: 'Day' },
  { id: '074', name: 'Dusk' },
  { id: '002', name: 'Night' },
]
const img = {}
for (const l of LOOKS) for (const t of TIMES) {
  const png = join(STILLS, `${l.id}-${t.id}-1440.png`)
  const webp = join(CACHE, `${l.id}-${t.id}.webp`)
  if (!existsSync(webp)) writeWebp(readFileSync(png), webp, { width: 1440, quality: 64 })
  img[`${l.id}-${t.id}`] = 'data:image/webp;base64,' + readFileSync(webp).toString('base64')
}

const CRITIQUE = {
  pass1: [
    'V, W and A vertices dropped below the baseline. The offset outline put the mitre on the wrong side; swapped, and every carved stroke is now clipped flat to its line, as wood type is cut.',
    'Drybrush was too destroyed to read. Now 11 wider bristles, less dry-out, fewer gaps.',
    'Contour rings sat too close and merged; the gap was opened to 38. Trail letters were made heavier.',
    'Blaze: the stencil bridges disappear at corner size. Ember: a monoline under a glow reads as a stock rounded font.',
  ],
  pass2: [
    'A thin white Λ cut through the middle apex of every W, from a self-intersecting offset at the sharp corner. Strokes are now split at sharp corners, each arm outlined alone, and a corner wedge joins them.',
    'Slivers (the long gouge scratches) could turn a corner and slice an arm off. They now stay on the longest straight arm.',
    'Summit’s snowline was a hairline at 66px. It is now cut wider and deeper, so it reads in the corner.',
    'Contour’s rings were perfect offsets and looked machine-drawn. Each ring now wanders on its own surveyed line.',
    'Badge’s small lines fell to about 9px caps in the corner. It now mounts at 1.35x the height.',
    'Killed trail, ember and blaze (reasons below). They stay reachable with ?wordmark= for comparison.',
  ],
}

const html = `<!doctype html>
<html lang="en" data-theme="dark">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>TWLT · Wordmark review · 2026-10-27</title>
<script>(function(){try{var s=localStorage.getItem('twlt-review-theme')||'system';var d=s==='system'?(matchMedia('(prefers-color-scheme: light)').matches?'light':'dark'):s;document.documentElement.dataset.theme=d;document.documentElement.dataset.pref=s}catch(e){}})()</script>
<style>
:root{--bg:#1A1816;--surface:#22201D;--surface2:#2A2724;--text:#E8E2DA;--text2:#B8AFA4;--muted:#9A9088;--accent:#C8A064;--border:rgba(232,226,218,.12);--win:#9CC18A;--kill:#E08A74}
[data-theme=light]{--bg:#F5F2EE;--surface:#EBE7E1;--surface2:#E2DDD5;--text:#2A2420;--text2:#4A4A4A;--muted:#6B6B6B;--accent:#8A6820;--border:rgba(42,36,32,.14);--win:#3F6B2E;--kill:#A3402A}
*{box-sizing:border-box}
html,body{margin:0;background:var(--bg);color:var(--text);font:15px/1.55 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;transition:background .35s ease,color .35s ease}
.wrap{max-width:1480px;margin:0 auto;padding:40px 36px 80px}
h1{font:italic 500 34px/1.15 Georgia,serif;color:var(--accent);margin:0 0 6px}
h2{font:600 13px/1 -apple-system,sans-serif;letter-spacing:.12em;text-transform:uppercase;color:var(--muted);margin:56px 0 18px}
p{margin:0 0 10px;color:var(--text2)}
.brief{font:italic 17px/1.5 Georgia,serif;color:var(--text);border-left:2px solid var(--accent);padding:2px 0 2px 14px;margin:16px 0 22px;max-width:760px}
.bar{position:sticky;top:0;z-index:5;display:flex;flex-wrap:wrap;gap:14px 22px;align-items:center;padding:12px 0;background:color-mix(in srgb,var(--bg) 92%,transparent);backdrop-filter:blur(8px);border-bottom:1px solid var(--border)}
.seg{display:inline-flex;border:1px solid var(--border);border-radius:9px;padding:2px;background:var(--surface)}
.seg button{all:unset;cursor:pointer;padding:6px 12px;border-radius:7px;font-size:13px;color:var(--text2);transition:background .2s ease,color .2s ease}
.seg button[aria-pressed=true]{background:var(--surface2);color:var(--text);box-shadow:0 1px 2px rgba(0,0,0,.18)}
.seg button:focus-visible,.btn:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
.lbl{font-size:12px;color:var(--muted);margin-right:6px;letter-spacing:.04em}
.btn{all:unset;cursor:pointer;display:inline-flex;align-items:center;gap:6px;padding:6px 12px;border-radius:8px;border:1px solid var(--border);font-size:13px;color:var(--text);background:var(--surface);transition:background .2s ease}
.btn:hover{background:var(--surface2)}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(640px,1fr));gap:26px}
.card{background:var(--surface);border:1px solid var(--border);border-radius:14px;overflow:hidden}
.card.winner{border-color:color-mix(in srgb,var(--win) 60%,transparent);box-shadow:0 0 0 1px color-mix(in srgb,var(--win) 35%,transparent)}
.head{display:flex;gap:14px;align-items:flex-start;padding:16px 18px 10px}
.num{font:italic 500 28px/1 Georgia,serif;color:var(--accent);min-width:34px}
.head h3{margin:0 0 3px;font:600 17px/1.25 -apple-system,sans-serif}
.chip{display:inline-block;font-size:11px;letter-spacing:.08em;text-transform:uppercase;padding:2px 8px;border-radius:99px;margin-left:8px;vertical-align:2px;border:1px solid currentColor}
.chip.winner{color:var(--win)}.chip.alternate{color:var(--muted)}.chip.killed{color:var(--kill)}
.head .line{font-size:14px;color:var(--text2);margin:0}
.head .motion{font-size:13px;color:var(--muted);margin:4px 0 0}
.head .btn{margin-left:auto;flex:none}
.why{margin:0 18px 12px;padding:9px 12px;border-radius:9px;background:var(--surface2);font-size:13px;color:var(--text2)}
.panes{display:grid;gap:0}
.pane{position:relative;overflow:hidden}
.pane .cap{position:absolute;right:10px;bottom:8px;font-size:11px;letter-spacing:.06em;color:#F3EDE4;background:rgba(18,14,10,.55);padding:2px 7px;border-radius:5px}
.corner{height:190px;background-repeat:no-repeat;background-size:1440px auto;background-position:0 0}
.large{aspect-ratio:16/9;background-size:cover;background-position:center}
.mk{position:absolute}
.corner .mk{left:44px;top:40px;--wm-h:66px}
.large .mk{left:50%;top:44%;transform:translate(-50%,-50%);--wm-h:clamp(90px,22%,170px)}
.mk[data-tone=light]{color:#EDD3A0;filter:drop-shadow(0 0 1.5px rgba(16,10,6,.6)) drop-shadow(0 1px 8px rgba(16,10,6,.45))}
.mk[data-tone=dark]{color:#231710;filter:drop-shadow(0 0 1.5px rgba(245,238,225,.7)) drop-shadow(0 1px 8px rgba(245,238,225,.5))}
.large .mk[data-tone=light]{filter:drop-shadow(0 0 2px rgba(16,10,6,.55)) drop-shadow(0 2px 18px rgba(16,10,6,.5))}
.critique{display:grid;grid-template-columns:1fr 1fr;gap:26px}
.critique ol{margin:0;padding-left:20px;color:var(--text2)}
.critique li{margin:0 0 8px}
.box{background:var(--surface);border:1px solid var(--border);border-radius:14px;padding:18px 22px}
.box h3{margin:0 0 10px;font:600 15px/1.3 -apple-system,sans-serif}
.mono{display:flex;gap:26px;align-items:flex-end;flex-wrap:wrap}
.mono figure{margin:0;text-align:center;font-size:12px;color:var(--muted)}
.mono img{display:block;margin:0 auto 6px}
.classic{font:italic 500 28px/1 "Playfair Display",Georgia,serif;color:#C8A064}
@media (max-width:760px){.grid{grid-template-columns:1fr}.critique{grid-template-columns:1fr}.wrap{padding:24px 16px}}
@media (prefers-reduced-motion:reduce){*{transition:none!important}}
</style>
</head>
<body>
<div class="wrap">
<h1>The Wild Less Traveled — a wordmark of its own</h1>
<p>Eight custom-drawn directions for the top-left mark over the live valley. Every letter is an original path drawn in <code>src/brand/</code>: no font file and no outlined type. Each one plays its load motion when it scrolls in. Replay it with the button. Corner panes are 1:1 with the site at 1440×900 (66px tall, at 44,40). Large panes show the boot pose, centred over the haze.</p>
<p class="brief">“I don't like those logo text anymore. make something custom instead of off the shelf typography. That feels wild, rugged and earthy with motion.”</p>

<div class="bar" role="toolbar" aria-label="Review controls">
  <span><span class="lbl">Time</span><span class="seg" data-ctl="time">${TIMES.map((t, i) => `<button data-v="${t.id}" aria-pressed="${i === 0}">${t.name}</button>`).join('')}</span></span>
  <span><span class="lbl">Look</span><span class="seg" data-ctl="look">${LOOKS.map((l, i) => `<button data-v="${l.id}" aria-pressed="${i === 0}">${l.name}</button>`).join('')}</span></span>
  <button class="btn" id="replay-all">Replay all</button>
  <span style="margin-left:auto"><span class="lbl">Theme</span><span class="seg" data-ctl="theme"><button data-v="light">Light</button><button data-v="dark">Dark</button><button data-v="system">System</button></span></span>
</div>

<h2>The pick</h2>
<div class="box"><h3 id="pick-title"></h3><p id="pick-why"></p><p>Live now as the default. Try any other with <code>?wordmark=&lt;id&gt;</code>, or <code>__twlt.setWordmark(id)</code>. The choice is remembered in <code>localStorage['twlt-wordmark']</code>. <code>?wordmark=classic</code> brings back the old Playfair line: <span class="classic">The Wild Less Traveled</span></p></div>

<h2>Directions</h2>
<div class="grid" id="live"></div>

<h2>Killed — and why</h2>
<div class="grid" id="killed"></div>

<h2>Critique log</h2>
<div class="critique">
  <div class="box"><h3>Pass 1 — first render of all eight</h3><ol>${CRITIQUE.pass1.map((x) => `<li>${x}</li>`).join('')}</ol></div>
  <div class="box"><h3>Pass 2 — corner size, both tones</h3><ol>${CRITIQUE.pass2.map((x) => `<li>${x}</li>`).join('')}</ol></div>
</div>

<h2>Monogram</h2>
<div class="box mono" id="mono"></div>
</div>

<script>${js}</script>
<script>
const IMG = ${JSON.stringify(img)}
const LOOKS = ${JSON.stringify(LOOKS)}
const B = TWLTBrand
const state = { time: '05', look: 'naturalist' }
const mounted = []
const order = B.MARKS.slice().sort((a, b) => ({ winner: 0, alternate: 1, killed: 2 })[B.VERDICT[a.id].status] - ({ winner: 0, alternate: 1, killed: 2 })[B.VERDICT[b.id].status])
const win = order[0]
document.getElementById('pick-title').textContent = 'Winner: ' + win.name
document.getElementById('pick-why').textContent = B.VERDICT[win.id].why
order.forEach((m, i) => {
  const v = B.VERDICT[m.id]
  const card = document.createElement('article')
  card.className = 'card ' + v.status
  card.innerHTML = '<div class="head"><div class="num">' + String(i + 1).padStart(2, '0') + '</div><div><h3>' + m.name + '<span class="chip ' + v.status + '">' + v.status + '</span></h3><p class="line">' + m.line + '</p><p class="motion"><b>Motion.</b> ' + m.motion + '</p></div><button class="btn" aria-label="Replay ' + m.name + '">Replay</button></div>' +
    '<p class="why"><code>?wordmark=' + m.id + '</code> — ' + v.why + '</p>' +
    '<div class="panes"><div class="pane corner"><div class="mk"></div><span class="cap">1:1 corner</span></div><div class="pane large"><div class="mk"></div><span class="cap">boot pose</span></div></div>'
  document.getElementById(v.status === 'killed' ? 'killed' : 'live').appendChild(card)
  const ms = [...card.querySelectorAll('.mk')].map((el) => B.mountWordmark(el, m.id, { animate: false }))
  const replay = () => ms.forEach((x) => x.replay(150))
  card.querySelector('.btn').addEventListener('click', replay)
  mounted.push({ card, replay })
  new IntersectionObserver((es, ob) => { if (es[0].isIntersecting) { replay(); ob.disconnect() } }, { threshold: 0.45 }).observe(card)
})
function paint() {
  const key = state.look + '-' + state.time
  const tone = LOOKS.find((l) => l.id === state.look).tone
  for (const p of document.querySelectorAll('.pane')) p.style.backgroundImage = 'url(' + IMG[key] + ')'
  for (const mk of document.querySelectorAll('.mk')) mk.dataset.tone = tone
}
function seg(name, cb) {
  const el = document.querySelector('[data-ctl=' + name + ']')
  el.addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return
    for (const x of el.children) x.setAttribute('aria-pressed', String(x === b))
    cb(b.dataset.v)
  })
  return el
}
seg('time', (v) => { state.time = v; paint() })
seg('look', (v) => { state.look = v; paint() })
const th = seg('theme', (v) => {
  localStorage.setItem('twlt-review-theme', v)
  document.documentElement.dataset.pref = v
  document.documentElement.dataset.theme = v === 'system' ? (matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark') : v
})
for (const b of th.children) b.setAttribute('aria-pressed', String(b.dataset.v === (document.documentElement.dataset.pref || 'system')))
matchMedia('(prefers-color-scheme: light)').addEventListener('change', (e) => { if ((document.documentElement.dataset.pref || 'system') === 'system') document.documentElement.dataset.theme = e.matches ? 'light' : 'dark' })
document.getElementById('replay-all').addEventListener('click', () => mounted.forEach((m) => m.replay()))
const mono = B.summitMonogram({ size: 64 })
const url = 'data:image/svg+xml,' + encodeURIComponent(mono)
document.getElementById('mono').innerHTML = [16, 32, 64, 180].map((s) => '<figure><img src="' + url + '" width="' + s + '" height="' + s + '" alt="Summit monogram at ' + s + 'px"><figcaption>' + s + 'px</figcaption></figure>').join('') +
  '<p style="max-width:420px;margin:0 0 6px">The summit’s peak W on its own. It is the tab icon while Summit is the wordmark; the other marks keep the old leaf favicon.</p>'
paint()
</script>
</body>
</html>
`
writeFileSync(OUT, html)
console.log(OUT, (html.length / 1024 / 1024).toFixed(2) + ' MB')
