# Round 235: split the sheep heads into base + ears + mouth by "erase and subtract" (no redrawn pieces, so nothing changes angle).
#   art/sheep-heads.png          the two heads (open | closed eyes), no neck
#   art/sheep-heads-noears.png   the same image with the ears erased by the AI (it re-renders a little, 1 px off)
#   art/sheep-heads-nomouth.png  the same image with the smile erased (nose kept)
# Output (per head): base = noears with the smile area taken from nomouth; ear_l / ear_r = the original's ears; mouth = the original's
# smile line. All in the coordinates of sheep-heads.png, so tools/sheep_rig.py can place them with the head's own placement.
#   python tools/sheep_head_split.py --check   (writes out/_split-check.jpg)
import os, sys
from collections import deque
import numpy as np
from PIL import Image, ImageFilter

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
os.makedirs(os.path.join(ROOT, "out"), exist_ok=True)
R22 = os.path.join(ROOT, 'art')

def rgba(name):
    a = np.asarray(Image.open(os.path.join(R22, name)).convert('RGBA')).astype(np.int32)
    a[a[..., 3] < 40] = 0
    return a

def align(ref, img, r=4):
    best = None
    for dy in range(-r, r + 1):
        for dx in range(-r, r + 1):
            sh = np.roll(np.roll(img, dy, 0), dx, 1); b = (ref[..., 3] > 200) & (sh[..., 3] > 200)
            d = np.abs(ref[..., :3] - sh[..., :3]).sum(-1)[b].mean()
            if best is None or d < best[0]: best = (d, dx, dy)
    return np.roll(np.roll(img, best[2], 0), best[1], 1)

def grow(mask, n):
    return np.asarray(Image.fromarray((mask * 255).astype(np.uint8)).filter(ImageFilter.MaxFilter(2 * n + 1))) > 127

def shrink(mask, n):
    return np.asarray(Image.fromarray((mask * 255).astype(np.uint8)).filter(ImageFilter.MinFilter(2 * n + 1))) > 127

def fill_holes(mask):
    h, w = mask.shape; out = np.zeros_like(mask); q = deque()
    for y in range(h):
        for x in (0, w - 1):
            if not mask[y, x] and not out[y, x]: out[y, x] = True; q.append((y, x))
    for x in range(w):
        for y in (0, h - 1):
            if not mask[y, x] and not out[y, x]: out[y, x] = True; q.append((y, x))
    while q:
        y, x = q.popleft()
        for ny, nx in ((y + 1, x), (y - 1, x), (y, x + 1), (y, x - 1)):
            if 0 <= ny < h and 0 <= nx < w and not mask[ny, nx] and not out[ny, nx]: out[ny, nx] = True; q.append((ny, nx))
    return ~out

def components(mask):
    h, w = mask.shape; lab = np.zeros((h, w), np.int32); comps = []
    for y, x in zip(*np.nonzero(mask)):
        if lab[y, x]: continue
        k = len(comps) + 1; lab[y, x] = k; q = deque([(y, x)]); n = 0
        while q:
            yy, xx = q.popleft(); n += 1
            for ny, nx in ((yy + 1, xx), (yy - 1, xx), (yy, xx + 1), (yy, xx - 1)):
                if 0 <= ny < h and 0 <= nx < w and mask[ny, nx] and not lab[ny, nx]: lab[ny, nx] = k; q.append((ny, nx))
        comps.append(n)
    return lab, comps

def split():
    O = rgba('sheep-heads.png'); E = align(O, rgba('sheep-heads-noears.png')); M = align(O, rgba('sheep-heads-nomouth.png'))
    oa, ea = O[..., 3] > 128, E[..., 3] > 128
    hue = lambda a: (a[..., 0] - a[..., 1])                     # ears: brown / pink (red well above green); wool: cream (red ~ green+30)
    # ears: what the erase removed. Outside the head: alpha that disappeared. Over the face: the colour changed a lot.
    # ears: what the erase removed outside the head (alpha gone) + the ear's pink inside (it lies over the face): the ear = that region
    # closed and filled, plus a few px of the ear's rim around the pink. (Colour-difference masks also caught a strip of face the erase
    # had re-rendered.)
    gone = oa & ~ea
    pink = oa & ((O[..., 0] - O[..., 1]) > 72) & (O[..., 0] > 165)
    cand = shrink(grow(gone | grow(pink, 5), 10), 10) & oa
    lab, comps = components(cand)
    keep = np.zeros_like(cand)
    for k in range(1, len(comps) + 1):
        reg = lab == k
        if (reg & gone).sum() > 200: keep |= reg
    # each ear is a rounded cup: take the convex hull of its pieces (the outer lobe and the pink inside), so the part of the ear lying over
    # the face between them is included
    from PIL import ImageDraw
    hull_img = Image.new('L', (cand.shape[1], cand.shape[0]), 0); dr = ImageDraw.Draw(hull_img)
    lab2, comps2 = components(keep)
    for k in range(1, len(comps2) + 1):
        ys, xs = np.nonzero(lab2 == k)
        pts = sorted(set(zip(xs.tolist()[::7], ys.tolist()[::7])) | {(xs[i], ys[i]) for i in (xs.argmin(), xs.argmax(), ys.argmin(), ys.argmax())})
        def cross(o, a, b): return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])
        lower, upper = [], []
        for p_ in pts:
            while len(lower) >= 2 and cross(lower[-2], lower[-1], p_) <= 0: lower.pop()
            lower.append(p_)
        for p_ in reversed(pts):
            while len(upper) >= 2 and cross(upper[-2], upper[-1], p_) <= 0: upper.pop()
            upper.append(p_)
        dr.polygon([tuple(map(int, q)) for q in lower[:-1] + upper[:-1]], fill=255)
    ears = (np.asarray(hull_img) > 127) & ~(oa & ~ea & False)
    # never take the cream tuft (the hull's top edge crosses under it)
    ears &= ~((O[..., 1] > 150) & (np.abs(O[..., 0] - O[..., 1]) < 45))
    # smooth outline (the colour-change edge over the face is ragged): blur and re-threshold, then stay inside the original's alpha
    ears = (np.asarray(Image.fromarray((ears * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(4))) > 140) & oa
    # mouth: the smile line = where the mouth-erase changed the original, and the original is a dark line there
    dm = np.abs(O[..., :3] - M[..., :3]).sum(-1)
    lum = O[..., :3] @ np.array([0.3, 0.59, 0.11])
    raw = (dm > 60) & oa
    W_ = O.shape[1]; smile_zone = np.zeros_like(raw)
    for xs in (slice(0, W_ // 2), slice(W_ // 2, W_)):
        sub = np.zeros_like(raw); sub[:, xs] = raw[:, xs]
        sub = shrink(grow(sub, 4), 2)
        lab, comps = components(sub)
        if comps: smile_zone |= lab == (int(np.argmax(comps)) + 1)
    smile_zone = grow(smile_zone, 5)
    lumM = M[..., :3] @ np.array([0.3, 0.59, 0.11])
    darkness = np.clip((lumM - lum - 8) / 45, 0, 1) * smile_zone   # how much darker the original is than the erased face: the line itself
    # base: the earless image, with the smile area taken from the mouth-erased image (soft blend)
    soft = np.asarray(Image.fromarray((smile_zone * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(3))) / 255.0
    base = E.copy().astype(np.float32)
    base[..., :3] = E[..., :3] * (1 - soft[..., None]) + M[..., :3] * soft[..., None]
    base = base.clip(0, 255).astype(np.uint8)
    # ear pieces: the original's pixels under the ear mask, soft edge (1 px), split left / right per head
    em = np.asarray(Image.fromarray((ears * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(0.8))) / 255.0
    ear_img = O.copy(); ear_img[..., 3] = (O[..., 3] * em).astype(np.int32)
    mouth = np.zeros_like(O); mouth[..., :3] = (O[..., :3]).astype(np.int32); mouth[..., 3] = (darkness * 255).astype(np.int32)
    W = O.shape[1]; out = {}
    for name, xs in (('', slice(0, W // 2)), ('_closed', slice(W // 2, W))):
        sub = lambda a: np.ascontiguousarray(a[:, xs]).astype(np.uint8)
        b_, e_, m_ = sub(base), sub(ear_img), sub(mouth)
        # left / right ear: components of the ear alpha in this half
        lab2, comps2 = components(e_[..., 3] > 40)
        regs = sorted([(np.nonzero(lab2 == k)[1].mean(), k) for k in range(1, len(comps2) + 1) if comps2[k - 1] > 300])
        assert len(regs) >= 2, regs
        L = np.isin(lab2, [regs[0][1]]); R_ = np.isin(lab2, [regs[-1][1]])
        # drop thin attachments (a strip of face the erase re-rendered beside the ear, a tuft whisker): opening, keep the main blob
        def main_blob(m, r):
            o = grow(shrink(m, r), r) & m
            lb, cs = components(o)
            return (lb == (int(np.argmax(cs)) + 1)) if cs else m
        L = main_blob(L, 4); R_ = main_blob(R_, 4)
        el = e_.copy(); el[~grow(L, 2), 3] = 0; er = e_.copy(); er[~grow(R_, 2), 3] = 0
        out['head' + name] = b_; out['ear_l' + name] = el; out['ear_r' + name] = er; out['mouth' + name] = m_
    return out, O

if __name__ == '__main__' and '--check' in sys.argv:
    out, O = split()
    tiles = []
    for name in ('', '_closed'):
        b = Image.fromarray(out['head' + name]); h, w = b.size[1], b.size[0]
        def on(img, col=(60, 60, 60)):
            bg = Image.new('RGBA', (w, h), col + (255,)); bg.alpha_composite(Image.fromarray(img) if not isinstance(img, Image.Image) else img); return bg.convert('RGB')
        comp = Image.fromarray(out['head' + name]).copy()
        for k in ('ear_r', 'mouth', 'ear_l'): comp.alpha_composite(Image.fromarray(out[k + name]))
        tiles += [on(out['head' + name]), on(out['ear_l' + name], (110, 160, 70)), on(out['ear_r' + name], (110, 160, 70)), on(out['mouth' + name], (230, 200, 180)), on(comp)]
    w, h = tiles[0].size; sc = 380 / w
    tiles = [t.resize((380, int(h * sc))) for t in tiles]; th = tiles[0].size[1]
    sheet = Image.new('RGB', (380 * 5, th * 2))
    for i, t in enumerate(tiles): sheet.paste(t, ((i % 5) * 380, (i // 5) * th))
    sheet.save(os.path.join(ROOT, 'out/_split-check.jpg'), quality=90)
    print('ok')
