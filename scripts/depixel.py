# 把出图模型画的「假像素图」还原成真像素：
#   1. 从整张图的颜色跳变里找出它实际用的格子（大小、起点，横竖各找一次）
#   2. 每个格子取出现最多的颜色（不取中心点、不混色），格子边上的过渡色就被丢掉
#   3. 只用这张图自己的颜色收成 N 色（不硬套别的调色板，免得肤色、发色被拉偏）
#   4. 背景洋红和被洋红染过的边缘像素变透明
# 用法：python scripts/depixel.py 源图 输出 [颜色数=48]
import sys, numpy as np
from PIL import Image

def edges(a, axis):
    d = np.abs(np.diff(a, axis=axis)).sum(-1) > 60
    return d.sum(axis=1 - axis)          # 每一列（或行）有多少处跳变

def grid(prof, lo=4.0, hi=12.0):
    best = None
    for p in np.arange(lo, hi, 0.05):
        for ph in np.arange(0, p, 0.25):
            idx = np.round(np.arange(ph, len(prof) - 1, p)).astype(int)
            score = prof[idx].sum() / len(idx)
            if best is None or score > best[0]: best = (score, p, ph)
    return best[1], best[2]

def run(src, dst, n=48):
    im = Image.open(src).convert('RGB'); a = np.asarray(im).astype(int)
    px, phx = grid(edges(a, 1)); py, phy = grid(edges(a, 0))
    xs = np.arange(phx + 0.5, a.shape[1] - 1, px); ys = np.arange(phy + 0.5, a.shape[0] - 1, py)
    out = np.zeros((len(ys) - 1, len(xs) - 1, 3), np.uint8)
    for j in range(len(ys) - 1):
        for i in range(len(xs) - 1):
            cell = a[int(ys[j]) + 1:int(ys[j + 1]), int(xs[i]) + 1:int(xs[i + 1])].reshape(-1, 3)
            q = (cell // 12) * 12                         # 近似颜色归一类再数
            keys, cnt = np.unique(q, axis=0, return_counts=True)
            k = keys[cnt.argmax()]
            out[j, i] = cell[(np.abs(q - k).sum(1) == 0)].mean(0)
    img = Image.fromarray(out)
    r, g, b = out[..., 0].astype(int), out[..., 1].astype(int), out[..., 2].astype(int)
    mag = (r > 150) & (b > 150) & (g < r - 70) & (g < b - 70)
    rgb = img.quantize(n, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE).convert('RGB')
    alpha = np.where(mag, 0, 255).astype(np.uint8)
    res = np.dstack([np.asarray(rgb), alpha])
    ys2, xs2 = np.nonzero(alpha)
    res = res[ys2.min():ys2.max() + 1, xs2.min():xs2.max() + 1]
    Image.fromarray(res, 'RGBA').save(dst)
    return px, py, res.shape

if __name__ == '__main__':
    print(run(sys.argv[1], sys.argv[2], int(sys.argv[3]) if len(sys.argv) > 3 else 48))
