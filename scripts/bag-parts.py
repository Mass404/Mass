# 装备背包界面零件：art_drafts/bag/part_*.png（GPT 画的，绿底或品红底）→ assets/bag/<名字>.png（透明底，裁到边，按用途缩到固定宽）
# 界面里用 CSS border-image 九宫格拉伸（面板、格子、按钮），或者整张放（横幅、地板）。
# 用法：python -I scripts/bag-parts.py   （在 Mass 仓库根目录跑）
import os
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, 'art_drafts', 'bag')
OUT = os.path.join(ROOT, 'assets', 'bag')
WIDTH = {   # 输出宽（像素）；界面显示大约是这个的一半，高分屏也清楚
    'frame': 256, 'panel_cream': 256, 'panel_wood': 256,
    'slot': 128, 'slot_on': 128, 'slot_sel': 128,
    'badge': 192, 'badge_on': 192, 'tab': 160, 'tab_off': 160,
    'ribbon': 384, 'floor': 256,
}

def key(im):
    """只抠底色：看左上角是绿底还是品红底，只去那一种（绿按钮放在品红底上画的，不能把按钮本身抠掉）"""
    im = im.convert('RGBA')
    px = im.load()
    r0, g0, b0, _ = px[2, 2]
    magenta = r0 > 150 and b0 > 150 and g0 < 110
    for y in range(im.height):
        for x in range(im.width):
            r, g, b, a = px[x, y]
            if magenta:
                if r > 150 and b > 150 and g < 110:
                    px[x, y] = (0, 0, 0, 0)
            elif g > 150 and g > r * 1.5 and g > b * 1.5 and r < 140:
                px[x, y] = (0, 0, 0, 0)
    return im

def main():
    os.makedirs(OUT, exist_ok=True)
    for name, w in WIDTH.items():
        f = os.path.join(SRC, f'part_{name}.png')
        if not os.path.exists(f):
            print('缺', name); continue
        im = key(Image.open(f))
        im = im.crop(im.getbbox())
        h = round(im.height * w / im.width)
        im.resize((w, h), Image.LANCZOS).save(os.path.join(OUT, name.replace('_', '-') + '.png'), optimize=True)
        print(name, w, h)

if __name__ == '__main__':
    main()
