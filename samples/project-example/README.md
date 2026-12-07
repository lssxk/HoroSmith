# 示例工程：几何背景 + 指示块（O62）

这是 `project.json` 工程模型的**可直接跑的最小示例**，用 `samples/O62/sample1.bin`
作为模板，替换 2 张单图后导出新的表盘包。

## 目录内容

| 文件 | 说明 |
| --- | --- |
| `project.json` | 工程文件（schema 见 [`docs/archive/project-schema-kotlin.md`](../../docs/archive/project-schema-kotlin.md)） |
| `bg.png` | 464×464 主背景（替换 key `0x02000001`） |
| `badge.png` | 10×18 小指示图（替换 key `0x02000002`） |
| `README.md` | 本文件 |

**目录里不放 `.bin`**：模板与产物都是二进制，按 `.gitignore` 约定不入库（下面自备）。

## 素材来源（重要）

`bg.png` / `badge.png` **是本仓库自己用程序生成的几何图形**，不是任何第三方表盘素材：

- 背景：48 段竖直渐变（深海军蓝 → 青绿）+ 每 58 px 一条网格线 + 金色外环 +
  青色内环 + 深色中心圆盘 + 12/3/6/9 四个白色刻度 + 两条色带占位。
- 小图：18 行渐变 + 左侧高光条 + 底部两行强调色。

生成脚本只在开发时用过（未入库）；两张图都只有几十种颜色（背景 53 色、小图 20 色），
索引 256 走精确调色板，量化无损。**没有**从 `samples/**/*.bin` 或 `probe/watchface*/`
里解出任何图像；也没有使用厂商或作者的素材。素材版权随本仓库 GPL-3.0-or-later。

## 换的是哪两个 key

`sample1.bin` 里实测存在的**单图**记录（key = `type << 24 | index`）：

| key | 模板里的尺寸 | sign | 本工程换成 |
| --- | --- | --- | --- |
| `0x02000001` | 464×464 | `0x10`（索引 256） | `bg.png` |
| `0x02000002` | 10×18 | `0x10`（索引 256） | `badge.png` |

`project.json` 里的 key 写成字符串 `"0x02000001"`（JSON 没有十六进制数字字面量）；
`vfc/project.py` 也接受十进制整数 `33554433`，两者语义相同，都是 **u32 整数值本身**，
不要写成小端字节翻转后的值。PNG 尺寸必须与模板记录一致。

M1 只支持替换**单图（type=2）**；图集（type=3）、element / widget / widgetAdd
一律沿用模板（语义属 M5，见 `docs/archive/project-schema-kotlin.md`）。

## 怎么跑

前提：模板 `samples/O62/sample1.bin` 要**自己放**（仓库不入库 `.bin`，见
[`../O62/README.md`](../O62/README.md)）。当前目录里 `project.json` 的 `template`
写的是相对路径 `../../samples/O62/sample1.bin`。

```bash
# 1) 校验工程（结构 + 机型 / canvas + 素材文件 + 模板 key / 尺寸交叉校验）
python3 -c "from vfc import project; p = project.Project.load('samples/project-example/project.json'); print(p.validate()); print(p.check_template())"
# 期望: [] 和 []

# 2) 打包（模板替换式）
python3 -m vfc build samples/project-example/project.json -o /tmp/example.bin

# 3) 结构自检
python3 -m vfc verify /tmp/example.bin
```

期望的 `build` 输出（当前模板 `sample1.bin`、164,954 字节产物）：

```
  替换 0x02000001 464x464 sign=0x10 块 19594B MAE=0.00（不透明像素 215296/215296）
  替换 0x02000002 10x18 sign=0x10 块 207B MAE=0.00（不透明像素 180/180）
OK  /tmp/example.bin  164954 字节，替换 2 张图（模板 sample1.bin）
```

stderr 里的 `[提示] 机型 O62 状态为 partial…` 与 `PNG 读器` 提示不阻断构建：
前者是机型支持度（M1 验收后再转 `ready`），后者在 `vfc/png.py` 落地后自动消失。

`MAE=0.00` 是因为两张素材颜色数都 ≤255，走精确调色板；换成照片类素材后
MAE 会变大，验收上界是 12（0..255 每通道均值）。

## 想改示例

- 换素材：保持尺寸与目标记录一致，改 `src` 即可（png 路径相对 `project.json`）。
- 加图：在 `images[]` 里加一条，key 必须是模板里真实存在的**单图** key。
- 删减：M1 没有「删除记录」，只能不替换（沿用模板内容）。
- 机型：`target` 换机型前先确认 `profiles/devices.json` 里 `size` 已知且样本齐全。
