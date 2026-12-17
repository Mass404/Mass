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


def unmix(path):
    """软抠绿：半透明的雾、雨丝也能抠干净（按绿色多出来多少算透明度，再把绿底从颜色里减掉）"""
    a = np.array(Image.open(path).convert('RGB')).astype(float)
    r, g, b = a[..., 0], a[..., 1], a[..., 2]
    alpha = np.clip(1 - (g - np.maximum(r, b)) / 255, 0, 1)
    alpha[(g > 200) & (r < 60) & (b < 60)] = 0
    out = np.zeros(a.shape[:2] + (4,))
    safe = np.maximum(alpha, 1e-3)
    out[..., 0] = r / safe
    out[..., 1] = (g - (1 - alpha) * 255) / safe
    out[..., 2] = b / safe
    out[..., :3] = np.clip(out[..., :3], 0, 255)
    out[..., 3] = alpha * 255
    return Image.fromarray(out.astype('uint8'), 'RGBA')


def pieces(im, names):
    """一张图里分开摆的几件：按透明度找连在一起的块，从上到下、从左到右排好，按 names 存"""
    K = 8   # 缩 8 倍找块，够快，也把挨得近的碎点并进同一件
    m = np.array(im.getchannel('A').resize((im.width // K, im.height // K), Image.BOX)) > 20
    seen = np.zeros_like(m)
    boxes = []
    H, Wd = m.shape
    for y0 in range(H):
        for x0 in range(Wd):
            if not m[y0, x0] or seen[y0, x0]:
                continue
            st, ys, xs = [(y0, x0)], [], []
            seen[y0, x0] = True
            while st:
                y, x = st.pop(); ys.append(y); xs.append(x)
                for dy in (-1, 0, 1):
                    for dx in (-1, 0, 1):
                        yy, xx = y + dy, x + dx
                        if 0 <= yy < H and 0 <= xx < Wd and m[yy, xx] and not seen[yy, xx]:
                            seen[yy, xx] = True; st.append((yy, xx))
            if len(ys) > 20:
                boxes.append((min(ys) * K, min(xs) * K, (max(ys) + 1) * K, (max(xs) + 1) * K))
    boxes.sort(key=lambda b: (round(b[0] / 150), b[1]))
    assert len(boxes) == len(names), (len(boxes), names)
    for (t, l, bt, r), nm in zip(boxes, names):
        c = im.crop((max(0, l - 4), max(0, t - 4), min(im.width, r + 4), min(im.height, bt + 4)))
        c.crop(c.getchannel('A').point(lambda v: 255 if v > 8 else 0).getbbox()).save(OUT + nm + '.png')


def weather():
    W = 'art_drafts/weather/'
    pieces(unmix(W + 'clouds_fair.png'), [f'cloud_fair_{i}' for i in range(6)])
    pieces(unmix(W + 'clouds_rain.png'), [f'cloud_rain_{i}' for i in range(6)])
    pieces(unmix(W + 'sun_moon.png'), ['sun', 'sun_set', 'moon', 'moon_crescent'])
    pieces(unmix(W + 'lightning.png'), [f'bolt_{i}' for i in range(3)])
    unmix(W + 'rain_sheet.png').save(OUT + 'rain_sheet.png')
    unmix(W + 'snow_sheet.png').save(OUT + 'snow_sheet.png')
    fog = unmix(W + 'fog_band.png')
    fog.crop((0, fog.getchannel('A').getbbox()[1], fog.width, fog.height)).save(OUT + 'fog_band.png')


weather()
