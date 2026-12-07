> ⚠️ **已归档（2026-12 仓库整理）**。这是 **Kotlin 1.0.2 历史快照**（152 用例、250 条判定的出处），状态列只描述旧栈。
> 新栈的能力与排期见 [`../roadmap.md`](../roadmap.md)、[`../features.md`](../features.md)；本表继续作为**需求条目与证据索引**追溯，旧实现已在维护者本地归档（不随首发公开）。

# 功能清单（需求基线）

> ⚠ **2026-12-04 口径更新**：本文记录的是 **Kotlin 1.0.2（旧栈）** 的实现状态，现在**只作为「需求基线」使用**。
> 新实现（TS 单栈 + Android 单端）的状态按 [`app-plan.md`](app-plan-2026-12.md) 的 **V0.1–V1.0** 重挂：
> 旧 ✅ 不等于新栈已实现，旧 ⬜ 也不等于新栈不会做。判断「新栈做没做」请查 V 阶段验收。
> 本文的 §21 规则缺口（R-01…R-15）**仍然有效**；解码器新增缺口 R-16…R-20 见 [`decoder-spec.md`](../decoder-spec.md) §9。

> 作用：把三件事分开摆在桌面上 —— **设计说要做的**、**代码已经做到的**、**还缺规则所以做不到的**。
> 基线：**`1.0.2 (versionCode 3)`**，APK sha256 `e82c9e36…`（`apk构建/1.0.2/horosmith-1.0.2-debug-20261204-0716.apk`），单测 **151/151 绿**。
> 生成时间：2026-12-04（S6 收尾时按代码逐条核定）。编号（`P-01`、`R-03`）用于在 issue、对话、下一阶段计划里互相引用。

---

## 0. 怎么读这份表

**状态**（四态，互斥）：

| 状态 | 含义 |
| --- | --- |
| ✅ | 代码已实现，有测试或实测证据，UI 有入口 |
| 🟡 | 实现了一部分，或实现了但**有明确边界/未接 UI/未验证**（每种都在「缺口」列写明） |
| ⬜ | 未实现（含「引擎支持但 UI 没接」「规则未明无法做」） |
| ⏸ | **阶段暂停**（不是做不到，是当前明确不做，材料移入 `待开发/`） |

**级别**沿用 [`format-notes.md`](../format/format-notes.md) 的 A / B / C 可信度：

| 级别 | 含义 | 后果 |
| --- | --- | --- |
| A | 样本逐字节确认 | 可当事实写回 |
| B | 多点一致但未逐字节确认 | 可读写，界面要标「B 级」 |
| C | 未经样本验证 | **只做布局级只读透传，禁止当事实展示** |

> 一条铁律：`C 级字段不许写回`。所以 R 章（规则缺口）里每补一条，才解锁一条 ⬜ 功能。
> 反过来，凡是标 ⬜ 又注明「缺规则」的，**不是排期问题，是取证问题**。

### 0.1 当前口径（2026-12-04 决策，覆盖本文档其它说法）

> **只产出裸 `resource.bin`，不产出 zip 表盘包。** 装机交给用户自己的外部工具（如 AstroBox）。
> 依据见 [reference-inventory.md](../compliance/reference-inventory.md) §0：社区通行装机就是裸 bin + AstroBox，
> 现有参考实现也只「编译 BIN」；zip 封装层（`hashCode`/`capability.json`/`description.xml`/`preview` 系列）
> 没有任何外部资料可对照。
> **因此 §14 的 Z-01…Z-07 与 §13 的 X-09 标 ⏸（取消目标），不是推迟。**

---

## 1. 总览

| 分组 | 章 | ✅ | 🟡 | ⬜ | ⏸ |
| --- | --- | ---: | ---: | ---: | ---: |
| 页面与入口 | §2 | 14 | 0 | 5 | 0 |
| 打开与导入 | §3 | 8 | 4 | 3 | 0 |
| 画布 | §4 | 10 | 2 | 3 | 0 |
| 图层列表 | §5 | 11 | 1 | 6 | 0 |
| 属性编辑 | §6 | 21 | 8 | 3 | 0 |
| 图片 / 图集 / 裁剪 | §7 | 10 | 3 | 4 | 0 |
| 调色板 | §8 | 4 | 1 | 3 | 0 |
| 数据项 / 文本 | §9 | 6 | 2 | 3 | 0 |
| 小组件 Widget | §10 | 11 | 0 | 2 | 0 |
| 多面 / 样式 / AOD | §11 | 9 | 2 | 3 | 0 |
| 表盘信息 | §12 | 5 | 2 | 2 | 0 |
| 导出 | §13 | 8 | 1 | 3 | 1 |
| 打包与装机 | §14 | 0 | 1 | 1 | 8 |
| 机型与压缩 | §15 | 2 | 2 | 6 | 1 |
| 字体 | §16 | 3 | 1 | 3 | 1 |
| 工程与持久化 | §17 | 4 | 1 | 3 | 0 |
| 撤销 / 脏标记 | §18 | 6 | 1 | 0 | 0 |
| 关于 / 合规 | §19 | 8 | 0 | 0 | 0 |
| 质量与验证 | §20 | 8 | 2 | 4 | 0 |
| **合计** | | **148** | **34** | **57** | **11** |

**一句话结论**：`打开 → 改 → 导出裸 resource.bin` 这条主链路是通的；**S1~S6 之后**还多了三条侧链：
3 面/多样式包可切可编辑（S5）、组件模板可一键插入（S6）、多预览块逐面保留（S1）。
**只剩两头** —— 上游「新造内容」（规则缺口**大部分已有外部资料可解**，见 §21 与
[reference-inventory.md](../compliance/reference-inventory.md) §5）、下游「zip 封装」**已取消**（§0.1）。
剩下的主要是 **C 级取证**（真机验证、`safe_inset`、`valueStartSource` 分支、176B 变体写回）与**多机型**；
`+0x1E` 按位与 `+0x9C` 语义已在 S5 定案落地。

---

## 2. 页面与入口

| 编号 | 页面 / 入口 | 状态 | 证据 | 缺口 / 条件 |
| --- | --- | --- | --- | --- |
| P-01 | 工程列表页（最近工程、缩略图、重命名、删除、刷新、暗亮主题、关于入口） | ✅ | `ui/projects/ProjectsScreen.kt` | 列表是**应用私有目录副本**，不是原文件 |
| P-02 | 编辑器主屏（顶栏 + 工具条 + 画布 + 图层面板 + 属性面板） | ✅ | `ui/editor/EditorScreen.kt` | — |
| P-03 | 图层 / 元素面板（可折叠「素材」区） | ✅ | `ui/layers/LayersPanel.kt` | 见 §5 |
| P-04 | 属性面板（按记录类型分 6 个分支 + 其它类型只读兜底） | ✅ | `ui/props/PropertiesPanel.kt:102-106` | 见 §6 |
| P-05 | 图集编辑器（帧序标注 + 单帧替换 + 批量替换） | ✅ | `ui/atlas/AtlasScreen.kt` | 见 §7 |
| P-06 | 裁剪页（相册选图、强制裁剪、旋转 90°、重置、预估色数） | ✅ | `ui/media/CropScreen.kt` | 只按记录原始 w/h 裁，不能任意比例（R4） |
| P-07 | 导出页（校验列表 + 预计大小 + SAF 写盘 + 撤销导出） | ✅ | `ui/export/ExportScreen.kt` | 只出裸 `resource.bin` |
| P-08 | 表盘信息（弹窗：名字、预览图、机型与画布、息屏状态） | ✅ | `ui/props/WatchInfoPanel.kt` | 见 §12 |
| P-09 | 关于页（GPL-3.0 合规、组件/致谢/字体清单、源码取得说明） | ✅ | `ui/about/AboutScreen.kt` | 依赖 `assets/third-party.json` |
| P-10 | 许可证全文页 | ✅ | `ui/about/LicenseScreen.kt` | 校验与仓库根 `LICENSE` 35149 B 一致 |
| P-11 | 新建时的机型选择（只允许 `status=ready` 的机型） | ✅ | `ProjectsScreen.kt`（「仅解析（status），写包未验证，暂不能新建」） | 当前只有 O62 = ready |
| P-12 | 息屏（AOD）**独立编辑页** | ⬜ | `apk-plan.md §4.1 #8`（线 B 才做） | 现在只有「切面 + 启用/停用」 |
| P-13 | 字体页（TTF → 角色 → 12 帧图集） | ⬜ | `apk-plan.md §4.1 #7`；`HANDOFF.md` M6 #17 未完成 | 见 §16 |
| P-14 | 设置页（全局偏好） | ⬜ | 无对应文件；主题切换在工程列表里 | — |
| P-15 | 错误详情 / 诊断日志页 | ⬜ | 只有 snackbar + 「复制错误原因」 | 用户报障只能靠复制文本 |
| P-16 | 首启动引导 / 权限说明引导 | ⬜ | — | 现无引导，靠关于页文字 |
| P-17 | 面板把手三档（peek 88dp / 45% / 88%）+ 展开/全屏/收起 | ✅ | `EditorScreen:341/388` | — |
| P-18 | 全局加载遮罩（72% 底色 + 进度条 + 文案） | ✅ | `AppRoot:450` | — |
| P-19 | 「＋插入组件（模板）」入口（图层页 → 5 个模板 → 落点居中/手动 → 一步撤销） | ✅ | **S6**：`LayersPanel.TemplateDialog` + `EditorState.insertTemplate` | 模板图形是程序生成的占位图；C 级字段插入后提示「未验证」 |

---

## 3. 打开与导入

| 编号 | 功能 | 状态 | 证据 | 缺口 / 条件 |
| --- | --- | --- | --- | --- |
| O-01 | 打开裸 `resource.bin`（魔数 `5AA53412`） | ✅ | `AppRoot.openBytes`、`Container.kt` | — |
| O-02 | 打开 **zip 表盘包**：嗅探 `PK\x03\x04` → 取内部 `resource.bin` | ✅ | `ZipContainer.kt`（P9） | **只读**：不重打包、不读 config |
| O-03 | 选到 PNG/JPEG 时明确提示「这是图片不是表盘包」 | ✅ | `ZipContainer.looksLikeImage()` | — |
| O-04 | zip 里没有 `resource.bin` 时明确报错 | ✅ | `ZipContainer.extractResourceBin()` 返回 null | — |
| O-05 | 内部条目大小写不敏感、多份同名取「魔数正确且最大」 | ✅ | `ZipContainerTest` 5 条 | — |
| O-06 | 最近工程列表 + 应用私有目录副本缓存（原文件不动） | ✅ | `data/ProjectStore.kt` | 缓存的是**字节**，不是可编辑工程 |
| O-07 | 打开失败原因分流（无权限 / 损坏 / 图片 / zip 无芯） | ✅ | `openFailText`、`SafIo` | — |
| O-08 | 解析进度提示（「正在解析 3.2 MB…」） | ✅ | `AppRoot` | 无进度条百分比 |
| O-09 | 解析 zip 内的 `editor.config.json` / `capability.json` / `hashCode` / `preview` | ⬜ | `ZipContainer.entryNames()` 只列名 | **这是 §14 与 §21 的前置** |
| O-10 | 从分享（`ACTION_SEND`）/ 文件管理器直接打开 | ⬜ | manifest 无 `SEND` intent-filter | 只能走 App 内「打开 .bin」 |
| O-11 | 机型自动探测（从包结构 + profile 匹配） | 🟡 | `Profile`/`Profiles`；`devices.json` 9 机型 | 只有 O62 是 `ready`，其余 `planned` 尺寸未知 |
| O-12 | `176B` 变体面块：**读** / **写** | 🟡 | `Container.kt:140` 读支持；`PackageWriter` 拒绝写 | 写回未实现（C 级，G2） |
| O-13 | `face_count=3`：**读** / **写** | ✅ | **S5 起 160B 标准布局的 3 面/多面可读可写**（切面、改记录、新增/删除样式面；`ext-05` 3 面导出幂等） | 176B 变体仍只读（`+0x9C` 是名字填充，C 级） |
| O-14 | 隐藏记录 `type 0x0A/0x0B` | ⬜ | 仅 `apk-plan.md:292` 提及，**vfc 无常量、全样本 0 条** | 文档孤证，未证实 |
| O-15 | 大文件（>1 MB）打开性能 | 🟡 | UI 有「大包解析需要几秒」提示 | 无缓存/无并行解码 |

---

## 4. 画布

| 编号 | 功能 | 状态 | 证据 | 缺口 / 条件 |
| --- | --- | --- | --- | --- |
| C-01 | 逻辑坐标 464×464（来自 profile，不硬编码） | ✅ | `state.canvasWidth/Height`、`Profile.screen` | 其他机型分辨率未知 |
| C-02 | 双指缩放 25%~400% | ✅ | `EditorCanvas` `calculateZoom` | — |
| C-03 | 平移（双指拖动 + `zoom>1` 时单指平移） | ✅ | `calculatePan`；单指分支在 `EditorCanvas:267` | 单指平移仅在按下不命中选中元素时生效 |
| C-04 | 拖元素 1:1 改 x/y（带撤销） | ✅ | `onMoveElement` + `Edit.SetField` | 只对 Layout（有 x/y 的记录） |
| C-05 | 吸附 + 中心/四边对齐辅助线 | ✅ | `snapPosition` / `GuideLines` | — |
| C-06 | 选中框（2dp）+ 8 个手柄 | 🟡 | `EditorCanvas:366-371` | 手柄**只绘制不可拖** |
| C-07 | 拖手柄改尺寸 | ⬜ | 无对应手势分支 | 需要「改 w/h 后重编码图像」的链路 |
| C-08 | 视图旋转（顺时针 +90°） | ✅ | 工具条「旋转」（`EditorScreen:197`） | 只转视图，不改元素坐标；「适配」不复位旋转 |
| C-09 | 圆外降亮 35% + 1dp 虚线圆 + 保留方形边界线 | ✅ | P8；`不用 Modifier.clip` | 纯 UI，不改导出字节 |
| C-10 | 「超出可视区」元素警示（画布角标 + 图层副标题） | ✅ | `EditorCanvas` `⚠` | — |
| C-11 | 真实表圈遮挡半径 `safe_inset` | ⬜ | `devices.json` O62 `safe_inset=null` | 需真机量（不许猜） |
| C-12 | 预览渲染不走引擎（`ImageBitmap` 直画） | ✅ | `SceneBuilder`/`EditorCanvas` | 好处：编辑不产生字节副作用 |
| C-13 | 引擎未就绪时的占位与 warning | ✅ | 「预览占位：格式引擎尚未就绪」 | — |
| C-14 | 图层显隐开关（点眼睛隐藏） | ⬜ | 「显隐只读：格式里没有独立显隐位」 | **格式无此概念**，不是没做 |
| C-15 | 时间/步数等数据源的**静态模拟值**（预览「走起来」） | 🟡 | `SceneBuilder` 有数字帧合成 | 无实时时钟驱动预览 |

---

## 5. 图层列表

| 编号 | 功能 | 状态 | 证据 | 缺口 / 条件 |
| --- | --- | --- | --- | --- |
| L-01 | 元素（Layout）列表，面感知标题（`face0 · 主表盘` / `face${n} · 息屏（AOD）`） | ✅ | `LayersPanel` | — |
| L-02 | 「图像与图集」素材分组 | ✅ | `assets` 分组 | — |
| L-03 | 小组件分组 + 子项展开（`子项 i → x,y`） | ✅ | `Widget` 分支 | — |
| L-04 | 缩略图（图像/图集解码失败提示） | ✅ | `image/RecordThumb.kt` | — |
| L-05 | 尺寸显示：Widget 走载荷尾部 `+44/+46`（P9 修正 0×0） | ✅ | `RawRead.widget()` | 尾部非 4B 时显示「尺寸未知」 |
| L-06 | 选中联动（列表 ↔ 画布 ↔ 属性面板） | ✅ | `Selection(face, type, index)` | — |
| L-07 | 「＋新增元素」= Widget + 引用它的 Layout（一步撤销） | ✅ | `EditorState.addWidget`（P5）：名字默认「小组件」，宽高默认 120×60（8..464） | 新增的是 **48B 空壳小组件**（0 子项，画布上看不见东西） |
| L-08 | 「＋新增图片」= 相册选图 → 索引色量化 → Image + 居中 Layout | ✅ | `EditorState.addImageElement`（P9） | 名字 ≤36 字节 |
| L-09 | 长按菜单：复制图层（资源深拷贝 + 同面 ref 改指副本） | ✅ | `duplicateElement`（P6） | ref 无 face 位，只能同面 |
| L-10 | 长按菜单：删除图层（引用的资源保留） | ✅ | `removeElement`（P6） | — |
| L-11 | 调整图层顺序（上移/下移/置顶/置底） | ⬜ | 引擎无 `moveRecord`，UI 无入口 | 需要重排 Layout 记录 + 重算偏移 |
| L-12 | 拖拽排序 | ⬜ | 同上 | 同上 |
| L-13 | 多选（批量移动/删除） | ⬜ | `selection` 是单值 | — |
| L-14 | 新增 DataItem（文本/数字组件，非空壳） | ⬜ | `apk-plan.md` G1 | 需构造 payload + 引用校验 |
| L-15 | 新增 ImageArray（多帧图集） | ⬜ | G1 范围 | 需帧表构造 |
| L-16 | 列表内显隐列 / 锁定列 | ⬜ | 格式无显隐位；`Common.kt` 有「锁定」控件文本 | — |
| L-17 | 引用缺失提示（`引用 0x… 缺失`） | ✅ | `LayersPanel` | — |
| L-18 | 「素材」页选中时按当前面定位 | 🟡 | `LayersPanel.kt:554` 构造 Selection 写死 `face=0` | **缺陷**：在息屏（face1）下从素材页选图/图集会落到 face0 |

---

## 6. 属性编辑（按记录类型）

| 编号 | 类型 / 字段 | 状态 | 证据 | 缺口 / 条件 |
| --- | --- | --- | --- | --- |
| E-01 | Layout：`x` / `y`（数字输入 + 拖拽） | ✅ | `ElementProperties` | — |
| E-02 | Layout：尺寸展示（取自引用资源） | 🟡 | 只读展示 | 改尺寸 = 重编码图像（C-07 依赖它） |
| E-03 | Layout：引用的图像 / 图集 / 组件信息与跳转入口 | ✅ | `ElementProperties` | — |
| E-04 | Image：替换像素（相册 → 裁剪 → 量化 → 写回） | ✅ | `ImageProperties` + `CropScreen` | 尺寸强制等于原记录 w/h |
| E-05 | ImageArray：打开图集编辑器 | ✅ | `ArrayProperties` | — |
| E-06 | Image：调色板（索引 + 当前色 + 8 预设） | ✅ | `PaletteSection`（P6） | 只补 4B，不重排不重量化 |
| E-07 | ImageArray：调色板 | ✅ | `PaletteSection(isArray=true)` | 同上 |
| E-08 | DataItem「来源」（数据源码） | 🟡 | `VelaReadOnlyRow`，理由「166 码表属 B 级，换源会改变整条元素含义」 | 只读；码表见 R-04 |
| E-09 | DataItem「类型」（子类型） | 🟡 | 只读，理由「改它等于换记录形状」 | 换形状应走「新增记录」（L-14） |
| E-10 | ImageNumber：总位数（0..15） | ✅ | `apply("total_digits")` | B 级含义 |
| E-11 | ImageNumber：小数位 | ✅ | `apply("decimal_digits")` | — |
| E-12 | ImageNumber：对齐（右 0 / 左 1 / 中 2） | ✅ | `apply("align")` | 与 Text 的对齐表**不是同一张** |
| E-13 | ImageNumber：前导零 / 尾随零 | ✅ | `ToggleRow` | — |
| E-14 | ImageNumber：小数偏移 `decimal_offset_x` | ✅ | `apply` | — |
| E-15 | ImageNumber：字间距 `space` | ✅ | `apply` | — |
| E-16 | ImageNumber：旋转 `rotation` | ✅ | `apply` | — |
| E-17 | ImageNumber：图集引用 | 🟡 | 只读行 | 换图集 = 改 ref，未开放 |
| E-18 | ImageValues：值表（阈值列表） | 🟡 | 只读行「值表」 | 编辑需 1:1 帧数校验（已有 check） |
| E-19 | Text：格式串 + 数据源个数与 2B 码（**长度自适应** `48+fmt+2n`） | ✅ | **S3**：引擎可写 + 属性面板「文本」控件组（`PropertiesPanel` Text 分支）；`TextEditTest` 4 条 | 渲染含义仍 C 级（`longMode`/`style`/`radius` 只读并标「未验证」）；画布不渲染文字 |
| E-20 | Pointer：角度（0.1°）/ 量程（×256）/ 中心点 + 角度盘预览 | ✅ | **S4**：引擎可写 + 属性面板控件（`AngleField` / `AngleDial`）；`PointerEditTest` 4 条 | 角度盘 0° 方向与顺逆时针是**预览假设**（未验证）；`valueStartSource` 分支仍 C 级只读 |
| E-21 | ArcProgress（弧进度）起止角/粗细 | 🟡 | **引擎可写**（`DataItem.kt:455`） | 属性面板无控件；含义 C 级 → R-07 |
| E-22 | LineProgress 字段 | 🟡 | 有实例 6 条；**引擎可写**（`DataItem.kt:592`） | 面板只显示级别徽标，无字段控件；含义 B/C 级 |
| E-23 | Widget：名字（≤36 字节 UTF-8） | ✅ | `WidgetProperties` + 字节计数 | — |
| E-24 | Widget：名字引用（`name ref`） | ✅ | 同上 | — |
| E-25 | Widget：跳转码（A 级实测码表下拉） | ✅ | `SectionTitle("跳转（A 级实测码）")` | 码表外的码给显式提示，不静默改 |
| E-26 | Widget：宽 / 高（尾部 4B 家族） | ✅ | P5 + P9 | 非 4B 尾部只读 |
| E-27 | Widget：子项 `x/y`（逐项） | ✅ | `子项 $i →` 编辑 | — |
| E-28 | Widget：子项增删 | ⬜ | `WidgetPayload` 只有 `setItem`（`Widget.kt:227`）；面板自认「后续版本再开子项增删」 | 需要 12B/8B 步长下的重建 |
| E-29 | Widget：`flex` / `editBox` / `args` | ⬜ | 面板显式标注只读 | 见 R-05 |
| E-30 | Widget：预览图 `preview ref` | ⬜ | 只读 | — |
| E-31 | 其它类型（1/4/5/6/8）：只读 + C 级说明 | ✅ | `OtherProperties`「不许写回」 | 兜底设计，不是功能缺失 |
| E-32 | 「恢复默认」（组件跳转码复位） | 🟡 | 按钮已画（`PropertiesPanel.kt:263`） | **当前置灰不可点** |

---

## 7. 图片 / 图集 / 裁剪

| 编号 | 功能 | 状态 | 证据 | 缺口 / 条件 |
| --- | --- | --- | --- | --- |
| I-01 | 单图（Image）解码 / 编码（RLEv20 + 索引色） | ✅ | `ImageCodec`、`Rle` | v10/v11 ⬜（§15） |
| I-02 | 图集（ImageArray）解码 / 编码，帧头 8B | ✅ | `ImageCodec`、`payload/ImageArray*.kt` | — |
| I-03 | 索引色量化（≤256 色，含伪色表） | ✅ | `Quantizer.kt`（478 行） | 量化误差用 MAE 评估 |
| I-04 | 从相册导入并**强制裁剪到记录原始 w/h** | ✅ | `CropScreen` | 线 A 不提供任意比例（R4） |
| I-05 | 裁剪页：旋转 90° / 重置 / 预估色数 / 表盘色背景 | ✅ | `CropScreen` | — |
| I-06 | 裁剪页：「自由 / 比例」模式 | 🟡 | 控件存在，文案「线 A 不提供任意比例」 | 模式不可真正自由 |
| I-07 | 图集编辑器：帧列表 + 帧序标注（0-9 / 负号 / 小数点）校验提示 | ✅ | `AtlasScreen`（「✓ 与标准一致」等 5 种判定） | — |
| I-08 | 图集：单帧替换 | ✅ | `AtlasScreen` | — |
| I-09 | 图集：批量替换（选 N 张，按帧序强制裁剪） | ✅ | `选择 $count 张` | 张数必须精确匹配 |
| I-10 | 图集：复制帧 / 删除帧 | 🟡 | 引擎有 `ImageArrayFrames.duplicateFrame/removeFrame`（P6） | **UI 无入口** |
| I-11 | 图集：新建一张图集（选 N 图 → 生成记录） | ⬜ | G1 范围 | — |
| I-12 | 图集：改帧序（重排帧） | ⬜ | — | 需要同步更新引用侧位数/小数位校验 |
| I-13 | ImageValues 阈值图集生成 | ⬜ | `font-atlas-spec.md` 明确不做阈值图集 | 见 R-06 |
| I-14 | 图像块 w/h 修改（重采样） | ⬜ | 无重采样链路 | 依赖 C-07 |
| I-15 | 非索引色图像（`true24`/`sign=0x05`、`true32`/`0x00`）读写 | 🟡 | `ImageCodec` 定义了 5 种 sign（index256 `0x10` / gray `0x0E` / index16 `0x09` / true32 `0x00` / true24 `0x05`） | `true24` 只有 `ext-03` 一个样本（101 张未压缩图）；**O62 主流是 index256** |
| I-16 | 图像质量评估（MAE 报告） | ✅ | `Builder.qualityMae` | 仅在测试/校验侧用 |
| I-17 | **图集块「长度优先」判定**（`[2]` 只作参考；未压缩却写 `[2]=1` 的块在导出时规范成 0） | ✅ | S1：`ImageCodec.decodeList` / `normalizeArrayHeader` / `ImageArrayFrames.split`；`Ext05SpecialTest` 5 条 | ext-05 实测 `[2]=1` 与 `[2]=0` 的 body 逐字节相同 → 只认长度；`vfc verify` 从 `bad=4` 变 `bad=0` |

---

## 8. 调色板

| 编号 | 功能 | 状态 | 证据 | 缺口 / 条件 |
| --- | --- | --- | --- | --- |
| K-01 | 读 256 色 BGRA 调色板 | ✅ | `ImageCodec.palette` | — |
| K-02 | 改单个色项（只补 4B，不重排、不重量化） | ✅ | `patchPaletteEntry`（P6） | 这是设计上的安全选择 |
| K-03 | 图集（多帧）调色板补丁 | ✅ | `patchArrayPaletteEntry` | — |
| K-04 | 8 个预设色 | ✅ | `PaletteSection` | — |
| K-05 | 「表盘色」取色（从背景取主色） | 🟡 | `CropScreen` 有「表盘色」 | 仅裁剪页局部 |
| K-06 | 全局配色方案（colorGroupTable / +0x?? 全局色） | ⬜ | `editor.config.json` 有 `colorGroupTable` | 见 R-03 |
| K-07 | 批量改色（跨记录/跨面统一改一个色） | ⬜ | — | — |
| K-08 | 调色板重排 / 重量化（超过 256 色时） | ⬜ | 明确不做（会破坏既有像素索引） | 属设计取舍 |

---

## 9. 数据项 / 文本

| 编号 | 功能 | 状态 | 证据 | 缺口 / 条件 |
| --- | --- | --- | --- | --- |
| D-01 | DataItem 公共头解析（source / subtype / renderRule / supportRecolor / parameter） | ✅ | `payload/DataItem.kt` | A 级 |
| D-02 | 6 个子类型的形状识别（Text / ImageNumber / ImageValues / Pointer / Arc / Line） | ✅ | 同上 | 形状对不上 → `RawBlob` 透传 |
| D-03 | 数据源码表（166 项，`timeHour` 等，B 级） | ✅ | `data/SourceNames.kt` | 只展示，不可切换（E-08） |
| D-04 | 子类型中文名（`RawRead.subtypeName`） | ✅ | `RawRead.kt` | — |
| D-05 | 渲染规则 `render_rule` 编辑 | ⬜ | 显式标注「属线 B」 | 含义 B/C |
| D-06 | 换数据源（改 `source` 才能让元素显示别的东西） | ⬜ | E-08 只读 | 需 166 码表升 A + 真机验证 |
| D-07 | Text：字号 / 颜色 / 对齐 | 🟡 | **S3**：面板可改（`font_size` / `color` / `align`，`TEXT_ALIGN_CODES` 左0/中1/右2） | **颜色通道序 B/G/R 是 B 级**、渲染含义 C 级；只给 8 个预设色 + 当前值展示 |
| D-08 | Text：格式串与数据源个数（u8/u8 实测） | ✅ | **S3**：面板可改格式串、逐个 2B 数据源码、可增删数据源；占位符个数与数据源个数不一致时给（非阻断）警告 | 含义验证仍需真机 |
| D-09 | Text：真正渲染中文字形进图集 | ⬜ | §16 | — |
| D-10 | 数字组件「位数 ↔ 图集帧数」一致性校验 | ✅ | `Builder.checkConsistency`（3 层，P4） | `<10 帧`、`有小数位<12 帧`、`ImageValues 值:帧 1:1` |
| D-11 | 支持重着色 `support_recolor` | 🟡 | 公共头已解析 | 无 UI |

---

## 10. 小组件 Widget（type 9）

| 编号 | 功能 | 状态 | 证据 | 缺口 / 条件 |
| --- | --- | --- | --- | --- |
| W-01 | Widget 44B 头解析（名字/name ref/preview ref/子项数/flags/应用码） | ✅ | `payload/Widget.kt` | A 级 |
| W-02 | 子项 8B / 12B 双步长识别（`flags & 0x04`） | ✅ | P5「步长双复核」 | 实测验证 |
| W-03 | 未知尾部原样保留（4/8/12/16/20/24B） | ✅ | 同上 | 只有尾部正好 4B 才能定位 w/h |
| W-04 | 子项坐标编辑 | ✅ | E-27 | — |
| W-05 | 尺寸编辑（w/h） | ✅ | E-26 | 仅 56B 家族 |
| W-06 | 跳转码编辑（无跳转/心率/步数卡路里/睡眠/音乐/天气/支付宝/闹钟/微信支付/组1） | ✅ | E-25 | 码表 A 级；码表外的码给显式提示 |
| W-07 | 新增空壳小组件（48B） | ✅ | `blankWidgetRaw`（P5） | 画布上看不见（0 子项） |
| W-08 | 新建**有内容的**组件（带子项/图集引用） | ✅ | **S6**：`ComponentTemplates`（5 个模板 = 资源块 + 引用它的 Layout，可一步撤销） | 模板含 `ImageNumber`/`ImageValues`/`Pointer`/`Text`，不是空壳 Widget |
| W-09 | 组件模板库（轮盘刻度器 / 中心大数字 / 日期行 / 天气卡片 / 电量徽章） | ✅ | **S6**：`core-format/.../ComponentTemplates.kt` + `ComponentTemplateTest` 4 条 | 5 个都过 `checkReferences`/`checkConsistency`；**语义与视觉效果 C 级未验证**（真机才知） |
| W-10 | 引用完整性校验（`Builder.refsOf` 扩到 7/9） | ✅ | P5 | ref = `{index u24, type u8}`，**无 face 位** |
| W-11 | `flex` / `editBox` / `args` 编辑 | ⬜ | R-05 | — |
| W-12 | 组件内「应用图标 / preview」引用替换 | ⬜ | E-30 | — |
| W-13 | 异常形状 Widget 只读透传（5 条实测） | ✅ | `ext-01#2`、`ext-03#46`、`ext-04#6/#14/#30` | **不要试图「修好」** |

---

## 11. 多面 / 样式 / AOD

> 这一章是本清单里**最需要重写**的一章：`ext-02.bin` 实测 3 面，且面名 `样式1 / 样式1 / 样式2`，
> `+0x9C` 的 u32 是 **0 / 1 / 0** —— 说明它**不是面序号**，而是「样式内子面号」。
> 现有实现按「face0=常显 / face1=息屏」硬编码，这个结论需要修正（见 R-01）。

| 编号 | 功能 | 状态 | 证据 | 缺口 / 条件 |
| --- | --- | --- | --- | --- |
| F-01 | 读多面（任意 `face_count`） | ✅ | `Container.kt`；实测 2 面与 **3 面**都能解析 | — |
| F-02 | 切面（常显 / 息屏） | ✅ | `setActiveFace` | 语义按「0=常显 1=AOD」假设 |
| F-03 | 启用息屏 = 克隆常显进 face1 + **按位置 bit2** | ✅ | **S5**：`setAodEnabled` 四条路径统一 `model.setAodPresent(value != null)`（启用/撤销/停用/重做） | 只动 bit2，bit1 与固件基础位原样保留；仍限 faceCount=2 + 160B |
| F-04 | 停用息屏 = 清空 face1 记录 | ✅ | 同上 | — |
| F-05 | 面名读写（`样式1` 等 72B 名字块） | 🟡 | 名字块 72B 可读写 | 名字编辑无 UI；`+0x9C` 语义未定（p10 §1.3） |
| F-06 | 息屏全局透明度（预览用） | 🟡 | `aodOpacity`，文案「格式里没有验证过的全局透明度字段，所以不写进导出字节」 | **只影响预览** |
| F-07 | 息屏只保留低亮度元素的**提示** | ✅ | 文案「OLED 息屏下大面积亮色更耗电」 | 仅提示，不自动删 |
| F-08 | **多样式（theme）**：新增/克隆/切换/删除样式面 | ✅ | **S5**：`addStyleFace`（深拷贝 + 引用重指 + 自动置 bit1 + **继承源面预览块**）/`removeStyleFace`/`insertStyleFace`；「表盘信息」样式区块 | 真机反馈「切样式重启」→ 已修「新面缺预览块」（format-notes §4.8）；**多普通样式的面顺序仍 C 级未定案** |
| F-09 | `+0x9C` 语义定案（160B=样式内子面号 0/1；176B=名字块填充） | ✅ | **S5**：`format-notes §4.5.5`（把面块长度纳入对照后矛盾消失）+ `setFaceIndex` 只允许 0/1 且只对 160B 生效 | 176B 一律不碰（写 0 无害、写面号会破坏名字区） |
| F-10 | `face_count>2` 的**切面与编辑** | ✅ | **S5**：`setActiveFace` 放开面数（只挡 176B 变体）；工具条切面按钮循环全部面 | `cloneFace` 仍只允许 2 面（启用息屏专用） |
| F-11 | 每面独立的 AOD 开关（多面时哪个是 AOD） | ⬜ | `aod_flag` 是**头级**单值 | 多面语义未明 |
| F-12 | AOD 独立页（独立图层树 + 独立预览） | ⬜ | P-12 | — |
| F-13 | 样式名/样式切换的 UI（若真机支持） | ⬜ | — | 需真机确认手表是否切样式 |
| F-15 | **`+0x1E` 组合标志按位读写** | ✅ | **S5**：`CombinationFlags` + `PackageModel.setAodPresent/setSlotOrColorOrMultiThemePresent`；`CombinationFlags.set` 只接受 bit1/bit2，未知位抛异常 | 8 样本位分解固化进 `MultiStyleTest`；高位基础值仍只来自样本（不许当常量） |

---

## 12. 表盘信息（名字 / 预览 / 机型）

| 编号 | 功能 | 状态 | 证据 | 缺口 / 条件 |
| --- | --- | --- | --- | --- |
| M-01 | 表盘名读写（文件头 `0x68` 64B，plain-UTF8 守卫） | ✅ | `setWfName`（P1） | 已验证明文段 24B 内可靠 |
| M-02 | 名字长度按 UTF-8 **字节**计（非字符数）+ 超限提示 | ✅ | `$usedBytes / $NAME_MAX_BYTES` | 24B 之外「导出后真机可能只显示前半段」 |
| M-03 | 预览图替换（326×326，双指针不变式） | 🟡 | `setPreview`（P1）+ `setPreviewBlock` | 尺寸不校验（样本事实非格式约束）；**`clearPreview`（删除预览图）无 UI 入口** |
| M-04 | 预览图写回后工程列表缩略图同步 | ✅ | 文案「导出页与工程列表缩略图都取这张图」 | — |
| M-05 | 机型与画布展示（只读） | ✅ | `WatchInfoPanel` | 切机型要重做画布与编码 → 不做 |
| M-06 | `wf_id(+0x28)` 编辑 | ⬜ | 只读 | 含义 C 级 |
| M-07 | `+0x10` / `+0x1E` 常量编辑 | 🟡 | 来自 `devices.json blank` 段 | 1.9.x 固件样本是 `0x900` / `0x46`、`0x67` —— 不是全机型恒量 |
| M-08 | AOD 预览图（`aod-preview.png`）生成 | ⬜ | zip 里有此条目 | 见 Z-04 |
| M-09 | **每面独立预览块保留 / 按面写入**（普通样式面必须有预览，AOD 面无） | ✅ | S1：`secondaryPreviews`；**S5 修订**：`previewBlockOf` / `setSecondaryPreview`（新增样式面继承源面预览）；`Ext05SpecialTest` + `MultiStyleTest#everyNormalStyleFaceHasPreviewAndAodHasNone` | 实测 6/6 个普通样式面都有预览、AOD 面都没有；这条不当会真机「切样式重启」（format-notes §4.8） |

---

## 13. 导出

| 编号 | 功能 | 状态 | 证据 | 缺口 / 条件 |
| --- | --- | --- | --- | --- |
| X-01 | 导出前跑 `checkReferences`（引用完整性，带字段位置 `images[1].src` 式定位） | ✅ | `Builder.checkReferences` | — |
| X-02 | 导出前跑 `checkConsistency`（位数/帧数/值表三层） | ✅ | P4 | — |
| X-03 | 有错时主按钮变「仍然导出」+ 红色列表 | ✅ | `ExportScreen` | 非阻断设计 |
| X-04 | 圆形可视区外元素计数警告（非阻断） | ✅ | `outsideCount`（P8） | 依赖 C-11（半径未定） |
| X-05 | 预计导出大小（只读 `toBytes` 一次） | ✅ | `ExportScreen` | — |
| X-06 | SAF 写盘 + **写完读回校验**（P9 修「假成功」） | ✅ | `SafIo.writeAndVerify` | 读回不一致会给出具体原因 |
| X-07 | 撤销刚导出的文件（系统允许才删） | ✅ | 「已删除刚导出的文件」 | 受 SAF 限制 |
| X-08 | 导出裸 `resource.bin`（记录偏移重排、头与 176B 额外字节原样保留） | ✅ | `PackageWriter.toBytes()` | 主产物 |
| X-09 | 导出为 **zip 表盘包** | ⏸ | **决策取消**（§0.1） | 只出裸 bin；装机走外部工具 |
| X-10 | 导出时写 `description.xml` / `capability.json` | ⬜ | — | 见 Z-02 |
| X-11 | 导出时生成 `preview/` 多张预览 | ⬜ | — | 见 Z-04 |
| X-12 | 导出历史 / 版本快照 | ⬜ | 只有内存里的「最近快照」 | — |
| X-13 | 导出到指定目录（批量/命名规则） | 🟡 | 走系统 `CREATE_DOCUMENT`，名字可改 | 改名场景曾报「导出完成但失败」，现由 X-06 兜住 |

---

## 14. 打包与装机（zip 封装已取消，只出裸 bin）

> **2026-12-04 决策**：本项目的产物**只有裸 `resource.bin`**。下表的 Z-01…Z-07 保留是为了
> 「将来若要上架分发时知道缺什么」，当前**一律不做**。装机 = 用户自己用 AstroBox 等工具把 bin 推给手表。

| 编号 | 功能 | 状态 | 证据 | 缺口 / 条件 |
| --- | --- | --- | --- | --- |
| Z-01 | zip 容器**重打包**（保留/重建 296 条目结构） | ⏸ | **决策取消**（§0.1） | 只出裸 bin |
| Z-02 | `capability.json` 生成（675 B） | ⏸ | 决策取消 | 仅上架分发才需要 |
| Z-03 | `description.xml` 生成（1674 B：size 等） | ⏸ | 决策取消 | 同上（参考实现只**读**它取 `deviceType`） |
| Z-04 | `preview/preview.png` / `aod-preview.png` / `style_*.png` / `market-preview.png` 生成 | ⏸ | 决策取消 | 裸 bin 内的预览块已由 P1 支持（M-03） |
| Z-05 | `previewAni`（动图预览）生成 | ⏸ | 决策取消 | — |
| Z-06 | `hashCode` 计算（3 个逗号分隔 sha256，194 B） | ⏸ | 决策取消 | **社区无资料，纯黑洞**（`reference-inventory` §5） |
| Z-07 | `editor.config.json` 生成（工程 → 配置） | ⏸ | 决策取消 | 我们用自研 `project.json`（S-01） |
| Z-08 | **装机自检**：裸 bin 用 AstroBox 推给手表，走通一次 | ⬜ | 参考实现即此流程（`reference-inventory` §3.7） | 需要你 + 真机（或用模拟器，§4.3） |
| Z-09 | 直连安装（BLE/SPP） | ⏸ | `待开发/README.md`：5 个 C 级阻塞项 | 明确暂停 |
| Z-10 | 装机说明（AstroBox 流程的文字引导，不进代码） | 🟡 | 现无任何引导 | 用户报障时最难自行定位 |

---

## 15. 机型与压缩

| 编号 | 功能 | 状态 | 证据 | 缺口 / 条件 |
| --- | --- | --- | --- | --- |
| V-01 | O62（小米手表 4/S4/S4 eSIM）完整读写 | ✅ | `devices.json` `status=ready` | 唯一 ready 机型 |
| V-02 | n67（手环 9 Pro） | ⬜ | `status=planned`，尺寸未知 | 缺样本包 |
| V-03 | ws3 / ws4s / P62 | ⬜ | `status=planned` | 缺样本 + 面头布局确认 |
| V-04 | mi8 / mi8pro（含 n66 RGB888） | ⬜ | `status=planned` | 一族多机型需按 deviceType 细分 |
| V-05 | mi7pro（RLEv11） | ⬜ | `Rle.v11Decode` = `TODO()` | **硬阻塞**：解码都没实现 |
| V-06 | mi7（Zepp OS ZIP 工程） | ⏸ | `status=out-of-scope` | 不是同类体系 |
| V-07 | RLE v20 编解码 | ✅ | `Rle.kt` | 回环 3/3 通过 |
| V-08 | RLE v10 / v11 编解码 | ⬜ | `Rle.kt:77-81` 两个 `TODO()` | G3 |
| V-09 | RGB888（`sign=0x05`）未压缩路径 | 🟡 | `ImageCodec` 有分支 | 只有 1 个样本 |
| V-10 | 机型 profile 的 font 三档（large_time/small_time/label） | 🟡 | O62 实测 72/36/24 | 其他机型 `font` 未填 |
| V-11 | 机型切换（同一个工程换机型重排） | ⬜ | `WatchInfoPanel` 明说不做 | 需重做画布 + 重编码 |

---

## 16. 字体（方案 B：TTF → 位图图集）

| 编号 | 功能 | 状态 | 证据 | 缺口 / 条件 |
| --- | --- | --- | --- | --- |
| T-01 | Python 侧 TTF 解析 / 栅格化 / 图集 CLI | ✅ | `vfc/ttf.py`、`raster.py`、`atlas.py`（M6，**已冻结**） | 复合字形/CFF 明确报错 |
| T-02 | 帧序规格（0-9 / 负号 / 小数点） | ✅ | `font-atlas-spec.md` §5，A 级实测 | — |
| T-03 | 字体授权策略（只做数字/标签图集） | ✅ | 同上 | — |
| T-04 | **安卓侧渲染**（`Typeface` + `Canvas.drawText` + `fontMetrics`，约 40 行） | ⬜ | `HANDOFF.md` M6 #17 未完成 | 不移植 Python 栅格化 |
| T-05 | 字体页 UI（选 TTF → 选角色 → 生成 12 帧） | ⬜ | P-13 | 依赖 T-04 |
| T-06 | 用户字体加载（系统字体选择器 / SAF 选 ttf） | ⬜ | — | 需 `Typeface.createFromFile` |
| T-07 | 图集替换到已有记录的绑定流程 | 🟡 | 图集编辑器可替换帧 | 生成新图集后仍需手动绑定 |
| T-08 | CFF/复合字形/变体字轴支持 | ⏸ | 明确不做 | Python 侧限制；安卓 `Typeface` 天然不受限 |

---

## 17. 工程模型与持久化

| 编号 | 功能 | 状态 | 证据 | 缺口 / 条件 |
| --- | --- | --- | --- | --- |
| S-01 | `project.json` v1（模板替换）/ v2（可编辑）模型 | ✅ | `core-format/Project.kt`（966 行） | **仅引擎侧，App 未接** |
| S-02 | 工程校验 `Project.validate()` + `warnings()` + `toJson()` + `dump()` | ✅ | 同上 | 同上 |
| S-03 | App 内的「工程」= 私有目录里的 bin 副本 + 元数据 | 🟡 | `ProjectStore` | **不是**可编辑工程（不含 edits/add 意图） |
| S-04 | App 内保存 `project.json`（真正可重新打开的工程） | ⬜ | 无 | 当前「工程」关掉再打开只剩字节 |
| S-05 | 增量编辑记录（`edits` / `add` 意图）持久化 | ⬜ | 只在内存 `history` | 关掉 App 即丢 |
| S-06 | 自动保存 / 崩溃恢复 | ⬜ | — | — |
| S-07 | 工程重命名 / 删除（私副本，原文件不动） | ✅ | `ProjectStore.rename/delete` | — |
| S-08 | 导出后刷新内存快照（避免二次导出叠加） | ✅ | `AppRoot` 回调 | — |

---

## 18. 撤销 / 脏标记

| 编号 | 功能 | 状态 | 证据 | 缺口 / 条件 |
| --- | --- | --- | --- | --- |
| U-01 | 命令式撤销 / 重做（`Edit` 可逆） | ✅ | `state/Edit.kt` + `UndoStack` | — |
| U-02 | 编辑合并（coalesce，连续输入算一步） | ✅ | `applyEdit(coalesce = true)` | — |
| U-03 | 撤销标签（顶栏显示「下一步撤销什么」） | 🟡 | `undoLabel/redoLabel` 已定义（`EditorState.kt:784`） | **未接 UI**；只有空栈时提示「没有可撤销的编辑」 |
| U-04 | 未保存提示（返回列表前确认丢弃） | ✅ | 「当前有 N 步未导出的编辑…」 | — |
| U-05 | 脏标记 `dirty` / `markSaved` | ✅ | `EditorState` | — |
| U-06 | 跨面撤销（息屏操作也能撤） | ✅ | 所有编辑走 `Edit` | — |
| U-07 | 撤销栈上限（40 条 / 24 MB，超了从头裁剪） | ✅ | `trimHistory`（`EditorState.kt:383-385`） | 上限偏小：复杂表盘可能被裁掉早期步骤 |

---

## 19. 关于 / 合规

| 编号 | 功能 | 状态 | 证据 | 缺口 / 条件 |
| --- | --- | --- | --- | --- |
| A-01 | GPL-3.0-or-later 分发声明 + 源码取得方式 | ✅ | `AboutScreen` | 不联网取源码 |
| A-02 | 第三方组件 / 致谢 / 字体清单（`assets/third-party.json`） | ✅ | 同上 | — |
| A-03 | 许可证全文页（与仓库 `LICENSE` 逐字节一致 35149 B） | ✅ | `LicenseScreen` | — |
| A-04 | 免责声明 / 无担保 / 数据收集 / 存储权限说明 | ✅ | 同上 | — |
| A-05 | 「未内置任何字体」声明 | ✅ | 同上 | 与 T-04 一致（界面用系统字体） |
| A-06 | 商标与关联关系声明（非官方） | ✅ | `AboutScreen` | — |
| A-07 | 版本信息 / 包名 / minSdk 展示 | ✅ | `$app.versionTag` | 版本号固定 1.0.1 |
| A-08 | 关于页 8 个二级入口（许可证 / 源代码 / 第三方组件 / 内置资源 / 致谢 / 隐私 / 免责声明 / 赞赏） | ✅ | `AboutScreen.kt:208` | 赞赏页只本地显示内置图，**不集成支付、不联网** |

---

## 20. 质量与验证

| 编号 | 功能 | 状态 | 证据 | 缺口 / 条件 |
| --- | --- | --- | --- | --- |
| Q-01 | 单元测试（25 个测试类） | ✅ | `core-format-test` 25 个文件，**152 条全绿**（S1~S6 新增 35 条） | 覆盖引擎，不覆盖 UI |
| Q-02 | Golden 锁（4 个样本写死 SHA-256，逐字节比对） | ✅ | `GoldenTest.kt` | `sample1~3` + `third/ext-01` |
| Q-03 | Python 侧回环（`vfc verify` / `vfc rebuild` 逐字节一致） | ✅ | 3/3 | 一次性 oracle，已冻结 |
| Q-04 | Kotlin/Python 三方一致性（空白骨架 488B `a11aa546…`） | ✅ | P2 | — |
| Q-05 | UI 自动化测试 / Espresso | ⬜ | 无 | 全靠人工点 |
| Q-06 | 真机接受度验证（导出包装机） | ⬜ | 多处「C 级未验证」 | **用户的活**，需要外部安装器 |
| Q-07 | 性能基准（大包解析/量化耗时） | ⬜ | 只有「几秒」文案 | 无 benchmark |
| Q-08 | 崩溃上报 / 日志留存 | ⬜ | 无网络、无日志页 | 与 A 章「数据收集：无」一致 |
| Q-09 | 兼容性（API 级别 / 低内存设备） | 🟡 | `minSdk` 已声明 | 无测试矩阵 |
| Q-10 | 大文件内存峰值（64MB 条目 / 160MB 总量上限） | ✅ | `ZipContainer.MAX_ENTRY/MAX_TOTAL` | 上限是防爆内存的取舍 |
| Q-11 | 已知「文案 vs 实现」不一致（下列 3 条，都会误导用户） | 🟡 | 见 Q-12…Q-14 | — |
| Q-12 | 「表盘信息」文案与实现一致（按位改 +0x1E 的 AOD 位） | ✅ | **S5**：`WatchInfoPanel` / `AodDialog` 文案改写；`setAodFlag` 已删除 | — |
| Q-13 | 「编辑息屏」按钮已接线（打开 AOD 弹窗） | ✅ | **S5**：`WatchInfoDialog` 传 `onOpenAod = { showAod = true }` | — |
| Q-14 | 切面在 `faceCount≠2` / 面块非 160B 时**不再静默** | ✅ | S1：`setActiveFace` 返回中文原因（`EditorState.kt`）+ 工具条按钮用 Snackbar 显示 | 3 面/176B 的**切面**仍被拒（S5 放开 3 面；176B 仍只读） |

---

## 21. 规则缺口（补一条规则 = 解锁一批功能）

> 这是「先把规则补全」这一判断的可执行版本。**这些不是排期问题，是取证问题**；
> 每条都写明：证据已有多少、怎么取证、解锁哪些功能。

| 编号 | 规则缺口 | 已有证据 | 怎么取证 | 解锁 |
| --- | --- | --- | --- | --- |
| **R-01** | 面 / 样式 / 子面的真实语义（`+0x9C` 不是面号） | `ext-02.bin` 3 面、名字 `样式1/样式1/样式2`、`+0x9C` = 0/1/0；4 套 `editor.config.json` 的 `themes[]` | ① 比对 config `themes` 顺序 ↔ 面顺序 ② 找 3 面包在真机上的表现 ③ 找 `样式2` 的独立包 | F-02/F-08/F-09/F-10/F-11/F-12 |
| **R-02** | `editor.config.json` schema（图层树 `themes[].children[]`、`formats{}`、`bgColor`、`colorGroupTable`、`dataSource`、`ifttts`、`isSlotFollowing`、`introData`） | 4 套实文件（26K / 18K / 69K / 339K），`formats` 501 项、`dataSourceList` 21、`jumpAppList` 14 | 逐字段建 schema；`children` 节点与 `resource.bin` 记录做双向对齐 | O-09/Z-07/W-09/E-28/K-06/D-05 |
| **R-03** | 全局配色方案 `colorGroupTable` / `bgColor` | config 里有字段，`resource.bin` 里对应位置未知 | 改一色 → 看 `resource.bin` 哪几个字节变 | K-06/K-07 |
| **R-04** | 数据源码表 166 项升 A 级 + 跳转码表全量 | `data/SourceNames.kt`（B 级）；`introData.dataSourceList`(21) / `jumpAppList`(14) 只是子集 | 用 config 的全量表对齐；真机逐项验证 | E-08/D-06/W-06 |
| **R-05** | Widget `flex` / `editBox` / `args` / 未知尾部（4/8/12/16/20/24B） | 105 条 type 9 实测；5 条异常形状 | config `children` 与这 5 个字段对位；同一条 Widget 在不同包里差分 | E-29/E-28/W-08/W-09 |
| **R-06** | Text 载荷语义（格式串、数据源个数、字号/颜色）+ 阈值图集 | **S2 新增 [payload-field-map.md](../format/payload-field-map.md) §2：Text 全字段偏移表（21 条实测，A 级布局；颜色通道序 B 级）**；`+0x2C` u8 / `+0x2D` u8 A 级 | 造作文本对照实验；真机看显示（`longMode`/`radius`/`span` 仍 C） | E-19/D-07/D-08/D-09/I-13 |
| **R-07** | Pointer / ArcProgress 字段含义 | **S2 新增 [payload-field-map.md](../format/payload-field-map.md) §5/§6：Pointer 19 条、Arc 14 条逐字段对位（布局 A；`valueRange/256` 与数据源满量程自洽 B）**；`vfc` 有 36B 写回缺陷（**不要继承**） | 逐字段单变量实验 + 真机角度对照（`valueStartSource` 分支无样本，C） | E-20/E-21 |
| ~~R-08~~ ⏸ | 〔已取消：只出裸 bin〕zip 容器重打包规则（哪些条目必须存在、`resources/*.png` 与 Image 的关系、条目顺序/压缩方式是否有约束） | 296 条目实测清单；`formats` 501 项 | 改一张图 → 重打包 → 真机装；比对官方产物 | Z-01/Z-02/Z-03/X-09 |
| ~~R-09~~ ⏸ | 〔已取消〕`hashCode` 算法（3 个逗号分隔 sha256） | `probe/watchface{,2,3}/hashCode` 三套 + 对应 `resource.bin` | 对几个候选输入做 sha256 试算；改 1 字节看哪个 hash 变 | Z-06 |
| ~~R-10~~ ⏸ | 〔已取消〕`preview` 命名与尺寸规则（`style_1_*.png` / `market-preview.png` / `previewAni`） | zip 内实文件 + config `preview` 字段 | 直接从图量尺寸；命名与 `themes` 索引对齐 | Z-04/Z-05/M-08 |
| **R-11** | type 8（Slot）载荷 | **S2 已核对 15 条**：13 条严格 `4+4·items`、2 条多 4B 全 0 尾部（C）；ref 全指向 Widget(9) → 见 [payload-field-map.md](../format/payload-field-map.md) §8 | 剩余缺口：`movable`+`Position` 分支无实例 | E-31 转可编辑、R-02 |
| **R-12** | type 4 Anim / 5 JS / 6 / 1 | 全样本 0 条 | 需要外部新样本（现无任何实例） | E-31 部分 |
| **R-13** | `safe_inset`（表圈遮挡内切半径） | `devices.json` 置 null | 真机全白表盘 + 圆形卡尺实测 | C-11/X-04 |
| **R-14** | 隐藏记录 `type 0x0A/0x0B` 是否存在 | **只有一句文档，零证据** | 找样本；找不到就删掉这条说法 | O-14 |
| **R-15** | 多机型面头布局 / 分辨率 / font 三档 | `profiles/devices.json` 9 机型，只有 O62 ready | 每机型一个样本包 + `description.xml`/`capability.json` | V-02…V-05、V-10 |

**建议取证顺序**（先做杠杆最大的）：`R-01 → R-05 → R-04 → R-07 → R-15`。
理由：这五条**在 `vendor/VelaWatchFaceEditor` 里已有直接答案或强线索**，
逐条映射见 [reference-inventory.md](../compliance/reference-inventory.md) §5（覆盖矩阵）。
zip 相关的 R-08/R-09/R-10 已随「只出裸 bin」决策取消。

---

## 22. 明确不做（非目标，别再提）

| 项 | 理由 | 出处 |
| --- | --- | --- |
| **zip 表盘包封装**（`hashCode` / `capability.json` / `description.xml` / `preview` 系列） | **2026-12-04 决策**：只出裸 `resource.bin`，装机走用户的 AstroBox；该封装层无任何外部资料可对照 | §0.1、[reference-inventory.md](../compliance/reference-inventory.md) §0 |
| 安装 / 传输（任何机型） | 5 个 C 级阻塞项，猜字段有写坏表盘风险 | `待开发/README.md`、`design-v1.md §2` |
| ws3 / ws4s / P62 / mi8 / mi8pro 打包 | 架构已预留，v2 接入 | `design-v1.md §2` |
| 手环 7 / 7Pro（ZIP 工程 / RLE 1.1） | 另一套体系 | `design-v1.md §2`（**注意**：`devices.json` 里 mi7pro=RLEv11 仍是 planned，口径待统一） |
| 在线素材库 / 账号体系 / 云同步 | 无网络依赖 | `设计基线` |
| 固件写入 / Root / Hook / 破解 | 合规红线 | `design-v1.md §4` |
| 调色板重排 / 重量化 | 会破坏既有像素索引 | 设计取舍 |
| CFF / 复合字形 / 变体字轴 | Python 侧限制；安卓 `Typeface` 不受限 | `font-atlas-spec.md` |

**两条还悬着的口径（需要你拍板）**：
① 磁盘上的表盘名是否硬限 24 字节；② 326×326 预览裁剪是否就是期望行为。

---

## 23. 建议的下一步（按依赖排）

| 阶段 | 内容 | 依赖 | 产出 |
| --- | --- | --- | --- |
| **N0** | **实施 [p10-flag-semantics.md](../format/p10-flag-semantics.md)**：`+0x1E` 按位（只动 bit1/bit2）、`+0x9C` 原样保留、theme 只读分组 | 方案已定稿（本文档 §1 证据为 A 级） | 修 F-03 / F-09 / F-15 / Q-12，解锁多样式与 Slot 标志 |
| **N1** | 补 `R-02` config schema → `docs/editor-config-schema.md`（待产出） | 现有 4 套 config | 规则文档（不改代码） |
| **N2** | 补 `R-01` 面/样式语义里仍缺的 `+0x9C` 部分（用 `editor.config.json` 的 `themes[]` 对齐） | N0 + `ext-02`/`ext-04` | 若定案则改 F-05/F-09 |
| **N3** | 补 `R-05`/`R-04`，解锁 Widget 与数据源编辑 | N1 | E-29/E-08 变可编辑 |
| **N4** | 补 `R-11`（Slot）与 `R-03`（全局配色）+ 量化抖动对齐（Floyd–Steinberg） | `reference-inventory` §3.5/§3.6 | E-31 转可编辑、K-06/K-07、图像质量对齐 |
| **N5** | `L-11` 图层顺序、`I-10` 帧复制删除接 UI、`C-07` 手柄缩放 | 无需新规则 | 日常做表盘顺手度 |
| **N6** | `W-09` 组件模板库、`L-14` 新增 DataItem | N3 | 「做表盘快」的核心 |
| **N7** | 字体页（`T-04`/`T-05`） | 无 | 自定义数字字体 |

> **S1–S6 已完成**上表里的 **N0**（`+0x1E` 按位 + `+0x9C` 定案 + 多样式面）与 **N6 的一半**（组件模板库）；
> N1/N2（config schema / 样式语义取证）仍未做，N3/N4 仍卡在 C 级样本。
>
> 顺带一句：`L-11`（图层顺序）和 `I-10`（帧复制删除）是**引擎已支持、只差 UI**，性价比最高，
> 但它们属于「顺手度」，不解决「做不出来」。真正卡住用户的是 N1→N4 这条链。

---

## 24. 文档口径冲突（写这份清单时被强制裁决的点）

> 旧文档之间有 14 处对不齐。**这里记下冲突本身和本清单采用的口径**，避免下一阶段又按错的版本开工。
> 口径原则：**以能逐字节验证的一方为准**（`format-notes` > `m1-interface` > `project-schema` > 旧草案）。

| # | 冲突 | 涉及 | 本清单采用 |
| ---: | --- | --- | --- |
| 1 | `project.json` 顶层字段：`design §6.3` 示例有 `background`/`elements`，`project-schema §1/§3` 把它们判为未知字段直接报错 | project-schema vs design | **以 schema 为准**，design 示例视为过时草案 → S-01 |
| 2 | 安装能力：`design §1` 写得像 v1 功能，但 §2/§3/§7.3/§11/§6.4/§6.6 与 `apk-plan §0` 全标暂停 | design 内部 + apk-plan | **整体 ⏸** → Z-09 |
| 3 | 图像 `sign` 集合：design/apk-plan 列 5 种（含 RGB888/RGBA），schema §2 只许 index256/gray/index16（rgb888 会报「机型不支持」） | schema vs design | 引擎**能**编解码 5 种（已核对 `ImageCodec`），但 **O62 的 profile 只允许 3 种写回** → I-15 / V-09 |
| 4 | 「旋转 / 颜色」可编辑性：design §6.5 列为属性功能；schema §6 实测 **Layout 无 w/h/旋转、Widget/Layout 无颜色字段**，唯一颜色字段 `DataItemText.color` 是 C 级且 O62 无文字项；apk-plan 放到线 B | design vs schema vs apk-plan | **v1 实际可编辑范围小于 design 描述** → E-02/E-16/E-19 |
| 5 | 样本数：design §8/§11.1 说 3 样本回环，`apk-plan §3`/`m1 §1.7` 的 golden 表是 4 个 | design vs apk-plan/m1 | **4 个**（`sample1~3` + `third/ext-01`）→ Q-02 |
| 6 | 里程碑编号：design §3 矩阵把编辑器 UI 记作 M2，但 §11/apk-plan §6 规定 M2=core-format、M3=Compose App | design 内部 | **M2=引擎 / M3=App**（本项目实际按 P1–P9 推进，编号已并行存在） |
| 7 | 9p 通道：design 一处写「v1.1 计划」，其余写「整体暂停」 | design 内部 | ⏸ |
| 8 | `ui-design` P9 页的校验示例数字（16 记录 / 12 图像）与 `m1` 实测（45/24/87 记录、13/7/25 图块）不符 | ui vs m1 | 示例数字**只当示意**，实测数字进文档 |
| 9 | 术语：`m1` 残留 `widgetAdd` 叫法，schema 已纠正「type 9 就是 Widget、type 7 是 DataItem」 | m1 vs schema/format-notes | **以 `format-notes` §3.1 为准** |
| 10 | vendor 代码：`external-sources` 说参考实现代码入库，`ui-design` 说「未移植任何代码」，两层口径未分层 | ext vs ui | 「**只取事实不取代码**」：事实进 `format-notes`，代码不移植 |
| 11 | Coil 图片库：`ui-design` 允许用于预览，`apk-plan` 说本轮不引入 | ui vs apk-plan | **本轮不引入**（现状确实没有依赖） |
| 12 | AOD 独立编辑：一处算基础编辑功能，`project-schema`/`apk-plan` 明确不做或线 B | design vs schema/apk-plan | **线 B** → P-12/F-12 |
| 13 | `elements` 三处同名不同构（design 元素列表 / `aod.elements` 必须为空 / `add.elements` 纯 Layout） | design/schema | 统一按 **`add.elements = 纯 Layout`** |
| 14 | 空白骨架固定 2×160B face vs G2 要写回 `face_count=3` 变体 | m1 vs apk-plan G2 | 骨架仍 2 面；**3 面写回未实现**（F-10） |

## 25. 变更记录

| 日期 | 变更 |
| --- | --- |
| 2026-12-04 | 首版：覆盖 20 个功能分组 + 15 条规则缺口；按 P1–P9 实际代码状态逐条核定 |
| 2026-12-04 | 新增 [p10-flag-semantics.md](../format/p10-flag-semantics.md)（`+0x1E` 按位方案定稿、`+0x9C` 判定为证据矛盾）；F 章加 F-15、F-03/F-05/F-09/Q-12 补方案链接、§23 加 N0 |
| 2026-12-04 | 补 §24 文档口径冲突（14 条）；修正 I-15 的 sign 口径（引擎 5 种 / O62 只许 3 种写回） |
| 2026-12-04 | **决策：只出裸 bin，取消 zip 封装** → §0.1 新增，§13 X-09 与 §14 Z-01…Z-07 转 ⏸，R-08/R-09/R-10 标取消，§23 N4 换成 Slot/配色/量化；新增 [reference-inventory.md](../compliance/reference-inventory.md) |
| 2026-12-04 | 逐条核对代码后修正 19 处判定：F-03（`aod_flag` App 未写）/U-07（有上限）/C-08（旋转有按钮）/E-19·E-20·E-21（引擎可写、UI 无控件）/M-03（`clearPreview` 无入口）/E-32（按钮置灰）等，并新增 L-18、P-17、P-18、A-08、Q-12…Q-14 |
| 2026-12-05 | **S1（P0 稳定性）**：图集解码改「长度优先」（`[2]` 只作参考 + 导出规范化）、多预览块逐面保留（`secondaryPreviews`）、`setActiveFace` 不再静默；新增 I-17 / M-09，Q-14 转 ✅；合计 134/39/64/11 = 248 条 |
| 2026-12-05 | **S2（属性↔偏移地基）**：新增 [payload-field-map.md](../format/payload-field-map.md)（DataItem 六类 + Slot + Widget 全字段表，属性名以 `O62.json` 为准、来源标 `resources.ts` 函数名、每条带证据样本与级别）+ `PayloadFieldMapTest` 9 条（覆盖 174+105+49+15 条真实记录的逐字段对位与读→写幂等）；R-06/R-07/R-11 证据列同步 |
| 2026-12-05 | **S3（Text 可编辑）**：属性面板加「文本」控件组（格式串 / 数据源逐个 2B 码与增删 / 字号 / 颜色预设 / 对齐）+ 图层副标题「格式串 · N 个数据源」；`TextEditTest` 4 条；E-19/D-07/D-08 状态更新（合计 137/38/63/11 = 249） |
| 2026-12-05 | **S4（Pointer 可编辑）**：属性面板加角度（0.1° 精度输入 + 滑杆 + 角度盘预览）/ 量程（×256）/ 中心点控件，越界只警告；修正 `RawRead.subtypeName` 里 0x40/0x50 弧/线进度标签互换的显示缺陷；`PointerEditTest` 4 条；E-20 转 ✅ |
| 2026-12-05 | **S5（多样式 Theme）**：`+0x9C` 定案（160B=样式内子面号 / 176B=名字填充）、`+0x1E` 按位（`CombinationFlags`，删 `setAodFlag`）、新增/删除/切换样式面、放开 face_count>2、导出块共享（资源去重视图）；`MultiStyleTest` 7 条；F-03/F-08/F-09/F-10/F-15/Q-12/Q-13 转 ✅ |
| 2026-12-05 | **S6（组件模板库）**：`ComponentTemplates`（轮盘刻度器 / 中心大数字 / 日期行 / 天气卡片 / 电量徽章，纯数据 + 程序占位图）+ App「＋插入组件」对话框（居中/手动 + 一步撤销）；`ComponentTemplateTest` 4 条；W-08/W-09/P-19 转 ✅；合计 147/35/57/11 = 250 条 |
| 2026-12-05 | **收尾**：版本号 1.0.2（versionCode 3），APK `e82c9e36…` 落到 `apk构建/1.0.2/`；全套 151 条测试绿、golden 4 逐字节不变；§1 合计按逐条状态重算为 **148/34/57/11 = 250** |
| 2026-12-05 | **真机反馈修复**：用户报告「切换样式 → 手表重启」。实测 6/6 个普通样式面都带预览块、AOD 面都没有；S5 初版新增样式面预览=0 是唯一结构性偏离 → `addStyleFace` 改为**继承源面预览块** + 背景色跟源面；新增预览不变量测试，152 条全绿 |
