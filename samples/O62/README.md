# O62 样本清单

> **本目录的 `.bin` / `.png` / `.json` / `.xml` 一律不入库**（`.gitignore` 已排除），
> 只用于本地解析回归与格式对照。本 `README.md` 是**唯一入库文件**，只记录元数据
> （数量 / 尺寸 / 类型覆盖），**不记录作品名、作者、设计内容**。

## 关于样本的来源与性质

所有样本均为**第三方作者的独立作品**，本项目**不拥有其版权**，并且**不提取其素材**：

- 只做解析、统计类型覆盖、对照字段语义
- 不把其中的图像 / 图标 / 字体解出来当素材
- 不打包、不分发、不同步到任何网盘

样本以**中性代号**命名（`ext-01` …）。本地「原名 ↔ 代号」对照表放在
不入库的 `开发/样本映射.md`，仓库内不保留任何作品名。

来源分两批：

- `sample1~3.bin` —— 早期本地收集（2025-04 导出，`protocol 1.8.17`）
- `third/ext-*` —— 后续补充（2026-12 收集，含 `protocol 1.9.1` 的新固件包）

---

## 1. 清单

### 1.1 主样本

| 文件 | 大小 | 图数 | 覆盖特征 |
| --- | ---: | ---: | --- |
| `sample1.bin` | 231414 | 13 | element14 / image2 / imageArray11 / widget14 / widgetAdd4；type7 有 0x1、0x2 |
| `sample2.bin` | 232729 | 7 | element9 / image2 / imageArray5 / widget7 / widgetAdd1 |
| `sample3.bin` | 1750999 | 25 | element26 / image10 / imageArray15 / widget26 / widgetAdd10；**含 0x5（LineProgress）3 条** |

### 1.2 补充样本（`third/`）

| 文件 | 图数 | 覆盖特征 | 状态 |
| --- | ---: | --- | --- |
| `ext-01.bin` | 8 | element4 / image4 / imageArray4 / widget7 / widgetAdd4 | ✅ 全解 |
| `ext-02.bin` | 21 | element16 / image9 / imageArray12 / widget16 / widgetAdd3；含 0x5 | ✅ 全解 |
| `ext-03.bin` | 133 | **element32 / image101 / imageArray32 / anim9 / js5 / widget67 / reserved8=5 / widgetAdd47** | ✅ 全解（未压缩格式，见 §3.1） |
| `ext-04/resource.bin` | 102 | element18 / image84 / imageArray18 / anim5 / js3 / widget37 / **reserved8=8** / widgetAdd31 | ✅ 全解（`protocol 1.9.1`，比主样本新） |

`ext-04/` 同时保留了一份**完整工程产物**（`editor.config.json`、`description.xml`、
`capability.json`、`preview/*.png`）。

> ⚠️ 这些工程文件与预览图是**原作者的设计表达**，仅限本地对照研究，**不入库、不可分发**。
> 这是目前唯一一份「表盘包 + 工程文件」配对的样本，价值在于对照工程语义与二进制字段。

---

## 2. 类型覆盖（`type7` 的 `+0x03` 高 4 位子标签）

| 子标签 | 语义 | 早期 3 样本 | 补充样本 | 结论 |
| --- | --- | --- | --- | --- |
| `0x0` | **DataItemText**（文字） | ❌ 0 | **7**（ext-03） | ✅ **C 级项已获得样本** |
| `0x1` | ImageNumber（数字） | ✅ 30 | ✅ 63 | ✅ 已有 |
| `0x2` | ImageValues（阈值切图） | ✅ 17 | ✅ 22 | ✅ 已有 |
| `0x3` | **Pointer**（指针） | ❌ 0 | **13**（ext-03 9 + ext-04 4） | ✅ **C 级项已获得样本** |
| `0x4` | **ArcProgress**（弧进度） | ❌ 0 | **14**（ext-03 8 + ext-04 6） | ✅ **C 级项已获得样本** |
| `0x5` | LineProgress（线进度） | ✅ 3 | ✅ 3 | ✅ 已有 |

| 记录类型 | 语义 | 早期 3 样本 | 补充样本 | 结论 |
| --- | --- | --- | --- | --- |
| `type 4` + `anim` 段 | **Sprite**（动效） | ❌ 0 | **14**（ext-03 9 + ext-04 5） | ✅ **C 级项已获得样本** |
| `type 5` + `js` 段 | **File**（脚本/文件） | ❌ 0 | **8**（ext-03 5 + ext-04 3） | ✅ **C 级项已获得样本** |
| `type 6` | **Translation**（多语言） | ❌ 0 | ❌ 0 | ⏳ **仍缺样本** |
| `type 8` + `reserved8` | **Slot**（槽位） | ❌ 0 | **13**（ext-03 5 + ext-04 8） | ✅ **C 级项已获得样本** |
| `type 9` + `widgetAdd` | Widget | ✅ 15 | ✅ 81 | ✅ 已有 |

**小结**：6 个 C 级未解项中，**5 项已拿到样本**（Text / Pointer / ArcProgress / Sprite / File / Slot）。
唯一仍缺的是 **`Translation`（type 6 / reserved6 段）**。

---

## 3. 从这批素材暴露的三个实现缺口

### 3.1 图像块**未压缩**格式（已修复）

对比三个包中 `sign=0x10`（indexed8）的图像块头部：

| 包 | `[0]` | `[1]`（单图压缩标志） | `[12:16]` | 状态 |
| --- | --- | --- | --- | --- |
| `sample1.bin` | `10` | `04` | `E0 21 A5 5A` | 压缩 |
| `ext-04` | `10` | `05` | `E0 21 A5 5A` | 压缩 |
| `ext-03` | `10` | **`00`** | **`00 00 00 00`** | **未压缩** |

**判定规则**：单图看 `[1]`、图集看 `[2]` —— `0` 表示未压缩。

未压缩布局（实测自洽）：

```
单图块：
  [0]     sign = 0x10（indexed8）
  [1]     压缩标志 = 0x00
  [2][3] bpp 标志
  [4:6]   w  [6:8] h
  [8:12]  body_len = 1024（调色板）+ w*h（索引像素）
  [12:]   1024B BGRA 调色板 + w*h 索引字节（无 magic / 无 meta / 无 RLE）

图集块：
  [1] = count   [2] = 压缩标志 = 0x00
  [12:] 无长度表，count 段定长，每段 = expected_raw_len(w,h,sign)
        （indexed8 时每段自带 1024B 调色板，即 1024 + w*h）
```

实测校验：`body_len = 216320 → 1024 + 464*464 = 216320` ✅；`11024 → 1024 + 100*100 = 11024` ✅。

已改 `vfc/image.py`；`ext-03` 从 `ok=0 bad=133` 变为 `ok=133 bad=0`。

### 3.2 `.bin` 后缀不等于表盘包

这批素材里 2 个文件的真实类型不是表盘包：

| 真实类型 | 内容 | 处理 |
| --- | --- | --- |
| **ZIP**（`50 4B 03 04`） | **快应用**（`manifest-watch.json`、`app.js`、`pages/`） | 丢弃，与表盘无关 |
| **ZIP** | **表盘工程**（`resource.bin` + `editor.config.json` + `preview/`） | 解出 `resource.bin`，即 `ext-04` |

→ `vfc verify` 应按魔数判断，而不是按扩展名；ZIP 包装的工程需先解包。

### 3.3 物理布局变体（3 种，块长与 face_count 都不同）

**已修复（解析侧 + writer 面块布局）**：

| 变体 | 表现 | 状态 |
| --- | --- | --- |
| **face 块 176B**（标准 160B） | 段表之后、名字之前多 16B `extra` | 已支持：`container._detect_face_block_len` 动态探测，`writer` 原样回填 `extra_raw` |
| **face_count = 3** | `ext-02.bin` 是 3 面表盘（`0x1C` = 3） | 已支持：face 数量来自文件头，游标按 `face_block_len × n` 起算 |

实测：`ext-04/resource.bin` 解析警告全消；`golden.py` 7/7；标准包 `rebuild` 仍逐字节全等。

**未修复（数据区排序差异，3 个包各属不同变体）**：

| 包 | 首个差异 | 长度变化 | 性质 |
| --- | --- | ---: | --- |
| `ext-04/resource.bin` | `@0x370` | 599332 → 595901 | 图像记录 offset 差 0xA9（数据区排放顺序不同） |
| `ext-03.bin` | `@0x20` | 3475061 → 3792095 | **隐藏记录**：face0 记录区末尾另有 2 条（type 0x0A / 0x0B，共 32B）不在段表内，writer 会丢 |
| `ext-02.bin` | `@0x1EC` | 1998581 → 1874514 | 记录数据排在**文件尾部**（0x19CCD），writer 按顺序前移 → 少约 124 KB |

**结论**：这批第三方包暴露的不是单一 bug，而是 **3 种不同的物理排序规则**。

- 解析 / 统计 / 语义研究：**7/7 全部可用**
- `rebuild` 逐字节全等：标准样本（`sample1~3`、`ext-01`）通过；上述 3 个包不通过

要全部通过，需分别逆向三项：① 隐藏记录的归属与保留位置（ext-03）；② 数据区排序规则（ext-04）；③ 尾部数据保留（ext-02）。


## 4. 使用方式

```bash
python3 -m vfc verify samples/O62/*.bin samples/O62/third/*.bin samples/O62/third/ext-04/resource.bin
python3 -m vfc parse samples/O62/third/ext-04/resource.bin -o out/ext04 --json out/ext04/list.json
```

`tests/golden.py` 默认扫描 `samples/**/*.bin`，会把 `third/` 一起纳入。

---

## 5. 仍缺的样本：`Translation`（type 6）

需要的特征：**一个表盘同时提供多套语言 / 多组名字**，其工程文件可能带多个 `<name>`
或 `@Translation` 引用。

目前没有实例，标记 **C 级未验证**，不做推测实现。
