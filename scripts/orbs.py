# 工位干活气泡：art_drafts/bubbles 的原稿（品红底）抠出来，存成 assets/building/hd/orb_*.png（64 像素高）
# 用法：python scripts/orbs.py
import glob, os, numpy as np
from PIL import Image, ImageDraw, ImageFilter
for p in sorted(glob.glob('art_drafts/bubbles/*.png')):
    a = np.asarray(Image.open(p).convert('RGB')).astype(int)
    bg = a[2:12, 2:12].reshape(-1, 3).mean(0)
    far = np.abs(a - bg).sum(2)
    # 只抠和边缘连着的底色：紫色的球和品红接近，按颜色整张抠会把球抠空
    key = Image.fromarray(((far < 170) * 255).astype(np.uint8)).convert('L')
    for c in [(0, 0), (key.width - 1, 0), (0, key.height - 1), (key.width - 1, key.height - 1)]:
        if key.getpixel(c) == 255: ImageDraw.floodfill(key, c, 128)
    m = np.asarray(key) != 128
    if 'pop' in p: m &= far > 170   # 中间是空的
    ys, xs = np.nonzero(m)
    y0, y1, x0, x1 = ys.min(), ys.max() + 1, xs.min(), xs.max() + 1
    im = Image.fromarray(np.where(m[..., None], a, (59, 42, 42)).astype(np.uint8)[y0:y1, x0:x1])
    im.putalpha(Image.fromarray((m[y0:y1, x0:x1] * 255).astype(np.uint8)).filter(ImageFilter.MinFilter(5)))
    n = max(im.size); sq = Image.new('RGBA', (n, n), (59, 42, 42, 0)); sq.paste(im, ((n - im.width) // 2, (n - im.height) // 2))
    out = f'assets/building/hd/orb_{os.path.basename(p)}'
    sq.resize((64, 64), Image.LANCZOS).save(out)
    print(out, im.size)
