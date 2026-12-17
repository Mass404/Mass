"""把 GPT 画的地面和城市天际线切成游戏用的 HD 图（assets/building/hd，HD=4：图上 4 像素 = 游戏里 1 像素）。
- soil.png        地下土层，横竖无缝，游戏里 160 见方
- soil_top.png    地表下面那条：草皮、草根、表土，渐变进土里；横向无缝，游戏里 160 宽
- city_a..d.png   背后的城市：抠掉 #00FF00 天空，只留楼；游戏里 150 高
来源 art_drafts/ground、art_drafts/city（工作台待办 e27bcb5b、3b02d8d1）。
python scripts/groundart.py
"""
from PIL import Image
import numpy as np

HD = 4
OUT = 'assets/building/hd/'


def soil():
    im = Image.open('art_drafts/ground/soil.png').convert('RGB')
    im.resize((160 * HD, 160 * HD), Image.LANCZOS).save(OUT + 'soil.png')
    top = Image.open('art_drafts/ground/soil_top.png').convert('RGB')
    w, h = top.size
    # 铺砖下沿以下（草皮开始）到土色变平为止
    band = top.crop((0, int(h * .47), w, int(h * .68)))
    k = 160 * HD / w
    band.resize((160 * HD, round(band.height * k)), Image.LANCZOS).save(OUT + 'soil_top.png')


def city(name):
    im = Image.open(f'art_drafts/city/{name}.png').convert('RGBA')
    a = np.array(im).astype(int)
    r, g, b = a[..., 0], a[..., 1], a[..., 2]
    green = (g > 150) & (g - r > 80) & (g - b > 80)          # 天空的纯绿
    edge = (g > 120) & (g - np.maximum(r, b) > 40) & ~green   # 抗锯齿边：去绿
    a[..., 3][green] = 0
    a[..., 1][edge] = np.maximum(a[..., 0][edge], a[..., 2][edge])
    out = Image.fromarray(a.clip(0, 255).astype('uint8'))
    bbox = out.getchannel('A').getbbox()
    out = out.crop((0, bbox[1], out.width, out.height))
    H = 150 * HD
    out.resize((round(out.width * H / out.height), H), Image.LANCZOS).save(OUT + name + '.png')


soil()
for n in 'abcd':
    city('city_' + n)
print('ok')


def roof():
    """整条楼顶：抠掉绿天，从最高的东西裁到楼板顶（下面的砖墙和窗不要），游戏里铺满整栋楼宽"""
    im = Image.open('art_drafts/roof/roof_wide.png').convert('RGBA')
    a = np.array(im).astype(int)
    r, g, b = a[..., 0], a[..., 1], a[..., 2]
    green = (g > 150) & (g - r > 80) & (g - b > 80)
    edge = (g > 120) & (g - np.maximum(r, b) > 40) & ~green
    a[..., 3][green] = 0
    a[..., 1][edge] = np.maximum(a[..., 0][edge], a[..., 2][edge])
    out = Image.fromarray(a.clip(0, 255).astype('uint8'))
    top = out.getchannel('A').getbbox()[1]
    slab = round(out.height * 455 / 600)          # 楼板下沿（再往下是砖墙和窗）
    out = out.crop((0, top, out.width, slab))
    out.save(OUT + 'roof_wide.png')


roof()


def cubicle():
    """工作间隔间：一格 70×52（游戏像素），整张缩到 280×208"""
    im = Image.open('art_drafts/office/cubicle.png').convert('RGB')
    im.resize((70 * HD, 52 * HD), Image.LANCZOS).save(OUT + 'cubicle.png')


cubicle()
