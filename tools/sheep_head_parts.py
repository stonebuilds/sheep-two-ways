# Round 235: the sheep's head taken further apart so the ears can flick and the mouth can chew.
# art/sheep-head-parts.png (AI edit of sheep-heads.png): top = head without ears/jaw (eyes open | closed),
# bottom = left ear | jaw | right ear. The jaw piece was drawn front-on and repeats the nose, so only its smile line is used
# (a soft dark line, no skin): it sits under the head's nose and moves a little when chewing.
# This module is imported by tools/sheep_rig.py; it registers the new pieces onto the old composite head (sheep-heads.png, already
# placed on the whole sheep), so the face, tuft and ears land exactly where they were.
import os
from collections import deque
import numpy as np
from PIL import Image

def components(a, min_px=3000):
    m = a[..., 3] > 0; H, W = m.shape; lab = np.zeros((H, W), np.int32); out = []
    for y, x in zip(*np.nonzero(m)):
        if lab[y, x]: continue
        k = len(out) + 1; lab[y, x] = k; q = deque([(y, x)]); pts = []
        while q:
            yy, xx = q.popleft(); pts.append((yy, xx))
            for ny, nx in ((yy + 1, xx), (yy - 1, xx), (yy, xx + 1), (yy, xx - 1)):
                if 0 <= ny < H and 0 <= nx < W and m[ny, nx] and not lab[ny, nx]:
                    lab[ny, nx] = k; q.append((ny, nx))
        ys, xs = np.array(pts).T
        out.append(dict(k=k, n=len(pts), x0=xs.min(), x1=xs.max() + 1, y0=ys.min(), y1=ys.max() + 1, cx=xs.mean(), cy=ys.mean()))
    big = [c for c in out if c['n'] >= min_px]
    pieces = []
    for c in big:
        p = a[c['y0']:c['y1'], c['x0']:c['x1']].copy(); p[lab[c['y0']:c['y1'], c['x0']:c['x1']] != c['k']] = 0
        pieces.append((c, p))
    return pieces

def load(path):
    a = np.asarray(Image.open(path).convert('RGBA')).copy(); a[a[..., 3] < 40] = 0
    pcs = components(a)
    assert len(pcs) == 5, len(pcs)
    H = a.shape[0]
    top = sorted([pc for pc in pcs if pc[0]['cy'] < H * 0.55], key=lambda pc: pc[0]['cx'])
    bot = sorted([pc for pc in pcs if pc[0]['cy'] >= H * 0.55], key=lambda pc: pc[0]['cx'])
    return dict(head=top[0][1], head_closed=top[1][1], ear_l=bot[0][1], jaw=bot[1][1], ear_r=bot[2][1])

def box(a, r):
    p = np.pad(a, r + 1, mode='edge').astype(np.float64); c = p.cumsum(0).cumsum(1); k = 2 * r + 1
    return ((c[k:, k:] - c[:-k, k:] - c[k:, :-k] + c[:-k, :-k]) / (k * k))[: a.shape[0], : a.shape[1]]

def line_strength(p):
    """0..1: how much each pixel is part of a thin dark painted line (darker than its surroundings), not soft shading"""
    rgb = p[..., :3].astype(np.float32); al = p[..., 3] > 200
    lum = rgb @ np.array([0.3, 0.59, 0.11], np.float32)
    lum_bg = box(np.where(al, lum, np.nan_to_num(lum)), 7)
    d = np.clip((lum_bg - lum - 10) / 35, 0, 1)
    # stay off the piece's border (the border is darker shading, not a line)
    inner = al.copy()
    for _ in range(6):
        e = inner.copy(); e[1:] &= inner[:-1]; e[:-1] &= inner[1:]; e[:, 1:] &= inner[:, :-1]; e[:, :-1] &= inner[:, 1:]; inner = e
    return d * inner

def smile_line(jaw):
    """the jaw's smile as a soft dark line (no skin), without the nose bar; returns (rgba, junction (x, y) = where the stem meets the smile)"""
    d = line_strength(jaw)
    on = d > 0.5
    # the stem (the short vertical line from the nose down to the smile) is the column with the longest vertical run of line pixels
    best = (0, 0, 0, 0)
    for x in range(d.shape[1] // 4, d.shape[1] * 3 // 4):
        run = 0
        for y in range(d.shape[0]):
            run = run + 1 if on[y, x] else 0
            if run > best[0]: best = (run, x, y - run + 1, y)
    _, cx, stem_top, meet = best
    junction = (cx, meet)
    keep = d.copy()
    keep[:stem_top + 2] = 0                                 # no nose bar: the head has its own
    band = slice(max(0, cx - 6), cx + 7)
    keep[: meet - 5, band] = 0                              # no stem either (the head's stem comes down to here)
    out = np.zeros(jaw.shape, np.uint8); out[..., :3] = np.array([88, 44, 28], np.uint8); out[..., 3] = (keep * 240).astype(np.uint8)
    return out, junction

def nose_stem_bottom(head):
    d = line_strength(head); h = d.shape[0]
    d[: int(h * 0.6)] = 0                              # below the eyes
    ys, xs = np.nonzero(d > 0.5)
    i = np.argmax(ys)
    return int(xs[i]), int(ys[i])
