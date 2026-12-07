> ⚠️ **已归档（2026-12-04）**。项目已改为「VelaWatchFaceEditor 基座 + TS 单栈 + Android 单端」；
> 本文档描述的 Kotlin / Compose / 桌面路线**不再执行**。保留仅供追溯，相对链接可能已失效。
> 当前有效文档见 [文档索引](../README.md)。

---

# 交接文档（HANDOFF）

> 给接手这个仓库的下一个 AI 或人。
> **读完这份，你就知道：项目是什么、文件在哪、格式规范是什么、按什么顺序读、什么绝对不能碰。**

---

## 0. 一句话

**最终产品是 Android App（Kotlin + Jetpack Compose），把表盘设计做成手表认的 `resource.bin`。**
本仓库的 **Python CLI 已冻结成一次性 oracle**（格式规范它已经沉淀进 `docs/`），**不随 App 分发、不再扩展功能** —— 详见 §0.1。

**当前范围只有「表盘编辑 → 导出」**，机型从 **O62（小米手表 4 / S4 / S4 eSIM，464×464）** 开始。
**Python 读写双侧已闭环（M1 完成）：解析 → 重打包 → 逐字节一致，且能由 `project.json` 出包。**
**M5（Python 侧）已把语义层补上：Layout / DataItem\* / Widget / ImageArray 的字段可解可写，
`vfc build` 从「模板替换」升级为「可编辑」（改坐标 / 改字段 / 换图集 / 新增记录）。**
**M6 已把「自定义字体」补上：TTF/OTF → 位图数字图集（自写 sfnt 解析 + 轮廓栅格化，零依赖），
字号与帧规格全部来自 `profiles/devices.json`（`large_time` / `small_time` / `label`）。
**注意字体是双轨**：`vfc/ttf.py` + `vfc/raster.py` 是**已冻结的开发期工具 / 规格校准器**（给没有 `Typeface`
的环境用），**不进 APK、不移植到 Kotlin**；安卓侧用 `Paint` + `Canvas.drawText` + `fontMetrics`
按同一几何公式渲染（见 `docs/font-atlas-spec.md` §1.2）。**
安装链路已整体暂停并移入 `待开发/`。

**判断「某个功能到底做了没有 / 卡在哪」→ 直接查 [`docs/feature-inventory.md`](feature-inventory-kotlin-2026-12.md)**：
247 条功能逐条标「已实现 / 受限 / 未实现 / 暂停」+ 15 条规则缺口（补哪条规则解锁哪批功能）+ 14 条文档口径冲突。

**产物口径（2026-12-04 定）：只出裸 `resource.bin`，不做 zip 表盘包封装。** 装机交给用户自己的外部工具
（如 AstroBox）。依据与「取消了什么」见 [`docs/reference-inventory.md`](../compliance/reference-inventory.md) §0。
同一篇还登记了外部参考资料：`vendor/VelaWatchFaceEditor/` 里的 **16 款设备定义 JSON / 166 条数据源编码 /
6 篇格式规范** —— 这是「规则补全」的主要粮仓（§5 覆盖矩阵）。

**下一步实施项（方案已定稿、代码未动）**：`+0x1E` 组合标志**按位**读写 + `+0x9C` 保持原样 ——
见 [`docs/p10-flag-semantics.md`](../format/p10-flag-semantics.md)。**别在没读它之前去改 AOD 相关代码**：
现在的 `setAodFlag` 是整体覆盖，会抹掉「Slot / 配色 / 多普通样式」位。

### 0.1 开发流程（一锤定音：Python 冻结，Kotlin 唯一实现）

**不要再做「先写 Python、再抄进 Kotlin」的双写。一个功能只写一遍，写在 Kotlin。**

**为什么现在是这个结论：**

- **M1 阶段用 Python 是对的** —— 当时 `resource.bin` 半明半暗，要在 7 个样本上反复试偏移和字段；
  Android 上做这件事极慢（编译、装包、看 logcat），Python 秒级迭代把格式摸透并沉淀成
  `docs/format-notes.md`。**那阶段 Python 已经赚回了成本。**
- **M5/M6 之后继续写 Python 是纯浪费** —— 语义层、`build`、字体栅格化都是产品功能，做两遍等于双倍工时。
  字体就是反例：`vfc/ttf.py` + `vfc/raster.py` 共 1104 行（自写 sfnt 解析 + 轮廓栅格化），
  而安卓侧 `Canvas.drawText` + `Paint.fontMetrics` 只要 **40 行量级**（见 `docs/font-atlas-spec.md` §1.2）。

**Python 的唯一剩余用途：一次性 oracle 验收。**

1. Kotlin `core-format` 完成后，跑 4 个可回环样本（`samples/O62/sample1~3.bin` + `third/ext-01.bin`），
   输出必须与 Python **逐字节一致**。这一轮过了，Python 的使命就结束。
2. 之后把 `vfc/` **归档**进 `开发/`（已 gitignore）—— **不删、不维护、不再加功能、不再当 CI 依赖**。
3. `docs/format-notes.md`、`docs/font-atlas-spec.md` 这类**规格文档继续有效，它们才是真理源**；
   Python 代码只是它的一次性实现。

**唯一风险与唯一对策**：归档之后没有第二份实现兜底，Kotlin 跑偏将无人发现。
所以**那轮逐字节验收必须严格**，不接受「大致一致 / 差几个字节应该没事」。
`core-format-test` 里把 4 个样本的期望 SHA-256 写死当 golden。

**电脑 exe 的路线（不要想 PyInstaller）：**

```
core-format（纯 JVM，不依赖 Android SDK）   ← 唯一格式引擎
   ├── 安卓前端：Jetpack Compose            → APK
   └── 桌面前端：Compose Desktop + jpackage → Windows .exe / .msi
```

- **一个引擎，两个前端，零重复开发。** exe 就这么出（jpackage 内嵌 JRE，约 40–70 MB；体积不设限）。
- **禁止 PyInstaller / py2exe 打包 `vfc`**：打包器本身就是第三方依赖（违反红线 4），
  且产物体积大、启动慢、**在 Windows 上极易被杀软误报** —— 这是分发层面的真实风险，不是洁癖。
- **Python 对 exe 没有位置**：它既不是性能选项，也不是分发选项。

---

## 1. 项目是什么 / 不是什么

**是：**

- 一个 **Android App**（最终形态）：Kotlin + Jetpack Compose，**不申请网络权限**（体积不设上限）
- 一个 **Kotlin 格式引擎** `core-format`（纯 JVM，不依赖 Android SDK），App 内核
- 纯 Python（**只用标准库，零第三方依赖**）的 CLI 工具 `vfc` —— **已冻结的一次性 oracle**（见 §0.1）：只在 Kotlin 实现完成后做一轮逐字节验收，**不再扩展功能**
- 一个已完整逆向的 `resource.bin` 格式实现：解析 + 图像解码 + RLEv20 编解码 + **容器打包（writer）**
- GPL-3.0-or-later，无内购 / 无账号 / 无云端 / 关于页内置赞赏码（自愿、无回报）

**不是（当前阶段）：**

- **不做安装 / 传输** —— 已移入 `待开发/`（不入库）
- 不是可视化设计器（**还没有 GUI**）
- 不是通用穿戴管理器（不聊天、不同步健康、不管固件）
- 不是 pingx / AstroBox / OronBox 的分支
- 不含任何厂商反编译代码、第三方表盘素材

---

## 2. 当前状态（先看清这个，能省你一天）

| 能力 | 状态 | 说明 |
| --- | --- | --- |
| 解析 `resource.bin`（双 face + 10 段 + 16B 记录） | ✅ | **M1 修好了 face1 的错位**，现在 face1 的图像也全解出 |
| 图像解码（索引256 / 灰度 / 索引16 / 真彩） | ✅ | 三个样本 13 / 7 / 25 个图块、88 / 50 / 192 帧全解 |
| RLEv20 解码 + 编码 | ✅ | `decode(encode(x)) == x` 全帧通过 |
| 图像块编码 `encode_single` / `encode_array_block` | ✅ | 与解码对偶 |
| **容器打包（writer）** | ✅ **M1 交付** | 3 个样本 **逐字节回环 100% 一致** |
| **索引色量化（中位切分 + 抖动）** | ✅ **M1 交付** | 4D(RGBA) 中位切分；默认不抖动；实测改善 50%/RGB332 |
| **`project.json` 工程模型** | ✅ **M1 交付** | schema v1；`vfc build` 模板替换式可用 |
| **`vfc rebuild` / `vfc build`** | ✅ | 见 §3；`build` 已支持 v1 模板替换 + v2 可编辑（`edits` / `arrays` / `add`） |
| `render` 预览 | ❌ | CLI 里 `exit 3` 占位（M2） |
| Element(Layout,16B) / DataItem\*(type7) / Widget(type9) 字段语义 | ✅ **M5 交付** | A 级：`vfc/semantic.py`；可信度分级见 `docs/format-notes.md` |
| ImageArray（图集）语义 | ✅ **M5 交付（部分）** | 帧表/帧数/格式码已解；「帧 ↔ 数字/阈值」约定为 B 级（ImageNumber 0..9、ImageValues 区间 1:1 已多例验证） |
| **字体图集（TTF → ImageArray）** | ✅ **M6 交付** | `vfc/ttf.py` + `vfc/raster.py` + `vfc/atlas.py`；帧序 A 级（0-9 / 负号 / 小数点），见 `docs/font-atlas-spec.md` |
| Sprite / File / Translation / Slot（type 4/5/6/8） | 🟡 **仅布局实现（C 级）** | O62 三个样本里这 4 类全为 0 条，只有参考实现的布局，未经真机验证 |
| 安装 / 传输 | ⏸ | 暂停，材料在 `待开发/` |
| **Android 工程（app/ + core-format/）** | ❌ | 尚未创建（M2/M3） |
| 真机验证 | ❌ | 一次都没装过（且当前阶段不做） |

实测结构（`samples/O62/sample1.bin`）：

```
face0（常显）: element=10  image=2  imageArray=8  widget=10  widgetAdd=4
face1（ AOD）: element=4   image=0  imageArray=3  widget=4   widgetAdd=0
记录长度: element 16B / image·imageArray·widget·widgetAdd 的 size 见记录
```

**重要**：表盘上的文字是**位图**（数字/字符以 ImageArray 图集存在），不是字体渲染。
所以「文字样式自定义」本质上等于「换数字图集」。

**M1 实测数字**（写进文档别改写）：

| 项 | 结果 |
| --- | --- |
| 逐字节回环（3 样本） | 231414 / 232729 / 1750999 B，100% 一致 |
| `tests/golden.py` | 3/3 通过 |
| `tests/roundtrip.py` | 3/3 通过（6 组检查，330/330 帧） |
| 量化（真实样本全帧） | alpha MAE 0.00 / 可见 RGB MAE 0.00（原图本就在调色板内） |
| 量化（16146 色合成图） | 可见 RGB MAE 6.66（旧 RGB332 基线 13.36，**改善 50.1%**） |
| `build` 示例工程 | 164954 B，替换 2 张图 MAE 0.00，`verify` 13/13 |

**M6 实测数字**（写进文档别改写）：

| 项 | 结果 |
| --- | --- |
| `tests/font.py` | 见 §3（字体模块回归全绿） |
| 字体图集 O62 `large_time` | size=72 → 帧 **41×85**、基线 67、12 帧（RobotoStatic，指数 2048） |
| 字体图集 O62 `small_time` | size=36 → 帧 **21×43**、基线 34、12 帧 |
| 字体图集 O62 `label` | size=24 → 帧 **22×29**、基线 23、66 帧 |
| ImageArray 块体积 | RLE 12163 B / 未压缩 54120 B（12 帧 41×85 indexed8） |
| 帧序反证 | 5 包 / 35 图集 / 90 条 ImageNumber：12 帧只出现在 `decimalDigits>0`（5/5）；idx10 宽高比中位 2.50 = 负号 |

---

## 3. 90 秒上手

```bash
cd <仓库根>
python3 -m vfc devices                                          # 机型支持度（O62 已 ready）
python3 -m vfc parse samples/O62/sample1.bin -o out/s1           # 解析并导出 PNG（88 张）
python3 -m vfc rebuild samples/O62/sample1.bin -o out/r1.bin     # 解析→重打包，逐字节比对
python3 -m vfc build samples/project-example/project.json -o out/my.bin   # 由工程出包（v1 模板替换）
python3 -m vfc build samples/project-edit-example/project.json -o out/e.bin # v2 可编辑（改字段/换图集/新增记录）
python3 tests/golden.py                                          # 回归，期望 "3/3 通过"
python3 tests/roundtrip.py                                       # 回环，期望 "3/3 通过"
python3 tests/semantic.py                                        # 语义层 + build 升级，期望 "850/850 通过"
python3 -m vfc font /system/fonts/RobotoStatic-Regular.ttf --device O62 --role large_time -o out/atlas/
                                                                 # 字体 → 数字图集（PNG 帧 + atlas.json + atlas.bin）
python3 tests/font.py                                            # 字体模块回归（TTF/栅格化/图集往返/装包）
python3 -m vfc --version
```

环境要求：Python ≥ 3.10，**不装任何包**。

---

## 4. 目录导航（文件在哪）

| 路径 | 文件数 | 是什么 | 入库 |
| --- | ---: | --- | --- |
| `vfc/` | 16 | **已冻结的 Python 实现 / 一次性 oracle**（见 §0.1）：container / writer / semantic / builder / image / quant / png / rle / profile / project / cli + **ttf / raster / atlas**（字体链路，M6）；Kotlin 验收通过后归档进 `开发/` | ✅ |
| `profiles/devices.json` | 1 | 机型能力表（分辨率 / RLE 版本 / 支持状态） | ✅ |
| `profiles/vela-sources.json` | 1 | 数据源码表 + 跳转应用码表（字段语义用；数据来源 GPL-3.0 参考实现） | ✅ |
| `samples/` | 25 | 本地回归样本（`.bin` 已 gitignore）+ `project-example/`（v1）+ `project-edit-example/`（v2） | 部分 |
| `tests/golden.py` | 1 | 结构自检（解析侧） | ✅ |
| `tests/roundtrip.py` | 1 | **M1 回环测试**（逐字节 / 结构 / RLE / 图块 / 量化 / 边界） | ✅ |
| `tests/semantic.py` | 1 | **M5 语义层测试**（156 条载荷往返 / 字段改回一致 / build 升级） | ✅ |
| `tests/font.py` | 1 | **M6 字体模块测试**（TTF 解析稳定 / 栅格化确定性 / 图集往返 / 边界 / 明确失败 / 装包端到端） | ✅ |
| `tools/` | 1 | 辅助脚本位（目前空） | ✅ |
| `docs/` | 11 | 文档（见 §5）；新增 `format-notes.md`（语义交叉验证）、**`apk-plan.md`（APK 实施规划）**、**`ui-design.md`（UI 设计 + 关于页合规）** | ✅ |
| `app/`、`core-format/` | 0 | **尚未创建**。Kotlin App 与格式引擎（M2/M3）—— 任务分解见 [`docs/apk-plan.md`](apk-plan-kotlin.md) | 将来 ✅ |
| `apk构建/` | 1 | **APK 构建产物统一目录**：所有 `.apk` / `mapping.txt` / `sha256.txt` / 构建日志都放这里，**整目录 gitignore**（约定见 [`apk-plan.md`](apk-plan-kotlin.md) §1.1） | ❌ |
| `vendor/VelaWatchFaceEditor/` | 284 | **第三方参考实现**（GPL-3.0，完整源码，含 6 份中文格式文档） | ✅ 已入库 |
| `probe/` | 2289 | **研究区**：格式逆向脚本、反编译产物、第三方样本 | ❌ 大部分排除 |
| `plugins/` | 568 | 会话工具缓存，与项目无关 | ❌ |
| `待开发/` | 41 | **安装 / 传输阶段的全部材料，当前暂停** | ❌ |
| `开发/` | — | 原作者本机资料（仓库说明 / 开发手册 / 合规报告） | ❌ |

---

## 5. 阅读顺序（**核心章节，按这个来**）

### 5.1 第 1 层：必读（约 25 分钟，读完就能干活）

| 顺序 | 文件 | 行数 | 读什么 |
| ---: | --- | ---: | --- |
| 1 | `README.md` | 142 | 定位、当前范围、目录结构、设计原则 |
| 2 | **本文档** | — | 全局状态盘点 |
| 3 | **`docs/m1-interface.md`** | 304 | ★ **真实布局 + 模块签名 + 验收口径**（M1 唯一契约，写过/改过打包器必读） |
| 4 | `docs/design-v1.md` | 396 | 架构、范围、里程碑、风险登记（**§4 合规基线必读**） |
| 5 | `probe/resource-bin-逆向记录.md` | 282 | **格式规范正本**：文件头 / section / 图像块 / RLEv20 / 调色板 |
| 6 | `vfc/container.py` | 305 | 解析实现，对照第 3、5 份读 |
| 7 | `vfc/writer.py` | 498 | **打包实现**：分配顺序 + 回填，对照 §6.1 读 |
| 8 | `vfc/image.py` + `vfc/rle.py` | 147 + 69 | 图像管线 |
| 9 | `vfc/quant.py` + `vfc/png.py` | 585 + 201 | 量化（4D 中位切分 + FS 抖动）、PNG 读写 |
| 10 | `vfc/cli.py` | 430 | 命令入口（`parse/verify/devices/rebuild/build/font`） |
| 11 | **`docs/font-atlas-spec.md`** | 341 | ★ 字体图集规格：帧尺寸 / 基线 / 边距 / **帧序 A 级结论** / 授权策略 |
| 12 | **`docs/apk-plan.md`** | 323 | ★ **APK 实施规划**：M2/M3 模块级任务 + golden SHA-256 + 页面清单（**开工前必读**） |

### 5.2 第 2 层：按任务选读

| 你的任务 | 读这些 |
| --- | --- |
| 写打包器 / 改布局 | `docs/m1-interface.md` §1（真实布局）+ `vfc/writer.py` + `vfc/container.py` |
| **要写 APK（M2/M3）** | ★ [`docs/apk-plan.md`](apk-plan-kotlin.md)（模块级任务 + golden SHA-256 + 页面清单 + 开工顺序）+ `vfc/writer.py` + `vfc/semantic.py` |
| **要画界面 / 写 Compose** | ★ [`docs/ui-design.md`](../ui-design.md)（token / 10 页线框 / 属性面板控件对照 / **关于页 GPL 合规**） |
| 做工程 / 接编辑器 | `docs/project-schema.md` + `vfc/project.py` + `samples/project-example/` |
| 要接新机型 | `profiles/devices.json` + `samples/<机型>/README.md` + `CONTRIBUTING.md` |
| 要修图像质量 | `vfc/quant.py`（4D 中位切分；抖动是 opt-in，默认关闭） |
| 要判断某外部资料能不能用 | `docs/external-sources.md`（61 行，许可证速查表） |
| **要搞懂 `resource.bin` 怎么编译出来** | `vendor/VelaWatchFaceEditor/docs/resource-bin-format.zh-CN.md` + `src/app/core/compiler/index.ts` |
| 想了解安装为什么停 | `待开发/README.md`（**不入库**） |

### 5.2.5 第 2.5 层：参考实现（**GPL-3.0，已入库，可读可对照**）

`vendor/VelaWatchFaceEditor/` 是唯一许可证兼容的第三方参考实现，**可以放心读**：

| 文件 | 大小 | 读什么 |
| --- | ---: | --- |
| `docs/resource-bin-format.zh-CN.md` | 14 KB | **包格式**（上游逆向结论，与我们的对照） |
| `docs/manifest-xml-format.zh-CN.md` | 32 KB | 工程格式（资源/布局/主题三层） |
| `src/app/format-definition/manifest-spec.json` | 31 KB | 机器可读字段定义 |
| `src/app/core/compiler/index.ts` | 29 KB | **`TYPE_BY_RESOURCE` 映射 + 编译流程**（补上了 type 4/5/6/8） |
| `src/app/core/compiler/image.ts` | 12 KB | 图像编码（RGBA32 / RGB565A8 / indexed8） |
| `src/app/core/lvglImageEncoder.ts` | 6 KB | LVGL 图像编码 |
| `src/app/core/model.ts` | 12 KB | 工程数据模型 |
| `src/app/components/Inspector.tsx` | 61 KB | 属性面板该有哪些字段 |

**它给了什么、我们验证了什么、哪里冲突**：全部落在 `docs/format-notes.md`（一致 12 / 新库独有 18 / 冲突 6）。
字段级实现见 `vfc/semantic.py`（解析与写回）与 `vfc/builder.py`（工程 → 字节）。

**边界**：它用 `manifest.xml`，我们的样本用 `editor.config.json`，**格式不同**，代码不能直接复用；
但**逻辑与字段语义可以照着重写**。

### 5.3 第 3 层：**不要读**（浪费时间，且有版权风险）

| 路径 | 体积 | 为什么别读 |
| --- | ---: | --- |
| `probe/jadx_ble/`、`probe/jadx_mi8wf/` | 169 文件 / 1.8 MB | **厂商反编译源码**。已 gitignore，禁止入库、禁止抄。结论已提炼进逆向报告 |
| `probe/pingx_x/`、`probe/apk/`、`probe/pingx/` | 103 MB+ | 解包后的 dex/资源，已 gitignore |
| `probe/watchface/`、`watchface2/`、`watchface3/` | 8.1 MB | 第三方表盘样本（含别人设计），已 gitignore |
| `samples/**/*.bin` | — | 只在跑 `golden.py` / `roundtrip.py` 时用，别当素材 |
| `待开发/` | 41 文件 | **当前范围外**，除非你就是要做安装 |
| `开发/` | — | **不在仓库里**（gitignore）。新克隆的仓库不会有这个目录 |

**结论：你真正需要读的只有约 1400 行文档 + 1900 行代码 + 一份 1300 行测试。** 别去翻 `probe/` 深处。

---

## 6. 格式规范（速查）

> 正本仍是 `probe/resource-bin-逆向记录.md`，但**外层布局以本节为准**
> （M1 用 3 个真实样本逐字节核对过，报告里对 face1 与图集 `body_len` 的描述有歧义）。

### 6.1 `resource.bin` 布局

```
0x000  168B  文件头
  0x00  magic          5A A5 34 12
  0x10  aod_flag1      0x800
  0x1C  face_count     u16 = 2
  0x1E  aod_flag       u16 = 0x24
  0x20  preview_offset u32          ← 与 face0 的 +0x04 同值（两个指针）
  0x28  wf_id          ASCII        ← 改表盘 ID 就改这里
  0x68  wf_name        UTF-8（到 0x80）
0x0A8  160B  face0 块 = 88B 结构头 + 72B 名字块   ← ★ face1 在 0xA8+160，不是 0x100
0x148  160B  face1 块 = 同上
0x1E8  ...   面记录表：face0 的段 0..9，再 face1 的段 0..9；非空段各 count×16B
        ...   元素 blob（type 0，16B/条，face0 再 face1）
        ...   预览图块（一个普通单图块）
        ...   单图块 type=2（全局 key 升序）→ 图集块 type=3 → 控件 type=7 → 追加控件 type=9
文件末尾 = 最后一个块结尾，无尾部填充
```

**面块（160B）**

```
+0x00  u32  flags          = 0x80000000
+0x04  u32  preview_off    face0 = 预览图绝对偏移；face1 = 0
+0x08  10 × { u16 count, u16 pad, u32 offset }   ← 80B 段表
+0x58  68B  名字文本（UTF-8）
+0x9C  u32  face_index    face0 = 0，face1 = 1
```

**空段的 offset 不是 0**，而是「该段轮到时分配游标的值」：游标从 `0x1E8` 起，
按 face0 段0..9、再 face1 段0..9 推进，`offset = 游标`，然后 `游标 += 16*count`。
**逐字节回环必须复现这个值。**

**16B 记录** = `{ key:u32, zero:u32(恒 0), offset:u32, size:u32 }`，
`key = type<<24 | index`，`offset` 是**文件内绝对偏移**，`size` 是块字节长度。
type：`0=Layout(Element) 2=Image 3=ImageArray 4=Sprite 5=File 6=Translation
7=DataItem* 8=Slot 9=Widget`。
**⚠ M5 纠正**：旧文档里的「7=Widget / 9=WidgetAdd」是错的，7 号是 DataItem\*（文字/数字/指针/
进度条），9 号才是 Widget（微件容器）。证据与仲裁见 `docs/format-notes.md` §3.1。
`vfc/container.py` 的旧常量 `TYPE_WIDGET=7` / `TYPE_WIDGET_ADD=9` 数值不变（只为兼容 import），
新代码请用 `TYPE_DATA_ITEM` / `TYPE_WIDGET_COMPONENT` / `TYPE_LAYOUT`。
**key 编号**：元素按 face 内 0..n-1（两 face 可重复）；image/imageArray/widget/widgetAdd **全局唯一**，
但「归属哪个 face」与 key 大小无关（sample2 的 widget 是 face0=0,1,2,3,6 / face1=4,5）。
**数据区顺序**才按全局 key 升序。

### 6.2 图像块

```
单图块：
[0]     sign   0x10=索引256  0x0E=灰度  0x09=索引16  0x00/0x05=真彩
[1][2]  bpp 标志
[4:6]   宽 u16
[6:8]   高 u16
[8:12]  body_len = 8 + 压缩流长度       ← 单图是「头 8B + 压缩流」
[12:16] magic  E0 21 A5 5A
[16:20] meta = (raw_len << 4) | bpp      ← raw_len 是解压后的长度
[20:]   RLEv20 流（**调色板 1024B 嵌在流内部**，不是外置）

图集块：
[0] sign   [1] count   [2] 4   [3] 0
[4:6] w  [6:8] h  [8:12] body_len = Σ(各帧段长)   ← 注意：**不含** 4*count 长度表
[12:] count×u32 段长，随后 count 段（每段 = 8B 头 + RLE）
块总长 = 12 + 4*count + body_len
```

### 6.3 RLEv20

- `b & 0x80 != 0` → 字面量：后随 `b & 0x7F` 字节
- `b & 0x80 == 0` → 重复：一个字节重复 `b & 0x7F` 次
- 编码器只在连续 ≥3 相同时用重复，单 run 上限 127
- **官方编码器与我们的编码器字节不同**（官方边界处理更啰嗦，体积略大）。
  我们比官方更省；**不要求字节一致**，只要解码语义一致。

### 6.4 调色板

- 256 项 × 4 字节 = **1024 字节**，顺序 **BGRA**，位于 raw 最前面（RLE 解压后）
- 因此索引块 `raw_len = 1024 + w*h`
- 灰度（0x0E）没有调色板，raw = w*h 个灰度字节；16 色是 64B 调色板 + 4bit 索引
- **alpha 必须保留**：设备调色板条目是 4 通道，O62 真实样本里半透明像素很多
  （sample3 主图 437×415：0<a<128 有 67760 个，128≤a<255 有 22161 个）

### 6.5 详细文档

- **格式正本**：`probe/resource-bin-逆向记录.md`（282 行）+ **本节**（外层布局以本节为准）

---

## 7. 红线（11 条，违反即毁项目）

1. **不要 `git init` / commit / push** —— 除非用户明确要求。当前无 `.git` 是刻意状态
2. **不要删文件**。整理只许移动
3. **不要读/抄 `probe/jadx_*/` 的代码** —— 那是厂商实现，抄了项目就废
4. **不要引入第三方依赖**（`pillow` / `numpy` / `protobuf`）。只用标准库
5. **不要用外部 AGPL 代码**（AstroBox / OronBox / Gadgetbridge）。AGPL 与 GPL-3.0 单向不兼容。判定表见 `docs/external-sources.md`
6. **不要打包/分发任何第三方表盘素材**（图片、字体、图标、`.bin`）
7. **不要把其他机型的接入责任推给"社区"** —— 本项目自己排期
8. **不要编造格式结论**。拿不准就写"待确认"，别当既成事实
9. **不要把 `待开发/` 的东西挪回根目录** —— 当前范围就是编辑，别偷偷扩大
10. **不要双写功能**（同一功能既写 Python 又写 Kotlin）。新功能只写 Kotlin；**禁止用 PyInstaller / py2exe 打包 `vfc` 出 exe**（详见 §0.1）
11. **APK 构建产物只放 `apk构建/`，且该目录不入库** —— 不要散落在仓库根、`out/` 或 `app/build/`；**keystore 永不入库**（详见 [`docs/apk-plan.md`](apk-plan-kotlin.md) §1.1）

---

## 8. 下一步（顺序不可跳）

### 8.1 ✅ M1（已完成，交付物在这）

| # | 任务 | 交付 | 状态 |
| ---: | --- | --- | --- |
| 1 | `container` writer（打包器） | `vfc/writer.py`（`PackageModel.from_package/to_bytes`） | ✅ 逐字节回环 3/3 |
| 2 | 解析→重建→**逐字节比对** | `tests/roundtrip.py`（6 组检查）+ `vfc rebuild` | ✅ 3/3 |
| 3 | 真正的调色板量化（中位切分 + 抖动） | `vfc/quant.py`（4D 含 alpha，默认不抖动）+ `vfc/png.py` | ✅ 改善 50.1% |
| 4 | `project.json` 最小 schema | `vfc/project.py` + `docs/project-schema.md` + `samples/project-example/` | ✅ 可 `vfc build` |

**M1 边界（别当成已实现）**：`build` 是**模板替换式**（只换已有单图记录、重算 size/offset）；
新增记录、图集换帧、自由排版都属 M5。图集「第几帧是什么数字/字符」的语义也未解。

### 8.2 Kotlin 轨（M2/M3）—— 现在可以开始了

> **逐模块任务分解、golden SHA-256 表、页面清单、两条工期线（线 A 约 3 周 / 线 B 8~12 周）
> 全部在 [`docs/apk-plan.md`](apk-plan-kotlin.md)。下面这张表只是索引，开工前先读那份。**

| # | 任务 | 备注 |
| ---: | --- | --- |
| 5 | 新建 Android 工程 + `core-format`（纯 JVM） | **照 M1 已验证实现写，不要重新试错**；规范以 `docs/format-notes.md` + 已冻结的 `vfc/` 为准（**不是把 Python 重写一遍**） |
| 6 | `core-format-test`：与 Python 输出逐字节比对 | 一致性锁：4 个样本的 **SHA-256 已算好**，见 `apk-plan.md` §3，直接写死 |
| 7 | Compose UI：画布 / 属性面板 / SAF 导入导出 | 第一个可用 APK（7 个页面清单见 `apk-plan.md` §4） |
| 8 | Canvas 预览渲染 | 所见即所得（M4） |

**Python 在此冻结（见 §0.1）**：`core-format-test` 把那 4 个样本（`sample1~3.bin` + `third/ext-01.bin`）
逐字节跑通即收工，`vfc/` 归档、不再扩展。第 6 行的 golden **写死 SHA-256**，不要只比长度。

### 8.3 ✅ M5 语义补齐（Python 侧已完成，交付物在这）

| # | 任务 | 交付 | 状态 |
| ---: | --- | --- | --- |
| 9 | Element / DataItem\* / Widget 字段语义 | `vfc/semantic.py` + `docs/format-notes.md` | ✅ A 级；C 级（Text/Pointer/弧进度条/4·5·6·8 类）仅布局 |
| 10 | ImageArray 帧语义（帧 ↔ 数字/区间） | ImageNumber 0..9/分隔帧、ImageValues 区间 1:1 | ✅ A 级布局 / B 级含义（多例反证，未经真机） |
| 11 | `build` 从模板替换升级为可编辑 | `vfc/builder.py` + `project.json` v2 | ✅ 改坐标/字段、换图集、新增 Layout·Image·ImageArray |

### 8.4 ✅ M6 自定义字体（方案 B：TTF 栅格化成位图图集）

| # | 任务 | 交付 | 状态 |
| ---: | --- | --- | --- |
| 12 | 零依赖 TTF（sfnt）解析 | `vfc/ttf.py`（head/maxp/hhea/hmtx/cmap/loca/glyf；复合字形与 CFF 明确报错） | ✅ |
| 13 | 轮廓 → 覆盖率栅格化 | `vfc/raster.py`（非零环绕 + 横向解析覆盖率 + 纵向 4× 子扫描线） | ✅ |
| 14 | 图集管线 + CLI | `vfc/atlas.py` + `vfc cli font`；PNG 帧 + `atlas.json` + `atlas.bin`；压缩/未压缩双输出 | ✅ |
| 15 | 多机型预留 | `profiles/devices.json` 的 `types`/`font`/`font_defaults` + `vfc/profile.py` 的 `font_role()`（缺字段不抛异常） | ✅ |
| 16 | 回归 | `tests/font.py`；装进第三方包副本 `build → verify → rebuild` 幂等 | ✅ |
| 17 | **安卓侧渲染实现（不移植 Python 栅格化）** | Kotlin：`Typeface` + `Paint` + `Canvas.drawText` + `Paint.fontMetrics`，几何按 `docs/font-atlas-spec.md` §1.2 同一公式（40 行量级）；`vfc/ttf.py`/`raster.py` 不进 APK | ⬜ 随 M2/M3 一起做 |

**M6 边界（别当成已实现；下列限制只属于 Python 侧，安卓 `Typeface` 不受此限）**：
复合字形、CFF/OTTO 轮廓、变体字轴（fvar/gvar）在 `vfc` 里都**不做**；
`label` 角色在 Roboto 上会因 `':'` 是复合字形而硬失败（需 `--skip-unsupported` 或换字体）；
只做数字/标签图集，**不做 `ImageValues` 阈值图集**。

**只剩一步**：下一步是 M2/M3（Kotlin `core-format` + Compose），**照 `vfc/` 已验证的语义写**，
不要再回头猜字段；C 级字段在 Kotlin 侧同样只做布局级读写，不要当事实展示给用户。

**并且：不要再往 Python 加功能** —— `vfc/` 已冻结成一次性 oracle（§0.1）。
需要新能力（如 `ImageValues` 阈值图集、更多机型适配）**直接在 Kotlin 写**，不要先在 Python 实现了再抄一遍。

### 8.5 Kotlin 产品轨（v1.0.1 → **v1.0.2**，按阶段推进，只写 Kotlin）

> **当前交付：`1.0.2`（versionCode 3）**，APK 在 `apk构建/1.0.2/horosmith-1.0.2-debug-20261204-0716.apk`
> （sha256 `e82c9e368077ade489f1c5a41734b442ccf9cb12522515de259d4c497c657df3`），单测 **151/151 绿**，golden 4 逐字节不变。

| 阶段 | 内容 | 交付 | 状态 |
| ---: | --- | --- | --- |
| P1 | 表盘名（文件头 `0x68` 64B）+ 预览图写回 | `PackageWriter.toBytes()` 名字回填 + plain-UTF8 守卫；`setPreviewImage/setPreviewBlock/clearPreview` + 双指针不变式；App 顶栏 ⋮ →「表盘信息」面板 | ✅ **72/72 单测绿、4 golden 逐字节不变、归档见 `apk构建/1.0.1/`** |
| P2 | 从零建包（不依赖模板 `.bin`） | `devices.json` 的 O62 `blank` 段（逐字段标 A/B/C）+ `Profile` 暴露 + `Builder.blank(profile)` + **488B 空白骨架**（sha256 `a11aa546…`，Kotlin/Python 三方一致）；App「＋新建」→ 机型选择 → 进编辑器 → 导出后刷新快照 | ✅ **78/78 单测绿、`vfc verify` bad=0、`vfc rebuild` 逐字节回环**；**设备接受度 C 级未验证** |
| P3 | DataItem(7) / Widget(9) 载荷编解码（从 RawBlob 透传升级为可读可写） | `payload/DataItem.kt`（公共头 + 6 子类型）、`payload/Widget.kt`（44B 头 + 8B/12B 子项 + 未知尾部）、`PayloadParser` 注册 7/9；形状对不上一律只读透传 | ✅ **85/85 单测绿（新增 7 条）、4 golden 逐字节不变、`vfc verify` bad=0、`vfc rebuild` 逐字节回环**；文本/指针/弧线的**含义**仍 C 级 |
| P4 | 时间位置 + 位数（DataItem 位数/小数位/对齐/前导零 + 帧数一致性） | `Builder.checkConsistency` 三层（图集<10 帧 / 有小数位<12 帧 / ImageValues 值数:帧数 1:1，按 face 解析）；App 属性面板 NumberField 编辑 ImageNumber 位数/小数位/对齐/补零/偏移/间距/旋转 | ✅ 89/89 绿、golden 不变、`vfc verify` bad=0；含义仍 B 级 |
| P5 | 小组件自定义（子项/坐标/尺寸/跳转码 + 引用完整性 + 新增 Widget） | `Builder.refsOf` 扩到 7/9；Widget 子项**步长双复核**；`removeRecord/insertRecord/duplicateRecord`（深拷贝）；`blankWidgetRaw` 48B；App「＋新增元素」（Widget+Layout，一步撤销）+ Widget 面板编辑 | ✅ 95/95 绿、golden 不变、`vfc verify` bad=0；flex/editBox/args 仍 C 级只读 |
| P6 | 装饰图层 + 调色板改色 | `ImageArrayFrames`（帧复制/删除）、`ImageCodec.patchPaletteEntry/patchArrayPaletteEntry`（**只补调色板 4B，不重排、不量化**）；App 长按菜单复制/删除图层 + 索引改色面板（8 预设色） | ✅ 100/100 绿、golden 不变、`vfc verify` bad=0 |
| P7 | AOD face1 完整编辑 | `cloneFace`（深拷贝 + 同面 ref 改指）、`setFaceIndex`(+0x9C)、`setAodFlag`(+0x1E 只在变化时写)；**只允许 faceCount=2 / 160B 面块**；App「常显/息屏」切面 + AOD 页（启用/透明度预览） | ✅ 104/104 绿、golden 不变、`vfc verify` bad=0；`face_count=3`/176B 拒绝 |
| P8 | 圆形可视区（纯 UI，不改导出字节） | `devices.json screen` 段（O62 circle/464/**safe_inset=null**）+ `Profile` 暴露 + `ScreenArea` 纯几何；画布圆外降亮 35%/1dp 虚线圆/保留方框（**不用 Modifier.clip**）；圆外元素警示 + 导出前非阻断警告；工程缩略图 CircleShape+Crop；464 收口到 `state.canvasWidth/Height` | ✅ 108/108 绿、golden 4 逐字节不变、`vfc verify` bad=0；**可视半径 C 级未验证** |
| P9 | 用户报障修复：zip 表盘包 / Widget 尺寸 / 空白包加图 / 导出假成功 | `ZipContainer`（`PK\x03\x04` 嗅探 + 取内部 `resource.bin`，**条目只读不重打包**）、`LayersPanel.buildRows` Widget 尺寸改走载荷尾部 `+44/+46`（原借用块头 `+4/+6` → 一律 0×0）、`EditorState.addImageElement`（Image + Layout，一步撤销）、`SafIo.writeAndVerify`（写完按同一 uri 读回比对字节） | ✅ **117/117 单测绿（新增 9 条）、golden 4 逐字节不变、`out/p9-blank-image.bin` 586B / `8c3e760f…` verify bad=0 + rebuild 逐字节一致**；zip 重打包与 `hashCode` 自洽性 C 级未验证 |
| S1 | **P0 稳定性**：ext-05 这类 3 面/双样式包「打开不坏、导出不丢」 | ①`ImageCodec.decodeList` 改**长度优先**（`[2]` 只作参考）+ 导出把「未压缩却写 `[2]=1`」的块规范化成 0；②`PackageModel.secondaryPreviews`（`FacePreviewBlock`）逐面保留独立预览块（face0 仍唯一可改）；③`setActiveFace` 返回中文原因 + 工具条 Snackbar（不再静默）；新增 `Ext05SpecialTest` 5 条专项 | ✅ **122/122 单测绿（新增 5）、golden 4 逐字节不变、`out/s1-ext05.bin` 的 `vfc verify` = `images=19 ok=19 bad=0`（修前 `bad=4`）、`vfc rebuild` 对多预览产物非逐字节回环但 `f∘f=f` 稳定（vfc 自身缺陷，已冻结）** |
| S2 | **属性↔偏移表（地基，不写产品代码）** | 产出 [`docs/payload-field-map.md`](../format/payload-field-map.md)：DataItem 六类 + Slot + Widget 的「属性名 → 偏移 / 宽度 / 缩放 / 位域 / 长度公式」全表（来源＝`vendor/…/compiler/resources.ts` 的 `commonData`/`encodeText`/`encodePointer`/`encodeProgress`/`encodeSlot`/`encodeWidget`/`flexBits`，属性名以 `O62.json` allow-list 为准）；每条 4 列都带证据样本；新增 `PayloadFieldMapTest` 9 条（逐字段对位 + 读→写幂等 + ≥20 条记录覆盖率闸门） | ✅ **131/131 单测绿（新增 9）、golden 4 逐字节不变**；记录 2 处「参考实现 vs Vela 实测」冲突（Text `+0x06 parameter`、Widget 子项步长/尾部）与 9 条 C 级只读字段 |
| S3 | **Text 可编辑**（0x00） | `payload/DataItem.kt` 的 Text 子类升级为可读可写（格式串 / 数据源个数与 2B 码 / 字号 / 颜色 / 对齐 / 长文本模式字段）；**长度自适应 = 48 + 格式串 + 2n**（改任何字段都重算）；属性面板加「文本」控件组、图层列表 Text 行副标题改「格式串「…」 · N 个数据源」；新增 `TextEditTest` 4 条 | ✅ **139/139 单测绿（S3+S4 合计新增 8）、golden 4 逐字节不变**；`longMode`/`style`/`radius`/`verticalAlign`/`fontId`/`fontWeight` **只读并标「未验证」** |
| S4 | **Pointer 可编辑**（0x30，32B） | 8 个字段（`valueStart`/`valueRange`/`pivotX`/`pivotY`/`angleStart`/`angleRange`，偏移与缩放取 S2 表）+ UI：角度 0.1° 输入 + 滑杆 + **角度盘预览**，越界（中心出画布 / >±360°）只警告不阻断；新增 `PointerEditTest` 4 条 | ✅ **139/139 单测绿、golden 4 逐字节不变**；角度盘方向与 `valueStartSource` 分支仍 C 级 |
| S5 | **多样式 Theme + `+0x1E` 按位 + `+0x9C` 定案** | ①[`p10-flag-semantics.md`](../format/p10-flag-semantics.md) §1.3/§2.2 用 `ext-04/editor.config.json` 的 `themes[]` + **面块长度**定案：`+0x9C` 在 160B 面块是「样式内子面号（0=常显/1=息屏）」，176B 变体里是名字块第 52 字节（恒 0 填充）；②`CombinationFlags` 按位（删 `setAodFlag`，新增 `setAodPresent`/`setSlotOrColorOrMultiThemePresent`/`themeGroups`），App 四条路径统一；③`addStyleFace`（深拷贝 + 引用重指 + 自动置 bit1）/`removeStyleFace`/`insertStyleFace` + 「表盘信息」样式区块；④放开 `face_count>2` 的切面与编辑；⑤导出**块共享**（同类型 + 同字节内容只写一份） | ✅ **152/152 单测绿（新增 8）、golden 4 逐字节不变、`out/s5-ext05-style3.bin`（4 面 1774531 B）/ `vfc verify` = `images=26 ok=26 bad=0`、导出→再解析→再导出逐字节幂等**；⚠ `vfc rebuild` 对多面产物不是逐字节回环（vfc 自身缺陷，`f∘f=f` 稳定）。**真机反馈「切样式重启」后已修：新增普通样式面必须继承源面预览块（format-notes §4.8）** |
| S6 | **组件模板库** | `core-format/.../ComponentTemplates.kt`：5 个模板（轮盘刻度器 12 指针 / 中心大数字 10 帧图集 / 日期行 Text / 天气卡片 10 帧阈值图 / 电量徽章），每个 = 预置记录集（资源块 + 引用它的 Layout）+ `notes`（C 级「未验证」说明）；App 图层页「＋插入组件」→ 选模板 → 居中/手动落点 → **一步撤销**（`EditorState.insertTemplate`）；新增 `ComponentTemplateTest` 4 条 | ✅ **151/151 单测绿（新增 4）、golden 4 逐字节不变、`out/s6-blank-components.bin`（空白包 + 3 模板）`vfc verify` = `images=3 ok=3 bad=0`、`vfc rebuild` **逐字节一致**（4210 B）** |

**P2 的边界（别当成已实现）**：

- 空白包 = 0 记录 / 0 图 / 无预览，**手表是否接受这种表盘没验过（C）**；别对外宣称「新建表盘可用」。
- `+0x10=0x800` / `+0x1E=0x24` 是**同代样本值**，不是格式常量：1.9.x 固件样本里分别是 `0x900` / `0x46`、`0x67`。
  换固件必须重新取样，取值走 `devices.json` 的 `blank` 段，不要写死在代码里。
- 新建工程「保存」= 往 `filesDir/projects/<id>/` 写 bin 快照（空白包才 488B），没有做 `project.json` 持久化。
- **APK 的 sha256 只对某一次打包实例成立**：同一份源码两次 `packageDebug` 的条目 100% 等价（按名比 CRC 全同），
  但 zip 内条目顺序可变 → 总字节与 sha256 会变。核等价性请按条目级 CRC，不要拿旧 sha256 对新包。

**P3 的边界（别当成已实现）**：

- `ImageNumber/ImageValues` 的**布局** A 级（位数/小数位/对齐/前导零、值表 16+4n），**含义** B 级；
  `Pointer/ArcProgress/Text` 只有布局级读写，字段**含义 C 级未验证**。
- Widget 子项实测**两种步长**：`flags & 0x04` 置位时 12B/项（8B `{x,y,ref}` + 4B 未知），否则 8B/项。
  参考实现的「editBox 单 ref」与 Vela 数据不符 → **`flex`/`edit_box`/`args` 本轮不开放**（P5 要样本再定）；
  `w/h` 只在尾部正好 4B 的 56B 家族可用，其余尾部只读原样。
- `Text` 长度字段实测 **+0x2C u8 fmt_len / +0x2D u8 source 数 / +0x2E..0x2F 两个 0**，
  后接格式串（`%d`/`%02d`）与 2B/个数据源码；`vfc` 按 u16 读会全数拒绝（已查明是它的缺陷，不继承）。
- 只读透传的异常 Widget 共 5 条（`ext-01#2` 缺 h,w、`ext-03#46` flags=0x8000、
  `ext-04#6/#14/#30` 的 64B 荒谬 count 形态）——**不要试图「修好」它们**，没有样本就没有真相。
- `Builder.checkReferences` 在 P5 起已覆盖 Layout / DataItem\* / Widget（ref type ∉ 0..9 的 4B 视为「不是引用」跳过）。
- P4 的 `ImageValues.values` 编辑在引擎已支持（`setField("values", List)`），App 面板暂时只读（值表与帧数 1:1 的提示已在导出前）。
- P6 的图集帧增删只有引擎能力（`duplicateArrayFrame/removeArrayFrame`）；App 的图集编辑器尚未接帧增删按钮。
- P8 的 `safe_inset` 仍是 null：**禁止**为了「看起来像圆」而猜表圈遮挡像素；采样方式见 devices.json `_todo`。

**P9 的边界（别当成已实现）**：

- zip 表盘包**只读**：打开时取内部 `resource.bin`，导出产物是**裸 bin**，不会重打包。
  `preview/`、`resources/`、`editor.config.json`、`capability.json`、`hashCode` 一律原样丢弃；
  重新编码后的 `resource.bin` 与 `hashCode`/配置是否自洽 **没有任何样本验证（C）**。
- Widget 的 `w/h` 在载荷尾部（`+44` h / `+46` w），**只有尾部正好 4B 的家族**才有；
  其余尾部显示「尺寸未知」，不要拿块头 `+4/+6` 当 Widget 尺寸（那是 Image/ImageArray 的位置）。
- 新增图片元素走 `encodeImageBlock`（索引 256 + Quantizer，A 级已验证），但**空包里没有预览图、
  也没有任何字体图集**：新增的是一张静态图，不是可用的时间/数据组件。
- 导出写后校验能挡住「提示完成但没有内容 / 被系统写到别处」，**不能**保证外部 App（文件管理器、
  商店）能正常读取；失败文案里给的是读回比对结果。

**P1 的边界（别当成已实现）**：

- 名字只保证 **≤24B = A 级**（`vfc` 只解前 24B）；25..64B 写进保留零区，**设备行为未验证（B）**，
  引擎只 warn 不抛、App 只给次要提示；`0x68=FFFFFFFF` 的多语言 union **不改写（C）**。
- 预览块尺寸不校验（样本是 326×326，属样本事实不是格式约束）；`wf_id(0x28)` 仍只读。
- 撤销栈已泛化为「记录级 + 工程级」两类（`EditorState.Entry` / `MetaEntry`），
  后续 P2（从零建包）、P7（AOD 开关）**必须复用这套**，不要再加反操作分支。

**写侧口径的权威记录在 [`docs/m1-interface.md` §1.7](../format/m1-interface.md)，改格式结论时两处同步。**

---

## 9. 常见坑（都踩过）

| 坑 | 正确做法 |
| --- | --- |
| face 头字段解析错 | 是 `{u16 count, u16 pad, u32 offset}`，偏移 `+0` / `+4`，不是 `+2` |
| **face1 从 0x100 开始** | ❌ 0x100 是 face0 的 72B 名字块；**face_i = 0xA8 + 160*i** |
| 把「元素 blob」当成全部记录 | ❌ 元素区只含 type=0（16B/条），其后才是预览、图像、控件 |
| 图集 `body_len` 算法 | = **Σ段长**，不含 4*count 长度表（报告 §4.2 的描述有歧义） |
| 删预览后文件打不开 | 文件头 `+0x20` 与 face0 `+0x04` **两处指针都要清零** |
| 以为 widget 的 key 按 face 排 | key 全局唯一但归属与大小无关；**数据区才按 key 升序** |
| 把 type 7 叫 Widget、type 9 叫 WidgetAdd | ❌ 已纠正：7=DataItem\*、9=Widget（`docs/format-notes.md` §3.1）；旧常量数值仍在，只是名字 |
| 以为数据源是 u16 小端 | ❌ 码表里的 `0823` 是**两个字节原样写**（物理 `08 23`，读成 u16 LE 会得到 `0x2308`）|
| 拿 edits 改图像 w/h | ❌ 会让块头与像素面不一致；换图/换尺寸请走 `images` / `arrays` |
| 手写 PNG 打不开 | chunk 必须 `struct.pack(">I", len(d)) + type + data + crc`，**前面的长度不能漏** |
| 找不到调色板 | 它在 RLE 流**内部**，前 1024 字节 |
| 量化把半透明抹掉 | 只有 `a == 0` 才算全透明；`0<a<255` 必须保留 alpha（4D 量化） |
| 开抖动后发现包变大 | 正常：抖动让 RLE 涨 30~55%，默认 `dither="none"`，需要抗色带再显式开 |
| 拿 `>>` 做误差扩散 | ❌ Python 负数右移向 -∞ 取整，会产生系统性负偏置；用 `int(dr*7/16)` 或浮点 |
| 以为 `mi7` 同格式 | `mi7` 是 ZIP 工程，明确 out-of-scope |
| `/sdcard` 上 `write`/`edit` 报 `EINVAL` | 改用 `cat > file <<'EOF'` 或 `python3 - <<'PY'` 改写 |
| 以为 `render/install` 能用 | `render` 是 M2 占位；`install` 已移入 `待开发/` |
| 在别的目录跑 `python3 -m vfc` | 必须在仓库根目录跑（`vfc` 不在 sys.path 时 ModuleNotFound） |

---

## 10. 术语

| 术语 | 含义 |
| --- | --- |
| vela | 小米自研穿戴 OS |
| `resource.bin` | vela 表盘包，单文件，含双 face |
| face | 显示状态（face0 常显 / face1 AOD 息屏） |
| 面块（face block） | 160B = 88B 结构头（flags/preview/10 段表）+ 72B 名字块 |
| section | face 内的记录分类（10 个） |
| Layout (Element) | 版式元素（16B：引用 + x/y；**A 级已解**） |
| DataItem\* | type 7：文字/图片数字/区间图片/指针/弧·线进度条（**A 级已解**，靠 +0x03 标签区分） |
| Widget | type 9：微件容器（36B 名字 + 跳转应用码 + 子项坐标 + 可选 flex/args/editBox；**A 级已解**） |
| Sprite / File / Translation / Slot | type 4/5/6/8（**C 级**：只有布局实现，O62 样本无实例） |
| ImageArray | 图集（数字/字符位图序列；**帧表 A 级**，数字图集帧序 M6 已升 **A 级**：0-9/负号/小数点） |
| 字体图集（atlas） | `vfc font` 的产物：一组**同尺寸同基线**的 RGBA 帧 → 一个 ImageArray 块 |
| role | 字体角色：`large_time`（时间大字）/ `small_time`（小字日期）/ `label`（文字标签） |
| em 字号（size） | profile 里 `font.<role>.size`：unitsPerEm 缩放到的像素数，**不是帧高**；帧高由 ascent+descent 推导 |
| RLEv20 | 小米私有游程压缩 |
| preview | `preview_offset` 起的普通单图块（客户端渲染结果） |
| 模板替换式 | M1 的 build 方式：拿已有包当模板，只换单图并重算偏移 |
| O62 | 小米手表 4 / S4 / S4 eSIM |

---

## 11. 判定"我该不该改"的四个问题

动手前先答：

1. **这个改动需要读 `probe/jadx_*` 吗？** 需要 → 停下来，先看有没有已提炼的结论可用
2. **要不要引入依赖或外部代码？** 要 → 先查 `docs/external-sources.md` 的许可证表
3. **有没有验收标准？** 没有 → 先写测试，再写功能（`tests/roundtrip.py` 是现成的模板）
4. **这是不是要做两遍？** 是 → 只写 Kotlin（`vfc/` 已冻结，见 §0.1）。判断标准很简单：
   **这功能会出现在 App 里吗？会 → 写 Kotlin；不会 → 大概率不该做。**

---

## 12. 找东西的快捷方式

| 想知道 | 去哪 |
| --- | --- |
| 某个偏移是什么 | `docs/m1-interface.md` §1 / `probe/resource-bin-逆向记录.md` |
| 某字段是什么语义 / 可信度几级 | `docs/format-notes.md` §4 + `vfc/semantic.py` 的 docstring |
| 第三方规范哪里跟我们冲突 | `docs/format-notes.md` §3 |
| v2 工程怎么写 | `docs/project-schema.md` §3.5 + `samples/project-edit-example/project.json` |
| 打包顺序 / 空段 offset / key 编号 | `docs/m1-interface.md` §1.3~§1.5 |
| 某机型支持到哪 | `python3 -m vfc devices` |
| 工程文件怎么写 | `docs/project-schema.md` + `samples/project-example/project.json` |
| 某外部资料能不能用 | `docs/external-sources.md` |
| 为什么这样设计 | `docs/design-v1.md` |
| **要开工写 Kotlin / Compose** | [`docs/apk-plan.md`](apk-plan-kotlin.md)：模块级任务 + golden SHA-256 + 页面清单 + 开工顺序 |
| APK 构建出来放哪 | `apk构建/`（**不入库**，命名与日志要求见 [`apk-plan.md`](apk-plan-kotlin.md) §1.1 和该目录 README） |
| 安装为什么停 / 怎么恢复 | `待开发/README.md`（不入库） |
