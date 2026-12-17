"""外墙：从原稿 art_drafts/parts 切出砖柱（可竖着接）、柱头柱脚、楼板檐（可横着接），直接高质量缩小成 hd 图（游戏尺寸 × 4）"""
from PIL import Image
import numpy as np
HD, WALL = 4, 10
def cut(src, box):
    im = Image.open(src).convert('RGB').crop(box); a = np.asarray(im).astype(int)
    mag = (a[..., 0] > 200) & (a[..., 2] > 200) & (a[..., 1] < 80)
    out = Image.fromarray(a.astype(np.uint8)).convert('RGBA'); out.putalpha(Image.fromarray(((~mag) * 255).astype(np.uint8)))
    return out
def save(im, w, name):
    h = round(im.height * w / im.width); im.resize((w * HD, h * HD), Image.LANCZOS).save(f'assets/building/hd/{name}.png'); return h
p = 'art_drafts/parts/shell_part0.png'
print('pillar', save(cut(p, (4, 72, 141, 296)), WALL, 'pillar'))
print('pillar_top', save(cut(p, (4, 7, 141, 72)), WALL, 'pillar_top'))
print('pillar_bot', save(cut(p, (4, 296, 141, 349)), WALL, 'pillar_bot'))
l = cut('art_drafts/parts/shell_part2.png', (5, 4, 668, 84))
print('ledge', save(l, round(l.width * 6 / l.height), 'ledge'))
