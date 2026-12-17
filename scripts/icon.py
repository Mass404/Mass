"""Mass 图标：出图模型画的「楼顶 MASS 招牌」（assets/icon/mass_icon.png，原稿 art_drafts/icon/icon_b.png）
→ 去掉圆角方块外面的黑边（从四角往里灌），直接高质量缩小成 build/icon.png（512）和 build/icon.ico（16–256）。
32 以下只取招牌那一块，不然字太小认不出。用法：python scripts/icon.py [原稿]"""
import sys, shutil
from collections import deque
from PIL import Image
import numpy as np
src = sys.argv[1] if len(sys.argv) > 1 else 'assets/icon/mass_icon.png'
if src != 'assets/icon/mass_icon.png': shutil.copy(src, 'assets/icon/mass_icon.png')
a = np.asarray(Image.open(src).convert('RGB')).astype(int)
H, W = a.shape[:2]
dark = a.max(2) < 24
out = np.zeros((H, W), bool); q = deque()
for p in [(0, 0), (0, W - 1), (H - 1, 0), (H - 1, W - 1)]:
    if dark[p]: out[p] = True; q.append(p)
while q:
    y, x = q.popleft()
    for dy, dx in ((1, 0), (-1, 0), (0, 1), (0, -1)):
        ny, nx = y + dy, x + dx
        if 0 <= ny < H and 0 <= nx < W and dark[ny, nx] and not out[ny, nx]: out[ny, nx] = True; q.append((ny, nx))
ys, xs = np.nonzero(~out)
y0, y1, x0, x1 = ys.min(), ys.max() + 1, xs.min(), xs.max() + 1
side = max(y1 - y0, x1 - x0); cy, cx = (y0 + y1) // 2, (x0 + x1) // 2
alpha = Image.fromarray(((~out) * 255).astype(np.uint8))
im = Image.fromarray(a.astype(np.uint8)).convert('RGBA'); im.putalpha(alpha)
tile = im.crop((cx - side // 2, cy - side // 2, cx + side // 2, cy + side // 2))
# 小尺寸：招牌那一块（图中间偏上），自己切成圆角方块
def small_crop():
    s = tile.width; box = (int(s * .14), int(s * .16), int(s * .86), 0)
    c = tile.crop((box[0], box[1], box[2], box[1] + (box[2] - box[0]))).convert('RGBA')
    m = Image.new('L', c.size, 0)
    from PIL import ImageDraw
    ImageDraw.Draw(m).rounded_rectangle((0, 0, c.width - 1, c.height - 1), radius=c.width // 6, fill=255)
    c.putalpha(m); return c
sm = small_crop()
sizes = [16, 20, 24, 32, 40, 48, 64, 96, 128, 256]
imgs = [(sm if s <= 32 else tile).resize((s, s), Image.LANCZOS) for s in sizes]
tile.resize((512, 512), Image.LANCZOS).save('build/icon.png')
imgs[-1].save('build/icon.ico', sizes=[(s, s) for s in sizes], append_images=imgs[:-1])
# 预览
prev = Image.new('RGBA', (600, 300), (244, 236, 216, 255)); x = 10
for s, i in zip(sizes, imgs): prev.alpha_composite(i, (x, 10)); x += s + 8
prev.alpha_composite(tile.resize((200, 200), Image.LANCZOS), (10, 90))
prev.save(sys.argv[2] if len(sys.argv) > 2 else 'build/icon_preview.png')
print('ok', tile.size)
