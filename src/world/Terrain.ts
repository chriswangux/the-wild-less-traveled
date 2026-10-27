/**
 * Terrain — CDLOD (Strugar 2010) over the baked heightfield.
 *
 * One 32×32 patch mesh is instanced across a distance-selected quadtree (64 m leaves → 4 km root);
 * vertices geomorph toward the next-coarser grid as they near their level's range, so there are
 * no cracks and no popping. Heights and normals come from the Float32 field texture; the surface
 * is layered in the fragment shader (warped dipping strata, triplanar grain so cliffs never smear,
 * scree, alpine and meadow grass, needle litter that turns to canopy tone with distance, moss,
 * wet shore, silt, snow by altitude, aspect, slope and wind lee) and lit by twShade, plus baked
 * horizon AO, a cool sky bounce in shadow, a warm crest rim at low sun and the rose afterglow.
 */
import * as THREE from 'three'
import { compose } from '../vendor/shader-library/core'
import { slTerrain } from '../vendor/shader-library/terrain/surface'
import { slValue } from '../vendor/shader-library/noise/value'
import { slWorley } from '../vendor/shader-library/noise/worley'
import { G, twUniforms, twField, twLighting, twClouds, twClip } from '../render/globals'
import type { Heightfield } from './Heightfield'

const GRID = 32
const MAX_NODES = 4096
/** the leaf ring: 2 m vertices within ~0.5 km, 16 m on the peaks 2.5 km out (it was 64 m) */
const LOD_BASE = 480
/** the mirror is small and soft: it can afford a much coarser selection */
const MIRROR_LOD = 0.35

const VERT = /* glsl */ `
attribute vec4 iPatch;
attribute vec2 iMorph;
uniform vec3 uLodCam;
varying vec3 vWorld;
void main() {
  vec2 g = position.xz * ${GRID}.0;
  vec2 xz = iPatch.xy + position.xz * iPatch.z;
  float h = twField(xz).r;
  float d = distance(uLodCam, vec3(xz.x, h, xz.y));
  float k = clamp((d - iMorph.x) / (iMorph.y - iMorph.x), 0.0, 1.0);
  g -= fract(g * 0.5) * 2.0 * k;
  xz = iPatch.xy + g / ${GRID}.0 * iPatch.z;
  vWorld = vec3(xz.x, twField(xz).r, xz.y);
  gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.0);
}
`

const FRAG = /* glsl */ `
varying vec3 vWorld;
uniform float uLodFar;

/** value noise projected on three planes and blended by the normal, so a cliff's texture runs
 *  across its face instead of smearing down it */
float triN(vec3 p, vec3 w, float f) {
  return w.x * slValueNoise2(p.zy * f + 1.7) + w.y * slValueNoise2(p.xz * f) + w.z * slValueNoise2(p.xy * f - 3.1);
}

/** bedrock: warped, dipping beds of uneven thickness. Antialiased by their own screen footprint
 *  (fwidth), so they resolve as texture up close and fade to a tone rather than striping far off */
vec3 rockColor(vec3 p, vec3 w, float macro, out float ledge) {
  float warp = (slValueNoise2(p.xz * 0.0035) - 0.5) * 60.0 + (slValueNoise2(p.xz * 0.021 + 7.1) - 0.5) * 14.0;
  // the whole massif dips ~6° to the south-west, as real sedimentary bedding does
  float y = p.y + warp + dot(p.xz, vec2(0.06, 0.09));
  float th = 11.0 + 7.0 * slValueNoise2(vec2(y * 0.013, 2.0));
  float sy = y / th;
  float fw = fwidth(sy);
  // beds are texture, not stripes: past a few hundred metres they give way to tone
  float k = (1.0 - smoothstep(0.25, 0.9, fw)) * (1.0 - 0.8 * smoothstep(250.0, 1100.0, length(cameraPosition - p)));
  float f = fract(sy);
  float id = floor(sy);
  float h = fract(sin(id * 127.1) * 43758.5453);
  ledge = smoothstep(0.0, 0.08, f) * (1.0 - smoothstep(0.86, 1.0, f)) * k;
  vec3 warm = vec3(0.30, 0.255, 0.205), cool = vec3(0.205, 0.21, 0.215), dark = vec3(0.135, 0.125, 0.115), pale = vec3(0.40, 0.375, 0.335);
  float t = mix(0.5, h, k * 0.7);
  vec3 c = mix(cool, warm, smoothstep(0.15, 0.85, t * 0.6 + macro * 0.4));
  c = mix(c, dark, smoothstep(0.8, 0.92, t) * 0.45 * k);
  c = mix(c, pale, smoothstep(0.14, 0.06, t) * 0.35 * k);
  // within a bed: a soft grain lit from above (the top lip of each bed catches more light)
  c *= 1.0 + (f - 0.5) * 0.12 * k;
  // triplanar grain breaks up the face without stretching
  c *= 0.84 + 0.32 * triN(p, w, 0.11);
  return c;
}

/** micro-normals from any scalar via screen derivatives (Mikkelsen's surface gradient): works on
 *  every face orientation, so cliffs get the same grain as meadows */
/** the tread's cross profile (m) at a point: sunk between two soft shoulders, with a rut down the
 *  fall line on steep grades. Read from the 8-bit trail mask, whose bilinear filter steps in
 *  millimetres, so its slope is taken by finite differences a hand-span apart, never by dFdx
 *  (screen derivatives of that staircase draw contour rings at the feet) */
float trProfile(vec4 t, vec2 xz, float graphic) {
  float tr = 1.0 - smoothstep(-0.22, 0.13, t.x);
  float s = t.x + 0.08;
  float h = -0.07 * tr + 0.045 * exp(-s * s * 16.0) * (1.0 - graphic);
  h -= 0.06 * smoothstep(0.1, 0.3, t.z) * (1.0 - smoothstep(0.0, 0.55, abs(t.w - 0.15 * sin(xz.x * 0.3 + xz.y * 0.2)))) * tr;
  return h;
}

vec3 bumpN(vec3 n, vec3 p, float b, float k) {
  vec3 dpdx = dFdx(p), dpdy = dFdy(p);
  vec3 r1 = cross(dpdy, n), r2 = cross(n, dpdx);
  float det = dot(dpdx, r1);
  vec3 grad = sign(det) * (dFdx(b) * r1 + dFdy(b) * r2);
  return normalize(abs(det) * n - grad * k);
}

void main() {
  ${twClip}
  vec4 fld = twField(vWorld.xz);
  vec3 n = normalize(fld.gba);
  vec4 eco = twEco(vWorld.xz);
  vec2 uvW = vWorld.xz / uWorld + 0.5;
  float aoT = texture(tAO, uvW).r;
  vec3 vd = cameraPosition - vWorld;
  float dist = length(vd);
  vec3 v = vd / dist;
  float near = (1.0 - smoothstep(60.0, 420.0, dist)) * uDetail;
  float flat_ = 1.0 - uFlatten;
  vec3 tw = slTriplanarWeights(n, 6.0);

  float slope = slSlope(n);
  float y = vWorld.y;
  float macro = slValueNoise2(vWorld.xz * 0.012) * 0.6 + slValueNoise2(vWorld.xz * 0.05) * 0.4;
  float fineK = 1.0 - smoothstep(70.0, 520.0, dist);
  float midN = triN(vWorld, tw, 0.07);
  float fineN = triN(vWorld, tw, 0.45);
  float mic = mix(0.5, mix(mix(0.5, midN, 0.8), fineN, fineK), flat_);

  // normals: the field's, then mid-scale relief everywhere and fine grain near the camera,
  // both through the surface gradient so they hold on cliffs. Fine grain fades with distance.
  float bumpH = midN * 1.4 * flat_ + fineN * 0.35 * near * flat_;
  vec3 np = bumpN(n, vWorld, bumpH, 1.0);
  np = normalize(mix(n, np, 0.85 * (1.0 - smoothstep(900.0, 2600.0, dist))));

  // layers
  float ledge;
  vec3 rock = rockColor(vWorld, tw, macro, ledge);
  float cliff = smoothstep(0.30, 0.52, slope + (macro - 0.5) * 0.18);
  vec3 scree = vec3(0.27, 0.26, 0.245) * (0.75 + 0.5 * mic);
  // talus fans: deposits under cliffs, paler and finer
  float screeW = smoothstep(0.25, 0.7, eco.g) * smoothstep(40.0, 160.0, y) * (1.0 - cliff);
  float moist = eco.b;
  vec3 meadow = mix(vec3(0.20, 0.19, 0.075), vec3(0.075, 0.13, 0.035), smoothstep(0.2, 0.75, moist + (macro - 0.5) * 0.4));
  meadow = mix(meadow, vec3(0.24, 0.20, 0.10), smoothstep(0.5, 0.9, macro) * 0.35);
  vec3 alpine = mix(vec3(0.17, 0.165, 0.09), vec3(0.22, 0.19, 0.12), macro);
  vec3 grass = mix(meadow, alpine, smoothstep(120.0, 320.0, y));
  grass *= 0.8 + 0.4 * mic;
  vec3 litter = mix(vec3(0.085, 0.06, 0.035), vec3(0.05, 0.085, 0.03), smoothstep(0.35, 0.8, moist) * 0.7);
  litter *= 0.75 + 0.5 * mic;
  float forestW = smoothstep(0.15, 0.6, eco.a);
  // past a few hundred metres single trees are sub-pixel: the forest floor takes the canopy's
  // own dark, lumpy tone so a stand reads as a mass, not as speckle on bare ground
  float canopyK = forestW * smoothstep(220.0, 700.0, dist) * flat_;
  float lumps = slValueNoise2(vWorld.xz * 0.06) * 0.6 + slValueNoise2(vWorld.xz * 0.19 + 4.0) * 0.4;
  vec3 canopy = mix(vec3(0.035, 0.055, 0.03), vec3(0.06, 0.085, 0.045), lumps) * (0.85 + 0.3 * macro);

  vec3 alb = mix(grass, litter, forestW);
  alb = mix(alb, scree, slHeightBlend(screeW, mic, 0.5, 0.25));
  vec3 mossy = mix(rock, vec3(0.07, 0.10, 0.035), smoothstep(0.4, 0.9, moist) * (1.0 - slNorthness(n)) * 0.5 * (1.0 - smoothstep(150.0, 300.0, y)));
  float cliffW = slHeightBlend(cliff, mic, 0.5, 0.2);
  alb = mix(alb, mossy, cliffW);
  alb = mix(alb, grass * 0.9, ledge * cliffW * 0.35 * (1.0 - smoothstep(300.0, 420.0, y)));
  // hiking trails (trails.ts): a footpath worn into the land, not painted on it. twTread gives a
  // broken edge (frayed more where the path is faint), wear, grade and the place across the tread.
  // The soil is the local ground's own, darker and damp in the lows and dusty on trodden crests;
  // near the eye it carries gravel, set stones on the steep bits and at fords, needles under trees
  // and a surviving grass crown, and the tread sinks between two soft shoulders. All of it fades
  // by pixel footprint and distance, and the worn band widens far off so a path still reads.
  vec4 tt = twTread(vWorld.xz, fineK);
  float trE = tt.x, trWear = tt.y, trU = tt.w;
  float trAA = fwidth(trE) * 0.75 + 0.02;
  float graphic = smoothstep(0.5, 0.9, uFlatten);
  float trSoft = mix(0.22, 0.0, graphic) + trAA;
  float onPath = 1.0 - cliff * 0.8;
  float tread = (1.0 - smoothstep(-trSoft, trSoft * 0.6, trE)) * onPath;
  float worn = (1.0 - smoothstep(-0.1, 1.2 + dist * 0.004, trE)) * (1.0 - cliff);
  float trGreen = twTreadGreen(vWorld.xz, tt) * flat_;
  float px = length(fwidth(vWorld.xz));
  float trNear = (1.0 - smoothstep(25.0, 70.0, dist)) * flat_ * step(trE, 1.2);
  alb = mix(alb, canopy, canopyK * 0.9 * (1.0 - worn));
  // the trampled margin: crushed, yellowed sward, patchy rather than a band
  float scuff = smoothstep(0.3, 0.7, slValueNoise2(vWorld.xz * 1.6 + 2.0) * 0.6 + slValueNoise2(vWorld.xz * 0.4) * 0.4);
  vec3 trampled = mix(alb, vec3(dot(alb, vec3(0.3333))) * vec3(1.08, 0.98, 0.82) + 0.015, 0.65);
  alb = mix(alb, trampled, worn * (1.0 - tread) * mix(0.35, 0.8, scuff));
  // soil: the land's own colour (its rock, its turf) pulled to earth; dark where water lingers,
  // pale dust where the path is busy and dry; stonier up high and on steep grades
  float trDamp = smoothstep(0.35, 0.85, moist) * (1.0 - smoothstep(60.0, 200.0, y)) + smoothstep(0.78, 0.92, eco.r) * 0.6;
  trDamp = clamp(trDamp, 0.0, 1.0);
  float trDust = smoothstep(0.45, 0.95, trWear) * (1.0 - trDamp) * (1.0 - forestW * 0.6);
  vec3 earth = mix(vec3(0.215, 0.17, 0.125), rock * vec3(1.05, 0.98, 0.9), 0.3 + 0.4 * smoothstep(120.0, 380.0, y) + 0.25 * smoothstep(0.08, 0.3, tt.z));
  earth = mix(earth, vec3(dot(grass, vec3(0.3333))) * vec3(1.25, 1.05, 0.75), 0.15);
  earth = mix(earth, earth * vec3(0.62, 0.6, 0.62), trDamp * 0.75);
  earth = mix(earth, vec3(0.36, 0.325, 0.27), trDust * 0.55);
  earth *= 0.82 + 0.36 * mix(0.5, fineN, fineK * flat_);
  // a few metres of variation along the path: wetter hollows, sandier runs
  earth *= 0.9 + 0.2 * slValueNoise2(vWorld.xz * 0.23 + 9.0);
  // gravel: fine grit that only shifts the tone, and sparse pebbles of mixed size; each only
  // where it spans a couple of pixels, so neither can shimmer
  float grK = (1.0 - smoothstep(0.012, 0.035, px)) * trNear;
  float pbK = (1.0 - smoothstep(0.03, 0.08, px)) * trNear;
  vec3 gq = vec3(8.0, 8.0, 0.0), gp = vec3(8.0, 8.0, 0.0);
  float trH = 0.0;
  if (grK > 0.001 && trE < 0.6) gq = slWorley2(vWorld.xz * 14.0, 0.95);
  // pebbles gather: kicked to the margins, washed into patches; the lookup is warped so none is round
  float pbClump = smoothstep(0.3, 0.75, slValueNoise2(vWorld.xz * 0.45 + 21.0)) * 0.7 + 0.3 * smoothstep(0.25, 0.9, trU);
  vec2 pbWarp = vec2(slValueNoise2(vWorld.xz * 3.1 + 2.0), slValueNoise2(vWorld.xz * 3.1 + 11.0)) - 0.5;
  if (pbK > 0.001 && trE < 0.6 && pbClump > 0.15) gp = slWorley2(vWorld.xz * 4.2 + 7.0 + pbWarp * 0.4, 0.9);
  float grit = (1.0 - smoothstep(0.15, 0.32, gq.x)) * step(0.45, gq.z) * grK;
  earth *= 1.0 + (fract(gq.z * 9.1) - 0.45) * 0.4 * grit;
  float pbR = 0.14 + 0.2 * fract(gp.z * 13.7);
  float pbD = gp.x / pbR + (slValueNoise2(vWorld.xz * 26.0 + gp.z * 40.0) - 0.5) * 0.3;
  float trPeb = (1.0 - smoothstep(0.72, 1.0, pbD)) * step(1.0 - pbClump * (0.45 + 0.2 * (1.0 - trWear) + 0.25 * smoothstep(0.08, 0.3, tt.z)), gp.z) * pbK;
  vec3 pebC = mix(earth * 1.3, rock * vec3(1.1, 1.06, 1.0), smoothstep(0.55, 0.95, fract(gp.z * 5.3))) * (0.7 + 0.45 * fract(gp.z * 7.0));
  pebC *= 0.88 + 0.22 * (1.0 - pbD * pbD);
  earth = mix(earth, pebC, trPeb * 0.85);
  // set stones: flat, rounded slabs bedded in the tread on steep grades and wherever the path
  // wades; soil drifts over parts of them and a dark crevice rings each
  float stK = smoothstep(0.12, 0.3, tt.z) + smoothstep(0.8, 0.88, eco.r) + step(y, 1.6) * 0.7;
  float stoneK = (1.0 - smoothstep(0.03, 0.09, px)) * (1.0 - smoothstep(40.0, 90.0, dist)) * flat_ * clamp(stK, 0.0, 1.0);
  vec3 sq3 = vec3(8.0, 8.0, 0.0);
  if (stoneK > 0.001 && trE < 0.3) sq3 = slWorley2(vWorld.xz * 1.6 + 31.0, 0.8);
  // no two alike: each slab's outline is pushed about at its own scale, so none reads as a disc
  float slR = 0.2 + 0.16 * fract(sq3.z * 11.3);
  float slW = sq3.x + (slValueNoise2(vWorld.xz * 2.1 + sq3.z * 30.0) - 0.5) * 0.3 + (slValueNoise2(vWorld.xz * 6.0 + 3.0) - 0.5) * 0.12;
  float slBury = smoothstep(0.28, 0.55, slValueNoise2(vWorld.xz * 2.6 + 8.0));
  float slSel = step(0.6 - 0.15 * smoothstep(0.2, 0.4, tt.z), sq3.z) * stoneK * (1.0 - smoothstep(-0.25, 0.05, trE)) * slBury;
  float slab = (1.0 - smoothstep(slR - 0.04, slR, slW)) * slSel;
  float crev = (1.0 - smoothstep(0.0, 0.05, abs(slW - slR - 0.02))) * slSel * smoothstep(0.3, 0.7, slValueNoise2(vWorld.xz * 3.0 + 6.0));
  vec3 slabC = mix(rock * vec3(1.05, 1.03, 1.0), earth * 1.25, 0.4) * (0.72 + 0.3 * fract(sq3.z * 7.7)) * (0.9 + 0.2 * slValueNoise2(vWorld.xz * 9.0));
  slabC = mix(slabC, vec3(0.31, 0.33, 0.25), smoothstep(0.55, 0.8, slValueNoise2(vWorld.xz * 4.0 + 1.0)) * 0.35 * (1.0 - trWear));
  slabC = mix(slabC, slabC * 0.6, trDamp * 0.5);
  earth *= 1.0 - 0.3 * crev * (1.0 - slab);
  earth = mix(earth, slabC, slab);
  // the loose margins are paler than the packed line feet follow; scuffs and damp patches mottle it
  earth *= 0.88 + 0.24 * slValueNoise2(vWorld.xz * 1.3 + 5.0);
  earth *= 0.93 + 0.1 * smoothstep(0.3, 0.95, trU);
  // needles and leaf litter blow onto the tread under trees, thickest at its margins
  float trLit = forestW * (0.25 + 0.75 * smoothstep(0.45, 1.0, trU)) * (1.0 - trWear * 0.55);
  trLit *= smoothstep(0.35, 0.65, slValueNoise2(vWorld.xz * 2.2 + 13.0) * 0.5 + 0.5 * mix(0.5, fineN, fineK));
  earth = mix(earth, litter * vec3(1.15, 1.0, 0.9), trLit * (1.0 - slab) * 0.85);
  // and the sward that survives on it
  earth = mix(earth, trampled * (0.85 + 0.3 * mic), trGreen * 0.8 * (1.0 - slab));
  // on pale scree the trodden fines must still read: keep the soil a step darker than its ground
  float trLa = dot(alb, vec3(0.3333)), trLe = dot(earth, vec3(0.3333));
  earth *= mix(1.0, min(1.0, trLa * 0.72 / max(trLe, 1e-3)), smoothstep(0.16, 0.32, trLa));
  // far off the tread is under a pixel: the worn band carries it, so the path still threads the land
  float trFar = worn * smoothstep(60.0, 260.0, dist) * 0.55 * (1.0 - graphic);
  alb = mix(alb, earth * mix(1.0, 1.2, trFar), max(tread, trFar));
  // profile (trProfile): its slope by finite differences; the stones and pebbles on it by bumpN
  vec3 trG = vec3(0.0);
  float trPK = (1.0 - smoothstep(30.0, 90.0, dist)) * (1.0 - cliff);
  if (trPK > 0.001 && trE < 1.6) {
    const float trD = 0.22;
    float h0 = trProfile(tt, vWorld.xz, graphic);
    vec2 px1 = vWorld.xz + vec2(trD, 0.0), pz1 = vWorld.xz + vec2(0.0, trD);
    trG = vec3(trProfile(twTread(px1, fineK), px1, graphic) - h0, 0.0, trProfile(twTread(pz1, fineK), pz1, graphic) - h0) / trD * trPK;
  }
  trH = slab * (0.03 + 0.012 * (1.0 - slW / slR)) + 0.014 * trPeb * (1.0 - pbD * pbD);
  // the graphic looks read ink from luminance alone: a broken, varying line instead of a ruler,
  // the tread left as bare paper between; a natural look keeps only a hint of the trodden lip
  float lipN = slValueNoise2(vWorld.xz * 0.9 + 17.0);
  float lipW = (0.06 + 0.22 * lipN) + trAA * 2.0;
  float lip = (1.0 - smoothstep(0.0, lipW, abs(trE + 0.02))) * (1.0 - cliff) * smoothstep(0.22, 0.42, slValueNoise2(vWorld.xz * 0.45 + 4.0));
  alb *= 1.0 - lip * (0.06 * (1.0 - smoothstep(20.0, 60.0, dist)) + 0.8 * graphic);
  alb *= 1.0 + tread * graphic * 1.6 * (1.0 - 0.5 * slValueNoise2(vWorld.xz * 0.7));
  np = normalize(mix(np, n, tread * 0.7));
  np = normalize(np - (trG - n * dot(trG, n)));
  np = bumpN(np, vWorld, trH, 1.0 - smoothstep(30.0, 90.0, dist));

  // snow: altitude and aspect set the line; it settles on flatter ground and in the lee of the
  // wind, fills the couloirs, and ends in crisp wind-sculpted edges (noise stretched along the wind)
  float north = slNorthness(n);
  float hl = length(n.xz);
  float lee = hl > 1e-3 ? dot(n.xz / hl, uWindDir) : 0.0;
  float line = 620.0 + (macro - 0.5) * 140.0 - (1.0 - north) * 90.0 - lee * 45.0;
  float hold = 1.0 - smoothstep(0.40 + 0.12 * max(lee, 0.0), 0.60 + 0.12 * max(lee, 0.0), slope);
  float couloir = smoothstep(0.5, 0.9, eco.r) * smoothstep(0.3, 0.7, slope) * 0.8;
  float snowW = smoothstep(line - 30.0, line + 30.0, y) * max(hold, couloir);
  vec2 wd = uWindDir, wp2 = vec2(-wd.y, wd.x);
  vec2 sq = vec2(dot(vWorld.xz, wd) * 0.035, dot(vWorld.xz, wp2) * 0.11);
  float snowN = slValueNoise2(sq) * 0.5 + slValueNoise2(sq * 2.7 + 5.0) * 0.3 * (0.4 + 0.6 * fineK) + midN * 0.2;
  snowW = slHeightBlend(snowW, mix(0.5, snowN, flat_), 0.5, 0.12);
  alb = mix(alb, vec3(0.82, 0.85, 0.90), snowW);

  // shore: wet band, pebbles, then silt under the water
  float wet = 1.0 - smoothstep(0.2, 1.6 + mic * 0.8, y);
  vec3 pebble = mix(vec3(0.22, 0.20, 0.17), vec3(0.30, 0.28, 0.24), mic);
  float beach = (1.0 - smoothstep(0.6, 2.2, y)) * (1.0 - cliff);
  alb = mix(alb, pebble, beach);
  // the pebbles carry on under the water — a clear lake shows its bed for metres out — and give way
  // to dark silt only past the wave base; the water's own absorption does the rest (Composite)
  alb = mix(alb, vec3(0.085, 0.08, 0.06), 1.0 - smoothstep(-6.0, -1.4, y));
  alb *= 1.0 - wet * 0.45;
  alb *= 1.0 - smoothstep(0.55, 0.95, eco.r) * 0.25 * (1.0 - snowW);
  // cavities read darker in the material itself, as a painter would block them in
  alb *= mix(1.0, mix(0.62, 1.0, aoT), flat_);

  // occlusion: the baked horizon AO (gullies, couloirs, the foot of every wall) plus the forest
  float ao = mix(1.0, aoT, 0.9 * flat_ + 0.1) * mix(1.0, 0.6, forestW * (1.0 - snowW));
  float rough = mix(0.9, 0.35, wet * (1.0 - snowW));
  // the tread: dry dust is matte, damp packed soil and bedded slabs are a little smoother
  rough = mix(rough, mix(0.95, 0.62, max(trDamp, slab * 0.8)), tread * (1.0 - wet) * (1.0 - snowW));
  float spec = wet * 0.6 + snowW * 0.25;

  float sunVis = twShadowAt(vWorld, n) * twCloudShadow(vWorld);
  twGeoN = n;
  vec3 col = twShade(alb, np, v, vWorld, rough, ao, 0.0, snowW * 0.15, spec, sunVis);

  // light the shadows the way a painter does: cool sky bounce where the sun does not reach,
  // a little warm bounce from lit ground on the lower slopes
  vec3 skyUp = texelFetch(tAmbient, ivec2(0, 0), 0).rgb;
  float day = smoothstep(-0.06, 0.12, uSunDir.y);
  col += alb * skyUp * vec3(0.75, 0.9, 1.25) * (1.0 - sunVis) * ao * 0.55 * day * flat_;
  col += alb * uSunColor * max(uSunDir.y, 0.0) * 0.018 * (1.0 - np.y) * ao * flat_;

  // alpenglow: at a low sun the crests catch a warm rim; just after sunset (and before sunrise)
  // the high snow keeps a rose afterglow from the sky after the direct light has gone
  float low = smoothstep(-0.02, 0.03, uSunDir.y) * (1.0 - smoothstep(0.05, 0.2, uSunDir.y));
  vec2 sh = length(uSunDir.xz) > 1e-4 ? normalize(uSunDir.xz) : vec2(0.0, 1.0);
  float toward = hl > 1e-3 ? max(dot(np.xz / max(length(np.xz), 1e-3), sh), 0.0) : 0.0;
  float rim = pow(1.0 - max(dot(np, v), 0.0), 3.0) * toward * sunVis;
  col += alb * uSunColor * vec3(1.0, 0.6, 0.45) * rim * low * 0.35;
  float after = smoothstep(-0.09, -0.03, uSunDir.y) * (1.0 - smoothstep(-0.005, 0.03, uSunDir.y));
  float high = smoothstep(380.0, 720.0, y);
  col += alb * skyUp * vec3(2.4, 1.05, 1.15) * after * high * (0.35 + 0.65 * snowW) * (0.5 + 0.5 * toward) * flat_;

  // (lake-bed caustics are drawn by the composite's lake, from the same waves as the surface)
  gl_FragColor = vec4(col, 1.0);
}
`

const DEPTH_FRAG = /* glsl */ `void main() { gl_FragColor = vec4(1.0); }`

export class Terrain {
  readonly mesh: THREE.Mesh
  readonly shadowMesh: THREE.Mesh
  readonly material: THREE.ShaderMaterial
  readonly depthMaterial: THREE.ShaderMaterial
  private readonly geo: THREE.InstancedBufferGeometry
  private readonly sgeo: THREE.InstancedBufferGeometry
  private readonly ranges: number[] = []
  private readonly mirrorRanges: number[] = []
  private readonly frustum = new THREE.Frustum()
  private readonly box = new THREE.Box3()
  private readonly m = new THREE.Matrix4()
  private readonly lodCam = new THREE.Vector3()
  nodes = 0
  shadowNodes = 0

  constructor(private readonly hf: Heightfield, lodScale = 1) {
    const base = new THREE.PlaneGeometry(1, 1, GRID, GRID)
    base.rotateX(-Math.PI / 2)
    base.translate(0.5, 0, 0.5)
    const make = () => {
      const g = new THREE.InstancedBufferGeometry()
      g.index = base.index
      g.setAttribute('position', base.getAttribute('position'))
      g.setAttribute('iPatch', new THREE.InstancedBufferAttribute(new Float32Array(MAX_NODES * 4), 4).setUsage(THREE.DynamicDrawUsage))
      g.setAttribute('iMorph', new THREE.InstancedBufferAttribute(new Float32Array(MAX_NODES * 2), 2).setUsage(THREE.DynamicDrawUsage))
      g.instanceCount = 0
      return g
    }
    this.geo = make()
    this.sgeo = make()
    for (let i = 0; i < 8; i++) {
      this.ranges.push(LOD_BASE * lodScale * Math.pow(2, i))
      this.mirrorRanges.push(LOD_BASE * MIRROR_LOD * lodScale * Math.pow(2, i))
    }

    const own = { uLodCam: { value: this.lodCam }, uLodFar: { value: 0 } }
    const head = compose(twUniforms, twField, twLighting, twClouds, slTerrain, slValue, slWorley)
    this.material = new THREE.ShaderMaterial({
      name: 'tw-terrain',
      uniforms: Object.assign({}, G, own),
      vertexShader: compose(twUniforms, twField) + VERT,
      fragmentShader: head + FRAG,
    })
    this.depthMaterial = new THREE.ShaderMaterial({
      name: 'tw-terrain-depth',
      uniforms: Object.assign({}, G, own),
      vertexShader: compose(twUniforms, twField) + VERT,
      fragmentShader: DEPTH_FRAG,
      colorWrite: false,
      side: THREE.DoubleSide,
    })
    this.mesh = new THREE.Mesh(this.geo, this.material)
    this.mesh.frustumCulled = false
    this.mesh.name = 'terrain'
    this.shadowMesh = new THREE.Mesh(this.sgeo, this.depthMaterial)
    this.shadowMesh.frustumCulled = false
  }

  /** the CDLOD range scale: how far each level reaches before the next coarser one takes over */
  setLodScale(lodScale: number): void {
    for (let i = 0; i < 8; i++) {
      this.ranges[i] = LOD_BASE * lodScale * Math.pow(2, i)
      this.mirrorRanges[i] = LOD_BASE * MIRROR_LOD * lodScale * Math.pow(2, i)
    }
  }

  /** select the quadtree for this camera; the mirror gets a coarser unculled selection, since it
   *  sees peaks above the main frame (the land's own shadow is a horizon map, not this geometry) */
  update(camera: THREE.PerspectiveCamera): void {
    this.lodCam.copy(camera.position)
    this.m.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
    this.frustum.setFromProjectionMatrix(this.m)
    this.nodes = this.select(this.geo, true, this.ranges)
    this.shadowNodes = this.select(this.sgeo, false, this.mirrorRanges)
  }

  private select(g: THREE.InstancedBufferGeometry, cull: boolean, ranges: number[]): number {
    const P = g.getAttribute('iPatch') as THREE.InstancedBufferAttribute
    const M = g.getAttribute('iMorph') as THREE.InstancedBufferAttribute
    const pa = P.array as Float32Array, ma = M.array as Float32Array
    let count = 0
    const W = this.hf.world
    const levels = Math.round(Math.log2(W / 64))
    const cam = this.lodCam
    const visit = (x0: number, z0: number, size: number, level: number) => {
      if (count >= MAX_NODES) return
      const [mn, mx] = this.hf.rangeOver(x0, z0, size)
      this.box.min.set(x0, mn - 1, z0)
      this.box.max.set(x0 + size, mx + 1, z0 + size)
      if (cull && !this.frustum.intersectsBox(this.box)) return
      const d = this.box.distanceToPoint(cam)
      if (level === 0 || d > ranges[level - 1]) {
        const r1 = ranges[level]
        const r0 = level === 0 ? 0 : ranges[level - 1]
        pa[count * 4] = x0; pa[count * 4 + 1] = z0; pa[count * 4 + 2] = size; pa[count * 4 + 3] = level
        ma[count * 2] = r0 + (r1 - r0) * 0.6
        ma[count * 2 + 1] = r1 * 0.98
        count++
        return
      }
      const h = size / 2
      visit(x0, z0, h, level - 1); visit(x0 + h, z0, h, level - 1)
      visit(x0, z0 + h, h, level - 1); visit(x0 + h, z0 + h, h, level - 1)
    }
    visit(-W / 2, -W / 2, W, levels)
    g.instanceCount = count
    P.needsUpdate = true
    M.needsUpdate = true
    P.clearUpdateRanges(); P.addUpdateRange(0, count * 4)
    M.clearUpdateRanges(); M.addUpdateRange(0, count * 2)
    return count
  }

  /** the mirror sees peaks above the main frame, so it draws the unculled selection */
  setPass(main: boolean): void {
    this.mesh.geometry = main ? this.geo : this.sgeo
  }

  dispose(): void {
    this.geo.dispose()
    this.sgeo.dispose()
    this.material.dispose()
    this.depthMaterial.dispose()
  }
}
