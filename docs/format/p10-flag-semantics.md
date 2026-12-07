# P10 方案：`+0x1E` 组合标志（按位）与 `+0x9C` 面块 u32（语义未定）

> **性质：方案 + 已实施记录**。§2.1（`+0x1E` 按位）与 §2.2（`+0x9C` 定案口径）**已在 S5 落到代码**；
> 实施结果见 §2.4 与 [HANDOFF.md](../HANDOFF.md) §8.5 的 S5 行。
> 关联：[reference-inventory.md](../compliance/reference-inventory.md) §3.1/§3.2 · [format-notes.md](format-notes.md) §4.4 ·
> [feature-inventory.md](../archive/feature-inventory-kotlin-2026-12.md) 的 F-03 / F-05 / F-09 / Q-12。
> 目标：把「现在一写就会写错」的那处改对，同时**不把没有证据的推断写成事实**。

---

## 0. 一句话结论

| 项 | 结论 | 级别 |
| --- | --- | --- |
| `+0x1E`（u16，**组合标志**） | **定案**：只准动 bit1 / bit2，其余位（固件基础值）原样保留 | **A（7 样本逐一对位 + 外部公式一致）** |
| `+0x9C`（u32） | **S5 定案**：**160B 面块**里是「样式内子面号」（0=常显 / 1=息屏）；**176B 变体**里它落在 72B 名字字段内部，是恒 0 的填充、不是字段 | **B（6 个 160B 面一致 + 工程语义对齐）/ A（176B 的算术归属）** |

> 现状缺陷（P9 遗留）：`setAodFlag(value)` 把 `+0x1E` 当**一个整数整体覆盖** → 会把
> 「Slot / 配色 / 多普通样式」位和厂商基础位一起抹掉；而且 App **从未调用**它（文案却说写了）。

---

## 1. 证据

### 1.1 `+0x1E` 实测（7 个样本，2026-12-04）

| 样本 | faces | `+0x1E` | bit1 `0x02` | bit2 `0x04` | 其余位 | 判据（为什么这么解） |
| --- | ---: | ---: | ---: | ---: | ---: | --- |
| `samples/O62/sample1.bin` | 2 | `0x24` | 0 | 1 | `0x20` | 面名只有「样式1」、无 type 8 |
| `samples/O62/sample2.bin` | 2 | `0x24` | 0 | 1 | `0x20` | 同上 |
| `samples/O62/sample3.bin` | 2 | `0x24` | 0 | 1 | `0x20` | 同上 |
| `samples/O62/third/ext-01.bin` | 2 | `0x24` | 0 | 1 | `0x20` | 同上 |
| `samples/O62/third/ext-02.bin` | **3** | `0x26` | **1** | 1 | `0x20` | 无 Slot，但面名有「样式1」「样式2」→ **普通样式 > 1** |
| `samples/O62/third/ext-03.bin` | 2 | `0x46` | **1** | 1 | `0x40` | **7 条 type 8（Slot）** |
| `samples/O62/third/ext-04/resource.bin` | 2 | `0x67` | **1** | 1 | `0x60` + bit0 | **8 条 Slot**；另有 `0x01` 位 |

**读法**：`0x24 & 0x02 == 0`（单样式）→ `0x26`/`0x46`/`0x67` 全为 1（有多样式或 Slot）——
**bit1 的开关恰好只在这三个样本上出现**，而它们各自都满足「Slot 或 样式 > 1」。
**所有样本 bit2 = 1**（都带 AOD 面）。

### 1.2 外部对齐（只取事实，不取代码）

- `vendor/VelaWatchFaceEditor/docs/resource-bin-format.zh-CN.md:44` 的公式：
  `设备基础值 | (存在 Slot / 存在配色 / 普通主题 > 1 ? 0x02 : 0) | (存在 AOD ? 0x04 : 0)`
- `vendor/.../devices/O62.json`：`binary.header.combinationFlagsBase = 0`，
  注释口径「编译器只在其上叠加配色/Slot、多普通样式和 AOD 标志」

→ 两条与我们 7 个样本的位分解**完全一致**，故升为 A 级；但**高位基础值仍只来自样本**（不同固件不同：
`0x20` / `0x40` / `0x60` 三族），不允许当常量。

### 1.3 `+0x9C` 的矛盾已被「面块长度」解释掉（S5 定案）

旧表把 7 个样本的 `+0x9C` 摆在一起会自相矛盾（同名两面既有 `0/1` 也有 `0/0`）。
把**面块长度**纳入对照后矛盾消失：

| 样本 | 面块长度 | 面名 | `+0x9C` |
| --- | ---: | --- | ---: |
| `sample1` / `sample2` / `sample3` / `ext-01` | **160** | 样式1 / 样式1 | 0 / **1** |
| `ext-02` | **160** | 样式1 / 样式1 / 样式2 | 0 / **1** / 0 |
| `ext-05` | **160** | 样式1 / 样式1 / 样式2 | 0 / **1** / 0 |
| `ext-03` | **176** | 样式2 / 样式2 | 0 / 0 |
| `ext-04/resource.bin`（= zip 里的「iOS桌面2」） | **176** | 样式1 / 样式1 | 0 / 0 |

- **160B 面块**：`+0x58..+0x9B` = 68B 名字区，`+0x9C..+0x9F` 是**独立 u32**，取值就是
  「该样式内的子面号」：**常显 0 / 息屏 1**（6 个面一致 + `ext-04/editor.config.json` 的
  `themes[] = [{样式1, normal}, {样式1, AOD}]` 面序对齐）；
- **176B 变体**：块内多 16B extra（`+0x58..+0x67`），名字区变成 `+0x68..+0xAF`，
  于是 `face_at + 0x9C` = **名字区第 52 字节** → 恒 0 填充。
  `ext-03` / `ext-04`（= iOS桌面2，同一份 `resource.bin`，599332 B）的 `0/0` 就是这么来的
  —— **旧口径把它们当「反例」，其实是读到了名字填充**。

→ 三件结论：

| # | 结论 | 级别 |
| ---: | --- | --- |
| 1 | 160B 面块里 `+0x9C` = 样式内子面号（0=常显 / 1=息屏），**不能当 face index / theme index** | B（6 面一致 + 工程语义） |
| 2 | 176B 变体里 `+0x9C` 是名字块填充，**不是字段**（写 0 无害、写面号会破坏名字区） | A（算术可证） |
| 3 | 写回口径：160B 原样保留；新增常显样式写 0、克隆出的息屏面写 1；176B 一律不碰 | — |

## 2. 方案

### 2.1 `+0x1E`（定案，可直接实施）

**新类型** `CombinationFlags` —— 本节只定**位语义**（格式真值）。原 Kotlin `core-format` 模块**已本地归档、不入库**，公开仓库内没有该模块目录；现行产品实现是 TS（`app-web/`），位语义以本节为准：

```kotlin
object CombinationFlags {
    const val SLOT_OR_COLOR_OR_MULTI_THEME = 0x02
    const val AOD_PRESENT = 0x04
    const val KNOWN_MASK = 0x06
    fun has(flags: Int, bit: Int): Boolean
    fun aodPresent(flags: Int): Boolean
    fun slotOrColorOrMultiThemePresent(flags: Int): Boolean
    fun set(flags: Int, bit: Int, on: Boolean): Int   // 只改已知位，其余位保留
    fun describe(flags: Int): String                  // 未知位单独标「基础位」，不解释成事实
}
```

**模型层**（`PackageModel`）：

| 现在 | 改为 | 理由 |
| --- | --- | --- |
| `var aodFlag: Int` | `var combinationFlags: Int` | 名字就是错的（不是 AOD 标志） |
| `fun setAodFlag(value: Int)` | **删除** | 整体覆盖 = 会抹掉其它位 |
| — | `fun setAodPresent(on: Boolean)` | 只动 bit2 |
| — | `fun setSlotOrColorOrMultiThemePresent(on: Boolean)` | 只动 bit1 |
| — | `fun hasAod()` / `hasSlotOrColorOrMultiTheme()` / `describeCombinationFlags()` | UI 与 warning 用 |

**读侧**（`Package`）：`aodFlag` → `combinationFlags`，并保留一个 `@Deprecated` 的 `aodFlag` 别名
（`ReplaceWith("combinationFlags")`），让旧调用点编译期就被告知。

**profile**：`BlankSpec.aodFlag` → `combinationFlagsBase`（**JSON 键 `aod_flag` 不变**，只改 Kotlin 字段名与注释）。

**写回**：保留现有「与文件头现值不同才写」的保护（这是 golden 逐字节不变的前提）；
warning 文案从「语义未验证（C 级）」改为「已按位改写，其余位原样保留」。

**不动的东西**：`+0x10` 的 `aodFlag1` 字段名同样错（它是 fixed `0x10`），但**不在本方案范围**，另立一项。

### 2.2 `+0x9C`（S5 定案口径）

| 项 | 决定 |
| --- | --- |
| 字段名 | 保留 `indexField`、`FaceModel.indexField`（历史命名，不改以免破坏冻结签名） |
| 语义 | **160B：样式内子面号（0=常显 / 1=息屏）**；176B：名字块填充（不是字段） |
| 写回 | 160B 原样保留；`setFaceIndex` 只允许写 0/1，且只对 160B 生效（176B 直接拒绝） |
| 新增面 | 常显样式写 0；从息屏面克隆出的一面写 1 |
| 新增（只读展示） | `PackageModel.themeGroups()` / `themeIndexOf(face)`：按面名聚合，UI 只展示 |
| 明令禁止 | 不得据 `+0x9C` 推断「哪个主题是 AOD」以外的语义（样式序号仍要看面名分组） |

`ThemeGroup` 是纯展示视图：`class ThemeGroup(val name: String, val faces: List<Int>)`，
聚合规则「同名面按首次出现顺序合并」。

### 2.3 App 行为（修 P9 遗留的真 bug）

`EditorState.setAodEnabled`：

- 启用：`cloneFace(0,1)` 之后 **`model.setAodPresent(true)`**
- 停用：清空 face1 之后 **`model.setAodPresent(false)`**
- **撤销/重做必须一起走**：四条路径（启用 / 撤销 / 停用 / 重做）统一用
  「`value != null` ⇔ 目标态有 AOD」→ `model.setAodPresent(value != null)`
- UI 文案同步：「表盘信息」与「AOD 弹窗」都不再写「写 aod_flag」，改为「置 +0x1E 组合标志的 AOD 位」

> 注意：**启用/停用仍只允许 `faceCount=2` + 160B 面块**（clone 的限制不变）；
> 但**改标志位本身**不要求 2 面（只动 2 个 bit，对 3 面安全）。

---

## 3. 影响面

| 文件 | 改动 | 风险 |
| --- | --- | --- |
| `core-format/.../CombinationFlags.kt` | **新增** | 低 |
| `core-format/.../PackageWriter.kt` | 字段改名、删 `setAodFlag`、加 3 个按位 API、`themeGroups`、toBytes warning、blank 赋值 | 中（golden 依赖「不同才写」） |
| `core-format/.../Container.kt` | `ParsedPackage`/`Package` 字段改名 + 注释 | 低 |
| `core-format/.../Profile.kt` | `BlankSpec.aodFlag` → `combinationFlagsBase` | 低 |
| `app/.../state/EditorState.kt` | 启停时置/清位（含撤销四条路径） | 中（撤销必须成对） |
| `app/.../ui/props/WatchInfoPanel.kt`、`ui/editor/EditorScreen.kt` | 文案 | 低 |
| 测试：`BlankPackageTest` / `AodFaceTest` | 旧 API 调用点改写 | 低 |

**golden 约束**：未编辑的包 `combinationFlags == 文件头现值` → 不写 → 4 个 golden **必须逐字节不变**。

---

## 4. 验收标准

1. `core-format-test` 全绿（当前 117，预期 +6~8 条新测试）。
2. **golden 4 逐字节不变**（`GoldenTest` 写死的 SHA-256 全过）。
3. 新增测试至少覆盖：

| # | 用例 | 断言 |
| ---: | --- | --- |
| 1 | 7 个样本的 `+0x1E` 位分解 | 表格 §1.1 逐行断言（A 级证据固化进测试） |
| 2 | 只动 bit2 | `0x24` → `setAodPresent(false)` → `0x20`；其余位不变 |
| 3 | 只动 bit1 | `0x24` → `setSlotOrColorOrMultiThemePresent(true)` → `0x26` |
| 4 | 3 面包改位不抛 | `ext-02` 的 `0x26` → 清 bit2 → `0x22`，`toBytes` 成功且幂等 |
| 5 | 非法位被拒 | `CombinationFlags.set(0x24, 0x01, true)` → `IllegalArgumentException` |
| 6 | 导出往返 | 改位后 `toBytes` → `Package` → 值一致 |
| 7 | theme 分组只读 | `ext-02` → `[样式1:[0,1], 样式2:[2]]`；`sample1` → `[样式1:[0,1]]`；`ext-03` → `[样式2:[0,1]]` |
| 8 | 未改动不写 | 加载后直接 `toBytes` 与原文件逐字节相同（继承 P7 用例） |

4. `vfc verify` / `vfc rebuild` 对新产物 bad=0（若产出新样本文件）。

---

## 5. 明确不做

| 项 | 原因 |
| --- | --- |
| 按 `+0x9C` 推断 AOD / theme 编号 | 证据自相矛盾（§1.3） |
| 允许 `faceCount=3` 的 cloneFace | 3 面的 ref/资源复制尚未验证（G2） |
| 把 `+0x1E` 高位当格式常量 | 三族基础值（`0x20`/`0x40`/`0x60`）只来自样本 |
| 改 `+0x10`（`aodFlag1` 命名也错） | 另案，避免一次改两处语义 |

---

## 6. 为什么先写文档

这件事**不是实现能力问题，是语义正确性问题**：`+0x1E` 按位改错会静默破坏多样式/Slot 标志，
`+0x9C` 猜错会把主题结构写乱——两者都**不会在测试里报错**，只会在真机上表现为「样式切换没了」。
所以先把证据、方案、验收写死，再动代码。

### 2.4 S5 实施结果（2026-12-05）

| # | 落地 | 文件 |
| ---: | --- | --- |
| 1 | `CombinationFlags`（`has`/`aodPresent`/`slotOrColorOrMultiThemePresent`/`set`/`baseBits`/`describe`；`set` 只接受 bit1/bit2，其它位抛 `IllegalArgumentException`） | `core-format/.../CombinationFlags.kt`（新增） |
| 2 | `PackageModel.aodFlag` → `combinationFlags`；**删除** `setAodFlag`；新增 `setAodPresent` / `setSlotOrColorOrMultiThemePresent` / `hasAod` / `hasSlotOrColorOrMultiTheme` / `describeCombinationFlags` / `themeGroups` / `themeIndexOf` | `PackageWriter.kt` |
| 3 | `Package.aodFlag` → `combinationFlags`，保留 `@Deprecated` 别名 | `Container.kt` |
| 4 | `BlankSpec.aodFlag` → `combinationFlagsBase`（**JSON 键 `aod_flag` 不变**） | `Profile.kt` |
| 5 | App 四条路径（启用/撤销/停用/重做）统一 `model.setAodPresent(value != null)` | `app/.../state/EditorState.kt` |
| 6 | UI 文案改准确（「按位置 +0x1E 的 bit2」而不是「写 aod_flag」）；「表盘信息」新增「样式（面）」区块 | `WatchInfoPanel.kt`、`EditorScreen.kt`、`LayersPanel.kt` |
| 7 | **多样式**：`addStyleFace`（深拷贝 + 引用重指 + 自动维护 bit1）/ `removeStyleFace` / `insertStyleFace`；`cloneFace` 仍只允许 2 面 | `PackageWriter.kt`、`EditorState.addStyle/removeStyle` |
| 8 | **放开 `face_count>2` 的切面与编辑**（176B 变体仍拒绝） | `EditorState.setActiveFace` |
| 9 | **块共享**（资源去重视图）：导出时「同类型 + 同字节内容」的块只写一份；4 个 golden 实测 0 对重复块 → 逐字节不变 | `PackageWriter.toBytes` |

**golden 约束仍然成立**：未编辑的包 `combinationFlags == 文件头现值` → 不写 → 4 个 golden 逐字节不变
（实测：S5 全量 147 条测试绿、golden 4 不变）。
