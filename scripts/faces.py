# 从人物动作表（assets/team/b/char_N.png，16×32 一格）裁出正面头像 face_N.png，给角色卡、对话框用
# 用法：python scripts/faces.py
from PIL import Image
for n in range(6):
    s = Image.open(f'assets/team/b/char_{n}.png').convert('RGBA')
    s.crop((16, 0, 32, 20)).save(f'assets/team/b/face_{n}.png')
print('ok')
