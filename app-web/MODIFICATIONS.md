# app-web 修改记录（相对上游 VelaWatchFaceEditor）

本目录 fork 自 [`vendor/VelaWatchFaceEditor/src/`](../vendor/VelaWatchFaceEditor/src/)（GPL-3.0-or-later，作者 YULIANGMAX）。
上游原始版权与 LICENSE 见 [`LICENSE`](LICENSE)；本文件逐文件记录改动内容与日期，格式遵循 HANDOFF 红线 1。

上游版本：v0.3.0（快照 2026-12-02）

| 文件 | 改动 | 日期 |
| --- | --- | --- |
| `package.json` | 改名 `horosmith-app-web`、版本 2.0.0-dev.1（2026-12-05 升 2.0.0-dev.2，之后逐版递增到 2.0.0-dev.11）；删除 Tauri 脚本与 `@tauri-apps/cli` 依赖；保留 GPL-3.0-or-later | 2026-12-04 |
| `vite.config.ts` | `base: "./"`（Android WebView 从 assets/app 装载必须相对路径）；测试 include 增加 `tests/**`；setupFiles 指向 `app/testSetup.ts` | 2026-12-04 |
| `index.html` | 未改（上游标题保留） | — |
| `app/main.tsx` | 未改（保留字体与样式导入） | — |
| `app/App.tsx` | 去掉 Tauri/目录选择/最近项目列表；接入虚拟 FS（IndexedDB）、宿主桥、移动端首页、新建空白 O62 工程、SAF 导入/导出、移动端三页签；保存工程后落盘并记住项目名 | 2026-12-04 |
| `app/core/compiler/index.ts` | 图像 RLE 之外的三处口径修正：①数据区顺序改为「元素→预览→按 type/key」；②预览块单一化：所有普通样式面共用主预览块、AOD 面为 0；③去掉 4 字节对齐填充；④按描述符实例逐份写载荷（vfc 重打包不做跨面去重）；⑤表盘名固定写静态 UTF-8（多语言 union 无法幂等） | 2026-12-04 |
| `app/core/compiler/image.ts` | RLE 由「按像素」改为真实的**字节级 RLEv20**（3 连续才重复、单段 ≤127），与 `docs/format` / jump `vfc/rle.py` 一致 | 2026-12-04 |
| `app/core/compiler/compiler.test.ts` | 多语言名称用例改为断言静态 UTF-8 名字（政策变更，理由同上） | 2026-12-04 |
| `app/device-definition/registry.ts` | 引入 `applyDeviceOverrides` 覆盖表（引擎不写机型分支） | 2026-12-04 |
| `app/device-definition/registry.test.ts` | O62 期望值 466→464（A 级样本） | 2026-12-04 |
| `app/device-definition/overrides.ts` | **新增**：O62 464×464 覆盖表 | 2026-12-04 |
| `app/core/nativeFileSystem.ts` | 未删（Tauri 实现保留但不再被引用；无 `@tauri-apps/api` 依赖） | — |
| `app/components/dialogs/BuildBinDialog.tsx` | 成功态加预览块/主题统计；新增「导出到手机 (resource.bin)」 | 2026-12-04 |
| `app/styles.css` | 末尾追加移动端适配（三页签、首页、触控尺寸），上游样式未改 | 2026-12-04 |
| `app/testSetup.ts` | **新增**：vitest 的 `URL.createObjectURL` 补丁 | 2026-12-04 |
| `app/core/fs/virtualFs.ts` | **新增**：内存 + IndexedDB 虚拟文件系统（FileSystemDirectoryHandle 最小同构实现） | 2026-12-04 |
| `app/core/fs/hostBridge.ts` | **新增**：WebMessagePort 客户端 + 浏览器回退 | 2026-12-04 |
| `app/core/fs/virtualFs.test.ts` | **新增**：虚拟 FS / 工程往返测试 | 2026-12-04 |
| `app/core/vfcRoundtrip.test.ts` | **新增**：造盘结构、预览块规则、单点 diff、RLE 单测 | 2026-12-04 |
| `app/components/mobile/StartScreen.tsx` | **新增**：移动端首页 | 2026-12-04 |
| `scripts/make-demo-assets.py` | **新增**：内置示例工程的素材生成脚本（素材自生成，无第三方） | 2026-12-04 |
| `public/demo/**` | **新增**：内置示例工程（manifest.xml + 自造 PNG + index.json） | 2026-12-04 |
| `README.md` | 改为 HoroSmith 构建说明 | 2026-12-04 |
| `app/App.tsx` | **手机端 UI 重构**（2026-12-05）：紧凑顶栏 + 底部导航 + 属性底部抽屉 + 悬浮添加 + 样式 chips；桌面三栏布局不变 | 2026-12-05 |
| `app/hooks/useIsMobile.ts` | **新增**：900px 断点（与 CSS 媒体查询一致） | 2026-12-05 |
| `app/core/layoutPlacement.ts` | **新增**：按 align 锚点把元素放到画布中心（修复 x/y 直接填中心导致偏右下）；`scaledSize` 等比夹紧 | 2026-12-05 |
| `app/core/layoutPlacement.test.ts` | **新增**：锚点/居中/缩放尺寸 8 条 | 2026-12-05 |
| `app/core/resourceScale.ts` | **新增**：组件缩放规划（图片重采样 / 文字字号）、共享素材统计、锚点修正 | 2026-12-05 |
| `app/core/resourceScale.test.ts` | **新增**：缩放规划 6 条 | 2026-12-05 |
| `app/core/assetImport.ts` | **新增**：手机导入 → 量尺寸 → 重名自动改名 → 写盘 | 2026-12-05 |
| `app/components/ResourceScaler.tsx` | **新增**：宽高输入 + 百分比滑杆 + 预设；缩放后自动压缩素材分辨率 | 2026-12-05 |
| `app/components/mobile/QuickAddSheet.tsx` | **新增**：手机「添加组件」面板（图片当场选图、其余直接落画布） | 2026-12-05 |
| `app/components/mobile/MobileTopBar.tsx` | **新增**：手机顶栏（项目/撤销重做/保存/编译/更多） | 2026-12-05 |
| `app/components/mobile/MobileDock.tsx` | **新增**：底部导航（素材/画布/图层/属性）+ 悬浮添加按钮 | 2026-12-05 |
| `app/components/mobile/MobileMoreSheet.tsx` | **新增**：手机「更多」面板（低频入口不丢） | 2026-12-05 |
| `app/components/mobile/MobileAssetLibrary.tsx` | **新增**：手机素材页（大按钮导入 + 九宫格点选上画布） | 2026-12-05 |
| `app/components/Sidebar.tsx` | 增加 `isMobile/tabRequest/onUseAsset`；手机默认「素材」页；导入时补量像素尺寸 | 2026-12-05 |
| `app/components/CanvasStage.tsx` | 双指捏合缩放、首屏自动适配、样式 chips、选中元素四角缩放手柄（重采样素材）、图片组件「换图/选图片」快捷按钮、空画布引导 | 2026-12-05 |
| `app/components/Inspector.tsx` | 布局/资源面板加「尺寸与缩放」；手机端高级卡片默认收起、字段说明可展开 | 2026-12-05 |
| `app/components/AddResourceDialog.tsx` | 增加 `onPick`，手机端选中类型后直接建资源并落画布 | 2026-12-05 |
| `app/store/editorStore.ts` | `addLayout` 按实测尺寸居中；新增 `addResourceToCanvas` / `applyScaledResource` | 2026-12-05 |
| `app/store/placement.test.ts` | **新增**：落点/一步添加/缩放提交可撤销 4 条 | 2026-12-05 |
| `app/core/projectIO.ts` | 导出 `loadAssetMetadata`（导入后立刻量像素尺寸） | 2026-12-05 |
| `app/core/fs/hostBridge.ts` | **新增** `pickFilesFromDevice`（Android 原生选择器 + 浏览器回退） | 2026-12-05 |
| `app/styles.css` | 追加手机端全套样式（顶栏/导航/抽屉/卡片/手柄），桌面规则未改 | 2026-12-05 |
| `app/components/dialogs/**` | 未改（手机端改用底部抽屉与既有对话框，桌面行为不变） | — |
| `app/components/mobile/DevicePickerSheet.tsx` | **新增**：机型选择（16 款，O62 标已校准，记住上次机型） | 2026-12-05 |
| `app/components/ImageSourcePicker.tsx` | **新增**：图片组件的选图卡片（手机导入 / 素材库九宫格 / 清除） | 2026-12-05 |
| `app/App.tsx` | 启动不自动进上次工程；新建先选机型；打开工程自动识别机型 | 2026-12-05 |
| `app/components/mobile/StartScreen.tsx` | 去掉 O62 字样，改为机型数量提示 | 2026-12-05 |
| `app/components/Inspector.tsx` | Image 的 src 改由 `ImageSourcePicker` 承接（不再渲染资产路径下拉） | 2026-12-05 |
| `app/styles.css` | 手机外壳改浅色主题（原深色+深色文字导致顶栏不可读）；新增选图/空画布样式 | 2026-12-05 |

| `app/components/TextStylePanel.tsx` | **新增**（dev.5）：文字样式面板（字体/字号/字重/颜色/间距/对齐/圆弧/旋转 + 实时预览） | 2026-12-05 |
| `app/components/ComponentAssetsCard.tsx` | **新增**（dev.5）：组件所需素材/图集卡片（自动生成、手机导入、素材库、已有资源绑定） | 2026-12-05 |
| `app/components/AppErrorBoundary.tsx` | **新增**（dev.6）：渲染异常兜底页（错误原文 + 复制 + 重新加载），替代整页白屏 | 2026-12-05 |
| `app/core/globalErrors.ts` | **新增**（dev.6）：`error` / `unhandledrejection` 统一转成可见 Toast | 2026-12-05 |
| `app/components/dialogs/BuildBinDialog.tsx` | **重写**（dev.6）：分步进度（校验/预览/编译/写入）+ 秒表；不再要求先保存成功；错误原文与复制；Worker 兜底提示 | 2026-12-05 |
| `app/core/compiler/workerClient.ts` | **修改**（dev.6）：新增 `WorkerUnavailableError`、`compileWatchfaceSmart`（Worker 不可用时退回主线程编译） | 2026-12-05 |
| `app/components/mobile/MobileDock.tsx` | **修改**（dev.6）：底部常驻「导出」按钮，新增 `onExport` 属性 | 2026-12-05 |
| `app/components/BackgroundRemovalDialog.tsx` | **新增**（dev.5）：抠背景对话框（取色、容差、边缘连通/全局、对比、生成透明 PNG） | 2026-12-05 |
| `app/core/backgroundRemoval.ts` | **新增**（dev.5）：抠图纯像素算法（边缘 BFS + 颜色距离 alpha 渐变）与颜色工具 | 2026-12-05 |
| `app/core/componentScaffold.ts` | **新增**（dev.5）：默认进度/指针 PNG、数字图集 PNG、几何与命名工具 | 2026-12-05 |
| `app/core/componentSetup.ts` | **新增**（dev.5）：添加组件时自动准备并绑定默认素材（进度/指针/数字图集/区间与动画兜底帧） | 2026-12-05 |
| `app/components/Inspector.tsx` | 文字样式字段改由 `TextStylePanel`；`ref/bg/indicatorImage` 改由 `ComponentAssetsCard`；其余字段仍走「基础属性」 | 2026-12-05 |
| `app/components/renderers/ProgressRenderer.tsx` | 缺图时改画虚线几何预览（不再只显示「进度图片未设置」）；素材尺寸改用可选链 | 2026-12-05 |
| `app/components/dialogs/BuildBinDialog.tsx` | 打开即自动保存 + 重新校验；错误逐条列出；写盘失败保留结果并可「导出到手机」；增加重试 | 2026-12-05 |
| `app/store/editorStore.ts` | 新增 `addResourceWithChildren`；`addResource`/`addResourceToCanvas` 给 `DataItemText` 自动补 `Content` 子项 | 2026-12-05 |
| `app/components/mobile/QuickAddSheet.tsx` | 进度环/进度条/数字时间改走 `addComponentWithDefaults`，自动配素材 | 2026-12-05 |
| `app/components/ImageSourcePicker.tsx` | 增加「抠背景变透明」入口 | 2026-12-05 |
| `app/components/AssetInspector.tsx` | 图片资产增加「背景透明化」卡片 | 2026-12-05 |
| `app/core/projectRepair.ts` | **新增**（dev.7）：导出前自动修复旧版创建逻辑留下的结构问题（无意义默认属性 / 指向非可视资源的 Layout / 空 Translation / 空 Slot / 尺寸不齐的 ImageArray），返回逐条中文改动说明 | 2026-12-06 |
| `app/core/validation.ts` | **修改**（dev.7）：`validateFields` 增加 `defaults` 参数，值等于格式默认值的属性不再参与设备能力检查（修 O62 上 `supportRecolor="false"` 报「设备不支持」） | 2026-12-06 |
| `app/core/componentScaffold.ts` | **修改**（dev.7）：新增 `digitAtlasCell`，数字图集所有字符共用单元格（修 `ImageArray 中所有 PNG 必须尺寸相同`） | 2026-12-06 |
| `app/store/editorStore.ts` | **修改**（dev.7）：`pruneNoopAttributes` / `seedRequiredChildren`；新建资源不再写设备不支持的默认属性，Translation 补 `zh_CN` 条目、Slot 连带建 Widget；`addResourceToCanvas` 只给 `VISUAL_RESOURCE_TYPES` 建 Layout | 2026-12-06 |
| `app/editor/manifestEditorSchema.ts` | **修改**（dev.7）：导出 `VISUAL_RESOURCE_TYPES`（能进画布的资源类型） | 2026-12-06 |
| `app/components/dialogs/BuildBinDialog.tsx` | **修改**（dev.7）：编译前先跑 `repairProject`，校验步骤显示「自动修复 N 处」，成功面板列出每一条改动 | 2026-12-06 |
| `app/styles.css` | **修改**（dev.7）：新增 `.build-repair`（自动修复明细卡片）与 `.diagnostics-repair`（抽屉修复区） | 2026-12-06 |
| `app/components/drawers/DiagnosticsDrawer.tsx` | **修改**（dev.7）：有错误时显示「一键自动修复」按钮，复用 `repairProject` 并立即重算诊断 | 2026-12-06 |
| `app/core/fs/hostBridge.ts` | **修改**（dev.8）：新增 `exportBytesToDownloads`（直写「下载/制作表盘导出/」，浏览器模式退化为普通下载） | 2026-12-06 |
| `app/components/dialogs/BuildBinDialog.tsx` | **修改**（dev.8）：编译成功自动导出到下载目录并显示路径；「导出到下载目录」为主按钮，「另存为…」保留系统保存框 | 2026-12-06 |
| `app/App.tsx` | **修改**（dev.8）：1.2 秒防抖自动保存 + 后台/退出补存；`window.__horosmithHandleBack`（逐级返回）与 `__horosmithBeforeExit`（退出前保存） | 2026-12-06 |
| `app/components/Sidebar.tsx` | **修改**（dev.8）：资源行新增删除按钮；资产树把同一 ImageArray 的素材折叠成可展开的「图集 · 名字」节点（`groupAtlasFiles`）；导出 `createAssetTree` / `groupAtlasFiles` 供测试 | 2026-12-06 |
| `app/components/ImageSourcePicker.tsx` | **修改**（dev.8）：素材库九宫格可滚动、按图集分组折叠、支持逐张删除 | 2026-12-06 |
| `app/styles.css` | **修改**（dev.8）：素材页滚动/底部让位、触屏常驻操作按钮、图集节点样式、素材库滚动与删除按钮、导出结果提示 | 2026-12-06 |
| `android-host/.../SafFs.kt` | **修改**（dev.8）：新增 `exportToDownloads`（MediaStore / 公共下载目录两条路径） | 2026-12-06 |
| `android-host/.../Bridge.kt` | **修改**（dev.8）：新增桥方法 `fs.exportToDownloads` | 2026-12-06 |
| `android-host/.../MainActivity.kt` | **修改**（dev.8）：返回手势交给 Web 层 + 退出二次确认；`onStop` 触发保存；Android 8–9 存储权限申请 | 2026-12-06 |
| `android-host/src/main/AndroidManifest.xml` | **修改**（dev.8）：新增 `WRITE_EXTERNAL_STORAGE`（`maxSdkVersion=28`，仅 Android 8–9 需要） | 2026-12-06 |
| `app/components/AddResourceDialog.tsx` | 增加自动素材提示；`onPick` 支持异步默认素材 | 2026-12-05 |
| `app/App.tsx` | 编译按钮不再静默禁用；BuildBinDialog 接入 `onSave`；添加组件接入默认素材 | 2026-12-05 |
| `app/styles.css` | 追加文字样式/所需素材/抠图对话框样式 | 2026-12-05 |
| `app/core/backgroundRemoval.test.ts`、`app/core/componentScaffold.test.ts`、`app/core/exportReadiness.test.ts`、`app/components/dev5Panels.test.ts` | **新增**（dev.5）：抠图/几何/导出就绪/面板冒烟 19 条 | 2026-12-05 |

| `app/core/projectRepair.ts` | **修改**（dev.9）：新增 `fillRequiredDefaults`（补必填且带默认值的属性）与 `fillMissingAssetReferences`（Image 补 src / 空 ImageArray 补一张 / File 补 filename，补不了就删空壳并清它的 Layout）；导出占位图 `_generated/placeholder.png` | 2026-12-08 |
| `app/core/componentSetup.ts` | **修改**（dev.9）：新增 `resourceNeedsAsset` / `addResourceWithAsset`——「添加资源」里的 Image / ImageArray / File 不再建空壳 | 2026-12-07 |
| `app/components/AddResourceDialog.tsx` | **修改**（dev.9）：没有上层流程时不创建需要必填素材的空壳资源 | 2026-12-07 |
| `app/core/fs/assetSync.ts` | **新增**（dev.9）：素材字节写回工程目录 + 「写入中」pending 标记，防止素材页扫描用旧图覆盖缩放结果 | 2026-12-07 |
| `app/core/resourceScale.ts` | **修改**（dev.9）：`applyResourceScale` 缩放后立刻 `persistProjectAssets` 落盘 | 2026-12-07 |
| `app/components/Sidebar.tsx` | **修改**（dev.9）：目录扫描结果与 pending 素材合并，正在写入的以内存为准 | 2026-12-07 |
| `app/core/projectIO.ts` | **修改**（dev.9）：`saveProjectPreviewAssets` 同时写 `_preview/` 与 `_generated/`（导出前修复补的占位图必须落盘） | 2026-12-07 |
| `app/core/fs/hostBridge.ts` | **修改**（dev.9）：分片传输 `transferBytes`（begin/chunk/finish/abort）；`exportBytesToDownloads` 返回 `{path, kind, note}`；新增 `getStorageState` / `requestStorageAccess` | 2026-12-07 |
| `app/components/dialogs/BuildBinDialog.tsx` | **修改**（dev.9）：存储授权状态行 + 「授予存储权限」按钮（回到前台自动刷新）；导出结果按 `kind` 显示真实路径与原因 | 2026-12-07 |
| `app/App.tsx` | **修改**（dev.9）：`onPick` 接入 `addResourceWithAsset`（需要素材的资源不再建空壳）；登记 `setActiveProjectDirectory` | 2026-12-07 |
| `app/styles.css` | **修改**（dev.9）：`.build-storage`（存储授权行）、`.build-exported-note` | 2026-12-07 |
| `android-host/.../SafFs.kt` | **修改**（dev.9）：`exportBytes` 三级回退（MediaStore → 有权限的公共目录 → 应用专属目录）；`canWritePublicStorage` | 2026-12-07 |
| `android-host/.../Bridge.kt` | **修改**（dev.9）：新增 `fs.transferBegin/Chunk/Finish/Abort`、`fs.storageStatus`、`fs.requestStorage` | 2026-12-07 |
| `android-host/.../MainActivity.kt` | **修改**（dev.9）：`hasPublicStorageAccess` / `requestPublicStorageAccess`（11+ 跳「所有文件访问」，8–9 运行时授权） | 2026-12-07 |
| `android-host/src/main/AndroidManifest.xml` | **修改**（dev.9）：声明 `MANAGE_EXTERNAL_STORAGE`（仅用户主动授权时使用，不自动申请） | 2026-12-07 |
| `app/core/fs/assetSync.test.ts` | **新增**（dev.9）：素材写回 / pending 合并 5 条 | 2026-12-07 |

| `app/core/fs/hostBridge.ts` | **修改**（dev.10）：分片 64 KB + 整轮重试；每次页面加载采用最新 MessagePort；新增 `isAndroidWebView()`；`exportBytesToDownloads` / `saveFileToDevice` 支持进度回调；`StorageState` 增加 `mediaStore` / `publicDir` | 2026-12-08 |
| `app/components/dialogs/BuildBinDialog.tsx` | **修改**（dev.10）：导出写入校验与进度条；`kind=app`（只能落应用专属目录）时**自动改走系统保存对话框**；导出前等待原生桥；「另存为…」→「选择位置保存…」 | 2026-12-08 |
| `app/components/dialogs/AboutDialog.tsx` | **新增**（dev.10）：关于页（开源协议 / 使用的开源仓库 / 仓库地址占位符 / 开发者 lssxk / 隐私免责；右下角捐赠按钮） | 2026-12-08 |
| `app/components/dialogs/DonationDialog.tsx` | **新增**（dev.10）：捐赠页，标题固定「开源软件，自愿捐赠。」+ 占位捐赠码图片 | 2026-12-08 |
| `app/core/about.ts` | **新增**（dev.10）：关于页数据（许可证、开源仓库清单、占位仓库地址、开发者） | 2026-12-08 |
| `app/App.tsx` | **修改**（dev.10）：三点菜单新增「关于」；`aboutOpen` / `donationOpen`；返回键先关捐赠页/关于页 | 2026-12-08 |
| `app/styles.css` | **修改**（dev.10）：素材-资源页整页上下滑动（移动端）；导出进度/应用目录警告样式；关于页与捐赠页样式 | 2026-12-08 |
| `public/donation-qr-placeholder.svg` | **新增**（dev.10）：占位捐赠码图片（自绘，无第三方素材） | 2026-12-08 |
| `app/core/fs/hostBridge.test.ts` | **新增**（dev.10）：用 MessageChannel 模拟宿主，锁 64 KB 分片 / 字节总数 / 失败重试 / kind=app | 2026-12-08 |
| `app/components/about.test.ts` | **新增**（dev.10）：关于页内容与捐赠页标题/占位图 | 2026-12-08 |
| `app/components/dialogs/BuildBinDialog.test.ts` | **修改**（dev.10）：补「kind=app 自动转系统保存对话框」1 条 | 2026-12-08 |
| `android-host/.../SafFs.kt` | **修改**（dev.10）：`openOutputStream` 兼容链 wt→rwt→w；`copyToUri` 流式写入；MediaStore / 公共目录写完核对字节数；失败清理 pending 条目；新增 `publicDownloadsPath` / `appExportPath` / `sizeOf` | 2026-12-08 |
| `android-host/.../Bridge.kt` | **修改**（dev.10）：分片顺序校验与累计字节数；`document` 模式改为缓存文件流式拷贝 + 写入后核对大小；`transferAbort` 回到 IO 线程；`storageStatus` 增加 `mediaStore` / `publicDir` | 2026-12-08 |
| `android-host/.../MainActivity.kt` | **修改**（dev.10）：每次 `onPageFinished` 重新投递 MessagePort（页面重载不再失联）；`ACTION_CREATE_DOCUMENT` 结果取持久化权限 | 2026-12-08 |

| `app/core/fs/hostBridge.ts` | **修改**（dev.11）：**双通道**——端口之外新增 `window.VelaNative.call` 兜底与 `window.__horosmithBridgeReceive` 回包；`hostBridgeChannel()` 暴露当前通道；`saveFileToDevice` / `exportBytesToDownloads` 在无桥时用 `data:` / Blob 下载兜底（不再直接抛「原生桥未连接」） | 2026-12-09 |
| `app/components/dialogs/BuildBinDialog.tsx` | **修改**（dev.11）：面板显示「宿主通道」；无桥时不再直接判失败，交给兜底路径并如实回报结果 | 2026-12-09 |
| `app/components/mobile/QuickAddSheet.tsx` / `MobileMoreSheet.tsx` / `DevicePickerSheet.tsx` | **修改**（dev.11）：遮罩关闭从 `onPointerDown` 改成 `onClick` + 面板 `stopPropagation`，点空白收起且不再穿透到后面的控件 | 2026-12-09 |
| `app/core/digitAtlas.ts` | **新增**（dev.11）：数字图集帧序模型（10/11/12 帧槽位、文件名识别、自动匹配、缺帧/冲突报告、拼接预览样例） | 2026-12-09 |
| `app/components/DigitAtlasMapping.tsx` | **新增**（dev.11）：帧序面板（逐槽换图 / 按文件名匹配 / 帧数切换 / 尺寸不一致与缺帧拦截 / 拼接预览 / 一次提交 `setChildSources`） | 2026-12-09 |
| `app/core/fontAtlas.ts` | **新增**（dev.11）：TTF/OTF → 数字图集（`FontFace` + Canvas 栅格化；帧尺寸/基线按行盒公式；颜色/字号/帧数可调） | 2026-12-09 |
| `app/components/dialogs/FontAtlasDialog.tsx` | **新增**（dev.11）：字体图集对话框（选字体 / 颜色 / 字号 / 帧数 / 预览 / 生成并绑定） | 2026-12-09 |
| `app/components/ComponentAssetsCard.tsx` | **修改**（dev.11）：数字图集挂上帧序面板 + 「用 TTF 字体生成」入口；导入图集后提示可调整帧序 | 2026-12-09 |
| `app/core/componentScaffold.ts` | **修改**（dev.11）：默认数字图集帧序改为「0-9、负号、小数点」（帧序统一来自 `atlasChars()`）；新增 `uniqueAssetFolder`，整套素材改用新目录而不是给文件名加 `_2`（后缀会让帧序匹配读错数字） | 2026-12-09 |
| `app/store/editorStore.ts` | **修改**（dev.11）：新增 `setChildSources`（一次提交图集帧序，避免 12 条历史） | 2026-12-09 |
| `app/styles.css` | **修改**（dev.11）：帧序面板、字体图集对话框、宿主通道提示样式 | 2026-12-09 |
| `app/core/digitAtlas.test.ts` / `app/core/fontAtlas.test.ts` / `app/components/digitAtlasMapping.test.ts` | **新增**（dev.11）：帧序映射 5 条 / 行盒几何 6 条 / 面板行为 2 条 | 2026-12-09 |
| `app/components/mobile/mobileUi.test.ts` | **修改**（dev.11）：补「点空白收起且不穿透」1 条 | 2026-12-09 |
| `android-host/.../Bridge.kt` | **修改**（dev.11）：改造成「一个实例 + 两条通道」（`rebindPort` / `dispatchFromInterface` / `send` 双投）；页面重载不再重建 Bridge（进行中的传输不再作废） | 2026-12-09 |
| `android-host/.../MainActivity.kt` | **修改**（dev.11）：`addJavascriptInterface(VelaNativeChannel, "VelaNative")`（`call` + `ping`）；`onPageFinished` 只 `rebindPort`；`DownloadListener` 解析 `data:` 写进下载目录；回包 `evaluateJavascript` | 2026-12-09 |
| `android-host/.../SafFs.kt` | **修改**（dev.11）：MediaStore 写入也走 `openForWrite` 兼容链（`"wt"` 被拒不再整条导出失败） | 2026-12-09 |
| `app/core/compiler/image.ts` | **恢复上游原样**（dev.12）：撤销 2026-12-04 引入的「字节级 RLEv20」，回到上游的**像素级 RLE**（`encodePixelRuns` / `encodeUnitRuns`，重复计数单位 = `pixelType`）。dev.11 的字节级编码让 `RGBA32`/`RGB565A8` 解压长度放大 4×/3×，真机装包即重启、表盘全黑 | 2026-12-09 |
| `app/core/compiler/index.ts` | **恢复上游原样**（dev.12）：撤销 2026-12-04 的 5 处逆向口径改动 —— 4 字节对齐填充、载荷顺序（元素→预览→按 key）、逐描述符各复制一份载荷（「打包多余内容」）、单预览块、静态 UTF-8 名字（多语言联合体恢复） | 2026-12-09 |
| `app/core/compiler/verify.ts` | **新增**（dev.12）：产物自检 —— 独立解码器逐块复核格式码/尺寸/声明长度/`E0 21 A5 5A` 包装头/解压长度/流是否读完/图集帧长表/载荷越界与重叠/预览指针 | 2026-12-09 |
| `app/core/compiler/verify.test.ts` | **新增**（dev.12）：4 条（正常产物 0 缺陷 / RLE 被改坏能查出 / 预览指针 0 能查出 / 编解码互逆） | 2026-12-09 |
| `app/core/previewFallback.ts` + `previewFallback.test.ts` | **新增**（dev.12）：纯 JS 生成纯色 PNG（不依赖 canvas），预览图生成失败时兜底，绝不留 0 指针（0 指针会让手表沿用上一张表的缩略图）；测试 3 条 | 2026-12-09 |
| `app/components/previewImages.tsx` | **修改**（dev.12）：预览块按 9 份真实样本口径改为 **326×326 indexed8**（原 464×464 RGBA32） | 2026-12-09 |
| `app/components/dialogs/BuildBinDialog.tsx` | **修改**（dev.12）：编译后立刻跑 `verifyWatchfaceBin`，有缺陷即阻止导出；预览图生成失败改用纯色兜底（不再只记 warning） | 2026-12-09 |
| `app/core/validation.ts` | **修改**（dev.12）：新增 `aod-theme-preview` 提示（AOD 面通常不设预览；打包器不再自造拦截规则） | 2026-12-09 |
| `app/device-definition/devices/O62.json` | **修改**（dev.12）：`binary.header.combinationFlagsBase` `0` → `0x20`（9 份真实包 `+0x1E` 全为 `0x2X/0x4X/0x6X`） | 2026-12-09 |
| `app/core/compiler/compiler.test.ts` | **修改**（dev.12）：多语言名称断言恢复上游口径（0xff 联合体 + Translation 载荷）；新增「O62 组合标志基础位 0x20」1 条 | 2026-12-09 |
| `app/core/vfcRoundtrip.test.ts` | **修改**（dev.12）：RLE 用例改上游像素级口径；预览用例改「每面各一份」；AOD 预览改由校验器提示 | 2026-12-09 |
| `app/components/dialogs/BuildBinDialog.test.ts` | **修改**（dev.12）：mock 的产物改为真实编译出来的合法 bin（面板现在会自检）；补 `PREVIEW_MAX_SIDE` | 2026-12-09 |

| `package.json` | **修改**（dev.13）：版本 2.0.0-dev.13 | 2026-12-10 |
| `index.html` | **修改**（dev.13）：viewport 加 `viewport-fit=cover`（Android 15 边到边时 safe-area 生效）+ `user-scalable=no`（浏览器缩放不再和画布捏合抢手势）；theme-color 改为浅色 | 2026-12-10 |
| `app/core/viewport.ts` | **新增**（dev.13）：软键盘适配 —— 把 `visualViewport` 与 `innerHeight` 的差值写进 CSS 变量 `--keyboard-inset`，底部抽屉/对话框据此让位 | 2026-12-10 |
| `app/main.tsx` | **修改**（dev.13）：启动时安装键盘视口监听 | 2026-12-10 |
| `app/App.tsx` | **修改**（dev.13，新手改造）：底栏「属性」改成上下文入口（选中元素打开元素属性 / 未选中打开表盘信息，不再是灰按钮）；「更多」菜单按常用/高级/其他分组并补「使用帮助」；「添加组件」支持直接进选图层；画布空态接入「添加图片 / 其他组件」；接入 `HelpDialog`；返回手势优先关帮助 | 2026-12-10 |
| `app/components/mobile/MobileDock.tsx` | **修改**（dev.13）：「图层」→「元素」、悬浮按钮改带文字的「添加」、「导出」做成主操作、图标/字号加大、去掉「属性」禁用态 | 2026-12-10 |
| `app/components/mobile/MobileTopBar.tsx` | **修改**（dev.13）：去掉与底栏重复的导出图标；表盘名下方直接写「已保存 / 保存中… / 未保存」 | 2026-12-10 |
| `app/components/mobile/StartScreen.tsx` | **修改**（dev.13）：主次分明（只留一个主按钮）；「继续上次」升为第二主按钮；打开/示例并排；新增四步流程条与帮助入口；文案去术语 | 2026-12-10 |
| `app/components/mobile/MobileMoreSheet.tsx` | **修改**（dev.13）：支持 `group` 分组标题 | 2026-12-10 |
| `app/components/mobile/QuickAddSheet.tsx` | **修改**（dev.13）：支持 `initialView`（空态/帮助可直接进选图）；组件说明改成人话 | 2026-12-10 |
| `app/components/mobile/DevicePickerSheet.tsx` | **修改**（dev.13）：默认只露出已校准/上次用过的机型，其余折叠为「其他 N 款机型」；校准状态改中文说明 | 2026-12-10 |
| `app/components/dialogs/HelpDialog.tsx` | **新增**（dev.13）：新手帮助（四步流程 + 三个名词解释 + 两个快捷入口） | 2026-12-10 |
| `app/components/dialogs/BuildBinDialog.tsx` | **修改**（dev.13）：面板顶部加一句人话说明当前在做什么（成功/失败给下一步） | 2026-12-10 |
| `app/components/CanvasStage.tsx` | **修改**（dev.13）：手机空画布在缩放层外显示可点的「添加图片 / 其他组件」引导条（字号不随画布缩放）；样式 chips 增加「＋息屏」入口（此前手机上只能建普通样式） | 2026-12-10 |
| `app/components/Sidebar.tsx` | **修改**（dev.13）：手机「素材」页默认收起原始资源表（收进「高级：全部资源」），图片优先；空态文案改成人话 | 2026-12-10 |
| `app/components/ResourceScaler.tsx` | **修复**（dev.13）：「－/＋」以前只改百分比不真正缩放（看起来像没反应），现在点一下立即按新比例缩放 | 2026-12-10 |
| `app/styles.css` | **追加**（dev.13）：手机深度适配 —— `100dvh`、`overscroll-behavior`、`touch-action: manipulation`、顶部/底部 safe-area 左右内边距、16px 表单字号、键盘让位（`--keyboard-inset`）、底部抽屉/对话框高度、`overflow-wrap`、小屏(≤380px)收紧；以及首页/帮助/空态条/分组/机型折叠的新样式 | 2026-12-10 |
| `app/App.smoke.test.ts` / `app/components/mobile/mobileUi.test.ts` / `app/components/mobile/devicePicker.test.ts` | **修改**（dev.13）：跟随新文案与新交互更新断言（保存状态、元素标签、机型折叠、首页四步提示） | 2026-12-10 |
| `app/components/dialogs/helpDialog.test.ts` | **新增**（dev.13）：帮助面板 3 条（四步渲染 / 快捷入口 / 关闭不渲染） | 2026-12-10 |
| `android-host/build.gradle.kts` | **修改**（dev.13）：versionCode 22→23、versionName 2.0.0-dev.12→2.0.0-dev.13 | 2026-12-10 |
| `android-host/src/main/AndroidManifest.xml` | **修改**（dev.13）：`windowSoftInputMode=adjustResize`（键盘不再盖住输入框）；`enableOnBackInvokedCallback=false`（targetSdk 35 在 Android 15 上默认开预测式返回，会让 `onBackPressed` 收不到事件、返回键直接退出） | 2026-12-10 |
| `README.md` | **修改**（2026-12-10，**纯文档**）：「已知缺口」把"暗色主题未做"改为"**暗色主题不做**——App 只提供亮色主题（`styles.css` 的 `:root` 写死 `color-scheme: light`）"，与 `docs/ui-design.md` §1.1/§1.2 的新口径对齐；**本次未改动任何产品代码** | 2026-12-10 |

| `package.json` | **修改**（dev.14）：版本 2.0.0-dev.14 | 2026-12-10 |
| `app/core/dataSourceValue.ts` | **新增**（dev.14）：数据源写法归一化 —— 把 `0x0811` / `0811` / `小时` / `TIMEHOUR` 收敛成规范值（名称大小写、中文标签、0x 前缀、16 进制代码）；编码被两个指标共用时只去 0x，认不出来的返回 null，绝不替用户猜指标 | 2026-12-10 |
| `app/core/dataSourceValue.test.ts` | **新增**（dev.14）：归一化 7 条（0x 前缀 / 裸 16 进制 / 中文标签 / 大小写 / 首尾空格 / 共用编码 / 无法识别） | 2026-12-10 |
| `app/core/validation.ts` | **修复**（dev.14）：`source` 报错文案带上「当前值」和「应改成什么」（原来只有一句「必须为指标名称或不带 0x 的十六进制代码」，用户看不出错在哪） | 2026-12-10 |
| `app/core/validation.test.ts` | **修改**（dev.14）：跟随新文案更新断言；补 `0x0811 → timeHour` 的提示用例 | 2026-12-10 |
| `app/core/projectRepair.ts` | **修改**（dev.14）：新增 `normalizeDataSources`，导出前把数据源等价写法改成规范值并逐条写进 `fixes`（认不出来的原样保留、继续报错） | 2026-12-10 |
| `app/core/projectRepair.test.ts` | **修改**（dev.14）：补 3 条（0x 前缀修好可导出 / 中文名与大小写归一化 / 认不出来不猜） | 2026-12-10 |
| `app/core/componentSetup.ts` | **修改**（dev.14）：`addComponentWithDefaults` 支持 `attrs`，新建组件时一并写入初始属性 | 2026-12-10 |
| `app/core/componentSetup.test.ts` | **新增**（dev.14）：attrs 生效 + 不传时保持格式默认值 | 2026-12-10 |
| `app/components/mobile/QuickAddSheet.tsx` | **修改**（dev.14）：真机反馈「没有分钟、秒钟组件的添加方式」——「数字时间」改为二级选择（小时 / 分钟 / 秒），直接建成 `timeHour` / `timeMinute` / `timeSecond` 并自动配好数字图集 | 2026-12-10 |
| `app/components/mobile/mobileUi.test.ts` | **修改**（dev.14）：补「数字时间」二级选择用例（三选项 + 返回上一页） | 2026-12-10 |
| `app/components/editor/CodeMirrorEditor.tsx` | **修改**（dev.14）：代码编辑器主题由 oneDark 深蓝换成浅色（白纸 + 暖灰行号栏 + teal 光标/选中，语法高亮改用 CodeMirror 自带浅色高亮） | 2026-12-10 |
| `app/styles.css` | **追加**（dev.14）：末尾「亮色化收口」一段 —— 桌面顶栏、画布底色下拉菜单、首页、帮助页、旧手机页签、XML 编辑器/诊断/状态栏、命令与崩溃代码块、画布缩放手柄的深色写死值改为 `--paper/--ink/--teal` 等语义变量；图集预览条保持深底（白色数字图的预览画布） | 2026-12-10 |
| `app/components/drawers/DiagnosticsDrawer.tsx` | **修复**（dev.14）：「自动修复」只换 `project` 不递增 `contentRevision`，自动保存看不到变化（下次打开磁盘上的工程还是坏的）；改成和导出面板一致 | 2026-12-10 |
| `android-host/build.gradle.kts` | **修改**（dev.14）：versionCode 23→24、versionName 2.0.0-dev.13→2.0.0-dev.14 | 2026-12-10 |
| `app/README.md` | 未改 | — |

| `app/core/about.ts` | **修改**（2026-12-06，合规收口）：填真实仓库 `https://github.com/lssxk/HoroSmith` + 版本 tag `v2.0.0-dev.14`；新增 `loadAboutManifest()` 读 `public/third-party.json`（读不到用内置兜底）、`loadLicenseText()` 读随包许可证全文；字体条目改为 MiSans 字体协议 / Noto OFL；TypeScript 改 Apache-2.0 | 2026-12-06 |
| `app/components/dialogs/AboutDialog.tsx` | **修改**（2026-12-06）：可滚动许可证全文子页（4 份）、「在浏览器打开」+「复制链接」、字体版权行、致谢、版本 tag、第三方清单分组（随包/构建期） | 2026-12-06 |
| `app/components/about.test.ts` | **修改**（2026-12-06）：断言真实仓库地址 + tag（不再断言占位符）、版权行、致谢、字体版权行；新增许可证子页用例 | 2026-12-06 |
| `app/public/licenses/*.txt` | **新增**（2026-12-06）：GPL-3.0、MiSans 字体知识产权许可协议、Noto Sans OFL-1.1、Apache-2.0 全文，随 APK 打包 | 2026-12-06 |
| `app/public/third-party.json` | **新增**（2026-12-06）：关于页数据源（18 个组件 + 4 份许可证 + 致谢），含版本/许可/版权行/是否分发 | 2026-12-06 |
| `app/device-definition/devices/O62.json` | **修改**（2026-12-06）：加 `$comment` 修改声明（JSON 不支持注释，用标准注解承载） | 2026-12-06 |
| `app/device-definition/device.schema.json` | **修改**（2026-12-06）：允许设备定义携带 `$comment`（文件级说明） | 2026-12-06 |
| `android-host/.../Bridge.kt` | **修改**（2026-12-06）：新增桥方法 `ui.openExternal`（仅 http/https，交给系统浏览器） | 2026-12-06 |
| `android-host/.../MainActivity.kt` | **修改**（2026-12-06）：`openExternal()`（ACTION_VIEW，壳本身不联网） | 2026-12-06 |
| 27 个上游改动文件 | **补头注释**（2026-12-06）：`App.tsx`、`styles.css`、`main.tsx`、`index.html`、`vite.config.ts`、`Sidebar/Inspector/CanvasStage/AssetInspector/AddResourceDialog`、`dialogs/BuildBinDialog`、`drawers/DiagnosticsDrawer`、`editor/CodeMirrorEditor`、`previewImages`、`renderers/{Progress,Widget}Renderer`、`store/editorStore`、`core/{projectIO,recentProject,validation(+test)}`、`core/compiler/{compiler.test,workerClient}`、`device-definition/{registry(+test),devices/O62}`、`editor/manifestEditorSchema` —— 统一「修改自 VelaWatchFaceEditor（GPL-3.0，作者 YULIANGMAX）+ 日期 + 内容」 | 2026-12-06 |
| `package-lock.json` | **新增**（2026-12-06）：`npm install --package-lock-only` 生成，锁定 120 个包 | 2026-12-06 |

## 合规修复（2026-12-06，dev.14 同版内收口）

> **日期口径**：本表按 **dev 序号**排先后；同一 dev 内的日期只表示"同一轮改动的记录日"。
> 历史上出现过"dev.14 的行写在 dev.10 之前、日期更早"的倒序（`about.ts` / `AboutDialog.tsx` 头注释），
> 已在本轮统一为 dev 序号顺序。归档的 `apk构建/` 日志里的日期不同步的问题是构建产物侧的事，不在此表。

| 文件 | 改动 | 日期 |
| --- | --- | --- |
| `app/main.tsx` | **合规修复**：移除 `misans/lib/{Latin,Normal,TC}` 三个 CSS 导入 —— MiSans 协议禁止再分发字体本体、不可转让可撤销，与 GPL-3.0 §7 冲突；只保留 `@fontsource/noto-sans`（OFL-1.1） | 2026-12-06 |
| `app/styles.css` | **合规修复**：删掉 4 个 MiSans `@font-face`（misanslatin/misans/misansw/misanstc），保留 `notosans` 并加合规说明；新增 `.about-app-info` / `.about-repo-copyright` / `.about-font-note` 三条关于页样式 | 2026-12-06 |
| `app/components/renderers/TextAndNumberRenderer.tsx` | **合规修复**：预览字体不再按 `fontId` 分支，统一 `'Noto Sans', notosans, sans-serif`（`fontId` 只是设备字体编号，仍原样透传） | 2026-12-06 |
| `app/core/componentScaffold.ts` | **合规修复**：默认数字图集字体栈由 MiSans 改 `'Noto Sans', notosans, sans-serif` | 2026-12-06 |
| `app/core/about-manifest.json` | **移动 + 改写**：由 `public/third-party.json` 迁入，成为关于页清单**唯一数据源**；`app` 段补 `applicationId` / `versionCode` / `minSdk`；删 MiSans 与 `@codemirror/theme-one-dark` 两项（18→16）；许可证 4 份→3 份；字段名以 `components` / `acknowledgements` 为准 | 2026-12-06 |
| `app/core/about.ts` | **合规修复**：改为 `import about-manifest.json` 作兜底（与随包资产同一份，不再手工维护第二份清单）；类型补应用信息；删 MiSans 条目；修掉一段重复的 `ABOUT_MANIFEST_FILE` 定义 | 2026-12-06 |
| `app/components/dialogs/AboutDialog.tsx` | **合规修复**：补「包名 + versionCode + minSdk」应用信息行；第三方卡片渲染 `copyright` 版权行；许可证子页顶部加无担保声明；隐私段如实写 `WRITE_EXTERNAL_STORAGE` / `MANAGE_EXTERNAL_STORAGE`；删 MiSans 许可入口、字体段只留 Noto Sans | 2026-12-06 |
| `app/components/about.test.ts` | **合规修复**：许可证 4→3 份；新增应用信息、组件版权行、许可证页无担保断言；删 MiSans 断言、断言不再出现 MiSans 协议 | 2026-12-06 |
| `vite.config.ts` | **合规修复**：新增 `horosmith-about-manifest` 插件，在 `generateBundle` 把 `app/core/about-manifest.json` 原样输出成 `dist/third-party.json`（替代 `public/` 里的第二份副本） | 2026-12-06 |
| `package.json` / `package-lock.json` | **合规修复**：删依赖 `misans` 与 `@codemirror/theme-one-dark`（后者亮色化后已不再 import）；加 `engines.node >= 20.19` | 2026-12-06 |
| `public/licenses/` | **合规修复**：`MiSans-font-license.txt` 移到 `archive/licenses/` 留档（不再随包），剩 GPL-3.0 / Noto OFL-1.1 / Apache-2.0 三份 | 2026-12-06 |
| `LICENSE` | **合规修复**：还原为**上游逐字副本**（去掉本项目追加的 6 行头）；本项目自己的版权行在仓库根 `LICENSE` 抬头与各文件头注释里 | 2026-12-06 |
| `app/device-definition/device.schema.json` | **补头注释**：新增 `$comment`（JSON 不支持行注释，用 schema 标准注解承载）说明修改来源与内容 | 2026-12-06 |
| `app/core/layoutPlacement.test.ts`、`app/core/resourceScale.test.ts`、`app/store/placement.test.ts` | **补头注释**：新建文件补「新增（HoroSmith 2026-12-05）」标注（此前漏标） | 2026-12-06 |
| `../gradlew`、`../gradlew.bat`、`../gradle/wrapper/*` | **新增**：Gradle wrapper（8.11.1），仓库自带构建入口，不再依赖 `/opt/gradle` 的绝对路径 | 2026-12-06 |
| `../.github/workflows/ci.yml` | **新增**：CI（`npm ci` → `tsc -b` → `vitest run` → `vite build` → 合规资产自检；另有 android-host 编译作业与「无 INTERNET/蓝牙/NFC/USB」自检） | 2026-12-06 |
| `scripts/check-compliance.py` | **新增**：合规自检脚本（清单字段齐全、许可证全文存在且非空、版本号四处一致、守护「不再随包 MiSans」） | 2026-12-06 |

## 2.0.0-dev.25（2026-12-06，导出按钮修色 / 二次确认 / 版本 25）

| 文件 | 改动 | 日期 |
| --- | --- | --- |
| `app/styles.css` | **修复**（dev.25）：删掉 `.mv-dock button.mv-dock-export` 的两条 `color:#287272` —— 权重高于后来的白字规则，且按钮底色也是 `#287272`，真机上「导出」的文字/图标与底色同色，只剩一个青色块；前景色改由 `.mv-dock .mv-dock-export` 统一给白（只留注释说明） | 2026-12-06 |
| `app/App.tsx` | **修改**（dev.25）：`handleBuild` 改为 async，先 `dialogManager.confirm`「确认导出表盘文件」（写到「下载 → 制作表盘导出」、同名覆盖），确认后才打开编译面板；「更多」菜单删掉 `deploy` 项（推送到手表模拟器） | 2026-12-06 |
| `app/core/about.ts`、`app/core/about-manifest.json`、`app/components/about.test.ts` | **修改**（dev.25）：版本 2.0.0-dev.14 → 2.0.0-dev.25、versionCode 24 → 25、源码 tag / URL 同步，测试断言跟着改 | 2026-12-06 |
| `package.json`、`package-lock.json`、`../android-host/build.gradle.kts` | **修改**（dev.25）：三处版本号同步（versionName 2.0.0-dev.25 / versionCode 25） | 2026-12-06 |

## 未改动但需注意

- `app/core/nativeFileSystem.ts`：上游 Tauri 实现，本 App 不启用（`isTauriApp()` 恒 false）。
- `app/core/recentProject.ts`：只保留 `getWorkspaceValue/setWorkspaceValue`（面板宽度记忆）。
- `app/device-definition/data-sources/vela.json`、`devices/*.json`：上游原样，O62 数值覆盖在 `overrides.ts`。

## 2.1.0（2026-12-06，动效与 UI 打磨 / 三方案签名）

| 文件 | 改动 | 日期 |
| --- | --- | --- |
| `app/styles.css` | **追加**（2.1.0）：末尾新增「2.1.0 动效与视觉打磨」一段 —— 动效 token（`--vf-motion-1/2/3` + `--vf-ease-standard/decel/pop`）、`vf-*` 关键帧、底部抽屉/对话框/属性抽屉的进场动画与暖色遮罩、底部导航滑动指示块、按下缩放反馈、画布暖橙选中框与时序、拖动尺寸气泡与素材棋盘格两处对比度修复、顶栏薄玻璃、编译进度条圆角、键盘焦点环、`prefers-reduced-motion` 退化；上游与既有规则未改，只在末尾覆盖 | 2026-12-06 |
| `app/components/mobile/MobileDock.tsx` | **修改**（2.1.0）：导航容器按 `--dock-index` 驱动滑动指示块 `.mv-dock-pill`（素材 0 / 画布 1 / 元素 2 / 属性 3）；指示块 `aria-hidden` + `pointer-events:none`，按钮 `z-index` 提到指示块之上；导出键行为不变 | 2026-12-06 |
| `app/components/mobile/mobileDockMotion.test.ts` | **新增**（2.1.0）：3 条 —— 指示块存在且索引跟随页签、属性抽屉打开时停在索引 3、导出键仍可独立点击 | 2026-12-06 |
| `app/core/about.ts`、`app/core/about-manifest.json`、`app/components/about.test.ts` | **修改**（2.1.0）：版本 2.0.0-dev.25 → **2.1.0**、versionCode 25 → **210**、源码 tag / URL 同步为 `v2.1.0`，测试断言跟着改 | 2026-12-06 |
| `app/components/mobile/mobileUi.test.ts` | **修 flaky**（2.1.0 后续）：并行全量跑时**稳定**失败。真因是把按钮节点抓在手里再 `await`，React 重渲染后节点已脱离文档，点击不触发 handler（不是等得不够）。改为 `vi.waitFor` 轮询 + **同一同步片段里重新查询再点击**（新增 `clickByText` 助手），并去掉 4 处固定 `setTimeout(40)` | 2026-12 |
| `app/components/mobile/mobileDockMotion.test.ts` | **修 flaky**（2.1.0 后续）：`render()` 里固定 `setTimeout(40)` 在机器负载高时短于 React 19 的并发 commit，`querySelector` 偶发拿到 `null`（全量跑 52 个文件约 1/4 概率失败）。改为 `vi.waitFor` 轮询等待 `.mv-dock` 出现（2s 上限） | 2026-12 |
| `package.json`、`package-lock.json`、`../android-host/build.gradle.kts` | **修改**（2.1.0）：4 处版本号同步（versionName 2.1.0 / versionCode 210）；release 签名显式 `enableV1Signing / enableV2Signing / enableV3Signing = true`（此前只依赖 AGP 按 minSdk 自动决定，v1 不保证写入） | 2026-12-06 |
| `README.md` | **修改**（2.1.0）：当前版本与增量说明补到 2.1.0（纯文档） | 2026-12-06 |

## 2.1.0 后续修复（2026-12，可复建性 / 合规收口）

> 来源：全量仓库审计（合规 + 可复建性）。只动「构建 / 文档 / 清单」，**格式引擎与打包器零改动**。

| 文件 | 改动 | 日期 |
| --- | --- | --- |
| `app/components/renderers/TextAndNumberRenderer.tsx` | **补头注释**（GPL §5(a)）：dev.14 移除 MiSans 字体栈后漏写「修改自 VelaWatchFaceEditor」，是全仓 27 个改动文件里唯一缺失标注的一个 | 2026-12 |
| `app/core/about-manifest.json`、`app/core/about.ts` | **新增 `transitiveDependencies`（12 条，带版权行）** + `TransitiveDependency` 类型与兜底合并；补齐 MIT 的版权行义务（此前只登记 16 条直接依赖，`@lezer/*`、`style-mod` 等传递依赖没有声明） | 2026-12 |
| `app/components/dialogs/AboutDialog.tsx` | **新增「传递依赖（随 APK 分发）」一栏**，逐条渲染名称 / 版本 / 许可证 / 版权行，数据仍来自同一份 `third-party.json` | 2026-12 |
| `scripts/check-compliance.py` | ① **新增传递依赖校验**：非空、许可证在白名单、版本与 `package-lock.json` 逐条一致；② **修正「已移除依赖」守卫**：原来「lock 里出现即失败」，把 lock 删到与依赖树不同步、`npm ci` 直接 EUSAGE，现在只判「`package.json` 不声明 + 源码不 import」（表盘格式里的 `fontId: "misans"` 是设备字体编号，不算 import） | 2026-12 |
| `package-lock.json` | **修复**：补回 `@codemirror/theme-one-dark@6.1.3`（`@uiw/react-codemirror` 的传递依赖，dev.14 被误删 → `npm ci` 报 `EUSAGE: Missing … from lock file`）。**仅新增这 1 条**，其余 164 个包版本零变化；它不进 bundle（无 import，tree-shaking 已排除） | 2026-12 |

仓库级（非 app-web）同批改动：

| 文件 | 改动 |
| --- | --- |
| `android-host/build.gradle.kts` | 新增 `syncWebAssets`（`Sync`：`app-web/dist` → `src/main/assets/app`）与 `ensureWebAssets`（缺资产即失败），挂到 `preBuild` —— 不再依赖文档里的手工 `cp` |
| `.github/workflows/ci.yml` | 去掉手工 `mkdir/cp`，改由 Gradle 同步；新增「APK 内必须有 `assets/app/index.html` 与 `third-party.json`」产物自检 |
| `.gitignore` | 设备鉴权密钥改 `**/device_auth.json` + `开发/secrets/` 双保险（原规则指向不存在的 `probe/device_auth.json`） |
| `CONTRIBUTING.md`、`README.md`、`android-host/README.md`、`docs/*` | 版本号 / Kotlin 行数（1170→1197，431/425/331/10）/ JDK 17 / 构建步骤 / 传递依赖台账口径同步 |

## 2.1.1（2026-12-07，真机反馈 12 项修复 + 日期/指针组件 + 可区分导出文件名）

> 来源：用户真机使用清单。**只改产品代码与表现层**：格式引擎（`core/compiler/`）、打包器、校验器与
> `vendor/` 一行未改；输出仍是裸 `resource.bin`，签名仍是 v1 + v2 + v3。
> 逐条需求与验收见 `docs/HANDOFF.md` 的「2.1.1 增量」章节。

| 文件 | 改动 | 日期 |
| --- | --- | --- |
| `app/core/layoutPlacement.ts` | **修改**：`scaledSize` 对 `NaN` / 0 / `undefined` 尺寸做有限性兜底，保证返回正整数（旧实现会把 `NaN` 一路传到 `canvas.width`，产出 0×0 坏 PNG） | 2026-12-07 |
| `app/core/layoutPlacement.test.ts` | **修改**：补 1 条 NaN/0 尺寸用例 | 2026-12-07 |
| `app/core/model.ts` | **修改**：`ProjectAsset` 增加 `originalBlob / originalWidth / originalHeight`（缩放保留原始素材，仅内存） | 2026-12-07 |
| `app/core/resourceScale.ts` | **修改**：规划/重采样全部加有限性检查；每次从**原始素材**重采样（缩小→放大可还原）；新增 `originalAssetSize` / `restoreTargetOf`；没有素材尺寸时不再生成 0×0；坏图不再静默成功 | 2026-12-07 |
| `app/core/resourceScale.test.ts` | **修改**：补 3 条（NaN 目标、素材元数据缺失、原始尺寸还原） | 2026-12-07 |
| `app/core/exportName.ts` | **新增**：导出文件名归一化（单段文件名、非法字符替换、自动补 `.bin`、空值回落 `resource.bin`、长度上限） | 2026-12-07 |
| `app/core/exportName.test.ts` | **新增**：5 条 | 2026-12-07 |
| `app/core/visibleArea.ts` | **新增**：设备可视区域（画布尺寸 + 设备 cornerRadius）与壁纸裁切（圆角外透明、幂等跳过已裁素材） | 2026-12-07 |
| `app/core/visibleArea.test.ts` | **新增**：4 条（O62 圆屏 / 非圆形屏夹紧 / 无 canvas 环境安全跳过） | 2026-12-07 |
| `app/core/projectRepair.ts` | **修改**：导出前把「整块盖住画布且仅作壁纸」的图片按可视区域裁切，Layout 坐标改回画布对齐；返回值新增 `changedAssets`（供编译面板写回磁盘）；真机「长按编辑闪方形界面」的根因修复 | 2026-12-08 |
| `app/core/fs/assetSync.ts` | **修改**：扫描合并时把缩放前的 `originalBlob` 带到磁盘版本上（否则切后台再回来「还原原始尺寸」会消失），并避免每次扫描重复换对象 | 2026-12-07 |
| `app/core/fs/assetSync.test.ts` | **修改**：补 1 条原始素材跨扫描保留用例 | 2026-12-07 |
| `app/core/componentSetup.ts` | **修改**：`addComponentWithDefaults` 支持 `autoAssets / assetColor`（时间组件不再强制自动配素材、颜色可选）；新增 `addTextComponentWithSource`（星期/年月日）；指针创建后把轴点摆到画布中心 | 2026-12-07 |
| `app/components/ResourceScaler.tsx` | **修改**：新增「还原原始尺寸」；宽高禁止 <2px 并提示；当前尺寸未知时不再显示 0×0 | 2026-12-07 |
| `app/components/mobile/MobileAssetLibrary.tsx` | **修改**：单击素材 = 打开属性页（不再直接落画布）；长按 500ms 删除（带确认）；补常驻删除提示图标、禁用系统长按菜单、文案更新 | 2026-12-07 |
| `app/components/mobile/QuickAddSheet.tsx` | **修改**：点「数字时间→小时/分钟/秒」先弹属性菜单（自动配素材开关 + 颜色）；新增「日期」（星期/年/月/日）与「指针」（时针/分针/秒针）二级列表 | 2026-12-07 |
| `app/components/mobile/mobileUi.test.ts` | **修改**：素材页断言改为 `onOpenAsset`；新增 4 条（时间属性菜单默认不自动配、日期/指针列表、星期数据源、素材单击/长按） | 2026-12-07 |
| `app/components/Sidebar.tsx` | **修改**：素材回调 `onUseAsset → onOpenAsset`；元素页新增触屏**长按左侧手柄拖动排序**（Pointer 长按 400ms + 按行命中），鼠标仍走 HTML5 拖放；列表顶部加手机操作提示 | 2026-12-07 |
| `app/components/AssetInspector.tsx` | **修改**：图片资产新增「放到画布中心」卡片（单击素材改为打开属性后放图入口不丢）；补 `toast` 导入 | 2026-12-07 |
| `app/components/CanvasStage.tsx` | **修改**：删除画布工具栏「新建」旁的「属性」按钮（真机反馈点了没反应）与相关无用状态/图标导入 | 2026-12-07 |
| `app/components/Inspector.tsx` | **修改**：项目属性子页新增「导出文件名」输入（存 `description.xml` 的 `exportFileName`，随工程保存），实时显示实际文件名 | 2026-12-07 |
| `app/components/PreviewBackgroundDropdown.tsx` | **修改**：弹出菜单按可用空间自动向上翻转并夹在视口内（真机「更多」面板底部菜单出屏）；挂载后按真实高度再校正 | 2026-12-07 |
| `app/components/BackgroundRemovalDialog.tsx` | **修改**：`createPortal(document.body)`（不再被属性抽屉层叠上下文压住，抽屉横杠不会盖在对话框上）；遮罩 `onPointerDown → onClick` + 面板内 `stopPropagation` | 2026-12-07 |
| `app/components/dialogs/FontAtlasDialog.tsx` | **修改**：`createPortal(document.body)`；手机端宽度/内边距交给 CSS（修「TTF 做素材的页面显示错误」） | 2026-12-07 |
| `app/components/dialogs/BuildBinDialog.tsx` | **修改**：导出文件名改读 `exportFileNameOf(project)`；自动修复返回的壁纸裁切素材立刻写回工程目录；面板顶部显示真实文件名 | 2026-12-07 |
| `app/App.tsx` | **修改**：素材页单击改为 `openAssetInspector`（不再 `addResourceToCanvas`）；Sidebar 回调同步改名 | 2026-12-07 |
| `app/styles.css` | **修改/追加**：末段新增「2.1.1」样式（时间属性菜单开关/色板、素材长按提示、元素拖动提示与手柄触控宽度、导出文件名提示）；修 TTF 对话框宽度、预览底色菜单限高滚动、开始页手机端居中 | 2026-12-07 |
| `package.json`、`package-lock.json`、`../android-host/build.gradle.kts`、`app/core/about-manifest.json`、`app/core/about.ts` | **修改**：版本 2.1.1 / versionCode 211 / 源码 tag `v2.1.1`（五处同步；本轮暂不推 GitHub） | 2026-12-07 |
| `README.md` | **修改**：当前版本与 2.1.1 说明（纯文档） | 2026-12-07 |

仓库级（非 app-web）同批改动：

| 文件 | 改动 |
| --- | --- |
| `docs/HANDOFF.md`、`docs/README.md`、`docs/history-and-development.md`、`docs/product.md`、`docs/architecture.md`、`docs/ui-design.md` | 版本口径 2.1.0 → 2.1.1；HANDOFF 新增「2.1.1 增量」章节（12 项修复 + 新组件 + 验证记录） |

---

## 2026-12-07 · 2.1.1（真机反馈 15 项：包体/写坏表 / 组合图片 / 自定义字体 / 视频动图 / 免责声明 …）

> 本轮重点：**导出的 bin 会把真机写坏**（无限重启 / 恢复出厂 / 黑屏 / 单图 6 MB）。
> 根因是「默认 RGBA32 + 超出画布的巨图 + 预览块引用同一张巨图 + 未上画布的资源全部打包」。
> 下面按文件列改动；格式字段口径未改，改动都在「选什么图 / 打进多少像素 / 导出前归一化」。

| 文件 | 改动 | 日期 |
| `app/format-definition/manifest-spec.json` | **修改**：Image / ImageArray 的 `format` 默认值 `RGBA32 → indexed8`（9 份真实 O62 包全部是 indexed8；RGBA32 无样本支撑且内存 ×4） | 2026-12-07 |
| `app/core/compiler/index.ts` | **修改**：`imageFormat()` 缺省值改为 `indexed8`。RGBA32 的 1536×1152 单图解压 7 MB，真机直接 OOM（`resource (14).bin` 无限重启的根因） | 2026-12-07 |
| `app/core/projectRepair.ts` | **修改**：①`cropImagesToCanvas` 取代壁纸裁切 —— 任何**超出画布**的图片都裁到「图片矩形 ∩ 画布」，并把 Layout 的 x/y 换算回裁切后位置（视觉零差异、体积大降）；②新增 `normalizeImageFormats`（显式 RGBA32/RGB565A8 → indexed8）；③新增 `normalizeThemePreviewRefs`（样式预览图必须是指向 `_preview/` 的 326×326 缩略图，不合格的清掉并重新生成）；④预览图资源不再被「缺少图片」误补成占位图 | 2026-12-08 |
| `app/core/visibleArea.ts` | **修改**：裁切请求新增 `maskRadius`（只有裁完正好等于整块画布时才做圆角蒙版，局部裁切不蒙）；新增 `croppedAssetPixels`（按当前像素裁，避免 sourceXY 与 originalBlob 尺寸不一致导致错位） | 2026-12-07 |
| `app/core/resourceReachability.ts` | **新增**：按「Theme/Layout/预览/背景 + `@引用` 递归」算出可达资源；导出只编译可达资源（未放到画布的图 / 图集 / 附加文件不进 bin） | 2026-12-07 |
| `app/core/resourceReachability.test.ts` | **新增**：5 条（引用可达性 / 组合-图集-翻译递归 / 预览与背景入口 / 剔除未引用 / 无改动时原对象） | 2026-12-07 |
| `app/components/dialogs/BuildBinDialog.tsx` | **修改**：编译前对工程做引用可达性收口，并在自动修复清单里列出「已跳过 N 个没有放到画布上的资源」；工程本身不删资源 | 2026-12-07 |
| `app/core/compiler/verify.ts` | **修改**：产物自检新增 ①预览块必须是 326×326 `indexed8`（含每个普通面的预览块）；②任何图像/图集帧不得超过画布尺寸（超了就是真机重启现场） | 2026-12-07 |
| `app/core/compiler/image.ts` | **修改**：新增自研快速调色板量化（≤256 色走精确调色板；更多色走中位切分，无抖动），替代 `image-q` 的固定 4 秒/张开销 —— 示例工程编译 71 s → 0.9 s；颜色数与索引完全确定，SHA 稳定 | 2026-12-07 |
| `app/device-definition/devices/*.json`（16 款） | **修改**：`indexed8Dithering` / `imageArrayIndexed8Dithering` 由 `floyd-steinberg` 改为 `nearest`（不抖动：RLE 体积更小、导出更快；表盘图多为扁平色块，抖动只会变大变慢） | 2026-12-07 |
| `app/core/customFonts.ts` | **新增**：自定义 TTF/OTF 字体管理（工程内 `fonts/` 素材、`description.editorFonts` 资源名→字体映射、`FontFace` 注册、按资源名的字体族查表）。明确口径：`resource.bin` 的文字只有设备内置 fontId，第三方字体只能用于编辑器预览 | 2026-12-07 |
| `app/core/customFonts.test.ts` | **新增**：6 条（ttf/otf 识别 / 映射读写 / 坏 JSON 容错 / 路径归一化 / 字体族名稳定 / 无浏览器能力安全跳过） | 2026-12-07 |
| `app/components/TextStylePanel.tsx` | **修改**：文字样式新增「我的字体（TTF/OTF）」：导入到 `fonts/`、chip 选择、切回内置字体，并直说「只影响预览」；`projectDirectory` 传入 | 2026-12-07 |
| `app/components/renderers/TextAndNumberRenderer.tsx` | **修改**：`getFontFamily` 支持按资源名取自定义字体族（预览真实使用用户字体） | 2026-12-07 |
| `app/App.tsx` | **修改**：①首次启动强制免责声明（`DisclaimerGate`，5 秒倒计时后才可确认，状态存 localStorage）；②左上角返回**任何情况下都二次确认**（`requestCloseProject`）；③自定义字体按工程签名预加载；④接入 `VideoAtlasDialog` | 2026-12-07 |
| `app/components/dialogs/DisclaimerGate.tsx` | **新增**：免责声明页（开源/仓库地址/解释权/学习用途/损失免责 + 5 秒倒计时 + 打开仓库） | 2026-12-07 |
| `app/components/ResourceScaler.tsx` | **修改**：缩放改为每次 ±5%、滑杆/预设只改数字，点「确定缩放」才真正重采样（不再点一下就改素材） | 2026-12-07 |
| `app/components/mobile/QuickAddSheet.tsx` | **修改**：「更多组件…」改名「高级」；新增「动图（视频）」入口（打开视频 → 帧动画对话框） | 2026-12-07 |
| `app/components/AddResourceDialog.tsx` | **修改**：完整类型列表新增「动效 · 视频动图（帧动画）」入口（`onPickVideo`）——修「高级/更多组件页的视频入口」 | 2026-12-07 |
| `app/core/videoAtlas.ts` | **新增**：视频 → 帧图集的规划与抽帧。≤3 秒校验、按画布比例居中裁切（看不见的画面不编码）、帧数×每帧像素落在体积预算内、帧率可选（24/15/12/8） | 2026-12-07 |
| `app/core/videoAtlas.test.ts` | **新增**：10 条（73 帧/预算/超时长拒绝/容差/比例/帧数上限/裁切三种方向） | 2026-12-07 |
| `app/components/dialogs/VideoAtlasDialog.tsx` | **新增**：选视频 → 校验 → 参数（帧率/体积预算）→ 抽帧带进度 → 写 `generated/video/**` → 生成 ImageArray + 加 Sprite 到画布中心 | 2026-12-07 |
| `app/components/Inspector.tsx` | **修改**：组合组件（Widget）新增「添加图片」入口（子项区顶部 + 列表底部），选图后自动建 Image 资源并加子项引用；`ChildEditor` 传 `projectDirectory` | 2026-12-07 |
| `app/components/dialogs/WidgetImageDialog.tsx` | **新增**：组合组件选图对话框（手机选图 / 素材库九宫格） | 2026-12-07 |
| `app/components/Sidebar.tsx` | **修改**：文件页的折叠「图集」节点新增删除按钮：一次删掉整套帧，并移除引用它们的 ImageArray 资源（带二次确认与画布引用提示） | 2026-12-07 |
| `app/components/CanvasStage.tsx` | **修改**：①网格辅助线改为独立覆盖层（`.stage-grid-overlay`，z-index 5）—— 加背景图后不再被遮挡；②拖动尺寸角标夹在画布内（大图不再把「像素尺寸」提示推到画布外） | 2026-12-07 |
| `app/components/AssetInspector.tsx` | **修改**：「实际尺寸」预览改为单层纯色底并隐藏悬浮尺寸标签（不再出现「后面多一层」） | 2026-12-07 |
| `app/styles.css` | **修改/追加**：免责声明、组合添加图片、自定义字体导入、视频动图对话框、网格覆盖层、实际尺寸预览、尺寸角标等样式 | 2026-12-07 |
| `public/demo/manifest.xml`、`public/demo/resources/preview-1.png`、`preview-2.png` | **修改**：示例工程图片格式统一 indexed8；预览图缩到 326×326（与新口径一致） | 2026-12-07 |
| `app/core/projectRepair.test.ts`、`app/core/compiler/verify.test.ts`、`app/core/vfcRoundtrip.test.ts`、`app/core/compiler/image.test.ts` | **修改**：补格式/预览图归一化、预览 326 口径、画布尺寸自检、编译超时等用例与断言 | 2026-12-08 |
| `package.json`、`package-lock.json`、`../android-host/build.gradle.kts`、`app/core/about-manifest.json`、`app/core/about.ts` | **修改**：版本 2.1.1 / versionCode 212 / 源码 tag `v2.1.1`（五处同步；本轮不推 GitHub） | 2026-12-07 |
| `../DISCLAIMER.md` | **新增（仓库根目录）**：免责声明全文（中文 + 英文摘要），与首次启动的声明页内容一致 | 2026-12-07 |
| `app/core/imageImport.ts` | **新增**：位图尺寸测量与「非 PNG → PNG」转码。`isRasterImagePath` / `pngPathFor` / `uniquePngPath` / `isPngBlob`（按文件头判断）/ `decodeRasterSize` / `rasterToPng`（`createImageBitmap` + canvas，超过 4096px 等比缩小）/ `convertRasterAssetToPng`；解码/画布可注入（jsdom 单测用） | 2026-12-08 |
| `app/core/imageImport.test.ts` | **新增**：13 条（位图扩展名 / 路径转 .png / 重名避让 / PNG 文件头识别 / JPG 量尺寸 / 坏图返回 null / 无 `createImageBitmap` 返回 null / 原像素转码 / 超大图缩到 4096 / 画布不可用 / 素材对象转码 / 重编码失败 / 新 object URL） | 2026-12-08 |
| `app/core/projectIO.ts` | **修改**（2.1.1 修复）：`imageMetadata` 不再只给 `.png` 量尺寸 —— 所有位图（PNG/JPG/JPEG/WebP/GIF/BMP）走 `decodeRasterSize`，量不出来也标记 `imageMetadataLoaded`（真机「JPG 导入后提示尺寸读不出来」的根因） | 2026-12-08 |
| `app/core/assetImport.ts` | **修改**（2.1.1 修复）：新增 `prepareImportedAsset`（量尺寸 + 非 PNG 转 PNG，非图片素材原样）；`importFilesToProject` 先转码再定重名路径，结果新增 `convertedPaths` / `downscaled` / `dimensionMissing`（不再静默 0×0）；`decodeDeps` 供单测注入 | 2026-12-08 |
| `app/core/assetImport.test.ts` | **新增**：11 条（JPG→PNG / PNG 内容只改扩展名 / PNG 只补尺寸 / 读不出尺寸如实上报 / 字体原样 / 真机文件名场景 / 同名 PNG 避让 `_2` / 超大图缩小 / 解不出保留原文件 / 混合导入 / 结果类型） | 2026-12-08 |
| `app/core/projectRepair.ts` | **修改**（2.1.1 修复）：新增 `normalizeRasterAssetsToPng` —— 导出前把被 `Image`/`ImageArray` 引用的 JPG/WebP 位图转成 PNG 并改写 `src`，返回 `removedAssetPaths` 供调用方删旧文件；`fillMissingAssetReferences` 不再把「文件确实存在但非 PNG」判成缺图（转码失败时保留原引用，让校验器如实报「必须使用 PNG」，不再换成 64×64 占位图） | 2026-12-08 |
| `app/core/projectRepair.test.ts` | **修改**：新增 4 条（JPG 转 PNG 并改写 src / 重名避让 / 转码不可用时不换占位图 / 转码后幂等） | 2026-12-08 |
| `app/components/dialogs/BuildBinDialog.tsx` | **修改**（2.1.1 修复）：自动修复把转码后的 PNG 写回工程目录，并删掉作废的旧素材文件（`.jpg` 等），避免重开工程时素材库里出现两份 | 2026-12-08 |
| `app/components/Sidebar.tsx` | **修改**（2.1.1 修复）：导入改走 `prepareImportedAsset`（桌面导入路径同样量尺寸 + 转 PNG） | 2026-12-08 |
| `app/components/mobile/MobileAssetLibrary.tsx` | **修改**（2.1.1 修复）：导入提示写明「非 PNG 自动转 PNG」；成功提示列出转码张数 / 超大图缩小 / 读不出尺寸的具体文件名 | 2026-12-08 |
| `../android-host/build.gradle.kts`、`app/core/about-manifest.json` | **修改**：versionCode 212 → **213**（versionName 仍 `2.1.1`，可直接覆盖升级 212 包） | 2026-12-08 |
