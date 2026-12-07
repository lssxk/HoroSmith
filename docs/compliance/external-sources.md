# 外部来源清单

> 记录本项目接触过的所有外部资料，以及各自的许可证与使用方式。
> 目的：**任何时候都能回答「这段东西是哪来的、凭什么能用」**。
> 新增任何外部资料或依赖，必须在本表登记。

---

## 0. 口径变化（2026-12-04）

- **上游 VelaWatchFaceEditor 从「参考实现」升为「产品基座」**：本项目已 fork 它到 `app-web/`（见 [`architecture.md`](../architecture.md) ADR-02），因此从「只取事实」变为「**允许改，但必须标注修改**」。
- 旧「零第三方依赖」红线作废，改为 **ADR-09 依赖政策**：允许 MIT / Apache-2.0 / BSD / ISC；**字体例外**允许 OFL-1.1 与《MiSans 字体知识产权许可协议》（仅字体资源、不改字体文件，见 §5.1）；禁止 AGPL 与联网 SDK。
- `vendor/VelaWatchFaceEditor/` 仍是**纯净快照**，只用于 diff 与署名。

---

## 1. 使用中（许可证兼容）

| 来源 | 类型 | 许可证 | 用法 | 入库 |
| --- | --- | --- | --- | --- |
| [VelaWatchFaceEditor](https://github.com/YULIANGMAX/VelaWatchFaceEditor) | TypeScript + React + Tauri 表盘编辑器（285 文件 / 3.5 MB） | **GPL-3.0**（全文，无附加条款） | **① 基座**：fork 到 `app-web/`（改过的文件逐一标注修改）；**② 纯净快照**：`vendor/VelaWatchFaceEditor/`（只读，用于 diff 与署名） | ✅ 代码入库（LICENSE + `SOURCE.md` + `MODIFICATIONS.md`） |

**说明**：这是目前唯一许可证兼容的表盘编辑器，支持 16 台 vela 设备（含 O62）。
其衍生仓库 `VelaDeviceEmulator` 不随本项目引入（含厂商固件二进制补丁、无明确许可，见 §2）。

**2026-12-09（2.0.0-dev.12）合规口径修正**：出包链路（`app/core/compiler/image.ts`、
`index.ts`）**已恢复为上游源码原样**，与 `vendor/` 快照逐字节相同；此前 2026-12-04 基于
`probe/` 逆向记录改写的打包口径全部撤销。也就是说，**分发物里的打包实现 100% 来自 GPL-3.0
上游**，不含从闭源第三方 App 反推出来的代码或参数。我们新增的只有自己的产物自检/预览兜底
（`verify.ts`、`previewFallback.ts`），与原项目一同按 GPL-3.0-or-later 发布。
补偿措施：逆向记录（`probe/`、`docs/format/m1-interface.md`）降为 **B 级只读参照**，
不再充当写侧规范（见 `docs/format/format-notes.md` §0.1）。

**已履行的引用义务**：

- 保留上游 `LICENSE` 全文、保留原作者版权声明；
- **逐文件标注修改**（`app-web/` 内每个改动文件头部：修改自 VelaWatchFaceEditor + 日期 + 内容）——**本次已补齐 27 个上游改动文件的头注释**（逐个核对与 `vendor/VelaWatchFaceEditor/src/` 的 diff；新增文件仍用「新增（HoroSmith …）」头；`AboutDialog` 正文提到该句不算标注）；
- 产品目录内维护 `MODIFICATIONS.md`（变更清单，供 GPL §5(a) 可读）；
- 整体维持 GPL-3.0-or-later，发布 APK 时同步提供对应源码。

> **快照范围说明（2026-12-06）**：`vendor/VelaWatchFaceEditor/` 是上游**完整源码快照**，因此也包含上游的
> 桌面端 `src-tauri/`（Rust：`Cargo.toml` / `Cargo.lock` / `src/adb.rs` / `src/lib.rs`、Tauri 图标）与
> `*.bat` 构建脚本。它们**不参与本项目的任何构建、不随 APK 分发、也不在产品运行路径上**
> （`isTauriApp()` 恒 false），只作为 diff 基准与署名留档。这套 Rust/Tauri 依赖树的许可证**不由本项目
> 主张**（上游 GPL-3.0 已覆盖），如果将来要启用桌面构建，必须先把 Tauri 依赖树单独登记进本表。

**边界**：
- 上游 `src/app/core/adb.ts`、`components/dialogs/DeviceDeployDialog.tsx` 涉及**安装/传输**，属**暂停范围**（见 [`install-extension.md`](../install-extension.md) 与 `待开发/`）。当前实际口径：App 内「部署到模拟器 / 推送到模拟器…」入口存在（`App.tsx`、`BuildBinDialog.tsx`、`DeviceDeployDialog.tsx`），但 **ADB 仅在桌面 Tauri 构建启用，Android APK 内不可用**（`isTauriApp` 恒为 false），传输协议代码不在 APK 运行路径。
- 上游设备定义（16 款）中只有红米手表 6 实机验证过；其余按 B/C 级处理，O62 参数以 `profiles/devices.json` 覆盖（ADR-06）。

## 2. 仅用于查证（未使用其内容）

| 来源 | 类型 | 许可证 | 为何不能用 | 入库 |
| --- | --- | --- | --- | --- |
| [OronBox](https://github.com/OronCanopy/OronBox) | Dart 协议栈 + 23 个 proto | **AGPL-3.0 + 5 条附加条款** | 与 GPL-3.0 单向不兼容；附加条款要求三处署名 | ❌ 不取 |
| [AstroBox](https://github.com/AstralSightStudios/AstroBox-Public) | Rust 协议栈 | **AGPL-3.0 + 署名条款** | 同上；表盘安装部分代码被 `__OPENSOURCE_DELETED__` 挖空 | ❌ 不取 |
| [Gadgetbridge](https://codeberg.org/Freeyourgadget/Gadgetbridge) | Java 穿戴管理 | **AGPL-3.0** | 同上；且不覆盖 vela 手表表盘安装 | ❌ 不取 |
| [VelaDeviceEmulator](https://github.com/YULIANGMAX/VelaDeviceEmulator) | Vela 设备模拟器（含固件与 qemu 二进制补丁） | **无可确认的开源许可**（且内含厂商固件，作者无权授权） | 按「无许可」处理：不入库、不打包、不在 App 内调用、不重新分发 | ❌ 不取 |
| [Mi8WfBinTool](https://github.com/zhy8388608/Mi8WfBinTool) | 小米手环 8 表盘 bin 解包/打包 | 未核实 | 许可证未核实前暂不取；要用先补登记 | ❌ 暂不取 |
| [m0tral/EasyFace](https://github.com/m0tral/EasyFace) | 多机型小米表盘编辑器 | 未核实 | 同上 | ❌ 暂不取 |
| [Zepp OS 表盘文档](https://docs.zepp.com/docs/watchface/index/) | Amazfit / Zepp OS 官方文档 | 官方文档（版权保留） | 体系不同（非 Vela），仅查证不复制 | ❌ 不取 |
| [BandBBS #8620 资源页](https://www.bandbbs.cn/resources/8620/) | 参考实现发布页 | 社区内容 | **仅查证**：可引用事实，不复制正文 | ❌ 不取 |

## 3. 逆向研究对象（只取事实，不取代码/素材）

| 对象 | 来源 | 状态 | 取什么 | 入库 |
| --- | --- | --- | --- | --- |
| 第三方表盘 App（闭源，已脱敏） | 第三方分发 | 闭源 | 格式事实（[`probe/resource-bin-逆向记录.md`](../../probe/resource-bin-逆向记录.md)）；不取代码/资源 | ✅ 结论入库，代码/资源不入库 |
| `com.mi.health`（小米运动健康） | 官方 | 闭源 | 包格式、能力描述 | ✅ 事实入库 |
| 小米设备 BLE 传输 | 抓包 | — | L1 帧、分包、命令字 | ⏸ 暂停（`待开发/`） |

## 4. 第三方样本（只本地回归，不入库）

| 对象 | 内容 | 入库 |
| --- | --- | --- |
| O62 表盘包（`sample1~3` + `third/ext-0x`） | `resource.bin` 等 | ❌ 已 gitignore |

含第三方作者设计与素材，**仅用于本地解析回归与格式对照**。

## 5. 依赖清单（按 ADR-09；版本以 `app-web/package-lock.json` 实际解析结果为准）

### 5.1 运行期依赖（随 APK 分发）

| 依赖 | 版本 | 许可证 | 用途 | 备注 |
| --- | --- | --- | --- | --- |
| `react` / `react-dom` | 19.3.1 | MIT | UI 基础 | 上游已有 |
| `zustand` | 5.1.0 | MIT | 状态管理 | 上游已有 |
| `@uiw/react-codemirror` | 4.25.14 | MIT | manifest.xml 编辑器外壳 | 上游已有 |
| `@codemirror/commands` | 6.11.2 | MIT | 编辑器命令 | — |
| `@codemirror/lang-xml` | 6.1.0 | MIT | XML 语法 | — |
| `@codemirror/language` | 6.13.1 | MIT | 语言基础 | — |
| `@codemirror/legacy-modes` | 6.5.5 | MIT | 旧模式 | — |
| `@codemirror/lint` | 6.9.8 | MIT | 诊断提示 | — |
| `@codemirror/state` | 6.7.6 | MIT | 编辑器状态 | — |
| `@codemirror/view` | 6.44.2 | MIT | 编辑器视图 | — |
| `image-q` | 4.0.0 | MIT | 调色板量化（缩放压缩） | 上游已有 |
| `lucide-react` | 1.88.0 | ISC | 图标 | 上游已有 |
| `@fontsource/noto-sans` | 5.3.0 | **OFL-1.1** | 界面拉丁字体 + **表盘文字/数字图集的预览字体**（本项目唯一随包字体） | 须随包附 OFL 全文 + 版权行 `Copyright 2022 The Noto Project Authors`；不启用 RFN |

> **`@codemirror/theme-one-dark`（6.1.3, MIT）—— 直接依赖已删，但必须留在 lock 里（2026-12 修正）**：
> dev.14 亮色化后代码不再 `import` 它，因此从 `package.json` 与关于页清单里删掉；但它同时是
> `@uiw/react-codemirror` 的**传递依赖**，从 `package-lock.json` 里删掉会让 `npm ci` 直接失败
> （`EUSAGE: Missing: @codemirror/theme-one-dark@6.1.3 from lock file`）。
> 现行口径：**留在 lock（`npm ci` 可复现）· 不进 bundle（无 import，tree-shaking 已排除）· 不列入「随 APK 分发」清单**；
> `scripts/check-compliance.py` 的守卫相应改成「不声明 + 不 import」，而不是「lock 里不许出现」。

### 5.1.1 传递依赖（随 APK 分发，全部 MIT）

> 直接依赖各自的依赖，会一起打进 bundle；没有独立入口文件，但 MIT/ISC 要求随分发保留**版权行**。
> 唯一数据源是 `app-web/app/core/about-manifest.json` 的 `transitiveDependencies`（构建时输出进
> `third-party.json`，关于页单独一栏渲染），版本必须与 `package-lock.json` 实际解析结果一致
> ——`scripts/check-compliance.py` 会逐条比对版本。

| 依赖 | 版本 | 许可证 | 上游 |
| --- | --- | --- | --- |
| `@babel/runtime` | 7.29.17 | MIT | React 运行时辅助 |
| `@lezer/common` / `@lezer/highlight` / `@lezer/lr` / `@lezer/xml` | 1.5.7 / 1.2.5 / 1.4.13 / 1.0.6 | MIT | CodeMirror 语法解析 |
| `@marijn/find-cluster-break` | 1.0.4 | MIT | CodeMirror 文本编辑 |
| `@uiw/codemirror-extensions-basic-setup` | 4.25.14 | MIT | CodeMirror 基础扩展 |
| `codemirror` | 6.0.2 | MIT | CodeMirror 聚合包 |
| `crelt` | 1.0.7 | MIT | DOM 辅助 |
| `scheduler` | 0.28.0 | MIT | React 调度器 |
| `style-mod` | 4.1.5 | MIT | CodeMirror 样式注入 |
| `w3c-keyname` | 2.2.8 | MIT | 键名映射 |

> **合规修复（2026-12-06，dev.14）：`misans` 已整体移除。**
> 曾经的用法是"随包 woff2 子集 + 关于页注明"；但《MiSans 字体知识产权许可协议》**禁止再分发字体本体**
> （§2.3）、**不可转让且可撤销**（§2）、**禁止改编**（§2.2），与 GPL-3.0 §7「不得附加额外限制」冲突，
> 只能靠"字体是独立作品/聚合"来化解，风险不值得留在首发版本里。处理：
> 1. 删除 npm 依赖 `misans` 与 `main.tsx` 的 3 个 CSS 导入、`styles.css` 的 4 个 MiSans `@font-face`、
>    渲染器/生成器的 MiSans 字体栈（预览统一改用 Noto Sans）；
> 2. **表盘格式里的 `fontId`（0 = misanslatin / 1 = misansw / 2 = misanstc / 3 = misans / 5 = notosans）
>    保持不变** —— 那是写进 `resource.bin` 的**设备字体编号**，由手表用自己的内置字体渲染，
>    不属于本项目分发的资源（见 `app-web/app/core/compiler/resources.ts` 的 `FONT_IDS`）；
> 3. 《MiSans 字体知识产权许可协议》全文移到 [`archive/licenses/MiSans-font-license.txt`](../../archive/licenses/MiSans-font-license.txt)
>    （只归档，不再打进 APK、不再出现在关于页）。

### 5.2 构建 / 测试依赖（不进 APK 运行期）

| 依赖 | 版本 | 许可证 | 用途 |
| --- | --- | --- | --- |
| `typescript` | 7.0.2 | **Apache-2.0**（不是 MIT） | 类型检查与构建 |
| `vite` | 8.4.1 | MIT | 打包 |
| `vitest` | 4.1.12 | MIT | 测试（基线 51 文件 / 311 条用例） |
| `jsdom` | 30.1.3 | MIT | 测试 DOM 环境 |
| `@vitejs/plugin-react` | 6.3.1 | MIT | React 插件 |
| `@types/node` | 26.6.11 | MIT | 类型定义 |
| `@types/react` | 19.3.3 | MIT | 类型定义 |
| `@types/react-dom` | 19.3.0 | MIT | 类型定义 |

### 5.3 原生侧（`android-host/`）

| 依赖 | 版本 | 许可证 | 用途 |
| --- | --- | --- | --- |
| AndroidX WebKit | 1.12.1 | Apache-2.0 | `WebViewAssetLoader` |
| Kotlin stdlib | 2.0.21 | Apache-2.0 | 宿主壳运行时 |

### 5.4 随包许可证与清单

| 文件 | 内容 |
| --- | --- |
| `app-web/public/licenses/GPL-3.0.txt` | GPL-3.0 全文（本项目 + 上游 VelaWatchFaceEditor），与仓库根 `LICENSE` 逐字节相同 |
| `app-web/public/licenses/Apache-2.0.txt` | Apache-2.0 全文（AndroidX WebKit / Kotlin stdlib / TypeScript） |
| `app-web/public/licenses/Noto-Sans-OFL-1.1.txt` | OFL-1.1 全文（Noto Sans，本项目唯一随包字体） |
| `app-web/app/core/about-manifest.json` | **关于页清单的唯一数据源**（`licenseFiles` / `components` / `acknowledgements` + 应用信息）；构建时由 `vite.config.ts` 原样输出成 `dist/third-party.json`，随 APK 打进 `assets/app/third-party.json` |
| `archive/licenses/MiSans-font-license.txt` | 历史留档：已移除的 MiSans 字体协议（不再随包、不再进关于页） |

**规则**：新增依赖必须（1）许可证在上表允许集合内；（2）登记进本表与关于页清单 **`app-web/app/core/about-manifest.json`**；（3）`package-lock.json` 入库；（4）**禁止任何联网 SDK**；（5）**随包分发的传递依赖也要登记进 `transitiveDependencies`（含版权行）**，版本与 `package-lock.json` 一致 —— `app-web/scripts/check-compliance.py` 会逐条比对。

> **口径修正（2026-12-06）**：旧版本本表写"关于页清单 `app-web/public/third-party.json`，字段 `fonts` / `credits`"。
> 资产已迁到 `app-web/app/core/about-manifest.json`（一份数据源，构建时输出资产），字段名是
> `components` 与 `acknowledgements` —— **不存在 `fonts` / `credits` 字段**。

## 6. 判定规则（速查）

| 许可证 | 能否用 | 依据 |
| --- | --- | --- |
| GPL-3.0 / LGPL / MIT / Apache-2.0 / BSD / ISC | ✅ | 与本项目兼容 |
| **OFL-1.1**（字体） | ✅ | 仅字体资源；须附全文 + 版权行，不启用 RFN |
| **《MiSans 字体知识产权许可协议》** | ⚠️ **本项目不再使用**（dev.14 移除） | 免费商用但不可转让、可撤销、禁止再分发字体本体、禁止改编（§2.2/§2.3），与 GPL-3.0 §7 冲突；如确需使用，只能按"聚合的独立作品"处理并单独评估 |
| 字体包声明 Apache-2.0 但字体本体另有协议 | ⚠ 按字体协议 | 例如 npm `misans`：Apache-2.0 只覆盖打包脚本 |
| **AGPL-3.0** | ❌ | 单向不兼容（AGPL→GPL 不允许） |
| AGPL + 附加条款 | ❌ | 同上，且附加署名义务 |
| GPL-2.0-only | ⚠ 需评审 | 与 GPL-3.0-or-later 组合存在兼容问题，默认不收 |
| 无 LICENSE | ❌ | 默认全版权保留 |
| 闭源（含反编译产物） | ❌ | 无授权 |

## 7. 登记流程

新增外部资料/依赖时回答四个问题：

1. **它是什么**（类型、来源、作者/版本）
2. **许可证是什么**（有 LICENSE 文件才叫有许可）
3. **我要用它的什么**（事实 / 代码 / 素材 / 依赖）
4. **用了要履行什么义务**（署名 / 标注修改 / 整体同许可 / 附许可证全文）

答不上第 2 条的，一律按「无许可」处理。
