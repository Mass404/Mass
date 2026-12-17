# 从出图模型画的人物排成一行的图里，把每个人裁成高清图（assets/team/c/char_N.png，高 256）和头像（face_N.png，128×128）
# 不还原成像素格子：直接高质量缩小，细节（笑脸、领带、眼镜）才留得住。洋红背景和被洋红染过的边缘变透明。
# 用法：python scripts/cast.py art_drafts/chars/cast_v2.png
import sys, os, numpy as np
from PIL import Image, ImageFilter

def magenta(a, loose=False):
    r, g, b = a[..., 0], a[..., 1], a[..., 2]
    hard = (r > 200) & (g < 80) & (b > 200)
    if not loose: return hard
    return hard | ((r > 140) & (b > 140) & (g < r - 60) & (g < b - 60))   # 边上和洋红混出来的粉紫色

def run(src, out='assets/team/c', H=256, FACE=128):
    os.makedirs(out, exist_ok=True)
    im = Image.open(src).convert('RGB'); a = np.asarray(im).astype(int)
    bg = magenta(a)
    col = (~bg).sum(0) > 2; spans = []; x = 0
    while x < len(col):
        if col[x]:
            x0 = x
            while x < len(col) and col[x]: x += 1
            if x - x0 > 40: spans.append((x0, x))
        x += 1
    for i, (x0, x1) in enumerate(spans):
        c = a[:, x0:x1]; m = ~magenta(c, True)
        ys = np.nonzero(m.any(1))[0]; c = c[ys.min():ys.max() + 1]; m = m[ys.min():ys.max() + 1]
        # 透明处的颜色先填成描边的深棕，缩小时边缘才不会混进洋红
        rgb = np.where(m[..., None], c, np.array([59, 42, 42])).astype(np.uint8)
        alpha = Image.fromarray((m * 255).astype(np.uint8)).filter(ImageFilter.MinFilter(3))   # 去掉一圈半透明毛边
        fig = Image.fromarray(rgb); fig.putalpha(alpha)
        w = round(fig.width * H / fig.height)
        big = fig.resize((w, H), Image.LANCZOS); big.save(f'{out}/char_{i}.png')
        # 头像：头顶到下巴下面一点，取正方形
        top = 0; side = round(fig.height * .46)
        cx = fig.width // 2; hx0 = max(0, cx - side // 2)
        head = fig.crop((hx0, top, hx0 + side, top + side)).resize((FACE, FACE), Image.LANCZOS)
        head.save(f'{out}/face_{i}.png')
        print(i, big.size)

if __name__ == '__main__':
    run(sys.argv[1])

def walk(src, dst, H=256, n=4):
    """侧面走路：一张图里同一个人一行 n 帧 → 一条等宽的帧带（每帧底对齐、左右居中，高 H 和正面图一样）"""
    im = Image.open(src).convert('RGB'); a = np.asarray(im).astype(int)
    bg = magenta(a)
    col = (~bg).sum(0) > 2; spans = []; x = 0
    while x < len(col):
        if col[x]:
            x0 = x
            while x < len(col) and col[x]: x += 1
            if x - x0 > 30: spans.append((x0, x))
        x += 1
    spans = spans[:n]
    figs = []
    for x0, x1 in spans:
        c = a[:, x0:x1]; m = ~magenta(c, True)
        ys = np.nonzero(m.any(1))[0]; c = c[ys.min():ys.max() + 1]; m = m[ys.min():ys.max() + 1]
        rgb = np.where(m[..., None], c, np.array([59, 42, 42])).astype(np.uint8)
        f = Image.fromarray(rgb); f.putalpha(Image.fromarray((m * 255).astype(np.uint8)).filter(ImageFilter.MinFilter(3)))
        figs.append((f, ys.max()))
    top = max(f.height for f, _ in figs); k = H / top
    cw = max(round(f.width * k) for f, _ in figs) + 4
    strip = Image.new('RGBA', (cw * len(figs), H))
    for i, (f, _) in enumerate(figs):
        g = f.resize((round(f.width * k), round(f.height * k)), Image.LANCZOS)
        strip.alpha_composite(g, (i * cw + (cw - g.width) // 2, H - g.height))
    strip.save(dst); return len(figs), strip.size
