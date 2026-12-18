# 装备道具图：art_drafts/gear/gear2_<编号>.png（GPT 画的，绿底）→ assets/gear/<编号>.png（透明底、128px 方图，界面里显示 64px）
# 用法：python -I scripts/gear-icons.py   （在 Mass 仓库根目录跑；只处理画好了的，已有的重做）
import os, sys
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, 'art_drafts', 'gear')
OUT = os.path.join(ROOT, 'assets', 'gear')
SIZE = 128

def key_green(im):
    im = im.convert('RGBA')
    px = im.load()
    for y in range(im.height):
        for x in range(im.width):
            r, g, b, a = px[x, y]
            if g > 150 and g > r * 1.5 and g > b * 1.5:          # 绿底
                px[x, y] = (0, 0, 0, 0)
            elif g > r + 25 and g > b + 25:                      # 边上沾了绿：去绿
                px[x, y] = (r, max(r, b), b, a)
    return im

def main():
    os.makedirs(OUT, exist_ok=True)
    done = 0
    for name in sorted(os.listdir(SRC)):
        if not (name.startswith('gear2_') and name.endswith('.png')):
            continue
        gid = name[len('gear2_'):-4].replace('_', '-')
        gid = {'release-mass': 'release'}.get(gid, gid)   # 12-18 发一版 Mass → 发一个版本
        im = key_green(Image.open(os.path.join(SRC, name)))
        box = im.getbbox()
        if not box:
            continue
        im = im.crop(box)
        side = max(im.size)
        sq = Image.new('RGBA', (side, side), (0, 0, 0, 0))
        sq.paste(im, ((side - im.width) // 2, (side - im.height) // 2), im)
        sq.resize((SIZE, SIZE), Image.LANCZOS).save(os.path.join(OUT, gid + '.png'), optimize=True)
        done += 1
    print(f'{done} 件 → {OUT}')

if __name__ == '__main__':
    main()
