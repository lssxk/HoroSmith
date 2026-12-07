# 格式交叉验证笔记（M1 实测 vs 第三方规范）

> 对象：`docs/HANDOFF.md` §6 / `docs/format/m1-interface.md` §1 / `probe/resource-bin-逆向记录.md`
> （下称「本项目」）与 `vendor/VelaWatchFaceEditor/docs/resource-bin-format.zh-CN.md`
> 及其编译源码（下称「参考实现」，GPL-3.0，作者 YULIANGMAX）。
> 仲裁标准：**`samples/O62/sample{1,2,3}.bin` 的逐字节实测 + `tests/roundtrip.py` 回环**。
> 参考实现开篇自承「AI 辅助逆向反推，并非官方规范」，**不作为仲裁依据**。
>
> 可信度标注：**A** = 样本逐字节确认；**B** = 多点一致但未逐字节确认；**C** = 未在 O62 样本上验证。

---

## 0. 一句话

参考实现补上了本项目 M1 完全空白的**语义层**（Element / DataItem / Widget / Sprite / File /
Translation / Slot 的载荷布局、数据源码表、跳转应用码表、flex 位域），
但它的**外层容器布局与 O62 真实样本有 6 处不同**——那些一律以实测为准。
其中最关键的一条：**我们叫 Widget 的 type 7 其实是 DataItem\*，我们叫 WidgetAdd 的
type 9 才是 Widget**（见 §3.1）。

---

## 0.1 写侧权威（2026-12-09，2.0.0-dev.12 改判）

线上出包**只有一条链路**：`app-web/app/core/compiler/`，它与
`vendor/VelaWatchFaceEditor/src/app/core/compiler/` **逐字节相同**（GPL-3.0 上游原样）。

| 角色 | 内容 | 级别 |
| --- | --- | --- |
| 写侧权威 | 上游打包器代码 + **9 份真实 O62 包逐块回环**（sample1~3、third/ext-01~05、真机 ext-04） | A |
| 只读对照 | `vfc/` 逆向结论、`m1-interface.md` 的容器模型 | B |

判定方法（`app/core/compiler/verify.ts` 已代码化）：每个图像/图集块用**像素级 RLE** 解码，
长度必须精确等于 `w×h×pixelType`（indexed8 另加 1024 字节调色板），包装头必须等于
`raw_len×16+pixelType`，图集 `+0x08` 必须等于 `Σ帧长`，预览指针必须指向可解块。

> 历史教训：2026-12-04 把写侧改成「字节级 RLEv20」后，`RGBA32`/`RGB565A8` 解压长度放大
> 4×/3×，真机表现是**装包即重启、表盘全黑**。逆向结论不能直接当写侧规范用。

---

## 1. 一致（12 条，字节级相同）

| # | 结论 | 级别 |
| --- | --- | --- |
| 1 | 全局头 168B（0xA8），魔数 `5A A5 34 12` | A |
| 2 | 头部 `+0x10` 固定 u32 = `0x00000800`（参考实现用 O62 `fixedFields[offset=16]=2048` 写入） | A |
| 3 | 主题/面块固定 160B = 88B 结构头 + 72B 名字块 | A |
| 4 | 面块 `+0x08` 起 10 组 8 字节 `{count, offset}`（参考实现用 u32 count + u32 offset；我们用 u16 count + u16 pad + u32 offset。**count<65536 时物理字节完全相同**） | A |
| 5 | 面块 `+0x9C` 的 u32：face0=0、face1=1。参考实现称「AOD 状态标志」，我们称「face_index」，**同一个字节** | A |
| 6 | 空段 `offset` 不是 0，而是「该段轮到时分配游标的值」（参考实现按 descriptorOffset 顺序推进，与我们的游标规则等价） | A |
| 7 | 16B 描述符 = `{id/索引(+0), flags/reserved(+2), type(+3), 4B 零(+4), payloadOffset(+8), payloadLength(+0x0C)}`。差异只在 index 宽度（我们 u24、参考实现 u16 + 1 个 flags 字节） | A |
| 8 | 载荷顺序：**全部 Layout（元素）先输出**，其余资源随后 | A |
| 9 | 单图块 = 12B 块头（sign/count,w,h,body_len）+ 8B `E0 21 A5 5A` + `meta=(raw_len<<4)\|pixelType` + RLE 流 | A |
| 10 | ImageArray 的 `body_len` = **Σ(各帧字节长度)**，**不含** `4*count` 长度表；块总长 = 12 + 4*count + body_len（参考实现源码 `totalLength - headerLength` 与实测一致；其文档正文措辞含糊） | A |
| 11 | `indexed8` 格式码 = `0x10`；调色板 256×4B **BGRA**，位于 RLE 解压流内部的最前 1024B | A |
| 12 | RLEv20：bit7=1 字面量（低 7 位长度）、bit7=0 重复段；**重复/字面量的计数单位是「像素」（`pixelType`：indexed8=1、RGB565A8=3、RGBA32=4），不是字节**；单段上限 127 | A（9 份样本逐块回环：解出长度 = `w×h×pixelType`，indexed8 另加 1024B 调色板） |

## 2. 新库独有（18 条，本项目 M1 完全空白 / 只知其名）

| # | 内容 | 出处 | 我们的验证 | 级别 |
| --- | --- | --- | --- | --- |
| 1 | **Element/Layout 载荷语义**：16B = `ref{index u24, type u8}` + `x u16` + `y u16` + 8B 零 | 文档 §5/§6 + 源码 `encodeLayout` | 3 样本 **49 条**元素（14/9/26）全部符合（x/y 落在 0..464 画布内、ref 指向真实记录） | A |
| 2 | **type 7 = `DataItem*` 家族**（文字/数字/区间图片/指针/弧进度/线进度），子类型靠 `+0x03` 标签区分 | 源码 `TYPE_BY_RESOURCE` / `encodeDataResource` | 3 样本 **47 条** type7 记录（27 数字 + 17 区间 + 3 线进度）的类型分布与字段自洽（见 §3.1） | A |
| 3 | DataItem **公共头 8B**：`+0x00 u16 数据源码`、`+0x02 u8`（ImageNumber 用：高位小数位/低位总位数）、`+0x03 u8` 子类型+对齐/补零位、`+0x04 u8` renderRule、`+0x05 u8` supportRecolor、`+0x06 u16` parameter（默认 1000） | `resources.ts:commonData` | 47/47 条 type7 记录逐字节符合；parameter=1000 或 0 | A |
| 4 | DataItem 子类型标签：`0x10` ImageNumber、`0x20` ImageValues、`0x30` Pointer、`0x40` ArcProgress、`0x50` LineProgress；文字项不置标签（=0） | `resources.ts` | 实测出现 `0x10 / 0x11 / 0x12 / 0x15 / 0x16`（=0x10\|align\|补零位）、`0x20`、`0x50`；**0x30/0x40/Text 样本里没有** | A（0x10/0x20/0x50）；C（0x30/0x40/Text） |
| 5 | ImageNumber 子结构：`+0x08 ref{ImageArray}`、`+0x0C 小数偏移`、`+0x0D 字间距`、`+0x0E i16 旋转×10`、可选 `+0x10 ref{unitIcon Image}`；总长 20B | 同上 | 样本 **27 条** ImageNumber：长度恒 20、ref 全指向 ImageArray（19 条 10 帧 / 8 条 11 帧）、旋转全 0；**1 条带 unitIcon**（sample3 `0x07000000` → Image#3，14×18 的「%」） | A（布局）/ B（含义） |
| 6 | ImageValues 子结构：`+0x08 ref{ImageArray}`、`+0x0C u16`（有参数时 0x0200）、`+0x10` 起 `count×4B` 的 `{i16 value, u16 保留}`；总长 16 + 4*count | 同上 | 样本 **17 条**：5 条带显式区间值且 **个数与帧数严格 1:1**（18↔18、12↔12、30↔30、18↔18、6↔6）、value 升序；12 条参数表为空（隐式按帧索引取值） | A（布局）/ B（空表语义） |
| 7 | ImageValues 的 `value` = **区间起始阈值**（首张图覆盖 `[value0, value1)`） | 文档 §5.4 | 天气图集 value=0,1,2,4,…,29,53,99（天气枚举码）；AQI 图集 0,51,101,151,201,301（评级阈值）——与阈值语义吻合 | A（布局）/ B（阈值语义） |
| 8 | Pointer 子结构：`+0x08 ref`、`+0x0C valueStart(int32×256 或数据源)`、`+0x10 valueRange`、`+0x14 pivotX/Y i16`、`+0x18 angleStart×10`、`+0x1A angleRange×10`；32B | 源码 `encodePointer` | **样本无**（type7 里没有 0x30 标签） | C |
| 9 | 弧进度条 / 线进度条子结构（40B，可选 indicator 扩到 52B；`+0x10` 标志位、`barRadius/barWidth`、起点终点等） | 源码 `encodeProgress` + 文档 §5.6/§5.7 | 线进度 3 条（40B）字段全部对上（valueStart=0、valueRange=100、起点终点、barWidth）；**弧进度样本无** | A（线进度）/ C（弧进度） |
| 10 | **数据源 2 字节码表 166 条**（`timeHourHigh=0A11`、`timeMinuteHigh=1211`、`dateWeek=2012`、`weatherCurrentWeather=3031`、`systemStatusBattery=0841` …） | `device-definition/data-sources/vela.json` | 用**图集帧数反证**：0A11→3 帧（小时十位 0..2）、1211→6 帧（分钟十位 0..5）、1111→10 帧、2012→7 帧（星期）、3031→18 帧并配 18 个 value、3812→30 帧配 30 个 value —— 全部吻合 | B（码表本身未经真机确认，但多处自洽） |
| 11 | **type 9 = Widget** 载荷：`+0x00` 36B 名字（或 `@Translation`：`0xFF`×4 + ref）、`+0x24` preview ref、`+0x28` u16 子项数、`+0x2A` u16 标志（jumpApp 码 \| 0x01 有跳转 \| 0x04 editBox \| 0x2000 args \| 0x4000 flex）、`+0x2C` 起 `count×8B` `{i16 x, i16 y, ref u32}`、可选 editBox ref、`{u16 h, u16 w}`、可选 flex u32、可选 args ref | 文档 §6.2 + 源码 `encodeWidget` | 3 样本 **15 条** type9 记录（4/1/10）：名字逐条可读（心率/步数/卡路里/睡眠/音乐控制器/天气状况/支付宝付款码/闹钟/微信支付/组1）、长度公式全部自洽（56/76/80/96 均对上） | A |
| 12 | **跳转应用码表 49 条**（`heartrate=0x1052`、`weather=0x1212`、`alipay=0x11e2`、`wxpay=0x1252`、`alarm=0x1282` …） | `mappings.ts:JUMP_APP_CODES` | **13 条** Widget（跨 3 样本）的 `+0x2A` 低 15 位逐条命中名字：卡路里→0x1132、心率→0x1052、步数→0x1132、组1→0x10F2、睡眠→0x10C2、音乐→0x1152、天气→0x1212、支付宝→0x11E2、闹钟→0x1282、微信支付→0x1252 | A |
| 13 | **flex 布局位域**：`+0x2A` 的 0x4000 表示有 flex 字；flex u32 = direction(bit0) \| justify(0x04/0x08) \| align_content(0x20/0x40) \| align_items(0x100/0x200) \| `(\|gap\|&0x1FF)<<11` \| 负 gap 置 bit20 | 文档 §6.2 + 源码 `flexBits` | 1 条样本（sample3 Widget#0）：`0x00105140` 解出 gap=-130、align_content=flex-end、align_items=center，与组件尺寸 149×56 自洽 | A（位域）/ B（语义） |
| 14 | Sprite(type 4, 12B) / File(type 5, 20B 头+名+体) / Translation(type 6, 8B mask+长度表+UTF-8) / Slot(type 8, 可移动位域) 的用途与布局 | 文档 §5/§6 + 源码 `resources.ts` | **O62 三个样本中这 4 类的段计数全为 0** | C |
| 15 | 面块 `+0x00` = 背景色 `0x80RRGGBB`（小端物理字节 `BB GG RR 80`），不是单纯的 flags | 文档 §4.1 + 源码 `encodeBackgroundColor` | 3 样本 6 个面全为 `0x80000000`（黑色背景），**颜色部分无法验证**，只确认高字节恒 0x80 | B（高字节）/ C（低 24 位是颜色） |
| 16 | 头部 `+0x04` u8 = 工程版本号末段 | 文档 §2 + 源码 `projectVersionByte` | sample1/2（`description.xml` version 1.0.0）→ `+0x04=0`；sample3（1.0.1）→ `+0x04=1` | A |
| 17 | 头部 `+0x68` 64B 是「表盘名联合体」：静态 UTF-8，或 `0xFFFFFFFF` 标记 + `{index u24, type 6}` + `+0x0C` 长度 + `+0x10` 偏移 指向 Translation 载荷 | 文档 §2.1 | 3 样本都是静态 UTF-8（`0x68..0xA7` 后段全 0），多语言分支未出现 | A（静态）/ C（多语言） |
| 18 | 配色表 / `recolorTable` / `colorGroupTable` 机制 + 描述符 `+0x02` 字节 = `colorGroupIndex << 3`；有配色时头部 `+0x18`/`+0x1D` 非 0 | 文档 §3 + 源码 | O62 3 样本全无配色：`+0x18=0`、`+0x1D=0`、87 条描述符 `+0x02` 恒 0 | A（无配色分支）/ C（有配色分支） |

## 3. 冲突（6 条，逐条仲裁）

### 3.1 type 7 / type 9 的语义命名（最重要）

- 本项目：`7=Widget`、`9=WidgetAdd`（`vfc/container.py`、`docs/HANDOFF.md` §6、逆向报告 §3.3）。
- 参考实现：`7=DataItem*`（文字/数字/区间图/指针/进度条）、`9=Widget`（微件容器，含跳转与子项坐标）。
- **仲裁：参考实现对。** 证据（A 级）：
  1. **47 条** type7 记录逐条符合 `commonData` 布局（`+0x06` 恒为 `1000` 或 `0` 的刷新周期、`+0x03`
     为 `0x10/0x20/0x50` 子类型标签 + 对齐位）；
  2. **27 条** ImageNumber 的 `+0x08` 全指向 ImageArray，`+0x02` 的十位/个位分别等于小数位/总位数；
  3. **15 条** type9 记录 `+0x00` 36B 全是可读中文微件名，`+0x28` 子项数与 `44 + 8*n + 4 + …` 长度公式自洽；
  4. **13 条** Widget 的 `+0x2A` 跳转码与名字一一对应（见 §2.12）。
- **本项目命名作废**：`Widget` → `DataItem`，`WidgetAdd` → `Widget`。为兼容旧代码，`container.py`
  里 `TYPE_WIDGET=7` / `TYPE_WIDGET_ADD=9` 的**数值不变**（仅文档与新增代码用新名）。

### 3.2 预览图的位置与归属

- 参考实现：预览图是 manifest 里声明的 `<Image>`，**写在它 Image 的全局位置**，且可以出现在描述符表里。
- 实测：预览块是一个**没有任何 16B 记录**的独立单图块，位置在**元素 blob 之后、全部 type=2 之前**
  （sample1 `0x598`，紧随其后才是 `key=0x02000001` 的 `0x00DC57`；长度 = 12+body_len）。
- **仲裁：实测为准。** 参考实现的排布是它自己 manifest 模型的产物，不是官方导出结果。
  ⚠ 仅 3 个 O62 样本，未跨机型验证。

### 3.3 载荷 4 字节对齐

- 参考实现：`payloadOffset = (payloadOffset + 3) & ~3`，每个载荷都 4 字节对齐。
- 实测：`0x00DC57`、`0x022C76`、`0x387AA` 等**奇数偏移大量存在**，块与块之间无填充。
- **仲裁：实测为准（不对齐）。** 本项目 `writer.to_bytes()` 已是逐字节回环，保持现状。

### 3.4 头部 `+0x0A` 固定字段 = 1？

- 参考实现：O62 设备定义 `fixedFields[offset=10]=1`。
- 实测：3 样本 `+0x0A` = `0x00`；`+0x06` = `0x01`（与参考实现 `fixedFields[offset=6]=1` 一致）。
- **仲裁：实测为准（`+0x0A`=0）。** 解释：参考实现的 `O62.json` 很可能对应**更新的 O62 固件/机型**
  （该 JSON 还写 `display 466×466`，见 §3.5）。

### 3.5 O62 分辨率 464×464 vs 466×466

- 参考实现：`devices/O62.json` 写 `display {width:466,height:466}`。
- 本项目：`description.xml` 三个样本全部 `<size>464x464</size>`，主背景图也确实是 464×464。
- **仲裁：464×464 为准（本仓库样本与描述文件一致）。** 466×466 可能是同代号更新固件/不同商品名映射，
  记为待确认（C），不影响当前实现。

### 3.6 文档内部不一致（以参考实现自己的代码为准）

| 文档写法 | 代码/实测 | 结论 |
| --- | --- | --- |
| §4.2 名字块 68B | `THEME_NAME_SIZE = 0x48 = 72`，实测 72B（`0x58..0x9F`，`+0x9C` 被 AOD 标志/face_index 覆盖） | 72B 对 |
| §7 图集 `+0x08` 「后续载荷数据字节数」 | `totalLength - headerLength` = Σ 帧长，**不含** 4*count | 实测一致 |
| §8.1 「前 6 字节为主数据源绑定」 | 代码写 2 字节数据源 + `+0x02/+0x03` 子类型标志 + `+0x04/+0x05` renderRule/recolor | 代码对（样本也证实） |
| §8.2 DataItemText 48B 位域 | 样本中**没有 Text 项**，无法验证；且其 `+0x08` 在其它子类型是 ref 而非颜色 | **C 级，未验证** |
| §5.4 「第 11 张负号、第 12 张小数点」 | M6 实测**支持**该说法：idx10 是横条负号（宽高比中位 2.50、垂直中位）、idx11 是贴基线小数点；12 帧图集只在 `decimalDigits>0` 的记录出现（5/5） | **参考实现对，本项目旧猜测作废**（A 级，见 `docs/format/font-atlas-spec.md` §2） |

### 3.7 任务书前提与实际不符（如实记录）

任务书称「ImageArray 实测 8 组全部解析出 0 张，现有格式假设是错的」。
复测结果：**该现象不存在**。`vfc.image.decode_list` 在 3 个样本上解得
86 / 48 / 182 帧（`sample1` 8 个图集 = 86 帧 + 2 张单图 = 88 张，与 `vfc parse` 输出一致），
`tests/roundtrip.py` 回环 330/330 帧通过。真正未解的是**帧 ↔ 数值/字符的语义映射**
（M5 已补 ImageValues 阈值 1:1 映射；M6 已用 5 包 / 35 图集 / 90 条 ImageNumber 实测把
ImageNumber 的帧序升到 **A 级**：0..9 / 负号(idx10) / 小数点(idx11)，见 §3.8）。

---

## 3.8 帧序升级（M6）：0..9 / 负号 / 小数点（**A 级**）

旧的 §3.6 表格里有一条「sample1 第 11 帧更像小数点」的猜测，M6 实测**推翻了它**：

| 判据 | 数据 | 结论 |
| --- | --- | --- |
| 帧数与小数位配对 | (10帧,无小数)=55、(11帧,无小数)=30、(12帧,有小数)=5 | 12 帧只在需要小数时出现 → idx11 = 小数点 |
| idx10 形态 | 35 个样本，ink 宽高比 min 1.33 / 中位 **2.50** / max 3.75；垂直位置相对数字带 **0.47~0.65**（中位） | 横条、中位 → **负号** |
| idx11 形态 | 5 个 12 帧图集，宽高比 0.80~1.25、位置 0.81~0.91（贴基线） | 近方块、贴基线 → **小数点** |

补充：11 帧图集**从不**被 `decimalDigits>0` 的记录使用（0/30），
与「只有需要小数才多画一帧」自洽。原始表见 `docs/format/font-atlas-evidence.md` §1。

`vfc.semantic.digit_frame_roles()` 的角色名已同步为 `minus` / `decimal`。

---

## 4. 本轮采信的字段语义（写进 `vfc/semantic.py`）

设计原则：**只把 A 级写进默认路径**，B/C 级字段照布局解出/写回（保证往返无损），
但文档与代码里显式标注级别，不做「未验证也当事实」。

| 类型 | 字段 | 级别 |
| --- | --- | --- |
| 0 Layout | ref.index/ref.type, x, y（**49 条 / 3 样本**） | A |
| 7 DataItem 公共头 | source(u16), subtype tag, renderRule, supportRecolor, parameter | A |
| 7 ImageNumber | totalDigits, decimalDigits, align, leadingZero, trailingZero, ref, decimalOffsetX, space, rotation, unitIcon | A 布局 / B 含义 |
| 7 ImageValues | ref, values[]（区间起始阈值） | A 布局 / B 含义 |
| 7 LineProgress | ref, bg, flags, valueStart, valueRange, startX/Y, endX/Y, barWidth, indicator | A 布局 / B 含义 |
| 7 Pointer / ArcProgress / Text | 同上表 | C（照布局实现） |
| 9 Widget | name, preview, count, jumpApp/标志, 子项(x,y,ref), editBox, w/h, flex, args | A（名字/码/尺寸/flex）; C（editBox/args/preview） |
| 2 Image | sign 格式码、压缩标志、w/h、body_len、pixelType | A |
| 3 ImageArray | 帧数、压缩标志、w/h、帧长度表、每帧 8B 头 | A |
| 4 Sprite / 5 File / 6 Translation / 8 Slot | 照参考实现布局 | C（样本无） |

---

## 4.1 P3 实测补充：type 7 / type 9 的真实形状（Kotlin 实现口径）

样本 = 7 个包（`sample1/2/3`、`third/ext-01/02/03`、`third/ext-04/resource.bin`），按记录表位置去重后
实测 **174 条 type 7 + 105 条 type 9**。下表是 Kotlin `payload/DataItem.kt` / `payload/Widget.kt`
落地时的形状清单；**对不上形状的一律只读透传（`RawBlobPayload`），不猜**。

### type 7 DataItem（`+0x03` 高 4 位 = 子类型）

| 子类型 | 条数 | 实测长度 | 级别 |
| --- | ---: | --- | --- |
| `0x00` Text | 7 | 52B×3、54B×4 | 布局 A / 含义 **C** |
| `0x10` ImageNumber | 90 | **全部 20B** | 布局 A / 含义 B |
| `0x20` ImageValues | 44 | 16 + 4n（16/40/64/88/136） | 布局 A / 含义 B |
| `0x30` Pointer | 13 | **全部 32B** | **C** |
| `0x40` ArcProgress | 14 | 40B×7、52B×7 | **C** |
| `0x50` LineProgress | 6 | **全部 40B** | **C** |

公共头（A 级）：`+0x00` source **物理两字节**（`08 11` = `timeHour`，**不是 u16-LE**）、
`+0x02` b2、`+0x03` 低 4 位、`+0x04` renderRule、`+0x05` supportRecolor、`+0x06` u16 parameter。

- ImageNumber：`+0x02` = 高 4 位小数位 | 低 4 位总位数；`+0x03` 低 2 位 align
  （**right=0 / left=1 / center=2**，与 Text 不是同一张表）| `0x04` 前导零 | `0x08` 尾随零；
  实测 `b3` 低 4 位取值只有 0/1/2/5/6/8/9/10 → **4 位刚好用满，无未知位**。
- ImageValues：`+0x0C` u16 标志实测 0 / `0x0200`（有值表）/ `0x0400`（**未知位，原样保留**）；
  每个阈值后跟 2B 保留位（实测全 0，仍原样写回）。
- **Text 长度字段实测是 u8/u8**：`+0x2C` u8 格式串长度、`+0x2D` u8 数据源个数、`+0x2E..0x2F` 两个 0；
  随后是格式串（`%d`=2B、`%02d`=4B，两例独立验证）与 2B/个数据源码（`25 64 18 32` 里 `18 32` 是一个 source）。
  总长 = 48 + fmt + 2n。`vfc` 按 u16 读会得到 258/260 从而全数拒绝——**那是它的缺陷，不继承**。
- Pointer 实测 32B；`vfc` 会把 `raw[28:]` 当 pad 再追加导致写回 36B（缺陷），Kotlin 严格 32B。

### type 9 Widget（105 条：100 建模 / 5 只读透传）

- `+0x00` 36B 名字（或 `FF FF FF FF` + `+0x04` name ref）；`+0x24` preview ref；
  `+0x28` u16 子项数；`+0x2A` u16 flags（bit0 有跳转 / `0x1FFA` 应用码）。
- **子项两种步长**：`flags & 0x04` 置位时 **12B/项**（8B `{i16 x, i16 y, ref u32}` + 4B 未知），
  否则 **8B/项**。样本逐条验证：`ext-03` 88B = `44 + 12×3 + 8`、64B = `44 + 12 + 8`。
  ⚠ 参考实现里 bit2 叫 `editBox` 且每个 Widget 只有**一个** ref，与 Vela 实际数据不符。
- 子项之后是**未知尾部**，实测尾部长度 4 / 8 / 12 / 16 / 20 / 24 B，**最后 4B 才是 h,w（h 在前）**；
  只有尾部正好 4B 的 56B 家族可以定位 w/h，其余形状尾部只读原样。
- 因此本轮 **`flex` / `edit_box` / `args` 不开放编辑**（位置未验证，属 C 级，P5 需要样本再定）。
- 只读透传的 5 条（形状对不上，**不要试图「修好」**，没有样本就没有真相）：
  `ext-01 #2`（60B，缺 h,w）、`ext-03 #46`（flags=`0x8000`）、
  `ext-04 #6/#14/#30`（`+0x28` 当 u16 读到 5889 项的 64B 荒谬形态）。

### 写回口径

所有子类型 `toBytes()` 在**未改字段**时必须与原字节逐字节相同（`PayloadRoundTripTest` 用 174+105 条逐条断言）。
改字段时只重写该字段所在字节；未知尾部 / 保留位 / b2 / b3 低 4 位原样回填。

---

## 4.2 P4~P8 追加实测口径（Kotlin 实现落点）

### Widget 子项步长：bit2 主判据 + 一次复核（P5 修正）

P3 只按「`flags & 0x04` -> 12B/项，否则 8B/项」读子项。P5 接引用完整性时发现了 1 条反例：

- `third/ext-03.bin` 的 **Widget #47**（72B，`flags=0x1213`，count=2）按 8B 读出的第 2 个 ref 是
  `index=0x180016`（type=0 但 index 远超任何真实记录索引）——**不可能是引用**；
  按 12B 读则是 `0x07000025`（type 7, index 37），与同面记录对得上。
- 修正后的判定：先按 bit2 读；若子项 ref 里有 `type ∉ 0..9` 或 `index ≥ 65536`
  （实测 7 包最大记录索引只有 **97**），就**换另一种步长复核一次**，复核通过则采用另一种；
- 两种都不自洽：保持主判据、`itemsConfident=false`，**items 只读**（往返仍逐字节一致）。
- 引用检查（`Builder.refsOf`）对 `type ∉ 0..9` 的 4B 一律跳过（它不是引用，是歧义尾部）。

### 调色板改色（P6）

- 只允许 `index256`（256 条）/ `index16`（16 条）；其它 sign 无调色板。
- `ImageCodec.patchPaletteEntry`：解出 raw（调色板 + 像素索引面）→ **只补该条 4B**（BGRA）→ 按原压缩方式写回。
  **像素索引面一个字节不动、调色板顺序不变**，不经过 Quantizer（否则调色板会重排）。
- `ImageCodec.patchArrayPaletteEntry`：图集**每帧**都补同一条（每帧各自带调色板）。

### 图集帧增删（P6）

- 压缩图集：12B 头 + count×u32 长度表 + 各段（8B magic/meta + RLE）；未压缩：无长度表、每帧定长。
- 增删在字节层插入/删除整段，`count` 与 `body_len` 重算；上限 255 帧、至少保留 1 帧。
- 「复制第 i 帧再删掉插在第 i+1 位的那帧」= 逐字节复原（测试断言）。

### AOD face1 克隆（P7）

- 引用是 `{index u24, type u8}`，**没有 face 位** —— 克隆只能同面解析：目标面已占用同名 index 时
  分配新 index，并把**副本内部**的 ref 全部改指（Layout/ImageNumber/ImageValues/Pointer/Arc/Line/Widget）。
- **只允许 `face_count=2` + 160B 标准面块**；`face_count=3`、176B 面块变体直接拒绝（C 级）。
- `aod_flag` 是文件头 `+0x1E`（P2 空白包取值 `0x24`，**不是格式常量**）；只在值变化时写回。
  ⚠ 面块 `+0x9C` 是 **face_index**（不是 aod 标志），`setFaceIndex` 写它。
- sample1 实测：clone 复制 34 条（element 10 / image 2 / array 8 / dataItem 10 / widget 4），改指 35 处引用。

### 圆形可视区（P8，纯 UI）

- 元数据在 `devices.json` 的 `screen` 段（O62：`shape=circle`、`diameter=464`、`safe_inset=null`）。
- **精确可视半径 / 表圈遮挡像素 = C 级未验证**：`safe_inset=null` 时几何只按 `diameter/2` 判定，
  采样方式写在 devices.json 的 `_todo` 里（真机全白表盘 + 圆形卡尺 / 固件圆屏 mask）。
- 画布叠层：圆外降亮 35% + 1dp 虚线圆 + 保留方形边界线；**不用 `Modifier.clip`**，
  命中测试与拖动逻辑不变（圆外元素仍可点选、可拖回）。
- **导出字节不变**：可视区只参与 UI 判定，`ScreenArea` 不进入写回路径（golden 4 逐字节不变）。

## 4.3 P9 追加实测：商店/传输包是 zip 容器（`resource.bin` 在包内）

实测样本：`userupload_a56316d9ae7046f48671cc804f961d20_iOS桌面2.bin`
（1526474 B，**`file` 判定为 Zip archive**，O62 双 face 表盘）。

| 项 | 实测事实 |
| --- | --- |
| 条目数 | 296 |
| 核心条目 | `resource.bin` 599332 B，头 **`5aa53412`**（标准格式，可正常解析：2 面 / 198 记录） |
| 其它条目 | `preview/preview.png` / `preview/aod-preview.png` / `preview/style_1_*.png` / `preview/market-preview.png` / `resources/*.png`（约 280 张）/ `capability.json`（675 B）/ `description.xml`（1674 B）/ `editor.config.json`（339341 B）/ `hashCode`（194 B） |
| face0 | element 13 / image 79 / imageArray 15 / dataItem 31 / slot 8 / widget 31 |
| face1 | element 5 / image 5 / imageArray 3 / dataItem 6 / widget 2 |
| 名字 | `样式1`（face0/face1 同名） |

**结论与口径**：

- 用户手上的表盘常是这种 zip；App 打开时必须先嗅探 `PK\x03\x04`，从中取出 `resource.bin`
  （大小写不敏感、多个同名取「魔数正确且最大」的那份）。
- **不重打包（2026-12-04 已定为产品口径）**：`editor.config.json` / `capability.json` / `hashCode` 与重新编码后的
  `resource.bin` 是否还自洽，**没有任何验证（C 级）** → 导出产物一律是裸 `resource.bin`，
  UI 明确标注来源是 zip、产物不含 preview/配置。
  决策依据见 [`reference-inventory.md`](../compliance/reference-inventory.md) §0（只出裸 bin，装机走 AstroBox）。
- 裸包与 zip 的判定优先级：`5AA53412` → 裸包；`PK\x03\x04` → zip；PNG/JPEG 头 → 明确提示
  「这是图片不是表盘包」；其余 → 原解析错误。

## 4.4 P10 实测：`+0x1E` 是组合标志、`+0x9C` 语义自相矛盾

> 完整证据与方案见 [`p10-flag-semantics.md`](p10-flag-semantics.md)。**本节只记事实，不代表已实现。**

### `+0x1E`（u16 组合标志）— A 级（7 样本逐一对位）

| 样本 | faces | `+0x1E` | bit1 `0x02` | bit2 `0x04` | 其余位（基础值） | 判据 |
| --- | ---: | ---: | ---: | ---: | ---: | --- |
| `sample1` / `sample2` / `sample3` / `ext-01` | 2 | `0x24` | 0 | 1 | `0x20` | 单一样式名、无 type 8 |
| `ext-02` | 3 | `0x26` | **1** | 1 | `0x20` | 无 Slot，但面名有「样式1」「样式2」 |
| `ext-03` | 2 | `0x46` | **1** | 1 | `0x40` | 7 条 Slot |
| `ext-04/resource.bin` | 2 | `0x67` | **1** | 1 | `0x60` + bit0 | 8 条 Slot |
| `ext-05`（S1 补的第 4 条独立证据） | 3 | `0x47` | **1** | 1 | `0x40` + bit0 | **无 Slot、无配色表**，但面名有「样式1」「样式2」 |

**位语义**：bit1 = 存在 Slot / 存在配色 / 普通样式（Theme）> 1；bit2 = 存在 AOD；
**其余位是设备基础值（三族 `0x20`/`0x40`/`0x60`），必须原样保留，不是格式常量。**

→ 旧名 `aod_flag` 是误称；旧实现 `setAodFlag(value)` **整体覆盖**会抹掉 bit1 与基础位（**缺陷，待修**）。

### `+0x9C`（u32）— ~~C 级：证据矛盾~~ → **S5 已定案，见 §4.5.5**

| 样本 | 面0 | 面1 | 面2 |
| --- | --- | --- | --- |
| `sample1` / `sample2` / `sample3` / `ext-01` | 样式1 @ **0** | 样式1 @ **1** | — |
| `ext-03` / `ext-04/resource.bin` | 样式2 / 样式1 @ **0** | 同名 @ **0** | — |
| `ext-02` | 样式1 @ **0** | 样式1 @ **1** | 样式2 @ **0** |

同名两面既有 `0/1` 也有 `0/0` → **既不是 face index，也不是 theme index**。
写回一律原样保留；不得据此推断 AOD 或样式编号。定案所需的取证方式见 `p10-flag-semantics.md` §1.3。

## 4.5 S1 实测：ext-05（3 面 / 两套样式）暴露的 5 个结构事实

样本 `samples/O62/third/ext-05.bin`（2 110 067 B、sha256 `7640851b…`、`face_count=3`），
整理报告见 `整理/谷歌轮盘/README.md`；下面是**本仓库实测**（不是推断），也是 S1 的修复依据。

### 4.5.1 图集块 `[2]` 不是可靠的压缩判据 → 解码改「**长度优先**」

8 条图集记录 / **5 个不同的块**（face0 与 face2 共享其中 3 组）：

| 记录 | 尺寸×帧 | `[2]` | `body_len` | 实际 |
| --- | --- | ---: | ---: | --- |
| face0 #0 / face2 #0（共享） | 37×46×10 | **1** | 27260 = 10×2726 | **未压缩**（无长度表、无 magic） |
| face0 #1 / face2 #1（共享） | 79×104×10 | **1** | 92400 = 10×9240 | **未压缩** |
| face0 #2 / face2 #2（共享） | 40×40×18 | 0 | 47232 = 18×2624 | 未压缩 |
| face1 #3 | 37×46×10 | 0 | 27260 | 未压缩（与 face0 #0 **body 逐字节相同**） |
| face1 #4 | 79×104×10 | 0 | 92400 | 未压缩 |

- `expectedRawLen`（index256）= `1024 + w*h`，所以「未压缩」的判据是
  **`body_len == count × expectedRawLen`**；
- 两个 `[2]=1` 的块若按压缩解 → 长度表全 0 → **图集内 magic 不匹配**（这就是旧实现
  `vfc verify` 报 `bad=4` 的原因）；
- **落地**：`ImageCodec.decodeList` / `ImageArrayFrames.split` 一律**先判长度**，`[2]` 只作参考；
  导出时把「未压缩却写 `[2]≠0`」的块**规范成 `[2]=0`**（只改 1 字节，
  `ImageCodec.normalizeArrayHeader`），否则 `vfc verify` 这类严格读者仍解不开。
  → 实测 S1 产物：`images=19 ok=19 bad=0`。

### 4.5.2 一个包可以有**多个不同尺寸**的预览块（旧模型会丢第二个）

| 面 | `+0x04` | 尺寸 | 说明 |
| --- | ---: | ---: | --- |
| face0 | `0x998`（= 文件头 `+0x20`） | **326×326** | 表盘列表缩略图 |
| face1 | 0 | — | 没有预览 |
| face2 | `0x153602` | **464×464** | 样式2 整画布预览 |

旧模型 `PackageModel.preview` 是**单值**，`toBytes()` 把所有「有预览的面」都指到同一个块 →
导出后面2 的 464×464 预览丢、长度 2 110 067 → 1 836 605（`vfc rebuild` 亦同，见下）。
→ **落地**：`PackageModel.secondaryPreviews`（`FacePreviewBlock(face, block)`）逐面保留，
写回时主预览之后依次落盘、各面 `+0x04` 指自己的块；文件头 `+0x20` 仍只指主预览（face0）。
→ 实测 `out/s1-ext05.bin`：face0 = 326×326、face2 = 464×464，两块字节与原件逐字节相同。

> 顺带证明 **326×326 不是格式约束**：同一个表盘里 326×326 与 464×464 并存。

### 4.5.3 块可以被**多个面的记录共享**（跨面去重视图）

| 共享 | 证据（同一 `offset`） |
| --- | --- |
| 单图 #3 / #4 / #5 被 face0 与 face2 共享 | `0x846e0` / `0xb3850` / `0xb6f29` |
| 图集 #0 / #1 / #2 被 face0 与 face2 共享 | `0x1bd01a` / `0x1c3aa2` / `0x1da39e` |
| type7 #1…#11 被 face0 与 face2 共享 | 从 `0x202fce` 起 |
| **反例**：图集 #3（face1）与 #0（face0）内容相同却是**两份独立块** | `0x1e5c2a` vs `0x1bd01a`，只差 `[2]` 一个字节 |

→ 我们的 writer 仍是「**一条记录一份块**」，跨记录块去重**不做**（内容不丢，只是变胖 ≈ +375 KB）。

### 4.5.4 未引用的**孤儿数据**：2 段 216 332 B（写侧不保留）

| 区间 | 长度 | 内容 |
| --- | ---: | --- |
| `0x4f9d4..0x846e0` | 216 332 | 464×464 indexed8 单图块形态，**无任何 16B 记录 / 预览指针指向** |
| `0xec0ad..0x120db9` | 216 332 | 同上 |

- 全文件覆盖分析：`header+tables 1928 B` + 80 条记录 + 2 个预览块 + **这 2 段** = 2 110 067 B，无其它空洞；
- 写侧**不保留**孤儿（无法判断归属，保留等于复制垃圾）→ 导出少 432 664 B；
- 加上 4.5.3 的不去重（+374 993 B）→ **净效果 = 导出比原件小 57 130 B**（2 110 067 → 2 052 937）；
- ⚠ **C 级未验证**：固件是否会读这两段？若真机上「样式2 少一张图」，先查这里。

### 4.5.5 `+0x9C` 定案：**160B 面块里是「样式内子面号」；176B 变体里它是名字块填充**

把「面块长度」纳入对照后，之前「同名两面 `0/1` 与 `0/0` 自相矛盾」就有了解释：

| 样本 | 面块长度 | 面名 | `+0x9C` | `+0x9C` 落在哪 |
| --- | ---: | --- | ---: | --- |
| `sample1` / `sample2` / `sample3` / `ext-01` | **160** | 样式1 / 样式1 | 0 / **1** | 88B 结构头之后的第 4 个 u32（名字区最后 4B） |
| `ext-02` | **160** | 样式1 / 样式1 / 样式2 | 0 / **1** / 0 | 同上 |
| `ext-05` | **160** | 样式1 / 样式1 / 样式2 | 0 / **1** / 0 | 同上 |
| `ext-03` | **176** | 样式2 / 样式2 | 0 / **0** | **72B 名字字段内部**（名字只有几字节，后面是 0 填充） |
| `ext-04/resource.bin`（= zip 里的「iOS桌面2」） | **176** | 样式1 / 样式1 | 0 / **0** | 同上 |

- **160B 面块**：`+0x58..+0x9B` 是 68B 名字区，`+0x9C..+0x9F` 是**独立 u32** ——
  实测取值 = 「该样式内的子面号」：**常显 0 / 息屏 1**（6 个面一致，B 级）；
- **176B 变体**：块内多 16B extra（`+0x58..+0x67`），名字区变成 `+0x68..+0xAF`：
  `face_at + 0x9C` = 名字区第 52 字节 → **恒 0 的填充**，不是字段。这解释了
  `ext-03` / `ext-04`（= iOS桌面2）为什么是 `0/0`（**A 级：算术可证**）；
- 与 `samples/O62/third/ext-04/editor.config.json` 的 `themes[]` 对齐：
  `[{name 样式1, type normal}, {name 样式1, type AOD}]` → 面序 = (常显, 息屏)，
  与「0=常显 / 1=息屏」一致（该文件的字节是填充，但**工程语义**证实了这层映射）；
- **落地口径（S5）**：160B 面块里**原样保留**；新增常显样式写 0、克隆出的息屏面写 1；
  176B 变体一律不碰（是填充：写 0 无害、写面号会破坏名字区）。

## 4.6 S3/S4 落地口径（Text / Pointer 从「布局只读」升为可编辑）

> 字段偏移一律以 [`payload-field-map.md`](payload-field-map.md) §2/§5 为准，本节只记**开放范围与理由**。

| 子类型 | 可写字段（UI 有控件） | 只读字段（UI 标「未验证」） | 为什么 |
| --- | --- | --- | --- |
| Text `0x00` | `string`（格式串）、`sources`（2B 码，可增删）、`font_size`、`color`、`align`、`opacity` | `longMode`、`style`(arc)、`radius`、`verticalAlign`、`startAngle`、`span`、`letterSpace`、`fontId`、`fontWeight` | 前半段布局 A 级但**渲染含义**只有参考实现依据（C 级）；字体枚举属 B 级（真机装没装这些字体未知） |
| Pointer `0x30` | `angle_start`、`angle_range`（0.1°）、`pivot_x`、`pivot_y`、`value_start`、`value_range`（×256） | `valueStartSource` / `valueRangeSource` 分支（2B 数据源 + 末字节 1） | 19 条实测**全是 fixed 分支**，source 分支**没有样本**（C 级，禁止写回） |

**两条实测口径（都进了单测）**

1. **`TEXT_ALIGN_CODES` ≠ `ALIGN_CODES`**：Text 是 left=0 / center=1 / right=2；
   ImageNumber 是 right=0 / left=1 / center=2（`mappings.ts` 两张表，`resources.ts` 分别使用）。
   UI 上两个「对齐」用户选项不一样，别把一张表套到另一类。
2. **角度/量程的落盘取整**：`pbScaledI16` 是「先 ×10 向零截断，再 ±0.5 再截断」→
   等价于**0.1° 向零取整**（`22.56° → 225`，不是 226）；量程 `×256` 同理。
   `PointerEditTest` 用同一口径的镜像函数逐值断言。

**顺带修的显示缺陷**：`RawRead.subtypeName` 原先把 `0x40`（Arc）与 `0x50`（Line）的中文名**互换了**，
S4 一并纠正（`resources.ts` 的 `encodeProgress(arc=true)` = 0x40）。

## 4.7 S5/S6 追加实测：块共享、多面结构、模板落地

### 块共享（「资源去重视图」）在原件里就存在（A 级）

| 样本 | 记录数 | **内容完全相同的记录对** |
| --- | ---: | ---: |
| `sample1` / `sample2` / `sample3` / `ext-01`（4 golden） | 45 / 24 / 87 / 23 | **0 对** |
| `ext-02` | 56 | 1 对（同一面内两张图集） |
| `ext-03` | 289 | 26 对（跨面 16B 元素 + 图像） |
| `ext-05` | 80 | 30 对（元素 13 条 + 单图 3 组 + 图集 2 组 + type7 11 条） |

→ 结论：官方/作者的导出工具**会按内容去重**（同一份块被多条记录/多个面共享）。
我们的 writer 在 S5 起也这么做（**同记录类型 + 字节内容完全相同**才共享，`computeBlockSharing`），
因为 4 个 golden 实测 0 对重复块 → **逐字节不变**。

**ext-05 导出长度的完整分解（锁进 `Ext05SpecialTest`）**

```
原件            2110067 B
导出            1557511 B
差值             552556 B = 432664（2 段孤儿块，见 §4.5.4）
                       + 119684（图集 [2] 规范成 0 后，两组「同内容不同 [2]」变成可共享：27272 + 92412）
                       +    208（13 条 16B 元素 blob 跨面重复 → 共享）
```

### 新增样式面（S5）的结构事实（ext-05 实测）

| 项 | 事实 |
| --- | --- |
| 面数 | 3 → 4（`face_count=4`），新面追加末尾、`+0x9C=0`、**无预览块** |
| 记录数 | 80 → 113（深拷贝 face2 的 33 条：element 14 / image 4 / imageArray 3 / type7 12） |
| 引用 | 全部重指到副本（`index` 冲突时分配新值），`checkReferences` 干净 |
| `+0x1E` | 仍是 `0x47`（普通样式数 3 > 1 → bit1 本已置位；**不会**顺手清其它位） |
| 导出长度 | 1557511 → **1558199**（+688 = 4B 面块表 +160、记录表 +528；所有块内容与 face2 相同 → 全部共享） |

### 模板产物（S6）

空白包（488 B）+「轮盘刻度器 + 中心大数字 + 日期行」→ **4210 B**，`vfc verify`=3/3、
`vfc rebuild` **逐字节一致**。模板图形是程序生成的占位图（3×5 点阵数字 / 圆环 / 电池框），
**不含任何第三方素材**；`ImageValues` 模板用 10 帧 + 10 阈值，同时满足
「图集 ≥10 帧」与「值:帧 1:1」两条实测约束（否则 `checkConsistency` 会提示）。

## 4.8 真机反馈修正（2026-12-05）：普通样式面**必须带预览块**

### 现象
用户真机反馈：**切换样式 → 手表重启**。发生在 S5 的「新增样式3」产物
（4 面：样式1 常显 / 样式1 息屏 / 样式2 / 样式3）。

### 证据（本仓库实测，A 级）

把 6 个 160B 样本按面逐个列出来，规律是**一边倒**的：

| 样本 | `+0x9C` | 预览块 |
| --- | ---: | --- |
| `sample1` / `sample2` / `sample3` / `ext-01` | 0 / 1 | **有（326×326）** / 无 |
| `ext-02` | 0 / 1 / 0 | **有（326×326）** / 无 / **有（464×464）** |
| `ext-05` | 0 / 1 / 0 | **有（326×326）** / 无 / **有（464×464）** |

→ **6/6 个普通样式面（`+0x9C=0`）都带预览块；所有 AOD 面（`+0x9C=1`）都没有。**

而 S5 初版的「新增样式3」产物是 4 面 / face3 预览指针 = **0** —— 与全部实测样本唯一的结构性偏离。
「切换样式」正是需要给每个样式取缩略图的时机，取到 0 偏移即解引用空块 → 崩溃/重启。

### 修复
- `PackageModel.addStyleFace`：新增**普通样式面**（`indexField=0`）时，
  **继承源面的预览块**（`setSecondaryPreview`，独立字节副本；导出时该面 `+0x04` 指向它）。
- 同时把新面的 `+0x00`（背景色 `0x80RRGGBB`）改为**跟源面走**（不同主题可以有不同的 bgColor，
  原先误抄 face0 的）。
- 回归锁：`MultiStyleTest#everyNormalStyleFaceHasPreviewAndAodHasNone`（6 个样本逐面断言）
  + `addStyleOnExt05YieldsFourConsistentFaces` 断言新面预览块尺寸 = 源面 464×464。

### 修复后实测（`out/s5-ext05-style3.bin`）

| face | 名字 | `+0x9C` | 预览 |
| ---: | --- | ---: | --- |
| 0 | 样式1 | 0 | 326×326 |
| 1 | 样式1 | 1 | 无 |
| 2 | 样式2 | 0 | 464×464 |
| 3 | 样式3 | 0 | **464×464（新）** |

长度 1 557 511 → **1 774 531 B**（+216 332 = 新样式的 464×464 预览块）；
`vfc verify` = `images=26 ok=26 bad=0`；`+0x1E` 仍 0x47，`+0x1C=4`。

### 仍未定案（C 级）
- **多普通样式的面顺序**：样本最多 2 个普通样式（`N1,A1,N2`）。3 个普通样式时新面应追加在末尾，
  还是插在「某个 AOD 之后」——**没有样本**，属 C 级。若修复后仍重启，下一步就试这一项。
- AOD 面是否需要对应的 `aod-preview.png`/预览块：样本里全部为 0，暂按「不需要」。

