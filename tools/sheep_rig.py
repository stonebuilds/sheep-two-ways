# Round 234: paper-doll ("cut-out") sheep. An AI image model drew one parts sheet (art/sheep-ref-x.png):
# left = the whole sheep, right = the same sheep taken apart (body, head eyes open, head eyes closed, 4 legs, tail).
# This tool
#   1. cleans the AI's low-alpha haze, finds the 9 pieces;
#   2. registers each piece onto the whole sheep (body and heads by mask matching, legs by the visible leg bottoms),
#      so the rig is exactly the drawing on the left;
#   3. writes the rig (pieces + placement + pivots) as JSON + a packed WebP atlas for the game;
#   4. renders a preview video of the motions (walk, idle with blinks, eat, sleep, happy hop).
#   python tools/sheep_rig.py [--preview]
import json, os, sys, math, subprocess
from collections import deque
import numpy as np
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
os.makedirs(os.path.join(ROOT, "out"), exist_ok=True)
SRC = os.path.join(ROOT, 'art/sheep-ref-x.png')
OUT_IMG = os.path.join(ROOT, 'assets/sheep-rig.webp')
OUT_JSON = os.path.join(ROOT, 'assets/sheep-rig.json')
PREVIEW = os.path.join(ROOT, 'out/r234-sheep-rig.mp4')

a = np.asarray(Image.open(SRC).convert('RGBA')).copy()
a[a[..., 3] < 80] = 0                          # the haze is alpha < 64; real edges are > 200
H, W = a.shape[:2]
m = a[..., 3] > 0

# --- connected pieces (a little dilation so antialiased bits stay with their piece)
dil = m.copy()
for _ in range(3):
    d = dil.copy(); d[1:] |= dil[:-1]; d[:-1] |= dil[1:]; d[:, 1:] |= dil[:, :-1]; d[:, :-1] |= dil[:, 1:]; dil = d
lab = np.zeros((H, W), np.int32); sizes = [0]
for y, x in zip(*np.nonzero(dil)):
    if lab[y, x]: continue
    k = len(sizes); lab[y, x] = k; q = deque([(y, x)]); c = 0
    while q:
        yy, xx = q.popleft(); c += 1
        for ny, nx in ((yy + 1, xx), (yy - 1, xx), (yy, xx + 1), (yy, xx - 1)):
            if 0 <= ny < H and 0 <= nx < W and dil[ny, nx] and not lab[ny, nx]:
                lab[ny, nx] = k; q.append((ny, nx))
    sizes.append(c)
big = [i for i in range(1, len(sizes)) if sizes[i] > 2000]
comps = []
for i in big:
    mk = (lab == i) & m; ys, xs = np.nonzero(mk)
    comps.append(dict(id=i, n=int(mk.sum()), x0=int(xs.min()), x1=int(xs.max()) + 1, y0=int(ys.min()), y1=int(ys.max()) + 1, cx=float(xs.mean()), cy=float(ys.mean())))
assert len(comps) == 9, [c['n'] for c in comps]
comps.sort(key=lambda c: c['cx'])
whole = comps[0]
rest = comps[1:]
body = max(rest, key=lambda c: c['n'])
heads = sorted([c for c in rest if c['cx'] > 1250 and c['n'] > 30000], key=lambda c: c['cy'])
def cream_frac(c):
    p = a[c['y0']:c['y1'], c['x0']:c['x1']]; mk = (lab == c['id'])[c['y0']:c['y1'], c['x0']:c['x1']] & (p[..., 3] > 128)
    r, g = p[..., 0].astype(int)[mk], p[..., 1].astype(int)[mk]
    return float(((r > 175) | (g > r - 12)).mean())
small = [c for c in rest if c not in heads and c is not body]
tail = max(small, key=cream_frac)                 # the tail is wool (cream); the legs are brown (by size the darker legs can be smaller than the tail)
legs = sorted([c for c in small if c is not tail], key=lambda c: c['cx'])
assert len(heads) == 2 and len(legs) == 4
names = {'body': body, 'head': heads[0], 'head_closed': heads[1], 'leg_fn': legs[0], 'leg_ff': legs[1], 'leg_bn': legs[2], 'leg_bf': legs[3], 'tail': tail}

def cut(c):
    mk = (lab == c['id'])[c['y0']:c['y1'], c['x0']:c['x1']]
    p = a[c['y0']:c['y1'], c['x0']:c['x1']].copy(); p[~mk] = 0
    return p
P = {k: cut(c) for k, c in names.items()}
def bleed(arr, iters=8):
    """RGB of transparent / edge pixels <- neighbouring opaque colours (alpha unchanged), so no hidden colour leaks in when scaling"""
    rgb = arr[..., :3].astype(np.float32); known = arr[..., 3] >= 250; h, w = known.shape
    for _ in range(iters):
        k = known.astype(np.float32); acc = np.zeros_like(rgb); cnt = np.zeros((h, w), np.float32)
        for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1), (1, 1), (-1, -1), (1, -1), (-1, 1)):
            acc += np.roll(np.roll(rgb * k[..., None], dy, 0), dx, 1); cnt += np.roll(np.roll(k, dy, 0), dx, 1)
        new = ~known & (cnt > 0); rgb[new] = acc[new] / cnt[new][:, None]; known |= new
    out = arr.copy(); out[..., :3] = rgb.clip(0, 255).astype(np.uint8); return out
# round 234: the edge pixels were mixed with the AI's coloured haze, and the cleared pixels were black — scaling pulled both into the
# edges ("dirty" outline). Edge colours now come from inside the piece, and all scaling is done premultiplied (RGBa).
# round 234: the two heads were regenerated without the neck (sheep-heads.png: open eyes left, closed eyes right). Use them; they are
# drawn at a different size than the parts sheet, so the heads get their own scale when registered below.
HEADS = os.path.join(ROOT, 'art/sheep-heads.png')
COMP = {}
SPLIT = os.path.exists(os.path.join(os.path.dirname(HEADS), 'sheep-heads-noears.png')) and os.path.exists(os.path.join(os.path.dirname(HEADS), 'sheep-heads-nomouth.png'))
if os.path.exists(HEADS) and SPLIT:
    # round 235: base / ears / mouth from "erase and subtract" (tools/sheep_head_split.py), all in the head's own coordinates
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    import sheep_head_split as SPL
    sp, _ = SPL.split()
    for name in ('', '_closed'):
        layers = {k: sp[k + name] for k in ('head', 'ear_l', 'ear_r', 'mouth')}
        comp = Image.fromarray(layers['head'])
        for k in ('ear_r', 'mouth', 'ear_l'): comp.alpha_composite(Image.fromarray(layers[k]))
        cbox = np.asarray(comp)
        comp = cbox; ys, xs = np.nonzero(comp[..., 3] > 0)
        y0, y1, x0, x1 = ys.min(), ys.max() + 1, xs.min(), xs.max() + 1
        if '--chew' not in sys.argv:   # round 235: the mouth stays drawn on the head (its motion is too small to see in the game)
            hb = Image.fromarray(layers['head']); hb.alpha_composite(Image.fromarray(layers['mouth'])); layers['head'] = np.asarray(hb).copy()
            del layers['mouth']
        for k, v in layers.items(): P[k + name] = v[y0:y1, x0:x1].copy()
        COMP['head' + name] = comp[y0:y1, x0:x1].copy()
    NEW_HEADS = True
elif os.path.exists(HEADS):
    hh = np.asarray(Image.open(HEADS).convert('RGBA')).copy(); hh[hh[..., 3] < 40] = 0
    half = hh.shape[1] // 2
    for k, part in (('head', hh[:, :half]), ('head_closed', hh[:, half:])):
        ys, xs = np.nonzero(part[..., 3] > 0)
        P[k] = part[ys.min():ys.max() + 1, xs.min():xs.max() + 1].copy()
    NEW_HEADS = True
else:
    NEW_HEADS = False
for k in P: P[k] = bleed(P[k])
def rs(im, size): return im.convert('RGBa').resize(size, Image.LANCZOS).convert('RGBA')
WH = cut(whole)                                    # the whole sheep (target), in its own crop coordinates
wx0, wy0 = whole['x0'], whole['y0']

def colour_masks(p):
    r, g, b, al = [p[..., i].astype(int) for i in range(4)]
    solid = al > 128
    brown = solid & (r < 175) & (r > g + 12)       # face / ears / legs
    cream = solid & ~brown
    return cream, brown

def register(piece_mask, target_mask, scales=(1.0,), step=4):
    """best (scale, dx, dy) placing piece_mask (scaled) on target_mask, by IoU at 1/step resolution, then refined at full res"""
    best = (-1, 1, 0, 0)
    T = target_mask[::step, ::step]
    th, tw = T.shape
    for s in scales:
        pm = np.asarray(Image.fromarray(piece_mask.astype(np.uint8) * 255).resize((max(1, round(piece_mask.shape[1] * s / step)), max(1, round(piece_mask.shape[0] * s / step))), Image.BILINEAR)) > 127
        ph, pw = pm.shape
        for dy in range(-ph // 2, th - ph // 2):
            for dx in range(-pw // 2, tw - pw // 2):
                y0, x0 = max(0, dy), max(0, dx); y1, x1 = min(th, dy + ph), min(tw, dx + pw)
                if y1 <= y0 or x1 <= x0: continue
                inter = (pm[y0 - dy:y1 - dy, x0 - dx:x1 - dx] & T[y0:y1, x0:x1]).sum()
                iou = inter / (pm.sum() + T.sum() - inter)
                if iou > best[0]: best = (iou, s, dx * step, dy * step)
    return best

wc, wb = colour_masks(WH)
scales = [0.94 + 0.02 * i for i in range(7)]
# body: its wool against the whole sheep's wool, leaving out the head's region (the head piece carries its own wool tuft)
bc, _ = colour_masks(P['body'])
hb_c, hb_b = colour_masks(COMP.get('head', P['head']))
place = {}
iou, s, dx, dy = register(bc, wc, scales); place['body'] = (s, dx, dy); print('body', round(iou, 3), s, dx, dy)
# head: its brown face/ears against the whole sheep's brown in the upper part
wb_head = wb.copy(); wb_head[int(WH.shape[0] * 0.72):] = False
def refine(piece_mask, target_mask, s, dx, dy, r=8):
    pm = np.asarray(Image.fromarray(piece_mask.astype(np.uint8) * 255).resize((round(piece_mask.shape[1] * s), round(piece_mask.shape[0] * s)), Image.BILINEAR)) > 127
    best = (-1, dx, dy); th, tw = target_mask.shape; ph, pw = pm.shape
    for ddy in range(dy - r, dy + r + 1):
        for ddx in range(dx - r, dx + r + 1):
            y0, x0 = max(0, ddy), max(0, ddx); y1, x1 = min(th, ddy + ph), min(tw, ddx + pw)
            inter = (pm[y0 - ddy:y1 - ddy, x0 - ddx:x1 - ddx] & target_mask[y0:y1, x0:x1]).sum()
            iou = inter / (pm.sum() + target_mask.sum() - inter)
            if iou > best[0]: best = (iou, ddx, ddy)
    return best
if NEW_HEADS:
    s_est = s * (names['head']['x1'] - names['head']['x0']) / P['head'].shape[1]
    hscales = [s_est * (0.9 + 0.02 * i) for i in range(11)]
else:
    hscales = [s]
iou, s2, dx, dy = register(hb_b, wb_head, hscales); iou, dx, dy = refine(hb_b, wb_head, s2, dx, dy); place['head'] = (s2, dx, dy); print('head', round(iou, 3), round(s2, 3), dx, dy)
hc_c, hc_b = colour_masks(COMP.get('head_closed', P['head_closed']))
iou, s3, dx, dy = register(hc_b, wb_head, hscales); iou, dx, dy = refine(hc_b, wb_head, s3, dx, dy); place['head_closed'] = (s3, dx, dy); print('head_closed', round(iou, 3), round(s3, 3), dx, dy)
# The heads come with a little neck under the chin, and the neck hides that part of the chin's outline (it was never drawn).
# Remove the neck and continue the chin's round outline across it: take the face's lowest edge on both sides of the neck, fit a smooth
# curve through it, keep the head only above that curve (anti-aliased). (Round 234: cutting along the neck's crease / a guessed line
# always left a flat or notched chin.)
for k in (() if NEW_HEADS else ('head', 'head_closed')):
    p = P[k]; ph, pw = p.shape[:2]; al = p[..., 3] > 128
    low = np.array([np.nonzero(al[:, x])[0].max() if al[:, x].any() else -1 for x in range(pw)])
    rows = np.nonzero(al.any(1))[0]; bottom = rows.max()
    neck = np.nonzero(al[bottom - 10:bottom + 1].any(0))[0]; L, R = neck.min() - 2, neck.max() + 2
    side = [x for x in list(range(L - 40, L - 2)) + list(range(R + 3, R + 60)) if 0 <= x < pw and 0 <= low[x] < bottom - 14]
    xs_ = np.array(side, float); ys_ = low[side].astype(float)
    co = np.polyfit(xs_, ys_, 2)
    yy = np.arange(ph, dtype=np.float32)
    for x in range(max(0, L - 20), min(pw, R + 21)):
        edge = np.polyval(co, x) - 0.5 if L <= x <= R else min(np.polyval(co, x) + 3, low[x] + 1)   # beside the neck: the face's own edge, minus stray neck pixels below the curve
        a_ = np.clip(edge - yy + 0.5, 0, 1)
        p[:, x, 3] = (p[:, x, 3] * a_).astype(np.uint8)
    if '--compare' in sys.argv: print(k, 'neck', L, R, 'fit through', len(side), 'points')

# legs: the visible leg bottoms of the whole sheep (brown blobs in the bottom part)
lowb = wb.copy(); lowb[: int(WH.shape[0] * 0.78)] = False
lb = np.zeros_like(lowb, np.int32); blobs = []
for y, x in zip(*np.nonzero(lowb)):
    if lb[y, x]: continue
    k = len(blobs) + 1; lb[y, x] = k; q = deque([(y, x)]); pts = []
    while q:
        yy, xx = q.popleft(); pts.append((yy, xx))
        for ny, nx in ((yy + 1, xx), (yy - 1, xx), (yy, xx + 1), (yy, xx - 1)):
            if 0 <= ny < lowb.shape[0] and 0 <= nx < lowb.shape[1] and lowb[ny, nx] and not lb[ny, nx]:
                lb[ny, nx] = k; q.append((ny, nx))
    if len(pts) > 800:
        ys, xs = np.array(pts).T; blobs.append(dict(cx=float(xs.mean()), bottom=int(ys.max()), n=len(pts)))
blobs.sort(key=lambda b: b['cx'])
print('visible legs', [(round(b['cx']), b['bottom']) for b in blobs])
# facing down-right: the leftmost visible leg is the back leg on our side, the lowest is the front leg on our side, the right one the far front
bn = blobs[0]; fn = max(blobs, key=lambda b: b['bottom']); ff = blobs[-1]
if len(blobs) >= 4: bf = [b for b in blobs if b not in (bn, fn, ff)][0]
else: bf = dict(cx=bn['cx'] + (ff['cx'] - fn['cx']), bottom=bn['bottom'] + (ff['bottom'] - fn['bottom']))   # hidden behind: mirror the front pair's offset
for key, b in (('leg_fn', fn), ('leg_ff', ff), ('leg_bn', bn), ('leg_bf', bf)):
    p = P[key]; ph, pw = p.shape[:2]
    lw = pw * s
    place[key] = (s, round(b['cx'] - lw / 2), round(b['bottom'] - ph * s + 2))
# tail: at the back (left) of the body, a little above the middle
tc, _ = colour_masks(P['tail'])
wc_back = wc.copy(); wc_back[:, int(WH.shape[1] * 0.3):] = False      # the tail is the puff at the back (left) end of the drawing
iou, st, dx, dy = register(tc, wc_back, [s], step=2); place['tail'] = (s, dx, dy); print('tail', round(iou, 3), dx, dy)

# --- pivots (in the whole-sheep frame): legs swing at their top centre; the head nods at its neck (bottom centre of the head)
piv = {}
for key in ('leg_fn', 'leg_ff', 'leg_bn', 'leg_bf'):
    s_, x, y = place[key]; pw = P[key].shape[1] * s_
    piv[key] = (x + pw / 2, y + 8 * s_)
for key in ('head', 'head_closed'):
    s_, x, y = place[key]; ph, pw = P[key].shape[:2]
    piv[key] = (x + pw * s_ * 0.45, y + ph * s_ * 0.92)
s_, x, y = place['body']; ph, pw = P['body'].shape[:2]
piv['body'] = (x + pw * s_ / 2, y + ph * s_)
s_, x, y = place['tail']; ph, pw = P['tail'].shape[:2]
piv['tail'] = (x + pw * s_ * 0.8, y + ph * s_ * 0.6)

# --- round 235: ears and mouth ride on their head (same placement as the head: they were cut in the head's own coordinates)
PARENT = {}
for name in ('', '_closed'):
    if 'ear_l' + name not in P: continue
    s_, hx, hy = place['head' + name]
    _, fb = colour_masks(P['head' + name]); fys, fxs = np.nonzero(fb)
    fc = (hx + fxs.mean() * s_, hy + fys.mean() * s_)           # the face's centre
    for k in [k_ for k_ in ('ear_l', 'ear_r', 'mouth') if k_ + name in P]:
        key = k + name; place[key] = place['head' + name]; PARENT[key] = 'head' + name
        ys, xs = np.nonzero(P[key][..., 3] > 128)
        if k == 'mouth':
            piv[key] = (hx + xs.mean() * s_, hy + ys.min() * s_)
        else:   # where the ear meets the head: its point nearest the face centre, nudged up (the root is under the wool)
            d2 = (hx + xs * s_ - fc[0]) ** 2 + (hy + ys * s_ - fc[1]) ** 2 + (ys * s_) ** 2 * 0.6
            i = np.argmin(d2); piv[key] = (hx + xs[i] * s_, hy + ys[i] * s_)

FRAME = (WH.shape[1], WH.shape[0])
BODY_BOTTOM = place['body'][2] + P['body'].shape[0] * place['body'][0]
GROUND = max(b['bottom'] for b in blobs)

# --- pack an atlas for the game (scaled so the whole sheep is ~256 px tall in the atlas: plenty for the game camera)
K = 256 / WH.shape[0]
rects, x, y, rowh, AW = {}, 4, 4, 0, 1024
imgs = {}
for key in ['body', 'head', 'head_closed', 'leg_fn', 'leg_ff', 'leg_bn', 'leg_bf'] + [k + n for n in ('', '_closed') for k in ('ear_l', 'ear_r', 'mouth') if k + n in P]:
    s_ = place[key][0]
    im = rs(Image.fromarray(P[key]), (max(1, round(P[key].shape[1] * s_ * K)), max(1, round(P[key].shape[0] * s_ * K))))
    if x + im.width + 4 > AW: x, y, rowh = 4, y + rowh + 4, 0
    rects[key] = [x, y, im.width, im.height]; imgs[key] = im; x += im.width + 4; rowh = max(rowh, im.height)
AH = y + rowh + 4
atlas = Image.new('RGBA', (AW, AH))
for k, im in imgs.items(): atlas.paste(im, tuple(rects[k][:2]))
atlas.save(OUT_IMG, quality=90, alpha_quality=100, method=6, exact=True)
rig = dict(frame=[round(FRAME[0] * K), round(FRAME[1] * K)], ground=round(GROUND * K, 1), body_bottom=round(BODY_BOTTOM * K, 1), k=round(K, 5), atlas=[AW, AH], parts={})   # k: pose offsets in tools' poses are in drawing px, x k = rig px
for k in rects:
    s_, px, py = place[k]
    rig['parts'][k] = dict(rect=rects[k], at=[round(px * K, 1), round(py * K, 1)], pivot=[round(piv[k][0] * K, 1), round(piv[k][1] * K, 1)], **({'parent': PARENT[k]} if k in PARENT else {}))
json.dump(rig, open(OUT_JSON, 'w'), indent=1)
print('atlas', AW, AH, os.path.getsize(OUT_IMG) // 1024, 'KB ->', OUT_IMG)

if '--preview' not in sys.argv and '--compare' not in sys.argv:
    sys.exit()

# --- preview: draw the rig at given poses (offline, the same maths the game will use)
PI = {k: Image.fromarray(P[k]) for k in P}
def draw(pose, scale=0.55):
    fw, fh = FRAME
    TOP = 150   # headroom for the hop
    LM = 40
    c = Image.new('RGBA', (fw + 2 * LM, fh + TOP), (0, 0, 0, 0))
    by = pose.get('bodyY', 0); btilt = pose.get('bodyTilt', 0); sq = pose.get('squash', 1.0)
    PRE = {k: v.convert('RGBa') for k, v in PI.items()} if not hasattr(draw, 'pre') else draw.pre
    draw.pre = PRE
    def put(key, rot=0, dx=0, dy=0, sy=1.0):
        # one sub-pixel affine per piece (round 234: positions rounded to whole pixels and squash done by resizing made small
        # breathing motions jump 1 px at a time — "the body's lower edge shakes"). Squash sy and rotation are about the piece's pivot.
        s_, x, y = place[key]; px, py = piv[key]
        th = math.radians(rot); co, si = math.cos(th), math.sin(th)
        Rm = np.array([[co, si], [-si, co]]) @ np.diag([1.0, sy])          # PIL rotate convention (counter-clockwise on screen)
        A = Rm * s_
        b_ = np.array([px + dx + LM, py + dy + TOP]) + Rm @ np.array([x - px, y - py])
        Ai = np.linalg.inv(A); off = -Ai @ b_
        im = PRE[key].transform(c.size, Image.AFFINE, (Ai[0, 0], Ai[0, 1], off[0], Ai[1, 0], Ai[1, 1], off[1]), resample=Image.BICUBIC)
        c.alpha_composite(im.convert('RGBA'))
    legs = pose.get('legs', {})
    lift = pose.get('legLift', {})
    for k in ('leg_bf', 'leg_ff'):
        if pose.get('tuck'): continue
        put(k, legs.get(k, 0), 0, by * 0.3 - lift.get(k, 0))
    for k in ('leg_bn', 'leg_fn'):
        if pose.get('tuck'): continue
        put(k, legs.get(k, 0), 0, by * 0.3 - lift.get(k, 0))
    # (no separate tail: the body piece already has the tail puff; drawing the tail piece too made a doubled, stitched-looking lump)
    put('body', btilt, 0, by, sq)
    hk = 'head_closed' if pose.get('closed') else 'head'
    hrot, hdx, hdy = pose.get('head', 0), pose.get('headX', 0), by + pose.get('headY', 0)
    def child(key, own_rot=0, own_dy=0):
        # rotate with the head about the head's pivot, then by its own angle about its own pivot (see the maths in the commit)
        ph_ = np.array(piv[hk]); pc = np.array(piv[key])
        th = math.radians(hrot); Rh = np.array([[math.cos(th), math.sin(th)], [-math.sin(th), math.cos(th)]])
        pc2 = ph_ + Rh @ (pc - ph_) + np.array([hdx, hdy]) + Rh @ np.array([0, own_dy])
        put(key, hrot + own_rot, pc2[0] - pc[0], pc2[1] - pc[1])
    sfx = hk[4:]
    if 'ear_r' + sfx in P: child('ear_r' + sfx, pose.get('earR', 0))
    put(hk, hrot, hdx, hdy)
    if 'mouth' + sfx in P: child('mouth' + sfx, 0, pose.get('chew', 0))
    if 'ear_l' + sfx in P: child('ear_l' + sfx, pose.get('earL', 0))
    return rs(c, (round((fw + 2 * LM) * scale), round((fh + TOP) * scale)))

if '--compare' in sys.argv:   # the rig at rest next to the drawing (both at full size), to check the placement
    r = draw({}, 1.0); o = Image.new('RGBA', (FRAME[0] + 60 + r.size[0], r.size[1]), (110, 160, 70, 255))
    o.alpha_composite(Image.fromarray(WH), (40, r.size[1] - FRAME[1])); o.alpha_composite(r, (FRAME[0] + 60, 0))
    o.convert('RGB').save(os.path.join(ROOT, 'out/_rig-compare.jpg'), quality=90); sys.exit()
FPS = 30
def flick(t, period, phase=0.0, amp=11.0):
    # an ear twitch every `period` seconds: quick out (0.08 s), back with a small overshoot (0.3 s)
    u = (t + phase) % period
    if u > 0.45: return 0.0
    return amp * (math.sin(math.pi * min(1, u / 0.09)) if u < 0.09 else math.exp(-(u - 0.09) * 9) * math.cos((u - 0.09) * 16) * 0.35)
def walk(t):
    ph = t * 2 * math.pi * 1.6
    sw = 16
    return dict(legs={'leg_fn': sw * math.sin(ph), 'leg_bf': sw * math.sin(ph), 'leg_ff': -sw * math.sin(ph), 'leg_bn': -sw * math.sin(ph)},
                legLift={'leg_fn': 8 * max(0, math.cos(ph)), 'leg_bf': 8 * max(0, math.cos(ph)), 'leg_ff': 8 * max(0, -math.cos(ph)), 'leg_bn': 8 * max(0, -math.cos(ph))},
                bodyY=-6 * abs(math.sin(ph)), bodyTilt=1.6 * math.sin(ph), head=3 * math.sin(ph + 0.6), headY=-3 * abs(math.sin(ph + 0.4)), tail=10 * math.sin(ph * 2),
                earL=4 * math.sin(ph * 2 + 0.9), earR=-3.5 * math.sin(ph * 2 + 1.3))
def idle(t):
    br = math.sin(t * 2 * math.pi * 0.45)
    blink = (t % 2.6) < 0.13
    return dict(squash=1 + 0.014 * br, head=4 * math.sin(t * 0.9), headY=-2.6 * br, closed=blink, tail=6 * math.sin(t * 3),
                earL=flick(t, 2.7, 0.0) + 1.2 * br, earR=-flick(t, 3.9, 1.1, 9) - 1.0 * br)
def eat(t):
    # round 234 (2nd pass: the head moved too mechanically): a real sheep grazing is irregular. Phases:
    #   lower the head in a small arc with a little anticipation (lifts a hair first, then dips), body leans forward with it;
    #   bursts of quick chewing (3-4 chews), short pauses; now and then a tug (pulls a mouthful of grass: a quick jerk up-back, settle);
    #   the head drifts a little left / right between bursts; a blink; the tail flicks once in a while; the body breathes.
    def sm(x): x = min(1, max(0, x)); return x * x * (3 - 2 * x)
    down = sm((t - 0.15) / 0.75) - 0.15 * math.sin(math.pi * min(1, t / 0.3)) * (t < 0.3)   # anticipation: tiny lift before the dip
    g = max(0.0, t - 0.9)                                                                      # time spent grazing
    burst = sm(math.sin(2 * math.pi * g / 1.6) * 1.6 + 0.3)                                    # chewing comes in bursts
    chew = math.sin(2 * math.pi * g * 3.4) * burst * (g > 0)
    tug_t = (g % 2.3) - 1.55; tug = math.exp(-((tug_t / 0.09) ** 2)) * 0.9 + max(0, math.exp(-max(0, tug_t) * 7) * math.sin(max(0, tug_t) * 22)) * 0.25 if g > 0 else 0
    drift = math.sin(2 * math.pi * g / 3.1 + 0.7) * (g > 0)
    br = math.sin(2 * math.pi * t * 0.45)
    return dict(head=-10 * down + 1.6 * chew - 4 * tug + 2.5 * drift, headX=7 * down + 2.5 * drift - 2 * tug,
                headY=20 * down + 1.8 * abs(chew) - 6 * tug - 2.2 * br, bodyTilt=-1.6 * down - 0.6 * tug, bodyY=1.5 * down, squash=1 + 0.011 * br,
                tail=6 * math.sin(t * 9) * math.exp(-((g % 3.4 - 2.6) / 0.25) ** 2), closed=(t % 2.9) > 2.76,
                chew=6 * max(0.0, chew), earL=flick(t, 3.3, 0.6) - 3 * down, earR=-flick(t, 4.6, 2.0, 9) + 2 * down)
def sleep(t):
    # lying down: all four legs folded under (not drawn), the body sits on the ground, head resting low, eyes closed, slow deep breathing:
    # the wool rises and falls (squash about the body's bottom, which stays on the ground), the head rides on it
    br = math.sin(2 * math.pi * t * 0.22); drop = GROUND - BODY_BOTTOM - 6
    return dict(tuck=True, bodyY=drop, squash=1 + 0.02 * br, head=-6 + 0.6 * br, headY=drop + 4 - 3.4 * br, headX=3, closed=True, earL=-6, earR=5)
def happy(t):
    u = (t % 0.9) / 0.9
    hop = math.sin(u * math.pi) if u < 1 else 0
    return dict(bodyY=-70 * hop, closed=True, head=6 * math.sin(u * 2 * math.pi), headY=-70 * hop, squash=1 - 0.05 * math.cos(u * 2 * math.pi), legs={'leg_fn': 12 * hop, 'leg_ff': 12 * hop, 'leg_bn': -12 * hop, 'leg_bf': -12 * hop}, legLift={'leg_fn': 70 * hop, 'leg_ff': 70 * hop, 'leg_bn': 70 * hop, 'leg_bf': 70 * hop}, tail=20 * math.sin(u * 4 * math.pi),
                earL=-10 * math.sin(u * 2 * math.pi + 0.6), earR=10 * math.sin(u * 2 * math.pi + 0.6))   # ears flap with the hop (lag a little)
SEQ = [('walk', walk, 3.0), ('idle', idle, 3.0), ('eat', eat, 5.0), ('sleep', sleep, 5.0), ('happy', happy, 2.7)]
first = draw(walk(0)); CW, CH = first.size
GRASS = (110, 160, 70, 255)
ff = __import__('imageio_ffmpeg').get_ffmpeg_exe()
pr = subprocess.Popen([ff, '-y', '-loglevel', 'error', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', f'{CW * 2}x{CH}', '-r', str(FPS), '-i', '-', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '17', PREVIEW], stdin=subprocess.PIPE)
whole_im = rs(Image.fromarray(bleed(WH)), (CW, round(WH.shape[0] * CW / WH.shape[1])))
for name, fn, dur in SEQ:
    for i in range(int(dur * FPS)):
        fr = Image.new('RGBA', (CW * 2, CH), GRASS)
        fr.alpha_composite(whole_im, (0, CH - whole_im.size[1]))          # left: the original drawing (still), right: the rig moving
        fr.alpha_composite(draw(fn(i / FPS)), (CW, 0))
        pr.stdin.write(np.asarray(fr.convert('RGB')).tobytes())
pr.stdin.close(); pr.wait(); print('preview ->', PREVIEW)
