# 参考资料清单与可用度（Vela 格式逆向资料）

> ⚠ **2026-12-04 口径更新**：`vendor/VelaWatchFaceEditor` 的角色从「参考实现」**升为「产品基座」**（本项目已 fork 到 `app-web/`，见 [`architecture.md`](../architecture.md) ADR-02）。
> §1 的资料清单、§5 的覆盖矩阵、§3 的事实结论**仍然有效**；§4.1 的「只取事实不取代码」纪律已按新架构改写。
> 旧 Kotlin 实现已归档，本文里「Kotlin / Python 独立实现」的表述按 [`migration.md`](../archive/migration-2026-12.md) 的现状读。

> 用途：把「我们到底有哪些外部资料、能解哪条规则缺口、哪些不能碰」一次写清，供后续开发直接查。
> 配套：[feature-inventory.md](../archive/feature-inventory-kotlin-2026-12.md) §21 的 R-01…R-15 规则缺口编号；[external-sources.md](external-sources.md) 的许可证判定。
> 核实日期：2026-12-04。**本轮只读不写代码**，文档里的结论尚未落到实现。

---

## 0. 一条决策（本文档的前提）

> **本项目只产出裸 `resource.bin`，不产出 zip 表盘包。**

理由（本轮核实得到的事实，见 §3.7）：

1. 社区通行装机方式是「裸 bin + AstroBox」，不是 zip；
2. 现有唯一许可证兼容的参考实现（`vendor/VelaWatchFaceEditor`）也只「编译 BIN」，不封 zip；
3. zip 封装层的 `hashCode`（3×sha256）、`capability.json`、`description.xml`、`preview/preview.png` 系列
   **没有任何外部资料可对照**，社区也没人逆过 —— 属纯自研黑洞；
4. 它的收益只在「上架/分发」，而当前阶段的验证对象是「手表认不认这个表盘」，裸 bin 已经够。

**因此 `feature-inventory.md` 里 §14 的 Z-01…Z-07、X-09 从「未实现」改为「明确不做」**（⏸），
不是推迟，是**取消这个目标**。若将来要上架分发，再单独立项重估。

---

## 1. 已有资料在哪（`vendor/VelaWatchFaceEditor/`，已入库）

来源：[VelaWatchFaceEditor](https://github.com/YULIANGMAX/VelaWatchFaceEditor)（GPL-3.0，284 文件 / 3.5 MB，
2026-12-02 完整引入，义务已履行见 [vendor/.../SOURCE.md](../../vendor/VelaWatchFaceEditor/SOURCE.md)）。

| 资产 | 规模 | 能解什么（对应我们的缺口编号） |
| --- | --- | --- |
| `docs/resource-bin-format.zh-CN.md` | 14 KB | 头布局、`0x40` 条目、**组合标志 `+0x1E` 的位公式**（R-01 / F-03） |
| `docs/manifest-xml-format.zh-CN.md` | **32 KB** | XML 节点/属性/坐标空间/表达式；**`Theme` 与 normal·AOD 关系**、Pointer/Arc/Line 属性、`endingStyle`（R-02/R-05/R-06/R-07/R-11） |
| `docs/device-definition-spec.zh-CN.md` | 5.8 KB | 设备定义 schema：`display`、`binary.header.size/combinationFlagsBase/fixedFields`、`resourceEncoding`、`dataSources`（R-15） |
| `docs/format-definition-spec.zh-CN.md` | 2.9 KB | XML 属性规约与语义检查边界 |
| `docs/image-encoding-research.zh-CN.md` | 6.4 KB | **WuQuant 调色板 + Floyd–Steinberg 抖动**（我们的 Quantizer 是否对齐） |
| `docs/architecture.zh-CN.md` | 3.5 KB | 三层解耦（与我们的 app/core-format 分层可对照） |
| `src/app/device-definition/devices/*.json` | **16 个文件** | 16 款机型的完整定义：O62 / N62 / N62S / N65 / N65A / N65B / N66 / N67 / M65 / M65A / M66 / M67 / O65 / O66 / L61 / P65（R-15） |
| `src/app/device-definition/data-sources/vela.json` | 167 行 | **166 条数据源编码**（`timeHour="0811"` …），与我们 `SourceNames` 的 166 码表同源（R-04） |
| `src/app/device-definition/device.schema.json` | — | 设备定义的结构校验（可作为我们 `devices.json` 的对齐模板） |
| `examples/Simple` | — | 纯 XML 声明式数字表盘（数字时钟/步数/心率/睡眠/电量/天气/跳转/Flex 排版） |
| `examples/FLUX` | — | **LVGL + Lua 动效表盘**（`dataman` 数据总线、`Anim`、Q24.8 定点数）—— 我们完全没有的类别 |
| `src/README.md` | — | 构建/调试、16 款设备清单 |

> 注意：`vendor` 是**参考实现**，不是我们的产品代码。既有纪律是「**只取事实，不取代码**」（见 §4）。

---

## 2. 本轮上网核实到的（本地没有的部分）

| 来源 | 内容 | 可否用 |
| --- | --- | --- |
| [BandBBS 资源页 #8620](https://www.bandbbs.cn/resources/8620/) | 项目全貌、v0.3.0 更新（ADB 一键部署 / PNG·JPG→`.rle`·`.bin` 转换 / `_lua` 目录 / Simple·FLUX 示例 / 原生 rle·bin 预览） | 仅查证，不复制正文 |
| [VelaDeviceEmulator](https://github.com/YULIANGMAX/VelaDeviceEmulator) | **Vela 设备模拟器**：AIoT IDE 模拟器魔改版，QEMU + nuttx 固件 + 16 机型皮肤（如 band 10 212×520）+ 内置 ADB + 自动按 `hw.lcd.shape` 判圆屏/矩形触摸 | ⚠️ 见 §4.3 **不入库** |
| [Mi8WfBinTool](https://github.com/zhy8388608/Mi8WfBinTool) | 小米手环 8 表盘 bin 解包/打包 | 许可证未核实 → 暂不取 |
| [m0tral/EasyFace](https://github.com/m0tral/EasyFace) | 多机型小米表盘编辑器（另一套实现） | 许可证未核实 → 暂不取 |
| [Zepp OS 表盘文档](https://docs.zepp.com/docs/watchface/index/) | Amazfit/Zepp OS 表盘体系 | **体系不同**，不可移植，仅查证 |

**模拟器的意义**：它能在 PC 上跑真实固件并渲染表盘 —— 这是目前唯一能**替代真机验证**的路径
（对应 `feature-inventory.md` Q-06 与「能验」缺口）。限制：`windows-x86_64`，需 Windows PC；作者明说
「不同型号只改屏幕与设备配置，不会获得对应机型真实固件，内部应用错位属正常」。

---

## 3. 七条关键发现（有一条会改现有代码语义）

### 3.1 `+0x1E` 是 u16「组合标志」，不是单一 `aod_flag` ⚠️

`resource-bin-format.zh-CN.md`（第 44 行）原文公式：

```
0x1E | 2 | u16 | 组合标志（combinationFlags）：
      设备基础值 | (存在 Slot / 存在配色 / 普通主题 > 1 ? 0x02 : 0) | (存在 AOD ? 0x04 : 0)
```

配合 `device-definition-spec` 的 `binary.header.combinationFlagsBase`（写入 `0x1E` 的**设备基础标志**，
O62 = `0`，编译器只在其上叠加「配色/Slot、多普通样式、AOD」）：

- 我们样本里的 `+0x1E` = `0x24` / `0x26` / `0x46` / `0x67`（`devices.json` 的 `blank._todo` 已记录）
  → **高位（`0x20`/`0x40`/`0x60`）不是 AOD，而是不同固件的设备基础值**；bit2 = 有 AOD；bit1 = 有 Slot/配色/多普通样式
- **后果**：我们现在把 `+0x1E` 当**一个整数整体写回**（`setAodFlag`），
  会**覆盖掉「多普通样式 / Slot / 配色」这几个位** —— 这不是「没写」的问题，是**写错**的问题
- **正确做法**：按位叠加/清除，`combinationFlagsBase` 来自 profile，AOD 只动 bit2
- **我方实测（A 级）**：7 个样本逐一对位完全吻合（表见 [format-notes.md](../format/format-notes.md) §4.4 与
  [p10-flag-semantics.md](../format/p10-flag-semantics.md) §1.1）—— 结论已定稿，实施方案在 p10

### 3.2 `+0x9C`：~~「主题（样式）序号」~~ → **S5 定案：160B 面块里是「样式内子面号」**

`manifest-xml-format` §7.1：一个 `Theme` 表示一种表盘外观，`type` ∈ `normal` / `AOD`；
一个表盘可以包含**多个普通样式**与对应的息屏样式。

对照实测 `ext-02.bin`（3 面，面名 `样式1 / 样式1 / 样式2`，`+0x9C` = **0 / 1 / 0**）：

| 面 | 名字 | `+0x9C` | 合理解释 |
| ---: | --- | ---: | --- |
| face0 | 样式1 | 0 | 样式1 的 normal |
| face1 | 样式1 | 1 | 样式1 的 AOD |
| face2 | 样式2 | 0 | 样式2 的 normal |

→ 我们之前把 `+0x9C` 当 `face_index`（"正常等于 index"）**是错的**；它等于 index 只因多数包每样式一面。
→ **S5 已定案**（把「面块长度」纳入对照后矛盾消失，详见 [format-notes.md](../format/format-notes.md) §4.5.5
  与 [p10-flag-semantics.md](../format/p10-flag-semantics.md) §1.3/§2.2）：

| 面块布局 | `+0x9C` 是什么 | 取值 |
| --- | --- | --- |
| **160B** | 独立 u32 = **样式内子面号** | 常显 `0` / 息屏 `1`（6 个面一致 + `ext-04/editor.config.json` 的 `themes[]` 面序对齐） |
| **176B** 变体 | 落在 72B 名字字段内部 = **恒 0 的填充，不是字段** | `ext-03` / `ext-04`（= iOS桌面2）的 `0/0` 就是这么来的 |

→ 写回口径：160B 原样保留（新增常显面写 0、克隆出的息屏面写 1）；176B 一律不碰。

### 3.3 Theme 的三种组合（解释 `face_count`）

`manifest-xml-format` §7.1 给出三种：

1. 只有一个或多个普通样式，**不提供 AOD**；
2. 一个或多个普通样式，**共用一个 AOD**；
3. **每个普通样式各有一个 AOD**（普通样式数 = AOD 数）。

→ 这解释了「`face_count` 可以是 1/2/3/4…」以及「为什么 face1 名字可能和 face0 同名」。

### 3.4 Widget 的 flex / args / editBox 全字段有名有义（解 R-05）

`devices/O62.json` 的 `manifest.attributes.Widget` 允许列表：

```
name, widgetName, groupType, jumpApp, args, w, h, editBox, preview,
flex_direction, justify_content, align_content, align_items, gap
```

`Widget/Item` = `ref, x, y`。→ 我们 C 级只读的「未知尾部」大概率就是这组 flex 属性 + `args`。

### 3.5 DataItem 六个子类型的属性名全公开（解 R-06 / R-07）

同一个 `O62.json` 的 `attributes` 里，逐类列出了官方属性名（括号内为我们此前的空白）：

- `DataItemText`：`fontId, fontSize, fontWeight, color, opacity, letterSpace, lineSpace, longMode, style, string, radius, verticalAlign, startAngle, span`（+ `DataItemText/Content@source`）
- `DataItemImageNumber`：`align, renderRule, parameter, rotation, ref, totalDigits, decimalDigits, leadingZero, trailingZero, decimalOffsetX, space, unitIcon`（**与我们已实现的一致，交叉验证成功**）
- `DataItemImageValues`：`ref` + `Param@value`
- `DataItemPointer`：`valueStart, valueStartSource, valueRange, valueRangeSource, pivotX, pivotY, angleStart, angleRange`（**我们此前完全没有这些名字**）
- `DataItemArcProgressBar`：`bg, endingStyle, indicatorImage, barRadius, barWidth, indicatorRadius, angleStart, angleRange …`
- `DataItemLineProgressBar`：`startX, startY, endX, endY, barWidth, offsetX, offsetY, endingStyle …`

另：`endingStyle` 编译时写进「Type `0x22` 载荷 `+0x10` 的 bit0」（其 type 编号体系与本项目不一致，
**取事实前必须先用我们自己样本核对 type 字节**，不要直接套它的编号）。

### 3.6 Slot（type 8）的语义（解 R-11）

`attributes`：`Slot` = `name, type, movable`；`Slot/Item` = `ref`；`Slot/Position` = `x, y`。
→ 我们有 15 条 Slot 实例（`ext-03` 7 条 + `iOS桌面2` 8 条），此前文档误记为「样本无」。

### 3.7 装机用裸 bin，不用 zip（见 §0 决策）

BandBBS 使用指南：「编译BIN，保存在项目文件夹里 → 用你喜欢的方式安装到手表里（比如 AstroBox）」。
参考实现**不封 zip**，其 `description.xml` 只是被**读取**（取 `deviceType`），不生成。

### 3.8 附带：`_preview` / `_widget` 目录用于生成预览图

BandBBS 概述：「`_preview` 和 `_widget` 是用来生成表盘预览图的，别动它」。
→ 这条只对 zip/preview 生成有用；**既然不做 zip，暂不追这条**（记在这里备查）。

---

## 4. 合规处置（本项目 GPL-3.0-or-later）

### 4.1 上游参考实现：已入库，义务已履行

- 上游 [VelaWatchFaceEditor](https://github.com/YULIANGMAX/VelaWatchFaceEditor) 为 **GPL-3.0**，与本项目
  **GPL-3.0-or-later 兼容**；已完整引入 `vendor/`，保留 LICENSE 全文、保留原作者版权声明、
  在 `SOURCE.md` 标注本项目改动。
- **纪律已更新（2026-12-04）**：本项目**选择 fork 上游作为产品基座**（`app-web/`），因此：
  1. 每个改过的文件头部必须标注「修改自 VelaWatchFaceEditor + 日期 + 内容」；
  2. 产品目录内保留 `LICENSE` 与 `MODIFICATIONS.md`；
  3. 整体仍按 GPL-3.0-or-later 分发，发布 APK 时同步提供对应源码；
  4. `vendor/VelaWatchFaceEditor/` 保持纯净快照，任何人不得改，只用于 diff 与署名。

### 4.2 引用其文档的写法（避免版权与「把反推当官方」两类风险）

1. **只引用事实**：字段名、偏移、公式、位定义 —— 不整段复制其文档正文；
2. **每处引用标三件**：来源文件名（如 `resource-bin-format.zh-CN.md`）+ 上游仓库链接 + **性质声明**
   （上游自己写明「AI 辅助逆向反推，非小米官方文档」）；
3. **级别不因引用而升**：引用只是「线索」，进我们文档时仍按 A/B/C 标，**没有我们自己样本验证就还是 C**。

### 4.3 模拟器：**不入库、不分发、不进 APK**

`VelaDeviceEmulator` 里含**厂商固件的二进制补丁**（`nuttx`、`qemu-system-armel.exe`）：

- 这些固件/宿主程序的版权归厂商，**不是该仓库作者能授权的**；
- 该仓库**没有随附清晰的开源许可证** → 按 [external-sources.md](external-sources.md) §5 判定规则，**按「无许可」处理**；
- 结论：**只作为「用户在自己 Windows PC 上本地调试」的第三方工具提及**，
  **不引入仓库、不打包、不在 App 内调用、不重新分发任何其文件**。

### 4.4 其他

| 来源 | 处置 |
| --- | --- |
| Mi8WfBinTool / EasyFace | 许可证未核实 → **暂不取**；要用先补登记 |
| Zepp OS 官方文档 | 体系不同 → 仅查证，不复制 |
| BandBBS 帖子 | 社区内容 → 仅查证，不复制正文；其「16 机型」「v0.3.0 更新」等事实可引用并注明 |
| AstroBox（AGPL-3.0） | **代码绝不取**；只在文档里作为「用户自己装的第三方工具」提及 |

### 4.5 本项目对外承诺（与合规相关，别忘）

- App 内「关于页」已声明：不联网、不内置厂商素材、不含反编译产物、GPL-3.0 源码可取得。
- 因此：**本文档里的任何外部资料都不得被塞进 APK 资源**（除 `LICENSE` / `third-party.json` 这类已有合规文件）。

---

## 5. 覆盖矩阵：哪份资料解哪条缺口

| 缺口（feature-inventory §21） | 主要资料 | 状态 |
| --- | --- | --- |
| R-01 面/样式/子面语义 | `resource-bin-format.md`（组合标志）+ `manifest-xml-format.md` §7 | **多半有答案**：`+0x1E` 已定案（A 级）；`+0x9C` 仍矛盾（§3.2）→ 方案见 p10 |
| R-02 `editor.config.json` schema | `manifest-xml-format.md`（字段同构，可作翻译字典） | **强线索**（需自己做字段映射） |
| R-03 全局配色 `colorGroupTable` | `O62.json` 的 `Watchface@recolorTable/colorGroupTable`、`Theme@bgColor/bg/fg` | **强线索** |
| R-04 数据源码表（166） | `data-sources/vela.json`（166 条全表） | **有直接答案** |
| R-05 Widget flex/editBox/args | `O62.json` `attributes.Widget` | **有直接答案** |
| R-06 Text 语义 | `O62.json` `attributes.DataItemText`（22 个属性） | **强线索**（需对照载荷） |
| R-07 Pointer/Arc/Line | `O62.json` 三组属性名 | **强线索**（需对照载荷） |
| R-11 Slot（type 8） | `O62.json` `attributes.Slot*` | **强线索**（15 条实例在手） |
| R-15 多机型 | 16 个 `devices/*.json` | **有直接答案**（画布/圆角/头字段/编码） |
| 量化/抖动对齐 | `image-encoding-research.md`（WuQuant + Floyd–Steinberg；`O62.json` 亦写 `floyd-steinberg`） | **有直接答案** |
| R-08/R-09/R-10 zip 相关 | —— | **不再需要**（§0 决策） |
| R-12 type 4/5/6/1 | —— | 仍缺（**除 Lua/LVGL 表盘**外无样本；FLUX 属另一体系） |
| R-13 `safe_inset` | `O62.json` 只给 `cornerRadius: 233` | **仍缺**（遮挡半径非圆角） |
| R-14 隐藏记录 0x0A/0x0B | —— | **仍缺**（建议直接删掉这条无证据说法） |

---

## 6. 资料与我们的三处冲突（**开工前必须先裁决**）

| # | 项 | 参考实现说 | 我们现在说 | 处理建议 |
| ---: | --- | --- | --- | --- |
| 1 | **O62 画布尺寸** | `display: 466 × 466`，`cornerRadius: 233`（即半圆） | `devices.json` `diameter: 464` | 两值都只有「观测级」证据；建议以**我们 `resource.bin` 预览块/样本实测**为准，并把另一值记进 `_todo`。**未裁决前不改画布** |
| 2 | **头 `+0x0A`** | `fixedFields` 写 `uint8 = 1` | `format-notes §3.4` 实测 **0**（3 样本） | 我们已经仲裁过（实测 > 反推）；保留 0，并注明参考实现对应更新固件 |
| 3 | **O62 机型名** | `Xiaomi Watch S4` | `小米手表 4 / S4 / S4 eSIM` | 同一编码，取我们的更全写法即可 |

**一致项（好消息）**：`+0x06 = 1`、`+0x10 = uint32le 0x800`、头 168 B、魔数 `5AA53412` —— 与我们的
`devices.json blank` 段**完全对得上**，说明空白包常量基本正确。

---

## 7. 建议的读取顺序（下次开工照这个读）

1. `docs/resource-bin-format.zh-CN.md`（14 KB）—— 先把**组合标志 `+0x1E` 按位**这件事吃透
2. `docs/manifest-xml-format.zh-CN.md` §7（`Theme` / Layout / 多 normal + AOD）
3. `src/app/device-definition/devices/O62.json`（我们机型的官方式定义，298 行）
4. `src/app/device-definition/data-sources/vela.json`（166 条源码，对标我们 `SourceNames.kt`）
5. `docs/device-definition-spec.zh-CN.md` + `device.schema.json`（多机型的模板）
6. `docs/image-encoding-research.zh-CN.md`（量化/抖动对齐）
7. `examples/Simple/manifest.xml`（对照我们 7 个样本的字段）
8. （需要动「能验」时）看 [VelaDeviceEmulator](https://github.com/YULIANGMAX/VelaDeviceEmulator) 的 README，
   **但只在自己的 Windows PC 上用，不入库**（§4.3）

---

## 8. 变更记录

| 日期 | 变更 |
| --- | --- |
| 2026-12-04 | 补 `+0x1E` 我方实测佐证（A 级）与 `+0x9C` 矛盾结论，全部方案落到 [p10-flag-semantics.md](../format/p10-flag-semantics.md) |
| 2026-12-05 | S2 把 §3.5/§3.6 的属性名逐条落到 [payload-field-map.md](../format/payload-field-map.md)（偏移/宽度/缩放/长度公式）；`+0x9C` 由「矛盾」改判为「160B 面块＝样式内子面号、176B 变体＝名字填充」（format-notes §4.5.5） |
| 2026-12-04 | 首版：登记 `vendor` 内 6 篇规范 + 16 设备 JSON + 166 数据源 + 2 示例；新增 `VelaDeviceEmulator` 等 5 个外部来源；固化「只出裸 bin、不做 zip」决策；列出 8 条关键发现、3 处冲突、合规处置 |
