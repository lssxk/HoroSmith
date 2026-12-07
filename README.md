# HoroSmith · vela 表盘编辑器

> 面向小米 vela 系列可穿戴（手表 / 手环）的**离线**表盘工具。
> **首要目标：在手机上从零设计一个高度自定义的表盘。** 也支持打开已有表盘改造，但那是次要能力。
> 不联网、不登录、不收费。

[![License: GPL-3.0](https://img.shields.io/badge/License-GPLv3-blue.svg)](LICENSE)

> **产品只有 Android 端**：产品逻辑是一套 TypeScript（以 [`vendor/VelaWatchFaceEditor`](vendor/VelaWatchFaceEditor) 为基座扩成双向编解码），Android 侧是极薄 WebView 壳。
> **源码仓库**：<https://github.com/lssxk/HoroSmith>（已创建）· **当前版本 tag**：`v2.1.0`（versionName `2.1.0`，versionCode 210）。
> **当前阶段（2.1.0）**：造盘闭环已打通，并完成手机端交互重构 —— 新建工程（可选 16 款机型）→ 手机选图 / 一键添加组件 → 画布拖动 + 四角缩放（缩放时自动压缩素材分辨率）→ 多套普通样式 + AOD → 导出裸 `resource.bin`（`vfc verify` 全绿、`vfc rebuild` 逐字节幂等）；关于页改造为真实仓库地址 + 版本 tag、许可证全文滚动子页、第三方清单（`app/core/about-manifest.json` → `third-party.json`）并渲染版权行、字体版权行与致谢。2.1.0 只做表现层：动效 token 化、浮层进场、底部导航滑动指示块、暖橙选中框、按压缩放与两处对比度修复，**格式引擎与打包器零改动**。
> 以下为主干增量，**版本号即当时时点**：**dev.10** 修「导不出来」—— 分片重试 + 写入校验 + 应用专属目录回退时自动改走系统保存对话框；素材-资源页可整页上下滑动；三点菜单新增「关于」与捐赠页。**dev.11** 宿主桥加 `addJavascriptInterface` 兜底通道 + `data:` 下载兜底（不再出现「原生桥未连接」）；抽屉点空白收起不再穿透；新增**数字图集帧序映射**与**TTF 字体转数字图集**。**dev.12** 修真机致命问题（装包即重启 / 表盘全黑）—— 打包器**回归上游 VelaWatchFaceEditor 原样**（字节级 RLE 改回像素级），新增**产物自检** + 预览块 326×326 indexed8 + 预览缺失纯色兜底。**dev.13** 新手体验与手机深度适配。**dev.14** 数据源写法自愈 + 分钟/秒组件 + 亮色收口。**dev.25** 修底部「导出」按钮文字与底色同色（真机上只看到一块青色、看不见字）＋ 点「导出」先二次确认（写到哪、会覆盖同名文件）＋「更多」里去掉模拟器推送入口。**2.1.0** 动效 token + 浮层进场 + 底部导航滑动指示块 + 暖橙选中框 + 按压缩放 + 两处对比度修复，release 显式打开 v1/v2/v3 三套签名。
> 打开／改造已有表盘（V0.4/V0.5）**尚未开始**；安装到手表（V0.7）只留接口（[`docs/install-extension.md`](docs/install-extension.md)）。App 内确实有「部署到模拟器 / 推送到模拟器…」入口（`App.tsx`、`BuildBinDialog.tsx`、`DeviceDeployDialog.tsx`），但 **ADB 仅在桌面 Tauri 构建启用，Android APK 内不可用**（`isTauriApp` 恒为 false），传输协议代码不在 APK 运行路径。
> 旧 Kotlin/Compose 实现（1.0.x）**不随首发公开**，仅在维护者本地归档。

---

## 产品形态

| 层 | 技术栈 | 角色 | 状态 |
| --- | --- | --- | --- |
| Android App（**最终产品**） | React 19 + TS + Vite（`app-web/`）+ Kotlin WebView 壳（`android-host/`） | 用户实际使用 | ✅ 2.1.0 可安装（造盘闭环 + 手机 UI + 抠图 + 编译面板 + 校验自动修复 + 双通道桥导出 + 自动保存 + 返回键 + 缩放持久化 + 关于/捐赠页 + 数字图集帧序映射 + TTF 字体图集 + 产物自检 + 数据源写法自愈 + 动效与 UI 打磨） |
| 格式引擎 | TS：`full`（造盘，已实现）+ `patch`（改盘，未开工） | App 内核 | ✅ full / 🚧 patch（[`docs/decoder-spec.md`](docs/decoder-spec.md)） |
| Python `vfc` | Python 3.10+，零依赖 | **冻结 oracle**：只用于验收，不随 App 分发 | ✅ 可用 |
| 旧 Kotlin 引擎/前端 | Kotlin + Compose | 历史实现，**已退役、不随首发公开** | 🗄 本地归档 |

---

## 当前状态

**v1 目标：把「从零造盘 + 高度自定义」做透，同时保留「打开已有表盘改」；机型从 `O62`（小米手表 4 / S4，464×464）开始。**

| 能力 | 现状 |
| --- | --- |
| 格式规范（容器 / 图像 / RLE / 语义 / 字体图集 / 标志位） | ✅ 已定稿，见 [`docs/format/`](docs/format) |
| 逐字节回环证据（4 个 O62 样本） | ✅ 历史成立（旧 Kotlin/Python 实现验证），SHA-256 写死为验收门槛 |
| 从零造盘（新栈） | ✅ 2.0.0-dev.2：空白工程、≥6 类组件、多普通样式 + AOD、预览块规则、导出 bin |
| 手机端交互 | ✅ 2.0.0-dev.2：紧凑顶栏 / 底部导航 / 属性底部抽屉 / 一键添加组件 / 双指缩放画布 / 四角拉伸 |
| 手机原生导入素材 | ✅ 2.0.0-dev.4：系统选择器多选；图片组件在属性面板有大按钮直接选图 |
| 文字样式 | ✅ 2.0.0-dev.5：独立「文字样式」面板（字体/字号/字重/颜色/间距/对齐/圆弧/旋转 + 实时预览） |
| 组件所需素材 | ✅ 2.0.0-dev.5：进度/指针自动生成默认图；数字图片一键生成数字图集；图集可整套替换 |
| 抠背景 | ✅ 2.0.0-dev.5：自动取背景色 + 容差滑杆 + 点画布取色，生成透明 PNG |
| 机型 | ✅ 2.0.0-dev.4：16 款 vela 机型可选（O62 标注已校准），启动停在首页、不自动进上次工程 |
| 素材缩放 | ✅ 2.0.0-dev.2：按目标尺寸重采样 PNG（缩小即压缩分辨率）；最近邻/裁剪/量化仍未接 UI |
| 导出可靠性 | ✅ 2.0.0-dev.6：编译面板一打开就显示分步进度（校验→预览→编译→写入）+ 秒表；**不再要求先保存成功**；Worker 不可用自动退回主线程；失败可复制错误原文 |
| 导出入口 | ✅ 2.0.0-dev.6：顶栏「编译BIN」+ 底部常驻「导出」+ 更多面板「编译 / 导出」三个入口，且都不再被 `saving` 禁用 |
| 校验自动修复 | ✅ 2.0.0-dev.7：导出前面向 O62 等机型自动修掉旧版创建逻辑留下的 5 类结构问题（无意义的默认属性、误放的 Layout、空 Translation/Slot、尺寸不齐的图集），面板列出每一处改动 |
| 默认素材尺寸 | ✅ 2.0.0-dev.7：数字图集所有字符共用同一单元格，新建工程不会再触发 `ImageArray 中所有 PNG 必须尺寸相同` |
| 导出落地 | ✅ 2.0.0-dev.8：编译成功后**自动**写进「下载/制作表盘导出/resource.bin」（Android 10+ 走 MediaStore，免权限；8–9 才要存储权限），不再弹系统保存框 |
| 工程持久化 | ✅ 2.0.0-dev.8：改动停 1.2 秒自动保存 `manifest.xml` + `description.xml`，退到后台/退出前再补一次；修「继续上次工程画布被重置」 |
| 返回键 | ✅ 2.0.0-dev.8：逐级返回（关弹层 → 关属性抽屉 → 回到画布 → 取消选中），画布上返回弹「退出编辑？」二次确认，不再一点返回就退出 |
| 素材页 | ✅ 2.0.0-dev.8：资源/文件列表可滚动（底部让出导航高度）、触屏常驻删除按钮、同一图集的素材折叠成一个可展开节点 |
| 必填素材 | ✅ 2.0.0-dev.9：「添加资源」里的图片 / 图集 / 附加文件不再建空壳（自动带初始素材）；导出前自动补齐 `src` / 图集子图 / `filename`，修不掉的 `附加文件` 会删空壳并说明 |
| 导出落地（补充） | ✅ 2.0.0-dev.9：导出改成分片传输，几 MB 的 resource.bin 也能写完；写文件三级回退（MediaStore → 存储授权后的公共下载目录 → 应用专属目录），面板显示真实路径与「授予存储权限」按钮 |
| 导出可靠性 | ✅ 2.0.0-dev.10：分片 64 KB + 整轮重试 + 片序校验；MediaStore / 公共目录写完都核对字节数；只能落到应用专属目录时**自动改走系统保存对话框**（不需要存储权限），并修 `"wt"` 写模式在部分 ROM 上失败导致「SAF 无法使用」 |
| 素材页滚动 | ✅ 2.0.0-dev.10：素材-资源页改为整页上下滑动（此前 `.resource-pane` 是 `overflow:hidden`，图片一多就被裁掉） |
| 关于 / 捐赠 | ✅ 2.0.0-dev.10 起有关于页；**dev.14 改造 + 2.1.0 补齐**：真实仓库地址 <https://github.com/lssxk/HoroSmith> + 版本 tag `v2.1.0`（可复制 / 可浏览器打开）、许可证全文可滚动子页、第三方清单读 `third-party.json`（源 `app/core/about-manifest.json`）并渲染版权行、**传递依赖（@lezer/*、style-mod 等 12 个）逐条版权行**、只随包 Noto Sans（OFL-1.1）字体版权行（dev.14 同版合规修复已移除 MiSans）、致谢；右下角「捐赠」→「开源软件，自愿捐赠。」+ 占位捐赠码图片 |
| 缩放持久化 | ✅ 2.0.0-dev.9：缩放后的素材 PNG 立刻写回 `resources/`，素材页回到前台扫描时不再用磁盘旧图覆盖，缩放不会被重置 |
| 打开已有表盘（新栈） | 🚧 V0.4（次要，未开工） |
| 编辑 + patch 导出（新栈） | 🚧 V0.5（次要，未开工） |
| 工程存盘 / 本机恢复 | ✅ manifest.xml + resources/ 往返 + IndexedDB 断点恢复 |
| 安装到手表 | ⏸ 只留接口（V0.7）；App 内「部署到模拟器 / 推送到模拟器…」入口存在，但 **Android APK 内 ADB 不可用**（仅桌面 Tauri 构建启用），传输协议代码不在 APK 运行路径 |
| 产品代码 | ✅ `app-web/`（TS/React）+ `android-host/`（Kotlin 1197 行） |

逐阶段范围与验收见 [`docs/roadmap.md`](docs/roadmap.md)。

---

## 目录结构

```text
.
├── app-web/                  ★ 产品（TS/React，V0.1 从上游 fork；唯一产品逻辑）
├── android-host/             ★ 极薄 WebView 壳（Kotlin，装载 + SAF + 安装桥桩）
├── vendor/
│   └── VelaWatchFaceEditor/          上游纯净快照（GPL-3.0，只读）
├── docs/                     ★ 规格真值 + 规划（从这里读起：docs/HANDOFF.md）
│   ├── format/               字节级格式真值（容器 / 字段 / 标志位 / 字体图集）
│   ├── compliance/           许可证与外部资料台账
│   └── archive/              旧文档（只读）
├── samples/                  本地 golden 样本（.bin 默认不入库）
├── profiles/devices.json     A 级机型参数（校准源）
├── vfc/ + tests/             冻结 oracle（Python，验收期有效）
├── probe/                    逆向证据（只读，不参与产品构建）
├── archive/                  退役说明（旧代码本地留存，不随首发公开）
├── apk构建/                  构建产物（不入库）
└── LICENSE                   GPL-3.0
```

---

## 快速开始

### 现在就能跑（oracle，需 Python 3.10+，零依赖）

```bash
python3 -m vfc devices                                  # 机型支持度
python3 -m vfc verify samples/O62/sample1.bin           # 结构校验
python3 -m vfc parse samples/O62/sample1.bin -o out/s1  # 导出 PNG + JSON
python3 tests/golden.py                                 # 回归自检（当前 7/8；ext-05 有 2 处已知失败）
```

> `samples/**/*.bin` 默认不入库：拿到仓库后需自行放入已授权的样本，上面的命令才有输入。

---

## 文档

| 文件 | 作用 |
| --- | --- |
| [docs/HANDOFF.md](docs/HANDOFF.md) | ★ **交接文档，从这里开始** |
| [docs/roadmap.md](docs/roadmap.md) | ★ **开发规划 V0.1→V1.0，造盘优先** |
| [docs/architecture.md](docs/architecture.md) | ★ 架构与 10 条 ADR（改架构前必读） |
| [docs/features.md](docs/features.md) | ★ 能力清单与「高度自定义」验收定义 |
| [docs/product.md](docs/product.md) | 定位 / 范围 / 非目标 / 收费边界 |
| [docs/decoder-spec.md](docs/decoder-spec.md) | `resource.bin → 工程` 解码器规格 |
| [docs/android-host.md](docs/android-host.md) | WebView 壳与 JS/原生桥协议 |
| [docs/format/format-notes.md](docs/format/format-notes.md) | 字段可信度 A/B/C（写回前必查） |
| [docs/format/m1-interface.md](docs/format/m1-interface.md) | 容器逐字节口径 |

完整索引见 [`docs/README.md`](docs/README.md)。

---

## 新增机型

1. 放一个样本：`samples/<机型>/`（`.bin` 默认不入库）。
2. 补机型定义（分辨率 / RLE 版本 / sign / 字体三档），结构沿用上游 `device-definition`；O62 数值以 [`profiles/devices.json`](profiles/devices.json) 为准。
3. 跑 `vfc verify` 与 golden，通过后 status 从 `readonly` 升 `partial`。

详见 [CONTRIBUTING.md](CONTRIBUTING.md)。**未知字段写 `null` + `_todo`，禁止猜数。**

---

## 合规与边界

- 格式依据为**公开格式规范与本项目逆向证据**；不含任何反编译源码
- 上游 VWFE（GPL-3.0）为基座，保留 LICENSE 与版权头，**逐文件标注修改**
- **不接受**反编译产物、AGPL 项目内容、来源不明代码
- 不取图像 / 字体 / 图标 / 表盘设计做素材；`samples/` 只放自持或已授权包
- 不绕过签名 / 加密 / DRM，不修改设备固件
- 与任何厂商无隶属关系；不使用厂商商标暗示官方授权

---

## 许可证

**GNU General Public License v3.0 or later**（全文见 [LICENSE](LICENSE)，版权声明见 [NOTICE](NOTICE)）。发布二进制时请同时提供对应源码。

本软件**不收费、不向任何人承诺回报**；关于页内置赞赏码，赞赏纯自愿、不解锁任何功能。
