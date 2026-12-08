# 交接文档（HANDOFF）

> 给接手这个仓库的下一个 AI 或人。
> **读完这份，你就知道：项目是什么、文件在哪、按什么顺序读、什么绝对不能碰。**

---

## 0. 一句话

**最终产品是 Android App（单端）：在手机上从零设计高度自定义的表盘，输出设备认的 `resource.bin`；也支持打开已有表盘改造。**
**技术形态已重定（2026-12）**：产品逻辑只有一套 **TypeScript**，以 [`vendor/VelaWatchFaceEditor`](../vendor/VelaWatchFaceEditor) 为基座扩成**双向编解码**；Android 侧是**极薄 WebView 壳**。
旧 Kotlin / Compose 实现（1.0.x，已能开→改→导出）**已在本地归档，不随首发公开**；Python `vfc` 冻结为 oracle，留在根目录。

---

## 0.1 现状（先看这个，能省你一周）

| 项 | 状态 |
| --- | --- |
| 架构 | ✅ 定稿：[`architecture.md`](architecture.md)（10 条 ADR） |
| 开发规划 | ✅ 定稿：[`roadmap.md`](roadmap.md)（V0.1→V1.0，**造盘优先**，约 9–13 周） |
| 能力清单 | ✅ 定稿：[`features.md`](features.md)（含「高度自定义」8 条验收定义） |
| 解码器 / 宿主 | ✅ 规格定稿：[`decoder-spec.md`](decoder-spec.md)、[`android-host.md`](android-host.md)；宿主壳**已实现**（`android-host/`，Kotlin 1197 行），解码器 `full` 已实现、`patch` 未开工 |
| 安装 | ⏸ 只留接口：[`install-extension.md`](install-extension.md)（V0.7，不实现传输）；App 内「部署到模拟器 / 推送到模拟器…」入口存在（手机「更多」里的那项已按用户要求删掉，dev.25），但 ADB 仅在桌面 Tauri 构建启用，**Android APK 内不可用**（`isTauriApp` 恒 false），传输协议代码不在 APK 运行路径 |
| 产品代码 | ✅ **2.1.1**（versionCode 213）：`app-web/`（TS/React）+ `android-host/`（Kotlin 1197 行：`MainActivity.kt` 431 / `Bridge.kt` 425 / `SafFs.kt` 331 / `InstallBridge.kt` 10）；造盘闭环 + 手机 UI / 文字样式 / 组件素材 / 抠图 / 导出可靠性（**双通道桥 + 分片重试 + 写入校验 + data: 兜底**）/ 自动保存 / 返回键 / 必填素材自动修复 / 素材页整页滚动 / 关于与捐赠页 / **数字图集帧序映射** / **TTF→数字图集（自定义颜色）** / **打包器回归上游 + 产物自检** / **新手体验与手机深度适配（dev.13）** / **数据源写法自愈 + 分钟/秒组件 + 亮色收口（dev.14）** / **导出按钮修色 + 二次确认 + 去掉模拟器推送入口（dev.25）** / **动效 token + 浮层进场 + 底部导航滑动指示块 + 暖橙选中框 + 按压缩放 + 两处对比度修复（2.1.0）** / **真机反馈 12 项修复 + 日期（星期/年月日）·指针（时分秒）组件 + 导出文件名自定义（2.1.1）** / **真机反馈 15 项（导出体积/写坏表、未上画布资源不进 bin、组合图片入口、自定义字体、视频动图、免责声明、返回二次确认、辅助线遮挡、缩放 ±5%）+ 快速调色板量化（导出 71 s → 0.9 s）（2.1.1）** |
| 旧 Kotlin 实现 | 🗄 本地归档（不随首发公开；152 用例、4 golden 回环，移植底稿） |
| Python oracle | ✅ 可用：`vfc/` + `tests/*.py`（V0.5 门禁通过后再归档） |
| 上游快照 | ✅ 完整（285 文件 / 3.5 MB，与 GitHub main 零差异，2026-11-05 后无新提交；含上游桌面端 `src-tauri/`，不参与产品构建） |
| 旧 Kotlin APK | 1.0.0 / 1.0.1 / 1.0.2 在 `apk构建/`（本地产物，不入库，不再发新版） |
| **下一步** | V0.3 深度自定义（缩放补全：最近邻/裁剪/量化 / 图集 / 字体 / 预览）；V0.4 开旧盘仍不做 |

**判断「某个功能做没做」**：查 [`features.md`](features.md)。旧栈的 250 条逐项判定在
[`archive/feature-inventory-kotlin-2026-12.md`](archive/feature-inventory-kotlin-2026-12.md)（历史快照，**不代表新栈**）。

---

## 1. 项目是什么 / 不是什么

**是：**
- 一个 **Android App**：不联网、无账号、无遥测（ADR-07）
- **能造新盘（首要）**：空白工程 → 组件 / 多面 / 多套样式 / AOD / 图集 / 字体 → 高度自定义 → `full` 编译出包
- **能开旧盘（次要）**：解析任意 vela `resource.bin` → 可编辑模型 → patch 导出（未编辑字节不变）
- 开源、GPL-3.0-or-later

**不是：**
- 桌面工具（旧「一个引擎两个前端」作废）
- 素材/模板分发平台、账号体系、云同步
- 安装器（本阶段只留接口）
- zip 表盘包封装（已取消，只出裸 `resource.bin`）
- 破解/绕过签名/写固件/要求 Root

---

## 2. 目录导航（文件在哪）

| 路径 | 是什么 | 谁能改 |
| --- | --- | --- |
| `app-web/` | **产品**：UI + 引擎（TS/React，已实现，约 220 个文件；2.0.0-dev.25） | 我们（改上游代码必须标注） |
| `android-host/` | 极薄 WebView 壳（Kotlin 1197 行，已实现：431 + 425 + 331 + 10） | 我们 |
| `vendor/VelaWatchFaceEditor/` | 上游纯净快照（只读） | **不许改** |
| `docs/` | 规格真值 + 规划 | 我们 |
| `docs/format/` | 字节级格式真值（容器 / 字段 / 标志位 / 字体图集） | 我们 |
| `docs/compliance/` | 许可证与外部资料台账 | 我们 |
| `docs/archive/` | 旧文档（只读） | 不碰 |
| 本地 `开发/archive/kotlin-2026-12/` | 旧 Kotlin 代码（只读，不入库） | 不碰 |
| `samples/` | 本地 golden 样本（`.bin` 不入库） | 只增不改 |
| `profiles/` | A 级机型参数（校准源） | 只增不改 |
| `vfc/` `tests/*.py` | 冻结 oracle（V0.5 门禁后归档） | 不碰 |
| `apk构建/` | 构建产物（不入库） | 只写产物 |
| `probe/` | 逆向证据（只读） | 不碰 |
| `待开发/` `开发/` | 安装材料 / 本机开发笔记（**不入库、不公开**） | 不碰 |

---

## 3. 阅读顺序（按这个来，别乱翻）

1. **本文** —— 全局状态与红线
2. [`roadmap.md`](roadmap.md) —— **造盘优先**的 V0.1→V1.0、验收、门禁（干活按这个排）
3. [`architecture.md`](architecture.md) —— 为什么单栈、10 条 ADR（改架构前必读）
4. [`features.md`](features.md) —— 要做什么、做到什么程度算「高度自定义」
5. [`product.md`](product.md) —— 定位 / 范围 / 非目标 / 收费边界
6. [`decoder-spec.md`](decoder-spec.md) —— 写解码器时读（V0.4）
7. [`android-host.md`](android-host.md) —— 写壳时读（V0.1）
8. [`format/format-notes.md`](format/format-notes.md) —— 字段可信度 A/B/C（**写回前必查**）
9. [`format/m1-interface.md`](format/m1-interface.md) —— 容器真实布局（写 patch 时对照）
10. [`format/payload-field-map.md`](format/payload-field-map.md) —— 语义字段偏移表
11. [`format/p10-flag-semantics.md`](format/p10-flag-semantics.md) —— `+0x1E` 按位方案
12. [`ui-design.md`](ui-design.md) —— 设计 token / 线框（移植上游 UI 时改造）

**按任务选读：**
- 要写造盘 → `roadmap.md` V0.2/V0.3 + 上游 `src/app/core/compiler/` + `format/payload-field-map.md`
- 要写解码器 → `decoder-spec.md` + `format/m1-interface.md` + 本地归档的 Kotlin `core-format`（不随首发公开）
- 要做 UI → 上游 `src/app/components/` + `ui-design.md`
- 要接安装 → `install-extension.md` + 本机 `待开发/`

---

## 4. 红线（违反即毁项目）

1. **不碰 `vendor/`**：上游快照只读；我们所有改动写在 `app-web/`，且逐文件标注来源与修改
2. **不抄本机反编译产物的代码**（`probe/jadx_*`，已忽略、不公开）：抄了项目就废
3. **不引入 AGPL 代码**（AstroBox / OronBox / Gadgetbridge 等）：单向不兼容
4. **不打包第三方素材**（图片 / 字体 / 图标 / `.bin`）；`samples/` 只本地回归
5. **不编造格式结论**：拿不准写「待确认」，禁止猜偏移后当事实
6. **C 级字段不写回**：可信度分级见 `format/format-notes.md`；只能透传
7. **不申请 `INTERNET`**：离线是产品承诺，不是优化项
8. **不 git init / commit**：除非用户明确要求（当前无 `.git` 是刻意状态，暂不公开）
9. **不删文件**：整理只移动到 `archive/`；`archive/` 只读
10. **不双实现**：功能只写一遍，写在 `app-web/`；没有第二套 Kotlin/Python 产品实现
11. **不假称真机验证**：没试过就写「未验证」
12. **构建产物只进 `apk构建/`**，keystore 永不入库
13. **造盘优先**：改旧盘的活不许插队到 V0.2/V0.3 之前

---

## 5. 下一步（顺序不可跳）

### ✅ 已完成
- 架构、开发规划、能力清单、解码器规格、宿主规格、安装预留（本批文档）
- 代码归档：Kotlin 栈移入本地归档（不随首发公开）；Python oracle 留在根目录

### ✅ V0.1 / V0.2 完成（2.0.0-dev.1，2026-12-05）
1. `app-web/` 已 fork 上游：去 Tauri、虚拟 FS（IndexedDB）、移动端改造
2. `android-host/` 已建：WebView + AssetLoader + WebMessagePort 桥（无 `INTERNET`）
3. 造盘闭环：空白 O62 → 8 类组件 → 2 普通样式 + AOD → 导出 bin
4. `vfc verify` 全绿、`vfc rebuild` 逐字节幂等；单点改动 diff 只落在改动字节

### ✅ 2.0.0-dev.2 增量（2026-12-05，手机可用性）
1. **手机端 UI 重构**：紧凑顶栏 + 底部导航（素材/画布/图层/属性）+ 属性底部抽屉 + 悬浮「＋」；桌面三栏布局与全部功能保持不变
2. **添加组件一步到位**：选类型 →（图片当场从手机选）→ 按实测尺寸居中落画布并选中；落点修复（此前 x/y 直接填中心，元素偏右下）
3. **手机原生导入**：宿主 `fs.pickFiles`（`ACTION_OPEN_DOCUMENT` 多选）+ `allowContentAccess=true`（此前 content:// 被关掉，选完拿不到字节）
4. **素材缩放**：属性「宽高输入 + 百分比滑杆 + 预设」/ 画布四角手柄 → 按目标尺寸重采样素材（缩小即压缩分辨率），文字走字号；共享素材会二次确认；可撤销
5. 画布手势：双指捏合缩放（不改元素尺寸）、首屏自动「适合窗口」、样式 chips 横滑切换

### ✅ 2.0.0-dev.3 回归修复（2026-12-05）
- 手机画布被压成 28px：`.canvas-panel` 是 3 行网格，新增的样式 chips 占掉一行，画布落进页脚行 → 手机端显式改 4 行（工具栏 / chips / 画布），并放开工具栏的固定高度
- 画布点选元素不再自动弹属性抽屉（抽屉会盖住画布导致拖不动）；仍可从底栏「属性」打开，列表里选资源/素材才自动弹
- 手机端隐藏标尺、缩小画布留白，`fit()` 扣边从 96px 降到 32px，464 画布尽量占满屏宽
- `.layout-node` 加 `touch-action: none`，触摸拖动不会再被浏览器当成滚动手势取消

### ✅ 2.0.0-dev.4 增量（2026-12-05，可读性与上手成本）
1. **手机外壳改浅色**（与桌面原 UI 一致）：此前 `.mv-topbar`/`.mv-sheet` 深底 + 继承深色文字，顶部工具栏文字几乎看不见
2. **不再写死 O62**：新建表盘先选机型（16 款 vela；仅 O62 标「已校准」）；打开工程按 `description.xml` 的 `deviceType` / 尺寸自动识别机型
3. **启动不自动进上次工程**：打开软件停在首页，「继续上次工程」手动进入
4. **给图片组件加图变简单**：属性面板新增「组件图片」卡片（大预览 + 从手机选一张 + 素材库九宫格 + 清除），不再用资产路径下拉框
5. 空画布显示引导「点右下角＋添加图片/文字/进度环」

### ✅ 2.0.0-dev.5 增量（2026-12-05，组件可编辑性与导出）
1. **文字样式自定义**：`TextStylePanel` 把字体、字号、字重、颜色、不透明度、字/行间距、对齐、普通/圆弧、旋转集中成一块，顶部实时预览；其余字段仍在「基础属性」，功能不删
2. **组件不再提示「没有图片」**：`ComponentAssetsCard` 统一处理 `ref/bg/indicatorImage`；进度环/进度条/指针可一键生成默认素材，数字图片可一键生成 0-9 + `.` + `-` 图集，也能绑定已有 Image/ImageArray；画布缺图时改为虚线几何预览而不是占位文字
3. **文字组件自动补 Content**：`addResource` / `addResourceToCanvas` 创建 `DataItemText` 时写入默认 `source=timeHour`，修掉 `missing-text-source` 导致的「无法导出」
4. **导出流程修复**：编译面板打开时先自动保存（含 464×464 预览块）再重新校验，错误逐条显示；写工程目录失败时保留编译结果并提示「导出到手机」；顶栏编译按钮不再静默禁用
5. **抠背景变透明**：`backgroundRemoval.ts`（边缘连通 BFS + 颜色距离 alpha 渐变）+ `BackgroundRemovalDialog`，支持自动取背景色、容差、点画布取色、对比原图，应用后生成 `_transparent.png` 并绑定

### ✅ 2.0.0-dev.6 增量（2026-12-05，修「点编译没反应」）
用户反馈：dev.5 装上以后点「编译 / 导出」**一点反应都没有，连提示都没有**。逐条排掉可能的静默路径：
1. **编译面板改成同步渲染**：`BuildBinDialog` 不再走 `React.lazy` + `<Suspense fallback={null}>`。动态 chunk 一旦加载失败或长时间挂起，旧实现就是「fallback 为 null = 完全静默」。现在同步 import，面板一定画得出来
2. **编译不再依赖「保存成功」**：旧流程 `await onSave()` → 检查 `savedRevision === contentRevision`，保存链路（预览图 / IndexedDB / SAF）任何一步卡住，编译就永远不开始。现在：校验 → **在内存里补齐普通样式预览块** → 编译 → 尝试写盘（失败只警告），全程不要求先保存
3. **分步进度 + 秒表**：面板一打开就列出「校验项目 / 补齐样式预览图 / 编译 resource.bin / 写入文件」四步，每步有进行中 / 完成 / 警告 / 失败状态和明细，右上角跑秒表。慢也好、失败也好，用户一定看得到进展
4. **Worker 兜底**：`compileWatchfaceSmart` 在 `new Worker` 抛错或 Worker 起不来时自动退回主线程编译，并提示「已切换到兼容模式」；不再是一个没人处理的异常
5. **入口不再禁用**：`handleBuild` 去掉了 `if (saving) return`，顶栏编译按钮去掉 `disabled={saving}`；另外在底部导航加了常驻「导出」按钮、在「更多」面板加了「编译 / 导出 resource.bin」，三个入口都指向同一个面板
6. **失败可读**：错误原文 + 诊断列表 + 「复制错误信息」+「重新编译」
7. **全局兜底**：新增 `AppErrorBoundary`（渲染异常显示错误页而不是白屏）与 `installGlobalErrorReporting`（`error` / `unhandledrejection` 走原生 Toast）
8. **保存链路加超时**：预览素材 45s、工程文件 45s、本机存储 20s，超时给出可读错误，`saving` 不会再永久卡在真

### ✅ 2.0.0-dev.7 增量（2026-12-06，修「12 个校验错误挡导出」）
用户用默认素材建完盘点导出，被 12 条错误拦住，逐条追下来**没有一条是用户的设计错误**，全是旧创建逻辑留下的：
1. **默认值属性不再算「设备不支持」**：`validation.validateFields` 现在把「值等于格式默认值」的属性视为没写，不参与设备能力检查。旧版新建资源会把 `defaults` 原样写进 XML，O62 能力表里没有 `supportRecolor`，于是 `supportRecolor="false"` 也报错（12 条里占 7 条）。改成 `"true"` 仍然报错 —— 那是真实设计意图
2. **数字图集统一单元格**：`createDigitAtlasAssets` 以前按每个字符自己的文字宽度切图，0-9 每张尺寸都不同，导出必被 `ImageArray 中所有 PNG 必须尺寸相同` 拦住。现在先量最宽字符，所有字符共用同一单元格并居中（`digitAtlasCell`）
3. **Translation / Slot 创建即补齐子项**：`seedRequiredChildren` 给 Translation 补一条 `zh_CN` 条目；给 Slot 连带建一个空 Widget 并引用它
4. **非可视资源不进画布**：`addResourceToCanvas` 按 `VISUAL_RESOURCE_TYPES` 判断，Translation / File 不再生成 Layout（旧逻辑会生成，导出报 `ref 只能引用 … 当前为 Translation`）
5. **新建资源不再写无意义属性**：`pruneNoopAttributes` 丢弃「设备不支持且值等于默认值」的键
6. **诊断抽屉一键修复**：`DiagnosticsDrawer` 在有错误时多一个「一键自动修复」按钮，跑的是同一条 `repairProject`，改完立刻重算诊断
7. **导出前自动修复老工程**：新增 `core/projectRepair.ts`，在 `BuildBinDialog` 校验前跑一遍 —— 去无意义属性、删指向非可视资源的 Layout、补空 Translation/Slot、把尺寸不一致的图集补透明边到统一尺寸（canvas 不可用时安全跳过）。每一处改动都在编译成功面板里列出来，不静默改数据
8. 验证：用「O62 + 默认数字图集/进度/指针 + 空 Translation + 空 Slot + 指向 Translation 的 Layout」的仿真工程跑修复 → 0 错误 → 编译 → `python3 -m vfc verify` 通过 → `vfc rebuild` 逐字节幂等

### ✅ 2.0.0-dev.8 增量（2026-12-06，导出落地 / 自动保存 / 返回键 / 素材页）
用户一次提了四件事，逐条落地：
1. **导出直达下载目录**：`SafFs.exportToDownloads` + 桥方法 `fs.exportToDownloads`。Android 10+ 用 MediaStore 写 `Download/制作表盘导出/`（**免权限**、同名覆盖，不会出现 `(1)(2)`）；Android 8–9 写公共下载目录，才需要 `WRITE_EXTERNAL_STORAGE`（清单里 `maxSdkVersion=28`，高版本不显示该权限）。编译成功后**自动**写一次，面板显示「已保存到 下载/制作表盘导出/resource.bin」；「另存为…」保留旧的系统保存框路径
2. **自动保存（修「继续上次工程画布被重置」）**：dev.7 及更早只有手动保存才写 `resources/manifest.xml`，而素材是即时落盘的，于是恢复时「素材在、画布空」。现在改动停 1.2 秒写一次 manifest + description，`visibilitychange`/`pagehide`/宿主退到后台（`onStop`）时各补一次
3. **返回手势逐级返回**：`MainActivity.handleBackPressed` 先用 `evaluateJavascript` 问 Web 层 `window.__horosmithHandleBack()`：有关着的弹层就关；在素材/图层页回到画布；有选中就取消选中；**画布主界面**才返回 `false`，宿主弹「退出编辑？」二次确认（确认后延迟 700ms 退出，留时间写完最后一次保存）。旧实现 `if (canGoBack) goBack() else super.onBackPressed()` 在单页应用里永远命中 else，所以一按返回就直接退出
4. **素材页可用性**：手机端列表底部让出底部导航高度（之前末尾几项被盖住且滚不到）；触屏设备（`@media (hover: none)`）常驻文件操作按钮，删除不再依赖 hover；资源行新增常驻删除按钮（手机没法右键）；同一 `ImageArray` 的成员文件在资产树里折叠成 `图集 · <名字>` 虚拟节点，默认收起、点一下展开（`groupAtlasFiles`）；素材库九宫格可滚动、也按图集分组，并支持逐张删除

### ✅ 2.0.0-dev.9 增量（2026-12-07，必填素材 / 存储授权 / 缩放持久化）
用户这次报了三件事，前两条是「导出过不去 / 保存不下来」的硬阻塞：
1. **3 条必填素材错误（`Image1 缺少 src` / `ImageArray1 至少需要一张图片` / `File1 缺少 filename`）**：
   根因是「添加资源」对 `Image` / `ImageArray` / `File` 只 push 一个空壳 —— 这三个类型的 `src` / 子图 / `filename` 是格式硬要求。
   现在两条路都堵住：
   - **创建时**（`componentSetup.addResourceWithAsset`）：图片用工程里已有图片（没有就生成 64×64 白色占位图并落盘）、图集补一张子图、附加文件必须有现成文件素材（没有就明确报错，不凭空造脚本）；
   - **导出前**（`projectRepair.fillRequiredDefaults` + `fillMissingAssetReferences`）：补「必填且格式带默认值」的属性（compressMethod/format 等）、给 Image 补素材、给空图集补一张、清掉引用不存在文件的子项；`File` 没有可用文件时删掉空壳资源并连带清掉它的 Layout —— 每一处都写进编译面板的修复列表。
2. **「未申请储存权限，依旧没法保存」**：两个独立原因一起修
   - **分片传输**（主因）：旧实现把整个 `resource.bin` base64 塞进一条 WebMessage（`fs.exportToDownloads` / `fs.saveDocument`），文件一大消息就发不出去或解析失败，JS 侧只等到 `E_TIMEOUT`，表现就是「怎么点都没文件」。dev.9 改成 `fs.transferBegin → fs.transferChunk(128 KB/片) → fs.transferFinish`，Kotlin 侧先追加到 `cacheDir/horosmith-export/<token>.bin`，最后一次性落到目标位置；`另存为…` 走同一个协议（mode=`document`）。
   - **存储授权**：清单新增 `MANAGE_EXTERNAL_STORAGE`，但**不自动弹窗**；导出面板出现「存储权限：已授予/未授予」和「授予存储权限」按钮（Android 11+ 跳 `ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION`，8–9 走运行时 `WRITE_EXTERNAL_STORAGE`），回到前台自动刷新状态。写文件本身改成三级回退：MediaStore → 有权限时按路径写公共 `下载/` → 应用专属目录（`/sdcard/Android/data/<包名>/files/制作表盘导出/`，永远可写），并把真实路径/原因显示在面板上。
3. **「改完缩放，导出完成或切后台再回来就变回原比例」**：缩放是**重采样素材像素**（格式里没有 w/h 字段），但 dev.8 只把新 Blob 放进内存，磁盘上还是原尺寸 PNG；素材页在 `focus` / 回到前台时会重扫 `resources/`，拿磁盘旧图覆盖内存 → 画布按原尺寸重排。现在 `applyResourceScale` 缩放后立刻 `persistProjectAssets` 写回工程目录并 `flushVirtualFs`；同时 `assetSync` 给正在写入的路径打 pending 标记，扫描合并时 pending 路径以内存为准，避免并发扫描把新图又换回去。

验证：`tsc -b` 干净；`vitest` 新增 `assetSync.test.ts`（5 条）+ `projectRepair` 补 6 条必填素材用例；APK 见 `apk构建/2.0.0-dev.9/`。

### ✅ 2.0.0-dev.10 增量（2026-12-08，导出 / 素材页 / 关于页）
用户这次报了四件事，前两件是硬阻塞：
1. **「无法导出」**：不申请存储权限、手动给了权限也导不出、SAF 也用不了。逐条堵住：
   - **分片可靠性**：128 KB/片 → 64 KB/片；片序由宿主校验（`index != received` 直接拒绝）；整轮失败会 `fs.transferAbort` 后自动重试一轮（最多 2 轮）；宿主每次收到分片回报累计字节数，finish 时 0 字节直接报错。
   - **写入校验**：MediaStore / 公共下载目录写完都核对字节数（部分 ROM 会返回 0 字节的 pending 条目）；写失败会清掉幽灵条目再回退。
   - **SAF 写模式**：`SafFs` 从只试 `"wt"` 改成 `wt → rwt → w` 兼容链（厂商 DocumentsProvider 只实现 `"w"` 时不再「选完位置写不进去」）；「另存为」改为缓存文件流式拷贝，几 MB 不再整包进内存。
   - **不再出现「提示成功但文件找不到」**：只能落到 `/sdcard/Android/data/<包名>/…` 时（Android 11+ 文件管理器看不到），界面**自动打开系统保存对话框**让用户自己选位置；面板同时保留「选择位置保存…」按钮。SAF 不需要任何存储权限。
   - **原生桥**：每次 `onPageFinished` 都重新投递 MessagePort（页面重载后不再失联），页面侧采用最新端口；导出前会先等一次桥（避免把「桥还没连上」误报成导出失败）。
2. **素材-资源页图片被挡住**：根因是 `.resource-pane { overflow: hidden }` + 只有 `.resource-list` 自己滚，手机上方的素材九宫格不是滚动容器。移动端改为**整页上下滑动**（`.sidebar-content.resource-pane` 负责滚动，`.resource-list` 与 `.mv-asset-block` 不再抢高度），并在底部让出底部导航。
3. **关于页**：右上角三点菜单 →「关于」。内容：本软件开源协议（GPL-3.0-or-later）、使用的开源仓库（含上游 VelaWatchFaceEditor「已修改」标注）、~~本软件开源仓库地址占位符~~（**dev.14 已换成真实仓库 <https://github.com/lssxk/HoroSmith> + tag `v2.0.0-dev.14`，见下方 dev.14 章节**）、开发者 **lssxk**；数据集中在 `app/core/about.ts`，页面 `AboutDialog.tsx`。
4. **捐赠页**：关于页**右下角**「捐赠」按钮 → 捐赠页标题**只写**「开源软件，自愿捐赠。」，配占位捐赠码图片 `public/donation-qr-placeholder.svg`（随 APK 离线打包，不集成支付、不跳支付页）。

验证：`tsc -b` 干净；`vitest` 266 条全通过（新增 `hostBridge.test.ts` 3 条：64 KB 分片 / 字节总数 / 失败重试 / kind=app；`about.test.ts` 3 条；`BuildBinDialog` 补「kind=app 自动转系统对话框」1 条）；APK 见 `apk构建/2.0.0-dev.10/`。**导出链路仍未在真机上复测**（本会话拿不到设备 shell/截图），需按 §5 真机清单验证一次。

### ✅ 2.0.0-dev.11 增量（2026-12-09，宿主桥 / 抽屉 / 数字图集）
用户这次报了四件事（前两件是 dev.10 在真机上的残留问题）：

1. **「保存到下载目录提示原生桥未连接」「点选择位置保存不弹系统选择器」** —— 现场指向同一件事：
   WebMessagePort 在这台设备上没把端口送到页面（dev.10 只修了「重载后换端口」，没覆盖「端口根本没到」）。
   现在桥有**两条通道**，互相独立：
   - 主通道仍 `WebMessagePort`；新增兜底通道 `addJavascriptInterface(..., "VelaNative")`，
     页面用 `window.VelaNative.call(json)` 同步发请求，宿主用 `evaluateJavascript` 调
     `window.__horosmithBridgeReceive(json)` 回包。两条都通时回包会各发一次，页面按 `id` 去重。
   - `Bridge` 不再随页面加载重建：`onPageFinished` 只 `rebindPort`，页面重载不会让正在跑的分片传输作废。
   - 两条通道都没有时还有第三层兜底：页面用 `data:` 链接下载，宿主 `DownloadListener` 解码后
     写进「下载/制作表盘导出/」（成功/失败都 Toast），宁可存到下载目录也不留「什么都没发生」。
   - 编译面板新增「宿主通道：WebMessagePort / JS 接口 VelaNative / 未连接」一行，真机排查不用再猜。
2. **「点添加组件页上方空白处应收起，且不能点到后面的控件」** —— 旧实现用 `onPointerDown` 关闭，
   手指一按面板就被摘掉，随后的 `click` 落到刚露出来的元素上（画布、底部「＋」，甚至把面板重新打开）。
   三个底部抽屉（添加组件 / 更多 / 机型）统一改成 `onClick` 关闭 + 面板内部 `stopPropagation`：
   事件只会命中遮罩本身。
3. **「数字图集选完之后怎么把图片匹配为相应数字」** —— 新增帧序面板 `DigitAtlasMapping`：
   槽位 0..9 + 负号 + 小数点（10/11/12 帧可切），每槽显示当前图和文件名，可单张换图；
   「按文件名匹配」把 `num_s_3.png` 认成 3、`minus.png` 认成负号、`dot.png` 认成小数点；
   有缺帧/尺寸不一致会直接拦（缺帧会让数字整体错位）；改完点「应用帧序」一次提交（`setChildSources`）。
   同时**修正默认图集帧序**：旧生成器把小数点放帧 10、负号放帧 11，与 A 级实测相反
   （`docs/format/font-atlas-spec.md` §2：帧 10 = 负号、帧 11 = 小数点）。
4. **「加入 TTF 字体转数字图集，还能自定义颜色」** —— 新增 `FontAtlasDialog`：选 `.ttf/.otf` →
   用 `FontFace` + Canvas 现场栅格化 → 调颜色（色板 + 取色器）/ 字号 / 帧数 → 预览 → 生成。
   帧几何按 `docs/format/font-atlas-spec.md` §1.2 行盒公式推导（`fontAtlas.ts:planDigitAtlas`），
   全帧同尺寸同基线；生成结果写进 `resources/generated/font-atlas…/` 并装进 ImageArray
   （已有图集只替换帧序，不动 `ref`）。**字体文件本身不进工程**：表盘上是位图，带 TTF 只会变大又带授权问题。

验证：`tsc -b` 干净；`vitest` **46 个文件 / 284 条全通过**（新增 `digitAtlas` 5 条 / `fontAtlas` 6 条 /
`digitAtlasMapping` 2 条 / 手机抽屉「点空白收起且不穿透」1 条）；APK 见 `apk构建/2.0.0-dev.11/`
（11,353,437 字节，SHA-256 `8a293c36…89a7b`）。
**导出链路仍未在真机复测**（本会话仍拿不到设备 shell/截图），需按 §5 真机清单验证一次。

### ✅ 2.0.0-dev.12 增量（2026-12-09，打包器回归上游 / 真机重启修复）

**真机现场**（用户实测）：把 dev.11 导出的 `resource.bin` 装到手表 →
**手表立即重启**；重启后表盘名「111」正常显示，但**画面全黑**；
侧边轮盘切换时显示的是**上一个 / 上上一个表盘的预览缩略图**。

**根因**：dev.11 把图像 RLE 换成了「字节级 RLEv20」（来自逆向记录）。这个编码器对
`indexed8`（像素 = 1 字节）没问题，但 `RGBA32`（4 字节/像素）和 `RGB565A8`（3 字节/像素）
把**重复次数按字节数写**，而设备按**像素数**读 —— 解压长度分别放大 4×/3×，
手表解码时越过缓冲区：装包即重启、图像块全废（黑屏）、预览块解不开（轮盘只好沿用旧缓存）。

**修复**（本次按用户指示：撤销「打包器权极降级」，权威恢复为 A）：

1. **打包器回到上游原样**：`compiler/image.ts`、`compiler/index.ts` 与
   `vendor/VelaWatchFaceEditor/src/app/core/compiler/` **逐字节相同**（`diff` 为空）。
   撤销 2026-12-04 起的 5 处逆向口径改动：
   ① 恢复每个载荷前的 4 字节对齐填充；② 载荷顺序回到上游（Layout → 按 manifest 资源序 → 预览）；
   ③ 预览块回到「按面各写一份」；④ 取消「逐描述符各复制一份载荷」，同一资源只写一份
   （就是用户说的「打包多余内容」）；⑤ 表盘名回到多语言联合体。dev.11 引入的字节级 RLE
   一并撤销，回到上游的像素级 RLE。
2. **权威口径改判**：A = 上游代码 + **9 份真实 O62 包逐块回环**；B = `vfc/` 逆向结论（只作对照，
   不再充当写侧规范）。回环证据：样本里每个图像/图集块用「像素级 RLE」解出的长度**精确等于**
   `w×h×pixelType`（indexed8 另加 1024 字节调色板），包装头精确等于 `raw_len×16+pixelType`，
   图集 `+0x08` 精确等于 `Σ帧长`。9 份样本无一例外。
3. **新增产物自检** `app/core/compiler/verify.ts`：用**独立解码器**把产物再解一遍 ——
   格式码 / 宽高 / 声明长度 / `E0 21 A5 5A` 包装头 / 解压长度 / 流是否读完 / 图集帧长表 /
   载荷越界与重叠 / 预览指针。`BuildBinDialog` 在「编译」这一步之后立刻跑它，
   **任何一处不过就阻止导出**（提示里带 code 与偏移），不会再出现「装上去才发现」。
4. **预览块按样本口径**：326×326 的 `indexed8`（原来 464×464 RGBA32；9 份样本全是 326）。
   预览图生成失败时用纯色 PNG 兜底（`core/previewFallback.ts`，纯 JS 生成、不依赖 canvas），
   **绝不再写 0 指针** —— 指针为 0 时手表轮盘会显示上一个表的缩略图，正是用户看到的现象。
5. **O62 组合标志基础位**：`devices/O62.json` 的 `combinationFlagsBase` 由 `0` 改为 `0x20`
   （9 份样本 `+0x1E` 全是 `0x2X/0x4X/0x6X`，低两位才是「多样式/Slot」与「有 AOD」）。
6. `validation.ts` 增加 `aod-theme-preview` 提示（AOD 面通常不设预览；打包器不再自造拦截规则）。

验证：`tsc -b` 干净；`vitest` **48 个文件 / 293 条全通过**；
产物结构对照 9 份真实样本（本项目 demo 的 29 个图像块全部按像素级 RLE 解出精确长度）；
APK 见 `apk构建/2.0.0-dev.12/`。
**仍待真机复测**：装 dev.12 的包，确认「不再重启 / 画面正常 / 轮盘缩略图是本表的」。

### ✅ 2.0.0-dev.13 增量（2026-12-10，新手体验 / 组件审计 / 手机深度适配）

用户要求：完整审计 App（重点组件）、优化 UI 更深适配手机、简化操作逻辑（原流程对新手/手机用户偏复杂）。

1. **底部导航与顶栏重排**：`图层`→`元素`；悬浮按钮改成带文字的「＋添加」；`导出`做成底部主操作；
   `属性` 不再是"没选中就变灰"的死按钮 —— 选中元素时打开该元素属性、什么都没选时打开表盘信息；
   顶栏去掉与底栏重复的导出图标，表盘名下面直接写「已保存 / 保存中… / 未保存」。
2. **首页主次分明**：只留一个主按钮「新建表盘」；有上次工程时「继续上次」升为第二主按钮；
   「打开已有表盘 / 看看示例」并排；新增四步流程条（加组件→拖位置→切样式→导出）与帮助入口。
3. **新增新手帮助** `components/dialogs/HelpDialog.tsx`：四步流程 + 「属性 / 元素 / 导出」三个名词解释 +
   两个快捷入口（开始添加组件 / 直接去导出）。「更多」菜单同时按 常用 / 高级 / 其他 分组，
   `编辑 XML`、`推送模拟器`、`模拟数据` 收进「高级」，不再和常用操作混排。
4. **少点几下**：机型选择默认只露出已校准/上次用过的机型（其余折叠）；手机「素材」页默认只显示
   图片与导入按钮，几十种资源类型收进「高级：全部资源」；空画布在缩放层外给可点的
   「添加图片 / 其他组件」引导条；样式 chips 补「＋息屏」入口（此前手机上只能建普通样式）。
5. **组件修复**：`ResourceScaler` 的「－/＋」以前只改百分比数字、不真正缩放（看起来像没反应），
   现在点一下立即按新比例重采样；`BuildBinDialog` 顶部补一句人话说明当前在做什么。
6. **手机深度适配**：`viewport-fit=cover` + `user-scalable=no`（画布捏合不再被浏览器抢走）；
   `100dvh`、`overscroll-behavior:none`、`touch-action:manipulation`、顶/底 safe-area 左右内边距、
   表单 16px（防 WebView 自动放大）、小屏(≤380px)收紧；新增 `core/viewport.ts` 把键盘占用的高度写进
   `--keyboard-inset`，底部抽屉/对话框/属性面板据此让位（Android 15 边到边后 `adjustResize` 不保证生效）。
7. **宿主适配**：`AndroidManifest.xml` 加 `windowSoftInputMode=adjustResize`；
   加 `enableOnBackInvokedCallback=false` —— targetSdk 35 在 Android 15 上默认开预测式返回，
   会让 `MainActivity.onBackPressed()` 收不到事件（返回键直接退出）。

验证：`tsc -b --force` 干净；`vitest` **49 文件 / 296 条全绿**（新增 `helpDialog.test.ts` 3 条，更新手机端 3 个测试文件的断言）；
`vite build` 成功；`gradle :android-host:assembleDebug` **BUILD SUCCESSFUL**，
APK 见 `apk构建/2.0.0-dev.13/`（11,370,357 字节，SHA-256 `b04afc7a…c0994d95`）。
逐项审计明细（已修缺陷 / 未改观察 / 未验证项）见 [`audit-2026-12-10.md`](audit-2026-12-10.md)。
构建注意：仓库路径含中文，Gradle 在 `/sdcard` 上会因 locale 报
`Malformed input or input contains unmappable characters`；需在 ASCII 路径下构建，产物再复制回 `apk构建/`。
**真机仍未复测**（安装、WebView 桥、SAF、键盘遮挡、Android 15 边到边均未在设备上验证）。

### ✅ 2.0.0-dev.14 增量（2026-12-10，数据源自愈 / 分钟·秒组件 / 亮色收口）

用户报告三件事：① 工程只剩 1 条校验错误挡导出 ——
`Resources/DataItemImageNumber[@name='ImageNumber1'] source 必须为指标名称或不带 0x 的十六进制代码`；
② UI 里还有暗色部分，改成亮色；③ 没有分钟、秒钟组件的添加方式。

1. **数据源写法自愈**（`core/dataSourceValue.ts` 新增 + `core/projectRepair.ts` 接入）。
   这类错误**不是校验器算错**，而是工程里的 `source` 抄成了等价写法：`0x0811`、`小时`、`TIMEHOUR`。
   现在导出前自动归一化成规范值（名称大小写 / 中文指标名 / 0x 前缀 / 4 位十六进制代码），
   并在导出面板里逐条列出「数据源「0x0811」→「timeHour」（去掉 0x 前缀并换成指标名称）」。
   **不猜指标**：编码被两个指标共用时（例如 `2831` = 当前湿度 / 明天天气）只去掉 `0x`，
   认不出来的写法原样保留、继续拦住导出。
   顺手修掉一处一致性问题：诊断抽屉里的「自动修复」以前只换 `project` 不递增 `contentRevision`，
   自动保存看不到变化、下次打开磁盘上的工程还是坏的；现在和导出面板一样递增。
2. **报错文案带当前值与改法**（`core/validation.ts`）：原来只有一句「必须为指标名称或不带 0x 的十六进制代码」，
   用户看不出错在哪；现在写成「（当前值「0x0811」，应改成「timeHour」）」。
3. **分钟 / 秒组件**（`components/mobile/QuickAddSheet.tsx`）：手机端「添加组件 → 数字时间」以前只会建
   `timeHour`，想要分钟/秒得自己进属性面板改。现在点了先问「显示哪一项时间」（小时 / 分钟 / 秒），
   直接建成 `timeHour` / `timeMinute` / `timeSecond` 并照旧自动配好数字图集。
   `core/componentSetup.ts` 的 `addComponentWithDefaults` 因此支持 `attrs` 入参。
4. **亮色收口**（`styles.css` 末尾一段 + `components/editor/CodeMirrorEditor.tsx`）：把上游带来的深色写死值
   统一换成 `--paper / --ink / --teal` 等语义变量 —— 首页、帮助页、桌面宽度顶栏、画布底色下拉菜单、
   XML 代码编辑器（`oneDark` → 浅色主题 + 自带浅色语法高亮）、诊断条/状态栏、命令与崩溃代码块、画布缩放手柄。
   **例外**：`digit-map-preview` / `font-atlas-preview` 保持深底 —— 那是预览画布，生成的是白色数字图，
   换浅底就看不见了；`data-preview-bg` 的浅/深棋盘格同理是背板而不是主题。

5. **关于页改造（合规落地）**：仓库地址从占位符换成真实地址 <https://github.com/lssxk/HoroSmith> + 版本 tag
   `v2.0.0-dev.14`（可复制、可调外部浏览器 `ui.openExternal`）；许可证改为**全文可滚动子页**，
   全文随包放在 `app-web/public/licenses/`（dev.14 最初为 GPL-3.0 / Apache-2.0 / MiSans / OFL-1.1 四份，
   同日合规修复后**只保留 3 份**并把 MiSans 协议移到 `archive/licenses/` 留档）；第三方清单读
   `third-party.json`（源 `app/core/about-manifest.json`，读不到退同一份 JSON 常量）；补字体版权行与致谢分组。

   ### ✅ 合规修复（2026-12-06，dev.14 同版内收口）

   审计结论落地，**只动合规与文案，不动功能**：

   1. **MiSans 全量移除**（《MiSans 字体知识产权许可协议》禁止再分发字体本体、不可转让可撤销、
      与 GPL-3.0 §7 冲突）：删 npm 依赖 `misans` + `main.tsx` 的三个 CSS 导入 + `styles.css` 的四个
      MiSans `@font-face` + 渲染器/生成器的 MiSans 字体栈；预览统一改用随包的 Noto Sans（OFL-1.1）。
      **表盘格式的 `fontId`（0–3 = MiSans 系列）不变** —— 那是写进 resource.bin 的设备字体编号。
      MiSans 协议全文移到 `archive/licenses/MiSans-font-license.txt`。
   2. **关于页补齐规格**（`ui-design.md` §6.2）：包名 `com.horosmith.app` / versionCode 24 / minSdk 26、
      第三方卡片渲染 `copyright` 版权行、许可证子页顶部无担保声明、隐私段如实写两条存储权限。
   3. **清单单一数据源**：`app/core/about-manifest.json`（构建时输出成 `dist/third-party.json`），
      `about.ts` import 同一份 JSON 做兜底，删掉两份手写清单的漂移风险（此前兜底少一条、少版权行）。
   4. **`app-web/LICENSE` 还原上游逐字副本**（去掉本项目加的 6 行头；自己版权行留在根 `LICENSE`）。
   5. **移除未再使用的 `@codemirror/theme-one-dark`**（从 `package.json` 与关于页清单删掉）。
      ⚠️ **2026-12 修正**：它仍是 `@uiw/react-codemirror` 的**传递依赖**，必须留在 `package-lock.json`
      （删掉会让 `npm ci` 报 `EUSAGE: Missing … from lock file`）；不 import → 不进 bundle。
   6. **构建可复现**：补 Gradle wrapper（`gradlew` / `gradle/wrapper/`，8.11.1）、`package.json` 加
      `engines.node >= 20.19`、新增 `.github/workflows/ci.yml`（tsc + vitest + vite build）。
   7. 台账/文档口径修正：`fonts`/`credits` 字段名（实际是 `components`/`acknowledgements`）、
      "compiler 已按逆向口径修正"（实际 dev.12 已回归上游、逐字节相同）、文件数与行数、
      `src-tauri` 快照说明、日期与版本顺序。
   8. **复核结果（2026-12-06，在 `/tmp` 副本里跑，因为 `/sdcard` 不能建软链/执行原生二进制）**：
      `tsc -b` **0 error**；`vitest run` **51 文件 / 311 条全绿**；`vite build` 成功，产物含
      `dist/third-party.json` 与 3 份许可证全文，字体只剩 noto-sans（`grep -c "MiSans" dist/assets/*.css` = 0）。
      **APK 已按同一份新源码重出**（2026-12-06，正式 keystore `vela-release` 签名）：
      release 1,916,302 字节 / SHA-256 `f4c23b2e…72192e8a`，debug 2,298,825 字节 / `36ff8a4a…0da712b5`；
      构建记录见 `apk构建/2.0.0-dev.14/build-20261206-rebuild.log`。APK 内 "misans" 命中 0，
      woff/woff2 只剩 8 个 noto-sans，3 份许可证全文与 `assets/app/third-party.json` 均在包内。
   依赖台账同步重写见 [`compliance/external-sources.md`](compliance/external-sources.md) §5。

验证：`tsc -b --force` 干净；`vitest` **51 文件 / 311 条全绿**（新增 `dataSourceValue.test.ts` 7 条、
`componentSetup.test.ts` 2 条，`projectRepair`/`validation`/`mobileUi` 各补用例）；`vite build` 成功；
`gradle :android-host:assembleRelease` **BUILD SUCCESSFUL**，
APK 见 `apk构建/2.0.0-dev.14/horosmith-2.0.0-dev.14-release.apk`
（这一轮产物为 10,658,731 字节 / SHA-256 `cf2d4ee4…6495f78`，**已被 2026-12-06 合规重出覆盖**：
现为 1,916,302 字节 / `f4c23b2e…72192e8a`；正式 keystore `vela-release` 签名，证书 SHA-256
`7D:51:4A:C7…C2:97:23`，两轮一致）；同目录 debug 包同步重出（2,298,825 字节，`36ff8a4a…0da712b5`）。
**真机仍未复测**；亮色化改动没有截图比对（容器内无浏览器），只做了代码级核对。

### ✅ 2.0.0-dev.25 增量（2026-12-06，导出按钮可见性 / 二次确认 / 菜单精简）

来源：用户真机反馈 4 条，全部落在 UI 层，**没有动格式引擎与打包器**。

1. **底部「导出」按钮看不见字**（真机现象：只剩一个青色圆角块）。根因是 `styles.css` 里两条老规则
   `.mv-dock button.mv-dock-export{color:#287272}` / `… span{color:#287272}` 的选择器权重
   （0,2,1 / 0,2,2）压过后来加的白字规则（`.mv-dock .mv-dock-export`，0,2,0），而按钮底色同样是
   `#287272` —— 前景与背景同色。现在两条规则不再声明 `color`，前景统一由 `.mv-dock .mv-dock-export`
   给白。验证：`jsdom` + 真实 CSS 计算值 → 按钮与 span 都是 `rgb(255,255,255)`，底色
   `rgb(40,114,114)`；把老规则加回去重算则三者同为 `rgb(40,114,114)`（复现「看不见」）。
2. **导出二次确认**：`App.tsx` 的 `handleBuild` 先 `dialogManager.confirm`「确认导出表盘文件」，
   写明「编译成 resource.bin → 写到 文件管理 → 下载 → 制作表盘导出 → 同名文件会被覆盖」，点
   「开始导出」才打开编译面板，取消什么都不做。所有入口（底部导出 / 更多菜单 / 顶栏编译BIN /
   帮助页跳转）共用同一个入口。
3. **「更多」去掉「推送到手表模拟器」**（`id: deploy`）。桌面顶栏「部署到模拟器」与编译面板成功后
   的「推送到模拟器…」保留，调试链路不丢；APK 内 `id:"deploy"` 命中 0。
4. **版本 2.0.0-dev.25 / versionCode 25**：`package.json`、`android-host/build.gradle.kts`、
   `app/core/about-manifest.json`、`app/core/about.ts`（`APP_SOURCE_TAG`）、`package-lock.json`
   五处同步，`scripts/check-compliance.py` 校验通过。

验证：`tsc -b` 0 error；`vitest run` **51 文件 / 311 条全绿**；`vite build` 成功；
`./gradlew :android-host:assembleRelease :android-host:assembleDebug` **BUILD SUCCESSFUL**（8m42s）。
APK（正式 keystore `vela-release` 签名，证书 SHA-256 与 dev.14 一致）：
`apk构建/2.0.0-dev.25/horosmith-2.0.0-dev.25-release.apk`，1,916,338 字节 / SHA-256
`f2f9daec…46b14e`；debug 2,298,881 字节 / `50d28f87…14332b`，构建记录见
`apk构建/2.0.0-dev.25/build-20261206-dev25.log`。

**未验证**：真机安装与这 4 处界面效果（本机设备 shell 通道未连接，无法 `install -r` 或截图）；
若旧包是不同签名的 debug 包，覆盖安装会因签名冲突失败，需要先卸载（会清掉应用数据里的工程）。

### 🎨 主题口径（2026-12-10，**只改文档，代码零改动**）
用户决定：**UI 亮色为默认，并且不做暗色主题**。此前 `ui-design.md` 写"暗色默认、提供亮色"，
而 App 实际一直是亮色（`styles.css` 的 `:root` 写死 `color-scheme: light` + 暖纸色系 `--paper #F7F5EF` /
`--ink #151A20` / `--accent #DF5A38`），文档与实现不一致。本次**只统一文档口径，没碰任何产品代码**：

- [`ui-design.md`](ui-design.md)：基调改「亮色默认」；§0 主题/材质/强调色三行重写；§1.1 换成与代码一一对应的亮色 token 表，
  原暗色 token 移到 §1.2 标注"未实现，仅留档"；§9 DoD、§10 待定项第 2 条同步关掉。
- [`features.md`](features.md) §4：主题一行改为「亮色单主题（默认即唯一），暗色不做」。
- [`roadmap.md`](roadmap.md) V0.6 第 4 条：去掉"暗/亮主题"，改为"只做亮色"。
- [`audit-2026-12-10.md`](audit-2026-12-10.md) §3：该条观察标记为已关闭。
- `app-web/README.md`「已知缺口」：明确写"暗色主题不做"。
- `开发/第一版可用App-新会话提示词.md`：读文档清单与 P2 收尾项里的"暗色/暗亮主题"改为亮色。

⚠ 看到别的文档还写"暗色默认"（除 `docs/archive/` 历史快照），按本节口径处理。
`data-preview-bg`（画布背板浅/深棋盘格/黑/白）**不是主题切换**，别混为一谈。

### ✅ 2.1.0 增量（2026-12-06，动效与 UI 打磨 / 三方案签名）

用户要求：先按 `docs/README.md` 的阅读顺序读文档，然后**优化动效、优化 UI 设计**，
出 **2.1.0** 正式签名包（**v1 + v2 + v3 三种签名方案**）。

**改动边界**：只动表现层（`app-web/app/styles.css` + `components/mobile/MobileDock.tsx` + 一份新测试），
**格式引擎、打包器、校验器、宿主壳一行未改** —— 所以 golden 回环与 `vfc verify` 的口径不受影响。

1. **动效 token 化**：`styles.css` 末尾新增 `--vf-motion-1/2/3`（120 / 180 / 280ms）与
   `--vf-ease-standard / decel / pop` 三条曲线，与 [`ui-design.md`](ui-design.md) §1.5 一一对应；
   新代码只引用 token，不再写裸时长。
2. **浮层统一进场与材质**：底部抽屉（添加组件 / 更多 / 关于 / 捐赠 / 帮助）、编译等对话框、
   手机属性抽屉统一 **280ms 上滑 + 180ms 遮罩淡入**，顶角 28px，遮罩改暖色 + 轻模糊，
   阴影从 `rgba(0,0,0,.45/.5)` 的重影换成一层柔和抬升（`--vf-sheet-shadow`）。
3. **底部导航滑动指示块**：`MobileDock` 新增 `.mv-dock-pill`，由 `--dock-index`
   （素材 0 / 画布 1 / 元素 2 / 属性 3）驱动 **280ms 弹性横移**；属性抽屉打开时停在「属性」格；
   指示块 `pointer-events:none`、`z-index:0`，按钮 `z-index:1`，不挡任何点击。
   导航容器由 flex 改成 5 等分 grid，保证指示块与格子严格对齐。
4. **按下反馈**：卡片 / 菜单行 / 素材格 / 样式 chip / 主次按钮 / 图标键统一 120ms 缩放
   （0.97，图标键 0.92）与底色、描边过渡；悬浮「＋添加」补进场与按压缩放。
5. **画布选中改暖橙**（按 ui-design §0「一条橙色选中框」）：选中框 120ms 淡入，
   四角手柄 0.86→1.0 弹出；坐标气泡改深青底白字（压在亮/暗画面上都读得清）。
6. **修两处对比度缺陷**：
   - 拖动尺寸气泡原来是**深底 `#0f1319` + 深字 `#173f3f`**，数值基本读不出 → 改白底黑字 + 细描边；
   - 素材九宫格背板原来是**深色棋盘格**，在亮色界面里像一块洞 → 改浅色棋盘格（与画布默认背板一致）。
7. **无障碍与小屏**：`prefers-reduced-motion: reduce` 下全部动效退化为无动画；
   补统一的键盘焦点环；抽屉说明文字从 `--muted`（4.28:1）提到 `#5c646c`，整句正文过 AA。
8. **版本 2.1.0 / versionCode 210**：`package.json`、`package-lock.json`、
   `android-host/build.gradle.kts`、`app/core/about-manifest.json`、`app/core/about.ts`（`APP_SOURCE_TAG`）
   五处同步，`scripts/check-compliance.py` 通过；
   release 签名显式打开 `enableV1Signing / enableV2Signing / enableV3Signing`
   （此前只依赖 AGP 默认策略，v1 是否写入取决于 minSdk）。

验证：`tsc -b` 干净；`vitest run --maxWorkers=1` **52 个文件 / 314 条全绿**
（新增 `components/mobile/mobileDockMotion.test.ts` 3 条：索引、属性抽屉停位、导出键仍可点）；
`vite build` 成功；`./gradlew :android-host:assembleRelease` **BUILD SUCCESSFUL**；
`apksigner verify` 报 **v1 / v2 / v3 三种方案齐全**；APK 见 `apk构建/2.1.0/`。

**未验证（如实记录）**：容器内没有可用的浏览器与真机（Chromium 在本机启动即 SIGTRAP，
设备 shell 通道也没连上），所以新动效、配色与抽屉材质**只有代码级与构建级验证**，
没有截图比对，也没做真机安装与手感复测。

### ✅ 2.1.0 后续修复（2026-12，可复建性与合规收口）

来源：**全量仓库审计**（合规性 + 可复建性）。只动构建链、清单与文档，**格式引擎 / 打包器 / 校验器一行未改**。

1. **GPL 标注补齐**：`app/components/renderers/TextAndNumberRenderer.tsx` 是 27 个上游改动文件里唯一
   没写「修改自 VelaWatchFaceEditor」头注释的（dev.14 移除 MiSans 时漏了），本次补上。
2. **`npm ci` 修复（最严重）**：`package-lock.json` 与依赖树不同步 —— dev.14 把
   `@codemirror/theme-one-dark` 从 lock 里删了，但它其实是 `@uiw/react-codemirror` 的**传递依赖**，
   于是 `npm ci` 直接报 `EUSAGE: Missing: @codemirror/theme-one-dark@6.1.3 from lock file`。
   现已补回（**只加这 1 条，其余 164 个包版本零变化**）；它仍不进 bundle（无 import）。
3. **合规脚本改判**：`check-compliance.py` 原来「lock 里出现已移除依赖即失败」正是逼出上一条错误做法的原因；
   现改为「`package.json` 不声明 + 源码不 import」，并新增**传递依赖校验**（非空 / 许可白名单 / 版本与 lock 逐条一致）。
4. **传递依赖版权行**：关于页新增「传递依赖（随 APK 分发）」一栏（12 个 MIT 包，`@lezer/*`、`style-mod`、
   `scheduler` 等），数据源 `about-manifest.json.transitiveDependencies` → 构建输出 `third-party.json`。
   此前只登记 16 条直接依赖，传递依赖没有任何版权行。
5. **构建不再依赖手工 cp**：`android-host/build.gradle.kts` 新增 `syncWebAssets`（`Sync` dist → assets/app，
   挂 `preBuild`）与 `ensureWebAssets`（缺资产直接失败并提示先 build）。CI 去掉手工 `mkdir/cp`，
   并新增「APK 里必须有 `assets/app/index.html` + `third-party.json`」的产物自检。
6. **`.gitignore` 收紧**：设备鉴权密钥规则从指向不存在的 `probe/device_auth.json` 改为
   `**/device_auth.json` + `开发/secrets/`（真实文件在 `开发/secrets/`）。
7. **文档口径**：版本 2.0.0-dev.25/24 → **2.1.0/210**（README、CONTRIBUTING、android-host README、
   product、audit）；Kotlin 行数 1170 → **1197**（`MainActivity.kt` 431 / `Bridge.kt` 425 / `SafFs.kt` 331 /
   `InstallBridge.kt` 10）；`WebViewHost.kt` 实际不存在（已并入 `MainActivity.kt`）；JDK 21 → **17**；
   `versionCode: 24` → `210`。
8. **修 flaky 测试**：实测两处会真红 ——
   `mobileDockMotion.test.ts`（固定 40 ms 睡等 React 提交，机器一忙就短于并发 commit，`querySelector` 拿到 `null`）；
   `mobileUi.test.ts`（并行全量跑时稳定失败，**真因不是等得不够**，而是把按钮节点抓在手里再 `await`，
   React 重渲染把节点换掉了 —— 点到的是已脱离文档的旧节点，handler 根本不触发）。
   两处已改成「`vi.waitFor` 轮询 + **同一个同步片段里重新查询再点击**」。
   **其余 10 个测试文件还有 16 处固定 `setTimeout(...)`**，并行时仍可能偶发变红 —— 门禁请用
   `npm test -- --maxWorkers=1`；CI 已固定串行。2026-12 实测：**并行连跑 3 次 52 文件 / 314 条全绿**。

**验证（本机实跑，不是推断）**：
- `npm ci` → 118 包，通过（此前失败）；
- `npm run typecheck` → 0 error；
- `npm test -- --maxWorkers=1` → **52 文件 / 314 条全绿**（并行时仍可能被剩余 16 处固定睡眠偶发拖红，CI 已固定串行）；
- `npm run build` → 成功，`dist/third-party.json` 含 12 条传递依赖，`dist/assets/*.js` 里 `oneDark` 命中 0；
- `./gradlew :android-host:assembleDebug` → BUILD SUCCESSFUL（见下条 BUILD 记录），APK 内
  `assets/app/index.html` + `assets/app/third-party.json` 均在；
- `python3 scripts/check-compliance.py` → 通过（16 组件 / 12 传递依赖 / 3 份许可证）；
- 全仓入库 `.md` 相对链接死链 **0**。

### ✅ 2.1.1 增量（2026-12-07，真机反馈 12 项修复 / 新组件 / 导出可区分）

来源：用户真机使用清单，全部按「先读 `docs/` 再动手」执行。本轮**只改产品代码与表现层**，
格式引擎、打包器、校验器与 `vendor/` 一行未改；`2.1.1` 正式包仍是 **v1 + v2 + v3** 三套签名。

1. **素材缩成 0×0 / 变纯色 / 画布不显示**：根因是尺寸链里 `Math.round(NaN)` 一路传到
   `canvas.width = 0`（浏览器把画布设成 0×0，`toBlob` 产出坏 PNG）。
   `core/layoutPlacement.ts` 的 `scaledSize` 与 `core/resourceScale.ts` 的规划/重采样全部加有限性检查；
   缩放时**保留原始素材字节**（`ProjectAsset.originalBlob/originalWidth/originalHeight`），之后每次都从原图
   重采样，所以「缩小 → 放大」能还原清晰度；属性面板新增「还原原始尺寸」。
2. **素材页改为单击打开属性、长按删除**：单击不再直接 `addResourceToCanvas`（很容易误点多一份图）；
   素材属性页新增「放到画布中心」卡片，放图入口不丢。
3. **添加时间先弹属性菜单**：点小时 / 分钟 / 秒后出现「自动配数字图」开关 + 生成颜色（默认关），
   由用户决定要不要自动铺素材；`componentSetup.addComponentWithDefaults` 支持 `autoAssets / assetColor`。
4. **手表长按编辑闪方形界面**：方形壁纸四角不透明，O62 是圆屏（464×464 / cornerRadius 232）。
   新增 `core/visibleArea.ts`，导出前在 `projectRepair` 里把「整块盖住画布且仅作壁纸」的图片按可视区域
   裁切（圆角外透明），并把 Layout 坐标改回画布对齐；已裁过的图跳过（幂等）。修复结果随编译面板列清单。
5. **「更多」面板的画布背景下拉超出屏幕**：`PreviewBackgroundDropdown` 按可用空间自动向上翻转并把 top
   夹在视口内，菜单本体加 `max-height` + 滚动兜底。
6. **元素页长按左侧手柄拖动排序**：触屏 WebView 不触发 HTML5 `dragover`，新增 Pointer 长按 400ms +
   按行命中重排；手柄 `touch-action:none`、触屏宽度 34px，列表顶部有操作提示。
7. **TTF 生成图集的页面显示错误**：`.font-atlas-dialog` 旧宽度 `min(560px,94vw)` 在手机上比
   `.modal-backdrop` 的内容盒还宽、右侧溢出；改为跟随父容器 + 统一内边距；
   对话框与抠图对话框统一 `createPortal(document.body)`。
8. **抠图界面残留上一页的横杠**：属性抽屉是 `z-index:92` 的层叠上下文，抽屉把手（93）会压在
   对话框上；portal 后对话框独立成层，把手不再穿出。遮罩同时从 `onPointerDown` 改 `onClick`（防穿透）。
9. **屏幕中上方「属性」按钮点了没反应**：删除画布工具栏里「新建」旁的 `theme-property-btn`
   （主题属性仍可从「更多 → 表盘样式设置」或底栏「属性」进入）。
10. **导出文件名可自定义**：项目属性子页新增「导出文件名」（存 `description.xml` 的 `exportFileName`，
    随工程保存），`core/exportName.ts` 做单段文件名净化并自动补 `.bin`；编译面板与下载路径都用它。
11. **开始页内容居中**：去掉手机端 `align-items:flex-start`，改为整页居中（`margin:auto` 防小屏裁切）。
12. **添加页新增日期与指针组件**：日期（星期 / 年 / 月 / 日，文字组件，数据源
    `dateWeekStringShortCN` / `dateYear` / `dateMonth` / `dateDay`）；指针（时针 / 分针 / 秒针，
    `DataItemPointer`，`valueRange` 24/60/60，自动生成指针图、颜色可选）。

版本：`package.json` / `package-lock.json` / `android-host/build.gradle.kts` /
`app/core/about-manifest.json` / `app/core/about.ts` 五处同步 **2.1.1（versionCode 211）**；
源码 tag `v2.1.1`（**本轮按用户要求暂不推 GitHub**，关于页 tag 会指向尚未发布的 v2.1.1，用户推送后即对齐）。

验证：`tsc -b` 0 error；`vitest run --maxWorkers=1` **54 文件 / 332 条全绿**（新增
`exportName` 5 条、`visibleArea` 4 条、`resourceScale` 3 条、`layoutPlacement` 1 条、`assetSync` 1 条，
手机端补「时间属性菜单 / 日期指针列表 / 素材单击与长按」4 条）；`vite build` 成功；
`python3 scripts/check-compliance.py` 通过（16 组件 / 12 传递依赖 / 3 份许可证 / 2.1.1）；
`./gradlew :android-host:assembleRelease` **BUILD SUCCESSFUL**；`apksigner verify
--min-sdk-version 21 --max-sdk-version 35` 报 **v1 / v2 / v3 三种方案齐全**（签名证书 SHA-256 与
2.1.0 一致：`7D:51:4A:C7…C2:97:23`）。

产物：`apk构建/2.1.1/horosmith-2.1.1-release.apk`，**1,940,486 字节 / SHA-256
`725d6f5b…3793ba`**；构建记录 `apk构建/2.1.1/build-20261207-0600.log`。同一份 APK 也已复制到
`/storage/emulated/0/DSHA/vela表盘编辑器正式版签名密钥/`（用户要求的签名材料目录）。
**按用户要求本轮不推 GitHub**，所以关于页的源码 tag `v2.1.1` 在推送并打 tag 前暂时指向空地址。

**未验证（如实记录）**：本会话设备 shell（root / Shizuku / ADB）通道不可用、DSHA 截屏端点返回
`SCREEN_TARGET_UNAVAILABLE`，因此**没有安装到真机、也没有截图比对**；本文所有 UI 结论都是
代码级 + 构建级 + 332 条用例验证，真机手感与手表端「方形闪烁是否消失」需按 §5 真机清单复测。

### ✅ 2.1.1 修订构建（2026-12-07，versionCode 212；真机反馈 15 项：写坏表 / 包体 / 组合图片 / 自定义字体 / 视频动图 / 免责声明）

来源：用户真机使用清单。本轮**修的是「导出会把真机写坏」**这一类最严重的问题，其余是交互与入口。
格式字段口径未改；所有改动都在「选什么图 / 打进多少像素 / 导出前归一化 / UI 入口」。

**一、真机致命问题（resource (14).bin 无限重启 / resource (15).bin 黑屏 / 单图 6 MB）**

用 `vfc` 对用户导出的 17 份包逐个验：**带图像的 11 份全部 `images bad`**（4 份空工程无图、1 份第三方
参考包 OK）—— 直接原因有三层，全部在这一轮修掉：

1. **默认图片格式是 RGBA32**（无任何真实样本支撑）：`resource (14).bin` 单张 1536×1152 的 RGBA32
   解压要 7 MB，手表内存不够 → 无限重启 / 报系统错误 → 恢复出厂。
   → `manifest-spec.json` / `compiler` 的默认格式改为 **indexed8**；`projectRepair` 把显式写了
   RGBA32 / RGB565A8 的旧工程**归一化回 indexed8** 并把改动列进编译面板。
2. **图片可以远超画布**：1536×1152 的图放在 464×464 画布上，画布外的像素永远看不见却照样编码。
   → 新增 `cropImagesToCanvas`：任何图片按「图片矩形 ∩ 画布」裁切、Layout 的 x/y 同步换算（视觉零差异），
   单张 6 MB 的包直接回到几百 KB 量级。
3. **样式预览图引用了那张巨图**：预览块变成 1536×1152 / 807 KB（手表轮盘同样要解压它）。
   → `normalizeThemePreviewRefs`：预览图必须是指向 `_preview/` 的 **326×326** 缩略图，不合格的清掉并重新生成；
   `verify.ts` 把「预览块 326×326 indexed8」「图像不得超过画布」列为**出包前硬拦截**。
4. 顺带修一个隐藏 bug：导出前自动修复会把 `_preview/` 的预览图资源当成「缺少图片」换成占位图
   （预览块内容因此不对），现在预览资源跳过这一步。
5. **没放到画布的资源不再打进 bin**：新增 `resourceReachability`（Theme/Layout/预览/背景 + `@引用` 递归），
   编译只喂可达资源；面板列出「已跳过 N 个没有放到画布上的资源」。工程本身不删资源。

**二、体积与速度**

- 自研快速调色板量化（≤256 色精确调色板；更多色中位切分、不抖动），替换 `image-q` 的固定 4 s/张开销：
  **示例工程编译 71 s → 0.9 s**，颜色与索引完全确定（SHA 稳定）。
- 16 款机型的 `indexed8Dithering` 改为 `nearest`：不抖动 → RLE 更小、导出更快（依据见 `vfc/quant.py` 注释）。

**三、功能 / 交互（用户逐条）**

| # | 需求 | 落点 |
| --- | --- | --- |
| 1 | 文件页可删除图集 | `Sidebar`：折叠「图集」节点新增删除按钮，一次删整套帧并移除对应 ImageArray 资源（二次确认、提示画布引用） |
| 2 | 未加入画布的文件不打进 bin | `core/resourceReachability.ts` + `BuildBinDialog` |
| 3 | 「有些图片提示像素尺寸位置」 | `CanvasStage`：拖动尺寸角标夹在画布内（大图不再把角标推到画布外） |
| 4 | 单图 6 MB | 上述裁切 + indexed8 + 预览块归一化 |
| 5 | 装包无限重启 / 黑屏 | 上述 1–4；`verify` 新增画布尺寸/预览块硬校验 |
| 6 | 组合组件添加图片入口 | `Inspector` 子项区「添加图片」+ 新对话框 `WidgetImageDialog`（选图 → 自动建 Image 资源 → 加子项引用） |
| 7 | 「更多组件」改名「高级」 | `QuickAddSheet` |
| 8 | 所有文字可选自己添加的 TTF | `core/customFonts.ts` + `TextStylePanel`「我的字体」+ 预览渲染；**如实说明**：`resource.bin` 只有设备内置 fontId，第三方字体只影响编辑器预览 |
| 9 | 左上角返回二次确认 | `App.requestCloseProject`：任何情况下都先确认（不再只在「未保存」时弹） |
| 10 | 加背景后辅助线被遮挡 | `CanvasStage` + CSS：网格改为独立覆盖层（z-index 5），图片之上、选中框之下 |
| 11 | ≤3 秒视频按帧切图集做动态壁纸 | `core/videoAtlas.ts` + `VideoAtlasDialog`：24/15/12/8 fps 可选、按画布比例居中裁切（看不见的画面不编码）、按体积预算降分辨率；生成 ImageArray + Sprite 放画布中心 |
| 12 | 文件预览「实际尺寸」多一层 | `AssetInspector` + CSS：实际尺寸改单层纯色底、隐藏悬浮尺寸标签 |
| 13 | 首次强制免责声明（5 秒后可确认）+ 根目录声明 | `DisclaimerGate`（localStorage 记版本）+ 仓库根目录 `DISCLAIMER.md` |
| 14 | 修「高级/更多组件页」的视频问题 | `AddResourceDialog` 新增「动效 · 视频动图（帧动画）」入口（与 #11 同一套抽帧流程） |
| 15 | 缩放点一次 ±5%、点确定才缩放 | `ResourceScaler`：±/滑杆/预设只改数字，点「确定缩放」才重采样素材 |

**版本**（按用户要求）：**versionName 保持 `2.1.1`、versionCode 升到 `212`**（同签名可直接覆盖升级旧 2.1.1/211 包）；
`package.json` / `package-lock.json` / `android-host/build.gradle.kts` / `app/core/about-manifest.json` /
`app/core/about.ts` 五处同步；源码 tag `v2.1.1`（**本轮按用户要求仍不推 GitHub**）。

**验证（代码级 / 构建级；真机仍未验证）**：
- `tsc -b --pretty false` **0 error**
- `vitest run --maxWorkers=1`：**57 文件 / 359 条全绿**（新增 `resourceReachability` 5 条、
  `customFonts` 8 条、`videoAtlas` 10 条、`projectRepair` 格式/预览归一化 3 条、
  `verify` 超画布拦截 1 条；`about` / `BuildBinDialog` / `vfcRoundtrip` 断言同步）
- `vite build` 成功（产物 `dist/`；>500 kB chunk 提示沿用既有配置）
- `python3 app-web/scripts/check-compliance.py` 通过（16 组件 / 12 传递依赖 / 3 份许可证 / **2.1.1 · 212**）
- **关键回归**：示例工程产物（176,884 B）用 `vfc verify` = **`images=7 ok=7 bad=0`** ——
  用户导出的带图像包此前**一份都过不了**（11 份逐份 `images bad`），这一轮才第一次全绿。
- `vfc rebuild` 与原件不一致（`vfc` 重打包会用它自己的量化器重编调色板）——这是**读侧 oracle 的
  重编码差异**，不影响设备侧结构校验；写侧验收仍以 `vfc verify` + `verifyWatchfaceBin` 为准。
- **未验证（如实记录）**：本会话仍未安装到真机 / 未用真表复测。`resource (14)/(15)` 的修复结论来自
  「对用户导出的 bin 逐块解码定位根因 + 产物自检硬拦截 + 单元测试」，不是「已装到手表确认不再重启」。

**正式构建（2.1.1 修订 / versionCode 212）**：
- 构建记录：[`apk构建/2.1.1-212/build-20261207-1710.log`](../apk构建/2.1.1-212/build-20261207-1710.log)（本地产物，不入库）
- 产物：`apk构建/2.1.1-212/horosmith-2.1.1-release.apk`，**1,962,921 字节 / SHA-256
  `4b8b86a3…219690`**；同一份已复制到 `/storage/emulated/0/DSHA/vela表盘编辑器正式版签名密钥/`
- 签名：`apksigner verify --min-sdk-version 21 --max-sdk-version 35` → **v1 / v2 / v3 三种方案齐全**
  （证书 SHA-256 与 2.1.0 / 2.1.1(211) 一致：`7D:51:4A:C7…C2:97:23`）
- 版本（按用户要求）：**versionName `2.1.1` + versionCode `212`**（可覆盖升级旧 211 包）；
  APK 内 `assets/app/third-party.json` 的 version / versionCode 已核对
- **按用户要求本轮不推 GitHub**；`local.properties` 与 keystore 只在 `/tmp` 构建沙箱，未进仓库 / 未进 APK
- **未安装到真机复测**：本会话 `adb-shell` 返回 `DEVICE_CHANNEL_UNAVAILABLE`，无 root/Shizuku/ADB 通道，
  所以只有代码级 + 构建级 + 签名级验证

### ✅ 2.1.1 修复（2026-12-08，versionCode 213；导入 JPG 后「读不出图片尺寸」）

来源：用户真机反馈 —— 从 `Download/` 导入手机截图（`…_7124742211588461051.jpg`，600×944 渐进式 JPEG）
之后，属性面板提示尺寸读不出来（「当前尺寸未知」），点缩放报「像素尺寸未知，无法缩放」。
本轮**只改素材导入/转码与导出前修复**，格式引擎、打包器、校验器与 `vendor/` 一行未改。

**根因（两层，缺一不可）**

1. `core/projectIO.ts` 的 `imageMetadata` 只对 `.png` 调 `createImageBitmap` 量尺寸（上游桌面编辑器的口径），
   JPG / WebP / GIF / BMP 一律返回空尺寸 → 组件按 0×0 落点、缩放规划失败 → 用户看到的那两句提示；
2. 即使量出尺寸，表盘格式**只认 PNG**：校验器报 `invalid-image-extension`「图片资源必须使用 PNG」，
   编译器 `decodePng` 只接受 PNG 签名；而导出前的「缺少图片」修复 `isUsableImagePath` 也要求 `.png`，
   于是 JPG 会被**悄悄换成 64×64 占位图** —— 用户选的图根本没进 bin。

**修法**

| 位置 | 改动 |
| --- | --- |
| `core/imageImport.ts`（新增） | 统一的位图处理：`decodeRasterSize`（只量尺寸）、`rasterToPng`（`createImageBitmap` + canvas 重编码，超过 **4096px** 等比缩小）、`convertRasterAssetToPng`、`pngPathFor` / `uniquePngPath` / `isPngBlob`（按文件头判断，不只看后缀） |
| `core/projectIO.ts` | `imageMetadata` 对所有位图量尺寸；量不出来也标记 `imageMetadataLoaded`，不再每次扫描重试坏图 |
| `core/assetImport.ts` | 新增 `prepareImportedAsset`：量尺寸 + **非 PNG 转 PNG**（字体/脚本等非图片原样）；`importFilesToProject` 先转码再定重名路径，结果带 `convertedPaths` / `downscaled` / `dimensionMissing` |
| `components/Sidebar.tsx` | 桌面导入路径同样走 `prepareImportedAsset` |
| `components/mobile/MobileAssetLibrary.tsx` | 提示改成「支持 PNG / JPG / WebP / GIF / BMP，非 PNG 自动转 PNG」；导入结果如实列出转码张数、超大图缩小、读不出尺寸的文件名（**不再静默 0×0**） |
| `core/projectRepair.ts` | 新增 `normalizeRasterAssetsToPng`：**旧工程**里被引用的 JPG/WebP 在导出前转 PNG 并改写 `src`，返回 `removedAssetPaths`；`fillMissingAssetReferences` 不再把「文件存在但非 PNG」判成缺图（转码失败时保留原引用，让校验器如实报错） |
| `components/dialogs/BuildBinDialog.tsx` | 转码后的 PNG 落盘 + 删掉作废的旧 `.jpg`（重开工程不会出现两份素材） |

**验证（本机实跑；构建/测试在 `/tmp/vfbuild` 的 ASCII 沙箱里，因为 `/sdcard` 上 npm 的 `.bin` 软链与 TS7 原生 `tsc` 的 exec 都会 EACCES）**

- `npm ci` → 118 包（与 `package-lock.json` 一致）
- `npx tsc -b --pretty false` → **0 error**
- 新增/改动单测：`imageImport.test.ts` **13 条**、`assetImport.test.ts` **11 条**、`projectRepair.test.ts` 补 **4 条**、`about.test.ts` 断言 versionCode 212 → 213
- `vitest run --maxWorkers=1` → **59 文件 / 387 条全绿**（此前 57 文件 / 359 条，新增 2 个测试文件 + 28 条）
  注：中途几次全量跑里 `components/mobile/mobileUi.test.ts` 有 2–4 条偶发失败；用一个**不 import 本次任何改动模块**的最小复现确认过 ——
  `QuickAddSheet` 在 `beforeEach(resetProject)` 之后立刻点 `.mv-type-card` 时视图不切换（隔 500ms 再点就正常），
  属于 HANDOFF §6 那类 React 19 并发提交时序问题，**不是本次改动引入的**
- `npm run build`（vite）成功；`./gradlew :android-host:assembleRelease :android-host:assembleDebug` → **BUILD SUCCESSFUL**
- `apksigner verify --min-sdk-version 21 --max-sdk-version 35` → **v1 / v2 / v3 三种方案齐全**（证书 SHA-256 与 2.1.0/211/212 一致 `7D:51:4A:C7…C2:97:23`）
- `aapt2 dump badging` → `com.horosmith.app` / versionCode **213** / versionName `2.1.1`；`dump permissions` → 只有两条存储权限，**无 INTERNET**
- APK 内 `assets/app/third-party.json` = `2.1.1` / `213` / `v2.1.1`；打包后的 JS 里能查到本次新增文案（「非 PNG 会自动转成 PNG」「已转成 PNG」）

**产物（2.1.1 修复 / versionCode 213）**
- `apk构建/2.1.1-213/horosmith-2.1.1-213-release.apk`，**1,964,428 字节 / SHA-256 `b82d9fea…d1d0b`**；
  debug `aae5f615…76edc`（2,717,463 字节）；构建记录 `apk构建/2.1.1-213/build-20261208-1605.log`；`sha256.txt` 同目录
- 同一份 release 已复制到 `/storage/emulated/0/DSHA/vela表盘编辑器正式版签名密钥/`

**未验证（如实记录）**
- **没有安装到真机**：本会话设备 shell 可用（`adb-shell` 身份 `uid=2000(shell)`，已装旧包 2.1.1/212），
  但 `pm install` 被 DSHA 设备策略拦截（`[POLICY_BLOCKED] pm 只允许查询`）；`/app/ui/*` 与 MCP 截屏返回
  `SCREEN_TARGET_UNAVAILABLE`，无法用无障碍驱动界面复测。
  所以「导入那张 600×944 JPG 后能读到尺寸、导出不再被拦」目前是**代码级 + 单测 + 构建产物级**结论，
  真机手感需用户装上 213 包后点一次确认。
- 已知边界：位图在导入时**整张解码**（`createImageBitmap`），单张超过 4096px 才会等比缩小；
  极端超大照片（数千万像素）在手机上仍有解码内存风险，未加流式降采样（下一轮候选）。

**版本**：versionName 仍 `2.1.1`，versionCode **212 → 213**（`android-host/build.gradle.kts` 与
`app/core/about-manifest.json` 两处同步；`package.json` / 源码 tag `v2.1.1` 不变）。
**本轮按用户要求已推送 GitHub（`main` + tag `v2.1.1`），并发布 Release `v2.1.1`**
（<https://github.com/lssxk/HoroSmith/releases/tag/v2.1.1>，附件 `horosmith-2.1.1-213-release.apk` 1,964,428 字节
/ SHA-256 `b82d9fea…d1d0b` + `sha256.txt`）；本地产物与签名材料另在 `apk构建/2.1.1-213/`。
`python3 app-web/scripts/check-compliance.py` → 通过（16 组件 / 12 传递依赖 / 3 份许可证 / **2.1.1 · 213**）。

### ▶ 下一步（V0.3）
- 素材缩放补全：最近邻/双线性开关、裁剪、量化、严格 100% 幂等
- 图集/字体页、样式独立子页、近似预览
- 真机安装验证（**仍未验证**：安装、WebView 桥、SAF 选择器、手表显示）
- **2.1.0 的动效与配色待真机复测**：抽屉进场、导航指示块滑动、选中框暖橙、按下反馈的手感，
  以及 `prefers-reduced-motion` 在 Android「移除动画」开启时的表现

### 之后（造盘优先）
`V0.2 造盘骨架` → `V0.3 深度自定义` → `V0.4 开旧盘（次要）` → `V0.5 patch（次要）` → `V0.6 打磨` → `V0.7 安装接口` → `V1.0 发布`
（每阶段验收在 `roadmap.md`，不达标不进下一阶段）

---

## 6. 常见坑（都踩过）

1. **面块不是 0x100 起**：`face_i = 0xA8 + 160*i`（88B 结构头 + 72B 名字块）。放错会丢 face1 的全部图像。
2. **空段 `offset` 不是 0**：是该段轮到时的游标值；patch 回填必须复现，否则逐字节对不上。
3. **图集 `body_len` 不含 `4*count` 长度表**：单图 `body_len = 8 + 流长`，图集 `body_len = Σ段长`。
4. **调色板嵌在 RLE 流内部**，不是外置；raw 最前 1024B BGRA（256 项 × 4）。
5. **type 号别记错**：7 = `DataItem*`，9 = `Widget`；元素 key 按 face 编号，图像/图集/控件 key 全局唯一，**不能靠 key 大小判归属 face**。
6. **alpha 必须保留**：O62 样本大量半透明（sample3 主图 0<a<128 有 67 760 像素）。
7. **WebView 别用 `file://`**：用 `WebViewAssetLoader`（IndexedDB / fetch 行为稳定）。
8. **SAF 必须 `takePersistableUriPermission`**：否则重启后目录失效。
9. **普通样式面必须带 464×464 预览块，AOD 面绝不许带**：旧 Kotlin 真机 bug（样式切换 → 手表重启）就是这里。
10. **不要把 C 级字段「顺手」写回**：Pointer/Arc 的 36B 写回坑在旧 Python 实现里踩过（见 `format/format-notes.md`）。
11. **上游 UI 是桌面交互**：右键/hover 在手机上没有，移植时按 `ui-design.md` 的手势表改。
12. **文本资源必须带 `Content` 子项**：否则校验 `missing-text-source` 会拦住导出。`addResource` / `addResourceToCanvas` 已自动补 `source=timeHour`（dev.5）。
13. **进度/指针/数字必须有 `ref`**：组件不会显示、导出也会被拦。`addComponentWithDefaults` 已自动生成并绑定默认素材（dev.5）。
14. **编译按钮不要静默禁用**：dev.4 之前「有错误 / 未保存」直接禁用，用户只看到「无法导出」。现在打开编译面板会先自动保存、再重新校验并逐条列出错误。
15. **`allowContentAccess=false` 会让 `<input type=file>` 选完拿不到字节**：系统选择器回传 `content://`。用户 2026-12-05 反馈「无法选择手机文件导入」，壳原先关掉了 content 访问，这是最可能的原因（已改 `true`，并新增桥方法 `fs.pickFiles` 绕开 WebView 文件框；**仍需真机复测**）。

16. **不要用 `Suspense fallback={null}` 包住用户主动触发的对话框**：chunk 加载慢或失败时就是「点了没反应」，且没有任何可诊断信息。编译面板已在 dev.6 改为同步 import（`app-web/app/App.tsx`）。
17. **导出/编译不要以「保存成功」为前置条件**：保存依赖预览图生成（canvas + 字体）、IndexedDB、SAF 写盘，任一步挂起都会让编译永远不开始。dev.6 起编译在内存里补预览块，不再用 `savedRevision === contentRevision` 卡流程。
18. **「等于默认值」的属性和「没写」是一回事**：新建资源时不要把 `defaults` 原样落到 XML 里。设备能力表（`device-definition/devices/*.json`）是 allow-list，多写一个设备不认识的键就会被判「设备不支持」，哪怕值是 `false`。dev.7 起 `pruneNoopAttributes` + 校验层双重兜底。
19. **数字图集必须整张同尺寸**：`encodeImageArrayResource` 拿第一张定宽高，尺寸不一致直接抛错。字符图不能按各自文字宽度切，要共用单元格（`digitAtlasCell`）；历史工程由 `repairProject` 补透明边修好。
20. **WebView 里的单页应用不能靠 `canGoBack()` 做返回**：页面只有一次 `loadUrl`，`canGoBack()` 永远是 false，返回手势会直接退出。dev.8 起返回先问 Web 层（`window.__horosmithHandleBack()`），宿主只在没人处理时弹退出确认。
21. **「素材在、画布空」= manifest.xml 没落盘**：素材导入是即时写文件，工程结构却只在手动保存时写。dev.8 起有 1.2 秒防抖的自动保存；新增保存路径时别忘了同时写 `resources/manifest.xml` 和 `description.xml`，并 `flushVirtualFs()`。
22. **写公共下载目录的权限边界**：Android 10+ 优先用 MediaStore（`Download` 集合，**不需要权限**）；只有 8–9 需要 `WRITE_EXTERNAL_STORAGE`（清单 `maxSdkVersion=28`）。部分 ROM 会拒绝无权限的 MediaStore 写入，dev.9 起额外声明 `MANAGE_EXTERNAL_STORAGE`，但**只在用户主动点「授予存储权限」时**跳系统设置页；拿不到就退到应用专属目录，绝不因为权限挡住导出。
23. **桥里不要一次传大二进制**：WebMessagePort 传单行 JSON，几 MB 的 base64 会发不出去/解析失败，JS 只看到超时。超过百 KB 的东西一律走 `fs.transferBegin/Chunk/Finish` 分片（128 KB/片）。
24. **「缩放/换图」改的是素材字节，不是 manifest**：图片尺寸就是像素尺寸，manifest 里没有尺寸字段。任何改写 `project.assets` 字节的操作都必须同时写回 `resources/`，否则素材页下一次扫描（focus / 回到前台）就会用磁盘旧图覆盖内存，看起来像「设置被重置」。`core/fs/assetSync.ts` 提供 `persistProjectAssets` 与 pending 合并。

25. **写公共下载目录「成功」不等于用户拿得到**：Android 11+ 上 `/sdcard/Android/data/<包名>/…` 对文件管理器不可见。只能落到应用专属目录时，UI 必须自动改走系统保存对话框（`ACTION_CREATE_DOCUMENT`，不需要任何存储权限），否则用户看到「已保存」却永远找不到文件 —— 这正是 dev.9「导不出来」的现场。
26. **SAF 的 `openOutputStream` 不要只试 `"wt"`**：部分厂商 DocumentsProvider 只实现 `"w"`/`"wa"`，对 `"wt"` 抛 `FileNotFoundException`/`IllegalArgumentException`，表现为「选完保存位置却没文件」。统一走 `wt → rwt → w` 兼容链，并在写完后核对字节数。
27. **桥端口要跟着页面生命周期走**：`postWebMessage` 只在第一次 `onPageFinished` 投递一次时，WebView 重载后页面永远收不到端口，所有文件操作都超时。现在每次 `onPageFinished` 都新建通道，页面侧采用最新端口。
28. **WebMessagePort 不是「一定送到」**：部分机型/定制内核上 `postWebMessage` 的端口页面收不到（真机表现就是「原生桥未连接」，导入导出全哑）。dev.11 起必须同时保留 `addJavascriptInterface` 兜底通道（`window.VelaNative.call` + `window.__horosmithBridgeReceive`），并且回包要投两条通道、页面按 `id` 去重；改桥协议时别只改一条。
29. **抽屉「点空白关闭」不能用 `pointerdown`**：按下就卸载面板，随后的 click 会打到刚露出来的元素（画布/底部「+」），表现为「点空白没关掉，反而点到后面的控件」。统一 `onClick` 关闭 + 面板内部 `stopPropagation`。
30. **数字图集帧序是硬约定**：帧 0..9 = 数字，帧 10 = 负号，帧 11 = 小数点（A 级实测）。生成器、帧序面板、渲染器必须共用 `atlasChars()` 这一份顺序，否则小数点/负号会互换；导入的图集要用 `guessSlotFromName` 按文件名认槽位，认不出的不要瞎猜，交给用户。
31. **RLE 的计数单位是「像素」，不是字节**：只有 `indexed8`（像素=1 字节）时两者才等价。dev.11 按字节编码，`RGBA32`/`RGB565A8` 解压长度放大 4×/3×，真机表现是**装包即重启 + 表盘全黑**。改图像编码必须按 `pixelType` 传单位，并用真实样本回环验证。
32. **预览指针写 0 不等于「没有缩略图」**：手表会沿用该位置上一次安装的表盘缩略图（用户看到的是上一个/上上个表的预览）。真实样本每个 normal 面都带一块 326×326 `indexed8` 预览；生成失败必须兜底（纯色 `previewFallback.ts`），不能留 0。
33. **改打包器不能只跑自己的单测**：本仓库的单测与逆向文档曾经互相印证同一个错误。验收必须是「9 份真实包逐块解码 + 我们产物逐块解码，长度/包装头/帧长表逐项相等」（`compiler/verify.ts` 就是这条规则的代码化）。
34. **打包器权威口径**：A = 上游 GPL 代码 + 真实样本回环；B = `vfc/` 逆向结论。写侧只能按 A 来改，逆向结论只用于读侧/排查。
35. **字体图集绝不做逐帧紧裁**：同一图集只有一组 w/h，紧裁会让基线随字形漂移（数字上下跳）。帧尺寸/基线按行盒公式算一次，字形在帧内按 advance 居中；帧宽按最宽字符算，否则宽字会被裁边。

---

## 7. 术语

| 代号 | 含义 |
| --- | --- |
| VWFE | VelaWatchFaceEditor，上游 GPL-3.0 表盘编辑器（本项目的基座） |
| vela | 小米可穿戴系统标识（包内 `description.xml` 的 `watchOS=vela`） |
| O62 | 小米手表 4 / S4 / S4 eSIM，`deviceType=O62`，464×464（首发机型） |
| patch | 以原 bin 为底稿、只重编被改记录的导出路径 |
| full | 从零造盘的导出路径（上游 compiler） |
| 底稿 | 打开已有包时保留的原 bin（只读），patch 的依据 |
| A/B/C 级 | 字段可信度：A = 逐字节验证；B = 多点一致未逐字节；C = 未验证，只读 |
| golden | 4 个 O62 样本 + 写死的 SHA-256（回环验收硬门槛） |

---

## 8. 判定「我该不该改」的五个问题

1. 这个改动服务**造盘/自定义**还是**改旧盘**？后者可以等。
2. 这个改动会不会破坏 golden 逐字节回环？（会 → 停）
3. 这个字段是 A/B/C 哪级？C 级 → 只能透传。
4. 这是产品逻辑吗？是 → 必须写在 `app-web/`，不许写进壳。
5. 改了上游代码吗？改了 → 文件头写「修改自 VelaWatchFaceEditor + 日期 + 内容」。
