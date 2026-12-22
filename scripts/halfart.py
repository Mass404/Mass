# 半间底图：出图原稿去掉洋红底、缩成游戏尺寸 ×4（696×208），低清版 174×52 一起出。
# 用法：python scripts/halfart.py editorial_half publishing_half ...（原稿在 art_drafts/rooms/<名>.png）
import sys, numpy as np
from PIL import Image, ImageFilter
W, H, HD = 174, 52, 4
for name in sys.argv[1:]:
    a = np.asarray(Image.open(f'art_drafts/rooms/{name}.png').convert('RGB')).astype(int)
    r, g, b = a[..., 0], a[..., 1], a[..., 2]
    m = ~(((r > 200) & (g < 80) & (b > 200)) | ((r > 140) & (b > 140) & (g < r - 60) & (g < b - 60)))
    m = np.maximum.accumulate(m, 1) & np.maximum.accumulate(m[:, ::-1], 1)[:, ::-1]   # 只抠房间外面的底，屋里的紫色东西不动
    ys, xs = np.nonzero(m)
    a = a[ys.min():ys.max() + 1, xs.min():xs.max() + 1]; m = m[ys.min():ys.max() + 1, xs.min():xs.max() + 1]
    im = Image.fromarray(np.where(m[..., None], a, 59).astype(np.uint8))
    im.putalpha(Image.fromarray((m * 255).astype(np.uint8)).filter(ImageFilter.MinFilter(3)))
    print(name, '原稿内容', im.size, '宽高比', round(im.width / im.height, 2), '（半间 3.35）')
    im.resize((W * HD, H * HD), Image.LANCZOS).save(f'assets/building/hd/{name}.png')
    im.resize((W, H), Image.LANCZOS).save(f'assets/building/{name}.png')
