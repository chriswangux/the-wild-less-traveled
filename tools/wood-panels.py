#!/usr/bin/env python3
"""Lift each board out of its studio photograph (the originals are never modified).

    python3 tools/wood-panels.py <originals-dir> <out-dir> <source.json> <files.json> [--debug <dir>]

For every piece: perspective-rectify the authored quad to the board's aspect, build its outline
(rounded corners; a ragged, inward-only edge where it is bark), and derive a relief height map
from the burn — pyrography is engraving: the darker a line, the deeper the tip went, so burned
strokes are recessed. Writes <slug>-albedo-{1024,512}.webp and <slug>-height.webp, and prints one
JSON object (outline polygons in uv, sizes) on stdout for tools/wood-images.mjs's manifest.
(Tracing the bark against the table by colour was tried and failed: the walnut, the bark and the
burn are all warm browns. The quads are authored at the bark's outer extent instead. A piece whose
shape is not a rectangle — a round slab — carries a hand-traced `outline` in the source instead.)
Needs Pillow + numpy only.
"""
import base64
import io
import json
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

LONG = 1024
MARGIN = 0.04  # rectified context outside the quad (debug overlay only)


def solve_perspective(dst, src):
    """Coefficients for Image.transform(PERSPECTIVE): maps output (dst) px -> input (src) px."""
    A, b = [], []
    for (x, y), (u, v) in zip(dst, src):
        A.append([x, y, 1, 0, 0, 0, -u * x, -u * y]); b.append(u)
        A.append([0, 0, 0, x, y, 1, -v * x, -v * y]); b.append(v)
    return np.linalg.solve(np.array(A, float), np.array(b, float)).tolist()


def rectify(im, quad, w, h, margin):
    mx, my = round(w * margin), round(h * margin)
    W, H = w + 2 * mx, h + 2 * my
    dst = [(mx, my), (mx + w, my), (mx + w, my + h), (mx, my + h)]
    co = solve_perspective(dst, quad)
    return im.transform((W, H), Image.PERSPECTIVE, co, Image.BICUBIC), mx, my


def wobble(n, seed, amp):
    """Bark is ragged: a deterministic, inward-only roughness for a live edge (fraction of the side)."""
    rng = np.random.default_rng(seed)
    x = np.zeros(n)
    for octave, k in ((1.0, 5), (0.5, 11), (0.25, 23)):
        knots = rng.random(k + 1)
        x += octave * np.interp(np.linspace(0, k, n), np.arange(k + 1), knots)
    x = (x - x.min()) / (np.ptp(x) + 1e-6)
    return x * amp


def outline(w, h, live, radius, seed, n=40):
    """Clockwise polygon in uv (0..1, y down): the quad with rounded corners, ragged where bark."""
    pts = []
    r = radius * min(w, h)
    sides = (('top', (0, 0), (w, 0)), ('right', (w, 0), (w, h)), ('bottom', (w, h), (0, h)), ('left', (0, h), (0, 0)))
    inward = {'top': (0, 1), 'right': (-1, 0), 'bottom': (0, -1), 'left': (1, 0)}
    for si, (side, a, b) in enumerate(sides):
        L = abs(b[0] - a[0]) + abs(b[1] - a[1])
        steps = n if side in live else 2
        wob = wobble(steps + 1, seed + si, 0.012 * min(w, h)) if side in live else np.zeros(steps + 1)
        for i in range(steps):
            t = i / steps
            s = r + (L - 2 * r) * t                      # distance along the side, between the corner arcs
            x = a[0] + (b[0] - a[0]) * s / L
            y = a[1] + (b[1] - a[1]) * s / L
            ix, iy = inward[side]
            pts.append((x + ix * wob[i], y + iy * wob[i]))
        # rounded corner at b
        nxt = sides[(si + 1) % 4]
        d0 = ((b[0] - a[0]) / L, (b[1] - a[1]) / L)
        L2 = abs(nxt[2][0] - nxt[1][0]) + abs(nxt[2][1] - nxt[1][1])
        d1 = ((nxt[2][0] - nxt[1][0]) / L2, (nxt[2][1] - nxt[1][1]) / L2)
        cx, cy = b[0] - d0[0] * r + d1[0] * r, b[1] - d0[1] * r + d1[1] * r
        for k in range(6):
            th = (k / 6) * (np.pi / 2)
            px = cx + d0[0] * r * np.sin(th) - d1[0] * r * np.cos(th)
            py = cy + d0[1] * r * np.sin(th) - d1[1] * r * np.cos(th)
            pts.append((px, py))
    return [[round(x / w, 4), round(y / h, 4)] for x, y in pts]


def height_map(a):
    """Relief, 0..255 with 128 = the board's surface. Burned (darker than its surround) = recessed.
    The shader derives normals from it, so the burn grooves catch a raking light."""
    v = a.max(-1).astype(np.float32) / 255.0          # max channel: watercolour stays high, char goes low
    img = Image.fromarray((v * 255).astype(np.uint8))
    base = np.asarray(img.filter(ImageFilter.GaussianBlur(9)), np.float32) / 255.0
    height = np.clip((v - base) * 2.2, -1, 0.35)
    out = Image.fromarray(((height * 0.5 + 0.5) * 255).clip(0, 255).astype(np.uint8))
    return out.filter(ImageFilter.GaussianBlur(0.6))


def main():
    src_dir, out_dir, source_json, files_json = map(Path, sys.argv[1:5])
    debug = Path(sys.argv[sys.argv.index('--debug') + 1]) if '--debug' in sys.argv else None
    out_dir.mkdir(parents=True, exist_ok=True)
    source = {k: v for k, v in json.loads(source_json.read_text()).items() if not k.startswith('_')}
    files = json.loads(files_json.read_text())
    result = {}
    for slug, p in source.items():
        im = Image.open(src_dir / files[slug]).convert('RGB')
        asp = p['aspect']
        w, h = (LONG, round(LONG / asp)) if asp >= 1 else (round(LONG * asp), LONG)
        big, mx, my = rectify(im, p['quad'], w, h, MARGIN)
        live = p.get('live', [])
        # a traced silhouette (uv of the quad) wins over the drawn approximation — for a round slab
        poly = p.get('outline') or outline(w, h, live, p.get('radius', 0.012), sum(map(ord, slug)))
        face = big.crop((mx, my, mx + w, my + h))
        face.save(out_dir / f'{slug}-albedo-1024.webp', quality=88, method=6)
        face.resize((w // 2, h // 2), Image.LANCZOS).save(out_dir / f'{slug}-albedo-512.webp', quality=84, method=6)
        hm = height_map(np.asarray(face, np.float32))
        hm.save(out_dir / f'{slug}-height-1024.webp', quality=82, method=6)
        hm.resize((w // 2, h // 2), Image.LANCZOS).save(out_dir / f'{slug}-height-512.webp', quality=82, method=6)
        tiny = face.resize((24, max(1, round(24 / asp))) if asp >= 1 else (max(1, round(24 * asp)), 24), Image.LANCZOS)
        buf = io.BytesIO()
        tiny.save(buf, 'WEBP', quality=40)
        lqip = 'data:image/webp;base64,' + base64.b64encode(buf.getvalue()).decode()
        result[slug] = {'w': w, 'h': h, 'outline': poly, 'lqip': lqip}
        if debug:
            debug.mkdir(parents=True, exist_ok=True)
            dbg = big.copy()
            dr = ImageDraw.Draw(dbg)
            dr.line([(mx + u * w, my + v * h) for u, v in poly + [poly[0]]], fill=(0, 255, 120), width=2)
            dbg.save(debug / f'{slug}-trace.jpg', quality=85)
    json.dump(result, sys.stdout)


if __name__ == '__main__':
    main()
