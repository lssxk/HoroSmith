> ⚠️ **已归档（2026-12-04）**。项目已改为「VelaWatchFaceEditor 基座 + TS 单栈 + Android 单端」；
> 本文档描述的 Kotlin / Compose / 桌面路线**不再执行**。保留仅供追溯，相对链接可能已失效。
> 当前有效文档见 [文档索引](../README.md)。

---

# APK 实施规划（M2 / M3 / M4）

> 本文是把 `docs/design-v1.md` §6.5 / §11 的「架构 + 目标」落成**可照着写代码的任务分解**。
> 前置阅读：`docs/HANDOFF.md` §0.1（Python 冻结 / Kotlin 唯一实现）、`docs/format-notes.md`（字段语义与可信度）。
> 日期基线：M1 / M5 / M6（Python 侧）已完成，Kotlin 侧 **0 行**。

---

## 0. 两条工期线（不要混在一起算）

| 线 | 目标 | 不含 | 预估 |
| --- | --- | --- | --- |
| **线 A —— O62 MVP（可导出）** | 打开一个 O62 包 → 改图 / 改坐标 / 改颜色 / 换图集 → **导出可用的 `resource.bin`** | 新增组件、字体图集、多机型、AOD 独立编辑 | **约 3 周**（M2 5 天 + M3 8 天 + 缓冲 3 天） |
| **线 B —— 全部机型 + 全部自定义** | 用户最初提的「图片/动图/息屏/文字/颜色/位置/组件的全部自定义」，机型不限 | 安装（已移入 `待开发/`） | **8~12 周**（在线 A 之上追加 G1/G2/G3 + 字体 + AOD + 适配） |

**线 A 是对外可交付的第一个 APK**；线 B 是同一个 APK 的功能增长，不是第二个产品。

### 线 A 的取舍（写清楚，避免 MVP 期间反复摇摆）

| 项 | 线 A 做法 | 线 B 才做 |
| --- | --- | --- |
| 元素来源 | **只从已打开的包里读**，不新建 | `add` 新增 DataItem / Widget（G1） |
| 图集 | 只能换帧（帧数可不同，尺寸需一致） | 新建图集、改帧序、ImageValues 阈值图集 |
| 文字 | 只改已有 DataItemText 的字号/颜色/对齐 | 真正的中文字体渲染进图集 |
| 息屏 | 复用 face1，切 `aod_flag` | 息屏页独立编辑 |
| 机型 | **只 O62**，`profiles/devices.json` 只读 O62 条目 | 9 机型全开（G3） |
| 变体包 | 只吃标准 160B face 块 | 176B / `face_count=3` 的**写回**（G2，读已经支持） |

---

## 1. 新建的仓库结构（不动现有 `vfc/`、`tests/`）

```
settings.gradle.kts
build.gradle.kts                     根：插件版本、统一 Kotlin/Compose 配置
gradle/libs.versions.toml            版本目录：Compose BOM / kotlinx-serialization
core-format/                         纯 JVM 类库，**不挂 android 依赖**（风险 A9 靠编译期拦）
  build.gradle.kts                   `kotlin("jvm")`，无 android 插件
  src/main/kotlin/com/horosmith/core/
    Container.kt   ByteReader.kt
    Rle.kt
    ImageCodec.kt
    Quantizer.kt
    PackageWriter.kt
    payload/  Layout.kt ImagePayload.kt ImageArray.kt Sprite.kt FilePayload.kt
              Translation.kt DataItem.kt DataItemText.kt DataItemImageNumber.kt
              DataItemImageValues.kt DataItemPointer.kt DataItemProgress.kt
              Slot.kt Widget.kt PayloadParser.kt
    Profile.kt
    Project.kt
    Builder.kt
core-format-test/
  build.gradle.kts                   `kotlin("jvm")` + kotlin.test；可用 java.awt.image + ImageIO（JDK 自带）
  src/test/kotlin/.../GoldenTest.kt  4 样本 SHA-256 逐字节
app/                                 Compose UI，唯一允许用 android.* 的模块
  src/main/AndroidManifest.xml       不申请 INTERNET / 不申请存储权限（SAF）
  src/main/kotlin/com/horosmith/app/  ui/ editor/ state/
```

**依赖方向**：`app → core-format ← core-format-test`。`core-format` 反过来不依赖任何东西，这样桌面版（`jpackage`）能直接复用同一个 jar。

### 1.1 构建产物统一目录：`apk构建/`（**不入 git**）

**所有构建出来的 APK 一律放 `apk构建/`，不要散落在 `app/build/`、仓库根、`out/` 或别处。**

- `.gitignore` 已写死 `apk构建/`，**整目录不进仓库**（APK 体积大且可再生成）
- 目录内约定与命名见 `apk构建/README.md`（不入库）
- 构建日志里必须记：版本号、APK 实测大小、minSdk、签名类型、`mapping.txt` 是否留存（对应 `docs/design-v1.md` §12 的 A8）
- **keystore 绝不放进本目录**，也绝不入库

```
./gradlew :app:assembleDebug
cp app/build/outputs/apk/debug/app-debug.apk "apk构建/horosmith-<版本>-debug.apk"
sha256sum "apk构建/horosmith-<版本>-debug.apk" >> "apk构建/sha256.txt"
```

**不要做的事**：不要为了"输出到 `apk构建/`"去改 `build.gradle.kts` 的输出路径 —— 保持 AGP 默认，
构建后复制命名即可；改 AGP 输出目录是容易踩坑的地方，收益为零。

---

## 2. M2：`core-format` 模块级任务（含 Python 对照源）

> 每条任务的验收点都是"与 Python 输出**逐字节**一致"，不接受"结构近似"。
> 「Python 源」列给出 `vfc/` 里对应的文件与行数，**直接对着写语义，不要重新试错**。

### M2.0 工程骨架（0.5 天）

| 项 | 内容 |
| --- | --- |
| 建 `settings.gradle.kts` / 根 `build.gradle.kts` / `libs.versions.toml` | Kotlin 2.x、Compose BOM、`kotlinx-serialization-json` |
| `core-format` 只有 `kotlin("jvm")` | **禁止**出现 `com.android.*` 依赖，编译期拦 A9 |
| 把 `profiles/devices.json` 复制进 `core-format/src/main/resources/` | 作为 asset 读，运行时**不放外部文件** |
| 一条空跑的 `./gradlew :core-format-test:test` | 确认工具链通 |

**注意**：本轮**不引入** Coil / 第三方图片库；`docs/design-v1.md` §6.5 允许 Coil 只用于列表缩略图，MVP 不需要。

### M2.1 `Container.kt`（读侧）— 1 天

| 项 | 内容 |
| --- | --- |
| Python 源 | `vfc/container.py`（354 行） |
| 要搬 | `Package` / `Face` / `Section` / `Record` 四层模型；`_detect_face_block_len`（160/176 自动判定）；`_decode_name`；`_u16`/`_u32` 边界检查 |
| **不要搬** | 任何"修复偏移"的旧逻辑（`face_i = 0xA8 + 160*i` 是**唯一**正确公式） |
| 验收 | 4 个样本解析出的 `(type, index, offset, size)` 四元组集合与 `vfc parse --json` 输出完全一致 |
| 行数估 | ~450 |

### M2.2 `Rle.kt` — 0.5 天

| 项 | 内容 |
| --- | --- |
| Python 源 | `vfc/rle.py`（69 行） |
| 要搬 | `rle_v20_decode` / `rle_v20_encode`（`b & 0x80` 字面量跑、重复跑只在 ≥3 时用、单跑上限 127） |
| 先只搬 V20 | `rle_v10_decode` / `rle_v11_decode` 留空 `TODO`（G3 才要） |
| 验收 | 对样本里每个压缩块：`decode → encode → decode` 得到同一 raw；且**encode 输出与 Python 逐字节一致**（RLE 有唯一最优解，必须一致） |
| 行数估 | ~120 |

### M2.3 `ImageCodec.kt` — 1 天

| 项 | 内容 |
| --- | --- |
| Python 源 | `vfc/image.py`（168 行） |
| 要搬 | `decode_single` / `decode_list` / `expected_raw_len` / `raw_to_rgba` / `encode_single`；4 种 sign：`0x10` indexed8、`0x0E` gray、`0x09` index16、`0x05` RGB888、`0x00` RGBA |
| 关键坑 | sign 在 `[0]`、单图压缩位在 `[1]`、**图集压缩位在 `[2]`（0 = 不压缩）**；压缩体 magic `E0 21 A5 5A`、meta = `(raw_len<<4) | bpp`、palette 1024B BGRA **在流里** |
| 不要搬 | `vfc/png.py`——PNG 编解码交给 `app` 层 `BitmapFactory`、`core-format-test` 用 JDK `ImageIO` |
| 验收 | 所有图块 `decode → rgba → encode` 与 Python 逐字节一致（含调色板顺序） |
| 行数估 | ~280 |

### M2.4 `Quantizer.kt` — 1 天

| 项 | 内容 |
| --- | --- |
| Python 源 | `vfc/quant.py`（585 行） |
| 要搬 | 4D(R,G,B,A) 中位切分、`_Nearest`、`_map_plain` / `_map_dither`、`quantize_index256` / `rgba_to_gray` / `rgba_to_index16` |
| 口径 | 默认**不抖动**；MAE 门槛沿用 `docs/m1-interface.md` §2.3（alpha ≤ 8、可见 RGB ≤ 12） |
| **唯一允许"不逐字节"的模块** | 量化是中位切分+浮点挑选，Kotlin 与 Python 的排序/浮点可能差一两个像素。**验收改成 MAE 口径**，并把差异写进注释；其余模块一律逐字节 |
| 行数估 | ~700 |

### M2.5 `PackageWriter.kt` — 1.5 天

| 项 | 内容 |
| --- | --- |
| Python 源 | `vfc/writer.py`（622 行） |
| 要搬 | `PackageModel` / `FaceModel` / `SectionModel` / `RecordModel`；`to_bytes` 的**偏移重分配**逻辑（段游标、16B 记录、预览偏移回填） |
| 关键 | `header_raw` 原样保留；只有 `0x20` 那格写过预览偏移时才回填（`_patch_header_preview`）；`extra_raw` 保留 176B 变体的 16 字节（只回填，不解释） |
| 验收 | 4 样本 `parse → toBytes` 逐字节一致（最容易在这里出 1 字节差，先跑它再写别的） |
| 行数估 | ~800 |

### M2.6 `payload/*` 语义层 — 3 天（线 A 只做一半）

| 子任务 | Python 源 | 线 A | 线 B | 估 |
| --- | --- | --- | --- | --- |
| `PayloadParser.kt`（key → 类型分派、`ref_pair` 打包/解包） | `semantic.py:155-260` | ✅ | ✅ | 150 |
| `Layout.kt`（16B 坐标：x / y / 引用） | `semantic.py:307` | ✅ | ✅ | 120 |
| `ImagePayload.kt` | `semantic.py:367` | ✅ | ✅ | 100 |
| `ImageArray.kt` + `digit_frame_roles`（帧表、帧数、帧序 0-9/负号/小数点） | `semantic.py:420-493` | ✅ | ✅ | 300 |
| `DataItemImageNumber.kt` | `semantic.py:789` | ⬜ | ✅ | 180 |
| `DataItemImageValues.kt` | `semantic.py:864` | ⬜ | ✅ | 150 |
| `DataItemText.kt`（字号/颜色/对齐/多语言/渲染规则） | `semantic.py:1135` | 只读 | ✅ | 400 |
| `DataItemPointer.kt` / `DataItemProgress.kt`（线/弧） | `semantic.py:914/967` | ⬜ | ✅ | 350 |
| `Widget.kt`（名字/跳转码/子项/尺寸/flex） | `semantic.py:1320` | 只读 | ✅ | 450 |
| `Sprite.kt` / `FilePayload.kt` / `Translation.kt` / `Slot.kt` | `semantic.py:519/553/586/643` | ⬜ | ✅ | 250 |
| `source_code` / `jump_code` 表（166 + 48 码） | `profiles/vela-sources.json` | ⬜ | ✅ | 自动生成，不手写 |
| 合计 | 1588 行 | ~800 | ~1900 | |

**线 A 的"只读"= 能解析成对象但界面不给编辑**，避免线 A 卡在一个 400 行的 Text 模型上。

### M2.7 `Profile.kt` — 0.5 天

| 项 | 内容 |
| --- | --- |
| Python 源 | `vfc/profile.py`（262 行）+ `profiles/devices.json` |
| 要搬 | 字段：`size` / `signs` / `default_sign` / `rle` / `alpha` / `layout` / `golden` / `types` / `font`；`detect(package)`（由协议版本推断机型）；`font_role` |
| 解析方式 | 用 `kotlinx.serialization` 反序列化 resource 里的 JSON，**不做代码生成** |
| 验收 | 对 4 样本 `detect` 得到 O62；`face_block_len` 对 176B 变体返回 176 |
| 行数估 | ~300 |

### M2.8 `Project.kt` — 1 天

| 项 | 内容 |
| --- | --- |
| Python 源 | `vfc/project.py`（881 行） |
| 要搬 | schema **version 1 与 2** 都要：`images[] / arrays[] / edits[] / add{} / aod`；校验消息带字段位置（`images[1].src`），**可直接弹给用户** |
| 注意 | v1 老工程必须**字节数不变**（M5 已验证 164954 B），Kotlin 侧同样断言 |
| 行数估 | ~800 |

### M2.9 `Builder.kt` — 1 天

| 项 | 内容 |
| --- | --- |
| Python 源 | `vfc/builder.py`（417 行） |
| 要搬 | `apply_project`：替换单图（允许换尺寸，v2）、换图集全帧、`edits` 改字段、`add` 新增；`check_references` / `check_consistency`；`quality_mae` |
| 验收 | `samples/project-example/project.json` → 产物 164954 B 逐字节一致；产物再 rebuild 幂等 |
| 行数估 | ~450 |

### M2.10 `core-format-test`（golden 锁）— 1 天

| 项 | 内容 |
| --- | --- |
| 类型 | `GoldenTest` / `SemanticRoundTripTest` / `ImageRoundTripTest` / `RleTest` / `BuilderTest` / `ProfileTest` |
| golden 常量 | 见 §3 表，**SHA-256 写死在源码里**，不要"算一遍再比" |
| 样本缺失 | `samples/*.bin` 已被 `.gitignore` 排除 → 测试开头 `Assume` 检查文件存在，缺了**跳过而不是失败**，并在输出里打印"需要原始样本" |
| 行数估 | ~900 |

**M2 全量合计 ≈ 5000~6000 行 Kotlin，线 A 子集 ≈ 3100 行。**

### M2 明确**不搬**的东西

| 不搬 | 原因 | 替代 |
| --- | --- | --- |
| `vfc/ttf.py` 833 + `vfc/raster.py` 271 | 自己栅格化字形，安卓有 `Typeface` | `Paint` + `Canvas.drawText`，~40 行 |
| `vfc/atlas.py` 里 `render_rgba` 的轮廓栅格化部分 | 同上 | 只保留**几何公式**（`docs/font-atlas-spec.md` §1.2） |
| `vfc/png.py` 201 | PNG 不是产品需求 | `BitmapFactory`（app）/ `ImageIO`（test） |
| `vfc/cli.py` 401 | 命令行是开发期工具 | 无（桌面版另写入口） |

---

## 3. Golden 表（写进 `core-format-test` 源码的硬常量）

| 样本 | 字节数 | SHA-256 |
| --- | --- | --- |
| `samples/O62/sample1.bin` | 231414 | `d83a2a6df38bd6f061a14c3e3d205b5d0d8c630abe94057fadcf3477be9b3e5b` |
| `samples/O62/sample2.bin` | 232729 | `dac438bca4b139bf7b41ae7666b75c426c468bb8d795675ca2dd5ac3e615d004` |
| `samples/O62/sample3.bin` | 1750999 | `611a782ba6440f8067ea5a8a958da4ee54fda85a8e279b710cd670bbe5257bdd` |
| `samples/O62/third/ext-01.bin` | 169351 | `323b8786806a1ba9f59854c210cdac0e4869090040e442ae5b6a7af87bbe4f5c` |

**为什么要写死哈希**：`vfc/` 归档后没有第二份实现兜底（`docs/HANDOFF.md` §0.1 唯一的风险）。
哈希一变要么是 Kotlin 写错了，要么是有人动了样本 —— **都必须停下来查**，不接受"差几个字节应该没事"。

补充断言：
- 3 个 `sampleN` 的 `rebuild` 幂等（`toBytes(parse(x)) == x`）
- `ext-02` / `ext-03` / `ext-04` 只做**解析不崩**（写回不支持，见 G2），断言 `face_count` / `face block len` / 记录条数
- `builder` 产物 164954 B + 其 SHA-256 也写死

---

## 4. M3：Compose App（页面清单 + 数据结构）

> **视觉规范、线框与控件对照在 [`ui-design.md`](../ui-design.md)**（含必须实现、承担 GPL-3.0 合规的**关于页**）。本节只管「有哪些页、状态怎么存」。

### 4.1 页面

| # | 页面 | 线 A | 线 B | 要点 |
| --- | --- | --- | --- | --- |
| 1 | **打开/工程列表** | ✅ | ✅ | SAF `ACTION_OPEN_DOCUMENT`；最近工程（`filesDir/projects/*.json`） |
| 2 | **编辑器主屏（画布）** | ✅ | ✅ | 464×464 逻辑坐标；双指缩放 + 拖拽 + 对齐辅助线；图层合成都走 `Canvas` |
| 3 | **图层/元素列表** | ✅ | ✅ | 按 `Widget` 分组展开子项；显示 `DataItem` 子类型图标；显隐开关 |
| 4 | **属性面板** | ✅ | ✅ | 线 A：x/y/尺寸/显隐；线 B：颜色、对齐、字号、锚点、旋转 |
| 5 | **素材导入 + 裁剪** | ✅ | ✅ | 相册 → 裁剪成目标尺寸 → 按 sign 量化 → 写回记录 |
| 6 | **图集编辑器** | ✅ | ✅ | 帧列表缩略图、帧序标注（0-9/负号/小数点）、批量替换 |
| 7 | **字体页** | ⬜ | ✅ | 选 TTF → 选角色（`large_time`/`small_time`/`label`）→ 生成 12 帧图集 |
| 8 | **息屏页（AOD）** | ⬜ | ✅ | face1 独立编辑 + `aod_flag` |
| 9 | **导出** | ✅ | ✅ | SAF `CREATE_DOCUMENT` → 写 `resource.bin`；导出前跑 `check_references`，报错直接弹字段位置 |
| 10 | 机型选择 | 仅 O62 | 9 机型 | 从 `Profile` 读，不硬编码 |

**线 A 页面数 = 7 个（1、2、3、4、5、6、9）**，估 ~1400 行；线 B 补齐 7、8、10 + 属性面板全字段 ≈ 3500 行。

### 4.2 状态模型（先定死，UI 才不返工）

```
EditorState
  package: PackageModel           // core-format 的可写模型
  project: Project                // images/arrays/edits/add 的增量意图
  selected: Selection?            // (face, section, key) 三元组，**不要用下标**
  history: UndoStack<Edit>        // 命令式：Edit 可逆、可合并
  device: Profile                 // 已探测机型
  dirty: Boolean

Selection = (face:Int, type:Int, index:Int)
Edit = SetField(sel, name, old, new) | ReplaceImage(sel, src) | ReplaceFrames(sel, srcs) | AddRecord(...)
```

**只允许通过 `Edit` 改 `project`**，不允许 UI 直接改 `PackageModel` —— 撤销、脏标记、导出校验全靠这一条收口。

### 4.3 渲染路径

| 场景 | 做法 |
| --- | --- |
| 画布预览 | `app` 层：`ResourceImage` → `ImageBitmap`，`Canvas` 按 Layout 坐标画；**不经过 `core-format`** |
| 导出 | `app` 层 `ImageBitmap` → `IntArray` RGBA → 交给 `core-format.encodeSingle`（纯字节） |
| 字体图集 | `app` 层 `Bitmap` + `Canvas.drawText` 出 RGBA → `core-format.encodeArrayBlock` |

即：**`android.*` 只出现在 `app/`，`core-format` 永远只吃 `ByteArray`**（`docs/design-v1.md` §6.5 约束 1/2）。

---

## 5. 三个真缺口的排期（G 系列）

| 编号 | 缺口 | 现状 | 工作量 | 归属 |
| --- | --- | --- | --- | --- |
| **G1** | 新增 **DataItem / Widget** 记录 | `vfc/project.py` 的 `add{}` 只认 `elements`(Layout) / `images` / `image_arrays`；想凭空加"步数组件"只能拿模板改 | 设计 `add.data_items` / `add.widgets` 的字段集 + Kotlin 侧构造 payload + 引用一致性校验 = **1.5 周** | 线 B |
| **G2** | 3 个变体的**写回** | 176B face 块 / `face_count=3` / 隐藏记录（`type 0x0A/0x0B`）/ 尾部落数据 —— **读已支持，写不支持** | 只影响"无损克隆第三方包"。生成新包走标准布局不受影响 → 排在 G1 之后 = **1 周** | 线 B，可延后 |
| **G3** | 其它机型压缩/编码 | 只有 RLEv20；mi7pro 是 RLEv11，mi8pro 需 RGB888 | `Rle.kt` 补 v10/v11 decode + encode 校验 = **1 周**（RGB888 已在线 A 覆盖） | 线 B |

**优先级**：G1 > G3 > G2。G1 直接决定"组件全部自定义"能不能兑现，是用户需求的核心；G2 只影响第三方包克隆。

---

## 6. 里程碑重排（替换 `docs/design-v1.md` §11 的执行口径）

| 里程碑 | 内容 | 依赖 | 预估 | 判定（DoD） |
| --- | --- | --- | --- | --- |
| **M2-A** | `core-format` 线 A 子集（Container/Rle/ImageCodec/Quantizer/Writer/Profile/Project v1/Builder v1 + Layout/ImageArray 语义） | M1 已完成 | 5 天 | 4 样本 SHA-256 全绿 + builder 产物 164954 B |
| **M3-A** | 7 个页面 + SAF 导入导出 | M2-A | 8 天 | **在真机上打开 O62 包 → 改图 → 导出 → 导出包能被 `vfc verify` 13/13 通过** |
| — | 缓冲（真机 UI 返工） | — | 3 天 | — |
| **← 线 A 交付：约 3 周，第一个可用 APK** | | | | |
| G1 | 新增 DataItem / Widget | M2-A | 1.5 周 | 能在一个空白 face 上从零放一个"步数组件"并导出通过校验 |
| M2-B | 语义层剩余 payload（Text/Pointer/Progress/Sprite/File/Translation/Slot/Widget）+ Project v2 全字段 | M2-A | 3 天 | `tests/semantic.py` 的 156 条载荷同等覆盖 |
| M4 | Canvas 预览所见即所得（含 AOD 预览） | M3-A | 1 周 | 预览像素与导出的包渲染一致 |
| 字体 | Kotlin `Typeface` 图集生成（12 帧）+ 三种角色 | M4 | 3 天 | 与 `docs/font-atlas-spec.md` §1.3 尺寸/基线对齐，误差 ≤2px |
| AOD | 息屏页 + `aod_flag` | M4 | 3 天 | 导出后 face1 独立生效 |
| G3 | RLEv11 + 灰度/RGB888 机型 | M2-B | 1 周 | mi7pro / mi8pro 样本解析+回环 |
| G2 | 3 变体写回 | M2-B | 1 周 | `ext-02/03/04` 无损回环 |
| 适配+打磨 | 9 机型全开、属性面板全字段、国际化、错误文案 | 以上 | 2 周 | — |
| **← 线 B 交付：累计 8~12 周** | | | | |

---

## 7. 风险与对策（承接 `docs/design-v1.md` §12）

| 编号 | 风险 | 本规划里的对策 |
| --- | --- | --- |
| A7 | Python↔Kotlin 漂移 | §3 的 SHA-256 硬常量；`vfc/` 只在 M2-A 验收时跑一次，之后归档 |
| A9 | `core-format` 误用 android API | `core-format/build.gradle.kts` 不挂 android 插件，编译期就炸 |
| 新 R1 | 量化浮点差异导致"逐字节"失败 | M2.4 是**唯一**允许 MAE 口径的模块，其余模块不接受 |
| 新 R2 | 真机 UI 拖拽性能 | 画布只画 `ImageBitmap`，不重算格式；`core-format` 只在导出时跑 |
| 新 R3 | 大包（1.75 MB / 330 帧）导出卡顿 | 导出放 `Dispatchers.Default` + 进度条；`ImageCodec` 逐帧流式处理，不整包常驻内存 |
| 新 R4 | 用户导入超尺寸图 | 属性面板强制裁剪到记录原始 `w/h`；`ImageCodec` 不提供任意缩放 |

---

## 8. 开工顺序（照这个排，别跳）

1. **先跑通工具链**（M2.0 的空测试能绿）
2. **`Container.kt` + `PackageWriter.kt`**，立刻用 §3 的 4 个 SHA-256 —— **这一步不过关，后面全部白做**
3. `Rle.kt` / `ImageCodec.kt`（有了 2 才能验证逐字节）
4. `Profile.kt` / `Project.kt` / `Builder.kt`
5. `Quantizer.kt`（改成 MAE 口径）
6. `payload/Layout` + `ImageArray`（线 A 够用）
7. `app/` 7 个页面
8. 真机验证：打开 → 改图 → 导出 → `vfc verify` 13/13

**第 2 步是唯一的硬闸门**：它证明 Kotlin 读懂了这个格式；过了它，剩下的都是体力活。
