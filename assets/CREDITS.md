# 第三方素材

## team/a/avatar-1.svg … avatar-6.svg

- 来源：[DiceBear · Notionists](https://www.dicebear.com/styles/notionists/)，用官方 API 一次性生成：`https://api.dicebear.com/9.x/notionists/svg?seed=<seed>`
- seed：avatar-1 `kelp`、avatar-2 `iris`、avatar-3 `juniper`、avatar-4 `reed`、avatar-5 `larch`、avatar-6 `maple`
- 原设计作者：Zoish（https://heyzoish.gumroad.com/l/notionists）；生成器：DiceBear（Florian Körner）
- 许可证：图形 [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/)（DiceBear 生成器代码是 MIT，本仓库未包含其代码）。原文：`@dicebear/notionists@9.4.3` 包内 [LICENSE](https://unpkg.com/@dicebear/notionists@9.4.3/LICENSE)
- 署名文字（CC0 不强制）：Remix of “Notionists” by Zoish, licensed under CC0 1.0. Generated with DiceBear.
- 选项：avatar-1、avatar-2 只用 seed；avatar-3…6 为了让六件身子不重样，加了官方 API 选项 `&body=<变体>&bodyIconProbability=0`，变体依次为 avatar-3 `variant15`、avatar-4 `variant23`、avatar-5 `variant02`、avatar-6 `variant20`
- 改动：只改了文件名，API 返回的内容未改（SVG 内自带 metadata 署名）

## team/b/char_0.png … char_5.png

- 来源：[pixel-agents v1.3.0](https://github.com/pablodelucca/pixel-agents/tree/v1.3.0/webview-ui/public/assets/characters)（commit 8d42255），基于 [MetroCity - Free Top Down Character Pack](https://jik-a-4.itch.io/metrocity-free-topdown-character-pack)
- 作者：JIK-A-4（原始像素人物）；Pablo De Lucca（整理、加打字/阅读帧的 pixel-agents 版本）
- 许可证：原始包 CC0 1.0（itch 页 “Asset license: Creative Commons Zero v1.0 Universal”）；pixel-agents 版本 [MIT](https://github.com/pablodelucca/pixel-agents/blob/v1.3.0/LICENSE)
- 署名文字：Characters from pixel-agents, Copyright (c) 2026 Pablo De Lucca, MIT License; based on MetroCity by JIK-A-4 (CC0 1.0).
- 改动：未改

## team/b/ 家具

16 个文件，全部由 [PR #117（commit add749a，2026-03-13）](https://github.com/pixel-agents-hq/pixel-agents/pull/117) 加入上游，即作者用自有素材替换付费的 Donarg Office Interior Tileset 的那次提交；PR 说明称这批家具为 “original furniture pieces”。与 v1.3.0（commit 8d42255）逐字节一致。

作者均为 Pablo De Lucca 及 pixel-agents 贡献者（上游未逐文件署名），许可证均为 [MIT](https://github.com/pablodelucca/pixel-agents/blob/v1.3.0/LICENSE)，改动均为：未改（从子目录平铺到同一目录）。

| 文件 | 来源 |
|---|---|
| BOOKSHELF.png | [furniture/BOOKSHELF/BOOKSHELF.png](https://github.com/pablodelucca/pixel-agents/blob/v1.3.0/webview-ui/public/assets/furniture/BOOKSHELF/BOOKSHELF.png) |
| CLOCK.png | [furniture/CLOCK/CLOCK.png](https://github.com/pablodelucca/pixel-agents/blob/v1.3.0/webview-ui/public/assets/furniture/CLOCK/CLOCK.png) |
| COFFEE.png | [furniture/COFFEE/COFFEE.png](https://github.com/pablodelucca/pixel-agents/blob/v1.3.0/webview-ui/public/assets/furniture/COFFEE/COFFEE.png) |
| CUSHIONED_CHAIR_BACK.png | [furniture/CUSHIONED_CHAIR/CUSHIONED_CHAIR_BACK.png](https://github.com/pablodelucca/pixel-agents/blob/v1.3.0/webview-ui/public/assets/furniture/CUSHIONED_CHAIR/CUSHIONED_CHAIR_BACK.png) |
| CUSHIONED_CHAIR_FRONT.png | [furniture/CUSHIONED_CHAIR/CUSHIONED_CHAIR_FRONT.png](https://github.com/pablodelucca/pixel-agents/blob/v1.3.0/webview-ui/public/assets/furniture/CUSHIONED_CHAIR/CUSHIONED_CHAIR_FRONT.png) |
| DESK_FRONT.png | [furniture/DESK/DESK_FRONT.png](https://github.com/pablodelucca/pixel-agents/blob/v1.3.0/webview-ui/public/assets/furniture/DESK/DESK_FRONT.png) |
| DOUBLE_BOOKSHELF.png | [furniture/DOUBLE_BOOKSHELF/DOUBLE_BOOKSHELF.png](https://github.com/pablodelucca/pixel-agents/blob/v1.3.0/webview-ui/public/assets/furniture/DOUBLE_BOOKSHELF/DOUBLE_BOOKSHELF.png) |
| LARGE_PLANT.png | [furniture/LARGE_PLANT/LARGE_PLANT.png](https://github.com/pablodelucca/pixel-agents/blob/v1.3.0/webview-ui/public/assets/furniture/LARGE_PLANT/LARGE_PLANT.png) |
| PC_FRONT_OFF.png | [furniture/PC/PC_FRONT_OFF.png](https://github.com/pablodelucca/pixel-agents/blob/v1.3.0/webview-ui/public/assets/furniture/PC/PC_FRONT_OFF.png) |
| PC_FRONT_ON_1.png | [furniture/PC/PC_FRONT_ON_1.png](https://github.com/pablodelucca/pixel-agents/blob/v1.3.0/webview-ui/public/assets/furniture/PC/PC_FRONT_ON_1.png) |
| PC_FRONT_ON_2.png | [furniture/PC/PC_FRONT_ON_2.png](https://github.com/pablodelucca/pixel-agents/blob/v1.3.0/webview-ui/public/assets/furniture/PC/PC_FRONT_ON_2.png) |
| PC_FRONT_ON_3.png | [furniture/PC/PC_FRONT_ON_3.png](https://github.com/pablodelucca/pixel-agents/blob/v1.3.0/webview-ui/public/assets/furniture/PC/PC_FRONT_ON_3.png) |
| PLANT.png | [furniture/PLANT/PLANT.png](https://github.com/pablodelucca/pixel-agents/blob/v1.3.0/webview-ui/public/assets/furniture/PLANT/PLANT.png) |
| SMALL_PAINTING.png | [furniture/SMALL_PAINTING/SMALL_PAINTING.png](https://github.com/pablodelucca/pixel-agents/blob/v1.3.0/webview-ui/public/assets/furniture/SMALL_PAINTING/SMALL_PAINTING.png) |
| SOFA_FRONT.png | [furniture/SOFA/SOFA_FRONT.png](https://github.com/pablodelucca/pixel-agents/blob/v1.3.0/webview-ui/public/assets/furniture/SOFA/SOFA_FRONT.png) |
| WHITEBOARD.png | [furniture/WHITEBOARD/WHITEBOARD.png](https://github.com/pablodelucca/pixel-agents/blob/v1.3.0/webview-ui/public/assets/furniture/WHITEBOARD/WHITEBOARD.png) |

- 署名文字：Office assets from pixel-agents, Copyright (c) 2026 Pablo De Lucca, MIT License.

## team/b/floor_1.png

- 来源：Mass 原创（脚本生成的 16×16 灰阶方砖），未使用任何第三方图像
- 作者：Mass
- 许可证：[CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/)
- 改动：替换了原先取自 pixel-agents 的同名文件（那份是从上游一张未入库、被列为 “Privately licensed” 的 `floors.png` 拆出来的，来源无法确认，不再分发）

## team/b/props/ 桌上小物

12 个文件：books.png、cactus.png、camera.png、can.png、clapper.png、duck.png、folder.png、ink.png、lamp.png、magnifier.png、mug.png、notepad.png

- 来源：Mass 原创（逐像素手写点阵），未裁切或临摹任何第三方素材
- 作者：Mass
- 许可证：Mass 原创，GPL-3.0
- 改动：不适用

## MIT 许可证全文（适用于上面标 MIT 的 pixel-agents 文件）

```
MIT License

Copyright (c) 2026 Pablo De Lucca

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## building/ 大楼房间底图

lobby.png、archive.png、shop.png、server.png、vault.png、roof.png、meet.png、site.png、locked.png、desk.png、car.png、shaft.png、pavement.png、lamp.png、bench.png、tree.png

- 来源：Mass 原创。按 Mass 的美术标准让图像模型（Codex 出图）画，再由脚本去背景、按格子中心取色缩到游戏像素，颜色换成 team/b 人物和家具调色板里最近的颜色；没有使用第三方图像
- 作者：Mass
- 许可证：Mass 原创，GPL-3.0

## ui/ 界面套件、team/b/face_*.png 像素头像

- ui/*.png：Mass 原创。出图模型（Codex）按 Mass 美术标准画的定调图 uikit_wide，脚本切开、按格子中心取色缩回游戏像素、颜色映射到 team/b 的调色板。许可证 GPL-3.0。
- team/b/face_*.png：从同目录 char_*.png 正面站立那一帧裁出的头像（scripts/faces.py），许可证随 char_*.png。

## fonts/fusion-pixel-12px.woff2

- Fusion Pixel Font 12px proportional（简体中文），作者 TakWolf，https://github.com/TakWolf/fusion-pixel-font ，版本 2026.11.10。
- 许可证 SIL Open Font License 1.1，全文见 fonts/OFL-fusion-pixel.txt。

## team/c/、building/hd/ 高清人物和底图

- team/c/char_*.png、face_*.png：Mass 原创人物（六人定妆），出图模型（Codex）按 Mass 美术标准画，scripts/cast.py 裁出、直接高质量缩小。许可证 GPL-3.0。
- building/hd/*.png：building/ 底图的高清版（游戏尺寸 × 4），scripts/hdart.py 从同一批原稿直接高质量缩小。许可证 GPL-3.0。

## 天气数据

- 大楼背景的天气来自 Open-Meteo（https://open-meteo.com），数据许可 CC BY 4.0；所在地按公网 IP 由 ipwho.is 估算。设置 → 功能 → 真实天气 可以关掉，关掉后不联网。
- building/hd/pillar*.png、ledge.png：外墙砖柱和楼板檐，scripts/shellart.py 从原稿直接缩小。许可证 GPL-3.0。
- icon/mass_icon.png（应用图标「楼顶招牌」）、build/icon.*：Mass 原创，出图模型按 Mass 美术标准画，scripts/icon.py 导出各尺寸。许可证 GPL-3.0。

## team/planet/0.png … 11.png

- 自己做的，不是第三方素材：`scripts/planets.py` 用程序算出来的地形、云带和光照，重跑一遍就是这十二张。
