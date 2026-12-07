# 字体图集规格（font-atlas-spec）

> 对象：把任意 TTF/OTF 渲成「数字图集」（`ImageArray`，type 3）的核心规格。
> 依据分三级：**A** = 真实样本逐字节/逐像素实测；**B** = 多点一致但未逐字节确认；
> **C** = 未在 O62 样本上验证。**本文件不写推测为事实**，拿不准的地方显式标级别。

---

## 0. 一句话

表盘上的字是**位图**，不是字体渲染：时间/日期是一个 `ImageArray`（数字图集），
每帧一张同尺寸位图。所以「自定义字体」= 把用户给的 TTF 栅格化成**一组同尺寸、同基线**的
透明位图，按帧序装进 `ImageArray`，再被 `DataItemImageNumber` 引用。

规格的**唯一来源是 profile**（`profiles/devices.json`），几何全部由字体度量推导；
代码里没有机型分辨率或字号字面量。

---

## 1. 图集规格（每帧尺寸 / 基线 / 边距 / 字符集）

### 1.1 真实样本的体裁（阶段 1 实测，`vendor/VelaWatchFaceEditor/examples/Simple/resources/`）

| 资源 | 帧数 | 帧尺寸 | ink（不透明包围盒）占比 | 说明 |
| --- | ---: | --- | --- | --- |
| `num_l/num_l_*.png` | 10（0..9） | **76×100** | 高 94~98 / 100，宽 39~71 / 76 | 时间大数字 |
| `num_m/num_m_*.png` | 10 | **38×50** | 高 46~47 / 50 | 日期中数字 |
| `num_s/num_s_*.png` | 10 | **20×26** | 高 25 / 26 | 小数字 |
| `symbol_l/symbol_l_colon.png` | 1 | **16×100** | 高 52 / 100 | 冒号是**单图**，不是图集帧 |
| `symbol_s/symbol_s_{dot,minus,percent}.png` | 各 1 | 20×26（percent 28×26） | — | 符号也是单图 |

结论（**A**：逐像素实测）：

1. **同一个图集内所有帧尺寸必须相同**（格式硬约束，`ImageArray` 只有一个 w/h；参考实现
   `encodeImageArrayResource` 也对不一致尺寸直接报错）。
2. 帧高 = 设计师的**行盒**（ascent + descent 的视觉裁剪），三档比例实测为
   `100 : 50 : 26 ≈ 2 : 1 : 0.52`；帧宽约为帧高的 `0.76 / 0.76 / 0.77`（等宽数字）。
3. 数字的 ink 几乎填满帧高（94~98%），**基线在 y≈96/100，下方留 3~5px** 给圆形数字的
   overshoot（`0/3/5/6/8` 比 `1/2/4/7/9` 低 2px）。这说明样本素材是**按字形紧裁的美术件**，
   不是某个字体在某字号下的原生行盒。
4. 冒号单独做单图（16×100）而**不占图集帧位**，因此图集帧位不浪费在符号上。

### 1.2 图集规格（**两端共用**；由 profile + 字体度量推导，不是照抄样本像素）

样本是美术件，套不进任意 TTF；所以**两端都改用字体原生行盒**做帧，保证换字体的视觉一致性。

**这条公式是「规格」，不是某个实现的内部细节**：Python（`vfc/atlas.py`）和安卓（`Paint` + `Canvas.drawText`）
都必须按它推导帧尺寸与基线。一端用行盒、另一端用逐帧紧裁，同一字体同一 `size` 就会得到不同的帧尺寸 ——
图集的“全帧同尺寸”约束各自都满足，但基线观感会分叉。

```
s          = size / unitsPerEm                  # size 来自 profile.font.<role>.size（em 像素）
ascent_px  = ceil(ascent  * s)                  # hhea.ascender（正）
descent_px = ceil(-descent * s)                 # hhea.descender（负 → 取正）
frame_h    = pad_top + ascent_px + descent_px + pad_bottom
baseline_y = pad_top + ascent_px                # 帧内基线 y（从帧顶算，整数）
adv_ref    = max(advance(gid(ch)) for ch in frames) * s + spacing
frame_w    = pad_left + ceil(adv_ref) + pad_right
每帧水平偏移：center=True → dx = (frame_w - advance*s)/2 + lsb*s
              否则        → dx = pad_left + lsb*s
每帧竖直：py = baseline_y - y_font*s            （y 轴翻转由栅格化器负责）
```

两端量对应（Android `Paint`；`size` 在安卓侧已缩放为像素）：

| 公式量 | Python（`vfc/ttf.py`） | Android |
| --- | --- | --- |
| `unitsPerEm` / `size` | `head.unitsPerEm` / `profile.font.<role>.size` | `Paint.textSize`（已是像素） |
| `ascent` / `descent` | `hhea.ascender` / `hhea.descender`（字体单位） | `Paint.fontMetrics.ascent` / `.descent`（`ascent` 为负值） |
| `advance(gid)` | `hmtx` advance width | `Paint.measureText(ch)` |
| `lsb` | `hmtx` left side bearing | `Paint.getTextBounds().left` |

`Paint.fontMetrics` 与 `hhea` **不保证逐单位等同**（前者是 Android 的排版行盒，可能大于 `hhea`），
所以两端帧尺寸可以差 1~2px。**这是允许的**：Python 图集只用于 CLI / CI / 回归，安卓侧才是产品渲染器。
只要两端都用这条行盒公式（而不是一端紧裁），观感就一致；**不需要、也不应该要求两端逐像素相同。**

另外，安卓侧天然支持 Python 侧明确报错的复合字形与 CFF（OTF），因此**字体能力的上限由安卓侧决定**。

**第三处实现：Web 编辑器（dev.11，`app-web/app/core/fontAtlas.ts`）**。手机端没有 Python、也不该把 TTF 打进包，
所以用浏览器自带的字体引擎：`FontFace` 加载 + Canvas `fillText` 栅格化。和规格的对应关系：

| 公式量 | Web 侧取法 |
| --- | --- |
| `ascent` / `descent` | `TextMetrics.fontBoundingBoxAscent` / `.fontBoundingBoxDescent`（已是像素；缺失时退 `actualBoundingBox*`） |
| `advance` | `TextMetrics.width` |
| `frame_w` | `pad_left + ceil(max(advance) + spacing) + pad_right` |
| `frame_h` / `baseline_y` | 同公式，`ceil(ascent) + ceil(descent)` |

与上面两端**已知的一处差异（B/C 级，未在真机逐像素比对）**：Python/安卓都按 `dx = (frame_w - advance)/2 + lsb`
放置字形，Web 侧改用 `textAlign="center"`，即**只按 advance 居中、不叠 lsb**。
原因：`actualBoundingBoxLeft` 的符号约定容易写反，叠错会把宽字形推出帧外被裁；而数字图集里各帧
advance 相同（等宽数字），两种做法的差别在 lsb 量级（Roboto 下 `<` 6px/72px）。帧尺寸与基线仍严格按公式，
所以**换字体不会改变观感口径**，只是每帧内字形的横向微移可能和 CLI 产物差几个像素。
若之后要逐像素对齐 CLI，再改成 `textAlign="left"` + `dx` 即可，不需要动帧几何。

- **基线对齐（A 级格式约束）**：`ImageArray` 没有基线字段，设备把每帧按同尺寸盒子画在
  记录锚点上；所以基线一致性只能靠「所有帧共用同一个 frame_h + baseline_y」来保证。
  两端都要对同一图集**只算一次** frame_w/frame_h/baseline_y，**绝不做逐帧紧裁**。
- **透明边距**：`pad_top/pad_bottom/pad_left/pad_right` 来自 profile（缺省 0）。
  0 边距不会裁切：字形在 `ascent..descent` 行盒内本来就有余量（Roboto 数字只占 0.72em）。
- **字符间距**：`spacing`（像素）加在统一帧宽上；帧内 `center` 让不同宽度的字形（如 `1` 与 `0`）
  都落在同一列中心，避免等宽数字出现抖动。
- **字符集**：`profile.font.<role>.frames`，**顺序即帧序**（见 §2）。

### 1.3 O62 三档实测值（`profiles/devices.json`）

| role | size（em 像素） | 帧数 | 帧内字符集 | RobotoStatic 推导帧 | 基线 |
| --- | ---: | ---: | --- | --- | ---: |
| `large_time` | 72 | 12 | `0-9 - .` | **41×85** | 67 |
| `small_time` | 36 | 12 | `0-9 - .` | **21×43** | 34 |
| `label` | 24 | 66 | `0-9 A-Z a-z : . / %` | **22×29** | 23 |

实测输出（`vfc font` 汇总行，`RobotoStatic-Regular.ttf`、`--device O62`）：

```
role=large_time font_size=72 frame=41x85 baseline=67 frames=12
role=small_time font_size=36 frame=21x43 baseline=34 frames=12
role=label      font_size=24 frame=22x29 baseline=23 frames=66
```

帧宽 = 字符集里**最宽字符**的 advance（不是数字宽）：`large_time` 最宽是 `9`（1151 units→40.5px），
`label` 最宽是 `W`（1817 units→21.3px），所以 label 帧比数字帧宽。

- size 的来源：O62 画布 464，参考样本三档行盒 100/50/26，按 `size≈行盒*0.86` 反推得 72/36/24
  （**B**：这是设计标定，不是设备固件参数；真机肉眼确认后才升 A）。
- 帧尺寸**没有**写进 profile —— 它由字体度量推导（同样 size 下不同字体帧高不同，这是正确的）。

---

## 2. 未定项 1：数字图集帧序（**结论 A 级，可升 A**）

### 2.1 结论

```
帧 0..9   = 数字 '0'..'9'
帧 10     = 负号 '-'        （11 帧图集止于此）
帧 11     = 小数点 '.'      （只有需要小数时才有第 12 帧）
```

### 2.2 证据（`docs/format/font-atlas-evidence.md` 的原始表，5 个包 / 35 个图集 / 90 条 ImageNumber）

1. **帧数与小数位严格配对**（A 级）：

   | (图集帧数, `decimalDigits>0`) | 记录数 |
   | --- | ---: |
   | (10, 否) | 55 |
   | (11, 否) | 30 |
   | (12, 是) | 5 |

   → **12 帧图集只出现在「需要小数」的记录里（5/5），11 帧图集从不用在小数记录（0/30）**。
   多出来的那一帧就是小数点，否则整数记录没必要多画一帧。

2. **第 11 帧（idx 10）不是小数点**（A 级）：35 个样本的 ink **宽高比中位数 2.50**
   （范围 1.33~3.75），且垂直位置落在**数字带中位**（相对位置 0.47~0.65）。
   小数点必须是「近方块 + 贴基线」，这两个特征都不满足 → 它是**负号**（横条）。

3. **第 12 帧（idx 11）才是小数点**（A 级）：5 个 12 帧图集里 idx11 的 ink
   宽高比 0.80~1.25、相对位置 0.81~0.91（贴基线），与 idx10 的横条形态形成对照。

4. 与第三方规范一致：参考实现文档 §5.4 写「第 11 张负号、第 12 张小数点」，本轮实测**支持**
   该说法（注意它用 1-based 序号）。

### 2.3 对旧文档的更正

`docs/format/format-notes.md` §3.6 曾记「sample1 的 11 帧图集第 11 帧（idx 10）是 5×3 基线小块，
更像小数点」——实测该帧是 **5×2、相对位置 0.50（中位）、宽高比 2.5**，是负号。
§3.6 已同步更正；`vfc.semantic.digit_frame_roles()` 的角色名也已改为
`minus` / `decimal`（含 A 级注释）。

---

## 3. 未定项 2：`ImageNumber` 对齐位与图集基线怎么配合

### 3.1 字段（A 级布局 / B 级含义）

`DataItemImageNumber` 20B：

| 偏移 | 字段 | 取值 | 级别 |
| --- | --- | --- | --- |
| +0x02 高 4 位 | `decimalDigits` 小数位 | 0..15 | A 布局 |
| +0x02 低 4 位 | `totalDigits` 总位数 | 0..15 | A 布局 |
| +0x03 bit0-1 | `align` | 0=right / 1=left / 2=center | A布局 / B含义 |
| +0x03 bit2 | `leadingZero` 高位补零 | 0/1 | A布局 / B含义 |
| +0x03 bit3 | `trailingZero` 低位补零 | 0/1 | A布局 / B含义 |
| +0x08 | `ref` → `ImageArray` | key | A |
| +0x0C | `decimalOffsetX` 小数点额外位移 | u8 | A布局 / C含义 |
| +0x0D | `space` 字间距 | u8 | A布局 / C含义 |

### 3.2 配合关系（本工具的取值约定）

- **`align` 只决定整个数字串在图集锚点上的水平位置**（right/left/center），
  **不影响**帧内基线，也不影响帧宽。所以：图集只要保证「所有帧同尺寸 + 同基线」，三种
  align 都能用同一套图。
- **`leadingZero / trailingZero` 只决定补零行为**，与图集内容无关；补出来的 `0` 用的还是
  帧 0。实测 `trailingZero=1` 只出现在带小数位的记录（ext-03/ext-04），与「12 帧含小数点」自洽。
- **`decimalOffsetX / space`** 是设备在拼接数字串时逐字/逐点的像素微调（C 级含义，
  样本里恒 0）。本工具**不改这两个字段**，帧宽里也不预留它们。

### 3.3 结论

**帧尺寸/基线必须在图集里定死，`align` 等位只在拼串时生效。** 因此：
- 图集不能用逐帧紧裁（否则基线会随字形漂移，`align` 再怎么调也对不齐）；
- 图集不能给「小数点帧」特殊宽度（冒号/小数点若要窄，应像样本那样做成**单图**，而不是图集帧）。

---

## 4. 压缩 / 未压缩（写图集必须遵守，来源 `samples/O62/README.md` §3.1）

| 形态 | 块头 | 块体 |
| --- | --- | --- |
| **压缩**（默认） | `[0]=sign`、`[1]=count`、`[2]≠0`（样本是 4）、`[3]=0` | `12B头 + count×u32 段长 + count段(各8B magic/meta + RLEv20)`；`body_len=Σ段长`，**不含**长度表 |
| **未压缩** | `[0]=sign`、`[1]=count`、`[2]=0` | `12B头 + 逐帧 raw 直接拼接`（无长度表、无 8B 头、无 RLE）；`body_len = count × expected_raw_len(w,h,sign)` |

`sign=0x10`（indexed8）时每帧 raw = `1024B BGRA 调色板 + w*h 索引面`，
即 `expected_raw_len = 1024 + w*h`，**每帧自带调色板**（帧间调色板可以不同）。

两种形态都已被 `vfc.image.decode_list` 覆盖（实测解回像素与原件全等，见 §8 验收原文）。

---

## 5. 未定项 3：字体授权（硬策略）

**风险**：用户给的 TTF 若是商业字体，字形被打进表盘包并分发 = 版权风险。
字形轮廓属于字体软件的一部分，栅格化不改变授权关系。

**策略**（已实现在 CLI `--license` / `--license-source`，写进 `atlas.json`）：

| 情况 | 行为 |
| --- | --- |
| `--license OFL-1.1` / `Apache-2.0` / `own` | 接受，写入 `atlas.json.font.license`（spdx + source 文本） |
| 其他 SPDX（如 `proprietary`、`Adobe`、`CC-BY-NC`） | **拒绝**，stderr 说明版权风险，exit 2 |
| 未声明 | **不阻断**（否则命令不可用），stderr 打印风险警告，`atlas.json` 记 `declared: false` |

`atlas.json` 必记：字体文件绝对路径、`name` 表的 family、`unitsPerEm`、**字体文件 sha256**、
license.spdx / license.source / declared。这样每个产出图集都能溯源到具体字体文件与授权。

---

## 6. 多机型预留（本任务一并做到）

### 6.1 `profiles/devices.json` 新增字段

```json
"types_standard": ["layout","image","imageArray","sprite","file","translation","dataItem","slot","widget"],
"font_defaults": {
  "roles": {
    "large_time": {"ratio": 0.1552, "fallback_size": 72, "frames": ["0","1",…,"-","."]},
    "small_time": {"ratio": 0.0776, "fallback_size": 36, "frames": [...]},
    "label":      {"ratio": 0.0517, "fallback_size": 24, "frames": [...]}
  }
},
"devices": {
  "O62": {
    "types": [... 9 类 ...],
    "font": {
      "large_time": {"size": 72, "frames": [...]},
      "small_time": {"size": 36, "frames": [...]},
      "label":      {"size": 24, "frames": [...]}
    }
  },
  "n67": {"types": [], "_todo": [... "font 字段未填：等真实样本后按 font_defaults 校准"]}
}
```

- `ratio` 由 O62 464 短边的 72/36/24 反推（0.1552/0.0776/0.0517），**不是任意填数**；
- 其他机型没填 `font` 时：`size = ratio × 短边`；分辨率也未知（`size=[0,0]`，planned 机型）
  时退回 `fallback_size`，**保证不抛异常、不产生非法字号**；
- `frames` 缺失时按 `font_defaults` 的同一份字符集；
- 数字角色帧序硬约束：前 10 帧必须是 `0..9`，缺了会被自动补齐（见 `Profile.font_role`）。

### 6.2 `vfc/profile.py` 接口（全部不抛异常）

```python
profile.load(path=None) -> dict[id, Profile]
profile.find(devices, ident) -> Profile | None      # id / 别名 / 大小写
Profile.font_role(role) -> dict                     # ★ 唯一读取入口
Profile.font_roles -> tuple                         # 本机型显式声明了哪些角色
Profile.supports(kind) -> bool                      # 记录类型是否在 types 里
Profile.face_block_len() -> int | None              # 来自 layout.face_block
Profile.short_side -> int                           # min(w,h)，0 表示未知
profile.face_block_len(ident=None, path=None) -> int # writer 用，取不到退回格式常量
```

`font_role(role)` 返回：

```
{role, ok, size, frames[], pad_top, pad_bottom, pad_left, pad_right,
 center, spacing, source}      # source ∈ profile | ratio | fallback | unknown
```

调用方靠 `source` 区分「机型真实数据」和「推导/兜底」，**不会把兜底值当事实展示给用户**。

### 6.3 参数化生效证明（两条命令）

```bash
python3 -m vfc font <字体> --device O62 --role large_time -o /tmp/a/   # size=72 frame=41x85
python3 -m vfc font <字体> --device O62 --role small_time -o /tmp/b/   # size=36 frame=21x43
```

两条命令的 **字号（72 vs 36）与帧尺寸（41×85 vs 21×43）都不同**，且这两个值都不在代码里，
全部来自 `profiles/devices.json` → `vfc/profile.py` → 字体度量推导。

### 6.4 writer 的面块长度改读 profile（顺手项）

`vfc/writer.py` 不再用 `FACE_BLOCK_LEN` 常量做默认值，改为
`PackageModel.default_face_block_len(device)` → `profile.layout.face_block`；
读不到 profile 才退回 `vfc/container.py` 的**格式级**常量（160）。这样以后支持 176B 变体
只需改 `devices.json`。`PackageModel.from_package(pkg, device=None)` 新增可选 `device` 参数，
默认行为不变（仍用包自身探测值，逐字节回环 3/3 不受影响）。

---

## 7. 产出格式（`vfc font` 落盘）

```
<outdir>/
  0000_0.png …        每帧 RGBA PNG（同尺寸、透明背景，人眼可查）
  atlas.json          规格清单 + 字体授权 + 可直接粘进 project.json 的片段
  atlas.bin           完整 ImageArray 块字节（压缩或未压缩，取决于 --compress）
```

`atlas.json`（schema `vfc.font-atlas/1`）关键字段：

```json
{
  "device": "O62", "role": "large_time", "size": 72,
  "frame_w": 41, "frame_h": 85, "baseline": 67,
  "chars": ["0", "1", "…", "-", "."],
  "sign": "index256", "compress": "rle",
  "frames": [{"index": 0, "char": "0", "png": "0000_0.png"}],
  "font": {"path": "…", "family": "Roboto", "units_per_em": 2048,
           "sha256": "…", "license": {"spdx": "Apache-2.0", "source": "…", "declared": true}},
  "project_snippet": {"arrays": [{"key": "0x0300000X", "srcs": ["0000_0.png", "…"],
                                  "sign": "index256"}]}
}
```

把它接进表盘：`project.json` v2 的 `arrays[]`（整组替换某图集）或
`add.image_arrays[]`（新增图集），`srcs` 直接抄 `atlas.json.frames[].png`，
`key` 改成目标包里真实图集的 key（type 3 → `0x03xxxxxx`）。

---

## 8. 验收口径

```bash
python3 tests/font.py                                   # 本任务新增，必须全绿
python3 -m vfc font /system/fonts/RobotoStatic-Regular.ttf --device O62 --role large_time -o /tmp/a/
python3 -m vfc font /system/fonts/RobotoStatic-Regular.ttf --device O62 --role small_time -o /tmp/b/
python3 tests/golden.py                                 # 仍 7/7
python3 tests/semantic.py                               # 仍 850/850
python3 -m vfc rebuild samples/O62/sample1.bin -o /tmp/r.bin   # 仍逐字节一致
```

`tests/font.py` 覆盖：TTF 解析稳定性（点数/包围盒）、栅格化字节确定性、
图集往返（ImageArray → 解回 → 帧数/尺寸/调色板一致）、边界（空字符集 / 4px / >100px /
缺字豆腐块）、明确失败（复合字形、CFF/OTTO）、多机型 fallback/ratio、装包端到端。

### 8.1 本轮实测结果（RobotoStatic-Regular.ttf，Apache-2.0）

| 项 | 结果 |
| --- | --- |
| `python3 tests/font.py` | **125/125 通过**（10 组用例：解析 / 栅格化 / 图集往返 / 参数化 / 边界 / 明确失败 / 多机型 / 装包 / 不许退化 / CLI 冒烟） |
| `--role large_time` | `font_size=72 frame=41x85 baseline=67 frames=12`，块 12163 B（RLE） |
| `--role small_time` | `font_size=36 frame=21x43 baseline=34 frames=12`，块 6661 B（RLE） |
| `--role label`（Roboto） | 默认**硬失败**（`':'` 是复合字形）；`--skip-unsupported` 时 66 帧 22×29 |
| 未压缩输出 | `--compress none` → 块头 `[2]=0`、`body_len=12×(1024+41×85)=54108`，`decode_list` 解回与 RLE 版逐字节相同 |
| 装包端到端 | `third/ext-01.bin` 副本 169351 B → 产物 **156502 B**（图集 `0x03000000` 换成 12 帧 41×85）；`verify` bad=0；库级与 CLI 级 `rebuild` **逐字节幂等** |
| 回归 | `golden.py` 7/7、`semantic.py` 850/850、`roundtrip.py` 4/7（=既有基线，3 个第三方变体不改）、`sample1` rebuild 逐字节一致 |

**为什么装包用 `ext-01` 而不是任务书建议的 `ext-04`**：`ext-04/resource.bin`（protocol 1.9.1）
在 `vfc.builder.check_references` 上有 **18 条既存引用错误**（Widget 子项 ref 被解成
`type=0x65` 之类无效值，属 1.9.1 固件包的 Widget 字段差异，**与本任务无关**），
`apply_project` 会把它们并入 errors 从而拒绝出包。`ext-03` 同类问题更严重（41 条）。
`ext-01` 是第三方包且 0 条引用错误、`rebuild` 逐字节一致，因此用它做装包验证；
该限制已写进 `tests/font.py` 的注释与 §9。

---

## 9. 已知不做 / 已知限制

| 项 | 状态 | 原因 |
| --- | --- | --- |
| 复合字形（composite） | **明确不支持**，抛 `TtfError` | 需要组分字形递归 + 变换矩阵，本轮范围外 |
| CFF 轮廓（OTF/OTTO） | **明确不支持**，抛 `TtfError` | OTF 只是一部分用户字体；CFF 是另一套轮廓引擎 |
| 变体字（`fvar`/`gvar`） | 只读**默认实例**的 base 轮廓，不应用轴变形 | 数字图集不需要轴 |
| Subpixel / LCD 抗锯齿 | 不做 | 手表上是单色位图叠底 |
| 矢量抗锯齿优化 | 不做 | Python 侧是验证工具，Android 侧用 `Typeface`+`Canvas` |
| 每帧独立紧裁 | 不做 | 会破坏基线（见 §3.3） |
| `ImageValues` 阈值图集 | 不在本任务 | 只做数字图集，阈值图集另开任务 |
| 1.9.1 包（ext-03/04）的 Widget 子项 ref | **既存缺陷，不在本任务** | `check_references` 报 41/18 条无效 ref → `build` 会拒绝；与本任务无关，另行排期 |

可信度：§1.1（A 实测）、§2（A 实测反证）、§3.1（A 布局 / B 含义）、
§1.2 的 `size≈行盒*0.86` 标定（**B**，未经真机）、`decimalOffsetX`/`space` 含义（C）。
