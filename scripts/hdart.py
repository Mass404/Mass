# 大楼底图的高清版：不按像素格子还原、不套调色板，从出图原稿直接高质量缩小到「游戏尺寸 × 4」。
# 游戏里按屏幕大小画（game.js 的 HD = 4），所以放大看也清楚。
# 每张底图的原稿按「缩小后和现有低清图最像」自动配对（现有低清图就是从这些原稿切出来的）。
# 用法：python scripts/hdart.py
import glob, os, numpy as np
from PIL import Image, ImageFilter
HD = 4

def content(path):
    a = np.asarray(Image.open(path).convert('RGB')).astype(int)
    r, g, b = a[..., 0], a[..., 1], a[..., 2]
    m = ~(((r > 200) & (g < 80) & (b > 200)) | ((r > 140) & (b > 140) & (g < r - 60) & (g < b - 60)))
    ys, xs = np.nonzero(m)
    a = a[ys.min():ys.max() + 1, xs.min():xs.max() + 1]; m = m[ys.min():ys.max() + 1, xs.min():xs.max() + 1]
    rgb = np.where(m[..., None], a, 59).astype(np.uint8)
    im = Image.fromarray(rgb); im.putalpha(Image.fromarray((m * 255).astype(np.uint8)).filter(ImageFilter.MinFilter(3)))
    return im

srcs = {p: content(p) for p in glob.glob('art_drafts/rooms/*.png') + glob.glob('art_drafts/parts/*.png')}
os.makedirs('assets/building/hd', exist_ok=True)
FORCE = {'site': 'art_drafts/rooms/site.png', 
         'dev': 'art_drafts/rooms/dev_wide.png', 'editorial': 'art_drafts/rooms/editorial_wide.png', 'publishing': 'art_drafts/rooms/publishing_wide.png',
         'mass_half': 'art_drafts/parts/mass_half_cut.png', 'hr_half': 'art_drafts/parts/hr_half_cut.png',
         'dev2': 'art_drafts/rooms/dev2_wide.png', 'dev3': 'art_drafts/rooms/dev3_wide.png', 'dev4': 'art_drafts/rooms/dev4_wide.png', 'site_wide': 'art_drafts/rooms/site_wide.png',
         'devhvz': 'art_drafts/rooms/devhvz_wide.png', 'devbench': 'art_drafts/rooms/devbench_wide.png',
         'post_desk': 'art_drafts/rooms/post_desk_wide.png', 'post_chair': 'art_drafts/rooms/post_chair_wide.png'}   # 自动配对配错的，手动指定
for cur in sorted(glob.glob('assets/building/*.png')):
    name = os.path.basename(cur)[:-4]
    lo = Image.open(cur).convert('RGBA'); W, H = lo.size
    la = np.asarray(lo).astype(float)
    best = None
    if name in FORCE: best = (0, FORCE[name], srcs[FORCE[name]])
    for p, im in ([] if best else srcs.items()):
        if abs(np.log((im.width / im.height) / (W / H))) > .35: continue
        t = np.asarray(im.resize((W, H), Image.BOX)).astype(float)
        e = (np.abs(t[..., :3] - la[..., :3]) * (la[..., 3:] > 0)).mean()
        if best is None or e < best[0]: best = (e, p, im)
    if not best: print(name, '没配上'); continue
    best[2].resize((W * HD, H * HD), Image.LANCZOS).save(f'assets/building/hd/{name}.png')
    print(name, os.path.basename(best[1]), round(best[0], 1))
