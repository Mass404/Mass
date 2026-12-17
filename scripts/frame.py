"""房间窗口的木框（九宫格，切 12 像素）。
旧的 panel_wood.png 四角的铜片比切片宽，九宫格一拉伸，铜片被切成两截挂在边上（右上、右下错位）。
这张是按切片画的：铜角整块落在 12×12 的角格里，边上一行一行都是均匀的，怎么拉都不会错位；
最里面一圈深色线 + 一圈暗影，把木框和里面的米色纸面分开。
python scripts/frame.py → assets/ui/frame_wood.png
"""
from PIL import Image

S, N = 12, 32            # 切片宽、整张边长
OUT = '#2a1418'          # 最外一圈描边
HI, LO = '#e8913f', '#5e361f'   # 左上受光、右下背光
WOOD, GRAIN = '#8f5d35', '#7a4c2c'
INK = '#2e1a14'          # 里圈深线
SHADE = '#c9b48e'        # 纸面上贴着木框的一圈暗影
PAPER = '#fff8e8'
BRASS, BRASS_HI, BRASS_LO = '#f2c14e', '#fff0a8', '#b9772a'

from PIL import ImageColor
im = Image.new('RGBA', (N, N), PAPER)
_px = im.load()


class _P:
    def __setitem__(self, k, c): _px[k] = ImageColor.getrgb(c) + (255,)


px = _P()


def ring(d, col, sides='tlbr'):
    for i in range(d, N - d):
        if 't' in sides: px[i, d] = col
        if 'b' in sides: px[i, N - 1 - d] = col
        if 'l' in sides: px[d, i] = col
        if 'r' in sides: px[N - 1 - d, i] = col


ring(0, OUT)
for d in range(1, 9): ring(d, WOOD)
ring(1, HI, 'tl'); ring(1, LO, 'br')
ring(5, GRAIN)
ring(8, LO, 'tl'); ring(8, HI, 'br')     # 木框里沿反过来，看着是往里凹的
ring(9, INK); ring(10, INK)
ring(11, SHADE, 'tl')

# 四个铜角：5×5 的 L 形小铜片 + 铆钉，整块在角格里
for cx, cy, fx, fy in [(2, 2, 1, 1), (N - 3, 2, -1, 1), (2, N - 3, 1, -1), (N - 3, N - 3, -1, -1)]:
    for k in range(5):
        for t in range(2):
            px[cx + fx * k, cy + fy * t] = BRASS
            px[cx + fx * t, cy + fy * k] = BRASS
    px[cx, cy] = BRASS_HI
    px[cx + fx * 4, cy + fy * 1] = BRASS_LO
    px[cx + fx * 1, cy + fy * 4] = BRASS_LO
    px[cx + fx * 1, cy + fy * 1] = BRASS_LO   # 铆钉

im.save('assets/ui/frame_wood.png')
print('assets/ui/frame_wood.png', im.size)
