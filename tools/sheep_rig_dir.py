# Round 237: the paper-doll sheep's other facings (see README, "other facings").
# For one facing, generated with AI image edits (all in art/, same canvas):
#   sheep-full-<D>.png     the whole sheep
#   sheep-<d>-nohead.png   the same image with the head erased (AI edit)
#   sheep-<d>-body.png     the same image with head and legs erased
#   sheep-<d>-closed.png   the same image with the eyes closed (only where the face shows)
# The edits are aligned to the full image (shift search, residual printed) and used ONLY as masks: the head and the legs are the full
# image's own pixels under "what the erase removed", the body is the body-only image itself (it has the wool where the head / leg tops were).
# Output: assets/sheep-rig-<d>.webp + assets/sheep-rig-<d>.json (same format as tools/sheep_rig.py, + view / order).
#   python tools/sheep_rig_dir.py s [--check]
import json, os, sys
import numpy as np
from PIL import Image, ImageFilter
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from sheep_head_split import grow, shrink, fill_holes, components

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
os.makedirs(os.path.join(ROOT, "out"), exist_ok=True)
R22 = os.path.join(ROOT, 'art')
D = sys.argv[1].lower()
VIEW = {'s': 'front', 'n': 'back', 'e': 'side', 'ne': 'back3q'}[D]

def load(name):
    p = os.path.join(R22, name)
    if not os.path.exists(p): return None
    a = np.asarray(Image.open(p).convert('RGBA')).astype(np.int32); a[a[..., 3] < 40] = 0
    return a

def align(ref, img, r=10):
    best = None
    for dy in range(-r, r + 1):
        for dx in range(-r, r + 1):
            sh = np.roll(np.roll(img, dy, 0), dx, 1); b = (ref[..., 3] > 200) & (sh[..., 3] > 200)
            d = np.median(np.abs(ref[..., :3] - sh[..., :3]).sum(-1)[b])
            if best is None or d < best[0]: best = (d, dx, dy)
    print(f'  align residual {best[0]:.0f} at dx={best[1]} dy={best[2]}')
    assert best[0] < 60, 'the edit moved / rescaled the sheep: needs a scale search'
    return np.roll(np.roll(img, best[2], 0), best[1], 1)

F = load(f'sheep-full-{D.upper()}.png')
NH = align(F, load(f'sheep-{D}-nohead.png'))
BO = align(F, load(f'sheep-{D}-body.png'))
CL = load(f'sheep-{D}-closed.png'); CL = align(F, CL) if CL is not None else None
fa = F[..., 3] > 128
lum = F[..., :3] @ np.array([0.3, 0.59, 0.11])
diff = lambda A: np.abs(F[..., :3] - A[..., :3]).sum(-1) + np.abs(F[..., 3] - A[..., 3]) * 3

def keep_big(m, min_px):
    lab, cs = components(m); out = np.zeros_like(m)
    for k, n in enumerate(cs):
        if n >= min_px: out |= lab == k + 1
    return out

# head: what the head-erase changed a lot (the face / ears are brown on cream: strong); closed + filled + smoothed
head = (diff(NH) > 110) & fa
head = shrink(grow(head, 6), 6)
head = keep_big(head, 3000)
head = fill_holes(head)
head = (np.asarray(Image.fromarray((head * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(3))) > 128) & fa
# wool the edits dropped but the mask missed (the head's top tuft in back views is cream on cream): upper-half bits of the sheep that
# neither the head nor the body-only image cover go to the head when they touch it (else they would show as a hole)
ys_all = np.nonzero(fa)[0]; mid = (ys_all.min() + ys_all.max()) / 2
gap = fa & ~head & ~(BO[..., 3] > 250); gap[int(mid):] = False
lab, cs = components(gap); hg = grow(head, 3); added = np.zeros_like(head)
for k in range(1, len(cs) + 1):
    if (hg & (lab == k)).any(): added |= lab == k
head |= grow(added, 3) & fa         # a little over the seam, so the soft edges of head and body never leave a see-through line
# legs: brown, below the middle of the sheep, not the head
ys_all = np.nonzero(fa)[0]; mid = (ys_all.min() + ys_all.max()) / 2
brown = (lum < 165) & (F[..., 0] > F[..., 1] + 12) & fa
legm = brown & ~grow(head, 8); legm[: int(mid)] = False
legm = keep_big(shrink(grow(legm, 3), 3), 1500)
# the legs touch through the dark shading under the wool: separate them by their lower ends (below the body-only image's underside),
# then each leg = the brown in its own columns, from a little above that underside down (no shading whiskers up into the wool)
boa = BO[..., 3] > 128
low = keep_big(legm & ~boa, 300)
lab, cs = components(low)
# a near leg and the far leg peeking beside it can touch (back view): erode until a piece falls apart, give each pixel to the nearest seed
def split2(m0):
    e = m0
    for it in range(1, 25):
        e = shrink(e, 1); l2, c2 = components(keep_big(e, 120))
        if len(c2) >= 2:
            seeds = [l2 == k + 1 for k in range(len(c2))]; own = [s.copy() for s in seeds]; free = m0 & ~np.any(seeds, 0)
            for _ in range(it + 4):
                for s in own:
                    g = grow(s, 1) & free; s |= g; free &= ~g
            return own
        if not e.any(): break
    return [m0]
parts = []
for k in range(1, len(cs) + 1): parts += split2(lab == k)
lab = np.zeros(low.shape, np.int32); cs = []
for i, m0 in enumerate(parts): lab[m0] = i + 1; cs.append(int(m0.sum()))
legs = []
for k in range(1, len(cs) + 1):
    m0 = lab == k; ys, xs = np.nonzero(m0)
    x0, x1, y0 = xs.min() - 3, xs.max() + 4, ys.min() - 22
    m = np.zeros_like(legm); m[y0:, x0:x1] = legm[y0:, x0:x1]
    m &= ~(low & (lab != k))          # not the neighbour leg's lower end
    legs.append(dict(m=m, cx=xs.mean(), bottom=ys.max(), top=max(y0, np.nonzero(m)[0].min()), n=int(m.sum())))
print('  head px', head.sum(), ' legs', [(round(l['cx']), l['bottom'], l['n']) for l in legs])

# leg names (walk pairs diagonally: fn + bf move together, ff + bn together)
legs.sort(key=lambda l: l['cx'])
if VIEW == 'front':      # facing us: the two big ones are the front legs (left = fn, right = ff); back legs peek between (left = bn, right = bf)
    big = sorted(legs, key=lambda l: -l['bottom'])[:2]; big.sort(key=lambda l: l['cx'])
    rest = sorted([l for l in legs if all(l is not b for b in big)], key=lambda l: l['cx'])
    names = dict(zip(['leg_fn', 'leg_ff'], big)); names.update(zip(['leg_bn', 'leg_bf'], rest))
elif VIEW == 'back':     # facing away: the near ones are the back legs (left = bn, right = bf), front legs peek (left = fn, right = ff)
    big = sorted(legs, key=lambda l: -l['bottom'])[:2]; big.sort(key=lambda l: l['cx'])
    rest = sorted([l for l in legs if all(l is not b for b in big)], key=lambda l: l['cx'])
    names = dict(zip(['leg_bn', 'leg_bf'], big)); names.update(zip(['leg_fn', 'leg_ff'], rest))
else:                    # side / back three-quarter, facing right: front = right half; near = lower feet
    xs_m = np.median([l['cx'] for l in legs])
    front = sorted([l for l in legs if l['cx'] >= xs_m], key=lambda l: -l['bottom'])
    back = sorted([l for l in legs if l['cx'] < xs_m], key=lambda l: -l['bottom'])
    names = dict(zip(['leg_fn', 'leg_ff'], front)); names.update(zip(['leg_bn', 'leg_bf'], back))

# pieces: full-image pixels under each mask (1 px soft edge); legs extended upward (the top hides under the wool when they swing)
def piece(src, m, soft=0.8):
    a = src.copy(); al = np.asarray(Image.fromarray((m * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(soft))) / 255.0
    a[..., 3] = (src[..., 3] * al).astype(np.int32); return a
P, AT = {}, {}
def crop(key, a, pad=2):
    ys, xs = np.nonzero(a[..., 3] > 0); y0, y1, x0, x1 = ys.min() - pad, ys.max() + 1 + pad, xs.min() - pad, xs.max() + 1 + pad
    P[key] = a[y0:y1, x0:x1].astype(np.uint8); AT[key] = (x0, y0)
BO2 = BO.copy(); cut = np.zeros_like(fa); cut[int(mid):] = True
hole = fa & ~head & ~(BO[..., 3] > 128) & ~cut; BO2[hole] = F[hole]     # any other missed upper wool: the full image's own pixels
# under the head's wool tuft the body-only image just ends (its rim would peek out as a thin dark line when the head bobs): put a copy
# of the tuft there too (cream on cream, never seen as a double)
under = grow(added, 3) & fa & ~(BO[..., 3] > 250) & ~cut; BO2[under] = F[under]
legs_all = np.zeros_like(fa)
for l in legs: legs_all |= l['m']
BO2[..., 3][cut & (~fa | legs_all)] = 0
crop('body', BO2)
crop('head', piece(F, head))
if CL is not None and VIEW in ('front', 'side'): crop('head_closed', piece(CL, head))
EXT = 34
for nm, l in names.items():
    a = piece(F, l['m'])
    ys, xs = np.nonzero(l['m']); top = ys.min()
    # repeat the leg's top rows upward (a plain brown cylinder: copying the top band reads as the same leg, longer)
    band = a[top + 4: top + 10].copy()
    for k in range(EXT):
        y = top + 4 - 1 - k
        if y < 0: break
        a[y] = np.where((band[k % len(band)][..., 3] > a[y][..., 3])[:, None], band[k % len(band)], a[y])
    crop(nm, a)
# pivots (full-image px): body = bottom centre; head = where it meets the body (bottom centre of the head for front / back views,
# back-bottom for side views); legs = top centre of the visible leg
ys, xs = np.nonzero(BO2[..., 3] > 128); body_bottom = ys.max()
PIV = {'body': ((xs.min() + xs.max()) / 2, body_bottom)}
ys, xs = np.nonzero(head)
hp = ((xs.min() + xs.max()) / 2, ys.max() - (ys.max() - ys.min()) * 0.15) if VIEW in ('front', 'back') else (xs.min() + (xs.max() - xs.min()) * 0.3, ys.max() - (ys.max() - ys.min()) * 0.2)
PIV['head'] = PIV['head_closed'] = hp
for nm, l in names.items(): PIV[nm] = (l['cx'], l['top'] + 4)
ground = max(l['bottom'] for l in legs)
top_y = np.nonzero(fa)[0].min()
# draw order: is the head in front of the body (face / side views) or behind it (seen from behind, the head lowers behind the wool)?
behind = VIEW == 'back' and (BO[..., 3][head] > 128).mean() < 0.35     # 3/4 back: the ear lies over the wool, keep the head in front
ORDER = ['leg_bf', 'leg_ff', 'leg_bn', 'leg_fn'] if VIEW != 'back' else ['leg_ff', 'leg_fn', 'leg_bf', 'leg_bn']
ORDER = ORDER + (['head', 'head_closed', 'body'] if behind else ['body', 'head', 'head_closed'])
print('  head behind body:', behind)

# pack: scale so the whole sheep (top of wool to the feet) is 256 px, like the SE rig
K = 256 / (ground - top_y)
fx0 = np.nonzero(fa)[1].min(); fx1 = np.nonzero(fa)[1].max()
OX, OY = fx0 - 8, top_y           # frame origin in full-image px
def rs(im, size): return im.convert('RGBa').resize(size, Image.LANCZOS).convert('RGBA')
rects, imgs, x, y, rowh, AW = {}, {}, 4, 4, 0, 1024
for key in [k for k in ORDER if k in P]:
    im = rs(Image.fromarray(P[key]), (max(1, round(P[key].shape[1] * K)), max(1, round(P[key].shape[0] * K))))
    if x + im.width + 4 > AW: x, y, rowh = 4, y + rowh + 4, 0
    rects[key] = [x, y, im.width, im.height]; imgs[key] = im; x += im.width + 4; rowh = max(rowh, im.height)
AH = y + rowh + 4
atlas = Image.new('RGBA', (AW, AH))
for k, im in imgs.items(): atlas.paste(im, tuple(rects[k][:2]))
out_img = os.path.join(ROOT, f'assets/sheep-rig-{D}.webp')
atlas.save(out_img, quality=90, alpha_quality=100, method=6, exact=True)
fr = lambda v, o: round((v - o) * K, 1)
import hashlib
rig = dict(v=hashlib.md5(open(out_img, 'rb').read()).hexdigest()[:8], view=VIEW, order=[k for k in ORDER if k in P], frame=[round((fx1 + 8 - OX) * K), 256], ground=fr(ground, OY), body_bottom=fr(body_bottom, OY),
           k=1.0, atlas=[AW, AH], parts={})
for k in rects:
    rig['parts'][k] = dict(rect=rects[k], at=[fr(AT[k][0], OX), fr(AT[k][1], OY)], pivot=[fr(PIV[k][0], OX), fr(PIV[k][1], OY)])
json.dump(rig, open(os.path.join(ROOT, f'assets/sheep-rig-{D}.json'), 'w'), indent=1)
print('  atlas', AW, AH, os.path.getsize(out_img) // 1024, 'KB')

if '--check' in sys.argv:   # the pieces re-assembled at rest (from the atlas) next to the full image, and each piece alone
    A = Image.open(out_img).convert('RGBA'); fw, fh = rig['frame'][0], 300
    comp = Image.new('RGBA', (fw, fh))
    for k in rig['order']:
        if k == 'head_closed': continue
        x_, y_, w_, h_ = rig['parts'][k]['rect']; ax, ay = rig['parts'][k]['at']
        comp.alpha_composite(A.crop((x_, y_, x_ + w_, y_ + h_)), (round(ax), round(ay)))
    full = rs(Image.fromarray(F[OY - 0: OY + round(fh / K), OX: OX + round(fw / K)].astype(np.uint8)), (fw, fh))
    sheet = Image.new('RGBA', (fw * 2 + 20 + AW // 2, max(fh, AH // 2)), (110, 160, 70, 255))
    sheet.alpha_composite(full, (0, 0)); sheet.alpha_composite(comp, (fw + 10, 0)); sheet.alpha_composite(A.resize((AW // 2, AH // 2)), (fw * 2 + 20, 0))
    for k in ('leg_fn', 'leg_ff', 'leg_bn', 'leg_bf', 'head'):
        if k in rig['parts']:
            px_, py_ = rig['parts'][k]['pivot']
            from PIL import ImageDraw
            ImageDraw.Draw(sheet).ellipse((fw + 10 + px_ - 3, py_ - 3, fw + 10 + px_ + 3, py_ + 3), fill=(255, 0, 0, 255))
    sheet.convert('RGB').save(os.path.join(ROOT, f'out/_rig-{D}-check.jpg'), quality=90)
    print('  check -> out/_rig-%s-check.jpg' % D)
