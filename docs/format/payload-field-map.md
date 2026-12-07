# 载荷字段表：属性名 → 偏移 / 宽度 / 缩放 / 长度公式（S2 地基）

> **性质：事实表（不改产品代码）**。目的：把 `DataItem` 六类 + `Slot` + `Widget` 的每个字段
> 钉在「官方属性名 ↔ 载荷偏移 ↔ 宽度 ↔ 缩放/编码 ↔ 长度公式」上，并**逐条对位现有样本**。
> 依赖：[`format-notes.md`](format-notes.md) §4.1/§4.2/§4.5、[`reference-inventory.md`](../compliance/reference-inventory.md) §3.5/§3.6。
> 落地代码：**旧 Kotlin `core-format` 模块已本地归档、不入库**（公开仓库内没有该模块目录，不要按其路径找代码）；
> 现行产品实现为 TS（`app-web/app/core/`），本表作为与实现无关的事实表继续有效。
> 回归锁：旧 Kotlin 栈的 `PayloadFieldMapTest`（≥20 条真实记录逐字段断言 + 读→写幂等）随归档移出仓库，等价断言现由 `app-web/` 的测试承担。

---

## 0. 事实来源与口径

| 来源 | 用途 | 引用方式 |
| --- | --- | --- |
| `vendor/VelaWatchFaceEditor/src/app/core/compiler/resources.ts` | **属性 → 偏移 → 缩放 → 长度** 的唯一事实来源（函数 `commonData` / `encodeImageNumber` / `encodeImageValues` / `encodePointer` / `encodeProgress` / `encodeText` / `encodeSlot` / `encodeWidget` / `flexBits`） | 只取常量与偏移，**不搬代码** |
| `vendor/VelaWatchFaceEditor/src/app/core/compiler/mappings.ts` | `ALIGN_CODES` / `TEXT_ALIGN_CODES` / `RENDER_RULE_CODES` / `JUMP_APP_CODES` | 同上 |
| `vendor/VelaWatchFaceEditor/src/app/device-definition/devices/O62.json` | **属性名以它的 allow-list 为准**（`manifest.attributes.include`） | 只取名字 |
| `samples/O62/{sample1,2,3}.bin`、`third/ext-01…05.bin`、`third/ext-04/resource.bin` | 逐条对位（8 个包） | 实测 |

**上游性质声明**：`vendor/VelaWatchFaceEditor` 为 **GPL-3.0**，其文档自述「AI 辅助逆向反推，非小米官方」。
因此本表里凡是**只有上游依据**的字段一律标 **C**；只有我方样本逐字节对上的才升 **A/B**。

**级别**：A = 样本逐字节对位；B = 多点一致（≥3 条记录同构）但未逐字节确认；C = 仅资料。

**通用约定**

- 偏移一律相对**载荷首字节**（`+0x00`），数值小端；`i16`/`i32` 有符号，`u16`/`u32` 无符号。
- **引用 ref = u32 `{index u24, type u8}`**（物理 4B，`index` 在前），**没有 face 位** → 只能同面解析。
- **数据源 = 物理 2 字节**（码表写 `0811` 就是物理 `08 11`；按 u16-LE 读会得到 `0x1108`）。
- 角度/旋转落盘 **×10**（0.1° 单位），进度值落盘 **×256**。
- 坐标一律 `i16` 或 `u16`，画布外不校验（O62 = 464×464）。

---

## 1. DataItem 公共头（type 7）

| 官方属性名 | 偏移 | 宽度 | 缩放/编码 | 级别 | 证据 |
| --- | --- | ---: | --- | --- | --- |
| `source` | `+0x00` | 2B | **原样两字节**（`encodeDataSource`，非 u16-LE） | **A** | 174 条 type7 全部符合；如 `08 11` = `timeHour` |
| （`+0x02` 无官方名） | `+0x02` | 1B | ImageNumber 用：高 4 位小数位 / 低 4 位总位数；其余子类 **原样保留** | A（布局）/ C（其余子类语义） | 90 条 ImageNumber |
| （子类型标签） | `+0x03` | 1B | 高 4 位 = 子类型；低 4 位 = 对齐/补零等（见各子类） | A | 全部 type7 |
| `renderRule` | `+0x04` | 1B | `alwaysShow=0 / hideWhenUnitMismatch=2 / hideWhenOutRange=4`（`RENDER_RULE_CODES`） | **B**（布局 A / 语义 B） | 174 条 | 
| `supportRecolor` | `+0x05` | 1B | 0/1 | B | 174 条 |
| `parameter` | `+0x06` | 2B | u16，参考实现默认 1000；**Vela 实测 0/16/33/1000 都有** | **B** | 见 §9 冲突 1 |
| `rotation` | `+0x0E` | 2B | i16，**×10**（0.1°） | A（布局）/ B（含义） | ImageNumber 专用；其它子类该位置被自己的字段覆盖 |

> 注意：`commonData` 只被 **ImageNumber / ImageValues / Pointer / Arc / Line** 调用；
> **Text 不调用**（所以 Text 的 `+0x00..+0x05` 实测全 0，`parameter` 由 Text 自己写）。

### 子类型标签（`+0x03` 高 4 位）

| 标签 | 子类 | O62 属性组 | 样本条数 |
| --- | --- | --- | ---: |
| `0x00` | Text | `DataItemText` + `DataItemText/Content` | 28（ext-03 7 + ext-05 14 + 跨面重复） |
| `0x10` | ImageNumber | `DataItemImageNumber` | 90 |
| `0x20` | ImageValues | `DataItemImageValues` | 44 |
| `0x30` | Pointer | `DataItemPointer` | 19 |
| `0x40` | ArcProgress | `DataItemArcProgressBar` | 14 |
| `0x50` | LineProgress | `DataItemLineProgressBar` | 6 |

---

## 2. Text（`0x00`）— 长度 = **48 + fmt_len + 2·n**

| 官方属性名 | 偏移 | 宽度 | 缩放/编码 | 级别 | 证据 |
| --- | --- | ---: | --- | --- | --- |
| （无 `source`；数据源在 `/Content` 子节点） | `+0x00` | 8B | 全 0（`+0x00..+0x05` 实测恒 0） | **A** | 21 条 Text 全部为 0 |
| — | `+0x06` | 2B | u16 `parameter`，**实测恒 0**（不是 1000） | A（实测）/ 语义 C | 21/21 = 0 |
| `color` | `+0x08` | 3B | **B G R**（`encodeColor` 返回 `[B,G,R]`） | A（布局）/ **B（通道序）** | 21 条；例 ext-05 #5 = `BF E0 F5` |
| `opacity` | `+0x0B` | 1B | `floor(opacity×64/100)`，0 表示「未设置」 | A（布局）/ B（含义） | 21/21 = 0 |
| `fontSize` | `+0x0C` | 1B | u8 像素 | A（布局）/ B（含义） | 实测 20 / 24 / 36 |
| `fontId` | `+0x0D` | 2B | **bit0..5**（`FONT_IDS`：`misanslatin=0,misansw=1,misanstc=2,misans=3,notosans=5`） | A（布局）/ B（码表） | 实测 `0x0203`→fontId=3、`0x0143`→3 |
| `fontWeight` | `+0x0D` | ↑同一 u16 | **bit6..9**（`bold=0,medium=5,normal=6`…） | 同上 | 实测 weight=0 / 5 |
| `letterSpace` | `+0x0D` | ↑同一 u16 | **bit10..15** | 同上 | 实测 0 |
| （保留） | `+0x0F` | 1B | 原样 | A | 全 0 |
| `align` | `+0x10` | 1B | **bit0..2**：`TEXT_ALIGN_CODES` left=0 / center=1 / right=2 | A（布局）/ B（含义） | 实测 0 |
| `longMode` | `+0x10` | ↑同一字节 | **bit3..5**：wrap=0 / dots=1 / scroll=2 / clip=4 | C（含义） | 实测 1 |
| `style`（arc 判断） | `+0x10` | ↑同一字节 | **bit6 = 1 表示 arc 形态**；bit7 原样保留 | A（布局） | ext-03 #45 `0x48` |
| （保留） | `+0x11` | 3B | 原样 | A | 全 0 |
| `radius`（arc） | `+0x14` | 1B | u8 | C | ext-03 #45 = 204 |
| `verticalAlign`（arc） | `+0x15` | 1B | top=0 / center=4 / bottom=8 | C | 实测 0 |
| （arc 保留） | `+0x16` | 2B | 原样 | A | 0 |
| `startAngle`（arc） | `+0x18` | 2B | i16 **×10** | C | 338.0° |
| `span`（arc） | `+0x1A` | 2B | i16 **×10** | C | 45.0° |
| `lineSpace`（非 arc） | `+0x14` | **4B 位域** | `lineSpace` = bit0..7 | C | 实测 0 |
| `w`（非 arc） | `+0x14` | ↑同一 u32 | bit8..17（10 bit） | A（布局）/ B | 实测 1023（=「占满」哨兵） |
| `h`（非 arc） | `+0x14` | ↑同一 u32 | bit18..27（10 bit） | 同上 | 实测 1023 |
| `rotation`（非 arc） | `+0x18` | 2B | i16 **×10** | A（布局）/ B | 实测 0 |
| （保留） | `+0x1C` | 16B | 原样（`+0x1C..+0x2B`） | A | 全 0 |
| — | `+0x2C` | 1B | **u8 格式串字节数** | **A** | ext-05 #5 = 5（`%d℃`） |
| — | `+0x2D` | 1B | **u8 数据源个数** | **A** | ext-05 #6 = 2 |
| — | `+0x2E` | 2B | 两个 0（形状校验用） | **A** | 21/21 |
| `string` | `+0x30` | `fmt_len` B | **UTF-8 格式串**（`%d` / `%02d` / `%s` / `%d%%` / `%d℃`） | **A** | 21 条 |
| `DataItemText/Content@source` | `+0x30+fmt` | 2B/个 | **原样两字节**（`n = +0x2D`） | **A** | `1012 1812` 等 |

> **与 `vfc` 的差异**：`vfc/semantic.py` 把 `+0x2C` 当 u16 读 → 得到 258/260 并**全数拒绝**。
> 实测（21 条 + 参考实现 `writeUint32(44, len | count<<8)`）是 u8/u8 + 2 个 0 → **u8 口径正确**。

---

## 3. ImageNumber（`0x10`）— 长度恒 **20B**

| 官方属性名 | 偏移 | 宽度 | 缩放/编码 | 级别 | 证据 |
| --- | --- | ---: | --- | --- | --- |
| `decimalDigits` | `+0x02` | 1B | **bit4..7** | A（布局）/ B（含义） | 90 条 |
| `totalDigits` | `+0x02` | ↑同一字节 | **bit0..3** | 同上 | 90 条 |
| （子类型标签） | `+0x03` | 1B | `0x10` \| `ALIGN_CODES`（right=0/left=1/center=2，**只占 bit0..1**） | A | 90 条（实测 0x10/0x11/0x12/0x15/0x16） |
| `leadingZero` | `+0x03` | ↑同一字节 | bit2（`0x04`） | A（布局）/ B | 90 条 |
| `trailingZero` | `+0x03` | ↑同一字节 | bit3（`0x08`） | A（布局）/ B | 90 条 |
| `ref` | `+0x08` | 4B | ref → **ImageArray(3)** | **A** | 90 条全指图集 |
| `decimalOffsetX` | `+0x0C` | 1B | u8 像素 | A（布局）/ B | — |
| `space` | `+0x0D` | 1B | u8 像素 | A（布局）/ B | — |
| `rotation` | `+0x0E` | 2B | i16 **×10** | A（布局）/ B | 实测 0 |
| `unitIcon` | `+0x10` | 4B | 可选 ref → **Image(2)**；无则 4B 0 | A（布局）/ C（含义） | 1 条（sample3 `%` 图标） |

**长度公式**：`20`（定长）。

---

## 4. ImageValues（`0x20`）— 长度 = **16 + 4·n**

| 官方属性名 | 偏移 | 宽度 | 缩放/编码 | 级别 | 证据 |
| --- | --- | ---: | --- | --- | --- |
| （子类型标签） | `+0x03` | 1B | `0x20` | A | 44 条 |
| `ref` | `+0x08` | 4B | ref → ImageArray(3) | A | 44 条 |
| （值表标志） | `+0x0C` | 2B | u16：有值表 `0x0200`；无值表 0；另有未知 `0x0400`（原样保留） | A（布局）/ C（`0x0400` 含义） | 44 条 |
| `Param@value` | `+0x10` | 4B/项 | `i16 value`（**区间起始阈值**）+ `u16 保留（实测全 0）` | A（布局）/ B（阈值语义） | 5 条显式值表且与帧数 1:1 |

**长度公式**：`16 + 4·n`（`n` = 值表项数 = 子节点数）。

---

## 5. Pointer（`0x30`）— 长度恒 **32B**

| 官方属性名 | 偏移 | 宽度 | 缩放/编码 | 级别 | 证据 |
| --- | --- | ---: | --- | --- | --- |
| （子类型标签） | `+0x03` | 1B | `0x30` | A | 19 条全部 `b3=0x30` |
| `ref` | `+0x08` | 4B | ref → **Image(2)**（指针图） | **A** | 19 条（如 ext-05 #0 → Image#1） |
| `valueStart` | `+0x0C` | 4B | i32 **×256**；若用 `valueStartSource` 则写 2B 数据源 + 第 3 字节 =1 | A（fixed 分支）/ **C（source 分支）** | 19 条实测全 0（无 source 分支样本） |
| `valueRange` | `+0x10` | 4B | i32 **×256**（= 满量程）；`valueRangeSource` 同上的替换分支 | **A（fixed）** | 19 条；例 `0x0811`(时)→6144/256=**24**、`0x1011`(分)→15360/256=**60** |
| `pivotX` | `+0x14` | 2B | i16，画布坐标 | **A** | ext-05 `(232,232)` = 464 圆心 |
| `pivotY` | `+0x16` | 2B | i16 | **A** | 同上 |
| `angleStart` | `+0x18` | 2B | i16 **×10** | **A** | 实测 0 / 360 / −90 |
| `angleRange` | `+0x1A` | 2B | i16 **×10**，**可为负**（负 = 反向） | **A** | 实测 −360 / 360 / 720 / 180 |
| （保留） | `+0x1C` | 4B | 原样（实测全 0） | A | 30/32B 口径：**总长严格 32B** |

**长度公式**：`32`（定长）。⚠ 不继承 `vfc` 的 36B 写回缺陷。

---

## 6. ArcProgress（`0x40`）— 长度 = **40**，有指示器时 **52**

| 官方属性名 | 偏移 | 宽度 | 缩放/编码 | 级别 | 证据 |
| --- | --- | ---: | --- | --- | --- |
| （子类型标签） | `+0x03` | 1B | `0x40` | A | 14 条 |
| `ref` | `+0x08` | 4B | ref → Image(2) | A | 14 条 |
| `bg` | `+0x0C` | 4B | ref → Image(2)（可选，无则 0） | A（布局）/ C（含义） | 14 条 |
| `endingStyle` + 指示器位 | `+0x10` | 4B | u32：**bit0** round=1；**bit1** 有 `indicatorImage`=1 | A（布局）/ B | 实测 `0x3`（round+indicator）、`0x0`、`0xe` |
| `valueStart` | `+0x14` | 4B | i32 **×256** | A（fixed）/ C（source 分支） | 实测 0 / 12832 |
| `valueRange` | `+0x18` | 4B | i32 **×256** | A（fixed） | 实测 25600（=100） |
| `pivotX` | `+0x1C` | 2B | i16 | A（布局）/ C | (−70,−93,202,232…) |
| `pivotY` | `+0x1E` | 2B | i16 | 同上 | |
| `angleStart` | `+0x20` | 2B | i16 **×10** | A（布局）/ C | 115.0 / 211.0 / 295.0 |
| `angleRange` | `+0x22` | 2B | i16 **×10** | A（布局）/ C | 40 / 30 / 39 / 360 |
| `barRadius` | `+0x24` | 2B | u16 | A（布局）/ C | 212 / 220 / 32 / 148 |
| `barWidth` | `+0x26` | 2B | u16 | A（布局）/ C | 12 / 64 / 168 |
| `indicatorImage` | `+0x28` | 4B | 仅 52B 形态：ref → Image(2) | C | 7 条 52B |
| `indicatorRadius` | `+0x2C` | 2B | 仅 52B 形态：i16 | C | 同上 |
| （未知尾） | `+0x2E` | 6B | 原样（52B 形态 `+0x2E..+0x33`） | C | 52B 7 条 |

---

## 7. LineProgress（`0x50`）— 长度 = **40**，有指示器时 **52**

| 官方属性名 | 偏移 | 宽度 | 缩放/编码 | 级别 | 证据 |
| --- | --- | ---: | --- | --- | --- |
| （子类型标签） | `+0x03` | 1B | `0x50` | A | 6 条 |
| `ref` | `+0x08` | 4B | ref → Image(2) | A | 6 条 |
| `bg` | `+0x0C` | 4B | ref → Image(2) | A（布局）/ C | |
| `endingStyle` + 指示器位 | `+0x10` | 4B | 同 Arc（bit0/bit1） | A（布局）/ B | |
| `valueStart` | `+0x14` | 4B | i32 **×256** | A（fixed） | 实测 0 |
| `valueRange` | `+0x18` | 4B | i32 **×256** | A（fixed） | 实测 100×256 |
| `startX` | `+0x1C` | 2B | i16 | A（布局）/ C | |
| `startY` | `+0x1E` | 2B | i16 | 同上 | |
| `endX` | `+0x20` | 2B | i16 | 同上 | |
| `endY` | `+0x22` | 2B | i16 | 同上 | |
| （保留） | `+0x24` | 2B | 原样（参考实现不写此槽 → 实测 0） | A | 6 条 |
| `barWidth` | `+0x26` | 2B | u16 | A（布局）/ B | 实测非 0 |
| `indicatorImage` | `+0x28` | 4B | 仅 52B：ref → Image(2) | C | |
| `offsetX` | `+0x2C` | 2B | 仅 52B：i16 | C | |
| `offsetY` | `+0x2E` | 2B | 仅 52B：i16 | C | |
| （未知尾） | `+0x30` | 4B | 原样（52B 形态） | C | |

---

## 8. Slot（type 8 记录）— 长度 = **4 + 4·items**（可移动时再 + 4·positions）

| 官方属性名 | 偏移 | 宽度 | 缩放/编码 | 级别 | 证据 |
| --- | --- | ---: | --- | --- | --- |
| `Slot` 子项数 | `+0x00` | 2B | u16 = items 数 | **A** | 15 条（ext-03 7 + ext-04 8） |
| `movable` | `+0x02` | 1B | 0 = 不可移动（无 positions）；1 = 有 positions | A（0 分支）/ **C（1 分支）** | 15 条全 0 |
| positions 数 | `+0x03` | 1B | u8 | C（0 分支实测 0） | 15 条全 0 |
| `Slot/Item@ref` | `+0x04` | 4B/项 | ref → **Widget(9)** | **A** | 全部 4B 步长、type=9 |
| `Slot/Position@x/@y` | `+0x04+4·items` | 4B/项 | u32 = `x \| (y << 10)`（各 10 bit） | **C** | 无实例 |

**对位结论**：

- **13/15 条**严格满足 `size == 4 + 4·items`（`ext-03` 的 80B/48B/44B/12B×2/12B×2 与 `ext-04` 的 24/24/32/32/68×4）；
- **2/15 条例外**：`ext-03` face1 的 `#5` / `#6`（`items = 1`）长度 12 = `4 + 4·1 + 4`，多出的 4B 是**全 0**；
  语义未知（可能是作者工具写死的「一个 position 槽」）→ **C 级，只原样透传**；
- 每个 ref 的 `type` 都是 9、`index` 都指向同包真实 Widget（`0x9000001` …）。
  这一条把 `R-11` 从「样本无」改成「**15 条实例、布局 A 级**」；
- **实现状态**：type 8 仍**未建模**（`PayloadParser` 对 type 8 原样透传）；本表偏移只用于读侧对位与后续开放。

---

## 9. Widget（type 9 记录）— 长度公式见下（**参考实现与本仓库实测有冲突**）

| 官方属性名 | 偏移 | 宽度 | 缩放/编码 | 级别 | 证据 |
| --- | --- | ---: | --- | --- | --- |
| `widgetName` | `+0x00` | 36B | UTF-8（可读中文名）；`FF FF FF FF` 时改为 `+0x04` 的 ref→Translation(6) | **A** | 105 条 |
| `preview` | `+0x24` | 4B | ref → Image(2)（可选） | A（布局）/ C（含义） | |
| （子项数） | `+0x28` | 2B | u16 | **A** | 105 条 |
| `jumpApp` + 标志 | `+0x2A` | 2B | u16：低 15 位应用码（`JUMP_APP_CODES`）\| bit0 有跳转 \| bit2 `editBox` \| `0x2000` args \| `0x4000` flex | **A（码表）** / C（bits 语义） | 13 条跳转码逐条命中名字 |
| `Widget/Item@x/@y/@ref` | `+0x2C` | **8B 或 12B**/项 | `{i16 x, i16 y, ref}`；`flags & 0x04` 时**每项多 4B（未知）** | A（两种步长实测）/ **C（多出来的 4B 含义）** | `ext-03` 88B = 44+12×3+8；64B = 44+12+8 |
| `h` / `w` | 尾部**最后 4B** | 2B+2B | `h` 在前、`w` 在后；**只有尾部正好 4B 的家族**能定位 | **A（布局）** / B（含义） | P9 修正：不能拿块头 `+4/+6` 当尺寸 |
| `flex_direction` | 尾部（可选 4B） | 4B | u32：bit0 column=1；justify bit2/3；align_content bit5/6；align_items bit8/9；`(|gap| & 0x1FF) << 11`；负 gap 置 bit20 | A（位域）/ B（语义） | 1 条（sample3 Widget#0 `0x00105140`） |
| `args` | 尾部（可选 4B） | 4B | ref → File(5) | C | 无实例 |

**长度公式（本仓库实测口径）**：

```
Widget = 44 + Σ(item_step) + tail
item_step ∈ {8, 12}（12B 当 flags & 0x04）
tail ∈ {4, 8, 12, 16, 20, 24}，其中「最后 4B = h,w」只在 tail == 4 时可定位
```

**参考实现（`encodeWidget`）的公式与本仓库实测不同**：

```
44 + 8·n + (editBox?4:0) + 4 + (flex?4:0) + (args?4:0)
```

差异：① 参考实现是 8B/项 + **单个** `editBox` ref；Vela 实测 `flags&0x04` 时**每项**多 4B；
② 参考实现把 `h,w` 紧跟在 items(+editBox) 之后，Vela 实测尾部长度可变（4..24B）。
→ **按实测**：8B/12B 双步长 + 尾部原样保留；`flex`/`args`/`editBox` 仍 **C 级只读**
（P5 的双复核：先按 bit2 读，ref 里出现 `type ∉ 0..9` 或 `index ≥ 65536` 就换另一种步长复核）。

---

## 10. 样本对位清单（证据索引）

| 组 | 样本 | 条数 | 用于验证 |
| --- | --- | ---: | --- |
| Text | `ext-05`（face0 #5..#11 + face2 #5..#11 重复）、`ext-03`（#45..#49） | 21 条记录 / 11 个不同块 | §2 全部字段 + `48+fmt+2n` |
| Pointer | `ext-05`（face0 #0/#1、face1 #12/#13、face2 #1/#16）、`ext-03`（9）、`ext-04`（4） | 19 | §5 全部字段 + 32B |
| ImageNumber | 三主样本 + ext-01/02/03/04 | 90 | §3 |
| ImageValues | 同上 | 44 | §4 |
| Arc / Line | `ext-03`（8+3）、`ext-04`（6+3） | 14 / 6 | §6 / §7 |
| Slot | `ext-03` 7 + `ext-04` 8 | 15 | §8 |
| Widget | 三主样本 + ext-01/02/03/04/05(0) | 105 | §9 |

**回归锁**：`PayloadFieldMapTest`（≥20 条真实记录逐字段断言 + 每类「读→写幂等」）。
样本 `.bin` 不入库 → 缺失时用 JUnit `Assume` 跳过（不失败）。

---

## 11. C 级清单（**只读透传，禁止写回**）

| 项 | 为什么是 C |
| --- | --- |
| Pointer `valueStartSource` / `valueRangeSource` 分支（2B 数据源 + 末字节 1） | 19 条实测全是 fixed 分支，**没有 source 分支样本** |
| `longMode` / `style`(arc) 的**视觉含义** | 布局已对上，但没在真机上验证「dots 与 scroll 的差别」 |
| Text `radius` / `verticalAlign` / `startAngle` / `span` 的含义 | 只有布局；弧形文字的渲染效果未见真机 |
| Arc/Line 的 `endingStyle` 视觉、`indicatorRadius`/`offsetX/offsetY` | 同上 |
| Slot `movable` + `Position` 分支（`x | y<<10`） | 无实例 |
| Widget `flex` / `args` / `editBox`（含每项多出来的 4B） | 位置未验证（P5 明确不开放） |
| Widget `preview` ref 的用途 | 无真机对照 |
| `renderRule` / `supportRecolor` 的**生效条件** | 码表来自参考实现，未见真机差异 |
| 所有「换了值设备会怎样」 | 需要真机 |

---

## 12. 读 → 写幂等结论

- `PayloadParser.parse(type, raw).toBytes()` 在**未改字段**时必须与原块逐字节相同 ——
  这是偏移表正确性的**直接证明**（`PayloadFieldMapTest` 对每类逐条断言，覆盖 174 条 type7 + 105 条 type9）。
- 形状对不上的记录一律回落到 `RawBlobPayload`（原样透传），**不猜**：
  `ext-01#2`（60B 缺 h,w）、`ext-03#46`（flags=0x8000）、`ext-04#6/#14/#30`（`+0x28` 读数荒谬）。
- 已知**不继承**的 `vfc` 缺陷：① Pointer 写回成 36B；② Text 长度字段按 u16 读。

---

## 13. 变更记录

| 日期 | 变更 |
| --- | --- |
| 2026-12-05 | 首版（S2）：DataItem 六类 + Slot + Widget 全字段表；属性名以 `O62.json` 为准；来源标注 `resources.ts` 函数名；附样本对位清单、C 级清单、参考实现 2 处冲突（Text `parameter`、Widget 步长/尾部） |
